/**
 * Writes the `.gitattributes` that stops git rewriting `.provenance/`'s bytes. Ported from the
 * VS Code recorder's `io/git-attributes-writer.ts`; why the content is `* -text` is in
 * log-core's `git-attributes.ts`, with the bytes themselves.
 *
 * The policy, as in VS Code, is what not to do:
 * - Never overwrite. The server creates the file exclusively (`provjup/seal/write.py`), so an
 *   existing one, a partner's, the course's or the student's, is left exactly as it is.
 * - Never throw, and never emit an event: this is housekeeping, not a fact about the session.
 *
 * An existing file that does not disable end-of-line translation gets a console warning, so
 * the protection never fails silently. So does one that is a symbolic link, which VS Code reads
 * through: git (2.32 and later) ignores an in-tree `.gitattributes` that is a link, so it
 * protects nothing, whatever it points at.
 */

import {
  looksLikeItDisablesEolTranslation,
  PROVENANCE_GITATTRIBUTES_CONTENT,
} from '../../core/index';
import type { SealServer } from './server-client';

export type GitAttributesOutcome =
  | { kind: 'created' }
  /** Left as it was. `protective: false` means the logs are still exposed to git's filters. */
  | { kind: 'already_present'; protective: boolean }
  /** Nothing was written or changed. Never fatal. */
  | { kind: 'failed'; message: string };

/** Create `<dir>/.provenance/.gitattributes` unless one is there. `.provenance/` must exist. */
export async function ensureProvenanceGitAttributes(
  server: Pick<SealServer, 'gitAttributes'>,
  dir: string,
  warn: (message: string) => void = (message) => console.warn(message),
): Promise<GitAttributesOutcome> {
  const reply = await server.gitAttributes(dir, PROVENANCE_GITATTRIBUTES_CONTENT);
  if (!reply.ok) return { kind: 'failed', message: reply.message };
  const outcome = reply.value;
  if (outcome.kind !== 'already_present') return outcome;

  const where = `${dir === '' ? '' : `${dir}/`}.provenance/.gitattributes`;
  if (outcome.link === true) {
    warn(
      `[provenance] ${where} is a symbolic link, which git ignores, so it does not stop git's ` +
        `end-of-line translation. Leaving it untouched. Replace it with a file containing ` +
        `"* -text", or a checkout under core.autocrlf=true can rewrite this session's log bytes.`,
    );
    return { kind: 'already_present', protective: false };
  }
  const protective =
    outcome.existing !== undefined && looksLikeItDisablesEolTranslation(outcome.existing);
  if (!protective) {
    warn(
      `[provenance] ${where} already exists and does not appear to disable git's end-of-line ` +
        `translation. Leaving it untouched. Without a "* -text" line there, a checkout under ` +
        `core.autocrlf=true or a "text=auto eol=crlf" attribute can rewrite this session's log ` +
        `bytes and make an untouched log look modified to the analyzer.`,
    );
  }
  return { kind: 'already_present', protective };
}
