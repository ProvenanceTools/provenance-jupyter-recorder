<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/exports/lockup-dark.png" />
  <img alt="Provenance for JupyterLab" src="brand/exports/lockup-light.png" width="440" />
</picture>

# provenance-jupyter-recorder

A JupyterLab extension that records a tamper-evident Provenance log (`.slog`) while a
student works on a notebook assignment. It is the fourth Provenance recorder, after
VS Code (in the `provenance` monorepo), JetBrains (`provenance-jetbrains-recorder`)
and Neovim (`provenance-neovim-recorder`).

Its bundles are designed to be format-compatible with the other recorders, so the same
analyzer, validation checks and heuristics can read them.

> **Status: early development, not yet usable by students.** In JupyterLab 4.4.5 and 4.5 the
> extension finds verified assignment folders, starts a session for each, and writes a
> hash-chained log with signed checkpoints. Typing in notebooks and text files is recorded one
> keystroke at a time and replays exactly, along with saves, selections, window focus and the
> installed extensions, pastes, terminals and their commands (bash), a status item and degraded mode, and external
> changes on disk. Waiting on monorepo PRs: cell runs, the notebook's language and
> `extension_hash`. Still to come: heartbeats, git, peer witnessing, chain
> recovery, the rolling seal and enrollment. Students need the analyzer changes first (monorepo
> request 1). See [Open decisions](#open-decisions) and `docs/project-status.md`.

---

## What it does

- Activates only inside a folder containing a signed `.provenance-manifest`
  (or `provenance-manifest`) whose signatures trace back to the embedded root key.
  Anywhere else it does nothing.
- Records editing activity in notebooks (`.ipynb`) and ordinary text files opened
  in JupyterLab: opens, edits, saves, pastes, focus, external changes on disk,
  terminal commands, heartbeats.
- Chains every event with SHA-256 and signs checkpoints and the final bundle with
  a per-session ed25519 key. This is the same format as the VS Code recorder, from
  the same `log-core` code.
- Keeps a signed rolling seal up to date automatically. There is **no Prepare Submission
  Bundle command**.

### What students do

Install the extension in JupyterLab, enroll once, and create the zip with Otter at the end
of their session. `.provenance/` goes into that zip through the assignment's export cell,
and they submit it to Gradescope as usual. Enrollment is needed for contributor tracking
and never blocks recording.

### What it does not record

- **Output content, kernel activity, notebook metadata.** Cell *sources* are recorded (see
  [Notebook text view](#notebook-text-view-ipynb-source-v1)). Cell runs are recorded as
  `cell.execute` (built in #93 and #94, which wait on monorepo PR #51), with a digest of their outputs
  (hashes, sizes and output types) but never the outputs themselves.
- Anything outside an activated assignment folder.
- Anything over the network. The frontend talks only to its own Jupyter server
  (recorder PRD NG2).
- Notebooks opened in VS Code, Colab, or classic Notebook 6 (out of scope for v1).

---

## How it works

```
 ┌──────────────── browser (JupyterLab frontend, TypeScript) ────────────────┐
 │  notebook/editor signals ─► text-view projection ─► SessionHost.emit()     │
 │  (cell edits, paste,          (ipynb-source-v1)       │  log-core:         │
 │   focus, save, terminal)                              │  chainEntry, sign, │
 │                                                       ▼  checkpoints       │
 │                                             append-only line buffer        │
 └───────────────────────────────────────────────┬────────────────────────────┘
                                                 │ REST (same-origin)
 ┌───────────────── Jupyter server extension (Python) ────────────────────────┐
 │  append lines to .provenance/session-<uuid>.slog (atomic, ordered)          │
 │  watch assignment folders ─► change notices on the event stream             │
 │  compute extension_hash over the installed labextension tree                │
 │  write the rolling seal into .provenance/                                   │
 └─────────────────────────────────────────────────────────────────────────────┘
```

**Rule: all format logic lives in the TypeScript frontend, via `log-core`.**
Chaining, canonicalization, signing, the text-view projection and the payload
builders all run there. The Python side only moves bytes. It never builds,
hashes or interprets log entries.

The one exception is `extension_hash`, which needs the installed file tree a
browser can't read. Its Python implementation is held to the monorepo's
conformance vectors.

---

## Relationship to the `provenance` monorepo

| Thing | Where it comes from |
|---|---|
| `log-core` (format, hash chain, keys, manifest/bundle shapes) | Git submodule of the monorepo at `vendor/provenance`, pinned to a commit and built locally by `npm run build:core` |
| Paste classifier, expected-content model, paste/external-change payload builders | Imported from the submodule's `packages/recorder/src/events` and `state/` through `src/vscode-recorder/`, like log-core; never copied **(decided)** |
| Conformance vectors | Generated by `tools/export-conformance-vectors.ts` in the monorepo; used here only for `extension_hash` |
| Analyzer, server, validation, heuristics | Unchanged except for the [monorepo changes](#required-monorepo-changes) below |

This repo never re-implements `log-core`. A format change lands in the monorepo
first; this repo then picks it up.

---

## Notebook text view (`ipynb-source-v1`)

A notebook isn't recorded as its JSON file. It is recorded as a deterministic plain-text
**view** of its cell sources, and every `doc.*` event for an `.ipynb` path refers to
that view.

**Draft definition.** It must be pinned in `log-core` with test vectors before use.

```
view(nb) = concat over cells, in notebook order, of:
             "# %% [" + cell_type + "] id=" + cell_id + "\n"
             + source
             + "\n"
```

- `cell_type` ∈ `code | markdown | raw`; `cell_id` is the nbformat ≥ 4.5 cell `id`.
- `source` is the cell source as a single string (nbformat's line array joined).
- A notebook with zero cells has the empty string as its view.
- Outputs, `execution_count`, cell and notebook metadata, and attachments are **excluded** from
  the view. Runs and their output digests are a separate event, `cell.execute`.

Edge cases (decided, monorepo request 2): notebooks older than format 4.5 have no cell ids
and are not recorded; a cell line that looks like a separator is not escaped, so the viewer
may rarely show that cell as two; and a `\r` inside a cell is kept as an ordinary character,
so staff distribute notebooks with `\n` line endings.

Example:

```text
# %% [code] id=a1b2c3
import numpy as np
x = np.arange(10)
# %% [markdown] id=d4e5f6
## Question 2
```

### Mapping onto existing events

| Notebook activity | Event | Notes |
|---|---|---|
| Notebook opened | `doc.open` | `content` = view, `sha256` = sha256(view), **`view: "ipynb-source-v1"`** |
| Typing in a cell | `doc.change` | The cell's offset-based source delta is translated to a line/char `Range` in the view |
| Paste into a cell | `paste`, or `doc.change` with `source` `paste_confirmed` or `paste_likely` | Three signals, one event per paste. Under 30 characters it is recorded as typing, as in VS Code |
| Add, delete or move cell | `doc.change` | Shown as text insert/delete of the cell block; `internal-move` already covers moves |
| Change cell type | `doc.change` | Rewrites the separator line |
| Save | `doc.save` | `sha256` = sha256(view of the saved notebook), computed from the saved file |
| Run a cell | `cell.execute` | When the run ends: status, the source's sha256 and a digest of each output, never output content. New event (request 6) |
| Clear outputs | `cell.outputs_clear` | One per clear command. New event (request 6) |
| Switch kernel language | `doc.language` | `doc.open` also carries the language. New event (request 9) |
| File changed on disk | `fs.external_change` | The server reports which files changed; the frontend reads the bytes, computes the view and compares it with the expected content. For a file open in a tab, recorded when the tab takes the disk version (Revert, Overwrite or close); see request 15 |
| Output-only change on disk | *nothing* | The view didn't change |

Apart from the cell-run and language events (requests 6 and 9), there are **no new event
types.** Ordinary text files (`.py`, `.csv`, …) opened in JupyterLab's text editor are recorded
exactly as VS Code records them.

---

## On-disk layout (identical to the other recorders)

```
<assignment-root>/
├── .provenance-manifest            # signed by course staff; activates recording
├── hw1.ipynb
└── .provenance/
    ├── session-<uuid>.slog         # ndjson, hash-chained, append-only
    ├── session-<uuid>.slog.meta    # encrypted session private key, checkpoints
    ├── manifest-<session>.json     # rolling seal (git-submitted assignments)
    └── manifest-<session>.sig
```

Otter's zip, not this extension, is the submission. It contains `.provenance/` plus
the in-scope submission files at their assignment-relative paths.

---

## Repository layout

The VS Code recorder (`packages/recorder`) is the main reference for what goes in each
folder. The layout also follows the sibling repos: the same `recorder/` folders as `provnvim` and `provjet`,
a `tests/` tree mirroring the source, `docs/design.md`, and gates that use the real
analyzer. The Python side uses the gateway's conventions (subpackages, `ports.py`,
`py.typed`, hatchling, ruff, mypy, pytest). It sits at the repo root rather than under
`src/` because `src/` holds the frontend, as JupyterLab extensions normally do.

There is no format port. `src/core/` is only the single import site for `log-core`.

```
provenance-jupyter-recorder/
├── README.md  CLAUDE.md  LICENSE  NOTICE  THIRD-PARTY-NOTICES.txt  Makefile
├── package.json  tsconfig.json  pyproject.toml  install.json
├── brand/                      # logo masters and README exports
├── deploy/jupyterhub/          # hub deployment guide
├── docs/                       # design, manual checks, student guide, releasing, plans
├── jupyter-config/             # auto-enables the server extension
├── scripts/                    # analyzer verification, e2e, browser keystroke check
├── vendor/provenance/          # monorepo submodule: log-core and the VS Code recorder
│
├── src/                        # FRONTEND (TypeScript)
│   ├── index.ts                # plugin entry
│   ├── core/                   # single import site for log-core
│   ├── vscode-recorder/        # single import site for the VS Code recorder's helpers
│   ├── notebook/               # text view, offset map, cell deltas
│   └── recorder/
│       ├── activation/         # manifest discovery + verification, status
│       ├── commands/           # extension hash
│       ├── events/             # pure payload builders, paste signals, heartbeat
│       ├── failure/            # disk-full and degraded mode
│       ├── identity/           # secret store, session identity
│       ├── io/                 # session/meta/rolling-seal writers via the server
│       ├── perf/               # opt-in keystroke timing for the browser check
│       ├── session/            # host, registry, checkpoints, policy, tab ownership
│       ├── startup/            # chain recovery, slog ownership
│       ├── watch/              # external changes, peer witnessing
│       └── wiring/             # JupyterLab signals to events
│
├── provjup/                    # SERVER EXTENSION (Python); moves bytes only
│   ├── api/                    # REST handlers
│   ├── fs/                     # path confinement, append, atomic write, walk
│   ├── watch/                  # on-disk change detection
│   ├── git/                    # raw git facts
│   ├── extension/              # extension_hash, installed extensions
│   ├── identity/               # secret storage
│   ├── config.py  ports.py
│   └── py.typed
│
└── tests/
    ├── conformance/            # vectors from the monorepo (make vectors)
    ├── gates/                  # real bundle through the real analyzer
    ├── core/  notebook/  recorder/  vscode-recorder/   # mirrors src/
    ├── perf/                   # npm run bench
    ├── support/                # fakes and fixtures shared by tests
    └── server/                 # mirrors provjup/
```

---

## Security model

Same as the other recorders (monorepo `docs/key-management.md`):

| Key | Here |
|---|---|
| Root public key | Embedded in the frontend bundle at build time |
| Session keypair | Generated in the browser per session; private key kept in memory, persisted only encrypted (manifest-derived key) in `.slog.meta` |
| Student master secret | `0600` file in the Jupyter data directory. At rest it never leaves the student's home directory, because a hub has no OS keychain. Held in browser memory only while deriving the student key. |
| `extension_hash` | Computed server-side over the installed labextension tree; staff add it to the analyzer allowlist |

Not tamper-proof (recorder PRD §6): casual and moderate tampering is detected, and a
full forgery costs more than doing the assignment. On a hub, the plugin should be
installed in the image by staff and locked with `jupyter labextension lock`.

---

## Required monorepo changes

These land in `ProvenanceTools/provenance` first. None have merged yet; most are in review as
monorepo PRs, listed with each item. All format items need explicit approval. The full requests, with their decisions and status, are in
`docs/monorepo-owner-requests.md`; they also cover a shared package for the recorders'
helpers and a possible Windows bug in VS Code's `extension_hash`.

1. `log-core`: `HostInfo.editor` gains `'jupyterlab'`. *(approved; PR #44)*
2. `log-core`: optional `view` field on `DocOpenPayload`; `ipynb-source-v1` projection
   function plus test vectors. *(PR #45)*
3. *Dropped 2026-12-04:* no view sha256 in the signed manifest. Check 8 computes the view hash
   from the submitted bytes at ingest (request 1).
4. `analysis-core`: check 8 compares view hashes for `view`-tagged paths.
   **Deploy before any Jupyter recorder ships**, or old analyzers will report false
   "edited outside the recording" mismatches. *(PRs #46 and #47)*
5. *Declined 2026-12-03:* no analyzer change for `nbgitpuller`; the recorder meets the
   owner's conditions instead (request 13, tasks 6.4 and 8.2).
6. `analyzer`: show replayed notebooks with JupyterLab's own notebook components, embedded in
   the replay view the way Monaco is *(decided; new analyzer dependencies need approval)*.
   `log-core` also gains a parser from the view back to cells, shared with the recorder.
7. `/architecture`: ecosystem and roadmap diagrams, plus node details. *(the owner asked
   `provjup` to send it as a PR)*
8. `known-good-extension-hashes.json`: add each release's hash, through `provjup`'s release
   step, with conformance vectors pinning byte-order sorting *(agreed; PR #48)*.
9. *Declined 2026-12-27:* honeypot detection. The project leaders declined it because another
   extension already does it.
10. *Declined with 9:* staff-only storage of honeypot answers.
11. `docs/key-management.md`: allow the home-directory secret rule for hub-hosted recorders.
    *(approved; PR #49)*
12. `log-core`: a `cell.execute` event for cell runs, with an output digest, and
    `cell.outputs_clear` *(PR #51; built here in #93 and #94)*. The analyzer shows run markers
    and output changes in the notebook viewer.
13. `log-core`: the notebook's language in `doc.open`, plus `doc.language` when it changes
    *(PR #52; built here in #95)*. The viewer highlights each code cell in its language.

PRs #51 and #52 conflict with each other in the monorepo (in `tools/export-conformance-vectors.ts`,
`docs/prd.md` and two analyzer files, not in `log-core`). Both are ours: #52 merges first, and we
rebase #51, which also waits on the owner confirming its `capped.inputs` vector is final. The helper paths `provjup` imports are pinned by PR #56 (request 7).

---

## Development

Requires Node 22 or later, and Python 3.11 or later with `pip`.

```sh
git clone --recurse-submodules https://github.com/ProvenanceTools/provenance-jupyter-recorder
cd provenance-jupyter-recorder
npm install              # also builds vendor/provenance/packages/log-core
npm test                 # Vitest: unit, conformance and gate tests
npm run typecheck
npm run lint             # ESLint and Prettier
npm run bench            # keystroke path p99 against the 1 ms budget (reports, never fails)
pip install -e .         # builds the labextension and installs both extensions
pip install --group dev  # pytest, ruff, mypy
jupyter labextension develop . --overwrite   # serve rebuilt frontends without reinstalling (see below)
jupyter lab
```

In JupyterLab, the browser console reports which assignment folders are being recorded.
After changing the frontend, run `npm run build` and reload the page. Python checks:
`pytest`, `ruff check provjup tests/server` and `mypy`.

To check that the logs reach an Otter submission zip, or to demo it, see
[`docs/demo-otter.md`](docs/demo-otter.md) and `scripts/otter-export-check.mjs`.

Before a release, check the keystroke budget in a real JupyterLab: `npm run build`, then
`node scripts/browser-keystroke-check.mjs --large` with `JUPYTER` set to the environment's
`jupyter`. It types real keystrokes in headless Chrome, fails if any handler's p99 is over
1 ms, and checks the log holds one `doc.change` per keystroke. Chrome reports times in 0.1 ms
steps on JupyterLab's pages, which is fine for a 1 ms budget.

On Windows with Jupyter Server 2.16.0 (Data 101's version), the server refuses to serve the
symlink `labextension develop` creates (HTTP 403), and the extension does not load. Skip
`develop` there: `pip install -e .` installs a copy, so rerun it after rebuilding. Jupyter
Server 2.21.1 serves the symlink.

### Which JupyterLab we build against: 4.4.5

`provjup` is built against **JupyterLab 4.4.5**, the oldest version a target course runs (Data
101 and 102; Data 100 runs 4.5.0). JupyterLab's own guidance is to build an extension against the
oldest version it supports, and newer 4.x versions load it unchanged.

**Why it matters.** When `jupyter labextension build` packages the extension, it records the
version of each shared JupyterLab package it was built with as the minimum the extension needs.
Built with newer packages, the extension asked for 4.5 or later, and on 4.4.5 the browser console
showed "Unsatisfied version" warnings. It still recorded, but only because JupyterLab fell back to
its own copies. TypeScript also checked our code against the newer packages, so a JupyterLab API
added after 4.4 would have compiled and tested cleanly, then failed for Data 101 and 102 students.

**How it is pinned** (`package.json`):

- The `@jupyterlab` packages we import, and `@jupyterlab/builder`, are pinned to the exact
  versions JupyterLab 4.4.5 ships (most are 4.4.5; `apputils` is 4.5.5, `coreutils` 6.4.5 and
  `services` 7.4.5). Exact, not `~`: a later 4.4 patch would raise the minimum above 4.4.5.
- `overrides` pins every other `@jupyterlab` package they pull in, such as `nbformat` and
  `codeeditor`. Without it npm resolves those to the newest 4.x. The versions come from the
  `resolutions` list in JupyterLab 4.4.5's `share/jupyter/lab/static/package.json`.
- Lumino is not pinned: JupyterLab accepts any Lumino 2.x.
- **Build with exactly JupyterLab 4.4.5.** The minimum the built extension declares comes from the
  JupyterLab that runs `jupyter labextension build`, not from `node_modules`: built in 4.5.0 it asked
  for `^4.5.0`. That JupyterLab also refuses an older builder ("Extensions require a devDependency
  on @jupyterlab/builder@^4.4.10", from 4.4.10). So the `jupyter` that `npm run build` uses must be
  4.4.5, and `pyproject.toml` pins it for `pip install .` builds. The `node_modules` pins above keep
  typecheck honest. To try the extension on a newer JupyterLab, build in a 4.4.5 environment, then
  `pip install -e .` in the other one: installing copies the built files. Students are not
  affected: they install a wheel with the extension already built.

**Rules:**

- Do not upgrade an `@jupyterlab` package on its own. To move the minimum, for example when every
  course runs 4.5, re-pin all of them and the `overrides` from that version's `resolutions`, then
  rerun the browser and Otter checks on it.
- To check the build, look in `provjup/labextension/static/` for the versions it declares: `[1,4,4,5]`
  (`^4.4.5`), `[1,6,4,5]` and `[1,7,4,5]`. Nothing newer should appear.
- "Unsatisfied version" warnings can come from other extensions in the same JupyterLab. For
  example, `@jupyter-widgets/jupyterlab-manager`, installed with Otter, is built against 4.6.2 and
  warns on 4.4.5 and 4.5.0. Those are not `provjup`'s.

Each npm command also has a `make` target (`make test`, `make lint` and so on).
`make vectors` regenerates the conformance fixtures from a monorepo checkout set in
`PROVENANCE_REPO`.

On Windows, run tests with `npm test`, not `npx vitest`: `scripts/vitest.mjs` works around a
drive-letter case problem that otherwise fails every suite.

---

## Open decisions

1. **Outputs and execution (decided):** record each cell run as `cell.execute`, with a digest of
   its outputs and never their content. Approved by the monorepo owner (request 6); in review as
   monorepo PR #51, built here in #93 and #94.
2. **Deployment target (decided):** DataHub first, piloted on Data 100, then Data 101 and Data 102; local Jupyter is a v1 demo.
3. **Student secret storage (decided):** a `0600` file in the home directory, outside every
   assignment folder. This replaces key-management §4.4's "never leaves the student's
   machine" for this recorder.
4. **Submission path (decided):** `.provenance/` inside Otter's zip, submitted to Gradescope.
5. **VS Code notebooks:** whether to fix the monorepo recorder's notebook gap using
   the same text view.
6. **Real-time collaboration (decided):** must be off for v1; the recorder refuses to record while it is
   on. Group work is a separate project later.
7. **Shared helpers (decided):** import the VS Code recorder's pure modules from the submodule,
   like log-core. Monorepo request 7 asks for a proper shared package later.
8. **`log-core` delivery (decided):** a git submodule of the monorepo at `vendor/provenance`.
9. **Honeypot matching (declined 2026-12-27):** the project leaders declined it, because another
   extension already does honeypot detection. Nothing about honeypots is built.

Decisions 10 to 19 are recorded in `docs/plans/2026-10-30-plan.md`. Only 5 above is still open.
Decision 18, the same assignment in several browser tabs, was decided on 2026-12-31: one tab owns
the session and the others forward their events to it (A′); see "Several tabs" in
`docs/team-tasks.md`.
