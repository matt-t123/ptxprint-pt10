# Engine bridge contract (extension ⇄ bundled PTXprint)

> **Version 0.2.0.** Commands added since the first contract: `checkRange`, `checkCallers`, `lockConfig`, `unlockConfig` and `importSettings` (now with `sourceProject`), `importSettingsInto`, `exportSettingsFolder`, `listProjectConfigs`, `listPtxprintProjects`, `copyConfig` and `importScripture`. Every command that writes into a project needs `confirmed: true`, set only after the dialog named where it writes. `typeset` takes `bookList`, `quickRun`; failures carry a `kind` (`input`, `font`, `usfm`, `typesetting`, `engine`). Engine checks: `py -3.14 -I scripts\test-engine.py --design` (g1 to g18).

The extension spawns `engine/python/python.exe -I -X utf8 engine/bridge/ptx_bridge.py <command>` (paths relative to the extension root; `createProcess.spawn` sets cwd to the extension root). It writes one JSON request to stdin and reads progress + one result from stdout, one JSON object per line.

## Request (stdin, single line)

```json
{ "command": "listConfigs" | "listFonts" | "typeset" | "openPdf" | "openFolder" | "copyPdf" | "fontCoverage" | "saveConfig"
             | "projectDefaults" | "checkPath" | "deleteConfig" | "checkRange" | "checkCallers" | "lockConfig" | "unlockConfig"
             | "readConfigFiles" | "frontMatter" | "scanVars" | "readRunFiles"      // Files: see the end
             | "listStyles" | "markersInBooks"                                       // Styles: see the end
             | "listPictures" | "pictureThumb" | "generatePictures" | "refreshCaptions",   // Pictures: see the end
  "projectName": "ABC",
  "projectDir": "C:\\Users\\...\\Paratext 9 Projects\\ABC",
  "workDir": "C:\\Users\\...\\ptxprint-pt10-work",
  "returnPdf": true,
  "maxPreviewBytes": 31457280,
  "pdfPath": "C:\\...\\x.pdf",                                                        // openPdf, openFolder, copyPdf
  "books": ["RUT"],
  "chapters": { "from": 2, "to": 3 },                                                   // typeset, one book only
  "bookList": "RUT 2-3; MRK 1:3-5",                                                     // typeset: books and passages as PTXprint reads them, instead of books + chapters
  "quickRun": true,                                                                      // typeset: one XeTeX pass (PTXprint's Quick run)
  "text": "RUT 2-3; MRK 1:3-5",                                                         // checkRange
  "password": "...",                                                                   // lockConfig, unlockConfig (stdin only; see below)
  "target": "C:\\Users\\...\\Documents\\Ruth draft",  "replace": true,                  // copyPdf; saveConfig: replace an existing saveAs
  "bookChoice": { "scope": "single", "book": "RUT", "chapterFrom": 2, "chapterTo": 3 }, // saveConfig (also "multiple", "portions": see below)
  "config": "Default",
  "overrides": {
    "paperSize": "A5" | "A4" | "Letter" | "5.5x8.5in" | null,
    "columns": 1 | 2 | null,
    "fontFamily": "Nirmala UI" | null,
    "fontSize": 11 | null,
    "lineSpacing": 13 | null,
    "marginsMm": 12 | null,          // all four sides
    "footnotes": true | false | null,
    "crossReferences": true | false | null,
    "watermark": true | false | null
  },
  "settings": { "paper/pagesize": "210mm, 297mm (A4)", "paper/columns": "False" },   // typeset, saveConfig
  "saveAs": "Workshop",                                                                // saveConfig
  "extras": { "vars": { "maintitle": "Ruth" } },                                       // typeset, saveConfig
  "path": "C:\\Users\\…\\wm.pdf", "kind": "pdf" | "pdfs" | "folder" | "xrf" | "sfm",       // checkPath
  "print": true                                                                        // openPdf
}
```

`null` or missing = keep the saved configuration's value. The dialog sends only `overrides.fontFamily`
now; the other overrides stay for older callers.

`settings`: a PTXprint setting the dialog offers (the keys in `engine/bridge/view_settings.json`
`settings`, written with `src/ptxprint-views.json` by `scripts/extract-views.py`; TeXpert's are
`texpert/<ident>` as texpert.py saves them), keyed `section/option` as `ptxprint.cfg` stores it, value a
string exactly as `ptxprint.cfg` stores it (`"True"`/`"False"`, `"11"`, `"210mm, 297mm (A4)"`, a colour
`"rgb(28,113,216)"`). Every key saved from the same PTXprint control is set too (page size:
`paper/pagesize`, `height`, `width`). Refused in plain English, naming the setting by its label: keys
the dialog doesn't offer (e.g. `config/texperthacks`), fonts (`bl_*`, use `overrides.fontFamily`), files
PTXprint picks with its own dialogs (`ViewModel._attributes`), the configuration's identity and
password, and values the control can't take (`view_settings.json` `checks`): a number outside PTXprint's
range or not a number, a TeXpert list value not among its choices, a colour not `rgb(r,g,b)`, a check
box or switch not True/False, line breaks except in the text areas `project/copyright` and
`project/colophontext` (up to 10000 characters, `\r\n` stored as `\n`; written as `ptxprint.cfg`'s
indented continuation lines), any other value over 2000 characters. Keys the project's lock files set
are dropped with a warning.

A file PTXprint picks with its own chooser is a setting of kind `path` (`view_settings.json` `checks`:
`{"kind": "path", "pathKind": …}`): watermark, page border, section heading, end of book and verse
decorations, front/back matter PDFs (`pdfs`: one path per line, in order), Compare PDFs file, picture
folder, custom cross-reference list. Its value is a typed full path or the form PTXprint stores
(`${prjdir}/…`, `${settingsdir}/…`, `${workingdir}/…`, `${pdfassets}/…`); each is checked as `checkPath`
checks it ("“Select watermark to apply”: There is no file at that path: …") and stored as PTXprint's
`Path.withvars` stores it for the real project; empty clears it. A typeset run reads every path its
configuration points at: a file or folder in the project is copied into the run copy at the same place
(the copy leaves out PDFs and Modules), one elsewhere is written into the run's `ptxprint.cfg` as its full
path.

`extras`: changes that are not `ptxprint.cfg` settings, by applier name (`engine/bridge/extras.py`;
`vars`: PTXprint's user variables `{"name": "value"}`, `""` removes one). Checked before anything runs
(an unknown name: "One of the changes sent can't be made here."); at most 2 MB. A typeset with extras
runs `ptx_apply.py` on the run copy (PTXprint applies them and writes with its own writers) before
XeTeX; without extras it doesn't.

## Output (stdout, JSON lines)

- Progress: `{"type":"progress","stage":"prepare"|"typeset"|"finish","message":"..."}` (listings too: e.g. "Preparing PTXprint for first use…" while the engine copies itself for a non-ANSI profile)
- Result, last line:
  - `listConfigs`: `{"type":"result","ok":true,"configs":[{"name":"Default","fonts":["SolaimanLipi"],"missingFonts":["SolaimanLipi"],"noFont":false}]}`; `noFont: true` = no regular font in the saved configuration or (for a saved one) its lock files `ptxprint_override.cfg` / `ptxprint_project.cfg`, and no project font (typeset would stop with "Missing font")
  - `fontCoverage` (`books` required): `{"type":"result","ok":true,"characters":122,"covering":["Nirmala Text","Nirmala UI"],"suggested":[...up to 3],"missing":{"Lucida Sans Unicode":{"count":68,"sample":"।॥ঁংঃঅআই"}}}` — which installed families' regular face has every character the books print: markers and attributes left out, and the lines of `\id`, `\ide`, `\rem`, `\sts`, `\restore` and `\usfm`; a note's `+`/`-` caller is not counted, but for n notes with automatic (`+`) callers the first n callers from the LDML's `sil:exemplarCharacters` are (`footnotes` for `\f`/`\fe`/`\ef`, `crossrefs` for `\x`/`\ex`; PTXprint's default a–z when the LDML has none; a configuration's own callers such as `notes/fncallers` are not considered); controls, format characters, surrogates, unassigned code points and separators need no glyph, private-use characters do. Cached per project + books + book and LDML file size/time in `<workDir>\_state\coverage\` (newest 20 kept). The panel asks once the book choice has been unchanged for 400 ms; a newer check for the project stops an older one
  - `listConfigs` also gives `chapters`: `{"GEN":50,"EXO":40,…,"RUT":4,…,"FRT":0,"XXA":999}` — every book the
    project has a file for, in canon order (Paratext's book numbers: OT, NT, deuterocanon, then peripheral
    books), with its chapter count from PTXprint's own table `ptxprint.utils.chaps` (the limits of PTXprint's
    From/To chapter boxes). `0` (FRT) and `999` (peripheral books PTXprint doesn't count) mean no chapter range
    can be chosen for that book
  - `listFonts`: `{"type":"result","ok":true,"fonts":["Charis SIL","Nirmala UI", ...]}` (sorted, case-insensitive)
  - `typeset`: `{"type":"result","ok":true,"pdfPath":"...","pages":8,"seconds":2.9,"pdfBytes":89088,"warnings":[{"level":"warn","message":"plain English"}],"exportPath":"C:\\Users\\…\\Documents\\Paratext exports\\TestProj\\TestProj_RUT2-3_2026-12-03_0905.pdf","exportName":"TestProj_RUT2-3_2026-12-03_0905.pdf","exportDir":"C:\\Users\\…\\Documents\\Paratext exports\\TestProj","documentsDir":"C:\\Users\\…\\Documents"}`.
    `chapters` (only with exactly one book; whole numbers, from ≤ to ≤ the book's chapters, else a plain
    refusal) typesets only those chapters: PTXprint's own `-b "RUT 2-3"`. A range that is the whole book is
    the whole book (`-b RUT`, named `RUT`). Refused for a book PTXprint counts no chapters in (`0` or `999` in
    `chapters`: "FRT has no chapters to choose from: PTXprint always makes the whole book."). If the copy to the export folder fails, the run is still `ok:true`
    and has `exportError` (plain English: "The PDF was made, but it could not be put in Documents\Paratext
    exports: …") instead of `exportPath`/`exportName`/`exportDir`, plus `documentsDir` when Windows said where
    Documents is. See "Export folder" below
  - `typeset` with `bookList` (a string; instead of `books` and `chapters`, which are refused with it): the books and
    passages of PTXprint's own Book list box (`RUT 2-3; MRK 1:3-5`, `PSA 23; 100; 117`, `MAT-REV`, `JHN 2:1-12`),
    read by PTXprint's parser (`utils.parseBookList`) and passed to `-b` as typed. Refused with PTXprint's own
    message (`kind: "input"`): "Unknown book code: XYZ", "MRK only has 16 chapters", "The range from MRK 5 to MRK 2
    goes backwards. The start of a range must come before its end.", "Cannot parse reference '1:x' (1:x)"; and for
    part of a book PTXprint counts no chapters in ("FRT has no chapters to choose from: …"), an empty list ("No books
    were chosen to typeset."), more than 2000 characters, a line break. With no `books` and no `bookList`, a saved
    choice that holds passages (see `saveConfig`) typesets those passages. The result's `books` are the codes, once each.
  - `typeset` with `quickRun: true`: PTXprint's one XeTeX pass (`-R 1`, what its Quick run box does): quicker and less refined.
  - `checkRange` (`text`): whether a typed list reads, as `bookList` would read it, with no project copy and nothing
    typeset: `{"type":"result","ok":true,"books":["RUT","MRK"],"passages":[{"book":"RUT","label":"RUT 2-3","whole":false,
    "chapterFrom":2,"chapterTo":3},{"book":"MRK","label":"MRK 1:3-5","whole":false,"chapterFrom":1,"verseFrom":3,
    "chapterTo":1,"verseTo":5}],"summary":"RUT 2-3, MRK 1:3-5"}` (`whole: true` for a book without chapters or verses; no
    `chapterFrom`… for it; an empty `text` gives no books). An unreadable list: `{"ok":false,"kind":"input","error":"<PTXprint's
    own message, with book codes>"}`. The dialog turns codes into names; the bridge never does.
  - `checkCallers` (reads only): whether the project's footnote or cross reference callers (the LDML's `footnotes` and
    `crossrefs` character sets) use a character Paratext 9's Export draft to PDF refused, `~ ^ \ { }` (`CallerChecker.cs`):
    `{"type":"result","ok":true,"bad":true,"found":["^"]}`. An escaped character counts as the character; no LDML or no
    callers is fine (`bad:false`). The dialog shows Paratext 9's message (all five characters listed) and stops Create PDF.
  - `openFolder`: `{"type":"result","ok":true}` — opens File Explorer on the PDF's folder with the PDF selected
    (the shell's `SHOpenFolderAndSelectItems`; no `explorer /select,` command line, which splits a path at
    commas); if that fails, opens the folder; else `ok:false` naming the folder. Same PDFs as `openPdf`
  - `copyPdf` (Save a copy…): `{"type":"result","ok":true,"savedPath":"C:\\…\\Ruth draft.pdf"}`. `target` is a
    full path typed by the user: an existing folder (the copy keeps the PDF's name) or a file name (`.pdf`
    added if missing). Surrounding spaces and one pair of surrounding double quotes (Windows' "Copy as path")
    are taken off first. A path ending in `\` or `/` is a folder: if it doesn't exist, "That folder doesn't
    exist: …" (never `<folder>.pdf`). A file already there: `{"ok":false,"exists":true,"error":"There is already a file called
    “Ruth draft.pdf” in that folder."}` unless `replace: true` (then it is replaced, if it is an ordinary file).
    Refused in plain English: a relative or drive-relative path, `\\?\` / `\\.\` paths, a colon after the
    drive, `< > " | ? *` and control characters, a name ending in a dot or space, Windows device names (`CON`,
    `PRN`, `AUX`, `NUL`, `COM1-9`, `LPT1-9`, with any extension), over 1000 characters, a folder that doesn't
    exist (never made), the PDF itself, and a folder inside the projects folder, a Paratext project or the work
    folder (links resolved; the request's `projectDir` parent counts as a projects folder). Written through a
    temporary file beside the target (`*.ptxcopy-<hex>.tmp`), so a failed copy leaves nothing. Same PDFs as
    `openPdf`
  - `listConfigs` also gives per configuration `values` (every `section/option` the saved `ptxprint.cfg`
    and its lock files set, as stored; lock files win; never `config/pwd`; `{}` for an unsaved Default) and `locked`
    (`section/option` keys the lock files `ptxprint_override.cfg` / `ptxprint_project.cfg` set). The
    dialog shows PTXprint's own defaults (from `src/ptxprint-views.json`) for keys not in `values`.
    `hasPassword` (boolean): the configuration is locked with PTXprint's password (`config/pwd` is set); never the
    password or its hash, and `false` for an unsaved Default.
  - `saveConfig` (`config` = the configuration the changes were made to, `saveAs` = name to save under,
    `settings`, `overrides.fontFamily`): `{"type":"result","ok":true,"config":"Workshop","created":true,"message":"Saved “Workshop” in this project's PTXprint settings.","warnings":[]}`.
    The only command that writes to the project — see "Save" below.
    Optional `bookChoice` is stored as PTXprint desktop's Save stores its book choice (`modelmap.py` keys):
    `{"scope":"single","book":"RUT","chapterFrom":2,"chapterTo":3}` → `project/bookscope = single`,
    `project/book = RUT`, `document/chapfrom = 2`, `document/chapto = 3`;
    `{"scope":"multiple","books":["MAT","RUT"]}` → `project/bookscope = multiple`, `project/booklist = MAT RUT`
    (space-separated, in the order sent). "All books" is `multiple` with every book. Other keys are left as
    saved. Bad codes, chapters out of range (as `typeset`'s `chapters`) or an unknown scope are refused and
    nothing is written. A book PTXprint counts no chapters in (FRT, INT, GLO, XXA…) is stored with PTXprint's
    defaults, `chapterFrom: 1, chapterTo: 999`; any other range for it is refused. The dialog sends
    `bookChoice` only when the user changed What to export for that configuration, so a saved book choice is
    kept otherwise. A typeset's `books`/`chapters` (PTXprint's `-b`) always win over a stored book choice.
    `listConfigs` returns the stored keys in `values`; `settings.books` is `[book]` for `single`.
    `{"scope":"portions","text":"RUT 2-3; MRK 1:3-5"}` is a typed list of books and passages (what `bookList`
    takes, checked by PTXprint's parser; refused with its message, or "No books were chosen." when empty): stored as
    `project/bookscope = multiple`, `project/booklist = <the text as typed, trimmed>`, which is how PTXprint's own
    Book list box keeps it. `settings.books` then lists its books, once each, and a typeset with no `books` and no
    `bookList` prints those passages.
  - `openPdf`: `{"type":"result","ok":true}` (opens `pdfPath` in the system viewer, else Windows' "Open with"; `print: true` does the same — the user prints from the PDF program with Ctrl+P and its print dialog; Windows' `print` verb is never used: Edge and Chrome have none, and others may print to the default printer with no dialog), or `ok:false` in plain English if the run folder was cleaned up or the export deleted ("… Use Create PDF to make it again."), the path (after resolving links and 8.3 names) is not a `.pdf` inside a `run-*` folder of the work dir or inside `Documents\Paratext exports\`, or no program can open PDFs. `openFolder` and `copyPdf` accept the same PDFs only (others: "PTXprint only works with PDFs it made.")
  - `projectDefaults` (`config` optional): what PTXprint's reset buttons put back and the files its
    choosers offer: `{"copyright": "…", "fnCallersProject": "", "fnCallersDefault": "a,b,c,d,e,f,✶,☆,✦,✪,†,‡,§",
    "xrCallersProject": "", "xrCallersDefault": "†,‡,§,∥,#", "colophon": "\\pc \\zcopyright\n…",
    "tabGroups": "RUT 1SA; …", "modules": [{"name", "stored"}], "pdfAssets": {"watermarks": [{"name": "A5-Draft",
    "stored": "${pdfassets}/watermarks/A5-Draft.pdf"}], "borderArt": […]}, "frtTemplates": ["FRTtemplateBasic.txt", …]}`.
    Copyright: Settings.xml's, tidied as PTXprint does (gtkview.py fillCopyrightDetails; empty when there is
    none). Callers: the project's LDML (`ptsettings`), else PTXprint's set (the dialog applies PTXprint's
    toggle). Colophon: gtkview.py `_defaultColophon` (`_defaultDigColophon` for a diglot configuration).
  - `checkPath` (`path`, `kind`): `{"ok":true,"path":"C:\\…\\wm.pdf","stored":"${prjdir}/shared/ptxprint/wm.pdf"}`,
    or `{"ok":false,"error":…,"reason":…}` (the same plain English): not a full path with a drive, a network
    path (`\\server\share`, a mapped network drive), `\\?\` paths, `< > " | ? *`, characters XeTeX can't read
    (outside the ANSI code page), a junction or symbolic link anywhere on the path (except inside PTXprint's
    own PDFassets), missing, a folder for a file or a file for a folder, the wrong extension (`.pdf`;
    `.xrf`/`.xre`/`.xml`; `.sfm`), inside the work folder. `stored` is PTXprint's form for this project.
  - `deleteConfig` (`config`): `{"ok":true,"deleted":"Draft","message":"Deleted configuration “Draft”."}`. Removes
    the project's `shared/ptxprint/<config>/` and nothing else (not PTXprint's output folder; the name is
    matched case-insensitively). Refused plainly: Default ("PTXprint never deletes the Default configuration. Use
    Reset …": PTXprint offers Reset for it, not Delete), a configuration that isn't saved, one locked with a
    password, a folder that is a link. All or nothing: the folder is copied to the work folder, renamed aside
    (which fails while a file in it is open: "… one of its files is open in another program …", nothing
    changed), `ptxprint.cfg` removed first, then the rest; if that fails, the folder is put back from the
    copy. Left-overs of a stopped delete (`*.ptxdelete-<hex>` folders, `delete-*` copies over an hour old)
    are removed next time. The extension runs it queued with the project's saves.
  - `lockConfig` (`config`, `password`) and `unlockConfig` (`config`, `password`): PTXprint's own lock
    (gtkview.py `onLockUnlockSavedConfig`): `[config] pwd` in the saved configuration's `ptxprint.cfg` holds
    base64 of the MD5 digest of the UTF-8 password; empty means unlocked. Only that one line of the file
    changes (the rest is kept byte for byte; written to a temporary file in the folder and swapped in). Queued
    with the project's saves. `lockConfig`: `{"ok":true,"config":"Draft","locked":true,"message":"The configuration
    is now locked."}`; refused plainly: no password ("Please enter a password to lock this configuration."), more
    than 16 characters, Default ("The Default configuration can't be locked."), a configuration that isn't saved,
    one that is already locked, a folder that is a link. PTXprint saves the configuration as it locks it: the
    extension saves first (a normal `saveConfig`), then calls this. `unlockConfig`: the right password clears
    `pwd` and returns `{"ok":true,"locked":false,"message":"Password correct - the configuration is now
    unlocked."}`; a wrong one returns `{"ok":true,"locked":true,"wrongPassword":true,"message":"Incorrect password
    - the configuration is still locked."}` and writes nothing (an answer, as PTXprint's status line, not a
    failure). `unlockConfig` persists at once (PTXprint's own unlock only clears the field until its next Save).
    **The password** is read from stdin and hashed at once; it is never written, logged, put in an error or
    returned, and only its hash reaches the file. The hash is PTXprint's (unsalted MD5): the lock stops
    accidental edits in PTXprint, it is not strong protection against someone who can read the project files.  - failure: `{"type":"result","ok":false,"error":"plain English","log":"last ~40 lines of XeTeX/PTXprint output"}`.
    A failed `typeset` (also a refusal) and `checkRange` add `kind`: `input` (the request: no books, a bad range or book
    code, no such configuration), `font` (no font set, not installed, or one that can't be embedded), `usfm` (XeTeX
    stopped on an error in the text PTXprint generated: what Basic Checks in Paratext find), `typesetting` (PTXprint ran
    and made no PDF, for another reason), `engine` (the engine could not run, took longer than the limit, the project is
    not there, or hit an internal error). The dialog picks its message from it; the `error` text stays plain English.
    A failed `typeset` that got as far as PTXprint naming its PDF adds `pdfName` (e.g. `TestProj_Default_RUT_ptxp.pdf`, the
    `.log`'s name), for the title "Failed to create: <name>".

## Rules

- `projectDir` optional: if missing, resolve `projectName` under `%USERPROFILE%\.paratext-10-studio\projects\Paratext 9 Projects\`. `workDir` optional: default `%LOCALAPPDATA%\ptxprint-pt10\work`. (The extension backend has no direct file-system access; the bridge does all file work.)
- `returnPdf: true` adds `"pdfBase64"` to the typeset result so the web view can show it without file access, unless the PDF is over `maxPreviewBytes` (default 30 MB; Paratext caps a message at 100 MiB): then `"previewSkipped": true` and no base64.
- `workDir` whose path has characters outside the Windows ANSI code page is replaced by `work` in the user's private folder `%PROGRAMDATA%\ptxprint-pt10-<id>` (owner-only, checked on every use): XeTeX cannot read such paths. An engine folder with such a path runs from a copy there (see `docs/engine.md`).
- Everything the bridge starts (fc-list, PTXprint, XeTeX) dies with the bridge (Job Object, kill on close); the bridge exits if its parent process dies.

- Never write inside `projectDir`, except `saveConfig` (the configuration's folder, and `shared/ptxprint/picInfo.txt` only when the
  picture checklist is saved) and `deleteConfig` (one configuration's folder). Everything else copies what the engine needs into
  `workDir/<run-id>/projects/<shortName>/` and runs there.
- No command shows a window by itself: `openPdf`, `openFolder` (and Print…) open the PDF program or File
  Explorer only because the user clicked for it.

## Export folder (`typeset`)

- Every PDF a typeset makes is also copied to `<Documents>\Paratext exports\<project short name>\` (made on
  first use) as `<project>_<books>_<yyyy-MM-dd>_<HHmm>.pdf`, date and time of the PDF: books `RUT`; `RUT2-3`
  (or `RUT2`) for a chapter range; `MAT-JHN` for books next to each other in canon order (in any order
  chosen; `MAL-MAT` counts); else `3 books`. With `bookList` and part of a book in it, each passage by its book
  code, `_` apart, chapters as `RUT2-3` or `RUT2`, verses as `MRK1.3-5` (chapter.verse, no colon in a file name), a
  chapter-and-verse range as `MAT5.3-7.29`: `RUT2-3_MRK3`; longer than 48 characters gives `3 books`, or
  `MRK-portions` for one book. The book code is always kept (`SEP_MRK_…`). Never overwrites: `_2`, `_3`, … Copied through a temporary file
  beside it (`*.ptxexport-<hex>.tmp`); such files over 10 minutes old (left by a stopped run) are removed from
  the project's export folder by the next export, and nothing else. The preview keeps using the work copy
  (`pdfPath`).
- `<Documents>` is Windows' known folder (`SHGetKnownFolderPath(FOLDERID_Documents)`, so a Documents moved to
  OneDrive is followed), never a hard-coded path, and is never made: if Windows can't say where it is, or it
  doesn't exist, the result has `exportError`. The environment variable `PTXPRINT_PT10_DOCUMENTS` replaces it
  for tests only.
- Never written inside Paratext's projects folder (`~\.paratext-10-studio\projects`, and the folder holding
  `projectDir`), a Paratext project (a folder, or one above it, with Paratext's `Settings.xml`), or the work
  folder — checked on the real path (junctions and links resolved) before and after making the folder;
  otherwise `exportError`.
- Warnings are translated to plain English (missing font, missing characters in font, underfilled pages, no font set, etc.).
- A configuration with no regular font (none saved, none locked): PTXprint's window then uses the project's font as `ptsettings` reads it — Settings.xml `DefaultFont`, replaced by the LDML's `sil:font` when the LDML has one (the last with `type="default"`, else the last with no `type`); its command line stops with "Missing font (regular)" instead. So the bridge sets that font for the run (info warning, not in `overridesApplied`); with no project font either the result is the plain-English "no font set" error. Lock files count only for a saved configuration: PTXprint reads them after the configuration's own `ptxprint.cfg`.
- Exit code 0 even for `ok:false`; non-zero only for bridge crashes.

## Save (`saveConfig`)

- The one write to a project (with `deleteConfig`), and only when the user clicks Save. Child
  `engine/bridge/ptx_apply.py` (mode `save`) runs PTXprint's own start-up headless (`main(retview=True)`), switches to a new name as PTXprint's
  Save does (`updateProjectSettings` → `applyConfig` copies the configuration's files into
  `shared/ptxprint/<new>/`), applies the changes with PTXprint's `loadConfig` (as it applies an override
  file) and the `extras` (their appliers), and writes `ptxprint.cfg` with PTXprint's `writeConfig`,
  keeping the `[coverwiz]` section that only PTXprint's window writes back, then the appliers' own
  writers. A stored path that leads outside the real project (`${settingsdir}/../…`) is made absolute
  before PTXprint loads the copy, since the copy sits at another depth; what PTXprint then stores
  relative to the copy is stored again relative to the real project, as PTXprint there would store it. TeXpert settings with no value, or the text "None" (a
  configuration never saved before, or a new name made from one) get PTXprint's defaults first;
  headless they would be stored as "None" and XeTeX would stop.
- Names follow PTXprint (`getConfigName`: only letters, digits, `-`, `_`, `(`, `)`); a name that is
  another existing configuration is refused unless the request has `replace: true` (Save as… with "Replace it if
  it already exists"); a configuration locked with PTXprint's password is refused
  in place but can be saved under a new name (without the password, as PTXprint does).
- Replace: the target's folder is left out of the private copy, so PTXprint makes the configuration afresh from
  `config` and the changes, and the result has `replaced: true` (`created: false`). Copying back writes the new files
  as usual and then removes the files the replaced configuration had and the new one doesn't (each after keeping a
  copy to put back, and only if unchanged since the save started). All or nothing as above. Never for Default ("The
  Default configuration can't be replaced, so nothing was saved.") or a target locked with a password ("“X” is locked
  with a password in PTXprint, so it can't be replaced here."). Replacing the configuration the changes were made to
  is an ordinary save.
- PTXprint saves on a private copy (`<workDir>/save-*/projects/<project>/`: the project's settings
  files, books, `shared/ptxprint` and `shared/fonts`), never on the project. Configuration folders with
  no `ptxprint.cfg` are not copied, so PTXprint makes them afresh (PTXprint refuses to make a
  configuration whose folder already exists). Then the bridge copies only the files PTXprint changed or
  made in the copy's `shared/ptxprint/<saveAs>/` into the project's `shared/ptxprint/<saveAs>/` (and
  `shared/ptxprint/picInfo.txt` if the save sent picture checklist changes and changed it), each
  through a temporary file beside it (`*.ptxsave-<hex>.tmp`) and `os.replace`, `ptxprint.cfg` last.
  Every folder on the way must be a plain folder inside the project (no junction or symbolic link;
  compared case-insensitively). The bridge writes nothing else in the project, so edits made in
  Paratext (or by Send/Receive) during a save are never touched.
- Never a lost update: before swapping each file in, its hash in the project is compared with the one
  PTXprint saved on (for a folder with no `ptxprint.cfg`, the hash when the save started). If another
  program changed it meanwhile, nothing is saved: "“X” was not saved: its settings were changed by
  another program … Save again to apply yours to them."
- All or nothing: if a file can't be swapped in (held by another program) or changed meanwhile, the
  files already swapped in are put back as they were (from a temporary copy), files this save made are
  removed, and so are the folders it made, so a new configuration leaves no folder behind. Only if
  that putting back fails too: "“X” is only partly saved: …".
- Stopped before copying back (time limit, the bridge killed), a save loses only its private copy:
  `ptx_apply.py` runs in a kill-on-close job inside the bridge's, so it stops with the bridge. Killed in
  the moment of copying back (milliseconds), some of a configuration's files may be new and its
  `ptxprint.cfg` old; a new configuration's folder is then left without `ptxprint.cfg`, which is not
  listed and is made afresh by the next save of that name. Temporary files over 10 minutes old left in
  the configuration folder are removed by the next save, and private copies over an hour old.
- One project's saves run one at a time (the extension queues them), so two saves never overlap.
- Same files and bytes as the earlier in-place save (checked on scratch copies of a project: in place and
  under a new name, 13 files), and as the old `ptx_save.py` (test-engine `da`).
- Not used: PTXprint's `saveConfig`, which also rewrites styles, picture lists (including
  `shared/ptxprint/picInfo.txt`) and `unique.id`, and headless drops picture-approval entries.

- Engine round `scripts/test-engine.py --design` (scratch copies of the test project; ids `g1`–`g11`): `checkCallers`, `checkRange`, `bookList`,
  `quickRun`, Save with a typed list and with Replace, `hasPassword`, failure `kind` and the file names for passages.

## Areas (further areas)

- A bridge area is a module in `engine/bridge` (e.g. `cmd_files.py`) added to `AREA_MODULES` in
  `ptx_bridge.py` (one line): its `COMMANDS` and `JOB_COMMANDS` are merged into the bridge's, and it
  imports `ptx_bridge` for the shared helpers (one module, also when the bridge runs as a script).
- Its appliers subclass `extras.Applier` with `@extras.applier("name")`: `check(value, ctx)` (plain-English
  `ExtrasError`), `apply(view, value, ctx)` before PTXprint's writers, `write(view, value, ctx)` after.
  `ptx_apply.py` imports the area modules (the request's `areas`) so their appliers are registered there too.
  An `ExtrasError` raised in `apply` or `write` reaches the user as its own text (`ok:false`, nothing saved).
- A file outside the configuration folder that a save may write is listed in `SHARED_SAVE_FILES`
  (only `picInfo.txt`); copy-back treats it like the configuration's files.
- Not stopped by Stop or closing the dialog: the extension lets a save finish. Closing Paratext does
  stop it: core gives the extension host about 1.5 s, then kills it and every process it started. A
  save cut off that way is lost (the user saves again) and leaves no partial new configuration.

### Files (`cmd_files.py`)

A configuration's own text files, as PTXprint's Advanced tab Edit… buttons, View+Edit tab and
Peripherals front matter show them. The commands only read; the `files` applier writes, on Save's
private copy or a run copy, inside the configuration's folder only.

- `readConfigFiles {config, names[]}` (at most 20 names) →
  `{files: {name: {text, exists, editable, shownAs, intro?, truncated?, error?}}, books[], hasFrt, diglot}`.
  Names: `changes.txt`, `ptxprint-mods.tex`, `ptxprint-premods.tex`, `ptxprint-mods.sty`, `FRTlocal.sfm`
  (in `shared/ptxprint/<config>/`, editable), `adjlist:<BOOK>` (`AdjLists/<book file>-<config>[-diglot]<ext>.adj`,
  view.py getAdjListFilename; editable), `PrintDraftChanges.txt` and `custom.sty` (the project's, read
  only; custom.sty is Paratext's file). Anything else: `error`, no text. Read as PTXprint's viewer reads
  (UTF-8, bad bytes dropped, `\r\n` as `\n`); over 1,000,000 characters: cut short, `truncated`, not
  editable. `intro`: PTXprint's starting text for a missing editable file (gtkview.py `_editProcFile`:
  changes.txt `utils.chgsHeader`, the two `.tex` headers with project and configuration, `# This file is
  currently empty` for `.sty`). `books`: the project's books in canon order; `hasFrt`: it has an FRT book;
  `diglot`: `snippets/diglot`.
- `frontMatter {template: basic|advanced|diglot|paratext}` → `{text, template}`: what PTXprint's Generate
  copies into FRTlocal.sfm (view.py `generateFrontMatter`: `FRTtemplateBasic/Advanced/Diglot.txt`, or the
  project's FRT book). Saved through `files`, the file is byte for byte PTXprint's copy (test `fe`).
- `scanVars {text, vars{}}` → `{found[], added{}}`: the `\zvar|name\*` in the text (gtkview.py
  `rescanFRTvarsClicked` regex) and what its rescan adds: every name found that is not `toctitle` and not
  in `vars`, with the value `<Type Value Here>` (`50` for `copiesprinted`).
- `readRunFiles {config, book}` → `{finalSfm, tex, log}`, each `{exists, text, made?, truncated?}`: what the
  newest Create PDF of this project and configuration made in its work copy (`run-*/projects/<prj>/local/
  ptxprint/<config>/`): the Final SFM `<book file>-<config><ext>`, the newest `*_ptxp.tex` and `*_ptxp.log`
  (the log cut at 60,000 characters as PTXprint's viewer cuts it). Read only.
- Applier `files`: `{"changes.txt": "text", "adjlist:RUT": "text", …}`. Refused before anything runs:
  `custom.sty`, `PrintDraftChanges.txt`, any other name, a text over 1,000,000 characters or with NUL.
  Written after PTXprint's `writeConfig` into `view.project.srcPath(view.cfgid)` (gtkview.py `_locFile(…,
  "cfg")`) as `onSaveEdits` writes: `open(path, "w", encoding="utf-8")`, so `\r\n` on Windows; an empty
  text only over a file that is there. Under a new name it goes to the new configuration's folder.
- Variable names (applier `vars`) may also contain `-`, as PTXprint's rescan finds them.
- Not built: Generate for an adjust list (PTXprint typesets three times inside its GTK window and asks
  whether to overwrite or merge; it can't run headless here) and for the Final SFM (Create PDF makes it).
### Pictures (`cmd_pictures.py`)

Read and written only with PTXprint's own `Piclist` and `PicChecks` (piclist.py). Test-engine round
`--pictures` (`pa`–`pg`).

- `listPictures` (`config`, optional `settings`: unsaved picture-folder settings): `{"config", "exists",
  "base": sha256 of `<config>/<prj>-<config>.piclist` ("" for none), "unreadable": [lines PTXprint can't
  read], "pics": [{"fields": {anchor, caption, src, size, scale, pgpos, …}, "found", "file", "mediaDefault",
  "mediaLimit", "copyrightKnown"}], "includePictures", "checks": {newBase: Checklist values by PTXprint's
  widget ids}, "projectBase", "sharedBase" (sha256 of `picChecks.txt` / `picInfo.txt`), "folders",
  "images": [picture file names PTXprint can use]}`. Files are found as PTXprint finds them
  (`build_searchlist`; not its downloaded image sets).
- `pictureThumb` (`config`, `src`, `size` 64–480): `{"found", "pngBase64", "pixelWidth", "pixelHeight",
  "mediaDefault", "mediaLimit", "copyrightKnown"}`, or `found:false` / a `message` (missing, PDF, too large,
  unreadable). With `location: {cols, size, pgpos, print}` instead: PTXprint's position preview as a PNG.
- `generatePictures` (`books` or `all`, `protect`, `random`, optional draft `pics`, `settings`) and
  `refreshCaptions` (optional draft `pics`, `settings`): PTXprint's `generatePicList` / `updateCaptions`,
  headless on a private copy (jobs, with progress). They return the new list (`pics`; `count`/`books` or
  `updated`/`missing`) as a draft and write nothing in the project.
- Applier `pictures` (`{config, base, pics}`): the whole list, written with `Piclist.out` (lines PTXprint
  can't read are kept). On Save, a list changed on disk since `base` is refused ("… was changed by another
  program …"); on Create PDF the run copy gets the list and the project's picture folders.
- Applier `pubChecks` (`{config, projectBase, sharedBase, checks: {newBase: values}}`): `PicChecks.savepic`
  per picture, then `writeCfg`. Publication checks go to `<config>/picChecks.txt`; picture-wide checks and
  credits to `shared/ptxprint/picInfo.txt` (written only on Save, and only when its entries changed; a
  file whose entries didn't change is put back byte for byte). Stale hashes are refused on Save.
- Refused plainly with nothing written: a missing or malformed anchor (PTXprint's own "Missing: “Anchor
  ref” …"), a field with a line break or a double quote, a Checklist value PTXprint doesn't offer, a
  diglot layout's pictures.
### Styles (`cmd_styles.py`)

PTXprint's own style editor (`gtkstyleditor.py` `StyleEditorView`) runs headless, its GTK widgets
stubbed, on a copy of the project (a child process, as Save). Both commands are reads and never write
to the project.

- `listStyles` (`config`, optional `styles`: the draft's ops): `{"styles": [{"marker", "name", "category",
  "base": {key: text}, "sheet": {key: text}, "changed": [keys], "inBase", "deletable", "styleType",
  "nonpublishable", "help"?}], "tree": [{"label", "marker"?, "children"?}], "fontSize", "lineSpacing",
  "regularFont", "errors": []}`. `base` is the stylesheets under the configuration (usfm_sb.sty,
  ptx2pdf.sty, custom.sty, ptxprint-mods.sty); `sheet` is the configuration's `ptxprint.sty` with the ops
  applied; keys lower case, values as the .sty file writes them (a chosen font as `fontname`, `bold`,
  `italic`, as Save writes it). `tree` is PTXprint's tree: its categories in its order, each style
  labelled as PTXprint labels it. An op PTXprint refuses goes in `errors`; the others still apply.
- `markersInBooks` (`config`, `books`: up to 200 book codes): `{"markers": [...]}`, the markers those
  books use (PTXprint's `get_markers`; `\s` and `\s1` both when either is used). A bad code: "Not a book
  code: RUTH."
- Applier `styles` (in `extras`, for Create PDF and Save): a list of up to 5000 ops, run in order with
  PTXprint's own methods: `{"op": "set", "marker", "control", "value"}` (a control of the style form by
  its PTXprint id, e.g. `c_styFaceItalic`, `s_styFontSize` (the factor), `col_styColor` (`rgb(r,g,b)`),
  `bl_font_styFontName`; `item_changed`), `{"op": "resetField", "marker", "control"}` (a bold label
  clicked: `resetParam`), `{"op": "reset", "marker"}` (Reset: `onStyleRefresh`), `{"op": "add", "marker",
  "from", "name", "description", "endMarker", "type"}` and `{"op": "edit", …}` (the Add/Edit dialog's OK:
  `mkrDialog`), `{"op": "del", "marker"}` (Del: `onStyleDel`, only styles the user added). Checked before
  anything runs, in plain English (a number out of PTXprint's range, not a colour, an unknown control or
  op, a marker with a space, too many ops). The controls, their keys and ranges are in
  `engine/bridge/style_controls.json` (generated with `src/ptxprint-styles.json` by
  `scripts/extract-styles.py`).
- Writing: PTXprint's `saveStyles` writes `<config>/ptxprint.sty` (only differences from the
  stylesheets). Styles no op touched keep their saved lines exactly (PTXprint's loader would otherwise
  rewrite some, e.g. `\x`'s `NoteBlendInto`). On a typeset run the run copy's `ptxprint.sty` gets the
  changes; the project is untouched.
- Engine round `scripts/test-engine.py --styles` (scratch copies of the test project): Save writes
  `ptxprint.sty` byte for byte as PTXprint's own `saveStyles` does for the same edit, and `ptxprint.cfg`
  with the values PTXprint's own `writeConfig` gives; PTXprint's own start-up loads the saved file back
  with only the edited styles changed.

### Actions (`cmd_actions.py`)

Publications, Help and PTXprint's action buttons, each through PTXprint's own code. Only `hyphenList`
writes to the project (allow-listed as `write`); the rest read, or write only in the work folder and
the export folder.

- Applier `publications`: every publication of the configuration `{pid: {"__books": "RUT JON",
  "__select": "true", "maintitle": "…", …}}`, the whole set (one left out is deleted), written as
  `[publication.<pid>]` by PTXprint's `writeConfig`. A name: up to 100 characters, no brackets or line
  breaks, unique in any case; keys letters, digits, `-` and `_` (up to 100);
  values one line, up to 2000 characters.
- `typeset` + `publication: pid`: PTXprint's `-B` for that publication (saved, or the unsaved ones in
  `extras.publications`); its books come from the publication (PTXprint's `parseBookList`), not the
  request, and only those the project has are printed (a range over missing books is allowed, as in
  PTXprint; the books left out are named in the warnings; none at all is refused). The name is passed
  as `-B=<name>`, so one starting with `-` works. Custom scripts stay off in the run copy. The export copy is named
  `<project>_<publication>_<yyyy-MM-dd>_<HHmm>.pdf` (characters Windows refuses become `_`).
  `compare` is refused: PTXprint compares PDFs with Poppler and cairo, which the engine doesn't include.
- `createArchive {config, books, chapters?, settings, overrides, extras}` → `{archive: {bytes,
  exportPath, exportName, exportDir} | {bytes, exportError, path}, warnings, pages, pdfError?}`: a typeset run with
  PTXprint's command-line `archive` (`createArchive` after printing again) on the run copy; the zip goes
  to `Documents\Paratext exports\<project>\<project>-<config>PTXprintArchive_<date>_<time>.zip`.
  When the PDF fails PTXprint still makes the archive (its command line does): the result has the
  archive and `pdfError`. If the zip can't be put in the export folder, `exportError` says where it
  is left (`path`, in the work folder). `typesetReport` and the other actions refuse a configuration
  the project doesn't have.
- `typesetReport {config}` → `{text, name, made}`: the HTML report PTXprint wrote in the newest run of
  this project and configuration, as plain text (at most 200,000 characters). Read only.
- `tidyUp` → `{removed, freedBytes, left, message}`: removes this extension's old work folders: every
  `run-*` but the newest of each project and configuration and any changed in the last 30 minutes,
  `act-*` copies over an hour old, and what an earlier tidy up couldn't finish.
  Each folder is renamed (`*.tidy`) before it is removed: Windows refuses that while a process has its
  current folder or an open file inside, so a run still going on (another project's dialog) is left
  and counted in `left`. Never a project or the export folder.
- `openHelp {url}`: opens `https://software.sil.org/ptxprint/` in the user's browser; any other address
  is refused. `openArchiveFolder {path}`: File Explorer on a `.zip` inside the export folder.
- `findMissingChars {config, books, …draft}` → `{missing[], value, codes, font}`: view.py
  `onFindMissingCharsClicked` on a copy (the characters in the books that the regular font lacks);
  `value` is Missing characters as PTXprint stores it, `codes` the `\uXXXX` list its tooltip shows.
- `magicAdjust {which: spacing|top|bottom, …draft}` → `{key, value, lines, changed, also}`:
  gtkview.py `onMagicAdjustClicked` on a copy: the new line spacing, top or bottom margin with which the
  page holds a whole number of lines (`changed` false when it already does; `lines` is rounded to one
  decimal as PTXprint's label is, and that decides). `also`: with Lock ratio on, line spacing moves
  `paper/fontfactor` too (PTXprint's `onBaseLineSpacingChanged`).
- `hyphenList {config, books, options?, …draft}` → `{written, unchanged, title, message,
  syllablesUnavailable, file}`: PTXprint's Create list… (`Hyphenation.fromPTXFile`) on a private copy;
  only `shared/ptxprint/hyphen-<project>.tex` is copied into the project (through a temporary file, and
  not over a file another program changed meanwhile). `options`: the dialog's `limitBooks`,
  `approvedOnly`, `syllables` (booleans; by default the configuration's `paragraph/ifhyphlimitbks`,
  `ifhyphapproved`, `ifsylhyphens`) and `minAffix` 1–10, `minWord` 3–50, `minBlock` 1–50 (by default 3,
  7, 9). `title` and `message` are PTXprint's own (e.g. "Hyphenation List Empty", and `written` false).
- `importSettings {config, source: {path} | {config}, categories[], …draft}` → `{settings{}, fontFamily?,
  vars{}, skipped[], source}`: PTXprint's Import settings (view.py `importConfig`) on a copy, from a PDF
  with its settings in it, a PTXprint archive, a `ptxprint.cfg` or another configuration of the project.
  The settings it changed come back (only keys the dialog offers and whose values the settings checks
  accept; `skipped` lists the others, with Advanced switches for a file the import doesn't bring in)
  for the dialog to make unsaved changes; imported variables are checked too. A `.cfg` must be called
  `ptxprint.cfg`. Writes nothing. Categories: `c_impEverything`, `c_impLayout`,
  `c_impFontsScript`, `c_impOther` with `c_oth_Body`, `NotesRefs`, `HeaderFooter`, `ThumbTabs`,
  `Advanced`, `Decorate`, `Variables`, `Texpert`, `Finish`; Pictures, Styles, Cover, Front + back matter
  and Custom script (they bring in files) are refused. A result's `scriptNotImported` is true when the
  source was a PDF or ZIP and the import asked for a custom script (see below).
- `importSettings` also takes `sourceProject` (a short name beside this project, or in `_PTXprint`) for a
  `source.config`. Still writes nothing.
- `listProjectConfigs {project?}` → `{project, configs: [{name, locked}]}`: the saved configurations (those
  with a `ptxprint.cfg`) of this project or a named other one; reads only. `listPtxprintProjects` →
  `{projects: [{name, fullName}], allowed}`: the projects only PTXprint uses (`<projects>\_PTXprint\`),
  and a test run's short list (`allowed`, else null).
- `importSettingsInto {source, sourceProject?, categories[], target: {project?, config}, confirmed}` →
  `{project, config, created, files, everything, source, scriptNotImported}`: PTXprint's `importConfig` into a
  configuration other than the dialog's open one, on a private copy of the target project (the
  `import` action with `write`); the configuration's changed files are copied back by the Save
  pipeline's all-or-nothing `copy_back`. All 17 groups are accepted (`c_impStyles`, `c_impPictures`,
  `c_oth_Cover`, `c_oth_FrontMatter`, `c_oth_customScript`, `c_oth_OverwriteFrtMatter` bring in files).
  A configuration that doesn't exist is made with `c_impEverything`. Refused: no `confirmed: true`, a
  locked (password) target, importing a configuration into itself, an unknown project, a bad
  configuration name. `target.project` is a short name beside the project, or in `_PTXprint`.
- `exportSettingsFolder {source, sourceProject?, folder, confirmed}` → `{folder, files, source}`: PTXprint's
  "An external folder of settings": a saved configuration's files, or an archive's or a PDF's settings,
  extracted into `folder`. It must be a full drive path, new or empty, outside every Paratext project, the
  projects folder, ProgramData, Windows and Program Files; an archive name that climbs out is refused
  and a folder this made is removed on failure.
- `copyConfig {config, targets[], ifExists: noReplace | merge | overwrite, keepVariables, confirmed}` →
  `{config, copied: [{project, config, created, files}], skipped: [{project, reason: exists | locked}],
  ifExists}`: PTXprint's copy (`view.applyConfig(..., newprj=)`, `skipvars` = `keepVariables`) on private
  copies of the source and the targets, then each target's configuration folder (with its `base/`
  files for a later merge) is copied back, one project at a time. Refused: no `confirmed`, Default
  ("The Default configuration can’t be copied."), a configuration not saved, no targets, the same
  project, an unknown project, a resource project (Settings.xml `<Editable>F</Editable>`; PTXprint's own
  `_PTXprint` projects are fine). A failure after some projects names those already copied, and the
  failure result carries `copied` and `failed` (lists of project names).
- `importScripture {mode: bsb | bundle, file?, name?, confirmed}` → `{project, path, fullName, installedBsb}`:
  PTXprint's `UnpackBundle` into `<projects>\_PTXprint\<name>` (ReadMe.txt as PTXprint makes it); BSB
  comes from `engine\ptxprint\resources\bsb.zip`. A name must be new (letters, digits, `( ) _ -`); a
  faulty bundle leaves no folder; a bundle without Settings.xml gets a minimal one so the project can be
  used here. Safe by construction: the bundle is checked before anything is written (at most 5000 files
  and 600 MB once unpacked by the sizes it declares; a name that is absolute, has a drive or `..`, or a
  symbolic link refuses the whole bundle), unpacked by PTXprint's `UnpackBundle` in a child process with
  a 5-minute limit into a hidden `.import-<hex>` staging folder, and renamed into place only when
  complete, so the project appears whole or not at all; staging folders of stopped runs are swept after
  an hour. The command is cancellable (Stop, closing the dialog) and has an 8-minute limit in the backend.
- Test runs: only when the environment variable `PTXPRINT_PT10_E2E_PROJECTS` (comma-separated short names)
  is set, which only the e2e process does for the Paratext 10 it launches, `resolve_project` and every
  project name above refuse any project not on it. No file is read, so a crashed run cannot leave the
  extension blocked.
- The four actions on PTXprint's view (`findMissingChars`, `magicAdjust`, `hyphenList`,
  `importSettings`) run `cmd_actions.py` as a child on a copy in `act-<date>-<time>-<hex>` (5-minute
  limit), with the request's unsaved settings and extras applied first.
