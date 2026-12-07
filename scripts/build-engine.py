"""Assemble engine/ : a private Python runtime + unmodified PTXprint + XeTeX + TeX macros.

Run with any Python 3.8+:  python scripts/build-engine.py [--clean]

Sources (override with flags or env):
  --ptxprint   PTX-print clone (default: PTX-print next to this repository, pinned commit below)
  --python     base CPython install whose version matches the venv (python.exe, DLLs, Lib)
  --site       site-packages holding PTXprint's resolved dependencies (the clone's .venv)

Layout produced (relative to the extension root):
  engine/python/      relocatable CPython (python.exe + python3XX._pth, trimmed stdlib, deps)
  engine/ptxprint/    mirror of the upstream source tree, so PTXprint finds everything unpatched:
                        python/lib/ptxprint/  the package
                        src/                  TeX macros (paratext2.tex ...)
                        xetex/bin/win32_x86_64, xetex/texmf-dist
                        fonts/                PTXprint's own fonts
  engine/bridge/      ptx_bridge.py (JSON contract) + ptx_run.py (headless launcher) - in git
  engine/BUILD-INFO.json
"""
import argparse, compileall, datetime, json, os, shutil, subprocess, sys

PINNED = "486e63b232c67c85438b795cde24c7e2244a54a0"
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)

# Dependencies PTXprint imports (pyproject + transitive), copied from the venv's site-packages.
DEP_ITEMS = [
    "PIL", "fontTools", "markdown_it", "mdit_py_plugins", "mdurl", "numpy", "numpy.libs",
    "platformdirs", "psutil", "regex", "rply", "usfmtc", "appdirs.py",
]
DIST_INFO = {"pillow", "fonttools", "markdown_it_py", "mdit_py_plugins", "mdurl", "numpy",
             "platformdirs", "psutil", "regex", "rply", "usfmtc", "appdirs"}
# Stdlib parts PTXprint never needs headless.
STDLIB_DROP = {"site-packages", "test", "tests", "idlelib", "tkinter", "turtledemo", "ensurepip",
               "venv", "lib2to3", "pydoc_data", "__phello__", "turtle.py", "__pycache__"}
DLL_DROP = {"_tkinter.pyd", "tcl86t.dll", "tk86t.dll", "winsound.pyd", "_testcapi.pyd",
            "_testinternalcapi.pyd", "_testbuffer.pyd", "_testimportmultiple.pyd",
            "_testmultiphase.pyd", "_testsinglephase.pyd", "_testconsole.pyd", "_testclinic.pyd",
            "_ctypes_test.pyd", "xxlimited.pyd", "xxlimited_35.pyd", "python.cat"}
# Directories dropped anywhere inside copied packages.
TREE_DROP = {"__pycache__", "tests"}
PKG_TREE_DROP = {"__pycache__"}          # inside ptxprint keep everything else (data files)


def log(msg):
    print(msg, flush=True)


def ignore_names(drop):
    def _ign(d, names):
        return [n for n in names if n in drop or n.endswith((".pdb", ".pyc"))]
    return _ign


def copytree(src, dst, drop):
    shutil.copytree(src, dst, ignore=ignore_names(drop), dirs_exist_ok=True)


def dirsize(p):
    tot = 0
    for root, _, files in os.walk(p):
        for f in files:
            try:
                tot += os.path.getsize(os.path.join(root, f))
            except OSError:
                pass
    return tot


def git_head(path):
    try:
        return subprocess.check_output(["git", "-C", path, "rev-parse", "HEAD"], text=True).strip()
    except Exception:
        return None


def git_dirty(path):
    """Changed or untracked files in the clone (ignored files such as .venv don't count)."""
    try:
        return subprocess.check_output(["git", "-C", path, "status", "--porcelain"], text=True).splitlines()
    except Exception:
        return ["(git status failed)"]


def build_python(base, site, out):
    log(f"python runtime  <- {base}")
    os.makedirs(out, exist_ok=True)
    dll = None
    for f in os.listdir(base):
        fl = f.lower()
        if fl in ("python.exe", "python3.dll", "license.txt") or fl.startswith("vcruntime"):
            shutil.copy2(os.path.join(base, f), os.path.join(out, f))
        elif fl.startswith("python3") and fl.endswith(".dll"):
            shutil.copy2(os.path.join(base, f), os.path.join(out, f))
            dll = f[:-4]
    if dll is None:
        raise SystemExit("No python3XX.dll in " + base)
    os.makedirs(os.path.join(out, "DLLs"), exist_ok=True)
    for f in os.listdir(os.path.join(base, "DLLs")):
        if f not in DLL_DROP and not f.startswith("_test"):
            shutil.copy2(os.path.join(base, "DLLs", f), os.path.join(out, "DLLs", f))
    libsrc = os.path.join(base, "Lib")
    libdst = os.path.join(out, "Lib")
    os.makedirs(libdst, exist_ok=True)
    for n in os.listdir(libsrc):
        if n in STDLIB_DROP:
            continue
        s = os.path.join(libsrc, n)
        if os.path.isdir(s):
            copytree(s, os.path.join(libdst, n), TREE_DROP)
        else:
            shutil.copy2(s, os.path.join(libdst, n))
    sp = os.path.join(libdst, "site-packages")
    os.makedirs(sp, exist_ok=True)
    log(f"site-packages   <- {site}")
    for n in os.listdir(site):     # each dependency's dist-info (licence + metadata)
        if n.endswith(".dist-info") and n.split("-")[0].lower() in DIST_INFO:
            copytree(os.path.join(site, n), os.path.join(sp, n), TREE_DROP)
    for item in DEP_ITEMS:
        s = os.path.join(site, item)
        if not os.path.exists(s):
            raise SystemExit(f"Missing dependency {item} in {site}")
        if os.path.isdir(s):
            copytree(s, os.path.join(sp, item), TREE_DROP)
        else:
            shutil.copy2(s, os.path.join(sp, item))
    # ._pth: fixes sys.path to the runtime's own folders; no registry, no env, no pyvenv.cfg.
    with open(os.path.join(out, dll + "._pth"), "w", encoding="utf-8") as f:
        f.write("Lib\nDLLs\nLib\\site-packages\n")
    return dll


def build_ptxprint(src, out):
    log(f"ptxprint        <- {src}")
    pkg_dst = os.path.join(out, "python", "lib", "ptxprint")
    copytree(os.path.join(src, "python", "lib", "ptxprint"), pkg_dst, PKG_TREE_DROP)
    copytree(os.path.join(src, "src"), os.path.join(out, "src"), {"__pycache__"})
    copytree(os.path.join(src, "fonts"), os.path.join(out, "fonts"), {"__pycache__"})
    xsrc = os.path.join(src, "xetex")
    copytree(os.path.join(xsrc, "bin", "win32_x86_64"), os.path.join(out, "xetex", "bin", "win32_x86_64"), set())
    copytree(os.path.join(xsrc, "texmf-dist"), os.path.join(out, "xetex", "texmf-dist"), set())
    # Import scripture's "Install BSB" (the Berean Standard Bible, public domain): PTXprint's own resource
    os.makedirs(os.path.join(out, "resources"), exist_ok=True)
    shutil.copy2(os.path.join(src, "resources", "bsb.zip"), os.path.join(out, "resources", "bsb.zip"))
    for f in ("README.md", "LICENSE", "LICENSE.txt", "INSTALL.txt"):
        if os.path.exists(os.path.join(src, f)):
            shutil.copy2(os.path.join(src, f), os.path.join(out, f))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--ptxprint", default=os.getenv("PTXPRINT_SRC", os.path.join(os.path.dirname(REPO), "PTX-print")))
    ap.add_argument("--python", default=os.getenv("ENGINE_BASE_PYTHON",
                    os.path.expandvars(r"%LOCALAPPDATA%\Python\pythoncore-3.14-64")))
    ap.add_argument("--site", default=None, help="default: <ptxprint>/.venv/Lib/site-packages")
    ap.add_argument("--out", default=os.path.join(REPO, "engine"))
    ap.add_argument("--no-compile", action="store_true", help="skip precompiling .pyc files")
    ap.add_argument("--allow-unpinned", action="store_true",
                    help="build from a clone that is off the pinned commit or has local changes (not for release)")
    args = ap.parse_args()
    site = args.site or os.path.join(args.ptxprint, ".venv", "Lib", "site-packages")

    # The engine must be exactly the pinned PTXprint: a different commit or local edits would ship
    # untested code under the pinned version's name.
    head = git_head(args.ptxprint)
    dirty = git_dirty(args.ptxprint)
    if (head != PINNED or dirty) and not args.allow_unpinned:
        sys.exit(f"STOP: {args.ptxprint} is at {head}, not the pinned {PINNED}" if head != PINNED else
                 f"STOP: {args.ptxprint} has local changes:\n  " + "\n  ".join(dirty[:20]) +
                 "\nCommit/stash them or pass --allow-unpinned for a throwaway build.")
    if head != PINNED or dirty:
        log(f"WARNING (--allow-unpinned): {args.ptxprint} at {head}, {len(dirty)} local change(s)")
    # The runtime must match the venv the dependencies were built for.
    basever = subprocess.check_output([os.path.join(args.python, "python.exe"), "-c",
                                       "import sys;print('%d.%d.%d'%sys.version_info[:3])"], text=True).strip()

    for part in ("python", "ptxprint"):
        p = os.path.join(args.out, part)
        if os.path.exists(p):
            log(f"removing old {p}")
            shutil.rmtree(p)
    dll = build_python(args.python, site, os.path.join(args.out, "python"))
    build_ptxprint(args.ptxprint, os.path.join(args.out, "ptxprint"))

    py = os.path.join(args.out, "python", "python.exe")
    if not args.no_compile:
        # Precompile with the bundled runtime so an install into a read-only folder starts fast.
        log("precompiling .pyc")
        subprocess.check_call([py, "-I", "-m", "compileall", "-q", "-j", "0",
                               "--invalidation-mode", "unchecked-hash",
                               os.path.join(args.out, "python", "Lib"),
                               os.path.join(args.out, "ptxprint", "python", "lib")])
    # Smoke test: the bundled runtime imports PTXprint with nothing from the base install.
    env = {k: os.environ[k] for k in ("SystemRoot", "TEMP", "TMP") if k in os.environ}
    env["PATH"] = r"C:\Windows\System32"
    out = subprocess.check_output([py, "-I", "-X", "utf8", os.path.join(args.out, "bridge", "ptx_run.py"), "--selftest"],
                                  env=env, text=True)
    log("selftest: " + out.strip())

    sizes = {
        "python": dirsize(os.path.join(args.out, "python")),
        "ptxprint/python (package)": dirsize(os.path.join(args.out, "ptxprint", "python")),
        "ptxprint/xetex": dirsize(os.path.join(args.out, "ptxprint", "xetex")),
        "ptxprint/src (macros)": dirsize(os.path.join(args.out, "ptxprint", "src")),
        "ptxprint/fonts": dirsize(os.path.join(args.out, "ptxprint", "fonts")),
        "bridge": dirsize(os.path.join(args.out, "bridge")),
    }
    sizes["total"] = dirsize(args.out)
    info = {
        "built": datetime.datetime.now().isoformat(timespec="seconds"),
        "ptxprintCommit": head, "pinnedCommit": PINNED, "ptxprintLocalChanges": len(dirty),
        "pythonVersion": basever, "pythonDll": dll,
        "sizesMB": {k: round(v / 1048576, 1) for k, v in sizes.items()},
    }
    with open(os.path.join(args.out, "BUILD-INFO.json"), "w", encoding="utf-8") as f:
        json.dump(info, f, indent=2)
    for k, v in info["sizesMB"].items():
        log(f"  {k:28s} {v:8.1f} MB")


if __name__ == "__main__":
    main()
