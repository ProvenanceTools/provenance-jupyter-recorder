/**
 * Tests for src/recorder/session/session-seal.ts, through the session that drives it: when the
 * rolling seal rolls, and what each roll covers. The server is faked at the seam, and the
 * seal's timers are fired by hand.
 */

import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { FixedClock } from '../../../src/core/index';
import type { BundleManifest, Manifest } from '../../../src/core/index';
import { verifyManifestText } from '../../../src/recorder/activation/manifest-loader';
import type { Timers } from '../../../src/recorder/io/session-writer';
import {
  slogFileName,
  startRecordingSession,
} from '../../../src/recorder/session/recording-session';
import type { SealTimers } from '../../../src/vscode-recorder/index';
import { FakeServer } from '../../support/fake-server';
import { signedManifest, testKey } from '../../support/manifests';

const SESSION_ID = '00000000-0000-4000-8000-0000000000bb';
const DIR = 'data100/hw1';
const SLOG = `${DIR}/.provenance/${slogFileName(SESSION_ID)}`;
const noTimers: Timers = { setInterval: () => 0, clearInterval: () => undefined };

/** Seal timers that fire only when the test says so. */
class ManualTimers implements SealTimers {
  private next = 0;
  readonly pending = new Map<number, () => void>();
  setTimeout = (fn: () => void): number => {
    this.next++;
    this.pending.set(this.next, fn);
    return this.next;
  };
  clearTimeout = (handle: unknown): void => {
    this.pending.delete(handle as number);
  };
  fireAll(): void {
    const due = [...this.pending.values()];
    this.pending.clear();
    for (const fn of due) fn();
  }
}

let manifest: Manifest;

beforeAll(async () => {
  const root = await testKey();
  const result = await verifyManifestText(
    JSON.stringify(await signedManifest({ root, filesUnderReview: ['hw1.ipynb', 'gone.py'] })),
    root.publicKeyHex,
  );
  if (!result.ok) throw new Error('fixture manifest did not verify');
  manifest = result.value;
});

const sha256 = (bytes: Uint8Array | string): string =>
  createHash('sha256').update(bytes).digest('hex');

async function start(server = new FakeServer()) {
  server.files.set(`${DIR}/hw1.ipynb`, new TextEncoder().encode('{"cells": []}'));
  const clock = new FixedClock(0, new Date('2026-11-13T00:00:00.000Z'));
  const timers = new ManualTimers();
  const errors: string[] = [];
  const session = await startRecordingSession({
    server,
    root: DIR,
    manifest,
    clock,
    host: server.host,
    recorderVersion: '0.0.0',
    jupyterlabVersion: '4.5.0',
    newSessionId: () => SESSION_ID,
    timers: noTimers,
    deferCheckpoint: (fn) => fn(),
    sealTimers: timers,
    onSealError: (message) => errors.push(message),
  });
  return { server, session, clock, timers, errors };
}

/** Wait until `count` seals have been written: a timer's roll runs on the seal's own chain. */
async function sealsWritten(server: FakeServer, count: number): Promise<void> {
  for (let i = 0; i < 100 && server.sealWrites.length < count; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  expect(server.sealWrites).toHaveLength(count);
}

const seal = (server: FakeServer, index = -1): BundleManifest =>
  JSON.parse(server.sealWrites.at(index)!.json) as BundleManifest;

describe('the rolling seal in a session', () => {
  it('seals from the first entry, after creating .gitattributes', async () => {
    const { server, session, errors } = await start();
    await session.seal.started;

    expect(server.files.has(`${DIR}/.provenance/.gitattributes`)).toBe(true);
    expect(server.sealWrites).toHaveLength(1);
    const first = seal(server);
    expect(first.sessions).toEqual([
      {
        session_id: SESSION_ID,
        prev_session_id: null,
        slog_sha256: sha256(server.files.get(SLOG)!),
        meta_sha256: sha256(server.files.get(`${SLOG}.meta`)!),
      },
    ]);
    expect(first.submission_files).toEqual([
      { path: 'hw1.ipynb', status: 'present', sha256: sha256('{"cells": []}'), role: 'reviewed' },
      { path: 'gone.py', status: 'missing', sha256: null, role: 'reviewed' },
    ]);
    expect(first).toMatchObject({
      assignment_id: 'hw1',
      semester: 'fa26',
      extension_hash: 'e'.repeat(64),
    });
    expect(first).not.toHaveProperty('final');
    expect(server.sealWrites[0]!.jsonFile).toBe(`manifest-${SESSION_ID}.json`);
    expect(errors).toEqual([]);
  });

  it('does not make the session wait for the seal', async () => {
    const server = new FakeServer();
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const answer = server.extensionHash.bind(server);
    server.extensionHash = async () => {
      await held;
      return answer();
    };
    const { session } = await start(server);
    // Started and recording, with the first roll still waiting on the server.
    expect(session.host.emit('focus.change', { gained: true })).not.toBeNull();
    expect(server.sealWrites).toEqual([]);
    release();
    await session.seal.started;
    expect(server.sealWrites).toHaveLength(1);
  });

  it('re-seals after a save, once the burst of saves is over, covering the save', async () => {
    const { server, session, timers } = await start();
    await session.seal.started;
    session.host.emit('doc.save', { path: 'hw1.ipynb', sha256: 'a'.repeat(64) });
    session.host.emit('doc.save', { path: 'hw1.ipynb', sha256: 'b'.repeat(64) });
    expect(timers.pending.size).toBe(1);
    timers.fireAll();
    await sealsWritten(server, 2);
    await session.end('test');

    // The save roll flushed the log first, so its hash covers both saves.
    const afterSave = server.sealWrites[1]!;
    const log = server.text(SLOG);
    const throughSaves = log.slice(0, log.indexOf('\n', log.lastIndexOf('"doc.save"')) + 1);
    expect(JSON.parse(afterSave.json).sessions[0].slog_sha256).toBe(sha256(throughSaves));
  });

  it('re-seals after a checkpoint, no more than once a minute, deferring rather than dropping', async () => {
    const { server, session, clock, timers } = await start();
    await session.seal.started;
    for (let i = 0; i < 100; i++) session.host.emit('focus.change', { gained: i % 2 === 0 });
    await session.checkpoints.drain();
    // A checkpoint within a minute of the start roll is deferred to the end of that minute.
    expect(server.sealWrites).toHaveLength(1);
    expect(timers.pending.size).toBe(1);
    clock.advance(60_000);
    timers.fireAll();
    await sealsWritten(server, 2);
    await session.end('test');
    const afterCheckpoint = seal(server, 1);
    expect(afterCheckpoint.sessions[0]!.meta_sha256).not.toBe(
      seal(server, 0).sessions[0]!.meta_sha256,
    );
  });

  it('takes a final roll at the end, over the whole log and meta, and nothing after it', async () => {
    const { server, session, timers } = await start();
    await session.seal.started;
    session.host.emit('doc.save', { path: 'hw1.ipynb', sha256: 'a'.repeat(64) });
    await session.end('page_closed');

    const last = seal(server);
    expect(last.final).toBe(true);
    expect(last.sessions[0]!.slog_sha256).toBe(sha256(server.files.get(SLOG)!));
    expect(server.text(SLOG)).toContain('"session.end"');
    expect(last.sessions[0]!.meta_sha256).toBe(sha256(server.files.get(`${SLOG}.meta`)!));
    // The pending save roll was cancelled by the final roll.
    const count = server.sealWrites.length;
    timers.fireAll();
    await Promise.resolve();
    expect(server.sealWrites).toHaveLength(count);
    expect(server.sealWrites.filter((w) => JSON.parse(w.json).final === true)).toHaveLength(1);
  });

  it('reports a roll that cannot be signed without an extension hash, and asks again next time', async () => {
    const server = new FakeServer();
    server.extensionHashValue = { ok: false, message: 'the provjup labextension is not installed' };
    const { session, errors } = await start(server);
    await session.seal.started;
    expect(server.sealWrites).toEqual([]);
    expect(errors).toEqual(['extension hash: the provjup labextension is not installed']);

    server.extensionHashValue = { ok: true, value: 'f'.repeat(64) };
    await session.end('test');
    expect(server.extensionHashCalls).toBe(2);
    expect(seal(server)).toMatchObject({ extension_hash: 'f'.repeat(64), final: true });
  });

  it('asks for the extension hash once per session', async () => {
    const { server, session, timers } = await start();
    await session.seal.started;
    session.host.emit('doc.save', { path: 'hw1.ipynb', sha256: 'a'.repeat(64) });
    timers.fireAll();
    await session.end('test');
    expect(server.sealWrites).toHaveLength(3);
    expect(server.extensionHashCalls).toBe(1);
  });

  it('keeps recording when a seal cannot be written', async () => {
    const server = new FakeServer();
    server.failNextSealWrites = 1;
    const { session, errors } = await start(server);
    await session.seal.started;
    expect(errors).toEqual(['write: write failed: disk full']);
    expect(session.degraded).toBe(false);
    expect(session.host.emit('focus.change', { gained: true })).not.toBeNull();
    await session.end('test');
    expect(seal(server).final).toBe(true);
  });
});
