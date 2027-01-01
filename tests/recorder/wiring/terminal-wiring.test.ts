/** Tests for src/recorder/wiring/terminal-wiring.ts. */

import { describe, expect, it } from 'vitest';
import { FixedClock } from '../../../src/core/index';
import type { HashedEnvelope } from '../../../src/core/index';
import type { FetchResult, TerminalFact } from '../../../src/recorder/io/server-client';
import { createSessionHost } from '../../../src/recorder/session/session-host';
import {
  connectTerminals,
  parseReportedCommand,
  TERMINAL_COMMAND_SCHEMA_ID,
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
  const stream = new FakeSignal<unknown>();
  const wiring = connectTerminals({
    terminals,
    facts: () => Promise.resolve(facts),
    stream,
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
  const commands = (i: number) =>
    sessions[i]!.entries.filter((e) => e.kind === 'terminal.command').map((e) => e.data);
  /** The server reporting a command on the event stream. */
  const ran = (terminal: string, cwd: string, command: string, exitCode = 0): void => {
    stream.emit({
      schema_id: TERMINAL_COMMAND_SCHEMA_ID,
      terminal,
      cwd,
      command,
      exit_code: exitCode,
    });
  };
  return { terminals, sessions, wiring, setFacts, fail, problems, opened, commands, ran, stream };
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
    env.ran('1', 'data100/hw1', 'ls');
    await flush();
    expect(env.opened(0)).toEqual([]);
    expect(env.commands(0)).toEqual([]);
  });
});

describe('connectTerminals: commands from the server shell integration', () => {
  it('records an integrated terminal, then each command under the same id', async () => {
    const env = setup();
    env.setFacts([{ name: '1', shell: '/bin/bash', cwd: 'data100/hw1', shell_integration: true }]);
    env.terminals.set(['1']);
    await flush();
    env.ran('1', 'data100/hw1', 'python hw.py', 1);
    env.ran('1', 'data100/hw1', '', 127);
    expect(env.opened(0)).toEqual([
      { terminal_id: 'term-0', shell: '/bin/bash', shell_integration: true },
    ]);
    expect(env.commands(0)).toEqual([
      { terminal_id: 'term-0', command: 'python hw.py', exit_code: 1 },
      { terminal_id: 'term-0', command: '', exit_code: 127 },
    ]);
  });

  it('records the commands of a terminal open before recording started', () => {
    // JupyterLab recreating a terminal tab as the page loads, before the folder registered.
    const env = setup(['1']);
    env.ran('1', 'data100/hw1', 'ls');
    env.ran('1', 'data100/hw1', 'pytest');
    expect(env.commands(0)).toEqual([
      { terminal_id: 'term-0', command: 'ls', exit_code: 0 },
      { terminal_id: 'term-0', command: 'pytest', exit_code: 0 },
    ]);
  });

  it('routes each command by the folder it ran in, so a terminal follows cd', () => {
    const env = setup();
    env.ran('1', 'data100/hw1', 'cd part2');
    env.ran('1', 'data100/hw1/part2', 'make');
    env.ran('1', 'scratch', 'ls');
    expect(env.commands(0)).toEqual([{ terminal_id: 'term-0', command: 'cd part2', exit_code: 0 }]);
    expect(env.commands(1)).toEqual([{ terminal_id: 'term-0', command: 'make', exit_code: 0 }]);
  });

  it('ignores other messages on the event stream', () => {
    const env = setup();
    env.stream.emit({
      schema_id: 'other',
      terminal: '1',
      cwd: 'data100/hw1',
      command: 'ls',
      exit_code: 0,
    });
    env.stream.emit('not an object');
    expect(env.commands(0)).toEqual([]);
  });
});

describe('parseReportedCommand', () => {
  const valid = {
    schema_id: TERMINAL_COMMAND_SCHEMA_ID,
    terminal: '1',
    cwd: 'hw1',
    command: 'ls',
    exit_code: 2,
  };

  it('reads a reported command', () => {
    expect(parseReportedCommand(valid)).toEqual({
      terminal: '1',
      cwd: 'hw1',
      command: 'ls',
      exitCode: 2,
    });
  });

  it.each([
    ['another schema', { ...valid, schema_id: 'x' }],
    ['a numeric terminal', { ...valid, terminal: 1 }],
    ['no folder', { ...valid, cwd: undefined }],
    ['no command', { ...valid, command: null }],
    ['a fractional exit code', { ...valid, exit_code: 1.5 }],
    ['a string exit code', { ...valid, exit_code: '0' }],
    ['null', null],
  ])('rejects %s', (_label, message) => {
    expect(parseReportedCommand(message)).toBeNull();
  });
});
