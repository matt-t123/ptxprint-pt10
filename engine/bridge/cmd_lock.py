"""Lock and Unlock a saved configuration, by PTXprint's own scheme (gtkview.py onLockUnlockSavedConfig):
the lock is `[config] pwd` in the configuration's ptxprint.cfg, holding base64 of the MD5 digest of the
UTF-8 password. Commands `lockConfig {config, password}` and `unlockConfig {config, password}`.

Password handling: it arrives on stdin only, is hashed at once, and is never written, logged, put in
an error or returned. Only that one line of ptxprint.cfg changes (the file is otherwise kept byte for
byte), written to a temporary file in the same folder and swapped in.
"""
import base64
import hashlib
import hmac
import os
import re
import secrets

import ptx_bridge as pb

MAX_PASSWORD = 16       # PTXprint's password box (ptxprint.glade dlg_password: max-length 16)
LOCK_TMP = ".ptxlock-{}.tmp"
PWD_LINE = re.compile(r"^pwd\s*[=:]", re.I)
SECTION = re.compile(r"^\s*\[([^\]]*)\]\s*$")


def pwd_hash(password):
    """PTXprint's stored form of a password (gtkview.py:3327-3332)."""
    return base64.b64encode(hashlib.md5(password.encode("utf-8")).digest()).decode("utf-8")


def set_pwd_line(text, value):
    """`text` (a ptxprint.cfg) with `[config] pwd` set to `value` and nothing else changed."""
    nl = "\r\n" if "\r\n" in text else "\n"
    lines = text.split(nl)
    start = next((i for i, l in enumerate(lines) if SECTION.match(l) and SECTION.match(l).group(1) == "config"), None)
    if start is None:
        return text.rstrip("\r\n") + f"{nl}{nl}[config]{nl}pwd = {value}{nl}"
    end = next((i for i in range(start + 1, len(lines)) if SECTION.match(lines[i])), len(lines))
    for i in range(start + 1, end):
        if PWD_LINE.match(lines[i]):
            lines[i] = f"pwd = {value}"
            return nl.join(lines)
    lines.insert(start + 1, f"pwd = {value}")
    return nl.join(lines)


def locate(req):
    """(config folder, name) of a saved configuration; refuses Default, a missing one and a link."""
    pdir, _ = pb.resolve_project(req)
    config = str(req.get("config") or "").strip()
    if not config or re.search(r'[\\/:*?"<>|]', config) or config in (".", ".."):
        raise pb.BridgeError("Choose the configuration to lock or unlock.")
    if config.lower() == "default":
        raise pb.BridgeError("The Default configuration can’t be locked.")
    shared = os.path.join(pdir, "shared", "ptxprint")
    names = {d.lower(): d for d in (os.listdir(shared) if os.path.isdir(shared) else [])
             if not pb.DELETE_TMP_RE.search(d) and os.path.isfile(os.path.join(shared, d, "ptxprint.cfg"))}
    name = names.get(config.lower())
    if not name:
        raise pb.BridgeError(f"There is no saved configuration called “{config}” in this project. "
                             f"Save it first, then lock it.")
    folder = os.path.join(shared, name)
    if (pb.is_link(folder) or pb.is_link(shared) or pb.is_link(os.path.dirname(shared))
            or pb.is_link(os.path.join(folder, "ptxprint.cfg"))
            or not pb.path_inside(os.path.realpath(pdir), os.path.realpath(folder))):
        raise pb.BridgeError(f"“{name}” was not changed: its folder is a link to somewhere else.")
    return folder, name


def write_pwd(folder, name, value):
    path = os.path.join(folder, "ptxprint.cfg")
    try:
        with open(path, encoding="utf-8-sig", newline="") as f:
            text = f.read()
    except OSError as e:
        raise pb.BridgeError(f"“{name}” could not be read ({e.strerror or e}).")
    tmp = path + LOCK_TMP.format(secrets.token_hex(8))
    try:
        with open(tmp, "w", encoding="utf-8", newline="") as f:
            f.write(set_pwd_line(text, value))
        pb.REPLACE(tmp, path)
    except OSError as e:
        raise pb.BridgeError(f"“{name}” was not changed: its settings file could not be written "
                             f"({e.strerror or e}). Close any program that has it open, then try again.")
    finally:
        try:
            os.remove(tmp)
        except OSError:
            pass


def stored_hash(folder):
    return pb.cfg_get(pb.read_cfg(os.path.join(folder, "ptxprint.cfg")), "config", "pwd", "") or ""


def password_of(req):
    pw = req.get("password")
    return pw if isinstance(pw, str) else ""


def cmd_lock_config(req):
    folder, name = locate(req)
    pw = password_of(req)
    if not pw:
        raise pb.BridgeError("Please enter a password to lock this configuration.")
    if len(pw) > MAX_PASSWORD:
        raise pb.BridgeError(f"A password can have up to {MAX_PASSWORD} characters. Use a shorter one.")
    if stored_hash(folder):
        raise pb.BridgeError(f"“{name}” is already locked. Unlock it first to use a different password.")
    write_pwd(folder, name, pwd_hash(pw))
    return {"config": name, "locked": True, "message": "The configuration is now locked."}


def cmd_unlock_config(req):
    folder, name = locate(req)
    pw = password_of(req)
    stored = stored_hash(folder)
    if not stored:
        return {"config": name, "locked": False, "message": f"“{name}” is not locked."}
    if not hmac.compare_digest(pwd_hash(pw).encode("utf-8"), stored.strip().encode("utf-8")):
        # A wrong password is an answer, not a failure (PTXprint shows a status line)
        return {"config": name, "locked": True, "wrongPassword": True,
                "message": "Incorrect password - the configuration is still locked."}
    write_pwd(folder, name, "")
    return {"config": name, "locked": False,
            "message": "Password correct - the configuration is now unlocked."}


COMMANDS = {"lockConfig": cmd_lock_config, "unlockConfig": cmd_unlock_config}
JOB_COMMANDS = set()
