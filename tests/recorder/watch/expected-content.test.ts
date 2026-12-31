/**
 * Tests for src/recorder/watch/expected-content.ts. The registry itself is VS Code's, tested in
 * the monorepo; these cover what this repo adds.
 */

import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../../../src/core/index';
import {
  ExpectedContentRegistry,
  rememberContent,
} from '../../../src/recorder/watch/expected-content';

const scope = { track: ['src/'], ignore: ['src/build/'], attachments: [] };

describe('rememberContent', () => {
  it('replaces the content of a reviewed path, keeping the earlier state as recent', () => {
    const registry = new ExpectedContentRegistry(scope);
    rememberContent(registry, 'src/a.py', 'one');
    rememberContent(registry, 'src/a.py', 'two');
    expect(registry.get('src/a.py')?.content).toBe('two');
    expect(registry.get('src/a.py')?.hasRecentHash(sha256Hex('one'))).toBe(true);
  });

  it('ignores a path that is not under review, or no registry', () => {
    const registry = new ExpectedContentRegistry(scope);
    rememberContent(registry, 'src/build/out.py', 'x');
    rememberContent(registry, 'notes.md', 'x');
    rememberContent(null, 'src/a.py', 'x');
    expect(registry.get('src/build/out.py')).toBeUndefined();
    expect(registry.get('notes.md')).toBeUndefined();
  });
});
