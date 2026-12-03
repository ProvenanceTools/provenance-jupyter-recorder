/** Tests for src/recorder/failure/disk-full-handler.ts. */

import { describe, expect, it } from 'vitest';
import type { EventKind, HashedEnvelope } from '../../../src/core/index';
import {
  BACKLOG_LIMIT_BYTES,
  CRITICAL_KINDS,
  DegradedMode,
  degradeReason,
} from '../../../src/recorder/failure/disk-full-handler';

const entry = (kind: EventKind, seq: number): HashedEnvelope =>
  ({ kind, seq, hash: `h${seq}` }) as unknown as HashedEnvelope;

describe('degradeReason', () => {
  it('degrades at once when the server says the disk is full, as VS Code does', () => {
    expect(degradeReason({ kind: 'write_failed', message: 'x', diskFull: true }, 0)).toBe(
      'disk_full',
    );
  });

  it('rides out brief failures: the writer keeps the lines and retries', () => {
    expect(
      degradeReason({ kind: 'write_failed', message: 'HTTP 502', diskFull: false }, 4096),
    ).toBe(null);
  });

  it('degrades once unwritten data passes the limit', () => {
    const problem = { kind: 'write_failed' as const, message: 'network down', diskFull: false };
    expect(degradeReason(problem, BACKLOG_LIMIT_BYTES)).toBe(null);
    expect(degradeReason(problem, BACKLOG_LIMIT_BYTES + 1)).toBe('write_backlog');
    expect(BACKLOG_LIMIT_BYTES).toBe(8 * 1024 * 1024);
  });

  it('ignores problems that are not failed writes', () => {
    expect(degradeReason({ kind: 'offset_lost', expected: 1, actual: 2 }, 1e9)).toBe(null);
  });
});

describe('DegradedMode', () => {
  it('keeps VS Code’s critical kinds', () => {
    expect([...CRITICAL_KINDS].sort()).toEqual([
      'chain.broken',
      'fs.external_change',
      'recorder.degraded',
      'recorder.recovered_from_corruption',
      'session.end',
      'session.start',
    ]);
  });

  it('enters once, telling the caller why', () => {
    const reasons: string[] = [];
    const mode = new DegradedMode({ onDegraded: (r) => reasons.push(r) });
    expect(mode.degraded).toBe(false);
    mode.enter('disk_full');
    mode.enter('write_backlog');
    expect(mode.degraded).toBe(true);
    expect(reasons).toEqual(['disk_full']);
  });

  it('keeps nothing before degrading', () => {
    const mode = new DegradedMode({ onDegraded: () => undefined });
    expect(mode.enqueue(entry('session.end', 1))).toBe(false);
    expect(mode.snapshot()).toEqual([]);
  });

  it('keeps critical entries and drops the rest once degraded', () => {
    const mode = new DegradedMode({ onDegraded: () => undefined });
    mode.enter('disk_full');
    expect(mode.enqueue(entry('doc.change', 1))).toBe(false);
    expect(mode.enqueue(entry('session.end', 2))).toBe(true);
    expect(mode.snapshot().map((e) => e.seq)).toEqual([2]);
  });

  it('drops the oldest entry when the ring is full', () => {
    const mode = new DegradedMode({ ringCapacity: 2, onDegraded: () => undefined });
    mode.enter('disk_full');
    for (const seq of [1, 2, 3]) mode.enqueue(entry('fs.external_change', seq));
    expect(mode.snapshot().map((e) => e.seq)).toEqual([2, 3]);
  });
});
