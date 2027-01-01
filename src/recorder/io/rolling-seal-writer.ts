/**
 * The rolling seal, write side: ported from the VS Code recorder's `io/rolling-seal-writer.ts`.
 *
 * Each roll rewrites this session's `.provenance/manifest-<session_id>.json` and `.sig`, a
 * format 1.2 manifest over exactly this one session, signed with this session's own key. It is
 * the only seal provjup has (CLAUDE.md): a student never runs a seal step, so whatever Otter
 * zips or git commits is always a valid seal of the state at the last roll.
 *
 * The server walks the folder, hashes the files and writes the pair (`provjup/seal/`); it moves
 * bytes only. Everything that decides what the seal says is here, as in VS Code:
 *
 * - Each walked file gets a role from the manifest's scope, with log-core's `resolvePathRole`.
 *   Only `reviewed` and `attachment` files are sealed.
 * - `missing` is a claim about the student ("this file was named and is not there"), so it comes
 *   from exactly one condition: an EXACT `scope.track` entry the walk did not see, which does not
 *   exist. A walked file that vanished or cannot be read is dropped, never `missing`; so is an
 *   unreadable or outside-the-folder exact entry, and an exact entry whose real path is a file
 *   already sealed under another spelling.
 * - `scope_capped` and `final` are left out unless true, never written as `false`: an absent key
 *   and `false` canonicalize to different signed bytes.
 * - `final` is the caller's claim, made once, after `session.end` is written.
 *
 * Failure is never fatal: every problem comes back as `{ kind: 'error' }` and recording goes
 * on. Nothing here runs on the keystroke path.
 */

import {
  isExactEntry,
  resolvePathRole,
  rollingManifestFilenames,
  ROLLING_MANIFEST_FORMAT_VERSION,
  signBundleManifest,
} from '../../core/index';
import type { BundleManifest, ResolvedScope, SubmissionFileEntry } from '../../core/index';
import type { SealFileState, SealServer } from './server-client';

export interface RollingSealOptions {
  server: Pick<SealServer, 'sealScan' | 'sealHash' | 'sealWrite'>;
  /** The assignment folder, relative to the server root. */
  dir: string;
  /** The session id from `session.start`. */
  sessionId: string;
  prevSessionId: string | null;
  /** This session's `.slog` in `.provenance/`; its `.meta` is `<slogFile>.meta`. */
  slogFile: string;
  assignmentId: string;
  semester: string;
  scope: ResolvedScope;
  /** Whether the expected-content cap refused an in-scope path this session. */
  scopeCapped: boolean;
  /** This session's ed25519 private key, held in memory only. */
  sessionPrivkey: Uint8Array;
  /** The installed labextension's hash, fetched once per session by the caller. */
  extensionHash: string;
  /** The last roll, over a finished log. Set only after `session.end` is written. */
  final?: boolean;
}

export type RollingSealResult =
  | { kind: 'written'; canonicalJson: string; signatureHex: string }
  | { kind: 'error'; message: string };

type SealRole = 'reviewed' | 'attachment';

/** What to ask the server to hash: the walked in-scope files, then the unseen exact entries. */
export interface SealCandidates {
  walked: { path: string; role: SealRole }[];
  exact: string[];
}

/** VS Code's `hasHardExcludedSegment`: a `.git` or `.provenance` folder at any depth. */
export function hasHardExcludedSegment(path: string): boolean {
  return path.split('/').some((segment) => segment === '.git' || segment === '.provenance');
}

/** The files a roll reads, from the walk and the scope. Pure. */
export function sealCandidates(walkPaths: readonly string[], scope: ResolvedScope): SealCandidates {
  const walked: SealCandidates['walked'] = [];
  for (const path of walkPaths) {
    const role = resolvePathRole(path, scope);
    if (role === 'reviewed' || role === 'attachment') walked.push({ path, role });
  }
  // Every in-scope path the walk saw, read or not, so an exact entry the walk saw but could not
  // read is never retried into a false `missing`.
  const sighted = new Set(walked.map((file) => file.path));
  const exact = scope.track.filter(
    (entry) =>
      isExactEntry(entry) &&
      resolvePathRole(entry, scope) === 'reviewed' &&
      // The walk prunes nested `.git/` and `.provenance/`; an exact entry is read by name.
      !hasHardExcludedSegment(entry) &&
      !sighted.has(entry),
  );
  return { walked, exact };
}

/**
 * The manifest's `submission_files`, from the server's answer for each candidate, in the order
 * asked: `states` holds the walked files, then the exact entries. Pure.
 */
export function submissionFiles(
  candidates: SealCandidates,
  states: readonly SealFileState[],
): SubmissionFileEntry[] {
  const walkedStates = states.slice(0, candidates.walked.length);
  const exactStates = states.slice(candidates.walked.length);
  const files: SubmissionFileEntry[] = [];
  const sealedReal = new Set<string>();

  candidates.walked.forEach(({ role }, index) => {
    const state = walkedStates[index];
    // Found by the walk, not named by the manifest: anything but present is dropped.
    if (state?.status !== 'present' || state.sha256 === null) return;
    files.push({ path: state.path, status: 'present', sha256: state.sha256, role });
    if (state.real !== null) sealedReal.add(state.real);
  });

  for (const state of exactStates) {
    if (state.status === 'missing') {
      files.push({ path: state.path, status: 'missing', sha256: null, role: 'reviewed' });
    } else if (state.status === 'present' && state.sha256 !== null) {
      // The same file as one already sealed, under another spelling: not claimed twice.
      if (state.real !== null && sealedReal.has(state.real)) continue;
      files.push({ path: state.path, status: 'present', sha256: state.sha256, role: 'reviewed' });
    }
    // unreadable and out_of_workspace are dropped, never `missing`.
  }
  return files;
}

/** Rewrite this session's rolling seal to the state on disk now. Never throws. */
export async function writeRollingSeal(opts: RollingSealOptions): Promise<RollingSealResult> {
  try {
    const walk = await opts.server.sealScan(opts.dir);
    if (!walk.ok) return { kind: 'error', message: `scan: ${walk.message}` };

    const candidates = sealCandidates(walk.value.paths, opts.scope);
    const metaFile = `${opts.slogFile}.meta`;
    const paths = [...candidates.walked.map((file) => file.path), ...candidates.exact];
    const hashes = await opts.server.sealHash(opts.dir, paths, [opts.slogFile, metaFile]);
    if (!hashes.ok) return { kind: 'error', message: `hash: ${hashes.message}` };
    const slogSha256 = hashes.value.logs[opts.slogFile];
    const metaSha256 = hashes.value.logs[metaFile];
    if (slogSha256 === undefined || metaSha256 === undefined) {
      return { kind: 'error', message: 'hash: a log hash is missing' };
    }

    const manifest: BundleManifest = {
      format_version: ROLLING_MANIFEST_FORMAT_VERSION,
      assignment_id: opts.assignmentId,
      semester: opts.semester,
      extension_hash: opts.extensionHash,
      sessions: [
        {
          session_id: opts.sessionId,
          prev_session_id: opts.prevSessionId,
          slog_sha256: slogSha256,
          meta_sha256: metaSha256,
        },
      ],
      submission_files: submissionFiles(candidates, hashes.value.files),
      ...(opts.scopeCapped ? { scope_capped: true } : {}),
      ...(opts.final === true ? { final: true } : {}),
    };

    const signed = await signBundleManifest(manifest, opts.sessionPrivkey);
    const names = rollingManifestFilenames(opts.sessionId);
    const written = await opts.server.sealWrite(
      opts.dir,
      { file: names.json, data: signed.canonicalJson },
      { file: names.sig, data: signed.signatureHex },
    );
    if (!written.ok) return { kind: 'error', message: `write: ${written.message}` };
    return {
      kind: 'written',
      canonicalJson: signed.canonicalJson,
      signatureHex: signed.signatureHex,
    };
  } catch (error) {
    return { kind: 'error', message: error instanceof Error ? error.message : String(error) };
  }
}
