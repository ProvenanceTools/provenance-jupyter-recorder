# Demo: provenance logs in an Otter submission

Shows a student's work being recorded in JupyterLab and the logs going into the zip that Otter's
export cell makes. No analyzer is needed. The analyzer is a separate demo, and cannot read these
zips until the rolling seal exists (task 7.4).

## Set up once

You need Python 3.11 or later, Node 22 or later, and this repo built (`npm install`,
`npm run build`). In a fresh virtual environment:

```sh
pip install "jupyterlab==4.5.0" "otter-grader==6.1.3" ipykernel   # Data 100's versions
pip install -e .                                                  # provjup, from this repo
```

On Windows, skip `jupyter labextension develop`; see the README's "Development" section.

## Run it live

1. Write the sample assignment: `node scripts/otter-export-check.mjs --setup-only otter-demo`.
   It makes `otter-demo/hw1/` with `homework.ipynb` and a `.provenance-manifest` signed by the
   monorepo's dev root, which the dev build trusts.
2. Start JupyterLab on it: `jupyter lab --ServerApp.root_dir=otter-demo`, and open
   `hw1/homework.ipynb`. The browser console shows `provjup:plugin: recording 1 assignment(s)`.
3. Type an answer into the empty Q1 cell. Each keystroke is recorded.
4. **Save** (Ctrl+S). Otter zips the notebook as it is on disk, and the recorder does not yet
   save on every cell run (task 7.5).
5. Run the setup cell, then the export cell. Otter writes `homework_<time>.zip` in `hw1/` and
   shows a download link.
6. Open the zip: next to `homework.ipynb` it holds `.provenance/session-<id>.slog` (the
   hash-chained log) and `.slog.meta` (the encrypted session key and signed checkpoints).

The log in the zip has no `session.end`, because the student exported while still working. That
is expected: it ends when the page closes.

## Check it automatically

`node scripts/otter-export-check.mjs`, with `JUPYTER` set to that environment's `jupyter`,
runs the same steps in headless Chrome, then checks that the zip holds the logs, that their hash
chains validate, and that replaying them gives exactly the zipped notebook. It exits 1 on any
failure.

## What this demo does not show yet

- **A seal.** The zip has no `manifest-<session>.json` and `.sig` until the rolling seal (7.4),
  so the analyzer would skip it as unsealed.
- **Saving on every cell run** (7.5), which waits on the several-tabs decision (18).
- **Who the student is.** Enrollment is task 8.4, so sessions are not attributed.
- **Paste and changes on disk.** Pasted text is recorded as typing until 6.3, and edits made
  outside JupyterLab are not flagged until 6.4.
