"""Bridge between the Paratext 10 extension and the bundled, unmodified PTXprint.

Contract: docs/bridge-contract.md. One JSON request on stdin, JSON lines on stdout
(progress lines, then exactly one result line). Exit code 0 even for ok:false.

The project folder is only ever read: everything PTXprint needs is copied into
<workDir>/<run-id>/projects/<project>/ and PTXprint runs there. The one exception is saveConfig:
PTXprint saves on a private copy, and only the files it changed in shared/ptxprint/<name>/ are copied
into the project. PTXprint's per-user files
(user config, caches, fonts.conf, fontconfig cache) go to <workDir>/_state, not %APPDATA%.
"""
import base64, bisect, configparser, datetime, hashlib, importlib, json, os, re, secrets, shutil, subprocess
import sys, threading
import time, traceback, unicodedata

sys.dont_write_bytecode = True     # never write into the (possibly read-only) engine folder

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import headless  # noqa: E402
import private_dir  # noqa: E402
import extras  # noqa: E402
import ptx_paths  # noqa: E402

BOOK_RE = re.compile(r"^[0-9A-Z]{3}$")
RUN_RE = re.compile(r"^run-\d{8}-\d{6}-[0-9a-f]{4}$")
KEEP_RUNS = 5
CHILD_TIMEOUT = 20 * 60
MAX_PREVIEW_BYTES = 30 * 1024 * 1024     # base64 grows it by a third; Paratext caps a message at 100 MiB
STATE_DIRNAME = "_state"

PAPER_SIZES = {         # override value -> PTXprint's stored page size + its draft watermark
    "A5": ("148mm, 210mm (A5)", "A5-Draft.pdf"),
    "A4": ("210mm, 297mm (A4)", "A4-Draft.pdf"),
    "Letter": ("8.5in, 11in (Letter)", "A4-Draft.pdf"),
    "5.5x8.5in": ("5.5in, 8.5in (1/2 Letter)", "5.8x8.7-Draft.pdf"),
}
FONT_KEYS = ("fontregular", "fontbold", "fontitalic", "fontbolditalic")

# Root-level project files PTXprint (or XeTeX) reads. Book files are added per request.
ROOT_FILE_PATTERNS = [
    re.compile(p, re.I) for p in (
        r"^Settings\.xml$", r"^BookNames\.xml$", r"^ptxSettings\.xml$", r".*\.ldml$", r"^ldml\.xml$",
        r".*\.sty$", r"^PrintDraftChanges\.txt$", r"^hyphenatedWords\.txt$", r".*\.vrs$",
        r"^unique\.id$", r"^license\.json$", r"^Canons\.xml$",
    )
]
SKIP_IN_SHARED = re.compile(r"\.(zip|pdf)$", re.I)


# ---------------------------------------------------------------- output helpers

def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def progress(stage, message):
    emit({"type": "progress", "stage": stage, "message": message})


class BridgeError(Exception):
    """A refusal or failure in plain English. `kind` (typeset only) says what sort: see FAILURE_KINDS."""
    def __init__(self, message, log="", kind=None, extra=None):
        super().__init__(message)
        self.log = log
        self.kind = kind
        self.extra = extra or {}      # more result fields for the dialog (copyConfig: which were copied)


# A failed typeset's `kind`, for the dialog to pick its message:
#   input: the request itself (no books, a bad range, a configuration that isn't there)
#   font: no font set, not installed, or one that can't be embedded
#   usfm: XeTeX stopped on an error in the text PTXprint generated (what Basic Checks in Paratext find)
#   typesetting: PTXprint ran but made no PDF, for another reason
#   engine: the engine could not run, ran too long or hit an internal error
FAILURE_KINDS = ("input", "font", "usfm", "typesetting", "engine")


# ---------------------------------------------------------------- paths

def default_projects_root():
    return os.path.join(os.path.expanduser("~"), ".paratext-10-studio", "projects", "Paratext 9 Projects")


TEST_PROJECTS_ENV = "PTXPRINT_PT10_E2E_PROJECTS"


def test_projects():
    """The short names a test run may use: a comma-separated list in the environment variable
    PTXPRINT_PT10_E2E_PROJECTS, which only the e2e process sets for the Paratext 10 it launches. It
    lives and dies with that process (no file to leave behind); None when it is not set, as always in
    real use."""
    value = os.environ.get(TEST_PROJECTS_ENV)
    if not value:
        return None
    return [n.strip().lower() for n in value.split(",") if n.strip()]


def check_test_project(name):
    allowed = test_projects()
    if allowed is not None and name.lower() not in allowed:
        raise BridgeError("This test run may only use the projects it was given.")


def resolve_project(req):
    pdir = req.get("projectDir")
    name = req.get("projectName")
    if not pdir:
        if not name:
            raise BridgeError("No project was given (projectName or projectDir is needed).")
        if re.search(r"[\\/:]", name) or name in (".", ".."):
            raise BridgeError(f"{name!r} is not a project name.")
        pdir = os.path.join(default_projects_root(), name)
    pdir = os.path.abspath(pdir)
    if not os.path.isdir(pdir):
        raise BridgeError(f"Can't find the project folder: {pdir}")
    if not os.path.exists(os.path.join(pdir, "Settings.xml")):
        raise BridgeError(f"{pdir} doesn't look like a Paratext project (it has no Settings.xml).")
    check_test_project(os.path.basename(pdir.rstrip("\\/")))
    return pdir, os.path.basename(pdir.rstrip("\\/"))


UNREADABLE_PATH = ("the path of your Windows user folder (where Paratext keeps PTXprint and its files) has "
                   "characters, for example in your user name, that the typesetter XeTeX cannot read")


def private_root():
    """This user's private plain-path folder (see private_dir.py)."""
    try:
        return private_dir.private_root(headless.ansi_encodable)
    except private_dir.PrivateDirError as e:
        raise BridgeError(f"PTXprint can't typeset on this computer yet: {UNREADABLE_PATH}, and it could not "
                          f"make a private folder with a plain path to use instead ({e}). Please report this "
                          f"problem.")


def resolve_workdir(req):
    """The work folder. XeTeX (fontconfig, and kpathsea even through 8.3 short names) can't open a
    path with characters outside the Windows ANSI code page, e.g. a Bengali user name on an English
    system, so such a path is swapped for `work` in this user's private plain-path folder."""
    wd = req.get("workDir")
    if not wd:
        base = os.getenv("LOCALAPPDATA") or os.path.join(os.path.expanduser("~"), "AppData", "Local")
        wd = os.path.join(base, "ptxprint-pt10", "work")
    wd = os.path.abspath(wd)
    if not headless.ansi_encodable(wd):
        wd = os.path.join(private_root(), "work")
    os.makedirs(wd, exist_ok=True)
    return wd


def prepare_engine():
    """Runs PTXprint from a private plain-path copy of the engine's ptxprint/ tree (XeTeX, macros,
    fonts, and the package whose files XeTeX reads) when the engine's own path can't be read by XeTeX
    and fontconfig: an extension side-loaded into such a user profile."""
    if headless.ansi_encodable(headless.ENGINE_DIR) or headless.PTX_DIR != headless.DEFAULT_PTX_DIR:
        return
    root = private_root()
    try:
        ptx = private_dir.engine_copy(root, headless.ENGINE_DIR, on_copy=lambda: progress(
            "prepare", "Preparing PTXprint for first use (a one-time copy of about 120 MB)…"))
    except (private_dir.CopyError, OSError) as e:
        raise BridgeError(engine_copy_problem(root, e))
    headless.use_ptx_dir(ptx)


def engine_copy_problem(root, e):
    """Plain English for an engine copy that failed (private_dir.engine_copy)."""
    start = (f"PTXprint can't typeset on this computer yet: {UNREADABLE_PATH}, so it needs a copy of itself "
             f"in {root}")
    if isinstance(e, private_dir.CopyBusyError):
        return (f"{start}. The copy is made, but another program (usually antivirus software checking the new "
                f"files) is still using it. Wait a minute, then try again.")
    if getattr(e, "disk_full", False) or private_dir._disk_full(e):
        return f"{start}, and there is not enough free disk space for it. Free at least 150 MB, then try again."
    if isinstance(e, shutil.Error):
        reason = str(private_dir.copy_failure(e))
    elif isinstance(e, private_dir.CopyError):
        reason = str(e)
    else:
        reason = e.strerror or str(e)
    return f"{start}, and that copy could not be made ({reason}). Please report this problem."


def path_problem(text):
    """Plain English if XeTeX or fontconfig failed on a path they can't read, else None."""
    if re.search(r"Can't (get long name for|determine where the executable)", text or ""):
        return ("The typesetter (XeTeX) could not start: the path of a folder it needs has characters "
                "it cannot read. Please report this problem.")
    return None


def state_dirs(workdir):
    st = os.path.join(workdir, STATE_DIRNAME)
    d = {k: os.path.join(st, k) for k in ("localappdata", "appdata", "cache", "fontconfig", "tmp")}
    for p in d.values():
        os.makedirs(p, exist_ok=True)
    d["root"] = st
    return d


def user_fonts_dir():
    base = os.getenv("LOCALAPPDATA")
    if base:
        p = os.path.join(base, "Microsoft", "Windows", "Fonts")
        if os.path.isdir(p):
            return p
    return None


def font_dirs(project_dir=None):
    dirs = [os.path.join(os.getenv("WINDIR") or os.getenv("SystemRoot") or r"C:\Windows", "Fonts")]
    uf = user_fonts_dir()
    if uf:
        dirs.append(uf)
    dirs.append(headless.PTX_FONTS)
    if project_dir:
        sf = os.path.join(project_dir, "shared", "fonts")
        if os.path.isdir(sf):
            dirs.append(sf)
    # fontconfig can't open a folder whose path it can't read (see headless.ansi_safe)
    return [s for s in (headless.ansi_safe(d) for d in dirs if os.path.isdir(d)) if s]


# ---------------------------------------------------------------- fonts

FONTS_UNREADABLE = ("PTXprint could not read the fonts on this computer (it found none), so it cannot "
                    "typeset. Please report this problem.")
FONT_FILES = {}     # family (lower case) -> [(style lower case, file, face index, charset)] from the last listing
NO_FONT = ("This project has no font set for PTXprint (no saved PTXprint settings and no default font in the "
           "project's Paratext settings). Choose a font in Body text (regular), then click Create PDF or "
           "Update PDF again.")
NO_FONT_SAVED = ("This PTXprint configuration has no font set, and the project's Paratext settings have no "
                 "default font either. Choose a font in Body text (regular), then click Create PDF or "
                 "Update PDF again.")


def regular_first(faces):
    return sorted(faces, key=lambda f: f[0] not in ("regular", "book", "normal", "roman"))


def font_list_conf(state, project_dir=None):
    """The fontconfig file fc-list uses for this set of font folders. Named by its content and never
    rewritten, so bridges listing fonts at the same time (one per open panel) cannot read each
    other's half-written file or swap in another project's folders."""
    dirs = "\n".join(f"  <dir>{d.replace(os.sep, '/')}</dir>" for d in font_dirs(project_dir))
    text = f"""<?xml version="1.0"?>
<fontconfig>
{dirs}
  <cachedir>{os.path.join(state['cache'], 'fontconfig').replace(os.sep, '/')}</cachedir>
  <selectfont><rejectfont><glob>*.woff</glob></rejectfont><rejectfont><glob>*.otf</glob></rejectfont></selectfont>
</fontconfig>
"""
    conf = os.path.join(state["fontconfig"],
                        f"list-fonts-{hashlib.sha256(text.encode('utf-8')).hexdigest()[:12]}.conf")
    if not os.path.isfile(conf):
        tmp = f"{conf}.{os.getpid()}-{secrets.token_hex(2)}.tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(text)
        try:
            os.replace(tmp, conf)
        except OSError:         # another bridge put the same file there first (and may be reading it)
            try:
                os.remove(tmp)
            except OSError:     # e.g. antivirus still holds it; the run prune removes it later
                pass
            if not os.path.isfile(conf):
                raise
    return conf


def list_installed_fonts(state, project_dir=None):
    """{family: set(styles)} as XeTeX will see them (fontconfig, PTXprint's .woff/.otf rules).
    Raises BridgeError, with fc-list's own output as the log, if fc-list fails or finds nothing."""
    conf = font_list_conf(state, project_dir)
    env = child_env(state)
    env["FONTCONFIG_FILE"] = conf
    out = subprocess.run([os.path.join(headless.XETEX_BIN, "fc-list.exe"), "-f",
                          r"%{family[0]}\t%{style[0]}\t%{file}\t%{index}\t%{charset}\n"],
                         env=env, capture_output=True, creationflags=0x08000000, timeout=300)
    text = out.stdout.decode("utf-8", errors="replace")
    log = tail(out.stderr.decode("utf-8", errors="replace"))
    if out.returncode != 0:
        raise BridgeError(path_problem(log) or f"PTXprint's font lister stopped with an error (exit code "
                          f"{out.returncode}), so PTXprint can't see the fonts on this computer. Please report "
                          f"this problem.", log)
    fams = {}
    FONT_FILES.clear()
    for line in text.splitlines():
        bits = line.split("\t")
        if len(bits) < 3 or not bits[0].strip():
            continue
        fams.setdefault(bits[0].strip(), set()).add(bits[1].strip())
        FONT_FILES.setdefault(bits[0].strip().lower(), []).append(
            (bits[1].strip().lower(), bits[2], int(bits[3]) if len(bits) > 3 and bits[3].strip().isdigit() else 0,
             bits[4] if len(bits) > 4 else ""))
    if not fams:
        raise BridgeError(FONTS_UNREADABLE, log)
    return fams


def has_graphite(family):
    """True if the installed font has Graphite tables (PTXprint only uses Graphite when it does)."""
    faces = regular_first(FONT_FILES.get(family.strip().lower(), []))
    if not faces:
        return False
    try:
        from fontTools.ttLib import TTFont
        return "Silf" in TTFont(faces[0][1], fontNumber=faces[0][2], lazy=True)
    except Exception:
        return False


def font_installed(fams, name):
    low = name.strip().lower()
    return any(k.lower() == low for k in fams)


def family_styles(fams, name):
    low = name.strip().lower()
    for k, v in fams.items():
        if k.lower() == low:
            return {s.lower() for s in v}
    return set()


# ---------------------------------------------------------------- which fonts have the text's letters

SKIP_LINE_RE = re.compile(r"^\s*\\(id|ide|rem|sts|restore|usfm)\b")       # never printed
ATTR_RE = re.compile(r"\|[^\\]*")                                           # \w word|lemma="..."\w*
MARKER_RE = re.compile(r"\\\+?[A-Za-z0-9_-]+\*?")
# A note's caller follows its opening marker; "+" (automatic) and "-" (none) are not printed as such
CALLER_RE = re.compile(r"\\(f|fe|ef|x|ex)\s+(\S+)")
LDML_SIL = "{urn://www.sil.org/ldml/0.1}"
COVERAGE_VERSION = 2            # bump when the rules for which characters are printed change
COVERAGE_KEEP = 20              # cached character lists kept (newest first)


def project_ldml(pdir):
    """(parsed LDML or None, its path), found as PTXprint does (ptsettings.read_ldml): the file
    `<LanguageIsoCode>.ldml`, with ":" read as "-" and doubled or trailing "-" dropped."""
    import xml.etree.ElementTree as ET
    try:
        with open(os.path.join(pdir, "Settings.xml"), encoding="utf-8", errors="ignore") as f:
            m = re.search(r"<LanguageIsoCode>(.*?)</LanguageIsoCode>|<LanguageIsoCode\s*/>", f.read(), re.S)
    except OSError:
        m = None
    iso = (m.group(1) or "") if m else "unk"
    path = os.path.join(pdir, re.sub(r"-(?=-|$)", "", iso.replace(":", "-")) + ".ldml")
    try:
        return ET.parse(path), path
    except (OSError, ET.ParseError):
        return None, path


def ldml_callers(pdir):
    """{'footnotes': [caller, ...], 'crossrefs': [...]}: the callers PTXprint prints, in turn, for notes
    with automatic callers, from the LDML's sil:exemplarCharacters (ptsettings.read_ldml), where the
    LDML sets them."""
    doc = project_ldml(pdir)[0]
    res = {}
    for k in ("footnotes", "crossrefs"):
        d = None if doc is None else doc.find(
            f'.//characters/special/{LDML_SIL}exemplarCharacters[@type="{k}"]')
        if d is not None and d.text:
            res[k] = re.sub(r"^\[\s*(.*?)\s*\]", r"\1", d.text).split()
    return res


# Paratext 9's CallerChecker.InvalidCallers: PTXprint can't print notes with these callers
INVALID_CALLERS = "~^\\{}"


def cmd_check_callers(req):
    """checkCallers: whether the project's footnote or cross reference callers (the LDML's "footnotes" and
    "crossrefs" character sets) use a character Export or print can't support (Paratext 9's rule,
    CallerChecker.ContainsInvalidCallers). {"bad": bool, "found": [the unsupported characters used]}.
    Reads only; a project with no LDML or no callers is fine."""
    pdir, _ = resolve_project(req)
    doc = project_ldml(pdir)[0]
    found = []
    for k in ("footnotes", "crossrefs"):
        d = None if doc is None else doc.find(
            f'.//characters/special/{LDML_SIL}exemplarCharacters[@type="{k}"]')
        text = re.sub(r"^\s*\[\s*(.*?)\s*\]\s*$", r"\1", d.text or "", flags=re.S) if d is not None else ""
        text = re.sub(r"\\(.)", r"\1", text)        # an escaped character is the character
        for c in text:
            if c in INVALID_CALLERS and c not in found:
                found.append(c)
    return {"bad": bool(found), "found": found}


def printed_char(c):
    """False for characters that need no glyph: controls, format characters, surrogates, unassigned
    code points, spaces and separators, and USFM's "~" (a no-break space). Private-use characters
    (Co) are kept: the font must have them."""
    cat = unicodedata.category(c)
    return cat not in ("Cc", "Cf", "Cs", "Cn") and cat[0] != "Z" and c != "~"


def text_characters(pdir, books, state):
    """The characters the chosen books print (markers left out, automatic note callers replaced by
    the LDML's caller characters), as a sorted string. Cached in `_state\\coverage` by project,
    books and the book and LDML files' size and time."""
    names = book_files(pdir)
    missing = [b for b in books if b not in names]
    if missing:
        raise BridgeError(f"The project has no file for {', '.join(missing)}.")
    parts = []
    for b in books:
        st = os.stat(os.path.join(pdir, names[b]))
        parts.append([b, names[b], st.st_size, st.st_mtime_ns])
    try:
        st = os.stat(project_ldml(pdir)[1])
        parts.append(["ldml", st.st_size, st.st_mtime_ns])
    except OSError:
        pass
    key = hashlib.sha256(json.dumps([COVERAGE_VERSION, os.path.normcase(pdir), parts])
                         .encode("utf-8")).hexdigest()[:20]
    cache = os.path.join(state["root"], "coverage", key + ".json")
    try:
        with open(cache, encoding="utf-8") as f:
            return json.load(f)["chars"]
    except (OSError, ValueError, KeyError, TypeError):
        pass
    chars = set()
    auto = {"footnotes": 0, "crossrefs": 0}     # notes with an automatic caller

    def caller(m):
        if m.group(2) == "+":
            auto["crossrefs" if m.group(1) in ("x", "ex") else "footnotes"] += 1
        return "\\" + m.group(1) + " " + ("" if m.group(2) in ("+", "-") else m.group(2))
    for b in books:
        with open(os.path.join(pdir, names[b]), encoding="utf-8", errors="ignore") as f:
            for line in f:
                if not SKIP_LINE_RE.match(line):
                    chars.update(MARKER_RE.sub(" ", ATTR_RE.sub(" ", CALLER_RE.sub(caller, line))))
    # Callers are used in turn, so n notes use at most the first n of them
    callers = ldml_callers(pdir)
    for k, n in auto.items():
        # With no LDML callers PTXprint falls back to a-z (texmodel.py:692-694)
        chars.update("".join((callers.get(k) or list("abcdefghijklmnopqrstuvwxyz"))[:n]))
    text = "".join(sorted(c for c in chars if printed_char(c)))
    try:
        os.makedirs(os.path.dirname(cache), exist_ok=True)
        with open(cache, "w", encoding="utf-8") as f:
            json.dump({"chars": text}, f, ensure_ascii=False)
    except OSError:
        pass
    prune_coverage_cache(os.path.dirname(cache))
    return text


def prune_coverage_cache(folder, keep=COVERAGE_KEEP):
    """Removes all but the `keep` most recently written character lists."""
    try:
        files = [e for e in os.scandir(folder) if e.is_file() and e.name.endswith(".json")]
        files.sort(key=lambda e: e.stat().st_mtime_ns, reverse=True)
        for e in files[keep:]:
            try:
                os.remove(e.path)
            except OSError:
                pass
    except OSError:
        pass


def parse_charset(text):
    """fontconfig's charset ("20-7e a0-ff 131") as sorted (first, last) code point ranges."""
    res = []
    for tok in text.split():
        lo, _, hi = tok.partition("-")
        try:
            res.append((int(lo, 16), int(hi or lo, 16)))
        except ValueError:
            continue
    return sorted(res)


def missing_from(ranges, codepoints):
    starts = [r[0] for r in ranges]
    out = []
    for cp in codepoints:
        i = bisect.bisect_right(starts, cp) - 1
        if i < 0 or ranges[i][1] < cp:
            out.append(cp)
    return out


def font_coverage(fams, chars):
    """(families whose regular face has every character, {family: [missing code points]})."""
    cps = [ord(c) for c in chars]
    covering, missing = [], {}
    for fam in fams:
        faces = regular_first(FONT_FILES.get(fam.lower(), []))
        miss = missing_from(parse_charset(faces[0][3]), cps) if faces else cps
        if miss:
            missing[fam] = miss
        else:
            covering.append(fam)
    return sorted(covering, key=str.lower), missing


def cmd_font_coverage(req):
    pdir, prj = resolve_project(req)
    books = [str(b).strip().upper() for b in (req.get("books") or [])]
    bad = [b for b in books if not BOOK_RE.match(b)]
    if bad or not books:
        raise BridgeError(f"Not a book code: {', '.join(bad)}." if bad else "No books were chosen.")
    wd = resolve_workdir(req)
    state = state_dirs(wd)
    prepare_engine()
    chars = text_characters(pdir, books, state)
    fams = list_installed_fonts(state, pdir)
    covering, missing = font_coverage(fams, chars)

    def styles(fam):        # suggest families with real bold and italic first
        s = family_styles(fams, fam)
        return -sum(x in s for x in ("bold", "italic", "bold italic"))
    return {"project": prj, "books": books, "characters": len(chars), "covering": covering,
            "suggested": sorted(covering, key=lambda f: (styles(f), f.lower()))[:3],
            "missing": {f: {"count": len(m), "sample": "".join(chr(c) for c in m[:8])} for f, m in missing.items()}}


# ---------------------------------------------------------------- config reading/editing

def read_cfg(path):
    cp = configparser.ConfigParser(interpolation=None, strict=False)
    cp.optionxform = str
    try:
        cp.read(path, encoding="utf-8")
    except configparser.Error:
        pass
    return cp


def cfg_get(cp, sec, key, default=None):
    try:
        return cp.get(sec, key)
    except (configparser.NoSectionError, configparser.NoOptionError):
        return default


def as_bool(v):
    return str(v).strip().lower() in ("true", "1", "yes", "on")


def sty_fonts(path):
    res = []
    try:
        with open(path, encoding="utf-8", errors="ignore") as f:
            for line in f:
                m = re.match(r"\\FontName\s+(.+?)\s*$", line.strip())
                if m and m.group(1) not in res:
                    res.append(m.group(1))
    except OSError:
        pass
    return res


def settings_default_font(project_dir):
    try:
        with open(os.path.join(project_dir, "Settings.xml"), encoding="utf-8", errors="ignore") as f:
            m = re.search(r"<DefaultFont>(.*?)</DefaultFont>", f.read())
            return m.group(1).strip() if m else None
    except OSError:
        return None


def project_default_font(project_dir):
    """The project's font as PTXprint reads it (ptsettings.read_ldml): Settings.xml's DefaultFont,
    replaced by the LDML's sil:font when the LDML has one (the last with type="default", else the
    last with no type). None if that gives no name."""
    font = settings_default_font(project_dir)
    doc = project_ldml(project_dir)[0]
    if doc is not None:
        fonts = doc.findall(f".//special/{LDML_SIL}external-resources/{LDML_SIL}font")
        for t in (None, "default"):
            for f in fonts:
                if f.get("type") == t:
                    font = f.get("name", "")
    return (font or "").strip() or None


def locked_font(cfgdir):
    """The regular font set in a saved configuration's lock files (ptxprint_override.cfg, then the
    project's ptxprint_project.cfg, which PTXprint loads last), or None. PTXprint reads lock files
    only after the configuration's own ptxprint.cfg, so a configuration without one has no lock."""
    if not os.path.isfile(os.path.join(cfgdir, "ptxprint.cfg")):
        return None
    font = None
    for p in (os.path.join(cfgdir, "ptxprint_override.cfg"), os.path.join(cfgdir, "..", "ptxprint_project.cfg")):
        if not os.path.isfile(p):
            continue
        cp = configparser.ConfigParser(interpolation=None, strict=False)
        cp.optionxform = str
        try:
            cp.read(p, encoding="utf-8-sig")
        except configparser.Error:
            continue
        for sec in cp.sections():
            for opt in cp.options(sec):
                if sec == "document" and opt.strip("*") == "fontregular":
                    name = (cp.get(sec, opt) or "").split("|")[0].strip()
                    if name:
                        font = name
    return font


def paper_name(pagesize):
    if not pagesize:
        return None
    m = re.search(r"\(([^)]+)\)", pagesize)
    label = m.group(1) if m else pagesize
    for k, (v, _) in PAPER_SIZES.items():
        if v == pagesize or k.lower() == label.lower():
            return k
    return label


def saved_book_list(cp):
    """A configuration's saved book list as read_book_list reads it (it may hold passages, "RUT 2-3; MRK 3");
    an older or hand-edited one that PTXprint can't read falls back to its words as book codes."""
    text = (cfg_get(cp, "project", "booklist", "") or "").strip()
    try:
        return read_book_list(text)
    except BridgeError:
        return {"text": text, "books": text.split(), "passages": [], "summary": text}


def config_summary(cp):
    def num(v):
        try:
            return float(v) if "." in str(v) else int(v)
        except (TypeError, ValueError):
            return None
    fam = (cfg_get(cp, "document", "fontregular", "") or "").split("|")[0] or None
    book = cfg_get(cp, "project", "book")
    if cfg_get(cp, "project", "bookscope") == "single" and book:
        books = [book]
    else:
        books = saved_book_list(cp)["books"] or ([book] if book else [])
    return {
        "paperSize": paper_name(cfg_get(cp, "paper", "pagesize")),
        "columns": 2 if as_bool(cfg_get(cp, "paper", "columns", "False")) else 1,
        "fontFamily": fam,
        "fontSize": num(cfg_get(cp, "paper", "fontfactor")),
        "lineSpacing": num(cfg_get(cp, "paragraph", "linespacing")),
        "marginsMm": num(cfg_get(cp, "paper", "margins")),
        "topMarginMm": num(cfg_get(cp, "paper", "topmargin")),
        "bottomMarginMm": num(cfg_get(cp, "paper", "bottommargin")),
        "footnotes": as_bool(cfg_get(cp, "notes", "includefootnotes", "True")),
        "crossReferences": as_bool(cfg_get(cp, "notes", "includexrefs", "False")),
        "watermark": as_bool(cfg_get(cp, "paper", "ifwatermark", "False")),
        "books": books,
    }


def regular_font(cp):
    return (cfg_get(cp, "document", "fontregular", "") or "").split("|")[0].strip()


def config_fonts(cp):
    res = []
    for k in FONT_KEYS:
        v = cfg_get(cp, "document", k)
        if v:
            name = v.split("|")[0].strip()
            if name and name not in res:
                res.append(name)
    return res


def set_cfg_values(path, values):
    """Line-based edit of an INI file: {(section, key): value}. Keeps everything else as is."""
    try:
        with open(path, encoding="utf-8", newline="") as f:
            text = f.read()
    except FileNotFoundError:
        text = ""
    nl = "\r\n" if "\r\n" in text else "\n"
    lines = text.splitlines()
    pending = dict(values)
    out, section, skipping = [], None, False

    def put(k, v):
        # a value's further lines are indented, as configparser (and so PTXprint) writes them
        first, *more = str(v).split("\n")
        out.append(f"{k} = {first}")
        out.extend("\t" + line for line in more)

    def flush_section(sec):
        for (s, k), v in list(pending.items()):
            if s == sec:
                put(k, v)
                del pending[(s, k)]

    for line in lines:
        if skipping and line[:1] in (" ", "\t"):
            continue        # continuation of a replaced multi-line value (a blank one is "\t")
        skipping = False
        m = re.match(r"^\[(.+)\]\s*$", line)
        if m:
            if section is not None:
                while out and not out[-1].strip():
                    out.pop()
                flush_section(section)
                out.append("")
            section = m.group(1)
            out.append(line)
            continue
        km = re.match(r"^([^=\s][^=]*?)\s*=", line)
        if km and (section, km.group(1)) in pending:
            put(km.group(1), pending.pop((section, km.group(1))))
            skipping = True
            continue
        out.append(line)
    if section is not None:
        flush_section(section)
    for sec in sorted({s for s, _ in pending}):
        out.append("")
        out.append(f"[{sec}]")
        flush_section(sec)
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(nl.join(out) + nl)


def font_value(old, family, key, styles, graphite):
    """New fontX value for `family`, keeping PTXprint's flags; fakes bold/italic the font lacks.

    Format: family|style|graphite|contextual-space|features. The saved Graphite flag is kept for the
    same family; a different family uses Graphite exactly when it has Graphite tables.
    """
    bits = (old or "").split("|")
    has_ctxt = len(bits) > 3 and bits[3] in ("true", "false")
    ctxt = bits[3] if has_ctxt else "false"
    feats = [b for b in bits[(4 if has_ctxt else 3):] if b and not b.startswith(("embolden=", "slant="))]
    same = bits[0].strip().lower() == family.strip().lower()
    gr = bits[2] if same and len(bits) > 2 and bits[2] in ("true", "false") else ("true" if graphite else "false")
    want_bold = key in ("fontbold", "fontbolditalic")
    want_italic = key in ("fontitalic", "fontbolditalic")
    style = ""
    fake = []
    if want_bold and want_italic:
        if "bold italic" in styles:
            style = "Bold Italic"
        elif "bold" in styles:
            style, fake = "Bold", ["slant=0.15"]
        else:
            fake = ["embolden=2", "slant=0.15"]
    elif want_bold:
        if "bold" in styles:
            style = "Bold"
        else:
            fake = ["embolden=2"]
    elif want_italic:
        if "italic" in styles:
            style = "Italic"
        else:
            fake = ["slant=0.15"]
    return "|".join([family, style, gr, ctxt] + feats + fake)


def build_overrides(cp, ov, fams):
    """Map contract overrides to PTXprint config keys (see python/lib/ptxprint/modelmap.py)."""
    vals, applied = {}, {}
    if not ov:
        return vals, applied
    ps = ov.get("paperSize")
    if ps is not None:
        if ps not in PAPER_SIZES:
            raise BridgeError(f"Unknown paper size {ps!r}. Choose one of: {', '.join(PAPER_SIZES)}.")
        for k in ("pagesize", "height", "width"):       # all three are the same field in PTXprint
            vals[("paper", k)] = PAPER_SIZES[ps][0]
        applied["paperSize"] = ps
    if ov.get("columns") is not None:
        c = int(ov["columns"])
        if c not in (1, 2):
            raise BridgeError("Columns must be 1 or 2.")
        vals[("paper", "columns")] = "True" if c == 2 else "False"
        applied["columns"] = c
    fam = ov.get("fontFamily")
    if fam:
        if not fams:
            raise BridgeError(FONTS_UNREADABLE)
        if not font_installed(fams, fam):
            raise BridgeError(f"The font \u201c{fam}\u201d is not installed on this computer. Choose another font.")
        real = next(k for k in fams if k.lower() == fam.strip().lower())
        styles = family_styles(fams, real)
        graphite = has_graphite(real)
        for k in FONT_KEYS:
            vals[("document", k)] = font_value(cfg_get(cp, "document", k), real, k, styles, graphite)
        applied["fontFamily"] = real
    # "Margins" is all four sides: PTXprint keeps the side margins and the top and bottom apart
    for key, opts, lo, hi, label in (("fontSize", [("paper", "fontfactor")], 6, 40, "Font size"),
                                     ("lineSpacing", [("paragraph", "linespacing")], 6, 60, "Line spacing"),
                                     ("marginsMm", [("paper", "margins"), ("paper", "topmargin"),
                                                    ("paper", "bottommargin")], 0, 60, "Margins")):
        v = ov.get(key)
        if v is not None:
            try:
                f = float(v)
            except (TypeError, ValueError):
                raise BridgeError(f"{label} must be a number.")
            if not lo <= f <= hi:
                raise BridgeError(f"{label} must be between {lo} and {hi}.")
            for opt in opts:
                vals[opt] = ("%g" % f)
            applied[key] = f
    for key, sec, opt in (("footnotes", "notes", "includefootnotes"),
                          ("crossReferences", "notes", "includexrefs")):
        if ov.get(key) is not None:
            vals[(sec, opt)] = "True" if ov[key] else "False"
            applied[key] = bool(ov[key])
    if ov.get("watermark") is not None:
        on = bool(ov["watermark"])
        vals[("paper", "ifwatermark")] = "True" if on else "False"
        if on:
            size = ps or paper_name(cfg_get(cp, "paper", "pagesize")) or "A5"
            wm = PAPER_SIZES.get(size, (None, "A5-Draft.pdf"))[1]
            vals[("paper", "watermarkpdf")] = "${pdfassets}/watermarks/" + wm
        applied["watermark"] = on
    return vals, applied


# Config keys each override sets, and how to name it to a user
OVERRIDE_KEYS = {
    "paperSize": ("the paper size", [("paper", "pagesize"), ("paper", "height"), ("paper", "width")]),
    "columns": ("the number of columns", [("paper", "columns")]),
    "fontFamily": ("the font", [("document", k) for k in FONT_KEYS]),
    "fontSize": ("the font size", [("paper", "fontfactor")]),
    "lineSpacing": ("the line spacing", [("paragraph", "linespacing")]),
    "marginsMm": ("the margins", [("paper", "margins"), ("paper", "topmargin"), ("paper", "bottommargin")]),
    "footnotes": ("footnotes", [("notes", "includefootnotes")]),
    "crossReferences": ("cross-references", [("notes", "includexrefs")]),
    "watermark": ("the draft watermark", [("paper", "ifwatermark")]),
}


def locked_keys(cfgdir):
    """(section, key) pairs PTXprint takes from its lock files, which win over ptxprint.cfg."""
    res = set()
    for p in (os.path.join(cfgdir, "ptxprint_override.cfg"), os.path.join(cfgdir, "..", "ptxprint_project.cfg")):
        if not os.path.isfile(p):
            continue
        cp = configparser.ConfigParser(interpolation=None, strict=False)
        try:
            cp.read(p, encoding="utf-8-sig")
        except configparser.Error:
            continue
        for sec in cp.sections():
            res.update((sec, opt.strip("*")) for opt in cp.options(sec))
    return res


def check_locked(applied, locked):
    """Removes overrides the project's lock files overrule; returns plain-English warnings for them."""
    warnings = []
    for key in list(applied):
        label, keys = OVERRIDE_KEYS[key]
        hit = [k for k in keys if k in locked]
        if not hit:
            continue
        if key == "marginsMm" and len(hit) < len(keys):
            warnings.append({"level": "warn", "message": f"This project's PTXprint settings lock some of the "
                             f"margins, so your change to {label} was only partly used."})
        else:
            warnings.append({"level": "warn", "message": f"This project's PTXprint settings lock {label}, "
                             f"so your change to it was not used."})
        del applied[key]
    return warnings


# ---------------------------------------------------------------- any PTXprint setting

# Keys a request may not set: who/what the configuration is, its password, and files PTXprint
# chooses through its own dialogs (view.py ViewModel._attributes)
NOT_SETTABLE = {"config/name", "config/pwd", "config/version", "config/gitversion", "project/id"}
MAX_SETTING_LEN = 2000
# Text areas (copyright, colophon): the only settings with line breaks, and longer
MAX_TEXT_AREA_LEN = 10000
# The settings the dialog offers, with their labels and checks (written by scripts/extract-views.py)
VIEW_SETTINGS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "view_settings.json")
COLOUR_RE = re.compile(r"^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$")


def view_settings():
    with open(VIEW_SETTINGS, encoding="utf-8") as f:
        return json.load(f)


def view_labels():
    return view_settings()["settings"]


def setting_keys():
    """{cfg key: (PTXprint control, [every cfg key saved from that control], label)} for the keys a
    request may set: only those the dialog offers."""
    from ptxprint.modelmap import ModelMap
    from ptxprint.texpert import texpertOptions, widgetName
    from ptxprint.view import ViewModel
    vs = view_settings()
    labels = vs["settings"]
    checks = vs.get("checks", {})
    by_widget = {}
    for k, v in ModelMap.items():
        if v.widget and not k.endswith("_") and not v.widget.startswith("_"):
            by_widget.setdefault(v.widget, []).append(k)
    # TeXpert settings are not in the ModelMap: texpert.py saves each as [texpert] <ident>
    for opt in texpertOptions.values():
        by_widget.setdefault(widgetName(opt), []).append(f"texpert/{opt.ident}")
    attributes = {k.lower() for k in ViewModel._attributes}
    res = {}
    for w, ks in by_widget.items():
        for k in ks:
            # A file PTXprint picks with its own dialog: only as a checked path (kind "path")
            is_path = (checks.get(k) or {}).get("kind") == "path" and k.lower() in ptx_paths.PATH_KEYS
            if k not in labels or k in NOT_SETTABLE or w.startswith(("bl_", "+")):
                continue
            if not is_path and (k.lower() in attributes or w.startswith("btn_")):
                continue
            res[k] = (w, [k] if is_path else ks, labels[k])
    return res


def check_value(v, label, check):
    """A setting's value checked against what its control takes (view_settings.json "checks"), in the
    form PTXprint stores; else a plain-English refusal naming the setting by its label."""
    kind = (check or {}).get("kind")
    if kind == "multiline":
        v = v.replace("\r\n", "\n").replace("\r", "\n")
        if len(v) > MAX_TEXT_AREA_LEN:
            raise BridgeError(f"“{label}” is too long: at most {MAX_TEXT_AREA_LEN} characters.")
        return v
    if len(v) > MAX_SETTING_LEN or "\n" in v or "\r" in v:
        raise BridgeError(f"The value for “{label}” could not be used.")
    if kind == "colour":
        m = COLOUR_RE.match(v.strip())
        if not m or any(int(c) > 255 for c in m.groups()):
            raise BridgeError(f"“{label}” must be a color such as rgb(28,113,216).")
        return "rgb({},{},{})".format(*(int(c) for c in m.groups()))
    if kind in ("check", "switch"):
        if v.strip().lower() not in ("true", "false"):
            raise BridgeError(f"“{label}” must be True or False.")
        return v.strip()
    if kind == "choice" and v not in check["values"]:
        raise BridgeError(f"“{label}” can't be “{v[:40]}”: it isn't one of its choices.")
    if kind == "number":
        lo, hi = check.get("min"), check.get("max")
        try:
            f = float(v)
        except ValueError:
            f = None
        if f is None or f != f or (lo is not None and f < lo) or (hi is not None and f > hi):
            raise BridgeError(f"“{label}” must be a number from {lo:g} to {hi:g}." if lo is not None and hi is not None
                              else f"“{label}” must be a number.")
    return v


def build_settings(settings, pdir=None, config="Default", wd=None):
    """Validates a request's `settings` ({"paper/pagesize": "210mm, 297mm (A4)", ...}: values as
    ptxprint.cfg stores them) into {(section, key): value}, setting every key PTXprint saves from the
    same control (e.g. paper/pagesize, height and width). A path (kind "path") is checked against the
    project `pdir` as checkPath checks it, and stored as PTXprint stores it."""
    if not settings:
        return {}
    if not isinstance(settings, dict):
        raise BridgeError("The settings could not be read.")
    known = setting_keys()
    checks = view_settings().get("checks", {})
    vals = {}
    for k, v in settings.items():
        if not isinstance(k, str) or k not in known:
            raise BridgeError("One of the settings sent can't be changed here.",
                              f"not a setting the dialog offers: {k!r}")
        widget, keys, label = known[k]
        if isinstance(v, bool):
            v = "True" if v else "False"
        if isinstance(v, (int, float)):
            v = "%g" % v
        if not isinstance(v, str):
            raise BridgeError(f"The value for “{label}” could not be used.")
        if (checks.get(k) or {}).get("kind") == "path":
            vals[tuple(k.split("/", 1))] = stored_setting_path(v, label, checks[k], pdir, config, wd,
                                                                  "" if k == "document/diffpdf" else "None")
            continue
        v = check_value(v, label, checks.get(k))
        if widget.startswith("s_"):
            try:
                float(v)
            except ValueError:
                raise BridgeError(f"“{label}” must be a number.")
        for kk in keys:
            sec, opt = kk.split("/", 1)
            vals[(sec, opt)] = v
    return vals


# ---------------------------------------------------------------- files a configuration points at

PATH_KINDS = {"pdf": (".pdf",), "pdfs": (".pdf",), "folder": None, "xrf": (".xrf", ".xre", ".xml"), "sfm": (".sfm",)}
DRIVE_REMOTE = 4


def real_lib(pdir, config):
    return ptx_paths.varlib(os.path.abspath(pdir), config or "Default", headless.PTX_LIB)


def is_network_drive(path):
    try:
        import ctypes
        return ctypes.windll.kernel32.GetDriveTypeW(os.path.splitdrive(path)[0] + "\\") == DRIVE_REMOTE
    except (AttributeError, OSError):
        return False


def check_path(text, kind, wd=None):
    """A typed path to a file or folder a configuration uses, checked for `kind` (pdf, pdfs, folder, xrf,
    sfm): a full local path that exists, of the right type, with no link on the way, outside the work
    folder, that XeTeX can read. Returns the absolute path; raises BridgeError in plain English."""
    folder = kind == "folder"
    if kind not in PATH_KINDS:
        raise BridgeError("That kind of file can't be chosen here.")
    t = unquote_target(text if isinstance(text, str) else "").replace("/", "\\")
    if not t:
        raise BridgeError("Type the path of a folder." if folder else "Type the path of a file.")
    if len(t) > MAX_TARGET_LEN:
        raise BridgeError("That path is too long.")
    if t.startswith(("\\\\?\\", "\\\\.\\", "\\??\\")):
        raise BridgeError("That is a special Windows path. Type an ordinary path, such as C:\\Users\\…")
    if t.startswith("\\\\") or is_network_drive(t):
        raise BridgeError("PTXprint can't use a file on a network drive. Copy it to this computer, then type "
                          "where you put it.")
    if any(c in '<>"|?*' or ord(c) < 32 for c in t):
        raise BridgeError('A file or folder name can\'t have any of these characters: < > " | ? *')
    if not re.match(r"^[A-Za-z]:\\", t):
        raise BridgeError("Type the full path, starting with a drive (such as C:\\).")
    if ":" in t[2:]:
        raise BridgeError("A file or folder name can't have a colon (:) in it.")
    t = os.path.normpath(t)
    if not headless.ansi_encodable(t):
        bad = next((c for c in t if not headless.ansi_encodable(c)), "")
        raise BridgeError(f"The typesetter (XeTeX) can't read a path with “{bad}” in it. Copy the file to a "
                          f"folder whose path has none of those characters, then type that path.")
    p = os.path.splitdrive(t)[0] + "\\"
    assets = ptx_paths.pdfassets_dir(headless.PTX_LIB)
    real_assets = os.path.realpath(assets)
    bundled = path_inside(assets, t) or path_inside(real_assets, t)      # PTXprint's own PDFs
    for part in [] if bundled else t[3:].split("\\"):
        p = os.path.join(p, part)
        if is_link(p):
            raise BridgeError("That path goes through a link to another folder (a junction or symbolic link). "
                              "Type the path of the folder it links to.")
    if folder:
        if not os.path.isdir(t):
            raise BridgeError("That is a file, not a folder." if os.path.isfile(t) else f"That folder doesn't exist: {t}")
    else:
        if os.path.isdir(t):
            raise BridgeError("That is a folder. Type the path of a file in it.")
        if not os.path.isfile(t):
            raise BridgeError(f"There is no file at that path: {t}")
        exts = PATH_KINDS[kind]
        if not t.lower().endswith(exts):
            raise BridgeError("That is not a PDF file." if exts == (".pdf",)
                              else f"That file must end in {' or '.join(exts)}.")
    if wd and path_inside(os.path.realpath(wd), os.path.realpath(t)):
        raise BridgeError("That is in PTXprint's work folder, which PTXprint clears out. Choose a file somewhere else.")
    if not path_inside(assets, t) and path_inside(real_assets, t):
        t = os.path.join(assets, os.path.relpath(t, real_assets))       # stored as ${pdfassets}/…
    return t


def stored_setting_path(v, label, check, pdir, config, wd, empty="None"):
    """A path setting's value (stored form or typed path; a list one per line for "pdfs"), checked and
    stored as PTXprint stores it for the project. Empty clears it ("None", as PTXprint reads it)."""
    kind = (check or {}).get("pathKind") or "pdf"
    if not v.strip() or v.strip() == "None":
        return empty
    if not pdir:
        raise BridgeError(f"“{label}” could not be checked.")
    lib = real_lib(pdir, config)
    items = [x for x in v.replace("\r", "\n").split("\n") if x.strip()]
    if len(items) > 1 and kind != "pdfs":
        raise BridgeError(f"The value for “{label}” could not be used.")
    if len(items) > 50:
        raise BridgeError(f"“{label}” can have at most 50 files; it has {len(items)}.")
    out = []
    for item in items:
        item = item.strip()
        p = ptx_paths.expand(item, lib) if item.startswith("${") else item
        try:
            p = check_path(p or "", "pdf" if kind == "pdfs" else kind, wd)
        except BridgeError as e:
            raise BridgeError(f"“{label}”: {e}")
        out.append(ptx_paths.stored_form(p, lib))
    return "\n".join(out)


def bring_path_targets(dest, pdir, config, cfgpath):
    """Makes every file the run copy's configuration points at readable there: a file or folder in the
    project is copied into the run copy at the same place (the copy leaves out PDFs, Modules…); one
    elsewhere is stored as its absolute path."""
    cp = read_cfg(cfgpath)
    real = real_lib(pdir, config)
    fixes = {}
    for sec in cp.sections():
        for opt in cp.options(sec):
            key = f"{sec}/{opt}".lower()
            if key not in ptx_paths.PATH_KEYS:
                continue
            raw = cp.get(sec, opt)
            new = []
            for v in ptx_paths.values_of(key, raw):
                p = ptx_paths.expand(v, real)
                if not p or not os.path.exists(p):
                    new.append(v)
                    continue
                if path_inside(os.path.abspath(pdir), p):
                    target = os.path.join(dest, os.path.relpath(p, os.path.abspath(pdir)))
                    try:
                        if not os.path.exists(target):
                            os.makedirs(os.path.dirname(target), exist_ok=True)
                            (shutil.copytree if os.path.isdir(p) else shutil.copy2)(p, target)
                    except (OSError, shutil.Error):
                        pass        # PTXprint then says the file could not be found
                    new.append(v)
                else:
                    new.append(p.replace("\\", "/"))
            if new != ptx_paths.values_of(key, raw):
                fixes[(sec, opt)] = "\n".join(new)
    if fixes:
        set_cfg_values(cfgpath, fixes)


def drop_locked_settings(vals, locked):
    """Removes settings the project's lock files overrule; a plain-English warning if any were."""
    hit = [k for k in vals if k in locked]
    for k in hit:
        del vals[k]
    if not hit:
        return []
    return [{"level": "warn", "message": "This project's PTXprint settings lock some of the settings you changed, "
                                         "so those changes were not used."}]


def lock_values(cfgdir):
    """{"section/key": value} PTXprint takes from the lock files (ptxprint_override.cfg, then the
    project's ptxprint_project.cfg), which win over ptxprint.cfg. Only for a saved configuration."""
    res = {}
    if not os.path.isfile(os.path.join(cfgdir, "ptxprint.cfg")):
        return res
    for p in (os.path.join(cfgdir, "ptxprint_override.cfg"), os.path.join(cfgdir, "..", "ptxprint_project.cfg")):
        if not os.path.isfile(p):
            continue
        cp = configparser.ConfigParser(interpolation=None, strict=False)
        cp.optionxform = str
        try:
            cp.read(p, encoding="utf-8-sig")
        except configparser.Error:
            continue
        for sec in cp.sections():
            for opt in cp.options(sec):
                res[f"{sec}/{opt.strip('*')}"] = cp.get(sec, opt)
    return res


def config_values(cp, cfgdir):
    """Every setting the configuration (and its lock files) sets, as ptxprint.cfg stores it; never
    its password."""
    vals = {}
    for sec in cp.sections():
        for opt in cp.options(sec):
            vals[f"{sec}/{opt}"] = cp.get(sec, opt)
    vals.update(lock_values(cfgdir))
    return {k: v for k, v in vals.items() if k != "config/pwd" and "password" not in k.lower()}


def describe_applied(applied):
    """Plain-English list of the changes used, e.g. 'paper size A4, two columns, font Nirmala UI'."""
    def pts(v):
        return f"{v:g} pt"
    parts = []
    for key, v in applied.items():
        if key == "paperSize":
            parts.append(f"paper size {'5.5 × 8.5 in' if v == '5.5x8.5in' else 'US Letter' if v == 'Letter' else v}")
        elif key == "columns":
            parts.append("two columns" if v == 2 else "one column")
        elif key == "fontFamily":
            parts.append(f"font {v}")
        elif key == "fontSize":
            parts.append(f"font size {pts(v)}")
        elif key == "lineSpacing":
            parts.append(f"line spacing {pts(v)}")
        elif key == "marginsMm":
            parts.append(f"margins {v:g} mm")
        elif key == "footnotes":
            parts.append("footnotes shown" if v else "footnotes hidden")
        elif key == "crossReferences":
            parts.append("cross-references shown" if v else "cross-references hidden")
        elif key == "watermark":
            parts.append("draft watermark on" if v else "draft watermark off")
        elif key == "settings":
            parts.append(f"{len(v)} PTXprint setting{'s' if len(v) != 1 else ''}")
        elif key == "extras":
            parts.append("your other changes")
    return ", ".join(parts)


def checked_extras(value, pdir, config):
    """A request's `extras` checked by their appliers (extras.py); BridgeError in plain English."""
    try:
        return extras.check_extras(value, {"projectDir": pdir, "config": config})
    except extras.ExtrasError as e:
        raise BridgeError(str(e))


def apply_command(tmp):
    cmd = [sys.executable, "-I", "-X", "utf8", os.path.join(headless.BRIDGE_DIR, "ptx_apply.py")]
    if headless.PTX_DIR != headless.DEFAULT_PTX_DIR:
        cmd += ["--ptx-dir", headless.PTX_DIR]
    return cmd


def child_result(output):
    """The last JSON object a child printed, or None."""
    for line in reversed(output.splitlines()):
        if line.startswith("{"):
            try:
                res = json.loads(line)
                return res if isinstance(res, dict) else None
            except ValueError:
                continue
    return None


def run_apply(state, tmp, request, failed):
    """ptx_apply.py on a run copy (typeset with extras). Raises BridgeError(`failed`) if it fails."""
    os.makedirs(tmp, exist_ok=True)
    request = dict(request, macros=headless.MACROS_DIR, areas=AREA_MODULES)
    try:
        output = run_save_child(apply_command(tmp), tmp, child_env(state, tmp),
                                (json.dumps(request) + "\n").encode("utf-8"), SAVE_TIMEOUT)
    except subprocess.TimeoutExpired:
        raise BridgeError(f"{failed} It took too long.")
    output = output.decode("utf-8", errors="replace")
    res = child_result(output)
    if not res or not res.get("ok"):
        raise BridgeError(f"{failed} {(res or {}).get('error') or ''}".strip(), (res or {}).get("log") or tail(output))
    return res


def replace_style_fonts(sty_path, fams, family):
    """Points the styles in the copied ptxprint.sty that use a font that isn't installed at `family`.
    Returns the fonts replaced."""
    try:
        with open(sty_path, "rb") as f:
            text = f.read().decode("utf-8", errors="surrogateescape")
    except OSError:
        return []
    replaced = []

    def sub(m):
        name = m.group(2).strip()
        if font_installed(fams, name):
            return m.group(0)
        if name not in replaced:
            replaced.append(name)
        return m.group(1) + family

    new = re.sub(r"^([ \t]*\\FontName[ \t]+)([^\r\n]*\S)", sub, text, flags=re.M)
    if replaced:
        with open(sty_path, "wb") as f:
            f.write(new.encode("utf-8", errors="surrogateescape"))
    return replaced


# ---------------------------------------------------------------- commands

def cmd_list_fonts(req):
    wd = resolve_workdir(req)
    state = state_dirs(wd)
    prepare_engine()
    pdir = None
    try:
        pdir, _ = resolve_project(req)
    except BridgeError:
        pass
    fams = list_installed_fonts(state, pdir)
    return {"fonts": sorted(fams, key=lambda s: s.lower())}


def cmd_list_configs(req):
    pdir, prj = resolve_project(req)
    wd = resolve_workdir(req)
    state = state_dirs(wd)
    prepare_engine()
    progress("prepare", "Checking installed fonts")
    try:
        fams = list_installed_fonts(state, pdir)
    except BridgeError as e:    # can't tell which fonts are missing; the font list and typesetting say why
        return {"project": prj, "fontsUnreadable": True, "fontsError": str(e), "log": e.log,
                "configs": list_configs(pdir, None), "chapters": book_chapters(pdir)}
    return {"project": prj, "configs": list_configs(pdir, fams), "chapters": book_chapters(pdir)}


def canon_books():
    """Every book PTXprint knows, in Paratext's canon order (its book numbers)."""
    from ptxprint.utils import booknumbers, chaps
    return sorted((b for b in chaps if b in booknumbers), key=lambda b: booknumbers[b])


def book_chapters(pdir):
    """{BOOK: chapters} for every book the project has a file for, in canon order, from PTXprint's own
    table (the limits of its From/To chapter boxes): 0 for FRT, 999 for books it doesn't count."""
    from ptxprint.utils import chaps
    have = book_files(pdir)
    return {b: int(chaps[b]) for b in canon_books() if b in have}


def list_configs(pdir, fams):
    def missing(fonts):
        return [] if fams is None else [f for f in fonts if not font_installed(fams, f)]
    base = os.path.join(pdir, "shared", "ptxprint")
    configs = []
    names = []
    if os.path.isdir(base):
        names = sorted((d for d in os.listdir(base) if not DELETE_TMP_RE.search(d)
                        and os.path.isfile(os.path.join(base, d, "ptxprint.cfg"))), key=str.lower)
    default_font = project_default_font(pdir)
    if "Default" not in names:
        f = default_font
        configs.append({"name": "Default", "fonts": [f] if f else [],
                        "missingFonts": missing([f] if f else []),
                        "styleFonts": [], "missingStyleFonts": [], "saved": False,
                        "noFont": not f, "settings": {"fontFamily": f} if f else {},
                        "values": {}, "locked": [], "hasPassword": False})
    for n in names:
        cp = read_cfg(os.path.join(base, n, "ptxprint.cfg"))
        fonts = config_fonts(cp)
        # A locked font wins over the saved one; with neither, typeset uses the project's font
        regular = locked_font(os.path.join(base, n)) or regular_font(cp) or default_font
        if regular:
            fonts = [regular] + [f for f in fonts if f != regular]
        sfonts = sty_fonts(os.path.join(base, n, "ptxprint.sty"))
        configs.append({
            "name": n, "fonts": fonts,
            "missingFonts": missing(fonts),
            "styleFonts": sfonts,
            "missingStyleFonts": missing(sfonts),
            "saved": True,
            "noFont": not regular,
            "diglot": as_bool(cfg_get(cp, "document", "ifdiglot", "False")),
            # The font PTXprint will use (locked, saved or the project's), for "Keep saved setting (…)"
            "settings": dict(config_summary(cp), fontFamily=regular or None),
            # Every setting as ptxprint.cfg stores it (lock files win); the dialog shows PTXprint's
            # defaults for the rest
            "values": config_values(cp, os.path.join(base, n)),
            "locked": sorted(f"{s}/{o}" for s, o in locked_keys(os.path.join(base, n))),
            # Locked with PTXprint's password: only whether there is one, never what it is
            "hasPassword": bool(cfg_get(cp, "config", "pwd", "")),
        })
    configs.sort(key=lambda c: (c["name"] != "Default", c["name"].lower()))
    return configs


def book_files(pdir):
    """{BOOK: filename} using the project's Settings.xml naming (PrePart + BookNameForm + PostPart)."""
    with open(os.path.join(pdir, "Settings.xml"), encoding="utf-8", errors="ignore") as f:
        s = f.read()
    m = re.search(r"<Naming\s+([^>]*)/?>", s)
    attrs = dict(re.findall(r'(\w+)="([^"]*)"', m.group(1))) if m else {}
    pre, post = attrs.get("PrePart", ""), attrs.get("PostPart", "")
    res = {}
    for fn in os.listdir(pdir):
        if not os.path.isfile(os.path.join(pdir, fn)):
            continue
        if not (fn.lower().startswith(pre.lower()) and fn.lower().endswith(post.lower())):
            continue
        core = fn[len(pre):len(fn) - len(post)] if post else fn[len(pre):]
        mm = re.search(r"([0-9A-Z]{3})$", core.upper())
        if mm and len(core) >= 3:
            res.setdefault(mm.group(1), fn)
    return res


def copy_project(pdir, prj, dest_root, books, config):
    """Copies only what PTXprint needs. Returns the copy's path. Never writes into pdir."""
    dest = os.path.join(dest_root, prj)
    os.makedirs(dest)
    parent = os.path.dirname(pdir)
    for fn in ("usfm.sty", "usfm_sb.sty", "custom.sty"):      # Paratext's shared stylesheets
        if os.path.isfile(os.path.join(parent, fn)):
            shutil.copy2(os.path.join(parent, fn), os.path.join(dest_root, fn))
    for fn in os.listdir(pdir):
        p = os.path.join(pdir, fn)
        if os.path.isfile(p) and any(r.match(fn) for r in ROOT_FILE_PATTERNS):
            shutil.copy2(p, os.path.join(dest, fn))
    names = book_files(pdir)
    missing = [b for b in books if b not in names]
    if missing:
        raise BridgeError(f"The project has no file for {', '.join(missing)}.")
    for b in books:
        shutil.copy2(os.path.join(pdir, names[b]), os.path.join(dest, names[b]))
    shared = os.path.join(pdir, "shared", "ptxprint")
    if os.path.isdir(shared):
        shutil.copytree(shared, os.path.join(dest, "shared", "ptxprint"),
                        ignore=lambda d, ns: [n for n in ns if SKIP_IN_SHARED.search(n)])
    sfonts = os.path.join(pdir, "shared", "fonts")
    if os.path.isdir(sfonts):
        shutil.copytree(sfonts, os.path.join(dest, "shared", "fonts"))
    cfgdir = os.path.join(dest, "shared", "ptxprint", config)
    os.makedirs(cfgdir, exist_ok=True)
    cp = read_cfg(os.path.join(cfgdir, "ptxprint.cfg"))
    if as_bool(cfg_get(cp, "document", "ifinclfigs", "False")):
        bring_figures(pdir, dest)
    return dest


def bring_figures(pdir, dest):
    """Copies the project's picture folders into the run copy (once)."""
    for d in ("figures", "local/figures"):
        src = os.path.join(pdir, *d.split("/"))
        target = os.path.join(dest, *d.split("/"))
        if os.path.isdir(src) and not os.path.exists(target):
            shutil.copytree(src, target)


def figures_on(cfgdir):
    """Whether the configuration (and its lock files) turn Include pictures on."""
    v = lock_values(cfgdir).get("document/ifinclfigs")
    if v is None:
        v = cfg_get(read_cfg(os.path.join(cfgdir, "ptxprint.cfg")), "document", "ifinclfigs", "False")
    return as_bool(v)


def child_env(state, tmp=None):
    keep = ("SystemRoot", "SYSTEMROOT", "WINDIR", "USERPROFILE", "PATH", "COMSPEC",
            "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "OS", "USERNAME")
    env = {k: v for k, v in os.environ.items() if k.upper() in {x.upper() for x in keep}}
    # PTXprint finds the system fonts via %WINDIR%, which a bare environment may lack
    if not any(k.upper() == "WINDIR" for k in env):
        env["WINDIR"] = os.getenv("SystemRoot") or r"C:\Windows"
    # PTXprint's per-user files go to the work dir, not %APPDATA%\SIL\ptxprint
    env["LOCALAPPDATA"] = state["localappdata"]
    env["APPDATA"] = state["appdata"]
    env["WIN_PD_OVERRIDE_LOCAL_APPDATA"] = state["localappdata"]
    env["WIN_PD_OVERRIDE_APPDATA"] = state["appdata"]
    env["XDG_CACHE_HOME"] = state["cache"]          # fontconfig's cache
    env["XDG_CONFIG_HOME"] = state["appdata"]
    env["XDG_DATA_HOME"] = state["localappdata"]
    env["HOME"] = state["root"]
    # The work folder's path is always one XeTeX can read; the user's own TEMP may not be
    env["TEMP"] = env["TMP"] = tmp or state["tmp"]
    env["PYTHONIOENCODING"] = "utf-8"
    return env


def tail(text, n=40):
    return "\n".join(text.splitlines()[-n:])


def page_count(pdf_path, texlog):
    try:
        with open(pdf_path, "rb") as f:
            data = f.read()
        n = len(re.findall(rb"/Type\s*/Page(?![a-zA-Z])", data))
        if n:
            return n
    except OSError:
        pass
    m = re.findall(r"Output written on .*?\((\d+) pages?", texlog)
    return int(m[-1]) if m else None


def clean_old_runs(wd, keep_also=None):
    runs = sorted(d for d in os.listdir(wd) if RUN_RE.match(d) and os.path.isdir(os.path.join(wd, d)))
    for d in runs[:-KEEP_RUNS]:
        if d != keep_also:
            shutil.rmtree(os.path.join(wd, d), ignore_errors=True)


# ---------------------------------------------------------------- chapters, the export folder

def whole_number(v, lo=1, hi=999):
    return isinstance(v, int) and not isinstance(v, bool) and lo <= v <= hi


def book_chapter_count(book):
    """The book's chapters in PTXprint's table, or None where it doesn't count them (0 or 999)."""
    from ptxprint.utils import chaps
    n = int(chaps.get(book, 999))
    return n if 0 < n < 999 else None


def chapter_pair(book, first, last):
    """(first, last) chapters of book, checked: whole numbers, first <= last <= the book's chapters."""
    if not (whole_number(first) and whole_number(last)):
        raise BridgeError("Chapters must be whole numbers from 1 to 999.")
    if first > last:
        raise BridgeError(f"The first chapter ({first}) is after the last chapter ({last}).")
    n = book_chapter_count(book)
    if n and last > n:
        raise BridgeError(f"{book} has {n} chapter{'s' if n > 1 else ''}: choose chapters from 1 to {n}.")
    return first, last


def no_chapters_error(book):
    return BridgeError(f"{book} has no chapters to choose from: PTXprint always makes the whole book.")


def parse_chapters(ch, books):
    """A typeset request's `chapters` ({"from": 2, "to": 3}) as (2, 3), or None for whole books (also
    when the range is the whole book). Refused for a book PTXprint counts no chapters in (FRT, INT…)."""
    if ch is None:
        return None
    if len(books) != 1:
        raise BridgeError("A chapter range can only be used when one book is chosen.")
    if not isinstance(ch, dict):
        raise BridgeError("The chapter range could not be read.")
    if book_chapter_count(books[0]) is None:
        raise no_chapters_error(books[0])
    first, last = chapter_pair(books[0], ch.get("from"), ch.get("to"))
    return None if first == 1 and last == book_chapter_count(books[0]) else (first, last)


def chapter_range(chapters):
    first, last = chapters
    return str(first) if first == last else f"{first}-{last}"


def books_label(books, chapters, sep):
    return f"{books[0]} {chapter_range(chapters)}" if chapters else sep.join(books)


MAX_BOOK_LIST = 2000        # characters of a typed list of books and passages


def read_book_list(text):
    """A typed list of books and passages ("RUT 2-3; MRK 1:3-5", "MAT-REV") read by PTXprint's own parser
    (utils.parseBookList, the one its Book list box and `-b` use), with its own error text (kind "input").
    Returns {"text": the list as typed (trimmed), "books": [codes in order, once each], "passages": [{"book",
    "label", "whole", and for part of a book "chapterFrom", "verseFrom", "chapterTo", "verseTo" where given}],
    "summary": PTXprint's own form of each passage, ", " apart}. An empty list gives no books."""
    if not isinstance(text, str):
        raise BridgeError("The books and passages could not be read.", kind="input")
    text = text.strip()
    if len(text) > MAX_BOOK_LIST:
        raise BridgeError(f"The list of books and passages is too long: at most {MAX_BOOK_LIST} characters.",
                          kind="input")
    if re.search(r"[\x00-\x1f\x7f]", text):
        raise BridgeError("The list of books and passages can't have line breaks or control characters.",
                          kind="input")
    from ptxprint.utils import parseBookList
    refs, err = parseBookList(text, sep=" ", strict=False)
    if err is not None:
        raise BridgeError(err, kind="input")
    refs.simplify(sort=False)
    books, passages = [], []
    for r in refs:
        book = r.first.book
        label = str(r)
        whole = label == book
        if book not in books:
            books.append(book)
        if not whole and book_chapter_count(book) is None:
            err = no_chapters_error(book)
            err.kind = "input"
            raise err
        p = {"book": book, "label": label, "whole": whole}
        if not whole:
            for key, v in (("chapterFrom", r.first.chapter), ("verseFrom", r.first.verse),
                           ("chapterTo", r.last.chapter), ("verseTo", r.last.verse)):
                if v is not None:
                    p[key] = v
        passages.append(p)
    return {"text": text, "books": books, "passages": passages, "summary": ", ".join(p["label"] for p in passages)}


def cmd_check_range(req):
    """checkRange {text}: whether a typed list of books and passages reads, as PTXprint reads it (no
    project is copied and nothing is typeset). {"books", "passages", "summary"}, or ok:false with
    PTXprint's own message and kind "input"."""
    refs = read_book_list(req.get("text") if req.get("text") is not None else "")
    return {"books": refs["books"], "passages": refs["passages"], "summary": refs["summary"]}


PORTIONS_LABEL_MAX = 48     # longer file name labels give way to "3 books" (or "MRK-portions")


def passage_file_label(p):
    """A passage in a file name: RUT, RUT2, RUT2-3, MRK1.3-5 (chapter.verse; no colon in a file name)."""
    if p["whole"]:
        return p["book"]
    c1, v1, c2, v2 = p.get("chapterFrom"), p.get("verseFrom"), p.get("chapterTo"), p.get("verseTo")
    first = f"{c1}" + (f".{v1}" if v1 is not None else "")
    if c2 == c1 and v1 is None:
        return f"{p['book']}{c1}"
    if c2 == c1:
        last = "" if v2 is None or v2 == v1 else f"-{v2}"
    else:
        last = f"-{c2}" + (f".{v2}" if v2 is not None else "")
    return f"{p['book']}{first}{last}"


DOCUMENTS_ENV = "PTXPRINT_PT10_DOCUMENTS"   # tests only: a folder that stands in for Documents
EXPORTS_DIRNAME = "Paratext exports"
EXPORTS_LABEL = "Documents\\Paratext exports"
FOLDERID_DOCUMENTS = "{FDD39AD0-238F-46AF-ADB4-6C85480369C7}"


def known_documents_folder():
    """The user's Documents folder as Windows' shell knows it (it may be moved, e.g. to OneDrive).
    Reads only: never creates it."""
    import ctypes
    import uuid
    from ctypes import wintypes

    class GUID(ctypes.Structure):
        _fields_ = [("Data1", wintypes.DWORD), ("Data2", wintypes.WORD), ("Data3", wintypes.WORD),
                    ("Data4", ctypes.c_ubyte * 8)]
    guid = GUID.from_buffer_copy(uuid.UUID(FOLDERID_DOCUMENTS).bytes_le)
    shell32, ole32 = ctypes.WinDLL("shell32"), ctypes.WinDLL("ole32")
    shell32.SHGetKnownFolderPath.argtypes = [ctypes.POINTER(GUID), wintypes.DWORD, wintypes.HANDLE,
                                             ctypes.POINTER(ctypes.c_void_p)]
    shell32.SHGetKnownFolderPath.restype = ctypes.c_long
    ole32.CoTaskMemFree.argtypes = [ctypes.c_void_p]
    buf = ctypes.c_void_p()
    try:
        hr = shell32.SHGetKnownFolderPath(ctypes.byref(guid), 0, None, ctypes.byref(buf))
        if hr < 0 or not buf.value:
            raise OSError(f"Windows could not say where the Documents folder is (error {hr & 0xFFFFFFFF:#010x})")
        return ctypes.wstring_at(buf.value)
    finally:
        ole32.CoTaskMemFree(buf)


def documents_dir():
    over = os.environ.get(DOCUMENTS_ENV)
    return os.path.abspath(over) if over else known_documents_folder()


def exports_root():
    return os.path.join(documents_dir(), EXPORTS_DIRNAME)


def is_paratext_project(folder):
    """A folder with Paratext's Settings.xml (root element ScriptureText; unreadable counts too)."""
    path = os.path.join(folder, "Settings.xml")
    if not os.path.isfile(path):
        return False
    try:
        with open(path, "rb") as f:
            return b"<ScriptureText" in f.read(4096)
    except OSError:
        return True


def write_folder_problem(folder, wd=None, pdir=None):
    """Why the bridge must not write a PDF into `folder` (its real path, links resolved), in plain
    English, else None: inside Paratext's projects folder (or the folder holding `pdir`), inside a
    Paratext project, or inside PTXprint's work folder (cleared out by later runs)."""
    real = os.path.realpath(folder)
    roots = [os.path.dirname(default_projects_root())] + ([os.path.dirname(os.path.abspath(pdir))] if pdir else [])
    if any(path_inside(os.path.realpath(r), real) for r in roots):
        return "it is inside the folder where Paratext keeps its projects"
    p = real
    while True:
        if is_paratext_project(p):
            return "it is inside a Paratext project"
        parent = os.path.dirname(p)
        if parent == p:
            break
        p = parent
    if wd and path_inside(os.path.realpath(wd), real):
        return "it is inside PTXprint's work folder, which PTXprint clears out"
    return None


def export_file_name(prj, books, chapters, now, passages=None, quick=False):
    """<project>_<books>_<yyyy-MM-dd>_<HHmm>.pdf. Books: RUT; RUT2-3 or RUT2 for a chapter range; MAT-JHN
    for books next to each other in canon order (any order chosen); else "3 books". `passages` (from
    read_book_list) with part of a book in them: each passage by its book code, "_" apart (RUT2-3_MRK3,
    MRK1.3-5), or "3 books" / "MRK-portions" when that is longer than PORTIONS_LABEL_MAX. A Quick run
    (one unrefined XeTeX pass) ends `_quick` so it is never taken for a final PDF."""
    canon = {b: i for i, b in enumerate(canon_books())}
    books = list(dict.fromkeys(books))
    if passages and any(not p["whole"] for p in passages):
        label = "_".join(dict.fromkeys(passage_file_label(p) for p in passages))
        if len(label) > PORTIONS_LABEL_MAX:
            label = f"{len(books)} books" if len(books) > 1 else f"{books[0]}-portions"
    elif len(books) == 1:
        label = books[0] + (chapter_range(chapters) if chapters else "")
    else:
        pos = sorted((canon[b], b) for b in books if b in canon)
        run = len(pos) == len(books) and all(p == pos[0][0] + i for i, (p, _) in enumerate(pos))
        label = f"{pos[0][1]}-{pos[-1][1]}" if run else f"{len(books)} books"
    return f"{prj}_{label}_{now:%Y-%m-%d}_{now:%H%M}{'_quick' if quick else ''}.pdf"


def copy_through_temp(src, target, tag, replace=False):
    """Copies src to target through a temporary file beside it (`*.<tag>-<hex>.tmp`), removed if
    anything fails. replace=False: os.rename, which on Windows never overwrites (FileExistsError)."""
    tmp = f"{target}.{tag}-{secrets.token_hex(8)}.tmp"
    try:
        with open(src, "rb") as inf, open(tmp, "xb") as outf:
            shutil.copyfileobj(inf, outf)
            outf.flush()
            os.fsync(outf.fileno())
        (os.replace if replace else os.rename)(tmp, target)
    finally:
        remove_quietly(tmp)


def place_export(src, folder, name):
    """Copies src into folder as `name`, never overwriting: name_2.pdf, name_3.pdf, ... Returns the path."""
    stem, ext = os.path.splitext(name)
    for n in range(1, 1000):
        target = os.path.join(folder, name if n == 1 else f"{stem}_{n}{ext}")
        try:
            copy_through_temp(src, target, "ptxexport")
            return target
        except FileExistsError:
            continue
    raise OSError(f"there are already 999 PDFs called {name}")


EXPORT_TMP_RE = re.compile(r"\.ptxexport-[0-9a-f]{16}\.tmp$")


def sweep_export_temps(folder):
    """Removes temporary files (`*.ptxexport-<hex>.tmp`) over 10 minutes old that a stopped run left in
    the export folder. Only that pattern, only ordinary files."""
    try:
        entries = list(os.scandir(folder))
    except OSError:
        return
    for e in entries:
        try:
            if (EXPORT_TMP_RE.search(e.name) and e.is_file(follow_symlinks=False)
                    and time.time() - e.stat(follow_symlinks=False).st_mtime > STALE_TMP_SECS):
                os.remove(e.path)
        except OSError:
            pass


def export_pdf(pdf, prj, books, chapters, wd, pdir=None, passages=None, quick=False):
    """Puts a copy of a finished PDF in Documents\\Paratext exports\\<project>\\. Result fields to add; a
    failure only adds exportError: the run itself still succeeded."""
    res = {}
    try:
        progress("finish", f"Putting a copy in {EXPORTS_LABEL}")
        docs = res["documentsDir"] = documents_dir()
        if not os.path.isdir(docs):
            raise OSError(f"the Documents folder {docs} doesn't exist")
        folder = os.path.join(docs, EXPORTS_DIRNAME, prj)
        why = write_folder_problem(folder, wd, pdir)
        if why:
            raise OSError(f"PTXprint won't write there because {why} ({folder})")
        os.makedirs(folder, exist_ok=True)
        why = write_folder_problem(folder, wd, pdir)      # again: a folder on the way may be a link
        if why:
            raise OSError(f"PTXprint won't write there because {why} ({folder})")
        sweep_export_temps(folder)
        name = export_file_name(prj, books, chapters, datetime.datetime.fromtimestamp(os.path.getmtime(pdf)), passages,
                                quick)
        path = place_export(pdf, folder, name)
        res.update(exportPath=path, exportName=os.path.basename(path), exportDir=folder)
    except Exception as e:
        reason = (e.strerror or str(e)) if isinstance(e, OSError) else f"{type(e).__name__}: {e}"
        res["exportError"] = f"The PDF was made, but it could not be put in {EXPORTS_LABEL}: {reason}."
    return res


def failure_kind(msg, errors, texlog, output):
    """A failed run's kind (FAILURE_KINDS), from what translate() found: a font problem, XeTeX stopping on
    an error in the text PTXprint generated, an engine problem, else PTXprint making no PDF."""
    if path_problem(output) and not errors:
        return "engine"
    if re.search(r"font", msg, re.I):
        return "font"
    if msg.startswith("XeTeX stopped with an error") or re.search(r"^! ", texlog or "", re.M):
        return "usfm"
    return "typesetting"


def cmd_typeset(req):
    t0 = time.time()
    pdir, prj = resolve_project(req)
    wd = resolve_workdir(req)
    state = state_dirs(wd)
    prepare_engine()
    config = req.get("config") or "Default"
    if re.search(r'[\\/:*?"<>|]', config) or config in (".", ".."):
        raise BridgeError(f"{config!r} is not a valid configuration name.", kind="input")
    if config != "Default" and not os.path.isfile(os.path.join(pdir, "shared", "ptxprint", config, "ptxprint.cfg")):
        raise BridgeError(f"The project has no saved PTXprint configuration called \u201c{config}\u201d.",
                          kind="input")
    # bookList: a typed list of books and passages in PTXprint's own form (-b "RUT 2-3; MRK 1:3-5")
    book_list = None
    if req.get("bookList") is not None:
        if req.get("books") or req.get("chapters") is not None:
            raise BridgeError("Send either bookList or books (with chapters), not both.", kind="input")
        book_list = read_book_list(req["bookList"])
        if not book_list["books"]:
            raise BridgeError("No books were chosen to typeset.", kind="input")
    books = book_list["books"] if book_list else [str(b).strip().upper() for b in (req.get("books") or [])]
    if not books:
        cp0 = read_cfg(os.path.join(pdir, "shared", "ptxprint", config, "ptxprint.cfg"))
        if cfg_get(cp0, "project", "bookscope") == "multiple":
            saved_list = saved_book_list(cp0)
            if any(not p["whole"] for p in saved_list["passages"]):
                book_list = saved_list      # saved with Range: those passages
        books = config_summary(cp0)["books"]
    if not books:
        raise BridgeError("No books were chosen to typeset.", kind="input")
    bad = [b for b in books if not BOOK_RE.match(b)]
    if bad:
        raise BridgeError(f"Not a book code: {', '.join(bad)}.", kind="input")
    try:
        chapters = None if book_list else parse_chapters(req.get("chapters"), books)
    except BridgeError as e:
        e.kind = "input"
        raise
    # Quick run: PTXprint's one XeTeX pass (its Quick run box; command line -R 1), quicker and less refined
    quick_run = req.get("quickRun") is True
    try:
        svals = build_settings(req.get("settings"), pdir, config, wd)
        ex = checked_extras(req.get("extras"), pdir, config)
    except BridgeError as e:        # a setting or change the request carries that can't be used
        e.kind = e.kind or "input"
        raise
    run = {"req": req, "pdir": pdir, "prj": prj, "wd": wd, "config": config, "books": books, "chapters": chapters}
    typeset_hooks("request", run)
    books, chapters = run["books"], run["chapters"]
    # The typed list goes to PTXprint as typed, unless an area changed the books for this run
    passages = book_list["passages"] if book_list and books == book_list["books"] and not chapters else None

    run_id = datetime.datetime.now().strftime("run-%Y%m%d-%H%M%S-") + secrets.token_hex(2)
    run_dir = os.path.join(wd, run_id)
    projects = os.path.join(run_dir, "projects")
    os.makedirs(projects)
    progress("prepare", f"Copying {prj} ({books_label(books, chapters, ', ')}) to a work folder")
    dest = copy_project(pdir, prj, projects, books, config)

    fams = list_installed_fonts(state, pdir)
    cfgdir = os.path.join(dest, "shared", "ptxprint", config)
    cfgpath = os.path.join(cfgdir, "ptxprint.cfg")
    cp = read_cfg(cfgpath)
    ov = dict(req.get("overrides") or {})
    # With no regular font in the configuration or its lock files, PTXprint's window uses the
    # project's font (view.py: missing bl_fontR -> ptsettings DefaultFont, which read_ldml takes from
    # the LDML's sil:font over Settings.xml). Its command line stops with "Missing font (regular)"
    # instead, so the bridge sets that font for the run.
    project_font = None
    if not ov.get("fontFamily") and not regular_font(cp) and not locked_font(cfgdir):
        project_font = project_default_font(pdir)
        if project_font and fams and not font_installed(fams, project_font):
            raise BridgeError(f"This project's font in Paratext, “{project_font}”, is not installed on this "
                              f"computer, and there is no other font saved for PTXprint. Install it, or choose a "
                              f"font in Body text (regular), then click Create PDF or Update PDF again.", kind="font")
        if project_font:
            ov["fontFamily"] = project_font
    vals, applied = build_overrides(cp, ov, fams)
    if project_font:
        applied.pop("fontFamily", None)
    locked = locked_keys(cfgdir)
    lock_warnings = check_locked(applied, locked) + drop_locked_settings(svals, locked)
    if svals:
        applied["settings"] = {f"{sec}/{opt}": v for (sec, opt), v in svals.items()}
        vals.update(svals)
    if project_font:
        lock_warnings.insert(0, {"level": "info", "message": f"No font is saved for PTXprint, so the project's font "
                                 f"in Paratext ({project_font}) was used."})
    style_fonts = []
    if applied.get("fontFamily"):
        style_fonts = replace_style_fonts(os.path.join(cfgdir, "ptxprint.sty"), fams, applied["fontFamily"])
    if vals:
        set_cfg_values(cfgpath, vals)
    if ex:
        # Changes beyond ptxprint.cfg settings: PTXprint applies and writes them on the run copy
        applied["extras"] = sorted(ex)
        progress("prepare", "Applying your other changes")
        bring_path_targets(dest, pdir, config, cfgpath)
        run_apply(state, os.path.join(run_dir, "apply"), {
            "projectDir": dest, "config": config, "saveAs": config, "mode": "typeset", "extras": ex,
            "realProjectDir": pdir}, "PTXprint could not use your changes.")
    if figures_on(cfgdir):      # Include pictures turned on unsaved
        bring_figures(pdir, dest)
    bring_path_targets(dest, pdir, config, cfgpath)
    if applied:
        progress("prepare", f"Using your changes: {describe_applied(applied)}")

    logfile = os.path.join(run_dir, "ptxprint.log")
    cmd = [sys.executable, "-I", "-X", "utf8", os.path.join(headless.BRIDGE_DIR, "ptx_run.py")]
    if headless.PTX_DIR != headless.DEFAULT_PTX_DIR:
        cmd += ["--ptx-dir", headless.PTX_DIR]
    # A chapter range is PTXprint's own reference form, e.g. "RUT 2-3" (parseBookList); so is a typed list
    blist = (book_list["text"] if passages is not None
             else f"{books[0]} {chapter_range(chapters)}" if chapters else " ".join(books))
    cmd += ["-P", "-q", "-N", "-z", "16", "-p", projects, "-b", blist, "-c", config,
            "-m", headless.MACROS_DIR, "--logfile", logfile, "-l", "WARN"]
    if quick_run:
        cmd += ["-R", "1"]
    uf = user_fonts_dir()
    uf = uf and headless.ansi_safe(uf)
    if uf:
        cmd += ["-f", uf]
    cmd.append(prj)
    run.update(cmd=cmd, dest=dest, cfgpath=cfgpath, run_dir=run_dir, state=state)
    typeset_hooks("command", run)
    tmp = os.path.join(run_dir, "tmp")
    os.makedirs(tmp)
    progress("typeset", "Running PTXprint (XeTeX)")
    proc = subprocess.Popen(cmd, cwd=run_dir, env=child_env(state, tmp), stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, creationflags=0x08000000)
    # Its own job (inside the bridge's) so a timeout stops PTXprint and XeTeX, not just PTXprint
    run_job = headless.Job()
    in_job = run_job.add_pid(proc.pid)
    timed_out = threading.Event()

    def stop_run():
        timed_out.set()
        if not (in_job and run_job.terminate()):
            proc.kill()
    out_lines = []
    timer = threading.Timer(CHILD_TIMEOUT, stop_run)     # also fires if PTXprint hangs silently
    timer.start()
    try:
        for raw in proc.stdout:
            line = raw.decode("utf-8", errors="replace").rstrip()
            out_lines.append(line)
            m = re.search(r"xetex (\S+) -> (-?\d+)", line)
            if m:
                progress("typeset", "XeTeX pass finished" if m.group(2) == "0" else "XeTeX stopped with an error")
        rc = proc.wait(timeout=60)
    finally:
        timer.cancel()
        if proc.poll() is None and not (in_job and run_job.terminate()):
            proc.kill()
        run_job.close()
    output = "\n".join(out_lines)
    if timed_out.is_set():
        raise BridgeError(f"Typesetting took longer than {CHILD_TIMEOUT // 60} minutes and was stopped.", tail(output),
                          kind="engine")
    progress("finish", "Reading the results")
    run.update(rc=rc, output=output)
    typeset_hooks("ran", run)
    rc = run["rc"]

    outdir = os.path.join(dest, "local", "ptxprint")
    cfgout = run.get("logdir") or os.path.join(outdir, config)
    texlogs = sorted((os.path.join(cfgout, f) for f in os.listdir(cfgout) if f.endswith("_ptxp.log")),
                     key=os.path.getmtime) if os.path.isdir(cfgout) else []
    texlog = ""
    if texlogs:
        with open(texlogs[-1], encoding="utf-8", errors="replace") as f:
            texlog = f.read()
    status = texlogs[-1][:-4] + ".status" if texlogs else None
    pdfs = []
    if os.path.isdir(outdir):
        pdfs = [os.path.join(outdir, f) for f in os.listdir(outdir)
                if f.lower().endswith(".pdf") and ".prepress." not in f.lower() and "_diff" not in f.lower()
                and os.path.getmtime(os.path.join(outdir, f)) >= t0 - 1]
    pdf = max(pdfs, key=os.path.getmtime) if pdfs else None
    saved = os.path.isfile(os.path.join(pdir, "shared", "ptxprint", config, "ptxprint.cfg"))
    warnings, errors = translate(texlog, output, status, fams, saved)
    warnings = lock_warnings + warnings
    if style_fonts:
        warnings.insert(0, {"level": "info", "message": f"Styles that use {', '.join(style_fonts)} (not installed "
                            f"on this computer) used {applied['fontFamily']} instead."})
    clean_old_runs(wd, run_id)
    if rc != 0 or pdf is None:
        msg = errors[0] if errors else path_problem(output) or "PTXprint could not make the PDF."
        if len(errors) > 1:
            msg += " " + " ".join(errors[1:3])
        failed = {"ok": False, "error": msg, "kind": failure_kind(msg, errors, texlog, output),
                  # PTXprint's own name for the PDF it was making (the .log's name), for the failure's title
                  **({"pdfName": os.path.basename(texlogs[-1])[:-4] + ".pdf"} if texlogs else {}),
                  "log": tail(texlog + "\n" + output if texlog else output),
                  "warnings": warnings, "workDir": run_dir, "overridesApplied": applied}
        run["res"] = failed
        typeset_hooks("failed", run)
        return failed
    res = {"ok": True, "pdfPath": pdf, "pages": page_count(pdf, texlog),
           "seconds": round(time.time() - t0, 1), "warnings": warnings,
           "workDir": run_dir, "overridesApplied": applied, "config": config, "books": books}
    if quick_run:
        res["quickRun"] = True
    run.update(res=res, pdf=pdf)
    typeset_hooks("result", run)
    if not run.get("noExport"):
        res.update(export_pdf(pdf, prj, books, chapters, wd, pdir, passages, quick_run))
    if req.get("returnPdf"):
        # Paratext's message channel can't carry a huge PDF; the panel then offers Open PDF instead
        size = os.path.getsize(pdf)
        res["pdfBytes"] = size
        if size <= int(req.get("maxPreviewBytes") or MAX_PREVIEW_BYTES):
            with open(pdf, "rb") as f:
                res["pdfBase64"] = base64.b64encode(f.read()).decode("ascii")
        else:
            res["previewSkipped"] = True
    return res


CONFIG_NAME_CHARS = re.compile(r"[^-a-zA-Z0-9_()]+")     # gtkview.py getConfigName keeps only these
SAVE_TIMEOUT = 5 * 60
SAVE_RE = re.compile(r"^save-\d{8}-\d{6}-[0-9a-f]{8}$")
STALE_SAVE_SECS = 60 * 60       # a private copy left by a stopped save (a save never runs this long)
SAVE_TMP_RE = re.compile(r"\.ptxsave-[0-9a-f]{16}\.tmp$")
STALE_TMP_SECS = 10 * 60        # a temporary file a save left (one lives for well under a second)
REPARSE_POINT = 0x400           # FILE_ATTRIBUTE_REPARSE_POINT: a junction or symbolic link
REPLACE = os.replace            # replaced in tests
# Files outside a configuration's folder that a save may write
SHARED_SAVE_FILES = ("picInfo.txt",)


def unsaved_config_dirs(shared):
    """Folders in shared/ptxprint with no ptxprint.cfg: PTXprint doesn't list them, and refuses to make
    a configuration whose folder is already there (left by a save stopped while copying back)."""
    if not os.path.isdir(shared):
        return set()
    return {d for d in os.listdir(shared)
            if os.path.isdir(os.path.join(shared, d)) and not os.path.isfile(os.path.join(shared, d, "ptxprint.cfg"))}


def copy_for_save(pdir, prj, dest_root):
    """The private copy PTXprint saves on: the project's settings files, its books, its saved PTXprint
    configurations (not folders without a ptxprint.cfg, so PTXprint makes those afresh) and fonts.
    Never writes into pdir."""
    dest = os.path.join(dest_root, prj)
    os.makedirs(dest)
    parent = os.path.dirname(pdir)
    for fn in ("usfm.sty", "usfm_sb.sty", "custom.sty"):      # Paratext's shared stylesheets
        if os.path.isfile(os.path.join(parent, fn)):
            shutil.copy2(os.path.join(parent, fn), os.path.join(dest_root, fn))
    books = set(book_files(pdir).values())
    for fn in os.listdir(pdir):
        p = os.path.join(pdir, fn)
        if os.path.isfile(p) and (fn in books or any(r.match(fn) for r in ROOT_FILE_PATTERNS)):
            shutil.copy2(p, os.path.join(dest, fn))
    shared = os.path.join(pdir, "shared", "ptxprint")
    if os.path.isdir(shared):
        unsaved = unsaved_config_dirs(shared)
        shutil.copytree(shared, os.path.join(dest, "shared", "ptxprint"),
                        ignore=lambda d, ns: [n for n in ns if SKIP_IN_SHARED.search(n) or SAVE_TMP_RE.search(n)
                                              or (d == shared and n in unsaved)])
    sfonts = os.path.join(pdir, "shared", "fonts")
    if os.path.isdir(sfonts):
        shutil.copytree(sfonts, os.path.join(dest, "shared", "fonts"))
    return dest


def folder_state(folder):
    """({relative file: sha256}, {relative folders}) under folder, "/"-separated."""
    files, dirs = {}, set()
    for d, sub, names in os.walk(folder):
        rel_d = os.path.relpath(d, folder).replace(os.sep, "/")
        if rel_d != ".":
            dirs.add(rel_d)
        for n in names:
            with open(os.path.join(d, n), "rb") as f:
                files[n if rel_d == "." else f"{rel_d}/{n}"] = hashlib.sha256(f.read()).hexdigest()
    return files, dirs


def is_link(path):
    try:
        st = os.lstat(path)
    except FileNotFoundError:
        return False
    return os.path.islink(path) or bool(getattr(st, "st_file_attributes", 0) & REPARSE_POINT)


def path_inside(base, path):
    base, path = os.path.normcase(base), os.path.normcase(path)
    try:
        return os.path.commonpath([base, path]) == base
    except ValueError:      # different drives
        return False


LINKED_FOLDER = ("Nothing was saved: a folder in this project's PTXprint settings is a link to somewhere else, "
                 "so PTXprint will not write there.")


def plain_folder(root, parts, made):
    """root/parts..., each folder made if missing (recorded in `made`) and checked to be a plain
    folder (no junction or symbolic link) inside root. Returns its path."""
    path = root
    for part in parts:
        path = os.path.join(path, part)
        if is_link(path):
            raise BridgeError(LINKED_FOLDER)
        if not os.path.isdir(path):
            if os.path.lexists(path):
                raise BridgeError(f"Nothing was saved: {path} is a file, where PTXprint keeps a folder.")
            os.mkdir(path)
            made.append(path)
    if not path_inside(root, os.path.realpath(path)):
        raise BridgeError(LINKED_FOLDER)
    return path


def file_hash(path):
    """sha256 of a file, or None if there is none."""
    try:
        with open(path, "rb") as f:
            return hashlib.sha256(f.read()).hexdigest()
    except (FileNotFoundError, NotADirectoryError):
        return None


def swap(tmp, target, inside):
    """os.replace(tmp, target), retried while another program holds the file. False if not done."""
    for _ in range(10):       # antivirus or Send/Receive may hold the file for a moment
        if not path_inside(inside, os.path.realpath(os.path.dirname(target))) or is_link(target):
            return False
        try:
            REPLACE(tmp, target)
            return True
        except PermissionError:
            time.sleep(0.3)
        except OSError:
            return False
    return False


def remove_quietly(path):
    try:
        os.remove(path)
    except OSError:
        pass


def copy_back(src, pdir, save_as, files, dirs, base, shared=None, remove=None):
    """Copies the configuration's changed or new `files` (and new `dirs`), relative to `src` (the
    private copy's shared/ptxprint/<save_as>/), into the project's shared/ptxprint/<save_as>/, and
    `shared` ({name in SHARED_SAVE_FILES: (changed file, sha256 when the save started)}) into the
    project's shared/ptxprint/, and nowhere else: each written to a temporary file beside it, then
    swapped in with os.replace, ptxprint.cfg last. `base` holds each configuration file's sha256 as
    PTXprint saw it (missing: no such file): a file changed in the project since then is never
    overwritten. `remove` (relative paths) are files of a configuration being replaced that the new one
    doesn't have: removed last, each after a copy is kept to put back. All or nothing: if any file can't be swapped in, the ones already swapped are put back
    as they were (a file this save made is removed, with the folders it made). Raises BridgeError with
    a plain message."""
    root = os.path.realpath(pdir)
    made, staged = [], []       # staged: (tmp, target, label, source, base hash, folder it must be in)
    shared = {n: v for n, v in (shared or {}).items() if n in SHARED_SAVE_FILES}

    def discard_staged():
        for tmp, *_ in staged:
            remove_quietly(tmp)
        for d in reversed(made):
            try:
                os.rmdir(d)
            except OSError:
                pass

    def stage(source, target, label, seen, inside):
        if is_link(target) or os.path.isdir(target):
            raise BridgeError(LINKED_FOLDER)
        tmp = f"{target}.ptxsave-{secrets.token_hex(8)}.tmp"
        staged.append((tmp, target, label, source, seen, inside))
        with open(source, "rb") as inf, open(tmp, "xb") as outf:
            shutil.copyfileobj(inf, outf)
            outf.flush()
            os.fsync(outf.fileno())
    try:
        dest = plain_folder(root, ["shared", "ptxprint", save_as], made)
        for d, _, names in os.walk(dest):        # left by a save stopped half-way, not one going on
            for n in names:
                p = os.path.join(d, n)
                try:
                    if SAVE_TMP_RE.search(n) and time.time() - os.path.getmtime(p) > STALE_TMP_SECS:
                        os.remove(p)
                except OSError:
                    pass
        for rel in sorted(dirs, key=len):
            plain_folder(dest, rel.split("/"), made)
        for rel in sorted(files, key=lambda r: (r == "ptxprint.cfg", r)):
            parts = rel.split("/")
            if any(x in ("", ".", "..") for x in parts):
                raise BridgeError(LINKED_FOLDER)
            target = os.path.join(plain_folder(dest, parts[:-1], made), parts[-1])
            stage(os.path.join(src, *parts), target, rel, base.get(rel), dest)
        if shared:
            sdir = plain_folder(root, ["shared", "ptxprint"], made)
            for n, (source, seen) in sorted(shared.items()):
                stage(source, os.path.join(sdir, n), n, seen, sdir)
            staged.sort(key=lambda s: s[2] == "ptxprint.cfg" and s[5] == dest)     # ptxprint.cfg last
    except (OSError, BridgeError) as e:
        discard_staged()
        if isinstance(e, BridgeError):
            raise
        raise BridgeError(f"Nothing was saved: PTXprint could not write to this project's PTXprint settings "
                          f"({e.strerror or e}).")

    changed_meanwhile = ("its settings were changed by another program (such as PTXprint or Send/Receive) "
                         "while saving", "Those changes were kept. Save again to apply yours to them.")
    try:
        changed = [label for _, target, label, _, seen, _ in staged if file_hash(target) != seen]
    except OSError:     # one can't even be read: another program holds it
        discard_staged()
        raise BridgeError(f"“{save_as}” was not saved: its files could not be read. Another program, such as "
                          f"PTXprint, may have them open. Close that program, then save again.")
    if changed:
        discard_staged()
        raise BridgeError(f"“{save_as}” was not saved: {changed_meanwhile[0]}. {changed_meanwhile[1]}")
    done, problem, rollback_failed, removed = [], None, [], []
    try:
        for tmp, target, label, source, seen, inside in staged:
            if file_hash(target) != seen:
                problem = changed_meanwhile
                break
            backup = None
            if os.path.exists(target):
                backup = f"{target}.ptxsave-{secrets.token_hex(8)}.tmp"
                try:
                    shutil.copy2(target, backup)
                except OSError:
                    remove_quietly(backup)
                    raise
            if not swap(tmp, target, inside):
                if backup:
                    remove_quietly(backup)
                problem = (f"{label} could not be written",
                           "Another program, such as PTXprint, may have it open. Close that program, then save again.")
                break
            done.append((target, label, backup, source, inside))
        for rel in sorted(remove or ()) if not problem else ():
            parts = rel.split("/")
            target = os.path.join(dest, *parts)
            if any(x in ("", ".", "..") for x in parts) or is_link(target) or not os.path.isfile(target):
                continue
            if not path_inside(os.path.realpath(dest), os.path.realpath(target)):
                problem = ("a file in it is a link to somewhere else", "Nothing was changed.")
                break
            if file_hash(target) != base.get(rel):
                problem = changed_meanwhile
                break
            backup = f"{target}.ptxsave-{secrets.token_hex(8)}.tmp"
            shutil.copy2(target, backup)
            try:
                os.remove(target)
            except OSError:
                remove_quietly(backup)
                problem = (f"{rel} could not be removed",
                           "Another program, such as PTXprint, may have it open. Close that program, then save again.")
                break
            removed.append((target, rel, backup))
    except OSError as e:
        problem = (f"PTXprint could not write to this project's PTXprint settings ({e.strerror or e})",
                   "Save again.")
    if problem:
        for target, rel, backup in reversed(removed):
            if not os.path.exists(target) and not swap(backup, target, dest):
                rollback_failed.append(rel)
        for target, label, backup, source, inside in reversed(done):
            try:
                if file_hash(target) != file_hash(source):
                    continue        # changed again since by another program: theirs, so left as it is
                if backup:
                    if not swap(backup, target, inside):
                        rollback_failed.append(label)
                else:
                    os.remove(target)
            except OSError:
                rollback_failed.append(label)
    for tmp, *_ in staged:
        if os.path.exists(tmp):
            remove_quietly(tmp)
    for _, _, backup, _, _ in done:
        if backup and os.path.exists(backup):
            remove_quietly(backup)
    for _, _, backup in removed:
        if os.path.exists(backup):
            remove_quietly(backup)
    if problem:
        for d in reversed(made):
            try:
                os.rmdir(d)
            except OSError:
                pass
        if rollback_failed:
            raise BridgeError(f"“{save_as}” is only partly saved: {problem[0]}, and "
                              f"{', '.join(sorted(rollback_failed)[:5])} could not be put back as it was. Check "
                              f"“{save_as}” in PTXprint, then save again.")
        raise BridgeError(f"“{save_as}” was not saved: {problem[0]}. {problem[1]}")


def run_save_child(cmd, cwd, env, data, limit):
    """Runs PTXprint's save (ptx_save.py) with `data` on stdin and returns its output. It runs in its
    own kill-on-close job inside the bridge's, so it stops when the bridge does. After `limit` seconds
    it is stopped (waiting at most 30 s more) and subprocess.TimeoutExpired raised."""
    proc = subprocess.Popen(cmd, cwd=cwd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, creationflags=0x08000000)
    job = headless.Job()
    in_job = job.add_pid(proc.pid)
    try:
        return proc.communicate(data, timeout=limit)[0]
    except subprocess.TimeoutExpired:
        if not (in_job and job.terminate()):
            proc.kill()
        try:
            proc.communicate(timeout=30)
        except subprocess.TimeoutExpired:
            pass
        raise
    finally:
        job.close()


def clean_old_saves(wd):
    """Removes private copies left by saves that were stopped, once they are an hour old."""
    for d in os.listdir(wd):
        p = os.path.join(wd, d)
        try:
            if SAVE_RE.match(d) and time.time() - os.path.getmtime(p) > STALE_SAVE_SECS:
                shutil.rmtree(p, ignore_errors=True)
        except OSError:
            pass


def book_choice_values(bc):
    """Save's `bookChoice` as the keys PTXprint's own Save stores for the book choice (modelmap.py):
    {"scope": "single", "book": "RUT", "chapterFrom": 1, "chapterTo": 4} or
    {"scope": "multiple", "books": ["MAT", "MRK"]} or {"scope": "portions", "text": "RUT 2-3; MRK 1:3-5"}
    (a typed list of books and passages, checked by PTXprint's own parser and stored as typed)."""
    if bc is None:
        return {}
    if not isinstance(bc, dict) or bc.get("scope") not in ("single", "multiple", "portions"):
        raise BridgeError("The book choice could not be read.")
    if bc["scope"] == "portions":
        refs = read_book_list(bc.get("text"))
        if not refs["books"]:
            raise BridgeError("No books were chosen.")
        # PTXprint keeps a typed list in its book list box with the choice "multiple"
        return {("project", "bookscope"): "multiple", ("project", "booklist"): refs["text"]}
    if bc["scope"] == "single":
        book = str(bc.get("book") or "").strip().upper()
        if not BOOK_RE.match(book):
            raise BridgeError(f"Not a book code: {book or '(none)'}.")
        first, last = chapter_pair(book, bc.get("chapterFrom"), bc.get("chapterTo"))
        if book_chapter_count(book) is None and (first, last) != (1, 999):
            raise no_chapters_error(book)       # stored with PTXprint's defaults, 1 to 999, only
        return {("project", "bookscope"): "single", ("project", "book"): book,
                ("document", "chapfrom"): str(first), ("document", "chapto"): str(last)}
    books = bc.get("books")
    if not isinstance(books, list) or not books:
        raise BridgeError("No books were chosen.")
    books = list(dict.fromkeys(str(b).strip().upper() for b in books))
    bad = [b for b in books if not BOOK_RE.match(b)]
    if bad:
        raise BridgeError(f"Not a book code: {', '.join(bad)}.")
    # Space-separated, as PTXprint's book list box stores it
    return {("project", "bookscope"): "multiple", ("project", "booklist"): " ".join(books)}


def cmd_save_config(req):
    """Saves the changes into the project's PTXprint configuration, as PTXprint's Save button does.
    PTXprint (child ptx_apply.py) saves on a private copy of the project; then only the files it
    changed or made in shared/ptxprint/<name>/ are copied into the project (and shared/ptxprint/picInfo.txt
    when the picture checklist was saved). With deleteConfig the only command that writes to the project."""
    pdir, prj = resolve_project(req)
    wd = resolve_workdir(req)
    state = state_dirs(wd)
    prepare_engine()
    config = req.get("config") or "Default"
    base = os.path.join(pdir, "shared", "ptxprint")
    if re.search(r'[\\/:*?"<>|]', config) or config in (".", ".."):
        raise BridgeError(f"{config!r} is not a valid configuration name.")
    saved = os.path.isfile(os.path.join(base, config, "ptxprint.cfg"))
    if config != "Default" and not saved:
        raise BridgeError(f"The project has no saved PTXprint configuration called “{config}”.")
    typed = str(req.get("saveAs") or config).strip()
    save_as = CONFIG_NAME_CHARS.sub("", typed)
    if not save_as:
        raise BridgeError("Type a name for the configuration, using letters, numbers, hyphens, "
                          "underscores or brackets.")
    replacing = req.get("replace") is True      # Save as… with "Replace it if it already exists"
    existing = {d.lower(): d for d in (os.listdir(base) if os.path.isdir(base) else [])
                if not DELETE_TMP_RE.search(d) and os.path.isfile(os.path.join(base, d, "ptxprint.cfg"))}
    if save_as.lower() == config.lower():
        save_as = config
    elif save_as.lower() == "default" and replacing:
        raise BridgeError("The Default configuration can't be replaced, so nothing was saved.")
    elif save_as.lower() in existing or save_as.lower() == "default":
        name = existing.get(save_as.lower(), "Default")
        if not replacing or name == "Default":
            raise BridgeError(f"There is already a configuration called “{name}”. Choose it from the list "
                              f"to change it, or type a different name.")
        if cfg_get(read_cfg(os.path.join(base, name, "ptxprint.cfg")), "config", "pwd", ""):
            raise BridgeError(f"“{name}” is locked with a password in PTXprint, so it can't be replaced here.")
        save_as = name
    svals = build_settings(req.get("settings"), pdir, save_as, wd)
    svals.update(book_choice_values(req.get("bookChoice")))
    ex = checked_extras(req.get("extras"), pdir, save_as)
    cfgdir = os.path.join(base, config)
    cp = read_cfg(os.path.join(cfgdir, "ptxprint.cfg"))
    family = (req.get("overrides") or {}).get("fontFamily")
    fams = list_installed_fonts(state, pdir) if family else None
    vals, _ = build_overrides(cp, {"fontFamily": family} if family else {}, fams)
    warnings = drop_locked_settings(svals, locked_keys(cfgdir) if saved else set())
    vals.update(svals)
    if not vals and not ex and save_as == config and saved:
        return {"config": config, "created": False, "warnings": warnings,
                "message": f"Nothing to save: “{config}” already has these settings."}

    progress("prepare", f"Saving “{save_as}” in this project's PTXprint settings")
    clean_old_saves(wd)
    save_dir = os.path.join(wd, datetime.datetime.now().strftime("save-%Y%m%d-%H%M%S-") + secrets.token_hex(4))
    try:
        tmp = os.path.join(save_dir, "tmp")
        os.makedirs(tmp)
        copy = copy_for_save(pdir, prj, os.path.join(save_dir, "projects"))
        private_cfg = os.path.join(copy, "shared", "ptxprint", save_as)
        replaced = replacing and save_as != config and save_as.lower() in existing
        if replaced:
            shutil.rmtree(private_cfg, ignore_errors=True)      # PTXprint then makes it afresh, as a new one
        before_files, before_dirs = folder_state(private_cfg)
        # Files outside the configuration's folder a save may change (picture-wide checks and credits)
        shared_before = {n: file_hash(os.path.join(copy, "shared", "ptxprint", n)) for n in SHARED_SAVE_FILES}
        # Each file as PTXprint saw it, so one changed in the project meanwhile is never overwritten.
        # A folder without ptxprint.cfg isn't in the copy (PTXprint makes it afresh): its files as now.
        real_cfg = os.path.join(base, save_as)
        pre_save = (before_files if os.path.isdir(private_cfg) or not os.path.isdir(real_cfg)
                    else folder_state(real_cfg)[0])

        # Only the changed settings, in PTXprint's own format, for PTXprint to apply and save
        changes = os.path.join(tmp, "changes.cfg")
        out = configparser.ConfigParser(interpolation=None)
        out.optionxform = str
        for (sec, opt), v in sorted(vals.items()):
            if not out.has_section(sec):
                out.add_section(sec)
            out.set(sec, opt, v)
        with open(changes, "w", encoding="utf-8") as f:
            out.write(f)
        request = {"projectDir": copy, "config": config, "saveAs": save_as, "changes": changes,
                   "macros": headless.MACROS_DIR, "mode": "save", "extras": ex, "realProjectDir": pdir,
                   "areas": AREA_MODULES}
        try:
            # Stopped at the time limit, PTXprint has written only to the private copy
            output = run_save_child(apply_command(tmp), tmp, child_env(state, tmp),
                                    (json.dumps(request) + "\n").encode("utf-8"), SAVE_TIMEOUT)
        except subprocess.TimeoutExpired:
            raise BridgeError("Saving took too long and was stopped; nothing was saved. Check the configuration "
                              "in PTXprint, then try again.")
        output = output.decode("utf-8", errors="replace")
        res = child_result(output)
        if not isinstance(res, dict):
            raise BridgeError("PTXprint could not save the configuration.", tail(output))
        if res.get("locked"):
            raise BridgeError(f"“{config}” is locked with a password in PTXprint, so it can't be changed here. "
                              f"Type a new name to save your settings as a new configuration.")
        if not res.get("ok"):
            raise BridgeError(res.get("error") or "PTXprint could not save the configuration.",
                              res.get("log") or tail(output))
        after_files, after_dirs = folder_state(private_cfg)
        files = [k for k, v in after_files.items() if before_files.get(k) != v]
        shared = {}
        for n, h in shared_before.items():
            p = os.path.join(copy, "shared", "ptxprint", n)
            if "pubChecks" in ex and file_hash(p) not in (None, h):
                # as PTXprint saw it when the save started (the private copy was made from the project)
                shared[n] = (p, h)
        # A configuration replaced: its files the new one doesn't have go too
        stale = [k for k in pre_save if k not in after_files] if replaced else None
        copy_back(private_cfg, pdir, save_as, files, after_dirs - before_dirs, pre_save, shared, stale)
    finally:
        shutil.rmtree(save_dir, ignore_errors=True)
    name = res.get("config") or save_as
    msg = f"Saved “{name}” in this project's PTXprint settings."
    if typed != save_as:
        msg += (f" PTXprint names can only have letters, numbers, hyphens, underscores and brackets, so it is "
                f"saved as “{name}”.")
    return {"config": name, "created": bool(res.get("created")) and not replaced, "replaced": bool(replaced),
            "warnings": warnings, "message": msg}


def allowed_pdf(req, path):
    """The real path of a PDF PTXprint made: in a run-* folder of the work folder, or in
    Documents\\Paratext exports. Anything else is refused, so these commands can't open or copy any
    file. Links and 8.3 short names are resolved first."""
    if not isinstance(path, str) or not path.lower().endswith(".pdf"):
        raise BridgeError("That is not a PDF.")
    wd = os.path.realpath(resolve_workdir(req))
    path = os.path.realpath(os.path.abspath(path))
    if not path.lower().endswith(".pdf"):       # again: a link or an 8.3 short name can hide another type
        raise BridgeError("That is not a PDF.")
    rel = os.path.relpath(path, wd).split(os.sep) if path_inside(wd, path) else []
    in_run = len(rel) >= 2 and bool(RUN_RE.match(rel[0]))
    try:
        root = os.path.realpath(exports_root())
    except OSError:     # Windows can't say where Documents is
        root = None
    in_exports = bool(root) and path_inside(root, path) and os.path.normcase(path) != os.path.normcase(root)
    if not (in_run or in_exports):
        raise BridgeError("PTXprint only works with PDFs it made.")
    if not os.path.isfile(path):
        if in_run:
            raise BridgeError(f"That PDF is no longer on this computer: PTXprint keeps the files of its last "
                              f"{KEEP_RUNS} runs only. Use Create PDF to make it again.")
        raise BridgeError(f"That PDF is no longer in {EXPORTS_LABEL}: it may have been moved or deleted. "
                          f"Use Create PDF to make it again.")
    return path


def cmd_open_pdf(req):
    """Opens a PDF PTXprint made (allowed_pdf) in the system viewer, if it is still there."""
    path = allowed_pdf(req, req.get("pdfPath") or "")
    # Print… opens it too, and the user prints from the PDF program (Ctrl+P), with its print dialog.
    # Windows' "print" verb isn't used: Edge and Chrome have none, and others may print straight to the
    # default printer with no dialog.
    # The user's PDF viewer (not explorer.exe, which splits a path at commas); else Windows' "Open with"
    try:
        STARTFILE(path)
    except OSError:
        try:
            STARTFILE(path, "openas")
        except OSError:
            raise BridgeError(f"No program is set up to open PDF files on this computer. Install a PDF viewer, "
                              f"or open the PDF from its folder: {path}")
    return {}


STARTFILE = getattr(os, "startfile", None)      # replaced in tests


def _select_in_folder(path):
    """Opens the file's folder in File Explorer with the file selected, through the shell's own call
    (an `explorer /select,` command line would split the path at commas)."""
    import ctypes
    from ctypes import wintypes
    ole32, shell32 = ctypes.WinDLL("ole32"), ctypes.WinDLL("shell32")
    ole32.CoInitializeEx.argtypes = [ctypes.c_void_p, wintypes.DWORD]
    ole32.CoInitializeEx.restype = ctypes.c_long
    shell32.ILCreateFromPathW.argtypes = [wintypes.LPCWSTR]
    shell32.ILCreateFromPathW.restype = ctypes.c_void_p
    shell32.SHOpenFolderAndSelectItems.argtypes = [ctypes.c_void_p, wintypes.UINT, ctypes.c_void_p, wintypes.DWORD]
    shell32.SHOpenFolderAndSelectItems.restype = ctypes.c_long
    shell32.ILFree.argtypes = [ctypes.c_void_p]
    init = ole32.CoInitializeEx(None, 0x2)      # COINIT_APARTMENTTHREADED
    try:
        pidl = shell32.ILCreateFromPathW(path)
        if not pidl:
            raise OSError(f"Windows could not find {path}")
        try:
            hr = shell32.SHOpenFolderAndSelectItems(pidl, 0, None, 0)
            if hr < 0:
                raise OSError(f"Windows could not open the folder (error {hr & 0xFFFFFFFF:#010x})")
        finally:
            shell32.ILFree(pidl)
    finally:
        if init >= 0:
            ole32.CoUninitialize()


SELECT_IN_FOLDER = _select_in_folder        # replaced in tests


def cmd_open_folder(req):
    """Opens the folder of a PDF PTXprint made (allowed_pdf) with the PDF selected."""
    path = allowed_pdf(req, req.get("pdfPath") or "")
    try:
        SELECT_IN_FOLDER(path)
    except OSError:
        folder = os.path.dirname(path)
        try:
            STARTFILE(folder)
        except OSError:
            raise BridgeError(f"Windows could not open the folder. The PDF is in: {folder}")
    return {}


MAX_TARGET_LEN = 1000
DEVICE_NAMES = {"CON", "PRN", "AUX", "NUL"} | {f"{d}{i}" for d in ("COM", "LPT") for i in range(1, 10)}


def unquote_target(target):
    """The typed path without surrounding spaces and one pair of surrounding double quotes (Windows'
    "Copy as path" adds them)."""
    t = target.strip()
    if len(t) >= 2 and t[0] == t[-1] == '"':
        t = t[1:-1].strip()
    return t


def check_target(target):
    """A typed "Save a copy" path, checked: a full Windows path (C:\\... or \\\\server\\share\\...) with
    nothing Windows treats specially. Returns it normalised; raises BridgeError in plain English."""
    if not isinstance(target, str) or not unquote_target(target):
        raise BridgeError("Type where to save the copy: a folder, or a folder and a file name.")
    t = unquote_target(target).replace("/", "\\")
    if len(t) > MAX_TARGET_LEN:
        raise BridgeError("That path is too long.")
    if t.startswith(("\\\\?\\", "\\\\.\\", "\\??\\")):
        raise BridgeError("That is a special Windows path. Type an ordinary folder path, such as C:\\Users\\…")
    if any(c in '<>"|?*' or ord(c) < 32 for c in t):
        raise BridgeError('A file or folder name can\'t have any of these characters: < > " | ? *')
    m = re.match(r"^[A-Za-z]:\\", t) or re.match(r"^\\\\[^\\]+\\[^\\]+(?:\\|$)", t)
    if not m:
        raise BridgeError("Type the full path, starting with a drive (such as C:\\) or a network share "
                          "(\\\\server\\share\\).")
    rest = t[m.end():]
    if ":" in rest or (t.startswith("\\\\") and ":" in t):
        raise BridgeError("A file or folder name can't have a colon (:) in it.")
    for part in (p for p in rest.split("\\") if p):
        if part.endswith((".", " ")):
            raise BridgeError(f"“{part}”: a file or folder name can't end with a dot or a space.")
        if part.split(".")[0].strip().upper() in DEVICE_NAMES:
            raise BridgeError(f"“{part}” is a name Windows keeps for a device. Choose another name.")
    return os.path.normpath(t)


def cmd_copy_pdf(req):
    """Save a copy…: copies a PDF PTXprint made (allowed_pdf) to the path the user typed. Never into a
    Paratext project, never over a file unless `replace` is true, and never over the PDF itself."""
    src = allowed_pdf(req, req.get("pdfPath") or "")
    target = check_target(req.get("target"))
    if os.path.isdir(target):
        target = os.path.join(target, os.path.basename(src))
    elif unquote_target(req["target"]).endswith(("\\", "/")):     # typed as a folder: never a file name
        raise BridgeError(f"That folder doesn't exist: {target}. Type a folder that exists.")
    elif not target.lower().endswith(".pdf"):
        target = check_target(target + ".pdf")
    folder, name = os.path.split(target)
    if not os.path.isdir(folder):
        raise BridgeError(f"That folder doesn't exist: {folder}. Type a folder that exists.")
    pdir = req.get("projectDir")
    why = write_folder_problem(folder, resolve_workdir(req), pdir if isinstance(pdir, str) and pdir else None)
    if why and "work folder" in why:
        raise BridgeError(f"PTXprint won't save a copy there: {why}. Choose another folder.")
    if why:      # a project or the projects folder: the design's two sentences
        raise BridgeError("A copy can’t go into a project folder. Choose another folder, such as Documents.")
    real = os.path.join(os.path.realpath(folder), name)
    if os.path.lexists(target):
        real = os.path.realpath(target)
    if os.path.normcase(real) == os.path.normcase(src):
        raise BridgeError("That is the PDF itself. Type a different file name or folder.")
    exists = {"ok": False, "exists": True, "error": f"There is already a file called “{name}” in that folder."}
    try:
        if os.path.lexists(target):
            if req.get("replace") is not True:
                return exists
            if is_link(target) or not os.path.isfile(target):
                raise BridgeError(f"“{name}” in that folder is not an ordinary file, so it can't be replaced. "
                                  f"Type a different file name.")
            copy_through_temp(src, target, "ptxcopy", replace=True)
        else:
            copy_through_temp(src, target, "ptxcopy")
    except FileExistsError:     # made by another program a moment ago
        return exists
    except OSError as e:
        raise BridgeError(f"The copy could not be saved: {e.strerror or e}.")
    return {"savedPath": target}


# ---------------------------------------------------------------- defaults, paths, deleting a configuration

FN_CALLERS_DEFAULT = "a,b,c,d,e,f,✶,☆,✦,✪,†,‡,§"     # gtkview.py onResetFNcallersClicked
XR_CALLERS_DEFAULT = "†,‡,§,∥,#"                                       # gtkview.py onResetXRcallersClicked
TAB_GROUPS_DEFAULT = ("RUT 1SA; EZR NEH EST; ECC SNG; HOS JOL AMO OBA JON MIC; NAM HAB ZEP HAG ZEC MAL; "
                      "GAL EPH PHP COL; 1TH 2TH 1TI 2TI TIT PHM; JAS 1PE 2PE 1JN 2JN 3JN JUD")  # onResetTabGroupsClicked


def gtkview_constant(name):
    """A module-level string in PTXprint's gtkview.py (which can't be imported without GTK)."""
    import ast
    with open(os.path.join(headless.PTX_LIB, "ptxprint", "gtkview.py"), encoding="utf-8") as f:
        tree = ast.parse(f.read())
    for n in tree.body:
        if isinstance(n, ast.Assign) and any(getattr(t, "id", "") == name for t in n.targets):
            return ast.literal_eval(n.value)
    return ""


def tidy_copyright(t):
    """gtkview.py autoCorrectTidyUp, as PTXprint's reset of the copyright applies it."""
    t = re.sub("</?p>", "", t)
    t = re.sub(r"\([cC]\)", "©", t)
    t = re.sub(r"\([rR]\)", "®", t)
    return re.sub(r"\([tT][mM]\)", "™", t)


def asset_list(folder):
    """The bundled PDFs in PTXprint's PDFassets/<folder>, stored as PTXprint stores them."""
    base = os.path.join(ptx_paths.pdfassets_dir(headless.PTX_LIB), folder)
    names = sorted((n for n in os.listdir(base) if n.lower().endswith(".pdf")), key=str.lower) \
        if os.path.isdir(base) else []
    return [{"name": os.path.splitext(n)[0], "stored": f"${{pdfassets}}/{folder}/{n}"} for n in names]


def cmd_project_defaults(req):
    """What PTXprint's reset buttons put back (from the project's Paratext settings and PTXprint's own
    defaults), the bundled PDFs, the project's Bible modules and PTXprint's front matter templates."""
    pdir, _ = resolve_project(req)
    prepare_engine()
    from ptxprint.ptsettings import ParatextSettings
    pts = ParatextSettings(pdir)
    config = str(req.get("config") or "Default")
    cp = read_cfg("" if re.search(r'[\\/:*?"<>|]', config) else
                  os.path.join(pdir, "shared", "ptxprint", config, "ptxprint.cfg"))
    copyright = pts.get("Copyright", "")
    diglot = as_bool(cfg_get(cp, "document", "ifdiglot", "False"))
    modules = []
    for d in ("Modules", "_Modules"):         # gtkview.py onSelectModuleClicked
        folder = os.path.join(pdir, d)
        if os.path.isdir(folder):
            modules += [{"name": n, "stored": f"${{prjdir}}/{d}/{n}"}
                        for n in sorted(os.listdir(folder), key=str.lower)
                        if n.lower().endswith(".sfm") and os.path.isfile(os.path.join(folder, n))]
    pkg = os.path.join(headless.PTX_LIB, "ptxprint")
    return {
        # gtkview.py fillCopyrightDetails: Settings.xml's Copyright, tidied; empty when there is none
        "copyright": tidy_copyright(copyright) if copyright else "",
        # gtkview.py onResetFNcallersClicked / onResetXRcallersClicked: the project's (LDML), else PTXprint's
        "fnCallersProject": re.sub(" ", ",", pts.get("footnotes", "")), "fnCallersDefault": FN_CALLERS_DEFAULT,
        "xrCallersProject": re.sub(" ", ",", pts.get("crossrefs", "")), "xrCallersDefault": XR_CALLERS_DEFAULT,
        "colophon": gtkview_constant("_defaultDigColophon" if diglot else "_defaultColophon"),
        "tabGroups": TAB_GROUPS_DEFAULT,
        "modules": modules,
        "pdfAssets": {"watermarks": asset_list("watermarks"), "borderArt": asset_list("border-art")},
        "frtTemplates": sorted(n for n in os.listdir(pkg) if re.match(r"FRTtemplate\w*\.txt$", n)),
    }


def cmd_check_path(req):
    """checkPath {path, kind}: a typed path checked as a configuration may use it (check_path), with the
    form PTXprint stores it in for this project."""
    pdir, _ = resolve_project(req)
    wd = resolve_workdir(req)
    prepare_engine()
    try:
        p = check_path(req.get("path"), req.get("kind") or "pdf", wd)
    except BridgeError as e:
        return {"ok": False, "error": str(e), "reason": str(e)}
    return {"path": p, "stored": ptx_paths.stored_form(p, real_lib(pdir, str(req.get("config") or "Default")))}


DELETE_TMP_RE = re.compile(r"\.ptxdelete-[0-9a-f]{8}$")
DELETE_RE = re.compile(r"^delete-\d{8}-\d{6}-[0-9a-f]{8}$")


def backup_time(name):
    """When a delete-<date>-<time>-<id> backup was made, from its name (a copy's own mtime is the
    original's, so a fresh backup can look old)."""
    try:
        return datetime.datetime.strptime(name[7:22], "%Y%m%d-%H%M%S").timestamp()
    except ValueError:
        return time.time()


def cmd_delete_config(req):
    """deleteConfig {config}: removes the project's shared/ptxprint/<config>/ of a saved configuration
    with no password, and nothing else. Never Default: PTXprint offers Reset for it, not Delete
    (gtkview.py _updateConfigButtons). All or nothing: the folder is renamed aside first (which fails
    while a file in it is open), then removed; if removing fails it is put back from a copy."""
    pdir, _ = resolve_project(req)
    wd = resolve_workdir(req)
    config = str(req.get("config") or "").strip()
    if not config or re.search(r'[\\/:*?"<>|]', config) or config in (".", ".."):
        raise BridgeError("Choose the configuration to delete.")
    if config.lower() == "default":
        raise BridgeError("PTXprint never deletes the Default configuration. Use Reset to go back to PTXprint's "
                          "defaults for it.")
    shared = os.path.join(pdir, "shared", "ptxprint")
    names = {d.lower(): d for d in (os.listdir(shared) if os.path.isdir(shared) else [])
             if not DELETE_TMP_RE.search(d) and os.path.isfile(os.path.join(shared, d, "ptxprint.cfg"))}
    name = names.get(config.lower())
    if not name:
        raise BridgeError(f"There is no saved configuration called “{config}” in this project.")
    folder = os.path.join(shared, name)
    if (is_link(folder) or is_link(shared) or is_link(os.path.dirname(shared))
            or not path_inside(os.path.realpath(pdir), os.path.realpath(folder))):
        raise BridgeError(f"“{name}” was not deleted: its folder is a link to somewhere else.")
    if cfg_get(read_cfg(os.path.join(folder, "ptxprint.cfg")), "config", "pwd", ""):
        raise BridgeError(f"“{name}” is locked with a password in PTXprint, so it can't be deleted here.")
    for d in os.listdir(shared):             # left by a delete stopped half-way
        if DELETE_TMP_RE.search(d) and not is_link(os.path.join(shared, d)):
            shutil.rmtree(os.path.join(shared, d), ignore_errors=True)
    for d in os.listdir(wd):
        if DELETE_RE.match(d) and time.time() - backup_time(d) > STALE_SAVE_SECS:
            shutil.rmtree(os.path.join(wd, d), ignore_errors=True)
    held = (f"“{name}” was not deleted: one of its files is open in another program, such as PTXprint. "
            f"Close that program, then try again.")
    backup = os.path.join(wd, datetime.datetime.now().strftime("delete-%Y%m%d-%H%M%S-") + secrets.token_hex(4))
    try:
        shutil.copytree(folder, backup)
    except OSError as e:
        shutil.rmtree(backup, ignore_errors=True)
        raise BridgeError(f"“{name}” was not deleted: its files could not be read ({e.strerror or e}).")
    aside = f"{folder}.ptxdelete-{secrets.token_hex(4)}"
    try:
        try:
            REPLACE(folder, aside)
        except OSError:
            raise BridgeError(held)
        try:
            os.remove(os.path.join(aside, "ptxprint.cfg"))     # first, so a leftover is never listed
            shutil.rmtree(aside)
        except OSError:
            shutil.rmtree(aside, ignore_errors=True)
            try:
                if os.path.isdir(aside):        # what is left goes back where it was, then the rest
                    REPLACE(aside, folder)
                shutil.copytree(backup, folder, dirs_exist_ok=True)
            except OSError:
                raise BridgeError(f"“{name}” is only partly deleted: some of its files are open in another "
                                  f"program. Close that program, then delete it again.")
            raise BridgeError(held)
    finally:
        shutil.rmtree(backup, ignore_errors=True)
    return {"deleted": name, "message": f"Deleted configuration “{name}”."}


# ---------------------------------------------------------------- plain-English messages

def translate(texlog, output, status_file, fams, saved=False):
    """Returns (warnings, errors) in plain English from the XeTeX log and PTXprint's output."""
    warnings, errors = [], []
    missing_fonts = []
    for m in re.finditer(r"^! Font \\\S+?=\s*\"?([^\":/\]]+?)(?:[:/][^\"]*)?\"? (?:at [\d.]+pt )?not loadable", texlog, re.M):
        name = m.group(1).strip()
        if name.startswith("["):
            name = os.path.splitext(os.path.basename(name[1:]))[0]
        if name not in missing_fonts:
            missing_fonts.append(name)
    for name in missing_fonts:
        errors.append(f"The font \u201c{name}\u201d used by this PTXprint configuration is not installed on this "
                      f"computer. Install it, or choose a different font in Body text (regular), then click "
                      f"Create PDF or Update PDF again.")
    m = re.search(r"^xdvipdfmx:fatal: (.*)$", texlog + "\n" + output, re.M)
    if m:
        errors.append("The PDF could not be made because a font could not be embedded in it "
                      f"({m.group(1).strip()}). Choose a different font.")
    if not missing_fonts:
        for m in re.finditer(r"^! (.+)$", texlog, re.M):
            msg = m.group(1).strip()
            where = re.search(r"^l\.(\d+) (.*)$", texlog[m.end():m.end() + 2000], re.M)
            loc = f" (near: {where.group(2).strip()[:80]})" if where else ""
            if "Emergency stop" in msg or "job aborted" in msg:
                continue
            errors.append(f"XeTeX stopped with an error: {msg}{loc}.")
            break
    try:
        from ptxprint.texlog import findMissingChars, readUnderfills, shorten_ranges
    except Exception:
        findMissingChars = readUnderfills = shorten_ranges = None
    if findMissingChars:
        for font, chars in findMissingChars(texlog).items():
            items = sorted(chars.items(), key=lambda kv: -kv[1][0])
            listed = ", ".join(f"{c} (U+{ord(c):04X})" for c, _ in items[:8])
            more = f" and {len(items) - 8} more" if len(items) > 8 else ""
            books = sorted({b for _, (_, bks) in items for b in bks})
            inb = f" in {', '.join(books)}" if books else ""
            warnings.append({"level": "warn", "message":
                             f"The font \u201c{font}\u201d has no letters for {len(items)} character(s) used{inb}: "
                             f"{listed}{more}. They will be missing from the PDF. Choose a font that covers them."})
    if readUnderfills and status_file:
        pages = sorted({u[0] for u in readUnderfills(status_file) if u[0] > 0})
        if pages:
            warnings.append({"level": "info", "message":
                             f"{len(pages)} page(s) are not completely filled: {shorten_ranges(pages)}."})
    over = len(re.findall(r"^Overfull \\hbox", texlog, re.M))
    if over:
        warnings.append({"level": "info", "message":
                         f"{over} line(s) are slightly too wide for their column."})
    for m in re.finditer(r"Faulty change line found in (.+?) at line (\d+)", output):
        warnings.append({"level": "warn", "message":
                         f"Line {m.group(2)} of {os.path.basename(m.group(1))} is not a valid change rule, so it was skipped."})
    for m in re.finditer(r"Can't find config (\S+) in project", output):
        errors.append(f"The configuration \u201c{m.group(1)}\u201d was not found.")
    for m in re.finditer(r"Diglot project or configuration not found: \S+ is project (\S+) \(configuration ([^)]*)\)", output):
        errors.append(f"This is a diglot configuration (two texts side by side). It needs the project "
                      f"\u201c{m.group(1)}\u201d (configuration \u201c{m.group(2)}\u201d), which is not available here. "
                      f"Choose a different configuration.")
    if re.search(r"Missing font \(", output):       # PTXprint's check before XeTeX runs
        errors.append(NO_FONT_SAVED if saved else NO_FONT)
    if not errors:      # PTXprint's own one-line summary, if it gave one
        m = re.search(r"^Status:\s*(.+)$", output, re.M)
        if m:
            errors.append(f"PTXprint could not make the PDF: {m.group(1).strip()}")
    if re.search(r"Warning: Could not locate decorative PDF", output):
        warnings.append({"level": "warn", "message": "A watermark or decoration file could not be found, so it was left out."})
    return warnings, errors


# ---------------------------------------------------------------- main

BRIDGE_JOB = None      # held open for the bridge's lifetime; see main()

COMMANDS = {"listConfigs": cmd_list_configs, "listFonts": cmd_list_fonts, "typeset": cmd_typeset,
            "openPdf": cmd_open_pdf, "fontCoverage": cmd_font_coverage, "saveConfig": cmd_save_config,
            "openFolder": cmd_open_folder, "copyPdf": cmd_copy_pdf, "projectDefaults": cmd_project_defaults,
            "checkPath": cmd_check_path, "deleteConfig": cmd_delete_config, "checkRange": cmd_check_range,
            "checkCallers": cmd_check_callers}
# Commands whose child processes must die with the bridge (not openPdf or openFolder: the viewer and
# File Explorer must outlive it).
# saveConfig too: a save stopped before copying back must not leave PTXprint running on its copy.
JOB_COMMANDS = {"listConfigs", "listFonts", "typeset", "fontCoverage", "saveConfig", "projectDefaults"}

# Each area's own module in engine/bridge: its
# COMMANDS and JOB_COMMANDS are merged into these, and importing it registers its appliers in extras.py
# (ptx_apply.py imports them too). An area module imports ptx_bridge for the shared helpers.
AREA_MODULES = [
    "cmd_files",
    "cmd_pictures",
    "cmd_styles",
    "cmd_actions",
    "cmd_lock",
    "cmd_transfer",
]
# Areas may adjust a typeset run: fn(stage, run) at "request" (may change run["books"], run["chapters"]),
# "command" (run["cmd"] built, the run copy ready), "ran" (run["rc"], run["output"]; may set run["logdir"])
# and "result" (run["res"]; may set run["noExport"]).
TYPESET_HOOKS = []


def typeset_hooks(stage, run):
    for fn in TYPESET_HOOKS:
        fn(stage, run)


def load_areas():
    sys.modules.setdefault("ptx_bridge", sys.modules[__name__])     # one module, also when run as a script
    for name in AREA_MODULES:
        mod = importlib.import_module(name)
        COMMANDS.update(getattr(mod, "COMMANDS", {}))
        JOB_COMMANDS.update(getattr(mod, "JOB_COMMANDS", ()))


def main():
    headless.install_gi_stub()
    headless.add_ptxprint_path()
    load_areas()
    try:
        line = sys.stdin.readline()
        req = json.loads(line) if line.strip() else {}
        if not isinstance(req, dict):
            raise ValueError("request is not a JSON object")
    except ValueError as e:
        emit({"type": "result", "ok": False, "error": f"The request could not be read: {e}", "log": ""})
        return 0
    command = req.get("command") or (sys.argv[1] if len(sys.argv) > 1 else None)
    fn = COMMANDS.get(command)
    if fn is None:
        emit({"type": "result", "ok": False, "error": f"Unknown command {command!r}.", "log": ""})
        return 0
    if command in JOB_COMMANDS:
        # Everything the bridge starts is in this job, so stopping or killing the bridge (Stop, a new
        # run, closing the panel or Paratext) also stops PTXprint and XeTeX.
        global BRIDGE_JOB
        BRIDGE_JOB = headless.Job()
        err = BRIDGE_JOB.add_current_process()
        if err:
            sys.stderr.write(f"ptx_bridge: could not join a kill-on-close job (Windows error {err}); PTXprint "
                             f"and XeTeX may outlive a stopped run\n")
            sys.stderr.flush()
        headless.exit_when_parent_dies()
    try:
        res = fn(req)
        res.setdefault("ok", True)
    except BridgeError as e:
        res = {**e.extra, "ok": False, "error": str(e), "log": e.log}
        if e.kind or command == "typeset":
            res["kind"] = e.kind or "engine"
    except Exception as e:      # a bridge crash: still one result line, then a non-zero exit
        emit({"type": "result", "ok": False, "log": tail(traceback.format_exc()),
              "error": f"The PTXprint engine hit an internal error ({type(e).__name__}: {e}).",
              **({"kind": "engine"} if command == "typeset" else {})})
        return 1
    out = {"type": "result"}
    out.update(res)
    emit(out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
