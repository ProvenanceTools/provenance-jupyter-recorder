/**
 * Tests for src/recorder/io/server-client.ts.
 *
 * Only the response checks; the requests themselves are covered by the real-JupyterLab checks.
 */

import { describe, expect, it } from 'vitest';
import {
  isGitAttributesReply,
  isInventory,
  isSealHashes,
  isSealWalk,
  isTerminalFacts,
} from '../../../src/recorder/io/server-client';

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

describe('the seal responses', () => {
  const sha = 'a'.repeat(64);

  it('accepts a walk', () => {
    expect(isSealWalk({ paths: ['hw.py'], had_unreadable_dir: false, symlink_paths: [] })).toBe(
      true,
    );
    expect(isSealWalk({ paths: [1], had_unreadable_dir: false, symlink_paths: [] })).toBe(false);
    expect(isSealWalk({ paths: [], symlink_paths: [] })).toBe(false);
  });

  it('accepts hashes, where only a present file has a hash and a real path', () => {
    const files = [
      { path: 'hw.py', status: 'present', sha256: sha, real: 'hw.py' },
      { path: 'gone.py', status: 'missing', sha256: null, real: null },
      { path: 'x', status: 'out_of_workspace', sha256: null, real: null },
    ];
    expect(isSealHashes({ files, logs: { 'session-a.slog': sha } })).toBe(true);
  });

  it.each([
    ['an unknown status', { path: 'a', status: 'gone', sha256: null, real: null }],
    ['a present file without a hash', { path: 'a', status: 'present', sha256: null, real: 'a' }],
    ['a short hash', { path: 'a', status: 'present', sha256: 'ab', real: 'a' }],
    ['a missing file with a hash', { path: 'a', status: 'missing', sha256: sha, real: null }],
  ])('rejects %s', (_label, file) => {
    expect(isSealHashes({ files: [file], logs: {} })).toBe(false);
  });

  it('rejects a log hash that is not sha256', () => {
    expect(isSealHashes({ files: [], logs: { 'session-a.slog': 'x' } })).toBe(false);
  });

  it('accepts each gitattributes outcome, and nothing else', () => {
    expect(isGitAttributesReply({ kind: 'created' })).toBe(true);
    expect(isGitAttributesReply({ kind: 'already_present', existing: '* -text\n' })).toBe(true);
    expect(isGitAttributesReply({ kind: 'already_present', link: true })).toBe(true);
    expect(isGitAttributesReply({ kind: 'failed', message: 'denied' })).toBe(true);
    expect(isGitAttributesReply({ kind: 'failed' })).toBe(false);
    expect(isGitAttributesReply({ kind: 'already_present', link: 'yes' })).toBe(false);
    expect(isGitAttributesReply({ kind: 'overwritten' })).toBe(false);
  });
});
