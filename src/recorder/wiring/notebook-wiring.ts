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
 * Cell runs (Task 10, monorepo request 6): each run is a `cell.execute` when it ends, with a
 * digest of its outputs, and outputs cleared without a run are a `cell.outputs_clear`. Both are
 * skipped entirely, digests included, when the capture policy turns `cell_execute` off. Other
 * kernel events are not recorded.
 *
 * The notebook's language (monorepo request 9) is on its doc.open, and a later change, as when
 * the student switches kernels, is a doc.language.
 *
 * Not here, by design:
 * - paste, selection, focus and heartbeat events: their own modules, in Task 6;
 * - session.start / session.end: the session lifecycle, in Task 4.
 *
 * `expected`, when given, is told the view each notebook opens and closes with, so a change on
 * disk after the tab closes is compared with what the log last showed (`watch/fs-watcher.ts`).
 *
 * A change on disk while the notebook is open is held, and recorded when the tab takes the disk
 * version: when the tab reverts, at an Overwrite save, or when the tab closes (Task 6.4,
 * `watch/reload-checker.ts` and `watch/save-time-checker.ts`).
 */

import {
  sha256Hex,
  type CellOutputProblem,
  type DocChangeDelta,
  type DocOpenPayload,
} from '../../core/index';
import {
  cellListDeltas,
  applySourceOps,
  sourceEditDeltas,
  type SourceOp,
} from '../../notebook/cell-delta';
import { OffsetMap } from '../../notebook/offset-map';
import { checkCells, textView, type CellSource, type ViewProblem } from '../../notebook/text-view';
import { viewOfSavedNotebook } from '../../notebook/view-save';
import {
  cellExecutePayload,
  cellOutputsClearPayload,
  type RunEnd,
} from '../events/cell-execute-payloads';
import { docLanguagePayload, notebookOpenPayload } from '../events/language-payloads';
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

/** What a cell holds when its run ends. */
export interface CellRunState {
  readonly executionCount: number | null;
  /** The cell's outputs in nbformat JSON, in order. */
  readonly outputs: readonly unknown[];
}

/** Recording cell runs. Passed only when the capture policy records them. */
export interface RunRecording {
  /** Milliseconds since the session started: the clock of the envelope's `t`. */
  elapsedMs(): number;
}

/** A run that could not be recorded, because a cell's output could not be digested. */
export interface RunProblem {
  readonly cellId: string;
  readonly problem: CellOutputProblem;
}

interface PendingRun {
  cellId: string;
  source: string;
  startedT: number;
}

interface OpenNotebook {
  cells: CellSource[];
  map: OffsetMap;
  /** The language last recorded for the notebook; `null` when none is known. */
  language: string | null;
  /** The notebook's disk version, as the tab last saw it, and any change it has not taken. */
  disk: TabDiskState;
  /** Runs scheduled and not yet ended, oldest first. */
  runs: PendingRun[];
}

export class NotebookWiring {
  private readonly open = new Map<string, OpenNotebook>();

  constructor(
    private readonly host: Pick<SessionHost, 'emit'>,
    private readonly expected: ExpectedContentRegistry | null = null,
    private readonly runs: RunRecording | null = null,
  ) {}

  isOpen(path: string): boolean {
    return this.open.has(path);
  }

  /**
   * A notebook was opened. Notebooks whose cells lack unique ids are not recorded. `language`
   * is the notebook's language (`notebookLanguage`), or `undefined` when it names none.
   */
  opened(path: string, cells: readonly CellSource[], language?: string): OpenResult {
    if (this.open.has(path)) return { ok: false, reason: 'already_open' };
    const problem = checkCells(cells);
    if (problem !== null) return { ok: false, reason: problem };

    const copy = cells.map((cell) => ({ ...cell }));
    const view = textView(copy);
    this.open.set(path, {
      cells: copy,
      map: new OffsetMap(copy),
      disk: new TabDiskState(sha256Hex(view)),
      runs: [],
      language: language ?? null,
    });
    rememberContent(this.expected, path, view);
    this.host.emit('doc.open', this.openPayload(path, view, language ?? null));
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
    recordSave(this.host, path, view, sha256, notebook.disk, () =>
      this.openPayload(path, view, notebook.language),
    );
  }

  /**
   * The notebook's metadata changed; `language` is what it names now. A change from the language
   * last recorded, as when the student switches kernels, is a `doc.language`. Always recorded:
   * it is a floor event, with no capture setting.
   */
  languageChanged(path: string, language: string | undefined): void {
    const notebook = this.open.get(path);
    const next = language ?? null;
    if (notebook === undefined || notebook.language === next) return;
    notebook.language = next;
    this.host.emit('doc.language', docLanguagePayload(path, next));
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

  /**
   * A code cell's run was scheduled. `source` is the source the kernel is given. A cell run
   * again before its first run ends has two runs pending: the kernel runs them in order, so
   * they end in order.
   */
  runScheduled(path: string, cellId: string, source: string): void {
    if (this.runs === null) return;
    const notebook = this.open.get(path);
    if (notebook === undefined) return;
    notebook.runs.push({ cellId, source, startedT: this.runs.elapsedMs() });
  }

  /**
   * A cell's run ended. Without a scheduled run there is nothing to record: a Markdown cell
   * rendering reports a run end too, and so does a run scheduled before recording began.
   */
  runEnded(
    path: string,
    cellId: string,
    end: RunEnd,
    state: CellRunState,
  ): CellOutputProblem | null {
    const notebook = this.open.get(path);
    if (notebook === undefined) return null;
    const index = notebook.runs.findIndex((run) => run.cellId === cellId);
    if (index === -1) return null;
    const [run] = notebook.runs.splice(index, 1);
    return run === undefined ? null : this.emitRun(path, run, end, state);
  }

  /**
   * No pending run in the notebook will end: its kernel restarted, stopped or changed, or the
   * notebook is closing. Each is recorded as `aborted`, oldest first.
   */
  runsAbandoned(path: string, stateOf: (cellId: string) => CellRunState): RunProblem[] {
    const notebook = this.open.get(path);
    if (notebook === undefined) return [];
    const pending = notebook.runs.splice(0);
    const problems: RunProblem[] = [];
    for (const run of pending) {
      const problem = this.emitRun(path, run, { kind: 'abandoned' }, stateOf(run.cellId));
      if (problem !== null) problems.push({ cellId: run.cellId, problem });
    }
    return problems;
  }

  /** Outputs were cleared from these cells without a run. */
  outputsCleared(path: string, cellIds: readonly string[]): void {
    if (this.runs === null || cellIds.length === 0 || !this.open.has(path)) return;
    this.host.emit('cell.outputs_clear', cellOutputsClearPayload(path, cellIds));
  }

  /** Runs still pending are dropped: call `runsAbandoned` first to record them. */
  closed(path: string): void {
    const notebook = this.open.get(path);
    if (notebook === undefined) return;
    this.open.delete(path);
    const view = textView(notebook.cells);
    rememberContent(this.expected, path, view);
    this.host.emit('doc.close', { path });
    recordDiskAfterClose(this.host, this.expected, path, view, notebook.disk);
  }

  /**
   * The notebook's doc.open: at open, and to re-anchor the analyzer after an Overwrite. Either
   * carries the language the notebook names then.
   */
  private openPayload(path: string, view: string, language: string | null): DocOpenPayload {
    return notebookOpenPayload(path, view, language ?? undefined);
  }

  private emitRun(
    path: string,
    run: PendingRun,
    end: RunEnd,
    state: CellRunState,
  ): CellOutputProblem | null {
    const payload = cellExecutePayload({
      path,
      cellId: run.cellId,
      source: run.source,
      startedT: run.startedT,
      end,
      executionCount: state.executionCount,
      outputs: state.outputs,
    });
    if (!payload.ok) return payload.error;
    this.host.emit('cell.execute', payload.value);
    return null;
  }

  private emitChange(path: string, deltas: DocChangeDelta[]): void {
    if (deltas.length === 0) return;
    // Recorded as typed; the session's paste correlator (paste-assembly.ts) decides whether it
    // is really a paste, and records it as one.
    this.host.emit('doc.change', { path, deltas, source: 'typed' });
  }
}
