"""Styles tab (PTXprint's style editor), headless.

Commands: `listStyles {config, extras?}` (every style as PTXprint's Styles tab lists it, with the draft's
style changes applied) and `markersInBooks {config, books}` (the filter "markers in these books").
Applier `styles`: the style editor's actions, in order, as a list of ops:
  {"op": "set", "marker", "control", "value"}   a control of the style form (gtkstyleditor.py stylemap)
  {"op": "resetField", "marker", "control"}     clicking a bold label (resetParam)
  {"op": "reset", "marker"}                     Reset (onStyleRefresh)
  {"op": "add", "marker", "from", "name", "description", "endMarker", "type"}   Add (mkrDialog newkey)
  {"op": "edit", "marker", "name", "description", "endMarker", "type"}          Edit (mkrDialog)
  {"op": "del", "marker"}                       Del (onStyleDel)
Each runs PTXprint's own StyleEditorView code (its widgets stubbed); the result is written by PTXprint's
saveStyles into <config>/ptxprint.sty (differences from the base stylesheets only). Markers no op touched
keep their saved lines. Markers are given without a leading backslash (one typed is dropped).

Also run as a child (`cmd_styles.py --child`, one JSON line on stdin) on a copy of the project: PTXprint
starts headless there and the result is the last stdout line.
"""
import json
import os
import re
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import extras  # noqa: E402

MAX_OPS = 5000
MAX_BOOKS = 200
CHILD_TIMEOUT = 5 * 60
MARKER_RE = re.compile(r"^[^\s\\]{1,80}$")
BOOK_RE = re.compile(r"^[0-9A-Z]{3}$")
CONTROLS_JSON = os.path.join(os.path.dirname(os.path.abspath(__file__)), "style_controls.json")
_controls = None


def controls():
    """{control id: {key, kind, min, max, digits, options}} written by scripts/extract-styles.py."""
    global _controls
    if _controls is None:
        with open(CONTROLS_JSON, encoding="utf-8") as f:
            _controls = json.load(f)
    return _controls


# ---------------------------------------------------------------- checks (bridge side)

def check_marker(m, what="style"):
    if not isinstance(m, str) or not MARKER_RE.match(m.strip().lstrip("\\")):
        raise extras.ExtrasError(f"That {what} marker can't be used: use letters and numbers, without spaces.")
    return m.strip().lstrip(chr(92))      # as PTXprint holds it, without the backslash


def check_text(v, label, limit=200, lines=False):
    if v is None:
        return ""
    if not isinstance(v, str) or len(v) > limit or (not lines and ("\n" in v or "\r" in v)):
        raise extras.ExtrasError(f"The {label} could not be used.")
    return v


RGB_RE = re.compile(r"^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$")


def check_value(control, v):
    c = controls().get(control)
    if c is None or c.get("kind") == "label":
        raise extras.ExtrasError("One of the style changes can't be made here.")
    kind, label = c["kind"], c.get("label") or control
    if kind == "check":
        if not isinstance(v, bool):
            raise extras.ExtrasError(f"“{label}” must be on or off.")
        return v
    if kind == "number":
        if isinstance(v, bool) or not isinstance(v, (int, float)) or v != v:
            raise extras.ExtrasError(f"“{label}” must be a number.")
        if v < c["min"] - 1e-9 or v > c["max"] + 1e-9:
            raise extras.ExtrasError(f"“{label}” must be from {c['min']:g} to {c['max']:g}.")
        return round(float(v), c.get("digits", 2))
    if kind == "list":
        if v not in [o["value"] for o in c.get("options", [])]:
            raise extras.ExtrasError(f"“{label}” can't be set to that.")
        return v
    if kind == "colour":
        m = RGB_RE.match(str(v))
        if not m or any(int(x) > 255 for x in m.groups()):
            raise extras.ExtrasError(f"“{label}” must be a colour such as rgb(28,113,216).")
        return "rgb({},{},{})".format(*(int(x) for x in m.groups()))
    if kind == "font":
        return check_text(v, label, 100)
    return check_text(v, label, 200)


@extras.applier("styles")
class StylesApplier(extras.Applier):
    """The style editor's changes (see the module docstring)."""

    def check(self, value, ctx):
        if not isinstance(value, list):
            raise extras.ExtrasError("The style changes could not be read.")
        if len(value) > MAX_OPS:
            raise extras.ExtrasError("There are too many style changes to send at once. Save some of them first.")
        res = []
        for op in value:
            if not isinstance(op, dict):
                raise extras.ExtrasError("The style changes could not be read.")
            kind = op.get("op")
            out = {"op": kind, "marker": check_marker(op.get("marker"))}
            if kind == "set":
                out["control"] = op.get("control")
                out["value"] = check_value(op.get("control"), op.get("value"))
            elif kind == "resetField":
                c = controls().get(op.get("control"))
                if c is None or not c.get("resettable"):
                    raise extras.ExtrasError("One of the style changes can't be made here.")
                out["control"] = op["control"]
            elif kind in ("add", "edit"):
                if kind == "add":
                    out["from"] = check_marker(op.get("from"))
                out["name"] = check_text(op.get("name"), "style name")
                out["description"] = check_text(op.get("description"), "style description", 2000, lines=True)
                out["endMarker"] = check_text(op.get("endMarker"), "end marker", 80)
                types = [o["value"] for o in controls()["fcb_styType"]["options"]]
                t = op.get("type") or ""
                if t and t not in types:
                    raise extras.ExtrasError("That style type can't be used.")
                out["type"] = t
            elif kind not in ("reset", "del"):
                raise extras.ExtrasError("One of the style changes can't be made here.")
            res.append(out)
        return res

    def apply(self, view, value, ctx):
        ed = headless_editor(view)
        for op in value:
            run_op(ed, op)
        ctx["stylesTouched"] = touched(value)

    def write(self, view, value, ctx):
        from ptxprint.styleditor import aliases
        fname = os.path.join(view.project.srcPath(view.cfgid), "ptxprint.sty")
        old = read_text(fname)
        view.saveStyles(force=True)
        keep_untouched(fname, old, ctx.get("stylesTouched") or touched(value), aliases)


# ---------------------------------------------------------------- PTXprint's editor, headless

class _Nothing:
    """Stands in for GTK objects the editor only draws on."""
    def __getattr__(self, name):
        return _nothing

    def __call__(self, *a, **k):
        return None


def _nothing(*a, **k):
    return _Nothing()


class _Store(_Nothing):
    def get_iter_first(self):
        return None

    def iter_next(self, it):
        return None

    def append(self, *a):
        return None


class _Selection(_Nothing):
    def get_selected(self):
        return (None, None)


class _Tree(_Nothing):
    def get_selection(self):
        return _Selection()


class _Builder:
    def get_object(self, name):
        return _Nothing()


class _Widget:
    def __init__(self, marker):
        self.marker = marker


def headless_editor(view):
    """view.styleEditor as PTXprint's window's StyleEditorView: the same sheets, its methods, no GTK.
    Its load() also marks each style's category (and user styles as deletable); that is done here too,
    since its editing code depends on it."""
    from ptxprint.gtkstyleditor import StyleEditorView
    se = view.styleEditor
    if isinstance(se, StyleEditorView):
        return se
    ed = object.__new__(StyleEditorView)
    ed.__dict__.update(se.__dict__)
    ed.mrkrlist = []
    ed.stylediverts = {"LineSpacing": ("_linespacing", "", ""), "FontSize": ("_fontsize", "", "")}
    ed.builder = _Builder()
    ed.treestore = _Store()
    ed.treeview = _Tree()
    ed.filter = _Nothing()
    ed.filter_state = False
    ed._search_matches = set()
    ed.isLoading = False
    ed.widgets = {}
    ed.get = lambda key, default=None: ed.widgets.get(key, default)
    ed.set = lambda key, value, useMarkup=False: None
    ed.editMarker = lambda: None
    ed.tree = categorise(ed)
    view.styleEditor = ed
    return ed


def categorise(ed):
    """gtkstyleditor.py StyleEditorView.load after reading the sheets: each style's category and help
    link, user styles deletable; returns the tree it fills ({category: {marker: {...}}})."""
    from ptxprint.gtkstyleditor import name_reg, categorymapping, triefit
    results = {"Tables": {"th": {"thc": {}, "thr": {}}, "tc": {"tcc": {}, "tcr": {}}},
               "Peripheral Materials": {"zpa-": {}},
               "Identification": {"toc": {}}}
    for k in sorted(ed.allStyles(), key=lambda x: (len(x), x)):
        v = ed.asStyle(k)
        if v.get('styletype', '') == 'Standalone' or v.get('mrktype', '') == "barems":
            continue
        if k not in ed.basesheet:
            ed.setval(k, ' deletable', True)
        cat = 'Other'
        if 'name' in v:
            if not v['name']:
                v['name'] = "{} - Other".format(k)
            m = name_reg.match(str(v['name']))
            if m:
                if not m.group(1) and " " in m.group(2):
                    cat = m.group(2)
                else:
                    cat = m.group(1) or m.group(3)
            else:
                cat = str(v['name']).strip()
            cat, url = categorymapping.get(cat, (cat, None))
            ed.setval(k, ' category', cat)
            ed.setval(k, ' url', url)
        triefit(k, results.setdefault(cat, {}), 1)
    return results


def switch_state(ed, mrk, control):
    """A switch (Scale relative to parent, Use absolute spacing) as editMarker shows it for a style."""
    from ptxprint.gtkstyleditor import stylemap
    key = {"c_styFontScale": "_fontsize", "c_styAbsoluteLineSpacing": "_linespacing"}[control]
    v = stylemap[key]
    data, old = ed.sheet.get(mrk, {}), ed.basesheet.get(mrk, {})
    if key == "_linespacing" and 'linespacing' not in old and 'baseline' not in old:
        old = dict(old, linespacing="1")
    olddat = v[2]
    for m, f in ((v[3](x), x) for x in (not v[2], v[2])):
        if m.lower() in old:
            olddat = f
        if m.lower() in data:
            return f
    return olddat


def widget_value(ed, control, value):
    """The value PTXprint's widget would give (gtkutils.getWidgetVal)."""
    from ptxprint.utils import f2s
    kind = controls()[control]["kind"]
    if kind == "number":
        return f2s(float(value))
    if kind == "font":
        if not value:
            return None
        from ptxprint.font import FontRef
        return FontRef(value, "")
    return value


def run_op(ed, op):
    from ptxprint.gtkstyleditor import stylemap
    kind, mrk = op["op"], op["marker"]
    if kind in ("set", "resetField", "reset", "edit"):
        ed.marker = mrk
    if kind == "set":
        control = op["control"]
        key = controls()[control]["key"]
        ed.widgets = {c: switch_state(ed, mrk, c) for c in ("c_styFontScale", "c_styAbsoluteLineSpacing")}
        ed.widgets[control] = widget_value(ed, control, op["value"])
        if stylemap[key][0] != control:
            raise extras.ExtrasError("One of the style changes can't be made here.")
        ed.item_changed(_Widget(mrk), key)
        ed.widgets = {}
    elif kind == "resetField":
        ed.resetParam(stylemap[controls()[op["control"]]["key"]][1])
    elif kind == "reset":
        ed.onStyleRefresh()
    elif kind == "del":
        ed.onStyleDel(key=mrk)
    elif kind in ("add", "edit"):
        marker_dialog(ed, op, newkey=(kind == "add"))


def marker_dialog(ed, op, newkey):
    """gtkstyleditor.py mkrDialog after OK, with the fields the user typed."""
    from ptxprint.gtkstyleditor import dialogKeys
    from usfmtc.usfmparser import Grammar
    if newkey:
        ed.marker = op["from"]
    key = re.sub(r"\\", "|", re.sub(r"^\\", "", op["marker"].strip()))
    if key == "":
        return
    if newkey and key in ed.allStyles():
        raise extras.ExtrasError(f"There is already a style for \\{key}. Choose another marker, or Cancel.")
    fields = {"EndMarker": op.get("endMarker"), "Name": op.get("name"), "Description": op.get("description"),
              "mrktype": op.get("type")}
    name = fields["Name"] or ""
    if newkey or key not in ed.sheet:
        ed.addMarker(key, name)
        ed.copyMarkerValues(ed.marker, key)
    for k in dialogKeys:
        if k == 'Marker':
            continue
        val = fields.get(k)
        if val is not None:
            val = val.replace("\\", "")
        if k == 'EndMarker' and not val:
            continue
        if not val:
            val = None
        if k != "mrktype" or Grammar.marker_categories.get(key, '') == '':
            ed.setval(key, k, val)
    st = ed.getStyleType(key)
    if st == 'Character' or st == 'Note':
        ed.setval(key, 'EndMarker', key + "*")
    ed.set_legacy_types(key)
    ed.marker = key


def touched(ops):
    res = set()
    for op in ops:
        res.add(op["marker"].strip().lstrip("\\").replace("\\", "|"))
    return res


def read_text(fname):
    try:
        with open(fname, encoding="utf-8") as f:
            return f.read()
    except OSError:
        return None


MARKER_LINE = re.compile(r"(?m)^(?=\\Marker\s)")


def sty_blocks(text):
    """(preamble, {marker: block}) of a .sty file, each block from its \\Marker line."""
    parts = MARKER_LINE.split(text or "")
    blocks = {}
    for p in parts[1:]:
        m = re.match(r"\\Marker\s+(\S+)", p)
        blocks[m.group(1)] = p.rstrip("\r\n")
    return parts[0], blocks


def keep_untouched(fname, old, touched_markers, aliases):
    """Styles no op touched keep exactly their saved lines (PTXprint's update of older settings on load
    must not rewrite them). Leaves PTXprint's file as it is when nothing else differs."""
    new = read_text(fname)
    if new is None or old is None:
        return
    touched_all = set(touched_markers)
    for t in touched_markers:
        if t.endswith("1") and t[:-1] in aliases:
            touched_all.add(t[:-1])
    pre, nb = sty_blocks(new)
    _, ob = sty_blocks(old)
    res = {}
    for m in set(nb) | set(ob):
        if m in touched_all:
            if m in nb:
                res[m] = nb[m]
        elif m in ob:
            res[m] = ob[m]
    if res == nb:
        return
    text = pre + "\n\n".join(res[m] for m in sorted(res)) + ("\n" if res else "")
    with open(fname, "w", encoding="utf-8") as f:
        f.write(text)


# ---------------------------------------------------------------- listing (child side)

def text_value(ed, m, k, v):
    from ptxprint.styleditor import _fieldmap
    if k in _fieldmap and v is None:
        return None
    try:
        return ed._str_val(v, k, m)
    except Exception:       # a value PTXprint couldn't write either
        return str(v)


def font_keys(ed):
    """A style's chosen font is held as one object until output_diffile turns it into its .sty keys
    (FontName, Bold, Italic…) on Save. Done here as it does, so the listing shows a font change."""
    from ptxprint.styleditor import _fieldmap
    for m in list(ed.sheet):
        f = (ed.sheet.get(m) or {}).get("font")
        if f is not None:
            _fieldmap["font"][1](ed, f, m, model=ed.model, parm=None)


def style_entries(ed):
    from ptxprint.gtkstyleditor import mkr2path
    res = []
    for m in sorted(ed.allStyles()):
        base = {k: text_value(ed, m, k, v) for k, v in ed.basesheet.get(m, {}).items()
                if not k.startswith(" ") and k != "font" and v is not None}
        sheet = {k: text_value(ed, m, k, v) for k, v in ed.sheet.get(m, {}).items()
                 if not k.startswith(" ") and k != "font" and v is not None}
        meta = ed.sheet.get(m, {})
        props = ed.getval(m, 'TextProperties', "", includebase=True) or ""
        entry = {"marker": m, "name": str(ed.getval(m, 'name', "", includebase=True) or ""),
                 "category": meta.get(" category") or "", "base": base, "sheet": sheet,
                 "changed": sorted(k for k in ed.haschanged(m) if k != "font"),
                 "inBase": m in ed.basesheet, "deletable": bool(meta.get(" deletable")),
                 "styleType": ed.getStyleType(m),
                 "nonpublishable": "nonpublishable" in (str(x).lower() for x in props)}
        if meta.get(" url") and m.strip("123456789") in mkr2path:
            entry["help"] = True
        res.append(entry)
    return res


def tree_rows(ed, d, top=True):
    """gtkstyleditor.py _fill_store as data: [{label, marker?, children?}] in PTXprint's order."""
    from ptxprint.gtkstyleditor import catorder
    keyfn = (lambda x: (catorder.get(x[0], len(catorder)), x[0])) if top else (lambda x: (len(x[0]), x[0]))
    allstyles = ed.allStyles()
    rows = []
    for k, v in sorted(d.items(), key=keyfn):
        row = {"label": str(k)}
        if k in allstyles:
            n = ed.getval(k, 'name', includebase=True) or "{} - Other".format(k)
            b = re.split(r"\s*-\s*", str(n))
            if len(b) and (b[0] != k or any(b[0].startswith(x) for x in ('OBSOLETE', 'DEPRECATED'))):
                n = "{} - {}".format(k, " - ".join(b[1:]))
            row["label"] = str(n)
            row["marker"] = k
        if len(v):
            row["children"] = tree_rows(ed, v, False)
        rows.append(row)
    return rows


def open_view(pdir, config, macros):
    from ptxprint.main import main as ptxprint_main
    sys.argv = ["ptxprint", "-N", "-q", "-z", "16", "-p", os.path.dirname(pdir), "-c", config,
                "-m", macros, "--action", "none", os.path.basename(pdir)]
    view = ptxprint_main(retview=True)
    if view is None or view.project is None:
        raise RuntimeError("PTXprint could not open the project.")
    if (view.cfgid or "Default") != config:
        raise RuntimeError(f"PTXprint could not open the configuration “{config}”.")
    return view


def child_main(req):
    view = open_view(req["projectDir"], req["config"], req["macros"])
    if req.get("what") == "markers":
        from ptxprint.styleditor import aliases
        try:
            found = view.get_usfms().get_markers(req["books"])
        except SyntaxError as e:
            return {"ok": False, "error": f"A book could not be read (USFM syntax error: {e})."}
        res = set()
        for x in found:
            res.add(x)
            if x in aliases:
                res.add(x + "1")
            elif x[:-1] in aliases and x.endswith("1"):
                res.add(x[:-1])
        return {"ok": True, "markers": sorted(res)}
    ed = headless_editor(view)
    errors = []
    for op in req.get("ops") or []:
        try:
            run_op(ed, op)
        except extras.ExtrasError as e:
            errors.append(str(e))
    font_keys(ed)
    font = view.get("bl_fontR")
    return {"ok": True, "styles": style_entries(ed), "tree": tree_rows(ed, ed.tree),
            "fontSize": view.get("s_fontsize"), "lineSpacing": view.get("s_linespacing"),
            "regularFont": getattr(font, "name", None), "errors": errors}


# ---------------------------------------------------------------- commands (bridge side)

def run_child(req, books, payload):
    import datetime
    import secrets
    import shutil
    import subprocess
    import ptx_bridge as pb
    import headless
    pdir, prj = pb.resolve_project(req)
    wd = pb.resolve_workdir(req)
    state = pb.state_dirs(wd)
    pb.prepare_engine()
    config = req.get("config") or "Default"
    if re.search(r'[\\/:*?"<>|]', config) or config in (".", ".."):
        raise pb.BridgeError(f"{config!r} is not a valid configuration name.")
    if config != "Default" and not os.path.isfile(os.path.join(pdir, "shared", "ptxprint", config, "ptxprint.cfg")):
        raise pb.BridgeError(f"The project has no saved PTXprint configuration called “{config}”.")
    run = os.path.join(wd, datetime.datetime.now().strftime("styles-%Y%m%d-%H%M%S-") + secrets.token_hex(4))
    try:
        tmp = os.path.join(run, "tmp")
        os.makedirs(tmp)
        dest = pb.copy_project(pdir, prj, os.path.join(run, "projects"), books, config)
        cmd = [sys.executable, "-I", "-X", "utf8", os.path.abspath(__file__), "--child"]
        if headless.PTX_DIR != headless.DEFAULT_PTX_DIR:
            cmd += ["--ptx-dir", headless.PTX_DIR]
        data = dict(payload, projectDir=dest, config=config, macros=headless.MACROS_DIR, books=books)
        try:
            out = pb.run_save_child(cmd, tmp, pb.child_env(state, tmp), (json.dumps(data) + "\n").encode("utf-8"),
                                    CHILD_TIMEOUT)
        except subprocess.TimeoutExpired:
            raise pb.BridgeError("Reading the styles took too long and was stopped.")
        out = out.decode("utf-8", errors="replace")
        res = pb.child_result(out)
        if not res or not res.get("ok"):
            raise pb.BridgeError((res or {}).get("error") or "PTXprint could not read the styles.",
                                 (res or {}).get("log") or pb.tail(out))
        return res
    finally:
        shutil.rmtree(run, ignore_errors=True)


def cmd_list_styles(req):
    import ptx_bridge as pb
    ops = req.get("styles") or []
    try:
        ops = extras.APPLIERS["styles"].check(ops, {})
    except extras.ExtrasError as e:
        raise pb.BridgeError(str(e))
    res = run_child(req, [], {"what": "styles", "ops": ops})
    res.pop("type", None)
    return res


def cmd_markers_in_books(req):
    import ptx_bridge as pb
    books = req.get("books")
    if not isinstance(books, list) or not books or len(books) > MAX_BOOKS:
        raise pb.BridgeError("Choose the books to look in.")
    books = [str(b).strip().upper() for b in books]
    if any(not BOOK_RE.match(b) for b in books):
        raise pb.BridgeError("Not a book code: " + ", ".join(b for b in books if not BOOK_RE.match(b)) + ".")
    res = run_child(req, books, {"what": "markers"})
    return {"markers": res.get("markers") or []}


COMMANDS = {"listStyles": cmd_list_styles, "markersInBooks": cmd_markers_in_books}
JOB_COMMANDS = {"listStyles", "markersInBooks"}


def _child():
    import headless
    args = sys.argv[2:]
    if args[:1] == ["--ptx-dir"] and len(args) > 1:
        headless.use_ptx_dir(args[1])
    headless.install_gi_stub()
    headless.add_ptxprint_path()
    from ptxprint.ptsettings import ParatextSettings
    from ptxprint.view import ViewModel
    ParatextSettings.saveAs = lambda self, fname: None
    ViewModel.triggervcs = property(lambda self: False, lambda self, v: None)
    req = json.loads(sys.stdin.readline())
    try:
        res = child_main(req)
    except Exception as e:
        import traceback
        res = {"ok": False, "error": f"PTXprint could not read the styles ({type(e).__name__}: {e}).",
               "log": traceback.format_exc()[-3000:]}
    sys.stdout.write("\n" + json.dumps(res, ensure_ascii=False) + "\n")
    sys.stdout.flush()


if __name__ == "__main__" and sys.argv[1:2] == ["--child"]:
    _child()
