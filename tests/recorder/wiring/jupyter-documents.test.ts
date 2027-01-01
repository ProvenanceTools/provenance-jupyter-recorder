import { beforeAll, describe, expect, it } from 'vitest';
import { FixedClock, parseEntries, sha256Hex, validateChain } from '../../../src/core/index';
import type { DocChangePayload, HashedEnvelope, Manifest } from '../../../src/core/index';
import { textView } from '../../../src/notebook/text-view';
import { verifyManifestText } from '../../../src/recorder/activation/manifest-loader';
import type { Timers } from '../../../src/recorder/io/session-writer';
import {
  startRecordingSession,
  type RecordingSession,
} from '../../../src/recorder/session/recording-session';
import {
  COLLABORATION_REASON,
  connectJupyterDocuments,
  type SharedFileLike,
  type SharedNotebookLike,
} from '../../../src/recorder/wiring/jupyter-documents';
import { FakeServer } from '../../support/fake-server';
import {
  FakeCell,
  FakeCellModel,
  FakeCodeCellModel,
  FakeCellModels,
  FakeContext,
  FakeFile,
  FakeKernelSession,
  FakeNotebook,
  FakeRunSignals,
  FakeSelections,
  FakeTracker,
  FakeWidget,
  flush,
} from '../../support/fake-jupyter';
import type { TimeKeystroke } from '../../../src/recorder/perf/keystroke-timing';
import { signedManifest, testKey } from '../../support/manifests';
import { applyDeltas, saveChecks } from '../../support/replay';

const noTimers: Timers = { setInterval: () => 0, clearInterval: () => undefined };
let manifest: Manifest;

beforeAll(async () => {
  const root = await testKey();
  const verified = await verifyManifestText(
    JSON.stringify(await signedManifest({ root })),
    root.publicKeyHex,
  );
  if (!verified.ok) throw new Error('fixture manifest did not verify');
  manifest = verified.value;
});

async function setup(roots = ['data100/hw1'], timeKeystroke?: TimeKeystroke) {
  const server = new FakeServer();
  const sessions: RecordingSession[] = [];
  for (const [i, root] of roots.entries()) {
    sessions.push(
      await startRecordingSession({
        server,
        root,
        manifest,
        clock: new FixedClock(0, new Date('2026-11-13T00:00:00.000Z')),
        host: server.host,
        recorderVersion: '0.0.0',
        jupyterlabVersion: '4.5.0',
        newSessionId: () => `00000000-0000-4000-8000-00000000000${i}`,
        timers: noTimers,
      }),
    );
  }
  const notebooks = new FakeTracker<FakeWidget<SharedNotebookLike>>();
  const editors = new FakeTracker<FakeWidget<SharedFileLike>>();
  // The saved text per path; an Error makes the read reject, as a failed request would.
  const saved = new Map<string, string | Error>();
  const notRecorded: [string, string][] = [];
  const runs = new FakeRunSignals();
  const documents = connectJupyterDocuments({
    sessions: () => sessions,
    notebooks,
    editors,
    runs,
    readSavedText: (path) => {
      const text = saved.get(path);
      return text instanceof Error ? Promise.reject(text) : Promise.resolve(text ?? null);
    },
    ...(timeKeystroke !== undefined ? { timeKeystroke } : {}),
    onNotRecorded: (path, reason) => notRecorded.push([path, reason]),
  });

  async function log(index = 0): Promise<readonly HashedEnvelope[]> {
    await sessions[index]!.writer.flush();
    const file = [...server.files.keys()].find(
      (p) => p.startsWith(`${roots[index]}/`) && p.endsWith('.slog'),
    )!;
    const parsed = parseEntries(server.text(file));
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error));
    return parsed.value;
  }
  return { server, sessions, notebooks, editors, saved, notRecorded, documents, log, runs };
}

function replay(entries: readonly HashedEnvelope[], path: string): string {
  let text: string | null = null;
  for (const e of entries) {
    const data = e.data as { path?: string; content?: string };
    if (data.path !== path) continue;
    if (e.kind === 'doc.open') text = data.content ?? null;
    if (e.kind === 'doc.change' && text !== null) {
      text = applyDeltas(text, (e.data as DocChangePayload).deltas);
    }
  }
  return text ?? '';
}

const kinds = (entries: readonly HashedEnvelope[]) => entries.map((e) => e.kind);

describe('connectJupyterDocuments: notebooks', () => {
  async function openNotebook(env: Awaited<ReturnType<typeof setup>>, path: string) {
    const cells = [
      new FakeCell('a', 'code', 'import numpy as np'),
      new FakeCell('b', 'markdown', '## Q1'),
    ];
    const notebook = new FakeNotebook(cells);
    const context = new FakeContext<SharedNotebookLike>(path, notebook);
    const widget = new FakeWidget(context);
    env.notebooks.add(widget);
    await context.load();
    return { cells, notebook, context, widget };
  }

  it('records typing, cell changes, save and close, and the log replays to the notebook', async () => {
    const env = await setup();
    const { cells, notebook, widget } = await openNotebook(env, 'data100/hw1/hw1.ipynb');

    for (const ch of '\nx = 1') {
      cells[0]!.edit([{ retain: cells[0]!.getSource().length }, { insert: ch }]);
    }
    const added = new FakeCell('c', 'code', 'print(x)');
    notebook.setCells([cells[0]!, added, cells[1]!]);
    added.edit([{ retain: 6 }, { insert: '  ' }]);

    const finalCells = notebook.cells.map((c) => ({
      id: c.id,
      cell_type: c.cell_type as 'code' | 'markdown',
      source: c.getSource(),
    }));
    env.saved.set(
      'data100/hw1/hw1.ipynb',
      JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata: {}, cells: finalCells }),
    );
    widget.context.saveState.emit('completed');
    await flush();
    widget.close();

    const entries = await env.log();
    expect(validateChain(entries).ok).toBe(true);
    expect(kinds(entries)).toEqual([
      'session.start',
      'doc.open',
      ...Array(6).fill('doc.change'),
      'doc.change',
      'doc.change',
      'doc.save',
      'doc.close',
    ]);
    expect(replay(entries, 'hw1.ipynb')).toBe(textView(finalCells));
    const save = entries.find((e) => e.kind === 'doc.save')!;
    expect(save.data).toEqual({ path: 'hw1.ipynb', sha256: sha256Hex(textView(finalCells)) });
  });

  it('still records a save whose file cannot be read back', async () => {
    const env = await setup();
    const { cells, widget } = await openNotebook(env, 'data100/hw1/hw1.ipynb');
    cells[0]!.edit([{ retain: cells[0]!.getSource().length }, { insert: '!' }]);
    widget.context.saveState.emit('completed'); // nothing to read: the read returns null
    await flush();

    const entries = await env.log();
    const view = replay(entries, 'hw1.ipynb');
    const save = entries.find((e) => e.kind === 'doc.save')!;
    expect(save.data).toEqual({ path: 'hw1.ipynb', sha256: sha256Hex(view) });
  });

  it('records nothing until the notebook has loaded', async () => {
    const env = await setup();
    const cell = new FakeCell('a', 'code', '');
    const context = new FakeContext<SharedNotebookLike>(
      'data100/hw1/hw1.ipynb',
      new FakeNotebook([cell]),
    );
    env.notebooks.add(new FakeWidget(context));
    cell.edit([{ insert: 'loading' }]);
    expect(kinds(await env.log())).toEqual(['session.start']);
    await context.load();
    expect(kinds(await env.log())).toEqual(['session.start', 'doc.open']);
  });

  it('ignores notebooks outside every assignment folder', async () => {
    const env = await setup();
    await openNotebook(env, 'scratch/notes.ipynb');
    expect(kinds(await env.log())).toEqual(['session.start']);
  });

  it('keeps the view exact when a cell list change already includes a source change', async () => {
    const env = await setup();
    const { cells, notebook } = await openNotebook(env, 'data100/hw1/hw1.ipynb');
    // As when cells merge: the source change lands with the list change, and its own
    // signal arrives afterwards.
    cells[0]!.setSilently('import numpy as np\n## Q1');
    notebook.setCells([cells[0]!]);
    cells[0]!.changed.emit({ sourceChange: [{ retain: 18 }, { insert: '\n## Q1' }] });
    const entries = await env.log();
    expect(replay(entries, 'hw1.ipynb')).toBe(
      textView([{ id: 'a', cell_type: 'code', source: 'import numpy as np\n## Q1' }]),
    );
  });

  it('records a notebook once however many views it has, and closes it with the last view', async () => {
    const env = await setup();
    const { context, widget } = await openNotebook(env, 'data100/hw1/hw1.ipynb');
    const second = new FakeWidget(context);
    env.notebooks.add(second);
    widget.close();
    expect(kinds(await env.log())).toEqual(['session.start', 'doc.open']);
    second.close();
    expect(kinds(await env.log())).toEqual(['session.start', 'doc.open', 'doc.close']);
  });

  it('closes the old path and opens the new one on rename', async () => {
    const env = await setup();
    const { context } = await openNotebook(env, 'data100/hw1/hw1.ipynb');
    context.rename('data100/hw1/renamed.ipynb');
    const entries = await env.log();
    expect(entries.map((e) => [e.kind, (e.data as { path?: string }).path])).toEqual([
      ['session.start', undefined],
      ['doc.open', 'hw1.ipynb'],
      ['doc.close', 'hw1.ipynb'],
      ['doc.open', 'renamed.ipynb'],
    ]);
  });

  it('stops listening on dispose', async () => {
    const env = await setup();
    const { cells, notebook } = await openNotebook(env, 'data100/hw1/hw1.ipynb');
    env.documents.dispose();
    expect(cells[0]!.changed.listeners).toBe(0);
    expect(notebook.changed.listeners).toBe(0);
    expect(env.notebooks.widgetAdded.listeners).toBe(0);
  });
});

describe('connectJupyterDocuments: text files', () => {
  it('records a text file like VS Code, routed to the right assignment', async () => {
    const env = await setup(['data100/hw1', 'data100/hw2']);
    const file = new FakeFile('def f():\n');
    const context = new FakeContext<SharedFileLike>('data100/hw2/util.py', file);
    const widget = new FakeWidget(context);
    env.editors.add(widget);
    await context.load();
    for (const ch of '    return 1\n')
      file.edit([{ retain: file.getSource().length }, { insert: ch }]);
    env.saved.set('data100/hw2/util.py', file.getSource());
    context.saveState.emit('completed');
    await flush();
    widget.close();

    const entries = await env.log(1);
    expect(validateChain(entries).ok).toBe(true);
    expect(kinds(entries).filter((k) => k !== 'doc.change')).toEqual([
      'session.start',
      'doc.open',
      'doc.save',
      'doc.close',
    ]);
    expect(kinds(entries).filter((k) => k === 'doc.change')).toHaveLength(13);
    expect(replay(entries, 'util.py')).toBe('def f():\n    return 1\n');
    expect(kinds(await env.log(0))).toEqual(['session.start']);
  });

  it('records a CRLF file with the line endings its context saves it with', async () => {
    const env = await setup();
    // JupyterLab's context loaded `x = 1\r\n` as `x = 1\n`, and remembers the ending.
    const file = new FakeFile('x = 1\n');
    const context = new FakeContext<SharedFileLike>('data100/hw1/util.py', file);
    (context as unknown as { _lineEnding: string })._lineEnding = '\r\n';
    env.editors.add(new FakeWidget(context));
    await context.load();
    file.edit([{ retain: 6 }, { insert: 'y = 2\n' }]);
    env.saved.set('data100/hw1/util.py', 'x = 1\r\ny = 2\r\n');
    context.saveState.emit('completed');
    await flush();

    const entries = await env.log();
    expect(kinds(entries)).toEqual(['session.start', 'doc.open', 'doc.change', 'doc.save']);
    expect(replay(entries, 'util.py')).toBe('x = 1\r\ny = 2\r\n');
    expect(saveChecks(entries, 'util.py', sha256Hex)).toEqual([true]);
  });

  it('still records a save when reading the saved file fails', async () => {
    const env = await setup();
    const file = new FakeFile('x = 1\n');
    const context = new FakeContext<SharedFileLike>('data100/hw1/util.py', file);
    env.editors.add(new FakeWidget(context));
    await context.load();
    file.edit([{ retain: file.getSource().length }, { insert: 'y' }]);
    env.saved.set('data100/hw1/util.py', new Error('network down'));
    context.saveState.emit('completed');
    await flush();

    const entries = await env.log();
    const save = entries.find((e) => e.kind === 'doc.save')!;
    expect(save.data).toEqual({ path: 'util.py', sha256: sha256Hex('x = 1\ny') });
  });

  it('leaves notebooks opened in the text editor to the notebook tracker', async () => {
    const env = await setup();
    const context = new FakeContext<SharedFileLike>('data100/hw1/hw1.ipynb', new FakeFile('{}'));
    env.editors.add(new FakeWidget(context));
    await context.load();
    expect(kinds(await env.log())).toEqual(['session.start']);
  });

  it('picks up documents that were already open when recording started', async () => {
    const server = new FakeServer();
    const session = await startRecordingSession({
      server,
      root: 'data100/hw1',
      manifest,
      clock: new FixedClock(),
      host: server.host,
      recorderVersion: '0.0.0',
      jupyterlabVersion: '4.5.0',
      timers: noTimers,
    });
    const editors = new FakeTracker<FakeWidget<SharedFileLike>>();
    const context = new FakeContext<SharedFileLike>('data100/hw1/a.py', new FakeFile('x'));
    editors.widgets.push(new FakeWidget(context));
    connectJupyterDocuments({
      sessions: () => [session],
      notebooks: new FakeTracker(),
      editors,
      readSavedText: () => Promise.resolve(null),
    });
    await context.load();
    await session.writer.flush();
    const text = server.text([...server.files.keys()].find((p) => p.endsWith('.slog'))!);
    expect(text).toContain('"kind":"doc.open"');
  });
});

describe('connectJupyterDocuments: keystroke timing hook', () => {
  it('runs each keystroke handler through the hook once, and nothing else', async () => {
    let timed = 0;
    const env = await setup(['data100/hw1'], (handler) => {
      timed++;
      handler();
    });
    const cell = new FakeCell('a', 'code', '');
    const nbContext = new FakeContext<SharedNotebookLike>(
      'data100/hw1/hw1.ipynb',
      new FakeNotebook([cell]),
    );
    env.notebooks.add(new FakeWidget(nbContext));
    await nbContext.load();
    const file = new FakeFile('');
    const fileContext = new FakeContext<SharedFileLike>('data100/hw1/util.py', file);
    env.editors.add(new FakeWidget(fileContext));
    await fileContext.load();

    for (const ch of 'abc') cell.edit([{ retain: cell.getSource().length }, { insert: ch }]);
    for (const ch of 'de') file.edit([{ retain: file.getSource().length }, { insert: ch }]);
    nbContext.saveState.emit('completed');
    await flush();

    expect(timed).toBe(5);
    const entries = await env.log();
    expect(entries.filter((e) => e.kind === 'doc.change')).toHaveLength(5);
  });
});

describe('connectJupyterDocuments: cursor and selection', () => {
  const selectionsOf = (entries: readonly HashedEnvelope[]) =>
    entries.filter((e) => e.kind === 'selection.change').map((e) => e.data);

  async function openNotebook(env: Awaited<ReturnType<typeof setup>>, path: string) {
    const cells = [
      new FakeCell('a', 'code', 'import numpy as np'),
      new FakeCell('b', 'markdown', '## Q1'),
    ];
    const notebook = new FakeNotebook(cells);
    const context = new FakeContext<SharedNotebookLike>(path, notebook);
    const models = [new FakeCellModel('a'), new FakeCellModel('b')];
    context.model.cells = new FakeCellModels(models);
    const widget = new FakeWidget(context);
    env.notebooks.add(widget);
    await context.load();
    return { cells, notebook, context, widget, models };
  }

  it('records notebook cursor moves and selections in view coordinates', async () => {
    const env = await setup();
    const { models } = await openNotebook(env, 'data100/hw1/hw1.ipynb');
    // View: line 0 header a, line 1 source a, line 2 header b, line 3 source b.
    models[1]!.selections.select([0, 3]);
    models[0]!.selections.select([0, 0], [0, 6]);
    expect(selectionsOf(await env.log())).toEqual([
      {
        path: 'hw1.ipynb',
        range: { start: { line: 3, character: 3 }, end: { line: 3, character: 3 } },
        was_selection: false,
      },
      {
        path: 'hw1.ipynb',
        range: { start: { line: 1, character: 0 }, end: { line: 1, character: 6 } },
        was_selection: true,
      },
    ]);
  });

  it('places a selection below lines added to an earlier cell', async () => {
    const env = await setup();
    const { cells, models } = await openNotebook(env, 'data100/hw1/hw1.ipynb');
    cells[0]!.edit([{ retain: cells[0]!.getSource().length }, { insert: '\nx = 1' }]);
    models[1]!.selections.select([0, 0]);
    const [selection] = selectionsOf(await env.log()) as { range: { start: { line: number } } }[];
    expect(selection!.range.start.line).toBe(4);
  });

  it('follows cells as they are added and removed', async () => {
    const env = await setup();
    const { cells, notebook, context, models } = await openNotebook(env, 'data100/hw1/hw1.ipynb');
    const added = new FakeCell('c', 'code', 'print(1)');
    const addedModel = new FakeCellModel('c');
    notebook.setCells([cells[0]!, added]);
    context.model.cells!.set([models[0]!, addedModel]);

    addedModel.selections.select([0, 5]);
    models[1]!.selections.select([0, 1]); // removed cell: no longer watched
    expect(models[1]!.selections.changed.listeners).toBe(0);
    const ranges = selectionsOf(await env.log()).map(
      (d) => (d as { range: { start: { line: number } } }).range.start.line,
    );
    expect(ranges).toEqual([3]);
  });

  it('ignores an editor removing its selections', async () => {
    const env = await setup();
    const { models } = await openNotebook(env, 'data100/hw1/hw1.ipynb');
    models[0]!.selections.remove();
    expect(selectionsOf(await env.log())).toEqual([]);
  });

  it('records nothing for notebooks outside every assignment folder', async () => {
    const env = await setup();
    const { models } = await openNotebook(env, 'scratch/notes.ipynb');
    models[0]!.selections.select([0, 0]);
    expect(kinds(await env.log())).toEqual(['session.start']);
    expect(models[0]!.selections.changed.listeners).toBe(0);
  });

  it('stops watching selections when the notebook closes, and on dispose', async () => {
    const env = await setup();
    const { widget, models } = await openNotebook(env, 'data100/hw1/hw1.ipynb');
    widget.close();
    expect(models.map((m) => m.selections.changed.listeners)).toEqual([0, 0]);

    const second = await openNotebook(env, 'data100/hw1/other.ipynb');
    env.documents.dispose();
    expect(second.models.map((m) => m.selections.changed.listeners)).toEqual([0, 0]);
    expect(second.context.model.cells!.changed.listeners).toBe(0);
  });

  it('records text file cursor moves with assignment-relative paths', async () => {
    const env = await setup();
    const context = new FakeContext<SharedFileLike>('data100/hw1/util.py', new FakeFile('a\nb'));
    context.model.selections = new FakeSelections();
    const widget = new FakeWidget(context);
    env.editors.add(widget);
    await context.load();
    context.model.selections.select([1, 0], [1, 1]);
    widget.close();

    const entries = await env.log();
    expect(kinds(entries)).toEqual(['session.start', 'doc.open', 'selection.change', 'doc.close']);
    expect(selectionsOf(entries)).toEqual([
      {
        path: 'util.py',
        range: { start: { line: 1, character: 0 }, end: { line: 1, character: 1 } },
        was_selection: true,
      },
    ]);
    expect(context.model.selections.changed.listeners).toBe(0);
  });
});

describe('connectJupyterDocuments: real-time collaboration (decision 6)', () => {
  it('records nothing for a collaborative notebook, and says why', async () => {
    const env = await setup();
    const cell = new FakeCell('a', 'code', 'x = 1');
    const context = new FakeContext<SharedNotebookLike>(
      'data100/hw1/hw1.ipynb',
      new FakeNotebook([cell]),
    );
    context.model.collaborative = true;
    env.notebooks.add(new FakeWidget(context));
    await context.load();
    cell.edit([{ retain: 5 }, { insert: '0' }]); // could be another person's edit
    context.saveState.emit('completed');
    await flush();

    expect(kinds(await env.log())).toEqual(['session.start']);
    expect(env.notRecorded).toEqual([['data100/hw1/hw1.ipynb', COLLABORATION_REASON]]);
  });

  it('records nothing for a collaborative text file, and says why', async () => {
    const env = await setup();
    const file = new FakeFile('print(1)');
    const context = new FakeContext<SharedFileLike>('data100/hw1/util.py', file);
    context.model.collaborative = true;
    env.editors.add(new FakeWidget(context));
    await context.load();
    file.edit([{ retain: 8 }, { insert: '!' }]);

    expect(kinds(await env.log())).toEqual(['session.start']);
    expect(env.notRecorded).toEqual([['data100/hw1/util.py', COLLABORATION_REASON]]);
  });

  it('still records a document whose model is not collaborative', async () => {
    const env = await setup();
    const context = new FakeContext<SharedNotebookLike>(
      'data100/hw1/hw1.ipynb',
      new FakeNotebook([new FakeCell('a', 'code', '')]),
    );
    context.model.collaborative = false;
    env.notebooks.add(new FakeWidget(context));
    await context.load();

    expect(kinds(await env.log())).toEqual(['session.start', 'doc.open']);
    expect(env.notRecorded).toEqual([]);
  });

  it('says nothing about collaborative documents outside every assignment folder', async () => {
    const env = await setup();
    const context = new FakeContext<SharedNotebookLike>(
      'scratch/notes.ipynb',
      new FakeNotebook([new FakeCell('a', 'code', '')]),
    );
    context.model.collaborative = true;
    env.notebooks.add(new FakeWidget(context));
    await context.load();

    expect(env.notRecorded).toEqual([]);
  });
});

describe('connectJupyterDocuments: cell runs (Task 10)', () => {
  async function openWithKernel(env: Awaited<ReturnType<typeof setup>>, path: string) {
    const code = new FakeCell('a', 'code', '1 / 0');
    const markdown = new FakeCell('b', 'markdown', '## Q1');
    const context = new FakeContext<SharedNotebookLike>(path, new FakeNotebook([code, markdown]));
    const kernel = new FakeKernelSession();
    context.sessionContext = kernel;
    const widget = new FakeWidget(context);
    env.notebooks.add(widget);
    await context.load();
    // The notebook widget's model is the context's model, as in a NotebookPanel.
    const notebook = { model: context.model };
    const model = new FakeCodeCellModel('a', code);
    const run = { notebook, cell: { model } };
    const render = { notebook, cell: { model: new FakeCodeCellModel('b', markdown) } };
    return { code, widget, kernel, model, run, render };
  }

  const PATH = 'data100/hw1/hw1.ipynb';
  const runs = (entries: readonly HashedEnvelope[]) =>
    entries.filter((e) => e.kind === 'cell.execute').map((e) => e.data);

  it('records a failed run with the source it was given and no output content', async () => {
    const env = await setup();
    const { code, model, run } = await openWithKernel(env, PATH);

    env.runs.executionScheduled.emit(run);
    code.edit([{ retain: 5 }, { insert: '  # typed while it ran' }]);
    model.executionCount = 3;
    model.outputList = [
      { output_type: 'error', ename: 'ZeroDivisionError', evalue: 'secret', traceback: [] },
    ];
    env.runs.executed.emit({ ...run, success: false, error: { errorName: 'ZeroDivisionError' } });

    const entries = await env.log();
    expect(validateChain(entries).ok).toBe(true);
    expect(runs(entries)).toMatchObject([
      {
        path: 'hw1.ipynb',
        cell_id: 'a',
        source_sha256: sha256Hex('1 / 0'),
        execution_count: 3,
        status: 'error',
        error_name: 'ZeroDivisionError',
        output_count: 1,
      },
    ]);
    expect(JSON.stringify(entries)).not.toContain('secret');
  });

  it('ignores a Markdown cell rendering, which ends without being scheduled', async () => {
    const env = await setup();
    const { render } = await openWithKernel(env, PATH);
    env.runs.executed.emit({ ...render, success: true });
    expect(runs(await env.log())).toEqual([]);
  });

  it('records runs a kernel restart cancels as aborted, and only those', async () => {
    const env = await setup();
    const { kernel, model, run } = await openWithKernel(env, PATH);

    env.runs.executionScheduled.emit(run);
    kernel.statusChanged.emit('busy');
    model.outputList = [{ output_type: 'stream', name: 'stdout', text: 'partial\n' }];
    kernel.statusChanged.emit('restarting');
    env.runs.executionScheduled.emit(run);
    model.outputList = [];
    kernel.kernelChanged.emit({});

    // Each run is ended by its own signal: the first by the restart, with the partial output.
    expect(runs(await env.log())).toMatchObject([
      { cell_id: 'a', status: 'aborted', output_count: 1 },
      { cell_id: 'a', status: 'aborted', output_count: 0 },
    ]);
  });

  it('records Clear All Outputs as one cell.outputs_clear', async () => {
    const env = await setup();
    const { run, render } = await openWithKernel(env, PATH);
    env.runs.outputCleared.emit(run);
    env.runs.outputCleared.emit(render);
    await flush();
    env.runs.outputCleared.emit(run);
    await flush();

    const clears = (await env.log()).filter((e) => e.kind === 'cell.outputs_clear');
    expect(clears.map((e) => e.data)).toEqual([
      { path: 'hw1.ipynb', cell_ids: ['a', 'b'] },
      { path: 'hw1.ipynb', cell_ids: ['a'] },
    ]);
  });

  it('records a run still pending as aborted when the notebook closes, before doc.close', async () => {
    const env = await setup();
    const { widget, run } = await openWithKernel(env, PATH);
    env.runs.executionScheduled.emit(run);
    env.runs.outputCleared.emit(run);
    widget.close();

    const entries = await env.log();
    expect(kinds(entries).slice(-3)).toEqual(['cell.outputs_clear', 'cell.execute', 'doc.close']);
    expect(runs(entries)).toMatchObject([{ status: 'aborted' }]);
  });

  it('ignores runs in notebooks outside every assignment folder', async () => {
    const env = await setup();
    const { run } = await openWithKernel(env, 'elsewhere/hw1.ipynb');
    env.runs.executionScheduled.emit(run);
    env.runs.executed.emit({ ...run, success: true });
    expect(kinds(await env.log())).toEqual(['session.start']);
  });

  it('stops listening to runs and the kernel on dispose', async () => {
    const env = await setup();
    const { kernel } = await openWithKernel(env, PATH);
    env.documents.dispose();
    expect(env.runs.executionScheduled.listeners).toBe(0);
    expect(env.runs.executed.listeners).toBe(0);
    expect(env.runs.outputCleared.listeners).toBe(0);
    expect(kernel.statusChanged.listeners).toBe(0);
    expect(kernel.kernelChanged.listeners).toBe(0);
  });
});

describe('connectJupyterDocuments: the tab loads its disk version (Task 6.4)', () => {
  const nbJson = (cells: { id: string; cell_type: string; source: string }[]): string =>
    JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata: {}, cells });

  async function openNotebook(env: Awaited<ReturnType<typeof setup>>) {
    const cells = [new FakeCell('a', 'code', 'x = 1'), new FakeCell('b', 'markdown', '## Q1')];
    const notebook = new FakeNotebook(cells);
    const context = new FakeContext<SharedNotebookLike>('data100/hw1/hw1.ipynb', notebook);
    const widget = new FakeWidget(context);
    env.notebooks.add(widget);
    await context.load();
    return { cells, notebook, context, widget };
  }

  it('records a notebook Revert as one fs.external_change, and the log replays to its saves', async () => {
    const env = await setup();
    const { cells, notebook, context } = await openNotebook(env);
    cells[0]!.edit([{ retain: 5 }, { insert: '0' }]);
    const tabView = textView([
      { id: 'a', cell_type: 'code', source: 'x = 10' },
      { id: 'b', cell_type: 'markdown', source: '## Q1' },
    ]);
    const disk = [
      { id: 'a', cell_type: 'code' as const, source: 'x = 2' },
      { id: 'c', cell_type: 'code' as const, source: 'print(x)' },
    ];
    // Every cell is a new object after a load, as with JupyterLab's fromJSON.
    context.loadsOnRevert = () =>
      notebook.setCells(disk.map((c) => new FakeCell(c.id, c.cell_type, c.source)));
    await context.revert!();
    notebook.cells[1]!.edit([{ retain: 8 }, { insert: '!' }]);
    const after = [disk[0]!, { ...disk[1]!, source: 'print(x)!' }];
    env.saved.set('data100/hw1/hw1.ipynb', nbJson(after));
    context.saveState.emit('started');
    context.saveState.emit('completed');
    await flush();

    const entries = await env.log();
    expect(kinds(entries)).toEqual([
      'session.start',
      'doc.open',
      'doc.change',
      'fs.external_change',
      'doc.change',
      'doc.save',
    ]);
    expect(entries[3]!.data).toMatchObject({
      path: 'hw1.ipynb',
      operation: 'modify',
      old_hash: sha256Hex(tabView),
      new_hash: sha256Hex(textView(disk)),
      new_content: textView(disk),
    });
    expect(saveChecks(entries, 'hw1.ipynb', sha256Hex)).toEqual([true]);
  });

  it('does not record the save that a dialog Revert finishes: nothing was written', async () => {
    const env = await setup();
    const { notebook, context } = await openNotebook(env);
    context.loadsOnRevert = () => notebook.setCells([new FakeCell('a', 'code', 'from disk')]);
    context.saveState.emit('started');
    await context.revert!();
    context.saveState.emit('completed');
    await flush();
    // The next real save is recorded again.
    env.saved.set(
      'data100/hw1/hw1.ipynb',
      nbJson([{ id: 'a', cell_type: 'code', source: 'from disk' }]),
    );
    context.saveState.emit('started');
    context.saveState.emit('completed');
    await flush();

    const entries = await env.log();
    expect(kinds(entries)).toEqual(['session.start', 'doc.open', 'fs.external_change', 'doc.save']);
    expect(saveChecks(entries, 'hw1.ipynb', sha256Hex)).toEqual([true]);
  });

  it('records a text file Revert as one fs.external_change, then edits against the disk text', async () => {
    const env = await setup();
    const file = new FakeFile('tab text\n');
    const context = new FakeContext<SharedFileLike>('data100/hw1/util.py', file);
    env.editors.add(new FakeWidget(context));
    await context.load();
    context.loadsOnRevert = () => file.setSource('disk text\n');
    await context.revert!();
    file.edit([{ retain: 10 }, { insert: 'more' }]);
    env.saved.set('data100/hw1/util.py', 'disk text\nmore');
    context.saveState.emit('started');
    context.saveState.emit('completed');
    await flush();

    const entries = await env.log();
    expect(kinds(entries)).toEqual([
      'session.start',
      'doc.open',
      'fs.external_change',
      'doc.change',
      'doc.save',
    ]);
    expect(entries[2]!.data).toMatchObject({
      old_hash: sha256Hex('tab text\n'),
      new_hash: sha256Hex('disk text\n'),
    });
    expect(saveChecks(entries, 'util.py', sha256Hex)).toEqual([true]);
  });

  it('records a whole-text replacement outside a revert as the student’s edit', async () => {
    const env = await setup();
    const file = new FakeFile('old');
    const context = new FakeContext<SharedFileLike>('data100/hw1/util.py', file);
    env.editors.add(new FakeWidget(context));
    await context.load();
    file.setSource('pasted over everything');

    const entries = await env.log();
    expect(kinds(entries)).toEqual(['session.start', 'doc.open', 'doc.change']);
  });

  it('records nothing when the disk version is what the tab already had', async () => {
    const env = await setup();
    const { cells, notebook, context } = await openNotebook(env);
    context.loadsOnRevert = () =>
      notebook.setCells(cells.map((c) => new FakeCell(c.id, c.cell_type, c.getSource())));
    await context.revert!();

    const entries = await env.log();
    expect(kinds(entries)).toEqual(['session.start', 'doc.open']);
  });

  it('puts the context’s own revert back when the document closes', async () => {
    const env = await setup();
    const { context, widget } = await openNotebook(env);
    const own = (context as { revert?: unknown }).revert;
    expect(own).toBeTypeOf('function');
    widget.close();
    expect(context.revert).not.toBe(own);
    // The fake's own arrow is restored: calling it records nothing.
    await context.revert!();
    expect(kinds(await env.log())).toEqual(['session.start', 'doc.open', 'doc.close']);
  });
});

describe('connectJupyterDocuments: notebook language (request 9)', () => {
  async function openWith(
    env: Awaited<ReturnType<typeof setup>>,
    metadata: Record<string, unknown>,
  ) {
    const notebook = new FakeNotebook([new FakeCell('a', 'code', 'x <- 1')], metadata);
    const context = new FakeContext<SharedNotebookLike>('data100/hw1/hw1.ipynb', notebook);
    const widget = new FakeWidget(context);
    env.notebooks.add(widget);
    await context.load();
    return { notebook, widget };
  }

  const languages = (entries: readonly HashedEnvelope[]) =>
    entries
      .filter((e) => e.kind === 'doc.open' || e.kind === 'doc.language')
      .map((e) => [e.kind, (e.data as { language?: string | null }).language]);

  it('records a kernel switch the way JupyterLab rewrites the metadata', async () => {
    const env = await setup();
    const { notebook } = await openWith(env, {
      kernelspec: { name: 'python3', language: 'python' },
      language_info: { name: 'python', version: '3.12' },
    });
    // The kernel's own restart rewrites the same language: nothing to record.
    notebook.setMetadata('language_info', { name: 'python', version: '3.12' });
    // Switching to Julia: the spec first, then the kernel's info reply.
    notebook.setMetadata('kernelspec', { name: 'julia-1.10', language: 'julia' });
    notebook.setMetadata('language_info', { name: 'julia', version: '1.10' });
    // A kernel that reports no language.
    notebook.setMetadata('kernelspec', { name: 'odd' });
    notebook.setMetadata('language_info', {});

    expect(languages(await env.log())).toEqual([
      ['doc.open', 'python'],
      ['doc.language', 'julia'],
      ['doc.language', null],
    ]);
  });

  it('leaves the language out of doc.open when the notebook names none', async () => {
    const env = await setup();
    await openWith(env, {});
    const open = (await env.log()).find((e) => e.kind === 'doc.open')!;
    expect('language' in open.data).toBe(false);
  });

  it('stops listening to the metadata when the notebook closes', async () => {
    const env = await setup();
    const { notebook, widget } = await openWith(env, {});
    widget.close();
    expect(notebook.metadataChanged.listeners).toBe(0);
  });
});
