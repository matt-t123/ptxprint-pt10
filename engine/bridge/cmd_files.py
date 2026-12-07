"""a configuration's own text files (Advanced's Edit… buttons, View+edit, Peripherals'
front matter and variables). Commands `readConfigFiles`, `frontMatter`, `scanVars`, `readRunFiles`;
applier `files`. Only allow-listed names; the commands only read. Edits are unsaved changes: the
`files` applier writes them as PTXprint's editor saves them (gtkview.py onSaveEdits), on Save's private
copy or a run copy, inside the configuration's folder only.
"""
import datetime
import hashlib
import os
import re
import shutil

import extras
import headless
import ptx_bridge as pb

# Files in the configuration's folder that may be changed, and what PTXprint puts in a missing one when
# its Edit… button is clicked (gtkview.py onEditModsTeX, onEditPreModsTeX, onEditModsSty,
# onChangesFileClicked)
BASE = "#base:"            # in the `files` extra: "#base:<name>" = the file's sha256 when it was read
EDITABLE = ("changes.txt", "ptxprint-mods.tex", "ptxprint-premods.tex", "ptxprint-mods.sty", "FRTlocal.sfm")
# The project's files, shown but never written (custom.sty is Paratext's; PrintDraftChanges.txt is
# the whole project's)
READ_ONLY = ("PrintDraftChanges.txt", "custom.sty")
ADJ = "adjlist:"                 # adjlist:RUT = AdjLists/<book file>-<config>.adj (view.py getAdjListFilename)
MAX_FILE_CHARS = 1_000_000       # a file larger than this is shown cut short and can't be changed here
MAX_NAMES = 20
LOG_CHARS = 60000                # PTXprint shows this much of the XeTeX log (gtkview.py onViewerChangePage)
TEMPLATES = {"basic": "FRTtemplateBasic.txt", "advanced": "FRTtemplateAdvanced.txt",
             "diglot": "FRTtemplateDiglot.txt"}
ZVAR_RE = re.compile(r"(\\zvar ?\|)([a-zA-Z0-9\-]+)\\\*")      # gtkview.py rescanFRTvarsClicked
TYPE_VALUE_HERE = "<Type Value Here>"


def intro(name, prj, config):
    """PTXprint's starting text for a missing file (gtkview.py _editProcFile's intro)."""
    if name == "changes.txt":
        from ptxprint.utils import chgsHeader
        return chgsHeader
    if name == "ptxprint-mods.tex":
        return (f"% This is the .tex file specific for the {prj} project used by PTXprint.\n"
                f"% Saved Configuration name: {config}\n")
    if name == "ptxprint-premods.tex":
        return (f"% This is the preprocessing .tex file specific for the {prj} project used by PTXprint.\n"
                f"% Saved Configuration name: {config}\n")
    if name in ("ptxprint-mods.sty", "custom.sty"):
        return "# This file is currently empty\n"
    return ""


def config_name(req):
    config = str(req.get("config") or "Default")
    if re.search(r'[\\/:*?"<>|]', config) or config in (".", ".."):
        raise pb.BridgeError(f"{config!r} is not a valid configuration name.")
    return config


def adj_file(pdir, config, book):
    """view.py getAdjListFilename: <book file without extension>-<config>[-diglot]<ext>.adj."""
    fname = pb.book_files(pdir).get(book)
    if not fname:
        return None
    cp = pb.read_cfg(os.path.join(pdir, "shared", "ptxprint", config, "ptxprint.cfg"))
    cname = "-" + config + ("-diglot" if pb.as_bool(pb.cfg_get(cp, "snippets", "diglot", "False")) else "")
    doti = fname.rfind(".")
    return fname[:doti] + cname + fname[doti:] + ".adj" if doti > 0 else fname + cname + ".adj"


def read_text(path, limit=MAX_FILE_CHARS):
    """(text, truncated) as PTXprint's viewer reads it (UTF-8, bad bytes dropped, \\r\\n as \\n)."""
    with open(path, encoding="utf-8", errors="ignore") as f:
        text = f.read(limit + 1)
    return (text[:limit], True) if len(text) > limit else (text, False)


def file_path(pdir, config, name):
    """(full path, shown as, editable) for an allow-listed name, else None."""
    cfgdir = os.path.join(pdir, "shared", "ptxprint", config)
    if name in EDITABLE:
        return os.path.join(cfgdir, name), f"shared/ptxprint/{config}/{name}", True
    if name in READ_ONLY:
        return os.path.join(pdir, name), name, False
    if name.startswith(ADJ) and pb.BOOK_RE.match(name[len(ADJ):]):
        fn = adj_file(pdir, config, name[len(ADJ):])
        if fn:
            return os.path.join(cfgdir, "AdjLists", fn), f"shared/ptxprint/{config}/AdjLists/{fn}", True
    return None


def file_sha(path):
    """sha256 of a file's bytes, "" when there is none (a Save checks the file is still as it was read)."""
    try:
        with open(path, "rb") as f:
            return hashlib.sha256(f.read()).hexdigest()
    except OSError:
        return ""


def cmd_read_config_files(req):
    """{files: {name: {text, exists, editable, shownAs, intro?, truncated?}}, books, hasFrt, diglot}."""
    pdir, prj = pb.resolve_project(req)
    config = config_name(req)
    names = req.get("names") or []
    if not isinstance(names, list) or len(names) > MAX_NAMES or not all(isinstance(n, str) for n in names):
        raise pb.BridgeError("The files asked for could not be read.")
    files = {}
    for name in names:
        found = file_path(pdir, config, name)
        if found is None:
            files[name] = {"exists": False, "editable": False, "text": "", "error": "PTXprint here doesn't show that file."}
            continue
        path, shown, editable = found
        entry = {"exists": os.path.isfile(path), "editable": editable, "shownAs": shown, "text": "",
                 "sha": file_sha(path)}
        if entry["exists"]:
            entry["text"], truncated = read_text(path)
            if truncated:
                entry.update(truncated=True, editable=False)
        elif editable:
            entry["intro"] = intro(name, prj, config)
        files[name] = entry
    cp = pb.read_cfg(os.path.join(pdir, "shared", "ptxprint", config, "ptxprint.cfg"))
    books = pb.book_files(pdir)
    order = {b: i for i, b in enumerate(pb.canon_books())}
    return {"files": files, "books": sorted(books, key=lambda b: (order.get(b, 999), b)), "hasFrt": "FRT" in books,
            "diglot": pb.as_bool(pb.cfg_get(cp, "snippets", "diglot", "False"))}


def cmd_front_matter(req):
    """{text, template}: what PTXprint's Generate puts in FRTlocal.sfm (view.py generateFrontMatter
    copies the template, or the project's FRT book for "paratext")."""
    pdir, _ = pb.resolve_project(req)
    kind = str(req.get("template") or "basic")
    if kind in TEMPLATES:
        src = os.path.join(headless.PTX_LIB, "ptxprint", TEMPLATES[kind])
    elif kind == "paratext":
        fn = pb.book_files(pdir).get("FRT")
        if not fn:
            raise pb.BridgeError("This project has no FRT book in Paratext to copy.")
        src = os.path.join(pdir, fn)
    else:
        raise pb.BridgeError("PTXprint has no front matter template of that kind.")
    text, truncated = read_text(src)
    if truncated:
        raise pb.BridgeError("That front matter is too large to edit here.")
    return {"text": text, "template": kind}


def cmd_scan_vars(req):
    """{found, added}: the \\zvar|name\\* in the text, and the ones PTXprint's rescan adds to the
    variables (gtkview.py rescanFRTvarsClicked: not toctitle, not already there; value "<Type Value Here>",
    or "50" for copiesprinted)."""
    text, have = req.get("text"), req.get("vars") or {}
    if not isinstance(text, str) or len(text) > MAX_FILE_CHARS or not isinstance(have, dict):
        raise pb.BridgeError("The front matter could not be read.")
    found, added = [], {}
    for _, name in ZVAR_RE.findall(text):
        if name not in found:
            found.append(name)
        if name != "toctitle" and name not in have and name not in added:
            added[name] = "50" if name == "copiesprinted" else TYPE_VALUE_HERE
    return {"found": found, "added": added}


def run_file(folder, pattern):
    """The newest file in folder whose name matches pattern, else None."""
    if not os.path.isdir(folder):
        return None
    names = [n for n in os.listdir(folder) if re.search(pattern, n)]
    return max((os.path.join(folder, n) for n in names), key=os.path.getmtime) if names else None


def cmd_read_run_files(req):
    """{finalSfm, tex, log}: what the last Create PDF made for this configuration (and book), each
    {exists, text, made, truncated?}. Read only, from the newest run folder in the work folder."""
    pdir, prj = pb.resolve_project(req)
    config = config_name(req)
    wd = pb.resolve_workdir(req)
    book = str(req.get("book") or "").upper()
    fname = pb.book_files(pdir).get(book) if pb.BOOK_RE.match(book) else None
    runs = sorted((d for d in os.listdir(wd) if pb.RUN_RE.match(d)), reverse=True) if os.path.isdir(wd) else []
    res = {k: {"exists": False, "text": ""} for k in ("finalSfm", "tex", "log")}
    for run in runs:
        out = os.path.join(wd, run, "projects", prj, "local", "ptxprint", config)
        if not os.path.isdir(out):
            continue
        doti = fname.rfind(".") if fname else -1
        sfm = os.path.join(out, fname[:doti] + "-" + config + fname[doti:]) if doti > 0 else None
        found = {"finalSfm": sfm if sfm and os.path.isfile(sfm) else None,
                 "tex": run_file(out, r"_ptxp\.tex$"), "log": run_file(out, r"_ptxp\.log$")}
        for k, p in found.items():
            if p and not res[k]["exists"]:
                text, truncated = read_text(p, LOG_CHARS if k == "log" else MAX_FILE_CHARS)
                res[k] = {"exists": True, "text": text, "truncated": truncated,
                          "made": datetime.datetime.fromtimestamp(os.path.getmtime(p)).strftime("%Y-%m-%d %H:%M")}
        if all(v["exists"] for v in res.values()):
            break
    return res


COMMANDS = {"readConfigFiles": cmd_read_config_files, "frontMatter": cmd_front_matter, "scanVars": cmd_scan_vars,
            "readRunFiles": cmd_read_run_files}
JOB_COMMANDS = set()


def generated_from(text, ctx):
    """The template (or the project's FRT book) whose text is exactly `text`, else None."""
    cands = [os.path.join(headless.PTX_LIB, "ptxprint", t) for t in TEMPLATES.values()]
    real = ctx.get("realProjectDir") or ctx["projectDir"]
    frt = pb.book_files(real).get("FRT")
    if frt:
        cands.append(os.path.join(real, frt))
    for c in cands:
        try:
            if read_text(c, len(text) + 1)[0] == text:
                return c
        except OSError:
            pass
    return None


@extras.applier("files")
class FilesApplier(extras.Applier):
    """{"changes.txt": "text", "adjlist:RUT": "text", …}: written into the configuration's folder as
    PTXprint's editor saves them (gtkview.py onSaveEdits: UTF-8 text mode, so \\r\\n on Windows; an
    empty text is written only over a file that is there). "#base:<name>": the file's sha256 when it
    was read; a Save refuses a file that has changed since."""

    def check(self, value, ctx):
        if not isinstance(value, dict):
            raise extras.ExtrasError("The file changes could not be read.")
        res = {}
        bases = {}
        for name, text in value.items():
            if isinstance(name, str) and name.startswith(BASE):
                if not isinstance(text, str) or (text and not re.fullmatch(r"[0-9a-f]{64}", text)):
                    raise extras.ExtrasError("The file changes could not be read.")
                bases[name[len(BASE):]] = text
                continue
            if name == "custom.sty":
                raise extras.ExtrasError("custom.sty is Paratext's file: it can be viewed here, not changed.")
            if name == "PrintDraftChanges.txt":
                raise extras.ExtrasError("PrintDraftChanges.txt is the whole project's file: it can be viewed "
                                         "here, not changed.")
            if not (name in EDITABLE or (isinstance(name, str) and name.startswith(ADJ)
                                         and pb.BOOK_RE.match(name[len(ADJ):]))):
                raise extras.ExtrasError("One of the files sent can't be changed here.")
            if not isinstance(text, str) or "\x00" in text:
                raise extras.ExtrasError(f"The text of {name} could not be read.")
            if len(text) > MAX_FILE_CHARS:
                raise extras.ExtrasError(f"{name} is too large to change here.")
            res[name] = text.replace("\r\n", "\n").replace("\r", "\n")
        return {"texts": res, "bases": {n: b for n, b in bases.items() if n in res}}

    @staticmethod
    def path(view, name, config=None):
        folder = view.project.srcPath(config or view.cfgid)       # gtkview.py _locFile(name, "cfg")
        if name.startswith(ADJ):
            fn = view.getAdjListFilename(name[len(ADJ):])
            return os.path.join(folder, "AdjLists", fn) if fn else None      # None: no such book
        return os.path.join(folder, name)

    def apply(self, view, value, ctx):
        # As the private copy has it (made after the check). An adjust list of another name isn't compared
        src = ctx.get("sourceConfig") or view.cfgid
        for name, base in value["bases"].items():
            if ctx.get("mode") != "save" or (name.startswith(ADJ) and src != view.cfgid):
                continue
            path = self.path(view, name, src)
            if path and file_sha(path) != base:
                raise extras.ExtrasError(f"“{name}” was changed by another program after you started changing "
                                         f"it, so nothing was saved. On the Files tab, click Use the saved "
                                         f"file, then make your changes again.")

    def write(self, view, value, ctx):
        for name, text in value["texts"].items():
            path = self.path(view, name)
            if not path:
                continue
            if text == "" and not os.path.exists(path):
                continue
            os.makedirs(os.path.dirname(path), exist_ok=True)
            src = name == "FRTlocal.sfm" and generated_from(text, ctx)
            if src:         # an unedited Generate: the file's bytes, as PTXprint's copyfile makes it
                shutil.copyfile(src, path)
                continue
            with open(path, "w", encoding="utf-8") as f:
                f.write(text)
