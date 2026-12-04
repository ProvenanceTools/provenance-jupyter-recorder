# Project status: provjup

Updated 2026-11-16. This page summarizes where the JupyterLab recorder stands. Details live in:

- [`plans/2026-10-30-plan.md`](plans/2026-10-30-plan.md): the full plan and task breakdown
- [`plans/2026-11-13-task-5-edits.md`](plans/2026-11-13-task-5-edits.md): the step-by-step log of the latest task
- [`monorepo-owner-requests.md`](monorepo-owner-requests.md): requests waiting on the monorepo owner

## Where things stand

In JupyterLab 4.5.0, the version Data 100 runs, the extension finds verified assignment
folders, starts a session for each, and writes a hash-chained log. Typing in notebooks and
text files is recorded one event per keystroke and replays exactly (Task 5), along with
selections and window focus (6.2), and `.slog.meta` is written (7.1). Paste, heartbeats and
external changes come next (Task 6). All of it is merged into `scaffold/initial`. Rechecked
in real JupyterLab on 2026-11-15.

| Area | State |
| --- | --- |
| Build and install | Working: `npm install`, `npm test`, `pip install -e .` |
| `log-core` | Git submodule at monorepo commit `fe3a290`, built locally |
| Session host | Ported from VS Code; every entry hash-chained |
| Notebook text view and deltas | Implemented and tested; keystroke p99 0.3 to 0.4 ms in real JupyterLab on a 2 MB notebook (`scripts/browser-keystroke-check.mjs`), 0.13 to 0.17 ms in `npm run bench` |
| Tests | 161 TypeScript and 49 Python passing; 65 to-do stubs (57 after #69); conformance vectors match a fresh export |
| Activation and session logs | Working in real JupyterLab (Task 4); `.slog.meta` written atomically (7.1) |
| Recording edits | Typing in notebooks and text files recorded and replayed exactly in real JupyterLab (Task 5); selections and focus (6.2). Paste, heartbeats and external changes are still to do in Task 6 |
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

| PR | Contents |
| --- | --- |
| [#69](https://github.com/ProvenanceTools/provenance-jupyter-recorder/pull/69) | Deletes the placeholder stubs for the imported VS Code helpers (finishes 6.0, #52) |

## Tasks

| Task | Work | Status |
| --- | --- | --- |
| 1 | Record decisions | Done, except 18 (several tabs), which waits on the project lead |
| 2 | Monorepo changes: `jupyterlab` editor value, notebook format, hash vectors, check 8, key-management wording | Waiting on the monorepo owner |
| 3 | Real build | **Done**, in PRs #2 to #5; blockers B4 to B6 resolved |
| 4 | Activation, session lifecycle, log writing through the server | **Done**, in PR #6 |
| 5 | Text files, then the notebook view | **Done**, in PR #48; notebooks need B1 and B2 before students use them |
| 6 | Paste, external changes (`watchdog`), focus, heartbeats | In progress: 6.0 and 6.2 done |
| 7 | Checkpoints, recovery, rolling seal, auto-save on cell run | In progress: 7.1 and 7.8 done |
| 8 | Terminal, git, peer witnessing, identity, enrollment | After Task 7 |
| 9 | Real tests in Data 100, 101 and 102; release; guides; local demo | After Task 8, with check 8 deployed |
| 10 | Cell runs (`cell.execute`) with an output digest, shown in the analyzer | Decided; waits on monorepo approval (request 6) |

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
| B7 | Land the approved `'jupyterlab'` value in log-core's `HostInfo.editor` | Monorepo owner | `session.start` uses the older `vscode` block; the analyzer cannot tell a JupyterLab session from a VS Code one |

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
| 9 | Honeypots in v1 (2.11, #21): hidden AI-aimed instructions that ask for a marker; flagged when the marker appears in text the student added, ignoring whitespace; a flag, never a finding |
| 19 | The log records each code cell's language: the notebook's language on open plus an event when it changes, with cell magics read from the source (task 5.5, #55); waits on monorepo request 9 |
| 17 | The server reports disk changes through Jupyter Server's event stream, not polling |
| 16 | Approved dependencies: `watchdog`, `@jupyterlab/statusbar`, `@jupyterlab/apputils` (#54) |
| 7 | The VS Code recorder's pure helpers are imported from the submodule like log-core, never copied |
| 6 | Real-time collaboration must be off for v1; the recorder refuses to record while it is on (#51). Group work is a separate future project, highlighted in `docs/team-tasks.md` |
| 15 | The analyzer shows replayed notebooks with JupyterLab's own notebook components, embedded in its replay view the way Monaco is |
| 1, 10 | Record each cell run as a new `cell.execute` event, with a digest of its outputs, never their content |
| — | Students install, enroll once, and create the Otter zip. Nothing else |
| — | Contributor tracking is required |
| — | Every cell run auto-saves the notebook; every heartbeat is logged |
| — | Record with maximum granularity: letter by letter, with no avoidable delay |
| — | The VS Code recorder is the main reference |
| — | Provisional rolling seals are accepted for Otter submissions |
| — | A failed `.slog.meta` write never blocks recording; it is retried (#67, confirmed 2026-12-04) |
| — | `` in cells is kept as is, and staff distribute notebooks with `
` line endings (request 2; the project lead confirmed the finding 2026-12-04) |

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
7. Are any assignments already using hidden instructions aimed at AI tools (honeypots)? Could
   we see examples, and is "the marker appears, ignoring whitespace" the right match rule?
8. How are distributed notebooks produced (Otter Assign, on which operating system)?
   Provenance needs nbformat 4.5 or later and `\n` line endings: JupyterLab misplaces
   students' edits in cells containing Windows `\r\n`.
9. Is `jupyter-collaboration` installed in the course image? Recording requires it off for v1.

### For DataHub support

1. How does a package get into a course image?
2. Does `~/.local/share/jupyter` persist between servers?
3. What exactly can the course-staff role access?
4. Can `watchdog` be added to the course images? `provjup` installs it.

### For the monorepo owner

Requests 1 to 12 in [`monorepo-owner-requests.md`](monorepo-owner-requests.md), plus B7
(`'jupyterlab'` in `HostInfo.editor`). Epic #10 groups them by package. Requests 2 to 6, 8
and 9 already carry the project owner's decisions for the owner to approve; 1, 10, 11 and 12
need the owner's answer, and 7 is not urgent.

### Not yet verified

- **Built for JupyterLab 4.5 and later.** The build asks for the 4.5 versions of JupyterLab's
  shared packages, because `@jupyterlab/builder` 4.5 and `node_modules` resolve to 4.5 or later.
  On 4.4.5 the console warns, and the extension works only because JupyterLab falls back to its
  own copies. Building with `@jupyterlab/builder` 4.4 would fix it, but changes a dependency
  version, so it needs approval (9.2, #41).
- More than one browser tab on the same notebook: each tab starts its own session until Task 7.
- A real Otter export reaching Gradescope with `.provenance/` intact.
- `watchdog` notification speed on DataHub's NFS home directories. Checked in Task 6.
- Heartbeats in hidden browser tabs, and whether they keep idle servers alive. Checked in Task 6.
