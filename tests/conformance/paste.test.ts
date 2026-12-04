/**
 * Conformance: `paste-payload.json` from the monorepo. A failure means the code is wrong, never
 * the vector.
 *
 * provjup builds paste payloads with the VS Code recorder's own `buildPastePayload`, imported
 * (decision 7), so this checks that the pinned submodule reproduces the vectors, and that the
 * correlator passes them through unchanged.
 */

import { describe, expect, it } from 'vitest';
import { PasteCorrelator } from '../../src/recorder/events/paste-correlator';
import { buildPastePayload, MAX_INLINE_BYTES } from '../../src/vscode-recorder/index';
import vectors from './fixtures/paste-payload.json';

interface Case {
  note: string;
  input: string;
  expected: Record<string, unknown>;
}

const cases = vectors as unknown as Case[];
const encoder = new TextEncoder();

describe('conformance: paste-payload.json', () => {
  it('has cases', () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  it.each(cases)('$note', ({ input, expected }) => {
    expect(buildPastePayload(input)).toEqual(expected);
  });

  it.each(
    cases.filter((c) => encoder.encode(c.input).length <= MAX_INLINE_BYTES && c.input.length >= 30),
  )('the correlator records "$note" with exactly these fields', ({ input, expected }) => {
    const at = { line: 0, character: 0 };
    const decision = new PasteCorrelator(() => 0).docChanged([
      { range: { start: at, end: at }, text: input },
    ]);
    expect(decision).toEqual({ kind: 'paste', range: { start: at, end: at }, fields: expected });
  });
});
