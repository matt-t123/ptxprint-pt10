// PTXprint in the real Paratext 10 (verification items V4-V6). Needs the extension side-loaded.
// V4: "Export or print › PDF" in the scripture editor's ≡ tab menu opens the PDF dialog.
// (e) The dialog floats over the text (Simple and Power mode); it opens in Mini view with PTXprint's
//     Layout, Fonts+script and Help tabs; View level › Basic shows more tabs.
// The only project used is the test project (test-project.local.json or PTX_TEST_PROJECT; no other
// project, not even copies). Unset: the run is skipped.
// (a) V5: the test project, RUT, layout configuration "Default", font Nirmala UI -> Create PDF -> the
//     PDF on the right; Book view shows spreads; Update PDF makes it again; Print… is enabled only
//     with a PDF.
// (b) V6: a configuration whose font is not installed -> plain-English "not installed" warning. The
//     run makes one (E2EMissingFont) with the engine's own Save before Paratext 10 starts, and
//     removes it after; the project folder is hashed before it is made and after it is gone.
// (c) V6: recovery by picking a font in the font picker -> PDF again.
// (d) Stop mid-typeset: no python.exe / xetex.exe is left under Paratext 10.
// (f) If the project's Default is not saved and its LDML names a font: that font is used and
//     typesets (skipped otherwise).
// (g) LUK + Lucida Sans Unicode: warning before typesetting, with one-click fonts that cover the text.
// (h) Export folder: Create PDF -> "Created <name>" and the file in Documents\Paratext exports\<project>\
//     (Documents from Windows' known folder); Create PDF then reads Update PDF. Only the files this run
//     made there are deleted at the end.
// (i) Footer: Open PDF and Print… open the export copy in the PDF program (its window title is recorded;
//     no browser or PDF program is ever closed); Open folder opens File Explorer on the export folder
//     (that window is found through Shell.Application, recorded and closed); Save a copy… to a temp
//     folder outside any project, Cancel, then the "already there" -> Replace it path; the folder is
//     removed after.
// (j) What to export at the top (Book(s) and Range): an out-of-range or reversed Range gives PTXprint's
//     message with the fix (live line, then the alert) and keeps the last good choice; Ruth 2-3 in
//     Range -> "Exporting Ruth 2-3" and fewer pages than the whole book; Several books… opens the
//     Select books dialog (Old Testament / New Testament select only that testament, Reset all,
//     Cancel, Use these books) -> two books -> PDF; All books; chapter-only text with All books errors.
// (k) Save under a temporary name (E2EBookChoice) with RUT 3-4 stores PTXprint's book choice in its
//     ptxprint.cfg (bookscope = multiple, booklist = RUT 3-4); chosen again with the picker untouched
//     (showing the whole book), a Save of a font size change only keeps RUT 3-4. Create PDF saves the configuration first
//     (E2EMain). That folder is removed after. The project folder is hashed before the run and after, so (b) and (k) must leave
//     nothing behind.
// Extra tabs, in a fresh dialog after (g) (smoke checks; nothing is saved but E2ESaved):
// (s3) Save as E2ESaved (a Base font size change), Reset -> unsaved changes, Delete… asks in place,
//     Cancel keeps it, Delete layout removes its folder (removed after in any case).
// (s9) Lock and Unlock on a temporary E2ELock configuration (throwaway passwords defined in this file,
//     never logged): the window and masked box, Cancel, no password, Lock (saves first, hash as PTXprint
//     stores it), lock mark, Save/Delete/Notes/picture buttons off with reasons, Create PDF not saving,
//     wrong password, right password, Save again, Delete; removed after.
// (s10) Search for settings: 'margin' lists Side margin width (shows from Basic); choosing it at Mini
//     switches to Basic, opens Layout, highlights it and says so; panel controls of other tabs are found;
//     empty result sentence; Escape clears; Ctrl+F focuses the box; arrows and Enter. Nothing is saved.
// (s11) Toolbar, Contents, Quick run, Give feedback and messages: no books and an
//     invalid Range give PTXprint's messages (a Close button, never OK); a normal run, then a Quick run
//     with a second click while it runs ("Printing busy", the buttons stay clickable); the toolbar's
//     icon buttons and "Pages: N"; the Contents list (a click jumps to its page); the inert
//     Adjustments and Paragraph boxes; the toolbar's Open the folder and Save a copy; Give feedback
//     (window.open is replaced in the dialog's frame so no browser opens: the call and the status
//     line are checked). Quick run is remembered: a new dialog shows it ticked (then it is unticked).
//     The callers message cannot be forced on TestProj (see engine check g11 and the unit tests).
// (s12) Import scripture, Import settings and Copy configuration, on TestProj and ONE invented
//     scratch project, E2EScratch, that the test makes through the Import scripture window (an invented
//     bundle in a temp folder: a Settings.xml and one invented book) and removes after, with the _PTXprint
//     folder if the run made it. Before the app starts the run writes a short project list (TestProj,
//     E2EScratch) that the dialog and the engine obey, so no other Paratext project is listed, read or
//     written; it is removed after. Checks: the menu by View level; the Import settings window (17 groups,
//     file groups off for the open configuration); the project list; Import scripture (reasons, links,
//     a file that is no bundle, the bundle); import into a new and an existing configuration of the
//     scratch project and into an external temp folder, each after a question naming where; import into
//     the open configuration as unsaved changes; Copy (the question, Do not replace, Overwrite). Install
//     BSB is checked but never clicked (it would add a project). TestProj's configurations are compared.
// (s5) A TeXpert check box (Advanced, Regular view) is an unsaved change; ticking it back drops it.
// (s4) A path that doesn't exist in "Compare with a previous PDF" gives its plain-English reason;
//     clearing the box clears it, and nothing is recorded.
// (s2) Pictures: the picture list, or PTXprint's "no list" line, without an error.
// (s1) Styles: \s1's Font size factor changed -> Create PDF makes a PDF; the style's Reset drops it.
// (s6) View+edit: the .tex file of that run is shown, read only.
// (s7) Publications and (s8) Help › Create archive (zip deleted after) are written but switched off
//     (EXTRA_ACTIONS) until those panels are merged.
// Print… only opens the PDF in its program (the user prints there with Ctrl+P): nothing is printed.
// Simple mode (one project at a time): projects are chosen in the top-bar project selector, and the
// project it showed at start is selected again at the end if it is the test project. Power mode:
// editor tabs, closed after.
// Exit codes: 0 pass, 1 fail, 2 blocked (extension not loaded).
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as pt from './lib/pt10.mjs';

/** The only project tests may use (test-project.local.json or PTX_TEST_PROJECT) */
const PROJECT = pt.testProject();
if (!PROJECT) {
  pt.log(`PTXPRINT E2E SKIPPED: ${pt.NO_TEST_PROJECT}`);
  process.exit(0);
}
const BOOK = process.env.E2E_BOOK ?? 'RUT';
/**
 * Create PDF saves the configuration, so the run works in its own temporary one (removed after),
 * never Default
 */
const MAIN_CONFIG = 'E2EMain';
const CONFIG = process.env.E2E_CONFIG ?? MAIN_CONFIG;
const FONT = process.env.E2E_FONT ?? 'Nirmala UI';
/** The ≡ tab menu's Project group item (a flyout) and its entry for this dialog */
const MENU_PATH = ['Export or print', 'PDF'];
const MENU_LABEL = MENU_PATH.join(' › ');
const DIALOG_TITLE = 'Export to PDF – Project ';
/** PTXprint's Mini view tabs */
const MINI_TABS = ['Layout', 'Fonts+script', 'Help'];
const TYPESET_TIMEOUT_MS = 5 * 60_000;
const ENGINE_PROCESSES = ['python.exe', 'xetex.exe'];
/** (b): a configuration made for the run, whose font is not installed */
const MISSING_CONFIG = 'E2EMissingFont';
const MISSING_FONT = 'SolaimanLipi';
/** (k): a configuration saved by the run with RUT 3-4, removed after */
const K_RANGE = '3-4';
const BOOK_CHOICE_CONFIG = 'E2EBookChoice';
/** (j): the second book of the two-book PDF */
const SECOND_BOOK = process.env.E2E_SECOND_BOOK ?? 'LUK';
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** extra (s3): a layout saved by the run for Reset and Delete…, removed after */
const EXTRA_CONFIG = 'E2ESaved';
/**
 * Lock and Unlock: a configuration saved by the run, removed after, and throwaway passwords (test
 * values only)
 */
const LOCK_CONFIG = 'E2ELock';
const LOCK_PASSWORD = 'e2e-lock-pw-1';
const WRONG_PASSWORD = 'e2e-wrong-pw-2';
/** the style (s1), TeXpert group and check box (s5) and path setting (s4) used */
const EXTRA_STYLE = 's1';
const TEXPERT_GROUP = 'ex_texpertLAY';
const TEXPERT_SETTING = 'c_linespacebase';
const PATH_SETTING = 'btn_selectDiffPDF';
/** TODO: true once the extra-actions panels (Publications, Help) are merged; until then SKIP */
const EXTRA_ACTIONS = true;
/** PTXprint's default Base font size, which Reset puts back (s3) */
const BASE_FONT_SIZE_DEFAULT = JSON.parse(
  readFileSync(path.join(REPO, 'src', 'ptxprint-views.json'), 'utf8'),
)
  .tabs.flatMap((t) => t.groups)
  .flatMap((g) => g.settings)
  .find((s) => s.id === 's_fontsize')?.default;

/**
 * Runs a Windows PowerShell script with the normal environment plus `env` (values reach the script
 * as $env:NAME, never spliced into its text). Returns stdout.
 */
function powershell(script, env = {}) {
  return execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { env: { ...process.env, ...env }, windowsHide: true, timeout: 60_000 },
  )
    .toString('utf8')
    .trim();
}

/** The user's Documents folder as Windows knows it (it may be moved, e.g. to OneDrive) */
function documentsFolder() {
  return powershell("[Environment]::GetFolderPath('MyDocuments')");
}

/** File Explorer windows showing `folder` (Shell.Application), as { hwnd, path } */
function explorerWindowsOn(folder) {
  const out = powershell(
    `$found = @()
foreach ($w in (New-Object -ComObject Shell.Application).Windows()) {
  try { $p = $w.Document.Folder.Self.Path } catch { continue }
  if ($p -and ($p.TrimEnd([char]92) -ieq $env:PTX_E2E_FOLDER.TrimEnd([char]92))) {
    $found += [pscustomobject]@{ hwnd = [int64]$w.HWND; path = $p }
  }
}
ConvertTo-Json -Compress -InputObject @($found)`,
    { PTX_E2E_FOLDER: folder },
  );
  return out ? JSON.parse(out) : [];
}

/** Closes only the File Explorer windows with these HWNDs */
function closeExplorerWindows(hwnds) {
  if (hwnds.length === 0) return;
  powershell(
    `$wanted = $env:PTX_E2E_HWNDS -split ','
foreach ($w in (New-Object -ComObject Shell.Application).Windows()) {
  if ($wanted -contains [string][int64]$w.HWND) { $w.Quit() }
}`,
    { PTX_E2E_HWNDS: hwnds.join(',') },
  );
}

/** A PDF string's bytes as text: UTF-16BE with its FE FF mark, else PDFDocEncoding (as Latin-1) */
function pdfText(bytes) {
  const b = Buffer.from(bytes);
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff)
    return Buffer.from(b.subarray(2)).swap16().toString('utf16le');
  return b.toString('latin1');
}

/** The PDF string at `text[start]`: literal `( … )` (escapes, nested brackets) or hex `<feff…>` */
function readPdfString(text, start) {
  if (text[start] === '<') {
    const end = text.indexOf('>', start);
    if (end < 0) return undefined;
    let hex = text.slice(start + 1, end).replace(/\s+/g, '');
    if (hex.length % 2) hex += '0';
    return pdfText(Buffer.from(hex, 'hex'));
  }
  if (text[start] !== '(') return undefined;
  const bytes = [];
  const escapes = { n: 10, r: 13, t: 9, b: 8, f: 12 };
  let depth = 1;
  for (let i = start + 1; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\\') {
      const next = text[i + 1] ?? '';
      const octal = /^[0-7]{1,3}/.exec(text.slice(i + 1, i + 4));
      if (octal) {
        bytes.push(parseInt(octal[0], 8) & 0xff);
        i += octal[0].length;
      } else if (next === '\r' || next === '\n') {
        // A line break after \ continues the string
        i += next === '\r' && text[i + 2] === '\n' ? 2 : 1;
      } else if (next) {
        bytes.push(escapes[next] ?? next.charCodeAt(0));
        i += 1;
      }
    } else {
      if (c === '(') depth += 1;
      if (c === ')') depth -= 1;
      if (depth === 0) return pdfText(bytes);
      bytes.push(c.charCodeAt(0));
    }
  }
  return undefined;
}

/**
 * The PDF's /Title from its document information dictionary (the trailer's /Info object: outline
 * entries have titles too), else its XMP dc:title; undefined if neither. Chrome and Edge title a
 * PDF's tab with it (PTXprint sets it to the project's full name).
 */
function pdfTitle(file) {
  let text;
  try {
    text = readFileSync(file).toString('latin1');
  } catch {
    return undefined;
  }
  const info = [...text.matchAll(/\/Info\s+(\d+)\s+(\d+)\s+R/g)].pop();
  if (info) {
    const obj = new RegExp(`(?:^|[^0-9])${info[1]}\\s+${info[2]}\\s+obj\\b`).exec(text);
    if (obj) {
      const end = text.indexOf('endobj', obj.index);
      const dict = text.slice(obj.index, end < 0 ? undefined : end);
      const title = /\/Title\s*([(<])/.exec(dict);
      if (title) {
        let value;
        try {
          value = readPdfString(dict, title.index + title[0].length - 1);
        } catch {
          // Malformed (e.g. UTF-16 with an odd byte count): no title from here
        }
        if (value?.trim()) return value.trim();
      }
    }
  }
  const xmp = /<dc:title>[\s\S]*?<rdf:li[^>]*>([^<]*)<\/rdf:li>/.exec(text);
  return xmp?.[1] ? Buffer.from(xmp[1], 'latin1').toString('utf8').trim() : undefined;
}

/**
 * Every visible top-level window with a title (user32 EnumWindows / GetWindowText: all of each
 * process's windows, not only its main one), as { hwnd, id, name, title }. Only reads: never closes
 * or kills anything.
 */
function visibleWindows() {
  const out = powershell(
    `[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class PtxE2eWindows {
  public delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc proc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hwnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int max);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  public static List<string[]> Visible() {
    var found = new List<string[]>();
    EnumWindows((hwnd, l) => {
      if (!IsWindowVisible(hwnd)) return true;
      int n = GetWindowTextLength(hwnd);
      if (n == 0) return true;
      var text = new StringBuilder(n + 1);
      GetWindowText(hwnd, text, n + 1);
      uint pid;
      GetWindowThreadProcessId(hwnd, out pid);
      found.Add(new string[] { hwnd.ToInt64().ToString(), pid.ToString(), text.ToString() });
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@
$names = @{}
Get-Process | ForEach-Object { $names[$_.Id] = $_.ProcessName }
$found = @(foreach ($w in [PtxE2eWindows]::Visible()) {
  [pscustomobject]@{ hwnd = $w[0]; id = [int]$w[1]; name = [string]$names[[int]$w[1]]; title = $w[2] }
})
ConvertTo-Json -Compress -InputObject $found`,
  );
  const parsed = out ? JSON.parse(out) : [];
  return Array.isArray(parsed) ? parsed : [parsed];
}

/** HWND -> title of every visible top-level window, taken right before a click */
function windowSnapshot() {
  return new Map(visibleWindows().map((w) => [w.hwnd, w.title]));
}

const titleHas = (title, texts) =>
  texts.some((t) => title.toLowerCase().includes(String(t).toLowerCase()));
// Only the matched PDF window's HWND and title: never another window's title (privacy)
const describeWindow = (w) => `HWND ${w.hwnd} "${w.title}"`;

/**
 * Waits up to 15 s for a window titled with the PDF's file name, its stem or its /Title (what
 * Chrome and Edge show) that is NEW since `before` (windowSnapshot() right before the click) or
 * whose title CHANGED since then. Every PDF of the project has the same /Title, so a window that
 * already showed it proves nothing: those come back as `stale`. Never closes anything.
 */
async function pdfWindowEvidence(fileName, filePath, before) {
  const stem = fileName.replace(/\.pdf$/i, '');
  const title = filePath ? pdfTitle(filePath) : undefined;
  const texts = [fileName, stem, ...(title ? [title] : [])];
  const deadline = Date.now() + 15_000;
  let fresh = [];
  let stale = [];
  while (Date.now() < deadline) {
    const matching = visibleWindows().filter((w) => titleHas(w.title, texts));
    fresh = matching
      .filter((w) => before.get(w.hwnd) !== w.title)
      .map((w) => ({
        ...w,
        how: before.has(w.hwnd) ? 'retitled' : 'new window',
      }));
    stale = matching.filter((w) => before.get(w.hwnd) === w.title);
    if (fresh.length) break;
    await sleep(1000);
  }
  return { fresh, stale, texts };
}

/**
 * Waits until the titles of these windows (by HWND) stay the same for 2 s, at most 10 s: a PDF
 * program may retitle its window after opening it (file name, then /Title)
 */
async function settleTitles(hwnds) {
  if (!hwnds.length) return true;
  const read = () =>
    JSON.stringify(
      visibleWindows()
        .filter((w) => hwnds.includes(w.hwnd))
        .map((w) => [w.hwnd, w.title]),
    );
  const deadline = Date.now() + 10_000;
  let last = read();
  let since = Date.now();
  while (Date.now() < deadline) {
    await sleep(500);
    const now = read();
    if (now !== last) {
      last = now;
      since = Date.now();
    } else if (Date.now() - since >= 2000) return true;
  }
  return false;
}

/**
 * The evidence for a check: the new or changed windows, else why there are none. Windows that
 * already showed the stem or /Title get only their HWND: they may not be the PDF's.
 */
function describeEvidence(evidence) {
  if (evidence.fresh.length)
    return evidence.fresh.map((w) => `${describeWindow(w)} (${w.how})`).join('; ');
  if (evidence.stale.length)
    return `inconclusive: HWND ${evidence.stale.map((w) => w.hwnd).join(', ')} already showed this PDF`;
  return `no window titled with ${evidence.texts.map((x) => `"${x}"`).join(' or ')}`;
}

/**
 * Starts watching for processes whose command line names `fileName`: a PDF program (or a browser's
 * launcher) is started with the file. This is evidence when the PDF program reuses a window whose
 * title can't change (every PDF of a project has the same /Title). `finish(ms)` waits that long,
 * stops the watcher and returns the { id, name } of the processes seen. Only reads.
 */
function watchLaunches(fileName) {
  const script = `$seen = @{}
$end = (Get-Date).AddSeconds(40)
while ((Get-Date) -lt $end) {
  foreach ($p in (Get-CimInstance Win32_Process -Filter "CommandLine like '%$($env:PTX_E2E_FILE)%'")) {
    if (-not $seen.ContainsKey($p.ProcessId)) { $seen[$p.ProcessId] = 1; [Console]::Out.WriteLine(('{0}|{1}' -f $p.ProcessId, $p.Name)) }
  }
  Start-Sleep -Milliseconds 100
}`;
  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { env: { ...process.env, PTX_E2E_FILE: fileName }, windowsHide: true },
  );
  let out = '';
  child.stdout.on('data', (d) => {
    out += d.toString();
  });
  return {
    async finish(ms = 4000) {
      await sleep(ms);
      child.kill();
      return out
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => {
          const [id, name] = line.split('|');
          return { id, name };
        });
    },
  };
}

const launchText = (launches) =>
  launches.length ? `; started by ${launches.map((l) => `${l.name} (${l.id})`).join(', ')}` : '';

/**
 * Makes a configuration called `name` in the project with the engine's own Save (only its folder is
 * written), from Default. With `missingFont` its fonts are set to MISSING_FONT. Returns a function
 * that removes it (and the folders it made).
 */
function makeSavedConfig(name, missingFont) {
  const projectDir = path.join(pt.PROJECTS_DIR, PROJECT);
  const ptxprintDir = path.join(projectDir, 'shared', 'ptxprint');
  const made = [path.join(projectDir, 'shared'), ptxprintDir].filter((d) => !existsSync(d));
  const workDir = mkdtempSync(path.join(os.tmpdir(), 'ptxprint-pt10-e2e-'));
  const cfgDir = path.join(ptxprintDir, name);
  const remove = () => {
    rmSync(cfgDir, { recursive: true, force: true });
    made.reverse().forEach((d) => {
      try {
        rmdirSync(d);
      } catch {
        // not empty: something else is there now
      }
    });
  };
  try {
    const out = execFileSync(
      path.join(REPO, 'engine', 'python', 'python.exe'),
      ['-I', '-X', 'utf8', path.join(REPO, 'engine', 'bridge', 'ptx_bridge.py')],
      {
        cwd: REPO,
        input: JSON.stringify({
          command: 'saveConfig',
          projectDir,
          config: 'Default',
          saveAs: name,
          ...(missingFont ? { overrides: { fontFamily: 'Charis SIL' } } : {}),
          workDir,
        }),
      },
    );
    const result = JSON.parse(out.toString('utf8').trim().split('\n').pop());
    if (!result.ok) throw new Error(`could not make ${name}: ${result.error}`);
    if (missingFont) {
      const cfg = path.join(cfgDir, 'ptxprint.cfg');
      writeFileSync(
        cfg,
        readFileSync(cfg, 'utf8').replace(
          /^(font(?:regular|bold|italic|bolditalic)\s*=\s*)Charis SIL\b/gm,
          `$1${MISSING_FONT}`,
        ),
      );
    }
  } catch (e) {
    remove();
    throw e;
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
  return remove;
}

/**
 * (f): the fonts the project's LDML names (sil:font), when its Default configuration is not saved;
 * otherwise why (f) does not apply. Reads only; call before makeSavedConfig.
 */
function ldmlFontCase() {
  const projectDir = path.join(pt.PROJECTS_DIR, PROJECT);
  const ptxprintDir = path.join(projectDir, 'shared', 'ptxprint');
  if (
    ['ptxprint.cfg', path.join('Default', 'ptxprint.cfg')].some((f) =>
      existsSync(path.join(ptxprintDir, f)),
    )
  )
    return { skip: 'its Default configuration is saved' };
  const ldml = readdirSync(projectDir).find((f) => f.toLowerCase().endsWith('.ldml'));
  const fonts = ldml
    ? [
        ...readFileSync(path.join(projectDir, ldml), 'utf8').matchAll(
          /<sil:font\b[^>]*\bname="([^"]+)"/g,
        ),
      ].map((m) => m[1])
    : [];
  return fonts.length ? { fonts } : { skip: 'its LDML names no font' };
}

const failures = [];
/** What a PASS rests on that a reader should see (printed again at the end) */
const notes = [];
const note = (what) => {
  pt.log(`NOTE ${what}`);
  notes.push(what);
};
const check = (ok, what) => {
  pt.log(`${ok ? 'PASS' : 'FAIL'} ${what}`);
  if (!ok) failures.push(what);
  return ok;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const titleOf = (project) => new RegExp(`^${escapeRegExp(DIALOG_TITLE + project)}(?: · .*)?$`);

/** Show one of PTXprint's tabs (from the More tabs menu when the row has no room for it) */
async function showTab(panel, label) {
  const tab = panel.getByRole('tab', { name: label, exact: true });
  // The row is drawn again after a View level change: give the tab a moment before using the menu
  await tab
    .first()
    .waitFor({ timeout: 2000 })
    .catch(() => {});
  if (await tab.count()) await tab.click();
  else {
    await panel.locator('#ptx-more-tabs').click();
    await panel.getByRole('menuitem', { name: label, exact: true }).click();
  }
  await sleep(300);
}

/** The labels of the settings tabs: those in the row, then those in the More tabs menu */
async function tabLabels(panel) {
  const inRow = (await panel.getByRole('tab').allInnerTexts()).map((t) => t.trim());
  const more = panel.locator('#ptx-more-tabs');
  if (!(await more.count())) return inRow;
  await more.click();
  const inMenu = (await panel.getByRole('menuitem').allInnerTexts()).map((t) => t.trim());
  await panel.locator('body').press('Escape');
  await sleep(200);
  return [...inRow, ...inMenu];
}

/** The in-row tabs' tops and whether the More tabs button is there */
async function tabRow(panel) {
  const boxes = await Promise.all(
    (await panel.getByRole('tab').all()).map((tab) => tab.boundingBox()),
  );
  const tops = boxes.filter(Boolean).map((b) => Math.round(b.y));
  return {
    oneRow: tops.length > 0 && Math.max(...tops) - Math.min(...tops) <= 2,
    count: tops.length,
    more: (await panel.locator('#ptx-more-tabs').count()) > 0,
  };
}

/** Press a key on the focused divider (Home, End); returns the share it reports */
async function keyDivider(panel, key) {
  const divider = panel.locator('#ptx-divider');
  await divider.focus();
  await divider.press(key);
  await sleep(300);
  return Number(await divider.getAttribute('aria-valuenow'));
}

/** Drag the divider to `percent` of the split's width; returns the share it reports */
async function dragDivider(panel, percent) {
  const divider = panel.locator('#ptx-divider');
  const split = await panel.locator('#ptx-split').boundingBox();
  const grip = await divider.boundingBox();
  const mouse = panel.page().mouse;
  await mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await mouse.down();
  await mouse.move(split.x + (split.width * percent) / 100, grip.y + grip.height / 2, { steps: 8 });
  await mouse.up();
  await sleep(500);
  return Number(await divider.getAttribute('aria-valuenow'));
}

/** The View level box › one of PTXprint's levels; returns the tabs shown (in the row) then */
async function setViewLevel(panel, level) {
  await panel.locator('#ptx-view-level').click();
  await panel.getByRole('option', { name: level, exact: true }).click();
  await sleep(500);
  return tabLabels(panel);
}

/** Choose a saved layout configuration from the list beside Name; returns what Name shows */
async function selectConfig(panel, name) {
  await panel.locator('#ptx-config-list').click();
  await panel
    .getByRole('menuitem')
    .filter({ hasText: new RegExp(`^\\s*${escapeRegExp(name)}(\\s*\\(.*\\))?\\s*$`) })
    .first()
    .click({ timeout: 10_000 });
  await sleep(300);
  return panel.locator('#ptx-config-name').inputValue();
}

/**
 * Pick a font in Body text (regular) on the Fonts+script tab: open it, type to filter, click the
 * option.
 */
async function selectFont(panel, font, typed = font, onFiltered = async () => {}) {
  await showTab(panel, 'Fonts+script');
  const trigger = panel.locator('#ptx-font');
  await trigger.scrollIntoViewIfNeeded();
  await trigger.click();
  const search = panel.getByPlaceholder('Type to find a font');
  await search.waitFor({ timeout: 10_000 });
  await search.fill(String(typed));
  // An option may carry a hint after a middle dot, e.g. "Arial · missing 68 letters"
  const option = panel
    .locator('[role="option"]')
    .filter({ hasText: new RegExp(`^\\s*${escapeRegExp(font)}(\\s*·.*)?\\s*$`) })
    .first();
  await option.waitFor({ timeout: 10_000 });
  const optionsShown = await panel.locator('[role="option"]').count();
  await onFiltered();
  await option.click();
  await search.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
  return { label: (await trigger.innerText()).trim(), optionsShown };
}

/** English names of the books the run picks (the Book(s) list shows names, not codes) */
const BOOK_NAMES = { RUT: 'Ruth', MAT: 'Matthew', MRK: 'Mark', LUK: 'Luke', JHN: 'John' };
const nameOfBook = (code) => BOOK_NAMES[code] ?? code;

/** What to export › Book(s): one book, chosen by name in the list at the top of the window */
async function selectOnlyBook(panel, book) {
  const trigger = panel.locator('#ptx-book');
  await trigger.click();
  await panel
    .locator('[role="option"]')
    .filter({ hasText: new RegExp(`^${nameOfBook(book)}$`) })
    .first()
    .click({ timeout: 10_000 });
  await sleep(300);
  return (await trigger.innerText()).trim();
}

/** Book(s) › Several books…: the Select books dialog */
async function openSeveralBooks(panel) {
  await panel.locator('#ptx-book').click();
  await panel
    .locator('[role="option"]')
    .filter({ hasText: /^Several books…$/ })
    .first()
    .click({ timeout: 10_000 });
  await panel.locator('#ptx-books-dialog').waitFor({ timeout: 10_000 });
}

/** The books ticked in the open Select books dialog (codes, from the button ids) */
async function ticked(panel) {
  return panel
    .locator('#ptx-books-list button')
    .evaluateAll((els) =>
      els
        .filter((el) => el.getAttribute('aria-pressed') === 'true')
        .map((el) => el.id.replace('ptx-book-', '')),
    );
}

/** Book(s) › Several books…: exactly these books (Reset all, tick each, Use these books) */
async function chooseBooks(panel, books) {
  await openSeveralBooks(panel);
  await panel.locator('#ptx-books-reset').click();
  for (const book of books) await panel.locator(`#ptx-book-${book}`).click({ timeout: 10_000 });
  await panel.locator('#ptx-books-use').click();
  await panel.locator('#ptx-books-dialog').waitFor({ state: 'detached', timeout: 5000 });
  await sleep(300);
  return (await panel.locator('#ptx-book').innerText()).trim();
}

/** Book(s) › All books: one choice; returns the text the list shows */
async function selectAllBooks(panel) {
  await panel.locator('#ptx-book').click();
  await panel
    .locator('[role="option"]')
    .filter({ hasText: /^All books$/ })
    .first()
    .click({ timeout: 10_000 });
  await sleep(300);
  return (await panel.locator('#ptx-book').innerText()).trim();
}

/** Range: type, then Enter (the box is read on Enter or when it is left); empty means the whole book */
async function setRange(panel, text) {
  const box = panel.locator('#ptx-range');
  await box.fill(text);
  await box.press('Enter');
  await sleep(500);
}

/** The live line under the Range box ("Exporting Ruth 2-3", or the error and its fix), or '' */
async function liveLine(panel) {
  return (
    await panel
      .locator('#ptx-export-live')
      .innerText({ timeout: 2000 })
      .catch(() => '')
  ).trim();
}

/** The alert PTXprint's own way (title, text), closed with its button; undefined when none shows */
async function takeAlert(panel) {
  const dialog = panel.locator('#ptx-message-dialog');
  const shown = await dialog
    .waitFor({ timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  if (!shown) return undefined;
  const title = (await dialog.getByRole('heading').first().innerText()).trim();
  const text = (await panel.locator('#ptx-message-text').innerText()).trim();
  await panel.locator('#ptx-message-close').click();
  await dialog.waitFor({ state: 'detached', timeout: 5000 });
  return { title, text };
}

/** The page count from the run's result line ("12 pages in 3.4 seconds.") */
function pagesOf(text) {
  const m = /\b(\d+) pages in [\d.]+ seconds\./.exec(text);
  if (m) return Number(m[1]);
  return /\b1 page in [\d.]+ seconds\./.test(text) ? 1 : 0;
}

/** "Created <name>" in the footer: the export copy's file name, or '' */
async function createdName(panel) {
  const text = await panel
    .locator('#ptx-created')
    .innerText({ timeout: 5000 })
    .catch(() => '');
  return text.replace(/^Created\s+/, '').trim();
}

/** Clicks a footer button and returns the footer's feedback line (or an error notice) */
async function footerAction(panel, id) {
  await panel.locator(id).click();
  const feedback = panel.locator('#ptx-footer-feedback');
  await feedback.waitFor({ timeout: 30_000 }).catch(() => {});
  return (await feedback.innerText().catch(() => '')).trim();
}

/** The files in a folder (none if it is not there) */
function filesIn(folder) {
  return existsSync(folder) ? readdirSync(folder) : [];
}

function typesetButton(panel) {
  return panel.locator('#ptx-create-pdf');
}

/**
 * Press Create PDF (or Update PDF) and wait for the run to end: the PDF on the right, or an error
 * notice. A PDF made before stays on screen while PTXprint runs, so this waits for Stop (in the
 * progress line above the footer) to come and go, and for the old pages to be replaced.
 */
async function typeset(panel, button = typesetButton(panel)) {
  const t0 = Date.now();
  const pdf = panel.locator('canvas.ptx-pdf-page').first();
  const error = panel.getByText('PTXprint could not make the PDF');
  const oldPage = (await pdf.count()) > 0 ? await pdf.elementHandle() : null;
  await button.scrollIntoViewIfNeeded();
  await button.click();
  const stopButton = panel.locator('#ptx-stop');
  await stopButton.waitFor({ state: 'visible', timeout: 15_000 }).catch(() => {});
  await stopButton.waitFor({ state: 'detached', timeout: TYPESET_TIMEOUT_MS });
  if (oldPage)
    await Promise.race([
      oldPage.waitForElementState('hidden', { timeout: 60_000 }),
      error.waitFor({ state: 'visible', timeout: 60_000 }),
    ]).catch(() => {});
  await pdf.or(error).first().waitFor({ state: 'visible', timeout: 60_000 });
  const seconds = ((Date.now() - t0) / 1000).toFixed(1);
  const ok = !(await error.isVisible().catch(() => false));
  const text = await panel.locator('body').innerText();
  pt.log(`typeset finished in ${seconds} s: ${ok ? 'PDF preview' : 'error'}`);
  if (!ok)
    await panel
      .locator('[role="alert"]')
      .last()
      .evaluate((el) => el.scrollIntoView({ block: 'center' }))
      .catch(() => {});
  return { ok, seconds, text, pages: await panel.locator('canvas.ptx-pdf-page').count() };
}

/** The saved font of a configuration, as listConfigs reports it */
async function savedFontOf(project, config) {
  const result = await pt.papiRequest('command:ptxprintPt10.listConfigs', [pt.projectId(project)], {
    timeoutMs: 180_000,
  });
  return result?.configs?.find((c) => c.name === config)?.fonts?.[0];
}

/** Whether a dock tab sits in a floating window (rc-dock's float box), and its size */
async function floatOf(app, tabTitle) {
  return pt.dockTab(app, tabTitle).evaluate((tab) => {
    const box = tab.closest('.dock-panel');
    const r = box.getBoundingClientRect();
    return {
      floating: !!tab.closest('.dock-fbox'),
      width: Math.round(r.width),
      height: Math.round(r.height),
    };
  });
}

/**
 * Shows a project (Simple mode: selected in the top bar), opens its PDF dialog and picks one book.
 * `opened` says whether an editor tab was added (Power mode) that the caller should close.
 */
async function openPanelFor(app, project, book) {
  // (a book is chosen only when asked: a changed What to export is an unsaved change, which Create PDF would save into Default)
  const { opened } = await pt.openProjectForViewing(app, project);
  await pt.papiCommand('ptxprintPt10.open', pt.projectId(project));
  const panel = await pt.webViewFrame(app, titleOf(project), { timeoutMs: 60_000 });
  await typesetButton(panel).waitFor({ timeout: 60_000 });
  await showTab(panel, 'Fonts+script');
  await pt.pollFrame(
    panel,
    () => !document.querySelector('#ptx-font')?.hasAttribute('disabled'),
    180_000,
  );
  if (book) await selectOnlyBook(panel, book);
  return { panel, opened };
}

/** The engine processes (bridge Python, PTXprint's Python, XeTeX) running under Paratext 10 */
function engineProcesses(appPid) {
  return pt.descendantsOf(appPid).filter((p) => ENGINE_PROCESSES.includes(p.name));
}

/** Simple mode: the project the top-bar selector showed at start, put back at the end */
let startProject;

/** Simple mode: select the project the top-bar selector showed at start again, and check its label */
async function restoreStartProject() {
  if (!startProject) return;
  const { projectId, label } = startProject;
  startProject = undefined;
  if (projectId !== pt.projectId(PROJECT)) {
    pt.log(`selector showed ${label} at start; not selecting it again (only ${PROJECT} is used)`);
    return;
  }
  await pt.selectProjectInSimpleMode(app, projectId);
  let now;
  const deadline = Date.now() + 15_000;
  while ((now = await pt.projectSelectorLabel(app)) !== label && Date.now() < deadline)
    await sleep(500);
  check(now === label, `project selector restored: ${now}`);
}

/** (k): reads ptxprint.cfg's [section] key = value lines as { 'section/key': value } */
function readCfg(text) {
  const values = {};
  let section = '';
  for (const line of text.split(/\r?\n/)) {
    const header = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (header) section = header[1].trim();
    else {
      const m = /^\s*([^=#;\s][^=]*?)\s*=\s*(.*?)\s*$/.exec(line);
      if (m && section) values[`${section}/${m[1]}`] = m[2];
    }
  }
  return values;
}

/** (k), (s3): the folders Save makes, and those above them the run may make; removed by the run */
const projectDir = path.join(pt.PROJECTS_DIR, PROJECT);
const bookChoiceDir = path.join(projectDir, 'shared', 'ptxprint', BOOK_CHOICE_CONFIG);
const extraDir = path.join(projectDir, 'shared', 'ptxprint', EXTRA_CONFIG);
const lockDir = path.join(projectDir, 'shared', 'ptxprint', LOCK_CONFIG);
const bookChoiceParents = [
  path.join(projectDir, 'shared'),
  path.join(projectDir, 'shared', 'ptxprint'),
].filter((d) => !existsSync(d));
for (const dir of [bookChoiceDir, extraDir, lockDir])
  if (existsSync(dir)) {
    pt.log(`${dir} already exists: not running (it would be removed)`);
    process.exit(1);
  }
/** Removes a configuration the run saved (and what a Delete… stopped half-way left of it) */
function removeRunConfig(dir) {
  rmSync(dir, { recursive: true, force: true });
  const aside = new RegExp(`^${escapeRegExp(path.basename(dir))}\\.ptxdelete-[0-9a-f]{8}$`);
  filesIn(path.dirname(dir))
    .filter((d) => aside.test(d))
    .forEach((d) => rmSync(path.join(path.dirname(dir), d), { recursive: true, force: true }));
  [...bookChoiceParents].reverse().forEach((d) => {
    try {
      rmdirSync(d);
    } catch {
      // not empty: something else is there now
    }
  });
}

/** (h): the export folder and what was in it before the run (only files made by the run are removed) */
const documentsDir = documentsFolder();
const exportsRoot = path.join(documentsDir, 'Paratext exports');
const exportDir = path.join(exportsRoot, PROJECT);
const exportsRootExisted = existsSync(exportsRoot);
const exportDirExisted = existsSync(exportDir);
const exportFilesBefore = new Set(filesIn(exportDir));
pt.log(`export folder: ${exportDir} (${exportFilesBefore.size} files before the run)`);
function removeRunExports() {
  const made = filesIn(exportDir).filter((f) => !exportFilesBefore.has(f));
  made.forEach((f) => rmSync(path.join(exportDir, f), { force: true }));
  pt.log(`removed ${made.length} file(s) this run made in ${exportDir}`);
  [
    [exportDir, exportDirExisted],
    [exportsRoot, exportsRootExisted],
  ].forEach(([dir, existed]) => {
    if (existed) return;
    try {
      rmdirSync(dir);
    } catch {
      // not empty: something else is there now
    }
  });
}
/** (i): Save a copy…'s temp folder, removed after */
let copyDir;

// #region Extra tabs

/** What the line beside Save says ("Changes not saved", "No changes to save", …) */
async function saveState(panel) {
  return (await panel.locator('#ptx-save-state').innerText()).trim();
}

/** The label of a control, by its id */
async function labelOf(panel, id) {
  return (
    await panel
      .locator(`label[for="${id}"]`)
      .first()
      .innerText()
      .catch(() => id)
  ).trim();
}

/** A placeholder for a step that can't run yet */
const skip = (what, why) => pt.log(`SKIP ${what}: ${why}`);

/**
 * One extra step: a step that throws is a FAIL (with a screenshot), and the next step still runs.
 * Escape closes whatever the failed step left open.
 */
async function extraStep(app, panel, name, step) {
  try {
    await step();
  } catch (e) {
    check(false, `${name}: ${e.message.split('\n')[0]}`);
    await pt
      .screenshot(app, `ptxprint-s2-error-${name.replace(/[^A-Za-z0-9]+/g, '-')}`)
      .catch(() => {});
    await panel
      .locator('body')
      .press('Escape')
      .catch(() => {});
  }
}

/** A fresh PDF dialog (its own web view, so no changes from the steps before), configurations listed */
async function openExtraPanel(app) {
  const { opened } = await pt.openProjectForViewing(app, PROJECT);
  await pt.papiCommand('ptxprintPt10.open', pt.projectId(PROJECT));
  const panel = await pt.webViewFrame(app, titleOf(PROJECT), { timeoutMs: 60_000 });
  await typesetButton(panel).waitFor({ timeout: 60_000 });
  await pt.pollFrame(
    panel,
    () => !document.querySelector('#ptx-config-name')?.hasAttribute('disabled'),
    180_000,
  );
  // Create PDF saves, so the steps work in the run's own configuration
  if (CONFIG !== 'Default') await selectConfig(panel, CONFIG);
  return { panel, opened };
}

/** The "…" menu beside Configuration, opened; its entries as { id, text, disabled } */
/** Closes any menu left open (a tab menu, the "…" menu) before the next click */
async function closeMenus(panel) {
  await panel.locator('body').press('Escape');
  await sleep(400);
}

async function openConfigMenu(panel) {
  await closeMenus(panel);
  await panel.locator('#ptx-config-more').click();
  await panel.locator('[role="menuitem"]').first().waitFor({ timeout: 10_000 });
  return panel.locator('[role="menuitem"]').evaluateAll((els) =>
    els.map((el) => ({
      id: el.id.replace('ptx-config-menu-', ''),
      text: el.innerText.replace(/\s+/g, ' ').trim(),
      disabled: el.getAttribute('aria-disabled') === 'true' || el.hasAttribute('data-disabled'),
    })),
  );
}

/** Chooses an entry of the "…" menu by its id (reset, delete, saveAs) */
async function chooseConfigMenu(panel, id) {
  await closeMenus(panel);
  await panel.locator('#ptx-config-more').click();
  await panel.locator(`#ptx-config-menu-${id}`).click();
  await sleep(300);
}

/** The status line's text, or '' */
async function statusText(panel) {
  return (
    await panel
      .locator('#ptx-status')
      .innerText()
      .catch(() => '')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

/** Waits for the status line to say `text` (it may be followed by more); true when it did */
async function statusSays(panel, text, timeout = 6 * 60_000) {
  return panel
    .getByText(text)
    .first()
    .waitFor({ timeout })
    .then(() => true)
    .catch(() => false);
}

/** Sets Base font size to a value other than `not`; returns it */
async function setBaseFontSize(panel, not) {
  await showTab(panel, 'Layout');
  const next = ['12.5', '13', '13.5'].find((v) => Number(v) !== Number(not)) ?? '13';
  await panel.locator('#ptx-set-s_fontsize').fill(next);
  await sleep(300);
  return next;
}

/** The run's own configuration's ptxprint.cfg values ({} when it is not there) */
function mainConfigValues() {
  const file = path.join(projectDir, 'shared', 'ptxprint', CONFIG, 'ptxprint.cfg');
  return existsSync(file) ? readCfg(readFileSync(file, 'utf8')) : {};
}

/**
 * (s3) The Configuration "…" menu on the run's own configuration: its entries, Save as… (rule,
 * exists, Replace), switching drops unsaved changes, Reset, Delete… (asks in place, Cancel, Delete
 * configuration, Default's question) and Create PDF saving first. Temporary names only.
 */
async function stepResetDelete(app, panel) {
  const extraCfg = path.join(extraDir, 'ptxprint.cfg');
  const nameBox = panel.locator('#ptx-config-name');
  const sizeBox = panel.locator('#ptx-set-s_fontsize');

  // The row: the note under it, and the "…" menu with Reset, Delete… and Lock…
  const note = (await panel.locator('#ptx-config-note').innerText()).trim();
  const menuMini = await openConfigMenu(panel);
  await pt.screenshot(app, 'ptxprint-30-config-menu');
  await panel.locator('body').press('Escape');
  const lockEntry = menuMini.find((m) => m.id === 'lock');
  check(
    note ===
      'Saved configurations are kept in the project, so other project members get them when you send and receive.' &&
      menuMini.map((m) => m.id).join() === 'reset,delete,lock' &&
      !lockEntry?.disabled &&
      lockEntry.text === 'Lock…' &&
      !menuMini.find((m) => m.id === 'delete').disabled,
    `(s3) the "…" menu at Mini: ${menuMini.map((m) => `[${m.text}${m.disabled ? ' (off)' : ''}]`).join(' ')}; note line "${note}"`,
  );

  // Delete… is off, with the reason, for a name typed but not saved; a bad name says the rule
  await nameBox.fill('E2ENotSaved');
  await panel.locator('#ptx-config-new').waitFor({ timeout: 10_000 });
  const menuNew = await openConfigMenu(panel);
  await panel.locator('body').press('Escape');
  const newLine = (
    await panel
      .locator('#ptx-config-new')
      .innerText()
      .catch(() => '')
  ).trim();
  const deleteNew = menuNew.find((m) => m.id === 'delete');
  check(
    deleteNew?.disabled &&
      deleteNew.text === 'Delete… Not saved yet: nothing to delete.' &&
      newLine === 'New name “E2ENotSaved”. Click Save to keep it.',
    `(s3) a new, unsaved name: Delete… "${deleteNew?.text}", line "${newLine}"`,
  );
  await nameBox.fill('E2E bad name');
  const badLine = (
    await panel
      .locator('#ptx-config-new')
      .innerText()
      .catch(() => '')
  ).trim();
  const badSave = await panel.locator('#ptx-save').isEnabled();
  check(
    badLine ===
      'Use only a-z, A-Z, 0-9, parentheses, underscores and hyphens. Spaces are not permitted.' &&
      !badSave,
    `(s3) a typed name with a space: "${badLine}", Save ${badSave ? 'ENABLED' : 'off'}`,
  );
  await nameBox.fill(CONFIG);
  await nameBox.press('Enter');
  await sleep(300);

  // Save as… shows from Full
  await setViewLevel(panel, 'Full');
  const menuFull = await openConfigMenu(panel);
  await panel.locator('body').press('Escape');
  check(
    menuFull.map((m) => m.id).join() === 'reset,delete,lock,importSettings,copyConfig,saveAs' &&
      menuFull[5].text === 'Save as…',
    `(s3) at Full the menu also has Save as…: ${menuFull.map((m) => m.text).join(' | ')}`,
  );

  // Save as E2ESaved (Base font size changed): the name rule, then saved
  await showTab(panel, 'Layout');
  const mainSize = await sizeBox.inputValue();
  const tempSize = await setBaseFontSize(panel, mainSize);
  await chooseConfigMenu(panel, 'saveAs');
  const dialog = panel.locator('#ptx-saveas-dialog');
  await dialog.waitFor({ timeout: 10_000 });
  const okButton = panel.locator('#ptx-saveas-ok');
  const dialogTitle = (await dialog.getByRole('heading').first().innerText()).trim();
  const offAtStart = await okButton.isDisabled();
  const whyEmpty = (await panel.locator('#ptx-saveas-why').innerText()).trim();
  await panel.locator('#ptx-saveas-name').fill('E2E bad name');
  const offBad = await okButton.isDisabled();
  const whyBad = (await panel.locator('#ptx-saveas-why').innerText()).trim();
  await pt.screenshot(app, 'ptxprint-31-saveas-dialog');
  await panel.locator('#ptx-saveas-name').fill(EXTRA_CONFIG);
  const onGood = await okButton.isEnabled();
  check(
    dialogTitle === 'PTXprint: Save current configuration as…' &&
      offAtStart &&
      whyEmpty === 'Enter a name for the configuration.' &&
      offBad &&
      whyBad ===
        'Use only a-z, A-Z, 0-9, parentheses, underscores and hyphens. Spaces are not permitted.' &&
      onGood,
    `(s3) Save as… window "${dialogTitle}": Save off with "${whyEmpty}" / "${whyBad}", on for ${EXTRA_CONFIG}`,
  );
  await okButton.click();
  const saved = await statusSays(panel, `Saved “${EXTRA_CONFIG}”.`);
  await pt.screenshot(app, 'ptxprint-32-saveas-saved');
  await showTab(panel, 'Layout');
  check(
    saved &&
      existsSync(extraCfg) &&
      (await nameBox.inputValue()) === EXTRA_CONFIG &&
      Number(await sizeBox.inputValue()) === Number(tempSize),
    `(s3) Save as made ${EXTRA_CONFIG} (Base font size ${tempSize}): ${extraCfg} there=${existsSync(extraCfg)}`,
  );

  // The same name again (any case), without Replace: nothing is saved, and it says so
  await chooseConfigMenu(panel, 'saveAs');
  await dialog.waitFor({ timeout: 10_000 });
  await panel.locator('#ptx-saveas-name').fill(EXTRA_CONFIG.toLowerCase());
  await okButton.click();
  await dialog.waitFor({ state: 'detached', timeout: 10_000 });
  const existsLine = (await statusText(panel)).replace(/ Dismiss$/, '');
  check(
    existsLine ===
      `The configuration ${EXTRA_CONFIG.toLowerCase()} already exists, so nothing was saved. Tick Replace it if it already exists, or choose another name.`,
    `(s3) Save as an existing name: "${existsLine}"`,
  );

  // Switching drops unsaved changes and says so
  const wasSize = await setBaseFontSize(panel, tempSize);
  const dirty = await saveState(panel);
  const loaded = await selectConfig(panel, CONFIG);
  const loadedLine = (await statusText(panel)).replace(/ Dismiss$/, '');
  await pt.screenshot(app, 'ptxprint-33-switch-loaded');
  const back = await selectConfig(panel, EXTRA_CONFIG);
  await showTab(panel, 'Layout');
  const sizeBack = await sizeBox.inputValue();
  const stateBack = await saveState(panel);
  check(
    dirty === 'Changes not saved' &&
      loaded === CONFIG &&
      loadedLine ===
        `Loaded “${CONFIG}”. Unsaved changes to the previous configuration were not kept.` &&
      back === EXTRA_CONFIG &&
      Number(sizeBack) === Number(tempSize) &&
      stateBack === 'No changes to save',
    `(s3) switching dropped the unsaved size ${wasSize}: "${loadedLine}"; ${EXTRA_CONFIG} shows size ${sizeBack}, Save line "${stateBack}"`,
  );

  // Replace: the run's configuration with another size is saved over E2ESaved
  await selectConfig(panel, CONFIG);
  const replaceSize = await setBaseFontSize(panel, tempSize);
  await chooseConfigMenu(panel, 'saveAs');
  await dialog.waitFor({ timeout: 10_000 });
  await panel.locator('#ptx-saveas-name').fill(EXTRA_CONFIG);
  await panel.locator('#ptx-saveas-replace').click();
  await okButton.click();
  const replaced = await statusSays(panel, `Saved “${EXTRA_CONFIG}”.`);
  await showTab(panel, 'Layout');
  check(
    replaced &&
      (await nameBox.inputValue()) === EXTRA_CONFIG &&
      Number(await sizeBox.inputValue()) === Number(replaceSize) &&
      existsSync(extraCfg),
    `(s3) Save as with Replace made ${EXTRA_CONFIG} again with Base font size ${replaceSize} (was ${tempSize})`,
  );
  const mainAfter = mainConfigValues()['paper/fontfactor'];
  check(
    mainAfter === undefined || Number(mainAfter) === Number(mainSize),
    `(s3) ${CONFIG} itself is unchanged by Save as: Base font size ${mainAfter ?? '(default)'}`,
  );

  // Reset: PTXprint's defaults, as unsaved changes
  await chooseConfigMenu(panel, 'reset');
  const resetSaid = await statusSays(
    panel,
    `Every setting of “${EXTRA_CONFIG}” is back to PTXprint's defaults.`,
    10_000,
  );
  const afterReset = await saveState(panel);
  const canSave = await panel.locator('#ptx-save').isEnabled();
  const resetLine = await statusText(panel);
  const dismiss = panel.locator('#ptx-status-dismiss');
  const hadStatus = await dismiss.isVisible().catch(() => false);
  if (hadStatus) await dismiss.click();
  await sleep(300);
  check(
    hadStatus && !(await panel.locator('#ptx-status').count()),
    '(frame) the status line has Dismiss and it clears the message',
  );
  await pt.screenshot(app, 'ptxprint-34-extra-reset');
  await showTab(panel, 'Layout');
  const sizeAfter = await sizeBox.inputValue();
  check(
    resetSaid &&
      resetLine.includes('These are unsaved changes: Save keeps them.') &&
      afterReset === 'Changes not saved' &&
      canSave &&
      Number(sizeAfter) === Number(BASE_FONT_SIZE_DEFAULT),
    `(s3) Reset gives unsaved changes: "${afterReset}", Save ${canSave ? 'enabled' : 'DISABLED'}, Base font size ${replaceSize} -> ${sizeAfter} (PTXprint's default ${BASE_FONT_SIZE_DEFAULT}), message shown=${resetSaid}`,
  );

  // Delete…: asks in place; Cancel keeps the configuration
  const confirm = panel.locator('#ptx-config-delete-confirm');
  const menuNow = await openConfigMenu(panel);
  await panel.locator('body').press('Escape');
  const delEnabled = !menuNow.find((m) => m.id === 'delete').disabled;
  await chooseConfigMenu(panel, 'delete');
  await confirm.waitFor({ timeout: 10_000 });
  const ask = (await panel.locator('#ptx-config-delete-confirm-message').innerText()).trim();
  const buttons = (await confirm.getByRole('button').allInnerTexts()).map((b) => b.trim());
  await pt.screenshot(app, 'ptxprint-35-extra-delete-confirm');
  await panel.locator('#ptx-config-delete-confirm-cancel').click();
  const closed = await confirm
    .waitFor({ state: 'detached', timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  check(
    delEnabled &&
      ask === `Delete configuration “${EXTRA_CONFIG}”? This can’t be undone.` &&
      buttons.join('|') === 'Cancel|Delete configuration' &&
      closed &&
      existsSync(extraCfg) &&
      (await nameBox.inputValue()) === EXTRA_CONFIG,
    `(s3) Delete… asks in place: "${ask}" [${buttons.join(', ')}]; Cancel closes it and keeps ${EXTRA_CONFIG} (folder there=${existsSync(extraCfg)})`,
  );

  // Delete configuration: the folder goes, Default shows, the list no longer has it
  await chooseConfigMenu(panel, 'delete');
  await confirm.waitFor({ timeout: 10_000 });
  await panel.locator('#ptx-config-delete-confirm-confirm').click();
  const deleted = await statusSays(
    panel,
    `Deleted configuration “${EXTRA_CONFIG}”. Showing Default.`,
    120_000,
  );
  const nameNow = await nameBox.inputValue();
  const list = panel.locator('#ptx-config-list');
  let listed = [];
  if (await list.isEnabled()) {
    await list.click();
    await panel.getByRole('menuitem').first().waitFor({ timeout: 10_000 });
    listed = (await panel.getByRole('menuitem').allInnerTexts()).map((t) => t.trim());
    await panel.locator('body').press('Escape');
  }
  await pt.screenshot(app, 'ptxprint-36-extra-deleted');
  const stillListed = listed.some((n) =>
    new RegExp(`^${escapeRegExp(EXTRA_CONFIG)}(\\s|$)`).test(n),
  );
  check(
    deleted && !existsSync(extraDir) && nameNow === 'Default' && !stillListed,
    `(s3) Delete configuration removed ${EXTRA_CONFIG}: message shown=${deleted}, folder gone=${!existsSync(extraDir)}, Name shows ${nameNow}, configurations listed [${listed.join(', ')}]`,
  );
  // Default: Delete… is off only while Default is not saved in the project (a saved one is reset)
  const menuDefault = await openConfigMenu(panel);
  await panel.locator('body').press('Escape');
  const defaultDelete = menuDefault.find((m) => m.id === 'delete');
  const defaultSaved = existsSync(
    path.join(projectDir, 'shared', 'ptxprint', 'Default', 'ptxprint.cfg'),
  );
  check(
    !!defaultDelete?.disabled === !defaultSaved,
    `(s3) Delete… for Default: "${defaultDelete?.text}" (Default saved in the project: ${defaultSaved}; not run)`,
  );

  // Create PDF saves the configuration first: a Base font size change reaches the file
  await selectConfig(panel, CONFIG);
  const createSize = await setBaseFontSize(panel, mainSize);
  const stateBeforeCreate = await saveState(panel);
  const run = await typeset(panel);
  const createdSize = mainConfigValues()['paper/fontfactor'];
  const stateAfterCreate = await saveState(panel);
  await pt.screenshot(app, 'ptxprint-37-create-saves-first');
  check(
    run.ok &&
      stateBeforeCreate === 'Changes not saved' &&
      stateAfterCreate === 'No changes to save' &&
      Number(createdSize) === Number(createSize),
    `(s3) Create PDF saved ${CONFIG} first: Base font size ${mainSize} -> ${createdSize ?? '(none)'} in its ptxprint.cfg (typed ${createSize}); Save line "${stateBeforeCreate}" -> "${stateAfterCreate}"; PDF ${run.ok ? 'made' : 'FAILED'}`,
  );
  // A run that changes nothing writes nothing
  const cfgFile = path.join(projectDir, 'shared', 'ptxprint', CONFIG, 'ptxprint.cfg');
  const timeBefore = existsSync(cfgFile) ? statSync(cfgFile).mtimeMs : 0;
  const run2 = await typeset(panel);
  const timeAfter = existsSync(cfgFile) ? statSync(cfgFile).mtimeMs : 0;
  check(
    run2.ok && timeBefore === timeAfter,
    `(s3) Create PDF with nothing changed writes nothing (ptxprint.cfg time unchanged=${timeBefore === timeAfter})`,
  );
}

/** The "…" menu's entry `id` as { text, disabled } */
async function menuEntry(panel, id) {
  const entries = await openConfigMenu(panel);
  await panel.locator('body').press('Escape');
  return entries.find((m) => m.id === id);
}

/** PTXprint's stored form of a password: base64 of the MD5 of its UTF-8 (compared, never printed) */
const passwordHash = (password) => createHash('md5').update(password, 'utf8').digest('base64');

/** The lock configuration's stored password hash ('' when none), as a boolean match for `password` */
function lockFileState(password) {
  const file = path.join(lockDir, 'ptxprint.cfg');
  const stored = existsSync(file) ? (readCfg(readFileSync(file, 'utf8'))['config/pwd'] ?? '') : '';
  return { locked: stored !== '', matches: !!password && stored === passwordHash(password) };
}

/**
 * Chooses Lock… / Unlock…, types `password` (or leaves the box empty) and presses the confirm
 * button
 */
async function lockDialogSubmit(panel, password) {
  await chooseConfigMenu(panel, 'lock');
  await panel.locator('#ptx-lock-dialog').waitFor({ timeout: 10_000 });
  if (password) await panel.locator('#ptx-lock-password').fill(password);
  await panel.locator('#ptx-lock-ok').click();
  await panel.locator('#ptx-lock-dialog').waitFor({ state: 'detached', timeout: 10_000 });
}

/**
 * (s9) Lock and Unlock on a temporary configuration (E2ELock, from the run's own): the window and
 * its masked box, Cancel clears it, an empty password, Lock (saves first), the lock mark, Save and
 * Delete off with reasons, Notes and picture buttons blocked, Create PDF not saving, a wrong
 * password, the right one, Save working again, Delete. The passwords are throwaway test values and
 * are never logged.
 */
async function stepLock(app, panel) {
  const nameBox = panel.locator('#ptx-config-name');
  const lockFile = path.join(lockDir, 'ptxprint.cfg');
  const dialog = panel.locator('#ptx-lock-dialog');
  const save = panel.locator('#ptx-save');

  // Default can't be locked, and says why
  await selectConfig(panel, 'Default');
  const defaultLock = await menuEntry(panel, 'lock');
  check(
    defaultLock?.disabled &&
      defaultLock.text === 'Lock… The Default configuration can’t be locked.',
    `(s9) Lock… for Default: "${defaultLock?.text}"${defaultLock?.disabled ? ' (off)' : ' (ON)'}`,
  );

  // E2ELock: the run's configuration saved under a new name
  await selectConfig(panel, CONFIG);
  await nameBox.fill(LOCK_CONFIG);
  await save.click();
  const made = await statusSays(panel, `Saved “${LOCK_CONFIG}”.`, 120_000);
  check(
    made && existsSync(lockFile),
    `(s9) ${LOCK_CONFIG} saved for the lock steps (${existsSync(lockFile)})`,
  );
  const unlockedMenu = await menuEntry(panel, 'lock');
  check(
    unlockedMenu?.text === 'Lock…' &&
      !unlockedMenu.disabled &&
      (await panel.locator('#ptx-config-locked').count()) === 0,
    `(s9) before locking: the menu says "${unlockedMenu?.text}" and there is no lock mark`,
  );

  // The window: PTXprint's wording, a masked box of up to 16 characters, Cancel and Lock
  await chooseConfigMenu(panel, 'lock');
  await dialog.waitFor({ timeout: 10_000 });
  const title = (await dialog.getByRole('heading').first().innerText()).trim();
  const label = (await panel.locator('label[for="ptx-lock-password"]').innerText()).trim();
  const box = panel.locator('#ptx-lock-password');
  const boxType = await box.getAttribute('type');
  const boxMax = await box.getAttribute('maxlength');
  const boxTip = await box.getAttribute('title');
  const buttons = (await dialog.getByRole('button').allInnerTexts())
    .map((b) => b.trim())
    .filter((b) => b !== 'Close');
  await pt.screenshot(app, 'ptxprint-40-lock-dialog');
  await box.fill(LOCK_PASSWORD);
  const shown = await panel.locator('body').innerText();
  await panel.locator('#ptx-lock-cancel').click();
  await dialog.waitFor({ state: 'detached', timeout: 10_000 });
  check(
    title === 'PTXprint: Lock/unlock configuration' &&
      label === 'Enter password:' &&
      boxType === 'password' &&
      boxMax === '16' &&
      boxTip ===
        'Enter a password of up to 16 characters to lock/unlock this saved configuration.' &&
      buttons.join('|') === 'Cancel|Lock' &&
      !shown.includes(LOCK_PASSWORD),
    `(s9) the window "${title}": "${label}" masked=${boxType === 'password'} max ${boxMax}; buttons ${buttons.join(', ')}; typed text is not on the page=${!shown.includes(LOCK_PASSWORD)}`,
  );
  // Cancel clears the box and locks nothing; the window opens empty again
  await chooseConfigMenu(panel, 'lock');
  await dialog.waitFor({ timeout: 10_000 });
  const reopened = await panel.locator('#ptx-lock-password').inputValue();
  await panel.locator('#ptx-lock-cancel').click();
  await dialog.waitFor({ state: 'detached', timeout: 10_000 });
  check(
    reopened === '' && !lockFileState().locked,
    `(s9) Cancel locked nothing and the box was empty when reopened (${reopened === ''})`,
  );

  // An empty password: PTXprint's own message with the fix; nothing locked
  await lockDialogSubmit(panel, '');
  const needLine = (await statusText(panel)).replace(/ Dismiss$/, '');
  check(
    needLine ===
      'Please enter a password to lock this configuration. Choose Lock… again and type a password of up to 16 characters.' &&
      !lockFileState().locked,
    `(s9) Lock with no password: "${needLine}"`,
  );

  // Lock: unsaved changes are saved first (PTXprint saves as it locks), then the password is set
  await showTab(panel, 'Layout');
  const lockSize = await setBaseFontSize(
    panel,
    await panel.locator('#ptx-set-s_fontsize').inputValue(),
  );
  await lockDialogSubmit(panel, LOCK_PASSWORD);
  const lockedSaid = await statusSays(panel, 'The configuration is now locked.', 120_000);
  await pt.screenshot(app, 'ptxprint-41-locked');
  const file = lockFileState(LOCK_PASSWORD);
  const savedSize = readCfg(readFileSync(lockFile, 'utf8'))['paper/fontfactor'];
  const markTip = await panel.locator('#ptx-config-locked').getAttribute('title');
  check(
    lockedSaid &&
      file.locked &&
      file.matches &&
      Number(savedSize) === Number(lockSize) &&
      markTip === 'This configuration is locked.',
    `(s9) Lock: "The configuration is now locked." stored hash matches PTXprint's scheme=${file.matches}; the unsaved Base font size ${lockSize} was saved first (${savedSize}); lock mark "${markTip}"`,
  );
  const afterStatus = await statusText(panel);
  check(
    !afterStatus.includes(LOCK_PASSWORD) &&
      !(await panel.locator('body').innerText()).includes(LOCK_PASSWORD),
    '(s9) the password is nowhere on the page after locking',
  );

  // The effects: Save off with its reason, Delete off, the menu offers Unlock…
  const saveOn = await save.isEnabled();
  const saveTip = await save.getAttribute('title');
  const saveLine = await saveState(panel);
  const menuLocked = await openConfigMenu(panel);
  await panel.locator('body').press('Escape');
  const del = menuLocked.find((m) => m.id === 'delete');
  const lockItem = menuLocked.find((m) => m.id === 'lock');
  const lockedLine = 'This configuration is locked. Unlock it to save changes.';
  check(
    !saveOn &&
      saveTip === lockedLine &&
      saveLine === lockedLine &&
      del?.disabled &&
      del.text === 'Delete… Locked: unlock the configuration first.' &&
      lockItem?.text === 'Unlock…' &&
      !lockItem.disabled,
    `(s9) locked: Save ${saveOn ? 'ENABLED' : 'off'} ("${saveLine}"); "${del?.text}"; "${lockItem?.text}"`,
  );

  // Settings PTXprint blocks: Notes, and the picture list's Generate, Add and Delete
  await setViewLevel(panel, 'Regular');
  await showTab(panel, 'Layout');
  const notes = panel.locator('#ptx-set-t_configNotes');
  const notesOff = await notes.isDisabled().catch(() => undefined);
  await showTab(panel, 'Pictures');
  const picOff = await Promise.all(
    ['generate', 'add'].map((id) => panel.locator(`#ptx-pic-${id}`).isDisabled()),
  );
  const picTip = await panel.locator('#ptx-pic-generate').getAttribute('title');
  check(
    notesOff === true &&
      picOff.every(Boolean) &&
      picTip === 'This configuration is locked. Unlock it to change this.',
    `(s9) locked: Notes off=${notesOff}; Generate/Add off=${picOff.join('/')}, "${picTip}"`,
  );
  await showTab(panel, 'Layout');
  await setViewLevel(panel, 'Mini');

  // Create PDF does not try to save a locked configuration (a change stays unsaved; the PDF is made)
  const cfgTime = statSync(lockFile).mtimeMs;
  const runSize = await setBaseFontSize(panel, lockSize);
  const run = await typeset(panel);
  const afterRun = readCfg(readFileSync(lockFile, 'utf8'));
  const stillLocked = lockFileState(LOCK_PASSWORD);
  const stateAfterRun = await saveState(panel);
  check(
    run.ok &&
      statSync(lockFile).mtimeMs === cfgTime &&
      Number(afterRun['paper/fontfactor']) === Number(lockSize) &&
      stillLocked.matches &&
      !(await save.isEnabled()),
    `(s9) Create PDF on the locked configuration: PDF ${run.ok ? 'made' : 'FAILED'}, file untouched=${statSync(lockFile).mtimeMs === cfgTime}, size ${runSize} stayed unsaved (file ${afterRun['paper/fontfactor']}), Save line "${stateAfterRun}"`,
  );

  // A wrong password: PTXprint's message with the fix; still locked, nothing written
  const timeBeforeWrong = statSync(lockFile).mtimeMs;
  await lockDialogSubmit(panel, WRONG_PASSWORD);
  const wrongLine = (await statusText(panel)).replace(/ Dismiss$/, '');
  await pt.screenshot(app, 'ptxprint-42-wrong-password');
  check(
    wrongLine ===
      'Incorrect password - the configuration is still locked. To try again, choose Unlock… in the … menu beside the configuration name.' &&
      lockFileState(LOCK_PASSWORD).matches &&
      statSync(lockFile).mtimeMs === timeBeforeWrong &&
      (await panel.locator('#ptx-config-locked').count()) === 1 &&
      !wrongLine.includes(WRONG_PASSWORD),
    `(s9) Unlock with a wrong password: "${wrongLine}" (still locked, file untouched)`,
  );

  // The right password unlocks it; Save works again (the Base font size change from the run is there)
  await lockDialogSubmit(panel, LOCK_PASSWORD);
  const unlockedSaid = await statusSays(
    panel,
    'Password correct - the configuration is now unlocked.',
    60_000,
  );
  await pt.screenshot(app, 'ptxprint-43-unlocked');
  const afterUnlock = lockFileState();
  await save.waitFor({ timeout: 10_000 });
  const saveBack = await save.isEnabled();
  check(
    unlockedSaid &&
      !afterUnlock.locked &&
      (await panel.locator('#ptx-config-locked').count()) === 0 &&
      saveBack &&
      (await menuEntry(panel, 'lock'))?.text === 'Lock…' &&
      !(await menuEntry(panel, 'delete'))?.disabled,
    `(s9) Unlock: "Password correct - the configuration is now unlocked." file has no password=${!afterUnlock.locked}; Save ${saveBack ? 'enabled' : 'DISABLED'}; Lock… and Delete… back`,
  );
  await save.click();
  const savedAgain = await statusSays(panel, `Saved “${LOCK_CONFIG}”.`, 120_000);
  check(
    savedAgain &&
      Number(readCfg(readFileSync(lockFile, 'utf8'))['paper/fontfactor']) === Number(runSize),
    `(s9) Save works after unlocking (Base font size ${runSize} stored: ${savedAgain})`,
  );

  // Delete it (the temporary configuration), then back to the run's own
  await chooseConfigMenu(panel, 'delete');
  await panel.locator('#ptx-config-delete-confirm').waitFor({ timeout: 10_000 });
  await panel.locator('#ptx-config-delete-confirm-confirm').click();
  const deleted = await statusSays(
    panel,
    `Deleted configuration “${LOCK_CONFIG}”. Showing Default.`,
    120_000,
  );
  check(
    deleted && !existsSync(lockDir),
    `(s9) ${LOCK_CONFIG} deleted (folder gone=${!existsSync(lockDir)})`,
  );
  await selectConfig(panel, CONFIG);
}
/** (s5) A TeXpert check box is an unsaved change; ticking it back drops it */
async function stepTexpert(app, panel) {
  const id = `ptx-set-${TEXPERT_SETTING}`;
  await showTab(panel, 'Advanced');
  const group = panel.locator(`#ptx-group-${TEXPERT_GROUP}`);
  const groupLabel = (await group.locator('summary').innerText()).trim();
  await group.locator('summary').click();
  const box = panel.locator(`#${id}`);
  await box.scrollIntoViewIfNeeded();
  const label = await labelOf(panel, id);
  const stateBefore = await saveState(panel);
  const ticked = await box.getAttribute('aria-checked');
  if (!(await box.isEnabled())) {
    const why = await panel
      .locator(`#${id}-why`)
      .innerText()
      .catch(() => 'disabled');
    check(false, `(s5) TeXpert › ${groupLabel} › "${label}" can't be changed: ${why}`);
    return;
  }
  await box.click();
  await sleep(300);
  const stateChanged = await saveState(panel);
  const canSave = await panel.locator('#ptx-save').isEnabled();
  const tickedNow = await box.getAttribute('aria-checked');
  await pt.screenshot(app, 'ptxprint-34-extra-texpert');
  check(
    stateBefore === 'No changes to save' &&
      tickedNow !== ticked &&
      stateChanged === 'Changes not saved' &&
      canSave,
    `(s5) TeXpert › ${groupLabel} › "${label}" ${ticked} -> ${tickedNow}: "${stateBefore}" -> "${stateChanged}", Save ${canSave ? 'enabled' : 'DISABLED'}`,
  );
  await box.click();
  await sleep(300);
  const stateBack = await saveState(panel);
  check(
    (await box.getAttribute('aria-checked')) === ticked && stateBack === stateBefore,
    `(s5) ticking "${label}" back drops the change: "${stateBack}"`,
  );
}

/** (s4) A path that doesn't exist: its plain-English reason; cleared, nothing recorded */
async function stepPath(app, panel) {
  const id = `ptx-set-${PATH_SETTING}`;
  await showTab(panel, 'Finishing');
  const box = panel.locator(`#${id}`);
  await box.scrollIntoViewIfNeeded();
  const label = await labelOf(panel, id);
  if (!(await box.isEnabled())) {
    const why = await panel
      .locator(`#${id}-why`)
      .innerText()
      .catch(() => 'disabled');
    check(false, `(s4) "${label}" can't be changed: ${why}`);
    return;
  }
  const current = (await panel.locator(`#${id}-current`).innerText()).trim();
  const stateBefore = await saveState(panel);
  const missing = path.join(
    `${process.env.SystemDrive ?? 'C:'}\\`,
    `PTXprint-E2E-no-such-folder-${Date.now().toString(16)}`,
    'E2E missing.pdf',
  );
  if (existsSync(path.dirname(missing))) throw new Error(`${path.dirname(missing)} exists`);
  await box.fill(missing);
  await panel.locator(`#${id}-use`).click();
  const reasonLine = panel.locator(`#${id}-reason`);
  await reasonLine.waitFor({ timeout: 120_000 });
  const reason = (await reasonLine.innerText()).trim();
  await pt.screenshot(app, 'ptxprint-35-extra-path-reason');
  const stateAfter = await saveState(panel);
  const currentAfter = (await panel.locator(`#${id}-current`).innerText()).trim();
  check(
    reason === `There is no file at that path: ${missing}` &&
      stateAfter === stateBefore &&
      currentAfter === current,
    `(s4) "${label}": a path that doesn't exist says "${reason}"; nothing recorded ("${stateAfter}", still "${currentAfter}")`,
  );
  await box.fill('');
  const cleared = await reasonLine
    .waitFor({ state: 'detached', timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  check(
    cleared && (await box.inputValue()) === '' && (await saveState(panel)) === stateBefore,
    `(s4) clearing the box clears the reason (gone=${cleared})`,
  );
}

/** (s2) Pictures: the picture list or PTXprint's "no list" line, not an error */
async function stepPictures(app, panel) {
  await showTab(panel, 'Pictures');
  const area = panel.locator('#ptx-pictures');
  await area.waitFor({ timeout: 60_000 });
  await pt.pollFrame(
    panel,
    () =>
      !document
        .querySelector('#ptx-pictures')
        ?.textContent?.includes("Reading this layout's pictures"),
    180_000,
  );
  const text = (await area.innerText()).trim();
  const error = text.startsWith('The pictures could not be read');
  const rows = await panel.locator('#ptx-pic-table tbody tr').count();
  const noList = await panel
    .getByText(/^This layout(?: has no picture list yet|'s picture list is empty)\./)
    .first()
    .isVisible()
    .catch(() => false);
  await area.scrollIntoViewIfNeeded();
  await pt.screenshot(app, 'ptxprint-36-extra-pictures');
  let shown = "PTXprint's no-list line";
  if (error) shown = `an error: "${text.slice(0, 300)}"`;
  else if (rows > 0) shown = `${rows} pictures in the list`;
  else if (!noList) shown = `neither a list nor the no-list line: "${text.slice(0, 300)}"`;
  check(!error && (rows > 0 || noList), `(s2) Pictures tab shows ${shown}`);
}

/** (s1) Styles: \s1's Font size factor changed -> Create PDF makes a PDF; the style's Reset drops it */
async function stepStyles(app, panel) {
  const sizeId = 'sty-s_styFontSize';
  const size = panel.locator(`#${sizeId}`);
  const reset = panel.locator('#ptx-btn_styReset');
  const marker = panel.getByText(new RegExp(`^\\\\${EXTRA_STYLE}(?![0-9A-Za-z])`)).first();
  /** The Styles tab with the style chosen (the tab is drawn again each time it is shown) */
  const openStyle = async () => {
    await showTab(panel, 'Styles');
    const readError = panel.getByText(/^The styles could not be read/);
    await panel.getByRole('tree').or(readError).first().waitFor({ timeout: 180_000 });
    if (await readError.isVisible().catch(() => false))
      throw new Error((await readError.first().innerText()).trim());
    await panel.locator('#sty-search').fill(EXTRA_STYLE);
    await marker.waitFor({ timeout: 10_000 });
    await size.waitFor({ timeout: 10_000 });
  };
  const isBold = () =>
    panel
      .locator(`label[for="${sizeId}"]`)
      .evaluate((el) => el.classList.contains('tw:font-bold'))
      .catch(() => false);

  await openStyle();
  const label = await labelOf(panel, sizeId);
  if (!(await size.isEnabled())) throw new Error(`"${label}" is disabled for \\${EXTRA_STYLE}`);
  const stateBefore = await saveState(panel);
  const sizeBefore = await size.inputValue();
  const sizeNew = String(Math.round((Number(sizeBefore || 1) + 0.25) * 100) / 100);
  await size.fill(sizeNew);
  // Read again with the change (after a short pause): the label turns bold, the style's Reset is on
  const shown = await pt
    .pollFrame(
      panel,
      () =>
        !document.querySelector('#ptx-btn_styReset')?.hasAttribute('disabled') &&
        !!document
          .querySelector('label[for="sty-s_styFontSize"]')
          ?.classList.contains('tw:font-bold'),
      60_000,
    )
    .then(() => true)
    .catch(() => false);
  const stateChanged = await saveState(panel);
  await pt.screenshot(app, 'ptxprint-37-extra-style-change');
  check(
    shown &&
      stateBefore === 'No changes to save' &&
      stateChanged === 'Changes not saved' &&
      Number(await size.inputValue()) === Number(sizeNew),
    `(s1) Styles › \\${EXTRA_STYLE} "${label}" ${sizeBefore} -> ${sizeNew}: shown as changed=${shown}, "${stateBefore}" -> "${stateChanged}"`,
  );

  // Create PDF with the change (the book and font as (a) uses them)
  await selectOnlyBook(panel, BOOK);
  await showTab(panel, 'Fonts+script');
  await pt.pollFrame(
    panel,
    () => !document.querySelector('#ptx-font')?.hasAttribute('disabled'),
    180_000,
  );
  await selectFont(panel, FONT, FONT.split(' ')[0]);
  const run = await typeset(panel);
  const name = await createdName(panel);
  await pt.screenshot(app, 'ptxprint-38-extra-style-pdf');
  check(
    run.ok && run.pages > 0 && !!name && existsSync(path.join(exportDir, name)),
    `(s1) Create PDF with the style change: ${run.ok ? `PDF (${run.pages} page canvases, ${run.seconds} s)` : 'error'}, "Created ${name}"`,
  );

  // Create PDF saved the change first (the style keeps it); a further change is then dropped by the
  // style's Reset (nothing is saved)
  const stateAfterCreate = await saveState(panel);
  await openStyle();
  const savedSize = await size.inputValue();
  const sizeAgain = String(Math.round((Number(sizeNew) + 0.25) * 100) / 100);
  await size.fill(sizeAgain);
  await pt.pollFrame(
    panel,
    () => !document.querySelector('#ptx-btn_styReset')?.hasAttribute('disabled'),
    60_000,
  );
  const kept = await size.inputValue();
  await reset.click();
  const resetSaid = await panel
    .getByText(`Removed the changes to \\${EXTRA_STYLE}. Save to keep this.`)
    .first()
    .waitFor({ timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  const dropped = await pt
    .pollFrame(
      panel,
      () => !!document.querySelector('#ptx-btn_styReset')?.hasAttribute('disabled'),
      60_000,
    )
    .then(() => true)
    .catch(() => false);
  const why = (await reset.getAttribute('title')) ?? '';
  const bold = await isBold();
  await pt.screenshot(app, 'ptxprint-39-extra-style-reset');
  check(
    stateAfterCreate === 'No changes to save' &&
      Number(savedSize) === Number(sizeNew) &&
      Number(kept) === Number(sizeAgain) &&
      resetSaid &&
      dropped &&
      why === 'This style has no changes to remove.' &&
      !bold,
    `(s1) Create PDF saved the style change first (${savedSize}, "${stateAfterCreate}"); a further change (${kept}) is dropped by the style's Reset: "${why}", "${label}" now ${await size.inputValue()}, bold=${bold}`,
  );
}

/** (s6) View+edit: the .tex file of the last run, read only, without a change */
async function stepViewer(app, panel) {
  await showTab(panel, 'View+edit');
  await panel.locator('#ptx-files-viewer').waitFor({ timeout: 30_000 });
  const stateBefore = await saveState(panel);
  await panel.locator('#ptx-files-viewer-file').click();
  await panel
    .locator('[role="option"]')
    .filter({ hasText: /^\s*\.tex file\s*$/ })
    .first()
    .click({ timeout: 10_000 });
  const text = panel.locator('#ptx-files-viewer-run-text');
  await text.waitFor({ timeout: 10_000 });
  await pt
    .pollFrame(
      panel,
      () =>
        (document.querySelector('#ptx-files-viewer-run-text')?.value ?? '').length > 0 ||
        /doesn't exist yet/.test(document.querySelector('#ptx-files-viewer')?.textContent ?? ''),
      60_000,
    )
    .catch(() => {});
  const value = await text.inputValue();
  const from = (
    await panel
      .getByText(/^From the last PDF made here \(/)
      .first()
      .innerText()
      .catch(() => '')
  ).trim();
  const readOnly = (await text.getAttribute('readonly')) !== null;
  const stateAfter = await saveState(panel);
  await pt.screenshot(app, 'ptxprint-40-extra-view-edit');
  const firstLine = (value.split(/\r?\n/).find((l) => l.trim()) ?? '').slice(0, 80);
  check(
    value.length > 0 && !!from && readOnly && stateAfter === stateBefore,
    `(s6) View+edit › .tex file: ${value.length} characters, first line "${firstLine}"; "${from}"; read only=${readOnly}; "${stateAfter}" as before`,
  );
}

/** (s7) Publications: the list, or "No publications yet", shows (Full view) */
async function stepPublications(app, panel) {
  if (!EXTRA_ACTIONS) {
    skip('(s7) Publications list', 'TODO: its panel is on the extra-actions branch');
    return;
  }
  await setViewLevel(panel, 'Full');
  await showTab(panel, 'Publications');
  const status = panel.locator('#ptx-pub-status');
  await status.waitFor({ timeout: 30_000 });
  const text = (await status.innerText()).trim();
  await pt.screenshot(app, 'ptxprint-41-extra-publications');
  check(
    /^No publications yet\./.test(text) ||
      /^\d+ of \d+ publications selected for printing/.test(text),
    `(s7) Publications tab: "${text}"`,
  );
}

/**
 * (s8) Help › Create archive: a zip in the export folder, deleted right after. Never the home page
 * link or Open folder (they open a window).
 */
async function stepHelpArchive(app, panel) {
  if (!EXTRA_ACTIONS) {
    skip('(s8) Help › Create archive', 'TODO: its panel is on the extra-actions branch');
    return;
  }
  await showTab(panel, 'Help');
  const button = panel.locator('#ptx-help-archive');
  await button.waitFor({ timeout: 30_000 });
  if (!(await button.isEnabled()))
    throw new Error(
      `Create archive is disabled: ${await panel
        .locator('#ptx-help-archive-reason')
        .innerText()
        .catch(() => '')}`,
    );
  const filesBefore = new Set(filesIn(exportDir));
  await button.click();
  // PTXprint makes the PDF again first: the button is off while it runs
  await pt
    .pollFrame(
      panel,
      () => !!document.querySelector('#ptx-help-archive')?.hasAttribute('disabled'),
      15_000,
    )
    .catch(() => {});
  await pt.pollFrame(
    panel,
    () => !document.querySelector('#ptx-help-archive')?.hasAttribute('disabled'),
    TYPESET_TIMEOUT_MS,
  );
  const said = (
    await panel
      .getByText(/^Created .+\.zip in Documents\\Paratext exports\.$/)
      .first()
      .innerText()
      .catch(() => '')
  ).trim();
  const name = /^Created (.+\.zip) in /.exec(said)?.[1] ?? '';
  const zip = name ? path.join(exportDir, name) : '';
  const made = !!zip && !filesBefore.has(name) && existsSync(zip);
  const bytes = made ? statSync(zip).size : 0;
  await pt.screenshot(app, 'ptxprint-42-extra-help-archive');
  if (made) rmSync(zip, { force: true });
  check(
    made && bytes > 0 && !existsSync(zip),
    `(s8) Help › Create archive: "${said || 'no message'}"; ${name || 'no zip'} in ${exportDir} (${bytes} bytes), deleted after`,
  );
}

/** Chunk 3: the dialog frame (top rows, tab strip, divider, bottom bar, footer order, no Basic tab) */
async function stepFrame(app, panel, miniTabs) {
  const box = async (selector) =>
    (await panel.locator(selector).first().boundingBox()) ?? undefined;
  // Top rows: What to export above Configuration above the tabs; View level beside Configuration
  const wte = await box('#ptx-export-picker');
  const cfg = await box('#ptx-configuration');
  const row = await box('[role="tablist"]');
  const level = await box('#ptx-view-level');
  check(
    wte &&
      cfg &&
      row &&
      level &&
      wte.y < cfg.y &&
      cfg.y < row.y &&
      level.y >= cfg.y - 2 &&
      level.y < row.y,
    '(frame) top rows: What to export, then Configuration with the View level box, then the tabs',
  );
  check(
    (await panel.locator('#ptx-configuration-label').innerText()).trim() === 'Configuration' &&
      (await panel.locator('#ptx-view-level-label').innerText()).trim() === 'View level' &&
      (await panel.locator('#ptx-config-name').isVisible()),
    '(frame) the Configuration row has its label, the name box and the View level label',
  );
  // No Basic tab and no Project group, at any level
  let basicGone = !miniTabs.includes('Basic');
  const everyLevel = [];
  for (const levelName of ['Basic', 'Regular', 'Full']) {
    const tabs = await setViewLevel(panel, levelName);
    everyLevel.push(`${levelName}: ${tabs.length}`);
    if (tabs.includes('Basic')) basicGone = false;
  }
  const projectGroup = await panel.getByText('Project ID').count();
  check(
    basicGone && projectGroup === 0 && !(await panel.getByText('Transcelerator').count()),
    `(frame) no Basic tab, Project group or Transcelerator group (${everyLevel.join(', ')})`,
  );
  // One tab row that never wraps; narrow: the rest go into More tabs and the selected tab stays
  const full = await tabRow(panel);
  await pt.screenshot(app, 'ptxprint-40-frame-full-level');
  const start = await dragDivider(panel, 55);
  check(Math.abs(start - 55) <= 3, `(frame) the divider can be dragged back to 55/45 (${start})`);
  const narrowValue = await dragDivider(panel, 25);
  const narrow = await tabRow(panel);
  check(
    narrowValue < 35 && narrow.oneRow && narrow.more,
    `(frame) narrow settings (${narrowValue}%): one row of ${narrow.count} tabs with the More tabs button (wide: ${full.count} tabs, More=${full.more})`,
  );
  await pt.screenshot(app, 'ptxprint-41-frame-more-tabs');
  const menuTabs = await tabLabels(panel);
  const inMenu = menuTabs.slice(narrow.count);
  const pick = inMenu.find((t) => t === 'Publications') ?? inMenu.at(-1);
  await showTab(panel, pick);
  const selectedNow = (await panel.getByRole('tab', { selected: true }).allInnerTexts()).map((t) =>
    t.trim(),
  );
  check(
    selectedNow.includes(pick) && (await tabRow(panel)).oneRow,
    `(frame) a tab chosen from More tabs ("${pick}") is selected and in the row`,
  );
  // Either side can go to nothing
  const zero = await dragDivider(panel, 0);
  const settingsHidden = (await box('#ptx-settings-side'))?.width ?? 0;
  // At an extreme the grip lies under the float's own resize border (Simple mode): use the keys
  const hundred = await keyDivider(panel, 'End');
  const pdfWidth = (await box('#ptx-pdf-side'))?.width ?? 0;
  check(
    zero <= 1 && settingsHidden < 4 && hundred >= 99 && pdfWidth < 4,
    `(frame) the divider drags either side to nothing (settings ${zero}%, ${settingsHidden}px; PDF ${pdfWidth}px)`,
  );
  await keyDivider(panel, 'Home');
  for (let i = 0; i < 40 && Number(await panel.locator('#ptx-divider').getAttribute('aria-valuenow')) < 55; i += 1)
    await panel.locator('#ptx-divider').press('ArrowRight');
  const back = Number(await panel.locator('#ptx-divider').getAttribute('aria-valuenow'));
  check(Math.abs(back - 55) <= 3, `(frame) and back to 55/45 (${back})`);
  await setViewLevel(panel, 'Mini');
  // Bottom bar under the settings: Quick run beside Save; footer: Give feedback left, Create PDF right
  const save = await box('#ptx-save');
  const quick = await box('#ptx-quick-run');
  const side = await box('#ptx-settings-side');
  check(
    save &&
      quick &&
      side &&
      // The bar wraps in the narrow settings side: Save is then on the next row, at the right
      (Math.abs(save.y - quick.y) < 24 ? save.x > quick.x : save.y > quick.y) &&
      save.x + save.width <= side.x + side.width + 1,
    '(frame) Save sits beside Quick run (or on the row below when the bar wraps) in the bar under the settings',
  );
  const feedback = await box('#ptx-feedback');
  const create = await box('#ptx-create-pdf');
  const hint = await box('#ptx-close-hint');
  const afterRow = await box('#ptx-open-folder');
  check(
    feedback &&
      create &&
      hint &&
      afterRow &&
      feedback.x < hint.x &&
      hint.x < create.x &&
      Math.abs(feedback.y - create.y) < 24 &&
      afterRow.y < feedback.y,
    '(frame) footer: Give feedback and the close hint on the left, Create PDF on the right, file buttons above',
  );
  check(
    (await panel.locator('#ptx-feedback').innerText()).trim() === 'Give feedback' &&
      (await panel.locator('#ptx-quick-run').isVisible()),
    '(frame) Give feedback and Quick run are drawn (Give feedback is not clicked: it would open a web browser)',
  );
  await pt.screenshot(app, 'ptxprint-42-frame-footer');
}

/**
 * (s10) Search for settings: two letters list matches from every tab, hidden ones marked; choosing
 * "Side margin width" at Mini switches to Basic, opens Layout, highlights it and says so.
 */
async function stepSearch(app, panel) {
  await setViewLevel(panel, 'Mini');
  const box = panel.locator('#ptx-search input');
  await box.fill('m');
  await sleep(300);
  const listedOne = await panel.locator('#ptx-search-results').count();
  await box.fill('margin');
  await panel.locator('#ptx-search-results').waitFor({ timeout: 5000 });
  const side = panel.locator('[data-ptx-result="s_margins"]');
  const sideText = ((await side.innerText().catch(() => '')) || '').replace(/\s+/g, ' ').trim();
  const optionCount = await panel.locator('#ptx-search-results [role="option"]').count();
  await pt.screenshot(app, 'ptxprint-43-search-list');
  check(
    listedOne === 0 &&
      /Side margin width/.test(sideText) &&
      /Layout/.test(sideText) &&
      /shows from Basic/.test(sideText) &&
      optionCount > 1,
    `(s10) one letter lists nothing; "margin" lists ${optionCount} settings, among them "${sideText}"`,
  );
  // Settings of other tabs, and the controls a panel draws itself, are found too
  await box.fill('picture list');
  await sleep(300);
  const pictureText = (await panel.locator('#ptx-search-results').innerText()).replace(/\s+/g, ' ');
  check(
    /Generate picture list/.test(pictureText) && /Pictures/.test(pictureText),
    `(s10) a panel control of another tab is listed: "${pictureText.slice(0, 120)}"`,
  );
  await box.fill('margin');
  await side.waitFor({ timeout: 5000 });
  await side.click();
  await sleep(1200);
  const levelNow = (await panel.locator('#ptx-view-level').innerText()).trim();
  const tabSelected = await panel
    .getByRole('tab', { name: 'Layout', exact: true })
    .getAttribute('aria-selected')
    .catch(() => '');
  const lit = await panel.locator('[data-ptx-setting="s_margins"][data-ptx-hit]').count();
  const said = await statusText(panel);
  const emptied = (await box.inputValue()) === '';
  await pt.screenshot(app, 'ptxprint-44-search-found');
  check(
    levelNow === 'Basic' &&
      tabSelected === 'true' &&
      lit === 1 &&
      said.includes('Switched to View level Basic to show it.') &&
      emptied,
    `(s10) choosing it: View level "${levelNow}", Layout selected=${tabSelected}, highlighted=${lit}, status "${said}", box emptied=${emptied}`,
  );
  // Nothing matches: the next step is said; Escape clears the box, then the highlight
  await box.fill('zzzq');
  const emptyText = (
    (await panel
      .locator('#ptx-search-empty')
      .innerText()
      .catch(() => '')) || ''
  ).trim();
  await box.press('Escape');
  await sleep(300);
  const clearedBox = (await box.inputValue()) === '';
  await box.press('Escape');
  await sleep(300);
  const litAfter = await panel.locator('[data-ptx-hit]').count();
  check(
    emptyText === 'No settings match “zzzq”. Try a shorter word, such as “margin”.' &&
      clearedBox &&
      litAfter === 0,
    `(s10) no match: "${emptyText}"; Escape clears the box (${clearedBox}) and then the highlight (${litAfter === 0})`,
  );
  // Ctrl+F focuses the box; arrows and Enter choose; a setting already visible changes nothing else
  await panel.locator('#ptx-bottom-bar').click({ position: { x: 5, y: 5 } });
  await panel.locator('body').press('Control+f');
  const focused = await box.evaluate((el) => el === document.activeElement);
  await box.fill('margin');
  await sleep(300);
  await box.press('ArrowDown');
  const second = await panel
    .locator('#ptx-search-results [role="option"][aria-selected="true"]')
    .first()
    .getAttribute('data-ptx-result');
  await box.press('Enter');
  await sleep(1200);
  const litKeys = await panel.locator('[data-ptx-hit]').count();
  const lastSaid = await statusText(panel);
  const quiet = lastSaid === '' || lastSaid.startsWith('Switched to View level');
  check(
    focused && !!second && litKeys === 1 && quiet,
    `(s10) Ctrl+F focuses the box=${focused}; ArrowDown + Enter chose "${second}", highlighted=${litKeys}, status "${lastSaid}" is empty or a level switch=${quiet}`,
  );
  await box.press('Escape');
  await box.press('Escape');
}

/** The Quick run box is ticked */
async function quickRunOn(panel) {
  return (await panel.locator('#ptx-quick-run').getAttribute('aria-checked')) === 'true';
}

/**
 * (s11) Messages, toolbar, Contents, Quick run and Give feedback. Leaves Quick run
 * unticked and the book as BOOK.
 */
async function stepToolbarMessages(app, panel) {
  const create = typesetButton(panel);
  if (await quickRunOn(panel)) await panel.locator('#ptx-quick-run').click();
  await selectOnlyBook(panel, BOOK);
  await setRange(panel, '');

  // No books: Create PDF stays clickable and says what is wrong and how to fix it
  await chooseBooks(panel, []);
  const clickableNoBooks = await create.isEnabled();
  await create.click();
  await panel.locator('#ptx-status').waitFor({ timeout: 10_000 });
  const noBooksLine = await statusText(panel);
  await pt.screenshot(app, 'ptxprint-45-no-books');
  check(
    clickableNoBooks &&
      noBooksLine.startsWith('No books to print.') &&
      noBooksLine.includes(
        'In What to export, at the top, choose a book in Book(s), or choose Several books… and pick books. Then click Create PDF again.',
      ),
    `(s11) no books: Create PDF clickable=${clickableNoBooks}, status "${noBooksLine}"`,
  );
  await panel.locator('#ptx-status-dismiss').click();
  await selectOnlyBook(panel, BOOK);

  // An invalid Range: the alert's title and a Close button
  await panel.locator('#ptx-range').fill('9');
  await panel.locator('#ptx-range').press('Enter');
  const rangeAlert = await takeAlert(panel);
  check(
    rangeAlert?.title === 'Invalid book list or reference' &&
      /only has 4 chapters/.test(rangeAlert.text),
    `(s11) invalid Range: alert "${rangeAlert?.title}": "${(rangeAlert?.text ?? '').replace(/\s+/g, ' ')}"`,
  );
  await setRange(panel, '');

  // A normal run, then a Quick run clicked twice (the second click says "Printing busy")
  const normal = await typeset(panel);
  const normalPages = normal.pages > 0 ? pagesOf(normal.text) : 0;
  check(
    normal.ok && normalPages > 0,
    `(s11) a normal run: ${normalPages} pages in ${normal.seconds} s`,
  );
  await panel.locator('#ptx-quick-run').click();
  const tickedNow = await quickRunOn(panel);
  const t0 = Date.now();
  await create.click();
  await panel.locator('#ptx-stop').waitFor({ state: 'visible', timeout: 15_000 });
  const enabledWhileRunning = await create.isEnabled();
  const updateEnabled = await panel.locator('#ptx-update-pdf').isEnabled();
  await create.click();
  await panel.locator('#ptx-status').waitFor({ timeout: 10_000 });
  const busyLine = await statusText(panel);
  await pt.screenshot(app, 'ptxprint-46-printing-busy');
  await panel.locator('#ptx-stop').waitFor({ state: 'detached', timeout: TYPESET_TIMEOUT_MS });
  await panel.locator('canvas.ptx-pdf-page').first().waitFor({ timeout: 60_000 });
  const quickSeconds = ((Date.now() - t0) / 1000).toFixed(1);
  const quickText = await panel.locator('body').innerText();
  const quickPages = pagesOf(quickText);
  check(
    tickedNow &&
      enabledWhileRunning &&
      updateEnabled &&
      busyLine.startsWith('Printing busy') &&
      busyLine.includes(
        'Wait for the PDF that is being made to finish, then click Create PDF again.',
      ),
    `(s11) while a PDF is made Create PDF (${enabledWhileRunning}) and Update PDF (${updateEnabled}) stay clickable; the second click says "${busyLine}"`,
  );
  check(
    quickPages > 0 && quickPages === normalPages,
    `(s11) Quick run made a PDF: ${quickPages} pages (a normal run ${normalPages}), about ${quickSeconds} s in all, a normal run ${normal.seconds} s`,
  );
  const quickName = await createdName(panel);
  const quickMark = (await panel.locator('#ptx-created-quick').innerText().catch(() => '')).trim();
  const quickNote = (await panel.locator('#ptx-quick-run-note').innerText().catch(() => '')).trim();
  check(
    /_quick\.pdf$/.test(quickName) &&
      quickMark === '(Quick run: a draft, not a final PDF)' &&
      quickNote.startsWith('On:'),
    `(s11) a Quick run is marked: file ${quickName}, footer "${quickMark}", note beside the box "${quickNote}"`,
  );

  // The toolbar: Pages: N, four icon buttons with PTXprint's tooltips, the inert page-fixing boxes
  const position = (await panel.locator('#ptx-pdf-position').innerText()).trim();
  const tools = [
    [
      '#ptx-open-pdf',
      'Open the PDF',
      "Open the PDF in the system's default PDF viewer (e.g. Evince, Acrobat or SumatraPDF).",
    ],
    [
      '#ptx-tool-open-folder',
      'Open the folder',
      'Open the folder which contains the PDF file(s) created for this project.',
    ],
    [
      '#ptx-tool-save-copy',
      'Save a copy of this PDF',
      'Save a COPY of this PDF with a new name and/or different folder.',
    ],
    [
      '#ptx-tool-print',
      'Print the PDF on paper',
      'Print the PDF on paper using a physical printer connected to this device.',
    ],
  ];
  const toolState = [];
  for (const [id, name, tip] of tools) {
    const el = panel.locator(id);
    toolState.push({
      name,
      right:
        (await el.getAttribute('aria-label')) === name &&
        (await el.getAttribute('title')) === tip &&
        (await el.isEnabled()),
    });
  }
  const adjustments = await panel.locator('#ptx-pdf-adjustments').isDisabled();
  const boxes = await panel.locator('#ptx-pdf-boxes').isDisabled();
  await pt.screenshot(app, 'ptxprint-47-toolbar-contents');
  check(
    position === `Pages: ${quickPages}` && toolState.every((s) => s.right) && adjustments && boxes,
    `(s11) toolbar: "${position}"; icon buttons with PTXprint's tooltips, enabled: ${toolState.map((s) => `${s.name}=${s.right}`).join(', ')}; Adjustments and Paragraph boxes inert=${adjustments && boxes}`,
  );

  // Contents: books and chapters from the PDF; a click jumps to the page
  const entries = await panel
    .locator('#ptx-pdf-contents button')
    .evaluateAll((els) =>
      els.map((el) => ({ text: el.textContent.trim(), page: Number(el.dataset.page) })),
    );
  const target = [...entries].sort((a, b) => b.page - a.page)[0];
  let jumped = '';
  if (target) {
    await panel.locator(`#ptx-pdf-contents button[data-page="${target.page}"]`).last().click();
    await sleep(800);
    jumped = await panel.locator('#ptx-pdf-page').inputValue();
  }
  check(
    entries.length > 1 && !!target && target.page > 1 && jumped === String(target.page),
    `(s11) Contents lists ${entries.length} entries (${entries
      .slice(0, 4)
      .map((e) => `${e.text} p${e.page}`)
      .join(
        ', ',
      )}); clicking "${target?.text}" goes to page ${target?.page}: the page box says ${jumped}`,
  );

  // The toolbar's Save a copy opens the same panel; Open the folder opens File Explorer on the export folder
  await panel.locator('#ptx-tool-save-copy').click();
  const copyOpen = await panel
    .locator('#ptx-copy-panel')
    .waitFor({ timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  if (copyOpen) await panel.locator('#ptx-copy-cancel').click();
  const exportDir = path.join(documentsFolder(), 'Paratext exports', PROJECT);
  const explorerBefore = explorerWindowsOn(exportDir).map((w) => String(w.hwnd));
  await panel.locator('#ptx-tool-open-folder').click();
  const folderFeedback = panel.locator('#ptx-footer-feedback');
  await folderFeedback.waitFor({ timeout: 30_000 }).catch(() => {});
  const folderLine = (await folderFeedback.innerText().catch(() => '')).trim();
  let explorerNew = [];
  const explorerDeadline = Date.now() + 15_000;
  while (Date.now() < explorerDeadline) {
    explorerNew = explorerWindowsOn(exportDir).filter(
      (w) => !explorerBefore.includes(String(w.hwnd)),
    );
    if (explorerNew.length) break;
    await sleep(1000);
  }
  closeExplorerWindows(explorerNew.map((w) => String(w.hwnd)));
  check(
    copyOpen &&
      folderLine.startsWith(`Opened Documents\\Paratext exports\\${PROJECT}, with `) &&
      explorerNew.length > 0,
    `(s11) the toolbar's Save a copy opens its panel (${copyOpen}); Open the folder says "${folderLine}" and File Explorer showed it (${explorerNew.length} new window, closed)`,
  );

  // Give feedback: window.open is replaced in this frame, so the call is seen and no browser opens
  await panel.evaluate(() => {
    window.__ptxOpened = [];
    window.open = (...args) => {
      window.__ptxOpened.push(args.map(String));
      return undefined;
    };
  });
  await panel.locator('#ptx-feedback').click();
  await sleep(500);
  const opened = await panel.evaluate(() => window.__ptxOpened);
  const feedbackLine = await statusText(panel);
  await pt.screenshot(app, 'ptxprint-48-give-feedback');
  check(
    opened.length === 1 &&
      opened[0][0] === 'https://tiny.cc/ptxprintfeedback' &&
      feedbackLine.replace(/ Dismiss$/, '') === 'Opened PTXprint’s feedback form in your web browser.',
    `(s11) Give feedback calls window.open(${opened[0]?.[0]}, ${opened[0]?.[1]}) once; status "${feedbackLine}"`,
  );
  await panel
    .locator('#ptx-status-dismiss')
    .click()
    .catch(() => {});

  // Leave Quick run unticked
  if (await quickRunOn(panel)) await panel.locator('#ptx-quick-run').click();
}

/** Quick run is remembered: tick it, close the dialog, a new one shows it ticked; then untick it */
async function stepQuickRunRemembered(app, panel, opened) {
  await panel.locator('#ptx-quick-run').click();
  await sleep(1000);
  await pt.closeTab(app, DIALOG_TITLE + PROJECT);
  const second = await openExtraPanel(app);
  // The saved setting loads a moment after the dialog opens
  let remembered = await quickRunOn(second.panel);
  for (let i = 0; i < 20 && !remembered; i += 1) {
    await sleep(500);
    remembered = await quickRunOn(second.panel);
  }
  if (remembered) await second.panel.locator('#ptx-quick-run').click();
  await sleep(1000);
  const afterUntick = await quickRunOn(second.panel);
  check(
    remembered && !afterUntick,
    `(s11) Quick run is remembered: a new dialog shows it ticked (${remembered}); unticked again (${!afterUntick})`,
  );
  return second.panel;
}

/** Extra tabs, in a fresh dialog; it is closed after */
async function extra(app) {
  const { panel, opened } = await openExtraPanel(app);
  await extraStep(app, panel, '(s3) Configuration menu', () => stepResetDelete(app, panel));
  await extraStep(app, panel, '(s9) Lock and Unlock', () => stepLock(app, panel));
  await extraStep(app, panel, '(s10) Search for settings', () => stepSearch(app, panel));
  await extraStep(app, panel, '(s11) Messages, toolbar, Contents', () =>
    stepToolbarMessages(app, panel),
  );
  // Create PDF saves: the later steps go on in the run's own configuration, never Default
  if (CONFIG !== 'Default') await selectConfig(panel, CONFIG).catch(() => {});
  const tabs = await setViewLevel(panel, 'Regular');
  check(
    ['Styles', 'Pictures', 'View+edit', 'Advanced', 'Finishing'].every((t) => tabs.includes(t)),
    `Regular view shows the extra tabs: ${tabs.join(', ')}`,
  );
  await extraStep(app, panel, '(s5) TeXpert', () => stepTexpert(app, panel));
  await extraStep(app, panel, '(s4) Path setting', () => stepPath(app, panel));
  await extraStep(app, panel, '(s2) Pictures', () => stepPictures(app, panel));
  await extraStep(app, panel, '(s1) Styles', () => stepStyles(app, panel));
  await extraStep(app, panel, '(s6) View+edit', () => stepViewer(app, panel));
  await extraStep(app, panel, '(s7) Publications', () => stepPublications(app, panel));
  await extraStep(app, panel, '(s8) Help', () => stepHelpArchive(app, panel));
  await extraStep(app, panel, '(s12) Import scripture, Import settings, Copy', () =>
    stepTransfer(app, panel),
  );
  let lastPanel = panel;
  await extraStep(app, panel, '(s11) Quick run remembered', async () => {
    lastPanel = await stepQuickRunRemembered(app, panel, opened);
  });
  void lastPanel;
  await pt.closeTab(app, DIALOG_TITLE + PROJECT);
  if (opened) await pt.closeTab(app, `${PROJECT} (`);
}

// #endregion

// #region (s12) Import scripture, Import settings and Copy configuration

/** The one scratch project the run may make (by Import scripture; invented text; removed after) */
const SCRATCH = 'E2EScratch';
const ptxprintDir = path.join(pt.PROJECTS_DIR, '_PTXprint');
const scratchDir = path.join(ptxprintDir, SCRATCH);
const ptxprintDirExisted = existsSync(ptxprintDir);
for (const leftover of [scratchDir, path.join(pt.PROJECTS_DIR, SCRATCH)])
  if (existsSync(leftover)) {
    pt.log(`${leftover} already exists: not running (it would be removed)`);
    process.exit(1);
  }
/**
 * The only projects the run lists, reads or writes: the test project and its one scratch project.
 * An environment variable for the Paratext 10 this run launches (it dies with the process, so a crash
 * leaves nothing blocking the extension); a file from an older run is deleted if one is left.
 */
process.env.PTXPRINT_PT10_E2E_PROJECTS = `${PROJECT},${SCRATCH}`;
process.on('exit', () => {
  delete process.env.PTXPRINT_PT10_E2E_PROJECTS;
});
rmSync(path.join(process.env.LOCALAPPDATA ?? '', 'ptxprint-pt10', 'test-projects.json'), {
  force: true,
});
const transferTemp = mkdtempSync(path.join(os.tmpdir(), 'ptx-e2e-transfer-'));

/** Removes the scratch project, what Import scripture made around it, the temp files and the project list */
function removeScratch() {
  rmSync(scratchDir, { recursive: true, force: true });
  if (!ptxprintDirExisted && existsSync(ptxprintDir)) {
    const left = filesIn(ptxprintDir).filter((f) => f !== 'ReadMe.txt');
    if (!left.length) rmSync(ptxprintDir, { recursive: true, force: true });
  }
  rmSync(transferTemp, { recursive: true, force: true });
}

/** The invented bundle (a Settings.xml and one book of invented words) as a .zip, and a file that is no zip */
function makeScratchBundle() {
  const src = path.join(transferTemp, 'bundle-src');
  mkdirSync(src);
  writeFileSync(
    path.join(src, 'Settings.xml'),
    `<?xml version="1.0" encoding="utf-8"?>\n<ScriptureText>\n  <Name>${SCRATCH}</Name>\n  <FullName>Invented scratch project</FullName>\n  <Encoding>65001</Encoding>\n  <Guid>fedcba9876543210fedcba9876543210</Guid>\n  <Naming PrePart="" PostPart="${SCRATCH}.SFM" BookNameForm="41MAT" />\n</ScriptureText>\n`,
  );
  writeFileSync(
    path.join(src, `57PHM${SCRATCH}.SFM`),
    '\\id PHM Invented\n\\h Invented\n\\mt Invented sample\n\\c 1\n\\p\n\\v 1 Invented words one.\n\\v 2 Invented words two.\n',
  );
  const zip = path.join(transferTemp, 'invented-bundle.zip');
  powershell(
    'Compress-Archive -Path (Join-Path $env:PTX_SRC "*") -DestinationPath $env:PTX_ZIP -Force',
    { PTX_SRC: src, PTX_ZIP: zip },
  );
  const notZip = path.join(transferTemp, 'not-a-bundle.zip');
  writeFileSync(notZip, 'this is not a zip file');
  return { zip, notZip };
}

/** A Select's choices as text (opened, read, closed) */
async function selectChoices(panel, id) {
  await panel.locator(id).click();
  await panel.getByRole('option').first().waitFor({ timeout: 10_000 });
  const choices = (await panel.getByRole('option').allInnerTexts()).map((t) => t.trim());
  await panel.locator('body').press('Escape');
  await sleep(300);
  return choices;
}

async function chooseSelect(panel, id, text) {
  await panel.locator(id).click();
  await panel.getByRole('option', { name: text, exact: true }).click();
  await sleep(400);
}

const isChecked = async (panel, id) =>
  (await panel.locator(id).getAttribute('aria-checked')) === 'true';
const isOff = async (panel, id) => (await panel.locator(id).isDisabled()) === true;
const textOf = async (panel, id) =>
  (
    await panel
      .locator(id)
      .innerText()
      .catch(() => '')
  )
    .replace(/\s+/g, ' ')
    .trim();

/** The confirmation window: its title and text */
async function confirmWindow(panel) {
  await panel.locator('#ptx-confirm-write').waitFor({ timeout: 10_000 });
  return {
    title: await textOf(panel, '#ptx-confirm-write-title'),
    text: await textOf(panel, '#ptx-confirm-write-text'),
  };
}

async function openImport(panel) {
  await chooseConfigMenu(panel, 'importSettings');
  await panel.locator('#ptx-import-dialog').waitFor({ timeout: 15_000 });
  // The project list and the open project's configurations are in
  await pt.pollFrame(
    panel,
    () => !document.querySelector('#ptx-import-why')?.textContent?.includes('Loading the projects'),
    30_000,
  );
}

async function stepTransfer(app, panel) {
  const configsFolder = path.join(projectDir, 'shared', 'ptxprint');
  const configsBefore = filesIn(configsFolder).sort();
  const bundles = makeScratchBundle();
  const openedLinks = async () => panel.evaluate(() => window.__ptxOpened ?? []);

  // The menu by View level
  await selectConfig(panel, CONFIG);
  const idsAt = async (level) => {
    await setViewLevel(panel, level);
    const ids = (await openConfigMenu(panel)).map((m) => m.id);
    await closeMenus(panel);
    return ids;
  };
  const mini = await idsAt('Mini');
  const basic = await idsAt('Basic');
  const regular = await idsAt('Regular');
  const full = await idsAt('Full');
  await closeMenus(panel);
  check(
    mini.join() === 'reset,delete,lock' &&
      basic.join() === 'reset,delete,lock,importSettings' &&
      regular.join() === 'reset,delete,lock,importSettings,copyConfig' &&
      full.join() === 'reset,delete,lock,importSettings,copyConfig,saveAs',
    `(s12) the "…" menu: Mini [${mini}], Basic [${basic}], Regular [${regular}], Full [${full}]`,
  );
  await setViewLevel(panel, 'Regular');
  await selectConfig(panel, 'Default');
  const copyDefault = await menuEntry(panel, 'copyConfig');
  check(
    copyDefault?.disabled &&
      copyDefault.text === 'Copy configuration to other projects… The Default configuration can’t be copied.',
    `(s12) Copy… for Default: "${copyDefault?.text}"${copyDefault?.disabled ? ' (off)' : ' (ON)'}`,
  );
  await selectConfig(panel, CONFIG);
  const copyOn = await menuEntry(panel, 'copyConfig');
  const importEntry = await menuEntry(panel, 'importSettings');
  check(
    copyOn?.text === 'Copy configuration to other projects…' && !copyOn.disabled &&
      importEntry?.text === 'Import settings…' && !importEntry.disabled,
    `(s12) a saved configuration can be copied and imported into: "${copyOn?.text}", "${importEntry?.text}"`,
  );

  // Import settings: the window, the project list (only the test project: the run's short list), the groups
  await openImport(panel);
  const title = await panel.locator('#ptx-import-dialog').getByRole('heading').first().innerText();
  const unsavedNote = await panel.locator('#ptx-import-unsaved-note').isVisible();
  const sprojStart = await panel.locator('#ptx-import-sproj').innerText();
  const tprojChoices = await selectChoices(panel, '#ptx-import-tproj');
  const allOn = await isChecked(panel, '#ptx-import-all');
  await pt.screenshot(app, 'ptxprint-50-import-settings');
  check(
    title.trim() === 'PTXprint: Import settings' &&
      sprojStart.trim() === PROJECT &&
      tprojChoices.join('|') === `${PROJECT}|Import…` &&
      allOn && unsavedNote,
    `(s12) Import settings: "${title.trim()}", source project ${sprojStart.trim()}, target projects [${tprojChoices}] (the test run's short list), Everything ${allOn}, unsaved-changes note ${unsavedNote}`,
  );
  await panel.locator('#ptx-import-all').click();
  const groups = await panel.locator('#ptx-import-opts label').allInnerTexts();
  const off = [];
  for (const id of ['styles', 'pictures', 'frt', 'cover', 'front', 'script'])
    if (await isOff(panel, `#ptx-import-${id}`)) off.push(id);
  const layoutOn = !(await isOff(panel, '#ptx-import-layout'));
  const layoutTip = await panel.locator('label[for="ptx-import-layout"]').evaluate((el) => el.parentElement?.title ?? '');
  const reasonNone = await textOf(panel, '#ptx-import-why');  // a source or a group is still to choose
  check(
    groups.length === 17 && groups[0].trim() === 'Layout' && groups[16].trim() === 'Finishing settings' &&
      off.join() === 'styles,pictures,frt,cover,front,script' && layoutOn &&
      layoutTip === 'Import page size, margins, columns, line spacing and related settings.' &&
      reasonNone !== '' &&
      (await isOff(panel, '#ptx-import-ok')),
    `(s12) What to import: ${groups.length} groups (${groups[0]?.trim()} … ${groups[16]?.trim()}), file groups off for the open configuration [${off}], Layout's tooltip ok=${layoutTip.length > 0}, reason "${reasonNone}"`,
  );
  await panel.locator('#ptx-import-tgt-folder').click();
  const forcedAll = (await isChecked(panel, '#ptx-import-all')) && (await isOff(panel, '#ptx-import-all'));
  await panel.locator('#ptx-import-tgt-prjcfg').click();
  check(forcedAll, '(s12) an external folder target forces Everything (ticked, off)');

  // Import…: Import scripture (the sample text button is checked, never clicked: it would add a project)
  await panel.evaluate(() => {
    window.__ptxOpened = [];
    window.open = (...args) => {
      window.__ptxOpened.push(args.map(String));
      return undefined;
    };
  });
  await chooseSelect(panel, '#ptx-import-tproj', 'Import…');
  await panel.locator('#ptx-scripture-dialog').waitFor({ timeout: 10_000 });
  const sTitle = await panel.locator('#ptx-scripture-dialog').getByRole('heading').first().innerText();
  const bsbOn = !(await isOff(panel, '#ptx-scripture-bsb'));
  const bsbText = await textOf(panel, '#ptx-scripture-bsb');
  const r0 = await textOf(panel, '#ptx-scripture-why');
  await panel.locator('#ptx-scripture-file').fill(bundles.notZip);
  const r1 = await textOf(panel, '#ptx-scripture-why');
  await panel.locator('#ptx-scripture-name').fill('Has Space');
  const r2 = await textOf(panel, '#ptx-scripture-why');
  await panel.locator('#ptx-scripture-name').fill(PROJECT);
  const r3 = await textOf(panel, '#ptx-scripture-why');
  await panel.locator('#ptx-scripture-dbl').click();
  await panel.locator('#ptx-scripture-openbible').click();
  const links = await openedLinks();
  await pt.screenshot(app, 'ptxprint-51-import-scripture');
  check(
    sTitle.trim() === 'PTXprint: Import scripture' && bsbOn && bsbText === 'Install BSB' &&
      r0 === 'Type where the .zip file is.' && r1 === 'Assign a name for the project.' &&
      r2 === 'Use a new name without spaces or special characters.' && r3 === r2 &&
      links.length === 2 && links[0][0] === 'https://app.library.bible/content?licenseType=open' &&
      links[1][0] === 'https://open.bible/bibles/',
    `(s12) Import scripture: "${sTitle.trim()}", Install BSB on=${bsbOn}, reasons "${r0}" / "${r1}" / "${r2}", links ${links.map((l) => l[0]).join(' , ')}`,
  );
  // A file that is no bundle: PTXprint's message, and no project is left
  await panel.locator('#ptx-scripture-name').fill(SCRATCH);
  // Import scripture asks first, naming the new project and the _PTXprint folder; Cancel adds nothing
  await panel.locator('#ptx-scripture-ok').click();
  const askScripture = await confirmWindow(panel);
  await panel.locator('#ptx-confirm-write-cancel').click();
  await sleep(500);
  check(
    askScripture.title === `Add the project ${SCRATCH}?` &&
      askScripture.text.includes('_PTXprint folder inside your Paratext projects folder') &&
      askScripture.text.includes(bundles.notZip) &&
      !existsSync(scratchDir),
    `(s12) Import scripture asks first: "${askScripture.title}"; Cancel made nothing (${!existsSync(scratchDir)})`,
  );
  await panel.locator('#ptx-scripture-ok').click();
  await confirmWindow(panel);
  await panel.locator('#ptx-confirm-write-go').click();
  await panel.locator('#ptx-message-dialog').waitFor({ timeout: 60_000 });
  const faultyTitle = await panel.locator('#ptx-message-dialog').getByRole('heading').first().innerText();
  const faultyText = await textOf(panel, '#ptx-message-text');
  await panel.locator('#ptx-message-close').click();
  check(
    faultyTitle.trim() === 'Faulty Scripture Text Bundle' &&
      faultyText === 'Check if you have selected a valid scripture text bundle (ZIP) file.' &&
      !existsSync(scratchDir),
    `(s12) a file that is no bundle: "${faultyTitle.trim()}", nothing made (${!existsSync(scratchDir)})`,
  );
  // The invented bundle becomes the scratch project, in _PTXprint
  await panel.locator('#ptx-scripture-file').fill(bundles.zip);
  await panel.locator('#ptx-scripture-ok').click();
  await confirmWindow(panel);
  await panel.locator('#ptx-confirm-write-go').click();
  const imported = await statusSays(panel, `Imported the Scripture bundle as the project ${SCRATCH}.`, 120_000);
  check(
    imported && existsSync(path.join(scratchDir, 'Settings.xml')) &&
      existsSync(path.join(ptxprintDir, 'ReadMe.txt')) &&
      !existsSync(path.join(pt.PROJECTS_DIR, SCRATCH)),
    `(s12) the invented bundle became ${SCRATCH} in _PTXprint (status ${imported}, Settings.xml ${existsSync(path.join(scratchDir, 'Settings.xml'))})`,
  );

  // Import settings into the scratch project: a new configuration, then an existing one, then a folder
  const scratchCfg = (name) => path.join(scratchDir, 'shared', 'ptxprint', name);
  await openImport(panel);
  const choicesNow = await selectChoices(panel, '#ptx-import-tproj');
  check(
    choicesNow.join('|') === `${SCRATCH}|${PROJECT}|Import…`,
    `(s12) the project list now has [${choicesNow}] (only the run's short list)`,
  );
  await chooseSelect(panel, '#ptx-import-tproj', SCRATCH);
  await panel.locator('#ptx-import-tcfg').fill('FromMain');
  await chooseSelect(panel, '#ptx-import-scfg', CONFIG);
  const forcedNew = (await isChecked(panel, '#ptx-import-all')) && (await isOff(panel, '#ptx-import-all'));
  await panel.locator('#ptx-import-ok').click();
  const confirmNew = await confirmWindow(panel);
  await pt.screenshot(app, 'ptxprint-52-import-confirm');
  await panel.locator('#ptx-confirm-write-cancel').click();
  await sleep(500);
  check(
    forcedNew &&
      confirmNew.title === `Import settings into ${SCRATCH}::FromMain?` &&
      confirmNew.text.includes(`This writes into the project ${SCRATCH}, which is not the project open here.`) &&
      confirmNew.text.includes('“FromMain” is new there') &&
      !existsSync(path.join(scratchDir, 'shared')),
    `(s12) a new configuration in another project asks first, naming it: "${confirmNew.title}"; Cancel wrote nothing (${!existsSync(path.join(scratchDir, 'shared'))})`,
  );
  await panel.locator('#ptx-import-ok').click();
  await confirmWindow(panel);
  await panel.locator('#ptx-confirm-write-go').click();
  const doneNew = await statusSays(panel, `Imported Settings into: ${SCRATCH}::FromMain`, 180_000);
  check(
    doneNew && existsSync(path.join(scratchCfg('FromMain'), 'ptxprint.cfg')),
    `(s12) imported ${CONFIG} into ${SCRATCH}::FromMain (status ${doneNew}; ptxprint.cfg ${existsSync(path.join(scratchCfg('FromMain'), 'ptxprint.cfg'))})`,
  );
  await panel.locator('#ptx-status-dismiss').click().catch(() => {});

  // An existing configuration takes only the ticked group, after a question that says it replaces
  await openImport(panel);
  await chooseSelect(panel, '#ptx-import-tproj', SCRATCH);
  await pt.pollFrame(
    panel,
    () => !document.querySelector('#ptx-import-tcfg-list')?.hasAttribute('disabled'),
    30_000,
  );
  await panel.locator('#ptx-import-tcfg').fill('FromMain');
  await chooseSelect(panel, '#ptx-import-scfg', CONFIG);
  const everythingFree = !(await isOff(panel, '#ptx-import-all'));
  await panel.locator('#ptx-import-all').click();
  await panel.locator('#ptx-import-layout').click();
  await panel.locator('#ptx-import-ok').click();
  const confirmOld = await confirmWindow(panel);
  await panel.locator('#ptx-confirm-write-go').click();
  const doneOld = await statusSays(panel, `Imported Settings into: ${SCRATCH}::FromMain`, 180_000);
  check(
    everythingFree && doneOld && confirmOld.text.includes('“FromMain” is already there'),
    `(s12) a group into an existing configuration: Everything not forced (${everythingFree}), question says "${confirmOld.text.slice(-120)}", status ${doneOld}`,
  );
  await panel.locator('#ptx-status-dismiss').click().catch(() => {});

  // An external folder: no folder typed gives PTXprint's message; a new folder gets the settings after a question
  const outFolder = path.join(transferTemp, 'settings-out');
  await openImport(panel);
  await chooseSelect(panel, '#ptx-import-sproj', PROJECT);
  await chooseSelect(panel, '#ptx-import-scfg', CONFIG);
  await panel.locator('#ptx-import-tgt-folder').click();
  await panel.locator('#ptx-import-ok').click();
  const noFolder = await statusSays(panel, 'Undefined target folder. Could not export settings!', 20_000);
  const noFolderFix = (await statusText(panel)).includes('Type the folder to export the settings to.');
  check(noFolder && noFolderFix, `(s12) no folder typed: PTXprint's message (${noFolder}) and the fix (${noFolderFix})`);
  await panel.locator('#ptx-status-dismiss').click().catch(() => {});
  await openImport(panel);
  await chooseSelect(panel, '#ptx-import-scfg', CONFIG);
  await panel.locator('#ptx-import-tgt-folder').click();
  await panel.locator('#ptx-import-folder').fill(outFolder);
  await panel.locator('#ptx-import-ok').click();
  const confirmFolder = await confirmWindow(panel);
  await panel.locator('#ptx-confirm-write-go').click();
  const exported = await statusSays(panel, `Exported Settings to: ${outFolder}`, 120_000);
  check(
    exported && confirmFolder.title === 'Write the settings to a folder?' &&
      existsSync(path.join(outFolder, 'ptxprint.cfg')),
    `(s12) exported to a new folder after a question (status ${exported}; ptxprint.cfg ${existsSync(path.join(outFolder, 'ptxprint.cfg'))})`,
  );
  await panel.locator('#ptx-status-dismiss').click().catch(() => {});

  // Into the open configuration: unsaved changes; Reset in this window puts PTXprint's defaults first
  await openImport(panel);
  await panel.locator('#ptx-import-reset').click();
  const resetLine = await statusSays(panel, `Every setting of “${CONFIG}” is back to PTXprint's defaults.`, 20_000);
  await openImport(panel);
  await chooseSelect(panel, '#ptx-import-sproj', SCRATCH);
  await pt.pollFrame(panel, () => document.querySelector('#ptx-import-scfg')?.textContent?.includes('FromMain'), 30_000);
  await panel.locator('#ptx-import-ok').click();
  const doneOpen = await statusSays(panel, `Imported Settings into: ${PROJECT}::${CONFIG}`, 180_000);
  const openLine = await statusText(panel);
  check(
    resetLine && doneOpen && openLine.includes('These are unsaved changes: Save keeps them.'),
    `(s12) Reset (${resetLine}), then an import into the open configuration: "${openLine}"`,
  );
  await panel.locator('#ptx-status-dismiss').click().catch(() => {});

  // Copy configuration to other projects
  await chooseConfigMenu(panel, 'copyConfig');
  await panel.locator('#ptx-copy-dialog').waitFor({ timeout: 15_000 });
  await pt.pollFrame(panel, () => !document.querySelector('#ptx-copy-projects')?.textContent?.includes('Loading'), 30_000);
  const cTitle = await panel.locator('#ptx-copy-dialog').getByRole('heading').first().innerText();
  const targets = (await panel.locator('#ptx-copy-projects label').allInnerTexts()).map((t) => t.trim());
  const cWhy = await textOf(panel, '#ptx-copy-why');
  const cOff = await isOff(panel, '#ptx-copy-ok');
  const modes = (await panel.locator('#ptx-copy-dialog fieldset label').allInnerTexts()).map((t) => t.trim());
  const keepVars = await isChecked(panel, '#ptx-copy-skipvars');
  await pt.screenshot(app, 'ptxprint-53-copy-config');
  check(
    cTitle.trim() === 'PTXprint: Copy configuration to…' &&
      targets.join('|') === `${SCRATCH} – Invented scratch project` && cOff &&
      cWhy === 'Choose at least one project to copy to.' &&
      modes.join('|') === 'Do not replace existing config|Merge configurations from both|Overwrite with recent changes' &&
      keepVars,
    `(s12) Copy: "${cTitle.trim()}", other projects [${targets}] (the test project is not offered to itself), Copy off with "${cWhy}", choices [${modes}], keep variables ${keepVars}`,
  );
  await panel.locator(`#ptx-copy-p-${SCRATCH}`).click();
  await panel.locator('#ptx-copy-ok').click();
  const confirmCopy = await confirmWindow(panel);
  await panel.locator('#ptx-confirm-write-cancel').click();
  await sleep(500);
  check(
    confirmCopy.title === `Copy “${CONFIG}” into other projects?` &&
      confirmCopy.text.includes(`This writes into ${SCRATCH}, not into the project open here.`) &&
      !existsSync(scratchCfg(CONFIG)),
    `(s12) Copy asks first, naming ${SCRATCH}: "${confirmCopy.title}"; Cancel wrote nothing (${!existsSync(scratchCfg(CONFIG))})`,
  );
  await panel.locator('#ptx-copy-ok').click();
  await confirmWindow(panel);
  await panel.locator('#ptx-confirm-write-go').click();
  const copied = await statusSays(panel, `Copied “${CONFIG}” to ${SCRATCH}.`, 180_000);
  check(
    copied && existsSync(path.join(scratchCfg(CONFIG), 'ptxprint.cfg')),
    `(s12) copied ${CONFIG} to ${SCRATCH} (status ${copied}; ptxprint.cfg ${existsSync(path.join(scratchCfg(CONFIG), 'ptxprint.cfg'))})`,
  );
  await panel.locator('#ptx-status-dismiss').click().catch(() => {});
  // Again with "Do not replace": nothing is copied, and it says why; then Overwrite
  await chooseConfigMenu(panel, 'copyConfig');
  await panel.locator('#ptx-copy-dialog').waitFor({ timeout: 15_000 });
  await panel.locator(`#ptx-copy-p-${SCRATCH}`).click();
  await panel.locator('#ptx-copy-ok').click();
  await confirmWindow(panel);
  await panel.locator('#ptx-confirm-write-go').click();
  const nothing = await statusSays(panel, 'Nothing was copied.', 120_000);
  const nothingLine = await statusText(panel);
  check(
    nothing && nothingLine.includes(`Not copied to ${SCRATCH}: “${CONFIG}” is already there, and you chose not to replace it.`),
    `(s12) "Do not replace existing config": "${nothingLine}"`,
  );
  await panel.locator('#ptx-status-dismiss').click().catch(() => {});
  await chooseConfigMenu(panel, 'copyConfig');
  await panel.locator('#ptx-copy-dialog').waitFor({ timeout: 15_000 });
  await panel.locator(`#ptx-copy-p-${SCRATCH}`).click();
  await panel.locator('#ptx-copy-mode-overwrite').click();
  await panel.locator('#ptx-copy-ok').click();
  const confirmOver = await confirmWindow(panel);
  await panel.locator('#ptx-confirm-write-go').click();
  const overwritten = await statusSays(panel, `Copied “${CONFIG}” to ${SCRATCH}.`, 180_000);
  check(
    overwritten && confirmOver.text.includes('it is overwritten with recent changes'),
    `(s12) "Overwrite with recent changes" asks and copies (status ${overwritten})`,
  );
  await panel.locator('#ptx-status-dismiss').click().catch(() => {});
  await pt.screenshot(app, 'ptxprint-54-after-transfer');

  // The test project's configurations are as they were (no step wrote into it), and the scratch project goes
  const configsAfter = filesIn(configsFolder).sort();
  check(
    configsAfter.join() === configsBefore.join(),
    `(s12) the ${PROJECT} configurations are unchanged: [${configsAfter}]`,
  );
  removeScratch();
  check(
    !existsSync(scratchDir) && (ptxprintDirExisted || !existsSync(ptxprintDir)),
    `(s12) ${SCRATCH} removed (and _PTXprint if the run made it)`,
  );
}

// #endregion

const before = pt.hashProject(PROJECT);
const fCase = ldmlFontCase();
const removeMissingConfig = makeSavedConfig(MISSING_CONFIG, true);
// The run's own configuration (made second, so the first one's remover also tidies the folders)
const removeMainConfig = CONFIG === MAIN_CONFIG ? makeSavedConfig(MAIN_CONFIG, false) : () => {};
let app;
let exitCode;
try {
  app = await pt.launchPt10();
  await pt.waitForAppReady(app);
  const mode = await pt.interfaceMode(app);
  if (mode === 'simple') {
    startProject = await pt.waitForSimpleModeEditor(app);
    startProject.label = await pt.projectSelectorLabel(app);
    pt.log(`Simple mode; selector at start: ${startProject.label}`);
  }
  const tabsAtStart = await pt.readTabs(app);

  try {
    await pt.waitForCommand('ptxprintPt10.open', { timeoutMs: 60_000 });
  } catch {
    exitCode = 2;
    throw new Error('BLOCKED: ptxprintPt10.open is not registered — is the extension side-loaded?');
  }
  check(true, 'extension activated (ptxprintPt10.open registered)');
  // A dialog left open by an earlier run comes back with the saved layout: close it first
  while (await pt.closeTab(app, DIALOG_TITLE).catch(() => false)) pt.log('closed a stale dialog');

  const { opened } = await pt.openProjectForViewing(app, PROJECT);
  const editor = `${PROJECT} (`;

  // V4: the menu item exists and opens the dialog
  const menu = await pt.readWebViewMenu(app, editor);
  const hasItem = check(
    (menu ?? []).some(
      (i) =>
        i.label === MENU_PATH[0] &&
        i.submenu &&
        (i.children ?? []).some((c) => c.label === MENU_PATH[1]),
    ),
    `V4 "${MENU_LABEL}" is in the ${PROJECT} tab's Project menu`,
  );
  if (hasItem) await pt.clickMenu(app, MENU_PATH, { webView: editor });
  else await pt.papiCommand('ptxprintPt10.open', pt.projectId(PROJECT)); // keep going for V5/V6
  const panel = await pt.webViewFrame(app, titleOf(PROJECT), { timeoutMs: 60_000 });
  await typesetButton(panel).waitFor({ timeout: 60_000 });
  check(hasItem, 'V4 menu item opens the PDF dialog');
  await pt.screenshot(app, 'ptxprint-01-dialog');

  // (e) A float over the text in both modes, opening in Mini view
  const float = await floatOf(app, DIALOG_TITLE + PROJECT);
  check(
    float.floating,
    `(e) the dialog floats over the text (${mode} mode, ${float.width} × ${float.height})`,
  );
  const miniTabs = await tabLabels(panel);
  check(
    miniTabs.join('|') === MINI_TABS.join('|'),
    `(e) opens in Mini view with PTXprint's tabs: ${miniTabs.join(', ')}`,
  );
  const basicTabs = await setViewLevel(panel, 'Basic');
  await pt.screenshot(app, 'ptxprint-08-basic-view');
  check(
    basicTabs.length > miniTabs.length && MINI_TABS.every((t) => basicTabs.includes(t)),
    `(e) View level › Basic shows more tabs: ${basicTabs.join(', ')}`,
  );
  const backToMini = await setViewLevel(panel, 'Mini');
  check(backToMini.join('|') === MINI_TABS.join('|'), '(e) back to Mini view');
  await stepFrame(app, panel, miniTabs);

  // The footer before any PDF: every button disabled, saying why; the main button reads Create PDF
  const printButton = panel.locator('#ptx-print');
  const footerIds = ['#ptx-footer-open-pdf', '#ptx-open-folder', '#ptx-save-copy', '#ptx-print'];
  const allDisabled = (
    await Promise.all(footerIds.map((id) => panel.locator(id).isDisabled()))
  ).every(Boolean);
  check(
    allDisabled &&
      (await panel.getByText('Make the PDF first, with Create PDF.').first().isVisible()),
    'Open PDF, Open folder, Save a copy… and Print… are disabled before a PDF exists, with the reason shown',
  );
  check(
    (await typesetButton(panel).innerText()).trim() === 'Create PDF',
    'the main button (bottom right) reads Create PDF before a PDF exists',
  );
  check(
    (await panel.locator('#ptx-export-picker-label').innerText()).trim() === 'What to export' &&
      !(await panel
        .getByText('Portions or multiple books')
        .first()
        .isVisible()
        .catch(() => false)),
    '"What to export" is at the top of the window; the Basic tab has no What to print frame',
  );
  check(
    await panel
      .getByText('No PDF yet. Choose your settings, then click Create PDF.')
      .isVisible()
      .catch(() => false),
    '"No PDF yet" on the right before Create PDF',
  );

  // (a) V5: RUT, Default, another font -> the PDF on the right
  const books = await selectOnlyBook(panel, BOOK);
  check(books === nameOfBook(BOOK), `single book = ${books}`);
  await setRange(panel, '');
  const configShown = await selectConfig(panel, CONFIG);
  check(configShown === CONFIG, `layout configuration = ${configShown}`);
  await showTab(panel, 'Fonts+script');
  // Wait until the font list has loaded (the picker is disabled until then)
  await pt.pollFrame(
    panel,
    () => !document.querySelector('#ptx-font')?.hasAttribute('disabled'),
    120_000,
  );
  const font = await selectFont(panel, FONT, FONT.split(' ')[0], () =>
    pt.screenshot(app, 'ptxprint-01b-font-search'),
  );
  check(
    font.label.includes(FONT),
    `font = ${font.label} (typing "${FONT.split(' ')[0]}" left ${font.optionsShown} options)`,
  );
  check(
    (await panel.locator('#ptx-save-state').innerText()).includes('Changes not saved'),
    'a font change shows "Changes not saved" (Save is not pressed)',
  );
  const run1 = await typeset(panel);
  check(
    run1.ok && run1.pages > 0,
    `(a) V5 PDF shown beside the settings (${run1.pages} page canvases, ${run1.seconds} s)`,
  );
  check(await printButton.isEnabled(), 'Print… is enabled once there is a PDF');
  await pt.screenshot(app, 'ptxprint-02-pdf-preview');
  const wholeBookPages = pagesOf(run1.text);
  // Create PDF saved the configuration first: the font change is in its file, nothing is left unsaved
  const mainFont = mainConfigValues()['document/fontregular'] ?? '';
  const stateAfterRun1 = await saveState(panel);
  check(
    CONFIG !== MAIN_CONFIG || (mainFont.includes(FONT) && stateAfterRun1 === 'No changes to save'),
    `(a) Create PDF saved ${CONFIG} first: fontregular=${mainFont || '(none)'}, Save line "${stateAfterRun1}"`,
  );

  // (h) The export copy: "Created <name>", the file in the export folder, Update PDF
  const name1 = await createdName(panel);
  check(
    !!name1 && name1.startsWith(`${PROJECT}_${BOOK}_`) && existsSync(path.join(exportDir, name1)),
    `(h) "Created ${name1}" and the file is in ${exportDir}`,
  );
  check(
    (await typesetButton(panel).innerText()).trim() === 'Update PDF',
    '(h) the main button reads Update PDF once a PDF exists',
  );
  await panel
    .locator('#ptx-created')
    .scrollIntoViewIfNeeded()
    .catch(() => {});
  await pt.screenshot(app, 'ptxprint-12-created-export');

  // Book view: page 1 alone, then spreads of two pages
  const position = panel.locator('#ptx-pdf-position');
  await panel.locator('#ptx-pdf-bookview').click();
  await sleep(500);
  const spreadAtStart = (await position.innerText()).trim();
  const next = panel.locator('#ptx-pdf-next');
  let spreadPages = 1;
  if (await next.isEnabled()) {
    await next.click();
    await sleep(1500);
    spreadPages = await panel.locator('canvas.ptx-pdf-page').count();
  }
  const spreadThen = (await position.innerText()).trim();
  await pt.screenshot(app, 'ptxprint-02b-book-view');
  check(
    /^Pages: \d+$/.test(spreadAtStart) && spreadThen === spreadAtStart && spreadPages >= 1,
    `Book view: "${spreadAtStart}", then "${spreadThen}" with ${spreadPages} page(s) side by side`,
  );
  await panel.locator('#ptx-pdf-bookview').click();

  // Update PDF reruns with the current settings
  const run1b = await typeset(panel, panel.locator('#ptx-update-pdf'));
  check(run1b.ok && run1b.pages > 0, `Update PDF makes the PDF again (${run1b.seconds} s)`);
  const exportName = await createdName(panel);
  const exportFile = path.join(exportDir, exportName);
  check(
    !!exportName && existsSync(exportFile),
    `(h) the toolbar's Update PDF makes a new export copy too: ${exportName}`,
  );

  // (i) Open PDF: the export copy in the PDF program (its window is recorded, never closed)
  const beforeOpen = windowSnapshot();
  const watchOpen = watchLaunches(exportName);
  const openedText = await footerAction(panel, '#ptx-footer-open-pdf');
  check(
    openedText === `Opened ${exportName} in your PDF program.`,
    `(i) Open PDF says "${openedText}"`,
  );
  const openWindows = await pdfWindowEvidence(exportName, exportFile, beforeOpen);
  const openLaunches = await watchOpen.finish(1000);
  const openEvidence = `${describeEvidence(openWindows)}${launchText(openLaunches)}`;
  if (openWindows.fresh.length > 0 || openLaunches.length > 0)
    check(true, `(i) Open PDF opened the export copy: ${openEvidence}`);
  else if (openWindows.stale.length > 0 && openedText === `Opened ${exportName} in your PDF program.`) {
    // Every PDF of the project has the same /Title, which is what the PDF program's window shows
    check(true, '(i) Open PDF opened the export copy (PASS with a note: see NOTES)');
    note(
      `(i) Open PDF: ${openEvidence}. The bridge call succeeded and said "${openedText}"; the window's title is the PDF's /Title, the same for every PDF of the project, so only the call is evidence`,
    );
  } else check(false, `(i) Open PDF opened the export copy: ${openEvidence}`);
  await pt.screenshot(app, 'ptxprint-13-open-pdf');

  // (i) Open folder: File Explorer on the export folder; only the window it opened is closed
  const explorerBefore = explorerWindowsOn(exportDir).map((w) => String(w.hwnd));
  const folderText = await footerAction(panel, '#ptx-open-folder');
  check(
    folderText === `Opened Documents\\Paratext exports\\${PROJECT}, with ${exportName} selected.`,
    `(i) Open folder says "${folderText}"`,
  );
  await pt.screenshot(app, 'ptxprint-14-open-folder');
  let explorerNew = [];
  const explorerDeadline = Date.now() + 15_000;
  while (Date.now() < explorerDeadline) {
    explorerNew = explorerWindowsOn(exportDir).filter(
      (w) => !explorerBefore.includes(String(w.hwnd)),
    );
    if (explorerNew.length) break;
    await sleep(1000);
  }
  check(
    explorerNew.length > 0,
    `(i) File Explorer shows the export folder: ${
      explorerNew.map((w) => `HWND ${w.hwnd} ${w.path}`).join('; ') ||
      `none new (${explorerBefore.length} already open on it)`
    }`,
  );
  closeExplorerWindows(explorerNew.map((w) => String(w.hwnd)));

  // (i) Print…: opens the export copy in the PDF program, where the user prints with Ctrl+P. Open
  // PDF's window settles first, so its own retitling isn't taken as Print…'s window
  const openHwnds = openWindows.fresh.map((w) => w.hwnd);
  const settled = await settleTitles(openHwnds);
  if (openHwnds.length && !settled)
    note('(i) Open PDF: its window title still changing after 10 s');
  const beforePrint = windowSnapshot();
  const watchPrint = watchLaunches(exportName);
  const printText = await footerAction(panel, '#ptx-print');
  const printSaid = check(
    printText.replace(/\s+/g, ' ') ===
      `Opened ${exportName} in your PDF program. Press Ctrl+P there to print it.`,
    `(i) Print… says "${printText}"`,
  );
  const printWindows = await pdfWindowEvidence(exportName, exportFile, beforePrint);
  const printLaunches = await watchPrint.finish(1000);
  // Print… follows Open PDF on the same file with the same bridge call, so the PDF program may only
  // show the window Open PDF opened: then that window (no other), the bridge's success and its line
  // are the evidence (noted)
  const printEvidence = describeEvidence(printWindows);
  const openStill = printWindows.stale.filter((w) => openHwnds.includes(w.hwnd));
  if (printWindows.fresh.length || printLaunches.length)
    check(true, `(i) Print… opened the export copy: ${printEvidence}${launchText(printLaunches)}`);
  else if ((openStill.length || printWindows.stale.length) && printSaid) {
    check(true, '(i) Print… opened the export copy (PASS with a note: see NOTES)');
    note(
      `(i) Print…: ${[...openStill, ...printWindows.stale].map(describeWindow).join('; ')} already showed this PDF (same /Title for every PDF of the project); the bridge call succeeded and said "${printText}"`,
    );
  } else check(false, `(i) Print… opened the export copy: ${printEvidence}`);
  await pt.screenshot(app, 'ptxprint-15-print');

  // (i) Save a copy…: the inline panel, Cancel, a copy, then "already there" -> Replace it
  copyDir = mkdtempSync(path.join(os.tmpdir(), 'ptxprint-pt10-e2e-copy-'));
  const copyTarget = path.join(copyDir, 'E2E copy.pdf');
  await panel.locator('#ptx-save-copy').click();
  const targetBox = panel.locator('#ptx-copy-target');
  await targetBox.waitFor({ timeout: 10_000 });
  const defaultTarget = await targetBox.inputValue();
  check(
    defaultTarget.toLowerCase() === path.join(documentsDir, exportName).toLowerCase(),
    `(i) Save a copy… starts at ${defaultTarget}`,
  );
  await pt.screenshot(app, 'ptxprint-16-save-copy-panel');
  await panel.locator('#ptx-copy-cancel').click();
  check(
    await panel
      .locator('#ptx-copy-panel')
      .waitFor({ state: 'detached', timeout: 5000 })
      .then(() => true)
      .catch(() => false),
    '(i) Cancel closes the Save a copy… panel',
  );
  await panel.locator('#ptx-save-copy').click();
  await targetBox.fill(copyTarget);
  const savedText = await footerAction(panel, '#ptx-copy-save');
  check(
    savedText === `Saved a copy as ${copyTarget}.` &&
      existsSync(copyTarget) &&
      statSync(copyTarget).size === statSync(exportFile).size,
    `(i) Save copy: "${savedText}"`,
  );
  await panel.locator('#ptx-save-copy').click();
  await targetBox.fill(copyTarget);
  await panel.locator('#ptx-copy-save').click();
  const existsLine = panel.locator('#ptx-copy-exists');
  await existsLine.waitFor({ timeout: 30_000 }).catch(() => {});
  const existsText = (await existsLine.innerText().catch(() => '')).trim();
  await pt.screenshot(app, 'ptxprint-17-save-copy-exists');
  check(
    existsText === 'There is already a file called “E2E copy.pdf” in that folder.' &&
      (await panel.locator('#ptx-copy-cancel').isVisible()) &&
      (await panel.locator('#ptx-copy-replace').isVisible()),
    `(i) a file already there: "${existsText}", with Cancel and Replace it`,
  );
  const replacedText = await footerAction(panel, '#ptx-copy-replace');
  check(
    replacedText === `Saved a copy as ${copyTarget}.` && existsSync(copyTarget),
    `(i) Replace it: "${replacedText}"`,
  );
  await pt.screenshot(app, 'ptxprint-18-save-copy-replaced');
  rmSync(copyDir, { recursive: true, force: true });
  copyDir = undefined;

  // (j) Range: an invalid Range gives PTXprint's message and the fix at once, then the alert; the last
  // good choice (the whole book) stays and Create PDF stays on
  const bookName = nameOfBook(BOOK);
  const fix = 'Change the books and passages in What to export, then click Create PDF again.';
  const helpText =
    'Use a book name or its 3-letter code (for example Mark or MRK), optionally followed by chapters and verses (for example Matthew 5:3-7:29).';
  await panel.locator('#ptx-range').fill('99');
  const liveBad = await liveLine(panel);
  check(
    liveBad.startsWith(`${bookName} only has `) &&
      /^.* only has \d+ chapters /.test(liveBad) &&
      liveBad.endsWith(` ${fix}`),
    `(j) Range 99: live line "${liveBad}"`,
  );
  await pt.screenshot(app, 'ptxprint-19-range-live-error');
  await panel.locator('#ptx-range').press('Enter');
  const alertBad = await takeAlert(panel);
  check(
    alertBad?.title === 'Invalid book list or reference' &&
      new RegExp(`^${bookName} only has \\d+ chapters\\n\\n`).test(alertBad.text) &&
      alertBad.text.endsWith(`${helpText}\n\n${fix}`) &&
      (await panel.locator('#ptx-range').inputValue()) === '' &&
      (await typesetButton(panel).isEnabled()),
    `(j) Range 99: alert "${alertBad?.title}" / "${alertBad?.text.split('\n')[0]}", Range back to empty, Create PDF on`,
  );
  await panel.locator('#ptx-range').fill('3-2');
  await panel.locator('#ptx-range').press('Enter');
  const alertOrder = await takeAlert(panel);
  check(
    !!alertOrder?.text.startsWith(
      `The range from ${bookName} 3 to ${bookName} 2 goes backwards. The start of a range must come before its end.`,
    ),
    `(j) Range 3-2: "${alertOrder?.text.split('\n')[0]}"`,
  );
  await panel.locator('#ptx-range').press('Escape');
  await pt.screenshot(app, 'ptxprint-19-range-alert-closed');

  // (j) Range 2-3 on the chosen book makes fewer pages than the whole book
  await setRange(panel, '2-3');
  const liveGood = await liveLine(panel);
  check(liveGood === `Exporting ${bookName} 2-3`, `(j) Range 2-3: live line "${liveGood}"`);
  const runChapters = await typeset(panel);
  const chapterPages = pagesOf(runChapters.text);
  const chapterName = await createdName(panel);
  check(
    runChapters.ok &&
      chapterPages > 0 &&
      chapterPages < wholeBookPages &&
      chapterName.startsWith(`${PROJECT}_${BOOK}2-3_`),
    `(j) ${BOOK} 2-3 by Range: ${chapterPages} pages (whole book ${wholeBookPages}), "Created ${chapterName}"`,
  );
  await pt.screenshot(app, 'ptxprint-20-chapters-pdf');

  // Create PDF saved the run's configuration first, with the book choice (RUT 2-3)
  const mainCfgFile = path.join(projectDir, 'shared', 'ptxprint', CONFIG, 'ptxprint.cfg');
  const mainCfg = existsSync(mainCfgFile) ? readCfg(readFileSync(mainCfgFile, 'utf8')) : {};
  check(
    mainCfg['project/booklist'] === `${BOOK} 2-3`,
    `(k) Create PDF saved ${CONFIG} first: project/booklist=${mainCfg['project/booklist'] ?? '(none)'}, Save line "${await saveState(panel)}"`,
  );

  // (k) Save under a temporary name stores a changed book choice (RUT 3-4) in its ptxprint.cfg
  await setRange(panel, K_RANGE);
  const nameBox = panel.locator('#ptx-config-name');
  await nameBox.fill(BOOK_CHOICE_CONFIG);
  await panel.locator('#ptx-save').click();
  const savedNotice = panel.getByText(`Saved “${BOOK_CHOICE_CONFIG}”.`);
  const saved = await savedNotice
    .first()
    .waitFor({ timeout: 6 * 60_000 })
    .then(() => true)
    .catch(() => false);
  const savedDetail = (
    await panel
      .locator('#ptx-status')
      .innerText()
      .catch(() => '')
  ).replace(/\s+/g, ' ');
  await pt.screenshot(app, 'ptxprint-21-save-book-choice');
  const choiceCfg = path.join(bookChoiceDir, 'ptxprint.cfg');
  const cfgValues = existsSync(choiceCfg) ? readCfg(readFileSync(choiceCfg, 'utf8')) : {};
  const stored = ['project/bookscope', 'project/booklist']
    .map((k) => `${k}=${cfgValues[k] ?? '(none)'}`)
    .join(', ');
  check(
    saved &&
      cfgValues['project/bookscope'] === 'multiple' &&
      cfgValues['project/booklist'] === `${BOOK} ${K_RANGE}` &&
      savedDetail.includes('It keeps your choice in What to export, as PTXprint does.'),
    `(k) Save stored the book choice in ${BOOK_CHOICE_CONFIG}: ${stored}`,
  );

  // (k) A Save that doesn't change What to export keeps the saved book choice: the picker is moved
  // back to the whole book under CONFIG, then E2EBookChoice is chosen again (picker untouched) and
  // only Base font size changes before Save. Its ptxprint.cfg must still say RUT K_RANGE.
  await selectConfig(panel, CONFIG);
  await setRange(panel, '');
  const keptShown = await selectConfig(panel, BOOK_CHOICE_CONFIG);
  await showTab(panel, 'Layout');
  const sizeBox = panel.locator('#ptx-set-s_fontsize');
  const sizeBefore = await sizeBox.inputValue();
  const newSize = Number(sizeBefore) === 12 ? '11.5' : '12';
  await sizeBox.fill(newSize);
  await sleep(300);
  // As above: a failed earlier Save leaves no file, which is a FAIL below, not a crash
  const cfgBefore = existsSync(choiceCfg) ? readCfg(readFileSync(choiceCfg, 'utf8')) : {};
  const canSaveSize = await panel.locator('#ptx-save').isEnabled();
  if (canSaveSize) await panel.locator('#ptx-save').click();
  const savedSize =
    canSaveSize &&
    (await savedNotice
      .first()
      .waitFor({ timeout: 6 * 60_000 })
      .then(() => true)
      .catch(() => false));
  const keptDetail = (
    await panel
      .locator('#ptx-status')
      .innerText()
      .catch(() => '')
  ).replace(/\s+/g, ' ');
  await pt.screenshot(app, 'ptxprint-21b-save-keeps-book-choice');
  const keptValues = existsSync(choiceCfg) ? readCfg(readFileSync(choiceCfg, 'utf8')) : {};
  const kept = ['project/bookscope', 'project/booklist']
    .map((k) => `${k}=${keptValues[k] ?? '(none)'}`)
    .join(', ');
  const sizeStored = `paper/fontfactor ${cfgBefore['paper/fontfactor'] ?? '(none)'} -> ${
    keptValues['paper/fontfactor'] ?? '(none)'
  }`;
  check(
    keptShown === BOOK_CHOICE_CONFIG &&
      savedSize &&
      keptValues['paper/fontfactor'] !== cfgBefore['paper/fontfactor'] &&
      keptValues['project/bookscope'] === 'multiple' &&
      keptValues['project/booklist'] === `${BOOK} ${K_RANGE}` &&
      keptDetail.includes('What to export wasn’t changed here, so it keeps its saved book choice.'),
    `(k) Save of a font size change only (picker untouched, showing the whole book) kept the book choice in ${BOOK_CHOICE_CONFIG}: ${kept}; ${sizeStored} (Save ${canSaveSize ? 'enabled' : 'DISABLED'})`,
  );
  removeRunConfig(bookChoiceDir);
  // Back to the configuration that is still there; Save cleared the font change, so pick it again
  await selectConfig(panel, CONFIG);
  await selectFont(panel, FONT, FONT.split(' ')[0]);

  // (j) Several books…: PTXprint's Select books dialog (names, the code in the tooltip)
  await setRange(panel, '');
  await openSeveralBooks(panel);
  await pt.screenshot(app, 'ptxprint-22a-select-books');
  const dialogTitle = (
    await panel.locator('#ptx-books-dialog').getByRole('heading').first().innerText()
  ).trim();
  const startTicked = await ticked(panel);
  const bookButton = panel.locator(`#ptx-book-${BOOK}`);
  check(
    dialogTitle === 'Select books to export to PDF' &&
      startTicked.join() === BOOK &&
      (await bookButton.innerText()).trim() === bookName &&
      (await bookButton.getAttribute('title')) === BOOK,
    `(j) Select books dialog: "${dialogTitle}", starts with ${startTicked.join()} ticked, "${bookName}" with the code ${BOOK} in its tooltip`,
  );
  // Old Testament and New Testament select ONLY that testament
  await panel.locator('#ptx-books-nt').click();
  const afterNt = await ticked(panel);
  await panel.locator('#ptx-books-ot').click();
  const afterOt = await ticked(panel);
  check(
    afterNt.includes('LUK') &&
      !afterNt.includes('RUT') &&
      afterOt.includes('RUT') &&
      !afterOt.includes('LUK'),
    `(j) New Testament ticks only the New Testament (${afterNt.join(' ')}); Old Testament then only the Old (${afterOt.join(' ')})`,
  );
  await panel.locator('#ptx-books-reset').click();
  const afterReset = await ticked(panel);
  await panel.locator('#ptx-books-toggle').click();
  const afterToggle = await ticked(panel);
  await panel.locator('#ptx-books-all').click();
  const afterAll = await ticked(panel);
  check(
    afterReset.length === 0 && afterToggle.length > 1 && afterAll.length === 0,
    `(j) Reset all ticks none (${afterReset.length}); Toggle books ticks the rest (${afterToggle.length}); All books with all on turns all off (${afterAll.length})`,
  );
  await panel.locator('#ptx-books-all').click();
  const afterAllOn = await ticked(panel);
  check(
    afterAllOn.length === afterToggle.length &&
      afterAllOn.includes(BOOK) &&
      afterAllOn.includes(SECOND_BOOK),
    `(j) All books ticks every book (${afterAllOn.length})`,
  );
  const frontMatter = panel.locator('#ptx-books-front-matter');
  const frontMatterDisabled = await frontMatter.isDisabled();
  const frontMatterTip = (await frontMatter.locator('xpath=..').getAttribute('title')) ?? '';
  check(
    (await frontMatter.innerText()).trim() === 'Why is the front matter not listed?' &&
      frontMatterTip.startsWith('The front matter book (FRT) in Paratext contains front matter') &&
      (frontMatterDisabled ? /It shows from View level \w+\.$/.test(frontMatterTip) : true),
    `(j) front matter link: ${frontMatterDisabled ? `inert, "${frontMatterTip.split('\n').pop()}"` : 'enabled'}`,
  );
  // Cancel leaves the choice as it was
  await panel.locator('#ptx-books-cancel').click();
  await panel.locator('#ptx-books-dialog').waitFor({ state: 'detached', timeout: 5000 });
  const afterCancel = (await panel.locator('#ptx-book').innerText()).trim();
  check(afterCancel === bookName, `(j) Cancel keeps the book: "${afterCancel}"`);
  if (!frontMatterDisabled) {
    await openSeveralBooks(panel);
    await panel.locator('#ptx-books-front-matter').click();
    const closed = await panel
      .locator('#ptx-books-dialog')
      .waitFor({ state: 'detached', timeout: 5000 })
      .then(() => true)
      .catch(() => false);
    const selectedTab = (
      await panel.locator('[role="tab"][aria-selected="true"]').first().innerText()
    ).trim();
    check(
      closed && selectedTab === 'Peripherals',
      `(j) the front matter link closes the dialog and opens the "${selectedTab}" tab`,
    );
    await showTab(panel, 'Layout');
  }

  // (j) Two books -> one PDF
  const twoBooks = await chooseBooks(panel, [BOOK, SECOND_BOOK]);
  check(twoBooks === 'Several books', `(j) the list shows "${twoBooks}" for two books`);
  const liveTwo = await liveLine(panel);
  check(liveTwo === '', `(j) no live line for whole books ("${liveTwo}")`);
  const runTwo = await typeset(panel);
  const twoName = await createdName(panel);
  check(
    runTwo.ok && runTwo.pages > 0 && !!twoName && existsSync(path.join(exportDir, twoName)),
    `(j) two books (${twoBooks}) -> PDF "Created ${twoName}" (${pagesOf(runTwo.text)} pages)`,
  );
  await pt.screenshot(app, 'ptxprint-22-two-books');
  await selectOnlyBook(panel, BOOK);

  // (b) V6: a configuration whose own font is not installed -> plain-English warning
  const missingShown = await selectConfig(panel, MISSING_CONFIG);
  check(missingShown === MISSING_CONFIG, `layout configuration = ${missingShown}`);
  const savedFont = await savedFontOf(PROJECT, MISSING_CONFIG);
  pt.log(`${MISSING_CONFIG}'s saved font: ${savedFont}`);
  if (savedFont) await selectFont(panel, savedFont, savedFont.split(' ')[0]);
  const notice = panel.getByText(/is not installed on this computer/);
  check(
    !!savedFont &&
      (await notice
        .first()
        .isVisible()
        .catch(() => false)),
    '(b) V6 missing-font notice shown before typesetting',
  );
  await pt.screenshot(app, 'ptxprint-03-missing-font-notice');
  const run2 = await typeset(panel);
  check(
    !run2.ok && /not installed/i.test(run2.text),
    '(b) V6 typeset with the saved font explains the missing font in plain English',
  );
  await pt.screenshot(app, 'ptxprint-04-missing-font-result');

  // (c) V6 recovery: pick a font in the font picker -> PDF again
  await selectFont(panel, FONT, FONT.split(' ')[0]);
  const run3 = await typeset(panel);
  check(
    run3.ok && run3.pages > 0,
    `(c) V6 recovery via font picker gives a PDF (${run3.seconds} s)`,
  );
  await pt.screenshot(app, 'ptxprint-05-recovered');

  // (d) Stop mid-typeset: the engine's processes all go away. (j) All books is one choice.
  const allBooks = await selectAllBooks(panel);
  check(
    allBooks === 'All books' && (await panel.locator('#ptx-range').inputValue()) === '',
    `(j) All books in one choice: "${allBooks}"`,
  );
  // Chapter-only text needs one book: PTXprint's message and the fix
  await panel.locator('#ptx-range').fill('1-3');
  const liveChapterOnly = await liveLine(panel);
  await panel.locator('#ptx-range').press('Enter');
  const alertChapterOnly = await takeAlert(panel);
  const chapterOnlyText =
    "Cannot parse reference '1-3' (1-3)\n\nChoose one book from the list, or include the book name, for example Mark 1-3.";
  check(
    liveChapterOnly ===
      "Cannot parse reference '1-3' (1-3) Choose one book from the list, or include the book name, for example Mark 1-3." &&
      alertChapterOnly?.title === 'Invalid book list or reference' &&
      alertChapterOnly.text === chapterOnlyText &&
      (await panel.locator('#ptx-book').innerText()).trim() === 'All books',
    `(j) 1-3 with All books: "${liveChapterOnly}"`,
  );
  await panel.locator('#ptx-range').press('Escape');
  await pt.screenshot(app, 'ptxprint-23-all-books');
  const button = typesetButton(panel);
  await button.scrollIntoViewIfNeeded();
  await button.click();
  let running = [];
  const seenDeadline = Date.now() + 180_000;
  while (Date.now() < seenDeadline) {
    running = engineProcesses(app.pid);
    if (running.some((p) => p.name === 'xetex.exe')) break;
    await sleep(500);
  }
  const runningNames = running.map((p) => `${p.name}#${p.pid}`).join(', ');
  check(
    running.some((p) => p.name === 'xetex.exe'),
    `(d) XeTeX running under Paratext 10: ${runningNames}`,
  );
  await pt.screenshot(app, 'ptxprint-06-stop-running');
  const progressWord = (
    await panel
      .locator('#ptx-progress-word')
      .innerText()
      .catch(() => '')
  ).trim();
  const progressBox = await panel.locator('#ptx-progress').boundingBox();
  const createBox = await panel.locator('#ptx-create-pdf').boundingBox();
  check(
    ['Processing…', 'Laying out…', 'Making PDF…', 'Finishing…'].includes(progressWord) &&
      progressBox &&
      createBox &&
      progressBox.y + progressBox.height <= createBox.y + 2,
    `(frame) progress shows a stage word above the footer: "${progressWord}"`,
  );
  await panel.locator('#ptx-stop').click();
  await panel.getByText('Typesetting was stopped.').waitFor({ timeout: 60_000 });
  let survivors = running;
  const goneDeadline = Date.now() + 15_000;
  while (survivors.length && Date.now() < goneDeadline) {
    await sleep(500);
    survivors = survivors.filter((p) => pt.isPidAlive(p.pid));
  }
  const left = engineProcesses(app.pid);
  check(
    survivors.length === 0 && left.length === 0,
    `(d) after Stop no python.exe/xetex.exe remains under Paratext 10 (left: ${
      [...survivors, ...left].map((p) => `${p.name}#${p.pid}`).join(', ') || 'none'
    })`,
  );
  await panel
    .getByText('Typesetting was stopped.')
    .evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await pt.screenshot(app, 'ptxprint-07-stopped');

  await pt.closeTab(app, DIALOG_TITLE + PROJECT);
  if (opened) await pt.closeTab(app, editor);

  // (f) The project's Default is not saved, but its LDML names a font. As in PTXprint desktop, that
  // font is the project's font: no "Choose a font" notice, Create PDF enabled, and it typesets.
  if (fCase.skip) pt.log(`(f) skipped: ${PROJECT} does not fit it (${fCase.skip})`);
  else {
    const { panel: fPanel, opened: fOpened } = await openPanelFor(app, PROJECT);
    await showTab(fPanel, 'Fonts+script');
    const fFont = (await fPanel.locator('#ptx-font').innerText()).trim();
    const noFontShown = await fPanel
      .getByText(/this project doesn't have one set/)
      .first()
      .isVisible()
      .catch(() => false);
    const enabled = await typesetButton(fPanel).isEnabled();
    const coverageWarning = await fPanel
      .getByText(/has no letters for \d+/)
      .first()
      .innerText()
      .catch(() => 'none');
    await pt.screenshot(app, 'ptxprint-09-project-font');
    const fRun = await typeset(fPanel);
    check(
      fCase.fonts.some((f) => fFont.includes(f)) &&
        !noFontShown &&
        enabled &&
        fRun.ok &&
        fRun.pages > 0,
      `(f) ${PROJECT} uses its LDML font (${fCase.fonts.join(', ')}): font=${fFont}, no-font notice=${noFontShown}, Create PDF enabled=${enabled}, PDF=${fRun.ok} (${fRun.pages} pages); coverage warning: ${coverageWarning}`,
    );
    await pt.screenshot(app, 'ptxprint-09b-project-font-pdf');
    await pt.closeTab(app, `${DIALOG_TITLE}${PROJECT}`);
    if (fOpened) await pt.closeTab(app, `${PROJECT} (`);
  }

  // (g) A font without the text's letters is flagged before typesetting
  const { panel: lukPanel, opened: lukOpened } = await openPanelFor(app, PROJECT, 'LUK');
  await sleep(3000); // the coverage listing for the chosen book
  const lucida = 'Lucida Sans Unicode';
  await selectFont(lukPanel, lucida, 'Lucida Sans U');
  const coverageNotice = lukPanel.getByText(new RegExp(`^${lucida} has no letters for \\d+`));
  const warned = await coverageNotice
    .first()
    .isVisible()
    .catch(() => false);
  // The covering fonts offered as buttons in the notice (which ones depends on the installed fonts)
  const offered = (
    await coverageNotice
      .first()
      .locator('xpath=ancestor::*[.//button][1]')
      .getByRole('button')
      .allInnerTexts()
      .catch(() => [])
  )
    .map((t) => t.trim())
    .filter(Boolean);
  await coverageNotice
    .first()
    .evaluate((el) => el.scrollIntoView({ block: 'center' }))
    .catch(() => {});
  await pt.screenshot(app, 'ptxprint-10-coverage-warning');
  if (offered.length) await lukPanel.getByRole('button', { name: offered[0], exact: true }).click();
  await sleep(500);
  const fontNow = (await lukPanel.locator('#ptx-font').innerText()).trim();
  const cleared = !(await coverageNotice
    .first()
    .isVisible()
    .catch(() => false));
  check(
    warned && offered.length > 0 && fontNow === offered[0] && cleared,
    `(g) ${PROJECT} LUK + ${lucida}: warning before typesetting=${warned}, offered [${offered.join(', ')}], one click -> font ${fontNow}, warning gone=${cleared}`,
  );
  // The grouped font list, for the record
  await lukPanel.locator('#ptx-font').click();
  await sleep(500);
  const groupHeadings = await lukPanel.locator('[cmdk-group-heading]').allInnerTexts();
  await pt.screenshot(app, 'ptxprint-11-font-groups');
  await lukPanel.locator('body').press('Escape');
  check(
    groupHeadings.includes("Fonts that cover this project's letters") &&
      groupHeadings.includes('Other fonts'),
    `(g) font list grouped: ${groupHeadings.join(' | ')}`,
  );
  await pt.closeTab(app, `${DIALOG_TITLE}${PROJECT}`);
  if (lukOpened) await pt.closeTab(app, `${PROJECT} (`);

  // Extra tabs (s1-s8), in a fresh dialog
  await extra(app);

  await restoreStartProject();

  // Leave the layout as we found it
  await pt.activateTabs(
    app,
    tabsAtStart.filter((t) => t.active).map((t) => t.title),
  );
} catch (e) {
  failures.push(e.message);
  console.error(e.message);
  if (app?.page) await pt.screenshot(app, 'ptxprint-99-error').catch(() => {});
  // Leave the layout and the project selector as we found them, even after a failure
  if (app?.page) await pt.closeTab(app, DIALOG_TITLE).catch(() => {});
  if (startProject && app?.page) {
    await restoreStartProject().catch((err) =>
      check(false, `project selector NOT restored: ${err.message}`),
    );
  }
} finally {
  await pt.closePt10(app);
  removeMainConfig();
  removeMissingConfig();
  removeRunConfig(bookChoiceDir);
  removeRunConfig(extraDir);
  removeRunConfig(lockDir);
  removeRunExports();
  removeScratch();
  if (copyDir) rmSync(copyDir, { recursive: true, force: true });
}
const changed = pt.diffProjectHashes(before, pt.hashProject(PROJECT));
check(
  changed.length === 0,
  `${PROJECT} folder unchanged (${before.count} files)${changed.length ? `: ${changed.join(', ')}` : ''}`,
);
check(pt.runningPt10Pids().length === 0, 'Paratext 10 closed');

exitCode ??= failures.length ? 1 : 0;
if (notes.length) pt.log(`NOTES:\n${notes.map((n) => `  - ${n}`).join('\n')}`);
pt.log(['PTXPRINT E2E PASSED', 'PTXPRINT E2E FAILED', 'PTXPRINT E2E BLOCKED'][exitCode]);
process.exit(exitCode);
