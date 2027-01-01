/**
 * Plain text files (`.py`, `.csv` and so on) to doc.* events, recorded as VS Code records them.
 *
 * The file-editor counterpart of `NotebookWiring`: doc.open seeds reconstruction, each edit is
 * a doc.change, doc.save carries the hash of the file as saved, and doc.close ends it. Paths
 * are assignment-relative. `jupyter-documents.ts` calls these methods from JupyterLab's
 * shared-model signals. Synchronous, no I/O.
 *
 * `expected`, when given, is told the text each file opens and closes with, so a change on disk
 * after the tab closes is compared with what the log last showed (`watch/fs-watcher.ts`).
 *
 * A change on disk while the file is open is held, and recorded when the tab takes the disk
 * version: when the tab reverts, at an Overwrite save, or when the tab closes (Task 6.4,
 * `watch/reload-checker.ts` and `watch/save-time-checker.ts`).
 *
 * The log records each file as JupyterLab saves it, with its own line endings, as VS Code does
 * (`events/line-endings.ts`). The text held here stays the tab's, where JupyterLab's edits apply.
 */

import { sha256Hex, type DocChangeDelta } from '../../core/index';
import { applySourceOps, type SourceOp } from '../../notebook/cell-delta';
import { docOpenPayload } from '../events/doc-events';
import {
  savedSelectionRange,
  savedText,
  savedTextDeltas,
  type LineEnding,
} from '../events/line-endings';
import { selectionChangePayload, type EditorSelection } from '../events/selection-payloads';
import type { SessionHost } from '../session/session-host';
import {
  recordDiskAfterClose,
  tabToDiskChange,
  TabDiskState,
} from '../watch/external-change-coordinator';
import { rememberContent, type ExpectedContentRegistry } from '../watch/expected-content';
import { replacesAllText } from '../watch/reload-checker';
import { recordSave } from '../watch/save-time-checker';

interface OpenFile {
  /** The tab's text, with JupyterLab's `\n` line endings. */
  text: string;
  /** The line ending JupyterLab saves the file with. */
  ending: LineEnding;
  disk: TabDiskState;
}

/** The file as the log records it: as JupyterLab saves it. */
function recorded(file: OpenFile): string {
  return savedText(file.text, file.ending);
}

export class FileWiring {
  private readonly open = new Map<string, OpenFile>();

  constructor(
    private readonly host: Pick<SessionHost, 'emit'>,
    private readonly expected: ExpectedContentRegistry | null = null,
  ) {}

  isOpen(path: string): boolean {
    return this.open.has(path);
  }

  /** `ending`: the line ending JupyterLab loaded the file with, and saves it with. */
  opened(path: string, text: string, ending: LineEnding = null): void {
    if (this.open.has(path)) return;
    const content = savedText(text, ending);
    this.open.set(path, { text, ending, disk: new TabDiskState(sha256Hex(content)) });
    rememberContent(this.expected, path, content);
    this.host.emit('doc.open', docOpenPayload(path, content));
  }

  /**
   * The file's text changed. Same contract as `NotebookWiring.sourceChanged`: with
   * `currentText`, an already-absorbed change is skipped and a mismatched one becomes a single
   * whole-file edit, so the recorded text stays exact.
   */
  sourceChanged(path: string, ops: readonly SourceOp[] | null, currentText?: string): void {
    const file = this.open.get(path);
    if (file === undefined) return;
    if (currentText !== undefined && file.text === currentText) return;

    let effective = ops;
    if (
      effective === null ||
      (currentText !== undefined && applySourceOps(file.text, effective) !== currentText)
    ) {
      if (currentText === undefined) return;
      effective = [{ delete: file.text.length }, { insert: currentText }];
    }
    const deltas = savedTextDeltas(file.text, effective, file.ending);
    file.text = applySourceOps(file.text, effective);
    this.emitChange(path, deltas);
  }

  /** The cursor or selection moved in the file's editor. */
  selectionChanged(path: string, selection: EditorSelection): void {
    const file = this.open.get(path);
    if (file === undefined) return;
    this.host.emit('selection.change', {
      ...selectionChangePayload(path, selection),
      range: savedSelectionRange(file.text, selection, file.ending),
    });
  }

  /**
   * The file was saved. `saved` is the file as written to disk, or `null` when it could not
   * be read back. A save is always recorded, as in VS Code: an unreadable save carries the hash
   * of the text held here.
   */
  saved(path: string, saved: string | null): void {
    const file = this.open.get(path);
    if (file === undefined) return;
    const content = recorded(file);
    const hash = sha256Hex(saved ?? content);
    recordSave(this.host, path, content, hash, file.disk, () => docOpenPayload(path, content));
  }

  /**
   * A change while the tab reverts. If it replaces the whole text, it is the disk version
   * arriving: recorded as one fs.external_change from the tab's text, and `true` is returned.
   * Otherwise it is the student's edit, and the caller records it with `sourceChanged`.
   * `ending` is the line ending JupyterLab loaded the disk version with.
   */
  reverted(
    path: string,
    ops: readonly SourceOp[] | null,
    currentText: string,
    ending?: LineEnding,
  ): boolean {
    const file = this.open.get(path);
    if (file === undefined || !replacesAllText(file.text.length, ops)) return false;
    const before = recorded(file);
    file.text = currentText;
    if (ending !== undefined) file.ending = ending;
    const after = recorded(file);
    const change = tabToDiskChange(path, before, { content: after });
    file.disk.settled(sha256Hex(after));
    if (change !== null) this.host.emit('fs.external_change', change);
    return true;
  }

  /** The watcher found the file changed on disk while open: `text`, or `null` if deleted. */
  diskChanged(path: string, text: string | null): void {
    this.open.get(path)?.disk.saw({ content: text });
  }

  closed(path: string): void {
    const file = this.open.get(path);
    if (file === undefined) return;
    this.open.delete(path);
    const content = recorded(file);
    rememberContent(this.expected, path, content);
    this.host.emit('doc.close', { path });
    recordDiskAfterClose(this.host, this.expected, path, content, file.disk);
  }

  private emitChange(path: string, deltas: DocChangeDelta[]): void {
    if (deltas.length === 0) return;
    this.host.emit('doc.change', { path, deltas, source: 'typed' });
  }
}
