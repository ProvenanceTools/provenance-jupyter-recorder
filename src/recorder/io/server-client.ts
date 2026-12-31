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

export interface ProvjupServer {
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

export class ServerClient implements ProvjupServer {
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
