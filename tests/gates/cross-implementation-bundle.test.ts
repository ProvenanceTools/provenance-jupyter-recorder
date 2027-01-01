/**
 * Gate: cross-implementation-bundle. Bundles recorded in live JupyterLab 4.4.5 (#104: the
 * "File Changed" dialog answered Revert or Overwrite) go through the real analyzer, the way the
 * server ingests a Gradescope export. Only the analyzer reading what provjup wrote proves the two
 * agree; provjup's own checks in open-tab-fixtures.test.ts can't.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyzeTree, checkStatuses, failingChecks } from '../support/analyzer';

const FIXTURES = join(__dirname, '..', 'recorder', 'watch', 'fixtures');

/** The fixture folder as an assignment tree: the submitted file at the root, the rest in .provenance/. */
function submissionTree(name: string): Map<string, Uint8Array> {
  const dir = join(FIXTURES, name);
  const files = new Map<string, Uint8Array>();
  for (const f of readdirSync(dir)) {
    const bytes = new Uint8Array(readFileSync(join(dir, f)));
    files.set(f === 'hw.py' ? f : `.provenance/${f}`, bytes);
  }
  return files;
}

describe.each(['open-tab-revert', 'open-tab-overwrite'])('%s through the analyzer', (name) => {
  it('loads as one rolling-sealed session with no seal defects', async () => {
    const { bundle } = await analyzeTree(submissionTree(name));
    expect(bundle.sessions).toHaveLength(1);
    expect(bundle.manifest.format_version).toBe('1.2');
    expect(bundle.rollingSeal?.seals).toHaveLength(1);
    expect(bundle.rollingSeal?.defects).toEqual([]);
  });

  it('passes every check that applies', async () => {
    const { report } = await analyzeTree(submissionTree(name));
    expect(failingChecks(report)).toEqual([]);
    expect(checkStatuses(report)).toEqual({
      manifest_sig: 'pass',
      // The dev course configures no root key, so the session key can't be bound to it.
      session_binding: 'skipped',
      chain_integrity: 'pass',
      seq_gaps: 'pass',
      monotonic_t: 'pass',
      monotonic_wall: 'pass',
      doc_save_hashes: 'pass',
      submitted_code_match: 'pass',
    });
  });

  it('fails when the submitted file differs from what the seal and the log say', async () => {
    const tree = submissionTree(name);
    tree.set('hw.py', new TextEncoder().encode('# edited after the seal\n'));
    const { report } = await analyzeTree(tree);
    expect(checkStatuses(report).submitted_code_match).toBe('fail');
  });
});
