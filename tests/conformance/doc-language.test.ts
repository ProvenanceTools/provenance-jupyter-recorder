/**
 * Conformance: `doc-language.json` (monorepo request 9). A failure means the code is wrong,
 * never the vector. Each case is built by provjup's own payload builders, and must match the
 * pinned canonical bytes and chain hash.
 */

import { describe, expect, it } from 'vitest';
import { canonicalize, chainEntry } from '../../src/core/index';
import type { Envelope } from '../../src/core/index';
import {
  docLanguagePayload,
  notebookOpenPayload,
} from '../../src/recorder/events/language-payloads';
import vectorsJson from './fixtures/doc-language.json';

interface Case {
  name: string;
  canonical_json: string;
  envelope: Envelope;
  prev_hash: string;
  hash: string;
}

const cases = (vectorsJson as unknown as { cases: Case[] }).cases;

const built: Record<string, unknown> = {
  open_with_language: notebookOpenPayload('hw1.ipynb', '{}', 'R'),
  open_without_language: notebookOpenPayload('hw1.ipynb', '{}', undefined),
  switch_to_language: docLanguagePayload('hw1.ipynb', 'julia'),
  switch_to_unknown: docLanguagePayload('hw1.ipynb', null),
};

describe('conformance: doc-language.json', () => {
  it('builds every case', () => {
    expect(cases.map((c) => c.name).sort()).toEqual(Object.keys(built).sort());
  });

  it.each(cases)('$name', (v) => {
    const payload = built[v.name];
    expect(canonicalize(payload)).toBe(v.canonical_json);
    const entry = chainEntry(v.prev_hash, { ...v.envelope, data: payload } as Envelope);
    expect(entry.hash).toBe(v.hash);
  });
});
