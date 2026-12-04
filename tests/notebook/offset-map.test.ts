import { describe, expect, it } from 'vitest';
import { OffsetMap, countNewlines, positionInSource } from '../../src/notebook/offset-map';
import type { CellSource } from '../../src/notebook/text-view';

const cells: CellSource[] = [
  { id: 'a', cell_type: 'code', source: 'x = 1\ny = 2' },
  { id: 'b', cell_type: 'markdown', source: '' },
  { id: 'c', cell_type: 'code', source: 'z' },
];

describe('countNewlines and positionInSource', () => {
  it('counts newlines before an offset', () => {
    expect(countNewlines('a\nb\nc')).toBe(2);
    expect(countNewlines('a\nb\nc', 2)).toBe(1);
  });

  it('maps an offset to a line and character', () => {
    expect(positionInSource('x = 1\ny = 2', 0)).toEqual({ line: 0, character: 0 });
    expect(positionInSource('x = 1\ny = 2', 8)).toEqual({ line: 1, character: 2 });
  });

  // analysis-core splits lines only on \n when it replays edits (applyDocChange, and check 7's
  // line starts), so \r is an ordinary character here too: it ends no line and is counted as a
  // character of the line it is on (request 2).
  it('counts lines only at \\n: a \\r in \\r\\n is the last character of its line', () => {
    const source = 'a = 1\r\nb = 2';
    expect(countNewlines(source)).toBe(1);
    expect(positionInSource(source, 5)).toEqual({ line: 0, character: 5 });
    expect(positionInSource(source, 6)).toEqual({ line: 0, character: 6 });
    expect(positionInSource(source, 7)).toEqual({ line: 1, character: 0 });
  });

  it('counts lines only at \\n: a lone \\r ends no line', () => {
    const source = 'b = 2\rc = 3\nd';
    expect(countNewlines(source)).toBe(1);
    expect(positionInSource(source, 6)).toEqual({ line: 0, character: 6 });
    expect(positionInSource(source, 12)).toEqual({ line: 1, character: 0 });
  });
});

describe('OffsetMap', () => {
  it('finds each block start line', () => {
    const map = new OffsetMap(cells);
    expect([0, 1, 2, 3].map((i) => map.blockStartLine(i))).toEqual([0, 3, 5, 7]);
  });

  it('places source positions one line below the header', () => {
    const map = new OffsetMap(cells);
    expect(map.viewPosition(2, 'z', 1)).toEqual({ line: 6, character: 1 });
  });

  it('does not count a \\r as a line when placing later cells', () => {
    const withCr: CellSource[] = [
      { id: 'a', cell_type: 'code', source: 'x = 1\r\ny = 2\rz' },
      { id: 'b', cell_type: 'code', source: 'w' },
    ];
    expect(new OffsetMap(withCr).blockStartLine(1)).toBe(3);
  });

  it('follows newline changes in one cell', () => {
    const map = new OffsetMap(cells);
    map.updateCell(0, 'x = 1');
    expect(map.blockStartLine(2)).toBe(4);
  });
});
