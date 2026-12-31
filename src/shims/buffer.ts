/**
 * The part of Node's `Buffer` that the imported VS Code recorder helpers use, for the browser.
 *
 * `paste-payload.ts` and `external-change-content.ts` measure text with
 * `Buffer.byteLength(text, 'utf8')`, and JupyterLab's webpack provides no `Buffer`. Those files
 * are imported from the submodule, never copied (decision 7), so `webpack.config.cjs` hands this
 * module to them in place of the free name `Buffer`, inside provjup's own bundle only: nothing is
 * added to the page's globals. Delete it once the monorepo measures with `TextEncoder`.
 *
 * `TextEncoder` gives the same count as Node for every string, lone surrogates included: both
 * encode one as U+FFFD, three bytes.
 */

const encoder = new TextEncoder();

export const Buffer = {
  byteLength(text: string, encoding: 'utf8'): number {
    if (encoding !== 'utf8')
      throw new Error(`provjup's Buffer shim supports utf8 only, not ${encoding}`);
    return encoder.encode(text).length;
  },
};
