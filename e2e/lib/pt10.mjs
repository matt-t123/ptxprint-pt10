// Drives the INSTALLED Paratext 10 desktop app (Electron) over the Chrome DevTools Protocol.
// The app is launched with --remote-debugging-port and Playwright attaches with connectOverCDP.
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import {
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import WebSocket from 'ws';
import { NO_TEST_PROJECT, testProject } from '../../test/test-project.mjs';

export { NO_TEST_PROJECT, testProject };

const E2E_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SCREENSHOT_DIR = join(E2E_DIR, 'screenshots');
export const OUT_DIR = join(E2E_DIR, 'out');
export const PT10_EXE =
  process.env.PT10_EXE ??
  join(process.env.LOCALAPPDATA ?? '', 'Programs', 'paratext-10-studio', 'Paratext 10.exe');
const EXE_NAME = 'Paratext 10.exe';
/** PAPI's JSON-RPC websocket (main process). Fixed in paranext-core `rpc.model.ts`. */
export const PAPI_WEBSOCKET_URL = 'ws://localhost:8876';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function log(...args) {
  console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...args);
}

/** Every process as {pid, ppid, name} (tasklist has no parent ids, so ask CIM). */
export function processTable() {
  // WMI now and then answers "Call cancelled" (0x80041032); ask again
  for (let attempt = 1; ; attempt += 1) {
    try {
      return processTableOnce();
    } catch (e) {
      if (attempt >= 4) throw e;
      log(`process list failed (attempt ${attempt}); retrying`);
    }
  }
}

function processTableOnce() {
  const out = execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId),$($_.ParentProcessId),$($_.Name)" }',
    ],
    { encoding: 'utf8', windowsHide: true },
  );
  return out
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [pid, ppid, name] = line.split(',');
      return { pid: Number(pid), ppid: Number(ppid), name: (name ?? '').toLowerCase() };
    });
}

/** All descendants of `rootPid` in a processTable(). */
export function descendantsOf(rootPid, table = processTable()) {
  const found = [];
  const queue = [rootPid];
  while (queue.length) {
    const parent = queue.shift();
    for (const p of table) {
      if (p.ppid === parent && !found.some((f) => f.pid === p.pid)) {
        found.push(p);
        queue.push(p.pid);
      }
    }
  }
  return found;
}

/** True if a process with this PID is running. */
export function isPidAlive(pid) {
  return execFileSync('tasklist.exe', ['/FI', `PID eq ${pid}`, '/NH'], {
    encoding: 'utf8',
    windowsHide: true,
  }).includes(` ${pid} `);
}

/** PIDs of every running "Paratext 10.exe" process (main, renderers, GPU, utility). */
export function runningPt10Pids() {
  const out = execFileSync('tasklist', ['/FI', `IMAGENAME eq ${EXE_NAME}`, '/FO', 'CSV', '/NH'], {
    encoding: 'utf8',
  });
  return out
    .split(/\r?\n/)
    .filter((line) => line.startsWith(`"${EXE_NAME}"`))
    .map((line) => Number(line.split('","')[1]));
}

// #region Sync-on-startup guard

/**
 * Paratext 10 runs Send/Receive by itself after it starts unless `platform.syncOnStartup` is false.
 * While the harness runs, that setting is turned off in settings.json (Paratext 10 closed), and its
 * original state (absent = the default, true) is put back once Paratext 10 has closed. A marker
 * file holds the original state, so a crashed run is repaired at the next harness start.
 */
export const SETTINGS_FILE =
  process.env.PT10_SETTINGS_FILE ??
  join(process.env.USERPROFILE ?? '', '.paratext-10-studio', 'data', 'settings.json');
const SYNC_KEY = 'platform.syncOnStartup';
const MODE_KEY = 'platform.interfaceMode';
export const SYNC_MARKER =
  process.env.E2E_SYNC_MARKER ?? join(E2E_DIR, '..', '..', 'e2e-night', 'sync-setting-marker.json');

/** Paratext 10 writes settings.json with JSON.stringify and no indent; keep whatever it used. */
function readSettingsFile() {
  if (!existsSync(SETTINGS_FILE)) return undefined;
  const text = readFileSync(SETTINGS_FILE, 'utf8').replace(/^﻿/, '');
  const data = JSON.parse(text);
  const body = text.replace(/\r?\n$/, '');
  const indent = [undefined, 2, 4, '\t'].find((i) => JSON.stringify(data, undefined, i) === body);
  return { data, indent, newline: body !== text ? text.slice(body.length) : '' };
}

function writeSettingsFile({ data, indent, newline }) {
  writeFileSync(SETTINGS_FILE, `${JSON.stringify(data, undefined, indent)}${newline}`);
}

/** Record `platform.syncOnStartup`'s state in the marker, then set it to false. PT10 must be closed. */
export function disableSyncOnStartup() {
  if (existsSync(SYNC_MARKER))
    throw new Error(`${SYNC_MARKER} is still there: restore the setting before launching again`);
  const file = readSettingsFile();
  const existed = !!file && Object.prototype.hasOwnProperty.call(file.data, SYNC_KEY);
  const original = {
    settingsFile: SETTINGS_FILE,
    key: SYNC_KEY,
    fileExisted: !!file,
    existed,
    ...(existed ? { value: file.data[SYNC_KEY] } : {}),
    setAt: new Date().toISOString(),
    by: process.argv[1],
  };
  mkdirSync(dirname(SYNC_MARKER), { recursive: true });
  writeFileSync(SYNC_MARKER, `${JSON.stringify(original, undefined, 2)}\n`);
  const next = file ?? { data: {}, indent: undefined, newline: '' };
  next.data[SYNC_KEY] = false;
  // Optional run settings (E2E_INTERFACE_MODE=simple|power): original state kept in the marker too
  const mode = process.env.E2E_INTERFACE_MODE;
  if (mode) {
    if (!['simple', 'power'].includes(mode))
      throw new Error(`E2E_INTERFACE_MODE must be simple or power, not ${mode}`);
    const had = Object.prototype.hasOwnProperty.call(next.data, MODE_KEY);
    original.others = [
      { key: MODE_KEY, existed: had, ...(had ? { value: next.data[MODE_KEY] } : {}) },
    ];
    writeFileSync(
      SYNC_MARKER,
      `${JSON.stringify(original, undefined, 2)}
`,
    );
    next.data[MODE_KEY] = mode;
    log(
      `${MODE_KEY}: ${had ? JSON.stringify(original.others[0].value) : 'absent'} -> ${mode} (marker written)`,
    );
  }
  writeSettingsFile(next);
  log(
    `${SYNC_KEY}: ${existed ? JSON.stringify(original.value) : 'absent'} -> false (marker written)`,
  );
}

/**
 * Put `platform.syncOnStartup` back to the state in the marker (deleted if it was absent), touching
 * no other key, then delete the marker. Does nothing while any Paratext 10 process runs: it would
 * write its own copy back.
 */
export function restoreSyncOnStartup() {
  if (!existsSync(SYNC_MARKER)) return false;
  const running = runningPt10Pids();
  if (running.length) {
    log(`Paratext 10 still running (${running.join(', ')}); ${SYNC_KEY} not restored yet`);
    return false;
  }
  const original = JSON.parse(readFileSync(SYNC_MARKER, 'utf8'));
  const file = readSettingsFile();
  if (file) {
    if (original.existed) file.data[original.key] = original.value;
    else delete file.data[original.key];
    for (const o of original.others ?? []) {
      if (o.existed) file.data[o.key] = o.value;
      else delete file.data[o.key];
    }
    if (!original.fileExisted && !Object.keys(file.data).length) unlinkSync(SETTINGS_FILE);
    else writeSettingsFile(file);
  }
  unlinkSync(SYNC_MARKER);
  log(
    `${original.key} restored to ${original.existed ? JSON.stringify(original.value) : 'absent'} (marker deleted)`,
  );
  return true;
}

/** The Paratext 10 child this harness launched, so an exit handler can close it before restoring. */
let launchedChild;

const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function restoreOnExit() {
  if (!existsSync(SYNC_MARKER)) return;
  try {
    if (launchedChild && launchedChild.exitCode === null) {
      log(`harness exiting with Paratext 10 open; killing process tree ${launchedChild.pid}`);
      try {
        execFileSync('taskkill', ['/PID', String(launchedChild.pid), '/T', '/F'], {
          stdio: 'ignore',
        });
      } catch {
        // already gone
      }
    }
    for (let i = 0; i < 60 && runningPt10Pids().length; i += 1) sleepSync(500);
    if (!restoreSyncOnStartup())
      console.error(`${SYNC_KEY} NOT restored; ${SYNC_MARKER} left for the next harness start`);
  } catch (e) {
    console.error(`${SYNC_KEY} restore failed: ${e.message}; ${SYNC_MARKER} left`);
  }
}

process.on('exit', restoreOnExit);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP'])
  process.on(signal, () => process.exit(130));

// A marker left by a run that died: repair the setting now (Paratext 10 must be closed)
if (existsSync(SYNC_MARKER)) {
  log(`left-over ${SYNC_MARKER} found`);
  restoreSyncOnStartup();
}

/** Wait until no Paratext 10 process is left, then restore the setting. */
async function restoreAfterClose(timeoutMs = 30_000) {
  if (!existsSync(SYNC_MARKER)) return;
  const deadline = Date.now() + timeoutMs;
  while (runningPt10Pids().length && Date.now() < deadline) await sleep(500);
  restoreSyncOnStartup();
}

// #endregion

async function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitForCdp(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) return await res.json();
    } catch {
      // not listening yet
    }
    await sleep(500);
  }
  throw new Error(`CDP endpoint on port ${port} did not come up within ${timeoutMs} ms`);
}

/**
 * Launch the installed Paratext 10 with a remote-debugging port and attach Playwright over CDP.
 * Refuses to start if any Paratext 10 process is already running (only one instance may run, and it
 * may be the user's).
 *
 * @returns {Promise<Pt10App>} Handle used by every other helper
 */
export async function launchPt10({ exe = PT10_EXE, extraArgs = [], cdpTimeoutMs = 60_000 } = {}) {
  const already = runningPt10Pids();
  if (already.length)
    throw new Error(
      `Paratext 10 is already running (PIDs ${already.join(', ')}). Not launching: close it first.`,
    );
  mkdirSync(OUT_DIR, { recursive: true });
  disableSyncOnStartup();
  const port = await freePort();
  const logFd = openSync(join(OUT_DIR, 'pt10-stdout.log'), 'w');
  log(`launching ${exe} --remote-debugging-port=${port}`);
  const child = spawn(exe, [`--remote-debugging-port=${port}`, ...extraArgs], {
    stdio: ['ignore', logFd, logFd],
    windowsHide: false,
  });
  launchedChild = child;
  child.on('exit', (code) => log(`Paratext 10 main process exited (code ${code})`));
  const version = await waitForCdp(port, cdpTimeoutMs);
  log(`CDP up: ${version.Browser}`);
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  return { browser, child, pid: child.pid, port, version };
}

/** Every page (BrowserWindow / webContents) the app currently has, across contexts. */
export function allPages(app) {
  return app.browser.contexts().flatMap((c) => c.pages());
}

/** The main app window: the renderer page that hosts the dock layout. */
export async function mainWindow(app) {
  for (const page of allPages(app)) {
    const url = page.url();
    if (!url.startsWith('devtools://') && url.includes('index.html')) {
      const isMain = await page.evaluate(() => globalThis.isMainWindow === true).catch(() => false);
      if (isMain) return page;
    }
  }
  return undefined;
}

/**
 * Wait until the main window has rendered its dock layout and the PAPI websocket answers. First
 * launch after install can take 60-90 s (dotnet data provider + extension host start).
 */
export async function waitForAppReady(app, { timeoutMs = 180_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let page;
  while (Date.now() < deadline) {
    page = await mainWindow(app);
    if (page) break;
    await sleep(1000);
  }
  if (!page) throw new Error('Main window never appeared');
  log(`main window: ${page.url().slice(0, 80)}`);
  await page.waitForSelector('.dock-layout', { timeout: Math.max(1000, deadline - Date.now()) });
  // The extension host registers its commands after the layout paints. A bundled extension's
  // command being on the network means the extension host is up and has activated extensions.
  await waitForCommand('platformScriptureEditor.openScriptureEditor', {
    timeoutMs: Math.max(1000, deadline - Date.now()),
  });
  app.page = page;
  return page;
}

/** Save a PNG of the main window (or a given page) into e2e/screenshots/<name>.png. */
export async function screenshot(app, name, page = app.page) {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const path = join(SCREENSHOT_DIR, `${name}.png`);
  await screenshotTo(page, path);
  log(`screenshot ${path}`);
  return path;
}

/**
 * Page.screenshot, and when it times out (Chromium stops painting a window that is covered or in
 * the background), bring the window to the front and capture it over CDP instead.
 */
export async function screenshotTo(page, path, options = {}) {
  try {
    return await page.screenshot({ path, timeout: 30_000, ...options });
  } catch (e) {
    if (!/Timeout/i.test(e.message)) throw e;
    log(`screenshot timed out; bringing the window to the front and capturing over CDP`);
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send('Page.bringToFront');
      await sleep(1000);
      const clip = options.clip ? { ...options.clip, scale: 1 } : undefined;
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip });
      writeFileSync(path, Buffer.from(data, 'base64'));
      return Buffer.from(data, 'base64');
    } finally {
      await cdp.detach().catch(() => {});
    }
  }
}

/** Write JSON evidence into e2e/out/<name>. */
export function writeOut(name, data) {
  mkdirSync(OUT_DIR, { recursive: true });
  const path = join(OUT_DIR, name);
  writeFileSync(path, `${JSON.stringify(data, undefined, 2)}\n`);
  log(`wrote ${path}`);
  return path;
}

/**
 * Web views are sandboxed `<iframe class="web-view" title=... data-web-view-id=...>` elements in
 * the main window, one per dock tab. Playwright reaches their DOM via `contentFrame()`.
 */
export async function listWebViews(app, page = app.page) {
  const handles = await page.$$('iframe.web-view');
  const views = [];
  for (const handle of handles) {
    const info = await handle.evaluate((el) => ({
      id: el.getAttribute('data-web-view-id'),
      title: el.getAttribute('title'),
      src: el.getAttribute('src') ?? (el.hasAttribute('srcdoc') ? '(srcdoc)' : undefined),
      visible: el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0,
    }));
    views.push({ ...info, frame: await handle.contentFrame() });
  }
  return views;
}

/** The Playwright Frame of the first web view whose title matches (string = substring, or RegExp). */
export async function webViewFrame(app, title, { timeoutMs = 30_000 } = {}) {
  const match = (t) => (title instanceof RegExp ? title.test(t ?? '') : (t ?? '').includes(title));
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const view = (await listWebViews(app)).find((v) => match(v.title));
    if (view?.frame) return view.frame;
    await sleep(500);
  }
  throw new Error(`No web view titled ${title} within ${timeoutMs} ms`);
}

/** A Playwright Locator for `selector` inside the web view whose title matches. */
export async function findInWebView(app, title, selector, opts) {
  const frame = await webViewFrame(app, title, opts);
  return frame.locator(selector);
}

/**
 * Call a PAPI request over the main process's JSON-RPC websocket, e.g.
 * papiRequest('command:ptxprintPt10.open', []). A Node client sends no Origin header, so main
 * treats it like the app's own .NET process.
 */
export function papiRequest(method, params = [], { timeoutMs = 30_000 } = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(PAPI_WEBSOCKET_URL);
    const id = Math.floor(Math.random() * 1e9);
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error(`PAPI ${method} timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    ws.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    ws.on('open', () => ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params })));
    ws.on('message', (data) => {
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (msg.id !== id) return;
      clearTimeout(timer);
      ws.close();
      if (msg.error) reject(new Error(`PAPI ${method}: ${msg.error.message}`));
      else resolve(msg.result);
    });
  });
}

/** Run a PAPI command: papiCommand('ptxprintPt10.open'). */
export function papiCommand(command, ...args) {
  return papiRequest(`command:${command}`, args);
}

/** Names of every request type registered on the PAPI network (OpenRPC `rpc.discover`). */
export async function registeredMethods() {
  const doc = await papiRequest('rpc.discover', []);
  return (doc?.methods ?? []).map((m) => m.name).sort();
}

/** Wait until a command (e.g. an extension's) is registered — proves its extension activated. */
export async function waitForCommand(command, { timeoutMs = 120_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const methods = await registeredMethods().catch(() => []);
    if (methods.includes(`command:${command}`)) return true;
    await sleep(1000);
  }
  throw new Error(`Command ${command} was not registered within ${timeoutMs} ms`);
}

// #region Menus

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Menu item text includes its shortcut ("Open\nCtrl\n+\nO"), so match on the leading label. */
const itemLocator = (root, label) =>
  root
    .locator('[role="menu"][data-state="open"] [role^="menuitem"]')
    .filter({
      hasText: label instanceof RegExp ? label : new RegExp(`^\\s*${escapeRegExp(label)}`),
    })
    .first();

/**
 * Click through a menu path.
 *
 * - Top menu bar (main window, Radix menubar): clickMenu(app, ['Paratext', 'Open'])
 * - A web view's own toolbar menu (rendered INSIDE its iframe; the hamburger is a button with
 *   aria-label "Project"): clickMenu(app, ['Export or print', 'PDF'], { webView: 'ABC (' })
 *   Intermediate items that open submenus are hovered+clicked; the last item is clicked.
 */
export async function clickMenu(
  app,
  path,
  { webView, trigger = 'Project', timeoutMs = 15_000 } = {},
) {
  let root;
  let rest = path;
  if (webView) {
    root = await webViewFrame(app, webView, { timeoutMs });
    // A tooltip left from the pointer's last place (a radix popper) can cover the trigger
    await app.page.mouse.move(2, 2);
    await root
      .locator('[data-radix-popper-content-wrapper]')
      .first()
      .waitFor({ state: 'detached', timeout: 3000 })
      .catch(() => {});
    await root
      .getByRole('button', { name: trigger, exact: true })
      .first()
      .click({ timeout: timeoutMs });
  } else {
    root = app.page;
    await root
      .locator('[role="menubar"] [role="menuitem"]')
      .filter({ hasText: path[0] })
      .first()
      .click({ timeout: timeoutMs });
    rest = path.slice(1);
  }
  for (const label of rest) {
    const item = itemLocator(root, label);
    await item.waitFor({ state: 'visible', timeout: timeoutMs });
    try {
      await item.hover({ timeout: 5_000 });
      await item.click({ timeout: 5_000 });
    } catch {
      // Power mode: a narrow editor column clips the submenu behind the next panel's iframe
      await item.focus();
      await item.dispatchEvent('click');
    }
    await sleep(300);
  }
}

/** The single open top-level menu in `root`, once it has rendered its items. */
async function openMenu(root, timeoutMs = 10_000) {
  const menu = root.locator('[role="menu"][data-state="open"]').first();
  await menu
    .locator('[role^="menuitem"]')
    .first()
    .waitFor({ state: 'visible', timeout: timeoutMs });
  return menu;
}

/**
 * Read a menu's items (visible labels), recursing into submenus. Radix portals each submenu
 * separately; its trigger's aria-controls names the submenu's element id.
 */
async function readMenu(root, menu, depth = 0) {
  const items = await menu
    .locator('[role^="menuitem"], [role="separator"], [role="group"] > div[id]')
    .evaluateAll((els) =>
      els.map((el) => ({
        role: el.getAttribute('role') ?? 'heading',
        label: (el.innerText ?? '').split('\n')[0].trim(),
        shortcut: (el.innerText ?? '').split('\n').slice(1).join('').trim() || undefined,
        submenu: el.getAttribute('aria-haspopup') === 'menu',
        disabled: el.getAttribute('aria-disabled') === 'true' || el.hasAttribute('data-disabled'),
      })),
    );
  if (depth < 2) {
    for (const item of items.filter((i) => i.submenu)) {
      const trigger = menu
        .locator('[role^="menuitem"][aria-haspopup="menu"]')
        .filter({ hasText: item.label })
        .first();
      await trigger.hover();
      await trigger.press('ArrowRight').catch(() => {});
      const id = await trigger
        .evaluate(async (el) => {
          for (let i = 0; i < 20 && el.getAttribute('aria-expanded') !== 'true'; i += 1)
            await new Promise((r) => setTimeout(r, 100));
          return el.getAttribute('aria-controls');
        })
        .catch(() => undefined);
      if (id) {
        const sub = root.locator(`[id="${id}"]`);
        await sub
          .locator('[role^="menuitem"]')
          .first()
          .waitFor({ timeout: 5000 })
          .catch(() => {});
        item.children = await readMenu(root, sub, depth + 1);
        await trigger.press('ArrowLeft').catch(() => {});
      }
    }
  }
  return items;
}

/** Labels of the top menu bar and every item under each (visible text, as the user sees it). */
export async function readTopMenus(app) {
  const page = app.page;
  const names = await page.locator('[role="menubar"] [role="menuitem"]').allInnerTexts();
  const menus = {};
  for (const name of names) {
    await page
      .locator('[role="menubar"] [role="menuitem"]')
      .filter({ hasText: name })
      .first()
      .click();
    menus[name] = await readMenu(page, await openMenu(page));
    await page.keyboard.press('Escape');
    await page
      .locator('[role="menu"][data-state="open"]')
      .first()
      .waitFor({ state: 'detached', timeout: 5000 })
      .catch(() => {});
  }
  return menus;
}

/** Items of a web view's own toolbar menu (default trigger: the "Project" hamburger). */
export async function readWebViewMenu(app, webView, { trigger = 'Project' } = {}) {
  const frame = await webViewFrame(app, webView);
  const button = frame.getByRole('button', { name: trigger, exact: true }).first();
  if (!(await button.count())) return undefined;
  await button.click();
  const items = await readMenu(frame, await openMenu(frame));
  await frame.locator('body').press('Escape');
  await frame
    .locator('[role="menu"][data-state="open"]')
    .first()
    .waitFor({ state: 'detached', timeout: 5000 })
    .catch(() => {});
  return items;
}

// #endregion

// #region Projects (read-only access to the project folders)

export const PROJECTS_DIR =
  process.env.PT10_PROJECTS_DIR ??
  join(process.env.USERPROFILE ?? '', '.paratext-10-studio', 'projects', 'Paratext 9 Projects');

/** A Paratext project's PAPI id (its Settings.xml <Guid>, upper-cased). Reads only. */
export function projectId(shortName) {
  const xml = readFileSync(join(PROJECTS_DIR, shortName, 'Settings.xml'), 'utf8');
  const guid = /<Guid>([0-9a-fA-F]+)<\/Guid>/.exec(xml)?.[1];
  if (!guid) throw new Error(`No <Guid> in ${shortName}/Settings.xml`);
  return guid.toUpperCase();
}

/**
 * The short name (folder name) of the project with this PAPI id, if it is in PROJECTS_DIR. Reads
 * only.
 */
export function shortNameOf(id) {
  // Only the test project is ever opened, so no other project folder is read
  const name = testProject();
  try {
    return name && projectId(name) === id.toUpperCase() ? name : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Fingerprint of a project folder: sha256 over every file's relative path, size, mtime and bytes,
 * plus the per-file list so a mismatch can name what changed. Reads only.
 */
export function hashProject(shortName) {
  const root = join(PROJECTS_DIR, shortName);
  const files = {};
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        const st = statSync(full);
        const digest = createHash('sha256').update(readFileSync(full)).digest('hex');
        files[relative(root, full)] = `${st.size}:${Math.round(st.mtimeMs)}:${digest}`;
      }
    }
  };
  walk(root);
  const all = createHash('sha256');
  for (const key of Object.keys(files).sort()) all.update(`${key}\0${files[key]}\n`);
  return { digest: all.digest('hex'), count: Object.keys(files).length, files };
}

/** Files added, removed or changed between two hashProject() results. */
export function diffProjectHashes(before, after) {
  const keys = new Set([...Object.keys(before.files), ...Object.keys(after.files)]);
  return [...keys].filter((k) => before.files[k] !== after.files[k]).sort();
}

// #region Interface mode (Simple / Power)

/** PAPI request for a setting's value (read only), as paranext-core's own e2e helpers use */
const SETTINGS_GET_METHOD = 'object:platform.settingsServiceDataProvider-data.get';

/**
 * 'simple' or 'power', from the `platform.interfaceMode` setting. Only reads it; a missing value is
 * Simple, core's default. Cached on `app`.
 */
export async function interfaceMode(app) {
  if (app?.mode) return app.mode;
  const mode =
    (await papiRequest(SETTINGS_GET_METHOD, ['platform.interfaceMode'])) === 'power'
      ? 'power'
      : 'simple';
  if (app) app.mode = mode;
  log(`interface mode: ${mode}`);
  return mode;
}

/** The dock panel that holds Simple mode's one Scripture editor (the middle column) */
export const SIMPLE_PROJECT_PANEL = '.dock-panel[data-dockid="simple-panel-project"]';
/** Simple mode's top-bar project selector (a combobox labelled "Select project, <name>…") */
const PROJECT_SELECTOR = 'button[role="combobox"][aria-label^="Select project"]';

/** Every open web view's id, type and project, from the main window's PAPI */
export async function openWebViewDefinitions(app) {
  return app.page.evaluate(async () =>
    (await globalThis.papi.webViews.getAllOpenWebViewDefinitions()).map(
      ({ id, webViewType, projectId }) => ({ id, webViewType, projectId }),
    ),
  );
}

/**
 * Simple mode: the web view id and project id of the Scripture editor in the middle column, or
 * undefined while it is empty or still loading.
 */
export async function simpleModeEditor(app) {
  const webViewId = await app.page
    .locator(`${SIMPLE_PROJECT_PANEL} .dock-tab-active .platform-tab-title[data-web-view-id]`)
    .first()
    .getAttribute('data-web-view-id', { timeout: 2000 })
    .catch(() => undefined);
  if (!webViewId) return undefined;
  const def = (await openWebViewDefinitions(app)).find((d) => d.id === webViewId);
  return def?.projectId ? { webViewId, projectId: def.projectId.toUpperCase() } : undefined;
}

/** Wait until Simple mode's editor slot shows a project (it is filled asynchronously at start). */
export async function waitForSimpleModeEditor(app, { timeoutMs = 90_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const editor = await simpleModeEditor(app);
    if (editor) return editor;
    await sleep(500);
  }
  throw new Error(`Simple mode's editor column showed no project within ${timeoutMs} ms`);
}

/**
 * Wait until the full-window "workspace updating" overlay, shown while Simple mode rebuilds its
 * columns for a project switch, is gone: it takes every click while it is up.
 */
async function waitForWorkspaceOverlayGone(app, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const covered = await app.page.evaluate(() =>
      [...document.querySelectorAll('[role="status"]')].some((el) => {
        const r = el.getBoundingClientRect();
        return (
          getComputedStyle(el).position === 'fixed' &&
          r.width >= window.innerWidth * 0.9 &&
          r.height >= window.innerHeight * 0.9
        );
      }),
    );
    if (!covered) return;
    await sleep(300);
  }
  throw new Error(`The workspace-updating overlay was still up after ${timeoutMs} ms`);
}

/**
 * Simple mode: show a project in the editor column the way a user does, through the top-bar project
 * selector (which runs `platformScriptureEditor.openScriptureEditor`). Never types into the
 * editor.
 *
 * @param project Short name (e.g. 'ABC') or PAPI project id
 * @returns The editor's frame, and whether the selection changed
 */
export async function selectProjectInSimpleMode(app, project, { timeoutMs = 120_000 } = {}) {
  const isId = /^[0-9a-f]{32,}$/i.test(project);
  const id = isId ? project.toUpperCase() : projectId(project);
  // The harness never selects any project but the configured test project
  const only = testProject();
  if (!only) throw new Error(`Refusing to select ${project}: ${NO_TEST_PROJECT}`);
  if (id !== projectId(only))
    throw new Error(`Refusing to select ${project}: the test project is ${only}`);
  await waitForSimpleModeEditor(app, { timeoutMs });
  let switched = false;
  if ((await simpleModeEditor(app))?.projectId !== id) {
    await waitForWorkspaceOverlayGone(app);
    const trigger = app.page.locator(PROJECT_SELECTOR).first();
    await trigger.click();
    const search = app.page.getByPlaceholder(/Search projects/i);
    await search.waitFor({ timeout: 10_000 });
    // Filter first: the unfiltered list re-renders while it loads, so its rows are not stable
    // enough to click
    const shortName = isId ? shortNameOf(id) : project;
    if (shortName) await search.fill(shortName);
    // Each row's cmdk value is "<project id> <short name> <full name>"
    const option = app.page.locator(`[role="option"][data-value^="${id} "]`).first();
    await option.waitFor({ timeout: 15_000 });
    await sleep(300);
    await option.click();
    switched = true;
    const deadline = Date.now() + timeoutMs;
    while ((await simpleModeEditor(app))?.projectId !== id) {
      if (Date.now() > deadline)
        throw new Error(`Selecting project ${project} did not show it within ${timeoutMs} ms`);
      await sleep(500);
    }
    await waitForWorkspaceOverlayGone(app);
  }
  const { webViewId } = await simpleModeEditor(app);
  let frame;
  const deadline = Date.now() + timeoutMs;
  while (!frame) {
    frame = (await listWebViews(app)).find((v) => v.id === webViewId)?.frame;
    if (frame) break;
    if (Date.now() > deadline) throw new Error(`No editor frame for ${project}`);
    await sleep(500);
  }
  await pollFrame(frame, () => (document.body?.innerText ?? '').length > 200, timeoutMs);
  log(`Simple mode: project ${project} in the editor column${switched ? ' (selected)' : ''}`);
  return { frame, switched };
}

/**
 * Simple mode: the top-bar selector's accessible name, e.g. "Select project, <short name>, <full
 * name>"
 */
export async function projectSelectorLabel(app) {
  return app.page.locator(PROJECT_SELECTOR).first().getAttribute('aria-label');
}

// #endregion

/**
 * Show a project's text for viewing (never typed into). Simple mode: selected in the top-bar
 * project selector (the app has one editor). Power mode: opened in a new editor tab. `opened` says
 * whether a tab was added that the caller should close.
 */
export async function openProjectForViewing(app, shortName, { timeoutMs = 60_000 } = {}) {
  if ((await interfaceMode(app)) === 'simple') {
    const { frame } = await selectProjectInSimpleMode(app, shortName, { timeoutMs });
    return { frame, opened: false };
  }
  const only = testProject();
  if (!only) throw new Error(`Refusing to open ${shortName}: ${NO_TEST_PROJECT}`);
  if (shortName !== only)
    throw new Error(`Refusing to open ${shortName}: the test project is ${only}`);
  const already = (await listWebViews(app)).find((v) => v.title?.startsWith(`${shortName} (`));
  let opened = false;
  if (!already) {
    // openResourceViewer asks for read-only; 0.8.16 still titles the tab "(Editable)".
    await papiCommand('platformScriptureEditor.openResourceViewer', projectId(shortName));
    opened = true;
  }
  const frame = await webViewFrame(app, new RegExp(`^${escapeRegExp(shortName)} \\(`), {
    timeoutMs,
  });
  // Web views forbid eval (CSP), which frame.waitForFunction needs; poll with evaluate instead.
  await pollFrame(frame, () => (document.body?.innerText ?? '').length > 200, timeoutMs);
  return { frame, opened };
}

/** Poll a predicate in a frame from Node; works under CSP that blocks eval. */
export async function pollFrame(frame, predicate, timeoutMs = 60000, intervalMs = 500) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await frame.evaluate(predicate).catch(() => false)) return;
    if (Date.now() > deadline) throw new Error(`pollFrame timed out after ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

// #endregion

// #region Dock tabs

/**
 * Titles of every dock tab, and which ones are active (one per dock panel). Icon-only tabs (Simple
 * mode's tools column) have no text, so their accessible name stands in.
 */
export async function readTabs(app) {
  return app.page.locator('.dock-tab').evaluateAll((tabs) =>
    tabs.map((t) => ({
      title:
        t.innerText.trim() ||
        t.querySelector('[aria-label]:not([aria-label="Tab"])')?.getAttribute('aria-label') ||
        '',
      active: t.classList.contains('dock-tab-active'),
    })),
  );
}

/** Re-activate tabs that were active before the harness changed the layout (best effort). */
export async function activateTabs(app, titles) {
  for (const title of titles.filter(Boolean)) {
    const tab = app.page
      .locator('.dock-tab')
      .filter({ hasText: title })
      .or(
        app.page.locator('.dock-tab', {
          has: app.page.locator(`[aria-label="${title.replace(/"/g, '\\"')}"]`),
        }),
      )
      .first();
    if (!(await tab.count())) continue;
    if (await tab.evaluate((el) => el.classList.contains('dock-tab-active'))) continue;
    // A column's only tab can sit under its web view (Simple mode's model-text column)
    await tab.click({ timeout: 5000 }).catch(() => log(`could not re-activate tab ${title}`));
  }
}

/** Close a dock tab by (substring of) its title via its × button. Returns whether one was found. */
export async function closeTab(app, title) {
  const tab = dockTab(app, title);
  if (!(await tab.count())) return false;
  await tab.click();
  await tab.locator('.dock-tab-close-btn').click();
  await sleep(500);
  return true;
}

/**
 * The dock tab whose text contains `title`, or, for an icon-only tab (Simple mode's tools column),
 * whose accessible name does.
 */
export function dockTab(app, title) {
  const quoted = title.replace(/"/g, '\\"');
  return app.page
    .locator('.dock-tab')
    .filter({ hasText: title })
    .or(app.page.locator('.dock-tab', { has: app.page.locator(`[aria-label^="${quoted}"]`) }))
    .first();
}

/**
 * Close the Paratext 10 instance this harness launched: graceful close of its windows first
 * (taskkill without /F sends WM_CLOSE), then kill only the process tree we started.
 */
export async function closePt10(app, opts = {}) {
  try {
    await closePt10Windows(app, opts);
  } finally {
    if (launchedChild && launchedChild.exitCode === null && !app) {
      log(`launch did not finish; killing process tree ${launchedChild.pid}`);
      try {
        execFileSync('taskkill', ['/PID', String(launchedChild.pid), '/T', '/F'], {
          stdio: 'ignore',
        });
      } catch {
        // already gone
      }
    }
    await restoreAfterClose();
    if (!runningPt10Pids().length) restoreTheme();
  }
}

async function closePt10Windows(app, { gracefulMs = 30_000, syncWaitMs = 120_000 } = {}) {
  if (!app) return;
  const { child, pid } = app;
  // Paratext 10 syncs projects (Send/Receive) by itself after it starts; let that finish first
  if (app.page && child.exitCode === null) {
    const deadline = Date.now() + syncWaitMs;
    let syncing = false;
    while (Date.now() < deadline) {
      syncing = await app.page
        .evaluate(() => /\bSyncing\b/.test(document.body?.innerText ?? ''))
        .catch(() => false);
      if (!syncing) break;
      await sleep(1000);
    }
    if (syncing) log(`Paratext 10 was still syncing after ${syncWaitMs} ms; closing anyway`);
  }
  try {
    await app.browser?.close();
  } catch {
    // CDP connection may already be gone
  }
  if (child.exitCode !== null) return;
  log(`closing Paratext 10 (pid ${pid}) gracefully via platform.quit`);
  // platform.quit may never answer because the app goes away mid-request.
  papiCommand('platform.quit').catch(() => {});
  let deadline = Date.now() + gracefulMs;
  while (child.exitCode === null && Date.now() < deadline) await sleep(500);
  if (child.exitCode === null) {
    log('platform.quit did not exit the app; sending WM_CLOSE');
    try {
      execFileSync('taskkill', ['/PID', String(pid)], { stdio: 'ignore' });
    } catch {
      // no window to close or already gone
    }
    deadline = Date.now() + gracefulMs;
  }
  while (child.exitCode === null && Date.now() < deadline) await sleep(500);
  if (child.exitCode === null) {
    log(`graceful close timed out; killing process tree ${pid}`);
    try {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {
      // already gone
    }
  }
}

// #region Theme switching (screenshots in light and dark)

const THEME_STORE = join(
  process.env.USERPROFILE ?? '',
  '.paratext-10-studio',
  'local-storage',
  'main',
);
const THEME_PROVIDER = 'object:platform.themeServiceDataProvider-data';
/**
 * Theme.service-host.* files present at launch; any other one is the run's and is deleted at the
 * end
 */
let themeFilesAtStart;

function themeFiles() {
  return existsSync(THEME_STORE)
    ? readdirSync(THEME_STORE).filter((f) => f.startsWith('theme.service-host.'))
    : [];
}

/** Call once after launch, before the first setThemeType */
export function noteThemeStore() {
  themeFilesAtStart ??= themeFiles();
}

/** Switch the live theme to 'light' or 'dark' (persisted by Paratext 10 until restoreTheme). */
export async function setThemeType(type) {
  noteThemeStore();
  await papiRequest(`${THEME_PROVIDER}.setCurrentTheme`, [{ type }]);
  await sleep(1500);
  return papiRequest(`${THEME_PROVIDER}.getCurrentTheme`, []).then((t) => t?.type);
}

/** Live theme back to following the system (the default), before closing */
export async function resetThemeLive() {
  await papiRequest(`${THEME_PROVIDER}.setShouldMatchSystem`, [true]).catch(() => {});
  await sleep(1500);
}

/** After Paratext 10 has closed: delete the theme files this run made (none existed at launch). */
export function restoreTheme() {
  if (!themeFilesAtStart) return;
  for (const f of themeFiles()) {
    if (!themeFilesAtStart.includes(f)) unlinkSync(join(THEME_STORE, f));
  }
  log(`theme storage back to its start state (${themeFilesAtStart.length} theme files)`);
}

// #endregion
