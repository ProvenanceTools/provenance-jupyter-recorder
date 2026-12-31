#!/usr/bin/env node
// End-to-end check of the Otter submission path: provjup's logs reach the student's zip.
//
// It builds a signed assignment folder (the monorepo's dev manifest, which the dev build
// trusts) with an Otter notebook, starts JupyterLab and headless Chrome, types an answer into
// the notebook one character at a time, saves, then runs the setup, answer and export cells.
// The export cell is Otter's own `grader.export(..., files=[".provenance"])`. It then checks:
//
// - the zip holds `.provenance/session-*.slog` and `.slog.meta`, and nothing half-written;
// - every log in the zip parses and its hash chain validates;
// - replaying the notebook's events from the zipped logs, session by session, gives exactly
//   the text view of the zipped notebook, so the log matches what is graded.
//
// Exits 1 if any check fails. `--setup-only <dir>` writes the assignment folder and stops, for
// a live demo (see docs/demo-otter.md).
//
// Usage: node scripts/otter-export-check.mjs [--setup-only <dir>]
// Env:   JUPYTER  the jupyter executable, with provjup, otter-grader and ipykernel installed
//        CHROME   Chrome or Chromium (default: the usual install locations)
// Needs Node 22 or later, for the built-in WebSocket.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';

const COMMAND_TIMEOUT_MS = 60_000;
const REPO = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const MANIFEST = path.join(REPO, 'vendor/provenance/test-workspace/.provenance-manifest');
const ANSWER = 'answer = sum(range(10))';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------- the assignment folder

function code(id, source) {
  return { id, cell_type: 'code', metadata: {}, source, outputs: [], execution_count: null };
}

function makeAssignment(root) {
  const hw = path.join(root, 'hw1');
  fs.mkdirSync(hw, { recursive: true });
  // The manifest sits beside the notebook: `.provenance` resolves against the kernel's folder.
  fs.copyFileSync(MANIFEST, path.join(hw, '.provenance-manifest'));
  const notebook = {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: { kernelspec: { name: 'python3', display_name: 'Python 3', language: 'python' } },
    cells: [
      {
        id: 'intro',
        cell_type: 'markdown',
        metadata: {},
        source:
          '# Homework 1\nAnswer Q1, save, then run the export cell to make your submission zip.',
      },
      code('setup', 'import otter\ngrader = otter.Notebook()'),
      code('q1', ''),
      { id: 'submit', cell_type: 'markdown', metadata: {}, source: '## Submission' },
      code('export', 'grader.export("homework.ipynb", pdf=False, files=[".provenance"])'),
    ],
  };
  fs.writeFileSync(path.join(hw, 'homework.ipynb'), JSON.stringify(notebook, null, 1));
  return hw;
}

// ---------------------------------------------------------------- processes

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const candidates = {
    win32: [
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    ],
    darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
    linux: ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'],
  }[process.platform];
  return (candidates ?? []).find((p) => fs.existsSync(p));
}

function stop(child) {
  if (child.exitCode !== null) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
  } else {
    child.kill('SIGTERM');
  }
}

async function waitFor(check, what, timeoutMs = 90_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      if (await check()) return;
    } catch {
      // not ready yet
    }
    await sleep(300);
  }
  throw new Error(`timed out waiting for ${what}`);
}

// ---------------------------------------------------------------- DevTools Protocol

async function connect(debugPort) {
  const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }));
  let id = 0;
  const pending = new Map();
  const consoleLines = [];
  ws.addEventListener('message', (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    } else if (msg.method === 'Runtime.consoleAPICalled') {
      consoleLines.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    } else if (msg.method === 'Page.javascriptDialogOpening') {
      ws.send(
        JSON.stringify({
          id: ++id,
          method: 'Page.handleJavaScriptDialog',
          params: { accept: true },
        }),
      );
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const n = ++id;
      const timer = setTimeout(() => {
        pending.delete(n);
        reject(new Error(`no reply to ${method} within ${COMMAND_TIMEOUT_MS / 1000} s`));
      }, COMMAND_TIMEOUT_MS);
      pending.set(n, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  const evaluate = async (expression) =>
    (await send('Runtime.evaluate', { expression, returnByValue: true })).result?.result?.value;
  const key = async (keyName, code, keyCode, modifiers = 0) => {
    for (const type of ['rawKeyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', {
        type,
        key: keyName,
        code,
        windowsVirtualKeyCode: keyCode,
        modifiers,
      });
    }
  };
  return { ws, send, evaluate, key, console: consoleLines };
}

const CTRL = process.platform === 'darwin' ? 4 : 2;
// Code cells by position: 0 setup, 1 Q1, 2 export. Counting all cells is not reliable: with
// Data 101's extensions on JupyterLab 4.4.5, the page does not list the first markdown cell
// where 4.5.0 does.
const codeCell = (index) => `document.querySelectorAll('.jp-Notebook .jp-CodeCell')[${index}]`;

/** The student's session: type the answer, save, run setup, answer and export. */
async function studentSession(cdp, base, hw) {
  await cdp.send('Page.navigate', { url: `${base}/lab/tree/hw1/homework.ipynb?reset` });
  await waitFor(
    () => cdp.console.some((l) => l.includes('provjup:plugin: recording 1 assignment')),
    'provjup to start recording hw1 (is it installed and built?)',
  );
  await waitFor(
    () => cdp.evaluate(`document.querySelectorAll('.jp-Notebook .jp-CodeCell').length >= 3`),
    'the notebook to open',
  );
  await waitFor(
    () =>
      cdp.evaluate(
        `!!document.querySelector('.jp-Notebook-ExecutionIndicator[data-status="idle"]') || /\|\s*Idle/.test(document.body.innerText)`,
      ),
    'the kernel to start (is ipykernel installed?)',
    120_000,
  );

  await cdp.evaluate(`${codeCell(1)}.querySelector('.cm-content').focus()`);
  await sleep(300);
  for (const ch of ANSWER) {
    await cdp.send('Input.insertText', { text: ch });
    await sleep(30);
  }
  await cdp.key('s', 'KeyS', 83, CTRL);
  // Wait for the answer on disk. JupyterLab's dirty marker is not reliable for this: it can
  // stay on other parts of the page.
  await waitFor(
    () => fs.readFileSync(path.join(hw, 'homework.ipynb'), 'utf8').includes(ANSWER),
    'the notebook to save',
    30_000,
  );
  await sleep(2000); // the log writer flushes about every second

  for (const index of [0, 1, 2]) {
    await cdp.evaluate(`${codeCell(index)}.querySelector('.cm-content').focus()`);
    await sleep(300);
    await cdp.key('Enter', 'Enter', 13, CTRL); // run the cell, stay on it
    await waitFor(
      () =>
        cdp.evaluate(
          `/\\[[0-9]+\\]/.test(${codeCell(index)}.querySelector('.jp-InputPrompt').innerText)`,
        ),
      `code cell ${index} to run`,
      120_000,
    );
  }
  const errors = await cdp.evaluate(
    `[...document.querySelectorAll('.jp-OutputArea-output[data-mime-type="application/vnd.jupyter.stderr"], .jp-OutputArea-output .jp-RenderedText[data-mime-type="application/vnd.jupyter.error"]')].map((e) => e.innerText.slice(0, 300))`,
  );
  if (errors?.length) throw new Error(`a cell failed:\n${errors.join('\n')}`);
  await waitFor(
    () => fs.readdirSync(hw).some((f) => /^homework_.*\.zip$/.test(f)),
    'the Otter zip (is otter-grader installed?)',
    120_000,
  );
  await sleep(1000);
}

// ---------------------------------------------------------------- checking the zip

/** The `ipynb-source-v1` text view (README, "Notebook text view"). */
function textView(notebook) {
  const source = (c) => (Array.isArray(c.source) ? c.source.join('') : c.source);
  return notebook.cells.map((c) => `# %% [${c.cell_type}] id=${c.id}\n${source(c)}\n`).join('');
}

/** analysis-core's `applyDocChange`, as copied in tests/support/replay.ts. */
function applyDeltas(content, deltas) {
  const offset = (text, line, character) => {
    const lines = text.split('\n');
    let n = 0;
    for (let l = 0; l < line && l < lines.length; l++) n += (lines[l]?.length ?? 0) + 1;
    return Math.min(n + Math.min(character, (lines[line] ?? '').length), text.length);
  };
  let text = content;
  for (const d of deltas) {
    const start = offset(text, d.range.start.line, d.range.start.character);
    const end = offset(text, d.range.end.line, d.range.end.character);
    text = text.slice(0, start) + d.text + text.slice(end);
  }
  return text;
}

async function checkZip(zipPath, outDir) {
  const lc = await import(
    url.pathToFileURL(path.join(REPO, 'vendor/provenance/packages/log-core/dist/index.js')).href
  );
  // Windows' own tar reads zip files; Git for Windows' tar, often first on PATH, does not.
  const windowsTar = path.join(process.env.SystemRoot ?? 'C:\Windows', 'System32', 'tar.exe');
  const unzip = spawnSync(
    process.platform === 'win32' ? windowsTar : 'unzip',
    process.platform === 'win32' ? ['-xf', zipPath, '-C', outDir] : ['-q', zipPath, '-d', outDir],
  );
  if (unzip.status !== 0) throw new Error(`could not unpack ${zipPath}`);

  const problems = [];
  const provenance = path.join(outDir, '.provenance');
  const files = fs.existsSync(provenance) ? fs.readdirSync(provenance) : [];
  console.log(`Zip: ${path.basename(zipPath)}`);
  for (const f of fs.readdirSync(outDir)) console.log(`  ${f}`);
  for (const f of files) console.log(`  .provenance/${f}`);
  const logs = files.filter((f) => f.endsWith('.slog'));
  if (logs.length === 0) problems.push('the zip has no .provenance/*.slog');
  for (const log of logs) {
    if (!files.includes(`${log}.meta`)) problems.push(`${log} has no .slog.meta beside it`);
  }
  const stray = files.filter((f) => !/\.slog(\.meta)?$|^manifest-.*\.(json|sig)$/.test(f));
  if (stray.length > 0) problems.push(`unexpected files in .provenance/: ${stray.join(', ')}`);

  const notebook = JSON.parse(fs.readFileSync(path.join(outDir, 'homework.ipynb'), 'utf8'));
  const graded = textView(notebook);
  // Each page load is its own session. Replay them in the order they started, as the
  // analyzer rebuilds a file: each doc.open restarts from what that session saw.
  const sessions = [];
  for (const log of logs) {
    const parsed = lc.parseEntries(fs.readFileSync(path.join(provenance, log), 'utf8'));
    if (!parsed.ok) {
      problems.push(`${log} does not parse`);
      continue;
    }
    if (!lc.validateChain(parsed.value).ok)
      problems.push(`${log}: the hash chain does not validate`);
    const counts = {};
    for (const e of parsed.value) counts[e.kind] = (counts[e.kind] ?? 0) + 1;
    console.log(`  ${log}: ${JSON.stringify(counts)}`);
    sessions.push({ started: parsed.value[0]?.wall ?? '', entries: parsed.value });
  }
  sessions.sort((a, b) => a.started.localeCompare(b.started));
  let view = null;
  for (const { entries } of sessions) {
    for (const e of entries) {
      if (e.data?.path !== 'homework.ipynb') continue;
      if (e.kind === 'doc.open') view = e.data.content;
      if (e.kind === 'doc.change' && view !== null) view = applyDeltas(view, e.data.deltas);
    }
  }
  if (view === null) problems.push('no log in the zip opened homework.ipynb');
  else if (view !== graded) problems.push('replaying the logs does not give the zipped notebook');
  if (!graded.includes(ANSWER)) problems.push('the zipped notebook does not hold the answer');
  return problems;
}

// ---------------------------------------------------------------- main

async function main() {
  if (!fs.existsSync(MANIFEST)) throw new Error(`missing ${MANIFEST}; init the submodule`);
  const setupOnly = process.argv.indexOf('--setup-only');
  if (setupOnly >= 0) {
    const dir = path.resolve(process.argv[setupOnly + 1] ?? 'otter-demo');
    const hw = makeAssignment(dir);
    console.log(`Assignment written to ${hw}. Start JupyterLab with this folder as its root:`);
    console.log(`  jupyter lab --ServerApp.root_dir="${dir}"`);
    return;
  }
  const chrome = findChrome();
  if (chrome === undefined) throw new Error('Chrome not found; set CHROME');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'provjup-otter-'));
  const root = path.join(tmp, 'root');
  const hw = makeAssignment(root);
  const [labPort, debugPort] = [await freePort(), await freePort()];
  const token = `check-${process.pid}`;
  const base = `http://127.0.0.1:${labPort}`;
  const children = [];
  try {
    const lab = spawn(
      process.env.JUPYTER ?? 'jupyter',
      [
        'lab',
        '--no-browser',
        `--port=${labPort}`,
        `--IdentityProvider.token=${token}`,
        `--ServerApp.root_dir=${root}`,
      ],
      // Run from the root, so nothing JupyterLab writes lands in the caller's folder.
      { cwd: root, stdio: ['ignore', 'ignore', fs.openSync(path.join(tmp, 'lab.log'), 'w')] },
    );
    children.push(lab);
    await waitFor(async () => (await fetch(`${base}/api?token=${token}`)).ok, 'JupyterLab');

    const browser = spawn(
      chrome,
      [
        '--headless=new',
        `--remote-debugging-port=${debugPort}`,
        `--user-data-dir=${path.join(tmp, 'chrome')}`,
        '--no-first-run',
        'about:blank',
      ],
      { stdio: 'ignore' },
    );
    children.push(browser);
    await waitFor(async () => (await fetch(`http://127.0.0.1:${debugPort}/json`)).ok, 'Chrome');

    const cdp = await connect(debugPort);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Page.navigate', { url: `${base}/lab?token=${token}` });
    await sleep(2000);
    await studentSession(cdp, base, hw);
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await sleep(1500);
    cdp.ws.close();

    const zip = fs.readdirSync(hw).find((f) => /^homework_.*\.zip$/.test(f));
    const out = path.join(tmp, 'unzipped');
    fs.mkdirSync(out);
    const problems = await checkZip(path.join(hw, zip), out);
    if (problems.length > 0) {
      console.log('\nFAILED:\n  ' + problems.join('\n  '));
      process.exitCode = 1;
    } else {
      console.log(
        '\nPASSED: the Otter zip carries the logs, and they replay to the zipped notebook.',
      );
    }
  } finally {
    for (const child of children.reverse()) stop(child);
    await sleep(500);
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
