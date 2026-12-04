/**
 * Reconciles the paste signals into one decision per `doc.change` (CLAUDE.md: three signals,
 * exactly one event per paste).
 *
 * Ported from the JetBrains recorder's `PasteCorrelator` and `PasteTextSimilarity`, because
 * VS Code has no equivalent: its paste command is a keybinding most students never install, so
 * it computes the confirmation and discards it. JupyterLab, like IntelliJ, sees every paste:
 * the browser's `paste` event carries the clipboard text in the same call stack as the edit.
 *
 * - Signal 1, the edit: VS Code's `classifyChange`, imported. A typed change stays typed.
 * - Signal 2, the browser's `paste` event (`paste-intercept.ts`), with the clipboard text.
 * - Signal 3, the clipboard text compared with what was inserted.
 *
 * A paste-shaped change, one insert at an empty range small enough to inline, becomes a `paste`
 * event; anything else stays a `doc.change` with `source` `paste_confirmed` when signals 2 and 3
 * agree, else `paste_likely`. The PRD's rule: never emit a `paste` the analyzer cannot replay.
 * The counts feed `paste-reconciler.ts`.
 */

import type { DocChangeDelta, Range } from '../../core/index';
import {
  buildPastePayload,
  classifyChange,
  MAX_INLINE_BYTES,
  type PastePayloadFields,
} from '../../vscode-recorder/index';

/** How similar clipboard and inserted text must be to confirm a paste. From the JetBrains recorder. */
export const PASTE_CONFIRM_SIMILARITY_THRESHOLD = 0.7;

/** How soon after the browser's `paste` event the edit must arrive. */
export const PASTE_CONFIRM_WITHIN_MS = 50;

export type PasteDecision =
  | { readonly kind: 'paste'; readonly range: Range; readonly fields: PastePayloadFields }
  | { readonly kind: 'doc.change'; readonly source: 'typed' | 'paste_likely' | 'paste_confirmed' };

/** Line endings normalized, and each line trimmed with its space runs collapsed. */
function normalize(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .trim();
}

/**
 * 0 to 1: 1 for the same text after normalizing; for one text containing the other, the ratio
 * of their lengths; otherwise 0. Tolerates re-indentation without an edit distance.
 */
export function pasteTextSimilarity(clipboardText: string, insertedText: string): number {
  const a = normalize(clipboardText);
  const b = normalize(insertedText);
  if (a === '' || b === '') return a === b ? 1 : 0;
  if (a === b) return 1;
  const [longer, shorter] = a.length >= b.length ? [a, b] : [b, a];
  return longer.includes(shorter) ? shorter.length / longer.length : 0;
}

const encoder = new TextEncoder();

export class PasteCorrelator {
  private pending: { atMs: number; clipboardText: string | null } | null = null;
  private intercepted = 0;
  private largeInserts = 0;

  constructor(
    private readonly getNow: () => number,
    private readonly withinMs = PASTE_CONFIRM_WITHIN_MS,
    private readonly threshold = PASTE_CONFIRM_SIMILARITY_THRESHOLD,
  ) {}

  /** Browser `paste` events seen in this session's documents. */
  get interceptedCount(): number {
    return this.intercepted;
  }

  /** Changes the classifier found paste-shaped. */
  get largeInsertCount(): number {
    return this.largeInserts;
  }

  /** Signals 2 and 3: a `paste` event in one of this session's documents, before its edit. */
  pasteEventFired(clipboardText: string | null): void {
    this.intercepted++;
    this.pending = { atMs: this.getNow(), clipboardText };
  }

  /** Signal 1, reconciled with any pending paste event. */
  docChanged(deltas: readonly DocChangeDelta[]): PasteDecision {
    if (classifyChange([...deltas]) === 'typed') return { kind: 'doc.change', source: 'typed' };

    this.largeInserts++;
    const pending = this.pending;
    this.pending = null; // one paste event confirms at most one change
    const confirmed =
      pending !== null &&
      this.getNow() - pending.atMs <= this.withinMs &&
      (pending.clipboardText === null ||
        pasteTextSimilarity(pending.clipboardText, deltas.map((d) => d.text).join('')) >=
          this.threshold);

    const only = deltas.length === 1 ? deltas[0] : undefined;
    if (
      only !== undefined &&
      only.range.start.line === only.range.end.line &&
      only.range.start.character === only.range.end.character &&
      encoder.encode(only.text).length <= MAX_INLINE_BYTES
    ) {
      return { kind: 'paste', range: only.range, fields: buildPastePayload(only.text) };
    }
    return { kind: 'doc.change', source: confirmed ? 'paste_confirmed' : 'paste_likely' };
  }
}
