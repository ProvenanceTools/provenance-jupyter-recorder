/**
 * Tests for src/recorder/watch/fs-watcher.ts.
 *
 * The server and JupyterLab are faked at the seam: the event stream is a FakeSignal, reads come
 * from a map, and each session is a host with the real expected-content registry.
 */

import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../../../src/core/index';
import type { FsExternalChangePayload, ResolvedScope } from '../../../src/core/index';
import { textView } from '../../../src/notebook/text-view';
import {
  ExpectedContentRegistry,
  rememberContent,
} from '../../../src/recorder/watch/expected-content';
import {
  FS_CHANGE_SCHEMA_ID,
  connectFsWatcher,
  externalChange,
  parseDiskChangeBatch,
  recordedContent,
  type DiskChange,
  type WatchedSession,
} from '../../../src/recorder/watch/fs-watcher';
import { MAX_INLINE_BYTES } from '../../../src/vscode-recorder/index';
import { FakeSignal } from '../../support/fake-jupyter';

const SCOPE: ResolvedScope = {
  track: ['src/', 'nb.ipynb', 'notes.txt'],
  ignore: [],
  attachments: [],
};

const NOTEBOOK = (source: string): string =>
  JSON.stringify({
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {},
    cells: [{ id: 'c1', cell_type: 'code', source, metadata: {}, outputs: [] }],
  });

const VIEW = (source: string): string => textView([{ id: 'c1', cell_type: 'code', source }]);

interface FakeSession extends WatchedSession {
  readonly emitted: { kind: string; data: FsExternalChangePayload }[];
  readonly open: Set<string>;
  readonly handedToTab: [string, string | null][];
}

function session(root: string, scope: ResolvedScope = SCOPE): FakeSession {
  const emitted: FakeSession['emitted'] = [];
  const open = new Set<string>();
  const handedToTab: [string, string | null][] = [];
  return {
    root,
    scope,
    expected: new ExpectedContentRegistry(scope),
    emitted,
    open,
    handedToTab,
    isOpen: (path) => open.has(path),
    diskChangedWhileOpen: (path, content) => handedToTab.push([path, content]),
    host: {
      emit: (kind, data) => {
        emitted.push({ kind, data: data as FsExternalChangePayload });
        return null;
      },
    },
  };
}

function batch(root: string, ...changes: DiskChange[]): unknown {
  return { schema_id: FS_CHANGE_SCHEMA_ID, root, changes };
}

const file = (path: string, op: DiskChange['op'] = 'modify'): DiskChange => ({
  kind: 'file',
  path,
  op,
});

/** Lets every queued read and emit finish. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function setup(sessions: FakeSession[], disk: Map<string, string> = new Map()) {
  const stream = new FakeSignal<unknown>();
  const watched: string[] = [];
  const problems: string[] = [];
  const watcher = connectFsWatcher({
    sessions: () => sessions,
    stream,
    watch: (root) => {
      watched.push(root);
      return Promise.resolve({ ok: true, value: {} });
    },
    readText: (path) => Promise.resolve(disk.get(path) ?? null),
    onProblem: (message) => problems.push(message),
  });
  return { stream, watched, problems, watcher, disk };
}

describe('parseDiskChangeBatch', () => {
  it('reads a batch from the server', () => {
    expect(parseDiskChangeBatch(batch('a1', file('a1/src/x.py')))).toEqual({
      root: 'a1',
      changes: [{ kind: 'file', path: 'a1/src/x.py', op: 'modify' }],
    });
  });

  it.each([
    ['another schema', { schema_id: 'other', root: '', changes: [] }],
    ['no root', { schema_id: FS_CHANGE_SCHEMA_ID, changes: [] }],
    ['an unknown op', batch('', { kind: 'file', path: 'x', op: 'rename' } as never)],
    ['an unknown kind', batch('', { kind: 'dir', path: 'x', op: 'modify' } as never)],
    ['not an object', 'hello'],
  ])('ignores %s', (_label, message) => {
    expect(parseDiskChangeBatch(message)).toBeNull();
  });
});

describe('recordedContent', () => {
  it('is the text of a plain file', () => {
    expect(recordedContent('src/x.py', 'x = 1\n')).toEqual({ ok: true, content: 'x = 1\n' });
  });

  it('is the view of a notebook, as its doc.* events record it', () => {
    expect(recordedContent('nb.ipynb', NOTEBOOK('x = 1'))).toEqual({
      ok: true,
      content: VIEW('x = 1'),
    });
  });

  it('is refused for a notebook with no recordable view', () => {
    expect(recordedContent('nb.ipynb', '{ not json').ok).toBe(false);
  });
});

describe('externalChange', () => {
  const registry = (): ExpectedContentRegistry => new ExpectedContentRegistry(SCOPE);

  it('reports a modify against the expected content, then expects the disk', () => {
    const expected = registry();
    rememberContent(expected, 'src/x.py', 'old');
    expect(externalChange(expected, 'src/x.py', 'modify', 'newer')).toEqual({
      path: 'src/x.py',
      operation: 'modify',
      old_hash: sha256Hex('old'),
      new_hash: sha256Hex('newer'),
      diff_size: 2,
      new_content_size: 5,
      new_content: 'newer',
    });
    expect(expected.get('src/x.py')?.content).toBe('newer');
  });

  it('skips a modify with no expected content, as VS Code does', () => {
    const expected = registry();
    expect(externalChange(expected, 'src/x.py', 'modify', 'new')).toBeNull();
    expect(expected.get('src/x.py')).toBeUndefined();
  });

  it('skips a modify to the expected content, or to a state the log recently showed', () => {
    const expected = registry();
    rememberContent(expected, 'src/x.py', 'first');
    rememberContent(expected, 'src/x.py', 'second');
    expect(externalChange(expected, 'src/x.py', 'modify', 'second')).toBeNull();
    expect(externalChange(expected, 'src/x.py', 'modify', 'first')).toBeNull();
    expect(expected.get('src/x.py')?.content).toBe('second');
  });

  it('reports a create with its content, and expects it from then on', () => {
    const expected = registry();
    expect(externalChange(expected, 'src/new.py', 'create', 'made')).toEqual({
      path: 'src/new.py',
      operation: 'create',
      old_hash: '',
      new_hash: sha256Hex('made'),
      diff_size: 4,
      new_content_size: 4,
      new_content: 'made',
    });
    expect(expected.get('src/new.py')?.content).toBe('made');
  });

  it('reports a create over expected content as a modify, or not at all if unchanged', () => {
    const expected = registry();
    rememberContent(expected, 'src/x.py', 'kept');
    expect(externalChange(expected, 'src/x.py', 'create', 'kept')).toBeNull();
    expect(externalChange(expected, 'src/x.py', 'create', 'changed')?.operation).toBe('modify');
  });

  it('reports a delete with the last known hash, and forgets the file', () => {
    const expected = registry();
    rememberContent(expected, 'src/x.py', 'gone');
    expect(externalChange(expected, 'src/x.py', 'delete', null)).toEqual({
      path: 'src/x.py',
      operation: 'delete',
      old_hash: sha256Hex('gone'),
      new_hash: '',
      diff_size: 4,
    });
    expect(expected.get('src/x.py')).toBeUndefined();
    expect(externalChange(expected, 'src/x.py', 'delete', null)?.old_hash).toBe('');
  });

  it('inlines only up to MAX_INLINE_BYTES, as VS Code does', () => {
    const expected = registry();
    const big = 'a'.repeat(MAX_INLINE_BYTES + 1);
    const payload = externalChange(expected, 'src/big.py', 'create', big)!;
    expect(payload.new_content).toBeUndefined();
    expect(payload.new_content_head).toBeDefined();
    expect(payload.new_content_tail).toBeDefined();
    expect(payload.new_content_size).toBe(MAX_INLINE_BYTES + 1);
  });
});

describe('connectFsWatcher', () => {
  it('asks the server to watch every recorded assignment', async () => {
    const { watched } = setup([session('a1'), session('')]);
    await settle();
    expect(watched).toEqual(['a1', '']);
  });

  it('says when a folder cannot be watched, and keeps going', async () => {
    const stream = new FakeSignal<unknown>();
    const problems: string[] = [];
    connectFsWatcher({
      sessions: () => [session('a1')],
      stream,
      watch: () => Promise.resolve({ ok: false, message: 'HTTP 400' }),
      readText: () => Promise.resolve(null),
      onProblem: (message) => problems.push(message),
    });
    await settle();
    expect(problems).toEqual(['cannot watch a1: HTTP 400']);
  });

  it('records a reviewed file that changed while it was not open', async () => {
    const s = session('a1');
    rememberContent(s.expected, 'src/x.py', 'x = 1\n');
    const { stream } = setup([s], new Map([['a1/src/x.py', 'x = 2\n']]));
    stream.emit(batch('a1', file('a1/src/x.py')));
    await settle();
    expect(s.emitted).toEqual([
      {
        kind: 'fs.external_change',
        data: {
          path: 'src/x.py',
          operation: 'modify',
          old_hash: sha256Hex('x = 1\n'),
          new_hash: sha256Hex('x = 2\n'),
          diff_size: 0,
          new_content_size: 6,
          new_content: 'x = 2\n',
        },
      },
    ]);
  });

  it('records a notebook as its view', async () => {
    const s = session('');
    rememberContent(s.expected, 'nb.ipynb', VIEW('a = 1'));
    const { stream } = setup([s], new Map([['nb.ipynb', NOTEBOOK('a = 2')]]));
    stream.emit(batch('', file('nb.ipynb')));
    await settle();
    expect(s.emitted[0]?.data).toMatchObject({
      old_hash: sha256Hex(VIEW('a = 1')),
      new_hash: sha256Hex(VIEW('a = 2')),
      new_content: VIEW('a = 2'),
    });
  });

  it('says why a notebook with no recordable view was not recorded', async () => {
    const s = session('');
    rememberContent(s.expected, 'nb.ipynb', VIEW('a = 1'));
    const { stream, problems } = setup([s], new Map([['nb.ipynb', '{ broken']]));
    stream.emit(batch('', file('nb.ipynb')));
    await settle();
    expect(s.emitted).toEqual([]);
    expect(problems).toEqual(['a change to nb.ipynb was not recorded: not_a_notebook']);
  });

  it('records changes in the order the server reported them, even if reads finish out of order', async () => {
    const s = session('');
    const stream = new FakeSignal<unknown>();
    const reads = new Map<string, (text: string) => void>();
    connectFsWatcher({
      sessions: () => [s],
      stream,
      watch: () => Promise.resolve({ ok: true, value: {} }),
      readText: (path) => new Promise((resolve) => reads.set(path, resolve)),
    });
    stream.emit(batch('', file('src/a.py', 'create'), file('src/b.py', 'create')));
    await settle();
    // Only the first read has started: the second waits for the first change to be recorded.
    expect([...reads.keys()]).toEqual(['src/a.py']);
    reads.get('src/a.py')!('a');
    await settle();
    reads.get('src/b.py')!('b');
    await settle();
    expect(s.emitted.map((e) => e.data.path)).toEqual(['src/a.py', 'src/b.py']);
  });

  it('hands a change to a file open in a tab to the tab, recording nothing itself', async () => {
    const s = session('');
    rememberContent(s.expected, 'src/x.py', 'old');
    s.open.add('src/x.py');
    s.open.add('nb.ipynb');
    const { stream } = setup(
      [s],
      new Map([
        ['src/x.py', 'new'],
        ['nb.ipynb', NOTEBOOK('b = 1')],
      ]),
    );
    stream.emit(batch('', file('src/x.py'), file('nb.ipynb'), file('src/x.py', 'delete')));
    await settle();
    expect(s.emitted).toEqual([]);
    expect(s.handedToTab).toEqual([
      ['src/x.py', 'new'],
      ['nb.ipynb', VIEW('b = 1')],
      ['src/x.py', null],
    ]);
  });

  it('decides between tab and log once the file is read, as the tab may open or close meanwhile', async () => {
    const s = session('');
    rememberContent(s.expected, 'src/x.py', 'old');
    const stream = new FakeSignal<unknown>();
    let finishRead: (text: string) => void = () => undefined;
    connectFsWatcher({
      sessions: () => [s],
      stream,
      watch: () => Promise.resolve({ ok: true, value: {} }),
      readText: () => new Promise((resolve) => (finishRead = resolve)),
    });
    stream.emit(batch('', file('src/x.py')));
    await settle();
    s.open.add('src/x.py');
    finishRead('new');
    await settle();
    expect(s.emitted).toEqual([]);
    expect(s.handedToTab).toEqual([['src/x.py', 'new']]);
  });

  it.each([
    ['a file the manifest does not review', file('src/../other.py')],
    ['an unreviewed file', file('untracked.py', 'create')],
    ['the recorder’s own files', file('.provenance/session-1.slog', 'create')],
    ['a git notice', { kind: 'git', path: '.git/refs/heads/main', op: 'modify' } as DiskChange],
  ])('ignores %s', async (_label, change) => {
    const s = session('', { ...SCOPE, track: [...SCOPE.track, '*.slog'] });
    const { stream } = setup([s], new Map([[change.path, 'text']]));
    stream.emit(batch('', change));
    await settle();
    expect(s.emitted).toEqual([]);
  });

  it('records a file in nested assignments once, from its own assignment’s watcher', async () => {
    const outer = session('');
    const inner = session('a1');
    const { stream } = setup([outer, inner], new Map([['a1/src/new.py', 'n']]));
    stream.emit(batch('', file('a1/src/new.py', 'create')));
    stream.emit(batch('a1', file('a1/src/new.py', 'create')));
    await settle();
    expect(outer.emitted).toEqual([]);
    expect(inner.emitted.map((e) => e.data.path)).toEqual(['src/new.py']);
  });

  it('records a delete without reading the file', async () => {
    const s = session('');
    rememberContent(s.expected, 'notes.txt', 'n');
    const { stream } = setup([s]);
    stream.emit(batch('', file('notes.txt', 'delete')));
    await settle();
    expect(s.emitted.map((e) => e.data.operation)).toEqual(['delete']);
  });

  it('skips a file deleted again before it could be read', async () => {
    const s = session('');
    const { stream } = setup([s]);
    stream.emit(batch('', file('src/gone.py', 'create')));
    await settle();
    expect(s.emitted).toEqual([]);
  });

  it('stops listening once disposed', async () => {
    const s = session('');
    const { stream, watcher } = setup([s], new Map([['src/new.py', 'n']]));
    watcher.dispose();
    expect(stream.listeners).toBe(0);
    stream.emit(batch('', file('src/new.py', 'create')));
    await settle();
    expect(s.emitted).toEqual([]);
  });
});
