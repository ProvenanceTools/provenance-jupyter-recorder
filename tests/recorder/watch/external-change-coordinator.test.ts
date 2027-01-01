/**
 * Tests for src/recorder/watch/external-change-coordinator.ts.
 */

import { describe, expect, it } from 'vitest';
import { FixedClock, sha256Hex } from '../../../src/core/index';
import type { HashedEnvelope } from '../../../src/core/index';
import { createSessionHost } from '../../../src/recorder/session/session-host';
import {
  TabDiskState,
  recordDiskAfterClose,
  tabToDiskChange,
} from '../../../src/recorder/watch/external-change-coordinator';
import {
  ExpectedContentRegistry,
  rememberContent,
} from '../../../src/recorder/watch/expected-content';

describe('TabDiskState', () => {
  it('holds a disk version that differs from what the tab knows', () => {
    const disk = new TabDiskState(sha256Hex('tab'));
    disk.saw({ content: 'disk' });
    expect(disk.take()).toEqual({ content: 'disk' });
    expect(disk.take()).toBeNull();
  });

  it('holds only the last version', () => {
    const disk = new TabDiskState(sha256Hex('tab'));
    disk.saw({ content: 'first' });
    disk.saw({ content: null });
    expect(disk.take()).toEqual({ content: null });
  });

  it('drops what it held when the disk is back to what the tab knows', () => {
    const disk = new TabDiskState(sha256Hex('tab'));
    disk.saw({ content: 'disk' });
    disk.saw({ content: 'tab' });
    expect(disk.take()).toBeNull();
  });

  it('knows the new disk version once tab and disk agree, so the save’s echo is not held', () => {
    const disk = new TabDiskState(sha256Hex('tab'));
    disk.saw({ content: 'disk' });
    disk.settled(sha256Hex('saved'));
    expect(disk.take()).toBeNull();
    disk.saw({ content: 'saved' });
    expect(disk.take()).toBeNull();
  });
});

describe('tabToDiskChange', () => {
  it('goes from the tab’s content to the disk version, with the disk content inlined', () => {
    expect(tabToDiskChange('a.py', 'tab', { content: 'disk!' })).toEqual({
      path: 'a.py',
      operation: 'modify',
      old_hash: sha256Hex('tab'),
      new_hash: sha256Hex('disk!'),
      diff_size: 2,
      new_content_size: 5,
      new_content: 'disk!',
    });
  });

  it('is a delete when the file is gone', () => {
    expect(tabToDiskChange('a.py', 'tab', { content: null })).toEqual({
      path: 'a.py',
      operation: 'delete',
      old_hash: sha256Hex('tab'),
      new_hash: '',
      diff_size: 3,
    });
  });

  it('is nothing when they are the same', () => {
    expect(tabToDiskChange('a.py', 'same', { content: 'same' })).toBeNull();
  });
});

describe('recordDiskAfterClose', () => {
  function setup() {
    const entries: HashedEnvelope[] = [];
    const host = createSessionHost({
      sessionId: 's',
      clock: new FixedClock(),
      onEntry: (e) => entries.push(e),
    });
    const expected = new ExpectedContentRegistry({ track: ['a.py'], ignore: [], attachments: [] });
    rememberContent(expected, 'a.py', 'tab');
    return { entries, host, expected };
  }

  it('records the held version against the tab’s last content, and expects it from then on', () => {
    const { entries, host, expected } = setup();
    const disk = new TabDiskState(sha256Hex('loaded'));
    disk.saw({ content: 'disk' });
    recordDiskAfterClose(host, expected, 'a.py', 'tab', disk);
    expect(entries.map((e) => e.kind)).toEqual(['fs.external_change']);
    expect(entries[0]!.data).toMatchObject({
      old_hash: sha256Hex('tab'),
      new_hash: sha256Hex('disk'),
    });
    expect(expected.get('a.py')?.content).toBe('disk');
  });

  it('forgets a file deleted while it was open', () => {
    const { entries, host, expected } = setup();
    const disk = new TabDiskState(sha256Hex('loaded'));
    disk.saw({ content: null });
    recordDiskAfterClose(host, expected, 'a.py', 'tab', disk);
    expect(entries[0]!.data).toMatchObject({ operation: 'delete' });
    expect(expected.get('a.py')).toBeUndefined();
  });

  it('records nothing when nothing is held', () => {
    const { entries, host, expected } = setup();
    recordDiskAfterClose(host, expected, 'a.py', 'tab', new TabDiskState(sha256Hex('tab')));
    expect(entries).toEqual([]);
  });
});
