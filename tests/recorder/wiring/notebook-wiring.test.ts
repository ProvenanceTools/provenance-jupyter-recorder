import { describe, expect, it } from 'vitest';
import {
  FixedClock,
  parseEntries,
  serializeEntry,
  sha256Hex,
  validateChain,
} from '../../../src/core/index';
import type { DocChangePayload, HashedEnvelope } from '../../../src/core/index';
import { textView, type CellSource } from '../../../src/notebook/text-view';
import { createSessionHost } from '../../../src/recorder/session/session-host';
import { MAX_INLINE_BYTES, NotebookWiring } from '../../../src/recorder/wiring/notebook-wiring';
import { ExpectedContentRegistry } from '../../../src/recorder/watch/expected-content';
import { applyDeltas, saveChecks } from '../../support/replay';

function setup() {
  const clock = new FixedClock(0, new Date('2026-11-13T00:00:00.000Z'));
  const entries: HashedEnvelope[] = [];
  const host = createSessionHost({ sessionId: 's', clock, onEntry: (e) => entries.push(e) });
  return { clock, entries, wiring: new NotebookWiring(host) };
}

const cells: CellSource[] = [
  { id: 'a', cell_type: 'code', source: 'x = 1' },
  { id: 'b', cell_type: 'markdown', source: '## Q2' },
];

const savedJson = (list: CellSource[]): string =>
  JSON.stringify({
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {},
    cells: list.map((c) => ({ ...c, metadata: {}, outputs: [] })),
  });

describe('NotebookWiring', () => {
  it('opens a notebook with the view inlined, its hash and line count', () => {
    const { entries, wiring } = setup();
    expect(wiring.opened('hw.ipynb', cells)).toEqual({ ok: true });
    const view = textView(cells);
    expect(entries[0]!.kind).toBe('doc.open');
    expect(entries[0]!.data).toEqual({
      path: 'hw.ipynb',
      sha256: sha256Hex(view),
      line_count: view.split('\n').length,
      content: view,
    });
  });

  it('marks a view over the inline limit as truncated instead of inlining it', () => {
    const { entries, wiring } = setup();
    wiring.opened('big.ipynb', [
      { id: 'a', cell_type: 'code', source: 'x'.repeat(MAX_INLINE_BYTES) },
    ]);
    const data = entries[0]!.data as Record<string, unknown>;
    expect(data['truncated']).toBe(true);
    expect('content' in data).toBe(false);
  });

  it('does not record a notebook without cell ids, and does not throw', () => {
    const { entries, wiring } = setup();
    expect(wiring.opened('old.ipynb', [{ id: '', cell_type: 'code', source: '' }])).toEqual({
      ok: false,
      reason: 'missing_cell_id',
    });
    expect(entries).toHaveLength(0);
  });

  it('records one doc.change per keystroke, in view coordinates', () => {
    const { entries, wiring } = setup();
    wiring.opened('hw.ipynb', cells);
    wiring.sourceChanged('hw.ipynb', 'a', [{ retain: 5 }, { insert: '0' }]);
    expect(entries[1]!.kind).toBe('doc.change');
    expect(entries[1]!.data).toEqual({
      path: 'hw.ipynb',
      deltas: [
        { range: { start: { line: 1, character: 5 }, end: { line: 1, character: 5 } }, text: '0' },
      ],
      source: 'typed',
    });
  });

  it('records the hash of the saved view on save', () => {
    const { entries, wiring } = setup();
    wiring.opened('hw.ipynb', cells);
    wiring.saved('hw.ipynb', savedJson(cells));
    expect(entries[1]!.data).toEqual({ path: 'hw.ipynb', sha256: sha256Hex(textView(cells)) });
  });

  it('still records a save it cannot read back, with the hash of the view it holds', () => {
    const { entries, wiring } = setup();
    wiring.opened('hw.ipynb', cells);
    wiring.saved('hw.ipynb', null);
    wiring.saved('hw.ipynb', 'not a notebook');
    expect(entries.map((e) => e.kind)).toEqual(['doc.open', 'doc.save', 'doc.save']);
    const expected = { path: 'hw.ipynb', sha256: sha256Hex(textView(cells)) };
    expect(entries[1]!.data).toEqual(expected);
    expect(entries[2]!.data).toEqual(expected);
  });

  it('ignores events for notebooks that are not open', () => {
    const { entries, wiring } = setup();
    wiring.sourceChanged('other.ipynb', 'a', [{ insert: 'x' }]);
    wiring.cellsChanged('other.ipynb', cells);
    wiring.selectionChanged('other.ipynb', 'a', {
      start: { line: 0, column: 0 },
      end: { line: 0, column: 0 },
    });
    wiring.saved('other.ipynb', savedJson(cells));
    wiring.closed('other.ipynb');
    expect(entries).toHaveLength(0);
  });

  it('records a selection in view coordinates, and ignores one in an unknown cell', () => {
    const { entries, wiring } = setup();
    wiring.opened('hw.ipynb', cells);
    const cursor = { start: { line: 0, column: 2 }, end: { line: 0, column: 2 } };
    wiring.selectionChanged('hw.ipynb', 'b', cursor);
    wiring.selectionChanged('hw.ipynb', 'gone', cursor);
    expect(entries.map((e) => e.kind)).toEqual(['doc.open', 'selection.change']);
    expect(entries[1]!.data).toEqual({
      path: 'hw.ipynb',
      range: { start: { line: 3, character: 2 }, end: { line: 3, character: 2 } },
      was_selection: false,
    });
  });

  it('emits only doc.* kinds that log-core defines', () => {
    const { entries, wiring } = setup();
    wiring.opened('hw.ipynb', cells);
    wiring.sourceChanged('hw.ipynb', 'b', [{ retain: 2 }, { delete: 1 }]);
    wiring.cellsChanged('hw.ipynb', [cells[1]!, cells[0]!]);
    wiring.saved('hw.ipynb', savedJson(cells));
    wiring.closed('hw.ipynb');
    expect(entries.map((e) => e.kind)).toEqual([
      'doc.open',
      'doc.change',
      'doc.change',
      'doc.save',
      'doc.close',
    ]);
  });
});

describe('NotebookWiring output is a valid Provenance log', () => {
  it('parses with log-core, chain-validates, and replays to the final view', () => {
    const { clock, entries, wiring } = setup();
    wiring.opened('hw.ipynb', cells);
    let current = cells.map((c) => ({ ...c }));
    for (const ch of 'y = 2\n') {
      const at = current[0]!.source.length;
      wiring.sourceChanged('hw.ipynb', 'a', [{ retain: at }, { insert: ch }]);
      current[0]!.source += ch;
      clock.advance(120);
    }
    current = [...current, { id: 'c', cell_type: 'code', source: 'print(x)' }];
    wiring.cellsChanged('hw.ipynb', current);
    wiring.saved('hw.ipynb', savedJson(current));
    wiring.closed('hw.ipynb');

    const ndjson = entries.map((e) => serializeEntry(e)).join('');
    const parsed = parseEntries(ndjson);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(validateChain(parsed.value).ok).toBe(true);

    let view = (entries[0]!.data as { content: string }).content;
    for (const entry of parsed.value) {
      if (entry.kind === 'doc.change')
        view = applyDeltas(view, (entry.data as DocChangePayload).deltas);
    }
    expect(view).toBe(textView(current));
    const save = parsed.value.find((e) => e.kind === 'doc.save')!;
    expect((save.data as { sha256: string }).sha256).toBe(sha256Hex(view));
  });
});

describe('NotebookWiring resynchronization', () => {
  it('skips a change it already has, and replaces a cell whose change does not line up', () => {
    const { entries, wiring } = setup();
    wiring.opened('hw.ipynb', cells);
    wiring.sourceChanged('hw.ipynb', 'a', [{ retain: 5 }, { insert: '0' }], 'x = 1');
    expect(entries).toHaveLength(1);
    wiring.sourceChanged('hw.ipynb', 'a', [{ insert: 'wrong' }], 'x = 10');
    wiring.sourceChanged('hw.ipynb', 'b', null, '## Q3');
    let view = (entries[0]!.data as { content: string }).content;
    for (const e of entries.slice(1)) view = applyDeltas(view, (e.data as DocChangePayload).deltas);
    expect(view).toBe(
      textView([
        { id: 'a', cell_type: 'code', source: 'x = 10' },
        { id: 'b', cell_type: 'markdown', source: '## Q3' },
      ]),
    );
  });
});

describe('NotebookWiring: cell runs', () => {
  function runSetup(recordRuns = true) {
    const clock = new FixedClock(0, new Date('2026-11-13T00:00:00.000Z'));
    const entries: HashedEnvelope[] = [];
    const host = createSessionHost({ sessionId: 's', clock, onEntry: (e) => entries.push(e) });
    const runs = recordRuns ? { elapsedMs: () => clock.now() } : null;
    const wiring = new NotebookWiring(host, null, runs);
    wiring.opened('hw.ipynb', cells);
    entries.length = 0;
    return { clock, entries, wiring };
  }

  const stdout = (text: string): unknown => ({ output_type: 'stream', name: 'stdout', text });
  const ok = { kind: 'executed', success: true } as const;

  it('records a run when it ends, started when it was scheduled', () => {
    const { clock, entries, wiring } = runSetup();
    clock.advance(1000);
    wiring.runScheduled('hw.ipynb', 'a', 'x = 1');
    clock.advance(250);
    wiring.runEnded('hw.ipynb', 'a', ok, { executionCount: 1, outputs: [stdout('1\n')] });

    expect(entries.map((e) => e.kind)).toEqual(['cell.execute']);
    const entry = entries[0]!;
    expect(entry.t).toBe(1250);
    expect(entry.data).toMatchObject({
      path: 'hw.ipynb',
      cell_id: 'a',
      source_sha256: sha256Hex('x = 1'),
      execution_count: 1,
      started_t: 1000,
      status: 'ok',
      output_count: 1,
    });
  });

  it('ignores a run end with no scheduled run, as for a Markdown cell rendering', () => {
    const { entries, wiring } = runSetup();
    expect(wiring.runEnded('hw.ipynb', 'b', ok, { executionCount: null, outputs: [] })).toBe(null);
    expect(entries).toEqual([]);
  });

  it('ends two runs of the same cell in the order they were scheduled', () => {
    const { entries, wiring } = runSetup();
    wiring.runScheduled('hw.ipynb', 'a', 'first');
    wiring.runScheduled('hw.ipynb', 'a', 'second');
    wiring.runEnded('hw.ipynb', 'a', ok, { executionCount: 1, outputs: [] });
    wiring.runEnded('hw.ipynb', 'a', ok, { executionCount: 2, outputs: [] });
    expect(entries.map((e) => (e.data as { source_sha256: string }).source_sha256)).toEqual([
      sha256Hex('first'),
      sha256Hex('second'),
    ]);
  });

  it('records abandoned runs as aborted, oldest first, and only once', () => {
    const { entries, wiring } = runSetup();
    wiring.runScheduled('hw.ipynb', 'a', 'x = 1');
    wiring.runScheduled('hw.ipynb', 'b', 'y = 2');
    const problems = wiring.runsAbandoned('hw.ipynb', (id) => ({
      executionCount: null,
      outputs: id === 'a' ? [stdout('partial\n')] : [],
    }));
    expect(problems).toEqual([]);
    expect(entries.map((e) => e.data)).toMatchObject([
      { cell_id: 'a', status: 'aborted', output_count: 1 },
      { cell_id: 'b', status: 'aborted', output_count: 0 },
    ]);
    // Already recorded: a late end for either is not a second record.
    wiring.runEnded('hw.ipynb', 'a', ok, { executionCount: 1, outputs: [] });
    expect(wiring.runsAbandoned('hw.ipynb', () => ({ executionCount: null, outputs: [] }))).toEqual(
      [],
    );
    expect(entries).toHaveLength(2);
  });

  it('records outputs cleared without a run as one event', () => {
    const { entries, wiring } = runSetup();
    wiring.outputsCleared('hw.ipynb', ['a', 'b']);
    wiring.outputsCleared('hw.ipynb', []);
    wiring.outputsCleared('other.ipynb', ['a']);
    expect(entries.map((e) => [e.kind, e.data])).toEqual([
      ['cell.outputs_clear', { path: 'hw.ipynb', cell_ids: ['a', 'b'] }],
    ]);
  });

  it('returns the problem, and records nothing, when an output cannot be digested', () => {
    const { entries, wiring } = runSetup();
    wiring.runScheduled('hw.ipynb', 'a', 'x');
    expect(wiring.runEnded('hw.ipynb', 'a', ok, { executionCount: 1, outputs: [{}] })).toBe(
      'not_an_output',
    );
    wiring.runScheduled('hw.ipynb', 'b', 'y');
    expect(
      wiring.runsAbandoned('hw.ipynb', () => ({ executionCount: null, outputs: [{}] })),
    ).toEqual([{ cellId: 'b', problem: 'not_an_output' }]);
    expect(entries).toEqual([]);
  });

  it('does no run work at all when the capture policy turns runs off', () => {
    const { entries, wiring } = runSetup(false);
    const unread = {
      executionCount: 1,
      get outputs(): unknown[] {
        throw new Error('outputs read with runs off');
      },
    };
    wiring.runScheduled('hw.ipynb', 'a', 'x = 1');
    wiring.runEnded('hw.ipynb', 'a', ok, unread);
    wiring.runsAbandoned('hw.ipynb', () => unread);
    wiring.outputsCleared('hw.ipynb', ['a']);
    expect(entries).toEqual([]);
  });

  it('drops pending runs when the notebook closes', () => {
    const { entries, wiring } = runSetup();
    wiring.runScheduled('hw.ipynb', 'a', 'x = 1');
    wiring.closed('hw.ipynb');
    wiring.runEnded('hw.ipynb', 'a', ok, { executionCount: 1, outputs: [] });
    expect(entries.map((e) => e.kind)).toEqual(['doc.close']);
  });
});

describe('NotebookWiring and the expected content', () => {
  it('remembers the view a reviewed notebook opened and closed with', () => {
    const expected = new ExpectedContentRegistry({
      track: ['nb.ipynb'],
      ignore: [],
      attachments: [],
    });
    const host = createSessionHost({ sessionId: 's', clock: new FixedClock(), onEntry: () => {} });
    const wiring = new NotebookWiring(host, expected);
    wiring.opened('nb.ipynb', cells);
    expect(expected.get('nb.ipynb')?.content).toBe(textView(cells));
    wiring.sourceChanged('nb.ipynb', 'a', [{ retain: 5 }, { insert: '0' }], 'x = 10');
    wiring.closed('nb.ipynb');
    expect(expected.get('nb.ipynb')?.content).toBe(
      textView([{ ...cells[0]!, source: 'x = 10' }, cells[1]!]),
    );
  });
});

describe('NotebookWiring: a change on disk while the notebook is open (Task 6.4)', () => {
  it('records Overwrite in views, and the save replays to its hash', () => {
    const { entries, wiring } = setup();
    wiring.opened('hw.ipynb', cells);
    wiring.sourceChanged('hw.ipynb', 'a', [{ retain: 5 }, { insert: '0' }], 'x = 10');
    const tab = [{ ...cells[0]!, source: 'x = 10' }, cells[1]!];
    const disk = textView([{ ...cells[0]!, source: 'x = 99' }, cells[1]!]);
    wiring.diskChanged('hw.ipynb', disk);
    wiring.saved('hw.ipynb', savedJson(tab));
    expect(entries.map((e) => e.kind)).toEqual([
      'doc.open',
      'doc.change',
      'fs.external_change',
      'doc.open',
      'doc.save',
    ]);
    expect(entries[2]!.data).toMatchObject({
      old_hash: sha256Hex(textView(tab)),
      new_hash: sha256Hex(disk),
      new_content: disk,
    });
    expect(saveChecks(entries, 'hw.ipynb', sha256Hex)).toEqual([true]);
  });

  it('records a disk version the tab never took after doc.close', () => {
    const { entries, wiring } = setup();
    wiring.opened('hw.ipynb', cells);
    wiring.diskChanged('hw.ipynb', null);
    wiring.closed('hw.ipynb');
    expect(entries.map((e) => e.kind)).toEqual(['doc.open', 'doc.close', 'fs.external_change']);
    expect(entries[2]!.data).toMatchObject({
      operation: 'delete',
      old_hash: sha256Hex(textView(cells)),
    });
  });
});

describe('NotebookWiring: language (request 9)', () => {
  it('puts the current language on the doc.open that re-anchors an Overwrite save', () => {
    const { entries, wiring } = setup();
    wiring.opened('hw.ipynb', cells, 'R');
    wiring.languageChanged('hw.ipynb', 'python');
    wiring.diskChanged('hw.ipynb', textView([{ ...cells[0]!, source: 'x = 99' }, cells[1]!]));
    wiring.saved('hw.ipynb', savedJson(cells));
    const opens = entries.filter((e) => e.kind === 'doc.open');
    expect(opens.map((e) => (e.data as { language?: string }).language)).toEqual(['R', 'python']);
  });

  it('records the language on doc.open, and leaves it out when there is none', () => {
    const { entries, wiring } = setup();
    wiring.opened('r.ipynb', cells, 'R');
    wiring.opened('none.ipynb', cells);
    expect(entries.map((e) => (e.data as { language?: string }).language)).toEqual([
      'R',
      undefined,
    ]);
    expect('language' in entries[1]!.data).toBe(false);
  });

  it('records doc.language only when the language changes, with null for none', () => {
    const { entries, wiring } = setup();
    wiring.opened('hw.ipynb', cells, 'python');
    wiring.languageChanged('hw.ipynb', 'python');
    wiring.languageChanged('hw.ipynb', 'julia');
    wiring.languageChanged('hw.ipynb', 'julia');
    wiring.languageChanged('hw.ipynb', undefined);
    wiring.languageChanged('other.ipynb', 'R');
    expect(entries.slice(1).map((e) => [e.kind, e.data])).toEqual([
      ['doc.language', { path: 'hw.ipynb', language: 'julia' }],
      ['doc.language', { path: 'hw.ipynb', language: null }],
    ]);
  });

  it('records a language that appears after an open without one', () => {
    const { entries, wiring } = setup();
    wiring.opened('hw.ipynb', cells);
    wiring.languageChanged('hw.ipynb', undefined);
    wiring.languageChanged('hw.ipynb', 'python');
    expect(entries.slice(1).map((e) => e.data)).toEqual([{ path: 'hw.ipynb', language: 'python' }]);
  });
});
