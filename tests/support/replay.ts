/**
 * Test-only copy of analysis-core's `applyDocChange` and `positionToOffset`
 * (vendor/provenance/packages/analysis-core/src/index/reconstruct-file.ts, at fe3a290).
 * Copied because analysis-core is not built here. If replay semantics change upstream,
 * update this copy; it exists only to prove our deltas replay the way the analyzer does.
 */

import type { DocChangeDelta } from '../../src/core/index';

function positionToOffset(content: string, line: number, character: number): number {
  const lines = content.split('\n');
  let offset = 0;
  for (let l = 0; l < line && l < lines.length; l++) {
    offset += (lines[l]?.length ?? 0) + 1;
  }
  const targetLine = lines[line] ?? '';
  offset += Math.min(character, targetLine.length);
  return Math.min(offset, content.length);
}

export function applyDeltas(content: string, deltas: readonly DocChangeDelta[]): string {
  let result = content;
  for (const delta of deltas) {
    const start = positionToOffset(result, delta.range.start.line, delta.range.start.character);
    const end = positionToOffset(result, delta.range.end.line, delta.range.end.character);
    result = result.slice(0, start) + delta.text + result.slice(end);
  }
  return result;
}

/**
 * Replays one path's doc.* and fs.external_change entries as the analyzer reconstructs a file,
 * and reports, for each doc.save, whether its hash matches the reconstructed content. A doc.open
 * or an external change replaces the content; a delete empties it.
 */
export function saveChecks(
  entries: readonly { kind: string; data: unknown }[],
  path: string,
  hash: (text: string) => string,
): boolean[] {
  let content = '';
  const checks: boolean[] = [];
  for (const { kind, data } of entries) {
    const d = data as {
      path?: string;
      content?: string;
      new_content?: string;
      sha256?: string;
      deltas?: DocChangeDelta[];
    };
    if (d.path !== path) continue;
    if (kind === 'doc.open') content = d.content ?? '';
    else if (kind === 'doc.change') content = applyDeltas(content, d.deltas ?? []);
    else if (kind === 'fs.external_change') content = d.new_content ?? '';
    else if (kind === 'doc.save') checks.push(hash(content) === d.sha256);
  }
  return checks;
}
