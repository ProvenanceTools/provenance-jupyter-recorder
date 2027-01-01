/**
 * Degraded mode when the server cannot write the log.
 *
 * Ported from VS Code's `failure/disk-full-handler.ts` (recorder PRD §4.8, disk-full row):
 * once degraded, only the critical event kinds are kept, in a fixed in-memory ring (oldest
 * dropped first), everything else is dropped, `recorder.degraded` is emitted once, and there is
 * no recovery until the page reloads. Decided for 7.7 (2026-12-02): the same as VS Code.
 *
 * **One difference JupyterLab forces: what starts it.** VS Code degrades on the first write
 * error, which on a local disk means the disk is full. Here writes go over HTTP, brief failures
 * are normal (a server restart, a network blip), and `SessionWriter` already keeps failed lines
 * and retries them without loss. So degraded mode starts only when the server says the disk or
 * quota is full, or when unwritten log data passes `BACKLOG_LIMIT_BYTES`, so a server that is
 * gone for good cannot grow the page's memory without bound.
 */

import type { EventKind, HashedEnvelope } from '../../core/index';
import type { WriterProblem } from '../io/session-writer';

/** Event kinds kept in degraded mode, as in VS Code. All others are dropped. */
export const CRITICAL_KINDS: ReadonlySet<EventKind> = new Set<EventKind>([
  'session.start',
  'session.end',
  'fs.external_change',
  'chain.broken',
  'recorder.degraded',
  'recorder.recovered_from_corruption',
]);

export const DEFAULT_RING_CAPACITY = 256;

/** 8 MiB: hours of typing, far beyond any brief outage. */
export const BACKLOG_LIMIT_BYTES = 8 * 1024 * 1024;

export type DegradeReason = 'disk_full' | 'write_backlog';

/** Whether a write problem should start degraded mode, and why. Pure. */
export function degradeReason(
  problem: WriterProblem,
  unwrittenBytes: number,
  limitBytes = BACKLOG_LIMIT_BYTES,
): DegradeReason | null {
  if (problem.kind !== 'write_failed') return null;
  if (problem.diskFull) return 'disk_full';
  return unwrittenBytes > limitBytes ? 'write_backlog' : null;
}

export interface DegradedModeDeps {
  /** Capacity of the critical-only ring (entries). Default 256, as in VS Code. */
  ringCapacity?: number;
  /** Called once, on the transition: emit `recorder.degraded` and tell the student. */
  onDegraded: (reason: DegradeReason) => void;
}

export class DegradedMode {
  private isDegraded = false;
  private readonly ring: HashedEnvelope[] = [];
  private readonly ringCapacity: number;

  constructor(private readonly deps: DegradedModeDeps) {
    this.ringCapacity = deps.ringCapacity ?? DEFAULT_RING_CAPACITY;
  }

  get degraded(): boolean {
    return this.isDegraded;
  }

  /** Enter degraded mode. Idempotent: only the first call has any effect. */
  enter(reason: DegradeReason): void {
    if (this.isDegraded) return;
    this.isDegraded = true;
    // The `recorder.degraded` this emits comes back through enqueue(), as a critical kind.
    this.deps.onDegraded(reason);
  }

  /** In degraded mode, keep a critical entry (evicting the oldest when full). True if kept. */
  enqueue(entry: HashedEnvelope): boolean {
    if (!this.isDegraded || !CRITICAL_KINDS.has(entry.kind)) return false;
    if (this.ring.length >= this.ringCapacity) this.ring.shift();
    this.ring.push(entry);
    return true;
  }

  /** A copy of the ring's contents. */
  snapshot(): HashedEnvelope[] {
    return [...this.ring];
  }
}
