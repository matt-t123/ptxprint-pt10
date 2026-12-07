"""Moving settings and projects between configurations and projects (Configuration "..." menu):
Import settings into another configuration or project, or out to a folder, Copy configuration to other
projects, and Import scripture (PTXprint's own routines on private copies; the bridge then copies back
only what changed). Commands: listProjectConfigs, listPtxprintProjects, importSettingsInto,
exportSettingsFolder, copyConfig, importScripture.

What gets written, and where (every write needs `confirmed: true`, set only after the dialog named the
projects):
- a configuration's folder (shared/ptxprint/<name>/) in the project the user chose, by the same
  all-or-nothing copy as Save (ptx_bridge.copy_back); nothing else in any project;
- exportSettingsFolder: files into a new or empty folder outside every Paratext project;
- importScripture: a new project folder in <projects>/_PTXprint/, as PTXprint does.
A test run's short list of allowed projects (ptx_bridge.test_projects) limits which projects are used.
"""
import datetime
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import time
import zipfile

sys.dont_write_bytecode = True

if __name__ == "__main__":      # the child that unpacks an imported bundle (see unpack_in_child)
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import ptx_apply  # noqa: F401  (handles --ptx-dir and makes PTXprint importable headless)

import ptx_bridge as pb  # noqa: E402

PTX_FOLDER = "_PTXprint"      # PTXprint's folder for projects only it uses (inside the Paratext projects folder)
README = ("This folder contains (downloaded) resource projects for PTXprint. These projects\n"
          "are NOT visible in Paratext, but appear in purple in the list of selectable projects \n"
          "in PTXprint. You may safely delete any projects in here that are no longer required. \n"
          "Note that this folder is NOT included in Paratext's Send/Recv operation, so if you \n"
          "have carefully crafted PTXprint settings [in the 'shared' subfolder], you will need \n"
          "to back these up yourself.\n")
ACTION_TIMEOUT = 5 * 60
MAX_TARGETS = 100
MAX_BUNDLE_BYTES = 200 * 1024 * 1024          # the .zip itself
MAX_BUNDLE_EXPANDED = 600 * 1024 * 1024       # everything in it, once unpacked (declared sizes)
MAX_BUNDLE_ENTRIES = 5000
UNPACK_TIMEOUT = 5 * 60
STAGING_PREFIX = ".import-"                   # an import is unpacked here, then renamed into place
STAGING_STALE_SECS = 60 * 60
MAX_EXPORT_BYTES = 300 * 1024 * 1024
PROJECT_NAME = re.compile(r"^[A-Za-z0-9()_-]{1,40}$")      # a new project's name (PTXprint: no spaces or special characters)
# Import settings' categories: those of the unsaved-changes import, and those that bring in files too
FILE_CATEGORIES = ("c_impStyles", "c_impPictures", "c_oth_Cover", "c_oth_FrontMatter", "c_oth_customScript",
                   "c_oth_OverwriteFrtMatter")
COPY_MODES = {"noReplace": None, "merge": 1, "overwrite": 0}      # PTXprint's applyConfig action


def need_confirmed(req, what):
    if req.get("confirmed") is not True:
        raise pb.BridgeError(f"{what} needs the user's confirmation first, so nothing was changed.")


def plain_name(name, what="project"):
    if (not isinstance(name, str) or not name.strip() or name != name.strip() or name in (".", "..")
            or name.startswith(".") or re.search(r'[\\/:*?"<>|]', name)):
        raise pb.BridgeError(f"{str(name)[:40]!r} is not a {what} name.")
    return name


def project_roots(pdir):
    """The folders other projects are in: beside this one, and PTXprint's own _PTXprint folder."""
    parent = os.path.dirname(pdir)
    return [parent, os.path.join(parent, PTX_FOLDER)]


def find_project(pdir, name):
    """The folder of the project called `name`, beside the project at `pdir` (or in _PTXprint)."""
    name = plain_name(name)
    pb.check_test_project(name)
    for base in project_roots(pdir):
        p = os.path.join(base, name)
        if os.path.isdir(p) and not pb.is_link(p) and pb.is_paratext_project(p):
            return p
    raise pb.BridgeError(f"There is no project called “{name}”.")


def require_editable(pdir):
    """Writes go only into projects Paratext lets the user change: a published resource project
    (Settings.xml `<Editable>F</Editable>`) is refused. PTXprint's own _PTXprint projects are always fine."""
    if os.path.basename(os.path.dirname(pdir)) == PTX_FOLDER:
        return
    try:
        with open(os.path.join(pdir, "Settings.xml"), encoding="utf-8-sig", errors="ignore") as f:
            m = re.search(r"<Editable>\s*(.*?)\s*</Editable>", f.read(), re.S)
    except OSError:
        return
    if m and m.group(1).strip().lower() in ("f", "false"):
        raise pb.BridgeError(f"{os.path.basename(pdir)} is a resource project that can't be changed, so nothing "
                             "was written into it.")


def same_name(a, b):
    return str(a).lower() == str(b).lower()


def source_project_dir(req, pdir):
    """The project a configuration is imported from: the request's `sourceProject`, else this one."""
    name = req.get("sourceProject")
    if not name or same_name(name, os.path.basename(pdir)):
        return pdir
    return find_project(pdir, name)


def saved_configs(pdir):
    """{name: folder} of the project's saved PTXprint configurations (those with a ptxprint.cfg)."""
    shared = os.path.join(pdir, "shared", "ptxprint")
    out = {}
    for d in sorted(os.listdir(shared), key=str.lower) if os.path.isdir(shared) else []:
        folder = os.path.join(shared, d)
        if (not pb.DELETE_TMP_RE.search(d) and os.path.isdir(folder)
                and os.path.isfile(os.path.join(folder, "ptxprint.cfg"))):
            out[d] = folder
    return out


def has_password(folder):
    return bool(pb.cfg_get(pb.read_cfg(os.path.join(folder, "ptxprint.cfg")), "config", "pwd", ""))


def full_name(pdir):
    try:
        with open(os.path.join(pdir, "Settings.xml"), encoding="utf-8-sig", errors="ignore") as f:
            m = re.search(r"<FullName>(.*?)</FullName>", f.read(), re.S)
    except OSError:
        return ""
    return m.group(1).strip() if m else ""


# ---------------------------------------------------------------- listings (read only)

def cmd_list_project_configs(req):
    """listProjectConfigs {project?}: the saved configurations of this project or a named other one."""
    pdir, prj = pb.resolve_project(req)
    name = req.get("project")
    folder = pdir if not name or same_name(name, prj) else find_project(pdir, name)
    return {"project": os.path.basename(folder),
            "configs": [{"name": n, "locked": has_password(f)} for n, f in saved_configs(folder).items()]}


def cmd_list_ptxprint_projects(req):
    """listPtxprintProjects: the projects only PTXprint uses (in _PTXprint beside the Paratext projects)."""
    pdir, _ = pb.resolve_project(req)
    base = project_roots(pdir)[1]
    allowed = pb.test_projects()
    out = []
    for d in sorted(os.listdir(base), key=str.lower) if os.path.isdir(base) else []:
        p = os.path.join(base, d)
        if (os.path.isdir(p) and not pb.is_link(p) and pb.is_paratext_project(p) and not d.startswith(".")
                and (allowed is None or d.lower() in allowed)):
            out.append({"name": d, "fullName": full_name(p)})
    return {"projects": out, "allowed": allowed}


# ---------------------------------------------------------------- private copies and the child

def scratch(req):
    import cmd_actions as ca
    wd = pb.resolve_workdir(req)
    state = pb.state_dirs(wd)
    pb.prepare_engine()
    work = ca.action_dir(wd)
    projects = os.path.join(work, "projects")
    os.makedirs(projects)
    return wd, state, work, projects


def run_child(state, work, request):
    """PTXprint's headless view in a child (cmd_actions.py), on the copies in work/projects."""
    tmp = os.path.join(work, "tmp")
    os.makedirs(tmp, exist_ok=True)
    cmd = [sys.executable, "-I", "-X", "utf8", os.path.join(os.path.dirname(os.path.abspath(__file__)), "cmd_actions.py")]
    if pb.headless.PTX_DIR != pb.headless.DEFAULT_PTX_DIR:
        cmd += ["--ptx-dir", pb.headless.PTX_DIR]
    request = dict(request, macros=pb.headless.MACROS_DIR, extras={}, areas=pb.AREA_MODULES, books=[])
    try:
        output = pb.run_save_child(cmd, tmp, pb.child_env(state, tmp), (json.dumps(request) + "\n").encode("utf-8"),
                                   ACTION_TIMEOUT)
    except subprocess.TimeoutExpired:
        raise pb.BridgeError("PTXprint took too long and was stopped; nothing was changed.")
    output = output.decode("utf-8", errors="replace")
    res = pb.child_result(output)
    if not res or not res.get("ok"):
        raise pb.BridgeError((res or {}).get("error") or "PTXprint could not do that.",
                             (res or {}).get("log") or pb.tail(output))
    return res


def cfg_state(folder):
    return pb.folder_state(folder) if os.path.isdir(folder) else ({}, set())


def write_back(copy_cfg, before, tdir, name, real_before):
    """Copies what PTXprint changed in the private copy of a configuration into the project's own
    folder for it (all or nothing, nothing already changed there meanwhile overwritten). Returns the
    number of files."""
    after_files, after_dirs = cfg_state(copy_cfg)
    changed = [k for k, v in after_files.items() if before[0].get(k) != v]
    if changed:
        pb.copy_back(copy_cfg, tdir, name, changed, after_dirs - before[1], real_before, None, None)
    return len(changed)


def new_guid(settings_path, other_guid):
    """Makes the copy's project id different from `other_guid` (a copy of a project has the same one)."""
    try:
        with open(settings_path, encoding="utf-8-sig") as f:
            text = f.read()
    except OSError:
        return
    m = re.search(r"<Guid>(.*?)</Guid>", text)
    if m and m.group(1).strip() == other_guid:
        with open(settings_path, "w", encoding="utf-8") as f:
            f.write(text.replace(m.group(0), f"<Guid>{secrets.token_hex(16)}</Guid>", 1))


def guid_of(pdir):
    try:
        with open(os.path.join(pdir, "Settings.xml"), encoding="utf-8-sig", errors="ignore") as f:
            m = re.search(r"<Guid>(.*?)</Guid>", f.read())
    except OSError:
        return None
    return m.group(1).strip() if m else None


# ---------------------------------------------------------------- Import settings, into a configuration

def cmd_import_settings_into(req):
    """importSettingsInto {source, sourceProject?, categories, target: {project?, config}, confirmed}:
    PTXprint's import (view.py importConfig) into a configuration other than the one open in the dialog
    (this project's, or another project's): done on a private copy of the target project, then the
    configuration's changed files are copied back. A configuration that doesn't exist is made, with
    Everything. A locked (password) configuration is refused."""
    import cmd_actions as ca
    pdir, prj = pb.resolve_project(req)
    need_confirmed(req, "Importing settings into a configuration")
    src_dir = source_project_dir(req, pdir)
    kind, path = ca.check_import_source(req.get("source"), src_dir)
    tgt = req.get("target")
    if not isinstance(tgt, dict):
        raise pb.BridgeError("Choose the project and configuration to import into.")
    tname = tgt.get("project") or prj
    tdir = pdir if same_name(tname, prj) else find_project(pdir, tname)
    tprj = os.path.basename(tdir)
    require_editable(tdir)
    config = tgt.get("config")
    if (not isinstance(config, str) or not config.strip() or config != config.strip()
            or pb.CONFIG_NAME_CHARS.search(config) or config in (".", "..")):
        raise pb.BridgeError("Enter a configuration name with only letters, numbers, hyphens, underscores or "
                             "brackets.")
    existing = saved_configs(tdir)
    found = next((n for n in existing if n.lower() == config.lower()), None)
    config = found or config
    cfg_folder = os.path.join(tdir, "shared", "ptxprint", config)
    if found and has_password(existing[found]):
        raise pb.BridgeError(f"“{config}” in {tprj} is locked with a password, so nothing was imported into it.")
    if kind == "folder" and os.path.normcase(os.path.realpath(path)) == os.path.normcase(os.path.realpath(cfg_folder)):
        raise pb.BridgeError("Choose a different source or target: a configuration can't be imported into itself.")
    cats = req.get("categories")
    allowed = set(ca.IMPORT_CATEGORIES) | set(FILE_CATEGORIES)
    if not isinstance(cats, list) or not cats or any(not isinstance(c, str) or c not in allowed for c in cats):
        raise pb.BridgeError("Choose what to import.")
    if not found:
        cats = ["c_impEverything"]      # PTXprint: a new configuration gets everything
    created = not found
    wd, state, work, projects = scratch(req)
    try:
        dest = pb.copy_for_save(tdir, tprj, projects)
        copy_cfg = os.path.join(dest, "shared", "ptxprint", config)
        before = cfg_state(copy_cfg)
        real_before = cfg_state(cfg_folder)[0]
        pb.progress("prepare", f"Importing settings into {tprj}::{config}")
        done = run_child(state, work, {"action": "import", "projectDir": dest, "config": config,
                                       "args": {"kind": kind, "path": path, "categories": cats, "write": True}})
        files = write_back(copy_cfg, before, tdir, config, real_before)
    finally:
        shutil.rmtree(work, ignore_errors=True)
    return {"project": tprj, "config": config, "created": created, "files": files,
            "everything": "c_impEverything" in cats, "source": os.path.basename(path),
            "scriptNotImported": done.get("scriptNotImported") is True}


# ---------------------------------------------------------------- Import settings, out to a folder

def folder_problem(pdir, folder):
    """Why settings can't be written to this folder (a plain sentence), or None."""
    if not re.match(r"^[A-Za-z]:[\\/]", folder) or folder.startswith(("\\\\", "//")):
        return "Type a full folder path that starts with a drive letter, such as C:\\."
    if pb.is_network_drive(folder):
        return "PTXprint can't write settings to a network folder here: choose a folder on this computer."
    if re.search(r'[<>"|?*:]', folder[2:]) or any(p.strip() != p or p.endswith(".") for p in re.split(r"[\\/]", folder[3:]) if p):
        return "A folder name can't have any of these characters: < > \" | ? * :  (or start or end with a space or a full stop)."
    real = os.path.realpath(folder)
    keep_out = [os.path.dirname(pdir), os.getenv("PROGRAMDATA"), os.getenv("SystemRoot"),
                os.getenv("ProgramFiles"), os.getenv("ProgramFiles(x86)"),
                os.path.join(os.getenv("LOCALAPPDATA") or "", "Paratext95")]
    for base in keep_out:
        if base and pb.path_inside(os.path.realpath(base), real):
            return "Choose a folder outside your Paratext projects and the Windows and program folders."
    up = real
    while True:
        if pb.is_paratext_project(up):
            return "Choose a folder outside every Paratext project."
        parent = os.path.dirname(up)
        if parent == up:
            break
        up = parent
    if os.path.exists(real) and not os.path.isdir(real):
        return "That path is a file: choose a folder."
    if os.path.isdir(real) and os.listdir(real):
        return "That folder already has files in it: choose a new or empty folder."
    return None


def safe_extract(zf, dest):
    total = 0
    names = []
    for info in zf.infolist():
        name = info.filename.replace("\\", "/")
        parts = name.split("/")
        if name.startswith("/") or re.match(r"^[A-Za-z]:", name) or any(p == ".." for p in parts):
            raise pb.BridgeError("The archive has a file name that goes outside the folder, so nothing was written.")
        total += info.file_size
        names.append((info, name))
    if total > MAX_EXPORT_BYTES:
        raise pb.BridgeError("That is too much to extract (over 300 MB), so nothing was written.")
    root = os.path.realpath(dest)
    for info, name in names:
        target = os.path.realpath(os.path.join(dest, *[p for p in name.split("/") if p]))
        if not pb.path_inside(root, target):
            raise pb.BridgeError("The archive has a file name that goes outside the folder, so nothing was written.")
        if info.is_dir() or name.endswith("/"):
            os.makedirs(target, exist_ok=True)
            continue
        os.makedirs(os.path.dirname(target), exist_ok=True)
        with zf.open(info) as src, open(target, "wb") as out:
            shutil.copyfileobj(src, out)
    return len([1 for i, _ in names if not i.is_dir()])


def cmd_export_settings_folder(req):
    """exportSettingsFolder {source, sourceProject?, folder, confirmed}: PTXprint's "An external folder of
    settings": the source's settings files extracted into a new or empty folder outside every project."""
    import cmd_actions as ca
    pdir, _ = pb.resolve_project(req)
    need_confirmed(req, "Exporting settings to a folder")
    kind, path = ca.check_import_source(req.get("source"), source_project_dir(req, pdir))
    raw = req.get("folder")
    folder = pb.unquote_target(raw) if isinstance(raw, str) else ""
    if not folder:
        raise pb.BridgeError("Undefined target folder. Could not export settings!")
    problem = folder_problem(pdir, folder)
    if problem:
        raise pb.BridgeError(problem)
    existed = os.path.isdir(folder)
    try:
        os.makedirs(folder, exist_ok=True)
        if kind == "folder":
            count = 0
            for d, _, names in os.walk(path):
                rel = os.path.relpath(d, path)
                os.makedirs(os.path.join(folder, rel), exist_ok=True)
                for n in names:
                    shutil.copy2(os.path.join(d, n), os.path.join(folder, rel, n))
                    count += 1
        elif kind == "pdf":
            from ptxprint.utils import getPDFconfig
            from io import BytesIO
            data = getPDFconfig(path)
            if not data:
                raise pb.BridgeError(f"No PTXprint settings could be read from {os.path.basename(path)}.")
            with zipfile.ZipFile(BytesIO(data)) as zf:
                count = safe_extract(zf, folder)
        else:
            try:
                with zipfile.ZipFile(path) as zf:
                    count = safe_extract(zf, folder)
            except zipfile.BadZipFile as e:
                raise pb.BridgeError(f"No PTXprint settings could be read from {os.path.basename(path)} ({e}).")
    except BaseException as e:
        # Nothing of ours stays: a new folder is removed, an empty one left empty again
        if not existed:
            shutil.rmtree(folder, ignore_errors=True)
        elif os.path.isdir(folder):
            for name in os.listdir(folder):
                child = os.path.join(folder, name)
                shutil.rmtree(child, ignore_errors=True) if os.path.isdir(child) else os.remove(child)
        if isinstance(e, OSError):
            raise pb.BridgeError(f"The settings could not be written to that folder ({e.strerror or e}).")
        raise
    return {"folder": folder, "files": count, "source": os.path.basename(path)}


# ---------------------------------------------------------------- Copy configuration to other projects

def act_copy(view, args):
    """PTXprint's copy (gtkview.py onChooseTargetProjectsClicked): view.applyConfig into each target."""
    cfg = view.cfgid
    done = []
    for name in args["targets"]:
        p = view.prjTree.findProject(name)
        if p is None:
            return {"ok": False, "error": f"PTXprint could not find the project {name}."}
        view.applyConfig(cfg, cfg, action=args["action"], newprj=p, skipvars=bool(args["skipVars"]))
        done.append(name)
    return {"ok": True, "done": done}


def cmd_copy_config(req):
    """copyConfig {config, targets[], ifExists: noReplace|merge|overwrite, keepVariables, confirmed}:
    PTXprint's Copy configuration to other projects, on private copies of the source and the targets;
    each target's configuration folder is then copied back (all or nothing per project). A target that has
    the configuration and is locked, or has it with noReplace, is skipped."""
    pdir, prj = pb.resolve_project(req)
    need_confirmed(req, "Copying a configuration into other projects")
    config = req.get("config")
    if not isinstance(config, str) or not config.strip():
        raise pb.BridgeError("Choose the configuration to copy.")
    if config.lower() == "default":
        raise pb.BridgeError("The Default configuration can’t be copied.")
    mine = saved_configs(pdir)
    config = next((n for n in mine if n.lower() == config.lower()), None)
    if config is None:
        raise pb.BridgeError("Save first: the saved files are copied.")
    mode = req.get("ifExists", "noReplace")
    if mode not in COPY_MODES:
        raise pb.BridgeError("Choose what to do if the configuration already exists in a target project.")
    names = req.get("targets")
    if not isinstance(names, list) or not names or len(names) > MAX_TARGETS:
        raise pb.BridgeError("Choose at least one project to copy to.")
    targets = []
    for n in names:
        if same_name(n, prj):
            raise pb.BridgeError("Choose projects other than this one.")
        d = find_project(pdir, n)
        require_editable(d)
        if not any(same_name(os.path.basename(d), t[0]) for t in targets):
            targets.append((os.path.basename(d), d))
    copied, skipped = [], []
    todo = []
    for tprj, tdir in targets:
        have = saved_configs(tdir).get(config)
        if have and has_password(have):
            skipped.append({"project": tprj, "reason": "locked"})
        elif have and mode == "noReplace":
            skipped.append({"project": tprj, "reason": "exists"})
        else:
            todo.append((tprj, tdir, bool(have)))
    if todo:
        wd, state, work, projects = scratch(req)
        try:
            src_copy = pb.copy_for_save(pdir, prj, projects)
            mine_guid = guid_of(pdir)
            copies = {}
            for tprj, tdir, existed in todo:
                dest = pb.copy_for_save(tdir, tprj, projects)
                new_guid(os.path.join(dest, "Settings.xml"), mine_guid)
                cfg = os.path.join(dest, "shared", "ptxprint", config)
                copies[tprj] = (dest, cfg, cfg_state(cfg), cfg_state(os.path.join(tdir, "shared", "ptxprint", config))[0])
            pb.progress("prepare", f"Copying “{config}” to {', '.join(t[0] for t in todo)}")
            run_child(state, work, {"action": "copy", "projectDir": src_copy, "config": config,
                                    "args": {"targets": [t[0] for t in todo], "action": COPY_MODES[mode],
                                             "skipVars": req.get("keepVariables") is not False}})
            for tprj, tdir, existed in todo:
                dest, cfg, before, real_before = copies[tprj]
                try:
                    files = write_back(cfg, before, tdir, config, real_before)
                except pb.BridgeError as e:
                    done = ", ".join(c["project"] for c in copied) or "none"
                    left = [t[0] for t in todo[len(copied):]]
                    raise pb.BridgeError(f"{e} Copied before this: {done}. Not copied: {', '.join(left)}.",
                                         extra={"copied": [c["project"] for c in copied], "failed": left})
                copied.append({"project": tprj, "config": config, "created": not existed, "files": files})
        finally:
            shutil.rmtree(work, ignore_errors=True)
    return {"config": config, "copied": copied, "skipped": skipped, "ifExists": mode}


# ---------------------------------------------------------------- Import scripture

def settings_xml(name, guid):
    return ('<?xml version="1.0" encoding="utf-8"?>\n<ScriptureText>\n'
            f"  <Name>{name}</Name>\n  <FullName>{name}</FullName>\n  <Encoding>65001</Encoding>\n"
            f"  <Guid>{guid}</Guid>\n  <Editable>F</Editable>\n  <StyleSheet>usfm.sty</StyleSheet>\n"
            f'  <Naming PrePart="" PostPart="{name}.USFM" BookNameForm="41MAT" />\n</ScriptureText>\n')


def bundle_path(raw):
    text = pb.unquote_target(raw) if isinstance(raw, str) else ""
    if not text:
        raise pb.BridgeError("Type where the .zip file is.")
    if not re.match(r"^[A-Za-z]:[\\/]", text) or text.startswith(("\\\\", "//")):
        raise pb.BridgeError("Type a full path that starts with a drive letter, such as C:\\.")
    if pb.is_network_drive(text):
        raise pb.BridgeError("PTXprint can't read a bundle from a network folder here: copy the file to this "
                             "computer first.")
    if not os.path.isfile(text):
        raise pb.BridgeError(f"There is no file at that path: {text}")
    if not text.lower().endswith(".zip"):
        raise pb.BridgeError("Choose a Scripture text bundle (a .zip file).")
    if os.path.getsize(text) > MAX_BUNDLE_BYTES:
        raise pb.BridgeError("That file is too large to import.")
    return os.path.realpath(text)


def check_bundle(zip_path):
    """Refuses a bundle that is too big once unpacked, has too many files, or has a name that leaves the
    project folder (absolute, drive, `..`) or is a symbolic link; nothing has been written yet."""
    faulty = "Faulty Scripture Text Bundle. Check if you have selected a valid scripture text bundle (ZIP) file."
    try:
        with zipfile.ZipFile(zip_path) as zf:
            infos = zf.infolist()
    except (zipfile.BadZipFile, OSError, ValueError, NotImplementedError):
        raise pb.BridgeError(faulty)
    if len(infos) > MAX_BUNDLE_ENTRIES:
        raise pb.BridgeError(f"That bundle has too many files (over {MAX_BUNDLE_ENTRIES}), so nothing was imported.")
    total = 0
    for info in infos:
        name = info.filename.replace("\\", "/")
        if name.startswith("/") or re.match(r"^[A-Za-z]:", name) or any(p == ".." for p in name.split("/")):
            raise pb.BridgeError("The bundle has a file name that goes outside the project folder, so nothing "
                                 "was imported.")
        if (info.external_attr >> 16) & 0o170000 == 0o120000:
            raise pb.BridgeError("The bundle contains a shortcut (symbolic link), so nothing was imported.")
        total += info.file_size
    if total > MAX_BUNDLE_EXPANDED:
        raise pb.BridgeError("That bundle is too large once unpacked (over 600 MB), so nothing was imported.")


def sweep_staging(base):
    """Removes the staging folders of imports that were stopped, once they are an hour old."""
    for d in os.listdir(base):
        p = os.path.join(base, d)
        try:
            if d.startswith(STAGING_PREFIX) and time.time() - os.path.getmtime(p) > STAGING_STALE_SECS:
                shutil.rmtree(p, ignore_errors=True)
        except OSError:
            pass


def unpack_in_child(req, zip_path, name, staging):
    """PTXprint's UnpackBundle in a child process (this file as __main__) with a time limit, so a bundle
    that takes too long is stopped, and Stop (which ends the bridge) ends it too."""
    wd = pb.resolve_workdir(req)
    state = pb.state_dirs(wd)
    pb.prepare_engine()
    cmd = [sys.executable, "-I", "-X", "utf8", os.path.abspath(__file__)]
    if pb.headless.PTX_DIR != pb.headless.DEFAULT_PTX_DIR:
        cmd += ["--ptx-dir", pb.headless.PTX_DIR]
    data = (json.dumps({"zip": zip_path, "name": name, "base": staging}) + "\n").encode("utf-8")
    try:
        output = pb.run_save_child(cmd, state["tmp"], pb.child_env(state), data, UNPACK_TIMEOUT)
    except subprocess.TimeoutExpired:
        raise pb.BridgeError("Importing took too long and was stopped; nothing was added.")
    res = pb.child_result(output.decode("utf-8", errors="replace"))
    if not res:
        raise pb.BridgeError("PTXprint could not import that bundle.", pb.tail(output.decode("utf-8", errors="replace")))
    return res


def unpack_main():
    req = json.loads(sys.stdin.readline())
    from ptxprint.dbl import UnpackBundle
    try:
        res = {"ok": True, "unpacked": bool(UnpackBundle(req["zip"], req["name"], req["base"]))}
    except (zipfile.BadZipFile, KeyError, ValueError, OSError, AttributeError, TypeError) as e:
        res = {"ok": False, "faulty": type(e).__name__}
    sys.stdout.write("\n" + json.dumps(res) + "\n")
    sys.stdout.flush()


def cmd_import_scripture(req):
    """importScripture {mode: "bsb" | "bundle", file?, name?, confirmed}: PTXprint's Import scripture
    (gtkview.py onInstallBSBclicked / onImportProject, dbl.py UnpackBundle): a new project in
    <projects>/_PTXprint/<name>. Nothing existing is touched; a failed import removes the folder it made."""
    pdir, _ = pb.resolve_project(req)
    need_confirmed(req, "Importing Scripture")
    mode = req.get("mode")
    if mode == "bsb":
        name, zip_path = "BSB", None
    elif mode == "bundle":
        name = req.get("name")
        zip_path = bundle_path(req.get("file"))
        if not isinstance(name, str) or not name.strip():
            raise pb.BridgeError("Assign a name for the project.")
        name = name.strip()
        if not PROJECT_NAME.match(name):
            raise pb.BridgeError("Use a new name without spaces or special characters.")
    else:
        raise pb.BridgeError("Choose Install BSB, or a Scripture text bundle to import.")
    pb.check_test_project(name)
    roots = project_roots(pdir)
    for base in roots:
        if os.path.isdir(os.path.join(base, name)):
            raise pb.BridgeError(f"There is already a project called “{name}”. Use a new name.")
    base = roots[1]
    if mode == "bsb":
        zip_path = os.path.join(pb.headless.PTX_DIR, "resources", "bsb.zip")
        if not os.path.isfile(zip_path):
            raise pb.BridgeError("The Berean Standard Bible is not part of this PTXprint engine, so it can't be "
                                 "installed here.")
    faulty = ("Faulty Scripture Text Bundle. Check if you have selected a valid scripture text bundle (ZIP) "
              "file.")
    check_bundle(zip_path)
    made_base = not os.path.isdir(base)
    made = os.path.join(base, name)
    staging = os.path.join(base, f"{STAGING_PREFIX}{secrets.token_hex(6)}")
    try:
        os.makedirs(base, exist_ok=True)
        sweep_staging(base)
        readme = os.path.join(base, "ReadMe.txt")
        if not os.path.isfile(readme):
            with open(readme, "w", encoding="utf-8", newline="\n") as f:
                f.write(README)
        os.makedirs(staging)
        res = unpack_in_child(req, zip_path, name, staging)
        if not res.get("ok"):
            raise pb.BridgeError(faulty + (f" ({res['faulty']})." if res.get("faulty") else ""))
        built = os.path.join(staging, name)
        if not res.get("unpacked") or not os.path.isdir(built):
            raise pb.BridgeError(faulty)
        if not os.path.isfile(os.path.join(built, "Settings.xml")):
            with open(os.path.join(built, "Settings.xml"), "w", encoding="utf-8", newline="\n") as f:
                f.write(settings_xml(name, secrets.token_hex(16)))
        if not pb.book_files(built):
            raise pb.BridgeError(faulty)
        if os.path.exists(made):
            raise pb.BridgeError(f"There is already a project called “{name}”. Use a new name.")
        os.rename(built, made)      # the project appears whole or not at all
    except BaseException:
        shutil.rmtree(made, ignore_errors=True)
        if made_base:
            shutil.rmtree(base, ignore_errors=True)
        raise
    finally:
        shutil.rmtree(staging, ignore_errors=True)
    return {"project": name, "path": made, "fullName": full_name(made), "installedBsb": mode == "bsb"}


ACTIONS = {"copy": act_copy}
COMMANDS = {"listProjectConfigs": cmd_list_project_configs, "listPtxprintProjects": cmd_list_ptxprint_projects,
            "importSettingsInto": cmd_import_settings_into, "exportSettingsFolder": cmd_export_settings_folder,
            "copyConfig": cmd_copy_config, "importScripture": cmd_import_scripture}
JOB_COMMANDS = {"importSettingsInto", "copyConfig", "importScripture"}


if __name__ == "__main__":
    unpack_main()
