/**
 * Tests for src/recorder/watch/save-time-checker.ts: the Overwrite path of Task 6.4.
 */

import { describe, expect, it } from 'vitest';
import { FixedClock, sha256Hex } from '../../../src/core/index';
import type { HashedEnvelope } from '../../../src/core/index';
import { docOpenPayload } from '../../../src/recorder/events/doc-events';
import { createSessionHost } from '../../../src/recorder/session/session-host';
import { TabDiskState } from '../../../src/recorder/watch/external-change-coordinator';
import { recordSave } from '../../../src/recorder/watch/save-time-checker';

function setup() {
  const entries: HashedEnvelope[] = [];
  const host = createSessionHost({
    sessionId: 's',
    clock: new FixedClock(),
    onEntry: (e) => entries.push(e),
  });
  return { entries, host };
}

const reopen = () => docOpenPayload('a.py', 'tab');

describe('recordSave', () => {
  it('records an ordinary doc.save when nothing changed on disk', () => {
    const { entries, host } = setup();
    recordSave(host, 'a.py', 'tab', sha256Hex('tab'), new TabDiskState(sha256Hex('old')), reopen);
    expect(entries.map((e) => [e.kind, e.data])).toEqual([
      ['doc.save', { path: 'a.py', sha256: sha256Hex('tab') }],
    ]);
  });

  it('records an Overwrite as the disk change, a re-anchoring doc.open, then the save', () => {
    const { entries, host } = setup();
    const disk = new TabDiskState(sha256Hex('old'));
    disk.saw({ content: 'disk' });
    recordSave(host, 'a.py', 'tab', sha256Hex('tab'), disk, reopen);
    expect(entries.map((e) => e.kind)).toEqual(['fs.external_change', 'doc.open', 'doc.save']);
    expect(entries[0]!.data).toMatchObject({
      operation: 'modify',
      old_hash: sha256Hex('tab'),
      new_hash: sha256Hex('disk'),
      new_content: 'disk',
    });
    expect(entries[1]!.data).toEqual({
      path: 'a.py',
      sha256: sha256Hex('tab'),
      line_count: 1,
      content: 'tab',
    });
    expect(entries[2]!.data).toEqual({ path: 'a.py', sha256: sha256Hex('tab') });
  });

  it('records an Overwrite of a file deleted on disk the same way', () => {
    const { entries, host } = setup();
    const disk = new TabDiskState(sha256Hex('old'));
    disk.saw({ content: null });
    recordSave(host, 'a.py', 'tab', sha256Hex('tab'), disk, reopen);
    expect(entries.map((e) => e.kind)).toEqual(['fs.external_change', 'doc.open', 'doc.save']);
    expect(entries[0]!.data).toMatchObject({ operation: 'delete', new_hash: '' });
  });

  it('treats the watcher seeing the save itself first as no change', () => {
    const { entries, host } = setup();
    const disk = new TabDiskState(sha256Hex('old'));
    disk.saw({ content: 'tab' });
    recordSave(host, 'a.py', 'tab', sha256Hex('tab'), disk, reopen);
    expect(entries.map((e) => e.kind)).toEqual(['doc.save']);
  });

  it('knows the saved version afterwards, so its echo is not held', () => {
    const { host } = setup();
    const disk = new TabDiskState(sha256Hex('old'));
    recordSave(host, 'a.py', 'tab', sha256Hex('tab'), disk, reopen);
    disk.saw({ content: 'tab' });
    expect(disk.take()).toBeNull();
  });
});
