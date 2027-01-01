/**
 * Tests for src/recorder/io/server-client.ts.
 *
 * Only the response checks so far; the requests themselves are covered by the real-JupyterLab
 * checks.
 */

import { describe, expect, it } from 'vitest';
import { isInventory, isTerminalFacts } from '../../../src/recorder/io/server-client';

describe('isInventory', () => {
  it('accepts the server extension inventory', () => {
    expect(
      isInventory({
        lab: [{ name: '@jupyter-ai/core', version: '2.31.0' }],
        server: [{ name: 'jupyter_ai', version: '2.31.0', enabled: true }],
      }),
    ).toBe(true);
    expect(isInventory({ lab: [], server: [] })).toBe(true);
  });

  it.each([
    ['not an object', null],
    ['missing lists', {}],
    ['a lab entry without a version', { lab: [{ name: 'x' }], server: [] }],
    ['a server entry without enabled', { lab: [], server: [{ name: 'x', version: '1' }] }],
    ['a non-string name', { lab: [{ name: 1, version: '1' }], server: [] }],
  ])('rejects %s', (_label, value) => {
    expect(isInventory(value)).toBe(false);
  });
});

describe('isTerminalFacts', () => {
  it('accepts the terminal list, with a known or unknown folder', () => {
    expect(
      isTerminalFacts({
        terminals: [
          { name: '1', shell: '/bin/bash', cwd: 'hw1' },
          { name: '2', shell: 'unknown', cwd: null },
          { name: '3', shell: '/bin/bash', cwd: 'hw1', shell_integration: true },
        ],
      }),
    ).toBe(true);
    expect(isTerminalFacts({ terminals: [] })).toBe(true);
  });

  it.each([
    ['not an object', null],
    ['no list', {}],
    ['a missing folder field', { terminals: [{ name: '1', shell: 'bash' }] }],
    ['a numeric name', { terminals: [{ name: 1, shell: 'bash', cwd: null }] }],
    [
      'a non-boolean shell integration',
      { terminals: [{ name: '1', shell: 'bash', cwd: null, shell_integration: 'yes' }] },
    ],
  ])('rejects %s', (_label, value) => {
    expect(isTerminalFacts(value)).toBe(false);
  });
});
