/**
 * Gate: seal-gate. provjup's own stack (activation, the session, the file wiring, the writer, the
 * checkpoints and the rolling seal) records a session against the in-memory server. The
 * assignment folder, shaped as Otter zips it and sealed only by the rolling seal, then goes
 * through the real analyzer: `discoverRepoScopes`, `loadBundle` and `runValidation`.
 */

import { describe, expect, it } from 'vitest';
import { FixedClock } from '../../src/core/index';
import { activate } from '../../src/recorder/activation/activation';
import type { Timers } from '../../src/recorder/io/session-writer';
import { analyzeTree, checkStatuses, failingChecks } from '../support/analyzer';
import type { Analyzed } from '../support/analyzer';
import { FakeServer } from '../support/fake-server';
import { signedManifest, testKey } from '../support/manifests';

const DIR = 'data100/hw1';
const MANIFEST = '.provenance-manifest';
const noTimers: Timers = { setInterval: () => 0, clearInterval: () => undefined };
const encoder = new TextEncoder();

async function record() {
  const root = await testKey();
  const server = new FakeServer();
  const manifest = JSON.stringify(
    await signedManifest({ root, assignmentId: 'hw1', filesUnderReview: ['hw.py'] }),
  );
  server.manifests = [{ dir: DIR, name: MANIFEST, text: manifest }];
  server.files.set(`${DIR}/hw.py`, encoder.encode('x = 1\n'));
  const clock = new FixedClock(0, new Date('2026-12-31T12:00:00.000Z'));
  const outcome = await activate({
    server,
    clock,
    recorderVersion: '0.0.0',
    jupyterlabVersion: '4.4.5',
    rootPubkeyHex: root.publicKeyHex,
    timers: noTimers,
  });
  const session = outcome.registry.all()[0]!;
  await session.seal.started;

  /** Type at the end of hw.py, save it to disk, and record the save. */
  const typeAndSave = (before: string, typed: string): string => {
    const after = before + typed;
    clock.advance(250);
    session.files.sourceChanged('hw.py', [{ retain: before.length }, { insert: typed }], after);
    clock.advance(1000);
    server.files.set(`${DIR}/hw.py`, encoder.encode(after));
    session.files.saved('hw.py', after);
    return after;
  };
  session.files.opened('hw.py', 'x = 1\n');
  const text = typeAndSave(typeAndSave('x = 1\n', 'y = 2\n'), 'print(x + y)\n');
  return { server, session, manifest, text };
}

/** The assignment folder as Otter zips it: the manifest, the notebook files and .provenance/. */
function otterTree(server: FakeServer, manifest: string): Map<string, Uint8Array> {
  const tree = new Map<string, Uint8Array>([[MANIFEST, encoder.encode(manifest)]]);
  for (const [path, bytes] of server.files) {
    if (path.startsWith(`${DIR}/`)) tree.set(path.slice(DIR.length + 1), bytes);
  }
  return tree;
}

const sealFiles = (tree: Map<string, Uint8Array>) =>
  [...tree.keys()].filter((p) => p.startsWith('.provenance/manifest')).sort();

describe('seal gate: a provjup session through the real analyzer', () => {
  it('passes every check that applies once the session ends', async () => {
    const { server, session, manifest } = await record();
    await session.end('test');
    const tree = otterTree(server, manifest);
    // Sealed only by the rolling seal: no classic manifest.json or manifest.sig.
    expect(sealFiles(tree)).toEqual([
      `.provenance/manifest-${session.sessionId}.json`,
      `.provenance/manifest-${session.sessionId}.sig`,
    ]);

    const { bundle, report } = await analyzeTree(tree);
    expect(bundle.sessions).toHaveLength(1);
    expect(bundle.manifest.format_version).toBe('1.2');
    expect(bundle.manifest.assignment_id).toBe('hw1');
    expect(bundle.rollingSeal?.defects).toEqual([]);
    expect(failingChecks(report)).toEqual([]);
    expect(checkStatuses(report)).toEqual({
      manifest_sig: 'pass',
      // The analyzer has no root key configured here, so it can't bind the session to one.
      session_binding: 'skipped',
      chain_integrity: 'pass',
      seq_gaps: 'pass',
      monotonic_t: 'pass',
      monotonic_wall: 'pass',
      doc_save_hashes: 'pass',
      submitted_code_match: 'pass',
    });
    // The final roll landed: it says so, and it covers the whole log, with no unsealed tail.
    const sealed = JSON.parse(bundle.rollingSeal!.seals[0]!.manifestJson) as { final?: boolean };
    expect(sealed.final).toBe(true);
    const logBytes = detection(report, 'log_bytes_match');
    expect(logBytes?.status).toBe('pass');
    expect(logBytes?.detail).not.toContain('written after the last seal');
  });

  it('passes when the page closed before the final roll landed', async () => {
    // A closed tab can't finish the final roll. Here the only seal is the start roll (the save
    // roll waits out its 1 s debounce), and the log grew after it. The analyzer reads the
    // unsealed tail as coverage, not tampering.
    const { server, session, manifest } = await record();
    await session.writer.flush();
    const { bundle, report } = await analyzeTree(otterTree(server, manifest));
    expect(server.sealWrites).toHaveLength(1);
    expect(bundle.rollingSeal?.defects).toEqual([]);
    expect(failingChecks(report)).toEqual([]);
    const logBytes = detection(report, 'log_bytes_match');
    expect(logBytes?.status).toBe('pass');
    expect(logBytes?.detail).toContain('written after the last seal');
    await session.end('test');
  });

  it('fails the seal check when a signed manifest is altered', async () => {
    const { server, session, manifest } = await record();
    await session.end('test');
    const tree = otterTree(server, manifest);
    const json = `.provenance/manifest-${session.sessionId}.json`;
    const altered = new TextDecoder().decode(tree.get(json)).replace('"hw1"', '"hw2"');
    tree.set(json, encoder.encode(altered));
    const { report } = await analyzeTree(tree);
    expect(checkStatuses(report).manifest_sig).toBe('fail');
  });
});

const detection = (report: Analyzed['report'], id: string) =>
  report.bundleDetections?.find((c) => c.id === id);
