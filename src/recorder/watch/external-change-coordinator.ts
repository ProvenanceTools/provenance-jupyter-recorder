/**
 * A file open in a tab whose disk version changed: held until the tab takes it (Task 6.4).
 *
 * JupyterLab never reloads a tab from disk, and it asks the student only at the next save:
 * Revert (load the disk version) or Overwrite (keep the tab's). So the change is recorded when
 * the tab takes the disk version, never when the watcher sees it (option B, agreed with the
 * monorepo owner, request 15 of `docs/monorepo-owner-requests.md`). Until then the log keeps
 * describing the tab, and the student's keystrokes stay positions in the tab's text.
 *
 * Each open document holds one `TabDiskState`. It knows the hash of the disk as the tab last
 * saw it (at open, save and revert), and holds the latest different version the watcher
 * reported. A report matching the known hash is the tab's own save, or a change undone, and
 * drops what was held. Only the last version is kept: if the disk changes several times before
 * the student chooses, the log records only the last one.
 *
 * Contents here are recorded contents: a file's text, or a notebook's `ipynb-source-v1` view.
 */

import { sha256Hex } from '../../core/index';
import type { FsExternalChangePayload } from '../../core/index';
import { buildExternalChangeContent } from '../../vscode-recorder/index';
import type { SessionHost } from '../session/session-host';
import { rememberContent, type ExpectedContentRegistry } from './expected-content';

/** What the watcher found on disk: the recorded content, or `null` when the file is gone. */
export interface DiskVersion {
  readonly content: string | null;
}

export class TabDiskState {
  private held: DiskVersion | null = null;

  /** `knownHash`: the hash of the disk as the tab loaded it. */
  constructor(private knownHash: string) {}

  /** The watcher reported the file. A report matching what the tab knows drops what was held. */
  saw(version: DiskVersion): void {
    const sameAsKnown = version.content !== null && sha256Hex(version.content) === this.knownHash;
    this.held = sameAsKnown ? null : version;
  }

  /** Tab and disk agree again, on `hash`: after a save or a revert. Nothing is held. */
  settled(hash: string): void {
    this.knownHash = hash;
    this.held = null;
  }

  /** The disk version held since the tab last agreed with the disk, and forgets it. */
  take(): DiskVersion | null {
    const held = this.held;
    this.held = null;
    return held;
  }
}

/**
 * The fs.external_change from the tab's recorded content to a disk version, or `null` when
 * they are the same. `tabContent` is what the log last showed for the file.
 */
export function tabToDiskChange(
  path: string,
  tabContent: string,
  disk: DiskVersion,
): FsExternalChangePayload | null {
  const oldHash = sha256Hex(tabContent);
  if (disk.content === null) {
    return {
      path,
      operation: 'delete',
      old_hash: oldHash,
      new_hash: '',
      diff_size: tabContent.length,
    };
  }
  const newHash = sha256Hex(disk.content);
  if (newHash === oldHash) return null;
  return {
    path,
    operation: 'modify',
    old_hash: oldHash,
    new_hash: newHash,
    diff_size: Math.abs(disk.content.length - tabContent.length),
    ...buildExternalChangeContent(disk.content),
  };
}

/**
 * After `doc.close`: a disk version the tab never took is recorded now, against the tab's last
 * content, and becomes the file's expected content. The file is no longer open, so this is the
 * ordinary path for a file that changed on disk.
 */
export function recordDiskAfterClose(
  host: Pick<SessionHost, 'emit'>,
  expected: ExpectedContentRegistry | null,
  path: string,
  tabContent: string,
  disk: TabDiskState,
): void {
  const held = disk.take();
  if (held === null) return;
  const change = tabToDiskChange(path, tabContent, held);
  if (change === null) return;
  host.emit('fs.external_change', change);
  if (held.content === null) expected?.delete(path);
  else rememberContent(expected, path, held.content);
}
