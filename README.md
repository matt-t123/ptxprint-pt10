# PTXprint for Paratext 10

A Paratext 10 extension that typesets Scripture to PDF from inside Paratext 10 by driving the
**unmodified** [PTXprint](https://github.com/sillsdev/ptx2pdf) engine (Python job builder, XeTeX and the ptx2pdf macros).
Nothing is ported: the engine is bundled at package time with its own Python runtime and XeTeX, so users install nothing else.
Windows x64 only; tested with Paratext 10 0.8.16 (Simple and Power mode).

Export or print > PDF opens one window with Mini, Basic, Regular and Full view levels, a Book(s) and Range choice, saved
configurations (Save as, Lock, Import settings, Copy configuration to other projects, Import scripture) and a live PDF preview.
See [RELEASE-NOTES.md](RELEASE-NOTES.md) for what is in this version and what is not.

## Build

Prerequisites: Windows, Node 20+, Python 3.14 (`py -3.14`), Git, and these sibling folders:

- `..\paranext-core` (for the extension type libraries; see `tsconfig.json`)
- `..\PTX-print`: a clone of <https://github.com/sillsdev/ptx2pdf> at the pinned commit
  `486e63b232c67c85438b795cde24c7e2244a54a0`, with a venv: `py -3.14 -m venv .venv` then
  `.venv\Scripts\python -m pip install -e .`

```powershell
npm install
py -3.14 -I scripts\build-engine.py   # assembles engine\ (private Python, PTXprint, XeTeX, macros)
npm run package                        # builds release\ptxprint-pt10\ (about 239 MB)
npm run sideload                       # copies it into %USERPROFILE%\.paratext-10-studio\installed-extensions (Paratext 10 closed)
```

`build-engine.py` refuses a PTXprint clone that is off the pinned commit or has local changes.

## Test

```powershell
npm run typecheck; npm run lint; npm test   # unit tests (fake bridge)
```

The real-engine, engine and in-app tests use one Paratext project of yours, only reading it (or copies of it).
Copy `test-project.example.json` to `test-project.local.json` (gitignored) and put the project's short name in it,
or set `PTX_TEST_PROJECT`. Without one those tests skip.

```powershell
npm run test:real-engine                     # extension runner against the real engine
py -3.14 -I scripts\test-engine.py           # engine in a clean environment; project folders hashed before/after
cd e2e; npm install; node ptxprint.mjs       # drives the installed Paratext 10 (must be closed first)
```

## Docs

- [docs/extension.md](docs/extension.md): the panel, commands, placement, process handling
- [docs/engine.md](docs/engine.md): engine layout, rebuilding, non-ANSI profiles, what remains after uninstall
- [docs/bridge-contract.md](docs/bridge-contract.md): JSON-lines contract between extension and engine
- [docs/e2e.md](docs/e2e.md): the in-app test harness
- [RELEASE-NOTES.md](RELEASE-NOTES.md): this version, known limits, licence and packaging notes

## Known limits

Diglot/polyglot configurations need their partner project and are refused; Windows x64 only; Paratext 10 does not yet offer
extensions a blocking dialog, a Close button or a file picker; bundling XeTeX/TeX Live parts and Python in a Paratext 10
extension needs a redistribution review; a real installer test is still to do. Details in [RELEASE-NOTES.md](RELEASE-NOTES.md).

## Licence

Copyright (C) 2026 SIL Global. This extension is free software under the GNU Affero General Public
License v3.0 or later (see [LICENSE](LICENSE)). Parts derived from PTXprint (MIT) are listed in
[NOTICE](NOTICE). The engine bundled at build time is not part of this repository: PTXprint is MIT
(sillsdev/ptx2pdf); XeTeX, TeX Live parts and Python keep their own licences.
