/**
 * Test-only: runs a submission folder through the real analyzer (analysis-core), the way the
 * server ingests a Gradescope export: `discoverRepoScopes` finds the `.provenance/` scope, its
 * entries are zipped, then `loadBundle` and `runValidation` read the zip.
 *
 * analysis-core is a dev dependency for these gates only. Nothing under src/ may import it.
 */

import { loadBundle, runValidation } from '@provenance/analysis-core';
import { discoverRepoScopes } from '@provenance/analysis-core/scopes/discover-scopes.js';
import { zipBundleEntries } from '@provenance/analysis-core/scopes/select-entries.js';

type Loaded = Extract<Awaited<ReturnType<typeof loadBundle>>, { ok: true }>;

export type Analyzed = {
  bundle: Loaded['value'];
  report: Awaited<ReturnType<typeof runValidation>>;
};

/** A fixed ingest time, so a run never depends on the wall clock. */
const INGESTED_AT = '2027-01-01T00:00:00.000Z';

/**
 * Analyze one submission tree, given as tree-relative path → bytes. Throws with the analyzer's
 * own reason when the tree isn't exactly one sealed scope or doesn't load.
 */
export async function analyzeTree(files: Map<string, Uint8Array>): Promise<Analyzed> {
  const discovered = discoverRepoScopes(files);
  if (!discovered.ok) throw new Error(`discoverRepoScopes: ${discovered.reason}`);
  if (discovered.unusable.length > 0) {
    throw new Error(`discoverRepoScopes: unusable ${JSON.stringify(discovered.unusable)}`);
  }
  if (discovered.scopes.length !== 1) {
    throw new Error(`discoverRepoScopes: ${discovered.scopes.length} scopes, expected 1`);
  }
  const zip = await zipBundleEntries(discovered.scopes[0]!.entries);
  const loaded = await loadBundle(zip, 'submission.zip', () => INGESTED_AT);
  if (!loaded.ok) throw new Error(`loadBundle: ${JSON.stringify(loaded.error)}`);
  return { bundle: loaded.value, report: await runValidation(loaded.value) };
}

/** Each check's status, keyed by id, for one readable assertion. */
export function checkStatuses(report: Analyzed['report']): Record<string, string> {
  return Object.fromEntries(report.checks.map((c) => [c.id, c.status]));
}

/** The checks that neither passed nor were skipped, with their detail, for failure messages. */
export function failingChecks(report: Analyzed['report']): string[] {
  return report.checks
    .filter((c) => c.status !== 'pass' && c.status !== 'skipped')
    .map((c) => `${c.id}=${c.status}${c.detail ? ` (${c.detail})` : ''}`);
}
