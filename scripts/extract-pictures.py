"""Writes src/panels/pictures/pictures-glade.json: PTXprint's own words for the Pictures tab's picture
list, its detail form, the Checklist, and the Generate PicList and credit overlay dialogs (labels in
sentence case, tooltips word for word, list choices), from the bundled ptxprint.glade.

Run after a PTXprint update:  engine\\python\\python.exe -I -X utf8 scripts\\extract-pictures.py
"""
import importlib.util, json, os, re, sys

sys.dont_write_bytecode = True
import xml.etree.ElementTree as ET

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GLADE = os.path.join(REPO, "engine", "ptxprint", "python", "lib", "ptxprint", "ptxprint.glade")
OUT = os.path.join(REPO, "src", "panels", "pictures", "pictures-glade.json")

spec = importlib.util.spec_from_file_location("extract_views", os.path.join(REPO, "scripts", "extract-views.py"))
ev = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ev)

# Widgets by id (label and tooltip of the widget, or of its label `l_…` when it has one)
BY_ID = ["btn_plGenerate", "btn_plAdd", "btn_plDel", "btn_refreshCaptions", "btn_addMaps2", "btn_editMaps2",
         "btn_getPictures", "btn_requestIllustrations", "btn_requestPermission", "fcb_chklstFilter",
         "c_picCheckInvFilter", "r_image_preview", "r_image_location", "lb_details", "lb_checklist",
         "l_plAnchor", "t_plAnchor", "l_plCaption", "t_plCaption", "l_plRef", "t_plRef", "l_plAltText",
         "l_plFilename", "t_plFilename", "l_plCopyright", "t_plCopyright", "l_autoCopyAttrib", "s_plScale",
         "l_plScale", "fcb_plPgPos", "fcb_plSize", "l_plHoriz", "fcb_plHoriz", "fcb_plMirror", "l_plOffsetNum",
         "s_plLines", "l_plMedia", "c_plMediaP", "c_plMediaA", "c_plMediaW", "btn_overlayCredit", "t_piccreditbox",
         "t_picXetex", "l_pic_clear", "fcb_picaccept", "r_picreverse_OK", "r_picreverse_never",
         "r_picreverse_always", "fcb_pubusage", "fcb_pubaccept", "t_pubApprDate", "c_pubApproved",
         "r_pubapprove_scopeAny", "r_pubapprove_scopeThis", "r_picclear_yes", "r_picclear_no", "r_picclear_unknown",
         "r_pubclear_yes", "r_pubclear_no", "r_pubclear_unchecked", "r_pubnoise_yes", "r_pubnoise_no",
         "r_pubnoise_unchecked", "dlg_generatePL", "r_generate_selected", "r_generate_all", "c_randomPicPosn",
         "c_protectPicList", "l_picListWarn1", "l_picListWarn2", "dlg_overlayCredit", "fcb_plCreditRotate",
         "ecb_plCreditBoxStyle", "t_plCreditText", "c_plCreditApply2all", "c_plCreditOverwrite",
         "col_anchor", "col_caption", "col_file", "col_frame", "col_scale", "col_posn", "col_ref", "col_desc",
         "col_copy", "col_mirror", "col_media"]
# Labels with no id, by their text in the glade -> the key they get here
BY_TEXT = {"Frame Size:": "l_plSize", "Vertical\nPosition:": "l_plPgPos", "Mirror:": "l_plMirror",
           "Extra:": "l_picXetex", "Filter Checklist": "l_chklstFilter",
           "Across Various Publications:": "l_acrossPubs",
           "Is this image acceptable in your culture?": "l_picaccept",
           "Would the image be culturally acceptable if \nthe image was mirrored (left becomes right)?": "l_picreverse",
           "In This Publication:": "l_inThisPub",
           "Is this picture intended for: clarification,\nstory enhancement, filler, unknown?": "l_pubusage",
           "In the context of this passage, is it clear \nwhat is happening in this image?": "l_pubclear",
           "Does the image communicate something \nthat it should not in this particular context?": "l_pubnoise",
           "Is the image appropriate for the publication?": "l_pubaccept",
           "Consultant Approval:": "l_consultant", "By:": "l_pubInits",
           "Notes About This Picture:": "l_picNotes", "Questions to Consider": "l_questions",
           "When Generating PicList": "l_whenGenerating", "Vertical\nPosition:#credit": "l_plCreditVpos",
           "Horizontal\nPosition:#credit": "l_plCreditHpos", "Background Box:": "l_plCreditBox",
           "Rotation:": "l_plCreditRotate", "Image Credit Text:": "l_plCreditText"}
# Already sentences (several, so sentence case would lower-case "So", "If" and the button "Cancel")
PROSE = {"l_picListWarn2"}
CHOICES = ["fcb_plSize", "fcb_plPgPos", "fcb_plHoriz", "fcb_plMirror", "fcb_picaccept", "fcb_pubusage",
           "fcb_pubaccept", "fcb_chklstFilter", "fcb_plCreditVpos", "fcb_plCreditHpos", "fcb_plCreditRotate"]


def props(o):
    return {p.get("name"): (p.text or "") for p in o.findall("property")}


def tip(p):
    t = p.get("tooltip-text") or p.get("tooltip-markup")
    return ev.norm(re.sub(r"<[^>]+>", "", t)) if t else ""


def main():
    root = ET.parse(GLADE).getroot()
    objs = {o.get("id"): o for o in root.iter("object") if o.get("id")}
    text = {}
    for wid in BY_ID:
        o = objs.get(wid)
        if o is None:
            sys.exit(f"{wid} is not in ptxprint.glade any more: update {os.path.basename(__file__)}")
        p = props(o)
        label = p.get("label") or p.get("title") or ""
        if wid in PROSE:
            label = ev.norm(label)
        elif label:
            label = ev.sentence_case(label)
        text[wid] = {"label": label, "tip": tip(p)}
    for scope, lookfor in (("tb_Pictures", None), ("dlg_generatePL", None), ("dlg_overlayCredit", "#credit")):
        for o in objs[scope].iter("object"):
            if o.get("class") != "GtkLabel":
                continue
            p = props(o)
            raw = p.get("label") or ""
            key = BY_TEXT.get(raw + lookfor) if lookfor and raw + lookfor in BY_TEXT else BY_TEXT.get(raw)
            if key and key not in text:
                text[key] = {"label": ev.sentence_case(raw), "tip": tip(p)}
    missing = sorted(set(BY_TEXT.values()) - set(text))
    if missing:
        sys.exit(f"not found in ptxprint.glade: {missing}")
    choices = {}
    for cid in CHOICES:
        o = objs[cid]
        store = objs[props(o)["model"]]
        idcol = int(props(o).get("id-column") or 0)
        rows = [[c.text or "" for c in r.findall("col")] for r in store.iter("row")]
        choices[cid] = [{"value": r[idcol], "label": ev.sentence_case(r[0])} for r in rows]
    box = [i.text or "" for i in objs["ecb_plCreditBoxStyle"].iter("item")]
    choices["ecb_plCreditBoxStyle"] = [{"value": v or "None", "label": v or "None"} for v in box]
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        json.dump({"source": "ptxprint.glade (scripts/extract-pictures.py)", "text": text, "choices": choices},
                  f, ensure_ascii=False, indent=1)
        f.write("\n")
    print(f"wrote {OUT}: {len(text)} texts, {len(choices)} lists")


if __name__ == "__main__":
    main()
