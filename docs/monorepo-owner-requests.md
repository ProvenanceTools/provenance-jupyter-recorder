# Requests for the monorepo owner

Status: **ready to send**, 2026-12-04. First written 2026-10-30. **In review in the monorepo:**
B7 as PR #44; request 1 as PRs #45 (`log-core`), #46 (check 8) and #47 (the server stores view
shas), stacked; request 2 is answered by #45's vectors; request 6 as PR #51; request 9 as PR #52; request 7 as PR #56.

`provjup` is the JupyterLab recorder for Provenance. It targets Data 100, 101 and 102 on
Berkeley DataHub, with Data 100 first. It imports `log-core`, and the VS Code recorder's pure
helpers, from this monorepo as a git submodule rather than porting them. So every change below
has to land in the monorepo first, and format changes need your approval.

Today `provjup` records typing in notebooks and text files one keystroke at a time, along with
saves, selections, window focus, the installed extensions, signed checkpoints, pastes, external
changes on disk, terminals opened, a status item and degraded mode. It has been
tested in real JupyterLab 4.4.5 and 4.5.0, the versions Data 101–102 and Data 100 run. A student's
logs reach the Otter submission zip and replay exactly to the submitted notebook. Students can't
use it yet: the analyzer cannot read notebook recordings until requests 1 and 2 land, and check 8
must be deployed first.

Each request says what we ask, why, what the project owner (and, where noted, the project lead)
has already decided, what we need from you, and what it unblocks. Everything has a GitHub issue in
`provenance-jupyter-recorder`; epic #10 groups them by package.

## Summary, in the order we'd most like answers

| # | Request | Type | We need from you | Unblocks |
| --- | --- | --- | --- | --- |
| B7 | `'jupyterlab'` in `HostInfo.editor` | Format (already approved) | Merge PR #44 | `provjup` writing `host` instead of the deprecated `vscode` block |
| 1 | Notebook text view and check 8 | Format change | **Merge and deploy PRs #45, #46, #47** | **Any student use** |
| 2 | Text-view edge cases | Format decision | Answered by #45's vectors | Finalizing request 1 |
| 3 | `extension_hash` vectors and release hashes | Vectors, process | **Agreed; merge PR #48** | The rolling seal, and so submissions |
| 4 | Home-directory secret rule | Security policy | **Approved** (PR #49) | Enrollment |
| 13 | `nbgitpuller` updates explained like git | Analyzer | **Answered:** no analyzer change; recorder half approved with conditions | No false flags on assignment updates |
| 12 | JupyterLab AI extensions | Heuristic data | **Merge PR #50**; curate Jupyter AI 3.x | AI-tool flags for JupyterLab students |
| 9 | Each code cell's language | Format change | **Merge PR #52 first** | Highlighting non-Python cells (`provjup` #95) |
| 6 | `cell.execute` with an output digest | Format change | **Merge PR #51 after #52**; confirm `capped.inputs` is final | Recording cell runs (`provjup` #93, #94) |
| 5 | Analyzer notebook viewer from JupyterLab | New analyzer dependencies | **Approved by the project owner** (2026-12-27); exact list after a spike | Reviewing notebooks as students saw them |
| 7 | Shared package for the recorders' helpers | Refactor | **Answered:** the 8 paths are pinned (PR #56); the package is still open | Nothing urgent |
| 14 | `TextEncoder` in the shared helpers | Refactor | **Answered:** PR #57, stacked on #56 | `provjup` dropping its `Buffer` shim |
| 15 | Files open in a tab that change on disk (6.4) | Recorder design | **Answered:** option B; sequences in #102 and #103, test bundles in #104 | External changes in `provjup` |
| 17 | Otter's zip read by a direct upload | Analyzer question | **Answered:** every upload route reads `.provenance/`; two checks for us | The Gradescope and `provgate` run (9.3) |
| 16 | Check 7 after an `fs.external_change` | Analyzer | **Confirmed;** fix sent as monorepo PR #63 | Saves after an outside change actually checked |
| 18 | `machine_id` can be confirmed from a bundle | Privacy question | **Answered:** stays as is (a format change); keep computing it the same way | — |
| 19 | `build_diagrams.py` on Windows | Tooling | **Fixed:** monorepo PR #62 | Regenerating diagrams on Windows |
| 8 | Honeypot detection | Heuristic | **Declined** by the project leaders | — |
| 10 | Possible Windows bug in VS Code's `extension_hash` | Question | **Answered:** no bug | — |
| 11 | `provjup` on `/architecture` | Docs | **Sent:** monorepo PR #58 | An up-to-date map |
| 20 | A rolling-manifest vector with `role` | Vectors | Add the vector | Byte-for-byte checks of every recorder's rolling seal |
| 21 | A `.gitattributes` link reads as protective | Recorder bug (VS Code) | Fix, or tell us it is intended | No silent loss of the end-of-line protection |
| 22 | One file open in several browser tabs | **Format change** and analyzer | **Answered:** data model accepted with four design changes; analyzer in three phases | Clean replay when a student edits one notebook in two tabs (`provjup` 7.6) |

### Questions that need your answer

1. **B7, 1, 2:** may these land as proposed? (Request 1 is the one that unblocks students.)
2. **Request 3:** will you add the `extension_hash` vectors, and accept a pull request from
   `provjup`'s release step adding each release's hash to the allowlist? **Yes: monorepo PR #48.**
3. **Request 4:** do you accept the home-directory secret rule and its stated weaknesses? **Yes: PR #49.**
4. **Request 6:** should clearing outputs be its own event, and what cap on outputs per run?
   **Answered by PR #51:** its own event, and 32 digests.
5. **Request 9:** what field and event names for the cell language? **Answered by PR #52:**
   `doc.open.language` and `doc.language`.
6. **Request 10:** does a published VSIX contain subfolders under `dist/`, and should the VS Code
   hash use `/` on every platform? Is `localeCompare` acceptable for VS Code? **No subfolders:
   no bug, and the code stays as it is.**
7. **Request 11:** do you want the `/architecture` update from us as a pull request? **Yes.**
8. **Request 13:** is classifying `nbgitpuller` deliveries in the analyzer the right place for it? **No: see
   request 13 for the recorder conditions.**
9. **Request 17:** when a student submits through Otter and Gradescope, which analyzer path reads
   the zip: the git path's `selectBundleEntries`, or `loadBundle` directly?
10. **Request 16:** should check 7 seed its replay from `new_content`?
11. **Request 20:** will you add a rolling-manifest vector whose files carry `role`?
12. **Request 21:** should VS Code report a linked `.gitattributes` as not protective?
13. **Request 22:** may log-core gain an optional `tab` field and the four events below? Who
    builds the analyzer side, and in what order? **Answered: accept the data model (option A),
    with four design changes, and build the analyzer in three phases.**

---

## B7. `'jupyterlab'` in `HostInfo.editor`

**Already approved; in review as monorepo PR #44.** Issue #11.

**Where it stands** (checked with you at `fe3a290b`):

- `HostInfo.editor` is `'vscode' | 'jetbrains' | 'neovim'` as a TypeScript type only
  (`events.ts:36`). Nothing in `log-core`, `analysis-core` or the server checks the value at
  runtime, so a bundle with `editor: 'jupyterlab'` already loads and validates. What blocks
  `provjup` is its own TypeScript build.
- Nothing reads `host.editor`, or `recorder.extension_id`, today. So B7 does not make the analyzer
  show which editor recorded a session, and we are **not** asking for that: it isn't needed for v1.
- Until B7 lands, `provjup` writes the deprecated `vscode` block in `session.start`, filled with
  JupyterLab's version.

**The change:**

- `events.ts:36`: add `'jupyterlab'`, and update the comment above it, which still says `provjet`
  and `provnvim` "have to pretend into a field named `vscode`".
- **No format version bump** (decided by the project owner, 2026-12-04): it only adds a value,
  and older analyzers already accept it because nothing validates it.
- No test-vector change, since no vector covers `host`. Add one small `log-core` test so the
  accepted values are pinned.
- No `/architecture` change for this: the page doesn't list editor values.

**What `provjup` does once it lands** (decided by the project owner, 2026-12-04): write
`host: { editor: 'jupyterlab', editor_version, editor_build: '', platform }` and **drop the
`vscode` block** entirely. That goes one step further than the VS Code recorder, which still writes
both during the reader-before-writer migration; nothing reads `vscode` either, so dropping it
breaks no reader.

## 1. Notebook format additions

**Problem.** A `.ipynb` file's bytes change whenever a cell runs, because it stores outputs and
metadata. Comparing recorded edits with those bytes would make every notebook look edited
outside the recording.

**Proposal.** Record a plain-text view of the cell sources:

```text
# %% [code] id=a1b2c3
import numpy as np
# %% [markdown] id=d4e5f6
## Question 2
```

Agreed with you on 2026-12-04:

| Package | Change |
| --- | --- |
| `log-core` | Optional `view?: 'ipynb-source-v1'` on `DocOpenPayload`. Nothing rejects unknown payload keys, so current analyzers accept it and ignore it |
| `log-core` | The `ipynb-source-v1` projection with test vectors, including `\r\n` and a lone `\r` (request 2). It reads a notebook's string or bytes (strict UTF-8, a leading BOM dropped). `provjup` then imports it and deletes its own `text-view.ts` and `view-save.ts`. The parser from the view back to cells moved to request 5, where the viewer needs it |
| `analysis-core`, server | Check 8 compares view hashes for `view`-tagged paths, under the rules below |

**Dropped: a view sha256 per `.ipynb` in the signed manifest** (decided 2026-12-04; issue #13
closed). Check 8 never needs a hash someone else computed. At ingest it has the submitted
notebook's bytes (`parse-bundle.ts`), so it computes the view sha itself with the projection and
stores it next to the per-file hashes ingest already keeps. Re-runs after the source is stripped
reuse the stored value. The signed field could only have helped submissions ingested before that
storage existed, and no Jupyter submission can be one. Non-final rolling seals are ignored in
favour of the real bytes anyway, and the tamper check keeps comparing raw bytes to the manifest's
sha256, unchanged. So the field would have been a signed format addition that nothing reads.

**Check 8's rules for notebook views:**

- **Which paths are views:** those whose `doc.open` events carry `view`. If a path's `doc.open`
  events disagree about `view`, the verdict is `unknown`, not `mismatch`: never invent an
  accusation.
- **A submitted notebook that can't be projected** (missing cell ids, nbformat before 4.5,
  corrupt JSON): `unknown`, with the reason, not `mismatch`.
- **Storage:** view shas under their own key, next to `submitted_shas`, not mixed into it, so each
  stored value keeps one meaning and existing rows are unchanged.

**No other check changes.** Check 7 (replaying edits to each saved hash) works as it is, because
every hash in `provjup`'s log refers to the view.

**No version bump** (decided 2026-12-04): the field is optional and nothing rejects it.

No new event types are needed. The full draft definition is in `provjup`'s `README.md` under
"Notebook text view". `provjup` already records this way, and its tests replay recorded edits to
exactly the view of the notebook JupyterLab saved.

**Ship order.** The check 8 change must deploy before any `provjup` release. Current analyzers
ignore `view`, so they would compare raw `.ipynb` bytes and flag every Jupyter student.

**In review** (opened 2026-12-03, stacked): monorepo PR #45 (`log-core`: the field, the
projection, the vectors), #46 (`analysis-core`: check 8, with the `/architecture` update) and #47
(the server stores view shas next to `submitted_shas`). Issues #12 and #14.

**Checked against `provjup`** (2026-12-03): every pinned view and sha256 in #45's
`notebook-view.test.ts`, and every error case, gives the same result from `provjup`'s current
projection. So switching to `log-core`'s changes no recorded hash. The one difference: #45 accepts
a notebook with a leading BOM when given bytes, where `provjup` (given text) reads it as
`not_a_notebook` and falls back to the in-memory view's hash. Passing bytes after the switch
removes it.

**Ship order for `provjup`:** no build that records notebooks is released until #46 and #47 are
deployed on the analyzer the courses use.

## 2. Text-view edge cases

**Answered by monorepo PR #45** (2026-12-03): its vectors pin all three decisions below
(`\r\n` and a lone `\r` kept, a lookalike header not escaped, no view without cell ids). They are
final once #45 merges. `provjup` keeps refusing notebooks without cell ids or with duplicate ids.

The view is hashed, so one different character changes the result. These need fixed answers
before the format is finalized.

| Case | Problem | Decision |
| --- | --- | --- |
| Notebooks older than format 4.5 | They have no cell ids, which the view requires | **A hard limit (project owner, 2026-11-13).** Provenance supports nbformat 4.5 or later only; staff control this when creating assignments |
| A cell containing a line like `# %% [code] id=x` | It looks like a cell boundary. With the JupyterLab viewer (request 5), the analyzer would split that cell in two | **No escaping (project owner, 2026-11-13).** Hashes are unaffected, since both sides build the same text. The view parser treats only lines that exactly match the header format as headers; in the rare case of a lookalike line, the viewer may show one cell as two. Escaping would make the logged text differ from what the student typed |
| `\r\n` inside a cell | Line endings produce different hashes for the same text | **No conversion, a special case (project owner, 2026-11-13; finding confirmed by the project lead, 2026-12-04).** Keep `\r` as an ordinary character and split lines only on `\n`, which is what `analysis-core`'s `applyDocChange` already does. Pin it with a vector containing `\r\n` and a lone `\r` |

**The line-ending test** (2026-11-13, JupyterLab 4.5.0, no real-time collaboration). A notebook
whose cells contained `\r\n` and a lone `\r` was opened, saved, edited by real key input and saved
again, with `provjup` recording:

- JupyterLab's notebook model keeps every `\r`, and saving writes them back unchanged.
- The editor drops them, so the student sees plain lines.
- **Typing in such a cell corrupts it.** The editor applies each edit at its own offset, which is
  one character off for every `\r` before the cursor. The student saw `w = 4 # edited` and
  `v = 5`; the file got `w =  # edited` and `v = 54`. This is JupyterLab's bug,
  jupyterlab/jupyterlab#14715.
- **`provjup` recorded it faithfully.** The chain validates, replaying the log reproduces the saved
  file exactly, and both save hashes match.

So converting line endings would make the log differ from the saved file for no gain. Staff will
distribute notebooks with `\n` line endings only, and the analyzer viewer notes cells that opened
with `\r`.

**Approval needed:** the three answers above, or better ones.

## 3. `extension_hash` vectors and release hashes

**Agreed (2026-12-03): in review as monorepo PR #48**, with the vectors (including
`non_ascii_order`) and the rules for a release's allowlist pull request in the header of
`update-extension-hash-allowlist.mjs`. `provjup`'s Python hash passes every vector in draft PR
#91; once #48 merges, the fixture is regenerated with `make vectors`.

**Problem.** `extension_hash` fingerprints the installed extension by hashing every file in sorted
path order. `provjup` computes it in Python, the only format algorithm outside `log-core`, but
`tools/export-conformance-vectors.ts` exports no vectors for it. The recorders also sort
differently:

| Implementation | Sort |
| --- | --- |
| VS Code and `update-hashes` | `localeCompare` |
| `provjet` | Ordinal |
| `provnvim` | Byte order |

**Decided by the project owner (2026-11-13):**

- **Sort order:** byte order of each file's relative path, as UTF-8 with `/` separators on every
  platform, so the hash is the same on Windows, macOS and Linux. The other recorders stay as they
  are, because changing their sort would change their released hashes.
- **Release hashes:** each `provjup` release's hash reaches `known-good-extension-hashes.json`
  through `provjup`'s own release step. It computes the hash with the same tested code the
  recorder uses and opens a pull request to the monorepo. `update-hashes` stays as it is.

**Builds are pinned.** `provjup` is built with exactly JupyterLab 4.4.5 and pinned build tools, so
that a release's files, and therefore its hash, don't depend on who built it.

**Checked early (2026-12-03), and not yet true.** Two wheels built from fresh clones at different
paths gave different hashes: webpack's module id for the container entry depends on the build's
absolute path, which changes `remoteEntry.<hash>.js` and the `package.json` naming it. A rebuild at
the same path gave the identical hash. A Windows build also writes `static\remoteEntry…` in
`package.json`. So releases are built in one fixed environment and directory, and the hash is
taken from the wheel that is published. Removing the path dependence would be a build change, for
the project owner to decide.

**Accepted by the monorepo owner for v1 (2026-12-03):** one fixed environment, hash what you
publish. Every student installs the same published wheel, so every student reports the same hash.
To make the hash reproducible from the tag, as #48's rules require, each allowlist pull request
names:

- the build container image, by digest, not tag;
- the build directory;
- the JupyterLab and build-tool pins.

**The value is `extension_hash` over the labextension tree the published wheel installs**
(`share/jupyter/labextensions/provjup/`), computed with the same code the recorder runs, never the
sha256 of the `.whl` file; otherwise no student would ever match it. The release script must say
so explicitly. Releases are built on Linux, also because a Windows build writes a backslash into
`package.json`. Making the build path-independent is optional: issue #92.

**Approval needed:** vectors pinning byte-order sorting (including a path with capitals, `_`, `-`
and a subfolder), and accepting release-step pull requests to the allowlist. Issues #15 and #18.

## 4. Secret rule wording

**Approved (2026-12-03): monorepo PR #49** words key-management §4.4 and §9 as proposed below.
Issue #20 is closed. `provjup` follows it in #90: the store and its permission tests.

**Still on the request 4 checklist:** a test that the secret never appears in log or bundle bytes,
once enrollment (8.4) exists.

**Problem.** `docs/key-management.md` §4.4 says the student master secret lives only in the OS
credential vault and "never leaves the machine". DataHub runs in the browser and has no vault.
Contributor tracking is required, so the secret is still needed.

**Proposal.** Allow this rule for browser-hosted recorders:

- At rest, the secret never leaves the student's home directory. It is a `0600` file in a `0700`
  folder under the Jupyter data directory, outside every assignment folder.
- It never enters a workspace, `.provenance/`, a log, a bundle or browser storage.
- The browser holds it in memory only while deriving the student key, because all signing runs in
  the frontend.

Enrollment and key derivation are unchanged, so this is not a format change. Students enroll with
Google as they do in VS Code.

**Known weaknesses to accept:**

- Anything running as the student can read the file, including code in a notebook.
- Teachers and TAs have `access:servers` on the target courses, and admins can reach home
  directories, so they could read the file and sign as that student.

**Decided by the project owner (2026-11-13): propose the home-directory file,** with the
weaknesses stated openly in the docs. It adds no student step. A leaked secret allows logs forged
in that student's name, but not access to their Google account or other data. Signing in with
Google every session was rejected because it adds a student step each time.

**Approval needed:** updated §4.4 and §9 wording, and acceptance of these weaknesses. Issue #20.

## 5. Analyzer notebook viewer built from JupyterLab

**Decided by the project owner (2026-11-13):** the analyzer shows replayed notebooks with
JupyterLab's own open-source notebook components (BSD-3-Clause), embedded in the replay view the
way Monaco is (`packages/analyzer/src/views/replay/MonacoMount.tsx`, lazy-loaded as its own
chunk). Notebooks then look in the analyzer as they did to the student. Any fallback to one Monaco
editor per cell goes back to the project owner.

**What it needs from the monorepo:**

- **New analyzer dependencies:** JupyterLab notebook, CodeMirror and rendermime packages, and
  Lumino, as published npm packages with no fork. The exact list comes from a spike. They are
  lazy-loaded, so only notebook replay pays for them. License notices are needed.
- **A view parser in `log-core`,** the inverse of the request 1 projection, with vectors, so the
  analyzer and the recorder agree on cell boundaries. Moved here from request 1 (2026-12-03): it
  is not in #45, and only the viewer needs it.
- **The replay overlays** (gutter decorations, line hover, cursor marker, contributor ribbons)
  ported from Monaco to each cell's CodeMirror editor.

No format change beyond request 1. Output content is not recorded, so the viewer shows code and
Markdown, plus run markers from `cell.execute` (request 6), with code highlighted in each cell's
recorded language (request 9) and Python as the fallback.

**Approval needed:** the new analyzer dependencies and their bundle size. Issue #17.

**Approved by the project owner (2026-12-27):** the JupyterLab notebook, cells, CodeMirror,
rendermime and Markdown-parser packages, Lumino and the JupyterLab theme CSS, with what they pull
in, all as published npm packages. A spike still settles the exact list: whether `cells` plus
`codemirror` is enough without the full `notebook` package, which 4.x version, and the bundle size.

## 6. A `cell.execute` event for cell runs

**Decided by the project owner and project lead (2026-11-13):** record each cell run, with a
**digest** of its outputs, so the analyzer can show when a student ran code and whether the
results changed. Output content is never recorded: it can be large and can contain personal data,
and stored bundles keep no source files anyway.

**Why a new event.** `terminal.command` has a similar shape, but the `no_intermediate_errors`
heuristic reads it as shell commands; mixing cell runs in would change that flag's meaning.

**Draft payload** (names and shapes for you to finalize):

| Field | Meaning |
| --- | --- |
| `path` | The notebook, relative to the assignment root |
| `cell_id` | The cell that ran; matches its header in the `ipynb-source-v1` view |
| `source_sha256` | Hash of the cell's source when it ran, tying the run to the replayed view |
| `execution_count` | The kernel's run counter, or `null` |
| `started_t` | Monotonic ms when the run was scheduled; the envelope's `t` is when it ended |
| `status` | `ok`, `error`, or `aborted` (interrupted, kernel restarted, or never finished) |
| `error_name` | The exception name, such as `ZeroDivisionError`, on error only. Not the message, which can contain data |
| `outputs` | One digest per output: `output_type`, MIME types, byte size, and `sha256` of the output as nbformat JSON. Capped at a fixed number of entries, with a flag when capped |

One event per cell, so "run all" produces one per cell. Outputs are hashed when the run ends,
never on the keystroke path.

**Also possible later:** when a submission includes the `.ipynb`, ingest could compare its outputs
with each cell's last recorded digest, before the source files are stripped. A mismatch would show
outputs that no recorded run produced.

**Needs:** the event type and payload in `log-core` with vectors, analyzer support (run markers in
the notebook viewer, request 5), and an `/architecture` update.

**Questions for you:** should clearing outputs be its own event, and what cap on output entries
per run? Issue #56.

**Answered (2026-12-04): in review as monorepo PR #51**, with vectors (`cell-execute.json`).
Where it differs from the draft above:

- Clearing outputs is its own event, `cell.outputs_clear { path, cell_ids }`.
- The cap is 32 digests. `output_count` is always the full count, and there is no separate
  "truncated" flag.
- `source_sha256` is sha256 of the cell's source as UTF-8: the text the `ipynb-source-v1` view
  puts under the cell's header.
- Each digest is computed once, when the run ends. JSON MIME values (`application/json`,
  `application/*+json`) stay arrays, and error tracebacks stay lists.
- A new knob, `policy.capture.cell_execute`, on by default, gates both events.

**Built in `provjup`** as drafts #93 (payloads and vectors) and #94 (wiring), against #51's head.
Both stay drafts until #51 merges; then the fixtures are regenerated with `make vectors`. Checked
in JupyterLab 4.4.5. An interrupt (`KeyboardInterrupt`) and a cell skipped by "run all" after an
earlier failure are recorded as `aborted`.

**Owner's reply (2026-12-04):** the choices above are approved: `aborted` for interrupted,
skipped and dropped runs; `source_sha256` over the source the kernel received; the rename
limitation documented in #94; and the merge order #51, #93, #94. The `capped` vector overwrote its
inputs; #51 now exports them as `capped.inputs`. Once that is pushed, `provjup` regenerates the
fixture and reads `capped.inputs` instead of rebuilding the inputs from the exporter.

## 7. A shared package for the recorders' pure helpers

**Decided in `provjup` (2026-11-13, decision 7):** `provjup` imports the VS Code recorder's pure
helpers directly from the submodule, the same way it imports `log-core`, instead of copying them:
`events/paste-classifier.ts`, `paste-payload.ts`, `inline-content-limits.ts`,
`external-change-content.ts`, `external-change-detector.ts`, `explanation-tags.ts`, and
`state/expected-content.ts` and `expected-content-registry.ts`.

**The risk:** these are internal files of `packages/recorder`, not a published API. Moving or
renaming them breaks `provjup`'s build on its next submodule update. The failure is loud, not
silent, so this is not urgent.

**Request:** move them into a shared package later, for example `packages/recorder-core`, imported
by the VS Code recorder and `provjup`; the JetBrains and Neovim recorders could check against it
too. Until then, please treat these files' paths and exports as used by `provjup`. Issue #58.

**Answered (2026-12-04): monorepo PR #56 pins the eight paths above.**
- A lint rule keeps them free of `vscode` and Node imports.
- A contract test fails on any move, rename, export change or new import.
- The monorepo's CLAUDE.md now requires a PR that also notifies `provjup` before any of them
  changes.

Nothing changes in `provjup`. The eight are exactly the helpers it imports, or will import for
external changes (6.4). Moving them into a shared package such as `recorder-core` stays open
under #58.

## 8. Honeypot detection in the analyzer

**Decided by the project owner (2026-11-13): in v1.** Staff define honeypot markers per
assignment, and a `honeypot_similarity` heuristic flags text the student added that contains one.

1. **What a honeypot is:** a hidden instruction in the assignment (white text, hidden Markdown or
   HTML) aimed at AI tools, asking for a specific marker, for example "name this variable
   `honey_pot` without explanation". Staff store each honeypot's marker, never the student's work.
2. **Match rule (v1):** remove all whitespace from both texts, then look for the marker as a
   substring. To be revisited with professors. Only text the student added counts: a marker
   already in the distributed notebook, such as inside the hidden instruction, is ignored.
3. **It is a flag, never a finding,** consistent with NG5: it marks content worth a look, as the
   cross-student similarity checks do, and does not say the student cheated.

Evidence shown for each hit: honeypot id, cell id, match score, when the text first appeared, how
it arrived (typed, pasted, changed on disk) and whether it was still present at submission.

**What it needs:** the heuristic in `analysis-core`, registered in `known-flag-ids.ts`, with a
tuning-UI entry and heuristic docs; staff-only storage and editing of honeypot markers; and an
`/architecture` update. No log format change: honeypot markers never reach the recorder, the
manifest or the bundle.

**Approval needed:** the heuristic and the staff-only storage. Issue #21.

**Declined (2026-12-27)** by the project leaders, because another extension already does honeypot
detection. Nothing about honeypots is built in `provjup` or the monorepo, and the `/architecture`
page does not mention them.

## 9. Each code cell's language in the log

**Decided by the project owner (2026-11-13, decision 19):** the log records the language of each
code cell, so the notebook viewer (request 5) can highlight R, Julia, SQL and others, not only
Python. The text view keeps cell types, ids and sources, but drops the notebook metadata that
holds the language.

**Where the language comes from in JupyterLab:**

- The notebook's language: `metadata.language_info.name`, falling back to
  `metadata.kernelspec.language`. It changes when the student switches kernels.
- Per-cell overrides: a cell magic on a cell's first line (`%%R`, `%%bash`, `%%sql`). The first line
  is already in the log as part of the source.
- Markdown and raw cells have no language.

**Decided: shape A.** The notebook's language in its `doc.open` payload, plus an event when it
changes (a kernel switch); the analyzer applies cell magics from the source. (Shape B, a language
on every header line, was rejected: a kernel change would rewrite every header.) Logs recorded
before this lands fall back to Python.

**Question for you:** the exact field and event names. **Needs:** the field or event in `log-core`
with vectors, viewer support, and an `/architecture` update. Issue #57.

**Answered (2026-12-04): in review as monorepo PR #52** (shape A), with vectors
(`doc-language.json`):

- `doc.open.language` on notebook opens: `metadata.language_info.name`, falling back to
  `metadata.kernelspec.language`, verbatim. The key is left out when neither exists, never
  `null`.
- `doc.language { path, language }` on a kernel switch. An explicit `null` means the new kernel
  reports no language. It is a floor kind, with no capture setting.
- Cell magics are not recorded separately: they are already in the source.

**Built in `provjup`** as draft #95, against #52's head, and checked in JupyterLab 4.4.5. #52 is
independent of #51, so #95 is not stacked on #93 and #94.

## 10. Possible Windows bug in the VS Code recorder's `extension_hash`

**Noticed while settling request 3; not confirmed.** `packages/recorder/src/commands/
extension-hash.ts` hashes each file's relative path exactly as `path.relative` returns it: `\` on
Windows (`activation\course-keys.js`), `/` on macOS and Linux. The path bytes go into the hash, so
if the installed `dist/` has any subfolder, a Windows student's hash differs from the one
`scripts/update-extension-hash-allowlist.mjs` computes on macOS or Linux, and the
`extension_hash_mismatch` heuristic would flag every such student as running a modified recorder.

**It may not happen in practice.** The release build bundles into a single `dist/extension.js`. But
`build:prod` does not clear `dist/` first, and `.vscodeignore` does not exclude its subfolders, so
leftover `tsc` output (`dist/activation/`, `dist/commands/` and others) could be packaged.

**Questions for you:**

1. Does a published VSIX contain subfolders under `dist/`?
2. If so, should the hash use `/` on every platform? That changes Windows hashes for future
   releases only.
3. `localeCompare` depends on the ICU version and locale. Is that acceptable for VS Code, given that
   `provjup` pins byte order (request 3)?

Issue #59.

**Answered (2026-12-27): no bug.** A packaged VSIX's `dist/` holds only `extension.js` and
`extension.js.map`, because the bundle step deletes `dist/` before building, so the hash has no
paths with separators to disagree on. The code stays as it is.

## 11. Put `provjup` on the `/architecture` page

**Why:** the monorepo's `CLAUDE.md` requires `/architecture` to be updated whenever a recorder's
activation, signal capture or failure handling changes. `provjup` now does all three, but the page
still shows the JupyterLab recorder only as a roadmap idea. No code change: diagram sources,
regenerated SVGs and node details.

**What the page should show now:**

- **Ecosystem:** a `provjup` cluster. It imports `log-core` and the VS Code recorder's pure helpers
  through the `vendor/provenance` submodule, with **no port**; a TypeScript frontend records, and a
  Python server extension only moves bytes; it adds its tree hash to the allowlist through its
  release step.
- **Signals captured:**
  keystroke-level notebook and text-file edits through the `ipynb-source-v1`
  view, saves, selections and window focus, `terminal.open`, `terminal.command` for bash terminals
  (through server-side shell integration; other shells record `shell_integration: false`),
  pastes, `fs.external_change`, `ext.snapshot` of lab and server extensions, and signed checkpoints every 100
  entries.
- **Activation and failure handling:** activation on a Manifest 2.0 chain; refusing documents
  shared through real-time collaboration; a status item; degraded mode when the log can't be
  saved (critical events only, as in VS Code, but entered on a full disk or an 8 MiB backlog
  rather than the first failed request).
- **Submission path:** `.provenance/` travels inside the Otter zip to Gradescope, then `provgate`.
- **Roadmap:** `jupyter` moves from "future fourth host" to "in development; imports `log-core`
  instead of porting it".

| Diagram | Change |
| --- | --- |
| `ecosystem.dot` | Add the `provjup` cluster above |
| `roadmap.dot` | `jupyter` in development, no port |
| `master.dot` | `edt`: add JupyterLab |
| `recorder.dot` | The host layer gains JupyterLab; paste, external-change and git signals come later (tasks 6.3, 6.4, 8.2) |

Each new or renamed node needs its detail in `content/nodes/<diagram>.ts`, or
`nodes.coverage.test.ts` fails.

**One correction on the page today:** `content/nodes/ecosystem.ts` says "producer identity is
carried in `session.start.recorder.extension_id`, so the analyzer tells hosts apart". Nothing in
`analysis-core`, the analyzer or the server reads `extension_id` (see B7), so that sentence should
change.

**Question for you:** do you want this from us, as a pull request, or will you make it yourself?
Issue #19.

**Answered (2026-12-27): `provjup` sends it,** as a PR against `main`: sent as monorepo PR #58 (2026-12-27). The owner's notes for
passing review:

- Diagram sources are in `tools/architecture/dot/`; node details in
  `packages/analyzer/src/views/architecture/content/nodes/<diagram>.ts`, keyed by the bare dot
  node name; plate titles, captions and bands in `layout.ts`. `content/nodes.ts` is generated:
  never edit it by hand.
- Regenerate the SVGs with `python3 tools/architecture/build_diagrams.py` (needs Graphviz) and
  commit them with the `.dot` changes. Run the analyzer suite: `nodes.coverage.test.ts` fails on a
  node without a detail, or a detail left for a removed node.
- Show only what has shipped as current. Terminals (with commands in bash), the status item,
  degraded mode, pastes and external changes have merged (2026-12-31); git signals stay planned
  (8.2).
- No honeypots anywhere (request 8 was declined). Describe the shared helpers as the eight files
  pinned in #56 (`shared-helpers.contract.test.ts`), not a `recorder-core` package.
- After it lands, the monorepo's rule applies to `provjup` too: any change to the JupyterLab
  recorder's activation, signal capture or failure handling updates the page in the same PR.

## 12. Recognize JupyterLab AI extensions

**In review as monorepo PR #50 (2026-12-03).** The curated list gains `@jupyter-ai/core`,
`jupyter_ai`, `@notebook-intelligence/notebook-intelligence` and `notebook_intelligence`, and the
tokenizer splits on `/` and `@`. `provjup` records ids exactly as installed: labextensions by npm
name, server extensions by Python module name, matched exactly and case-sensitively.

**Checked against a real install (2026-12-03),** with `provjup`'s wheel and JupyterLab 4.4.5 on
Linux, reading what `GET /provjup/extensions` reports (the snapshot's ids, unchanged) and
classifying each id with #50's code:

- **Jupyter AI 2.31.7:** `@jupyter-ai/core` and `jupyter_ai`, both on the course list: two
  `ai_extension_active` flags at the curated tier, as #50's test expects.
- **Jupyter AI 3.2.0, the current release, also installs on 4.4.5, and none of its ids is on the
  list.** It splits into many packages: labextensions `@jupyter-ai/acp-client`,
  `@jupyter-ai/chat-commands`, `@jupyter-ai/persona-manager`, `@jupyter-ai/router`,
  `@jupyter-ai-contrib/live-content`, `jupyterlab-ai-commands`, `jupyterlab-chat-extension`,
  `jupyterlab-commands-toolkit`, `jupyterlab-diff`, `jupyterlab-cell-input-footer-extension`; server
  extensions `jupyter_ai_acp_client`, `jupyter_ai_chat_commands`, `jupyter_ai_persona_manager`,
  `jupyter_ai_router`, `jupyter_ai_tools`, `jupyter_live_content`, `jupyter_server_mcp`,
  `jupyterlab_chat`, `jupyterlab_commands_toolkit`. Eleven are caught only at the token tier
  (confidence 0.6, "id contains 'ai'"). The other eight (the chat, diff, cell-input footer,
  commands toolkit and MCP packages, and `jupyter_live_content`) are not caught. The owner decides
  which to curate.
- **DataHub images** (Data 100, 101, 102 and the general image, 2026-12-03): no AI assistant is
  installed. One tool to know about: `jupyterlab-a11y-checker` (0.2.6 on Data 100, 0.1.3 on Data
  101, 0.2.2 on the general image) has an "AI Assistance" feature: a student can configure an LLM
  endpoint and API key in its settings to generate accessibility fixes. It is labextension-only,
  id `jupyterlab-a11y-checker`, with no server extension, and #50's classifier doesn't flag it.
- `provjup` itself appears twice, as a labextension and as a server extension, both with id
  `provjup`; so does any tool shipping both halves under one name. Harmless for this check.

**Still to do in `provjup`:** a bundle test showing a Jupyter AI 2.x install produces the two
flags, once the rolling seal (7.3, 7.4) makes a real bundle.

The original request, for the record:

**Problem.** `provjup`'s `ext.snapshot` lists labextensions by npm name and server extensions by
Python name, because a JupyterLab AI tool usually ships both: jupyter-ai is `@jupyter-ai/core` plus
`jupyter_ai`. The analyzer's AI-extension check
(`analysis-core/src/extensions/detect-ai-extension.ts`) only knows VS Code ids:

- No JupyterLab id is in the curated set or in `ai-extension-list.json`.
- The tokenizer splits on `.`, `-` and `_` only. `jupyter_ai` matches the `ai` token, at the weaker
  token tier, but `@jupyter-ai/core` becomes `@jupyter` and `ai/core` and matches nothing.

**Proposal.** Split ids on `/` and `@` as well, and add the known JupyterLab AI tools to the curated
set, for example `@jupyter-ai/core` and `jupyter_ai`. No format change: `ext.snapshot` already
allows any id string.

**Approval needed:** the tokenizer change and the curated entries.

## 13. Explain `nbgitpuller` updates like git

**Answered (2026-12-03): no analyzer change for now; the recorder half is approved, with
conditions.**

The solo-scope extension is declined:

- The analyzer clears a change only when its bytes exactly match work a different verified student
  recorded. A staff fix never matches, so it would at best be classified as `git_unrecorded_in`
  ("git-delivered, nobody recorded it"), which deliberately overrides the `'git'` tag (decision
  D16). Today's suppressed `nbgitpuller` merges would become `external_edits` flags.
- It would break the guarantee that solo bundles are unaffected, for every recorder.
- `git.event` carries no author or commit message (the CPHS constraint), so "the author is
  `nbgitpuller`" can't be detected.

What already works for a solo student: a changed file tagged `explanation: 'git'` is not flagged
by `external_edits`. `provjup`'s batching is what makes the tag land.

**Conditions for the recorder side (tasks 6.4 and 8.2):**

- Emit the `git.event` before the file changes in each batch, and record the HEAD move (the new sha
  and its parents).
- Detect every `fs.external_change` the merge produces within 2,000 ms of that `git.event`,
  measured from the git event, not from the start of the batch.
- One git mark explains at most 64 distinct paths; beyond that, files are flagged, which is the
  safe failure. Tell the owner if a real course pull exceeds it.
- Log the old tab's **Revert** reload as an `fs.external_change`, never as one large student edit.
- Test with a real `nbgitpuller` re-click on JupyterLab 4.4.5: the `fs.external_change` events
  carry `explanation: 'git'`, and the bundle raises no `external_edits` flag.

**A known gap that stays:** `mass_external_replacement` ignores the git tag by design. A large
staff fix merged into a notebook can still flag there; the grader sees the `git.event` just before
it.

**Future design (needs the project owner):** recognizing course-delivered commits, for example from
a staff-provided list of distribution commit shas, would be a new classification with its own
design. Not part of this request.

The original request, for the record:

**Problem.** Data 100 hands out assignments as `nbgitpuller` links (its 2025 course sites do) that pull one course
repository (`DS-100/fa25-student`, with `hw/hw01`, `lab/...` and so on) into the student's home.
Staff push fixes during the semester, and each re-click merges them in. All three target courses
install `nbgitpuller` 1.2.2. We verified what happens, with `provjup` recording, in real
JupyterLab 4.4.5:

1. **`nbgitpuller` is git.** A re-click runs `git fetch`, commits the student's work ("Automatic
   commit by nbgitpuller"), then `git merge -Xours`. The notebook on disk ends up with both the
   student's work and the staff fix. `.provenance/` is untracked and never touched.
2. **The merged files change outside JupyterLab.** `provjup`'s external-change detection (task 6.4)
   will report them as `fs.external_change`. For a **solo** student, the only thing that explains
   them is the recorder's `explanation: 'git'` tag: the analyzer's git-delivery content
   classification only runs for collaborative scopes (`explanation-tags.ts` says so).
3. **That tag is timing-based, and git writes the files first.** It applies only when a git event
   was recorded within 2,000 ms *before* the change is detected. Watching a real `git merge`, the
   files changed about 1 ms before the branch ref, in every run; `.git/HEAD` itself never changes.
4. **The old tab makes it worse.** The link opens a new browser tab. Saving in the old one brings
   up JupyterLab's "File Changed" dialog. **Revert** reloads the merged notebook, which a recorder
   without 6.4 logs as one large edit by the student. **Overwrite** silently undoes the staff fix.

**What `provjup` will do:** report outside changes in short batches (about 100–200 ms), with any git
ref change in a batch reported first, so the git event lands before the file changes it explains
(tasks 6.4 and 8.2). This touches only outside-change events, never keystrokes.

**Request.**

- Treat `nbgitpuller` deliveries like git deliveries: extend the analyzer's git-delivery
  classification to solo scopes, at least for commits whose author is `nbgitpuller` or that come
  from the course's distribution repository.
- Confirm that `provjup`'s batching plus the existing tag is the right recorder-side half.

**Approval needed:** the approach. Issue #16.

---

## 14. `TextEncoder` in the shared helpers

**The problem.** `paste-payload.ts` and `external-change-content.ts` measured text with Node's
`Buffer.byteLength`, which JupyterLab's webpack does not provide, so `provjup` #96 carries a
small `Buffer` shim (`src/shims/buffer.ts`).

**Answered (2026-12-27): monorepo PR #57, stacked on #56.** Both files now use `TextEncoder` and
give identical byte counts. The exports and imports of the eight pinned files are unchanged,
and their lint rule now bans Node globals, so `Buffer` cannot come back. Once #57 merges,
`provjup` drops the shim, its test and its `webpack.config.cjs` line.

---

## 15. Files open in a tab that change on disk (6.4)

**The problem.** VS Code reloads a clean open file from disk at once. JupyterLab never does: the
tab keeps the old text, and at the next save JupyterLab asks **Revert** (load the disk version) or
**Overwrite** (keep the tab's). Until then the tab and the disk differ, and the student's
keystrokes are positions in the tab's text.

**Answered (2026-12-27): option B.** Record the change when the tab takes the disk version, not
when the watcher sees it. Option A (record at once, with a separate disk copy and tab copy in the
analyzer) needs a format change and touches `reconstructFile`, `reconstruct-segments`, check 7,
`findEditDerivedExternalChanges`, check 8's last-known state and the replay UI. If it is done, it
should be one change for both recorders, because VS Code has the same gap for dirty open files.
The owner asked `provjup` for the exact event sequence for each path, and a test bundle for each
that replays to the saved hashes.

**Proposed sequences.** Here `X` is the tab's text (which the log already describes), `Y` is the
file on disk, and `h()` is sha256 of the text, or of its `ipynb-source-v1` view for a notebook.
Files that are **not open in a tab** are unaffected: they get one `fs.external_change` as soon as
the watcher sees them, as in VS Code.

1. **Revert.** One `fs.external_change { operation: 'modify', old_hash: h(X), new_hash: h(Y),
   new_content: Y }`, emitted when the student chooses Revert. The tab's model then switches to
   `Y`; that replacement is not recorded again as a `doc.change`. The analyzer's copy and the tab
   are both `Y`.
2. **Overwrite.** Three events, in this order, when the student chooses Overwrite:
   1. `fs.external_change { old_hash: h(X), new_hash: h(Y), new_content: Y }`, so the log shows
      what was on disk. The analyzer's copy becomes `Y`.
   2. `doc.open { sha256: h(X), line_count, content: X }` (with `view` for a notebook) to
      re-anchor the analyzer on the tab's text. No `doc.close` comes first: the student did not
      close anything.
   3. `doc.save { sha256: h(X) }`, the save itself, which matches the re-anchored copy.
3. **Closed without saving.** `doc.close` when the tab closes. The file is then no longer open,
   so the ordinary path applies: one `fs.external_change` from `h(X)` to `h(Y)`.

**Limits we know of:**

- The time logged is when the student chose, not when the disk changed. The `fs.external_change`
  has no field for the earlier time; adding one would be a format change.
- If the disk changes several times before the student chooses, only the last version is
  recorded.
- A re-anchoring `doc.open` carries `content` only up to `MAX_INLINE_BYTES`, as every `doc.open`
  does. Past that, reconstruction of that file is already unavailable from its first `doc.open`.

**What we will ship with the browser side of 6.4:** a test bundle for Revert and one for Overwrite,
each replaying to its saved hashes through the real analyzer. They also check whether a mid-session
`doc.open` passes every validation check, which the owner has not confirmed. If it does not, we
will propose `doc.close` then `doc.open` instead, and ask again.

**Shipped (2026-12-27), #104:** both bundles were recorded live. Through analysis-core at fork
`597d793c`, checks 1 and 3 to 8 pass (check 2 is skipped: the dev course has no root key), and
`reconstructFile` matches every saved hash, so a mid-session `doc.open` needs no `doc.close`.
One point for the owner: check 7 doesn't use `new_content`, so after an `fs.external_change` it
skips the following saves instead of checking them. VS Code bundles behave the same.

## 16. Check 7 does not check saves after an `fs.external_change`

Found while running `provjup` #104's bundles through analysis-core at fork `597d793c`
(2026-12-27). Not specific to `provjup`: VS Code bundles behave the same way.

**What happens** in `verify-doc-save-hashes.ts`:
- An `fs.external_change` sets the file indeterminate and `externalChangeSinceSave`, and ignores
  the payload's `new_content`.
- The next `doc.save` hits the `externalChangeSinceSave` branch and is not compared.
- A later `doc.open` with `content` re-seeds the text but does not clear `externalChangeSinceSave`.

So in #104's Overwrite bundle (`fs.external_change, doc.open, doc.save, doc.change, doc.save`),
neither save is checked, and check 7 still passes, reporting "1 save(s) could not be
reconstructed". `reconstructFile` does use `new_content` and `doc.open`, and it matches all of
those saves, so the data is there.

**Proposal:** when `new_content` is present, seed the replay from it and keep checking, as
`reconstructFile` does. Clear `externalChangeSinceSave` when a `doc.open` re-seeds. This is
analyzer-only, with no format change. It makes check 7 stricter, so bundles that pass today could
fail, which is a reason to decide it rather than just merge it.

**Confirmed by the owner (2026-12-27).** It is worse than described: the first save after the
change isn't even counted in the "could not be checked" note. **Our task:** send the fix as a PR
against `main`. It must:
- skip the events `reconstructFile` skips (its D1 rules). Older recorders sometimes log the
  student's own save as an external change, with `new_content` read before the latest keystroke,
  and reseeding from that would fail an honest save;
- reseed only when `sha256(new_content) === new_hash`.

Newly checked saves can fail check 7 on existing submissions when they are recomputed.

**Sent (2026-12-27): monorepo PR #63.** It skips the D1 events (read from `buildIndex`), reseeds
only on a matching hash, and lets the first save after a reseed match either the disk version or
the editor's own one. A save matching neither is reported as not checked, never failed.

---

## 17. Which path reads an Otter zip?

Decision 4 puts `.provenance/` inside Otter's zip. analysis-core's `loadBundle` (`unzip.ts`) only
recognizes the seal and logs at the zip's top level (`SLOG_RE` is anchored, and
`parseRollingManifestFilename` sees the full name). Uploading Otter's zip as it is therefore fails
with `missing_manifest`. The git path's `selectBundleEntries` strips `.provenance/` and
whitelists by the seal, and it accepts the same folder: #104's bundles were built that way.

**Question:** for the Otter → Gradescope → `provgate` run (`provjup` task 9.3), which path does
the zip go through? If it is `loadBundle`, either `provgate` runs `selectBundleEntries` first, or
the loader learns the nested layout. Nothing changes in `provjup` either way.

**Answered (2026-12-27): no change needed.** A `.provenance/` zip works on every upload route:
- **`…/ingest:gradescope`:** Gradescope unzips each submission into `submission_<id>/`, and
  `stream-export.ts` passes it to `select-entries.ts`, which strips `.provenance/`.
- **`…/ingest` (direct upload):** since 2026-08, `services/ingest/repo-zip.ts` treats a zip with
  `.provenance/` entries as one bundle at the root.
- **`/local`:** `discoverRepoScopes`, the same code.

Only code calling `unzipBundle` directly needs the flat layout; use
`discoverRepoScopes`/`selectBundleEntries` first. **Our tasks:**
- Otter's `.provenance/` must contain a manifest (classic or rolling), or the scope is
  `no_seal` and isn't ingested. This needs the rolling seal (7.4).
- The assignment's submission type must not be `bundle_zip`; the default accepts it. This goes
  in the staff guide (9.6).

---

## 18. `machine_id` can be confirmed from a bundle

Both recorders set `machine_id = sha256(hostname + ':' + username + ':' + sessionId)`, and the
session id is in the same log. Anyone holding a bundle can therefore test guesses for the
hostname and user name. Those are often guessable (a student's login, `jovyan` on DataHub). This
is a question, not a request: is that acceptable, or should the hash use a secret salt, such as
one derived from the student key? Changing it would be a format change. `provjup` #104 avoided
the issue in its fixtures by stubbing the host facts.

**Answered (2026-12-27): it stays as it is.** It matters mainly for anonymised research datasets.
Nothing reads the field; the analyzer ignores it on purpose. Changing it would mean a version bump
in all three recorders. **Our task:** keep computing it the same way, so the recorders stay
compatible.

---

## 19. `build_diagrams.py` on Windows

Found while regenerating diagrams for monorepo PR #58:
- The script crashes decoding subprocess output unless it runs with `PYTHONUTF8=1`.
- Windows has no Helvetica, so every regenerated SVG shifts. Only the changed diagrams can be kept.

Optional to fix; noted in #58.

**Fixed in monorepo PR #62:** UTF-8 is explicit for reading and writing, and the output is LF.
Until it merges, use `PYTHONUTF8=1` and expect CRLF files; after it, the script needs Python
3.10+. Graphviz on Windows still lays out differently, so commit only the diagrams you changed.

---

## 20. A rolling-manifest vector with `role`

Found while porting the rolling seal's writer (`provjup` #116, task 7.4).

`rolling-manifest.json` pins a format 1.2 manifest, its canonical JSON and its signature. Its
`submission_files` have no `role`: the vector predates path scope. VS Code's
`io/rolling-seal-writer.ts` always writes `role` on every file, and so do the JetBrains recorder
and `provjup`. So no recorder's real output can be compared byte for byte with the vector, and
nothing shared pins the signed bytes of a manifest whose files carry roles.

A mismatch would not break a student's seal, since the analyzer verifies the signature over
whatever bytes the file holds. It would only mean the recorders' bytes differ for the same state.

**Today, `provjup` tests the writer in two halves:**
- given the vector's inputs and key, the manifest it writes equals the vector's with
  `role: "reviewed"` added to each file, and it writes exactly the bytes it signed;
- the vector's own manifest, signed through `provjup`'s import of log-core, reproduces the pinned
  bytes and signature.

**We ask:** a case with `role` on every file, including at least one `attachment`, and with the
canonical JSON and signature, exported by `make vectors` like the rest. It adds a vector and
changes no format. **Unblocks:** a direct byte comparison in `provjup`, and the same check for the
other recorders.

---

## 21. A `.gitattributes` link reads as protective (VS Code recorder)

Found while porting `io/git-attributes-writer.ts` (`provjup` #113 and #117).

When `.provenance/.gitattributes` already exists, VS Code reads it with `readFile`, which follows
a symbolic link. It checks the text with `looksLikeItDisablesEolTranslation` and reports
`protective: true` if the target says `* -text`. But git 2.32 and later never read an in-tree
`.gitattributes` that is a link (`attr: do not respect symlinks for in-tree .gitattributes`). So
the logs are unprotected, with no warning.

`provjup` #113 confirms it with real git:
- a real `.gitattributes` with `* -text` makes `git check-attr text` report `unset`;
- the same text behind a link reports `unspecified`.

**What `provjup` does:**
- the server never reads through the link and returns `link: true`;
- the browser reports `already_present, protective: false`, and warns that git ignores the link.

**We ask:** should VS Code do the same, for example with `lstat` before the read? If reading
through the link is intended, tell us, and `provjup` will match it. It is a small recorder change
and no format change. **Unblocks:** the two recorders agreeing, and no silent loss of the
protection.

---

## 22. One file open in several browser tabs

For `provjup` task 7.6 (#32). **This is a format change, so nothing is built until you approve
it.** The project owner decided the tab design (decision 18) on 2026-12-31 and asked for this
request.

**Background: what JupyterLab does.** Without real-time collaboration (off for v1, decision 6),
each browser tab holds its own in-memory copy of a file. Nothing syncs two copies of the same
file, and neither tab notices the other until it saves. Before saving, a tab compares the disk
file with what it last loaded (a content hash if the server gives one, otherwise the modified
time). If they differ, it shows a **File Changed** dialog:
- **Overwrite:** the tab's whole copy replaces the disk.
- **Revert:** the tab drops its unsaved edits and loads the disk version.
- **Cancel:** nothing is written; the tab keeps its edits and stays unsaved. The dialog returns at
  the next save or autosave (every 120 s).

The file on disk is therefore always one tab's complete copy, never a merge.

**The decision (A′).** One browser holds one session per assignment. The first tab takes a Web
Lock and owns the session: it alone writes the log and meta, signs checkpoints and rolls the
seal. Other tabs keep their own wiring (the three paste signals only exist in the tab where the
paste happens) and forward finished payloads to the owner, which emits them through its
session-host. Forwarding tabs never hash, sign or canonicalize. If the owner closes, the next tab
takes the lock and starts a new session linked by `prev_session_id`.

**The problem this request solves.** When two tabs edit the same file, their `doc.change` events
interleave in one chain under one `path`. Each edit's offsets refer to its own tab's copy, so
replaying them onto one document produces text neither tab ever had. The log has no field
saying which copy an edit belongs to. (`doc.open.view` already exists and means the notebook
text view, so it can't be reused.)

### Format changes (log-core)

**1. An optional `tab` field** on every event about a document:
`doc.open`, `doc.change`, `doc.save`, `doc.close`, `doc.language`, `paste`, `selection.change`,
`cell.execute`, `cell.outputs_clear` and `fs.external_change`.
- A short random id generated when the browser tab loads (for example 8 hex characters). It
  stays the same when the owner changes, so one tab keeps one id across linked sessions. A reload
  is a new tab with a new id, since its copies are reloaded from disk.
- `provjup` writes it on every such event once 7.6 ships. It is absent in older logs and in other
  recorders' logs, and the analyzer treats an absent `tab` as one default tab.
- The viewer labels tabs by first appearance: `hw1.ipynb (tab 1)`, `hw1.ipynb (tab 2)`.

**2. `tab.open { tab }`** when a browser tab joins the session, and **`tab.close { tab, reason }`**
when it leaves. `reason` is one of `closed` (the page went away), `reloaded`, or `took_over` (the
tab became the owner of a new session). These give the viewer each tab's lifetime, and tell the
analyzer when a copy stopped existing.

**3. A tab on `focus.change`**, plus **`doc.activate { path, tab }`** for switching tabs.
- `focus.change` gains an optional `tab`: which browser tab gained or lost focus. Today the event
  means the window, and with several tabs "the window" is ambiguous.
- `doc.activate` is new: the document the student is looking at changed, either by switching
  browser tabs or by switching document tabs inside JupyterLab. The viewer uses it to follow the
  copy the student was working in at each moment. No recorder logs this today; VS Code could
  use it too.

**4. `doc.save_conflict { path, tab, choice, disk_sha256 }`**, with `choice` one of `overwrite`,
`revert` or `cancel`, when the student answers the File Changed dialog.
- Today Overwrite and Revert are inferred from the event sequences agreed in request 15, and
  Cancel leaves no trace. An explicit event lets the viewer say "tab 2 overwrote tab 1's save", and
  records a Cancel, which otherwise looks like nothing happened.
- `disk_sha256` is the disk version the tab was shown, so the analyzer can name which tab's save
  it was.
- The request 15 sequences stay as they are: this event is added before them and replaces none.
- `provjup` sees Revert and Overwrite today. A Cancel shows up as a save that starts and never
  completes; we will confirm that in live JupyterLab before relying on it.

**5. `doc.close` gains optional `discarded: true`** when a tab closes a file with unsaved edits
thrown away (JupyterLab's close dialog answered Discard, or the browser tab closed with unsaved
edits). The analyzer then knows those edits never reached the disk.

**Also for log-core:**
- capture-policy entries for the new kinds. We propose that `tab.open`, `tab.close` and
  `doc.save_conflict` are critical, so they survive degraded mode, and that `doc.activate` follows
  `focus_change`;
- conformance vectors for the new shapes, exported by `make vectors`.

### Analyzer changes (analysis-core and the viewer)

- **Replay per copy.** `reconstructFile`, `reconstruct-segments` and the index key documents by
  `(path, tab)` instead of `path`. Each copy replays from its own `doc.open`.
- **Check 7 per copy.** Each `doc.save` is compared with its own copy's replay.
- **The last known state of a file.** Check 8 and `submitted_code_match` use the latest completed
  save of the path across all tabs, or a later `fs.external_change`, not the last copy replayed.
- **Another tab's save is not an outside tool.** When tab 2 saves, the watcher and tab 1 see a
  change on disk. `classify-external-changes` and `findEditDerivedExternalChanges` should
  attribute it to the tab whose `doc.save` has the same hash, not flag it as an external edit.
- **Heuristics per copy.** Paste and typing heuristics run per copy. Focus and idle time are
  aggregated: the student is active if any tab is focused.
- **Session overlap.** One browser gives one session at a time, linked by `prev_session_id`, so
  no change is needed there. Two different browsers still give overlapping sessions. How the
  analyzer should treat those from one student is still open.
- **The viewer.** It should:
  - list each copy as `file (tab n)`;
  - follow `doc.activate` and `focus.change` by default, switching copies by time;
  - let staff pin one copy or show two side by side;
  - mark conflicts on the timeline, from `doc.save_conflict`;
  - mark discarded edits, from `doc.close.discarded`.
- **Server:** we don't expect a change (check 8's stored shas stay per path). Please confirm.

### Hashing and seals

- **The chain.** `tab` is an ordinary payload field, so each entry's hash covers it like any other
  field. There is still one chain, one `seq` and one hash per entry, all computed by the owner.
- **`doc.save.sha256`** stays the hash of the saving tab's copy, as today.
- **The rolling seal** hashes the bytes on disk, which are one tab's complete copy. The manifest
  is unchanged, and so is the rule of one seal per session.
- **A Cancel** writes nothing, so no save hash and no change to the seal.
- **An event still in transit** is in no hash yet. It is covered once the owner writes it.

### Tab-close cases and how `provjup` will handle them

- **A forwarding tab closes.** Events are sent as they are captured, not batched, so only what the
  tab captured in its last moment is at risk. `provjup` then logs `tab.close`. If the tab had
  unsaved edits, they are in the log and never reach the disk, and `doc.close.discarded` says so.
- **The owner tab closes.**
  - The old session ends with an unsealed tail, as any page close does now; the analyzer already
    accepts that.
  - The next tab takes the lock and starts a new session linked by `prev_session_id`.
  - Forwarding tabs keep each event until the owner acknowledges it, and acknowledgements come
    only once the write has reached the disk. Anything unacknowledged is resent to the new owner.
- **Duplicates after a handover.** An event can reach the old log while its acknowledgement is
  lost, and then be resent to the new session. To drop it, the new owner needs to know what the
  old log already holds. **Question:** may forwarded events also carry an optional per-tab counter
  (`tab_seq`)? The new owner would read the old log's tail and skip what is already there, and the
  analyzer could check it too. Without a counter, a handover can occasionally log an event twice,
  once in each session.
- **A frozen owner.** A browser can freeze a hidden tab that still holds the lock. A forwarding tab
  that gets no acknowledgement for a few seconds takes the lock (`steal`). It logs `tab.close {
  reason: took_over }` and starts a linked session. A frozen tab that wakes has lost the lock and
  must stop writing at once. It checks the lock before every write, so at most one write can land
  in the old log after the new session started. The analyzer would see that as a short overlap.
- **Every tab closes.** The last session ends with an unsealed tail, as today.
- **Two browsers.** No shared lock, so two sessions overlap, as today.

**We need from you:**
1. Approval of items 1 to 5, or the names and shapes you'd prefer.
2. An answer on `tab_seq`.
3. Who builds the analyzer side, and in what order. Until it lands, `provjup` can ship 7.6 with
   the fields written, and the analyzer reads logs without them as today.

**Unblocks:** 7.6 writing one clean session across tabs, and staff being able to replay a notebook
edited in two tabs.

**Answered (2026-12-31): accept the data model, not the request as written.**

What the owner checked in the code:
- **The format change is safe.** The log parser already accepts unknown kinds (`ndjson.ts:52`)
  and optional fields are additive, so, by the PRD's §5 precedent and the paste-cap change, there
  is no `format_version` bump. Our "critical" kinds correspond to `FLOOR_EVENT_KINDS` in
  `policy.ts`.
- **It builds on unmerged work:** `cell.execute`, `cell.outputs_clear` and `doc.language` exist
  only in PRs #51 and #52, and PR #63 changes check 7, the code this request also changes.
- **The server does need a change.** Ingest, storage, validation and the events API need nothing
  (the events API passes payloads through untyped, `api-schemas.ts:1584`). But the file content
  and provenance endpoints replay one document per path (`files.ts`, `reconstruction.ts`), so
  showing one copy per tab needs a tab parameter there and a shared schema change.
- **`provjup` can't ship first.** Today's analyzer replays a two-tab log into text that never
  existed, so check 7 reports hash mismatches: a false integrity failure on an honest student.
  Some analyzer change has to be live before students use 7.6.

The owner's alternatives:

| Option | What it is | Owner's view |
| --- | --- | --- |
| A | Tag every event with its tab; the analyzer tracks each copy (this request) | Records what happened and keeps one chain, but "path" stops meaning one document everywhere |
| B | One session per tab | Ruled out: replay still mixes copies across sessions, the overlap heuristic flags every two-tab student, more keys and seals |
| C | One editable copy per file: a second tab asks "Open in another tab — take over here?", and each handover is a close plus an open with full content | Correct by construction with almost no format or analyzer change, and stops Overwrite silently losing work. But it changes editor behaviour (a product decision) and can't cover frozen tabs, two browsers or files over the 64 KB inline cap |
| D | A's tags, plus a full-content re-anchor whenever the student switches to a copy | Only check 7 and save attribution need tab awareness. Costs up to 64 KB of log per switch, can't re-anchor files over the cap, and background autosaves still need tags |

**Recommendation:** accept A's data model; C and D can't cover every case without it. Build the
analyzer in phases:
1. **Before students get it:** check 7 per copy, save attribution, and removing duplicate events.
2. Replay and the index per copy.
3. The viewer and the heuristics.

C is an optional UX improvement for `provjup` to decide separately.

**Design changes the owner asks of `provjup`:**
1. **Revert re-anchors the copy.** After a Revert, the tab logs `doc.open` with `tab` and full
   content; otherwise that copy can't be replayed from there on. (Today, request 15's Revert
   sequence logs only `fs.external_change` with `new_content`.)
2. **A save from another tab is not an external change.** The owner sees every tab's saves, so it
   logs `doc.save { tab }` and emits no `fs.external_change` for them. `fs.external_change` stays
   for writes from outside the browser, and its `tab` means the copy that noticed the change.
3. **`tab_seq` on every forwarded event.** Logs are append-only, so a duplicate logged at an owner
   handover can never be removed; the analyzer detects duplicates by `(tab, tab_seq)` across
   linked sessions.
4. **`doc.save_conflict` also carries the tab's own copy hash**, beside `disk_sha256`, so Cancel
   and Overwrite can be checked.

**Still open:** what the analyzer does with the overlapping sessions two browsers produce.
**Smaller points:** rebase this on #51, #52 and #63 once they are decided, and update the
`/architecture` page when any of it lands.

**Option C declined for now (2026-12-31)** by the project owner: its "take over here?" prompt is
a new student action, which the student-workflow rule doesn't allow, and A is needed anyway.

**Our tasks:**
- fold design changes 1 to 4 into the 7.6 design;
- keep 7.6 away from students until analyzer phase 1 is live.

---

## Owner's changes that affect `provjup` (2026-12-27)

All are open PRs against monorepo `main`.

- **#56 + #57, the eight pinned helper files:** a contract test fixes their exports and imports;
  ESLint bans Node imports and, with #57, Node globals. #57 counts bytes with `TextEncoder`.
  **Our task:** after the merge, move the submodule pin and drop #96's `Buffer` shim. Never add
  Node APIs to those files.
- **#46 and #47:** the string line break in `content/nodes/analysis.ts` is fixed on both branches
  (our fix, cherry-picked). **Our task:** pull both, and drop our duplicate commit when the fork's
  integration branch is next rebuilt.
- **#59, `npm run check:syntax` and a pre-push hook:** PRs from forks get no CI there, which is how
  the #46 bug slipped through. **Our task:** after the merge, run
  `git config core.hooksPath .githooks` once in each monorepo clone, or run
  `npm run check:syntax` before pushing.
- **#60:** the staff commands (`keygen:course`, `mint:*`, `sign:manifest`) now work on Windows.
  No action.
- **#61:** the VS Code recorder waits for its git processes at session end. It changes that
  recorder's bundle, so its next release needs `npm run update-hashes`. No action for `provjup`.

## Not requested

Group work (real-time collaboration with per-person attribution) is a separate future project.
For v1, `provjup` refuses to record a document shared through real-time collaboration.
