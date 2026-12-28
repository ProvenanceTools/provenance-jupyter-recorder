# Project status: provjup

Updated 2026-12-27. This page summarizes where the JupyterLab recorder stands. Details live in:

- [`plans/2026-10-30-plan.md`](plans/2026-10-30-plan.md): the full plan and task breakdown
- [`plans/2026-11-13-task-5-edits.md`](plans/2026-11-13-task-5-edits.md): the step-by-step log of the latest task
- [`monorepo-owner-requests.md`](monorepo-owner-requests.md): requests waiting on the monorepo owner

## Where things stand

In JupyterLab 4.4.5 and 4.5.0, the versions Data 101–102 and Data 100 run, the extension finds
verified assignment folders, starts a session for each, and writes a hash-chained log. Merged into
`scaffold/initial`: typing in notebooks and text files, one event per keystroke, replaying exactly
(Task 5); selections and window focus (6.2); `.slog.meta` (7.1); signed checkpoints (7.2); the
refusal to record during real-time collaboration (5.4); and the installed-extensions snapshot (8.5).

In review, as 23 open pull requests (#80 to #104, besides this page's #99): pastes (6.3), cell runs (Task 10), the notebook's
language (5.5), terminals opened (8.1), the status item and degraded mode (7.7), the identity store
(8.4), `extension_hash` (7.4), external changes on disk (6.4), the JupyterLab 4.4.5 build
(9.2) and the Otter zip check (9.5). On 2026-12-27 all 18 were merged together locally and
checked: every test, typecheck, lint and the production build pass, and in real JupyterLab 4.4.5 the
merged build records a cell run, a paste and the notebook's language, and its log replays to the
saved notebook.

| Area | State |
| --- | --- |
| Build and install | Working: `npm install`, `npm test`, `pip install -e .` |
| `log-core` | Git submodule at monorepo commit `fe3a290`, built locally. #93 and #94 point it at monorepo PR #51, and #95 at PR #52, until those merge |
| Session host | Ported from VS Code; every entry hash-chained |
| Notebook text view and deltas | Implemented and tested; keystroke p99 0.3 to 0.4 ms in real JupyterLab on a 2 MB notebook (`scripts/browser-keystroke-check.mjs`), 0.13 to 0.17 ms in `npm run bench` |
| Tests | With all open PRs merged: 338 TypeScript and 129 Python passing (3 POSIX-only tests skip on Windows), 40 to-do stubs; conformance vectors match their exports |
| Activation and session logs | Working in real JupyterLab (Task 4); `.slog.meta` written atomically (7.1) |
| Recording edits | Typing in notebooks and text files recorded and replayed exactly in real JupyterLab (Task 5); selections and focus (6.2). Pastes in review (#96); heartbeats wait on decision 18; external changes in review (#97, #98, #100 to #104) |
| VS Code helpers | Imported from the submodule through `src/vscode-recorder/` (6.0) |

## Progress

| Date | What happened |
| --- | --- |
| 2026-10-30 | Copied shared files from the sibling repos: brand assets and conformance vectors. Merged as PR #1 |
| 2026-10-30 | Wrote the project plan, reviewed the Otter guide against Otter's source, and researched DataHub courses |
| 2026-10-30 | Lillian connected `log-core` and added an activity recorder. The review found the output was not a valid Provenance log |
| 2026-10-30 | Wrote the requests for the monorepo owner (not yet sent) |
| 2026-11-13 | Fixed Lillian's integration and completed the real build (Task 3). Opened as PRs #2 to #5 |
| 2026-11-13 | Completed Task 4: activation, session start and log writing, checked in real JupyterLab. PR #6 |
| 2026-11-13 | Completed Task 5: notebook and text file edits, one event per keystroke, checked in real JupyterLab. PR #48 |
| 2026-11-13 | Reviewed every open decision with the project owner; recorded in PR #50. Tested `\r` line endings in real JupyterLab |
| 2026-11-15 | Merged tasks 6.0, 6.2, 7.1 and 7.8 (#65 to #68), a save fix, and the keystroke benchmark and browser check (#62 to #64) |
| 2026-11-15 | Merged the code stack (#5, #6, #48) into `scaffold/initial` |
| 2026-11-18 | Checked on JupyterLab 4.4.5 with Data 101's image packages (9.2): recording works and the keystroke budget holds; see the build note under "Not yet verified" |

### Open pull requests

Stacked pull requests merge in order, base first. All 18 merge together; the conflicts between
them are small and listed below.

| PR | Contents | Waits on |
| --- | --- | --- |
| #80 | Conformance checks for Manifest 2.0 chains and the encrypted session key | — |
| #81 → #84 → #86 | Build against JupyterLab 4.4.5 (9.2), then the status item and degraded mode (7.7) | — |
| #83 | Browser check: save wait, checkpoints and snapshots | — |
| #82 | Otter zip check and demo guide (9.5, part) | — |
| #85 | `terminal.open` (8.1) | — |
| #87 → #88 → this page's PR | Docs: confirmations, the monorepo requests, this update | — |
| #89 | Test: positions count lines only at `\n` | — |
| #90 | Identity store, `0600` in a `0700` folder (8.4, part) | — |
| #91 | `extension_hash` (7.4, part) | Monorepo PR #48 |
| #93 → #94 | `cell.execute` and `cell.outputs_clear` (Task 10) | Monorepo PR #51 |
| #95 | The notebook's language (5.5) | Monorepo PR #52 |
| #96 | Paste detection (6.3) | — |
| #97 → #98 | Server-side disk watcher and its event stream (6.4, part) | — |
| #100 → #101 → #102 → #103 → #104 | Browser side of 6.4: expected content, closed-file changes, Overwrite and close, Revert, then the Revert and Overwrite test bundles | #101 needs #96 or monorepo PR #57 |

**Conflicts when they merge** (checked 2026-12-27; each takes both sides):

- `src/index.ts`: #85, #94 and #96 each add to the plugin's top comment and its imports.
- `src/core/index.ts` and `tests/conformance/fixtures/README.md`: #93, #95 and #96 each add exports
  and fixture notes.
- #95 against #93 and #94: `notebook-wiring.ts`, `jupyter-documents.ts` and their tests both add
  to the same places (keep `runs: []` and `language` in the open-notebook record). The submodule
  needs a monorepo commit with both #51 and #52, which exists only once both merge there (#52
  first, as agreed with the owner). Until then, the fork's `provjup/integration` branch has both.
  That branch (`597d793c`, all 13 open monorepo PRs on `main`) builds and typechecks; log-core,
  shared and analysis-core pass in full, and the recorder, analyzer and tools failures left also
  fail on `main` on Windows (checked 2026-12-27). #46 and #47 now carry the check 8 escape fix
  themselves, so each compiles on its own.
- `recording-session.ts`: #96 routes document events through the paste correlator, and #94 passes
  `runs` to `NotebookWiring`; the merged line is `new NotebookWiring({ emit: emitDocument }, runs)`.
- `provjup/api/routes.py`: #85 and #98 each add a route.

## Tasks

| Task | Work | Status |
| --- | --- | --- |
| 1 | Record decisions | Done, except 18 (several tabs), which waits on the project lead |
| 2 | Monorepo changes: `jupyterlab` editor value, notebook format, hash vectors, check 8, key-management wording | Waiting on the monorepo owner |
| 3 | Real build | **Done**, in PRs #2 to #5; blockers B4 to B6 resolved |
| 4 | Activation, session lifecycle, log writing through the server | **Done**, in PR #6 |
| 5 | Text files, then the notebook view | **Done**, in PR #48; notebooks need B1 and B2 before students use them |
| 6 | Paste, external changes (`watchdog`), focus, heartbeats | In progress: 6.0 and 6.2 done; 6.3 in review (#96); 6.4 in review (#97, #98, #100 to #104); 6.1 waits on decision 18 |
| 7 | Checkpoints, recovery, rolling seal, auto-save on cell run | In progress: 7.1, 7.2 and 7.8 done; 7.7 in review (#84, #86); 7.4's hash in #91 |
| 8 | Terminal, git, peer witnessing, identity, enrollment | In progress: 8.5 done; 8.1 (#85) and 8.4's store (#90) in review |
| 9 | Real tests in Data 100, 101 and 102; release; guides; local demo | After Task 8, with check 8 deployed |
| 10 | Cell runs (`cell.execute`) with an output digest, shown in the analyzer | Built in #93 and #94; waits on monorepo PR #51 |

### Outreach and setup

- [x] Merge the code stack (#5, #6, #48) and the decisions PR (#50).
- [ ] Send [`monorepo-owner-requests.md`](monorepo-owner-requests.md) to the monorepo owner.
- [ ] Ask the project lead about decision 18 (several tabs).
- [x] The project lead confirmed the line-ending finding (jupyterlab/jupyterlab#14715), 2026-12-04.
- [ ] Email Data 100 at `data100.instructors@berkeley.edu`.
- [ ] Find contacts for Data 101 and Data 102.
- [ ] Ask DataHub support the questions below.

## Blockers

| # | Blocker | Who | Effect until resolved |
| --- | --- | --- | --- |
| B1 | Approve the `view` field and the `ipynb-source-v1` format | Monorepo owner | The analyzer treats a notebook as a plain file; not usable by students |
| B2 | Settle text-view edge cases. **Decided:** nbformat 4.5 or later is a hard limit; lookalike header lines are not escaped (the viewer may rarely split a cell). `\r\n` in cells: no conversion, accepted as a special case after a real-JupyterLab test; staff rule in 9.6 and an analyzer note in 2.7 | Monorepo owner, then you | Notebooks without cell ids are not recorded at all |
| B3 | Decision 7: shared VS Code helpers | You | **Resolved 2026-11-13 (option D):** imported from the submodule like log-core (#52) |
| B4 | Confirm the JupyterLab packages added for the build | You | **Resolved 2026-11-13:** all confirmed (`application`, `builder`, `services`, `coreutils`, `notebook`, `fileeditor`, and the Python build tools) |
| B5 | `style/` | You | **Resolved 2026-11-13:** `style/`, the unused settings schema and `ui-tests/` removed (#53) |
| B6 | Approve Python dev tools: `pytest`, `ruff`, `mypy` | You | **Resolved 2026-11-13** |
| B7 | Land the approved `'jupyterlab'` value in log-core's `HostInfo.editor` | Monorepo owner | `session.start` uses the deprecated `vscode` block. Once it lands, `provjup` writes `host` and drops `vscode` (decided 2026-12-04; no version bump). Nothing reads either field, so this blocks no student use |

## Decisions

### Made

| # | Decision |
| --- | --- |
| 2 | DataHub first, piloted on Data 100, then Data 101 and Data 102. Local Jupyter is a v1 demo |
| 3 | The master secret stays in the student's home directory, as a `0600` file outside every assignment folder |
| 4 | Submissions go through Otter's zip to Gradescope, then `provgate` to Provenance. No Prepare Submission Bundle |
| 8 | `log-core` comes in as a git submodule of the monorepo |
| 11 | Enrollment works as in VS Code: the student signs in with Google at `/enroll` and pastes the token back |
| 12 | Data 100 is the first pilot |
| 13 | Vitest, ESLint and Prettier |
| 14 | `watchdog` for file watching, with a slow polling safety net |
| 19 | The log records each code cell's language: the notebook's language on open plus an event when it changes, with cell magics read from the source (task 5.5, #55); waits on monorepo request 9 |
| 17 | The server reports disk changes through Jupyter Server's event stream, not polling |
| 16 | Approved dependencies: `watchdog`, `@jupyterlab/statusbar`, `@jupyterlab/apputils` (#54) |
| 7 | The VS Code recorder's pure helpers are imported from the submodule like log-core, never copied |
| 6 | Real-time collaboration must be off for v1; the recorder refuses to record while it is on (#51). Group work is a separate future project, highlighted in `docs/team-tasks.md` |
| 15 | The analyzer shows replayed notebooks with JupyterLab's own notebook components, embedded in its replay view the way Monaco is |
| 1, 10 | Record each cell run as a new `cell.execute` event, with a digest of its outputs, never their content |
| — | Students install, enroll once, and create the Otter zip. Nothing else |
| — | Contributor tracking is required |
| — | Honeypot detection is declined (request 8): another extension already does it |
| — | A file open in a tab that changes on disk is recorded when the tab takes the disk version (option B, request 15) |
| — | Every cell run auto-saves the notebook; every heartbeat is logged |
| — | Record with maximum granularity: letter by letter, with no avoidable delay |
| — | The VS Code recorder is the main reference |
| — | Provisional rolling seals are accepted for Otter submissions |
| — | A failed `.slog.meta` write never blocks recording; it is retried (#67, confirmed 2026-12-04) |
| — | `\r` in cells is kept as is, and staff distribute notebooks with `\n` line endings (request 2; the project lead confirmed the finding 2026-12-04) |

### Open

| # | Decision | Recommendation |
| --- | --- | --- |
| **18** | **Several browser tabs on one assignment: needs the project lead. Blocks 6.1, 7.3, 7.5 and 7.6** | One tab owns the session, the others forward their events to it. See "Several tabs" in `docs/team-tasks.md` (#32) |
| 5 | Fix VS Code's own notebook gap | Separate work; blocks nothing here |

## Questions

### For Data 100, 101 and 102 staff

1. Do students submit Otter zips to Gradescope?
2. Data 100 only: does Pensieve handle any submissions? Its image includes `otter-pensieve`.
3. Is group work allowed?
4. Teachers and TAs can open student servers, so they could read a student's identity file. Is that acceptable?
5. Can `provjup` be added to the course image?
6. Data 101 only: how much work happens in notebooks?
7. How are distributed notebooks produced (Otter Assign, on which operating system)?
   Provenance needs nbformat 4.5 or later and `\n` line endings: JupyterLab misplaces
   students' edits in cells containing Windows `\r\n`.
8. Is `jupyter-collaboration` installed in the course image? Recording requires it off for v1.

### For DataHub support

1. How does a package get into a course image?
2. Does `~/.local/share/jupyter` persist between servers?
3. What exactly can the course-staff role access?
4. Can `watchdog` be added to the course images? `provjup` installs it.

### For the monorepo owner

Requests 1 to 13 in [`monorepo-owner-requests.md`](monorepo-owner-requests.md), plus B7
(`'jupyterlab'` in `HostInfo.editor`). Epic #10 groups them by package. Requests 2 to 6, 8
and 9 already carry the project owner's decisions for the owner to approve; 1, 10, 11, 12 and 13
need the owner's answer, and 7 is not urgent.

### Not yet verified

- **Built for JupyterLab 4.5 and later.** The build asks for the 4.5 versions of JupyterLab's
  shared packages, because `@jupyterlab/builder` 4.5 and `node_modules` resolve to 4.5 or later.
  On 4.4.5 the console warns, and the extension works only because JupyterLab falls back to its
  own copies. Building with `@jupyterlab/builder` 4.4 would fix it, but changes a dependency
  version, so it needs approval (9.2, #41).
- More than one browser tab on the same notebook: each tab starts its own session until Task 7.
- A real Otter export reaching Gradescope with `.provenance/` intact.
- `watchdog` notification speed on DataHub's NFS home directories. On Windows it is 55 to 80 ms
  from a write to the browser (#97); Linux and NFS are not measured yet.
- Heartbeats in hidden browser tabs, and whether they keep idle servers alive. Checked in Task 6.
