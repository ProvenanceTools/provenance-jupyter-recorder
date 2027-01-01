/**
 * A save of a tab whose file changed on disk: the Overwrite path of Task 6.4 (option B).
 *
 * JupyterLab finds the change only when the student saves, and asks. **Overwrite** writes the
 * tab's text over the disk version. The log then records, in order:
 *
 * 1. `fs.external_change` from the tab's text `X` to the disk version `Y`, so the log shows what
 *    was on disk. The analyzer's copy becomes `Y`.
 * 2. `doc.open` of `X`, which re-anchors the analyzer on the tab's text. No `doc.close` comes
 *    first: the student did not close anything.
 * 3. `doc.save`, the save itself, which matches the re-anchored copy.
 *
 * This is the sequence proposed to the monorepo owner (request 15). A save with nothing held,
 * or whose held version is what was saved (the watcher saw the save itself first), is an
 * ordinary `doc.save`.
 */

import { sha256Hex, type DocOpenPayload } from '../../core/index';
import type { SessionHost } from '../session/session-host';
import { tabToDiskChange, type TabDiskState } from './external-change-coordinator';

/**
 * Records a completed save. `tabContent` is the tab's recorded content, `savedHash` the hash of
 * the file as saved, and `reopen` the doc.open the document would record now.
 */
export function recordSave(
  host: Pick<SessionHost, 'emit'>,
  path: string,
  tabContent: string,
  savedHash: string,
  disk: TabDiskState,
  reopen: () => DocOpenPayload,
): void {
  const held = disk.take();
  // The watcher may report the save itself before the save is recorded: not a change.
  const isTheSave = held !== null && held.content !== null && sha256Hex(held.content) === savedHash;
  const change = held !== null && !isTheSave ? tabToDiskChange(path, tabContent, held) : null;
  if (change !== null) {
    host.emit('fs.external_change', change);
    host.emit('doc.open', reopen());
  }
  disk.settled(savedHash);
  host.emit('doc.save', { path, sha256: savedHash });
}
