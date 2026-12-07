# Release notes: PTXprint for Paratext 10, version 0.2.0

First public release.

## What is in this version

- **Export or print > PDF** opens one window, "Export to PDF - Project {short} · {full name}", with View levels Mini, Basic, Regular and
  Full, PTXprint's settings tabs (Layout first), and the PDF preview beside the settings.
- **What to export**: a Book(s) list (All books, Several books…, book names in Bible order) and a Range box (chapters and verses such as
  2-3 or 1:3-5, or PTXprint's full reference list).
- **Configurations**: saved configurations, Save as…, Reset, Delete…, Lock and Unlock (PTXprint's own password scheme), Import
  settings…, Copy configuration to other projects… (both may write into other projects, after a confirmation naming where), Import
  scripture (including Install BSB). Create PDF saves the configuration first.
- **Settings**: Search for settings (Ctrl+F), bold sentence-case headings in bordered cards, reasons shown next to disabled controls.
- **PDF**: Create PDF, Update PDF, Quick run, Stop, progress words, Pages: N, Contents list from the PDF's bookmarks, Open PDF, Open
  folder, Save a copy, Print…, Give feedback (PTXprint's own form), failure messages by kind.
- **Look and access**: theme tokens only (light and dark), keyboard use, focus returns to the control that opened a dialog, named
  controls; checked in Simple and Power mode.
- **Engine**: the unmodified PTXprint (pinned commit) with its own Python, XeTeX and macros; nothing else to install.

## Not in this version / known limits

Paratext 10 (0.8.16) limits, not worked around:

- No blocking dialog: the window is a centred float.
- No Close button: an extension window cannot close itself; close it with the x. No Ctrl+Shift+P (no extension key binding).

Known behaviours (as PTXprint):

- **Choosing another configuration drops the unsaved changes** of the one you leave (PTXprint does the same; a line says "Loaded
  ...  Unsaved changes to the previous configuration were not kept."). Create PDF and Save keep them first.
- **Quick run stays ticked** for later PDFs until it is cleared. A note beside the box says so, the PDF's file name ends `_quick` and the
  footer says "Quick run: a draft".
- **Range box**: book names are English only (names, common abbreviations such as `2 Jn` or `1 Cor`, and 3-letter codes like MRK); a
  project's own localised book names are not read. PTXprint itself has no END, so `3-END` is read here as chapter 3 to the last
  chapter and `1:3-END` as verse 3 to the end of the chapter (verse 999 for PTXprint). Chapter 0 and verse 0 are accepted, as in
  PTXprint.
- **Import settings from a PDF or ZIP never brings in a custom script** (PTXprint would run it on every Create PDF); the window
  says so. A configuration of your own projects can still bring its script, as in PTXprint.
- **Import scripture** refuses a bundle with too many files (5000), more than 600 MB once unpacked, file names that leave the project
  folder, or shortcuts; it has a time limit, can be stopped, and adds the project only when complete.
- **Copy configuration** copies the saved settings only (the confirmation says when you have unsaved changes), and refuses resource
  projects.

Not built (by design): Printers tab, Cover wizard, Strong's index, Transcelerator questions, Show PDF,
Language, Donate, preview page-fixing tools, Help-tab tools, Bible modules, other export formats (RTF, USX), Paratext 9's Print….
Diglot and polyglot configurations are listed but refused (they need their partner project). Windows x64 only. Book names are English.

Unverified (no way to check on this machine):

- Whether Send/Receive carries `shared/ptxprint` (the note under Configuration says it does).
- Whether core's command layer logs command arguments (the Lock password is sent to the engine on stdin only, never written, but a
  logging layer in core could record the command call).
- The Deuterocanon and Extra material book sets in Select books are from USFM codes, not checked against PTXprint's own lists.
- A real (not invented) Paratext project with its full Settings.xml as an import or copy target; that Paratext 10 ignores the
  `_PTXprint` folder (imported scripture lives there, as in PTXprint). Copy has no rollback across projects already copied.
- Install BSB is checked by an engine check, not clicked in the e2e run (it would add a project).
- Open PDF and Print… cannot be proved by a window title (every PDF of the project has the same title): only the bridge call is checked.
- A real USFM failure was not forced; only the classifier is checked.

Known visual points:

- Simple mode: the e2e harness selects the test project in the project selector and cannot restore your earlier choice; reselect your own project afterwards.
- Light theme: 9 to 20 pieces of muted text sit at 4.3:1 contrast, below 4.5:1. That is Paratext's own muted-text colour, not one set by
  the extension (a question for core). Dark theme has none under 4.5:1.
- The window is smaller than the original design's dialog (about 825 x 574 by default) and the settings scroll; at 0 % or 100 % the divider lies
  under the float's resize border (use the keyboard: Home, End, arrows).
- The Layout tab at Full shows PTXprint's own further controls (Notes, Binding gutter, Margins and more) below the two groups of the design; they
  are PTXprint's own, as in its glade file.

## Licence and packaging notes

- Bundling **XeTeX and TeX Live parts** and a **Python runtime** inside a Paratext 10 extension needs a redistribution review. The
  extension is AGPL-3.0-or-later; the PTXprint engine is MIT (sillsdev/ptx2pdf); XeTeX, TeX Live parts and Python keep their own
  licences. None of them is in this repository: the engine is assembled by `scripts/build-engine.py` at package time.
- **Size**: the package is about 238.7 MB (engine 234.5 MB, extension code 4.1 MB). Whether that suits distribution is open.
- **Windows-only engine** (Windows Python and XeTeX); other platforms would need their own engine builds.

## Open items

- **Real installer test**: not done; the extension was checked only side-loaded (`npm run sideload`) in Paratext 10 0.8.16.
- **Wanted from Paratext 10 core**: a blocking dialog, a close-window call for extensions, and a file picker (Save a copy takes a typed
  path until then).
- **To verify**: Send/Receive of `shared/ptxprint`; whether core logs command arguments (the Lock password); the Deuterocanon and Extra
  material book sets; a real Paratext project as an import or copy target.
