import { beforeAll, describe, expect, it } from 'vitest';
import {
  FixedClock,
  decryptSessionPrivkey,
  generateSessionKeypair,
  parseEntries,
  validateChain,
  validateMetaShape,
  verifyCheckpoint,
} from '../../../src/core/index';
import type {
  HashedEnvelope,
  Manifest,
  SessionKeypair,
  SessionStartPayload,
} from '../../../src/core/index';
import { metaFileName } from '../../../src/recorder/io/meta-writer';
import { verifyManifestText } from '../../../src/recorder/activation/manifest-loader';
import type { Timers } from '../../../src/recorder/io/session-writer';
import {
  slogFileName,
  startRecordingSession,
} from '../../../src/recorder/session/recording-session';
import { SessionRegistry } from '../../../src/recorder/session/session-registry';
import { FakeServer } from '../../support/fake-server';
import { signedManifest, testKey } from '../../support/manifests';

const SESSION_ID = '00000000-0000-4000-8000-0000000000aa';
const noTimers: Timers = { setInterval: () => 0, clearInterval: () => undefined };

let manifest: Manifest;

beforeAll(async () => {
  const root = await testKey();
  const result = await verifyManifestText(
    JSON.stringify(await signedManifest({ root })),
    root.publicKeyHex,
  );
  if (!result.ok) throw new Error('fixture manifest did not verify');
  manifest = result.value;
});

async function start(
  server: FakeServer,
  root = 'data100/hw1',
  sessionId = SESSION_ID,
  keypair?: SessionKeypair,
) {
  return startRecordingSession({
    server,
    root,
    manifest,
    clock: new FixedClock(0, new Date('2026-11-13T00:00:00.000Z')),
    host: server.host,
    recorderVersion: '0.0.0',
    jupyterlabVersion: '4.5.0',
    newSessionId: () => sessionId,
    timers: noTimers,
    ...(keypair !== undefined ? { generateKeypair: () => Promise.resolve(keypair) } : {}),
  });
}

function entries(server: FakeServer, path: string): readonly HashedEnvelope[] {
  const result = parseEntries(server.text(path));
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

describe('startRecordingSession', () => {
  it('writes a chained session.start to .provenance/session-<id>.slog straight away', async () => {
    const server = new FakeServer();
    const session = await start(server);
    const path = `data100/hw1/.provenance/${slogFileName(SESSION_ID)}`;
    const log = entries(server, path);
    expect(log.map((e) => e.kind)).toEqual(['session.start']);
    expect(validateChain(log).ok).toBe(true);
    const data = log[0]!.data as SessionStartPayload;
    expect(data.session_id).toBe(SESSION_ID);
    expect(data.session_pubkey).toBe(session.sessionPubkeyHex);
    expect(data.manifest_sig).toBe(manifest.sig);
  });

  it('ends with session.end, chained after everything else; end is idempotent', async () => {
    const server = new FakeServer();
    const session = await start(server);
    session.host.emit('doc.close', { path: 'hw1.ipynb' });
    await session.end('closed');
    await session.end('closed again');
    const log = entries(server, `data100/hw1/.provenance/${slogFileName(SESSION_ID)}`);
    expect(log.map((e) => e.kind)).toEqual(['session.start', 'doc.close', 'session.end']);
    expect(log[2]!.data).toEqual({ reason: 'closed' });
    expect(validateChain(log).ok).toBe(true);
  });

  it('shares one expected-content registry, scoped by the manifest, with both wirings', async () => {
    const session = await start(new FakeServer());
    expect(session.scope.track).toEqual(['hw1.ipynb']);
    expect(session.isOpen('hw1.ipynb')).toBe(false);
    session.notebooks.opened('hw1.ipynb', [{ id: 'a', cell_type: 'code', source: 'x' }]);
    expect(session.isOpen('hw1.ipynb')).toBe(true);
    session.notebooks.closed('hw1.ipynb');
    expect(session.isOpen('hw1.ipynb')).toBe(false);
    expect(session.expected.get('hw1.ipynb')).toBeDefined();
    // Not reviewed by the manifest: open in a tab, but nothing expected.
    session.files.opened('notes.txt', 'n');
    expect(session.isOpen('notes.txt')).toBe(true);
    expect(session.expected.get('notes.txt')).toBeUndefined();
  });
});

describe('startRecordingSession: .slog.meta', () => {
  const metaPath = `data100/hw1/.provenance/${metaFileName(SESSION_ID)}`;

  it('writes the meta before session.start, holding the key encrypted under the manifest sig', async () => {
    const server = new FakeServer();
    const keypair = await generateSessionKeypair();
    await start(server, 'data100/hw1', SESSION_ID, keypair);

    // Written first, as VS Code does at step 4b, before the host emits session.start.
    expect([...server.files.keys()][0]).toBe(metaPath);
    const shape = validateMetaShape(JSON.parse(server.text(metaPath)));
    if (!shape.ok) throw new Error(JSON.stringify(shape.error));
    expect(shape.value.session_id).toBe(SESSION_ID);
    expect(shape.value.session_pubkey).toBe(keypair.publicKeyHex);
    expect(shape.value.checkpoints).toEqual([]);

    const decrypted = await decryptSessionPrivkey(
      shape.value.encrypted_session_privkey,
      manifest.sig,
    );
    expect(Buffer.from(decrypted).equals(Buffer.from(keypair.privateKey))).toBe(true);
    await expect(
      decryptSessionPrivkey(shape.value.encrypted_session_privkey, 'ab'.repeat(64)),
    ).rejects.toThrow();
    // The private key never appears in the clear.
    expect(server.text(metaPath)).not.toContain(Buffer.from(keypair.privateKey).toString('hex'));
  });

  it('still records when the meta write fails, and writes the meta on the next try', async () => {
    const server = new FakeServer();
    server.failNextWrites = 1;
    const problems: unknown[] = [];
    const session = await startRecordingSession({
      server,
      root: 'data100/hw1',
      manifest,
      clock: new FixedClock(),
      host: server.host,
      recorderVersion: '0.0.0',
      jupyterlabVersion: '4.5.0',
      newSessionId: () => SESSION_ID,
      timers: noTimers,
      onProblem: (problem) => problems.push(problem),
    });

    expect(problems).toEqual([
      { kind: 'file_write_failed', file: metaFileName(SESSION_ID), message: 'disk full' },
    ]);
    expect(server.files.has(metaPath)).toBe(false);
    expect(entries(server, `data100/hw1/.provenance/${slogFileName(SESSION_ID)}`)[0]!.kind).toBe(
      'session.start',
    );
    expect(session.meta.hasPending).toBe(true);

    await session.end('closed'); // ending makes one last attempt
    expect(validateMetaShape(JSON.parse(server.text(metaPath))).ok).toBe(true);
    expect(session.meta.hasPending).toBe(false);
  });
});

describe('startRecordingSession: degraded mode (7.7)', () => {
  it('degrades once on a full disk, then keeps only critical events, as in VS Code', async () => {
    const server = new FakeServer();
    const reasons: string[] = [];
    const session = await startRecordingSession({
      server,
      root: 'data100/hw1',
      manifest,
      clock: new FixedClock(0, new Date('2026-11-13T00:00:00.000Z')),
      host: server.host,
      recorderVersion: '0.0.0',
      jupyterlabVersion: '4.5.0',
      newSessionId: () => SESSION_ID,
      timers: noTimers,
      onDegraded: (reason) => reasons.push(reason),
    });
    server.failNext = 1000;
    server.diskFull = true;
    session.host.emit('doc.close', { path: 'a.py' });
    await session.writer.flush();

    expect(session.degraded).toBe(true);
    expect(reasons).toEqual(['disk_full']);
    // recorder.degraded is critical: kept in the ring, not handed to the writer.
    const held = session.writer.unwrittenBytes;
    session.host.emit('doc.close', { path: 'b.py' });
    expect(session.writer.unwrittenBytes).toBe(held);
    await session.writer.flush();
    expect(reasons).toEqual(['disk_full']);
  });

  it('rides out brief failures without degrading', async () => {
    const server = new FakeServer();
    const session = await start(server);
    server.failNext = 2;
    session.host.emit('doc.close', { path: 'a.py' });
    await session.writer.flush();
    await session.writer.flush();
    await session.writer.flush();
    expect(session.degraded).toBe(false);
    const parsed = parseEntries(server.text(`data100/hw1/.provenance/${slogFileName(SESSION_ID)}`));
    expect(parsed.ok && parsed.value.map((e) => e.kind)).toEqual(['session.start', 'doc.close']);
  });
});

describe('startRecordingSession: signed checkpoints', () => {
  const metaPath = `data100/hw1/.provenance/${metaFileName(SESSION_ID)}`;

  it('checkpoints the 100th entry in .slog.meta, signed with the session key', async () => {
    const server = new FakeServer();
    const session = await start(server);
    for (let i = 0; i < 99; i++) session.host.emit('doc.close', { path: `f${i}.py` });
    await session.end('test'); // 101 entries: one checkpoint, drained before the meta closes

    const parsed = parseEntries(server.text(`data100/hw1/.provenance/${slogFileName(SESSION_ID)}`));
    if (!parsed.ok) throw new Error('log did not parse');
    const hundredth = parsed.value[99]!;
    const meta = JSON.parse(server.text(metaPath)) as {
      checkpoints: { seq: number; hash: string; sig: string }[];
    };

    expect(validateMetaShape(meta).ok).toBe(true);
    expect(meta.checkpoints.map((c) => [c.seq, c.hash])).toEqual([[hundredth.seq, hundredth.hash]]);
    expect(await verifyCheckpoint(meta.checkpoints[0]!, session.sessionPubkeyHex)).toBe(true);
  });

  it('writes no checkpoint before 100 entries', async () => {
    const server = new FakeServer();
    const session = await start(server);
    for (let i = 0; i < 97; i++) session.host.emit('doc.close', { path: `f${i}.py` });
    await session.end('test'); // 99 entries

    expect((JSON.parse(server.text(metaPath)) as { checkpoints: unknown[] }).checkpoints).toEqual(
      [],
    );
  });
});

describe('startRecordingSession: cell runs follow the signed policy', () => {
  /** A run's state whose outputs must never be read: digesting them is work the policy turns off. */
  const unreadable = {
    executionCount: 1,
    get outputs(): unknown[] {
      throw new Error('outputs read');
    },
  };

  async function startWith(capture: Record<string, boolean>, state = unreadable) {
    const root = await testKey();
    const verified = await verifyManifestText(
      JSON.stringify(await signedManifest({ root, capture })),
      root.publicKeyHex,
    );
    if (!verified.ok) throw new Error('fixture manifest did not verify');
    const server = new FakeServer();
    const clock = new FixedClock(500, new Date('2026-11-13T00:00:00.000Z'));
    const session = await startRecordingSession({
      server,
      root: 'data100/hw1',
      manifest: verified.value,
      clock,
      host: server.host,
      recorderVersion: '0.0.0',
      jupyterlabVersion: '4.5.0',
      newSessionId: () => SESSION_ID,
      timers: noTimers,
    });
    session.notebooks.opened('hw1.ipynb', [{ id: 'a', cell_type: 'code', source: 'x = 1' }]);
    clock.advance(1000);
    session.notebooks.runScheduled('hw1.ipynb', 'a', 'x = 1');
    clock.advance(200);
    session.notebooks.runEnded('hw1.ipynb', 'a', { kind: 'executed', success: true }, state);
    session.notebooks.outputsCleared('hw1.ipynb', ['a']);
    await session.end('test');
    return entries(server, `data100/hw1/.provenance/${slogFileName(SESSION_ID)}`);
  }

  it('records runs by default, with started_t on the clock of t', async () => {
    const log = await startWith({}, { executionCount: 1, outputs: [] });
    const run = log.find((e) => e.kind === 'cell.execute')!;
    expect(run.t).toBe(1200);
    expect(run.data).toMatchObject({ started_t: 1000, status: 'ok' });
    expect(log.some((e) => e.kind === 'cell.outputs_clear')).toBe(true);
  });

  it('records neither event, and digests nothing, when policy.capture.cell_execute is false', async () => {
    const log = await startWith({ cell_execute: false });
    expect(log.map((e) => e.kind)).toEqual(['session.start', 'doc.open', 'session.end']);
    expect(validateChain(log).ok).toBe(true);
  });
});

describe('SessionRegistry', () => {
  it('ends every session and forgets them', async () => {
    const server = new FakeServer();
    const registry = new SessionRegistry();
    registry.add(await start(server, 'hw1', '00000000-0000-4000-8000-000000000001'));
    registry.add(await start(server, 'hw2', '00000000-0000-4000-8000-000000000002'));
    expect(registry.get('hw2')?.sessionId).toBe('00000000-0000-4000-8000-000000000002');
    await registry.endAll('shutdown');
    expect(registry.all()).toEqual([]);
    for (const root of ['hw1', 'hw2']) {
      const file = [...server.files.keys()].find(
        (p) => p.startsWith(`${root}/`) && p.endsWith('.slog'),
      )!;
      expect(entries(server, file).map((e) => e.kind)).toEqual(['session.start', 'session.end']);
    }
  });
});
