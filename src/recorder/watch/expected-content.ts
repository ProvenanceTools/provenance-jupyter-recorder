/**
 * What the log last showed of each reviewed file, for comparing with the disk.
 *
 * The model is the VS Code recorder's `ExpectedContentRegistry`, imported unchanged: one per
 * session, built from the manifest's scope, so a path is held only while it is under review and
 * the registry's cap applies as in VS Code. The content of a notebook is its `ipynb-source-v1`
 * view, the text the log describes, never the raw JSON.
 *
 * VS Code updates the model on every keystroke. Here the wirings update it only when a document
 * opens and closes, because only files that are not open in a tab are compared with the disk
 * (`fs-watcher.ts`); a tab's own text stays in its wiring. That keeps hashing off the keystroke
 * path.
 */

import { ExpectedContentRegistry } from '../../vscode-recorder/index';

export { ExpectedContentRegistry };

/** Records `content` as the path's last known content, if the path is under review. */
export function rememberContent(
  registry: ExpectedContentRegistry | null,
  path: string,
  content: string,
): void {
  if (registry === null || !registry.isWatched(path)) return;
  registry.getOrCreate(path, content).reset(content);
}
