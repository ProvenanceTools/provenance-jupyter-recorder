/**
 * Connects JupyterLab's open documents to the recording sessions.
 *
 * Follows every notebook (`INotebookTracker`) and text file editor (`IEditorTracker`). For each
 * document in a verified assignment folder, it waits for the document to load, then turns the
 * shared model's changes into `NotebookWiring` / `FileWiring` calls on the owning session:
 *
 * - load            -> doc.open
 * - cell or text edit -> doc.change, one per shared-model change, as the student types
 * - cell list change  -> doc.change (cells added, deleted, moved, or changed type)
 * - save completed    -> doc.save, hashed from the file read back from disk
 * - cursor or selection move -> selection.change, from the model's editor selections
 * - cell run ended    -> cell.execute, from `NotebookActions.executionScheduled` and `executed`
 * - run never ended   -> cell.execute, `aborted`, when the kernel restarts, stops or changes, or
 *                        the notebook closes: JupyterLab then cancels it without `executed`
 * - outputs cleared   -> cell.outputs_clear, one per clear command (`outputCleared`)
 * - language change   -> doc.language, from the notebook metadata JupyterLab rewrites when the
 *                        kernel changes; doc.open carries the language the notebook opened with
 * - last view closed  -> doc.close
 *
 * Everything is typed against the small interfaces below, which JupyterLab's real objects
 * satisfy, so tests drive it with fakes (CLAUDE.md: mock at the seam).
 *
 * Real-time collaboration must be off (decision 6): with `jupyter-collaboration`, other people's
 * edits arrive through the same shared model, so they would be logged as this student's. The
 * signal is the document model's `collaborative` flag: JupyterLab sets it when the drive that
 * loaded the document shares it in real time, as `jupyter-collaboration`'s drive does. Such a
 * document is not recorded at all, and `onNotRecorded` says why. Checked in JupyterLab 4.5.0 with
 * and without `jupyter-collaboration` 4.4.2.
 *
 * When the tab loads its file's disk version (Revert, Reload from Disk, restoring a
 * checkpoint), the replacement is recorded as one fs.external_change, not as a doc.change, and
 * the save that a dialog Revert finishes is not recorded: nothing was written
 * (`watch/reload-checker.ts`, Task 6.4).
 *
 * A text file is recorded with the line endings JupyterLab saves it with, read from its context
 * when it loads and when it reverts (`events/line-endings.ts`).
 */

import type { CellType, CellSource } from '../../notebook/text-view';
import { notebookLanguage } from '../events/language-payloads';
import type { RunEnd } from '../events/cell-execute-payloads';
import { normalizeDelta } from '../events/doc-events';
import { lineEndingOf } from '../events/line-endings';
import { untimed, type TimeKeystroke } from '../perf/keystroke-timing';
import type { RecordingSession } from '../session/recording-session';
import { routePath, type Route } from '../session/session-router';
import { replacesAllCells, trackReverts } from '../watch/reload-checker';
import type { CellRunState } from './notebook-wiring';
import {
  watchCellSelections,
  watchSelections,
  type CellModelListLike,
  type SelectionMapLike,
  type Unwatch,
} from './selection-wiring';

// ---------------------------------------------------------------------------
// The seam: the parts of JupyterLab this module uses
// ---------------------------------------------------------------------------

export interface SignalLike<A> {
  connect(slot: (sender: unknown, args: A) => void): boolean;
  disconnect(slot: (sender: unknown, args: A) => void): boolean;
}

export interface SharedCellLike {
  readonly id: string;
  readonly cell_type: string;
  getSource(): string;
  readonly changed: SignalLike<{ sourceChange?: unknown }>;
}

export interface SharedNotebookLike {
  readonly cells: readonly SharedCellLike[];
  readonly changed: SignalLike<{ cellsChange?: unknown }>;
  /** The notebook's metadata, which names its language. */
  getMetadata(): unknown;
  /** Fires when the metadata changes, as JupyterLab updates it when the kernel changes. */
  readonly metadataChanged: SignalLike<unknown>;
}

export interface SharedFileLike {
  /** JupyterLab types this as any JSON value; a text file's source is a string. */
  getSource(): unknown;
  /** Typed loosely too: the editor's model is declared as a generic shared document. */
  readonly changed: SignalLike<unknown>;
}

/** A notebook's kernel session. Its status and kernel changes end runs JupyterLab drops. */
export interface KernelSessionLike {
  readonly statusChanged: SignalLike<string>;
  readonly kernelChanged: SignalLike<unknown>;
}

/** A cell widget in a run signal. Its model is a code cell model for a code cell. */
export interface RunCellLike {
  readonly model: { readonly id: string; readonly sharedModel: { getSource(): string } };
}

/** A notebook widget in a run signal. Its `model` is the document context's model. */
export interface RunNotebookLike {
  readonly model: unknown;
}

export interface RunArgs {
  readonly notebook: RunNotebookLike;
  readonly cell: RunCellLike;
}

export interface RunEndArgs extends RunArgs {
  readonly success: boolean;
  /** A `KernelError` when the kernel replied with an error; its `errorName` is the `ename`. */
  readonly error?: { readonly errorName?: string } | null;
}

/** `NotebookActions`' static signals, which report runs in every notebook. */
export interface NotebookRunSignalsLike {
  readonly executionScheduled: SignalLike<RunArgs>;
  readonly executed: SignalLike<RunEndArgs>;
  readonly outputCleared: SignalLike<RunArgs>;
}

export interface DocumentContextLike<M> {
  readonly path: string;
  /** A notebook's kernel session; absent for a text file. */
  readonly sessionContext?: KernelSessionLike;
  readonly ready: Promise<void>;
  readonly model: {
    readonly sharedModel: M;
    /** True when the document is shared through real-time collaboration (`jupyter-collaboration`). */
    readonly collaborative?: boolean;
    /** A notebook model's cell models, which carry each cell editor's selections. */
    readonly cells?: CellModelListLike;
    /** A text file model's selections. */
    readonly selections?: SelectionMapLike;
  };
  readonly saveState: SignalLike<'started' | 'completed' | 'failed'>;
  readonly pathChanged: SignalLike<string>;
  /** Loads the disk version into the tab. Wrapped while the document is recorded. */
  revert?: () => Promise<void>;
}

export interface DocumentWidgetLike<M> {
  readonly context: DocumentContextLike<M>;
  readonly disposed: SignalLike<void>;
}

export interface TrackerLike<W> {
  readonly widgetAdded: SignalLike<W>;
  forEach(fn: (widget: W) => void): void;
}

export interface JupyterDocumentsDeps {
  sessions: () => readonly RecordingSession[];
  notebooks: TrackerLike<DocumentWidgetLike<SharedNotebookLike>>;
  editors: TrackerLike<DocumentWidgetLike<SharedFileLike>>;
  /** The file's text as saved on disk, or `null` if it could not be read. */
  readSavedText: (serverPath: string) => Promise<string | null>;
  /** Cell runs and output clears, from `NotebookActions`. Without them, runs are not recorded. */
  runs?: NotebookRunSignalsLike;
  /** Wraps each keystroke handler; times it only for the browser check. Default: untimed. */
  timeKeystroke?: TimeKeystroke;
  /** Told when a document in an assignment folder is not recorded, and why. */
  onNotRecorded?: (serverPath: string, reason: string) => void;
}

export interface Disposable {
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

const CELL_TYPES: ReadonlySet<string> = new Set(['code', 'markdown', 'raw']);

/** The notebook's cells as the text view sees them. `null` if a cell type is unknown. */
export function snapshotCells(notebook: SharedNotebookLike): CellSource[] | null {
  const cells: CellSource[] = [];
  for (const cell of notebook.cells) {
    if (!CELL_TYPES.has(cell.cell_type)) return null;
    cells.push({ id: cell.id, cell_type: cell.cell_type as CellType, source: cell.getSource() });
  }
  return cells;
}

/** The `sourceChange` of a shared-model change, or `undefined` when there is none. */
export function sourceChangeOf(change: unknown): unknown {
  if (typeof change !== 'object' || change === null) return undefined;
  const delta = (change as { sourceChange?: unknown }).sourceChange;
  return delta === null ? undefined : delta;
}

export const COLLABORATION_REASON = 'real-time collaboration is on; turn it off to record';

/** Notebooks open in the text editor are recorded by the notebook tracker, not here. */
export function isNotebookPath(path: string): boolean {
  return path.toLowerCase().endsWith('.ipynb');
}

/**
 * Kernel statuses after which no pending run reports its end: JupyterLab cancels the runs
 * without firing `executed`.
 */
export const RUN_ENDING_STATUSES: ReadonlySet<string> = new Set([
  'restarting',
  'autorestarting',
  'terminating',
  'dead',
]);

interface CodeCellModelLike {
  readonly executionCount?: unknown;
  readonly outputs?: { toJSON?: () => unknown };
}

/** A code cell model's execution count and outputs. Any other model has neither. */
export function cellRunState(model: unknown): CellRunState {
  if (typeof model !== 'object' || model === null) return { executionCount: null, outputs: [] };
  const code = model as CodeCellModelLike;
  const outputs = typeof code.outputs?.toJSON === 'function' ? code.outputs.toJSON() : [];
  return {
    executionCount: typeof code.executionCount === 'number' ? code.executionCount : null,
    outputs: Array.isArray(outputs) ? outputs : [],
  };
}

// ---------------------------------------------------------------------------
// Per-document recorders
// ---------------------------------------------------------------------------

interface DocumentRecorder {
  close(): void;
}

/** One notebook's handlers for `NotebookActions`' run signals. */
interface NotebookRunHandlers {
  scheduled(cell: RunCellLike): void;
  executed(args: RunEndArgs): void;
  cleared(cell: RunCellLike): void;
}

/** Each recorded notebook's run handlers, by its document model. */
type RunRegistry = Map<unknown, NotebookRunHandlers>;

/**
 * Records a completed save once the saved file has been read back. A read that fails, by
 * returning `null` or rejecting, still records the save, with `null` for the text: the wirings
 * then hash what they hold, as VS Code does when it cannot read a saved file.
 */
function recordSave(read: Promise<string | null>, save: (text: string | null) => void): void {
  read.then(save, () => save(null));
}

function recordNotebook(
  route: Route,
  serverPath: string,
  shared: SharedNotebookLike,
  context: DocumentContextLike<SharedNotebookLike>,
  readSavedText: JupyterDocumentsDeps['readSavedText'],
  time: TimeKeystroke,
  runRegistry: RunRegistry,
  onNotRecorded: JupyterDocumentsDeps['onNotRecorded'],
): DocumentRecorder | null {
  const wiring = route.session.notebooks;
  const cells = snapshotCells(shared);
  const language = notebookLanguage(shared.getMetadata());
  if (cells === null || !wiring.opened(route.path, cells, language).ok) return null;

  const cellSlots = new Map<SharedCellLike, (s: unknown, a: { sourceChange?: unknown }) => void>();
  const watchCell = (cell: SharedCellLike): void => {
    if (cellSlots.has(cell)) return;
    const id = cell.id;
    const slot = (_: unknown, change: { sourceChange?: unknown }): void => {
      const delta = change.sourceChange;
      if (delta === undefined || delta === null) return;
      time(() => wiring.sourceChanged(route.path, id, normalizeDelta(delta), cell.getSource()));
    };
    cell.changed.connect(slot);
    cellSlots.set(cell, slot);
  };
  const syncCellWatchers = (): void => {
    const current = new Set(shared.cells);
    for (const [cell, slot] of cellSlots) {
      if (!current.has(cell)) {
        cell.changed.disconnect(slot);
        cellSlots.delete(cell);
      }
    }
    shared.cells.forEach(watchCell);
  };
  syncCellWatchers();
  const reverts = trackReverts(context);

  const onNotebookChanged = (_: unknown, change: { cellsChange?: unknown }): void => {
    if (change.cellsChange === undefined || change.cellsChange === null) return;
    const next = snapshotCells(shared);
    if (next !== null) {
      // Every cell replaced while reverting: the disk version arriving.
      if (reverts.reverting && replacesAllCells(new Set(cellSlots.keys()), shared.cells)) {
        wiring.reverted(route.path, next);
      } else {
        wiring.cellsChanged(route.path, next);
      }
    }
    syncCellWatchers();
  };
  shared.changed.connect(onNotebookChanged);

  const onSaveState = (_: unknown, state: 'started' | 'completed' | 'failed'): void => {
    if (state === 'started') reverts.saveStarted();
    if (state !== 'completed' || reverts.revertedDuringSave()) return;
    recordSave(readSavedText(serverPath), (text) => wiring.saved(route.path, text));
  };
  context.saveState.connect(onSaveState);

  const onMetadataChanged = (): void =>
    wiring.languageChanged(route.path, notebookLanguage(shared.getMetadata()));
  shared.metadataChanged.connect(onMetadataChanged);

  const cellModels = context.model.cells;
  const unwatchSelections: Unwatch | undefined =
    cellModels === undefined
      ? undefined
      : watchCellSelections(cellModels, (cellId, selection) =>
          wiring.selectionChanged(route.path, cellId, selection),
        );

  // Cell runs. The model of each cell that was run, by id, to read its state if its runs are
  // abandoned.
  const runModels = new Map<string, unknown>();
  const reportRun = (cellId: string, problem: string): void =>
    onNotRecorded?.(serverPath, `a run of cell ${cellId} was not recorded: ${problem}`);
  const abandonRuns = (): void => {
    const stateOf = (cellId: string): CellRunState => cellRunState(runModels.get(cellId));
    for (const { cellId, problem } of wiring.runsAbandoned(route.path, stateOf)) {
      reportRun(cellId, problem);
    }
  };
  // "Clear All Outputs" reports each cell in turn, synchronously: one event for all of them.
  let cleared: string[] = [];
  const flushCleared = (): void => {
    if (cleared.length === 0) return;
    const cellIds = cleared;
    cleared = [];
    wiring.outputsCleared(route.path, cellIds);
  };
  runRegistry.set(context.model, {
    scheduled(cell): void {
      runModels.set(cell.model.id, cell.model);
      wiring.runScheduled(route.path, cell.model.id, cell.model.sharedModel.getSource());
    },
    executed({ cell, success, error }): void {
      const errorName = error?.errorName;
      const end: RunEnd = {
        kind: 'executed',
        success,
        ...(typeof errorName === 'string' ? { errorName } : {}),
      };
      const problem = wiring.runEnded(route.path, cell.model.id, end, cellRunState(cell.model));
      if (problem !== null) reportRun(cell.model.id, problem);
    },
    cleared(cell): void {
      if (cleared.length === 0) queueMicrotask(flushCleared);
      cleared.push(cell.model.id);
    },
  });

  const kernel = context.sessionContext;
  const onKernelStatus = (_: unknown, status: string): void => {
    if (RUN_ENDING_STATUSES.has(status)) abandonRuns();
  };
  kernel?.statusChanged.connect(onKernelStatus);
  kernel?.kernelChanged.connect(abandonRuns);

  return {
    close(): void {
      shared.changed.disconnect(onNotebookChanged);
      shared.metadataChanged.disconnect(onMetadataChanged);
      context.saveState.disconnect(onSaveState);
      reverts.dispose();
      unwatchSelections?.();
      for (const [cell, slot] of cellSlots) cell.changed.disconnect(slot);
      cellSlots.clear();
      runRegistry.delete(context.model);
      kernel?.statusChanged.disconnect(onKernelStatus);
      kernel?.kernelChanged.disconnect(abandonRuns);
      flushCleared();
      abandonRuns();
      wiring.closed(route.path);
    },
  };
}

function recordFile(
  route: Route,
  serverPath: string,
  shared: SharedFileLike,
  context: DocumentContextLike<SharedFileLike>,
  readSavedText: JupyterDocumentsDeps['readSavedText'],
  time: TimeKeystroke,
): DocumentRecorder | null {
  const wiring = route.session.files;
  const initial = shared.getSource();
  if (typeof initial !== 'string') return null;
  wiring.opened(route.path, initial, lineEndingOf(context));
  const reverts = trackReverts(context);

  const onChanged = (_: unknown, change: unknown): void => {
    const delta = sourceChangeOf(change);
    if (delta === undefined) return;
    time(() => {
      const current = shared.getSource();
      if (typeof current !== 'string') return;
      const ops = normalizeDelta(delta);
      if (reverts.reverting && wiring.reverted(route.path, ops, current, lineEndingOf(context))) {
        return;
      }
      wiring.sourceChanged(route.path, ops, current);
    });
  };
  shared.changed.connect(onChanged);

  const onSaveState = (_: unknown, state: 'started' | 'completed' | 'failed'): void => {
    if (state === 'started') reverts.saveStarted();
    if (state !== 'completed' || reverts.revertedDuringSave()) return;
    recordSave(readSavedText(serverPath), (text) => wiring.saved(route.path, text));
  };
  context.saveState.connect(onSaveState);

  const selections = context.model.selections;
  const unwatchSelections: Unwatch | undefined =
    selections === undefined
      ? undefined
      : watchSelections(selections, (selection) => wiring.selectionChanged(route.path, selection));

  return {
    close(): void {
      shared.changed.disconnect(onChanged);
      context.saveState.disconnect(onSaveState);
      reverts.dispose();
      unwatchSelections?.();
      wiring.closed(route.path);
    },
  };
}

// ---------------------------------------------------------------------------
// Tracker wiring
// ---------------------------------------------------------------------------

/**
 * One recorder per document context, shared by all of its views. A context is recorded from
 * the moment it loads until its last view closes. A rename closes the old path and opens the
 * new one, so each path's events stay self-contained.
 */
class ContextRecorders<M> {
  private readonly entries = new Map<
    DocumentContextLike<M>,
    { views: number; recorder: DocumentRecorder | null; onRename: () => void }
  >();
  private disposed = false;

  constructor(
    private readonly start: (context: DocumentContextLike<M>, shared: M) => DocumentRecorder | null,
  ) {}

  add(widget: DocumentWidgetLike<M>): void {
    if (this.disposed) return;
    const context = widget.context;
    const existing = this.entries.get(context);
    if (existing !== undefined) {
      existing.views++;
    } else {
      const entry = {
        views: 1,
        recorder: null as DocumentRecorder | null,
        onRename: (): void => {
          entry.recorder?.close();
          entry.recorder = this.start(context, context.model.sharedModel);
        },
      };
      this.entries.set(context, entry);
      void context.ready.then(() => {
        if (this.entries.get(context) !== entry || this.disposed) return;
        entry.recorder = this.start(context, context.model.sharedModel);
        context.pathChanged.connect(entry.onRename);
      });
    }
    const onDisposed = (): void => {
      widget.disposed.disconnect(onDisposed);
      this.remove(context);
    };
    widget.disposed.connect(onDisposed);
  }

  private remove(context: DocumentContextLike<M>): void {
    const entry = this.entries.get(context);
    if (entry === undefined) return;
    entry.views--;
    if (entry.views > 0) return;
    context.pathChanged.disconnect(entry.onRename);
    entry.recorder?.close();
    this.entries.delete(context);
  }

  dispose(): void {
    this.disposed = true;
    for (const [context, entry] of this.entries) {
      context.pathChanged.disconnect(entry.onRename);
      entry.recorder?.close();
    }
    this.entries.clear();
  }
}

export function connectJupyterDocuments(deps: JupyterDocumentsDeps): Disposable {
  const time = deps.timeKeystroke ?? untimed;
  const refused = <M>(context: DocumentContextLike<M>): boolean => {
    if (context.model.collaborative !== true) return false;
    deps.onNotRecorded?.(context.path, COLLABORATION_REASON);
    return true;
  };
  const runRegistry: RunRegistry = new Map();
  const notebooks = new ContextRecorders<SharedNotebookLike>((context, shared) => {
    const route = routePath(context.path, deps.sessions());
    if (route === null || refused(context)) return null;
    return recordNotebook(
      route,
      context.path,
      shared,
      context,
      deps.readSavedText,
      time,
      runRegistry,
      deps.onNotRecorded,
    );
  });

  // NotebookActions reports runs in every notebook; each goes to its notebook's recorder.
  const onScheduled = (_: unknown, args: RunArgs): void =>
    runRegistry.get(args.notebook.model)?.scheduled(args.cell);
  const onExecuted = (_: unknown, args: RunEndArgs): void =>
    runRegistry.get(args.notebook.model)?.executed(args);
  const onOutputCleared = (_: unknown, args: RunArgs): void =>
    runRegistry.get(args.notebook.model)?.cleared(args.cell);
  deps.runs?.executionScheduled.connect(onScheduled);
  deps.runs?.executed.connect(onExecuted);
  deps.runs?.outputCleared.connect(onOutputCleared);
  const files = new ContextRecorders<SharedFileLike>((context, shared) => {
    if (isNotebookPath(context.path)) return null;
    const route = routePath(context.path, deps.sessions());
    if (route === null || refused(context)) return null;
    return recordFile(route, context.path, shared, context, deps.readSavedText, time);
  });

  const onNotebookAdded = (_: unknown, widget: DocumentWidgetLike<SharedNotebookLike>): void =>
    notebooks.add(widget);
  const onEditorAdded = (_: unknown, widget: DocumentWidgetLike<SharedFileLike>): void =>
    files.add(widget);

  deps.notebooks.widgetAdded.connect(onNotebookAdded);
  deps.editors.widgetAdded.connect(onEditorAdded);
  deps.notebooks.forEach((widget) => notebooks.add(widget));
  deps.editors.forEach((widget) => files.add(widget));

  return {
    dispose(): void {
      deps.notebooks.widgetAdded.disconnect(onNotebookAdded);
      deps.editors.widgetAdded.disconnect(onEditorAdded);
      deps.runs?.executionScheduled.disconnect(onScheduled);
      deps.runs?.executed.disconnect(onExecuted);
      deps.runs?.outputCleared.disconnect(onOutputCleared);
      notebooks.dispose();
      files.dispose();
    },
  };
}
