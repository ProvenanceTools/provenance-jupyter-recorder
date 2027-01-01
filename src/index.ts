/**
 * JupyterLab plugin entry.
 *
 * The plugin has no settings, so it has no settings schema: students get no knobs to change.
 * On start it activates recording for every verified assignment folder
 * under the server root, records edits, cursor moves and selections in notebooks and text files
 * in those folders, and cell runs and output clears in those notebooks, records window focus
 * changes, terminals opened in those folders and the installed extensions, records changes on
 * disk to reviewed files that are not open in a tab, shows a "Provenance: recording" status
 * item, and ends the sessions when the page closes.
 *
 * Pastes are detected from three signals (paste-assembly.ts).
 *
 * If a session's log cannot be saved, it goes into degraded mode, as in VS Code: the status item
 * says so and the student gets one dismissible warning.
 *
 * Not yet connected (later tasks): heartbeats, changes on disk to files open in a tab, and
 * recovery after the page reloads.
 */

import type { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { IEditorTracker } from '@jupyterlab/fileeditor';
import { Notification } from '@jupyterlab/apputils';
import { PageConfig } from '@jupyterlab/coreutils';
import { INotebookTracker, NotebookActions } from '@jupyterlab/notebook';
import { IStatusBar } from '@jupyterlab/statusbar';
import { Widget } from '@lumino/widgets';
import packageJson from '../package.json';
import { SystemClock } from './core/index';
import { activate } from './recorder/activation/activation';
import type { RecorderState } from './recorder/activation/recorder-state';
import { mountStatusItem, type StatusItem } from './recorder/activation/status-bar';
import { extSnapshotPayload } from './recorder/events/snapshot-payloads';
import { degradedNotifier } from './recorder/failure/degraded-notifier';
import { ServerClient } from './recorder/io/server-client';
import { browserTimers } from './recorder/io/session-writer';
import { keystrokeTimer, timingRequested } from './recorder/perf/keystroke-timing';
import { connectFocus } from './recorder/wiring/focus-wiring';
import { connectFsWatcher } from './recorder/watch/fs-watcher';
import { connectJupyterDocuments, type Disposable } from './recorder/wiring/jupyter-documents';
import { pasteCorrelatorFinder } from './recorder/wiring/paste-assembly';
import { connectPasteIntercept } from './recorder/wiring/paste-intercept';
import { startExtensionSnapshot } from './recorder/wiring/snapshot-wiring';
import { connectTerminals } from './recorder/wiring/terminal-wiring';

export const PLUGIN_ID = 'provjup:plugin';

const plugin: JupyterFrontEndPlugin<void> = {
  id: PLUGIN_ID,
  description: 'Records a tamper-evident Provenance log of notebook work.',
  autoStart: true,
  requires: [INotebookTracker, IEditorTracker],
  // Optional, so recording never depends on a status bar being present.
  optional: [IStatusBar],
  activate: (
    app: JupyterFrontEnd,
    notebooks: INotebookTracker,
    editors: IEditorTracker,
    statusBar: IStatusBar | null,
  ): void => {
    void start(app, notebooks, editors, statusBar);
  },
};

async function start(
  app: JupyterFrontEnd,
  notebooks: INotebookTracker,
  editors: IEditorTracker,
  statusBar: IStatusBar | null,
): Promise<void> {
  const server = new ServerClient(app.serviceManager.serverSettings);
  // Filled in once the status item exists; a session can only degrade after it started.
  let onDegraded = (): void => undefined;
  // As in VS Code, one dismissible warning, however many sessions degrade.
  const notify = degradedNotifier((message) => {
    Notification.warning(message, { autoClose: false });
  });
  const outcome = await activate({
    server,
    clock: new SystemClock(),
    recorderVersion: packageJson.version,
    jupyterlabVersion: app.version,
    onProblem: (root, problem) =>
      console.warn(`${PLUGIN_ID}: log write problem in ${root}`, problem),
    onDegraded: (root, reason) => {
      console.warn(`${PLUGIN_ID}: recording degraded in ${root}: ${reason}`);
      notify(reason);
      onDegraded();
    },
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

  // As in VS Code, the item is shown only while something is recorded.
  const state: RecorderState = {
    roots: outcome.registry.all().map((s) => s.root),
    refused: [],
    degraded: false,
  };
  const status: StatusItem | undefined =
    statusBar === null ? undefined : mountStatusItem(statusBar, state, () => new Widget());
  onDegraded = () => {
    state.degraded = true;
    status?.update(state);
  };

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
    runs: NotebookActions,
    // Only the browser check turns this on (scripts/browser-keystroke-check.mjs).
    timeKeystroke: keystrokeTimer(timingRequested(globalThis), performance),
    onNotRecorded: (path, reason) => {
      console.warn(`${PLUGIN_ID}: not recording ${path}: ${reason}`);
      if (!state.refused.includes(path)) {
        state.refused = [...state.refused, path];
        status?.update(state);
      }
    },
    readSavedText: readText,
  });

  const fsWatcher = connectFsWatcher({
    sessions: () => outcome.registry.all(),
    stream: app.serviceManager.events.stream,
    watch: (root) => server.watch(root),
    readText,
    onProblem: (message) => console.warn(`${PLUGIN_ID}: ${message}`),
  });

  // Paste signal 2: the browser's paste event, in any recorded notebook or text file.
  const pasteIntercept = connectPasteIntercept({
    target: document,
    correlatorFor: pasteCorrelatorFinder([notebooks, editors], () => outcome.registry.all()),
  });

  const focus = connectFocus({
    target: window,
    hasFocus: () => document.hasFocus(),
    sessions: () => outcome.registry.all(),
  });

  // Only when the server has terminals enabled.
  const terminals = app.serviceManager.terminals.isAvailable()
    ? connectTerminals({
        terminals: app.serviceManager.terminals,
        facts: () => server.terminals(),
        stream: app.serviceManager.events.stream,
        sessions: () => outcome.registry.all(),
        onProblem: (message) => console.warn(`${PLUGIN_ID}: could not list terminals: ${message}`),
      })
    : undefined;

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
    status?.dispose();
    snapshot?.dispose();
    terminals?.dispose();
    fsWatcher.dispose();
    focus.dispose();
    pasteIntercept.dispose();
    documents.dispose();
    void outcome.registry.endAll('page_closed');
  });
}

export default plugin;
