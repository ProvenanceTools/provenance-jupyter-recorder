import { describe, expect, it } from 'vitest';
import type { DocChangeDelta } from '../../../src/core/index';
import {
  PASTE_CONFIRM_WITHIN_MS,
  PasteCorrelator,
  pasteTextSimilarity,
} from '../../../src/recorder/events/paste-correlator';
import { buildPastePayload, MAX_INLINE_BYTES } from '../../../src/vscode-recorder/index';

const at = (line: number, character: number) => ({ line, character });
const insert = (text: string, line = 0, character = 0): DocChangeDelta => ({
  range: { start: at(line, character), end: at(line, character) },
  text,
});
const replace = (text: string): DocChangeDelta => ({
  range: { start: at(0, 0), end: at(0, 4) },
  text,
});
const CODE = 'def total(xs):\n    return sum(xs)\n';

function setup() {
  let now = 1000;
  const correlator = new PasteCorrelator(() => now);
  return { correlator, advance: (ms: number) => (now += ms) };
}

describe('pasteTextSimilarity', () => {
  it('is 1 for the same text, whatever the indentation and line endings', () => {
    expect(pasteTextSimilarity('a = 1\r\n  b = 2', 'a = 1\n        b = 2')).toBe(1);
  });

  it('scores containment by the ratio of lengths', () => {
    expect(pasteTextSimilarity('abcd', 'abcdabcd')).toBe(0.5);
  });

  it('is 0 for unrelated text, and for one empty side', () => {
    expect(pasteTextSimilarity('abc', 'xyz')).toBe(0);
    expect(pasteTextSimilarity('', 'xyz')).toBe(0);
    expect(pasteTextSimilarity('', '')).toBe(1);
  });
});

describe('PasteCorrelator', () => {
  it('leaves typing typed, and does not count it', () => {
    const { correlator } = setup();
    expect(correlator.docChanged([insert('x')])).toEqual({ kind: 'doc.change', source: 'typed' });
    expect(correlator.largeInsertCount).toBe(0);
  });

  it('records one insert at an empty range as a paste, with VS Code’s payload fields', () => {
    const { correlator } = setup();
    correlator.pasteEventFired(CODE);
    expect(correlator.docChanged([insert(CODE, 3, 4)])).toEqual({
      kind: 'paste',
      range: { start: at(3, 4), end: at(3, 4) },
      fields: buildPastePayload(CODE),
    });
    expect([correlator.interceptedCount, correlator.largeInsertCount]).toEqual([1, 1]);
  });

  it('records a paste-shaped insert as a paste even without a paste event', () => {
    const { correlator } = setup();
    expect(correlator.docChanged([insert(CODE)]).kind).toBe('paste');
  });

  it('confirms a replacing paste from the paste event and the clipboard text', () => {
    const { correlator, advance } = setup();
    correlator.pasteEventFired(CODE);
    advance(PASTE_CONFIRM_WITHIN_MS);
    expect(correlator.docChanged([replace(CODE)])).toEqual({
      kind: 'doc.change',
      source: 'paste_confirmed',
    });
  });

  it('confirms when the browser gave no clipboard text', () => {
    const { correlator } = setup();
    correlator.pasteEventFired(null);
    expect(correlator.docChanged([replace(CODE)])).toMatchObject({ source: 'paste_confirmed' });
  });

  it('only suspects a paste that came too late, did not match, or had no paste event', () => {
    const late = setup();
    late.correlator.pasteEventFired(CODE);
    late.advance(PASTE_CONFIRM_WITHIN_MS + 1);
    expect(late.correlator.docChanged([replace(CODE)])).toMatchObject({ source: 'paste_likely' });

    const different = setup();
    different.correlator.pasteEventFired('something else entirely, not the inserted code');
    expect(different.correlator.docChanged([replace(CODE)])).toMatchObject({
      source: 'paste_likely',
    });

    const none = setup();
    expect(none.correlator.docChanged([replace(CODE)])).toMatchObject({ source: 'paste_likely' });
  });

  it('lets one paste event confirm one change only', () => {
    const { correlator } = setup();
    correlator.pasteEventFired(CODE);
    correlator.docChanged([replace(CODE)]);
    expect(correlator.docChanged([replace(CODE)])).toMatchObject({ source: 'paste_likely' });
  });

  it('keeps a pending paste event across typing', () => {
    const { correlator } = setup();
    correlator.pasteEventFired(CODE);
    correlator.docChanged([insert('x')]);
    expect(correlator.docChanged([replace(CODE)])).toMatchObject({ source: 'paste_confirmed' });
  });

  it('never records a paste the analyzer could not replay', () => {
    const { correlator } = setup();
    const huge = 'x'.repeat(MAX_INLINE_BYTES + 1);
    expect(correlator.docChanged([insert(huge)])).toMatchObject({ kind: 'doc.change' });
    // Multi-byte text over the cap in bytes, though under it in characters.
    const wide = 'π'.repeat(MAX_INLINE_BYTES / 2 + 1);
    expect(correlator.docChanged([insert(wide)])).toMatchObject({ kind: 'doc.change' });
    // Two inserts cannot be one paste.
    expect(correlator.docChanged([insert(CODE, 0), insert(CODE, 5)])).toMatchObject({
      kind: 'doc.change',
      source: 'paste_likely',
    });
  });
});
