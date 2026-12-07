"""Applies changes to a PTXprint configuration as PTXprint's own window does, headless, on a copy of the
project, and writes them with PTXprint's own writers.

Started by ptx_bridge.py as a child process: `ptx_apply.py [--ptx-dir <dir>]`, one JSON line on stdin:
{"projectDir": <a COPY of the project, in a projects folder holding only it>, "config": <the
configuration the changes were made to>, "saveAs": <name to write under>, "changes": <path of a
ptxprint.cfg fragment holding only the changed settings>, "macros": <TeX macros folder>, "extras":
{name: value} (checked by the bridge; see extras.py), "realProjectDir": <the project the copy was made
from, read only>, "mode": "save" | "typeset"}.

save (Save, on the private copy): like PTXprint's window (gtkview.py onSaveConfig): load the project and
configuration; for a new name switch to it first (view.py updateProjectSettings -> applyConfig copies
the configuration's files into shared/ptxprint/<new name>/); apply the changes (view.py loadConfig, as
PTXprint applies a partial configuration such as an override file) and the extras; then view.py
writeConfig, PTXprint's own writer of the full ptxprint.cfg (plus the [coverwiz] section, which only
PTXprint's window writes back), and the extras' own writers. PTXprint's saveConfig is not used: it would
also rewrite the styles, the picture lists (including shared/ptxprint/picInfo.txt) and unique.id, and
headless it drops picture-approval entries it never loaded.

typeset (Create PDF, on the run copy, only when there are extras): the same, in place, password or not
(the run copy is thrown away).

Never sees the real project except to read it: the bridge copies changed files back. The last line on
stdout is one JSON result object.
"""
import configparser
import importlib
import io
import json
import os
import sys

sys.dont_write_bytecode = True     # never write into the (possibly read-only) engine folder

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import headless  # noqa: E402

if sys.argv[1:2] == ["--ptx-dir"] and len(sys.argv) > 2:
    headless.use_ptx_dir(sys.argv[2])
    del sys.argv[1:3]
headless.install_gi_stub()
headless.add_ptxprint_path()

import extras  # noqa: E402
import ptx_paths  # noqa: E402


def result(obj):
    sys.stdout.write("\n" + json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def load_appliers(modules):
    """The area modules register their appliers in extras.py when imported."""
    for name in modules or ():
        importlib.import_module(name)


def keep_coverwiz(cfgpath, original_cfg):
    """PTXprint's window keeps the cover wizard's [coverwiz] section when it saves (gtkview.py
    createConfig); the headless writer doesn't, so it is carried over from the saved file."""
    if not original_cfg or not os.path.isfile(cfgpath):
        return
    old = configparser.ConfigParser(interpolation=None, strict=False)
    try:
        old.read_string(original_cfg)
    except configparser.Error:
        return
    if not old.has_section("coverwiz"):
        return
    new = configparser.ConfigParser(interpolation=None, strict=False)
    new.read(cfgpath, encoding="utf-8")
    if new.has_section("coverwiz"):
        return
    part = configparser.ConfigParser(interpolation=None)
    part.optionxform = str
    part.add_section("coverwiz")
    for k, v in old.items("coverwiz", raw=True):
        part.set("coverwiz", k, v)
    buf = io.StringIO()
    part.write(buf)
    with open(cfgpath, "a", encoding="utf-8") as f:
        f.write(buf.getvalue())


def fill_texpert_defaults(view):
    """PTXprint's window shows every TeXpert setting with its default value. Headless, a configuration
    that was never saved has none, and the writer would store each as "None" (XeTeX then stops, e.g.
    at \\TextBorderMode). A new name made from a never-saved Default has the text "None" instead: its
    files are copied from the Default PTXprint writes when it starts on a project with no settings.
    Only those are set, to the defaults texpert.py loadConfig sets."""
    from ptxprint.texpert import texpertOptions, widgetName
    for opt in texpertOptions.values():
        n = widgetName(opt)
        if view.get(n) not in (None, "None", ""):
            continue
        if n.startswith("c_"):
            v = opt.val
        elif n.startswith("s_"):
            v = float(opt.val[0])
        elif n.startswith("fcb_"):
            v = list(opt.val.keys())[0]
        else:
            continue
        view.set(n, v, skipmissing=True)


def restore_paths(cfgpath, copy_dir, real_dir, config):
    """PTXprint stores a chosen file relative to the project it runs on (Path.withvars). Here that is a
    copy, so a file outside the copy comes out as ${prjdir}/../../…, which means another file in the real
    project. Such values are stored again as PTXprint would store them in the real project."""
    if not real_dir or not os.path.isfile(cfgpath):
        return
    cp = configparser.ConfigParser(interpolation=None, strict=False)
    cp.optionxform = str
    cp.read(cfgpath, encoding="utf-8")
    copy_lib = ptx_paths.varlib(copy_dir, config, headless.PTX_LIB)
    real_lib = ptx_paths.varlib(real_dir, config, headless.PTX_LIB)
    changed = False
    for sec in cp.sections():
        for opt in cp.options(sec):
            key = f"{sec}/{opt}".lower()
            if key not in ptx_paths.PATH_KEYS:
                continue
            raw = cp.get(sec, opt)
            fixed = []
            for v in ptx_paths.values_of(key, raw):
                p = ptx_paths.expand(v, copy_lib)
                inside_copy = p and os.path.normcase(p).startswith(os.path.normcase(copy_dir) + os.sep)
                if p and ((v.startswith("${") and "/.." in v) or os.path.isabs(v)) and not inside_copy:
                    v = ptx_paths.stored_form(p, real_lib)
                fixed.append(v)
            new = "\n".join(fixed)
            if new != raw.strip():
                cp.set(sec, opt, new)
                changed = True
    if changed:
        with open(cfgpath, "w", encoding="utf-8") as f:
            cp.write(f)


def anchor_outside(cfgpath, real_dir, config):
    """Before PTXprint loads: a stored path that, in the REAL project, leads outside it
    (${settingsdir}/../…) would lead elsewhere from the copy, so it is made absolute."""
    if not real_dir or not os.path.isfile(cfgpath):
        return
    cp = configparser.ConfigParser(interpolation=None, strict=False)
    cp.optionxform = str
    try:
        cp.read(cfgpath, encoding="utf-8-sig")
    except configparser.Error:
        return
    lib = ptx_paths.varlib(real_dir, config, headless.PTX_LIB)
    real_root = os.path.normcase(os.path.abspath(real_dir)) + os.sep
    changed = False
    for sec in cp.sections():
        for opt in cp.options(sec):
            key = f"{sec}/{opt.strip('*')}".lower()
            if key not in ptx_paths.PATH_KEYS:
                continue
            raw = cp.get(sec, opt)
            fixed = []
            for v in ptx_paths.values_of(key, raw):
                p = ptx_paths.expand(v, lib) if v.startswith("${") and not v.startswith("${pdfassets}") else None
                if p and not os.path.normcase(p).startswith(real_root):
                    v = p.replace("\\", "/")
                fixed.append(v)
            new = "\n".join(fixed)
            if new != raw.strip():
                cp.set(sec, opt, new)
                changed = True
    if changed:
        with open(cfgpath, "w", encoding="utf-8") as f:
            cp.write(f)


def anchor_all(pdir, real_dir, config, changes_path):
    """anchor_outside on the configuration, its lock files and the changes file; returns a function
    that puts the lock files back (they are not ours to change)."""
    saved = {}
    cfgdir = os.path.join(pdir, "shared", "ptxprint", config)
    anchor_outside(os.path.join(cfgdir, "ptxprint.cfg"), real_dir, config)
    for p in (os.path.join(cfgdir, "ptxprint_override.cfg"), os.path.join(pdir, "shared", "ptxprint", "ptxprint_project.cfg")):
        if os.path.isfile(p):
            with open(p, "rb") as f:
                saved[p] = f.read()
            anchor_outside(p, real_dir, config)
    if changes_path:
        anchor_outside(changes_path, real_dir, config)

    def restore():
        for p, data in saved.items():
            with open(p, "wb") as f:
                f.write(data)
    return restore


def apply(req):
    restore = anchor_all(req["projectDir"], req.get("realProjectDir"), req["config"], req.get("changes"))
    try:
        return apply_anchored(req)
    finally:
        restore()


def apply_anchored(req):
    from ptxprint.main import main as ptxprint_main
    config, save_as, pdir = req["config"], req.get("saveAs") or req["config"], req["projectDir"]
    mode = req.get("mode") or "save"
    changes = configparser.ConfigParser(interpolation=None)
    changes.optionxform = str
    if req.get("changes"):
        with open(req["changes"], encoding="utf-8") as f:
            changes.read_file(f)
    saved_cfg = os.path.join(pdir, "shared", "ptxprint", config, "ptxprint.cfg")
    original_cfg = ""
    if os.path.isfile(saved_cfg):
        with open(saved_cfg, encoding="utf-8-sig", errors="replace") as f:
            original_cfg = f.read()
    load_appliers(req.get("areas"))
    ctx = {"projectDir": pdir, "realProjectDir": req.get("realProjectDir"), "config": save_as, "mode": mode,
           "sourceConfig": config}

    # PTXprint's own start-up, stopping before any print (retview); --action makes it headless
    sys.argv = ["ptxprint", "-N", "-q", "-z", "16", "-p", os.path.dirname(pdir), "-c", config,
                "-m", req["macros"], "--action", "none", os.path.basename(pdir)]
    view = ptxprint_main(retview=True)
    if view is None or view.project is None:
        return {"ok": False, "error": "PTXprint could not open the project."}
    if (view.cfgid or "Default") != config:
        return {"ok": False, "error": f"PTXprint could not open the configuration “{config}”."}
    created = False
    if save_as != config:
        # As PTXprint's Save with a new name: the new configuration starts as a copy of this one,
        # without its password (view.py updateProjectSettings clears it for a new configuration)
        created = save_as not in view.project.configs
        view.updateProjectSettings(view.project.prjid, view.project.guid, configName=save_as, readConfig=True)
        if view.cfgid != save_as:
            return {"ok": False, "error": f"PTXprint could not make the configuration “{save_as}”."}
    elif mode == "save" and view.configLocked():
        return {"ok": False, "locked": True}
    fill_texpert_defaults(view)
    view.loadConfig(changes, clearvars=False)
    ex = req.get("extras") or {}
    extras.apply_extras(view, ex, ctx)
    view.writeConfig(force=(mode == "typeset"))
    cfgpath = os.path.join(pdir, "shared", "ptxprint", save_as, "ptxprint.cfg")
    restore_paths(cfgpath, pdir, req.get("realProjectDir"), save_as)
    extras.write_extras(view, ex, ctx)
    keep_coverwiz(cfgpath, original_cfg)
    return {"ok": True, "config": view.cfgid, "created": created}


def main():
    req = json.loads(sys.stdin.readline())
    # Only the configuration's folder (and picInfo.txt) is copied back, so these writes would be lost
    # anyway: skip them
    from ptxprint.ptsettings import ParatextSettings
    from ptxprint.view import ViewModel
    ParatextSettings.saveAs = lambda self, fname: None
    ViewModel.triggervcs = property(lambda self: False, lambda self, v: None)
    result(apply(req))


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except extras.ExtrasError as e:     # an applier's own plain-English refusal
        result({"ok": False, "error": str(e)})
        sys.exit(1)
    except Exception as e:      # still one result line for the bridge
        import traceback
        result({"ok": False, "error": f"PTXprint could not apply the changes ({type(e).__name__}: {e}).",
                "log": traceback.format_exc()[-3000:]})
        sys.exit(1)
