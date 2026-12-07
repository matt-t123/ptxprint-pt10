# Bundled PTXprint engine

Unmodified PTXprint (pinned `486e63b`) + its own Python + XeTeX, driven headless through a JSON bridge (`docs/bridge-contract.md`). Windows x64 only.

## Layout (`engine/`, binaries gitignored; `bridge/` and `BUILD-INFO.json` in git)

| Path | What | Size |
|---|---|---|
| `python/` | CPython 3.14.3, relocatable (`python314._pth` fixes `sys.path`; no registry, env or pyvenv.cfg), trimmed stdlib + numpy, Pillow, fontTools, regex, usfmtc, platformdirs, psutil, markdown-it; precompiled `.pyc` | 114.9 MB |
| `ptxprint/python/lib/ptxprint/` | the PTXprint package (42 MB of it is cross-reference data) | 65.5 MB |
| `ptxprint/xetex/` | `bin/win32_x86_64` + `texmf-dist` | 45.1 MB |
| `ptxprint/src/`, `ptxprint/fonts/` | TeX macros, PTXprint's own fonts | 7.1 MB |
| `bridge/` | `ptx_bridge.py` (contract), `ptx_run.py` (child launcher), `ptx_apply.py` (Save and typeset extras, headless PTXprint), `extras.py` (appliers), `ptx_paths.py` (stored paths), `headless.py` (GTK stub, paths, Job Objects), `private_dir.py` (private plain-path folder, engine copy) | <0.1 MB |
| **Total** | **232.6 MB on disk, 74.6 MB zipped** | |

`ptxprint/` mirrors the upstream source tree on purpose: PTXprint's `pt_bindir()` looks for `xetex/` three levels above its package and for macros in `../../../src`, so nothing in PTXprint is patched.

## Spawn

`engine\python\python.exe -I -X utf8 engine\bridge\ptx_bridge.py <command>` with cwd = extension root, one JSON line on stdin. The bridge runs PTXprint in a child process (`ptx_run.py`: stubs `gi`, then `ptxprint.main.main()` with `-P -q -N -z 16 -p <copy> -b <books> -c <config> -m <macros>`).
## Rebuild and test

1. `python scripts\build-engine.py` (any Python; sources: a PTX-print clone next to this repository + its `.venv`, base Python 3.14 install; flags `--ptxprint --python --site`). Warns if the clone isn't at the pinned commit. Ends with a selftest in a bare environment.
2. `python scripts\test-engine.py` - clean environment (PATH = System32 only), scratch copies of the test project only (`test-project.local.json` or `PTX_TEST_PROJECT`; skipped when unset), hashes the real project folder before/after, prints a pass/fail table.

## Where it writes

- Only `<workDir>` (default `%LOCALAPPDATA%\ptxprint-pt10\work`): `run-<time>-<rand>\projects\<prj>\` per typeset (last 5 kept; `tmp\` inside is the run's TEMP) and `_state\` (PTXprint's user config, font cache, fonts.conf, fontconfig cache, TEMP for listings - redirected via `LOCALAPPDATA`/`APPDATA`/`WIN_PD_OVERRIDE_*`/`XDG_CACHE_HOME`/`TEMP` in the child only).
- Non-ANSI paths (e.g. a Bengali user name on an English system): fontconfig and XeTeX's kpathsea can't open paths with characters outside the ANSI code page, and kpathsea expands 8.3 short names back. Then the bridge uses the user's private folder `%PROGRAMDATA%\ptxprint-pt10-<sha of user SID>` (`private_dir.py`): `work\` replaces a non-ANSI work dir, and if the engine folder itself is non-ANSI (side-loaded into such a profile) `engine-<sha of BUILD-INFO.json>\ptxprint\` is a copy of `engine\ptxprint` (120 MB, ~2 s, once per build; other builds' copies pruned; made under a lock on `.engine-copy.lock`, so two bridges starting at once make one copy; an unmarked leftover is renamed aside, never deleted in place; a rename refused by antivirus is retried for ~5 s and the finished copy reused next time) that PTXprint runs from (`ptx_run.py --ptx-dir`) — the whole tree, because XeTeX also reads files from the package (watermarks, ICC profile).
- Why ProgramData, not a per-user folder: every per-user folder is under the non-ANSI profile path. Users may create folders in ProgramData but not rename or delete others', so the folder sits directly in it, is made owner-only by `os.mkdir(mode=0o700)` (SYSTEM, Administrators, OWNER RIGHTS; not inherited), and is checked on every use (owner = this user, no other SID in the DACL, not a reparse point). A name someone else made first is replaced by `…-<random>`, remembered in `%LOCALAPPDATA%\ptxprint-pt10\fallback.json`; if no private folder can be made the bridge stops with a plain-English error. ProgramData itself is checked as well: only SYSTEM, Administrators, TrustedInstaller and CREATOR OWNER (which grants nothing on ProgramData itself) may delete its child folders, change its permissions or take ownership, and its owner must be one of the first three; otherwise the bridge refuses. One private folder per process; if fallback.json can't be written, an earlier random folder of this user's is reused and other spares unused for an hour are removed.
- The export folder: every PDF a typeset makes is also copied to `<Documents>\Paratext exports\<project>\` (Documents from Windows' known folder; the bridge creates the export folders but never Documents itself; never inside a project, the projects folder or the work dir; never overwrites). `copyPdf` (Save a copy…) writes where the user typed, with the same refusals. Tests point `PTXPRINT_PT10_DOCUMENTS` at a temp folder instead. These files stay after uninstalling: they are the user's.
- Font coverage: `fontCoverage` caches the characters of the chosen books in `_state\coverage\` (key: project, books, file sizes and times).
- After uninstalling the extension these stay (Paratext 10 has no uninstall hook): `%LOCALAPPDATA%\ptxprint-pt10\` (work dir: last 5 runs + `_state`, `fallback.json`) and, only for non-ANSI profiles, `%PROGRAMDATA%\ptxprint-pt10-<id>\` (work dir + one 120 MB engine copy). Deleting them is safe.
- The exceptions, only when the user clicks Save or Delete: `saveConfig` writes the project's
  `shared/ptxprint/<name>/` (the files PTXprint changed there: `ptxprint.cfg`, and with `ptxprint.sty`, the picture list, `picChecks.txt`, the files edited on the Files tab; a new configuration's folder as PTXprint makes it) and `shared/ptxprint/picInfo.txt` when picture-wide checks were saved; `deleteConfig` removes one configuration's folder (bridge-contract.md "Save").
- Copied from the project: Settings.xml, BookNames.xml, *.ldml, *.sty, *.vrs, PrintDraftChanges.txt, hyphenatedWords.txt, the requested book files, `shared/ptxprint/` (no .zip/.pdf), `shared/fonts/`, and `figures/` if the config (or the request) includes pictures. Never writes to the project or to `engine/` apart from the two commands above.
- Overrides edit only the copied `ptxprint.cfg` (keys from `modelmap.py`: `paper/pagesize|height|width`, `paper/columns`, `document/font*`, `paper/fontfactor`, `paragraph/linespacing`, `paper/margins` + `paper/topmargin` + `paper/bottommargin` (all four sides), `notes/includefootnotes`, `notes/includexrefs`, `paper/ifwatermark` + `paper/watermarkpdf` = PTXprint's own Draft watermark file). A setting also present in `<cfg>/ptxprint_override.cfg` or `shared/ptxprint/ptxprint_project.cfg` wins in PTXprint, so the bridge leaves it out of `overridesApplied` and warns in plain English. A font override also rewrites `\FontName` lines in the copied `ptxprint.sty` whose font is not installed, and keeps the saved Graphite flag for the same family (else Graphite iff the font has Graphite tables).

## Additions to the contract (all additive)

`listConfigs`: `project`, `fontsUnreadable` (no fonts found at all, with `fontsError` + `log` saying why); per config `styleFonts`, `missingStyleFonts`, `saved`, `diglot`, `settings` (current paperSize, columns, fontFamily, fontSize, lineSpacing, marginsMm, topMarginMm, bottomMarginMm, footnotes, crossReferences, watermark, books). `typeset`: `workDir`, `overridesApplied`, `config`, `books`, `pdfBytes`, `previewSkipped`; warnings have `level` `warn` or `info`. A bridge crash still prints a result line, then exits 1.

## Known limits

- Windows x64 only (upstream ships XeTeX for Windows x64 and macOS arm64 only).
- A font override replaces the four body fonts (fakes bold/italic the family lacks) and style fonts that are not installed; installed style fonts and a diglot's second text are kept.
- The engine folder under a non-ANSI path is tested through a Bengali-named junction to `engine\` (test-engine p), not in a real Bengali-named Windows profile. A bundled install under Program Files avoids the copy.
- `build-engine.py` stops if the PTXprint clone is off the pinned commit or has local changes (`--allow-unpinned` for throwaway builds).
- Diglot configurations need their partner project; if it isn't on this computer the bridge says so. `.pyc` files use unchecked hashes: rebuild, don't edit inside `engine/`.
