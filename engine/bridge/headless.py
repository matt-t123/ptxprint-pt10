"""Shared setup for running PTXprint headless from the bundled engine.

PTXprint's command-line print path imports GTK (parlocs.py -> gtkutils.py -> gi). The engine
ships no GTK, so `install_gi_stub()` puts a do-nothing `gi` in sys.modules first. The stub can be
used as a base class, because gtkutils subclasses Gtk widgets at import time.
PTXprint itself is not modified.
"""
import os, sys, types

BRIDGE_DIR = os.path.dirname(os.path.abspath(__file__))
ENGINE_DIR = os.path.dirname(BRIDGE_DIR)
PTX_DIR = DEFAULT_PTX_DIR = os.path.join(ENGINE_DIR, "ptxprint")      # mirror of the upstream source tree
PTX_LIB = os.path.join(PTX_DIR, "python", "lib")
MACROS_DIR = os.path.join(PTX_DIR, "src")
XETEX_BIN = os.path.join(PTX_DIR, "xetex", "bin", "win32_x86_64")
PTX_FONTS = os.path.join(PTX_DIR, "fonts")


class _StubMeta(type):
    def __getattr__(cls, name):
        return _Stub


class _Stub(metaclass=_StubMeta):
    def __init__(self, *a, **k): pass
    def __getattr__(self, name): return _Stub()
    def __call__(self, *a, **k): return _Stub()
    def __bool__(self): return False
    def __iter__(self): return iter(())


def use_ptx_dir(path):
    """Run PTXprint from a copy of the engine's ptxprint/ tree (see ptx_bridge.prepare_engine)."""
    global PTX_DIR, PTX_LIB, MACROS_DIR, XETEX_BIN, PTX_FONTS
    PTX_DIR = path
    PTX_LIB = os.path.join(PTX_DIR, "python", "lib")
    MACROS_DIR = os.path.join(PTX_DIR, "src")
    XETEX_BIN = os.path.join(PTX_DIR, "xetex", "bin", "win32_x86_64")
    PTX_FONTS = os.path.join(PTX_DIR, "fonts")


def install_gi_stub():
    if "gi" in sys.modules:
        return
    gi = types.ModuleType("gi")
    gi.require_version = lambda *a, **k: None
    repo = types.ModuleType("gi.repository")
    for n in ("Gtk", "Gdk", "GLib", "GObject", "Pango", "GdkPixbuf", "Poppler", "cairo", "Gio"):
        setattr(repo, n, _Stub)
        sys.modules["gi.repository." + n] = _Stub
    gi.repository = repo
    sys.modules["gi"] = gi
    sys.modules["gi.repository"] = repo


def add_ptxprint_path():
    if PTX_LIB not in sys.path:
        sys.path.insert(0, PTX_LIB)


# ---------------------------------------------------------------- Windows paths

def ansi_encodable(path):
    if os.name != "nt":
        return True
    import ctypes
    try:
        path.encode(f"cp{ctypes.windll.kernel32.GetACP()}")
    except UnicodeEncodeError:
        return False
    except LookupError:
        pass
    return True


def ansi_safe(path):
    """`path` in a form fontconfig can open, or None.

    fontconfig opens files through the Windows ANSI code page, so a folder name with characters
    outside it (e.g. Bengali on an English system) breaks it; the 8.3 short name avoids that when the
    volume keeps short names. Not enough for XeTeX's own inputs: kpathsea expands short names back.
    `path` must exist.
    """
    if ansi_encodable(path):
        return path
    import ctypes
    buf = ctypes.create_unicode_buffer(32768)
    n = ctypes.windll.kernel32.GetShortPathNameW(path, buf, len(buf))
    if 0 < n < len(buf) and ansi_encodable(buf.value):
        return buf.value
    return None


# ---------------------------------------------------------------- Windows job objects

class Job:
    """A Windows Job Object that kills every process in it when it is closed or terminated.

    The bridge puts itself in one at start-up, so its children (PTXprint, XeTeX, fc-list) inherit
    it: when the bridge exits or is killed, Windows kills them too. Does nothing off Windows or if
    the job cannot be made (the caller then falls back to plain kills).
    """

    def __init__(self):
        self.handle = None
        if os.name != "nt":
            return
        import ctypes
        from ctypes import wintypes

        class IO_COUNTERS(ctypes.Structure):
            _fields_ = [(n, ctypes.c_ulonglong) for n in (
                "ReadOperationCount", "WriteOperationCount", "OtherOperationCount",
                "ReadTransferCount", "WriteTransferCount", "OtherTransferCount")]

        class BASIC(ctypes.Structure):
            _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64),
                        ("LimitFlags", wintypes.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
                        ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
                        ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD),
                        ("SchedulingClass", wintypes.DWORD)]

        class EXTENDED(ctypes.Structure):
            _fields_ = [("BasicLimitInformation", BASIC), ("IoInfo", IO_COUNTERS),
                        ("ProcessMemoryLimit", ctypes.c_size_t), ("JobMemoryLimit", ctypes.c_size_t),
                        ("PeakProcessMemoryUsed", ctypes.c_size_t), ("PeakJobMemoryUsed", ctypes.c_size_t)]

        k = ctypes.WinDLL("kernel32", use_last_error=True)
        k.CreateJobObjectW.restype = wintypes.HANDLE
        k.CreateJobObjectW.argtypes = (wintypes.LPVOID, wintypes.LPCWSTR)
        k.SetInformationJobObject.argtypes = (wintypes.HANDLE, ctypes.c_int, wintypes.LPVOID, wintypes.DWORD)
        k.AssignProcessToJobObject.argtypes = (wintypes.HANDLE, wintypes.HANDLE)
        k.TerminateJobObject.argtypes = (wintypes.HANDLE, wintypes.UINT)
        k.OpenProcess.restype = wintypes.HANDLE
        k.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
        k.GetCurrentProcess.restype = wintypes.HANDLE
        k.CloseHandle.argtypes = (wintypes.HANDLE,)
        self._k = k
        h = k.CreateJobObjectW(None, None)
        if not h:
            return
        info = EXTENDED()
        info.BasicLimitInformation.LimitFlags = 0x2000      # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if not k.SetInformationJobObject(h, 9, ctypes.byref(info), ctypes.sizeof(info)):
            k.CloseHandle(h)
            return
        self.handle = h

    def add_current_process(self):
        """0 if this process joined the job, else the Windows error code (-1: no job)."""
        if not self.handle:
            return -1
        import ctypes
        if self._k.AssignProcessToJobObject(self.handle, self._k.GetCurrentProcess()):
            return 0
        return ctypes.get_last_error() or -1

    def add_pid(self, pid):
        if not self.handle:
            return False
        ph = self._k.OpenProcess(0x0101, False, pid)       # PROCESS_SET_QUOTA | PROCESS_TERMINATE
        if not ph:
            return False
        try:
            return bool(self._k.AssignProcessToJobObject(self.handle, ph))
        finally:
            self._k.CloseHandle(ph)

    def terminate(self):
        return bool(self.handle) and bool(self._k.TerminateJobObject(self.handle, 1))

    def close(self):
        if self.handle:
            self._k.CloseHandle(self.handle)
            self.handle = None


def exit_when_parent_dies():
    """If the process that started the bridge (Paratext's extension host) goes away without
    stopping it, exit, so the bridge's job closes and PTXprint/XeTeX stop too."""
    if os.name != "nt":
        return
    import ctypes, threading
    from ctypes import wintypes
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.OpenProcess.restype = wintypes.HANDLE
    k.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
    k.WaitForSingleObject.argtypes = (wintypes.HANDLE, wintypes.DWORD)
    ph = k.OpenProcess(0x00100000, False, os.getppid())    # SYNCHRONIZE
    if not ph:
        return

    def watch():
        if k.WaitForSingleObject(ph, 0xFFFFFFFF) == 0:
            os._exit(3)
    threading.Thread(target=watch, daemon=True).start()
