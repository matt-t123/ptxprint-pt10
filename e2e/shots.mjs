// Screenshots and an accessibility / contrast audit of the PDF dialog in the current interface mode, in
// the light and dark themes. Set E2E_INTERFACE_MODE=simple|power to switch the mode for this run (the
// original value is restored after) and SHOTS_DIR for the output folder. Test project only; nothing
// is saved. Writes shots-<mode>.json next to the PNGs.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as pt from './lib/pt10.mjs';

const PROJECT = pt.testProject();
if (!PROJECT) {
  pt.log(`SHOTS SKIPPED: ${pt.NO_TEST_PROJECT}`);
  process.exit(0);
}
const OUT = process.env.SHOTS_DIR ?? path.join(pt.SCREENSHOT_DIR, 'shots');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = { themes: {} };
const before = pt.hashProject(PROJECT);
const DIALOG = new RegExp(`^Export to PDF – Project ${PROJECT}`);

/** Runs inside the dialog's frame: unnamed controls, small targets and low-contrast text */
const audit = () => {
  const lum = (c) => {
    const [r, g, b] = c.map((v) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const probe = document.createElement('canvas').getContext('2d');
  // Any CSS colour syntax to [r, g, b, a], through a 1x1 canvas
  const parse = (s) => {
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = '#000';
    probe.fillStyle = s;
    probe.fillRect(0, 0, 1, 1);
    const d = probe.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2], d[3] / 255];
  };
  const bgOf = (el) => {
    let rgb = [255, 255, 255];
    const stack = [];
    for (let e = el; e; e = e.parentElement) stack.push(e);
    for (const e of stack.reverse()) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if (c[3] > 0) rgb = rgb.map((v, i) => v * (1 - c[3]) + c[i] * c[3]);
    }
    return rgb;
  };
  const low = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || seen.has(el) || !n.textContent.trim()) continue;
    seen.add(el);
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    if (!r.width || !r.height || st.visibility === 'hidden') continue;
    if (el.closest('canvas,.ptx-pdf-page,[data-ptx-swatch]')) continue;
    const fg = parse(st.color);
    const bg = bgOf(el);
    const f = fg.slice(0, 3).map((v, i) => v * fg[3] + bg[i] * (1 - fg[3]));
    const [a, b] = [lum(f), lum(bg)];
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const disabled = el.closest(':disabled,[aria-disabled="true"],[data-disabled]');
    if (ratio < (disabled ? 2 : 4.5))
      low.push(
        `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''} "${n.textContent.trim().slice(0, 30)}" ${ratio.toFixed(1)}${disabled ? ' (disabled)' : ''}`,
      );
  }
  const label = (e) =>
    (e.getAttribute('aria-label') ?? '') +
    (e.getAttribute('aria-labelledby') ?? '') +
    (e.textContent ?? '').trim() +
    (e.getAttribute('title') ?? '') +
    (e.labels?.length ? 'label' : '') +
    (e.getAttribute('placeholder') ?? '');
  const visible = (e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const unnamed = [
    ...document.querySelectorAll(
      'button,[role="button"],[role="combobox"],input,textarea,[role="tab"],[role="checkbox"],[role="switch"],[role="separator"]',
    ),
  ]
    .filter((e) => visible(e) && !label(e).trim())
    .map((e) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}`);
  const small = [...document.querySelectorAll('button,[role="tab"]')]
    .filter((e) => {
      const r = e.getBoundingClientRect();
      return visible(e) && !e.disabled && Math.min(r.width, r.height) < 20;
    })
    .map((e) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}`);
  // Disabled controls with no reason: no title, no aria-describedby, and no sibling reason text
  const noReason = [...document.querySelectorAll('button:disabled,[role="combobox"]:disabled')]
    .filter(
      (e) =>
        visible(e) &&
        !e.getAttribute('title') &&
        !e.getAttribute('aria-describedby') &&
        !e.closest('[role="dialog"]'),
    )
    .map(
      (e) =>
        `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''} "${(e.textContent ?? '').trim().slice(0, 20)}"`,
    );
  return {
    lowCount: low.length,
    low: low.slice(0, 30),
    unnamed,
    small: small.slice(0, 20),
    noReason: noReason.slice(0, 20),
  };
};

let app;
let panel;
let theme = 'light';
const shot = (name) =>
  pt.screenshotTo(app.page, path.join(OUT, `${report.mode}-${theme}-${name}.png`));
try {
  app = await pt.launchPt10();
  await pt.waitForAppReady(app);
  report.mode = await pt.interfaceMode(app);
  if (report.mode === 'simple') {
    const start = await pt.waitForSimpleModeEditor(app);
    report.simpleStartProject =
      start.projectId === pt.projectId(PROJECT) ? PROJECT : 'another project (not reselected)';
  }
  await pt.waitForCommand('ptxprintPt10.open', { timeoutMs: 60_000 });
  while (await pt.closeTab(app, 'Export to PDF – Project ').catch(() => false));
  await pt.openProjectForViewing(app, PROJECT);
  await pt.clickMenu(app, ['Export or print', 'PDF'], { webView: `${PROJECT} (` });
  panel = await pt.webViewFrame(app, DIALOG, { timeoutMs: 60_000 });
  await panel
    .locator('#ptx-create-pdf')
    .waitFor({ timeout: 60_000 })
    .catch(() => {});
  await sleep(2000);

  for (theme of ['light', 'dark']) {
    const r = { type: await pt.setThemeType(theme) };
    await sleep(1500);
    r.page = await panel.evaluate(
      () =>
        `${document.documentElement.className} | body ${getComputedStyle(document.body).backgroundColor}`,
    );
    await shot('1-dialog-mini');
    r.mini = await panel.evaluate(audit);
    await panel.locator('#ptx-view-level').click();
    await panel.getByRole('option', { name: 'Full', exact: true }).click();
    await sleep(800);
    await shot('2-dialog-full');
    r.full = await panel.evaluate(audit);
    r.tabs = await panel.getByRole('tab').allInnerTexts();
    for (const label of ['Fonts', 'Finishing', 'Help']) {
      const tab = panel.getByRole('tab', { name: new RegExp(`^${label}`) }).first();
      if (await tab.count()) {
        await tab.click();
        await sleep(700);
        await shot(`3-tab-${label}`);
        r[`tab:${label}`] = await panel.evaluate(audit);
      }
    }
    await panel
      .getByRole('tab', { name: /^Layout/ })
      .first()
      .click();
    await panel.locator('#ptx-config-more').click();
    await sleep(500);
    await shot('4-config-menu');
    await panel.locator('body').press('Escape');
    await panel.locator('#ptx-book').click();
    await panel
      .locator('[role="option"]')
      .filter({ hasText: /^Several books…$/ })
      .first()
      .click();
    await panel.locator('#ptx-books-dialog').waitFor({ timeout: 10_000 });
    await sleep(500);
    await shot('5-select-books');
    r.books = await panel.evaluate(audit);
    await panel.locator('body').press('Escape');
    await sleep(800);
    r.focusAfterBooks = await panel.evaluate(
      () => document.activeElement?.id || document.activeElement?.tagName,
    );
    await panel.locator('#ptx-view-level').click();
    await panel.getByRole('option', { name: 'Mini', exact: true }).click();
    report.themes[theme] = r;
  }
} catch (e) {
  report.error = e.message;
  console.error(e);
  if (app?.page) await pt.screenshotTo(app.page, path.join(OUT, 'error.png')).catch(() => {});
} finally {
  if (app?.page) {
    await pt.resetThemeLive().catch(() => {});
    await pt.closeTab(app, DIALOG).catch(() => {});
  }
  await pt.closePt10(app);
}
report.projectChanged = pt.diffProjectHashes(before, pt.hashProject(PROJECT));
const file = path.join(OUT, `shots-${report.mode ?? 'unknown'}.json`);
writeFileSync(file, JSON.stringify(report, undefined, 2));
pt.log(`done; project files changed: ${report.projectChanged.length}; report ${file}`);
process.exit(report.error || report.projectChanged.length ? 1 : 0);
