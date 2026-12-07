"""Runs PTXprint's own command line headless: `ptx_run.py [--ptx-dir <dir>] <ptxprint args>`.

Started by ptx_bridge.py as a child process (so PTXprint's prints, cwd changes and environment
stay out of the bridge's JSON output). `--ptx-dir` runs PTXprint from a copy of the engine's
ptxprint/ tree (made when the engine's own path is one XeTeX can't read). `--selftest` checks the
bundle imports cleanly.
"""
import os, sys

sys.dont_write_bytecode = True     # never write into the (possibly read-only) engine folder

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import headless  # noqa: E402

if sys.argv[1:2] == ["--ptx-dir"] and len(sys.argv) > 2:
    headless.use_ptx_dir(sys.argv[2])
    del sys.argv[1:3]
headless.install_gi_stub()
headless.add_ptxprint_path()


def selftest():
    import numpy, PIL, fontTools, usfmtc, regex, platformdirs  # noqa: F401
    import ptxprint.main, ptxprint.view, ptxprint.runjob  # noqa: F401
    from ptxprint.utils import pt_bindir
    xetex = os.path.join(pt_bindir(), "xetex", "bin", "win32_x86_64", "xetex.exe")
    macros = os.path.join(headless.MACROS_DIR, "paratext2.tex")
    if not os.path.exists(xetex) or not os.path.exists(macros):
        print(f"FAIL xetex={os.path.exists(xetex)} macros={os.path.exists(macros)}")
        return 1
    outside = [p for p in sys.path if p and not os.path.abspath(p).lower().startswith(
        (headless.ENGINE_DIR.lower(), headless.PTX_DIR.lower()))]
    print(f"ok python {sys.version.split()[0]} prefix={sys.prefix} numpy {numpy.__version__} "
          f"ptxprint at {os.path.dirname(ptxprint.main.__file__)} foreign sys.path={outside}")
    return 0


if __name__ == "__main__":
    if sys.argv[1:] == ["--selftest"]:
        sys.exit(selftest())
    from ptxprint.main import main
    sys.argv = ["ptxprint"] + sys.argv[1:]
    sys.exit(main())
