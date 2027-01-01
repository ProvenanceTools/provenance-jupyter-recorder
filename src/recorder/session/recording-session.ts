/**
 * One session's lifecycle: from session.start to session.end.
 *
 * Follows VS Code's `startSession` (session-registry.ts) steps 3a to 6, in the same order:
 * capture policy, session keypair, recorder context, writer, `.slog.meta`, host, then
 * session.start. Every 100th entry is checkpointed: signed with the session key off the keystroke
 * path and appended to `.slog.meta` (7.2). The rolling seal (7.4, `session-seal.ts`) rolls at
 * start, after checkpoints, after saves and once more at the end. Later tasks add the steps VS
 * Code takes after these: identity (Task 8), chain recovery (7.3) and the remaining signal
 * wiring (Task 6).
 *
 * If the log cannot be saved, the session goes into degraded mode (7.7, `failure/`): from then
 * on only critical events are kept, in memory, as in VS Code.
 *
 * The session private key is kept in memory, and persisted only encrypted, in `.slog.meta`,
 * under a key derived from the manifest signature (VS Code step 4b).
 */

import { encryptSessionPrivkey, generateSessionKeypair, scopeFromManifest } from '../../core/index';
import type { Clock, Manifest, ResolvedScope, SessionKeypair } from '../../core/index';
import type { SealTimers } from '../../vscode-recorder/index';
import { resolveVerifiedCapturePolicy } from '../activation/manifest-loader';
import type { FileWriteProblem } from '../io/atomic-write';
import { MetaWriter } from '../io/meta-writer';
import type { HostFacts, ProvjupServer } from '../io/server-client';
import {
  browserTimers,
  SessionWriter,
  type Timers,
  type WriterProblem,
} from '../io/session-writer';
import { PasteCorrelator } from '../events/paste-correlator';
import { startPasteReconciler } from '../events/paste-reconciler';
import { pasteRoutedEmit } from '../wiring/paste-assembly';
import { DegradedMode, degradeReason, type DegradeReason } from '../failure/disk-full-handler';
import { FileWiring } from '../wiring/file-editor-wiring';
import { NotebookWiring } from '../wiring/notebook-wiring';
import { ExpectedContentRegistry } from '../watch/expected-content';
import { checkpointCadence } from './checkpoint-cadence';
import { CheckpointScheduler } from './checkpoint-scheduler';
import { buildRecorderContext } from './recorder-context';
import { createSessionHost, type SessionHost } from './session-host';
import { createSessionSeal, type SessionSeal } from './session-seal';

/** A write problem in either of a session's files. Recording continues; writes are retried. */
export type SessionProblem = WriterProblem | FileWriteProblem;

export interface StartSessionDeps {
  server: Pick<
    ProvjupServer,
    | 'appendLog'
    | 'writeFile'
    | 'sealScan'
    | 'sealHash'
    | 'sealWrite'
    | 'gitAttributes'
    | 'extensionHash'
  >;
  /** Assignment root, relative to the server root. */
  root: string;
  manifest: Manifest;
  clock: Clock;
  host: HostFacts;
  recorderVersion: string;
  jupyterlabVersion: string;
  newSessionId?: () => string;
  generateKeypair?: () => Promise<SessionKeypair>;
  timers?: Timers;
  onProblem?: (problem: SessionProblem) => void;
  /** Runs checkpoint signing on a later macrotask. Default: `setTimeout(fn, 0)`. */
  deferCheckpoint?: (fn: () => void) => void;
  /** Told once if this session goes into degraded mode. */
  onDegraded?: (reason: DegradeReason) => void;
  /** The rolling seal's timers. Default: the browser's. */
  sealTimers?: SealTimers;
  /** Told about each rolling seal roll that failed. Default: `console.error`. */
  onSealError?: (message: string) => void;
}

export interface RecordingSession {
  readonly root: string;
  readonly sessionId: string;
  readonly sessionPubkeyHex: string;
  readonly host: SessionHost;
  readonly writer: SessionWriter;
  /** `.slog.meta`: the encrypted session key, and the signed checkpoints. */
  readonly meta: MetaWriter;
  /** Signs and writes a checkpoint every 100 entries; `drain()` waits for the latest. */
  readonly checkpoints: CheckpointScheduler;
  /** The rolling seal: `manifest-<session>.json` and `.sig`, rewritten as the session goes. */
  readonly seal: SessionSeal;
  /** Notebook edits for files in this assignment, recorded as the text view. */
  readonly notebooks: NotebookWiring;
  /** Plain text file edits for files in this assignment. */
  readonly files: FileWiring;
  /** True once the log cannot be saved and only critical events are kept. */
  readonly degraded: boolean;
  /** Paste signals for this assignment's documents; every doc.change is decided here. */
  readonly paste: PasteCorrelator;
  /** The manifest's file scope: which paths are under review. */
  readonly scope: ResolvedScope;
  /** The last recorded content of each reviewed file, compared with the disk. */
  readonly expected: ExpectedContentRegistry;
  /** True while the assignment-relative path is open in a tab. */
  isOpen(path: string): boolean;
  /** A change on disk to a file open in a tab, held by its wiring until the tab takes it. */
  diskChangedWhileOpen(path: string, content: string | null): void;
  /** Emit session.end and write everything still buffered. Idempotent. */
  end(reason: string): Promise<void>;
}

export function slogFileName(sessionId: string): string {
  return `session-${sessionId}.slog`;
}

export async function startRecordingSession(deps: StartSessionDeps): Promise<RecordingSession> {
  const capturePolicy = resolveVerifiedCapturePolicy(deps.manifest);
  const keypair = await (deps.generateKeypair ?? generateSessionKeypair)();
  const sessionId = (deps.newSessionId ?? (() => crypto.randomUUID()))();

  const context = buildRecorderContext({
    manifest: deps.manifest,
    sessionId,
    prevSessionId: null,
    sessionPubkeyHex: keypair.publicKeyHex,
    host: deps.host,
    recorderVersion: deps.recorderVersion,
    jupyterlabVersion: deps.jupyterlabVersion,
  });

  const writer = new SessionWriter({
    server: deps.server,
    dir: deps.root,
    file: slogFileName(sessionId),
    clock: deps.clock,
    ...(deps.timers !== undefined ? { timers: deps.timers } : {}),
    onProblem: (problem) => {
      deps.onProblem?.(problem);
      const reason = degradeReason(problem, writer.unwrittenBytes);
      if (reason !== null) degraded.enter(reason);
    },
  });

  // VS Code step 4b: the private key, encrypted under the manifest signature, so it cannot be
  // recovered without the course manifest. A failed write does not stop recording; it retries.
  const encryptedPrivkey = await encryptSessionPrivkey(
    keypair.privateKey,
    deps.manifest.sig,
    sessionId,
  );
  const meta = await MetaWriter.create({
    server: deps.server,
    dir: deps.root,
    sessionId,
    sessionPubkeyHex: keypair.publicKeyHex,
    encryptedPrivkey,
    ...(deps.timers !== undefined ? { timers: deps.timers } : {}),
    ...(deps.onProblem !== undefined ? { onProblem: deps.onProblem } : {}),
  });

  // As in VS Code: one scope and one registry per session, shared by every wiring and the seal.
  const scope = scopeFromManifest(deps.manifest);
  const expected = new ExpectedContentRegistry(scope);
  const seal = createSessionSeal({
    server: deps.server,
    root: deps.root,
    sessionId,
    prevSessionId: null,
    slogFile: slogFileName(sessionId),
    manifest: deps.manifest,
    scope,
    sessionPrivkey: keypair.privateKey,
    capHit: () => expected.capHit(),
    flush: () => writer.flush(),
    now: () => deps.clock.now(),
    ...(deps.sealTimers !== undefined ? { timers: deps.sealTimers } : {}),
    ...(deps.onSealError !== undefined ? { onError: deps.onSealError } : {}),
  });

  const cadence = checkpointCadence();
  const checkpoints = new CheckpointScheduler({
    privateKey: keypair.privateKey,
    write: (checkpoint) => meta.appendCheckpoint(checkpoint),
    afterWrite: () => seal.onCheckpoint(),
    ...(deps.deferCheckpoint !== undefined ? { defer: deps.deferCheckpoint } : {}),
  });

  const degraded = new DegradedMode({
    onDegraded: (reason) => {
      host.emit('recorder.degraded', { reason });
      deps.onDegraded?.(reason);
    },
  });

  const host = createSessionHost({
    sessionId,
    clock: deps.clock,
    capturePolicy,
    onEntry: (entry) => {
      // As in VS Code: a save re-seals about a second later, so a commit or an export right
      // after it does not carry a seal older than the save.
      if (entry.kind === 'doc.save') seal.onSave();
      // As in VS Code: once degraded, critical entries go to the in-memory ring, the rest drop.
      if (degraded.degraded) {
        degraded.enqueue(entry);
        return;
      }
      writer.append(entry);
      if (cadence.entryWritten()) checkpoints.schedule(entry.seq, entry.hash);
    },
  });

  host.emit('session.start', context);
  // Write session.start now, so the log exists from the moment recording begins.
  await writer.flush();

  let ended = false;
  // Document events that arrive after the session ended (a late signal while the page
  // closes) are dropped instead of reaching a disposed writer.
  const emitWhileOpen: SessionHost['emit'] = (kind, data) => (ended ? null : host.emit(kind, data));
  // Cell runs use the envelope's clock for started_t. With the policy's cell_execute off they
  // are not tracked at all, so no output is ever digested.
  const runs = capturePolicy.cell_execute
    ? { elapsedMs: () => Math.max(0, Math.round(deps.clock.now() - host.tStartMs)) }
    : null;
  // Every edit goes through the paste correlator: a paste is recorded as exactly one event.
  const paste = new PasteCorrelator(() => deps.clock.now());
  const reconciler = startPasteReconciler({
    timers: deps.timers ?? browserTimers,
    emit: (data) => emitWhileOpen('paste.anomaly', data),
    getInterceptedCount: () => paste.interceptedCount,
    getLargeInsertCount: () => paste.largeInsertCount,
  });
  const emitDocument = pasteRoutedEmit(emitWhileOpen, paste);
  const notebooks = new NotebookWiring({ emit: emitDocument }, expected, runs);
  const files = new FileWiring({ emit: emitDocument }, expected);

  // The first roll, after .gitattributes. Not awaited: see session-seal.ts.
  seal.start();

  return {
    root: deps.root,
    sessionId,
    sessionPubkeyHex: keypair.publicKeyHex,
    host,
    writer,
    meta,
    checkpoints,
    seal,
    get degraded(): boolean {
      return degraded.degraded;
    },
    notebooks,
    files,
    paste,
    scope,
    expected,
    isOpen: (path) => notebooks.isOpen(path) || files.isOpen(path),
    diskChangedWhileOpen: (path, content) => {
      notebooks.diskChanged(path, content);
      files.diskChanged(path, content);
    },
    async end(reason: string): Promise<void> {
      if (ended) return;
      ended = true;
      reconciler.dispose();
      host.emit('session.end', { reason });
      await writer.dispose();
      // As in VS Code: the last checkpoint lands in the meta before the meta writer closes.
      await checkpoints.drain();
      await meta.dispose();
      // Last, as in VS Code, so it covers the whole log and the drained meta: the only roll
      // that may say `final`.
      await seal.final();
    },
  };
}
