/**
 * Notebook changes to doc.* events, recorded as the `ipynb-source-v1` text view.
 *
 * Mirrors the VS Code recorder's doc-wiring: doc.open seeds reconstruction, each edit is a
 * doc.change of view deltas, doc.save carries the hash of the saved view, and doc.close
 * ends the document. Every event goes through the SessionHost, so it is chained.
 *
 * `jupyter-documents.ts` calls these methods from JupyterLab's shared-model signals.
 * Everything here is synchronous and does no I/O.
 *
 * Not here, by design:
 * - paste, selection, focus and heartbeat events: their own modules, in Task 6;
 * - session.start / session.end: the session lifecycle, in Task 4;
 * - cell runs: a `cell.execute` event with an output digest (decisions 1 and 10, Task 10),
 *   once log-core has it (monorepo request 6). Other kernel events are not recorded.
 *
 * `expected`, when given, is told the view each notebook opens and closes with, so a change on
 * disk after the tab closes is compared with what the log last showed (`watch/fs-watcher.ts`).
 *
 * A change on disk while the notebook is open is held, and recorded when the tab takes the disk
 * version: when the tab reverts, at an Overwrite save, or when the tab closes (Task 6.4,
 * `watch/reload-checker.ts` and `watch/save-time-checker.ts`).
 */

import { sha256Hex, type DocChangeDelta, type DocOpenPayload } from '../../core/index';
import {
  cellListDeltas,
  applySourceOps,
  sourceEditDeltas,
  type SourceOp,
} from '../../notebook/cell-delta';
import { OffsetMap } from '../../notebook/offset-map';
import { checkCells, textView, type CellSource, type ViewProblem } from '../../notebook/text-view';
import { viewOfSavedNotebook } from '../../notebook/view-save';
import { docOpenPayload } from '../events/doc-events';
import { selectionChangePayload, type EditorSelection } from '../events/selection-payloads';
import type { SessionHost } from '../session/session-host';
import {
  recordDiskAfterClose,
  tabToDiskChange,
  TabDiskState,
} from '../watch/external-change-coordinator';
import { rememberContent, type ExpectedContentRegistry } from '../watch/expected-content';
import { recordSave } from '../watch/save-time-checker';

export { MAX_INLINE_BYTES } from '../events/doc-events';

export type OpenResult = { ok: true } | { ok: false; reason: ViewProblem | 'already_open' };

interface OpenNotebook {
  cells: CellSource[];
  map: OffsetMap;
  /** The notebook's disk version, as the tab last saw it, and any change it has not taken. */
  disk: TabDiskState;
}

export class NotebookWiring {
  private readonly open = new Map<string, OpenNotebook>();

  constructor(
    private readonly host: Pick<SessionHost, 'emit'>,
    private readonly expected: ExpectedContentRegistry | null = null,
  ) {}

  isOpen(path: string): boolean {
    return this.open.has(path);
  }

  /** A notebook was opened. Notebooks whose cells lack unique ids are not recorded. */
  opened(path: string, cells: readonly CellSource[]): OpenResult {
    if (this.open.has(path)) return { ok: false, reason: 'already_open' };
    const problem = checkCells(cells);
    if (problem !== null) return { ok: false, reason: problem };

    const copy = cells.map((cell) => ({ ...cell }));
    const view = textView(copy);
    this.open.set(path, {
      cells: copy,
      map: new OffsetMap(copy),
      disk: new TabDiskState(sha256Hex(view)),
    });
    rememberContent(this.expected, path, view);
    this.host.emit('doc.open', this.openPayload(path, view));
    return { ok: true };
  }

  /**
   * A cell's source changed. `ops` is the Yjs-format delta of that change.
   *
   * `currentSource`, when given, is the cell's source after the change, read from the shared
   * model. It guards against signals arriving in an unexpected order: a change this wiring
   * has already absorbed (through `cellsChanged`) is skipped, and one that does not line up
   * becomes a single edit setting the cell to `currentSource`. Either way the recorded view
   * stays exact. `ops` of `null` means the delta could not be read, so only the whole-cell
   * edit is possible.
   */
  sourceChanged(
    path: string,
    cellId: string,
    ops: readonly SourceOp[] | null,
    currentSource?: string,
  ): void {
    const notebook = this.open.get(path);
    if (notebook === undefined) return;
    const index = notebook.cells.findIndex((cell) => cell.id === cellId);
    const cell = notebook.cells[index];
    if (cell === undefined) return;
    if (currentSource !== undefined && cell.source === currentSource) return;

    let effective = ops;
    if (
      effective === null ||
      (currentSource !== undefined && applySourceOps(cell.source, effective) !== currentSource)
    ) {
      if (currentSource === undefined) return;
      effective = [{ delete: cell.source.length }, { insert: currentSource }];
    }
    const deltas = sourceEditDeltas(notebook.map, index, cell.source, effective);
    cell.source = applySourceOps(cell.source, effective);
    notebook.map.updateCell(index, cell.source);
    this.emitChange(path, deltas);
  }

  /** Cells were added, deleted, moved or changed type. `cells` is the new full list. */
  cellsChanged(path: string, cells: readonly CellSource[]): void {
    const notebook = this.open.get(path);
    if (notebook === undefined || checkCells(cells) !== null) return;

    const next = cells.map((cell) => ({ ...cell }));
    const deltas = cellListDeltas(notebook.map, notebook.cells, next);
    notebook.cells = next;
    notebook.map.reset(next);
    this.emitChange(path, deltas);
  }

  /**
   * The cursor or selection moved in a cell's editor. `selection` is in that cell's source
   * coordinates; it is recorded in view coordinates, below the cell's header line.
   */
  selectionChanged(path: string, cellId: string, selection: EditorSelection): void {
    const notebook = this.open.get(path);
    if (notebook === undefined) return;
    const index = notebook.cells.findIndex((cell) => cell.id === cellId);
    if (index === -1) return;
    const firstSourceLine = notebook.map.blockStartLine(index) + 1;
    this.host.emit('selection.change', selectionChangePayload(path, selection, firstSourceLine));
  }

  /**
   * The notebook was saved. `savedText` is the file as written to disk, or `null` when it could
   * not be read back. A save is always recorded, as in VS Code: when the saved file cannot be
   * read or is not a recordable notebook, doc.save carries the hash of the view held here.
   */
  saved(path: string, savedText: string | null): void {
    const notebook = this.open.get(path);
    if (notebook === undefined) return;
    const saved = savedText === null ? null : viewOfSavedNotebook(savedText);
    const view = textView(notebook.cells);
    const sha256 = saved?.ok === true ? saved.sha256 : sha256Hex(view);
    recordSave(this.host, path, view, sha256, notebook.disk, () => this.openPayload(path, view));
  }

  /**
   * The tab loaded its disk version, replacing every cell: recorded as one fs.external_change
   * from the tab's view to the new one, never as a doc.change. `cells` is the new full list. A
   * list without unique ids is not recorded, as at open.
   */
  reverted(path: string, cells: readonly CellSource[]): void {
    const notebook = this.open.get(path);
    if (notebook === undefined || checkCells(cells) !== null) return;
    const next = cells.map((cell) => ({ ...cell }));
    const view = textView(next);
    const change = tabToDiskChange(path, textView(notebook.cells), { content: view });
    notebook.cells = next;
    notebook.map.reset(next);
    notebook.disk.settled(sha256Hex(view));
    if (change !== null) this.host.emit('fs.external_change', change);
  }

  /**
   * The watcher found the notebook changed on disk while open. `view` is the view of the disk
   * version, or `null` if the file was deleted.
   */
  diskChanged(path: string, view: string | null): void {
    this.open.get(path)?.disk.saw({ content: view });
  }

  closed(path: string): void {
    const notebook = this.open.get(path);
    if (notebook === undefined) return;
    this.open.delete(path);
    const view = textView(notebook.cells);
    rememberContent(this.expected, path, view);
    this.host.emit('doc.close', { path });
    recordDiskAfterClose(this.host, this.expected, path, view, notebook.disk);
  }

  /** The notebook's doc.open: at open, and to re-anchor the analyzer after an Overwrite. */
  private openPayload(path: string, view: string): DocOpenPayload {
    return docOpenPayload(path, view);
  }

  private emitChange(path: string, deltas: DocChangeDelta[]): void {
    if (deltas.length === 0) return;
    // Recorded as typed; the session's paste correlator (paste-assembly.ts) decides whether it
    // is really a paste, and records it as one.
    this.host.emit('doc.change', { path, deltas, source: 'typed' });
  }
}
