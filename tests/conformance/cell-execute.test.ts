/**
 * Conformance: `cell-execute.json` (monorepo request 6). A failure means the code is wrong,
 * never the vector.
 *
 * The digests are log-core's, so their cases prove the pinned submodule reproduces them. The
 * events go through provjup's own payload builders, so they prove the recorder emits exactly
 * the pinned bytes. The vectors keep only the hash of each event's source; the sources and the
 * capped case's 40 outputs are rebuilt here from the exporter (`buildCellExecuteVectors`).
 */

import { describe, expect, it } from 'vitest';
import {
  CELL_EXECUTE_MAX_OUTPUTS,
  canonicalize,
  cellOutputDigests,
  chainEntry,
  sha256Hex,
} from '../../src/core/index';
import type { Envelope } from '../../src/core/index';
import {
  cellExecutePayload,
  cellOutputsClearPayload,
  type FinishedRun,
} from '../../src/recorder/events/cell-execute-payloads';
import vectorsJson from './fixtures/cell-execute.json';

interface DigestCase {
  name: string;
  output: unknown;
  digest?: unknown;
  error?: string;
}

interface EventCase {
  name: string;
  data: Record<string, unknown>;
  canonical_json: string;
  envelope: Envelope;
  prev_hash: string;
  hash: string;
}

interface Vectors {
  max_outputs: number;
  digests: DigestCase[];
  capped: { outputs: unknown[]; output_count: number };
  source_sha256: { source: string; sha256: string }[];
  events: EventCase[];
}

const vectors = vectorsJson as unknown as Vectors;

const event = (name: string): EventCase => {
  const found = vectors.events.find((e) => e.name === name);
  if (found === undefined) throw new Error(`no event vector ${name}`);
  return found;
};

/** The payload must canonicalize to the vector, and chain to its hash in the vector's envelope. */
const expectMatches = (vector: EventCase, payload: unknown): void => {
  expect(canonicalize(payload)).toBe(vector.canonical_json);
  const entry = chainEntry(vector.prev_hash, { ...vector.envelope, data: payload } as Envelope);
  expect(entry.hash).toBe(vector.hash);
};

describe('conformance: cell-execute.json', () => {
  it('pins the same output cap', () => {
    expect(vectors.max_outputs).toBe(CELL_EXECUTE_MAX_OUTPUTS);
  });

  it.each(vectors.digests)('digest: $name', (v) => {
    const result = cellOutputDigests([v.output]);
    if (v.error !== undefined) {
      expect(result).toEqual({ ok: false, error: v.error });
    } else {
      expect(result).toEqual({ ok: true, value: { outputs: [v.digest], output_count: 1 } });
    }
  });

  it('caps 40 outputs at the first 32 digests, with output_count 40', () => {
    const forty = Array.from({ length: 40 }, (_, i) => ({
      output_type: 'stream',
      name: 'stdout',
      text: `${i}\n`,
    }));
    expect(cellOutputDigests(forty)).toEqual({
      ok: true,
      value: { outputs: vectors.capped.outputs, output_count: vectors.capped.output_count },
    });
  });

  it.each(vectors.source_sha256)('source_sha256 of $source', ({ source, sha256 }) => {
    expect(sha256Hex(source)).toBe(sha256);
  });

  const base = { path: 'hw1.ipynb' } as const;

  it('execute_error: a run that raised', () => {
    const run: FinishedRun = {
      ...base,
      cellId: 'a1b2c3',
      source: '1 / 0',
      startedT: 1200,
      end: { kind: 'executed', success: false, errorName: 'ZeroDivisionError' },
      executionCount: 3,
      outputs: [
        {
          output_type: 'error',
          ename: 'ZeroDivisionError',
          evalue: 'division by zero',
          traceback: ['Traceback', 'ZeroDivisionError: division by zero'],
        },
      ],
    };
    const payload = cellExecutePayload(run);
    expect(payload.ok).toBe(true);
    if (payload.ok) expectMatches(event('execute_error'), payload.value);
  });

  it('execute_aborted: interrupted, no count, no outputs', () => {
    const run: FinishedRun = {
      ...base,
      cellId: 'd4e5f6',
      source: 'while True: pass',
      startedT: 200,
      end: { kind: 'abandoned' },
      executionCount: null,
      outputs: [],
    };
    const payload = cellExecutePayload(run);
    expect(payload.ok).toBe(true);
    if (payload.ok) expectMatches(event('execute_aborted'), payload.value);
  });

  it('outputs_clear: Clear All Outputs over two cells', () => {
    expectMatches(
      event('outputs_clear'),
      cellOutputsClearPayload('hw1.ipynb', ['a1b2c3', 'd4e5f6']),
    );
  });
});
