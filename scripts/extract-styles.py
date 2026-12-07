"""Builds src/ptxprint-styles.json (and engine/bridge/style_controls.json): PTXprint's Styles tab as data.

Run with the engine's Python (it imports the bundled, pinned PTXprint package headless):

    engine\\python\\python.exe -I -X utf8 scripts\\extract-styles.py

Sources (bundled PTXprint, engine/ptxprint/python/lib/ptxprint):
- gtkstyleditor.py: `stylemap` (each control of the style form, the style key it edits, its label
  and default), the switch labels (`stylediverts`), the categories' order (`topLevelOrder`) and the
  Edit dialog's fields (`dialogKeys`);
- ptxprint.glade: labels, tooltips, ranges, options of tb_StyleEditor and dlg_styModsdialog, and the
  frame (expander) each control sits in;
- gtkview.py: the view level of each control (as extract-views.py reads it).
Labels are PTXprint's in sentence case without the trailing colon; tooltips word for word.
"""
import importlib.util
import json
import os
import re
import sys
import xml.etree.ElementTree as ET

sys.dont_write_bytecode = True
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_spec = importlib.util.spec_from_file_location("extract_views", os.path.join(ROOT, "scripts", "extract-views.py"))
xv = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(xv)
from ptxprint import gtkstyleditor as gse  # noqa: E402

OUT = os.path.join(ROOT, "src", "ptxprint-styles.json")
BRIDGE_OUT = os.path.join(ROOT, "engine", "bridge", "style_controls.json")
# Shown elsewhere in the tab (the header, the Edit form), not in the style form
NOT_IN_FORM = {"Marker", "Description", "mrktype"}
KINDS = {"s": "number", "c": "check", "col": "colour", "fcb": "list", "t": "text", "bl": "font"}
# The sidebar's position box has no label; PTXprint's Size and Position… button sets it
LABEL_FROM = {"t_sbPgPos": "btn_sbSizePosition", "fcb_stytcVpos": "l_tcVpos"}
SIDEBAR_DIALOGS = {
    "btn_sbBorders": "PTXprint's Borders dialog (borderstyle.py, about 40 settings) is not built yet",
    "btn_sbFGIDia": "PTXprint's Foreground image dialog (imagestyle.py) picks a file with its own chooser; not built yet",
    "btn_sbBGIDia": "PTXprint's Background image dialog (imagestyle.py) picks a file with its own chooser; not built yet",
    "btn_sbSizePosition": "PTXprint's Size and position dialog is not built yet; type the position code in the box beside it",
}


def main():
    glade_path = os.path.join(xv.PKG, "ptxprint.glade")
    root = ET.parse(glade_path).getroot()
    objs = {o.get("id"): o for o in root.iter("object") if o.get("id")}
    parent = {c: p for p in root.iter() for c in p}
    level, keep_hidden = xv.view_levels()

    def prop(o, name, default=None):
        for p in o.findall("property"):
            if p.get("name") == name:
                return p.text
        return default

    def label_of(o):
        text = prop(o, "label") or ""
        if o.get("id") == "l_styColor":         # PTXprint adds the colour's value on a second line
            text = text.split("\n")[0]
        return xv.sentence_case(text).rstrip(".")

    def tip(o):
        t = prop(o, "tooltip-text")
        return t.strip() if t else None

    def ancestors(o):
        p = parent.get(o)
        while p is not None:
            if p.tag == "object":
                yield p
            p = parent.get(p)

    def expander_label(ex):
        for c in ex.findall("child"):
            if c.get("type") == "label":
                return xv.sentence_case(prop(c.find("object"), "label"))
        return ""

    def group_of(o):
        for a in ancestors(o):
            if (a.get("id") or "").startswith("ex_sty"):
                return a.get("id")
        return None

    def lvl(wid):
        if wid in keep_hidden:
            return 99
        return level.get(wid, 6)

    def options(o):
        store = objs[prop(o, "model")]
        idcol = int(prop(o, "id-column", "0"))
        textcol = int(prop(o, "entry-text-column", "0"))
        res = []
        for row in store.iter("row"):
            cols = {int(c.get("id")): (c.text or "").strip() for c in row.findall("col")}
            res.append({"value": cols[idcol], "label": cols[textcol]})
        return res

    def number(o):
        adj = objs[prop(o, "adjustment")]
        return {"min": float(prop(adj, "lower", "0") or 0), "max": float(prop(adj, "upper", "0")),
                "step": float(prop(adj, "step-increment", "1")), "digits": int(prop(o, "digits", "0") or 0)}

    controls, groups = [], {}
    for key, v in gse.stylemap.items():
        cid, lid, default = v[0], v[1], v[2]
        if key in NOT_IN_FORM:
            continue
        o = objs[cid]
        lab = objs.get(LABEL_FROM.get(cid) or lid) if (LABEL_FROM.get(cid) or lid) else None
        if lab is None and prop(o, "label"):
            lab = o
        c = {"id": cid, "key": key, "kind": KINDS[cid.split("_", 1)[0]], "label": label_of(lab) if lab is not None else "",
             "tooltip": tip(o) or (tip(lab) if lab is not None else None), "default": default,
             "level": max(lvl(cid), 5), "group": group_of(o), "line": xv_line(glade_path, cid),
             "resettable": lid is not None}
        c = {k: v for k, v in c.items() if v is not None}
        if c["kind"] == "number":
            c.update(number(o))
        if c["kind"] == "list":
            c["options"] = options(o)
        controls.append(c)
        g = c.get("group")
        if g and g not in groups:
            groups[g] = {"id": g, "label": expander_label(objs[g])}
    # The switches' other labels (gtkstyleditor.py StyleEditorView.__init__ stylediverts)
    diverts = {"FontSize": "Font Scale:", "LineSpacing": "Baseline:"}
    for c in controls:
        if c["key"] in diverts:
            c["labelSwitched"] = xv.sentence_case(diverts[c["key"]])

    def button(bid):
        o = objs[bid]
        return {"label": xv.sentence_case(prop(o, "label") or ""), "tooltip": tip(o)}

    buttons = {b: button(b) for b in ("btn_styAdd", "btn_styDel", "btn_styReset", "btn_styEdit")}
    buttons["btn_styReset"]["label"] = "Reset"      # an icon in PTXprint
    search = next(o for o in objs["tb_StyleEditor"].iter("object") if o.get("class") == "GtkLabel"
                  and prop(o, "label") == "Find:")
    dialog = []
    dialog_labels = {"Marker": "⚠️Marker:", "EndMarker": "End Marker:", "Name": "Name:", "Description": "Description:"}
    texts = {prop(o, "label"): o for o in objs["dlg_styModsdialog"].iter("object") if o.get("class") == "GtkLabel"}
    for k, wid in gse.dialogKeys.items():
        w = objs[wid] if wid in objs else objs["textv_styDesc"]
        lab = objs["l_styType"] if k == "mrktype" else texts.get(dialog_labels[k])
        f = {"key": k, "id": wid, "label": xv.sentence_case(re.sub(r"^⚠️", "", prop(lab, "label") or "")),
             "required": "⚠" in (prop(lab, "label") or ""), "tooltip": tip(w) or tip(lab)}
        f = {k: v for k, v in f.items() if v is not None}
        if k == "mrktype":
            f["options"] = options(objs["fcb_styType"])
        dialog.append(f)
    hover = [{"label": xv.sentence_case(prop(o, "label")), "tooltip": tip(o)}
             for o in objs["tb_StyleEditor"].iter("object")
             if o.get("class") == "GtkLabel" and tip(o) and (prop(o, "label") or "").endswith("?")]
    not_built = [{"id": b, "label": xv.sentence_case((prop(objs[b], "label") or "").rstrip(".")) + "…",
                  "tooltip": tip(objs[b]), "why": why} for b, why in SIDEBAR_DIALOGS.items()]
    data = {
        "source": {"ptxprint": "gtkstyleditor.py stylemap/topLevelOrder/dialogKeys, ptxprint.glade tb_StyleEditor",
                   "commit": json.load(open(os.path.join(ROOT, "engine", "BUILD-INFO.json")))["ptxprintCommit"]},
        "tab": "tb_StyleEditor", "level": 5,
        "categories": list(gse.topLevelOrder),
        "groups": [groups[g] for g in ("ex_styChar", "ex_styPara", "ex_styOther", "ex_styNote", "ex_styTable",
                                       "ex_stySB") if g in groups],
        "controls": controls,
        "buttons": buttons,
        "search": {"label": xv.sentence_case(prop(search, "label")), "tooltip": tip(search)},
        "filter": {"tooltip": tip(objs["btn_styleFilter"])},
        "dialog": dialog,
        "hoverHelp": hover,
        "notBuilt": not_built,
    }
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.write("\n")
    bridge = {c["id"]: {k: c[k] for k in ("key", "kind", "label", "min", "max", "digits", "options", "resettable")
                        if k in c} for c in controls}
    bridge["fcb_styType"] = {"key": "mrktype", "kind": "label", "options": dialog[-1]["options"]}
    with open(BRIDGE_OUT, "w", encoding="utf-8", newline="\n") as f:
        json.dump(bridge, f, ensure_ascii=False, indent=1)
        f.write("\n")
    print(f"{OUT}: {len(controls)} controls, {len(data['groups'])} groups, {len(dialog)} Edit fields, "
          f"{len(not_built)} not built")


_lines = None


def xv_line(glade_path, wid):
    global _lines
    if _lines is None:
        _lines = {}
        with open(glade_path, encoding="utf-8") as f:
            for i, line in enumerate(f, 1):
                m = re.search(r'<object class="[^"]+" id="([^"]+)"', line)
                if m:
                    _lines.setdefault(m.group(1), i)
    return _lines.get(wid)


if __name__ == "__main__":
    main()
