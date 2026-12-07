"""Builds src/ptxprint-views.json: PTXprint's own views (Mini, Basic, Regular, Full) as data.

Run with the engine's Python (it imports the bundled, pinned PTXprint package headless):

    engine\\python\\python.exe -I -X utf8 scripts\\extract-views.py

Sources, all from the bundled PTXprint (engine/ptxprint/python/lib/ptxprint, pinned commit in
engine/BUILD-INFO.json):
- ptxprint.glade: the main notebook's tabs, frames, controls, labels, tooltips, options, ranges;
- gtkview.py: the view-level lists (_ui_minimal = Mini 2, _ui_basic = Basic 4, _ui_regular =
  Regular 5; everything else = Full 6; _ui_keepHidden never shown), read with `ast`;
- modelmap.py: which ptxprint.cfg key each control saves to;
- view.py gladeDefaults(): the value a control starts with when a configuration doesn't set it.

A control is shown at a view level when it and every ancestor PTXprint toggles (ids with the
prefixes gtkview.py collects into allControls) are in that level's lists, as set_uiChangeLevel does.
Controls inside a box PTXprint never shows (no id, not visible, no-show-all) are left out entirely.
Controls that save a configuration key and are a check box, switch, number, list, text box, text
area, colour, radio group, file chooser (kind `path`) or the regular font become settings; every other
control a user can see is listed under `notBuilt` with why.

PTXprint's enable/disable tables (gtkview.py _sensitivities, _nonsensitivities, _collapsibleSections)
become each setting's `requires` (the innermost control it needs) and `requiresAlso` (the others);
rules that can't be put that way are listed under `rulesNotApplied` with their gtkview.py line.

Built in PTXprint's code, not its glade, and added here from that code: the TeXpert settings
(texpert.py, shown as gtkview.py setupTeXOptions builds them, one expandable group per category on
the Advanced tab), the complex-script settings (scriptsnippets.py dialogstruct, which PTXprint opens
in a small dialog from Fonts+script; here an expandable group), and the options of lists PTXprint
fills in code (Text script from gtkview.py _allscripts, Merging mode from gtkpolyglot.py).
"""
import ast
import json
import os
import re
import sys
import xml.etree.ElementTree as ET

sys.dont_write_bytecode = True     # no __pycache__ in the engine folder

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "engine", "bridge"))
import headless  # noqa: E402

headless.install_gi_stub()
headless.add_ptxprint_path()
from ptxprint.modelmap import ModelMap  # noqa: E402
from ptxprint.view import gladeDefaults  # noqa: E402

PKG = os.path.join(headless.PTX_DIR, "python", "lib", "ptxprint")
OUT = os.path.join(ROOT, "src", "ptxprint-views.json")
# The settings the dialog offers, for the bridge: the only keys typeset and saveConfig accept
BRIDGE_OUT = os.path.join(ROOT, "engine", "bridge", "view_settings.json")

# gtkview.py: ids with these prefixes are in allControls, so set_uiChangeLevel shows or hides them
CTRL_PREFIXES = {"bl", "btn", "bx", "c", "col", "ecb", "ex", "fcb", "fr", "gr", "l", "lb", "r", "s",
                 "scr", "t", "tb", "textv", "tv", "rule", "img"}
# Controls a user acts on (for the not-built list); labels and containers are left out
INTERACTIVE = {"bl", "btn", "c", "col", "ecb", "fcb", "r", "s", "t", "textv", "tv"}
# Words that keep their capital in sentence case (names, scripts, products)
KEEP_CAPS = set("""Bible Biblical Paratext PTXprint Strong Strong's Strongs Hebrew Greek English Graphite
    Transcelerator Scripture Arabic Latin Roman Unicode Thai Ethiopic Devanagari Myanmar Tibetan
    Syriac Indic Chinese Japanese Korean Cyrillic Mongolian Windows Linux Mac DBL USFM XeTeX TeX
    Bibles Testament Testaments""".split())
# Keys never offered: the configuration's password
SKIP_KEYS = {"config/pwd"}
LEVEL_LISTS = (("_ui_minimal", 2), ("_ui_basic", 4), ("_ui_regular", 5), ("_ui_full", 6))
# Settings PTXprint enables only when another one has a value, in its handlers rather than its tables:
# widget -> (widget it depends on, values that enable it ("x*": the options starting x), source).
# The declarative tables (gtkview.py _sensitivities, _nonsensitivities, _collapsibleSections) are read.
REQUIRES = {
    "c_variableLineSpacing": ("c_noGrid", ["True"], "gtkview.py:7563"),     # onGridSettingChanged
    "col_noteLines": ("c_noteLines", ["True"], "gtkview.py:7585"),           # onNoteLinesClicked
    "col_spotColor": ("fcb_outputFormat", ["Spot"], "gtkview.py:2739"),      # enableDisableSpotColor
    "s_spotColorTolerance": ("fcb_outputFormat", ["Spot"], "gtkview.py:2739"),
    "btn_selectXrFile": ("fcb_xRefExtListSource", ["custom"], "gtkview.py:7229"),
    "fr_strongs": ("fcb_xRefExtListSource", ["strongs*"], "gtkview.py:7228"),
}
# _sensitivities keys that aren't widgets: "noGrid" is applied by onGridSettingChanged (REQUIRES above)
SENS_SKIP = {"noGrid"}
# File choosers PTXprint saves as a path (view.py _attributes, modelmap.py): widget -> what it takes
PATH_KINDS = {
    "btn_selectWatermarkPDF": "pdf", "btn_selectDiffPDF": "pdf",
    "btn_selectFrontPDFs": "pdfs", "btn_selectBackPDFs": "pdfs",
    "btn_selectPageBorderPDF": "pdf", "btn_selectSectionHeaderPDF": "pdf",
    "btn_selectEndOfBookPDF": "pdf", "btn_selectVerseDecorator": "pdf",
    "btn_selectFigureFolder": "folder", "btn_selectXrFile": "xrf", "btn_chooseBibleModule": "sfm",
}
# TeXpert categories not offered: widget group -> why
TEXPERT_HIDDEN = {"PRV": "PTXprint's own preview window; not used here"}
DEFERRED = "Deferred"
# Not built, whole tab: why
NOT_BUILT_TAB = {"tb_Printers": DEFERRED}
# Settings PTXprint sets to the same value when this one changes (gtkview.py onGridSettingChanged)
ALSO_SETS = {"c_noGrid": ["c_variableLineSpacing", "c_allowUnbalanced"]}
# Labels PTXprint puts under the control, not beside it in a grid row
LABEL_FOR = {"col_ndiffColor": "l_ndiffNew", "col_odiffColor": "l_ndiffOld", "btn_chooseBibleModule": "r_book_module"}
# Controls with no label beside them in a grid: labelled from their box or PTXprint's name for them
LABEL_FALLBACK = {"c_noGrid", "c_usetoc1", "c_usetoc2", "c_usetoc3", "t_tocTitle", "t_fncallers", "t_xrcallers",
                  "t_missingChars", "t_interlinearLang", "textv_copyright", "textv_colophon", "fcb_diglotMerge"}
# Kept hidden by set_uiChangeLevel but shown by PTXprint's code with the control they depend on
SHOWN_BY_CODE = {"col_noteLines"}
# Why a control with a ptxprint.cfg key is still not built
NOT_BUILT_WHY = {
    "ecb_booklist": "the book list: the dialog's What to export picker chooses the books",
    "fcb_hdrLeftSide": "its options are the diglot's texts, which PTXprint fills in code from the diglot's projects",
    "fcb_hdrCenterSide": "its options are the diglot's texts, which PTXprint fills in code from the diglot's projects",
    "fcb_hdrRightSide": "its options are the diglot's texts, which PTXprint fills in code from the diglot's projects",
    "btn_selectScript": "custom scripts never run here",
    "s_maxproc": "its default and range are this computer's processor count",
    "btn_strongsGenerate": "Not built: writes a book into the project",
    "btn_coverGenerate": DEFERRED,
}
# texpert.py's Maximum parallel processes: default and range come from the computer's processor count
TEXPERT_SKIP = {"maxproc"}
# Controls with a ptxprint.cfg key that are never offered here: id (a radio group's r_<name>) -> why
CUSTOM_SCRIPTS = "Custom scripts don't run in Paratext 10 (they could run any program)"
NOT_OFFERED = {
    "c_processScript": CUSTOM_SCRIPTS,
    "r_when2processScript": CUSTOM_SCRIPTS,
    "btn_chooseBibleModule": ("What to export chooses the books here, and a typeset run always prints those, so a "
                              "Bible module would never be used"),
}


def norm(text):
    return re.sub(r"\s+", " ", text or "").strip()


def sentence_case(label):
    """PTXprint's Title Case label in Paratext 10's sentence case (design label rule): PTXprint's trailing
    colon is kept, a trailing "..." is dropped and a quoted '...' is a proper ellipsis."""
    s = re.sub(r"\s*\.\.\.(?=:?$)", "", norm(label)).replace("'...'", "'…'")
    first = re.search(r"[A-Za-z]", s)
    start = first.end() if first else 0

    def low(m):
        w = m.group(0)
        if m.start() < start or w in KEEP_CAPS or w.rstrip("s") in KEEP_CAPS:
            return w
        return w.lower()
    return re.sub(r"(?<![A-Za-z0-9])[A-Z][a-z]+(?:'[a-z]+)?(?![A-Za-z0-9])", low, s)


def view_levels():
    tree = ast.parse(open(os.path.join(PKG, "gtkview.py"), encoding="utf-8").read())
    lists = {}
    for node in tree.body:
        if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
            name = node.targets[0].id
            v = node.value
            # _x = """...""".split()
            if isinstance(v, ast.Call) and isinstance(v.func, ast.Attribute) and v.func.attr == "split" \
                    and isinstance(v.func.value, ast.Constant) and isinstance(v.func.value.value, str):
                lists[name] = v.func.value.value.split()
    level = {}
    for name, lv in LEVEL_LISTS:
        for w in lists.get(name, []):
            level.setdefault(w, lv)
    return level, set(lists.get("_ui_keepHidden", []))


def _literal(node):
    """A literal, with PTXprint's _("text") read as "text"."""
    if isinstance(node, ast.Call) and getattr(node.func, "id", "") == "_" and node.args:
        return _literal(node.args[0])
    if isinstance(node, ast.Dict):
        return {_literal(k): _literal(v) for k, v in zip(node.keys, node.values)}
    if isinstance(node, (ast.List, ast.Tuple)):
        items = [_literal(e) for e in node.elts]
        return tuple(items) if isinstance(node, ast.Tuple) else items
    return ast.literal_eval(node)


def sens_tables():
    """gtkview.py's enable/disable tables: [(controller, targets, line, enables)] in the order its
    loadConfig applies them (_sensitivities, then _nonsensitivities, which disable), then
    _collapsibleSections (contents hidden until the check box is on)."""
    tree = ast.parse(open(os.path.join(PKG, "gtkview.py"), encoding="utf-8").read())
    found = {}
    for node in tree.body:
        if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
            found[node.targets[0].id] = node.value
    res = []
    for name, enables in (("_sensitivities", True), ("_nonsensitivities", False)):
        d = found[name]
        res += [(_literal(k), _literal(v), k.lineno, enables) for k, v in zip(d.keys, d.values)]
    for e in found["_collapsibleSections"].elts:
        _frame, contents, check, _desc = _literal(e)
        res.append((check, [contents], e.lineno, True))
    return res


def code_dict(filename, name):
    """The dict literal PTXprint assigns to `name` in one of its .py files (module level or in a method)."""
    tree = ast.parse(open(os.path.join(PKG, filename), encoding="utf-8").read())
    for node in ast.walk(tree):
        if isinstance(node, ast.Assign) and isinstance(node.value, ast.Dict) and any(
                isinstance(t, ast.Name) and t.id == name for t in node.targets):
            return _literal(node.value)
    raise SystemExit(f"{filename}: no dict {name}")


def number_fields(val):
    """A texpert.py spinner (default, lower, upper, step, page, digits) as a number setting's fields."""
    from ptxprint.utils import f2s
    return {"default": f2s(val[0]), "min": float(val[1]), "max": float(val[2]), "step": float(val[3]),
            "digits": int(val[5])}


def clamp_number_defaults(tabs):
    """A spin button's value stays within its range (GTK clamps it, as headless PTXprint's ViewModel.set
    does), so a glade value outside it (e.g. 0 for a rule length of 20-100) is not what PTXprint uses."""
    from ptxprint.utils import f2s
    for t in tabs:
        for g in t["groups"]:
            for s in g["settings"]:
                if s["kind"] != "number" or "default" not in s:
                    continue
                try:
                    v = float(s["default"])
                except ValueError:
                    continue
                c = min(max(v, s.get("min", v)), s.get("max", v))
                if c != v:
                    s["default"] = f2s(c)


def main():
    glade_path = os.path.join(PKG, "ptxprint.glade")
    root = ET.parse(glade_path).getroot()
    # line numbers for citations
    lines = {}
    with open(glade_path, encoding="utf-8") as f:
        for i, line in enumerate(f, 1):
            m = re.search(r'<object class="[^"]+" id="([^"]+)"', line)
            if m:
                lines.setdefault(m.group(1), i)
    parent = {c: p for p in root.iter() for c in p}
    objs = {o.get("id"): o for o in root.iter("object") if o.get("id")}
    level, keep_hidden = view_levels()
    defaults = gladeDefaults()
    # Lists PTXprint fills in code: [(value, label)]. Scripts: "Default" first, then by name
    scripts = code_dict("gtkview.py", "_allscripts")
    merge = code_dict("gtkpolyglot.py", "merge_types")      # label -> value
    CODE_OPTIONS = {"fcb_script": sorted(scripts.items(), key=lambda kv: (kv[0] != "Zyyy", kv[1].lower())),
                    "fcb_diglotMerge": [(v, k) for k, v in merge.items()]}
    PROPER_NAMES = {"fcb_script"}       # script names keep their capitals
    # A control can save to several keys (ecb_pagesize: paper/pagesize, height, width); the bridge
    # sets them all. Its key here is the one named like the control, else the first.
    keys_of = {}
    for k, v in ModelMap.items():
        if v.widget and not k.endswith("_") and k not in SKIP_KEYS:
            keys_of.setdefault(v.widget, []).append(k)
    key_of = {}
    for w, ks in keys_of.items():
        suffix = w.split("_", 1)[-1].lower()
        key_of[w] = next((k for k in ks if k.split("/")[-1].lower() == suffix), ks[0])

    def prop(o, name, default=None):
        for p in o.findall("property"):
            if p.get("name") == name:
                return p.text
        return default

    # A text area saves its buffer's key (textv_copyright shows txbf_copyright: project/copyright)
    for wid, o in objs.items():
        if wid.startswith("textv_") and prop(o, "buffer") in key_of:
            key_of[wid] = key_of[prop(o, "buffer")]

    def obj_parent(o):
        p = parent.get(o)
        while p is not None and p.tag != "object":
            p = parent.get(p)
        return p

    def ancestors(o):
        p = obj_parent(o)
        while p is not None:
            yield p
            p = obj_parent(p)

    def own_level(wid):
        if wid in keep_hidden and wid not in SHOWN_BY_CODE:
            return 99
        return level.get(wid, 6)

    def never_shown(o):
        # PTXprint's code can't reach a box with no id, so one that isn't visible and has no-show-all
        # stays hidden (e.g. the cross-reference source radios, glade ~24416)
        return any(not a.get("id") and prop(a, "visible") != "True" and prop(a, "no-show-all") == "True"
                   for a in [o, *ancestors(o)])

    def eff_level(o):
        if never_shown(o):
            return 99
        # a container with no id is never toggled by set_uiChangeLevel, so it is always shown
        lv = own_level(o.get("id")) if o.get("id") else 0
        for a in ancestors(o):
            aid = a.get("id")
            if aid and aid.split("_", 1)[0] in CTRL_PREFIXES and "_" in aid:
                lv = max(lv, own_level(aid))
        return lv

    def label_text(o):
        """Text of a label object, or of the first label inside a container (event box, box)."""
        if o.get("class") == "GtkLabel":
            return norm(prop(o, "label"))
        if o.get("class") in ("GtkCheckButton", "GtkRadioButton", "GtkToggleButton", "GtkButton"):
            return norm(prop(o, "label"))
        for d in o.iter("object"):
            if d.get("class") == "GtkLabel" and prop(d, "label"):
                return norm(prop(d, "label"))
        return ""

    def child_of_type(o, typ):
        for c in o.findall("child"):
            if c.get("type") == typ:
                return c.find("object")
        return None

    # label objects by the grid cell they sit in, and by l_<suffix>
    labels_by_suffix = {}
    for wid, o in objs.items():
        if wid.startswith("l_") and o.get("class") == "GtkLabel":
            labels_by_suffix.setdefault(wid[2:].lower(), o)

    def packing(childnode):
        pk = childnode.find("packing")
        if pk is None:
            return None
        return {p.get("name"): p.text for p in pk.findall("property")}

    def grid_label(o):
        """The label at the left of the control in the same GtkGrid row."""
        node = o
        while True:
            ch = parent.get(node)
            if ch is None:
                return None
            gp = parent.get(ch)
            if gp is None:
                return None
            if gp.tag == "object" and gp.get("class") == "GtkGrid":
                pos = packing(ch)
                break
            if gp.tag == "object" and gp.get("class") not in ("GtkEventBox", "GtkAlignment"):
                return None
            node = gp
        if not pos:
            return None
        row, col = pos.get("top-attach", "0"), int(pos.get("left-attach", "0"))
        best = None
        for c in gp.findall("child"):
            ob = c.find("object")
            pk = packing(c)
            if ob is None or not pk or pk.get("top-attach", "0") != row:
                continue
            lc = int(pk.get("left-attach", "0"))
            # a label, or a check box that labels the box beside it ("☐ Binding gutter (mm): [ 0 ]")
            if lc < col and ob.get("class") in ("GtkLabel", "GtkEventBox", "GtkCheckButton"):
                txt = label_text(ob)
                if txt and (best is None or lc > best[0]):
                    best = (lc, txt, ob)
        return best

    def control_label(wid, o):
        if wid in LABEL_FOR:
            lo = objs[LABEL_FOR[wid]]
            return label_text(lo), prop(lo, "tooltip-text")
        own = norm(prop(o, "label"))
        if own and o.get("class") in ("GtkCheckButton", "GtkRadioButton", "GtkToggleButton"):
            return own, prop(o, "tooltip-text")
        suffix = wid.split("_", 1)[1].lower()
        lo = labels_by_suffix.get(suffix)
        if lo is not None and prop(lo, "label"):
            return norm(prop(lo, "label")), prop(lo, "tooltip-text")
        for lid, lo in objs.items():
            if lo.get("class") == "GtkLabel" and prop(lo, "mnemonic-widget") == wid and prop(lo, "label"):
                return norm(prop(lo, "label")), prop(lo, "tooltip-text")
        g = grid_label(o)
        if g:
            lab = g[2] if g[2].get("class") == "GtkLabel" else next(
                (d for d in g[2].iter("object") if d.get("class") == "GtkLabel"), g[2])
            return g[1], prop(lab, "tooltip-text")
        if own or wid not in LABEL_FALLBACK:
            return own, None
        # No label beside it in a grid: a label before it in its box, else PTXprint's own name for it
        # (glade "name", as its settings search shows it; " Entry" names the GTK widget, not the
        # setting), else a check box before it in its box ("☑ Interlinear & code: [ ]")
        lab = box_sibling(o, ("GtkLabel",))
        if lab is not None:
            return label_text(lab), prop(lab, "tooltip-text")
        name = re.sub(r"\s+entry$", "", norm(prop(o, "name")), flags=re.I).rstrip(": ")
        if name:
            return name, None
        cb = box_sibling(o, ("GtkCheckButton",))
        return (label_text(cb), None) if cb is not None else ("", None)

    def path_label(wid, o):
        """A file chooser's label: PTXprint's label for it, else its own name for it (glade "name", as
        its settings search shows it, without the tab name before a colon). Its button says "Select..."."""
        if wid in LABEL_FOR:
            lo = objs[LABEL_FOR[wid]]
            return label_text(lo), prop(lo, "tooltip-text")
        lo = labels_by_suffix.get(wid.split("_", 1)[1].lower())
        if lo is not None and prop(lo, "label"):
            return norm(prop(lo, "label")), prop(lo, "tooltip-text")
        return re.sub(r"^[^:]*:\s*", "", norm(prop(o, "name"))), None

    def box_sibling(o, classes, after=False):
        """The nearest object of one of `classes` with text before (or after) `o` in its GtkBox."""
        box = parent.get(parent.get(o)) if parent.get(o) is not None else None
        if box is None or box.get("class") != "GtkBox":
            return None
        sibs = [c.find("object") for c in box.findall("child")]
        i = sibs.index(o)
        for s in (sibs[i + 1:] if after else reversed(sibs[:i])):
            if s is not None and s.get("class") in classes and label_text(s):
                return s
        return None

    def model_options(o):
        """[(value, label)] of a combo box: GtkComboBoxText items, or its list store's rows."""
        items = o.find("items")
        if items is not None:
            return [(it.get("id") or norm(it.text), norm(it.text)) for it in items.findall("item")]
        model = objs.get(prop(o, "model") or "")
        if model is None:
            return []
        idcol = int(prop(o, "id-column", "0") or 0)
        textcol = None
        for cell in o.iter("attributes"):
            for a in cell.findall("attribute"):
                if a.get("name") == "text":
                    textcol = int(a.text)
                    break
            if textcol is not None:
                break
        if textcol is None:
            textcol = int(prop(o, "entry-text-column", "0") or 0)
        res = []
        for row in model.iter("row"):
            cols = {int(c.get("id")): norm(c.text) for c in row.findall("col")}
            res.append((cols.get(idcol, cols.get(textcol, "")), cols.get(textcol, cols.get(idcol, ""))))
        return res

    def tooltip(o, fallback=None):
        t = prop(o, "tooltip-text") or prop(o, "tooltip-markup") or fallback
        return norm(re.sub(r"<[^>]+>", "", t)) if t else None

    def complex_scripts_group(lv, groups, seen):
        """scriptsnippets.py: the check boxes PTXprint's "Additional Script Settings..." dialog shows for
        the text's script (gtkview.py onScrSettingsClicked), each enabled only for the scripts it is for."""
        import ptxprint.scriptsnippets as sn
        boxes = {}
        for code in scripts:
            cls = getattr(sn, code.lower(), None)
            for mb in (getattr(cls, "dialogstruct", None) or []):
                boxes.setdefault(mb.modelid, (mb, []))[1].append(code)
        gid = "scr_complexScripts"
        ptx = norm(prop(objs["l_complexScript"], "label"))
        groups[gid] = {"id": gid, "label": sentence_case(ptx), "ptxLabel": ptx, "level": lv,
                       "line": lines.get("btn_scrsettings"), "expandable": True, "settings": []}
        for wid, (mb, codes) in boxes.items():
            seen.add(wid)
            s = {"id": wid, "key": key_of[wid], "kind": "check", "label": sentence_case(mb.label),
                 "ptxLabel": mb.label, "level": lv, "line": None, "source": "scriptsnippets.py"}
            if mb.tip:
                s["tooltip"] = norm(mb.tip)
            s["default"] = "False"
            s["requires"] = {"key": key_of["fcb_script"], "values": codes}
            groups[gid]["settings"].append(s)
        return gid

    def texpert_groups(lv, groups, not_built, seen):
        """texpert.py's settings, one expandable group per category as gtkview.py setupTeXOptions shows
        them, saved in [texpert] as texpert.py saveConfig writes them."""
        from ptxprint.texpert import texpertOptions, widgetName
        cats = code_dict("gtkview.py", "groupCats")
        src = open(os.path.join(PKG, "texpert.py"), encoding="utf-8").read().splitlines()
        res = []
        for k, opt in texpertOptions.items():
            wid = widgetName(opt)
            line = next((i for i, t in enumerate(src, 1) if re.match(rf'\s*"{re.escape(k)}"\s*:', t)), None)
            if opt.ident in TEXPERT_SKIP or opt.group in TEXPERT_HIDDEN:
                not_built.append({"id": wid, "label": sentence_case(opt.name), "level": lv,
                                  "source": f"texpert.py:{line}",
                                  "why": TEXPERT_HIDDEN.get(opt.group) or NOT_BUILT_WHY[wid]})
                continue
            gid = "ex_texpert" + opt.group
            if gid not in groups:
                groups[gid] = {"id": gid, "label": sentence_case(cats[opt.group]), "ptxLabel": cats[opt.group],
                               "level": lv, "line": None, "expandable": True, "settings": []}
                res.append(gid)
            seen.add(wid)
            s = {"id": wid, "key": f"texpert/{opt.ident}", "label": sentence_case(opt.name), "ptxLabel": opt.name,
                 "level": lv, "line": None, "source": f"texpert.py:{line}", "tooltip": norm(opt.descr)}
            if wid.startswith("c_"):
                s.update(kind="check", default="True" if opt.val else "False")
            elif wid.startswith("s_"):
                s.update(kind="number", **number_fields(opt.val))
            else:
                s.update(kind="choice", default=next(iter(opt.val)), closed=True,
                         options=[{"value": v, "label": t if re.search(r"\d", t) else sentence_case(t),
                                   "ptxLabel": t} for v, t in opt.val.items()])
            groups[gid]["settings"].append(s)
        return res

    def radio_buttons(rid):
        return {w[len(rid) + 1:]: o for w, o in objs.items()
                if w.startswith(rid + "_") and o.get("class") == "GtkRadioButton"}

    def apply_requirements(tabs):
        """PTXprint's enable/disable rules on the built settings: `requires` (the one the dialog checks:
        the innermost controller) and `requiresAlso` (the others PTXprint also needs). Returns the
        rules that can't be expressed."""
        every = [s for t in tabs for g in t["groups"] for s in g["settings"]]
        by_id = {s["id"]: s for s in every}
        by_key = {s["key"]: s for s in every}
        under = {}      # id(glade object) -> settings inside it (GTK disables a container's children)
        for s in every:
            for o in (radio_buttons(s["id"]).values() if s["kind"] == "radio" else [objs.get(s["id"])]):
                for a in ([o, *ancestors(o)] if o is not None else []):
                    if s not in under.setdefault(id(a), []):
                        under[id(a)].append(s)

        def depth(wid):
            return sum(1 for _ in ancestors(objs[wid])) if wid in objs else 0

        # (controller, target, values that enable it, source, order), simulating sensiVisible per value
        rules = []
        by_ctrl = {}
        for k, targets, line, enables in sens_tables():
            if k not in SENS_SKIP:
                by_ctrl.setdefault(k, []).append((targets, line, enables))
        for k, entries in by_ctrl.items():
            vals = list(radio_buttons(k)) if k.startswith("r_") else ["True", "False"]
            final, src = {}, {}
            for v in vals:
                state = {}
                for targets, line, enables in entries:
                    if isinstance(targets, dict):   # a radio group: each button's list follows it
                        s = anyset = False
                        for a, ws in targets.items():
                            s = a == f"{k}_{v}"
                            anyset = anyset or s
                            for w in ws:
                                state[w] = s == enables
                                src.setdefault(w, line)
                        if not anyset:
                            for w in next(iter(targets.values())):
                                state[w] = s == enables
                    else:
                        for w in targets:
                            state[w] = (v == "True") == enables
                            src.setdefault(w, line)
                for w, st in state.items():
                    final.setdefault(w, {})[v] = st
            for w, m in final.items():
                ok = [v for v in vals if m[v]]
                if len(ok) < len(vals):
                    rules.append((k, w, ok, f"gtkview.py:{src[w]}", len(rules)))
        for w, (k, vals, source) in REQUIRES.items():
            rules.append((k, w, vals, source, len(rules)))

        not_applied = {}

        def cannot(source, ctrl, target, why):
            e = not_applied.setdefault((source, ctrl, why), {"source": source, "controller": ctrl,
                                                             "targets": [], "why": why})
            if target not in e["targets"]:
                e["targets"].append(target)

        reqs = {}
        radio_parts = {}
        for ctrl, w, ok, source, n in rules:
            on = by_id.get(ctrl)
            rid = next((r for r in by_id if by_id[r]["kind"] == "radio" and w.startswith(r + "_")
                        and w in objs and objs[w].get("class") == "GtkRadioButton"), None)
            if w in by_id:
                hits = [by_id[w]]
            elif rid:
                if on is not None:
                    radio_parts.setdefault((rid, ctrl), {})[w[len(rid) + 1:]] = (ok, source, n)
                hits = [by_id[rid]]
            else:
                hits = under.get(id(objs[w]), []) if w in objs else []
            hits = [s for s in hits if s is not on]
            if not hits:
                continue
            if on is None:
                cannot(source, ctrl, w, "the control it depends on isn't a setting here")
                continue
            if rid:
                continue
            if any(v.endswith("*") for v in ok):
                ok = [o["value"] for o in on.get("options", []) if any(
                    o["value"].startswith(v[:-1]) for v in ok if v.endswith("*"))]
            for s in hits:
                reqs.setdefault(s["id"], []).append({"key": on["key"], "values": ok, "source": source,
                                                     "depth": depth(w), "order": n})
        # a rule on some of a radio group's buttons: a setting rule only if it covers every button alike
        for (rid, ctrl), parts in radio_parts.items():
            oks = {tuple(p[0]) for p in parts.values()}
            if set(parts) == set(radio_buttons(rid)) and len(oks) == 1:
                p = next(iter(parts.values()))
                reqs.setdefault(rid, []).append({"key": by_id[ctrl]["key"], "values": p[0], "source": p[1],
                                                 "depth": depth(f"{rid}_{next(iter(parts))}"), "order": p[2]})
            else:
                for b, p in parts.items():
                    cannot(p[1], ctrl, f"{rid}_{b}", "disables some of a radio group's buttons, not the setting")

        deps = {sid: {r["key"] for r in rs} for sid, rs in reqs.items()}

        def closure(key):
            seen, todo = set(), [key]
            while todo:
                s2 = by_key.get(todo.pop())
                for d in deps.get(s2["id"], ()) if s2 else ():
                    if d not in seen:
                        seen.add(d)
                        todo.append(d)
            return seen

        for sid, rs in reqs.items():
            merged = {}
            for r in rs:
                m = merged.setdefault(r["key"], dict(r))
                if m is not r:
                    m["values"] = [v for v in m["values"] if v in r["values"]]
                    m["depth"], m["order"] = max(m["depth"], r["depth"]), max(m["order"], r["order"])
            ms = []
            for m in merged.values():
                if m["values"]:
                    ms.append(m)
                else:
                    cannot(m["source"], by_key[m["key"]]["id"], sid, "its rules leave no value that enables it")
            # innermost first: a controller that itself depends on the others, then the deepest target,
            # then the rule PTXprint's loadConfig applies last
            ms = sorted(ms, key=lambda r: (-sum(1 for o in ms if o is not r and o["key"] in closure(r["key"])),
                                           -r["depth"], -r["order"]))
            out = [{"key": r["key"], "values": r["values"], "source": r["source"]} for r in ms]
            if out:
                by_id[sid]["requires"] = out[0]
            if len(out) > 1:
                by_id[sid]["requiresAlso"] = out[1:]
        # a file chooser with no tooltip of its own: the one of the check box or radio button it needs
        for s in every:
            req = s.get("requires")
            if s["kind"] == "path" and "tooltip" not in s and req:
                on = by_key[req["key"]]
                b = objs.get(f"{on['id']}_{req['values'][0]}") if on["kind"] == "radio" else None
                tip = tooltip(b) if b is not None else on.get("tooltip")
                if tip:
                    s["tooltip"] = tip
        src = open(os.path.join(PKG, "gtkview.py"), encoding="utf-8").read().splitlines()
        line = next(i for i, t in enumerate(src, 1) if t.startswith("_showActiveTabs"))
        res = list(not_applied.values())
        res.append({"source": f"gtkview.py:{line}", "controller": "_showActiveTabs", "targets": [],
                    "why": "shows a tab at a lower view level while its check box is on (visibility, not "
                           "enable/disable); view levels here are fixed"})
        return res

    # the main notebook's pages
    nbk = objs["nbk_Main"]
    tabs = []
    anon_ids = {}       # frames without an id: one group each, named in document order
    settings_seen = set()
    for ch in nbk.findall("child"):
        page = ch.find("object")
        if page is None or ch.get("type") == "tab":
            continue
        tab_id = page.get("id")
        if not tab_id or not tab_id.startswith("tb_"):
            continue
        # the tab's label follows the page as <child type="tab">
        sibs = list(nbk.findall("child"))
        idx = sibs.index(ch)
        tlabel = ""
        for s in sibs[idx + 1:idx + 2]:
            if s.get("type") == "tab" and s.find("object") is not None:
                tlabel = label_text(s.find("object"))
        tlevel = eff_level(page)
        if tlevel > 6:
            continue
        groups = {}
        order = []
        not_built = []

        def group_for(o):
            for a in ancestors(o):
                if a is page:
                    break
                cls, aid = a.get("class"), a.get("id")
                title = ""
                if cls == "GtkFrame":
                    lw = child_of_type(a, "label")
                    if lw is not None:
                        title = label_text(lw)
                        if lw.get("class") in ("GtkCheckButton",):
                            title = norm(prop(lw, "label"))
                    title = title or norm(prop(a, "label"))
                elif cls == "GtkExpander":
                    lw = child_of_type(a, "label")
                    title = label_text(lw) if lw is not None else norm(prop(a, "label"))
                elif aid and aid.startswith("tb_") and cls not in ("GtkFrame",):
                    # a sub-notebook page: its tab label follows it
                    pp = parent.get(parent.get(a))
                    if pp is not None and pp.get("class") == "GtkNotebook":
                        kids = list(pp.findall("child"))
                        k = next((i for i, c in enumerate(kids) if c.find("object") is a), None)
                        if k is not None and k + 1 < len(kids) and kids[k + 1].get("type") == "tab":
                            title = label_text(kids[k + 1].find("object"))
                if title:
                    return a, title
            return None, ""

        for o in page.iter("object"):
            wid = o.get("id")
            if not wid or "_" not in wid:
                continue
            pre = wid.split("_", 1)[0]
            if pre not in INTERACTIVE or wid == "btn_scrsettings":     # built as the Complex scripts group
                continue
            lv = eff_level(o)
            if lv > 6:
                continue
            g, gtitle = group_for(o)
            gid = (g.get("id") or anon_ids.setdefault(id(g), f"{tab_id}-frame{len(anon_ids) + 1}"))                 if g is not None else ""
            radio = re.match(r"^r_(.+)_(.+)$", wid)
            key_wid = f"r_{radio.group(1)}" if radio and f"r_{radio.group(1)}" in key_of else wid
            key = key_of.get(key_wid)
            label, ltip = path_label(wid, o) if wid in PATH_KINDS else control_label(wid, o)
            tip = tooltip(o, ltip)
            if key_wid in NOT_OFFERED:
                if not any(n["id"] == key_wid for n in not_built):
                    not_built.append({"id": key_wid, "label": sentence_case(label) if label else (tip or "")[:60],
                                      "level": lv, "line": lines.get(wid), "why": NOT_OFFERED[key_wid]})
                continue
            kind = None
            if key:
                if wid in PATH_KINDS:
                    kind = "path"
                elif pre == "c" and o.get("class") == "GtkSwitch":
                    kind = "switch"
                elif pre == "c":
                    kind = "check"
                elif pre == "col" and o.get("class") == "GtkColorButton":
                    kind = "colour"
                elif pre == "textv":
                    kind = "multiline"
                elif pre == "s":
                    kind = "number"
                elif pre in ("fcb", "ecb"):
                    kind = "choice"
                elif pre == "t" and o.get("class") == "GtkEntry":
                    kind = "text"
                elif radio:
                    kind = "radio"
                elif wid == "bl_fontR" or pre == "bl" and wid.startswith("bl_font"):
                    kind = "font"
            if kind is None or not label and kind not in ("radio", "font"):
                if label or tip:
                    why = NOT_BUILT_WHY.get(wid) or NOT_BUILT_TAB.get(tab_id)
                    if not why and key:
                        if not wid.startswith("btn_select"):
                            raise SystemExit(f"{wid} saves {key} but is not built: say why in NOT_BUILT_WHY")
                        why = "opens a file chooser"
                    not_built.append({"id": wid, "label": sentence_case(label) if label else (tip or "")[:60],
                                      "level": lv, "line": lines.get(wid), "why": why or "no ptxprint.cfg setting"})
                continue
            if gid not in groups:
                glv = eff_level(g) if g is not None else tlevel
                groups[gid] = {"id": gid, "label": sentence_case(gtitle), "ptxLabel": norm(gtitle),
                               "level": max(glv, tlevel), "line": lines.get(g.get("id")) if g is not None else None,
                               "settings": []}
                order.append(gid)
            grp = groups[gid]
            if kind == "radio":
                # one setting per radio group, its options the group's buttons
                sid = key_wid
                existing = next((s for s in grp["settings"] if s["id"] == sid), None)
                opt = {"value": radio.group(2), "label": sentence_case(label), "ptxLabel": label, "level": lv}
                if existing:
                    existing["options"].append(opt)
                    existing["level"] = min(existing["level"], lv)
                    continue
                if sid in settings_seen:
                    continue
                settings_seen.add(sid)
                s = {"id": sid, "key": key, "kind": "radio", "label": "", "ptxLabel": "",
                     "level": lv, "line": lines.get(wid), "options": [opt]}
                if tip:
                    s["tooltip"] = tip
                d = defaults.get(sid)
                if d is not None:
                    s["default"] = str(d)
                grp["settings"].append(s)
                continue
            if wid in settings_seen:
                continue
            settings_seen.add(wid)
            s = {"id": wid, "key": key, "kind": kind, "label": sentence_case(label), "ptxLabel": label,
                 "level": lv, "line": lines.get(wid)}
            if kind == "path":
                s["pathKind"] = PATH_KINDS[wid]
            if tip:
                s["tooltip"] = tip
            d = defaults.get(wid)
            if kind in ("check", "switch"):
                s["default"] = "True" if d else "False"
            elif d is not None and kind != "path":
                s["default"] = str(d)
            if kind == "switch":    # PTXprint's labels either side: off, then on
                on = box_sibling(o, ("GtkLabel",), after=True)
                if on is not None:
                    s["onLabel"], s["ptxOnLabel"] = sentence_case(label_text(on)), label_text(on)
            if wid in ALSO_SETS:
                s["alsoSets"] = [key_of[w] for w in ALSO_SETS[wid]]
            if kind == "number":
                adj = objs.get(prop(o, "adjustment") or "")
                if adj is not None:
                    for a, k2 in (("lower", "min"), ("upper", "max"), ("step-increment", "step")):
                        try:
                            s[k2] = float(prop(adj, a))
                        except (TypeError, ValueError):
                            pass
                    if "default" not in s and prop(adj, "value"):
                        s["default"] = prop(adj, "value")
                try:
                    s["digits"] = int(prop(o, "digits", "0"))
                except ValueError:
                    pass
            if kind == "choice":
                opts = model_options(o)
                if pre == "ecb":    # PTXprint stores an entry combo's text, not its item id
                    opts = [(t, t) for _, t in opts]
                if wid in CODE_OPTIONS:
                    opts = CODE_OPTIONS[wid]
                s["options"] = [{"value": v, "label": t if re.search(r"\d", t) or wid in PROPER_NAMES
                                 else sentence_case(t), "ptxLabel": t} for v, t in opts if v or t]
                if pre == "ecb":
                    s["editable"] = True
                    if "default" not in s:
                        try:
                            s["default"] = opts[int(prop(o, "active"))][1]
                        except (TypeError, ValueError, IndexError):
                            pass
                elif "default" not in s and prop(o, "active-id"):
                    s["default"] = prop(o, "active-id")
            grp["settings"].append(s)
        # Settings PTXprint builds in code, where it shows them
        scr = objs["btn_scrsettings"]
        if any(a is page for a in ancestors(scr)) and eff_level(scr) <= 6:
            after = group_for(scr)[0]
            gid = complex_scripts_group(eff_level(scr), groups, settings_seen)
            order.insert(order.index(after.get("id")) + 1 if after is not None and after.get("id") in order
                         else len(order), gid)
        tex = objs["gr_texoptions"]
        if any(a is page for a in ancestors(tex)) and eff_level(tex) <= 6:
            order.extend(texpert_groups(eff_level(tex), groups, not_built, settings_seen))
        # radio groups: the label is the frame's or the first option's
        out_groups = []
        for gid in order:
            g = groups[gid]
            for s in g["settings"]:
                if s["kind"] == "radio" and not s["label"]:
                    s["label"] = g["label"] or s["options"][0]["label"]
                    s["ptxLabel"] = g["ptxLabel"] or s["options"][0]["ptxLabel"]
            if g["settings"]:
                out_groups.append(g)
        tabs.append({"id": tab_id, "label": sentence_case(tlabel), "ptxLabel": tlabel, "level": tlevel,
                     "line": lines.get(tab_id), "groups": out_groups, "notBuilt": not_built})

    not_applied = apply_requirements(tabs)
    clamp_number_defaults(tabs)

    levels = []
    for row in objs["ls_uiLevel"].iter("row"):
        cols = {int(c.get("id")): norm(c.text) for c in row.findall("col")}
        levels.append({"level": int(cols[1]), "label": cols[0].split()[0], "ptxLabel": cols[0]})   # "Mini View" -> "Mini"
    info = json.load(open(os.path.join(ROOT, "engine", "BUILD-INFO.json"), encoding="utf-8"))
    schema = {"source": {"ptxprintCommit": info.get("ptxprintCommit"),
                         "files": ["ptxprint.glade", "gtkview.py", "modelmap.py", "view.py"]},
              "levels": levels, "tabs": tabs, "rulesNotApplied": not_applied}
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        json.dump(schema, f, ensure_ascii=False, indent=1)
        f.write("\n")
    every = [s for t in tabs for g in t["groups"] for s in g["settings"]]
    # the bridge names a setting inside a sentence: without PTXprint's trailing colon
    labels = {s["key"]: s["label"].rstrip(":").rstrip() for s in every}
    # What the bridge checks besides the key: a number's range, a closed list's values, the kinds
    # whose values have a form of their own
    checks = {}
    for s in every:
        if s["kind"] == "number" and ("min" in s or "max" in s):
            checks[s["key"]] = {"kind": "number", **{k: s[k] for k in ("min", "max") if k in s}}
        elif s["kind"] == "choice" and s.get("closed"):
            checks[s["key"]] = {"kind": "choice", "values": [o["value"] for o in s["options"]]}
        elif s["kind"] in ("colour", "multiline", "check", "switch"):
            checks[s["key"]] = {"kind": s["kind"]}
        elif s["kind"] == "path":
            checks[s["key"]] = {"kind": "path", "pathKind": s["pathKind"]}
    with open(BRIDGE_OUT, "w", encoding="utf-8", newline="\n") as f:
        json.dump({"source": "src/ptxprint-views.json (scripts/extract-views.py)",
                   "settings": dict(sorted(labels.items())), "checks": dict(sorted(checks.items()))},
                  f, ensure_ascii=False, indent=1)
        f.write("\n")
    n = {lv: 0 for lv in (2, 4, 5, 6)}
    for t in tabs:
        for g in t["groups"]:
            for s in g["settings"]:
                n[s["level"]] += 1
    print(f"wrote {OUT}: {len(tabs)} tabs; settings by level {n}; not built "
          f"{sum(len(t['notBuilt']) for t in tabs)}; kinds "
          f"{ {k: sum(1 for s in every if s['kind'] == k) for k in sorted({s['kind'] for s in every})} }; "
          f"requires {sum(1 for s in every if 'requires' in s)} (+{sum(len(s.get('requiresAlso', [])) for s in every)}"
          f" also); rules not applied {len(not_applied)}")


if __name__ == "__main__":
    main()
