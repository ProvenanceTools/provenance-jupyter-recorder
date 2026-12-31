/**
 * A text file's line endings, so the log records the file as it is on disk.
 *
 * JupyterLab's document context turns a text file's line endings into `\n` when it loads it, and
 * turns them back when it saves (`@jupyterlab/docregistry`'s `Context`): a file containing
 * `\r\n` has every `\r\n` replaced, else a file containing `\r` has every `\r` replaced, and a
 * save replaces every `\n` with the ending found. So the tab's text is not the file's bytes.
 * VS Code's document text is, and the log follows VS Code: doc.open records the file as saved,
 * each doc.change inserts the saved line endings, and doc.save's hash then matches the replay.
 *
 * Positions are those of the saved text. The log splits lines at `\n` only, so a `\r\n` file
 * keeps every line and character of the tab: a tab position is never between `\r` and `\n`.
 * A file of lone `\r` endings is one line to the log, so its positions are offsets on line 0.
 *
 * Notebooks are not affected: their JSON keeps each `\r` inside a cell's source.
 */

import type { DocChangeDelta, Range } from '../../core/index';
import { editsFromOps, type SourceOp } from '../../notebook/cell-delta';
import { textEditDeltas } from './doc-events';
import { selectionRange, type EditorSelection } from './selection-payloads';

/** The line ending JupyterLab writes back on save; `null` when it writes the text as is. */
export type LineEnding = '\r\n' | '\r' | null;

/**
 * The line ending JupyterLab's document context found when it loaded the file. It is the
 * context's private `_lineEnding` (JupyterLab 4.4 and 4.5), the value its own save uses.
 * Anything else, including a JupyterLab without the field, is `null`: the text as loaded.
 */
export function lineEndingOf(context: unknown): LineEnding {
  if (typeof context !== 'object' || context === null) return null;
  const value = (context as { _lineEnding?: unknown })._lineEnding;
  return value === '\r\n' || value === '\r' ? value : null;
}

/** The tab's text as JupyterLab saves it. */
export function savedText(tabText: string, ending: LineEnding): string {
  return ending === null ? tabText : tabText.replace(/\n/g, ending);
}

/** Deltas against the saved text for source ops against the tab's text. */
export function savedTextDeltas(
  tabText: string,
  ops: readonly SourceOp[],
  ending: LineEnding,
): DocChangeDelta[] {
  if (ending === null) return textEditDeltas(tabText, ops);
  if (ending === '\r\n') {
    return textEditDeltas(tabText, ops).map((delta) => ({
      range: delta.range,
      text: savedText(delta.text, ending),
    }));
  }
  // Lone `\r`: same length as the tab's text, all on line 0. Last edit first, as textEditDeltas.
  return editsFromOps(ops)
    .reverse()
    .map((edit) => ({
      range: {
        start: { line: 0, character: edit.at },
        end: { line: 0, character: edit.at + edit.deleteCount },
      },
      text: savedText(edit.text, ending),
    }));
}

function offsetOf(text: string, line: number, column: number): number {
  let start = 0;
  for (let i = 0; i < line; i++) {
    const next = text.indexOf('\n', start);
    if (next === -1) break;
    start = next + 1;
  }
  return start + column;
}

/** A selection in the tab's text as a range in the saved text. */
export function savedSelectionRange(
  tabText: string,
  selection: EditorSelection,
  ending: LineEnding,
): Range {
  if (ending !== '\r') return selectionRange(selection);
  return {
    start: { line: 0, character: offsetOf(tabText, selection.start.line, selection.start.column) },
    end: { line: 0, character: offsetOf(tabText, selection.end.line, selection.end.column) },
  };
}
