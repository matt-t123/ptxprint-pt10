"""A private folder with a plain (ANSI-safe) path, for users whose profile path XeTeX can't read.

XeTeX's kpathsea and fontconfig open files through the Windows ANSI code page, so a path with
characters outside it (e.g. a Bengali user name on an English system) breaks them, and kpathsea
expands 8.3 short names back to the long name. Every per-user folder sits under the profile, so the
fallback is a folder of this user's own directly in %PROGRAMDATA%, where other users may create
folders but not rename or delete anyone else's. It is created owner-only (os.mkdir mode 0o700:
SYSTEM, Administrators and OWNER RIGHTS, nothing inherited) and checked on every use: owned by this
user, no one else in its DACL, not a reparse point. A name someone else got to first is replaced by
a random one, remembered in %LOCALAPPDATA%\\ptxprint-pt10\\fallback.json.

It holds `work\\` (the work folder) and, when the engine's own path can't be read either,
`engine-<build>\\ptxprint\\` (a copy of the engine's PTXprint tree, one build at a time).
"""
import contextlib, errno, hashlib, json, os, re, secrets, shutil, stat, sys, time

NAME_RE = re.compile(r"^ptxprint-pt10-[0-9a-f]{12}(-[0-9a-f]{8})?$")
COPY_MARK = ".complete"
COPY_LOCK = ".engine-copy.lock"
STALE_COPY_SECONDS = 3600
LOCK_WAIT_SECONDS = 600
RENAME_TRIES = 10       # about 5 s in all: antivirus may hold a freshly copied tree for a moment

# Well-known SIDs a private folder may grant access to, besides this user
SYSTEM_SID = "S-1-5-18"
ADMINISTRATORS_SID = "S-1-5-32-544"
OWNER_RIGHTS_SID = "S-1-3-4"
CREATOR_OWNER_SID = "S-1-3-0"
TRUSTED_INSTALLER_SID = "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464"

# Rights on the shared parent that would let someone delete, rename or take over a folder in it:
# DELETE_CHILD, DELETE (of the parent itself), WRITE_DAC, WRITE_OWNER, GENERIC_ALL
TAKEOVER_RIGHTS = 0x40 | 0x10000 | 0x40000 | 0x80000 | 0x10000000
INHERIT_ONLY = 0x08

# Test hooks
_rename = os.rename
_sleep = time.sleep
_copytree = shutil.copytree


class PrivateDirError(Exception):
    """Plain-English reason the private folder can't be used."""


class CopyError(Exception):
    """Plain-English reason the engine copy could not be made."""
    def __init__(self, message, disk_full=False):
        super().__init__(message)
        self.disk_full = disk_full


class CopyBusyError(CopyError):
    """The copy is complete, but another program (usually antivirus) stops it being moved into place.
    It is kept, and moved into place next time instead of copying again."""


# ---------------------------------------------------------------- Windows security (ctypes)

def _api():
    import ctypes
    from ctypes import wintypes
    a = ctypes.WinDLL("advapi32", use_last_error=True)
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    vp = ctypes.c_void_p
    a.GetNamedSecurityInfoW.restype = wintypes.DWORD
    a.GetNamedSecurityInfoW.argtypes = (wintypes.LPCWSTR, ctypes.c_int, wintypes.DWORD, ctypes.POINTER(vp),
                                        ctypes.POINTER(vp), ctypes.POINTER(vp), ctypes.POINTER(vp),
                                        ctypes.POINTER(vp))
    a.ConvertSidToStringSidW.argtypes = (vp, ctypes.POINTER(vp))
    a.GetSecurityDescriptorControl.argtypes = (vp, ctypes.POINTER(wintypes.WORD), ctypes.POINTER(wintypes.DWORD))
    a.GetAclInformation.argtypes = (vp, vp, wintypes.DWORD, ctypes.c_int)
    a.GetAce.argtypes = (vp, wintypes.DWORD, ctypes.POINTER(vp))
    a.OpenProcessToken.argtypes = (wintypes.HANDLE, wintypes.DWORD, ctypes.POINTER(wintypes.HANDLE))
    a.GetTokenInformation.argtypes = (wintypes.HANDLE, ctypes.c_int, vp, wintypes.DWORD,
                                      ctypes.POINTER(wintypes.DWORD))
    k.GetCurrentProcess.restype = wintypes.HANDLE
    k.LocalFree.argtypes = (vp,)
    k.CloseHandle.argtypes = (wintypes.HANDLE,)
    return ctypes, wintypes, a, k


def _sid_str(api, psid):
    ctypes, _, a, k = api
    out = ctypes.c_void_p()
    if not a.ConvertSidToStringSidW(psid, ctypes.byref(out)):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        return ctypes.wstring_at(out.value)
    finally:
        k.LocalFree(out)


def current_sids():
    """(this user's SID, the default owner SID of what this process creates) as strings."""
    api = _api()
    ctypes, wintypes, a, k = api
    tok = wintypes.HANDLE()
    if not a.OpenProcessToken(k.GetCurrentProcess(), 0x0008, ctypes.byref(tok)):     # TOKEN_QUERY
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        res = []
        for cls in (1, 4):          # TokenUser, TokenOwner: both start with the SID pointer
            n = wintypes.DWORD()
            a.GetTokenInformation(tok, cls, None, 0, ctypes.byref(n))
            buf = ctypes.create_string_buffer(n.value)
            if not a.GetTokenInformation(tok, cls, buf, n, ctypes.byref(n)):
                raise ctypes.WinError(ctypes.get_last_error())
            res.append(_sid_str(api, ctypes.c_void_p.from_buffer(buf).value))
        return res[0], res[1]
    finally:
        k.CloseHandle(tok)


def security(path):
    """{owner, protected, aces: [(type, flags, sid or None, mask)], null_dacl} of a file or folder."""
    api = _api()
    ctypes, wintypes, a, k = api
    owner, dacl, sd = ctypes.c_void_p(), ctypes.c_void_p(), ctypes.c_void_p()
    rc = a.GetNamedSecurityInfoW(path, 1, 0x1 | 0x4, ctypes.byref(owner), None, ctypes.byref(dacl), None,
                                 ctypes.byref(sd))      # SE_FILE_OBJECT, OWNER | DACL
    if rc:
        raise ctypes.WinError(rc)
    try:
        ctrl, rev = wintypes.WORD(), wintypes.DWORD()
        a.GetSecurityDescriptorControl(sd, ctypes.byref(ctrl), ctypes.byref(rev))
        res = {"owner": _sid_str(api, owner), "protected": bool(ctrl.value & 0x1000), "aces": [],
               "null_dacl": not dacl.value}
        if dacl.value:
            class SIZE(ctypes.Structure):
                _fields_ = [("AceCount", wintypes.DWORD), ("InUse", wintypes.DWORD), ("Free", wintypes.DWORD)]
            si = SIZE()
            if not a.GetAclInformation(dacl, ctypes.byref(si), ctypes.sizeof(si), 2):   # AclSizeInformation
                raise ctypes.WinError(ctypes.get_last_error())
            for i in range(si.AceCount):
                ace = ctypes.c_void_p()
                if not a.GetAce(dacl, i, ctypes.byref(ace)):
                    raise ctypes.WinError(ctypes.get_last_error())
                kind = ctypes.c_ubyte.from_address(ace.value).value
                flags = ctypes.c_ubyte.from_address(ace.value + 1).value
                mask = ctypes.c_uint32.from_address(ace.value + 4).value
                # ACCESS_ALLOWED_ACE / ACCESS_DENIED_ACE: header (4), mask (4), then the SID
                sid = _sid_str(api, ace.value + 8) if kind in (0, 1) else None
                res["aces"].append((kind, flags, sid, mask))
        return res
    finally:
        k.LocalFree(sd)


def check_private(path, sids=None):
    """None if `path` is a private folder of this user's, else the reason it isn't (plain English)."""
    try:
        st = os.lstat(path)
    except OSError as e:
        return f"it can't be read ({e.strerror})"
    if st.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        return "it is a link to another folder"
    if not stat.S_ISDIR(st.st_mode):
        return "it is not a folder"
    try:
        user, owner = sids or current_sids()
        sec = security(path)
    except OSError as e:
        return f"its permissions can't be read ({e})"
    if sec["owner"] not in (user, owner):
        return "it belongs to someone else"
    if sec["null_dacl"] or not sec["protected"]:
        return "other people can open it"
    allowed = {user, owner, SYSTEM_SID, ADMINISTRATORS_SID, OWNER_RIGHTS_SID}
    for kind, _, sid, _ in sec["aces"]:
        if kind == 1:           # an access-denied entry only takes access away
            continue
        if kind != 0 or sid not in allowed:
            return "other people can open it"
    return None


def check_parent(path, sec=None):
    """None if only Windows itself and administrators can delete, rename or take over other people's
    folders in `path` (ProgramData's default permissions), else why not (plain English).

    CREATOR OWNER grants nothing on `path` itself (no one's token holds that SID); inherited by a new
    folder it means that folder's creator, and a private folder inherits nothing."""
    try:
        sec = sec or security(path)
    except OSError as e:
        return f"its permissions can't be read ({e})"
    if sec["owner"] not in (SYSTEM_SID, ADMINISTRATORS_SID, TRUSTED_INSTALLER_SID):
        return "it belongs to an ordinary account, which could let others delete or take over folders in it"
    if sec["null_dacl"]:
        return "everyone may delete or rename the folders in it"
    trusted = {SYSTEM_SID, ADMINISTRATORS_SID, TRUSTED_INSTALLER_SID, CREATOR_OWNER_SID}
    for kind, flags, sid, mask in sec["aces"]:
        if kind == 1 or flags & INHERIT_ONLY or not mask & TAKEOVER_RIGHTS:
            continue
        if kind != 0 or sid not in trusted:
            return "other users may delete, rename or take over the folders in it"
    return None


# ---------------------------------------------------------------- the private root

def _record_path():
    base = os.getenv("LOCALAPPDATA") or os.path.join(os.path.expanduser("~"), "AppData", "Local")
    return os.path.join(base, "ptxprint-pt10", "fallback.json")


def _recorded(base):
    try:
        with open(_record_path(), encoding="utf-8") as f:
            root = json.load(f).get("root")
    except (OSError, ValueError, AttributeError):
        return None
    if isinstance(root, str) and os.path.dirname(root).lower() == base.lower() and \
            NAME_RE.match(os.path.basename(root)):
        return root
    return None


def _record(root):
    p = _record_path()
    tmp = f"{p}.tmp-{secrets.token_hex(4)}"
    try:
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"root": root}, f)
        os.replace(tmp, p)
    except OSError:
        with contextlib.suppress(OSError):
            os.remove(tmp)      # not recorded: the next run finds this folder by its name instead


def _last_used(root):
    """When `root` was last used: the newest of it and its work folder."""
    times = []
    for p in (root, os.path.join(root, "work")):
        with contextlib.suppress(OSError):
            times.append(os.path.getmtime(p))
    return max(times or [0])


def _own_folders(base, stem, sids):
    """This user's earlier `<stem>-<random>` folders that pass the full check, most recently used first."""
    try:
        names = os.listdir(base)
    except OSError:
        return []
    found = [os.path.join(base, d) for d in names if d.startswith(stem + "-") and NAME_RE.match(d)]
    return sorted((p for p in found if check_private(p, sids) is None), key=_last_used, reverse=True)


def _prune_own(own, keep):
    """Removes this user's other random folders that have not been used for an hour."""
    now = time.time()
    for p in own:
        if p != keep and now - _last_used(p) > STALE_COPY_SECONDS:
            shutil.rmtree(p, ignore_errors=True)


_ROOT = None        # this process's private folder, once found


def private_root(ansi_encodable):
    """This user's private folder under %PROGRAMDATA% (created if needed). Raises PrivateDirError.

    One folder per process, rechecked on every call. If this user's own name is taken and
    fallback.json can't be written, an earlier random folder of this user's is reused (others unused
    for an hour are removed), so a run never makes a new folder and engine copy needlessly."""
    global _ROOT
    if os.name != "nt":
        raise PrivateDirError("a private plain-path folder is only needed (and made) on Windows")
    try:
        sids = current_sids()
    except OSError as e:
        raise PrivateDirError(f"Windows did not say who the current user is ({e})")
    if _ROOT and check_private(_ROOT, sids) is None:
        return _ROOT
    base = os.path.abspath(os.getenv("PROGRAMDATA") or r"C:\ProgramData")
    if not ansi_encodable(base) or not os.path.isdir(base):
        raise PrivateDirError(f"the shared program data folder ({base}) can't be used")
    why = check_parent(base)
    if why:
        raise PrivateDirError(f"the shared program data folder ({base}) is not safe for a private folder: {why}")
    stem = "ptxprint-pt10-" + hashlib.sha256(sids[0].encode("ascii")).hexdigest()[:12]
    recorded = _recorded(base)
    own = [p for p in _own_folders(base, stem, sids) if p != recorded]
    candidates = ([recorded] if recorded else []) + [os.path.join(base, stem)] + own + \
        [os.path.join(base, f"{stem}-{secrets.token_hex(4)}") for _ in range(3)]
    reasons = []
    for cand in candidates:
        try:
            os.mkdir(cand, 0o700)       # Python 3.13+: an owner-only DACL, set as the folder is made
        except FileExistsError:
            pass
        except OSError as e:
            reasons.append(f"{cand}: {e.strerror}")
            continue
        why = check_private(cand, sids)
        if why is None:
            if cand != recorded:
                _record(cand)
            _prune_own(own, keep=cand)
            _ROOT = cand
            return cand
        reasons.append(f"{cand}: {why}")
    raise PrivateDirError("no private folder could be made in " + base + " (" + "; ".join(reasons[-2:]) + ")")


# ---------------------------------------------------------------- engine copy

def build_key(engine_dir):
    try:
        with open(os.path.join(engine_dir, "BUILD-INFO.json"), "rb") as f:
            data = f.read()
    except OSError:
        data = b"no build info"
    return hashlib.sha256(data).hexdigest()[:12]


def engine_copy(root, engine_dir, on_copy=None):
    """Path of a copy of `engine_dir`\\ptxprint inside `root`, made once per engine build.

    Made under a lock (of two bridges starting at once, the second waits and uses the first's copy),
    in a temporary folder renamed into place, so a half-made copy is never used. Copies of other
    builds are removed. Raises CopyError (CopyBusyError if only the final rename was refused)."""
    key = build_key(engine_dir)
    name = f"engine-{key}"
    dest = os.path.join(root, name)
    if not _complete(dest):
        if on_copy:
            on_copy()
        with _copy_lock(root):
            if not _complete(dest):         # another bridge may have made it while this one waited
                _make_copy(root, engine_dir, name, dest)
    prune_copies(root, keep=name)
    return os.path.join(dest, "ptxprint")


def _complete(path):
    return os.path.isfile(os.path.join(path, COPY_MARK))


@contextlib.contextmanager
def _copy_lock(root, wait=LOCK_WAIT_SECONDS):
    """Holds a lock on `root`\\.engine-copy.lock. Windows drops a lock when its holder exits or dies,
    so a lock is never left stale."""
    import msvcrt
    try:
        fd = os.open(os.path.join(root, COPY_LOCK), os.O_RDWR | os.O_CREAT | os.O_BINARY, 0o600)
    except OSError as e:
        raise CopyError(f"its lock file could not be made ({e.strerror})")
    try:
        deadline = time.monotonic() + wait
        while True:
            try:
                msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
                break
            except OSError:
                if time.monotonic() > deadline:
                    raise CopyError(f"another Paratext window has been preparing the same copy for over "
                                    f"{wait // 60} minutes")
                _sleep(0.2)
        try:
            yield
        finally:
            os.lseek(fd, 0, os.SEEK_SET)
            msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
    finally:
        os.close(fd)


def _make_copy(root, engine_dir, name, dest):
    """Called with the lock held and `dest` not complete."""
    if os.path.lexists(dest):
        # Left without its mark: moved aside (one atomic step), never deleted in place, and the mark
        # re-checked just before, so another bridge's finished copy is never removed.
        aside = os.path.join(root, f"{name}.tmp-{secrets.token_hex(4)}")
        if _complete(dest):
            return
        try:
            _rename(dest, aside)
        except FileNotFoundError:
            pass
        except OSError as e:
            if _complete(dest):
                return
            raise CopyError(f"an unfinished earlier copy is in the way and could not be moved ({e.strerror})")
        else:
            if not _complete(aside):
                shutil.rmtree(aside, ignore_errors=True)    # anything left is pruned as a .tmp- folder
    tmp = _finished_temp(root, name)        # complete, but its rename was refused last time
    if tmp is None:
        tmp = os.path.join(root, f"{name}.tmp-{secrets.token_hex(4)}")
        try:
            _copytree(os.path.join(engine_dir, "ptxprint"), os.path.join(tmp, "ptxprint"))
            with open(os.path.join(tmp, COPY_MARK), "w", encoding="utf-8") as f:
                json.dump({"from": engine_dir, "made": time.strftime("%Y-%m-%dT%H:%M:%S")}, f)
        except shutil.Error as e:
            shutil.rmtree(tmp, ignore_errors=True)
            raise copy_failure(e)
        except OSError as e:
            shutil.rmtree(tmp, ignore_errors=True)
            raise CopyError(e.strerror or str(e), disk_full=_disk_full(e))
    for i in range(RENAME_TRIES):
        try:
            _rename(tmp, dest)
            return
        except PermissionError:
            if i == RENAME_TRIES - 1:
                raise CopyBusyError("another program is still using the new copy")
            _sleep(min(0.1 * 2 ** i, 0.8))
        except OSError as e:
            if _complete(dest):
                shutil.rmtree(tmp, ignore_errors=True)
                return
            raise CopyError(f"the finished copy could not be put in place ({e.strerror or e})")


def _finished_temp(root, name):
    """The newest complete copy whose rename into place was refused, if any."""
    try:
        found = [os.path.join(root, d) for d in os.listdir(root) if d.startswith(f"{name}.tmp-")]
    except OSError:
        return None
    found = [p for p in found if _complete(p) and os.path.isdir(os.path.join(p, "ptxprint"))]
    return max(found, key=os.path.getmtime) if found else None


def _disk_full(e):
    return getattr(e, "errno", None) == errno.ENOSPC or getattr(e, "winerror", None) in (39, 112)


def copy_failure(e):
    """CopyError for a shutil.Error, which lists every file that failed (up to the whole tree): the
    first failure and how many there were."""
    failures = [f for f in (e.args[0] if e.args and isinstance(e.args[0], list) else [])
                if isinstance(f, tuple) and len(f) == 3]
    if not failures:
        return CopyError(str(e)[:300])
    src, _, why = failures[0]
    full = any(re.search(r"Errno 28\b|WinError 112\b|not enough space", str(f[2]), re.I) for f in failures)
    more = f"; {len(failures)} files could not be copied" if len(failures) > 1 else ""
    return CopyError(f"{os.path.basename(str(src))}: {str(why)[:200]}{more}", disk_full=full)


def prune_copies(root, keep):
    """Removes engine copies of other builds, finished spare copies of this one (`keep` is in place),
    and copies left half-made over an hour ago."""
    now = time.time()
    for d in os.listdir(root):
        p = os.path.join(root, d)
        if not d.startswith("engine-") or d == keep or not os.path.isdir(p):
            continue
        if ".tmp-" in d and not (d.startswith(keep + ".tmp-") and _complete(p)):
            try:
                if now - os.path.getmtime(p) < STALE_COPY_SECONDS:
                    continue        # maybe another bridge copying right now
            except OSError:
                continue
        shutil.rmtree(p, ignore_errors=True)


if __name__ == "__main__":      # diagnostics: python private_dir.py <folder>
    for p in sys.argv[1:]:
        print(p, check_private(p) or "private", security(p))
