/**
 * Changes on disk to reviewed files, to fs.external_change, or to the tab that has them open.
 *
 * Ported from VS Code's `wiring/fs-watcher.ts` (PRD §4.5). The browser cannot watch a disk, so
 * the server does (`provjup/watch/`, `POST /provjup/watch`): it reports which paths changed, in
 * batches, on Jupyter Server's event stream. This module reads each changed file and records it
 * as VS Code's handlers do:
 *
 * - modify: compared with the file's expected content; reported only when it differs and is
 *   not a state the log recently showed. A file with no expected content (never opened in this
 *   session) is skipped, as in VS Code: there is nothing to compare it with.
 * - create: reported with its content, which becomes the expected content. If the file already
 *   had expected content, it is a modify against it instead.
 * - delete: reported with the last known hash, or `''` when there is none, and forgotten.
 *
 * The payload's content fields come from VS Code's `buildExternalChangeContent`. A notebook is
 * compared and recorded as its `ipynb-source-v1` view, as its doc.* events are; a notebook that
 * has no recordable view is not reported, and `onProblem` says why.
 *
 * Differences JupyterLab forces:
 * - A change to a file open in a tab is handed to the tab's wiring, which holds it: JupyterLab
 *   never reloads a tab from disk, so the change is recorded when the tab takes the disk version
 *   (Task 6.4, option B; `external-change-coordinator.ts`).
 * - There is no tolerance window after the editor's own writes. VS Code needs one because its
 *   watcher also sees the files it is editing; here the tab drops the echo of its own save,
 *   because that matches the disk version it knows.
 * - Git notices (`kind: 'git'`) are left for the git wiring (Task 8.2), and no explanation tag
 *   is set yet.
 *
 * Changes are recorded in the order the server reported them, one file at a time.
 */

import { sha256Hex, resolvePathRole } from '../../core/index';
import type { FsExternalChangePayload, ResolvedScope } from '../../core/index';
import { buildExternalChangeContent } from '../../vscode-recorder/index';
import { viewOfSavedNotebook } from '../../notebook/view-save';
import type { FetchResult } from '../io/server-client';
import type { SessionHost } from '../session/session-host';
import { routePath, type Route } from '../session/session-router';
import type { Disposable, SignalLike } from '../wiring/jupyter-documents';
import { isNotebookPath } from '../wiring/jupyter-documents';
import type { ExpectedContentRegistry } from './expected-content';

/** The schema of the server's disk-change events (`provjup/api/watch.py`). */
export const FS_CHANGE_SCHEMA_ID =
  'https://github.com/ProvenanceTools/provenance-jupyter-recorder/events/fs-change/v1';

export type DiskOperation = 'create' | 'modify' | 'delete';

/** One reported change. `path` is relative to the server root. */
export interface DiskChange {
  readonly kind: 'file' | 'git';
  readonly path: string;
  readonly op: DiskOperation;
}

/** One batch, from the folder watcher for `root`. */
export interface DiskChangeBatch {
  readonly root: string;
  readonly changes: readonly DiskChange[];
}

const OPERATIONS: ReadonlySet<string> = new Set(['create', 'modify', 'delete']);

function isDiskChange(value: unknown): value is DiskChange {
  if (typeof value !== 'object' || value === null) return false;
  const { kind, path, op } = value as Record<string, unknown>;
  return (
    (kind === 'file' || kind === 'git') &&
    typeof path === 'string' &&
    typeof op === 'string' &&
    OPERATIONS.has(op)
  );
}

/** The batch an event-stream message carries, or `null` for any other message. */
export function parseDiskChangeBatch(message: unknown): DiskChangeBatch | null {
  if (typeof message !== 'object' || message === null) return null;
  const { schema_id, root, changes } = message as Record<string, unknown>;
  if (schema_id !== FS_CHANGE_SCHEMA_ID || typeof root !== 'string') return null;
  if (!Array.isArray(changes) || !changes.every(isDiskChange)) return null;
  return { root, changes };
}

/** The parts of a recording session this module uses. */
export interface WatchedSession {
  readonly root: string;
  readonly host: Pick<SessionHost, 'emit'>;
  readonly scope: ResolvedScope;
  readonly expected: ExpectedContentRegistry;
  /** True while the assignment-relative path is open in a tab. */
  isOpen(path: string): boolean;
  /** Hands a change to an open file to its tab: the recorded content, or `null` if deleted. */
  diskChangedWhileOpen(path: string, content: string | null): void;
}

export interface FsWatcherDeps {
  sessions: () => readonly WatchedSession[];
  /** Jupyter Server's event stream (`serviceManager.events.stream`). */
  stream: SignalLike<unknown>;
  /** Asks the server to watch an assignment folder (`POST /provjup/watch`). */
  watch: (root: string) => Promise<FetchResult<unknown>>;
  /** The file's text, by server path, or `null` when it is gone or cannot be read. */
  readText: (serverPath: string) => Promise<string | null>;
  /** Told when a folder cannot be watched or a change cannot be recorded. Default: nothing. */
  onProblem?: (message: string) => void;
}

/** A file's content as the log records it: the text, or a notebook's view. */
export type RecordedContent = { ok: true; content: string } | { ok: false; reason: string };

export function recordedContent(path: string, text: string): RecordedContent {
  if (!isNotebookPath(path)) return { ok: true, content: text };
  const view = viewOfSavedNotebook(text);
  return view.ok ? { ok: true, content: view.view } : { ok: false, reason: view.reason };
}

/**
 * The fs.external_change for one change, or `null` when there is nothing to record. Updates the
 * expected content to match the disk. `content` is the file's recorded content after the
 * change, `null` for a delete. Pure apart from the registry.
 */
export function externalChange(
  expected: ExpectedContentRegistry,
  path: string,
  op: DiskOperation,
  content: string | null,
): FsExternalChangePayload | null {
  const known = expected.get(path);
  if (op === 'delete') {
    expected.delete(path);
    return {
      path,
      operation: 'delete',
      old_hash: known?.hash ?? '',
      new_hash: '',
      diff_size: known?.content.length ?? 0,
    };
  }
  if (content === null) return null;
  const newHash = sha256Hex(content);

  if (known === undefined) {
    // A modify needs a baseline. A create is the baseline.
    if (op === 'modify') return null;
    expected.getOrCreate(path, content);
    return {
      path,
      operation: 'create',
      old_hash: '',
      new_hash: newHash,
      diff_size: content.length,
      ...buildExternalChangeContent(content),
    };
  }

  // No real change, or a state the log recently showed (VS Code's recent-state tolerance).
  if (newHash === known.hash || known.hasRecentHash(newHash)) return null;
  const payload: FsExternalChangePayload = {
    path,
    operation: 'modify',
    old_hash: known.hash,
    new_hash: newHash,
    diff_size: Math.abs(content.length - known.content.length),
    ...buildExternalChangeContent(content),
  };
  known.reset(content);
  return payload;
}

export function connectFsWatcher(deps: FsWatcherDeps): Disposable {
  let disposed = false;
  // One change at a time, in the order reported, so the log's order matches the disk's.
  let queue: Promise<void> = Promise.resolve();

  const owner = (batchRoot: string, change: DiskChange): Route<WatchedSession> | null => {
    if (change.kind !== 'file') return null;
    const route = routePath(change.path, deps.sessions());
    // Nested assignments are each watched: record a file once, from its owner's watcher.
    if (route === null || route.session.root !== batchRoot) return null;
    return route;
  };

  const record = async (
    session: WatchedSession,
    path: string,
    change: DiskChange,
  ): Promise<void> => {
    if (resolvePathRole(path, session.scope) !== 'reviewed') return;
    let content: string | null = null;
    if (change.op !== 'delete') {
      const text = await deps.readText(change.path);
      // Gone again before it could be read: its delete is in a later batch.
      if (text === null || disposed) return;
      const recorded = recordedContent(path, text);
      if (!recorded.ok) {
        deps.onProblem?.(`a change to ${change.path} was not recorded: ${recorded.reason}`);
        return;
      }
      content = recorded.content;
    }
    // Open in a tab: held until the tab takes the disk version (Task 6.4).
    if (session.isOpen(path)) {
      session.diskChangedWhileOpen(path, content);
      return;
    }
    const payload = externalChange(session.expected, path, change.op, content);
    if (payload !== null) session.host.emit('fs.external_change', payload);
  };

  const onMessage = (_: unknown, message: unknown): void => {
    const batch = parseDiskChangeBatch(message);
    if (batch === null || disposed) return;
    for (const change of batch.changes) {
      const route = owner(batch.root, change);
      if (route === null) continue;
      queue = queue
        .then(() => (disposed ? undefined : record(route.session, route.path, change)))
        .catch((error: unknown) => deps.onProblem?.(`a disk change failed: ${String(error)}`));
    }
  };

  deps.stream.connect(onMessage);
  for (const session of deps.sessions()) {
    void deps.watch(session.root).then((result) => {
      if (!result.ok && !disposed) {
        deps.onProblem?.(`cannot watch ${session.root || '(root)'}: ${result.message}`);
      }
    });
  }

  return {
    dispose(): void {
      disposed = true;
      deps.stream.disconnect(onMessage);
    },
  };
}
