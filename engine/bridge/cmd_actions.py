"""Publications, Help and PTXprint's action buttons, each through PTXprint's own code.

Bridge area (ptx_bridge.AREA_MODULES): commands below, the `publications` applier, and typeset hooks for
`publication` (PTXprint's -B) and `archive` (its `archive` command); `compare` is refused (no Poppler).
Actions that need PTXprint's view (missing characters, magic adjust, hyphenation list, import) run this
file as a child on a copy of the project: `cmd_actions.py [--ptx-dir <dir>]`, one JSON line on stdin, one result line.
"""
import datetime
import json
import os
import re
import secrets
import shutil
import subprocess
import sys

sys.dont_write_bytecode = True

if __name__ == "__main__":
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import ptx_apply  # noqa: F401  (handles --ptx-dir and makes PTXprint importable headless)

import extras  # noqa: E402
import ptx_bridge as pb  # noqa: E402

HELP_URL = "https://software.sil.org/ptxprint/"
ACTION_TIMEOUT = 5 * 60
ACT_RE = re.compile(r"^act-\d{8}-\d{6}-[0-9a-f]{8}$")
TIDY_SUFFIX = ".tidy"       # a work folder Tidy up is removing
YOUNG_RUN_SECS = 30 * 60      # Tidy up leaves a run folder changed this recently (a run may be going on)
MAX_PUBLICATIONS = 200
PUB_KEY_RE = re.compile(r"^[A-Za-z0-9_-]{1,100}$")      # a variable name (extras.py VAR_NAME_CHARS)
# Import settings' categories that bring in settings only (Pictures, Styles, Cover, Front + back matter and
# Custom script bring in files, which the copy keeps to itself)
IMPORT_CATEGORIES = ("c_impEverything", "c_impLayout", "c_impFontsScript", "c_impOther", "c_oth_Body",
                     "c_oth_NotesRefs", "c_oth_HeaderFooter", "c_oth_ThumbTabs", "c_oth_Advanced",
                     "c_oth_Decorate", "c_oth_Variables", "c_oth_Texpert", "c_oth_Finish")
MAX_IMPORT_BYTES = 300 * 1024 * 1024
# The settings that make PTXprint run a script on the text (project/processscript turns it on)
SCRIPT_OPTIONS = ("processscript", "selectscript", "when2processscript")
# Switches for a file of the project (relative path), which an import of settings doesn't bring in
IMPORT_FILE_SWITCHES = {"project/ifusemodstex": "shared/ptxprint/{cfg}/ptxprint-mods.tex",
                        "project/ifusemodssty": "shared/ptxprint/{cfg}/ptxprint-mods.sty",
                        "project/ifusecustomsty": "custom.sty", "project/usechangesfile": "PrintDraftChanges.txt"}



def switch_is_on(value):
    """ptxprint.cfg stores these check boxes as True / False."""
    return str(value).strip().lower() == "true"


# Create list…'s dialog: its check boxes (kept in ptxprint.cfg) and numbers (not kept: the glade's
# starting value and range)
HYPHEN_CHECKS = {"limitBooks": "c_hyphenLimitBooks", "approvedOnly": "c_hyphenApprovedWords",
                 "syllables": "c_addSyllableBasedHyphens"}
HYPHEN_NUMBERS = {"minAffix": (3, 1, 10), "minWord": (7, 3, 50), "minBlock": (9, 1, 50)}


# ---------------------------------------------------------------- publications ([publication.<pid>])

def check_pid(pid):
    if not isinstance(pid, str) or not pid.strip() or pid != pid.strip() or len(pid) > 100 \
            or re.search(r"[\[\]\r\n\t]", pid):
        raise extras.ExtrasError(f"“{str(pid)[:40]}” can't be a publication name: use up to 100 letters, numbers, "
                                 f"spaces and punctuation, without brackets.")
    return pid


@extras.applier("publications")
class PublicationsApplier(extras.Applier):
    """PTXprint's Publications tab: every publication {pid: {"__books": "RUT JON", "__select": "true",
    "maintitle": "…", …}}, the whole set (one left out is deleted), written as [publication.<pid>] by
    PTXprint's writeConfig (view.py)."""

    def check(self, value, ctx):
        if not isinstance(value, dict) or len(value) > MAX_PUBLICATIONS:
            raise extras.ExtrasError("The publications could not be read.")
        res = {}
        lower = set()
        for pid, pub in value.items():
            check_pid(pid)
            if pid.lower() in lower:
                raise extras.ExtrasError(f"A publication called “{pid}” already exists.")
            lower.add(pid.lower())
            if not isinstance(pub, dict) or len(pub) > 60:
                raise extras.ExtrasError(f"The publication “{pid}” could not be read.")
            out = {}
            for k, v in pub.items():
                key = str(k).lower()
                if not (PUB_KEY_RE.match(key.lstrip("_")) or key in ("__books", "__select")):
                    raise extras.ExtrasError(f"“{str(k)[:40]}” can't be a name in the publication “{pid}”: use "
                                             f"letters, numbers, - and _.")
                if not isinstance(v, str) or len(v) > 2000 or "\n" in v or "\r" in v:
                    raise extras.ExtrasError(f"The value of “{str(k)[:40]}” in the publication “{pid}” can't be used.")
                out[key] = v
            out.setdefault("__books", "")
            out["__select"] = "true" if out.get("__select", "false").lower() == "true" else "false"
            res[pid] = out
        return res

    def apply(self, view, value, ctx):
        view.publications = {pid: dict(pub) for pid, pub in value.items()}


def saved_publications(pdir, config):
    cp = pb.read_cfg(os.path.join(pdir, "shared", "ptxprint", config, "ptxprint.cfg"))
    return {s[len("publication."):]: dict(cp.items(s, raw=True)) for s in cp.sections() if s.startswith("publication.")}


def publication_books(text):
    """Book codes in a publication's books (PTXprint's parseBookList), in canon order."""
    from ptxprint.utils import parseBookList
    refs, err = parseBookList(text or "")
    if err is not None or refs is None or not len(refs):
        raise pb.BridgeError(f"The publication's books can't be printed: {err or 'no books are given'}.")
    codes, canon = [], pb.canon_books()
    for r in refs:
        first, last = getattr(r, "first", r), getattr(r, "last", r)
        a = canon.index(first.book) if first.book in canon else -1
        b = canon.index(last.book) if last.book in canon else -1
        for bk in (canon[a:b + 1] if 0 <= a <= b else [first.book, last.book]):
            if bk not in codes:
                codes.append(bk)
    return codes


# ---------------------------------------------------------------- typeset hooks

def file_label(name):
    """A publication's name as part of a file name: characters Windows refuses become _."""
    text = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "_", name).strip(" .")
    return text[:60].rstrip(" .") or "publication"


def export_extra(run, src, name, what="It"):
    """Puts a file the run made in the project's export folder, with the export folder's checks.
    {exportPath, exportName, exportDir, documentsDir} or {exportError}."""
    try:
        pb.progress("finish", f"Putting a copy in {pb.EXPORTS_LABEL}")
        folder = os.path.join(pb.documents_dir(), pb.EXPORTS_DIRNAME, run["prj"])
        if not os.path.isdir(os.path.dirname(os.path.dirname(folder))):
            raise OSError(f"the Documents folder {os.path.dirname(os.path.dirname(folder))} doesn't exist")
        for _ in range(2):      # again after making it: a folder on the way may be a link
            why = pb.write_folder_problem(folder, run["wd"], run["pdir"])
            if why:
                raise OSError(f"PTXprint won't write there because {why} ({folder})")
            os.makedirs(folder, exist_ok=True)
        pb.sweep_export_temps(folder)
        path = pb.place_export(src, folder, name)
        return {"exportPath": path, "exportName": os.path.basename(path), "exportDir": folder,
                "documentsDir": pb.documents_dir()}
    except Exception as e:
        reason = (e.strerror or str(e)) if isinstance(e, OSError) else f"{type(e).__name__}: {e}"
        return {"exportError": f"{what} was made, but it could not be put in {pb.EXPORTS_LABEL}: {reason}."}


def archive_info(run):
    """The archive PTXprint made, put in the export folder: {bytes, exportPath…} or {bytes, exportError}
    (which says where it is left); None if there is no archive."""
    import zipfile
    zp = run["archivePath"]
    if not os.path.isfile(zp) or not zipfile.is_zipfile(zp):
        return None
    now = datetime.datetime.now()
    info = {"bytes": os.path.getsize(zp)}
    info.update(export_extra(run, zp, f"{run['prj']}-{run['config']}PTXprintArchive_{now:%Y-%m-%d}_{now:%H%M}.zip",
                             "The archive"))
    if "exportError" in info:
        # The work folder is cleared by Tidy up and by later PDFs: the user must move it
        info["path"] = zp
        info["exportError"] += (f" It is at {zp}: copy it somewhere safe before you click Tidy up or "
                                f"make another PDF.")
    return info


def typeset_hook(stage, run):
    req = run["req"]
    if stage == "request":
        pub, arch = req.get("publication"), req.get("archive")
        if req.get("compare") is not None:
            # PTXprint compares PDFs by drawing their pages with Poppler and cairo, which the bundled
            # engine doesn't include (pdf/pdfdiff.py pdfimages)
            raise pb.BridgeError("Compare PDFs is not available here: PTXprint needs Poppler to compare PDFs.")
        if pub is not None and arch:
            raise pb.BridgeError("A publication and Create archive can't be done in the same run.")
        if pub is not None:
            if not isinstance(pub, str):
                raise pb.BridgeError("The publication could not be read.")
            pubs = extras.check_extras((req.get("extras") or {}), {"projectDir": run["pdir"],
                                                                    "config": run["config"]}).get("publications")
            pubs = pubs if pubs is not None else saved_publications(run["pdir"], run["config"])
            if pub not in pubs:
                raise pb.BridgeError(f"There is no publication called “{pub}” in this layout.")
            books = pubs[pub].get("__books", "").strip()
            if books and not re.search(r"[\\/.]", books):
                codes = publication_books(books)
                # PTXprint prints the books of a range that the project has, and skips the others
                have = pb.book_files(run["pdir"])
                run["books"], run["chapters"] = [b for b in codes if b in have], None
                run["leftOut"] = [b for b in codes if b not in have]
                if not run["books"]:
                    raise pb.BridgeError(f"“{pub}” can't be printed: this project has none of its books "
                                         f"({', '.join(codes[:8])}{'…' if len(codes) > 8 else ''}).")
            else:
                raise pb.BridgeError(f"“{pub}” can't be printed here: its books are not a list of books.")
            run["publication"] = pub
        if arch:
            run["archive"] = True
    elif stage == "command":
        cmd = run["cmd"]
        if run.get("publication"):
            i = cmd.index("-b")
            cmd[i:i + 2] = [f"-B={run['publication']}"]      # "=": a name starting with - is not an option
            # PTXprint's -B path skips the command line's "no custom scripts" switch: off in the copy
            pb.set_cfg_values(run["cfgpath"], {("project", "processscript"): "False"})
        if run.get("archive"):
            run["archivePath"] = os.path.join(run["run_dir"], f"{run['prj']}-{run['config']}PTXprintArchive.zip")
            cmd[-1:-1] = ["-o", run["archivePath"]]
            cmd.append("archive")
    elif stage == "ran" and run.get("publication"):
        base = os.path.join(run["dest"], "local", "ptxprint", run["config"])
        subs = [os.path.join(base, d) for d in (os.listdir(base) if os.path.isdir(base) else [])
                if d.startswith("pbuild") and os.path.isdir(os.path.join(base, d))]
        if subs:
            run["logdir"] = max(subs, key=os.path.getmtime)     # MultiPrint's worker folder
    elif stage == "failed":
        # PTXprint's command line makes the archive even when the PDF failed (main.py)
        if run.get("archive"):
            run["res"]["archive"] = archive_info(run)
    elif stage == "result":
        res, pdf = run["res"], run["pdf"]
        if run.get("publication"):
            # Named for the publication (two publications may print the same books)
            res["publication"] = run["publication"]
            run["noExport"] = True
            if run.get("leftOut"):
                res.setdefault("warnings", []).append({"level": "info", "message": (
                    f"Left out, because this project has no file for them: {', '.join(run['leftOut'])}.")})
            now = datetime.datetime.fromtimestamp(os.path.getmtime(pdf))
            res.update(export_extra(run, pdf, f"{run['prj']}_{file_label(run['publication'])}_{now:%Y-%m-%d}_"
                                              f"{now:%H%M}.pdf", "The PDF"))
        if run.get("archive"):
            run["noExport"] = True
            info = archive_info(run)
            if not info:
                raise pb.BridgeError("PTXprint could not make the archive.", pb.tail(run.get("output") or ""))
            res["archive"] = info


pb.TYPESET_HOOKS.append(typeset_hook)


def cmd_create_archive(req):
    """createArchive {config, books, chapters?, settings, overrides, extras}: PTXprint's command line
    `archive` (createArchive after printing again) on a run copy; the zip goes to the export folder."""
    r = dict(req, archive=True, returnPdf=False)
    r.pop("publication", None)
    res = pb.cmd_typeset(r)
    if not res.get("ok", True):
        if not res.get("archive"):
            return res
        # The PDF failed but PTXprint made the archive, as its command line does: give the archive, say why
        return {"archive": res["archive"], "pdfError": res.get("error") or "PTXprint could not make the PDF.",
                "warnings": res.get("warnings", []), "log": res.get("log")}
    return {"archive": res.get("archive"), "warnings": res.get("warnings", []), "pages": res.get("pages")}


# ---------------------------------------------------------------- help: report, tidy up, help link

def checked_config(req, pdir):
    """The request's configuration name (Default if none): a name PTXprint can have, saved in the project."""
    config = req.get("config") or "Default"
    if not isinstance(config, str) or re.search(r'[\\/:*?"<>|]', config) or config in (".", ".."):
        raise pb.BridgeError(f"{str(config)!r} is not a valid configuration name.")
    if config != "Default" and not os.path.isfile(os.path.join(pdir, "shared", "ptxprint", config, "ptxprint.cfg")):
        raise pb.BridgeError(f"The project has no saved PTXprint configuration called “{config}”.")
    return config


def newest_run(wd, prj, config=None):
    runs = sorted((d for d in os.listdir(wd) if pb.RUN_RE.match(d)), reverse=True) if os.path.isdir(wd) else []
    for d in runs:
        base = os.path.join(wd, d, "projects", prj, "local", "ptxprint")
        if os.path.isdir(base) and (config is None or os.path.isdir(os.path.join(base, config))):
            return os.path.join(wd, d)
    return None


def report_text(html):
    """PTXprint's typesetting report (HTML) as plain text, read-only: headings, rows and messages."""
    import html as htmllib
    t = re.sub(r"(?is)<(script|style|svg)\b.*?</\1>", "", html)
    t = re.sub(r"(?is)<h[1-6][^>]*>", "\n\n## ", t)
    t = re.sub(r"(?i)</(p|div|tr|li|h[1-6]|table|details|summary)>|<br\s*/?>", "\n", t)
    t = re.sub(r"(?i)</t[dh]>", "\t", t)
    t = htmllib.unescape(re.sub(r"(?s)<[^>]+>", "", t))
    lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in t.splitlines()]
    out = []
    for ln in lines:
        if ln or (out and out[-1]):
            out.append(ln)
    return "\n".join(out).strip()[:200000]


def cmd_typeset_report(req):
    """typesetReport {config}: the report PTXprint wrote at the end of the last run (its run folder),
    as text. Reads only."""
    pdir, prj = pb.resolve_project(req)
    wd = pb.resolve_workdir(req)
    config = checked_config(req, pdir)
    run = newest_run(wd, prj, config)
    if not run:
        return {"ok": False, "error": "There is no report yet: make the PDF first, with Create PDF."}
    base = os.path.join(run, "projects", prj, "local", "ptxprint", config)
    htmls = []
    for d, _, names in os.walk(base):
        htmls += [os.path.join(d, n) for n in names if n.lower().endswith(".html")]
    if not htmls:
        return {"ok": False, "error": "PTXprint made no report in the last run. Make the PDF again, then try again."}
    path = max(htmls, key=os.path.getmtime)
    with open(path, encoding="utf-8", errors="replace") as f:
        text = report_text(f.read())
    made = datetime.datetime.fromtimestamp(os.path.getmtime(path))
    return {"text": text, "name": os.path.basename(path), "made": made.strftime("%Y-%m-%d %H:%M")}


def folder_bytes(path):
    n = 0
    for d, _, names in os.walk(path):
        for f in names:
            try:
                n += os.path.getsize(os.path.join(d, f))
            except OSError:
                pass
    return n


def remove_unused(path):
    """Removes a work folder unless a program is working in it: it is renamed first, which Windows
    refuses while a process has its current folder or an open file anywhere inside (a run going on in
    another project's dialog). False if it is still there."""
    gone = path + TIDY_SUFFIX
    try:
        os.rename(path, gone)
    except OSError:
        return False
    shutil.rmtree(gone, ignore_errors=True)
    return not os.path.exists(gone)


def run_keys(wd, run):
    """The (project, configuration) pairs a run folder holds output for."""
    keys = set()
    projects = os.path.join(wd, run, "projects")
    try:
        for prj in os.listdir(projects):
            base = os.path.join(projects, prj, "local", "ptxprint")
            if os.path.isdir(base):
                keys.update((prj, c) for c in os.listdir(base) if os.path.isdir(os.path.join(base, c)))
    except OSError:
        pass
    return keys


def folder_age(path):
    """Seconds since anything at the top of a work folder changed (a run writes its log there as it goes)."""
    newest = 0
    try:
        newest = os.path.getmtime(path)
        for n in os.listdir(path):
            newest = max(newest, os.path.getmtime(os.path.join(path, n)))
    except OSError:
        pass
    return pb.time.time() - newest


def removable_runs(wd, runs):
    """The run folders Tidy up may remove: not the newest run of any project and configuration (the
    Typesetting report reads it), and not one changed in the last YOUNG_RUN_SECS (it may be running)."""
    claimed, res = set(), []
    for d in sorted(runs, reverse=True):
        keys = run_keys(wd, d)
        if folder_age(os.path.join(wd, d)) < YOUNG_RUN_SECS or keys - claimed:
            claimed |= keys
        else:
            res.append(d)
    return res


def cmd_tidy_up(req):
    """tidyUp: removes this extension's old work folders (all run-* but the newest of each project and
    configuration and any young one, copies left by stopped actions, and what an earlier tidy up could
    not finish), never anything in a project or the export folder, nor a folder a run is still using."""
    wd = pb.resolve_workdir(req)
    names = [d for d in os.listdir(wd) if os.path.isdir(os.path.join(wd, d))]
    runs = removable_runs(wd, [d for d in names if pb.RUN_RE.match(d)])
    old = [d for d in names if ACT_RE.match(d)
           and pb.time.time() - os.path.getmtime(os.path.join(wd, d)) > pb.STALE_SAVE_SECS]
    leftovers = [d for d in names if d.endswith(TIDY_SUFFIX)
                 and (pb.RUN_RE.match(d[:-len(TIDY_SUFFIX)]) or ACT_RE.match(d[:-len(TIDY_SUFFIX)]))]
    removed, freed, left = 0, 0, 0
    for d in runs + old + leftovers:
        p = os.path.join(wd, d)
        if pb.is_link(p):
            continue
        size = folder_bytes(p)
        if d in leftovers:
            shutil.rmtree(p, ignore_errors=True)
            done = not os.path.exists(p)
        else:
            done = remove_unused(p)
        if done:
            removed += 1
            freed += size
        else:
            left += 1
    mb = freed / (1024 * 1024)
    msg = (f"Removed {removed} old work folder{'s' if removed != 1 else ''} ({mb:.1f} MB)." if removed
           else "There was nothing to tidy up.")
    if left:
        msg += (f" {left} {'was' if left == 1 else 'were'} left: PTXprint is still using "
                f"{'it' if left == 1 else 'them'}, or a file in {'it' if left == 1 else 'them'} is open in "
                f"another program.")
    return {"removed": removed, "freedBytes": freed, "left": left, "message": msg}


def cmd_open_help(req):
    """openHelp {url}: opens PTXprint's website in the user's browser. Only that one address."""
    if req.get("url") != HELP_URL:
        raise pb.BridgeError("PTXprint only opens its own website here.")
    if pb.STARTFILE is None:
        raise pb.BridgeError("This computer can't open web pages from here.")
    pb.STARTFILE(HELP_URL)
    return {"opened": HELP_URL}


def cmd_open_archive_folder(req):
    """openArchiveFolder {path}: File Explorer on an archive this extension put in the export folder."""
    path = req.get("path")
    if not isinstance(path, str) or not path.lower().endswith(".zip"):
        raise pb.BridgeError("PTXprint only opens the folder of an archive it made.")
    real = os.path.realpath(os.path.abspath(path))
    if not real.lower().endswith(".zip") or not pb.path_inside(os.path.realpath(pb.exports_root()), real) \
            or not os.path.isfile(real):
        raise pb.BridgeError("PTXprint only opens the folder of an archive it made.")
    try:
        pb.SELECT_IN_FOLDER(real)
    except OSError as e:
        raise pb.BridgeError(f"File Explorer could not open {os.path.dirname(real)} ({e.strerror or e}).")
    return {}


# ---------------------------------------------------------------- actions on PTXprint's view (child)

def action_dir(wd):
    for d in os.listdir(wd):        # left by a stopped action
        p = os.path.join(wd, d)
        try:
            if ACT_RE.match(d) and pb.time.time() - os.path.getmtime(p) > pb.STALE_SAVE_SECS:
                shutil.rmtree(p, ignore_errors=True)
        except OSError:
            pass
    return os.path.join(wd, datetime.datetime.now().strftime("act-%Y%m%d-%H%M%S-") + secrets.token_hex(4))


def view_action(req, action, args, full_copy=False):
    """Runs `action` in a child on PTXprint's headless view of a copy of the project with the request's
    unsaved settings and extras. Returns (child result, copy folder, work folder of the action)."""
    pdir, prj = pb.resolve_project(req)
    wd = pb.resolve_workdir(req)
    state = pb.state_dirs(wd)
    pb.prepare_engine()
    config = checked_config(req, pdir)
    books = [str(b).strip().upper() for b in (req.get("books") or [])]
    have = pb.book_files(pdir)
    if not books:
        books = [b for b in pb.config_summary(pb.read_cfg(os.path.join(pdir, "shared", "ptxprint", config,
                                                                         "ptxprint.cfg")))["books"] if b in have]
    bad = [b for b in books if not pb.BOOK_RE.match(b) or b not in have]
    if bad:
        raise pb.BridgeError(f"The project has no file for {', '.join(bad)}.")
    svals = pb.build_settings(req.get("settings"), pdir, config, wd)
    ex = pb.checked_extras(req.get("extras"), pdir, config)
    work = action_dir(wd)
    projects = os.path.join(work, "projects")
    os.makedirs(projects)
    try:
        dest = (pb.copy_for_save(pdir, prj, projects) if full_copy
                else pb.copy_project(pdir, prj, projects, books, config))
        cfgdir = os.path.join(dest, "shared", "ptxprint", config)
        os.makedirs(cfgdir, exist_ok=True)
        cfgpath = os.path.join(cfgdir, "ptxprint.cfg")
        cp = pb.read_cfg(cfgpath)
        ov = {}
        family = (req.get("overrides") or {}).get("fontFamily")
        if family:
            ov["fontFamily"] = family
        elif not pb.regular_font(cp) and not pb.locked_font(cfgdir):
            ov["fontFamily"] = pb.project_default_font(pdir)
        vals = {}
        if ov.get("fontFamily"):
            vals, _ = pb.build_overrides(cp, ov, pb.list_installed_fonts(state, pdir))
        vals.update(svals)
        if vals:
            pb.set_cfg_values(cfgpath, vals)
        tmp = os.path.join(work, "tmp")
        os.makedirs(tmp)
        cmd = [sys.executable, "-I", "-X", "utf8", os.path.abspath(__file__)]
        if pb.headless.PTX_DIR != pb.headless.DEFAULT_PTX_DIR:
            cmd += ["--ptx-dir", pb.headless.PTX_DIR]
        request = {"action": action, "args": args, "projectDir": dest, "config": config, "books": books,
                   "macros": pb.headless.MACROS_DIR, "extras": ex, "areas": pb.AREA_MODULES}
        try:
            output = pb.run_save_child(cmd, tmp, pb.child_env(state, tmp), (json.dumps(request) + "\n").encode("utf-8"),
                                       ACTION_TIMEOUT)
        except subprocess.TimeoutExpired:
            raise pb.BridgeError("PTXprint took too long and was stopped.")
        output = output.decode("utf-8", errors="replace")
        res = pb.child_result(output)
        if not res or not res.get("ok"):
            raise pb.BridgeError((res or {}).get("error") or "PTXprint could not do that.",
                                 (res or {}).get("log") or pb.tail(output))
        return res, dest, work, pdir, prj
    except BaseException:
        shutil.rmtree(work, ignore_errors=True)
        raise


def cmd_find_missing_chars(req):
    """findMissingChars {config, books, settings, overrides, extras}: view.py onFindMissingCharsClicked
    (characters in the books that the regular font lacks), for Missing characters as a draft."""
    res, _, work, _, _ = view_action(req, "missing", {})
    shutil.rmtree(work, ignore_errors=True)
    return {k: res[k] for k in ("missing", "value", "codes", "font")}


def cmd_magic_adjust(req):
    """magicAdjust {which: spacing|top|bottom, …}: gtkview.py onMagicAdjustClicked's new value."""
    which = req.get("which")
    if which not in ("spacing", "top", "bottom"):
        raise pb.BridgeError("Choose line spacing, top margin or bottom margin.")
    res, _, work, _, _ = view_action(dict(req, books=req.get("books") or []), "magic", {"which": which})
    shutil.rmtree(work, ignore_errors=True)
    return {k: res.get(k) for k in ("key", "value", "lines", "changed", "label", "also")}


def copy_in_shared(src, pdir, name, seen):
    """Puts src at the project's shared/ptxprint/<name> through a temporary file and os.replace, unless
    another program changed that file since `seen` (its sha256 when the work started; None: no file)."""
    made = []
    sdir = pb.plain_folder(os.path.realpath(pdir), ["shared", "ptxprint"], made)
    target = os.path.join(sdir, name)
    if pb.is_link(target) or os.path.isdir(target):
        raise pb.BridgeError(pb.LINKED_FOLDER.replace("Nothing was saved", "Nothing was written"))
    tmp = f"{target}.ptxsave-{secrets.token_hex(8)}.tmp"
    try:
        with open(src, "rb") as inf, open(tmp, "xb") as outf:
            shutil.copyfileobj(inf, outf)
            outf.flush()
            os.fsync(outf.fileno())
        if pb.file_hash(target) != seen:
            raise pb.BridgeError(f"{name} was not written: another program (such as PTXprint or Send/Receive) "
                                 f"changed it meanwhile. Those changes were kept. Try again.")
        if not pb.swap(tmp, target, sdir):
            raise pb.BridgeError(f"{name} could not be written. Another program, such as PTXprint, may have it "
                                 f"open. Close that program, then try again.")
    finally:
        pb.remove_quietly(tmp)
        for d in reversed(made):
            if not os.listdir(d):
                os.rmdir(d)


def hyphen_options(value):
    """Create list…'s options {limitBooks, approvedOnly, syllables: bool; minAffix, minWord, minBlock:
    whole numbers in the glade's ranges}; those not given come from the configuration (check boxes)
    or the glade (numbers)."""
    if value is None:
        return {}
    if not isinstance(value, dict) or set(value) - set(HYPHEN_CHECKS) - set(HYPHEN_NUMBERS):
        raise pb.BridgeError("The hyphenation list options could not be read.")
    res = {}
    for k, v in value.items():
        if k in HYPHEN_CHECKS:
            if not isinstance(v, bool):
                raise pb.BridgeError("The hyphenation list options could not be read.")
        else:
            _, lo, hi = HYPHEN_NUMBERS[k]
            if not isinstance(v, int) or isinstance(v, bool) or not lo <= v <= hi:
                raise pb.BridgeError(f"Use a whole number from {lo} to {hi}.")
        res[k] = v
    return res


def cmd_hyphen_list(req):
    """hyphenList {config, books, settings, options, …}: PTXprint's Create list… (hyphen.py fromPTXFile)
    on a private copy; only shared/ptxprint/hyphen-<prj>.tex is copied into the project."""
    pdir, prj = pb.resolve_project(req)
    options = hyphen_options(req.get("options"))
    name = f"hyphen-{prj}.tex"
    seen = pb.file_hash(os.path.join(pdir, "shared", "ptxprint", name))
    res, dest, work, _, _ = view_action(req, "hyphen", {"options": options, "realDir": pdir}, full_copy=True)
    try:
        made = os.path.join(dest, "shared", "ptxprint", name)
        written = res.get("written") and os.path.isfile(made) and pb.file_hash(made) != seen
        if written:
            copy_in_shared(made, pdir, name, seen)
        return {"written": bool(written), "unchanged": bool(res.get("written")) and not written,
                "title": res.get("title"), "message": res.get("message"),
                "syllablesUnavailable": bool(res.get("syllablesUnavailable")),
                "file": f"shared/ptxprint/{name}" if written else None}
    finally:
        shutil.rmtree(work, ignore_errors=True)


def check_import_source(src, pdir):
    """{"config": name} (another configuration of this project) or {"path": full path to a .zip, .pdf or
    ptxprint.cfg}: (kind, path)."""
    if not isinstance(src, dict):
        raise pb.BridgeError("Choose where to import the settings from.")
    if src.get("config"):
        name = str(src["config"])
        folder = os.path.join(pdir, "shared", "ptxprint", name)
        if name in (".", "..") or re.search(r'[\\/:*?"<>|]', name) or not os.path.isfile(os.path.join(folder, "ptxprint.cfg")):
            raise pb.BridgeError(f"This project has no saved configuration called “{name}”.")
        return "folder", folder
    if not isinstance(src.get("path") or "", str):
        raise pb.BridgeError("Choose where to import the settings from.")
    text = pb.unquote_target(src.get("path") or "")
    if not text:
        raise pb.BridgeError("Type the full path of a PTXprint archive (.zip), a PDF PTXprint made, or a "
                             "ptxprint.cfg file.")
    if not re.match(r"^[A-Za-z]:[\\/]", text) or text.startswith(("\\\\", "//")):
        raise pb.BridgeError("Type a full path that starts with a drive letter, such as C:\\.")
    if pb.is_network_drive(text):
        raise pb.BridgeError("PTXprint can't read settings from a network folder here: copy the file to this "
                             "computer first.")
    if not os.path.isfile(text):
        raise pb.BridgeError(f"There is no file at that path: {text}")
    ext = os.path.splitext(text)[1].lower()
    if ext not in (".zip", ".pdf", ".cfg"):
        raise pb.BridgeError("Choose a PTXprint archive (.zip), a PDF PTXprint made, or a ptxprint.cfg file.")
    if ext == ".cfg" and os.path.basename(text).lower() != "ptxprint.cfg":
        raise pb.BridgeError("PTXprint reads settings from a file called ptxprint.cfg: choose that file.")
    if os.path.getsize(text) > MAX_IMPORT_BYTES:
        raise pb.BridgeError("That file is too large to import settings from.")
    return ext[1:], os.path.realpath(text)


def cmd_import_settings(req):
    """importSettings {config, source, categories}: PTXprint's Import settings (view.py importConfig, its
    category choices) on a copy; the settings it changed come back as unsaved changes. Writes nothing."""
    pdir, _ = pb.resolve_project(req)
    import cmd_transfer
    kind, path = check_import_source(req.get("source"), cmd_transfer.source_project_dir(req, pdir))
    cats = req.get("categories")
    if not isinstance(cats, list) or not cats or any(not isinstance(c, str) or c not in IMPORT_CATEGORIES
                                                     for c in cats):
        raise pb.BridgeError("Choose what to import.")
    config = checked_config(req, pdir)
    res, _, work, _, _ = view_action(dict(req, books=req.get("books") or []), "import",
                                     {"kind": kind, "path": path, "categories": cats}, full_copy=True)
    shutil.rmtree(work, ignore_errors=True)
    offered = pb.setting_keys()
    changed = res.get("settings") or {}
    wd = pb.resolve_workdir(req)
    settings, refused = {}, []
    for k, v in changed.items():
        if k not in offered or k.startswith("config/"):
            continue
        # A switch for a file the import doesn't bring in would be on with no file behind it
        needs = IMPORT_FILE_SWITCHES.get(k)
        if needs and switch_is_on(v) and not os.path.isfile(os.path.join(pdir, *needs.format(cfg=config).split("/"))):
            refused.append(k)
            continue
        try:
            pb.build_settings({k: v}, pdir, config, wd)
        except pb.BridgeError:
            refused.append(k)
            continue
        settings[k] = v
    variables = {}
    for k, v in (res.get("vars") or {}).items():
        try:
            extras.check_extras({"vars": {k: v}}, {"projectDir": pdir, "config": config})
        except extras.ExtrasError:
            refused.append(f"vars/{k}")
            continue
        variables[k] = v
    skipped = sorted(set(refused) | {k for k in changed if k not in settings and k not in refused
                                     and not re.match(r"document/font|config/|import/", k)})
    return {"settings": settings, "fontFamily": res.get("fontFamily"), "vars": variables,
            "skipped": skipped, "source": os.path.basename(path),
            "scriptNotImported": res.get("scriptNotImported") is True}


# ---------------------------------------------------------------- the child's side

def child_view(req):
    from ptxprint.main import main as ptxprint_main
    import ptx_apply
    ptx_apply.load_appliers(req.get("areas"))
    pdir, config = req["projectDir"], req["config"]
    sys.argv = ["ptxprint", "-N", "-q", "-z", "16", "-p", os.path.dirname(pdir), "-c", config,
                "-m", req["macros"], "--action", "none", os.path.basename(pdir)]
    view = ptxprint_main(retview=True)
    if view is None or view.project is None:
        raise RuntimeError("PTXprint could not open the project.")
    ptx_apply.fill_texpert_defaults(view)
    extras.apply_extras(view, req.get("extras") or {}, {"projectDir": pdir, "config": config, "mode": "typeset"})
    if req.get("books"):
        view.set("ecb_booklist", " ".join(req["books"]))
        view.set("r_book", "multiple")
    return view


def stored(view, key):
    cfg = view.createConfig()
    sec, opt = key.split("/", 1)
    return cfg.get(sec, opt, fallback=None)


def act_missing(view, args):
    font = view.get("bl_fontR")
    if font is None or font.getTtfont() is None:
        return {"ok": False, "error": "The regular font can't be read, so missing characters can't be found. "
                                      "Choose a font in Body text (regular) first."}
    missing = view.onFindMissingCharsClicked(None)
    codes = " ".join(repr(c.encode("raw_unicode_escape"))[2:-1].replace("\\\\", "\\") for c in missing)
    return {"ok": True, "missing": list(missing), "value": stored(view, "paragraph/missingchars") or "",
            "codes": codes, "font": font.name}


def act_magic(view, args):
    which = args["which"]
    key, widget = {"spacing": ("paragraph/linespacing", "s_linespacing"), "top": ("paper/topmargin", "s_topmargin"),
                   "bottom": ("paper/bottommargin", "s_bottommargin")}[which]
    if view.get("bl_fontR") is None:
        return {"ok": False, "error": "Choose a font in Body text (regular) first."}
    before = stored(view, key)
    # gtkview.py onMagicAdjustClicked
    textheight, linespacing = view.calcBodyHeight()
    lines = textheight / linespacing
    shown = float("{:.1f}".format(lines))           # the label PTXprint reads back (onBodyHeightChanged)
    whole = int(shown * 20) == int(shown) * 20      # gtkview.py colorLinesOnPage: no suggestion then
    extra = int(lines) - lines
    if extra < -0.5:
        extra += 1.
        lines += 1
    extra *= linespacing
    size_key, size_before = "paper/fontfactor", stored(view, "paper/fontfactor")
    if not whole:
        if which == "spacing":
            v = float(view.get("s_linespacing"))
            v -= (extra * 72.27 / 25.4) / (int(lines))
            view.set("s_linespacing", v)
            # Lock ratio (on unless unticked): PTXprint's onBaseLineSpacingChanged moves the font size with it
            if view.get("c_lockFontSize2Baseline"):
                view.set("s_fontsize", v * view.font2baselineRatio)
        elif which == "top":
            view.set("s_topmargin", float(view.get("s_topmargin")) - extra)
        else:
            view.set("s_bottommargin", float(view.get("s_bottommargin")) - extra)
    after = stored(view, key)
    size_after = stored(view, size_key)
    return {"ok": True, "key": key, "value": after, "lines": shown, "changed": not whole and after != before,
            "also": {size_key: size_after} if size_after != size_before else {}}


def act_hyphen(view, args):
    from ptxprint.hyphen import Hyphenation
    # gtkview.py onGenerateHyphenationListClicked: the dialog's options as chosen, else as the
    # configuration has them (check boxes) or the glade starts them (numbers)
    opts = args.get("options") or {}
    for k, widget in HYPHEN_CHECKS.items():
        if k in opts:
            view.set(widget, opts[k])
    nums = {k: opts.get(k, start) for k, (start, _, _) in HYPHEN_NUMBERS.items()}
    unavailable = False
    if not view.getScriptSnippet().isSyllableBreaking(view):
        unavailable = bool(view.get("c_addSyllableBasedHyphens"))
        view.set("c_addSyllableBasedHyphens", False)
    out = os.path.join(view.project.path, "shared", "ptxprint", f"hyphen-{view.project.prjid}.tex")
    before = os.stat(out).st_mtime_ns if os.path.isfile(out) else None
    h = Hyphenation.fromPTXFile(view, view.project.prjid, view.project.path,
                                inbooks=view.get("c_hyphenLimitBooks"),
                                addsyls=view.get("c_addSyllableBasedHyphens"),
                                strict=view.get("c_hyphenApprovedWords"),
                                hyphen="\u2011" if view.get("c_nonBreakingHyphens") else "\u2010",
                                minaffix=nums["minAffix"], minword=nums["minWord"], minblock=nums["minBlock"])
    # Written this time (PTXprint writes nothing when the list would be empty)
    written = os.path.isfile(out) and os.stat(out).st_mtime_ns != before
    # PTXprint's messages name the file it read: in the project, not in the copy
    message = h.m2.replace(str(view.project.path), args["realDir"]) if args.get("realDir") else h.m2
    return {"ok": True, "title": h.m1, "message": message, "written": written, "syllablesUnavailable": unavailable}


def act_import(view, args):
    from io import BytesIO
    from zipfile import ZipFile, ZIP_DEFLATED, BadZipFile
    from ptxprint.utils import UnzipDir, getPDFconfig
    kind, path, cats = args["kind"], args["path"], set(args["categories"])
    prefix = None
    try:
        if kind == "pdf":
            data = getPDFconfig(path)
            if not data:
                return {"ok": False, "error": f"No PTXprint settings could be read from {os.path.basename(path)}."}
            zf = ZipFile(BytesIO(data), compression=ZIP_DEFLATED)
        elif kind == "zip":
            zf = ZipFile(path)
            trials = [f for f in zf.namelist() if "ptxprint.cfg" in f and "shared" in f]  # gtkview _findProjectInArchive
            if len(trials) == 1:
                prefix = os.path.dirname(trials[0])
            elif trials:
                prefix = next((os.path.dirname(t) for t in trials
                               if re.search(rb"(?m)^\s*ifdiglot\s*=\s*True\s*$", zf.read(t))), None)
        else:
            zf = UnzipDir(os.path.dirname(path) if kind == "cfg" else path)
    except (BadZipFile, TypeError, ValueError, OSError) as e:
        return {"ok": False, "error": f"No PTXprint settings could be read from {os.path.basename(path)} ({e})."}
    cats.discard("c_oth_customScript")      # there is no such choice: a custom script never comes in
    for c in IMPORT_CATEGORIES + ("c_oth_Cover", "c_oth_FrontMatter", "c_oth_customScript", "c_impStyles",
                                  "c_impPictures", "c_oth_OverwriteFrtMatter"):
        view.set(c, c in cats, skipmissing=True)
    before = view.createConfig()
    vars_before = {k: view.getvar(k) for k in view.allvars()}
    # A custom script (a Python file or a program that PTXprint runs on every Create PDF) never comes in,
    # from any source (a PDF, a ZIP, another project or another configuration): its settings keep this
    # configuration's own values and the script file and the modules beside it are not copied
    script_blocked = []
    view._importScriptFiles = lambda *a, **k: None
    localise = view.localiseConfig

    def keep_own_script(config, *a, **k):
        if config.has_option("project", "processscript") and config.get("project", "processscript").strip().lower() in (
                "true", "1", "yes", "on"):
            script_blocked.append(True)
        for opt in SCRIPT_OPTIONS:
            if before.has_option("project", opt):
                if not config.has_section("project"):
                    config.add_section("project")
                config.set("project", opt, before.get("project", opt))
            elif config.has_section("project"):
                config.remove_option("project", opt)
        return localise(config, *a, **k)
    view.localiseConfig = keep_own_script
    view.importConfig(zf, prefix=prefix, tgtPrj=view.project, tgtCfg=view.cfgid)
    if args.get("write"):       # importSettingsInto: PTXprint has saved the copy's configuration; the bridge copies it back
        return {"ok": True, "scriptNotImported": bool(script_blocked)}
    after = view.createConfig()
    settings = {}
    for sec in after.sections():
        if sec.startswith(("vars", "publication.", "strongsvars", "diglot_")):
            continue
        for opt in after.options(sec):
            v = after.get(sec, opt)
            if before.get(sec, opt, fallback=None) != v:
                settings[f"{sec}/{opt}"] = v
    res = {"ok": True, "settings": settings, "scriptNotImported": bool(script_blocked)}
    font = settings.pop("document/fontregular", None)
    if font:
        res["fontFamily"] = font.split("|")[0].strip()
    if "c_oth_Variables" in cats or "c_impEverything" in cats:
        res["vars"] = {k: view.getvar(k) for k in view.allvars() if view.getvar(k) != vars_before.get(k)}
    return res


ACTIONS = {"missing": act_missing, "magic": act_magic, "hyphen": act_hyphen, "import": act_import}
if __name__ == "__main__":
    import cmd_transfer
    ACTIONS.update(cmd_transfer.ACTIONS)


def child_main():
    req = json.loads(sys.stdin.readline())
    from ptxprint.ptsettings import ParatextSettings
    from ptxprint.view import ViewModel
    ParatextSettings.saveAs = lambda self, fname: None
    ViewModel.triggervcs = property(lambda self: False, lambda self, v: None)
    view = child_view(req)
    res = ACTIONS[req["action"]](view, req.get("args") or {})
    sys.stdout.write("\n" + json.dumps(res, ensure_ascii=False) + "\n")
    sys.stdout.flush()


COMMANDS = {"createArchive": cmd_create_archive, "typesetReport": cmd_typeset_report, "tidyUp": cmd_tidy_up,
            "openHelp": cmd_open_help, "openArchiveFolder": cmd_open_archive_folder,
            "findMissingChars": cmd_find_missing_chars, "magicAdjust": cmd_magic_adjust,
            "hyphenList": cmd_hyphen_list, "importSettings": cmd_import_settings}
JOB_COMMANDS = {"createArchive", "findMissingChars", "magicAdjust", "hyphenList", "importSettings"}


if __name__ == "__main__":
    try:
        child_main()
    except SystemExit:
        raise
    except Exception as e:
        import traceback
        sys.stdout.write("\n" + json.dumps({"ok": False, "error": f"PTXprint could not do that ({type(e).__name__}: {e}).",
                                            "log": traceback.format_exc()[-3000:]}, ensure_ascii=False) + "\n")
        sys.exit(1)
