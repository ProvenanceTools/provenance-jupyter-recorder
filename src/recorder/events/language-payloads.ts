/**
 * A notebook's language (monorepo request 9): `doc.open.language` and `doc.language`.
 *
 * The language is what Jupyter records in the notebook's metadata:
 * `metadata.language_info.name`, falling back to `metadata.kernelspec.language`, verbatim.
 * When the kernel changes, JupyterLab rewrites both from the new kernel (its info reply and its
 * spec), so the same rule gives the language the new kernel reports.
 *
 * Cell magics (`%%R`, `%%sql`) are not recorded separately: they are on the cell's first line,
 * which is already in the log as source.
 */

import type { DocLanguagePayload, DocOpenPayload } from '../../core/index';
import { docOpenPayload } from './doc-events';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** The language a notebook's metadata names, or `undefined` when it names none. */
export function notebookLanguage(metadata: unknown): string | undefined {
  if (!isObject(metadata)) return undefined;
  const info = metadata['language_info'];
  const spec = metadata['kernelspec'];
  return (
    (isObject(info) ? nonEmptyString(info['name']) : undefined) ??
    (isObject(spec) ? nonEmptyString(spec['language']) : undefined)
  );
}

/** A notebook's `doc.open`: `language` is set only when the notebook names one. */
export function notebookOpenPayload(
  path: string,
  view: string,
  language: string | undefined,
): DocOpenPayload {
  const payload = docOpenPayload(path, view);
  return language === undefined ? payload : { ...payload, language };
}

/** A notebook's language changed. `null`: the new kernel reports none. */
export function docLanguagePayload(path: string, language: string | null): DocLanguagePayload {
  return { path, language };
}
