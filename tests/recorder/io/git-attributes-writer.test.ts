/**
 * Tests for src/recorder/io/git-attributes-writer.ts, with the server faked at the seam.
 */

import { describe, expect, it } from 'vitest';
import { PROVENANCE_GITATTRIBUTES_CONTENT } from '../../../src/core/index';
import { ensureProvenanceGitAttributes } from '../../../src/recorder/io/git-attributes-writer';
import type { FetchResult, GitAttributesReply } from '../../../src/recorder/io/server-client';

function fake(reply: FetchResult<GitAttributesReply>) {
  const sent: { dir: string; data: string }[] = [];
  const warnings: string[] = [];
  const server = {
    gitAttributes: async (dir: string, data: string) => {
      sent.push({ dir, data });
      return reply;
    },
  };
  const run = () => ensureProvenanceGitAttributes(server, 'data100/hw1', (m) => warnings.push(m));
  return { sent, warnings, run };
}

describe('ensureProvenanceGitAttributes', () => {
  it("sends log-core's content and reports a created file without warning", async () => {
    const { sent, warnings, run } = fake({ ok: true, value: { kind: 'created' } });
    expect(await run()).toEqual({ kind: 'created' });
    expect(sent).toEqual([{ dir: 'data100/hw1', data: PROVENANCE_GITATTRIBUTES_CONTENT }]);
    expect(warnings).toEqual([]);
  });

  it('leaves a protective file alone without warning', async () => {
    const { warnings, run } = fake({
      ok: true,
      value: { kind: 'already_present', existing: PROVENANCE_GITATTRIBUTES_CONTENT },
    });
    expect(await run()).toEqual({ kind: 'already_present', protective: true });
    expect(warnings).toEqual([]);
  });

  it('warns about a file that does not stop end-of-line translation', async () => {
    const { warnings, run } = fake({
      ok: true,
      value: { kind: 'already_present', existing: '*.slog text\n' },
    });
    expect(await run()).toEqual({ kind: 'already_present', protective: false });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('data100/hw1/.provenance/.gitattributes');
  });

  it('warns about a link, which git ignores, without judging what it points at', async () => {
    const { warnings, run } = fake({ ok: true, value: { kind: 'already_present', link: true } });
    expect(await run()).toEqual({ kind: 'already_present', protective: false });
    expect(warnings[0]).toContain('symbolic link');
  });

  it('returns a failure as a value', async () => {
    const failed = fake({ ok: true, value: { kind: 'failed', message: 'Permission denied' } });
    expect(await failed.run()).toEqual({ kind: 'failed', message: 'Permission denied' });
    const refused = fake({ ok: false, message: '.provenance is missing' });
    expect(await refused.run()).toEqual({ kind: 'failed', message: '.provenance is missing' });
  });
});
