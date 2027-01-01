import { describe, expect, it } from 'vitest';
import { FixedClock, sha256Hex } from '../../../src/core/index';
import type { DocChangePayload, HashedEnvelope } from '../../../src/core/index';
import { createSessionHost } from '../../../src/recorder/session/session-host';
import { FileWiring } from '../../../src/recorder/wiring/file-editor-wiring';
import { ExpectedContentRegistry } from '../../../src/recorder/watch/expected-content';
import { applyDeltas, saveChecks } from '../../support/replay';

function setup() {
  const entries: HashedEnvelope[] = [];
  const host = createSessionHost({
    sessionId: 's',
    clock: new FixedClock(),
    onEntry: (e) => entries.push(e),
  });
  return { entries, wiring: new FileWiring(host) };
}

function replay(entries: HashedEnvelope[]): string {
  let text = (entries[0]!.data as { content: string }).content;
  for (const e of entries) {
    if (e.kind === 'doc.change') text = applyDeltas(text, (e.data as DocChangePayload).deltas);
  }
  return text;
}

describe('FileWiring', () => {
  it('records open, each edit, save and close, and the edits replay exactly', () => {
    const { entries, wiring } = setup();
    wiring.opened('a.py', 'x = 1\n');
    wiring.sourceChanged('a.py', [{ retain: 6 }, { insert: 'y' }], 'x = 1\ny');
    wiring.sourceChanged('a.py', [{ retain: 7 }, { insert: ' = 2' }], 'x = 1\ny = 2');
    wiring.saved('a.py', 'x = 1\ny = 2');
    wiring.closed('a.py');
    expect(entries.map((e) => e.kind)).toEqual([
      'doc.open',
      'doc.change',
      'doc.change',
      'doc.save',
      'doc.close',
    ]);
    expect(replay(entries)).toBe('x = 1\ny = 2');
    expect(entries[3]!.data).toEqual({ path: 'a.py', sha256: sha256Hex('x = 1\ny = 2') });
  });

  it('still records a save it cannot read back, with the hash of the text it holds', () => {
    const { entries, wiring } = setup();
    wiring.opened('a.py', 'x = 1');
    wiring.saved('a.py', null);
    expect(entries.map((e) => e.kind)).toEqual(['doc.open', 'doc.save']);
    expect(entries[1]!.data).toEqual({ path: 'a.py', sha256: sha256Hex('x = 1') });
  });

  it('skips a change it already has, and resynchronizes one that does not line up', () => {
    const { entries, wiring } = setup();
    wiring.opened('a.py', 'abc');
    wiring.sourceChanged('a.py', [{ retain: 3 }, { insert: 'd' }], 'abc');
    expect(entries).toHaveLength(1);
    wiring.sourceChanged('a.py', [{ insert: 'Z' }], 'totally different');
    wiring.sourceChanged('a.py', null, 'unreadable delta, whole text');
    expect(replay(entries)).toBe('unreadable delta, whole text');
  });

  it('ignores files that are not open', () => {
    const { entries, wiring } = setup();
    wiring.sourceChanged('b.py', [{ insert: 'x' }], 'x');
    wiring.selectionChanged('b.py', { start: { line: 0, column: 0 }, end: { line: 0, column: 0 } });
    wiring.saved('b.py', 'x');
    wiring.closed('b.py');
    expect(entries).toEqual([]);
  });

  it('records a selection in file coordinates', () => {
    const { entries, wiring } = setup();
    wiring.opened('a.py', 'x = 1\ny = 2\n');
    wiring.selectionChanged('a.py', { start: { line: 1, column: 0 }, end: { line: 1, column: 5 } });
    expect(entries[1]!.kind).toBe('selection.change');
    expect(entries[1]!.data).toEqual({
      path: 'a.py',
      range: { start: { line: 1, character: 0 }, end: { line: 1, character: 5 } },
      was_selection: true,
    });
  });
});

describe('FileWiring and the expected content', () => {
  const scope = { track: ['a.py'], ignore: [], attachments: [] };

  it('remembers the text a reviewed file opened and closed with, not each edit', () => {
    const expected = new ExpectedContentRegistry(scope);
    const host = createSessionHost({ sessionId: 's', clock: new FixedClock(), onEntry: () => {} });
    const wiring = new FileWiring(host, expected);
    wiring.opened('a.py', 'x');
    expect(expected.get('a.py')?.content).toBe('x');
    wiring.sourceChanged('a.py', [{ retain: 1 }, { insert: 'y' }], 'xy');
    expect(expected.get('a.py')?.content).toBe('x');
    wiring.closed('a.py');
    expect(expected.get('a.py')?.content).toBe('xy');
  });

  it('holds nothing for a file the manifest does not review', () => {
    const expected = new ExpectedContentRegistry(scope);
    const host = createSessionHost({ sessionId: 's', clock: new FixedClock(), onEntry: () => {} });
    const wiring = new FileWiring(host, expected);
    wiring.opened('other.py', 'x');
    wiring.closed('other.py');
    expect(expected.get('other.py')).toBeUndefined();
  });
});

describe('FileWiring: a change on disk while the file is open (Task 6.4)', () => {
  it('records Overwrite as the disk change, a re-anchoring doc.open and the save, which replay', () => {
    const { entries, wiring } = setup();
    wiring.opened('a.py', 'x = 1\n');
    wiring.sourceChanged('a.py', [{ retain: 6 }, { insert: 'y' }], 'x = 1\ny');
    wiring.diskChanged('a.py', 'from disk\n');
    // Nothing is recorded until the tab takes the disk version.
    expect(entries.map((e) => e.kind)).toEqual(['doc.open', 'doc.change']);
    wiring.saved('a.py', 'x = 1\ny');
    expect(entries.map((e) => e.kind)).toEqual([
      'doc.open',
      'doc.change',
      'fs.external_change',
      'doc.open',
      'doc.save',
    ]);
    expect(entries[2]!.data).toMatchObject({
      old_hash: sha256Hex('x = 1\ny'),
      new_hash: sha256Hex('from disk\n'),
      new_content: 'from disk\n',
    });
    expect(entries[3]!.data).toMatchObject({ sha256: sha256Hex('x = 1\ny'), content: 'x = 1\ny' });
    expect(saveChecks(entries, 'a.py', sha256Hex)).toEqual([true]);
  });

  it('records a disk version the tab never took after doc.close', () => {
    const { entries, wiring } = setup();
    wiring.opened('a.py', 'x');
    wiring.diskChanged('a.py', 'y');
    wiring.closed('a.py');
    expect(entries.map((e) => e.kind)).toEqual(['doc.open', 'doc.close', 'fs.external_change']);
    expect(entries[2]!.data).toMatchObject({ old_hash: sha256Hex('x'), new_hash: sha256Hex('y') });
  });

  it('ignores the echo of its own save', () => {
    const { entries, wiring } = setup();
    wiring.opened('a.py', 'x');
    wiring.sourceChanged('a.py', [{ retain: 1 }, { insert: 'y' }], 'xy');
    wiring.saved('a.py', 'xy');
    wiring.diskChanged('a.py', 'xy');
    wiring.closed('a.py');
    expect(entries.map((e) => e.kind)).toEqual(['doc.open', 'doc.change', 'doc.save', 'doc.close']);
  });
});

describe('FileWiring: a file with Windows line endings', () => {
  // JupyterLab's tab holds `\n`; the disk, and so the log, holds `\r\n`.
  it('records the file as saved, so its edits replay to the hash of each save', () => {
    const { entries, wiring } = setup();
    wiring.opened('a.py', 'x = 1\n', '\r\n');
    wiring.sourceChanged('a.py', [{ retain: 6 }, { insert: 'y\nz' }], 'x = 1\ny\nz');
    wiring.saved('a.py', 'x = 1\r\ny\r\nz');
    expect(entries[0]!.data).toMatchObject({
      sha256: sha256Hex('x = 1\r\n'),
      content: 'x = 1\r\n',
    });
    expect(replay(entries)).toBe('x = 1\r\ny\r\nz');
    expect(saveChecks(entries, 'a.py', sha256Hex)).toEqual([true]);
  });

  it('treats an unchanged disk as unchanged before the first save', () => {
    const { entries, wiring } = setup();
    wiring.opened('a.py', 'x\ny\n', '\r\n');
    wiring.diskChanged('a.py', 'x\r\ny\r\n');
    wiring.closed('a.py');
    expect(entries.map((e) => e.kind)).toEqual(['doc.open', 'doc.close']);
  });

  it('remembers the file as saved for comparing with the disk after it closes', () => {
    const expected = new ExpectedContentRegistry({ track: ['a.py'], ignore: [], attachments: [] });
    const host = createSessionHost({ sessionId: 's', clock: new FixedClock(), onEntry: () => {} });
    const wiring = new FileWiring(host, expected);
    wiring.opened('a.py', 'x\n', '\r\n');
    wiring.closed('a.py');
    expect(expected.get('a.py')?.content).toBe('x\r\n');
  });

  it('records a revert from the disk with the ending it loaded, as the disk has it', () => {
    const { entries, wiring } = setup();
    wiring.opened('a.py', 'x\n', '\r\n');
    wiring.diskChanged('a.py', 'y\ny\n');
    expect(wiring.reverted('a.py', [{ delete: 2 }, { insert: 'y\ny\n' }], 'y\ny\n', null)).toBe(
      true,
    );
    expect(entries[1]!.data).toMatchObject({
      old_hash: sha256Hex('x\r\n'),
      new_hash: sha256Hex('y\ny\n'),
      new_content: 'y\ny\n',
    });
    wiring.saved('a.py', 'y\ny\n');
    expect(saveChecks(entries, 'a.py', sha256Hex)).toEqual([true]);
  });
});
