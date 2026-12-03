/** Tests for src/recorder/failure/degraded-notifier.ts. */

import { describe, expect, it } from 'vitest';
import { degradedMessage, degradedNotifier } from '../../../src/recorder/failure/degraded-notifier';

describe('degradedNotifier', () => {
  it('warns once, however many sessions degrade', () => {
    const shown: string[] = [];
    const notify = degradedNotifier((m) => shown.push(m));
    notify('disk_full');
    notify('disk_full');
    notify('write_backlog');
    expect(shown).toEqual([degradedMessage('disk_full')]);
  });

  it('words a full disk as VS Code does, with a reload instead of a restart', () => {
    expect(degradedMessage('disk_full')).toBe(
      'Disk full — Provenance recording is degraded. Free space, then reload the page.',
    );
  });

  it('tells the student to wait for the server when the log cannot be sent', () => {
    expect(degradedMessage('write_backlog')).toContain('Jupyter server is reachable again');
  });
});
