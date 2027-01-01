import { describe, expect, it } from 'vitest';
import { applySourceOps, type SourceOp } from '../../../src/notebook/cell-delta';
import {
  lineEndingOf,
  savedSelectionRange,
  savedText,
  savedTextDeltas,
  type LineEnding,
} from '../../../src/recorder/events/line-endings';
import { applyDeltas } from '../../support/replay';

/** Applies each edit to the tab, and checks the log's replay of the saved text follows it. */
function replaysAsSaved(tab: string, ending: LineEnding, edits: readonly SourceOp[][]): void {
  let replayed = savedText(tab, ending);
  let current = tab;
  for (const ops of edits) {
    replayed = applyDeltas(replayed, savedTextDeltas(current, ops, ending));
    current = applySourceOps(current, ops);
    expect(replayed).toBe(savedText(current, ending));
  }
}

describe('lineEndingOf', () => {
  it("reads the ending JupyterLab's context found when it loaded the file", () => {
    expect(lineEndingOf({ _lineEnding: '\r\n' })).toBe('\r\n');
    expect(lineEndingOf({ _lineEnding: '\r' })).toBe('\r');
  });

  it('is null for a file written as is, or a context without the field', () => {
    expect(lineEndingOf({ _lineEnding: null })).toBeNull();
    expect(lineEndingOf({})).toBeNull();
    expect(lineEndingOf({ _lineEnding: '\n' })).toBeNull();
    expect(lineEndingOf(null)).toBeNull();
  });
});

describe('savedText', () => {
  it('writes every line break with the ending, as JupyterLab saves', () => {
    expect(savedText('a\nb\n', '\r\n')).toBe('a\r\nb\r\n');
    expect(savedText('a\nb\n', '\r')).toBe('a\rb\r');
    expect(savedText('a\nb\n', null)).toBe('a\nb\n');
  });
});

describe('savedTextDeltas', () => {
  const edits: SourceOp[][] = [
    [{ retain: 2 }, { insert: 'X' }],
    [{ retain: 3 }, { insert: '\nnew line' }],
    // Joins two lines: the deleted `\n` is a whole `\r\n` (or `\r`) in the saved text.
    [{ retain: 1 }, { delete: 3 }],
    // Several edits in one change.
    [{ insert: 'top\n' }, { retain: 4 }, { delete: 1 }, { retain: 2 }, { insert: 'Y\n' }],
  ];

  it('replays a CRLF file exactly as saved, keeping the tab positions', () => {
    replaysAsSaved('ab\ncd\nef\n', '\r\n', edits);
  });

  it('keeps a lone \\r inside a CRLF file as an ordinary character', () => {
    replaysAsSaved('a\rb\ncd\r\nef', '\r\n', edits);
  });

  it('replays a lone-\\r file exactly as saved, all on line 0', () => {
    replaysAsSaved('ab\ncd\nef\n', '\r', edits);
    const deltas = savedTextDeltas('ab\ncd', [{ retain: 4 }, { insert: '\n' }], '\r');
    expect(deltas).toEqual([
      { range: { start: { line: 0, character: 4 }, end: { line: 0, character: 4 } }, text: '\r' },
    ]);
  });

  it('leaves a file without an ending as the tab has it', () => {
    replaysAsSaved('ab\ncd\n', null, edits);
  });

  it('replaces the whole text when it resynchronizes', () => {
    replaysAsSaved('ab\ncd', '\r\n', [[{ delete: 5 }, { insert: 'new\ntext\n' }]]);
  });
});

describe('savedSelectionRange', () => {
  const selection = { start: { line: 1, column: 1 }, end: { line: 2, column: 0 } };

  it('keeps the tab position for a CRLF file', () => {
    expect(savedSelectionRange('ab\ncd\nef', selection, '\r\n')).toEqual({
      start: { line: 1, character: 1 },
      end: { line: 2, character: 0 },
    });
  });

  it('is an offset on line 0 for a lone-\\r file', () => {
    expect(savedSelectionRange('ab\ncd\nef', selection, '\r')).toEqual({
      start: { line: 0, character: 4 },
      end: { line: 0, character: 6 },
    });
  });
});
