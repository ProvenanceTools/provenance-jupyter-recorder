import { Buffer as NodeBuffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { Buffer } from '../../src/shims/buffer';

describe('the browser Buffer shim', () => {
  it.each(['', 'hello', 'π ≈ 3.14', '😀 emoji', 'lone \ud800 surrogate', 'x'.repeat(70_000)])(
    'counts UTF-8 bytes exactly as Node does: %#',
    (text) => {
      expect(Buffer.byteLength(text, 'utf8')).toBe(NodeBuffer.byteLength(text, 'utf8'));
    },
  );

  it('refuses any other encoding instead of guessing', () => {
    expect(() => Buffer.byteLength('x', 'latin1' as 'utf8')).toThrow(/utf8 only/);
  });
});
