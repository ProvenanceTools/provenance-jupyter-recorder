/**
 * A tab loading its file's disk version: the Revert path of Task 6.4 (option B).
 *
 * JupyterLab replaces a tab's content with the disk version in three ways, and each one calls
 * the document context's public `revert()`: **Revert** in the "File Changed" dialog at save,
 * File > Reload from Disk, and restoring a checkpoint. (The first load calls the private
 * `_revert()`, so it is not one of them.) Checked in JupyterLab 4.4.5 and 4.6.6.
 *
 * The replacement arrives as one shared-model change: `setSource` in a single transaction,
 * which for a text file deletes all the text and inserts the disk version, and for a notebook
 * replaces every cell. A student can make the same shape, by selecting everything and pasting,
 * so the shape alone proves nothing. While `revert()` runs, it does: that change is the disk
 * version arriving, recorded as one fs.external_change from the tab's text, never as a
 * doc.change. A partial edit in that window is still the student's.
 *
 * There is no signal for a revert starting, so `trackReverts` wraps the context's `revert`, on
 * that context only, and puts it back when the document stops being recorded.
 *
 * Revert in the dialog also finishes the save that raised it as "completed", though nothing
 * was written: `revertedDuringSave` tells the caller not to record that save.
 */

import type { SourceOp } from '../../notebook/cell-delta';

/** The part of a document context this uses: JupyterLab's `Context.revert`. */
export interface RevertableLike {
  revert?: () => Promise<void>;
}

export interface RevertTracker {
  /** True while the context is loading the disk version. */
  readonly reverting: boolean;
  /** Call when a save starts. */
  saveStarted(): void;
  /** True if the tab reverted since the current save started: that save wrote nothing. */
  revertedDuringSave(): boolean;
  /** Puts the context's own `revert` back. */
  dispose(): void;
}

export function trackReverts(context: RevertableLike): RevertTracker {
  const original = context.revert;
  let depth = 0;
  let revertedSinceSave = false;
  const wrapped =
    typeof original === 'function'
      ? (): Promise<void> => {
          depth++;
          revertedSinceSave = true;
          let result: Promise<void>;
          try {
            result = original.call(context);
          } catch (error) {
            depth--;
            throw error;
          }
          return result.finally(() => {
            depth--;
          });
        }
      : undefined;
  if (wrapped !== undefined) context.revert = wrapped;

  return {
    get reverting(): boolean {
      return depth > 0;
    },
    saveStarted(): void {
      revertedSinceSave = false;
    },
    revertedDuringSave(): boolean {
      return revertedSinceSave;
    },
    dispose(): void {
      if (original !== undefined && context.revert === wrapped) context.revert = original;
    },
  };
}

/** True when `ops` replace all of a text of `oldLength`: no part of the old text is kept. */
export function replacesAllText(oldLength: number, ops: readonly SourceOp[] | null): boolean {
  if (ops === null) return true;
  let deleted = 0;
  for (const op of ops) {
    if ('retain' in op) return false;
    if ('delete' in op) deleted += op.delete;
  }
  return deleted === oldLength;
}

/** True when none of the notebook's previous cells is still in it. */
export function replacesAllCells(
  previous: ReadonlySet<unknown>,
  current: readonly unknown[],
): boolean {
  return previous.size > 0 && current.every((cell) => !previous.has(cell));
}
