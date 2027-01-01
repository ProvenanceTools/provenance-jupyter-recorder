# Open tasks for the team

Updated 2026-11-16. This is the list of work anyone on the team can pick up, with enough context
to start. For the full plan see [`plans/2026-10-30-plan.md`](plans/2026-10-30-plan.md); for where
things stand see [`project-status.md`](project-status.md).

> [!IMPORTANT]
> **Task 2, the analyzer and monorepo changes, is a separate big task and must not be missed.**
> The analyzer cannot read JupyterLab recordings correctly until it is done. In particular,
> **check 8 must be deployed before any student uses the recorder**, or the analyzer will
> report false "edited outside the recording" mismatches against real students. This work
> happens in the `provenance` monorepo, not here, and most of it needs the monorepo owner's
> approval first. See [Task 2](#task-2-analyzer-and-monorepo-changes).

> [!NOTE]
> **Group work is a separate future project,** not part of the v1 tasks. See
> [Group work](#group-work-a-separate-future-project).

> [!NOTE]
> **Several browser tabs: decided 2026-12-31 (A′).** See
> [Several tabs](#decided-the-same-assignment-open-in-several-tabs).

## Before you start

**Read first:** [`CLAUDE.md`](../CLAUDE.md) (the repo's rules), [`design.md`](design.md), and the
"Development" section of the [README](../README.md) for setup.

**Where to branch from:** `scaffold/initial`. The code stack (#5, #6, #48) is merged into it.

**Rules every task follows** (from `CLAUDE.md`; these are the ones most often missed):

- **Start from the VS Code recorder.** Each task names the matching module in the monorepo's
  `packages/recorder/src/` (also at `vendor/provenance/packages/recorder/src/`). Read it and its
  tests, keep its behavior and names, and write down any difference JupyterLab forces.
- **Import VS Code's pure helpers, never copy them.** Modules that do not import `vscode`
  come straight from the submodule through `src/vscode-recorder/`, like log-core through
  `src/core/` (decision 7). Port only the modules that use `vscode`.
- **Never change the log format here.** Every event must be one of log-core's types, emitted
  through `session.host.emit`. If you think you need a new field or event, stop and ask.
- **Record letter by letter.** No avoidable delay, and never merge separate edits into one event.
- **Students do nothing extra.** No new prompts, settings or buttons, apart from enrolling once.
- **The server only moves bytes.** Python code in `provjup/` never builds or reads log entries.
- **Keystroke handlers stay under 1 ms at p99.** No signing or hashing of large data on that path.
- **Tests:** pure functions tested directly, JupyterLab mocked at the seam, clocks injected.
  `npm test`, `npm run typecheck`, `npm run lint`, `pytest`, `ruff check provjup tests/server` and
  `mypy` must all pass.
- **No new dependencies without approval** from the project owner.
- **Commits:** conventional prefixes (`feat:`, `fix:` …), `git commit --no-gpg-sign`, one task
  per pull request, and a progress note in `docs/plans/` for anything larger than a day.

**Every task has a GitHub issue,** linked in the Issue column below. **To claim a task,** assign
yourself on its issue. Issues start unassigned. Discuss the work and link your pull request there.

## Task list

Sizes: **S** is under a day, **M** is a few days, **L** is a week or more.

| ID | Task | Size | Depends on | Blocked by | Issue |
| --- | --- | --- | --- | --- | --- |
| **2** | **Analyzer and monorepo changes: a separate big task, see below** | **L** | — | **Monorepo owner** | #10 |
| 5.1 | Route paths to sessions | S | — | — | — (done in #48) |
| 5.2 | Connect notebook edits to the recorder | M | 5.1 | — | — (done in #48) |
| 5.3 | Record plain text files | M | 5.1 | — | — (done in #48) |
| 5.4 | Refuse to record while real-time collaboration is on (decision 6) | S | 5.2 | — | #51, done in #74 |
| 5.5 | Record each code cell's language (decision 19) | S | 5.2 | Monorepo PR #52 (request 9); draft #95 | #55 |
| 6.1 | Heartbeats that survive hidden tabs | M | — | Several tabs (A′, decided) | #22 |
| 6.2 | Focus and selection events | S | 5.2, 5.3 | — | #23, done in #66 |
| 6.0 | Import VS Code recorder helpers from the submodule (decision 7) | S | — | — | #52, done in #65 and #69 |
| 6.3 | Paste detection | L | 5.2, 5.3, 6.0 | — | #24, done in #96 |
| 6.4 | External changes on disk | L | 5.2, 6.0 | — | #25, done: server side #97 and #98, browser side #100 to #104 (option B) |
| 6.5 | Check DataHub idle shutdown | S | — | DataHub server | #26; routes fixed in #73, the DataHub check is still open |
| 7.1 | `.slog.meta` and atomic writes | M | — | — | #27, done in #67 |
| 7.2 | Signed checkpoints | M | 7.1 | — | #28, done in #78 |
| 7.3 | Chain recovery after a reload | M | 7.1 | Several tabs (A′, decided) | #29 |
| 7.4 | Rolling seal and `extension_hash` | L | 7.2 | Monorepo request 3 (#48); the Python hash is in draft #91 | #30 |
| 7.5 | Save, flush and seal on every cell run | S | 5.2, 7.4 | Several tabs (A′, decided) | #31 |
| 7.6 | One session across browser tabs | M | — | Several tabs (A′, decided) | #32 |
| 7.7 | Degraded mode and status item | M | — | — | #33, done in #84 and #86 |
| 7.8 | Remove the seal-command stubs | S | — | — | #34, done in #68 |
| 8.1 | Terminal commands | M | 5.1 | — | #35, done: `terminal.open` in #85, `terminal.command` (bash) in #109 to #111 |
| 8.2 | Git events | M | 5.1 | — | #36 |
| 8.3 | Peer witnessing | M | 6.4 | — | #37 |
| 8.4 | Identity and enrollment | L | 7.1 | Request 4 approved (#49); the store is done in #90 | #38 |
| 8.5 | Extension snapshot | S | — | — | #39, done in #75 and #76 |
| 9.1 | End-to-end test in real JupyterLab | M | 7.4 | Dependency approval (Galata) | #40 |
| 9.2 | Test on JupyterLab 4.4.5 | S | — | — | #41, done: built against 4.4.5 since 2026-12-02 |
| 9.3 | Otter to Gradescope to `provgate` run | M | 7.4 | Course contact | #42 |
| 9.4 | Data 100 image, then 101 and 102 | M | 9.1 | DataHub support answers | #43 |
| 9.5 | Local Jupyter demo | S | 7.4 | — | #44 |
| 9.6 | Guides: student, staff, hub, releasing | M | 9.3 | — | #45 |
| 10 | Cell runs (`cell.execute`) with an output digest (decided) | L | 5.2, 2.7 | Monorepo PR #51 (request 6); drafts #93, #94 | #46 |

Outreach that is not code is at the end.

## Task 2: Analyzer and monorepo changes

> [!IMPORTANT]
> **A separate big task.** Everything here changes the `provenance` monorepo
> (`ProvenanceTools/provenance`): `log-core`, `analysis-core`, the analyzer UI or monorepo docs.
> Follow the **monorepo's** `CLAUDE.md`, not this repo's, and open the pull requests there.
> Format changes need the monorepo owner's explicit approval and a version bump. The monorepo
> also requires the `/architecture` page to be updated in the same pull request as any change
> to the format, a validation check, or a recorder.
>
> The requests waiting on the owner are in [`monorepo-owner-requests.md`](monorepo-owner-requests.md).

| ID | Change | Where in the monorepo | Size | Depends on | Blocked by | Issue |
| --- | --- | --- | --- | --- | --- | --- |
| 2.1 | Add `'jupyterlab'` to `HostInfo.editor` | `packages/log-core/src/events.ts` | S | — | Already approved; in review as monorepo PR #44 (B7) | #11 |
| 2.2 | `view` field on `DocOpenPayload`, `ipynb-source-v1` projection, test vectors | `packages/log-core` | M | — | Request 1 and edge cases, request 2 (B1, B2); in review as monorepo PR #45 | #12 |
| 2.3 | ~~View hash per `.ipynb` in the signed bundle manifest~~ **Dropped 2026-12-04**: check 8 computes it at ingest | — | — | — | — | #13 (closed) |
| 2.4 | **Check 8 compares view hashes for notebooks, computed from the submitted bytes at ingest. Deploy before any student uses the recorder** | `packages/analysis-core/src/validation/verify-submitted-code.ts` | M | 2.2 | Request 1; in review as monorepo PRs #46 (check 8) and #47 (server) | #14 |
| 2.5 | Export vectors for the text view and `extension_hash`; decide how a `provjup` release hash reaches the allowlist | `tools/export-conformance-vectors.ts`, `scripts/update-extension-hash-allowlist.mjs` | M | 2.2 | Request 3; in review as monorepo PR #48 | #15 |
| 2.6 | Treat `nbgitpuller` updates like git when explaining external changes | `packages/analysis-core/src/index/classify-external-changes.ts` | M | — | **Declined 2026-12-03:** no analyzer change; recorder conditions under 6.4 and 8.2 | #16 |
| 2.7 | **JupyterLab-based notebook viewer in replay** (decided 2026-11-13) | `packages/analyzer/src/views/replay/` | L | 2.2 | Owner agreement (new UI dependencies) | #17 |
| 2.8 | Add each `provjup` release's hash to the allowlist, through a pull request from `provjup`'s release step (decided) | `packages/analysis-core/src/heuristics/config/known-good-extension-hashes.json` | S | 2.5, a release | — | #18 |
| 2.9 | `/architecture`: add the JupyterLab recorder to the ecosystem, roadmap and master diagrams (request 11; later, with the monorepo owner) | `tools/architecture/dot/`, `packages/analyzer/src/views/architecture/content/nodes/` | M | — | Owner agreement | #19 |
| 2.10 | Allow the home-directory secret rule for browser-hosted recorders, with its weaknesses stated (proposal decided) | `docs/key-management.md` §4.4 and §9 | S | — | **Approved:** monorepo PR #49 | #20 (closed) |
| 2.11 | ~~Honeypot similarity heuristic and staff-only honeypot storage~~ **Declined 2026-12-27**: another extension already does it | — | — | — | — | #21 |
| 2.12 | `cell.execute` event with an output digest, and run markers in the viewer | `packages/log-core`, `analyzer` | M | 2.2 | Request 6; in review as monorepo PR #51 | #56 |
| 2.13 | Each code cell's language (shape A), and per-cell highlighting | `packages/log-core`, `analyzer` | S | 2.2 | Request 9; in review as monorepo PR #52 | #57 |
| 2.14 | A shared package for the recorders' pure helpers | `packages/recorder` | M | — | Request 7; not urgent. The 8 paths are pinned by monorepo PR #56; the package is still open | #58 |
| 2.15 | ~~Check `extension_hash` path separators on Windows~~ **Answered 2026-12-27: no bug** (a VSIX's `dist/` has no subfolders) | `packages/recorder/src/commands/extension-hash.ts` | S | — | Request 10 | #59 |

**Details:**

- **2.1** is the smallest and unblocks a correct `session.start`: once it lands, `provjup`
  switches from the older `vscode` block to `host.editor: 'jupyterlab'`
  (`src/recorder/session/recorder-context.ts`).
- **2.2** pins the projection in `log-core` with vectors, replacing this repo's draft in
  `src/notebook/text-view.ts`. Settle the edge cases in request 2 first: notebooks before
  nbformat 4.5, lines that look like cell boundaries, and `\r\n`.
- **2.4 is the critical one.** Students submit the `.ipynb` with outputs, whose bytes never
  match the recording. Check 8 must compare the view hash for `view`-tagged paths instead,
  computing it from the submitted bytes at ingest and storing it next to `submitted_shas`.
  `unknown`, not `mismatch`, when a path's `doc.open` events disagree about `view` or the
  submitted notebook can't be projected. Old analyzers without this change would flag every
  notebook submission, so it ships first. The monorepo owner is implementing 2.2 and 2.4
  (agreed 2026-12-04).
- **Then in `provjup`,** once the monorepo PRs merge (list from the monorepo owner, 2026-12-03):
  - **After #44 (2.1):** update the `vendor/provenance` submodule; write
    `session.start.host = { editor: 'jupyterlab', … }` and stop writing the `vscode` block. The
    analyzer doesn't read `host.editor` yet, so sessions look the same in the UI.
  - **After #45 (2.2):** update the submodule. Delete `src/notebook/text-view.ts` and
    `view-save.ts` and use `log-core`'s `ipynbSourceView`, `ipynbCellHeader`, `notebookCells`
    and `ipynbSourceViewOf`; the error names are the same. Pass the saved file's bytes, so a
    leading BOM is handled the way the analyzer handles it. Remove our own projection hash
    tests (`log-core`'s `notebook-view.test.ts` pins them) and keep the replay tests against what
    JupyterLab saved. Set `view: IPYNB_SOURCE_V1` on every `doc.open` of a `.ipynb`.
  - **Every hash and offset logged for a `.ipynb` refers to the view:** `doc.open` `sha256`,
    `line_count` and `content`; `doc.change` offsets; `doc.save` `sha256`; and, with 6.4,
    `fs.external_change` `old_hash` and `new_hash`.
  - **In the seal (7.3),** `submission_files[].sha256` stays the hash of the raw file bytes: the
    analyzer's tamper check depends on it.
  - **A gate test** running `scripts/verify-bundle-with-analyzer.mjs` on a real recorded notebook
    bundle: a cell run after the last save must pass check 8, an edit outside the recording must
    fail, and a provisional rolling seal must be covered. Needs #46, #47 and the seal (7.3).
  - **README:** "Notebook text view" goes from draft to "pinned in `log-core`'s
    `notebook-view.ts`", and the request 2 decisions are marked pinned.
  - **Release:** no build that records notebooks until #46 and #47 are deployed on the analyzer
    the courses use. Without them, every notebook whose cells ran reads as edited outside the
    recording.
- **2.5:** `update-hashes` sorts paths with `localeCompare`, while `provjup` will use byte order.
  The owner decides how a `provjup` hash is computed and added.
- **2.6:** DataHub distributes assignments with `nbgitpuller`; its updates should be explained,
  not flagged. The owner declined an analyzer change (2026-12-03): the recorder's `'git'` tag is
  what explains them, under the conditions in 6.4 and 8.2.
- **2.7, decided 2026-11-13:** the analyzer shows replayed notebooks with JupyterLab's own open-source notebook components, embedded in its replay view the way Monaco is embedded today
  (`packages/analyzer/src/views/replay/MonacoMount.tsx`, lazy-loaded as its own chunk). Notebooks
  then look in the analyzer as they did to the student. JupyterLab's packages are BSD-3-Clause.

  **Option A is confirmed (2026-11-13): use JupyterLab's published packages as ordinary
  dependencies, the way the analyzer uses Monaco. No fork, no reimplementation.** If the spike
  finds option A unworkable, **stop and ask the project owner** before falling back to option B
  (one Monaco editor per cell plus a Markdown renderer). Do not switch on your own.

  Suggested steps:
  1. **Spike first:** mount a read-only JupyterLab notebook (Lumino widgets inside React) behind
     `React.lazy`, measure bundle size and load time, list the exact `@jupyterlab/*` packages,
     and report back to the project owner before building further. Try the smallest set first,
     for example `@jupyterlab/cells` with `rendermime`, before the full notebook package.
  2. **Model from the view:** turn the replayed view into cells with log-core's view parser
     (moved from 2.2 to this task), and update the notebook model incrementally as `doc.change` events apply.
  3. **Read-only rendering:** highlighted code cells and rendered Markdown. No kernel, no
     editing, no outputs, which are not recorded.
  4. **Port the replay overlays** now on Monaco (gutter decorations, line hover, cursor marker,
     contributor ribbons) onto each cell's CodeMirror editor, using the parser's mapping from
     view line to cell and line.
  5. **Keep Monaco for every other file type;** only `view`-tagged `.ipynb` paths use the viewer.
  6. **Line-ending note (decided 2026-11-13):** if a cell's text in `doc.open` contains `\r`,
     show a note: "this notebook contained Windows line endings when opened; JupyterLab may
     have misplaced edits in these cells", naming the cells. JupyterLab applies edits to such
     cells at the wrong offsets (request 2's test, jupyterlab/jupyterlab#14715), so a reviewer
     should know the cause before suspecting the student. No format change: the data is
     already in the log.

  Needs the monorepo owner's approval for the new analyzer dependencies, their license notices
  and the bundle size. It was part of Task 10, but notebook replay needs it either way.
- **The view's parser** (the inverse of the projection) moved from 2.2 to 2.7 on 2026-12-03; #45
  doesn't include it. It lets the analyzer and the recorder agree on where cells start. This makes the look-alike header edge case (request 2)
  matter for correctness, not only display: a cell containing a line like `# %% [code] id=…`
  would otherwise be split in two by the viewer.
- **2.9** is required by the monorepo's `CLAUDE.md` for any new recorder.
- **2.11 was declined (2026-12-27)** by the project leaders: another extension already does
  honeypot detection. Nothing about honeypots is built.

## Decided: the same assignment open in several tabs

> [!NOTE]
> **Decided 2026-12-31 by the project owner: A′.** One tab owns the session; the other tabs
> forward their events to it, so the edits from every tab are combined into one session and one
> chain. This includes two tabs editing the same file. Tasks 6.1, 7.3, 7.5 and 7.6 are unblocked.

**The situation.** A student can easily have the same JupyterLab open in two browser tabs. Each
tab runs its own copy of the extension, so today **each tab starts its own session**, with its own
log in `.provenance/`, and records the edits typed in that tab.

**Why it matters.** The analyzer then sees two sessions running at once on one assignment, which
can look like two people working at the same time: the "multiple sessions overlap" check may flag
it, and replaying a file edited in both tabs becomes ambiguous. That looks suspicious although it
was one student.

**The goal.** One recording session per assignment, however many tabs are open, without losing
any edit (the granularity rule).

| Option | How it works | Edits in other tabs | Result |
| --- | --- | --- | --- |
| A. Lock, other tabs silent | The first tab records; the others do nothing | **Lost** | Breaks the granularity rule; not acceptable |
| **A′. Lock, other tabs forward** (recommended) | The first tab owns the session and the log. Other tabs send their events to it through the browser's tab-to-tab messaging (`BroadcastChannel`), and it writes them into the one chain. If it closes, another tab takes over with a linked new session | Recorded | One session, one chain. No dependency |
| B. A session per tab (today) | No change | Recorded | Overlapping sessions; possible misleading flags |
| C. A server-side lease | The server picks the tab that writes; the others send events through the server | Recorded | Also covers two different browsers, with more moving parts |

**Decision: A′.** It keeps every edit and one clean session. Two different browsers on one
assignment are rare; under A′ they fall back to two sessions, which are valid but overlapping.

**How A′ works (the design for 7.6):**

- **Owner.** Each tab asks for a Web Lock named after the assignment. The tab holding it owns
  the session: it writes the log and meta, signs checkpoints and rolls the seal. The browser
  releases the lock when the tab closes or crashes.
- **Forwarding.** Every tab keeps its own wiring (the three paste signals only exist in the tab
  where the paste happens) and sends finished payloads over `BroadcastChannel`. The owner emits
  them through `session-host.ts`.
- **Time.** A forwarding tab stamps each event at capture with `performance.timeOrigin +
  performance.now()`; the owner converts it to `t` and `wall`, keeping `t` monotonic.
- **Delivery.** Per-tab sequence numbers, acknowledged by the owner; anything unacknowledged is
  sent again, including to a new owner.
- **Cell runs (7.5).** The tab that runs the cell saves its own notebook; the owner flushes the
  log and rolls the seal.
- **Takeover (7.3).** When the owner closes, the next tab gets the lock and starts a new session
  whose `prev_session_id` names the old one.
- **Heartbeats and focus (6.1).** Only the owner logs heartbeats. Focus means any tab of the
  assignment is focused.

**Still to settle inside 7.6 (not blockers):**

- **The same file in two tabs.** Without real-time collaboration (off for v1, decision 6), each
  tab holds its own copy of a notebook and JupyterLab saves last-writer-wins, with an
  Overwrite/Revert dialog. Both copies' edits go into the one chain, but the format has no field
  saying which tab an edit came from, so replay can't separate two diverging copies. How to
  represent this: the plan (2026-12-31) is a tab id on every document event, so the analyzer
  replays and shows each copy separately (`hw1.ipynb (tab 1)`, `(tab 2)`), switching by time.
  That is a format change, asked as request 22 in `monorepo-owner-requests.md`. **The owner
  accepted the data model (2026-12-31)** with four changes: Revert re-anchors the copy, another
  tab's save is a `doc.save { tab }` and not an external change, `tab_seq` on every forwarded
  event, and the tab's copy hash on `doc.save_conflict`. 7.6 must not reach students until the
  analyzer's phase 1 (check 7 per copy, save attribution, duplicate removal) is live.
- **A frozen owner.** A browser can freeze a hidden tab that still holds the lock. A forwarding
  tab that gets no acknowledgements for a few seconds takes the lock (`steal`), which ends that
  session and starts a linked one. Needs testing in Chrome, Firefox and Safari.

**Tasks this unblocks:**

| Task | Why |
| --- | --- |
| 7.6 (#32) | It is the tab design |
| 6.1 (#22) | Whether every tab sends heartbeats or only the session owner, and what "focused" means with several tabs |
| 7.3 (#29) | What happens when the owner tab closes or reloads and another takes over, and how the new session links to the old one |
| 7.5 (#31) | A cell run in a non-owner tab has to reach the owner tab's log and seal |

9.1 (#40) inherits the block through these. Other tasks work within one session either way.

**Still open for the analyzer:** how it should treat overlapping sessions from one student (two
browsers under A′, and logs recorded before 7.6 ships).

## Group work: a separate future project

> [!IMPORTANT]
> **A separate big project, after v1. Not tracked as an issue yet, and not part of the v1 tasks.**
> Decided 2026-11-13 (decision 6): for v1, real-time collaboration must be off, and the recorder
> refuses to record while it is on (task 5.4, #51). Supporting group work properly is its own
> project, planned separately once v1 ships. Do not start it inside a v1 task.

**What it would cover:**

- **Real-time collaboration in JupyterLab** (`jupyter-collaboration`): recording every
  collaborator's edits, each attributed to the right person, instead of refusing to record.
- **Per-person attribution:** every collaborator needs a verified identity, through enrollment
  (8.4), and each edit needs to say who made it. That is likely a log format change in log-core,
  so it goes to the monorepo owner first.
- **Shared assignment folders and repositories:** partners' logs side by side in `.provenance/`,
  building on peer witnessing (8.3).
- **Group submissions** through Otter and Gradescope, where one submission has several students.
- **The analyzer:** showing who wrote what in the notebook viewer (2.7), building on its existing
  contributor ribbons.

**What already exists to build on:** Provenance already has contributor tracking by `student_ref`,
peer witnessing, and a `collaboration: 'group'` setting in Manifest 2.0. The VS Code recorder
supports partners sharing a git repository, and the analyzer reconciles their logs.

**Courses this unlocks:** any course with live group work, including Data 8, whose image installs
`jupyter-collaboration`.

## Task details

Paths under `src/` and `provjup/` are this repo; "VS Code:" paths are under the monorepo's
`packages/recorder/src/`. Files marked *stub* exist and say "TODO: not implemented".

### Task 5: Edits — done 2026-11-13, see [`plans/2026-11-13-task-5-edits.md`](plans/2026-11-13-task-5-edits.md)

**5.1 Route paths to sessions.** Decide which session, if any, owns a file path, and turn it into
an assignment-relative path. Drop anything outside a verified root, plus `.provenance/` itself.
- Files: `src/recorder/session/session-router.ts`, `assignment-relative-path.ts` (stubs),
  `src/recorder/wiring/recordability-filter.ts` (stub).
- VS Code: `session/session-router.ts`, `session/assignment-relative-path.ts`.
- Done when: nested roots resolve to the innermost one, as in VS Code, and paths outside every
  root are dropped. Tested as pure functions.

**5.2 Connect notebook edits to the recorder.** `NotebookWiring` in
`src/recorder/wiring/notebook-wiring.ts` already turns notebook changes into `doc.*` events, and
is tested. Nothing calls it yet. Connect it to JupyterLab: `INotebookTracker` for open and close,
the shared notebook model's cell-list changes, each shared cell's source changes, and saves.
- New file: a JupyterLab adapter next to `notebook-wiring.ts`, plus `active-file-tracker.ts`
  (stub).
- **First, verify one assumption:** `sourceChanged` expects Yjs-format deltas
  (`retain` / `insert` / `delete`) with UTF-16 offsets. Confirm that JupyterLab's shared cell
  change event gives exactly that, and write a test from a real recorded event.
- Students cannot use notebook recording until the monorepo approves the `view` field (B1) and
  the edge cases (B2). Development can go ahead.
- Done when: typing in a cell in real JupyterLab produces one `doc.change` per edit, and
  replaying the log reproduces the notebook's view.

**5.3 Record plain text files.** `.py`, `.csv` and other files opened in JupyterLab's text
editor, recorded exactly as VS Code records them.
- Files: `src/recorder/wiring/file-editor-wiring.ts`, `src/recorder/events/doc-events.ts`
  (stubs).
- VS Code: `wiring/doc-wiring.ts`, `events/doc-events.ts`.
- Done when: open, edit, save and close of a `.py` file produce the same events as VS Code would.

**5.5 Record each code cell's language (decided 2026-11-13, decision 19).** The analyzer's
viewer needs it to highlight beyond Python: R, Julia, SQL and others. In JupyterLab the
language belongs to the notebook (`metadata.language_info.name`, falling back to
`metadata.kernelspec.language`) and changes when the student switches kernels; a cell magic
on a cell's first line (`%%R`, `%%bash`, `%%sql`) overrides it for that cell. Markdown and raw
cells have none. **Requirement:** at every point in the log, each code cell's language can be
recovered. **Shape A (decided):** the notebook's language in its `doc.open` payload, plus an event whenever it changes (a kernel switch); the analyzer applies cell magics (`%%R`, `%%bash`) from the cell source. **Blocked by** the monorepo owner (request 9): it is a format change. Do not merge
recorder code that emits it before log-core has it. Files:
`src/recorder/wiring/notebook-wiring.ts`, `src/recorder/events/`.

### Task 6: Signals

**6.1 Heartbeats that survive hidden tabs.** `session.heartbeat` every 30 seconds, plus
`session.resumed` after a real gap and `clock.skew`.
- Files: `src/recorder/events/heartbeat.ts`, `clock-skew-watcher.ts` (stubs).
- VS Code: `events/heartbeat.ts`, `events/clock-watcher.ts`.
- **The catch:** browsers slow timers in hidden tabs, and VS Code's logic reads a gap of twice the
  interval as a suspend. Run the timer in a Web Worker, and test with a hidden tab in Chrome and
  Firefox. Every heartbeat must be logged, hidden tab included.

**6.2 Focus and selection events.** `focus.change` and `selection.change`, in view coordinates
for notebooks.
- Files: `src/recorder/wiring/focus-wiring.ts`, `selection-wiring.ts`,
  `src/recorder/events/focus-payloads.ts`, `selection-payloads.ts` (stubs).
- VS Code: `events/doc-events.ts` (`transformSelectionChange`, `transformFocusChange`).
- Use `OffsetMap` in `src/notebook/offset-map.ts` for notebook positions.

**6.3 Paste detection.** Three signals (the browser's paste event, the resulting edit, and
clipboard content), reconciled into exactly one `paste` event per paste. Do not simplify to one
signal without discussion.
- Files: `src/recorder/wiring/paste-intercept.ts`, `paste-assembly.ts`,
  `src/recorder/events/paste-correlator.ts`, `paste-reconciler.ts` (stubs).
- VS Code: `events/paste-classifier.ts`, `paste-reconciler.ts`, `paste-payload.ts`,
  `wiring/paste-command-intercept.ts`.
- Conformance: `tests/conformance/paste.test.ts` against `fixtures/paste-payload.json`.
- Import `paste-classifier.ts` and `paste-payload.ts` from the submodule through
  `src/vscode-recorder/` (6.0, #52); never copy them. Port `paste-reconciler.ts`, which
  uses `vscode`, as JupyterLab glue.
- **Status (2026-12-31):** merged in #96, checked in JupyterLab 4.4.5. As in VS Code
  (`classifyChange`), a paste under 30 characters is recorded as typing. A larger one is a
  `paste`, or a `doc.change` with `source` `paste_confirmed` or `paste_likely` when it cannot
  replay as one `paste` (more than one range, or too large to inline). The VS Code helpers use Node's `Buffer`, which JupyterLab does not
  provide, so #96 adds a small shim (`src/shims/buffer.ts`). Monorepo #57 (request 14)
  switches them to `TextEncoder`; once it merges, the shim is dropped.

**6.4 External changes on disk.** Changes made outside the editor (a terminal, `!cmd`, `%load`)
become `fs.external_change`.
- Server: `provjup/watch/fs_watcher.py` (stub) with `watchdog`, plus a slow polling safety net
  (decision 14). `watchdog` is approved and added (#54).
- Frontend: `src/recorder/watch/*` (stubs). Import `state/expected-content*.ts`,
  `events/external-change-*.ts` and `explanation-tags.ts` from the submodule through
  `src/vscode-recorder/` (6.0, #52); never copy them.
- VS Code: `wiring/fs-watcher.ts`, `events/external-change-detector.ts`, `state/`.
- **Decided 2026-11-13 (6a):** the server reports changes through Jupyter Server's built-in event
  stream, and the browser listens on its existing connection. No polling, so no added delay.
- Easy to get wrong: the expected-content model is the source of truth, and the on-disk hash is
  what you compare against. For notebooks, compare views, so output-only changes emit nothing.
- Conformance: `fixtures/external-change-content.json`. Measure notification speed on a Data 100
  server.
- **Status (2026-12-31, merged):** the server side is #97 (the watcher) and #98 (the
  `/provjup/watch` route and the event). Batches close 150 ms after their first notice, each
  file gets one change per batch, and a moved git branch comes first. Measured on Windows:
  55 to 80 ms from a write to the browser, once watchdog's observer timeout was lowered from 1 s
  to 0.05 s. The browser side is #100 (expected content), #101 (files not open in
  a tab), #102 (Overwrite and closing without saving), #103 (Revert) and #104 (the test bundles).
  #108 records text files with the line endings JupyterLab saves them with, so a CRLF file
  replays to each save. Left: measure notification speed on a Data 100 server.
- **Decided 2026-12-27 (option B, with the monorepo owner):** a file open in a JupyterLab tab is
  not reloaded when it changes on disk, so its change is recorded when the tab takes the disk
  version: Revert, Overwrite, or closing the tab without saving. The exact event sequences are in
  request 15 of `monorepo-owner-requests.md`. Overwrite re-anchors the analyzer with a `doc.open`
  carrying the tab's text, so ship a test bundle for Revert and one for Overwrite that replay to
  their saved hashes through the real analyzer. Files not open in a tab are recorded as soon as
  the watcher sees them.
- **`nbgitpuller` conditions (monorepo owner, request 13, 2026-12-03), with 8.2:** in each batch,
  emit the `git.event` before the file changes, recording the HEAD move (new sha and parents).
  Detect every `fs.external_change` from the merge within 2,000 ms of that `git.event`, measured
  from the git event, not the batch start. One git mark explains at most 64 distinct paths; report
  any real course pull above that. Log the old tab's **Revert** reload as `fs.external_change`,
  never as one large student edit. **Gate:** a real `nbgitpuller` re-click on JupyterLab 4.4.5
  whose changes carry `explanation: 'git'`, with no `external_edits` flag in the bundle.
  `mass_external_replacement` ignores the tag by design, so a large staff fix may still flag there.

**6.5 Check DataHub idle shutdown.** DataHub shuts down a server after 30 minutes without
activity. Check whether the recorder's own requests count as activity and keep abandoned tabs
alive. If they do, mark the routes in `provjup/api/` as not tracking activity.

### Task 7: Integrity

**7.1 `.slog.meta` and atomic writes.** Persist the session's private key, encrypted under a key
derived from the manifest signature, so a reloaded page can keep signing.
- Files: `src/recorder/io/meta-writer.ts`, `atomic-write.ts`, `provjup/fs/atomic_write.py`,
  `provjup/api/files.py` (route) (stubs or partly done).
- VS Code: `io/meta-writer.ts`, `io/atomic-write.ts`.
- **Keep temporary files outside `.provenance/`,** on the same disk. Otter zips `.provenance/`
  and fails if a file it listed disappears mid-export.

**7.2 Signed checkpoints.** A signed checkpoint every 100 entries, off the keystroke path.
- Files: `src/recorder/session/checkpoint-cadence.ts`, `checkpoint-scheduler.ts` (stubs).
- VS Code: the checkpoint logic in `session/session-registry.ts`. Conformance:
  `fixtures/checkpoint.json`.

**7.3 Chain recovery after a reload.** On start, find this recorder's previous session in
`.provenance/`, set `prev_session_id`, and quarantine a log that does not validate.
- Files: `src/recorder/startup/chain-recovery.ts`, `slog-ownership.ts` (stubs).
- VS Code: `startup/chain-recovery.ts`, `startup/slog-ownership.ts`.

**7.4 Rolling seal and `extension_hash`.** Rewrite `manifest-<session>.json` and `.sig` at
start, at each checkpoint, on save and at the end. This is the only seal: there is no Prepare
Submission Bundle command.
- Files: `src/recorder/io/rolling-seal-writer.ts`, `src/recorder/commands/extension-hash.ts`,
  `provjup/extension/extension_hash.py` (stubs).
- VS Code: `io/rolling-seal-writer.ts`, `io/rolling-seal-scheduler.ts`,
  `commands/extension-hash.ts`. Conformance: `fixtures/rolling-manifest.json`.
- `extension_hash` is blocked by monorepo request 3: there are no test vectors for it, and the
  recorders sort paths differently. Use byte-order sorting, and wait for vectors before relying
  on it.

**7.5 Save, flush and seal on every cell run.** On `NotebookActions.executionScheduled`, save
the notebook if it has unsaved changes, flush the log and roll the seal, so Otter's export sees
current files. Test the race with Otter's export cell.

**7.6 One session across browser tabs.** Two tabs on the same server currently start two
sessions. `src/recorder/session/tab-ownership.ts` (stub). **Decided 2026-12-31: A′,** one tab
owns the session and the others forward their events to it; see
[Several tabs](#decided-the-same-assignment-open-in-several-tabs) for the design.

**7.7 Degraded mode and status item.** Report a failed disk or write without stopping recording,
and show a "Provenance: recording" status item.
- Files: `src/recorder/failure/*`, `src/recorder/activation/status-bar.ts`, `recorder-state.ts`
  (stubs). Uses `@jupyterlab/statusbar` and `@jupyterlab/apputils`, approved and added (#54). Build the item from code with
  JupyterLab's status-bar styling and theme variables; `style/` was removed (#53) and comes back only
  if the item truly needs CSS.
- VS Code: `failure/disk-full-handler.ts`, `activation/status-bar.ts`.
- **Decided 2026-12-02:**
  1. **Status item:** "Provenance: recording"; "Provenance: not recording (collaboration on)"
     when 5.4 refuses a document; "Provenance: recording, not saving" when degraded. Shown only
     while something is recorded, as in VS Code. Uses `@lumino/widgets` (approved, pinned to
     JupyterLab 4.4.5's 2.7.1).
  2. **Notice:** as in VS Code, one dismissible warning when recording becomes degraded.
  3. **Degraded mode:** as in VS Code (`disk-full-handler.ts`): keep only the critical event
     kinds in a 256-entry ring, drop the rest, emit `recorder.degraded`, no recovery until a
     reload. **One difference JupyterLab forces:** VS Code degrades on the first write error,
     which on a local disk means the disk is full. Here writes go over HTTP and brief failures are
     normal (a server restart, a network blip), and the writer already retries without losing
     anything. So degraded mode starts when the server reports the disk is full, or when unwritten
     log data passes a memory cap.

**7.8 Remove the seal-command stubs.** Delete `src/recorder/commands/seal.ts`,
`seal-selector.ts`, `bundle-orphan-guard.ts`, `provjup/api/seal.py` and their test stubs. There
is no Prepare Submission Bundle by decision.

### Task 8: More signals and identity

**8.1 Terminal commands.** `terminal.open` and `terminal.command` from JupyterLab terminals.
`src/recorder/wiring/terminal-wiring.ts`, `events/terminal-payloads.ts` (stubs).
VS Code: `wiring/terminal-wiring.ts`.
- **Decided 2026-12-02:** `terminal.open` only, with `shell_integration: false`, and no
  `terminal.command`, as VS Code records a terminal without shell integration. JupyterLab
  terminals have no shell integration, and rebuilding commands from keystrokes would record
  commands that never ran. Server-side shell integration is a possible later decision.
- **Decided 2026-12-31 (project owner), replacing the above:** record `terminal.command` through
  server-side shell integration, as VS Code does, for **bash only** (DataHub's terminal shell).
  Every bash terminal starts with `provjup/terminals/provjup.bash`, which loads the student's
  usual startup files and then marks each command's folder, command line (from bash's history;
  `''` when bash saved none) and exit code. The server reports a command only when it ran in a
  folder the browser registered (`POST /provjup/watch`), checked when it ends, so a terminal
  JupyterLab recreates as the page loads is covered once its folder registers. Commands from
  other folders never leave the server. As in VS Code, a command belongs to the folder it ran
  in, and terminals open before recording started still record their commands. Other shells
  keep `terminal.open` with `shell_integration: false`. Built in #109 to #111.

**8.2 Git events.** The server reports raw git facts; the frontend builds `git.event`. Missing
git is a degraded signal, never a crash. `provjup/git/probe.py`,
`src/recorder/wiring/git-wiring.ts`, `root-commit-sha.ts`, `events/git-payloads.ts`,
`io/git-attributes-writer.ts` (stubs). VS Code: `wiring/git-wiring.ts`. Conformance:
`fixtures/git-event.json`.
- Must meet request 13's `nbgitpuller` conditions, listed under 6.4: the git event first in each
  batch, with the HEAD move (new sha and parents).

**8.3 Peer witnessing.** Watch `.provenance/` for a partner's log and record `peer.observed`.
`src/recorder/watch/peer-watcher.ts`, `events/peer-payload.ts` (stubs). VS Code:
`wiring/peer-watcher.ts`. Conformance: `fixtures/peer-observed.json`.

**8.4 Identity and enrollment.** Students enroll once, as in VS Code: sign in with Google at
`/enroll` and paste the token back. The master secret is a `0600` file in the Jupyter data
directory, in the home directory, outside every assignment folder.
- Files: `provjup/identity/store.py`, `src/recorder/identity/*`,
  `src/recorder/commands/enrollment.ts` (stubs).
- VS Code: `identity/session-identity.ts`, `commands/enrollment.ts`, `activation/enroll-nudge.ts`.
  Do not port the back-up and restore commands.
- Never write the secret to a workspace, `.provenance/`, a log or browser storage. Refuse to
  activate if an assignment folder contains the identity file.
- Conformance: `fixtures/enrollment.json`, `identity.json`, `student-keys.json`.

**8.5 Extension snapshot.** `ext.snapshot` from JupyterLab's installed extensions.
`src/recorder/wiring/snapshot-wiring.ts`, `provjup/extension/inventory.py`. VS Code:
`wiring/extension-snapshot.ts`.
- **Decided 2026-11-18:** the snapshot lists labextensions (npm name) and server extensions
  (Python name), at session start and every 5 minutes. No `ext.activate`: JupyterLab loads every
  extension with the page, and a new one only appears after a reload, which starts a new session.
- The analyzer must recognize JupyterLab AI tools (monorepo request 12, monorepo PR #50). Ids
  stay exactly as installed: npm name for labextensions, Python module name for server
  extensions; matching is exact and case-sensitive. Checked 2026-12-03 against real Jupyter AI
  2.31.7 and 3.2.0; see request 12.
- **To do once the seal exists:** a bundle test showing a Jupyter AI 2.x install produces two
  `ai_extension_active` flags, one per half.

### Task 9: Real-world testing and release

**9.1 End-to-end test in real JupyterLab.** `scripts/e2e/run_e2e.sh`. Choose between Galata
(JupyterLab's Playwright-based tool; needs dependency approval, and recreates `ui-tests/`, removed in
#53) and the dependency-free Chrome DevTools Protocol script used in Tasks 4 and 5.
Produce a real two-session bundle and pass it
through `scripts/verify-bundle-with-analyzer.mjs`. The Task 4 log describes a manual version of
this check.

**9.2 Test on JupyterLab 4.4.5.** Data 101 and 102 run 4.4.5; everything so far was checked on
4.5.0. Build, install and run the Task 4 check on 4.4.5.

**9.3 Otter to Gradescope to `provgate`.** Export a real assignment with
`grader.export(files=[".provenance"])` while recording, submit it to Gradescope, sync it with
`provgate`, and confirm the bundle ingests. See "Otter findings" in the plan.

**9.4 Course images.** Get `provjup` into the Data 100 image, then 101 and 102, and run a real
assignment end to end. Waits on DataHub support's answers.

**9.5 Local Jupyter demo.** A signed sample assignment and short instructions for
`pip install provjup` on a laptop. Checked on one OS and one JupyterLab version.
- **Started 2026-12-02:** `docs/demo-otter.md` and `scripts/otter-export-check.mjs` demo and
  check the Otter half: the logs reach the submission zip and replay to the zipped notebook. Still
  to do: the seal (7.4), then the analyzer half of the demo.

**9.6 Guides.** Student, staff, JupyterHub and release guides in `docs/`, written from what was
built. The staff guide must cover: provisional seals, staff access to the identity file, the
`.provenance` placeholder and `files:` entries for Otter Assign, and **line endings:**
distributed notebooks must use `\n` only, never Windows `\r\n`. JupyterLab misplaces
students' edits in cells that contain `\r` (request 2's test), so give staff a one-line check,
such as searching the notebook file for `\r`, to run before release.

### Task 10: Cell runs

**Decided 2026-11-13** with the project lead: record each cell run as a new `cell.execute` event, with a **digest** of its outputs (hashes, sizes and output types), never the output content. The analyzer shows runs and whether their results changed.

- **Recorder:** one `cell.execute` per cell run, from `NotebookActions.executionScheduled` and
  `executed`, emitted through `session-host.ts`. Hash the outputs when the run ends, never on
  the keystroke path. Files: `src/recorder/wiring/notebook-wiring.ts`, `src/recorder/events/`.
- **Analyzer:** run markers in the JupyterLab notebook viewer (2.7): when each cell ran, whether
  it failed, and whether its outputs changed since the last run.
- **Recorder built** (2026-12-04) as drafts #93 and #94, against monorepo PR #51, which answers
  request 6 in [`monorepo-owner-requests.md`](monorepo-owner-requests.md). Do not merge them
  before #51 merges. Then run `make vectors`, point the submodule at the merge, and take both out
  of draft.
- **Still to do:** save a dirty notebook and roll the seal on each run, once the rolling seal
  exists (Task 7).

## Not code: outreach

These are for the project owner, but anyone can help draft them.

| Item | Status |
| --- | --- |
| Send [`monorepo-owner-requests.md`](monorepo-owner-requests.md) (requests 1 to 13; ready to send); also ask about B7 (`'jupyterlab'` in `HostInfo.editor`) and Task 2 as a whole (epic #10) | Not sent |
| Decision 18 (several tabs) | Decided by the project owner, 2026-12-31: A′ |
| The line-ending finding | Confirmed by the project lead, 2026-12-04 |
| Email Data 100 at `data100.instructors@berkeley.edu` (questions in `project-status.md`) | Not sent |
| Find contacts for Data 101 and 102 | Not started |
| Ask DataHub support: course images, whether `~/.local/share/jupyter` persists, staff role scope, and adding `watchdog` to the images | Not sent |
| Merge PRs #2 to #6 | Waiting on review |

## Open issues and decisions

| # | Issue | Who decides |
| --- | --- | --- |
| B1 | Approve the notebook `view` field and format | Monorepo owner |
| B2 | Text-view edge cases: notebooks before format 4.5, `\r\n` | Monorepo owner, then project owner |
| B7 | Land `'jupyterlab'` in `HostInfo.editor` | Monorepo owner |
