import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseEntries, sha256Hex, validateChain } from '../../../src/core/index';
import { saveChecks } from '../../support/replay';

/**
 * Bundles recorded in live JupyterLab 4.4.5: hw.py open in a tab, edited, changed on disk, then
 * saved, answering the "File Changed" dialog with Revert or Overwrite, then edited and saved once
 * more. Each folder holds what the analyzer's git path selects from the assignment: the rolling
 * seal, the log and its meta, and the submitted file.
 */
const FIXTURES = join(__dirname, 'fixtures');

function loadFixture(name: string) {
  const dir = join(FIXTURES, name);
  const file = (suffix: string): string => {
    const found = readdirSync(dir).find((f) => f.endsWith(suffix));
    if (found === undefined) throw new Error(`${name} has no *${suffix}`);
    return readFileSync(join(dir, found), 'utf8');
  };
  const slog = file('.slog');
  const parsed = parseEntries(slog);
  if (!parsed.ok) throw new Error(`${name}: unparseable log`);
  return {
    slog,
    meta: file('.slog.meta'),
    seal: JSON.parse(file('.json')) as {
      sessions: { slog_sha256: string; meta_sha256: string }[];
      submission_files: { path: string; sha256: string }[];
    },
    submitted: readFileSync(join(dir, 'hw.py'), 'utf8'),
    entries: parsed.value,
  };
}

const kinds = (entries: readonly { kind: string }[]): string[] => entries.map((e) => e.kind);

describe.each([
  {
    name: 'open-tab-revert',
    sequence: ['doc.open', 'doc.change', 'fs.external_change', 'doc.change', 'doc.save'],
  },
  {
    name: 'open-tab-overwrite',
    sequence: [
      'doc.open',
      'doc.change',
      'fs.external_change',
      'doc.open',
      'doc.save',
      'doc.change',
      'doc.save',
    ],
  },
])('$name bundle', ({ name, sequence }) => {
  const bundle = loadFixture(name);

  it('is an intact chain whose bytes the seal commits to', () => {
    expect(validateChain(bundle.entries).ok).toBe(true);
    expect(bundle.seal.sessions[0]?.slog_sha256).toBe(sha256Hex(bundle.slog));
    expect(bundle.seal.sessions[0]?.meta_sha256).toBe(sha256Hex(bundle.meta));
    expect(bundle.seal.submission_files).toEqual([
      expect.objectContaining({ path: 'hw.py', sha256: sha256Hex(bundle.submitted) }),
    ]);
  });

  it('records the option B sequence for the tab', () => {
    expect(kinds(bundle.entries)).toEqual(['session.start', 'ext.snapshot', ...sequence]);
  });

  it('replays to every saved hash, ending at the submitted file', () => {
    const checks = saveChecks(bundle.entries, 'hw.py', sha256Hex);
    expect(checks.length).toBeGreaterThan(0);
    expect(checks.every(Boolean)).toBe(true);
    const saves = bundle.entries.filter((e) => e.kind === 'doc.save');
    expect((saves.at(-1)?.data as { sha256: string }).sha256).toBe(sha256Hex(bundle.submitted));
  });
});

describe('the recorded external change', () => {
  it('on Revert goes from the tab text to the disk text the tab now shows', () => {
    const { entries } = loadFixture('open-tab-revert');
    const i = entries.findIndex((e) => e.kind === 'fs.external_change');
    const change = entries[i]?.data as { old_hash: string; new_hash: string; new_content: string };
    const tabBefore = 'a = 1\nb = 2\n';
    expect(change.old_hash).toBe(sha256Hex(tabBefore));
    expect(change.new_hash).toBe(sha256Hex(change.new_content));
    expect(change.new_content).toBe('a = 1\n# changed on disk\n');
  });

  it('on Overwrite is followed by a doc.open of the tab text that the save then writes', () => {
    const { entries } = loadFixture('open-tab-overwrite');
    const i = entries.findIndex((e) => e.kind === 'fs.external_change');
    const change = entries[i]?.data as { old_hash: string; new_content: string };
    const reopen = entries[i + 1]?.data as { sha256: string; content: string };
    const save = entries[i + 2]?.data as { sha256: string };
    expect(change.new_content).toBe('a = 1\n# changed on disk\n');
    expect(reopen.content).toBe('a = 1\nb = 2\n');
    expect(change.old_hash).toBe(reopen.sha256);
    expect(save.sha256).toBe(reopen.sha256);
  });
});
