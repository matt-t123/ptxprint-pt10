"""Files a PTXprint configuration points at, stored as PTXprint stores them (utils.py Path.withvars:
`${prjdir}/…`, `${settingsdir}/…`, `${workingdir}/…`, `${pdfassets}/…`, else the absolute path with
forward slashes). No PTXprint import: the bridge uses this too."""
import os

# ViewModel._attributes (view.py) plus the cfg key PTXprint's writer uses for the diff PDF
PATH_KEYS = {
    "project/frontincludes": True, "project/backincludes": True,       # True: a list, one per line
    "project/selectscript": False, "project/selectxrfile": False, "project/modulefile": False,
    "paper/watermarkpdf": False, "fancy/pageborderpdf": False, "fancy/sectionheaderpdf": False,
    "fancy/endofbookpdf": False, "fancy/versedecoratorpdf": False, "document/diffpdf": False,
    "document/customfigfolder": False, "import/impsourcepdf": False, "import/imptgtfolder": False,
    "covergen/imagefile": False, "document/customoutputfolder": False,
}


def pdfassets_dir(ptx_lib):
    return os.path.join(ptx_lib, "ptxprint", "PDFassets")


def varlib(pdir, config, ptx_lib):
    """The folders PTXprint's ${…} names stand for, for a project and configuration (utils.py varpaths)."""
    return {"prjdir": pdir, "settingsdir": os.path.normpath(os.path.join(pdir, "..")),
            "workingdir": os.path.join(pdir, "local", "ptxprint", config), "pdfassets": pdfassets_dir(ptx_lib)}


def stored_form(path, lib):
    """An absolute path as PTXprint stores it (Path.withvars): the shortest of the ${…}-relative forms,
    if shorter than the path itself; ties go to the first."""
    base = path.replace("\\", "/")
    best, bestk = base, None
    for k, v in lib.items():
        try:
            rel = os.path.relpath(base, start=v.replace("\\", "/"))
        except (ValueError, TypeError):
            continue
        if len(rel) < len(best):
            best, bestk = rel, k
    return "${" + bestk + "}/" + best.replace("\\", "/") if bestk else base


def expand(value, lib):
    """A stored path made absolute (as PTXprint's Path(txt, view) reads it); None if it can't be."""
    value = (value or "").strip()
    if not value or value == "None":
        return None
    if value.startswith("${"):
        end = value.find("}")
        k = value[2:end] if end > 2 else ""
        if k not in lib:
            return None
        return os.path.normpath(os.path.join(lib[k], value[end + 2:].replace("\\", "/")))
    if os.path.isabs(value):
        return os.path.normpath(value)
    return os.path.normpath(os.path.join(lib["prjdir"], value))


def values_of(key, raw):
    """The stored paths in a cfg value: one per line for a list key, else the value."""
    if raw is None:
        return []
    return [v.strip() for v in raw.split("\n") if v.strip()] if PATH_KEYS.get(key) else [raw.strip()]
