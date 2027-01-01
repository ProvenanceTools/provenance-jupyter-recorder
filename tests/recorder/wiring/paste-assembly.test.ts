import { beforeAll, describe, expect, it } from 'vitest';
import { FixedClock, parseEntries, validateChain } from '../../../src/core/index';
import type {
  DocChangePayload,
  HashedEnvelope,
  Manifest,
  PastePayload,
} from '../../../src/core/index';
import { textView } from '../../../src/notebook/text-view';
import { verifyManifestText } from '../../../src/recorder/activation/manifest-loader';
import {
  startRecordingSession,
  type RecordingSession,
} from '../../../src/recorder/session/recording-session';
import {
  pasteCorrelatorFinder,
  pasteRoutedEmit,
  type PasteWidgetLike,
} from '../../../src/recorder/wiring/paste-assembly';
import { FakeServer } from '../../support/fake-server';
import { FakeTracker } from '../../support/fake-jupyter';
import { signedManifest, testKey } from '../../support/manifests';
import { applyDeltas } from '../../support/replay';

const CODE = 'def total(xs):\n    return sum(xs)';

describe('pasteRoutedEmit', () => {
  const change: DocChangePayload = {
    path: 'hw.py',
    deltas: [
      { range: { start: { line: 1, character: 0 }, end: { line: 1, character: 0 } }, text: CODE },
    ],
    source: 'typed',
  };

  it('records the correlator’s decision: a paste, or a doc.change with its source', () => {
    const emitted: [string, unknown][] = [];
    const emit = ((kind: string, data: unknown) => (emitted.push([kind, data]), null)) as never;

    pasteRoutedEmit(emit, {
      docChanged: () => ({
        kind: 'paste',
        range: change.deltas[0]!.range,
        fields: { length: 1, sha256: 's', content: CODE },
      }),
    })('doc.change', change);
    pasteRoutedEmit(emit, {
      docChanged: () => ({ kind: 'doc.change', source: 'paste_confirmed' }),
    })('doc.change', change);
    pasteRoutedEmit(emit, {
      docChanged: () => {
        throw new Error('not a doc.change');
      },
    })('doc.close', {
      path: 'hw.py',
    });

    expect(emitted).toEqual([
      [
        'paste',
        { path: 'hw.py', range: change.deltas[0]!.range, length: 1, sha256: 's', content: CODE },
      ],
      ['doc.change', { ...change, source: 'paste_confirmed' }],
      ['doc.close', { path: 'hw.py' }],
    ]);
  });
});

describe('pasteCorrelatorFinder', () => {
  const widget = (path: string, inside: unknown): PasteWidgetLike => ({
    node: { contains: (other) => other === inside },
    context: { path },
  });
  const session = (root: string) => ({ root, paste: { root } }) as unknown as RecordingSession;

  it('finds the session recording the document the paste landed in, and nothing else', () => {
    const notebooks = new FakeTracker<PasteWidgetLike>();
    const editors = new FakeTracker<PasteWidgetLike>();
    notebooks.add(widget('data100/hw1/hw1.ipynb', 'cell'));
    editors.add(widget('data100/hw2/util.py', 'editor'));
    editors.add(widget('elsewhere/x.py', 'other'));
    const sessions = [session('data100/hw1'), session('data100/hw2')];
    const find = pasteCorrelatorFinder([notebooks, editors], () => sessions);

    expect(find('cell')).toBe(sessions[0]!.paste);
    expect(find('editor')).toBe(sessions[1]!.paste);
    expect(find('other')).toBeNull();
    expect(find('terminal')).toBeNull();
  });
});

describe('a session records each paste as exactly one event', () => {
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

  async function start() {
    const server = new FakeServer();
    const clock = new FixedClock(0, new Date('2026-11-13T00:00:00.000Z'));
    const session = await startRecordingSession({
      server,
      root: 'data100/hw1',
      manifest,
      clock,
      host: server.host,
      recorderVersion: '0.0.0',
      jupyterlabVersion: '4.5.0',
      newSessionId: () => '00000000-0000-4000-8000-0000000000aa',
      timers: { setInterval: () => 0, clearInterval: () => undefined },
    });
    const log = async (): Promise<readonly HashedEnvelope[]> => {
      await session.end('test');
      const file = [...server.files.keys()].find((p) => p.endsWith('.slog'))!;
      const parsed = parseEntries(server.text(file));
      if (!parsed.ok) throw new Error('bad log');
      return parsed.value;
    };
    return { session, clock, log };
  }

  it('records a paste into a notebook cell as one paste, which replays to the notebook', async () => {
    const { session, clock, log } = await start();
    const cells = [{ id: 'a', cell_type: 'code' as const, source: 'x = 1\n' }];
    session.notebooks.opened('hw1.ipynb', cells);
    session.paste.pasteEventFired(CODE);
    clock.advance(5);
    session.notebooks.sourceChanged(
      'hw1.ipynb',
      'a',
      [{ retain: 6 }, { insert: CODE }],
      `x = 1\n${CODE}`,
    );
    session.notebooks.sourceChanged('hw1.ipynb', 'a', [
      { retain: 6 + CODE.length },
      { insert: '\n' },
    ]);

    const entries = await log();
    expect(validateChain(entries).ok).toBe(true);
    expect(entries.map((e) => e.kind)).toEqual([
      'session.start',
      'doc.open',
      'paste',
      'doc.change',
      'session.end',
    ]);
    let text = (entries[1]!.data as { content: string }).content;
    const paste = entries[2]!.data as PastePayload;
    expect(paste).toMatchObject({ path: 'hw1.ipynb', content: CODE });
    text = applyDeltas(text, [{ range: paste.range, text: paste.content! }]);
    text = applyDeltas(text, (entries[3]!.data as DocChangePayload).deltas);
    expect(text).toBe(textView([{ ...cells[0]!, source: `x = 1\n${CODE}\n` }]));
  });

  it('records a confirmed replacing paste as one doc.change, never as both', async () => {
    const { session, log } = await start();
    session.files.opened('util.py', 'old text here');
    session.paste.pasteEventFired(CODE);
    session.files.sourceChanged('util.py', [{ delete: 3 }, { insert: CODE }], `${CODE} text here`);

    const entries = await log();
    const recorded = entries.filter((e) => e.kind === 'paste' || e.kind === 'doc.change');
    expect(recorded.map((e) => [e.kind, (e.data as { source?: string }).source])).toEqual([
      ['doc.change', 'paste_confirmed'],
    ]);
  });
});
