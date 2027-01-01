/**
 * Tests for src/recorder/io/rolling-seal-writer.ts: VS Code's rolling-seal rules over the
 * server's disk facts, with the server faked at the seam.
 */

import { describe, expect, it } from 'vitest';
import {
  canonicalize,
  rollingManifestFilenames,
  sha256Hex,
  signBundleManifest,
} from '../../../src/core/index';
import type { BundleManifest, ResolvedScope } from '../../../src/core/index';
import {
  hasHardExcludedSegment,
  sealCandidates,
  submissionFiles,
  writeRollingSeal,
} from '../../../src/recorder/io/rolling-seal-writer';
import type { RollingSealOptions } from '../../../src/recorder/io/rolling-seal-writer';
import type {
  FetchResult,
  SealFileState,
  SealServer,
} from '../../../src/recorder/io/server-client';
import vectors from '../../conformance/fixtures/rolling-manifest.json';

const SESSION = vectors.session_id;
// The key the monorepo's exporter signs the rolling vectors with: 32 bytes of 6.
const KEY = new Uint8Array(32).fill(6);
const SLOG = `session-${SESSION}.slog`;

const scope = (track: string[], extra: Partial<ResolvedScope> = {}): ResolvedScope => ({
  track,
  ignore: [],
  attachments: [],
  ...extra,
});

type Disk = Record<string, { sha256: string; real?: string } | 'unreadable' | 'outside'>;

/** The seal routes over an in-memory folder. `walk` is what the scan lists. */
class FakeSealServer implements Pick<SealServer, 'sealScan' | 'sealHash' | 'sealWrite'> {
  readonly writes: {
    dir: string;
    json: { file: string; data: string };
    sig: { file: string; data: string };
  }[] = [];
  readonly hashRequests: string[][] = [];
  fail: 'scan' | 'hash' | 'write' | null = null;

  constructor(
    private readonly walk: string[],
    private readonly disk: Disk,
    private readonly logs: Record<string, string> = {
      [SLOG]: '2'.repeat(64),
      [`${SLOG}.meta`]: '3'.repeat(64),
    },
  ) {}

  async sealScan(): Promise<
    FetchResult<{ paths: string[]; had_unreadable_dir: boolean; symlink_paths: string[] }>
  > {
    if (this.fail === 'scan') return { ok: false, message: 'folder has no .provenance-manifest' };
    return { ok: true, value: { paths: this.walk, had_unreadable_dir: false, symlink_paths: [] } };
  }

  async sealHash(
    _dir: string,
    paths: string[],
    logs: string[],
  ): Promise<FetchResult<{ files: SealFileState[]; logs: Record<string, string> }>> {
    this.hashRequests.push(paths);
    if (this.fail === 'hash') return { ok: false, message: 'HTTP 500' };
    const files = paths.map((path): SealFileState => {
      const entry = this.disk[path];
      if (entry === undefined) return { path, status: 'missing', sha256: null, real: null };
      if (entry === 'unreadable') return { path, status: 'unreadable', sha256: null, real: null };
      if (entry === 'outside')
        return { path, status: 'out_of_workspace', sha256: null, real: null };
      return { path, status: 'present', sha256: entry.sha256, real: entry.real ?? path };
    });
    const known = Object.fromEntries(
      logs.filter((l) => l in this.logs).map((l) => [l, this.logs[l]!]),
    );
    return { ok: true, value: { files, logs: known } };
  }

  async sealWrite(
    dir: string,
    json: { file: string; data: string },
    sig: { file: string; data: string },
  ): Promise<FetchResult<null>> {
    if (this.fail === 'write') return { ok: false, message: '.provenance is missing' };
    this.writes.push({ dir, json, sig });
    return { ok: true, value: null };
  }
}

function options(server: FakeSealServer, track: string[], extra: Partial<RollingSealOptions> = {}) {
  return {
    server,
    dir: 'proj2',
    sessionId: SESSION,
    prevSessionId: null,
    slogFile: SLOG,
    assignmentId: 'proj2',
    semester: 'fa26',
    scope: scope(track),
    scopeCapped: false,
    sessionPrivkey: KEY,
    extensionHash: '1'.repeat(64),
    ...extra,
  } satisfies RollingSealOptions;
}

const written = (server: FakeSealServer): BundleManifest =>
  JSON.parse(server.writes.at(-1)!.json.data) as BundleManifest;

describe('writeRollingSeal', () => {
  const vectorSetup = () =>
    new FakeSealServer(['gitlet/Repository.java', 'notes.txt'], {
      'gitlet/Repository.java': { sha256: '4'.repeat(64) },
      'notes.txt': { sha256: '5'.repeat(64) },
    });
  const vectorTrack = ['gitlet/Repository.java', 'gitlet/Missing.java'];

  it("writes the conformance vector's manifest, with each file's role, signed by the session key", async () => {
    const server = vectorSetup();
    const result = await writeRollingSeal(options(server, vectorTrack));

    expect(result.kind).toBe('written');
    const withRoles = {
      ...vectors.manifest,
      submission_files: vectors.manifest.submission_files.map((f) => ({ ...f, role: 'reviewed' })),
    };
    expect(written(server)).toEqual(withRoles);
    const { json, sig } = server.writes[0]!;
    expect(json.file).toBe(vectors.filenames.json);
    expect(sig.file).toBe(vectors.filenames.sig);
    // The bytes written are exactly the bytes signed, and ed25519 is deterministic.
    expect(json.data).toBe(canonicalize(withRoles));
    expect(sig.data).toBe(
      (await signBundleManifest(withRoles as BundleManifest, KEY)).signatureHex,
    );
  });

  it('signs with the same key as the conformance vector', async () => {
    const signed = await signBundleManifest(vectors.manifest as BundleManifest, KEY);
    expect(signed.canonicalJson).toBe(vectors.canonical_json);
    expect(signed.signatureHex).toBe(vectors.signature_hex);
  });

  it('omits final and scope_capped unless true, and writes them as true when they are', async () => {
    const server = vectorSetup();
    await writeRollingSeal(options(server, vectorTrack));
    expect(server.writes[0]!.json.data).not.toMatch(/final|scope_capped/);
    await writeRollingSeal(options(server, vectorTrack, { final: true, scopeCapped: true }));
    expect(written(server)).toMatchObject({ final: true, scope_capped: true });
    expect(vectors.final_marker.final.manifest).toMatchObject({ final: true });
  });

  it('never writes the classic seal', async () => {
    const server = vectorSetup();
    await writeRollingSeal(options(server, vectorTrack));
    const names = server.writes.flatMap((w) => [w.json.file, w.sig.file]);
    expect(names).toEqual(Object.values(rollingManifestFilenames(SESSION)));
    expect(names).not.toContain('manifest.json');
  });

  it('asks for the walked in-scope files, then the unseen exact entries, in that order', async () => {
    const server = vectorSetup();
    await writeRollingSeal(options(server, vectorTrack));
    expect(server.hashRequests).toEqual([['gitlet/Repository.java', 'gitlet/Missing.java']]);
  });

  it.each([
    ['scan', 'scan: folder has no .provenance-manifest'],
    ['hash', 'hash: HTTP 500'],
    ['write', 'write: .provenance is missing'],
  ] as const)('returns a %s failure as a value and writes nothing', async (step, message) => {
    const server = vectorSetup();
    server.fail = step;
    expect(await writeRollingSeal(options(server, vectorTrack))).toEqual({
      kind: 'error',
      message,
    });
    expect(server.writes).toEqual([]);
  });

  it('refuses to seal without both log hashes', async () => {
    const server = new FakeSealServer([], {}, { [SLOG]: sha256Hex('') });
    expect(await writeRollingSeal(options(server, []))).toEqual({
      kind: 'error',
      message: 'hash: a log hash is missing',
    });
  });

  it('returns a signing failure as a value', async () => {
    const server = vectorSetup();
    const result = await writeRollingSeal(
      options(server, vectorTrack, { sessionPrivkey: new Uint8Array(3) }),
    );
    expect(result.kind).toBe('error');
    expect(server.writes).toEqual([]);
  });
});

describe('sealCandidates', () => {
  it('keeps reviewed and attachment files the walk found, with their roles', () => {
    const s = scope(['src/'], { ignore: ['src/scratch.py'], attachments: ['*.png'] });
    expect(sealCandidates(['src/a.py', 'src/scratch.py', 'plot.png', 'README.md'], s)).toEqual({
      walked: [
        { path: 'src/a.py', role: 'reviewed' },
        { path: 'plot.png', role: 'attachment' },
      ],
      exact: [],
    });
  });

  it('reads an exact entry only when the walk did not see it, and never inside .git or .provenance', () => {
    const s = scope(['hw.py', 'gone.py', 'lib/.git/config', 'src/', '*.java']);
    expect(sealCandidates(['hw.py'], s).exact).toEqual(['gone.py']);
  });

  it('does not read an exact entry that the scope ignores', () => {
    expect(sealCandidates([], scope(['hw.py'], { ignore: ['hw.py'] })).exact).toEqual([]);
  });
});

describe('submissionFiles: missing is claimed only for an exact entry that does not exist', () => {
  const state = (path: string, status: SealFileState['status'], real: string | null = null) =>
    ({
      path,
      status,
      sha256: status === 'present' ? sha256Hex(path) : null,
      real: status === 'present' ? (real ?? path) : null,
    }) satisfies SealFileState;

  it('drops walked files that vanished or cannot be read', () => {
    const candidates = {
      walked: [
        { path: 'a.py', role: 'reviewed' as const },
        { path: 'b.py', role: 'reviewed' as const },
        { path: 'c.py', role: 'reviewed' as const },
      ],
      exact: [],
    };
    const files = submissionFiles(candidates, [
      state('a.py', 'present'),
      state('b.py', 'missing'),
      state('c.py', 'unreadable'),
    ]);
    expect(files.map((f) => [f.path, f.status])).toEqual([['a.py', 'present']]);
  });

  it('records a missing exact entry, and drops an unreadable or outside one', () => {
    const files = submissionFiles({ walked: [], exact: ['gone.py', 'locked.py', 'link.py'] }, [
      state('gone.py', 'missing'),
      state('locked.py', 'unreadable'),
      state('link.py', 'out_of_workspace'),
    ]);
    expect(files).toEqual([{ path: 'gone.py', status: 'missing', sha256: null, role: 'reviewed' }]);
  });

  it('drops an exact entry that is a walked file under another spelling', () => {
    const files = submissionFiles(
      { walked: [{ path: 'Hw.py', role: 'reviewed' }], exact: ['hw.py', 'other.py'] },
      [state('Hw.py', 'present'), state('hw.py', 'present', 'Hw.py'), state('other.py', 'present')],
    );
    expect(files.map((f) => f.path)).toEqual(['Hw.py', 'other.py']);
  });
});

describe('hasHardExcludedSegment', () => {
  it('matches a .git or .provenance segment at any depth, and only whole segments', () => {
    expect(hasHardExcludedSegment('.git/config')).toBe(true);
    expect(hasHardExcludedSegment('lib/.provenance/x.slog')).toBe(true);
    expect(hasHardExcludedSegment('lib/.git')).toBe(true);
    expect(hasHardExcludedSegment('.github/ci.yml')).toBe(false);
    expect(hasHardExcludedSegment('my.provenance/x')).toBe(false);
  });
});
