/**
 * JupyterLab plugin entry.
 *
 * The plugin has no settings, so it has no settings schema: students get no knobs to change.
 * On start it activates recording for every verified assignment folder
 * under the server root, records edits, cursor moves and selections in notebooks and text files
 * in those folders, records window focus changes and the installed extensions, records changes
 * on disk to reviewed files that are not open in a tab, and ends the sessions when the page
 * closes.
 *
 * Not yet connected (later tasks): paste and heartbeat signals, changes on disk to files open
 * in a tab, the status item, and recovery after the page reloads.
 */

import type { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { IEditorTracker } from '@jupyterlab/fileeditor';
import { PageConfig } from '@jupyterlab/coreutils';
import { INotebookTracker } from '@jupyterlab/notebook';
import packageJson from '../package.json';
import { SystemClock } from './core/index';
import { activate } from './recorder/activation/activation';
import { extSnapshotPayload } from './recorder/events/snapshot-payloads';
import { ServerClient } from './recorder/io/server-client';
import { browserTimers } from './recorder/io/session-writer';
import { keystrokeTimer, timingRequested } from './recorder/perf/keystroke-timing';
import { connectFocus } from './recorder/wiring/focus-wiring';
import { connectFsWatcher } from './recorder/watch/fs-watcher';
import { connectJupyterDocuments, type Disposable } from './recorder/wiring/jupyter-documents';
import { startExtensionSnapshot } from './recorder/wiring/snapshot-wiring';

export const PLUGIN_ID = 'provjup:plugin';

const plugin: JupyterFrontEndPlugin<void> = {
  id: PLUGIN_ID,
  description: 'Records a tamper-evident Provenance log of notebook work.',
  autoStart: true,
  requires: [INotebookTracker, IEditorTracker],
  activate: (app: JupyterFrontEnd, notebooks: INotebookTracker, editors: IEditorTracker): void => {
    void start(app, notebooks, editors);
  },
};

async function start(
  app: JupyterFrontEnd,
  notebooks: INotebookTracker,
  editors: IEditorTracker,
): Promise<void> {
  const server = new ServerClient(app.serviceManager.serverSettings);
  const outcome = await activate({
    server,
    clock: new SystemClock(),
    recorderVersion: packageJson.version,
    jupyterlabVersion: app.version,
    onProblem: (root, problem) =>
      console.warn(`${PLUGIN_ID}: log write problem in ${root}`, problem),
  });

  if (outcome.discoveryError !== undefined) {
    console.warn(`${PLUGIN_ID}: could not look for assignments: ${outcome.discoveryError}`);
  }
  for (const skip of outcome.skipped) {
    console.warn(`${PLUGIN_ID}: not recording ${skip.root || '(root)'}: ${skip.error.kind}`);
  }
  for (const failure of outcome.failed) {
    console.warn(`${PLUGIN_ID}: could not start recording ${failure.root}: ${failure.message}`);
  }
  const roots = outcome.registry.all().map((s) => s.root || '(root)');
  console.info(`${PLUGIN_ID}: recording ${roots.length} assignment(s)`, roots);
  if (roots.length === 0) return;

  // A file's text by server path, or `null` when it is gone or cannot be read.
  const readText = async (path: string): Promise<string | null> => {
    try {
      const file = await app.serviceManager.contents.get(path, {
        type: 'file',
        format: 'text',
        content: true,
      });
      return typeof file.content === 'string' ? file.content : null;
    } catch {
      return null;
    }
  };

  const documents = connectJupyterDocuments({
    sessions: () => outcome.registry.all(),
    notebooks,
    editors,
    // Only the browser check turns this on (scripts/browser-keystroke-check.mjs).
    timeKeystroke: keystrokeTimer(timingRequested(globalThis), performance),
    onNotRecorded: (path, reason) => console.warn(`${PLUGIN_ID}: not recording ${path}: ${reason}`),
    readSavedText: readText,
  });

  const fsWatcher = connectFsWatcher({
    sessions: () => outcome.registry.all(),
    stream: app.serviceManager.events.stream,
    watch: (root) => server.watch(root),
    readText,
    onProblem: (message) => console.warn(`${PLUGIN_ID}: ${message}`),
  });

  const focus = connectFocus({
    target: window,
    hasFocus: () => document.hasFocus(),
    sessions: () => outcome.registry.all(),
  });

  // Fetched in the background so recording never waits for it.
  let closed = false;
  let snapshot: Disposable | undefined;
  void server.extensions().then((inventory) => {
    if (closed) return;
    if (!inventory.ok) {
      console.warn(`${PLUGIN_ID}: no extension snapshot: ${inventory.message}`);
      return;
    }
    snapshot = startExtensionSnapshot({
      snapshot: extSnapshotPayload(inventory.value, (name) =>
        PageConfig.Extension.isDisabled(name),
      ),
      sessions: () => outcome.registry.all(),
      timers: browserTimers,
    });
  });

  // Best effort: a closing page may not finish these requests. An unclean close leaves no
  // session.end, which the analyzer already handles, as it does for VS Code being killed.
  window.addEventListener('pagehide', () => {
    closed = true;
    snapshot?.dispose();
    fsWatcher.dispose();
    focus.dispose();
    documents.dispose();
    void outcome.registry.endAll('page_closed');
  });
}

export default plugin;
