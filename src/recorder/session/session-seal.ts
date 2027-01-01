/**
 * One session's rolling seal: when it rolls, and what each roll is given. Ported from the VS
 * Code recorder's `session/session-registry.ts`, which drives the same scheduler
 * (`io/rolling-seal-scheduler.ts`, imported unchanged through `src/vscode-recorder/`).
 *
 * When it rolls, as in VS Code:
 * - at session start, once `.gitattributes` is in place, so a session is sealed from its first
 *   entry;
 * - after each checkpoint lands in `.slog.meta`, at most once a minute, deferred rather than
 *   dropped;
 * - about a second after the last `doc.save` of a burst, ignoring the minute;
 * - once more at session end, with `final: true`, after `session.end` is written and the last
 *   checkpoint has landed. Best effort: a page that closes may not finish it, and the last
 *   non-final seal stands, which the analyzer reads as a prefix.
 *
 * Every roll first flushes the log, so the seal's hash covers every entry chained so far.
 *
 * Two differences from VS Code:
 * - The seal is always enabled. VS Code turns it off for `submission: "bundle"` manifests, which
 *   have a classic seal step; provjup has none, so the rolling seal is its only seal.
 * - The start roll is not awaited. Sessions start one after another and record only once
 *   started, so a start that waited on several server round trips would lose a student's first
 *   keystrokes. `final()` waits for it instead.
 *
 * A failed roll is logged and recording goes on, as in VS Code; it is not degraded mode, which
 * would give up the event stream for the sake of the seal.
 */

import type { Manifest, ResolvedScope } from '../../core/index';
import { createRollingSealScheduler, type SealTimers } from '../../vscode-recorder/index';
import { ensureProvenanceGitAttributes } from '../io/git-attributes-writer';
import { writeRollingSeal } from '../io/rolling-seal-writer';
import type { FetchResult, SealServer } from '../io/server-client';

export interface SessionSealDeps {
  server: Pick<
    SealServer,
    'sealScan' | 'sealHash' | 'sealWrite' | 'gitAttributes' | 'extensionHash'
  >;
  /** Assignment root, relative to the server root. */
  root: string;
  sessionId: string;
  prevSessionId: string | null;
  slogFile: string;
  manifest: Pick<Manifest, 'assignment_id' | 'semester'>;
  scope: ResolvedScope;
  sessionPrivkey: Uint8Array;
  /** Whether the expected-content cap refused an in-scope path: the seal's `scope_capped`. */
  capHit: () => boolean;
  /** Write every buffered log entry. */
  flush: () => Promise<void>;
  /** The session's monotonic clock, in milliseconds. */
  now: () => number;
  timers?: SealTimers;
  /** Told about each roll that failed. Default: `console.error`. */
  onError?: (message: string) => void;
}

export interface SessionSeal {
  /** Create `.gitattributes`, then take the first roll. Returns at once. */
  start(): void;
  /** Resolves once the start roll has finished, written or not. */
  readonly started: Promise<void>;
  /** A checkpoint landed in `.slog.meta`. Never rejects. */
  onCheckpoint(): Promise<void>;
  /** A `doc.save` was recorded. */
  onSave(): void;
  /** The final roll, after `session.end` is written and the last checkpoint landed. */
  final(): Promise<void>;
}

export const browserSealTimers: SealTimers = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export function createSessionSeal(deps: SessionSealDeps): SessionSeal {
  const onError =
    deps.onError ?? ((message: string) => console.error(`provjup: rolling seal: ${message}`));

  // Fetched once per session; the server computes it once per server. A failure is not kept,
  // so the next roll asks again.
  let extensionHash: string | undefined;
  async function getExtensionHash(): Promise<FetchResult<string>> {
    if (extensionHash !== undefined) return { ok: true, value: extensionHash };
    const result = await deps.server.extensionHash();
    if (result.ok) extensionHash = result.value;
    return result;
  }

  async function roll(final: boolean): Promise<void> {
    try {
      const hash = await getExtensionHash();
      if (!hash.ok) {
        onError(`extension hash: ${hash.message}`);
        return;
      }
      const result = await writeRollingSeal({
        server: deps.server,
        dir: deps.root,
        sessionId: deps.sessionId,
        prevSessionId: deps.prevSessionId,
        slogFile: deps.slogFile,
        assignmentId: deps.manifest.assignment_id,
        semester: deps.manifest.semester,
        scope: deps.scope,
        scopeCapped: deps.capHit(),
        sessionPrivkey: deps.sessionPrivkey,
        extensionHash: hash.value,
        ...(final ? { final: true } : {}),
      });
      if (result.kind === 'error') onError(result.message);
    } catch (error) {
      // writeRollingSeal never throws; this keeps the scheduler's chain from rejecting.
      onError(String(error));
    }
  }

  const scheduler = createRollingSealScheduler({
    enabled: true,
    now: deps.now,
    timers: deps.timers ?? browserSealTimers,
    prepare: deps.flush,
    roll: ({ final }) => roll(final),
  });

  let started: Promise<void> = Promise.resolve();
  return {
    start(): void {
      started = (async () => {
        const outcome = await ensureProvenanceGitAttributes(deps.server, deps.root);
        if (outcome.kind === 'failed') onError(`.gitattributes: ${outcome.message}`);
        await scheduler.rollNow();
      })();
    },
    get started(): Promise<void> {
      return started;
    },
    onCheckpoint: () => scheduler.onCheckpoint(),
    onSave: () => scheduler.onSave(),
    async final(): Promise<void> {
      await started;
      await scheduler.finalRoll();
    },
  };
}
