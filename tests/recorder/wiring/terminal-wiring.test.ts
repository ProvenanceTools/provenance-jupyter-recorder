/** Tests for src/recorder/wiring/terminal-wiring.ts. */

import { describe, expect, it } from 'vitest';
import { FixedClock } from '../../../src/core/index';
import type { HashedEnvelope } from '../../../src/core/index';
import type { FetchResult, TerminalFact } from '../../../src/recorder/io/server-client';
import { createSessionHost } from '../../../src/recorder/session/session-host';
import {
  connectTerminals,
  type TerminalManagerLike,
} from '../../../src/recorder/wiring/terminal-wiring';
import { FakeSignal, flush } from '../../support/fake-jupyter';

class FakeTerminals implements TerminalManagerLike {
  readonly runningChanged = new FakeSignal<unknown>();
  names: string[] = [];
  running(): IterableIterator<{ name: string }> {
    return this.names.map((name) => ({ name }))[Symbol.iterator]();
  }
  set(names: string[]): void {
    this.names = names;
    this.runningChanged.emit(undefined);
  }
}

function session(root: string) {
  const entries: HashedEnvelope[] = [];
  const host = createSessionHost({
    sessionId: root,
    clock: new FixedClock(),
    onEntry: (e) => entries.push(e),
  });
  return { root, host, entries };
}

function setup(initial: string[] = []) {
  const terminals = new FakeTerminals();
  terminals.names = initial;
  const sessions = [session('data100/hw1'), session('data100/hw1/part2')];
  let facts: FetchResult<TerminalFact[]> = { ok: true, value: [] };
  const problems: string[] = [];
  const wiring = connectTerminals({
    terminals,
    facts: () => Promise.resolve(facts),
    sessions: () => sessions,
    onProblem: (m) => problems.push(m),
  });
  const setFacts = (value: TerminalFact[]): void => {
    facts = { ok: true, value };
  };
  const fail = (message: string): void => {
    facts = { ok: false, message };
  };
  const opened = (i: number) =>
    sessions[i]!.entries.filter((e) => e.kind === 'terminal.open').map((e) => e.data);
  return { terminals, sessions, wiring, setFacts, fail, problems, opened };
}

describe('connectTerminals', () => {
  it('records a terminal opened in an assignment folder, with no shell integration', async () => {
    const env = setup();
    env.setFacts([{ name: '1', shell: '/bin/bash', cwd: 'data100/hw1' }]);
    env.terminals.set(['1']);
    await flush();
    expect(env.opened(0)).toEqual([
      { terminal_id: 'term-0', shell: '/bin/bash', shell_integration: false },
    ]);
    expect(env.opened(1)).toEqual([]);
  });

  it('routes a terminal to the innermost assignment that owns its folder', async () => {
    const env = setup();
    env.setFacts([{ name: '1', shell: 'bash', cwd: 'data100/hw1/part2/src' }]);
    env.terminals.set(['1']);
    await flush();
    expect(env.opened(0)).toEqual([]);
    expect(env.opened(1)).toHaveLength(1);
  });

  it('skips terminals outside every assignment, or whose folder is unknown', async () => {
    const env = setup();
    env.setFacts([
      { name: '1', shell: 'bash', cwd: 'scratch' },
      { name: '2', shell: 'bash', cwd: null },
      { name: '3', shell: 'bash', cwd: '' },
    ]);
    env.terminals.set(['1', '2', '3']);
    await flush();
    expect([...env.opened(0), ...env.opened(1)]).toEqual([]);
  });

  it('does not record terminals already open when recording started', async () => {
    const env = setup(['1']);
    env.setFacts([
      { name: '1', shell: 'bash', cwd: 'data100/hw1' },
      { name: '2', shell: 'bash', cwd: 'data100/hw1' },
    ]);
    env.terminals.set(['1', '2']);
    await flush();
    expect(env.opened(0).map((d) => (d as { terminal_id: string }).terminal_id)).toEqual([
      'term-0',
    ]);
  });

  it('counts a reused name after a close as a new terminal', async () => {
    const env = setup();
    env.setFacts([{ name: '1', shell: 'bash', cwd: 'data100/hw1' }]);
    env.terminals.set(['1']);
    await flush();
    env.terminals.set([]);
    env.terminals.set(['1']);
    await flush();
    expect(env.opened(0).map((d) => (d as { terminal_id: string }).terminal_id)).toEqual([
      'term-0',
      'term-1',
    ]);
  });

  it('reports a failed lookup and records nothing', async () => {
    const env = setup();
    env.fail('HTTP 500');
    env.terminals.set(['1']);
    await flush();
    expect(env.problems).toEqual(['HTTP 500']);
    expect(env.opened(0)).toEqual([]);
  });

  it('stops listening on dispose', async () => {
    const env = setup();
    env.setFacts([{ name: '1', shell: 'bash', cwd: 'data100/hw1' }]);
    env.wiring.dispose();
    env.terminals.set(['1']);
    await flush();
    expect(env.opened(0)).toEqual([]);
  });
});
