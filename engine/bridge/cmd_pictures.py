"""Pictures tab: PTXprint's picture list (<config>/<prj>-<config>.piclist), its
publication checks (<config>/picChecks.txt) and picture-wide checks and credits (shared/ptxprint/
picInfo.txt), read and written only with PTXprint's own Piclist and PicChecks (piclist.py).

Bridge commands: listPictures, pictureThumb (read the project, in the bridge); generatePictures and
refreshCaptions (PTXprint's generatePicList / updateCaptions, headless in a child on a private copy:
they return a draft and write nothing in the project). Appliers: `pictures` (Piclist.out) and
`pubChecks` (PicChecks.savepic + writeCfg), on Save and on Create PDF's run copy.

Also run as the child: `cmd_pictures.py [--ptx-dir <dir>]`, one JSON line on stdin.
"""
import ast, base64, configparser, datetime, hashlib, io, json, os, re, secrets, shutil, subprocess, sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import headless  # noqa: E402
import extras  # noqa: E402
import ptx_paths  # noqa: E402

MAX_PICS = 5000
CHECK_KEY_RE = re.compile(r"^[\w .()+,'-]+$")      # a picture's base name; never "[" or "]" (cfg sections)
MAX_FIELD = 2000
MAX_NOTES = 10000
FIELD_RE = re.compile(r"^[A-Za-z][\w-]{0,39}$")
# Picture fields PTXprint works out while it runs, never stored in a picture list
TRANSIENT = {"srcpath", "destfile", "destpath", " crop", "disabled", "key", "cleardest", "scale_colour", "path"}
ANCHOR_RE = re.compile(r"^[0-9A-Z]{3}[LR]? \S")
THUMB_MAX_BYTES = 60 * 1024 * 1024       # a picture file larger than this has no preview
THUMB_SIZES = (64, 480)
NO_ANCHOR = ("Missing: “Anchor ref”. You must provide a Book Ch.Vs reference as an anchor for the picture. "
             "For example: GEN 14.19")
# PicChecks fields (piclist.py _checks) and the approval and notes PicChecks.savepic reads
CHECK_CHOICES = {
    "r_picclear": ("yes", "no", "unknown"),
    "fcb_picaccept": ("Unknown", "Culturally Appropriate", "Alien but Acceptable", "Inappropriate"),
    "r_picreverse": ("OK", "never", "always"),
    "fcb_pubusage": ("Unknown", "Clarification", "Story Enhancement", "Space Filler"),
    "r_pubclear": ("yes", "no", "unchecked"),
    "r_pubnoise": ("yes", "no", "unchecked"),
    "fcb_pubaccept": ("Unknown", "Culturally Appropriate", "Alien but Acceptable", "Inappropriate"),
    "r_pubapprove": ("scopeAny", "scopeThis"),
}
CHECK_TEXT = ("t_piccreditbox", "l_piccredit", "t_pubInits", "t_pubApprDate", "txbf_picNotes")
CREDITBOX_RE = re.compile(r"^[tcbf]?[lcrio]?,(-?90|0)?,[\w ]{0,40}$")


def sha(path):
    """sha256 of a file, "" when there is none."""
    try:
        with open(path, "rb") as f:
            return hashlib.sha256(f.read()).hexdigest()
    except OSError:
        return ""


def piclist_name(prj, config):
    return f"{prj}-{config}.piclist"


def as_bool(v):
    return str(v).strip().lower() in ("true", "1", "yes")


def pic_json(pic):
    """A Picture's stored fields (as PTXprint writes them), as plain strings."""
    return {k: v for k, v in pic.fields.items() if k not in TRANSIENT and isinstance(v, str)}


def sorted_pics(pics):
    """In the order Piclist.out writes them."""
    from ptxprint.utils import refSort
    return sorted(pics, key=lambda x: refSort(x['anchor'], info=x['anchor'][3:4]))


# ---------------------------------------------------------------- checks of a request (bridge side)

def check_pics(pics):
    """The draft's pictures made safe: [{field: str}], each with an anchor. ExtrasError otherwise."""
    if not isinstance(pics, list) or len(pics) > MAX_PICS:
        raise extras.ExtrasError("The picture list could not be read.")
    res = []
    for p in pics:
        if not isinstance(p, dict):
            raise extras.ExtrasError("The picture list could not be read.")
        out = {}
        for k, v in p.items():
            if not isinstance(k, str) or not FIELD_RE.match(k) or k in TRANSIENT or not isinstance(v, str):
                raise extras.ExtrasError("The picture list could not be read.")
            if len(v) > MAX_FIELD or "\n" in v or "\r" in v or '"' in v:
                raise extras.ExtrasError(f"A picture's {k} can't be used: it must be one line, without double "
                                         f"quotes (\").")
            if v:
                out[k] = v.strip() if k == "anchor" else v
        a = out.get("anchor", "")
        if not ANCHOR_RE.match(a) or "|" in a:
            raise extras.ExtrasError(NO_ANCHOR)
        if "|" in out.get("caption", ""):
            raise extras.ExtrasError(f"The caption of the picture at {a} can't contain “|”.")
        res.append(out)
    return res


def check_values(vals, what):
    if not isinstance(vals, dict):
        raise extras.ExtrasError(f"The {what} could not be read.")
    out = {}
    for k, v in vals.items():
        if k in CHECK_CHOICES:
            if v not in CHECK_CHOICES[k]:
                raise extras.ExtrasError(f"The {what} could not be read.")
        elif k == "c_pubApproved":
            if not isinstance(v, bool):
                raise extras.ExtrasError(f"The {what} could not be read.")
        elif k in CHECK_TEXT:
            if not isinstance(v, str) or len(v) > (MAX_NOTES if k == "txbf_picNotes" else MAX_FIELD) \
                    or (k != "txbf_picNotes" and ("\n" in v or "\r" in v)):
                raise extras.ExtrasError(f"The {what} could not be read.")
            if k == "t_piccreditbox" and v and not CREDITBOX_RE.match(v):
                raise extras.ExtrasError("The credit overlay's position could not be read.")
            v = v.replace("\r\n", "\n")
        else:
            raise extras.ExtrasError(f"The {what} could not be read.")
        out[k] = v
    for k in CHECK_CHOICES:
        if k not in out:
            raise extras.ExtrasError(f"The {what} could not be read.")
    for k in CHECK_TEXT:
        out.setdefault(k, "")
    out.setdefault("c_pubApproved", False)
    return out


def real_file(ctx, config, *parts):
    return os.path.join(ctx["projectDir"], "shared", "ptxprint", *([config] if config else []), *parts)


@extras.applier("pictures")
class PicturesApplier(extras.Applier):
    """The configuration's picture list: {"config": the configuration it was read from, "base": sha256 of
    that piclist then ("" for none), "pics": [{field: value}]}. Written with PTXprint's Piclist.out."""

    def check(self, value, ctx):
        if not isinstance(value, dict) or not isinstance(value.get("config"), str):
            raise extras.ExtrasError("The picture list could not be read.")
        pics = check_pics(value.get("pics"))
        src_cfg = value["config"]
        if re.search(r'[\\/:*?"<>|]', src_cfg) or src_cfg in (".", ".."):
            raise extras.ExtrasError("The picture list could not be read.")
        return {"config": src_cfg, "pics": pics, "base": value.get("base") or ""}

    def apply(self, view, value, ctx):
        from ptxprint.piclist import Piclist, Picture
        if len(view.diglotViews):
            raise extras.ExtrasError("The pictures of a diglot layout can't be changed here yet.")
        prj = os.path.basename(os.path.normpath(ctx["projectDir"]))
        # as the private copy has it: made after the check, so a change made meanwhile shows
        if ctx.get("mode") == "save" and sha(real_file(ctx, value["config"], piclist_name(prj, value["config"]))) \
                != value["base"]:
            raise extras.ExtrasError(f"The picture list of “{view.cfgid}” was changed by another program after "
                                     f"you started changing it, so nothing was saved. On the Pictures tab, click "
                                     f"Use the saved list, then make your picture changes again.")
        pl = Piclist(view)
        old = Piclist(view)
        old.read_piclist(self.path(view))      # only to keep the lines PTXprint can't read
        pl.unreadable = old.unreadable
        for f in value["pics"]:
            p = Picture(**f)
            pl.pics[p.key] = p
        pl.loaded = True
        view.picinfos = pl
        if ctx.get("mode") == "typeset":
            bring_figures(ctx.get("realProjectDir"), ctx["projectDir"])

    def write(self, view, value, ctx):
        view.picinfos.out(self.path(view))

    @staticmethod
    def path(view):
        return os.path.join(view.project.srcPath(view.cfgid), piclist_name(view.project.prjid, view.cfgid))


def bring_figures(real, dest):
    """A run copy gets the project's picture folders (the copy brings them only when the saved layout
    has pictures on)."""
    if not real:
        return
    for d in ("figures", os.path.join("local", "figures")):
        src, tgt = os.path.join(real, d), os.path.join(dest, d)
        if os.path.isdir(src) and not os.path.exists(tgt):
            try:
                shutil.copytree(src, tgt)
            except (OSError, shutil.Error):
                pass        # PTXprint then says which pictures are missing


class _ChecksParent:
    """What PicChecks reads and sets on PTXprint's window, as a plain store."""

    class _Widget:
        def set_sensitive(self, *a):
            pass

    class _Builder:
        def get_object(self, *a):
            return _ChecksParent._Widget()

    def __init__(self, cfgid, vals=None):
        self.cfgid = cfgid
        self.vals = dict(vals or {})
        self.builder = self._Builder()

    def get(self, k, default=None):
        return self.vals.get(k, default)

    def set(self, k, v, mod=True):
        self.vals[k] = v


def cfg_state(cfg):
    return {s: dict(cfg.items(s, raw=True)) for s in cfg.sections()}


@extras.applier("pubChecks")
class PubChecksApplier(extras.Applier):
    """Checklist values per picture (by PTXprint's newBase of its file name): {"config", "projectBase",
    "sharedBase" (sha256 of picChecks.txt / picInfo.txt when read), "checks": {base: {widget id: value}},
    "creditAll": [{"text", "box", "from", "overwrite", "srcs"}]}. PicChecks.savepic sets them, then
    setMultiCreditOverlays (Apply to all images in this series), then PicChecks.writeCfg writes both
    files. A file whose entries didn't change is put back as it was, so picInfo.txt (outside the
    configuration folder) is written only for picture-wide checks or credits."""

    def check(self, value, ctx):
        if not isinstance(value, dict) or not isinstance(value.get("config"), str) \
                or not isinstance(value.get("checks"), dict) or len(value["checks"]) > MAX_PICS:
            raise extras.ExtrasError("The picture checklist could not be read.")
        checks = {}
        for base, vals in value["checks"].items():
            if not isinstance(base, str) or not base or len(base) > 200 or not CHECK_KEY_RE.match(base):
                raise extras.ExtrasError("The picture checklist could not be read.")
            checks[base] = check_values(vals, "picture checklist")
        credits = []
        for c in value.get("creditAll") or []:
            if not isinstance(c, dict) or not all(isinstance(c.get(k), str) for k in ("text", "box", "from")) \
                    or not isinstance(c.get("srcs"), list) or len(c["srcs"]) > MAX_PICS \
                    or not all(isinstance(s, str) and len(s) <= MAX_FIELD for s in c["srcs"]):
                raise extras.ExtrasError("The credit overlay could not be read.")
            if len(c["text"]) > MAX_FIELD or "\n" in c["text"] or (c["box"] and not CREDITBOX_RE.match(c["box"])):
                raise extras.ExtrasError("The credit overlay could not be read.")
            credits.append({"text": c["text"], "box": c["box"], "from": c["from"][:MAX_FIELD],
                            "overwrite": bool(c.get("overwrite")), "srcs": c["srcs"]})
        src_cfg = value["config"]
        if re.search(r'[\\/:*?"<>|]', src_cfg) or src_cfg in (".", ".."):
            raise extras.ExtrasError("The picture checklist could not be read.")
        return {"config": src_cfg, "checks": checks, "creditAll": credits,
                "projectBase": value.get("projectBase") or "", "sharedBase": value.get("sharedBase") or ""}

    def apply(self, view, value, ctx):
        # as the private copy has it (made after the check); picInfo.txt is shared, so Save as checks it too
        if ctx.get("mode") == "save" and (
                sha(real_file(ctx, value["config"], "picChecks.txt")) != value["projectBase"]
                or sha(real_file(ctx, None, "picInfo.txt")) != value["sharedBase"]):
            raise extras.ExtrasError("The picture checklist was changed by another program after you started "
                                     "changing it, so nothing was saved. On the Pictures tab, click Use the "
                                     "saved list, then make your picture changes again.")
        pc = view.picChecksView
        base = view.project.srcPath()
        self._files = {n: self._bytes(p) for n, p in self.paths(view).items()}
        self._before = (cfg_state(pc.cfgShared), cfg_state(pc.cfgProject))
        parent = pc.parent
        try:
            for src, vals in value["checks"].items():
                pc.parent = _ChecksParent(view.cfgid, vals)
                pc.src = src
                pc.savepic()
            for c in value["creditAll"]:
                pc.parent = _ChecksParent(view.cfgid, {"c_plCreditOverwrite": c["overwrite"]})
                pc.setMultiCreditOverlays(set(c["srcs"]), c["text"], c["box"], c["from"])
        finally:
            pc.parent = parent
            pc.src = None       # writeCfg's own savepic then has nothing to save
        self._base = base

    def write(self, view, value, ctx):
        pc = view.picChecksView
        pc.writeCfg(view.project.srcPath(), view.cfgid)
        after = (cfg_state(pc.cfgShared), cfg_state(pc.cfgProject))
        # writeCfg rewrites both; an unchanged one goes back as it was (picInfo.txt only for picture-wide checks)
        for i, name in enumerate(("picInfo.txt", "picChecks.txt")):
            if self._norm(after[i]) == self._norm(self._before[i]):
                path = self.paths(view)[name]
                old = self._files[name]
                if old is None:
                    if os.path.isfile(path):
                        os.remove(path)
                else:
                    with open(path, "wb") as f:
                        f.write(old)

    @staticmethod
    def _norm(state):
        """Entries as writeCfg keeps them (defaults and empty notes left out)."""
        res = {}
        defaults = state.get("DEFAULT", {})
        for s, items in state.items():
            kept = {n: o for n, o in items.items() if defaults.get(n) != o and (n, o) not in
                    (("approved", "false"), ("notes", ""))}
            if kept:
                res[s] = kept
        return res

    @staticmethod
    def paths(view):
        base = view.project.srcPath()
        return {"picInfo.txt": os.path.join(base, "picInfo.txt"),
                "picChecks.txt": os.path.join(base, view.cfgid, "picChecks.txt")}

    @staticmethod
    def _bytes(path):
        try:
            with open(path, "rb") as f:
                return f.read()
        except OSError:
            return None


# ---------------------------------------------------------------- bridge commands

def _pb():
    import ptx_bridge
    return ptx_bridge


class _Lookups:
    """PTXprint's copyright and media lookups (view.py readCopyrights, picMedia, copyrightFor) for a
    project, without opening PTXprint."""

    def __init__(self, pdir):
        import types
        from ptxprint.view import ViewModel
        cls = type(self)
        for n in ("readCopyrights", "picMedia", "copyrightKey", "copyrightFor"):
            if not hasattr(cls, n):
                setattr(cls, n, getattr(ViewModel, n))
        self.copyrightInfo = None
        self.project = types.SimpleNamespace(path=pdir)

    def doError(self, *a, **kw):
        pass


def request_config(req, pdir):
    config = req.get("config") or "Default"
    if not isinstance(config, str) or re.search(r'[\\/:*?"<>|]', config) or config in (".", ".."):
        raise _pb().BridgeError(f"{config!r} is not a valid configuration name.")
    if config != "Default" and not os.path.isfile(os.path.join(pdir, "shared", "ptxprint", config, "ptxprint.cfg")):
        raise _pb().BridgeError(f"The project has no saved PTXprint configuration called “{config}”.")
    return config


PIC_KEYS = ("document/ifinclfigs", "document/customfiglocn", "document/customfigfolder", "document/exclusivefolder",
            "document/imagetypepref", "document/picresolution")


def picture_values(pdir, config, settings):
    """The picture folder settings: the configuration's (and lock files'), then the unsaved ones sent."""
    pb = _pb()
    cfgdir = os.path.join(pdir, "shared", "ptxprint", config)
    vals = pb.config_values(pb.read_cfg(os.path.join(cfgdir, "ptxprint.cfg")), cfgdir)
    if isinstance(settings, dict):
        for k in PIC_KEYS:
            if isinstance(settings.get(k), str) and len(settings[k]) <= MAX_FIELD:
                vals[k] = settings[k]
    return vals


def search_piclist(pdir, prj, config, vals):
    """A Piclist with PTXprint's search list for picture files (build_searchlist; not PTXprint's
    downloaded image sets, which a run here never sees)."""
    from ptxprint.piclist import Piclist
    pl = Piclist(None)
    pl.basedir, pl.prj, pl.config = pdir, prj, config
    folder = ""
    if as_bool(vals.get("document/customfiglocn", "False")):
        folder = ptx_paths.expand(vals.get("document/customfigfolder"),
                                  ptx_paths.varlib(pdir, config, headless.PTX_LIB)) or ""
        if folder and not os.path.isdir(folder):
            folder = ""
    pl.build_searchlist(figFolder=folder or None, exclusive=as_bool(vals.get("document/exclusivefolder", "False")),
                        imgorder=vals.get("document/imagetypepref") or "",
                        lowres=(vals.get("document/picresolution") or "High") == "Low")
    pl.srchlist = [d for d in pl.srchlist if d != getattr(pl, "imagesetsdir", None)]
    return pl


def find_file(pl, src):
    """The file PTXprint would use for a picture's src, or None."""
    from ptxprint.piclist import newBase
    dat = pl.getFigureSources(filt=newBase, data=[{"src": src, "anchor": "XXX 0.0"}], key="path", lowres=True)
    p = dat[0].get("path")
    return p if p and os.path.isfile(p) else None


def checks_of(pdir, config, bases):
    """{base: the checklist values PicChecks.loadpic shows for it}, and the two files' hashes."""
    from ptxprint.piclist import PicChecks
    parent = _ChecksParent(config)
    pc = PicChecks(parent)
    pc.init(os.path.join(pdir, "shared", "ptxprint"))
    res = {}
    for b in bases:
        parent.vals = {"r_picreverse": "OK"}
        pc.src = None
        pc.loadpic(b)
        v = parent.vals
        out = {k: str(v.get(k) if v.get(k) is not None else "") for k in CHECK_CHOICES}
        if out["r_pubapprove"] not in CHECK_CHOICES["r_pubapprove"]:
            out["r_pubapprove"] = "scopeAny"
        for k in CHECK_TEXT:
            out[k] = str(v.get(k) or "")
        out["c_pubApproved"] = bool(v.get("c_pubApproved"))
        res[b] = out
    return res


def cmd_list_pictures(req):
    """The configuration's picture list as PTXprint reads it, with each picture's file (found or not),
    media defaults and checklist values."""
    pb = _pb()
    from ptxprint.piclist import Piclist, newBase, picCode
    pdir, prj = pb.resolve_project(req)
    config = request_config(req, pdir)
    path = os.path.join(pdir, "shared", "ptxprint", config, piclist_name(prj, config))
    pl = Piclist(None)
    exists = os.path.isfile(path)
    if exists:
        pl.read_piclist(path)
    if len(pl.pics) > MAX_PICS:
        raise pb.BridgeError(f"This layout's picture list has more than {MAX_PICS} pictures, which is more than "
                             f"can be shown here.")
    vals = picture_values(pdir, config, req.get("settings"))
    search = search_piclist(pdir, prj, config, vals)
    look = _Lookups(pdir)
    pics, bases = [], []
    found = {}
    for p in sorted_pics(pl.get_pics()):
        f = pic_json(p)
        src = f.get("src", "")
        if src not in found:
            found[src] = find_file(search, src) if src else None
        default, limit = look.picMedia(src)
        known = look.copyrightFor(picCode(src)) is not None if src else False
        pics.append({"fields": f, "found": found[src] is not None, "file": found[src] or "",
                     "mediaDefault": default or "", "mediaLimit": limit or "", "copyrightKnown": known})
        if src:
            bases.append(newBase(src))
    shared = os.path.join(pdir, "shared", "ptxprint")
    return {"config": config, "exists": exists, "base": sha(path) if exists else "",
            "unreadable": pl.unreadable[:200], "pics": pics,
            "includePictures": as_bool(vals.get("document/ifinclfigs", "False")),
            "checks": checks_of(pdir, config, list(dict.fromkeys(bases))),
            "sharedBase": sha(os.path.join(shared, "picInfo.txt")),
            "projectBase": sha(os.path.join(shared, config, "picChecks.txt")),
            "folders": search.srchlist[:20], "images": image_names(search)}


def image_names(pl, limit=2000):
    """The picture files PTXprint can use from its search folders (by name, for Add)."""
    names = set()
    for d in pl.srchlist:
        try:
            for n in os.listdir(d):
                if n.rsplit(".", 1)[-1].lower() in pl.extensions and os.path.isfile(os.path.join(d, n)):
                    names.add(n)
        except OSError:
            continue
        if len(names) >= limit:
            break
    return sorted(names, key=str.lower)[:limit]


_LOC = {}


def location_preview(loc):
    """PTXprint's position preview (gtkpiclist.py getLocnKey, dispLocPreview) as a PNG."""
    from PIL import Image
    from ptxprint.utils import pycodedir
    if not _LOC:
        # getLocnKey and _locGrid from gtkpiclist.py itself (it imports Gtk, so it can't be imported here)
        with open(os.path.join(pycodedir(), "gtkpiclist.py"), encoding="utf-8") as f:
            tree = ast.parse(f.read())
        keep = [n for n in tree.body if (isinstance(n, ast.FunctionDef) and n.name == "getLocnKey") or
                (isinstance(n, ast.Assign) and any(getattr(t, "id", "") == "_locGrid" for t in n.targets))]
        ns = {"re": re}
        exec(compile(ast.Module(body=keep, type_ignores=[]), "gtkpiclist.py", "exec"), ns)
        _LOC.update(ns)
    if not isinstance(loc, dict):
        raise _pb().BridgeError("The position could not be read.")
    cols = 2 if loc.get("cols") == 2 else 1
    size, pgpos = str(loc.get("size") or "col")[:10], str(loc.get("pgpos") or "")[:20]
    key = (("1" if cols == 1 else "2") if not loc.get("print", True)
           else _LOC["getLocnKey"](cols, size, pgpos))
    x, y = _LOC["_locGrid"].get(key, (7, 3))
    with Image.open(os.path.join(pycodedir(), "picLocationPreviews.png")) as im:
        x, y = x * 212 + 14, y * 201 + 10      # dispLocPreview's grid
        out = io.BytesIO()
        im.crop((x, y, x + 130, y + 180)).save(out, "PNG")
    return {"pngBase64": base64.b64encode(out.getvalue()).decode("ascii"), "width": 130, "height": 180}


def cmd_picture_thumb(req):
    """A small PNG of a picture's file (found as PTXprint finds it), or of its position on the page."""
    pb = _pb()
    if req.get("location") is not None:
        return location_preview(req["location"])
    pdir, prj = pb.resolve_project(req)
    config = request_config(req, pdir)
    src = req.get("src")
    if not isinstance(src, str) or not src.strip() or len(src) > MAX_FIELD:
        raise pb.BridgeError("No picture file was given.")
    try:
        size = min(max(int(req.get("size") or 240), THUMB_SIZES[0]), THUMB_SIZES[1])
    except (TypeError, ValueError):
        size = 240
    path = find_file(search_piclist(pdir, prj, config, picture_values(pdir, config, req.get("settings"))), src)
    from ptxprint.piclist import picCode
    look = _Lookups(pdir)
    default, limit = look.picMedia(src)
    media = {"mediaDefault": default or "", "mediaLimit": limit or "",
             "copyrightKnown": look.copyrightFor(picCode(src)) is not None}
    res = thumb(path, size)
    res.update(media)
    return res


def thumb(path, size):
    from PIL import Image
    if path is None:
        return {"found": False, "message": "Warning! The picture file could not be found. Try setting the Picture "
                                           "Folder on the Global Options section."}
    if path.lower().endswith(".pdf"):
        return {"found": True, "file": path, "message": "A PDF picture has no preview here."}
    if os.path.getsize(path) > THUMB_MAX_BYTES:
        return {"found": True, "file": path, "message": "This picture is too large to preview here."}
    try:
        with Image.open(path) as im:
            w, h = im.size
            if w * h > 120_000_000:
                return {"found": True, "file": path, "message": "This picture is too large to preview here."}
            im.thumbnail((size, size))
            im = im.convert("RGBA" if im.mode in ("RGBA", "LA", "P") else "RGB")
            out = io.BytesIO()
            im.save(out, "PNG")
    except Exception:       # PIL raises many kinds for a file it can't read
        return {"found": True, "file": path, "message": "This picture could not be read."}
    return {"found": True, "file": path, "pngBase64": base64.b64encode(out.getvalue()).decode("ascii"),
            "pixelWidth": w, "pixelHeight": h}


def run_child(req, op):
    """PTXprint headless (this file as the child) on a private copy of the project: Generate or
    Refresh list. Returns the child's result; writes nothing in the project."""
    pb = _pb()
    pdir, prj = pb.resolve_project(req)
    wd = pb.resolve_workdir(req)
    state = pb.state_dirs(wd)
    pb.prepare_engine()
    config = request_config(req, pdir)
    pics = req.get("pics")
    if pics is not None:
        try:
            pics = check_pics(pics)
        except extras.ExtrasError as e:
            raise pb.BridgeError(str(e))
    svals = pb.build_settings(req.get("settings"), pdir, config, wd)
    books = [str(b).strip().upper() for b in (req.get("books") or [])][:200]
    bad = [b for b in books if not pb.BOOK_RE.match(b)]
    if bad:
        raise pb.BridgeError(f"Not a book code: {', '.join(bad)}.")
    pb.progress("prepare", "Reading the pictures in the text" if op == "generate" else "Reading the captions in the text")
    work = os.path.join(wd, datetime.datetime.now().strftime("pics-%Y%m%d-%H%M%S-") + secrets.token_hex(4))
    try:
        tmp = os.path.join(work, "tmp")
        os.makedirs(tmp)
        copy = pb.copy_for_save(pdir, prj, os.path.join(work, "projects"))
        changes = ""
        if svals:
            changes = os.path.join(tmp, "changes.cfg")
            cp = configparser.ConfigParser(interpolation=None)
            cp.optionxform = str
            for (sec, opt), v in sorted(svals.items()):
                if not cp.has_section(sec):
                    cp.add_section(sec)
                cp.set(sec, opt, v)
            with open(changes, "w", encoding="utf-8") as f:
                cp.write(f)
        child = {"projectDir": copy, "config": config, "macros": headless.MACROS_DIR, "op": op, "pics": pics,
                 "books": books, "all": bool(req.get("all")), "protect": bool(req.get("protect")),
                 "random": bool(req.get("random")), "changes": changes}
        cmd = [sys.executable, "-I", "-X", "utf8", os.path.abspath(__file__)]
        if headless.PTX_DIR != headless.DEFAULT_PTX_DIR:
            cmd += ["--ptx-dir", headless.PTX_DIR]
        try:
            output = pb.run_save_child(cmd, tmp, pb.child_env(state, tmp),
                                       (json.dumps(child) + "\n").encode("utf-8"), pb.SAVE_TIMEOUT)
        except subprocess.TimeoutExpired:
            raise pb.BridgeError("Reading the pictures took too long and was stopped.")
        output = output.decode("utf-8", errors="replace")
        res = pb.child_result(output)
        if not res or not res.get("ok"):
            raise pb.BridgeError((res or {}).get("error") or "PTXprint could not read the pictures.",
                                 (res or {}).get("log") or pb.tail(output))
        return res
    finally:
        shutil.rmtree(work, ignore_errors=True)


def cmd_generate_pictures(req):
    """Generate…: PTXprint's generatePicList for the books chosen (`books`) or all books (`all`), on
    the draft list sent (`pics`) or the saved one. A draft: nothing is written."""
    res = run_child(req, "generate")
    return {"pics": res["pics"], "count": len(res["pics"]), "books": res.get("books", [])}


def cmd_refresh_captions(req):
    """Refresh list: PTXprint's updateCaptions from the text, on the draft list sent or the saved one."""
    res = run_child(req, "refresh")
    return {"pics": res["pics"], "updated": res.get("updated", 0), "missing": res.get("missing", 0)}


COMMANDS = {"listPictures": cmd_list_pictures, "pictureThumb": cmd_picture_thumb,
            "generatePictures": cmd_generate_pictures, "refreshCaptions": cmd_refresh_captions}
JOB_COMMANDS = {"generatePictures", "refreshCaptions"}


# ---------------------------------------------------------------- the child (PTXprint headless)

def child(req):
    from ptxprint.main import main as ptxprint_main
    from ptxprint.piclist import Piclist, Picture
    pdir, config = req["projectDir"], req["config"]
    sys.argv = ["ptxprint", "-N", "-q", "-z", "16", "-p", os.path.dirname(pdir), "-c", config,
                "-m", req["macros"], "--action", "none", os.path.basename(pdir)]
    view = ptxprint_main(retview=True)
    if view is None or view.project is None:
        return {"ok": False, "error": "PTXprint could not open the project."}
    if len(view.diglotViews):
        return {"ok": False, "error": "The pictures of a diglot layout can't be listed here yet."}
    if req.get("changes"):
        cp = configparser.ConfigParser(interpolation=None)
        cp.optionxform = str
        with open(req["changes"], encoding="utf-8") as f:
            cp.read_file(f)
        view.loadConfig(cp, clearvars=False)
    path = os.path.join(view.project.srcPath(view.cfgid), piclist_name(view.project.prjid, view.cfgid))
    pl = Piclist(view)
    if req.get("pics") is not None:
        for f in req["pics"]:
            p = Picture(**f)
            pl.pics[p.key] = p
    elif os.path.isfile(path):
        pl.read_piclist(path)
    pl.loaded = True
    view.picinfos = pl
    res = {"ok": True}
    if req["op"] == "generate":
        # gtkview.py onGeneratePicListClicked: all books when asked (or when there is no list yet)
        ab = view.getAllBooks()
        procbks = list(ab.keys()) if req.get("all") else [b for b in req.get("books") or [] if b in ab]
        if not procbks:
            return {"ok": False, "error": "Choose the books to take the pictures from first."}
        view.set("c_protectPicList", bool(req.get("protect")))
        view.set("c_randomPicPosn", bool(req.get("random")))
        view.generatePicList(procbks=procbks)
        res["books"] = procbks
    else:
        # gtkview.py onUpdatePicCaptionsClicked
        textpics = Piclist(view)
        textpics.threadUsfms(view, nosave=True)
        res["updated"], res["missing"] = view.picinfos.updateCaptions(textpics, "", mergeCaptions=None)
    view.picinfos.rmdups()
    res["pics"] = [pic_json(p) for p in sorted_pics(view.picinfos.get_pics())]
    return res


def child_main():
    if sys.argv[1:2] == ["--ptx-dir"] and len(sys.argv) > 2:
        headless.use_ptx_dir(sys.argv[2])
        del sys.argv[1:3]
    headless.install_gi_stub()
    headless.add_ptxprint_path()
    req = json.loads(sys.stdin.readline())
    # A private copy, thrown away: these writes would be lost anyway
    from ptxprint.ptsettings import ParatextSettings
    from ptxprint.view import ViewModel
    ParatextSettings.saveAs = lambda self, fname: None
    ViewModel.triggervcs = property(lambda self: False, lambda self, v: None)
    res = child(req)
    sys.stdout.write("\n" + json.dumps(res, ensure_ascii=False) + "\n")
    sys.stdout.flush()


if __name__ == "__main__":
    try:
        child_main()
    except Exception as e:      # still one result line for the bridge
        import traceback
        sys.stdout.write("\n" + json.dumps({"ok": False, "error": f"PTXprint could not read the pictures "
                                            f"({type(e).__name__}: {e}).", "log": traceback.format_exc()[-3000:]},
                                           ensure_ascii=False) + "\n")
        sys.exit(1)
