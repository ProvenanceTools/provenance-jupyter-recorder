import { describe, expect, it } from 'vitest';
import { docOpenPayload } from '../../../src/recorder/events/doc-events';
import {
  docLanguagePayload,
  notebookLanguage,
  notebookOpenPayload,
} from '../../../src/recorder/events/language-payloads';

describe('notebookLanguage', () => {
  it('reads language_info.name, verbatim', () => {
    expect(
      notebookLanguage({ language_info: { name: 'R' }, kernelspec: { language: 'python' } }),
    ).toBe('R');
  });

  it('falls back to kernelspec.language', () => {
    expect(notebookLanguage({ kernelspec: { name: 'julia-1.10', language: 'julia' } })).toBe(
      'julia',
    );
    expect(notebookLanguage({ language_info: {}, kernelspec: { language: 'julia' } })).toBe(
      'julia',
    );
  });

  it('is undefined when the metadata names no language', () => {
    expect(notebookLanguage({})).toBeUndefined();
    expect(notebookLanguage(undefined)).toBeUndefined();
    expect(notebookLanguage({ language_info: { name: 3 }, kernelspec: null })).toBeUndefined();
    expect(notebookLanguage({ language_info: { name: '' } })).toBeUndefined();
  });
});

describe('notebookOpenPayload', () => {
  it('adds the language to doc.open', () => {
    expect(notebookOpenPayload('hw1.ipynb', '{}', 'R')).toEqual({
      ...docOpenPayload('hw1.ipynb', '{}'),
      language: 'R',
    });
  });

  it('leaves the key out, rather than null, when there is no language', () => {
    const payload = notebookOpenPayload('hw1.ipynb', '{}', undefined);
    expect(payload).toEqual(docOpenPayload('hw1.ipynb', '{}'));
    expect('language' in payload).toBe(false);
  });
});

describe('docLanguagePayload', () => {
  it('keeps an explicit null', () => {
    expect(docLanguagePayload('hw1.ipynb', null)).toEqual({ path: 'hw1.ipynb', language: null });
  });
});
