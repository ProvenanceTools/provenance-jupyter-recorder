/**
 * An in-memory stand-in for the provjup server extension. Appends follow the same offset rule
 * as `provjup/fs/slog_append.py`, whole-file writes replace the file as
 * `provjup/fs/atomic_write.py` does, and a test can make the next appends or writes fail. The
 * seal routes follow `provjup/seal/`: the scan skips `.git` and `.provenance` folders, neither
 * write creates `.provenance/`, and `.gitattributes` is never overwritten.
 */

import { createHash } from 'node:crypto';

import type { ExtensionInventory } from '../../src/recorder/events/snapshot-payloads';
import type {
  AppendResult,
  FetchResult,
  GitAttributesReply,
  HostFacts,
  ManifestFile,
  ProvjupServer,
  SealFileState,
  SealHashes,
  SealWalk,
  TerminalFact,
  WriteResult,
} from '../../src/recorder/io/server-client';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class FakeServer implements ProvjupServer {
  readonly files = new Map<string, Uint8Array>();
  manifests: ManifestFile[] = [];
  host: HostFacts = { hostname: 'jupyter-student', username: 'jovyan', platform: 'Linux' };
  inventory: ExtensionInventory = { lab: [], server: [] };
  terminalFacts: TerminalFact[] = [];
  /** Fail this many upcoming appends without writing. */
  failNext = 0;
  /** When failing appends, say the disk is full, as the server does for ENOSPC. */
  diskFull = false;
  /** Write this many upcoming appends but report a network error, as a lost reply would. */
  loseReplies = 0;
  appendCalls = 0;
  /** Fail this many upcoming whole-file writes without writing. */
  failNextWrites = 0;
  writeCalls = 0;
  /** What `GET /provjup/extension-hash` answers; a string is an error. */
  extensionHashValue: { ok: true; value: string } | { ok: false; message: string } = {
    ok: true,
    value: 'e'.repeat(64),
  };
  extensionHashCalls = 0;
  /** Every seal pair written, in order. */
  readonly sealWrites: { dir: string; json: string; sig: string; jsonFile: string }[] = [];
  /** Fail this many upcoming seal writes. */
  failNextSealWrites = 0;

  text(path: string): string {
    return decoder.decode(this.files.get(path) ?? new Uint8Array());
  }

  /** Simulate another writer appending to a file. */
  foreignWrite(path: string, data: string): void {
    const current = this.files.get(path) ?? new Uint8Array();
    this.files.set(path, concat(current, encoder.encode(data)));
  }

  listManifests(): Promise<FetchResult<ManifestFile[]>> {
    return Promise.resolve({ ok: true, value: this.manifests });
  }

  hostFacts(): Promise<FetchResult<HostFacts>> {
    return Promise.resolve({ ok: true, value: this.host });
  }

  extensions(): Promise<FetchResult<ExtensionInventory>> {
    return Promise.resolve({ ok: true, value: this.inventory });
  }

  terminals(): Promise<FetchResult<TerminalFact[]>> {
    return Promise.resolve({ ok: true, value: this.terminalFacts });
  }

  appendLog(dir: string, file: string, offset: number, data: string): Promise<AppendResult> {
    this.appendCalls++;
    if (this.failNext > 0) {
      this.failNext--;
      return Promise.resolve(
        this.diskFull
          ? { kind: 'error', message: 'write failed: No space left on device', diskFull: true }
          : { kind: 'error', message: 'network down' },
      );
    }
    const path = `${dir}/.provenance/${file}`;
    const current = this.files.get(path) ?? new Uint8Array();
    if (current.length !== offset) {
      return Promise.resolve({ kind: 'offset_mismatch', size: current.length });
    }
    const next = concat(current, encoder.encode(data));
    this.files.set(path, next);
    if (this.loseReplies > 0) {
      this.loseReplies--;
      return Promise.resolve({ kind: 'error', message: 'reply lost' });
    }
    return Promise.resolve({ kind: 'ok', size: next.length });
  }

  writeFile(dir: string, file: string, data: string): Promise<WriteResult> {
    this.writeCalls++;
    if (this.failNextWrites > 0) {
      this.failNextWrites--;
      return Promise.resolve({ kind: 'error', message: 'disk full' });
    }
    const bytes = encoder.encode(data);
    this.files.set(`${dir}/.provenance/${file}`, bytes);
    return Promise.resolve({ kind: 'ok', size: bytes.length });
  }

  /** The files under `dir`, relative to it, sorted, without `.git` or `.provenance` folders. */
  sealScan(dir: string): Promise<FetchResult<SealWalk>> {
    const prefix = `${dir}/`;
    const paths = [...this.files.keys()]
      .filter((path) => path.startsWith(prefix))
      .map((path) => path.slice(prefix.length))
      .filter(
        (path) =>
          !path
            .split('/')
            .slice(0, -1)
            .some((s) => s === '.git' || s === '.provenance'),
      )
      .sort();
    return Promise.resolve({
      ok: true,
      value: { paths, had_unreadable_dir: false, symlink_paths: [] },
    });
  }

  sealHash(dir: string, paths: string[], logs: string[]): Promise<FetchResult<SealHashes>> {
    const files = paths.map((path): SealFileState => {
      const bytes = this.files.get(`${dir}/${path}`);
      return bytes === undefined
        ? { path, status: 'missing', sha256: null, real: null }
        : { path, status: 'present', sha256: sha256(bytes), real: path };
    });
    const hashes = Object.fromEntries(
      logs.map((log) => [
        log,
        sha256(this.files.get(`${dir}/.provenance/${log}`) ?? new Uint8Array()),
      ]),
    );
    return Promise.resolve({ ok: true, value: { files, logs: hashes } });
  }

  sealWrite(
    dir: string,
    json: { file: string; data: string },
    sig: { file: string; data: string },
  ): Promise<FetchResult<null>> {
    if (this.failNextSealWrites > 0) {
      this.failNextSealWrites--;
      return Promise.resolve({ ok: false, message: 'write failed: disk full' });
    }
    if (!this.hasProvenance(dir))
      return Promise.resolve({ ok: false, message: '.provenance is missing' });
    this.files.set(`${dir}/.provenance/${json.file}`, encoder.encode(json.data));
    this.files.set(`${dir}/.provenance/${sig.file}`, encoder.encode(sig.data));
    this.sealWrites.push({ dir, json: json.data, sig: sig.data, jsonFile: json.file });
    return Promise.resolve({ ok: true, value: null });
  }

  gitAttributes(dir: string, data: string): Promise<FetchResult<GitAttributesReply>> {
    if (!this.hasProvenance(dir))
      return Promise.resolve({ ok: false, message: '.provenance is missing' });
    const path = `${dir}/.provenance/.gitattributes`;
    const existing = this.files.get(path);
    if (existing !== undefined) {
      return Promise.resolve({
        ok: true,
        value: { kind: 'already_present', existing: decoder.decode(existing) },
      });
    }
    this.files.set(path, encoder.encode(data));
    return Promise.resolve({ ok: true, value: { kind: 'created' } });
  }

  extensionHash(): Promise<FetchResult<string>> {
    this.extensionHashCalls++;
    return Promise.resolve(this.extensionHashValue);
  }

  private hasProvenance(dir: string): boolean {
    return [...this.files.keys()].some((path) => path.startsWith(`${dir}/.provenance/`));
  }
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}
