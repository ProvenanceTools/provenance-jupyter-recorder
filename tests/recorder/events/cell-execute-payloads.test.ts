import { describe, expect, it } from 'vitest';
import { CELL_EXECUTE_MAX_OUTPUTS, sha256Hex } from '../../../src/core/index';
import {
  INTERRUPT_ERROR_NAME,
  cellExecutePayload,
  cellOutputsClearPayload,
  runStatus,
  type FinishedRun,
} from '../../../src/recorder/events/cell-execute-payloads';

const stream = (text: string): unknown => ({ output_type: 'stream', name: 'stdout', text });

const run = (overrides: Partial<FinishedRun> = {}): FinishedRun => ({
  path: 'hw1.ipynb',
  cellId: 'a1b2c3',
  source: 'print(1)',
  startedT: 1200,
  end: { kind: 'executed', success: true },
  executionCount: 4,
  outputs: [stream('1\n')],
  ...overrides,
});

describe('runStatus', () => {
  it('is ok for a successful run', () => {
    expect(runStatus({ kind: 'executed', success: true })).toEqual({ status: 'ok' });
  });

  it('names the exception of a failed run, and nothing else', () => {
    expect(runStatus({ kind: 'executed', success: false, errorName: 'ZeroDivisionError' })).toEqual(
      { status: 'error', error_name: 'ZeroDivisionError' },
    );
  });

  it('reads an interrupt as aborted, not as an error', () => {
    expect(
      runStatus({ kind: 'executed', success: false, errorName: INTERRUPT_ERROR_NAME }),
    ).toEqual({ status: 'aborted' });
  });

  it('reads a run the kernel skipped, which has no error name, as aborted', () => {
    expect(runStatus({ kind: 'executed', success: false })).toEqual({ status: 'aborted' });
    expect(runStatus({ kind: 'executed', success: false, errorName: '' })).toEqual({
      status: 'aborted',
    });
  });

  it('reads a run that never finished as aborted', () => {
    expect(runStatus({ kind: 'abandoned' })).toEqual({ status: 'aborted' });
  });
});

describe('cellExecutePayload', () => {
  it('records the run with a digest of each output', () => {
    const result = cellExecutePayload(run());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({
      path: 'hw1.ipynb',
      cell_id: 'a1b2c3',
      source_sha256: sha256Hex('print(1)'),
      execution_count: 4,
      started_t: 1200,
      status: 'ok',
      output_count: 1,
    });
    expect(result.value.outputs).toHaveLength(1);
    expect(result.value.outputs[0]).toMatchObject({ output_type: 'stream', mime_types: [] });
    expect(result.value).not.toHaveProperty('error_name');
  });

  it('never carries output content', () => {
    const result = cellExecutePayload(run({ outputs: [stream('student secret\n')] }));
    expect(JSON.stringify(result)).not.toContain('student secret');
  });

  it('hashes the source as UTF-8', () => {
    const result = cellExecutePayload(run({ source: 'π = 3.14' }));
    expect(result.ok && result.value.source_sha256).toBe(sha256Hex('π = 3.14'));
  });

  it('keeps a null execution count', () => {
    const result = cellExecutePayload(run({ executionCount: null, end: { kind: 'abandoned' } }));
    expect(result.ok && result.value).toMatchObject({ execution_count: null, status: 'aborted' });
  });

  it('gives an unchanged re-run the same digests', () => {
    const output = (count: number): unknown => ({
      output_type: 'execute_result',
      execution_count: count,
      data: { 'text/plain': '42' },
      metadata: {},
    });
    const first = cellExecutePayload(run({ executionCount: 1, outputs: [output(1)] }));
    const second = cellExecutePayload(run({ executionCount: 2, outputs: [output(2)] }));
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.value.outputs).toEqual(first.value.outputs);
  });

  it('caps the digests and keeps the full count', () => {
    const outputs = Array.from({ length: CELL_EXECUTE_MAX_OUTPUTS + 3 }, (_, i) => stream(`${i}`));
    const result = cellExecutePayload(run({ outputs }));
    expect(result.ok && result.value.outputs).toHaveLength(CELL_EXECUTE_MAX_OUTPUTS);
    expect(result.ok && result.value.output_count).toBe(CELL_EXECUTE_MAX_OUTPUTS + 3);
  });

  it('fails on an output that is not an nbformat output', () => {
    expect(cellExecutePayload(run({ outputs: [{ text: 'x' }] }))).toEqual({
      ok: false,
      error: 'not_an_output',
    });
  });
});

describe('cellOutputsClearPayload', () => {
  it('lists each cleared cell once, in order', () => {
    expect(cellOutputsClearPayload('hw1.ipynb', ['b', 'a', 'b'])).toEqual({
      path: 'hw1.ipynb',
      cell_ids: ['b', 'a'],
    });
  });
});
