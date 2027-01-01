/**
 * Same-origin client for the provjup server extension (`provjup/api/routes.py`).
 *
 * The frontend talks only to its own Jupyter server (recorder PRD NG2). Every method returns
 * a value instead of throwing, so a server problem never takes recording down with it.
 */

import { URLExt } from '@jupyterlab/coreutils';
import { ServerConnection } from '@jupyterlab/services';
import type { ExtensionInventory } from '../events/snapshot-payloads';

export interface ManifestFile {
  /** Folder holding the manifest, relative to the server root; `''` is the root. */
  dir: string;
  name: string;
  text: string;
}

export interface HostFacts {
  hostname: string;
  username: string;
  platform: string;
}

export type AppendResult =
  | { kind: 'ok'; size: number }
  | { kind: 'offset_mismatch'; size: number }
  /** `diskFull`: the server said the disk or quota is full (`provjup/api/write_errors.py`). */
  | { kind: 'error'; message: string; diskFull?: boolean };

export type FetchResult<T> = { ok: true; value: T } | { ok: false; message: string };

/** The server operations the recorder uses. Tests implement this with a fake. */
/** The result of replacing a whole file in `.provenance/` (`provjup/fs/atomic_write.py`). */
export type WriteResult = { kind: 'ok'; size: number } | { kind: 'error'; message: string };

export interface ProvjupServer extends SealServer {
  listManifests(): Promise<FetchResult<ManifestFile[]>>;
  appendLog(dir: string, file: string, offset: number, data: string): Promise<AppendResult>;
  /** Replace `<dir>/.provenance/<file>` with `data`, atomically. */
  writeFile(dir: string, file: string, data: string): Promise<WriteResult>;
  hostFacts(): Promise<FetchResult<HostFacts>>;
  /** The installed labextensions and server extensions, with versions. */
  extensions(): Promise<FetchResult<ExtensionInventory>>;
  /** The server's open terminals: shell and working folder (`GET /provjup/terminals`). */
  terminals(): Promise<FetchResult<TerminalFact[]>>;
}

export interface TerminalFact {
  name: string;
  shell: string;
  /** Relative to the server root, `''` for the root; `null` if unknown or outside it. */
  cwd: string | null;
  /** True when the server started it with its shell integration. Absent from older servers. */
  shell_integration?: boolean;
}

/** Checks the shape of `GET /provjup/terminals`, as the server is outside this bundle. */
export function isTerminalFacts(value: unknown): value is { terminals: TerminalFact[] } {
  if (typeof value !== 'object' || value === null) return false;
  const list = (value as { terminals?: unknown }).terminals;
  return (
    Array.isArray(list) &&
    list.every((t: unknown) => {
      if (typeof t !== 'object' || t === null) return false;
      const { name, shell, cwd, shell_integration } = t as Record<string, unknown>;
      return (
        typeof name === 'string' &&
        typeof shell === 'string' &&
        (typeof cwd === 'string' || cwd === null) &&
        (shell_integration === undefined || typeof shell_integration === 'boolean')
      );
    })
  );
}

function isManifestFile(value: unknown): value is ManifestFile {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v['dir'] === 'string' && typeof v['name'] === 'string' && typeof v['text'] === 'string'
  );
}

function isHostFacts(value: unknown): value is HostFacts {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v['hostname'] === 'string' &&
    typeof v['username'] === 'string' &&
    typeof v['platform'] === 'string'
  );
}

/** Checks the shape of `GET /provjup/extensions`, as the server is outside this bundle. */
export function isInventory(value: unknown): value is ExtensionInventory {
  if (typeof value !== 'object' || value === null) return false;
  const { lab, server } = value as Record<string, unknown>;
  const named = (e: unknown): e is Record<string, unknown> =>
    typeof e === 'object' &&
    e !== null &&
    typeof (e as Record<string, unknown>)['name'] === 'string' &&
    typeof (e as Record<string, unknown>)['version'] === 'string';
  return (
    Array.isArray(lab) &&
    lab.every(named) &&
    Array.isArray(server) &&
    server.every((e) => named(e) && typeof e['enabled'] === 'boolean')
  );
}

/** `POST /provjup/seal/scan`: every file in an assignment folder (`provjup/seal/scan.py`). */
export interface SealWalk {
  paths: string[];
  had_unreadable_dir: boolean;
  symlink_paths: string[];
}

/** What the server found at one path. `real` is a present file's path with links resolved. */
export interface SealFileState {
  path: string;
  status: 'present' | 'missing' | 'unreadable' | 'out_of_workspace';
  sha256: string | null;
  real: string | null;
}

/** `POST /provjup/seal/hash`: each path in the order asked, and each log's sha256. */
export interface SealHashes {
  files: SealFileState[];
  logs: Record<string, string>;
}

/** `POST /provjup/seal/gitattributes`: `existing` is the text already there; `link`, a link. */
export type GitAttributesReply =
  | { kind: 'created' }
  | { kind: 'already_present'; existing?: string; link?: boolean }
  | { kind: 'failed'; message: string };

/** The rolling seal's server operations (`provjup/api/seal.py`, `seal_write.py`). */
export interface SealServer {
  sealScan(dir: string): Promise<FetchResult<SealWalk>>;
  sealHash(dir: string, paths: string[], logs: string[]): Promise<FetchResult<SealHashes>>;
  /** Replace the session's `.json` and `.sig` together. */
  sealWrite(
    dir: string,
    json: { file: string; data: string },
    sig: { file: string; data: string },
  ): Promise<FetchResult<null>>;
  gitAttributes(dir: string, data: string): Promise<FetchResult<GitAttributesReply>>;
  /** The installed labextension's `extension_hash` (`GET /provjup/extension-hash`). */
  extensionHash(): Promise<FetchResult<string>>;
}

const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');
const isSha256 = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const STATUSES: readonly string[] = ['present', 'missing', 'unreadable', 'out_of_workspace'];

export function isSealWalk(value: unknown): value is SealWalk {
  if (typeof value !== 'object' || value === null) return false;
  const walk = value as Record<string, unknown>;
  return (
    isStrings(walk['paths']) &&
    typeof walk['had_unreadable_dir'] === 'boolean' &&
    isStrings(walk['symlink_paths'])
  );
}

function isSealFileState(value: unknown): value is SealFileState {
  if (typeof value !== 'object' || value === null) return false;
  const file = value as Record<string, unknown>;
  if (typeof file['path'] !== 'string' || !STATUSES.includes(file['status'] as string)) {
    return false;
  }
  // A present file always carries its hash and real path; anything else carries neither.
  return file['status'] === 'present'
    ? isSha256(file['sha256']) && typeof file['real'] === 'string'
    : file['sha256'] === null && file['real'] === null;
}

export function isSealHashes(value: unknown): value is SealHashes {
  if (typeof value !== 'object' || value === null) return false;
  const body = value as Record<string, unknown>;
  const logs = body['logs'];
  return (
    Array.isArray(body['files']) &&
    body['files'].every(isSealFileState) &&
    typeof logs === 'object' &&
    logs !== null &&
    Object.values(logs).every(isSha256)
  );
}

export function isGitAttributesReply(value: unknown): value is GitAttributesReply {
  if (typeof value !== 'object' || value === null) return false;
  const reply = value as Record<string, unknown>;
  switch (reply['kind']) {
    case 'created':
      return true;
    case 'already_present':
      return (
        (reply['existing'] === undefined || typeof reply['existing'] === 'string') &&
        (reply['link'] === undefined || typeof reply['link'] === 'boolean')
      );
    case 'failed':
      return typeof reply['message'] === 'string';
    default:
      return false;
  }
}

export class ServerClient implements ProvjupServer, SealServer {
  constructor(private readonly settings: ServerConnection.ISettings) {}

  async listManifests(): Promise<FetchResult<ManifestFile[]>> {
    const body = await this.request('manifests', { method: 'GET' });
    if (!body.ok) return body;
    const list = (body.value as { manifests?: unknown }).manifests;
    if (!Array.isArray(list) || !list.every(isManifestFile)) {
      return { ok: false, message: 'malformed manifests response' };
    }
    return { ok: true, value: list };
  }

  async appendLog(dir: string, file: string, offset: number, data: string): Promise<AppendResult> {
    let response: Response;
    try {
      response = await ServerConnection.makeRequest(
        URLExt.join(this.settings.baseUrl, 'provjup', 'log', 'append'),
        { method: 'POST', body: JSON.stringify({ dir, file, offset, data }) },
        this.settings,
      );
    } catch (error) {
      return { kind: 'error', message: String(error) };
    }
    const parsed = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    const size = parsed?.['size'];
    if (response.status === 200 && typeof size === 'number') return { kind: 'ok', size };
    if (response.status === 409 && typeof size === 'number')
      return { kind: 'offset_mismatch', size };
    const message =
      typeof parsed?.['error'] === 'string' ? parsed['error'] : `HTTP ${response.status}`;
    return parsed?.['disk_full'] === true
      ? { kind: 'error', message, diskFull: true }
      : { kind: 'error', message };
  }

  async writeFile(dir: string, file: string, data: string): Promise<WriteResult> {
    let response: Response;
    try {
      response = await ServerConnection.makeRequest(
        URLExt.join(this.settings.baseUrl, 'provjup', 'files', 'write'),
        { method: 'POST', body: JSON.stringify({ dir, file, data }) },
        this.settings,
      );
    } catch (error) {
      return { kind: 'error', message: String(error) };
    }
    const parsed = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    const size = parsed?.['size'];
    if (response.status === 200 && typeof size === 'number') return { kind: 'ok', size };
    const message =
      typeof parsed?.['error'] === 'string' ? parsed['error'] : `HTTP ${response.status}`;
    return { kind: 'error', message };
  }

  async hostFacts(): Promise<FetchResult<HostFacts>> {
    const body = await this.request('host', { method: 'GET' });
    if (!body.ok) return body;
    return isHostFacts(body.value)
      ? { ok: true, value: body.value }
      : { ok: false, message: 'malformed host response' };
  }

  async terminals(): Promise<FetchResult<TerminalFact[]>> {
    const body = await this.request('terminals', { method: 'GET' });
    if (!body.ok) return body;
    return isTerminalFacts(body.value)
      ? { ok: true, value: body.value.terminals }
      : { ok: false, message: 'malformed terminals response' };
  }

  /** Starts the server reporting disk changes under `root` on the event stream. */
  async watch(root: string): Promise<FetchResult<unknown>> {
    return this.request('watch', { method: 'POST', body: JSON.stringify({ root }) });
  }

  async extensions(): Promise<FetchResult<ExtensionInventory>> {
    const body = await this.request('extensions', { method: 'GET' });
    if (!body.ok) return body;
    return isInventory(body.value)
      ? { ok: true, value: body.value }
      : { ok: false, message: 'malformed extensions response' };
  }

  async sealScan(dir: string): Promise<FetchResult<SealWalk>> {
    const body = await this.post('seal/scan', { dir });
    if (!body.ok) return body;
    return isSealWalk(body.value)
      ? { ok: true, value: body.value }
      : { ok: false, message: 'malformed seal scan response' };
  }

  async sealHash(dir: string, paths: string[], logs: string[]): Promise<FetchResult<SealHashes>> {
    const body = await this.post('seal/hash', { dir, paths, logs });
    if (!body.ok) return body;
    // The files come back in the order asked, one for each path.
    return isSealHashes(body.value) &&
      body.value.files.length === paths.length &&
      body.value.files.every((file, index) => file.path === paths[index])
      ? { ok: true, value: body.value }
      : { ok: false, message: 'malformed seal hash response' };
  }

  async sealWrite(
    dir: string,
    json: { file: string; data: string },
    sig: { file: string; data: string },
  ): Promise<FetchResult<null>> {
    const body = await this.post('seal/write', { dir, json, sig });
    return body.ok ? { ok: true, value: null } : body;
  }

  async gitAttributes(dir: string, data: string): Promise<FetchResult<GitAttributesReply>> {
    const body = await this.post('seal/gitattributes', { dir, data });
    if (!body.ok) return body;
    return isGitAttributesReply(body.value)
      ? { ok: true, value: body.value }
      : { ok: false, message: 'malformed gitattributes response' };
  }

  async extensionHash(): Promise<FetchResult<string>> {
    const body = await this.post('extension-hash', null);
    if (!body.ok) return body;
    const hash = (body.value as { extension_hash?: unknown }).extension_hash;
    return isSha256(hash)
      ? { ok: true, value: hash }
      : { ok: false, message: 'malformed extension hash' };
  }

  /**
   * A JSON request whose failure keeps the server's reason, as `writeFile` does. `body` null
   * is a GET.
   */
  private async post(path: string, body: unknown): Promise<FetchResult<unknown>> {
    let response: Response;
    try {
      response = await ServerConnection.makeRequest(
        URLExt.join(this.settings.baseUrl, 'provjup', ...path.split('/')),
        body === null ? { method: 'GET' } : { method: 'POST', body: JSON.stringify(body) },
        this.settings,
      );
    } catch (error) {
      return { ok: false, message: String(error) };
    }
    const parsed = (await response.json().catch(() => null)) as unknown;
    if (response.ok && parsed !== null) return { ok: true, value: parsed };
    const reason = (parsed as { error?: unknown } | null)?.error;
    return { ok: false, message: typeof reason === 'string' ? reason : `HTTP ${response.status}` };
  }

  private async request(path: string, init: RequestInit): Promise<FetchResult<unknown>> {
    try {
      const response = await ServerConnection.makeRequest(
        URLExt.join(this.settings.baseUrl, 'provjup', path),
        init,
        this.settings,
      );
      if (!response.ok) return { ok: false, message: `HTTP ${response.status}` };
      return { ok: true, value: (await response.json()) as unknown };
    } catch (error) {
      return { ok: false, message: String(error) };
    }
  }
}
