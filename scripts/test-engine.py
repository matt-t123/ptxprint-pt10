"""End-to-end test of the bundled engine with a clean environment (no system Python, no PATH).

Run with any Python 3.8+ after scripts/build-engine.py:  python scripts/test-engine.py
Spawns the engine exactly as the extension does:
    engine\\python\\python.exe -I -X utf8 engine\\bridge\\ptx_bridge.py <command>
The only project used is the test project (PTX_TEST_PROJECT, else test-project.local.json at the repo
root; skipped when unset): it is only read, and its folder is hashed before and after. Every test runs
on scratch copies of it (FIXTURE: a copy with a saved Default configuration made by Save, whose font is
one that is not installed).
"""
import base64, hashlib, io, json, os, re, shutil, subprocess, sys, tempfile, time

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENGINE = os.path.join(REPO, "engine")
PY = os.path.join(ENGINE, "python", "python.exe")
PROJECTS = os.path.join(os.path.expanduser("~"), ".paratext-10-studio", "projects", "Paratext 9 Projects")
NO_TEST_PROJECT = ("no test project set: copy test-project.example.json to test-project.local.json and put "
                   "a Paratext project's short name in it, or set PTX_TEST_PROJECT")


def test_project():
    """The one project tests may use, and only by copying it; None when unset."""
    name = os.environ.get("PTX_TEST_PROJECT", "").strip()
    path = os.path.join(REPO, "test-project.local.json")
    if not name and os.path.isfile(path):
        with open(path, encoding="utf-8") as f:
            name = str(json.load(f).get("project") or "").strip()
    return name or None


PROJECT = test_project()
SOURCE = os.path.join(PROJECTS, PROJECT or "")


def book_file_name(book, number):
    """The test project's file name for a book, from Settings.xml's <Naming> (e.g. 08RUT<project>.SFM)."""
    with open(os.path.join(SOURCE, "Settings.xml"), encoding="utf-8-sig") as f:
        naming = re.search(r"<Naming\b([^>]*)>", f.read())
    attrs = dict(re.findall(r'(\w+)="([^"]*)"', naming.group(1))) if naming else {}
    part = {"MAT": book, "41": number}.get(attrs.get("BookNameForm"), number + book)
    return attrs.get("PrePart", "") + part + attrs.get("PostPart", "")


BOOK_FILE = book_file_name("RUT", "08") if os.path.isfile(os.path.join(SOURCE, "Settings.xml")) else None
MISSING_FONT = "SolaimanLipi"       # a font that is not installed here, for the fixture's Default
# PTX_ENGINETEST_DIR: another scratch folder, so two runs at once don't wipe each other's
WORK = os.path.normpath(os.environ.get("PTX_ENGINETEST_DIR") or os.path.join(tempfile.gettempdir(), "ptxprint-pt10-enginetest"))
# Stands in for Documents in every run, so no test writes to the real one. Beside WORK, not in it: the
# bridge never exports into its work folder.
DOCS = WORK + "-documents"
DOCS_ENV = "PTXPRINT_PT10_DOCUMENTS"
FIXTURE = os.path.join(WORK, "fixture", "projects", PROJECT or "")
BN = "\u0995\u09be\u099c"      # Bengali: a name outside the ANSI code page
# The engine seen through a Bengali-named junction, as if side-loaded into a Bengali-named profile
BN_ENGINE = os.path.join(tempfile.gettempdir(), f"ptxprint-pt10-engine-{BN}")
PROGRAMDATA = os.environ.get("PROGRAMDATA", r"C:\ProgramData")
FALLBACK_JSON = os.path.join(os.environ.get("LOCALAPPDATA", ""), "ptxprint-pt10", "fallback.json")
ROOT_RE = re.compile(r"^ptxprint-pt10-[0-9a-f]{12}(-[0-9a-f]{8})?$")


def clean_env():
    env = {k: os.environ[k] for k in ("SystemRoot", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA", "APPDATA")
           if k in os.environ}
    env["PATH"] = r"C:\Windows\System32"
    env[DOCS_ENV] = DOCS
    return env


def make_fixture():
    """FIXTURE: a scratch copy of the test project (and Paratext's shared stylesheets) with a saved Default
    configuration, made by the bridge's Save (PTXprint's own writer), whose fonts are then set to one
    that is not installed. The real project is only read."""
    projects = os.path.dirname(FIXTURE)
    os.makedirs(projects)
    for fn in ("usfm.sty", "usfm_sb.sty", "custom.sty"):
        if os.path.isfile(os.path.join(PROJECTS, fn)):
            shutil.copy2(os.path.join(PROJECTS, fn), projects)
    shutil.copytree(SOURCE, FIXTURE, ignore=shutil.ignore_patterns(".hg", "*.zip", "*.pdf", "*.BAK"))
    r = bridge({"command": "saveConfig", "projectDir": FIXTURE, "config": "Default", "saveAs": "Default",
                "settings": {"paper/pagesize": "148mm, 210mm (A5)"}, "overrides": {"fontFamily": "Charis SIL"}})
    cfg = os.path.join(FIXTURE, "shared", "ptxprint", "Default", "ptxprint.cfg")
    if not r.get("ok") or not os.path.isfile(cfg):
        sys.exit(f"could not make the test fixture: {r.get('error')} {r.get('log', '')[-500:]}")
    with open(cfg, encoding="utf-8") as f:
        text = f.read()
    text = re.sub(r"(?m)^(font(?:regular|bold|italic|bolditalic)\s*=\s*)Charis SIL\b", r"\g<1>" + MISSING_FONT, text)
    with open(cfg, "w", encoding="utf-8") as f:
        f.write(text)


def scratch_copy(dest):
    """A full scratch copy of FIXTURE at dest (a project folder), with Paratext's shared stylesheets."""
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    for fn in ("usfm.sty", "usfm_sb.sty", "custom.sty"):
        src = os.path.join(os.path.dirname(FIXTURE), fn)
        if os.path.isfile(src):
            shutil.copy2(src, os.path.dirname(dest))
    shutil.copytree(FIXTURE, dest)
    return dest


def bridge(req, workdir=True, engine=ENGINE):
    if workdir:
        req = dict(req, workDir=WORK)
    t = time.time()
    p = subprocess.run([os.path.join(engine, "python", "python.exe"), "-I", "-X", "utf8",
                        os.path.join(engine, "bridge", "ptx_bridge.py"), req["command"]],
                       input=json.dumps(req).encode("utf-8"), capture_output=True, env=clean_env(), cwd=REPO,
                       timeout=1800)
    lines = [json.loads(l) for l in p.stdout.decode("utf-8").splitlines() if l.strip()]
    res = lines[-1] if lines else {}
    res["_rc"] = p.returncode
    res["_secs"] = round(time.time() - t, 1)
    res["_progress"] = [l for l in lines[:-1] if l.get("type") == "progress"]
    res["_stderr"] = p.stderr.decode("utf-8", "replace")[-2000:]
    return res


def tree_hash(path):
    h = hashlib.sha256()
    n = 0
    for root, dirs, files in os.walk(path):
        dirs.sort()
        for f in sorted(files):
            fp = os.path.join(root, f)
            h.update(os.path.relpath(fp, path).encode("utf-8"))
            st = os.stat(fp)
            h.update(str(st.st_mtime_ns).encode())
            with open(fp, "rb") as inf:
                for chunk in iter(lambda: inf.read(1 << 20), b""):
                    h.update(chunk)
            n += 1
        h.update(str(sorted(dirs)).encode("utf-8"))
    return h.hexdigest()[:16], n


def pdf_ok(data):
    return data[:5] == b"%PDF-" and b"%%EOF" in data[-2048:]


def mediabox(data):
    m = re.search(rb"/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)", data)
    return (round(float(m.group(3))), round(float(m.group(4)))) if m else None


def cfgval(workdir, prj, config, key):
    path = os.path.join(workdir, "projects", prj, "shared", "ptxprint", config, "ptxprint.cfg")
    with open(path, encoding="utf-8") as f:
        m = re.search(rf"^{re.escape(key)}\s*=\s*(.*)$", f.read(), re.M)
    return m.group(1).strip() if m else None


def private_dir_module():
    sys.dont_write_bytecode = True     # no __pycache__ in the engine folder
    if os.path.join(ENGINE, "bridge") not in sys.path:
        sys.path.insert(0, os.path.join(ENGINE, "bridge"))
    import private_dir
    return private_dir


def private_roots():
    return {d for d in os.listdir(PROGRAMDATA) if ROOT_RE.match(d)}


def remove_junction(path):
    if os.path.lexists(path):
        if not os.path.isjunction(path):
            sys.exit(f"{path} is not a junction; not touching it")
        os.rmdir(path)      # removes the junction only, never the engine it points at


def icacls_entries(path):
    """[(account, rights)] as icacls prints them."""
    out = subprocess.run(["icacls", path], capture_output=True).stdout.decode("utf-8", "replace")
    out = out.replace(path, "", 1)
    return [tuple(l.strip().rsplit(":", 1)) for l in out.splitlines()
            if l.strip() and ":" in l and not l.startswith("Successfully")]


def nonansi_checks(check, roots_before):
    pd = private_dir_module()
    user_sid, owner_sid = pd.current_sids()
    stem = "ptxprint-pt10-" + hashlib.sha256(user_sid.encode("ascii")).hexdigest()[:12]

    # h-j: the work folder's path is not ANSI-safe (engine path is)
    bengali = os.path.join(WORK, BN)
    rh = bridge({"command": "listFonts", "workDir": bengali}, workdir=False)
    rh2 = bridge({"command": "typeset", "projectDir": FIXTURE, "books": ["RUT"], "config": "Default",
                  "workDir": bengali, "returnPdf": True, "maxPreviewBytes": 1000,
                  "overrides": {"fontFamily": "Nirmala UI", "marginsMm": 15}}, workdir=False)
    wdh = rh2.get("workDir", "")
    check("h", "non-ANSI work folder: fonts listed, PDF made in the private plain-path folder",
          rh.get("ok") and len(rh.get("fonts", [])) > 10 and rh2.get("ok") is True and wdh.isascii()
          and wdh.lower().startswith(PROGRAMDATA.lower()),
          f"fonts={len(rh.get('fonts', []))} typeset ok={rh2.get('ok')} workDir={wdh}"
          + ("" if rh2.get("ok") else f" error={rh2.get('error')}"))
    margins = [cfgval(wdh, PROJECT, "Default", k) for k in ("margins", "topmargin", "bottommargin")] if wdh else []
    check("i", "marginsMm sets all four margins", margins == ["15", "15", "15"], f"margins/top/bottom={margins}")
    check("j", "PDF over maxPreviewBytes: no base64, previewSkipped",
          rh2.get("previewSkipped") is True and "pdfBase64" not in rh2 and (rh2.get("pdfBytes") or 0) > 1000,
          f"previewSkipped={rh2.get('previewSkipped')} pdfBytes={rh2.get('pdfBytes')} base64={'pdfBase64' in rh2}")

    # p: the engine itself under a non-ANSI path, and a non-ANSI work folder
    remove_junction(BN_ENGINE)
    import _winapi
    _winapi.CreateJunction(ENGINE, BN_ENGINE)
    rp = bridge({"command": "listFonts", "workDir": bengali}, workdir=False, engine=BN_ENGINE)
    root = os.path.join(PROGRAMDATA, stem)
    # Things the next run must tidy: an old build's copy, 6 old runs; and keep a copy being made now
    old_copy = os.path.join(root, "engine-000000000000")
    busy_copy = os.path.join(root, "engine-111111111111.tmp-deadbeef")
    for d in (old_copy, busy_copy):
        os.makedirs(d, exist_ok=True)
    open(os.path.join(old_copy, ".complete"), "w").close()
    for i in range(6):
        os.makedirs(os.path.join(root, "work", f"run-2000010{i}-000000-abcd"), exist_ok=True)
    rp2 = bridge({"command": "typeset", "projectDir": FIXTURE, "books": ["RUT"], "config": "Default",
                  "workDir": bengali, "returnPdf": True, "overrides": {"fontFamily": "Nirmala UI"}},
                 workdir=False, engine=BN_ENGINE)
    data = base64.b64decode(rp2.get("pdfBase64", "")) if rp2.get("pdfBase64") else b""
    copies = sorted(d for d in os.listdir(root) if d.startswith("engine-")) if os.path.isdir(root) else []
    runs = [d for d in os.listdir(os.path.join(root, "work")) if d.startswith("run-")] \
        if os.path.isdir(os.path.join(root, "work")) else []
    check("p", "engine under a Bengali path + Bengali work folder: fonts listed, RUT typeset",
          rp.get("ok") and len(rp.get("fonts", [])) > 10 and rp2.get("ok") is True and pdf_ok(data)
          and (rp2.get("pages") or 0) > 0,
          f"fonts={len(rp.get('fonts', []))} typeset ok={rp2.get('ok')} pages={rp2.get('pages')} "
          f"progress={[p['message'] for p in rp['_progress']]}"
          + ("" if rp.get("ok") else f" listFonts error={rp.get('error')} log={rp.get('log')!r}")
          + ("" if rp2.get("ok") else f" error={rp2.get('error')} log={rp2.get('log', '')[-300:]!r}"))
    check("u", "fallback keeps one engine copy (this build) and at most 5 runs",
          len([c for c in copies if ".tmp-" not in c]) == 1 and os.path.basename(busy_copy) in copies
          and len(runs) <= 5 and os.path.basename(os.path.dirname(rp2.get("workDir", ""))) == "work",
          f"copies={copies} runs={len(runs)}")
    shutil.rmtree(busy_copy, ignore_errors=True)

    # q: the private folder's ACL
    entries = icacls_entries(root)
    sec = pd.security(root)
    accounts = {a.strip() for a, _ in entries}
    check("q", "private folder: owner is this user, ACL only SYSTEM, Administrators, OWNER RIGHTS, not inherited",
          sec["owner"] == user_sid and sec["protected"] and accounts and accounts <= {
              "NT AUTHORITY\\SYSTEM", "BUILTIN\\Administrators", "OWNER RIGHTS"}
          and not any("(I)" in r for _, r in entries) and pd.check_private(root) is None,
          f"owner={sec['owner']} (me {user_sid}) protected={sec['protected']} icacls={entries}")

    # r: someone else made a folder with this user's name first (simulated: inherited ProgramData ACL)
    if stem in roots_before:
        check("r", "squatted private folder is refused and replaced", True, "SKIPPED: this user's real folder exists")
        return
    shutil.rmtree(root)
    if os.path.exists(FALLBACK_JSON):
        os.remove(FALLBACK_JSON)
    os.mkdir(root)          # inherits ProgramData's ACL: Users can read it, CREATOR OWNER, ...
    why = pd.check_private(root)
    rr = bridge({"command": "listFonts", "workDir": bengali}, workdir=False, engine=BN_ENGINE)
    try:
        with open(FALLBACK_JSON, encoding="utf-8") as f:
            used = json.load(f)["root"]
    except (OSError, ValueError, KeyError):
        used = ""
    check("r", "squatted private folder is refused and replaced by a random, private one",
          rr.get("ok") and why and os.listdir(root) == [] and re.fullmatch(re.escape(root) + r"-[0-9a-f]{8}", used)
          and pd.check_private(used) is None,
          f"squatted: {why!r}; used {used}; fonts={len(rr.get('fonts', []))}"
          + ("" if rr.get("ok") else f" error={rr.get('error')}"))


def fake_engine(path):
    """A tiny stand-in for engine\\ with BUILD-INFO.json and a ptxprint\\ tree, for the copy tests."""
    os.makedirs(os.path.join(path, "ptxprint", "sub"))
    for rel, text in (("BUILD-INFO.json", '{"build": "test"}'), ("ptxprint/a.txt", "a"),
                      ("ptxprint/sub/b.txt", "b")):
        with open(os.path.join(path, *rel.split("/")), "w", encoding="utf-8") as f:
            f.write(text)
    return path


def tmp_dirs(root):
    return sorted(d for d in os.listdir(root) if ".tmp-" in d)


def copy_checks(check, pd, pb, t):
    """Engine copy into the private folder: race with another bridge, antivirus holding the rename,
    a failed copy's message, and two bridges preparing at once (items 1, 2, 3, 8 of round 3)."""
    eng = fake_engine(os.path.join(t, "engine"))
    name = f"engine-{pd.build_key(eng)}"
    real_rename, real_copytree = pd._rename, pd._copytree
    copies, sleeps = [], []

    def counting_copytree(src, dst):
        copies.append(dst)
        return real_copytree(src, dst)
    pd._copytree, pd._sleep = counting_copytree, sleeps.append
    try:
        # 1a: another bridge's finished copy lands at dest after this one saw it missing
        root = os.path.join(t, "root-race")
        os.makedirs(root)
        dest = os.path.join(root, name)

        def other_bridge_finishes():
            os.makedirs(os.path.join(dest, "ptxprint"))
            for fn in ("ptxprint/theirs.txt", pd.COPY_MARK):
                open(os.path.join(dest, *fn.split("/")), "w").close()
        got = pd.engine_copy(root, eng, on_copy=other_bridge_finishes)
        kept = os.path.isfile(os.path.join(dest, "ptxprint", "theirs.txt")) and not copies
        # 1b: an unmarked leftover at dest is moved aside, not used, and nothing else is deleted
        root_b = os.path.join(t, "root-leftover")
        os.makedirs(os.path.join(root_b, name, "ptxprint"))
        open(os.path.join(root_b, name, "stale.txt"), "w").close()
        got_b = pd.engine_copy(root_b, eng)
        fresh = (os.path.isfile(os.path.join(got_b, "sub", "b.txt")) and os.path.isfile(os.path.join(root_b, name, pd.COPY_MARK))
                 and not os.path.exists(os.path.join(root_b, name, "stale.txt")) and not tmp_dirs(root_b))
        check("v", "engine copy: another bridge's finished copy is never deleted; an unmarked leftover is moved aside",
              got == os.path.join(dest, "ptxprint") and kept and fresh,
              f"their copy kept={kept} (copies made {len(copies)}); leftover replaced={fresh} tmp={tmp_dirs(root_b)}")

        # 2: antivirus holds the new tree: rename retried; if it never lets go, a plain message and
        # the finished copy is moved into place next time without copying again
        fails = {"n": 3}

        def flaky(a, b):
            if os.path.basename(b) == name and fails["n"] > 0:
                fails["n"] -= 1
                raise PermissionError(13, "Access is denied")
            return real_rename(a, b)
        root2 = os.path.join(t, "root-av")
        os.makedirs(root2)
        copies.clear(), sleeps.clear()
        pd._rename = flaky
        ok_retry = pd._complete(os.path.join(root2, name)) is False and \
            pd.engine_copy(root2, eng) and pd._complete(os.path.join(root2, name)) and len(sleeps) == 3

        def refused(a, b):
            raise PermissionError(13, "Access is denied")
        root2b = os.path.join(t, "root-av-held")
        os.makedirs(root2b)
        copies.clear(), sleeps.clear()
        pd._rename = refused
        err = None
        try:
            pd.engine_copy(root2b, eng)
        except pd.CopyBusyError as e:
            err = e
        held = [d for d in tmp_dirs(root2b) if pd._complete(os.path.join(root2b, d))]
        msg = pb.engine_copy_problem(root2b, err) if err else ""
        tries, waited = len(sleeps) + 1, round(sum(sleeps), 1)
        pd._rename = real_rename
        copies.clear()
        reused = pd.engine_copy(root2b, eng)
        check("w", "antivirus holding the copy: rename retried ~5 s, own plain message, finished copy reused next time",
              ok_retry and err is not None and tries == 10 and 4 <= waited <= 7 and len(held) == 1
              and "antivirus" in msg and "150 MB" not in msg and os.path.isdir(reused) and not copies
              and not tmp_dirs(root2b),
              f"3 refusals then ok={bool(ok_retry)}; always refused: {type(err).__name__} after {tries} tries "
              f"{waited}s, kept={held}; reuse copied again={bool(copies)}; message={msg[-150:]!r}")

        # 3: a copy that fails on every file: count and first error only
        errs = [(f"C:\\eng\\f{i}.dat", f"C:\\copy\\f{i}.dat", "[Errno 13] Permission denied") for i in range(971)]

        def failing(src, dst):
            os.makedirs(dst)
            raise shutil.Error(errs)
        pd._copytree = failing
        root3 = os.path.join(t, "root-fail")
        os.makedirs(root3)
        err3 = None
        try:
            pd.engine_copy(root3, eng)
        except pd.CopyError as e:
            err3 = e
        msg3 = pb.engine_copy_problem(root3, err3) if err3 else ""
        errs[:] = [(s, d, "[Errno 28] No space left on device") for s, d, _ in errs]
        try:
            pd.engine_copy(root3, eng)
        except pd.CopyError as e:
            msg_full = pb.engine_copy_problem(root3, e)
        check("x", "failed engine copy: count + first error only; disk-full case asks for 150 MB",
              "f0.dat" in msg3 and "971 files" in msg3 and "f1.dat" not in msg3 and len(msg3) < 700
              and "150 MB" not in msg3 and "150 MB" in msg_full and not tmp_dirs(root3),
              f"{len(msg3)} chars: {msg3[-160:]!r}")
    finally:
        pd._rename, pd._copytree, pd._sleep = real_rename, real_copytree, time.sleep

    # 8: two bridges preparing at once (separate processes): one copy, both use it
    root8 = os.path.join(t, "root-two")
    os.makedirs(root8)
    log = os.path.join(t, "copies.log")
    driver = (
        "import json, os, sys, time\n"
        "sys.dont_write_bytecode = True\n"
        f"sys.path.insert(0, {os.path.join(ENGINE, 'bridge')!r})\n"
        "import private_dir as pd\n"
        "real = pd._copytree\n"
        "def slow(src, dst):\n"
        f"    open({log!r}, 'a').write(f'copy {{os.getpid()}}\\n')\n"
        "    time.sleep(1.5)\n"
        "    return real(src, dst)\n"
        "pd._copytree = slow\n"
        "seen = []\n"
        f"path = pd.engine_copy({root8!r}, {eng!r}, on_copy=lambda: seen.append(1))\n"
        "print(json.dumps({'path': path, 'prepared': len(seen)}))\n")
    procs = []
    for _ in range(2):
        procs.append(subprocess.Popen([sys.executable, "-I", "-c", driver], stdout=subprocess.PIPE,
                                      stderr=subprocess.PIPE))
        time.sleep(0.4)
    outs = []
    for p in procs:
        out, errout = p.communicate(timeout=120)
        try:
            outs.append(json.loads(out.decode().strip().splitlines()[-1]))
        except (ValueError, IndexError):
            outs.append({"error": errout.decode()[-300:]})
    made = open(log).read().count("copy") if os.path.exists(log) else 0
    check("ac", "two bridges preparing at once: the second waits and uses the first's copy (one copy)",
          made == 1 and all(o.get("prepared") == 1 for o in outs) and outs[0].get("path") == outs[1].get("path")
          and os.path.isfile(os.path.join(outs[0].get("path") or "", "a.txt")) and not tmp_dirs(root8),
          f"copies made={made}; results={outs}")


def root_checks(check, pd, pb, t):
    """The private folder: one per process, reused when fallback.json can't be written; and the
    shared parent's own permissions (items 4 and 5 of round 3). Uses a stand-in for ProgramData."""
    user_sid, owner_sid = pd.current_sids()
    stem = "ptxprint-pt10-" + hashlib.sha256(user_sid.encode("ascii")).hexdigest()[:12]
    base = os.path.join(t, "pdata")
    os.makedirs(base)
    blocker = os.path.join(t, "not-a-folder")
    open(blocker, "w").close()
    saved = (os.environ.get("PROGRAMDATA"), pd._record_path, pd.check_parent, pd._ROOT)
    try:
        os.environ["PROGRAMDATA"] = base
        pd._record_path = lambda: os.path.join(blocker, "fallback.json")     # can't be written
        pd.check_parent = lambda path, sec=None: None      # the stand-in is a user folder
        os.mkdir(os.path.join(base, stem))                 # someone else got this user's name first
        pd._ROOT = None
        r1 = pd.private_root(lambda p: True)
        same_process = pd.private_root(lambda p: True)
        later = []
        for _ in range(2):          # new bridge processes
            pd._ROOT = None
            later.append(pd.private_root(lambda p: True))
        own = sorted(d for d in os.listdir(base) if d.startswith(stem + "-"))
        old = os.path.join(base, f"{stem}-deadbeef")
        os.mkdir(old, 0o700)
        os.utime(old, (time.time() - 7200, time.time() - 7200))
        pd._ROOT = None
        r4 = pd.private_root(lambda p: True)
        check("y", "private folder: one per process; with fallback.json unwritable the same random folder is reused, "
                   "an old spare of this user's removed",
              r1 == same_process == later[0] == later[1] == r4 and len(own) == 1 and r1 != os.path.join(base, stem)
              and not os.path.exists(old) and pd.check_private(r1) is None,
              f"used {os.path.basename(r1)} x5; random folders after 3 runs={len(own)}; old spare removed="
              f"{not os.path.exists(old)}")

        # 5: the shared parent must let only Windows itself and administrators delete or take over folders
        pd.check_parent = saved[2]
        pd._ROOT = None
        refused = ""
        try:
            pd.private_root(lambda p: True)       # the stand-in: this user may delete anything in it
        except pd.PrivateDirError as e:
            refused = str(pb.BridgeError(str(e)))
        users, creator, system, admins = "S-1-5-32-545", pd.CREATOR_OWNER_SID, pd.SYSTEM_SID, pd.ADMINISTRATORS_SID
        base_sec = {"owner": system, "null_dacl": False, "protected": True,
                    "aces": [(0, 3, system, 0x1F01FF), (0, 3, admins, 0x1F01FF), (0, 0x0B, creator, 0x1F01FF),
                             (0, 3, users, 0x1200A9), (0, 2, users, 0x116)]}
        variants = {
            "default ProgramData": (base_sec, True),
            "Users may delete others' folders": (dict(base_sec, aces=base_sec["aces"] + [(0, 2, users, 0x40)]), False),
            "Users may change its permissions": (dict(base_sec, aces=base_sec["aces"] + [(0, 0, users, 0x40000)]), False),
            "inherit-only delete for Users (not on ProgramData itself)":
                (dict(base_sec, aces=base_sec["aces"] + [(0, 0x0B, users, 0x40)]), True),
            "CREATOR OWNER full control on ProgramData itself": (dict(base_sec, aces=base_sec["aces"] + [(0, 0, creator, 0x1F01FF)]), True),
            "owned by an ordinary user": (dict(base_sec, owner=user_sid), False),
            "no DACL": (dict(base_sec, null_dacl=True, aces=[]), False),
        }
        wrong = [k for k, (sec, ok) in variants.items() if (pd.check_parent("x", sec) is None) != ok]
        real = pd.check_parent(PROGRAMDATA)
        check("z", "ProgramData's own permissions are checked (delete-child, WRITE_DAC, WRITE_OWNER, owner); "
                   "unsafe parent refused in plain English",
              real is None and not wrong and "not safe for a private folder" in refused
              and ("ordinary account" in refused or "other users" in refused),
              f"real ProgramData ok={real is None}; wrong verdicts={wrong}; stand-in refused: {refused[-140:]!r}")
    finally:
        if saved[0] is None:
            os.environ.pop("PROGRAMDATA", None)
        else:
            os.environ["PROGRAMDATA"] = saved[0]
        pd._record_path, pd.check_parent, pd._ROOT = saved[1], saved[2], None


def open_pdf_checks(check, pb):
    """openPdf: no PDF viewer set up; and a path whose real target is not a .pdf (items 6, 7)."""
    run = os.path.join(WORK, "run-20000102-000000-abcd")
    os.makedirs(os.path.join(run, "sub"), exist_ok=True)
    pdf = os.path.join(run, "x.pdf")
    with open(pdf, "wb") as f:
        f.write(b"%PDF-1.4\n%%EOF\n")
    real = pb.STARTFILE
    calls = []

    def no_viewer(path, op=None):
        calls.append(op)
        raise OSError(22, "No application is associated with the specified file for this operation", path, 1155)

    def open_with_only(path, op=None):
        calls.append(op)
        if op is None:
            raise OSError(22, "No application is associated", path, 1155)
    try:
        pb.STARTFILE = no_viewer
        msg = ""
        try:
            pb.cmd_open_pdf({"pdfPath": pdf, "workDir": WORK})
        except pb.BridgeError as e:
            msg = str(e)
        first = list(calls)
        calls.clear()
        pb.STARTFILE = open_with_only
        res = pb.cmd_open_pdf({"pdfPath": pdf, "workDir": WORK})
        check("aa", "openPdf with no PDF viewer: tries Windows' Open with, then says so in plain English",
              first == [None, "openas"] and "No program is set up to open PDF files" in msg and pdf in msg
              and res == {} and calls == [None, "openas"],
              f"calls={first}; message={msg!r}; with Open with only: {calls}")

        # 7: names that end in .pdf but whose real file is something else
        calls.clear()
        link = os.path.join(run, "link.pdf")
        if not os.path.lexists(link):
            import _winapi
            _winapi.CreateJunction(os.path.join(run, "sub"), link)
        other = os.path.join(run, "report.pdfx")
        open(other, "w").close()
        import ctypes
        buf = ctypes.create_unicode_buffer(600)
        short = buf.value if ctypes.windll.kernel32.GetShortPathNameW(other, buf, 600) else other
        tried = [link] + ([short] if short.lower().endswith(".pdf") else [])
        errs = []
        for p in tried:
            try:
                pb.cmd_open_pdf({"pdfPath": p, "workDir": WORK})
                errs.append("OPENED")
            except pb.BridgeError as e:
                errs.append(str(e))
        check("ab", "openPdf checks .pdf on the real path (a junction, and an 8.3 short name of report.pdfx)",
              all(e == "That is not a PDF." for e in errs) and not calls,
              f"tried {[os.path.basename(p) for p in tried]}: {errs}"
              + ("" if len(tried) > 1 else " (8.3 short names are off on this drive)"))
        os.rmdir(link)      # the junction only
    finally:
        pb.STARTFILE = real


def project_copy(src, dest, books, settings_edit=None, ldml_edit=None):
    """A temporary copy of a project's root files and some books (the real project is only read)."""
    os.makedirs(dest)
    parent = os.path.dirname(src)
    for fn in ("usfm.sty",):
        if os.path.isfile(os.path.join(parent, fn)) and not os.path.exists(os.path.join(os.path.dirname(dest), fn)):
            shutil.copy2(os.path.join(parent, fn), os.path.dirname(dest))
    for fn in os.listdir(src):
        p = os.path.join(src, fn)
        low = fn.lower()
        if os.path.isfile(p) and (low in ("settings.xml", "booknames.xml") or low.endswith((".ldml", ".vrs", ".sty"))
                                  or any(b.lower() in low and low.endswith(".sfm") for b in books)):
            shutil.copy2(p, dest)
    if settings_edit:
        sp = os.path.join(dest, "Settings.xml")
        with open(sp, encoding="utf-8") as f:
            text = f.read()
        with open(sp, "w", encoding="utf-8") as f:
            f.write(settings_edit(text))
    if ldml_edit:
        for fn in os.listdir(dest):
            if fn.lower().endswith(".ldml"):
                lp = os.path.join(dest, fn)
                with open(lp, encoding="utf-8") as f:
                    text = f.read()
                with open(lp, "w", encoding="utf-8") as f:
                    f.write(ldml_edit(text))
    return dest


def default_font(text, font):
    """Settings.xml with its DefaultFont set to `font` (None: empty), whichever form it has."""
    el = f"<DefaultFont>{font}</DefaultFont>" if font else "<DefaultFont />"
    new, n = re.subn(r"<DefaultFont\s*/>|<DefaultFont>[^<]*</DefaultFont>", el, text)
    return new if n else text.replace("</ScriptureText>", el + "</ScriptureText>", 1)


def no_ldml_fonts(text, *fonts):
    """An LDML with its sil:font elements replaced by `fonts` (raw XML)."""
    text = re.sub(r"<sil:font\b[^>]*/>", "", text)
    return text.replace("<sil:external-resources>", "<sil:external-resources>" + "".join(fonts), 1)


def font_checks(check):
    """A project with no font, and which fonts have a project's letters (items 9, 10)."""
    root = os.path.join(WORK, "projects-round3")
    no_font = project_copy(FIXTURE, os.path.join(root, "NoFont"), ["RUT"],
                           lambda s: default_font(s, None), no_ldml_fonts)
    lc = bridge({"command": "listConfigs", "projectDir": no_font})
    d = next((c for c in lc.get("configs", []) if c["name"] == "Default"), {})
    t1 = bridge({"command": "typeset", "projectDir": no_font, "books": ["RUT"]})
    t2 = bridge({"command": "typeset", "projectDir": no_font, "books": ["RUT"], "overrides": {"fontFamily": "Nirmala UI"}})
    check("ad", "no saved settings, empty DefaultFont, no LDML font: listConfigs noFont; typeset says so plainly; "
          "a chosen font works",
          d.get("noFont") is True and t1.get("ok") is False and t1.get("error", "").startswith(
              "This project has no font set for PTXprint") and t2.get("ok") is True,
          f"noFont={d.get('noFont')}; typeset error={t1.get('error')!r}; with Nirmala UI ok={t2.get('ok')}")
    with_font = project_copy(FIXTURE, os.path.join(root, "ProjectFont"), ["RUT"],
                             lambda s: default_font(s, "Nirmala UI"), no_ldml_fonts)
    lc2 = bridge({"command": "listConfigs", "projectDir": with_font})
    d2 = next((c for c in lc2.get("configs", []) if c["name"] == "Default"), {})
    t3 = bridge({"command": "typeset", "projectDir": with_font, "books": ["RUT"]})
    w3 = " | ".join(w["message"] for w in t3.get("warnings", []))
    check("ae", "no saved settings, no LDML font, Settings.xml DefaultFont: that font is used (as PTXprint's "
          "window does when a configuration has no font)",
          d2.get("noFont") is False and t3.get("ok") is True and "project's font in Paratext (Nirmala UI)" in w3
          and "fontFamily" not in t3.get("overridesApplied", {}),
          f"noFont={d2.get('noFont')} ok={t3.get('ok')} warnings={w3!r}"
          + ("" if t3.get("ok") else f" error={t3.get('error')}"))

    # PTXprint's precedence: the LDML's sil:font (last type="default", else last with no type) over
    # Settings.xml's DefaultFont
    ldml_font = project_copy(FIXTURE, os.path.join(root, "LdmlFont"), ["RUT"],
                             lambda s: default_font(s, "Arial"),
                             lambda s: no_ldml_fonts(s, '<sil:font name="Nirmala UI" type="default" />',
                                                     '<sil:font name="Arial" />'))
    lc4 = bridge({"command": "listConfigs", "projectDir": ldml_font})
    d4 = next((c for c in lc4.get("configs", []) if c["name"] == "Default"), {})
    t4 = bridge({"command": "typeset", "projectDir": ldml_font, "books": ["RUT"]})
    w4 = " | ".join(w["message"] for w in t4.get("warnings", []))
    check("ai", "LDML sil:font wins over Settings.xml DefaultFont (type=\"default\" over untyped), as PTXprint reads it",
          d4.get("fonts") == ["Nirmala UI"] and d4.get("settings", {}).get("fontFamily") == "Nirmala UI"
          and d4.get("noFont") is False and t4.get("ok") is True
          and "(Nirmala UI)" in w4,
          f"Default fonts={d4.get('fonts')} ok={t4.get('ok')} warnings={w4!r}"
          + ("" if t4.get("ok") else f" error={t4.get('error')}"))

    locked = project_copy(FIXTURE, os.path.join(root, "LockedFont"), ["RUT"],
                          lambda s: default_font(s, None), no_ldml_fonts)
    # A saved configuration with no font of its own, and the font locked in ptxprint_project.cfg
    cfgdir = os.path.join(locked, "shared", "ptxprint", "Locked")
    os.makedirs(cfgdir)
    with open(os.path.join(FIXTURE, "shared", "ptxprint", "Default", "ptxprint.cfg"), encoding="utf-8") as f:
        cfg = re.sub(r"^font(regular|bold|italic|bolditalic)\s*=.*\n", "", f.read(), flags=re.M)
    with open(os.path.join(cfgdir, "ptxprint.cfg"), "w", encoding="utf-8") as f:
        f.write(cfg)
    with open(os.path.join(locked, "shared", "ptxprint", "ptxprint_project.cfg"), "w", encoding="utf-8") as f:
        f.write("[document]\nfontregular = Nirmala UI||false|false|\n")
    lc5 = bridge({"command": "listConfigs", "projectDir": locked})
    d5 = next((c for c in lc5.get("configs", []) if c["name"] == "Locked"), {})
    t5 = bridge({"command": "typeset", "projectDir": locked, "books": ["RUT"], "config": "Locked"})
    check("aj", "a font locked in ptxprint_project.cfg counts as a saved configuration's font (not noFont; typesets)",
          d5.get("noFont") is False and d5.get("fonts", [None])[0] == "Nirmala UI"
          and d5.get("settings", {}).get("fontFamily") == "Nirmala UI" and t5.get("ok") is True,
          f"noFont={d5.get('noFont')} fonts={d5.get('fonts')} ok={t5.get('ok')}"
          + ("" if t5.get("ok") else f" error={t5.get('error')}"))

    luk = project_copy(FIXTURE, os.path.join(root, "Luke"), ["LUK"])
    fc = bridge({"command": "fontCoverage", "projectDir": luk, "books": ["LUK"]})
    cache = os.path.join(WORK, "_state", "coverage")
    fc2 = bridge({"command": "fontCoverage", "projectDir": luk, "books": ["LUK"]})
    lucida = fc.get("missing", {}).get("Lucida Sans Unicode", {})
    check("af", "fontCoverage on LUK: Lucida Sans Unicode lacks letters, Charis SIL has them all; cached",
          fc.get("ok") and lucida.get("count", 0) > 0 and "Charis SIL" in fc.get("covering", [])
          and "Lucida Sans Unicode" not in fc.get("covering", []) and fc.get("suggested")
          and os.path.isdir(cache) and len(os.listdir(cache)) >= 1 and fc2.get("covering") == fc.get("covering"),
          f"{fc.get('characters')} characters; covering={fc.get('covering')} suggested={fc.get('suggested')}; "
          f"Lucida missing {lucida.get('count')} e.g. {lucida.get('sample')!r}; {fc['_secs']}s then {fc2['_secs']}s"
          + ("" if fc.get("ok") else f" error={fc.get('error')}"))


def tiny_project(dest, usfm, ldml=None, iso="xyz:::", default_font=None):
    """A made-up project with one book (RUT) and, optionally, an LDML file."""
    os.makedirs(dest)
    df = f"<DefaultFont>{default_font}</DefaultFont>" if default_font else "<DefaultFont />"
    with open(os.path.join(dest, "Settings.xml"), "w", encoding="utf-8") as f:
        f.write(f'<ScriptureText><Name>Tiny</Name><LanguageIsoCode>{iso}</LanguageIsoCode>{df}'
                f'<Naming PrePart="" PostPart="Tiny.SFM" BookNameForm="41MAT" /></ScriptureText>')
    with open(os.path.join(dest, "08RUTTiny.SFM"), "w", encoding="utf-8") as f:
        f.write(usfm)
    if ldml is not None:
        name = re.sub(r"-(?=-|$)", "", iso.replace(":", "-")) + ".ldml"
        with open(os.path.join(dest, name), "w", encoding="utf-8") as f:
            f.write(ldml)
    return dest


LDML_CALLERS = """<?xml version="1.0" encoding="utf-8"?>
<ldml xmlns:sil="urn://www.sil.org/ldml/0.1"><identity><language type="xyz"/></identity>
<characters><special>
<sil:exemplarCharacters type="footnotes">[\u2736 \u2605]</sil:exemplarCharacters>
<sil:exemplarCharacters type="crossrefs">[\u2020]</sil:exemplarCharacters>
</special></characters>{fonts}</ldml>"""


def coverage_checks(check, pb):
    """Which characters a font must have (review items 1 and 2 of round 3)."""
    root = os.path.join(WORK, "projects-round4")
    shutil.rmtree(root, ignore_errors=True)
    state = {"root": os.path.join(root, "_state")}
    usfm = ("\\id RUT\n\\c 1\n\\p\n\\v 1 ab\\f + \\fr 1:1 \\ft cd\\f* ef\\x - \\xo 1:1 \\xt gh\\x*"
            " \\f \u00a4 \\ft ij\\f* \ue000\u200dk~l\n")
    tiny = tiny_project(os.path.join(root, "Callers"), usfm, LDML_CALLERS.format(fonts=""))
    chars = pb.text_characters(tiny, ["RUT"], state)
    want, unwanted = "\u2736\u00a4\ue000abcdefghijkl", "+-\u2605\u2020\u200d~ "
    check("ag", "characters to cover: the first LDML footnote caller for one automatic caller, no raw +/- caller, "
          "literal callers and private-use kept, format characters dropped",
          all(c in chars for c in want) and not any(c in chars for c in unwanted),
          f"chars={chars!r}")

    # The cache keeps only the newest character lists
    cov = os.path.join(state["root"], "coverage")
    old = time.time() - 3600
    for i in range(pb.COVERAGE_KEEP + 5):
        fp = os.path.join(cov, f"old{i:02d}.json")
        with open(fp, "w", encoding="utf-8") as f:
            f.write('{"chars": ""}')
        os.utime(fp, (old + i, old + i))
    tiny2 = tiny_project(os.path.join(root, "Prune"), "\\id RUT\n\\v 1 xyz\n")
    pb.text_characters(tiny2, ["RUT"], state)
    kept = sorted(os.listdir(cov))
    check("al", f"coverage cache pruned to the newest {pb.COVERAGE_KEEP}",
          len(kept) == pb.COVERAGE_KEEP and "old00.json" not in kept and "old24.json" in kept
          and sum(not n.startswith("old") for n in kept) == 2,
          f"{len(kept)} files kept; oldest kept {kept[0]}")

    # RUT has one footnote with an automatic caller; the LDML's first footnote caller is a star
    callers = project_copy(FIXTURE, os.path.join(root, "LdmlCallers"), ["RUT"], None,
                           lambda s: s.replace('exemplarCharacters type="footnotes">[]',
                                               'exemplarCharacters type="footnotes">[\u2736]', 1))
    fc = bridge({"command": "fontCoverage", "projectDir": callers, "books": ["RUT"]})
    charis = fc.get("missing", {}).get("Charis SIL", {})
    check("ah", "fontCoverage RUT: Charis SIL has the text's letters but lacks the LDML footnote caller \u2736 "
                "(XeTeX reports it missing)",
          fc.get("ok") and "Charis SIL" not in fc.get("covering", []) and "\u2736" in charis.get("sample", ""),
          f"covering={fc.get('covering')}; Charis SIL missing {charis.get('count')} e.g. {charis.get('sample')!r}"
          + ("" if fc.get("ok") else f" error={fc.get('error')}"))


def font_conf_checks(check, pb):
    """Bridges listing fonts at once never share or rewrite a fontconfig file (review item 4)."""
    root = os.path.join(WORK, "projects-round4", "conf")
    shutil.rmtree(root, ignore_errors=True)
    state = pb.state_dirs(os.path.join(root, "work"))
    plain = tiny_project(os.path.join(root, "Plain"), "\\id RUT\n")
    with_fonts = tiny_project(os.path.join(root, "WithFonts"), "\\id RUT\n")
    os.makedirs(os.path.join(with_fonts, "shared", "fonts"))
    a = pb.font_list_conf(state, plain)
    t_a = os.stat(a).st_mtime_ns
    time.sleep(0.05)
    a2 = pb.font_list_conf(state, plain)
    b = pb.font_list_conf(state, with_fonts)
    with open(a, encoding="utf-8") as f:
        a_text = f.read()
    with open(b, encoding="utf-8") as f:
        b_text = f.read()
    left = [n for n in os.listdir(state["fontconfig"]) if n.endswith(".tmp")]
    # The real thing: several bridges list fonts at the same time, for projects with different folders
    procs = [subprocess.Popen([PY, "-I", "-X", "utf8", os.path.join(ENGINE, "bridge", "ptx_bridge.py"), "listFonts"],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                              env=clean_env(), cwd=REPO)
             for _ in range(6)]
    for i, pr in enumerate(procs):
        pr.stdin.write(json.dumps({"command": "listFonts", "workDir": os.path.join(root, "work"),
                                   "projectDir": with_fonts if i % 2 else plain}).encode("utf-8"))
        pr.stdin.close()
    results = []
    for pr in procs:
        out = pr.stdout.read().decode("utf-8")
        pr.wait(timeout=600)
        lines = [json.loads(l) for l in out.splitlines() if l.strip()]
        results.append(lines[-1] if lines else {})
    counts = sorted({len(r.get("fonts", [])) for r in results})
    check("ak", "fontconfig file per set of font folders: same folders -> same file, not rewritten; other folders "
          "-> another file; 6 bridges listing at once all succeed",
          a == a2 and os.stat(a).st_mtime_ns == t_a and a != b and "shared/fonts" not in a_text
          and "shared/fonts" in b_text and not left and all(r.get("ok") for r in results) and counts[0] > 100,
          f"{os.path.basename(a)} / {os.path.basename(b)}; tmp left {left}; concurrent ok="
          f"{[r.get('ok') for r in results]} font counts {counts}")


def file_states(root):
    """{relative path: (size, mtime_ns, sha256)} of every file under root."""
    res = {}
    for d, _, files in os.walk(root):
        for f in files:
            p = os.path.join(d, f)
            st = os.stat(p)
            with open(p, "rb") as inf:
                res[os.path.relpath(p, root).replace("\\", "/")] = (st.st_size, st.st_mtime_ns,
                                                                    hashlib.sha256(inf.read()).hexdigest())
    return res


def changed_files(before, after):
    return sorted(k for k in set(before) | set(after) if before.get(k) != after.get(k))


def read_ini(path):
    import configparser
    cp = configparser.ConfigParser(interpolation=None, strict=False)
    cp.optionxform = str
    cp.read(path, encoding="utf-8-sig")
    return cp


def frame_checks(check, pb):
    """The Frame round: any PTXprint setting on the copy (generic settings), Save into the project's
    PTXprint configuration (ONLY ever on scratch copies of projects), Print…"""
    t = os.path.join(WORK, "frame")
    shutil.rmtree(t, ignore_errors=True)
    projects = os.path.join(t, "projects")
    copy = scratch_copy(os.path.join(projects, PROJECT))

    # listConfigs: every setting of a saved configuration, and the locked ones
    lc = bridge({"command": "listConfigs", "projectDir": copy})
    cfgs = {c["name"]: c for c in lc.get("configs", [])}
    d = cfgs.get("Default", {})
    check("am", "listConfigs gives each saved configuration's values (as ptxprint.cfg stores them) and locked keys",
          lc.get("ok") and isinstance(d.get("values"), dict) and "paper/pagesize" in d.get("values", {})
          and all(isinstance(c.get("locked"), list) for c in cfgs.values()),
          f"Default: {len(d.get('values', {}))} values, pagesize={d.get('values', {}).get('paper/pagesize')!r}, "
          f"locked={d.get('locked')}")

    # Any setting on the copy only: A4 (PTXprint saves the size in three keys), one column, no verse numbers
    settings = {"paper/pagesize": "210mm, 297mm (A4)", "paper/columns": "False", "document/ifshowversenums": "False"}
    before = file_states(copy)
    r = bridge({"command": "typeset", "projectDir": copy, "books": ["RUT"], "config": "Default", "returnPdf": True,
                "settings": settings, "overrides": {"fontFamily": "Nirmala UI"}})
    data = base64.b64decode(r.get("pdfBase64", "")) if r.get("pdfBase64") else b""
    applied = (r.get("overridesApplied") or {}).get("settings", {})
    run_cfg = read_ini(os.path.join(r.get("workDir", ""), "projects", PROJECT, "shared", "ptxprint", "Default",
                                    "ptxprint.cfg")) if r.get("workDir") else None
    check("an", "typeset with any PTXprint settings: applied to the copy only (A4 page, all three size keys)",
          r.get("ok") and pdf_ok(data) and mediabox(data) == (595, 842)
          and all(applied.get(k) == "210mm, 297mm (A4)" for k in ("paper/pagesize", "paper/height", "paper/width"))
          and run_cfg is not None and run_cfg.get("document", "ifshowversenums", fallback="") == "False"
          and changed_files(before, file_states(copy)) == [],
          f"ok={r.get('ok')} box={mediabox(data) if data else None} applied={sorted(applied)} err={r.get('error')!r}")

    bad = [bridge({"command": "typeset", "projectDir": copy, "books": ["RUT"], "settings": s}) for s in (
        {"no/suchkey": "1"}, {"paper/fontfactor": "big"}, {"paper/columns": "True\n[evil]"},
        {"document/fontregular": "Arial"}, {"config/pwd": "x"}, {"config/texperthacks": "True"})]
    bad_save = bridge({"command": "saveConfig", "projectDir": copy, "config": "Default", "saveAs": "Default",
                       "settings": {"config/texperthacks": "True"}})
    check("ao", "settings that are unknown, malformed, not in the dialog (e.g. TeX expert hacks) or not changeable "
                "here are refused by typeset and Save in plain English, naming the setting by its label, not its key",
          all(b.get("ok") is False and b.get("error") and "Traceback" not in b.get("error", "")
              and not re.search(r"[a-z]+/[a-z]", b.get("error", "")) for b in bad + [bad_save])
          and "“" in bad[1].get("error", "") and "“" in bad[2].get("error", ""),
          "; ".join(repr(b.get("error")) for b in bad + [bad_save]))

    # Save: the only write to a project, and only into its PTXprint configuration (this is a scratch copy)
    default_dir = "shared/ptxprint/Default/"
    old_fontfactor = read_ini(os.path.join(copy, "shared", "ptxprint", "Default", "ptxprint.cfg")).get(
        "paper", "fontfactor", fallback=None)
    new_size = "12.5" if old_fontfactor != "12.5" else "13"
    before = file_states(copy)
    s1 = bridge({"command": "saveConfig", "projectDir": copy, "config": "Default", "saveAs": "Default",
                 "settings": {"paper/fontfactor": new_size}})
    after = file_states(copy)
    ch = changed_files(before, after)
    cp = read_ini(os.path.join(copy, "shared", "ptxprint", "Default", "ptxprint.cfg"))
    lc2 = bridge({"command": "listConfigs", "projectDir": copy})
    d2 = {c["name"]: c for c in lc2.get("configs", [])}.get("Default", {})
    r2 = bridge({"command": "typeset", "projectDir": copy, "books": ["RUT"], "config": "Default",
                 "overrides": {"fontFamily": "Nirmala UI"}})
    check("ap", "Save writes an existing configuration's ptxprint.cfg with PTXprint's own writer (and the files "
                "PTXprint makes when it opens a configuration without them); nothing outside it changes",
          s1.get("ok") and float(cp.get("paper", "fontfactor", fallback="0")) == float(new_size)
          and default_dir + "ptxprint.cfg" in ch and all(c.startswith(default_dir) for c in ch)
          and d2.get("values", {}).get("paper/fontfactor") == cp.get("paper", "fontfactor", fallback=None)
          and r2.get("ok") is True,
          f"ok={s1.get('ok')} msg={s1.get('message') or s1.get('error')!r} fontfactor {old_fontfactor}->"
          f"{cp.get('paper', 'fontfactor', fallback=None)} changed={ch}; typesets after: {r2.get('ok')} "
          f"{r2.get('error') or ''}")

    before = file_states(copy)
    s2 = bridge({"command": "saveConfig", "projectDir": copy, "config": "Default", "saveAs": "Frame Test!",
                 "settings": {"paper/columns": "False"}, "overrides": {"fontFamily": "Nirmala UI"}})
    after = file_states(copy)
    ch = changed_files(before, after)
    new_cfg = os.path.join(copy, "shared", "ptxprint", "FrameTest", "ptxprint.cfg")
    cp2 = read_ini(new_cfg) if os.path.isfile(new_cfg) else None
    outside = [c for c in ch if not c.startswith("shared/ptxprint/FrameTest/")]
    check("aq", "Save under a new name: PTXprint's name rules (FrameTest), a new configuration copied from the "
                "old one plus the changes; the old one and the rest of the project unchanged",
          s2.get("ok") and s2.get("config") == "FrameTest" and s2.get("created") is True and cp2 is not None
          and cp2.get("paper", "columns", fallback="") == "False"
          and cp2.get("document", "fontregular", fallback="").startswith("Nirmala UI|")
          and cp2.get("config", "name", fallback="") == "FrameTest"
          and not outside
          and not [c for c in ch if c.startswith(default_dir)],
          f"ok={s2.get('ok')} config={s2.get('config')} created={s2.get('created')} "
          f"msg={s2.get('message') or s2.get('error')!r} "
          f"files in FrameTest={len([c for c in ch if c.startswith('shared/ptxprint/FrameTest/')])} "
          f"outside it={outside}")

    before = file_states(copy)
    s3 = bridge({"command": "saveConfig", "projectDir": copy, "config": "FrameTest", "saveAs": "default",
                 "settings": {"paper/columns": "True"}})
    s4 = bridge({"command": "saveConfig", "projectDir": copy, "config": "NoSuch", "saveAs": "NoSuch",
                 "settings": {"paper/columns": "True"}})
    s5 = bridge({"command": "saveConfig", "projectDir": copy, "config": "Default", "saveAs": "!!!", "settings": {}})
    check("ar", "Save refuses an existing other name, a missing configuration and an empty name, plainly, "
                "writing nothing",
          s3.get("ok") is False and "already a configuration" in s3.get("error", "")
          and s4.get("ok") is False and s5.get("ok") is False
          and changed_files(before, file_states(copy)) == [],
          f"{s3.get('error')!r}; {s4.get('error')!r}; {s5.get('error')!r}")

    # A project with no saved PTXprint settings: Save makes its Default
    # A project with no saved PTXprint settings, beside a copy with the same GUID: Save makes its Default
    # and writes nothing else, in it or in the other project (PTXprint's scan would write ptxSettings.xml)
    bare = os.path.join(projects, "Bare")
    shutil.copytree(copy, bare, ignore=shutil.ignore_patterns("ptxprint"))
    before_bare, before_copy = file_states(bare), file_states(copy)
    s6 = bridge({"command": "saveConfig", "projectDir": bare, "config": "Default", "saveAs": "Default",
                 "settings": {"paper/pagesize": "210mm, 297mm (A4)"}})
    cfg6 = os.path.join(bare, "shared", "ptxprint", "Default", "ptxprint.cfg")
    cp6 = read_ini(cfg6) if os.path.isfile(cfg6) else None
    ch6 = changed_files(before_bare, file_states(bare))
    ch6b = changed_files(before_copy, file_states(copy))
    nones = [f"{sec}/{k}" for sec in cp6.sections() for k, v in cp6.items(sec) if v == "None"] if cp6 else []
    t6 = bridge({"command": "typeset", "projectDir": bare, "books": ["RUT"], "config": "Default"})
    check("as", "Save with no saved settings yet creates the Default configuration as PTXprint does (TeXpert "
                "settings at their defaults, none stored as None) and it typesets; nothing else changes, not even "
                "another project with the same GUID",
          s6.get("ok") and cp6 is not None and cp6.get("paper", "pagesize", fallback="") == "210mm, 297mm (A4)"
          and ch6 and all(c.startswith(default_dir) for c in ch6) and not ch6b and not nones and t6.get("ok"),
          f"ok={s6.get('ok')} msg={s6.get('message') or s6.get('error')!r} "
          f"pagesize={cp6.get('paper', 'pagesize', fallback=None) if cp6 else None}; changed={ch6}; other project={ch6b}; "
          f"None values={nones[:3]}; typesets={t6.get('ok')} {t6.get('error') or ''}")

    # An unsaved Default saved under a new name: only the new folder (PTXprint would also write Default)
    bare2 = os.path.join(projects, "Bare2")
    shutil.copytree(copy, bare2, ignore=shutil.ignore_patterns("ptxprint"))
    before = file_states(bare2)
    s7 = bridge({"command": "saveConfig", "projectDir": bare2, "config": "Default", "saveAs": "Draft2",
                 "settings": {"paper/columns": "False"}})
    ch7 = changed_files(before, file_states(bare2))
    check("au", "an unsaved Default saved under a new name writes only the new configuration's folder",
          s7.get("ok") and ch7 and all(c.startswith("shared/ptxprint/Draft2/") for c in ch7)
          and not os.path.isdir(os.path.join(bare2, "shared", "ptxprint", "Default")),
          f"ok={s7.get('ok')} {s7.get('error') or ''} changed={ch7}")

    # be: a project's first Save, under a new name (as e2e (b) makes E2EMissingFont, font override only,
    # and with a setting): no value saved as the text "None", and each typesets end to end. Headless,
    # the new name copies the Default PTXprint writes at start-up, whose TeXpert lists say "None".
    nones_e, typesets_e = {}, {}
    for name, req in (("Draft2", None),
                      ("E2EShape", {"overrides": {"fontFamily": "Charis SIL"}})):
        if req is not None:
            s = bridge(dict({"command": "saveConfig", "projectDir": bare2, "config": "Default", "saveAs": name}, **req))
            if not s.get("ok"):
                typesets_e[name] = f"save failed: {s.get('error')}"
                continue
        cfg_e = os.path.join(bare2, "shared", "ptxprint", name, "ptxprint.cfg")
        cpe = read_ini(cfg_e) if os.path.isfile(cfg_e) else None
        nones_e[name] = ([f"{sec}/{k}" for sec in cpe.sections() for k, v in cpe.items(sec) if v.strip() == "None"]
                         if cpe else ["no ptxprint.cfg"])
        te = bridge({"command": "typeset", "projectDir": bare2, "books": ["RUT"], "config": name})
        typesets_e[name] = (f"ok, {te.get('pages')} pages" if te.get("ok") and te.get("pages")
                            else f"FAILED {te.get('error') or ''}")
    check("be", "a first Save under a new name (with a setting; with only the font, as e2e makes its "
                "configuration) stores no value as \"None\" and typesets end to end",
          len(nones_e) == 2 and not any(nones_e.values())
          and all(v.startswith("ok") for v in typesets_e.values()),
          f"None values={ {k: v[:4] for k, v in nones_e.items()} }; typeset={typesets_e}")

    # A configuration locked with PTXprint's password: not changed here; saving under a new name works
    pw = os.path.join(copy, "shared", "ptxprint", "PW")
    shutil.copytree(os.path.join(copy, "shared", "ptxprint", "FrameTest"), pw)
    with open(os.path.join(pw, "ptxprint.cfg"), encoding="utf-8") as f:
        text = f.read()
    if re.search(r"(?m)^pwd\s*=", text):
        text = re.sub(r"(?m)^pwd\s*=.*$", "pwd = secret", text, count=1)
    else:
        text = re.sub(r"(?m)^\[config\]\s*$", "[config]\npwd = secret", text, count=1)
    text = re.sub(r"(?m)^name = FrameTest$", "name = PW", text)
    with open(os.path.join(pw, "ptxprint.cfg"), "w", encoding="utf-8") as f:
        f.write(text)
    sty = os.path.join(pw, "ptxprint.sty")
    if os.path.exists(sty):
        os.remove(sty)      # PTXprint makes one when it opens a configuration without it
    before = file_states(copy)
    s8 = bridge({"command": "saveConfig", "projectDir": copy, "config": "PW", "saveAs": "PW",
                 "settings": {"paper/columns": "True"}})
    ch8 = changed_files(before, file_states(copy))
    s9 = bridge({"command": "saveConfig", "projectDir": copy, "config": "PW", "saveAs": "PW2",
                 "settings": {"paper/columns": "True"}})
    cp9 = read_ini(os.path.join(copy, "shared", "ptxprint", "PW2", "ptxprint.cfg"))
    ch9 = changed_files(before, file_states(copy))
    lpw = bridge({"command": "listConfigs", "projectDir": copy})
    pw_values = {c["name"]: c for c in lpw.get("configs", [])}.get("PW", {}).get("values", {})
    check("av", "a password-locked configuration: Save in place refused plainly and nothing written (not even "
                "the styles PTXprint makes on opening it); Save under a new name works, without the password; "
                "listConfigs never gives the password",
          s8.get("ok") is False and "locked with a password" in s8.get("error", "") and not ch8
          and s9.get("ok") and not cp9.get("config", "pwd", fallback="")
          and cp9.get("paper", "columns", fallback="") == "True"
          and all(c.startswith("shared/ptxprint/PW2/") for c in ch9)
          and pw_values and "config/pwd" not in pw_values and "secret" not in json.dumps(lpw),
          f"{s8.get('error')!r}; changed after refusal={ch8}; new name ok={s9.get('ok')} {s9.get('error') or ''} "
          f"changed={[c for c in ch9 if not c.startswith('shared/ptxprint/PW2/')]}; listConfigs PW values "
          f"{len(pw_values)}, password given={'config/pwd' in pw_values or 'secret' in json.dumps(lpw)}")

    # PTXprint's window keeps the cover wizard's settings; so must Save here
    cw = os.path.join(copy, "shared", "ptxprint", "FrameTest", "ptxprint.cfg")
    with open(cw, "a", encoding="utf-8") as f:
        f.write("\n[coverwiz]\nspinewidth = 7\ntitle = Test cover\n")
    s10 = bridge({"command": "saveConfig", "projectDir": copy, "config": "FrameTest", "saveAs": "FrameTest",
                  "settings": {"paper/fontfactor": "10"}})
    cp10 = read_ini(cw)
    check("aw", "Save keeps the configuration's cover wizard settings ([coverwiz]) as PTXprint's window does",
          s10.get("ok") and cp10.get("coverwiz", "title", fallback="") == "Test cover"
          and cp10.get("paper", "fontfactor", fallback="") == "10",
          f"ok={s10.get('ok')} {s10.get('error') or ''} coverwiz={dict(cp10.items('coverwiz')) if cp10.has_section('coverwiz') else None}")

    # Print…: the PDF program prints it
    run = os.path.join(WORK, "run-20000103-000000-abcd")
    os.makedirs(run, exist_ok=True)
    pdf = os.path.join(run, "p.pdf")
    with open(pdf, "wb") as f:
        f.write(b"%PDF-1.4\n%%EOF\n")
    real, calls, refused = pb.STARTFILE, [], []
    msg = ""
    try:
        pb.STARTFILE = lambda path, op=None: calls.append(op)
        pb.cmd_open_pdf({"pdfPath": pdf, "workDir": WORK, "print": True})

        def refuse(path, op=None):
            refused.append(op)
            raise OSError(22, "No application is associated", path, 1155)
        pb.STARTFILE = refuse
        try:
            pb.cmd_open_pdf({"pdfPath": pdf, "workDir": WORK, "print": True})
        except pb.BridgeError as e:
            msg = str(e)
    finally:
        pb.STARTFILE = real
    check("at", "Print… opens the PDF in the PDF program (the user prints there, with its dialog), never Windows' "
                "'print' verb, which can print with no dialog; no PDF program says so plainly",
          calls == [None] and refused == [None, "openas"] and "No program is set up to open PDF files" in msg,
          f"calls={calls}; with no PDF program {refused}: {msg!r}")


def bridge_start(req):
    """Starts a bridge run without waiting for it (same environment as bridge())."""
    p = subprocess.Popen([PY, "-I", "-X", "utf8", os.path.join(ENGINE, "bridge", "ptx_bridge.py"), req["command"]],
                         stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=clean_env(),
                         cwd=REPO)
    p.stdin.write(json.dumps(dict(req, workDir=WORK)).encode("utf-8"))
    p.stdin.close()
    return p


def bridge_finish(p):
    out, err = p.communicate(timeout=600)
    lines = [json.loads(l) for l in out.decode("utf-8").splitlines() if l.strip()]
    res = lines[-1] if lines else {}
    res["_stderr"] = err.decode("utf-8", "replace")[-2000:]
    return res


def midsave_checks(check, pb):
    """Save while the user (or Send/Receive) changes the project: PTXprint saves on a private copy and
    only the configuration's changed files are copied into the project. ONLY on scratch copies."""
    t = os.path.join(WORK, "midsave")
    shutil.rmtree(t, ignore_errors=True)
    copy = scratch_copy(os.path.join(t, "projects", PROJECT))
    sfm = os.path.join(copy, BOOK_FILE)

    # ax: edits typed (and files made) in the project during the save all survive
    before = file_states(copy)
    p = bridge_start({"command": "saveConfig", "projectDir": copy, "config": "Default", "saveAs": "MidSave",
                      "settings": {"paper/columns": "False"}})
    t0 = time.time()
    edits = []
    while p.poll() is None and time.time() - t0 < 300:
        time.sleep(0.3)
        n = len(edits)
        with open(sfm, "ab") as f:
            f.write(f"\r\n\\rem mid-save edit {n}".encode("utf-8"))
        with open(os.path.join(copy, f"MidSave{n}.txt"), "w", encoding="utf-8") as f:
            f.write(f"made during the save {n}")
        edits.append(round(time.time() - t0, 1))
    r = bridge_finish(p)
    after = file_states(copy)
    ch = changed_files(before, after)
    outside = sorted(c for c in ch if not c.startswith("shared/ptxprint/MidSave/"))
    expected = sorted([BOOK_FILE] + [f"MidSave{n}.txt" for n in range(len(edits))])
    with open(sfm, "rb") as f:
        tail_text = f.read()[-4000:].decode("utf-8", "replace")
    kept = all(f"mid-save edit {n}" in tail_text for n in range(len(edits)))
    made = all(os.path.isfile(os.path.join(copy, f"MidSave{n}.txt")) for n in range(len(edits)))
    cfg = os.path.join(copy, "shared", "ptxprint", "MidSave", "ptxprint.cfg")
    cpm = read_ini(cfg) if os.path.isfile(cfg) else None
    check("ax", "Save while the book text is edited and files are made in the project: every edit and new file "
                "survives; only shared/ptxprint/<name>/ is written",
          r.get("ok") and len(edits) >= 3 and kept and made and outside == expected and cpm is not None
          and cpm.get("paper", "columns", fallback="") == "False",
          f"ok={r.get('ok')} {r.get('error') or ''} edits at {edits}s; SFM edits kept={kept} files kept={made}; "
          f"changed outside MidSave={[c for c in outside if c not in expected] or 'none'}; "
          f"lost={[c for c in expected if c not in outside] or 'none'}")

    # ay: a save killed half-way (Paratext closing) leaves the project untouched; the next save works
    # and tidies the killed one's private copy once it is stale
    before = file_states(copy)
    saves_before = {d for d in os.listdir(WORK) if d.startswith("save-")}
    p = bridge_start({"command": "saveConfig", "projectDir": copy, "config": "MidSave", "saveAs": "MidSave",
                      "settings": {"paper/columns": "True"}})
    t0 = time.time()
    while time.time() - t0 < 120 and not any(      # PTXprint is starting on the private copy
            os.path.isfile(os.path.join(WORK, d, "tmp", "changes.cfg"))
            for d in os.listdir(WORK) if d.startswith("save-") and d not in saves_before):
        time.sleep(0.05)
    time.sleep(0.3)
    p.kill()
    p.wait()
    time.sleep(1)
    ch_kill = changed_files(before, file_states(copy))
    left = sorted({d for d in os.listdir(WORK) if d.startswith("save-")} - saves_before)
    old = time.time() - 2 * 3600
    for d in left:      # as if two hours old
        os.utime(os.path.join(WORK, d), (old, old))
    r2 = bridge({"command": "saveConfig", "projectDir": copy, "config": "MidSave", "saveAs": "MidSave",
                 "settings": {"paper/columns": "True"}})
    still = [d for d in left if os.path.exists(os.path.join(WORK, d))]
    now_saves = [d for d in os.listdir(WORK) if d.startswith("save-")]
    cpk = read_ini(cfg) if os.path.isfile(cfg) else None
    check("ay", "a save killed half-way changes nothing in the project; the next save works and removes the "
                "stale private copy; no private copy is left after a save",
          not ch_kill and r2.get("ok") and not still and not now_saves and cpk is not None
          and cpk.get("paper", "columns", fallback="") == "True",
          f"changed by the killed save={ch_kill}; its private copy={left}; next save ok={r2.get('ok')} "
          f"{r2.get('error') or ''}; stale copies left={still}; copies now={now_saves}")

    # az: copying back, in process: per-file failures, junctions, case, the time limit
    az = os.path.join(t, "az")
    src = os.path.join(az, "src")
    os.makedirs(os.path.join(src, "PicLists"))
    for rel, text in (("ptxprint.cfg", "new cfg"), ("ptxprint.sty", "new sty"), ("PicLists/a.piclist", "new pic")):
        with open(os.path.join(src, *rel.split("/")), "w", encoding="utf-8") as f:
            f.write(text)
    files = ["ptxprint.cfg", "ptxprint.sty", "PicLists/a.piclist"]
    outside = os.path.join(az, "outside")
    os.makedirs(outside)

    def project(name, junction=None):
        cfgd = os.path.join(az, name, "shared", "ptxprint", "Cfg")
        if junction == "Cfg":
            os.makedirs(os.path.dirname(cfgd))
            import _winapi
            _winapi.CreateJunction(outside, cfgd)
            return os.path.join(az, name)
        os.makedirs(cfgd)
        for fn, text in (("ptxprint.cfg", "old cfg"), ("ptxprint.sty", "old sty")):
            with open(os.path.join(cfgd, fn), "w", encoding="utf-8") as f:
                f.write(text)
        if junction == "PicLists":
            import _winapi
            _winapi.CreateJunction(outside, os.path.join(cfgd, "PicLists"))
        return os.path.join(az, name)

    def read(p):
        with open(p, encoding="utf-8") as f:
            return f.read()

    def temps(root):
        return [n for _, _, ns in os.walk(root) for n in ns if ".ptxsave-" in n]

    def sha(text):
        return hashlib.sha256(text.encode("utf-8")).hexdigest()
    seen = {"ptxprint.cfg": sha("old cfg"), "ptxprint.sty": sha("old sty")}      # as PTXprint saw them

    def attempt(*args):
        try:
            pb.copy_back(*args)
            return "saved"
        except pb.BridgeError as e:
            return str(e)

    p1 = project("P1")
    c1 = os.path.join(p1, "shared", "ptxprint", "Cfg")
    stale = os.path.join(c1, "ptxprint.cfg.ptxsave-0123456789abcdef.tmp")
    with open(stale, "w") as f:
        f.write("left by a stopped save")
    old = time.time() - 3600
    os.utime(stale, (old, old))
    real_replace = pb.REPLACE

    def busy(name):
        def replace(a, b):
            if b.endswith(name):
                raise PermissionError(13, "in use")
            real_replace(a, b)
        return replace
    pb.REPLACE = busy("ptxprint.sty")
    try:
        failed = attempt(src, p1, "Cfg", files, {"PicLists"}, seen)
    finally:
        pb.REPLACE = real_replace
    # All or nothing: PicLists/a.piclist (swapped in before) is taken out again, with its new folder
    per_file = ("was not saved: ptxprint.sty could not be written" in failed
                and read(os.path.join(c1, "ptxprint.cfg")) == "old cfg"
                and read(os.path.join(c1, "ptxprint.sty")) == "old sty"
                and not os.path.exists(os.path.join(c1, "PicLists")) and not temps(p1))
    failed_ok = attempt(src, p1, "cfg", files, set(), seen)       # another case, the same folder
    ok_case = (failed_ok == "saved" and read(os.path.join(c1, "ptxprint.cfg")) == "new cfg"
               and read(os.path.join(c1, "PicLists", "a.piclist")) == "new pic"
               and os.listdir(os.path.join(p1, "shared", "ptxprint")) == ["Cfg"] and not temps(p1))
    refusals = []
    for name, junction in (("P2", "Cfg"), ("P3", "PicLists")):
        pj = project(name, junction)
        try:
            pb.copy_back(src, pj, "Cfg", files, {"PicLists"}, seen)
            refusals.append("written")
        except pb.BridgeError as e:
            refusals.append(str(e))
    p3cfg = os.path.join(az, "P3", "shared", "ptxprint", "Cfg")
    junctions = (os.listdir(outside) == [] and read(os.path.join(p3cfg, "ptxprint.cfg")) == "old cfg"
                 and all("link to somewhere else" in r for r in refusals) and not temps(os.path.join(az, "P3")))
    for name, sub in (("P2", ["Cfg"]), ("P3", ["Cfg", "PicLists"])):
        os.rmdir(os.path.join(az, name, "shared", "ptxprint", *sub))       # the junctions only

    # Stopped at the time limit: PTXprint wrote only in the private copy, so nothing reaches the project
    before = file_states(copy)
    real_run, timeout_msg = pb.run_save_child, ""

    def too_slow(cmd, cwd, env, data, limit):
        req = json.loads(data)
        with open(os.path.join(req["projectDir"], "shared", "ptxprint", req["config"], "ptxprint.cfg"), "w") as f:
            f.write("[half")
        raise subprocess.TimeoutExpired(cmd, limit)
    pb.run_save_child = too_slow
    try:
        pb.cmd_save_config({"projectDir": copy, "config": "MidSave", "saveAs": "MidTimeout", "workDir": WORK})
    except pb.BridgeError as e:
        timeout_msg = str(e)
    finally:
        pb.run_save_child = real_run
    timed_out = ("nothing was saved" in timeout_msg and not changed_files(before, file_states(copy))
                 and not [d for d in os.listdir(WORK) if d.startswith("save-")])
    check("az", "copying back: a file another program holds is reported and every file already swapped in is "
                "put back (all or nothing), temporary files never left; the folder matched case-insensitively; a "
                "junction (configuration folder or a subfolder) refused with nothing written; a save stopped at "
                "the time limit writes nothing to the project",
          per_file and ok_case and junctions and timed_out,
          f"failed={failed} per-file ok={per_file}; case ok={ok_case} ({failed_ok}); junction refusals={refusals} "
          f"ok={junctions}; time limit: {timeout_msg!r} ok={timed_out}")

    # ba: a NEW configuration whose ptxprint.cfg can't be swapped in leaves no folder behind (it would
    # block the name: PTXprint refuses to make a configuration whose folder exists)
    p4 = project("P4")
    pb.REPLACE = busy("ptxprint.cfg")
    try:
        new_failed = attempt(src, p4, "NewCfg", files, {"PicLists"}, {})
    finally:
        pb.REPLACE = real_replace
    shared4 = os.path.join(p4, "shared", "ptxprint")
    no_orphan = ("was not saved: ptxprint.cfg could not be written" in new_failed
                 and os.listdir(shared4) == ["Cfg"] and not temps(p4))
    check("ba", "a new configuration whose ptxprint.cfg can't be written leaves no folder (nothing of it) behind",
          no_orphan, f"{new_failed!r}; shared/ptxprint now {os.listdir(shared4)}; temps={temps(p4)}")

    # bd: ptxprint.cfg changed by another program in the middle of copying back (after the other files
    # were swapped in): it is kept, and the files already swapped in are put back as they were
    p5 = project("P5")
    c5 = os.path.join(p5, "shared", "ptxprint", "Cfg")

    def edit_cfg_meanwhile(a, b):
        real_replace(a, b)
        if b.endswith("a.piclist"):
            with open(os.path.join(c5, "ptxprint.cfg"), "w", encoding="utf-8") as f:
                f.write("theirs")
    pb.REPLACE = edit_cfg_meanwhile
    try:
        race = attempt(src, p5, "Cfg", files, {"PicLists"}, seen)
    finally:
        pb.REPLACE = real_replace
    rolled_back = ("changed by another program" in race and read(os.path.join(c5, "ptxprint.cfg")) == "theirs"
                   and read(os.path.join(c5, "ptxprint.sty")) == "old sty"
                   and not os.path.exists(os.path.join(c5, "PicLists")) and not temps(p5))
    check("bd", "a file changed by another program while copying back is kept, and the files already swapped in "
                "are put back (sty restored, new piclist and folder removed)",
          rolled_back, f"{race!r}; cfg={read(os.path.join(c5, 'ptxprint.cfg'))!r} "
                       f"sty={read(os.path.join(c5, 'ptxprint.sty'))!r} "
                       f"PicLists={os.path.exists(os.path.join(c5, 'PicLists'))} temps={temps(p5)}")
    save_race_checks(check, copy)


def save_race_checks(check, copy):
    """bb, bc, through the bridge, on a scratch copy of the test project with a saved MidSave configuration."""
    def temps(root):
        return [n for _, _, ns in os.walk(root) for n in ns if ".ptxsave-" in n]

    # bb: a configuration folder with no ptxprint.cfg (left by a save stopped while copying back) doesn't
    # block its name: Save as that name works, through the bridge, on the scratch copy
    orphan = os.path.join(copy, "shared", "ptxprint", "Orphan")
    os.makedirs(os.path.join(orphan, "PicLists"))
    for rel, text in (("ptxprint.sty", "left by a stopped save"), ("PicLists/x.piclist", "left")):
        with open(os.path.join(orphan, *rel.split("/")), "w", encoding="utf-8") as f:
            f.write(text)
    before = file_states(copy)
    lc0 = bridge({"command": "listConfigs", "projectDir": copy})
    r = bridge({"command": "saveConfig", "projectDir": copy, "config": "Default", "saveAs": "Orphan",
                "settings": {"paper/columns": "False"}})
    lc = bridge({"command": "listConfigs", "projectDir": copy})
    names0 = [c.get("name") for c in lc0.get("configs", [])]
    names = [c.get("name") for c in lc.get("configs", [])]
    ocfg = os.path.join(orphan, "ptxprint.cfg")
    outside = [c for c in changed_files(before, file_states(copy)) if not c.startswith("shared/ptxprint/Orphan/")]
    check("bb", "a configuration folder without ptxprint.cfg (a stopped save's leftovers) is not listed and "
                "does not block its name: Save as it works; nothing else written",
          r.get("ok") and "Orphan" not in names0 and "Orphan" in names and os.path.isfile(ocfg)
          and read_ini(ocfg).get("paper", "columns", fallback="") == "False" and not outside,
          f"ok={r.get('ok')} {r.get('error') or ''}; listed before={'Orphan' in names0} after={'Orphan' in names}; "
          f"cfg={os.path.isfile(ocfg)}; changed outside={outside or 'none'}")

    # bc: lost update: ptxprint.cfg changed in the project (PTXprint desktop, Send/Receive) while the save
    # runs is never overwritten; the save says so and writes nothing
    mcfg = os.path.join(copy, "shared", "ptxprint", "MidSave", "ptxprint.cfg")
    saves_before = {d for d in os.listdir(WORK) if d.startswith("save-")}
    p = bridge_start({"command": "saveConfig", "projectDir": copy, "config": "MidSave", "saveAs": "MidSave",
                      "settings": {"paper/columns": "False"}})
    t0 = time.time()
    while p.poll() is None and time.time() - t0 < 120 and not any(
            os.path.isfile(os.path.join(WORK, d, "tmp", "changes.cfg"))
            for d in os.listdir(WORK) if d.startswith("save-") and d not in saves_before):
        time.sleep(0.05)
    edited_while_running = p.poll() is None
    with open(mcfg, "a", encoding="utf-8") as f:
        f.write("\n[e2eedit]\nmarker = edited in PTXprint during the save\n")
    with open(mcfg, "rb") as f:
        theirs = f.read()
    r = bridge_finish(p)
    with open(mcfg, "rb") as f:
        kept_theirs = f.read() == theirs
    left = [d for d in os.listdir(WORK) if d.startswith("save-") and d not in saves_before]
    check("bc", "a configuration file changed in the project during the save is not overwritten: the save "
                "refuses in plain words and writes nothing",
          edited_while_running and not r.get("ok") and "changed by another program" in (r.get("error") or "")
          and kept_theirs and not temps(os.path.dirname(mcfg)) and not left,
          f"edited while running={edited_while_running}; ok={r.get('ok')} {r.get('error') or ''!r}; "
          f"their edit kept={kept_theirs}; temps={temps(os.path.dirname(mcfg))}; private copies left={left}")


def round3_checks(check):
    pd = private_dir_module()
    import ptx_bridge as pb
    t = os.path.join(WORK, "round3")
    shutil.rmtree(t, ignore_errors=True)
    os.makedirs(t)
    copy_checks(check, pd, pb, t)
    root_checks(check, pd, pb, t)
    open_pdf_checks(check, pb)
    font_checks(check)
    coverage_checks(check, pb)
    font_conf_checks(check, pb)
    frame_checks(check, pb)
    midsave_checks(check, pb)
    export_checks(check, pb)
    settings_checks(check)
    foundation_checks(check, pb)
    files_checks(check, pb)
    pictures_checks(check, pb)
    styles_checks(check)


def run_tex(res, config="Default"):
    """Every .tex file PTXprint wrote for a typeset (in its run folder), joined."""
    out = os.path.join(res.get("workDir") or "", "projects", PROJECT, "local", "ptxprint", config)
    texts = []
    for n in sorted(os.listdir(out)) if os.path.isdir(out) else []:
        if n.lower().endswith(".tex"):
            with open(os.path.join(out, n), encoding="utf-8", errors="replace") as f:
                texts.append(f.read())
    return "\n".join(texts)


def tex_def(tex, name):
    m = re.search(r"\\def\\" + name + r"\{([^}]*)\}", tex)
    return m.group(1) if m else None


# What texpert.py's own code saves in [texpert] for a configuration plus changes: its loadConfig
# (all, then the changes only) and saveConfig, on PTXprint's headless store (view.py ViewModel get/set)
TEXPERT_SAVE = r"""
import configparser
from types import SimpleNamespace
from ptxprint.texpert import TeXpert
from ptxprint.view import ViewModel
def read(p):
    cp = configparser.ConfigParser(interpolation=None)
    cp.read(p, encoding="utf-8")
    return cp
v = SimpleNamespace(dict={})
v.get = lambda wid, default=None, **kw: ViewModel.get(v, wid, default)
v.set = lambda wid, val, **kw: ViewModel.set(v, wid, val)
v._configset = lambda config, key, value, **kw: ViewModel._configset(v, config, key, value, **kw)
TeXpert.loadConfig(read(BEFORE), v)
TeXpert.loadConfig(read(CHANGES), v, defaults=False)
out = configparser.ConfigParser(interpolation=None)
TeXpert.saveConfig(out, v)
print(json.dumps(dict(out.items("texpert")) if out.has_section("texpert") else {}))
"""


def settings_checks(check):
    """the settings PTXprint's window shows that the first extractor missed (TeXpert, colours,
    text areas, complex scripts), on a scratch copy only."""
    t = os.path.join(WORK, "settings")
    shutil.rmtree(t, ignore_errors=True)
    copy = scratch_copy(os.path.join(t, "projects", PROJECT))
    cfg = os.path.join(copy, "shared", "ptxprint", "Default", "ptxprint.cfg")
    copyright = "Line one © 2026\nLine two: the second line"
    new = {"texpert/pagefullfactor": "0.7", "texpert/squashgrid": "False", "texpert/bookstartpage": "odd",
           "thumbtabs/ifthumbtabs": "True", "thumbtabs/background": "rgb(200,30,40)",
           "project/copyright": copyright, "document/nogrid": "True", "document/varlinespacing": "True",
           "paper/allowunbalanced": "True", "scripts/mymr/syllables": "True"}
    font = {"fontFamily": "Nirmala UI"}

    # ca: each changes the typeset run (the copy only)
    before = file_states(copy)
    base = bridge({"command": "typeset", "projectDir": copy, "books": ["RUT"], "config": "Default",
                   "settings": {"thumbtabs/ifthumbtabs": "True"}, "overrides": font})
    r = bridge({"command": "typeset", "projectDir": copy, "books": ["RUT"], "config": "Default", "returnPdf": True,
                "settings": new, "overrides": font})
    data = base64.b64decode(r.get("pdfBase64", "")) if r.get("pdfBase64") else b""
    tex0, tex1 = run_tex(base), run_tex(r)
    run_cfg = read_ini(os.path.join(r.get("workDir") or "", "projects", PROJECT, "shared", "ptxprint", "Default",
                                    "ptxprint.cfg")) if r.get("workDir") else None
    got = {"PageFullFactor": (tex_def(tex0, "PageFullFactor"), tex_def(tex1, "PageFullFactor")),
           "tabBoxCol": (tex_def(tex0, "tabBoxCol"), tex_def(tex1, "tabBoxCol"))}
    check("ca", "a TeXpert value, a colour and a multi-line copyright each change the typeset run (as PTXprint "
                "reads them from the configuration); the project copy is untouched",
          base.get("ok") and r.get("ok") and pdf_ok(data)
          and got["PageFullFactor"] == ("0.65", "0.7")
          and got["tabBoxCol"][0] and got["tabBoxCol"][1] and got["tabBoxCol"][0] != got["tabBoxCol"][1]
          and "Line one © 2026" in tex1 and "Line two: the second line" in tex1 and "Line one" not in tex0
          and run_cfg is not None and run_cfg.get("project", "copyright", fallback="") == copyright
          and run_cfg.get("texpert", "bookstartpage", fallback="") == "odd"
          and changed_files(before, file_states(copy)) == [],
          f"ok={base.get('ok')}/{r.get('ok')} {got} copyright in tex={'Line two' in tex1} "
          f"err={base.get('error') or r.get('error')!r}")

    # cb: Save writes them with PTXprint's own writer; [texpert] exactly as texpert.py saves it; listConfigs
    # gives them back as stored
    changes = os.path.join(t, "changes.cfg")
    import configparser
    cp = configparser.ConfigParser(interpolation=None)
    cp.optionxform = str
    for k, v in new.items():
        sec, opt = k.split("/", 1)
        cp.has_section(sec) or cp.add_section(sec)
        cp.set(sec, opt, v)
    with open(changes, "w", encoding="utf-8") as f:
        cp.write(f)
    expected = engine_json(f"BEFORE = {cfg!r}\nCHANGES = {changes!r}\n" + TEXPERT_SAVE)
    s = bridge({"command": "saveConfig", "projectDir": copy, "config": "Default", "saveAs": "Default",
                "settings": new})
    saved = read_ini(cfg)
    texpert = dict(saved.items("texpert")) if saved.has_section("texpert") else {}
    lc = bridge({"command": "listConfigs", "projectDir": copy})
    vals = {c["name"]: c for c in lc.get("configs", [])}.get("Default", {}).get("values", {})
    wanted = {"texpert/pagefullfactor": "0.7", "texpert/squashgrid": "false", "texpert/bookstartpage": "odd",
              "thumbtabs/background": "rgb(200,30,40)", "project/copyright": copyright,
              "document/nogrid": "True", "scripts/mymr/syllables": "True"}
    check("cb", "Save writes them with PTXprint's writer: [texpert] exactly as texpert.py saves the same values, "
                "the colour as rgb(r,g,b), the copyright's two lines; listConfigs reads each back as stored",
          s.get("ok") and texpert == expected and all(vals.get(k) == v for k, v in wanted.items()),
          f"ok={s.get('ok')} {s.get('error') or ''} texpert==texpert.py: {texpert == expected} "
          f"(saved {texpert}, texpert.py {expected}); read back: "
          f"{ {k: vals.get(k) for k in wanted if vals.get(k) != wanted[k]} or 'all as saved'}")

    # cc: bad values refused in plain English naming the label; Save writes nothing then
    before = file_states(copy)
    bad_settings = ({"texpert/pagefullfactor": "5"}, {"texpert/pagefullfactor": "lots"},
                    {"texpert/bookstartpage": "}\\input{x}"}, {"thumbtabs/background": "red"},
                    {"thumbtabs/background": "rgb(300,0,0)"}, {"document/toctitle": "two\nlines"},
                    {"texpert/squashgrid": "maybe"}, {"project/copyright": "x" * 10001})
    bad = [bridge({"command": "typeset", "projectDir": copy, "books": ["RUT"], "settings": b}) for b in bad_settings]
    bad_save = [bridge({"command": "saveConfig", "projectDir": copy, "config": "Default", "saveAs": "Default",
                        "settings": b}) for b in bad_settings[:4]]
    labels = ["Page full factor", "Page full factor", "Where to start a new book", "Tab color", "Tab color",
              "Table of contents title", "No top space", "Copyright text"]
    check("cc", "bad values (out of range, not a number, not one of the choices, not a colour, a line break "
                "outside the copyright and colophon, too long) are refused in plain English naming the label; "
                "Save writes nothing",
          all(b.get("ok") is False and f"“{lab}”" in b.get("error", "") and "Traceback" not in b.get("error", "")
              and not re.search(r"[a-z]+/[a-z]", b.get("error", "")) for b, lab in zip(bad, labels))
          and all(b.get("ok") is False for b in bad_save) and changed_files(before, file_states(copy)) == [],
          "; ".join(repr(b.get("error")) for b in bad))

    # cd: the schema: hidden cross-reference source radios absent; Mini view = PTXprint's _ui_minimal
    with open(os.path.join(REPO, "src", "ptxprint-views.json"), encoding="utf-8") as f:
        schema_text = f.read()
    schema = json.loads(schema_text)
    with open(os.path.join(REPO, "engine", "bridge", "view_settings.json"), encoding="utf-8") as f:
        offered = json.load(f)["settings"]
    import ast
    gv = ast.parse(open(os.path.join(ENGINE, "ptxprint", "python", "lib", "ptxprint", "gtkview.py"),
                        encoding="utf-8").read())
    minimal = next(set(n.value.func.value.value.split()) for n in gv.body if isinstance(n, ast.Assign)
                   and getattr(n.targets[0], "id", "") == "_ui_minimal")
    every = [s for tb in schema["tabs"] for g in tb["groups"] for s in g["settings"]]
    mini = {s["id"] for s in every if s["level"] <= 2}
    mini_ok = all(s in minimal or any(o["value"] and f"{s}_{o['value']}" in minimal
                                      for x in every if x["id"] == s for o in x.get("options", []))
                  for s in mini)
    # in _ui_minimal but inside a frame that isn't (shown at its frame's level, as set_uiChangeLevel does)
    in_minimal_not_mini = sorted(s["id"] for s in every if s["level"] > 2 and s["id"] in minimal)
    texperts = [s for s in every if s["key"].startswith("texpert/")]
    check("cd", "schema: the hidden cross-reference source radios are absent; Mini view is PTXprint's "
                "_ui_minimal; TeXpert (Regular view) and the new keys are offered to the bridge",
          "xrSource" not in schema_text and mini_ok and len(mini) == 8
          and texperts and all(s["level"] == 5 for s in texperts)
          and all(k in offered for k in new),
          f"mini={sorted(mini)} in _ui_minimal, shown with their frame={in_minimal_not_mini} texpert={len(texperts)} "
          f"missing from bridge={[k for k in new if k not in offered]}")

    # ce: every default Reset puts in (views-model.ts resetChanges) is taken by the bridge's own checks
    resets = {s["key"]: s["default"] for tb in schema["tabs"] for g in tb["groups"]
              if g["id"] not in ("fr_scope", "fr_savedLayout") for s in g["settings"]
              if "default" in s and s["kind"] not in ("font", "path")}
    got = engine_json(f"vals = {resets!r}\nbad = {{}}\nfor k, v in vals.items():\n"
                      "    try:\n        pb.build_settings({k: v})\n"
                      "    except pb.BridgeError as e:\n        bad[k] = str(e)\n"
                      "print(json.dumps(bad))")
    check("ce", "every default Reset can put in passes the bridge's checks (numbers clamped to PTXprint's range)",
          got == {} and len(resets) > 200, f"{len(resets)} defaults; refused {got}")


OLD_SAVE_COMMIT = "f570a3c"     # the last commit with ptx_save.py, which ptx_apply.py replaced


def sha_text(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def foundation_checks(check, pb):
    """foundation: ptx_apply.py (Save and typeset extras), checkPath, path settings, deleteConfig,
    picInfo.txt copy-back. Scratch copies only; path checks use their own work folder, since the scratch
    projects sit in WORK."""
    t = os.path.join(WORK, "foundation")
    outside = WORK + "-outside"         # not in the work folder, not in a project
    pathwork = os.path.join(WORK, "pathwork")
    for d in (t, outside):
        shutil.rmtree(d, ignore_errors=True)
    os.makedirs(outside)
    asset = os.path.join(ENGINE, "ptxprint", "python", "lib", "ptxprint", "PDFassets", "watermarks", "A5-Draft.pdf")

    def fresh(name):
        return scratch_copy(os.path.join(t, name, "projects", PROJECT))

    def shared_bytes(copy):
        return {k: v[2] for k, v in file_states(os.path.join(copy, "shared", "ptxprint")).items()}

    # da: Save through ptx_apply.py = the old ptx_save.py, byte for byte (in place, and under a new name)
    old_src = subprocess.run(["git", "-C", REPO, "show", f"{OLD_SAVE_COMMIT}:engine/bridge/ptx_save.py"],
                             capture_output=True).stdout.decode("utf-8")
    old_dir = os.path.join(t, "old-save")
    os.makedirs(old_dir)
    with open(os.path.join(old_dir, "ptx_save_old.py"), "w", encoding="utf-8") as f:
        f.write(old_src)
    driver = os.path.join(old_dir, "run_old_save.py")
    with open(driver, "w", encoding="utf-8") as f:     # the old file as if it were still in engine/bridge
        f.write(f"__file__ = {os.path.join(ENGINE, 'bridge', 'ptx_save.py')!r}\n"
                f"exec(compile(open({os.path.join(old_dir, 'ptx_save_old.py')!r}, encoding='utf-8').read(), "
                f"__file__, 'exec'))\n")
    req = {"command": "saveConfig", "config": "Default", "overrides": {"fontFamily": "Nirmala UI"},
           "settings": {"paper/pagesize": "210mm, 297mm (A4)", "paper/columns": "False",
                        "texpert/pagefullfactor": "0.7", "project/copyright": "One\nTwo"}}
    same = []
    for save_as in ("Default", "ApplyNew"):
        a, b = fresh(f"new-{save_as}"), fresh(f"old-{save_as}")
        ra = bridge(dict(req, projectDir=a, saveAs=save_as))
        rb = engine_json(       # the bridge's own Save, with the old child
            "real = pb.run_save_child\n"
            f"pb.run_save_child = lambda cmd, cwd, env, data, limit: real([sys.executable, '-I', '-X', 'utf8', "
            f"{driver!r}], cwd, env, data, limit)\n"
            "pb.progress = lambda *a: None\n"
            f"try:\n    r = pb.cmd_save_config({dict(req, projectDir=b, saveAs=save_as, workDir=WORK)!r})\n"
            "    r.setdefault('ok', True)\n"
            "except pb.BridgeError as e:\n    r = {'ok': False, 'error': str(e)}\n"
            "print(json.dumps(r))\n")
        sa, sb = shared_bytes(a), shared_bytes(b)
        same.append((save_as, ra.get("ok") is True and rb.get("ok", True) is True and bool(old_src) and sa == sb
                     and f"{save_as}/ptxprint.cfg" in sa,
                     f"{save_as}: new ok={ra.get('ok')} {ra.get('error') or ''} old ok={rb.get('ok', True)} "
                     f"{rb.get('error') or ''} files={len(sa)}/{len(sb)} "
                     f"differ={sorted(k for k in set(sa) | set(sb) if sa.get(k) != sb.get(k))}"))
    check("da", "Save through ptx_apply.py writes the same files, byte for byte, as the old ptx_save.py (in place "
                "and under a new name)", all(ok for _, ok, _ in same), "; ".join(d for _, _, d in same))

    # db: extras round-trip (the user variables applier): typeset applies them on the run copy only, Save
    # writes them with PTXprint's writer, listConfigs reads them back; unknown or bad extras are refused
    c = fresh("extras")
    before = file_states(c)
    font = {"fontFamily": "Charis SIL"}
    ex = {"vars": {"maintitle": "Foundation title"}}
    r1 = bridge({"command": "typeset", "projectDir": c, "books": ["RUT"], "config": "Default", "overrides": font,
                 "extras": ex})
    r0 = bridge({"command": "typeset", "projectDir": c, "books": ["RUT"], "config": "Default", "overrides": font})
    run_cfg = read_ini(os.path.join(r1.get("workDir") or "", "projects", PROJECT, "shared", "ptxprint", "Default",
                                    "ptxprint.cfg"))
    untouched = changed_files(before, file_states(c)) == []
    applying = [p["message"] for p in r1["_progress"] if "other changes" in p["message"]]
    bad = [bridge({"command": "typeset", "projectDir": c, "books": ["RUT"], "overrides": font, "extras": e})
           for e in ({"nosuch": 1}, {"vars": {"bad name!": "x"}}, {"vars": ["x"]})]
    bad_save = bridge({"command": "saveConfig", "projectDir": c, "config": "Default", "saveAs": "Default",
                       "extras": {"vars": {"two": "a\nb"}}})
    refused_clean = changed_files(before, file_states(c)) == []
    s = bridge({"command": "saveConfig", "projectDir": c, "config": "Default", "saveAs": "Default", "extras": ex})
    saved = read_ini(os.path.join(c, "shared", "ptxprint", "Default", "ptxprint.cfg"))
    lc = bridge({"command": "listConfigs", "projectDir": c})
    vals = {x["name"]: x for x in lc.get("configs", [])}.get("Default", {}).get("values", {})
    check("db", "extras: typeset applies them on the run copy only (and only when sent), Save writes them with "
                "PTXprint's writer, listConfigs reads them back; unknown or bad extras are refused plainly with "
                "nothing written",
          r1.get("ok") and r0.get("ok") and untouched and applying
          and not any("other changes" in p["message"] for p in r0["_progress"])
          and run_cfg.get("vars", "maintitle", fallback="") == "Foundation title"
          and all(b.get("ok") is False and "Traceback" not in b.get("error", "") for b in bad + [bad_save])
          and refused_clean and s.get("ok") and saved.get("vars", "maintitle", fallback="") == "Foundation title"
          and vals.get("vars/maintitle") == "Foundation title",
          f"typeset ok={r1.get('ok')}/{r0.get('ok')} {r1.get('error') or ''} run vars="
          f"{run_cfg.get('vars', 'maintitle', fallback=None)!r} untouched={untouched} progress={applying}; "
          f"refusals={[b.get('error') for b in bad + [bad_save]]}; save ok={s.get('ok')} {s.get('error') or ''} "
          f"read back={vals.get('vars/maintitle')!r}")

    # dc: checkPath: what it refuses, and the form PTXprint stores what it accepts in
    p = fresh("paths")
    os.makedirs(pathwork, exist_ok=True)
    in_prj = os.path.join(p, "shared", "ptxprint", "my-wm.pdf")
    shutil.copy2(asset, in_prj)
    shutil.copy2(asset, os.path.join(outside, "outside wm.pdf"))
    shutil.copy2(asset, os.path.join(pathwork, "work.pdf"))
    with open(os.path.join(outside, "notes.txt"), "w") as f:
        f.write("not a PDF")
    link = make_junction(outside, os.path.join(WORK + "-link"))
    bn = os.path.join(outside, f"wm-{BN}")
    os.makedirs(bn)
    shutil.copy2(asset, os.path.join(bn, "wm.pdf"))

    def cp(path, kind="pdf"):
        return bridge({"command": "checkPath", "projectDir": p, "path": path, "kind": kind, "workDir": pathwork},
                      workdir=False)
    refusals = {
        "There is no file at that path": cp(os.path.join(outside, "nope.pdf")),
        "not a PDF": cp(os.path.join(outside, "notes.txt")),
        "That is a folder": cp(outside),
        "That is a file, not a folder": cp(os.path.join(outside, "outside wm.pdf"), "folder"),
        "link to another folder": cp(os.path.join(link, "outside wm.pdf")),
        "network drive": cp(r"\\server\share\wm.pdf"),
        "can't read a path with": cp(os.path.join(bn, "wm.pdf")),
        "Type the full path": cp(r"shared\ptxprint\my-wm.pdf"),
        "work folder": cp(os.path.join(pathwork, "work.pdf")),
        "kind of file": cp(in_prj, "exe"),
    }
    bad_refusals = {k: r.get("error") for k, r in refusals.items()
                    if r.get("ok") is not False or k not in (r.get("error") or "") or r.get("reason") != r.get("error")}
    accepted = {
        "${prjdir}/shared/ptxprint/my-wm.pdf": cp(f'"{in_prj}"'),
        "${pdfassets}/watermarks/A5-Draft.pdf": cp(asset),
        "folder": cp(outside, "folder"),
        "outside": cp(os.path.join(outside, "outside wm.pdf")),
    }
    bad_accepts = {k: (r.get("stored"), r.get("error")) for k, r in accepted.items()
                   if not r.get("ok") or (k.startswith("${") and r.get("stored") != k)}
    outside_stored = accepted["outside"].get("stored") or ""
    lib = pb.ptx_paths.varlib(p, "Default", os.path.join(ENGINE, "ptxprint", "python", "lib"))
    check("dc", "checkPath refuses a missing file, the wrong type, a path through a junction, a network path, a "
                "path XeTeX can't read, a relative path and the work folder, plainly; it accepts a file in the "
                "project, a bundled PDF and a file elsewhere, stored as PTXprint stores them",
          not bad_refusals and not bad_accepts
          and pb.ptx_paths.expand(outside_stored, lib) == os.path.normpath(os.path.join(outside, "outside wm.pdf")),
          f"bad refusals={bad_refusals} bad accepts={bad_accepts} outside stored={outside_stored!r}")

    # dd: path settings through typeset, Save and listConfigs: a PDF in the project (left out of the run
    # copy, so copied in), and one outside it (stored relative to the real project, never the private copy)
    before = file_states(p)
    settings = {"paper/ifwatermark": "True", "paper/watermarkpdf": in_prj}
    r = bridge({"command": "typeset", "projectDir": p, "books": ["RUT"], "config": "Default", "overrides": font,
                "settings": settings, "workDir": pathwork}, workdir=False)
    run = os.path.join(r.get("workDir") or "", "projects", PROJECT)
    run_wm = read_ini(os.path.join(run, "shared", "ptxprint", "Default", "ptxprint.cfg")).get(
        "paper", "watermarkpdf", fallback=None)
    typeset_ok = (r.get("ok") and run_wm == "${prjdir}/shared/ptxprint/my-wm.pdf"
                  and os.path.isfile(os.path.join(run, "shared", "ptxprint", "my-wm.pdf"))
                  and not any("could not be found" in w["message"] for w in r.get("warnings", []))
                  and changed_files(before, file_states(p)) == [])
    s1 = bridge({"command": "saveConfig", "projectDir": p, "config": "Default", "saveAs": "Default",
                 "settings": settings, "workDir": pathwork}, workdir=False)
    cfg = os.path.join(p, "shared", "ptxprint", "Default", "ptxprint.cfg")
    saved1 = read_ini(cfg).get("paper", "watermarkpdf", fallback=None)
    out_pdf = os.path.join(outside, "outside wm.pdf")
    s2 = bridge({"command": "saveConfig", "projectDir": p, "config": "Default", "saveAs": "PathsNew",
                 "settings": {"paper/watermarkpdf": out_pdf, "project/frontincludes": f"{in_prj}\n{asset}"},
                 "workDir": pathwork}, workdir=False)
    cfg2 = read_ini(os.path.join(p, "shared", "ptxprint", "PathsNew", "ptxprint.cfg"))
    saved2 = cfg2.get("paper", "watermarkpdf", fallback="")
    front = cfg2.get("project", "frontincludes", fallback="")
    lc = bridge({"command": "listConfigs", "projectDir": p})
    vals = {x["name"]: x.get("values", {}) for x in lc.get("configs", [])}
    r2 = bridge({"command": "typeset", "projectDir": p, "books": ["RUT"], "config": "PathsNew", "overrides": font,
                 "workDir": pathwork}, workdir=False)
    run2 = read_ini(os.path.join(r2.get("workDir") or "", "projects", PROJECT, "shared", "ptxprint", "PathsNew",
                                 "ptxprint.cfg")).get("paper", "watermarkpdf", fallback=None)
    missing = bridge({"command": "typeset", "projectDir": p, "books": ["RUT"], "overrides": font, "workDir": pathwork,
                      "settings": {"paper/watermarkpdf": os.path.join(outside, "gone.pdf")}}, workdir=False)
    check("dd", "path settings: typeset stores a PDF in the project as ${prjdir}/… and copies it into the run; "
                "Save stores it so; a file outside the project is stored relative to the real project (resolves "
                "to the file) and the run reads it by its full path; lists one per line; reloads; a missing file "
                "is refused naming the setting",
          typeset_ok and s1.get("ok") and saved1 == "${prjdir}/shared/ptxprint/my-wm.pdf"
          and s2.get("ok") and pb.ptx_paths.expand(saved2, lib) == os.path.normpath(out_pdf)
          and front.split("\n") == ["${prjdir}/shared/ptxprint/my-wm.pdf", "${pdfassets}/watermarks/A5-Draft.pdf"]
          and vals.get("PathsNew", {}).get("paper/watermarkpdf") == saved2
          and vals.get("Default", {}).get("paper/watermarkpdf") == saved1
          and r2.get("ok") and run2 == out_pdf.replace("\\", "/")
          and missing.get("ok") is False and "“Select watermark to apply”" in missing.get("error", ""),
          f"typeset ok={r.get('ok')} {r.get('error') or ''} run value={run_wm!r} copied="
          f"{os.path.isfile(os.path.join(run, 'shared', 'ptxprint', 'my-wm.pdf'))}; saved={saved1!r} / {saved2!r} "
          f"front={front!r}; run2 ok={r2.get('ok')} value={run2!r}; missing={missing.get('error')!r} "
          f"{s1.get('error') or ''} {s2.get('error') or ''}")

    # dg: a file outside the project, stored relative to a project at a DIFFERENT depth from the private copy,
    # survives Save (changed or not) and Create PDF with extras
    deep = fresh("deep/a/b/c")
    deep_lib = pb.ptx_paths.varlib(deep, "Default", os.path.join(ENGINE, "ptxprint", "python", "lib"))
    far = os.path.join(outside, "sub", "deeper")
    os.makedirs(far)
    far_pdf = os.path.join(far, "far wm.pdf")
    shutil.copy2(asset, far_pdf)
    deep_cfg = os.path.join(deep, "shared", "ptxprint", "Default", "ptxprint.cfg")

    def deep_value(key=("paper", "watermarkpdf")):
        return read_ini(deep_cfg).get(*key, fallback="")
    g1 = bridge({"command": "saveConfig", "projectDir": deep, "config": "Default", "saveAs": "Default",
                 "settings": {"paper/ifwatermark": "True", "paper/watermarkpdf": far_pdf,
                              "document/diffpdf": far_pdf}, "workDir": pathwork}, workdir=False)
    v1, d1 = deep_value(), deep_value(("document", "diffpdf"))
    g2 = bridge({"command": "saveConfig", "projectDir": deep, "config": "Default", "saveAs": "Default",
                 "extras": {"vars": {"maintitle": "Deep"}}, "workDir": pathwork}, workdir=False)
    v2, d2 = deep_value(), deep_value(("document", "diffpdf"))
    g3 = bridge({"command": "typeset", "projectDir": deep, "books": ["RUT"], "config": "Default", "overrides": font,
                 "extras": {"vars": {"maintitle": "Deep"}}, "workDir": pathwork}, workdir=False)
    run_g = read_ini(os.path.join(g3.get("workDir") or "", "projects", PROJECT, "shared", "ptxprint", "Default",
                                  "ptxprint.cfg"))
    g4 = bridge({"command": "saveConfig", "projectDir": deep, "config": "Default", "saveAs": "Default",
                 "settings": {"document/diffpdf": ""}, "workDir": pathwork}, workdir=False)
    cleared = deep_value(("document", "diffpdf"))
    want = os.path.normpath(far_pdf)
    same_files = all(pb.ptx_paths.expand(v, deep_lib) == want for v in (v1, d1, v2, d2))
    check("dg", "a file outside the project at a different depth from the private copy keeps pointing at that file "
                "after Save, a second Save with other changes and Create PDF with extras",
          bool(g1.get("ok") and g2.get("ok") and g3.get("ok") and same_files
               and run_g.get("paper", "watermarkpdf", fallback="") == far_pdf.replace("\\", "/")
               and run_g.get("document", "diffpdf", fallback="") == far_pdf.replace("\\", "/")
               and g4.get("ok") and cleared in ("", "None")),
          f"saved={v1!r}/{d1!r} again={v2!r}/{d2!r} run={run_g.get('paper', 'watermarkpdf', fallback=None)!r} "
          f"cleared diffpdf={cleared!r} {g1.get('error') or ''} {g2.get('error') or ''} {g3.get('error') or ''}")

    # dh: small review fixes: more than 50 PDFs refused, a half-deleted layout not listed, a fresh delete
    # backup not taken for an old one, a style marker keeps no backslash
    h = fresh("small")
    many = "\n".join([asset] * 51)
    r51 = bridge({"command": "saveConfig", "projectDir": h, "config": "Default", "saveAs": "Default",
                  "settings": {"project/frontincludes": many}})
    half = os.path.join(h, "shared", "ptxprint", "Default.ptxdelete-abcd1234")
    shutil.copytree(os.path.join(h, "shared", "ptxprint", "Default"), half)
    listed = [x["name"] for x in bridge({"command": "listConfigs", "projectDir": h}).get("configs", [])]
    now_name = "delete-" + time.strftime("%Y%m%d-%H%M%S") + "-abcd1234"
    import cmd_styles
    check("dh", "51 front/back PDFs are refused, not cut to 50; a half-deleted layout isn't listed; a delete "
                "backup is aged by its name; a style marker loses its leading backslash",
          bool(r51.get("ok") is False and "at most 50" in r51.get("error", "")
               and listed == ["Default"]
               and time.time() - pb.backup_time(now_name) < 5
               and time.time() - pb.backup_time("delete-20200101-000000-abcd1234") > 3600
               and cmd_styles.check_marker(chr(92) + "nd") == "nd"),
          f"51 pdfs={r51.get('error')!r} listed={listed}")

    # de: deleteConfig: only that configuration's folder; Default, a locked one, a missing one and one
    # with a file open in another program are refused with nothing changed
    d = fresh("delete")
    for name in ("DelMe", "Locked", "Held"):
        bridge({"command": "saveConfig", "projectDir": d, "config": "Default", "saveAs": name,
                "settings": {"paper/columns": "False"}})
    pb.set_cfg_values(os.path.join(d, "shared", "ptxprint", "Locked", "ptxprint.cfg"), {("config", "pwd"): "secret"})
    before = file_states(d)

    def delete(name):
        return bridge({"command": "deleteConfig", "projectDir": d, "config": name})
    refused = {"never deletes the Default": delete("Default"), "locked with a password": delete("Locked"),
               "no saved configuration": delete("Nope")}
    held_file = open(os.path.join(d, "shared", "ptxprint", "Held", "ptxprint.cfg"), "rb")
    try:
        refused["open in another program"] = delete("Held")
    finally:
        held_file.close()
    unchanged = changed_files(before, file_states(d)) == []
    bad_refused = {k: r.get("error") for k, r in refused.items() if r.get("ok") is not False or k not in r.get("error", "")}
    rd = delete("delme")
    changed = changed_files(before, file_states(d))
    shared = os.path.join(d, "shared", "ptxprint")
    names = [x["name"] for x in bridge({"command": "listConfigs", "projectDir": d}).get("configs", [])]
    leftovers = [n for n in os.listdir(shared) if "ptxdelete" in n] + [n for n in os.listdir(WORK) if n.startswith("delete-")]
    check("de", "deleteConfig removes only that configuration's folder (case-insensitive name) and says so; Default, "
                "a password-locked one, a missing one and one with a file open are refused plainly with nothing "
                "changed; nothing left behind",
          unchanged and not bad_refused and rd.get("ok") and rd.get("deleted") == "DelMe"
          and changed and all(k.startswith("shared/ptxprint/DelMe/") for k in changed)
          and not os.path.exists(os.path.join(shared, "DelMe")) and "DelMe" not in names
          and {"Held", "Locked"} <= set(names) and not leftovers,
          f"refusals ok={not bad_refused} {bad_refused}; unchanged={unchanged}; delete={rd.get('message') or rd.get('error')!r} "
          f"changed={len(changed)} outside DelMe={[k for k in changed if not k.startswith('shared/ptxprint/DelMe/')]} "
          f"listed={names} leftovers={leftovers}")

    # df: picInfo.txt (outside the configuration folder) copied back with the configuration, all or nothing
    pi = os.path.join(t, "picinfo")
    src = os.path.join(pi, "src")
    os.makedirs(src)
    with open(os.path.join(src, "ptxprint.cfg"), "w", encoding="utf-8") as f:
        f.write("new cfg")
    new_pics = os.path.join(pi, "picInfo.txt")
    with open(new_pics, "w", encoding="utf-8") as f:
        f.write("new pics")

    def proj(name, pics="old pics"):
        root = os.path.join(pi, name)
        os.makedirs(os.path.join(root, "shared", "ptxprint", "Cfg"))
        for rel, text in (("Cfg/ptxprint.cfg", "old cfg"), ("picInfo.txt", pics)):
            with open(os.path.join(root, "shared", "ptxprint", *rel.split("/")), "w", encoding="utf-8") as f:
                f.write(text)
        return root

    def text(root, rel):
        with open(os.path.join(root, "shared", "ptxprint", *rel.split("/")), encoding="utf-8") as f:
            return f.read()
    seen, pics = {"ptxprint.cfg": sha_text("old cfg")}, {"picInfo.txt": (new_pics, sha_text("old pics"))}
    p1 = proj("P1")
    ok1 = bridge_error(pb.copy_back, src, p1, "Cfg", ["ptxprint.cfg"], set(), seen,
                       dict(pics, **{"other.txt": (new_pics, None)})) is None
    written = ok1 and text(p1, "Cfg/ptxprint.cfg") == "new cfg" and text(p1, "picInfo.txt") == "new pics" \
        and not os.path.exists(os.path.join(p1, "shared", "ptxprint", "other.txt"))
    p2 = proj("P2", "theirs")
    e2 = bridge_error(pb.copy_back, src, p2, "Cfg", ["ptxprint.cfg"], set(), seen, pics) or ""
    kept = "changed by another program" in e2 and text(p2, "picInfo.txt") == "theirs" and text(p2, "Cfg/ptxprint.cfg") == "old cfg"
    p3 = proj("P3")
    real_replace = pb.REPLACE

    def busy(a, b):
        if b.endswith("ptxprint.cfg"):
            raise PermissionError(13, "in use")
        real_replace(a, b)
    pb.REPLACE = busy
    try:
        e3 = bridge_error(pb.copy_back, src, p3, "Cfg", ["ptxprint.cfg"], set(), seen, pics) or ""
    finally:
        pb.REPLACE = real_replace
    rolled = ("ptxprint.cfg could not be written" in e3 and text(p3, "picInfo.txt") == "old pics"
              and not [n for _, _, ns in os.walk(p3) for n in ns if ".ptxsave-" in n])
    check("df", "Save copies a changed picInfo.txt back beside the configuration (no other file outside it), "
                "never over one changed by another program, and puts it back when the configuration can't be written",
          written and kept and rolled, f"written={written} kept={kept} ({e2!r}) rolled back={rolled} ({e3!r})")
    remove_junction(link)


def engine_json(code):
    """Runs `code` in the engine's own Python (PTXprint importable, `pb` = the bridge) and returns the
    JSON it prints last: for pure functions that need PTXprint's tables."""
    driver = ("import datetime, json, sys\nsys.dont_write_bytecode = True\n"
              f"sys.path.insert(0, {os.path.join(ENGINE, 'bridge')!r})\n"
              "import headless\nheadless.install_gi_stub()\nheadless.add_ptxprint_path()\n"
              "import ptx_bridge as pb\n" + code)
    p = subprocess.run([PY, "-I", "-X", "utf8", "-c", driver], capture_output=True, env=clean_env(), timeout=120)
    out = p.stdout.decode("utf-8").strip().splitlines()
    return json.loads(out[-1]) if out else {"error": p.stderr.decode("utf-8", "replace")[-500:]}


def make_junction(target, link):
    import _winapi
    if not os.path.lexists(link):
        _winapi.CreateJunction(target, link)
    return link


def sfm_chapters(res, config="Default"):
    """The \\c numbers in the RUT text PTXprint handed to XeTeX in a typeset's run folder."""
    out = os.path.join(res.get("workDir") or "", "projects", PROJECT, "local", "ptxprint", config)
    names = [n for n in os.listdir(out) if n.upper().endswith(".SFM") and "RUT" in n.upper()] \
        if os.path.isdir(out) else []
    if len(names) != 1:
        return names
    with open(os.path.join(out, names[0]), encoding="utf-8", errors="replace") as f:
        return re.findall(r"\\c\s+(\d+)", f.read())


def remove_quietly_test(path):
    try:
        os.remove(path)
    except OSError:
        pass


def bridge_error(fn, *args):
    """The plain-English message fn raises (None if it doesn't)."""
    import ptx_bridge as pb
    try:
        fn(*args)
    except pb.BridgeError as e:
        return str(e)
    return None


def files_checks(check, pb):
    """(cmd_files.py, the `files` applier, front matter, variables). Scratch copies only."""
    t = os.path.join(WORK, "files")
    shutil.rmtree(t, ignore_errors=True)
    lib = os.path.join(ENGINE, "ptxprint", "python", "lib", "ptxprint")
    stem, ext = os.path.splitext(BOOK_FILE)

    def fresh(name):
        return scratch_copy(os.path.join(t, name, "projects", PROJECT))

    def on_disk(text):          # PTXprint's onSaveEdits: open(path, "w", encoding="utf-8") on Windows
        return text.replace("\n", os.linesep).encode("utf-8")

    def raw(p):
        with open(p, "rb") as f:
            return f.read()

    # fa: readConfigFiles reads only allow-listed files, says which can be changed, gives PTXprint's
    # starting text for a missing one, and refuses a long list
    c = fresh("read")
    names = ["changes.txt", "ptxprint-mods.tex", "ptxprint-premods.tex", "ptxprint-mods.sty", "FRTlocal.sfm",
             "PrintDraftChanges.txt", "custom.sty", "adjlist:RUT", "../Settings.xml", "Settings.xml"]
    r = bridge({"command": "readConfigFiles", "projectDir": c, "config": "Default", "names": names})
    f = r.get("files") or {}
    from_ptx = engine_json("from ptxprint.utils import chgsHeader\nprint(json.dumps(chgsHeader))\n")
    big = bridge({"command": "readConfigFiles", "projectDir": c, "config": "Default", "names": ["changes.txt"] * 21})
    ok = (r.get("ok") is True and all(f[n]["editable"] for n in names[:5]) and not f["custom.sty"]["editable"]
          and not f["PrintDraftChanges.txt"]["editable"]
          and f["adjlist:RUT"].get("shownAs", "").endswith(f"AdjLists/{stem}-Default{ext}.adj")
          and f["changes.txt"].get("intro") == from_ptx
          and f["ptxprint-mods.tex"].get("intro", "").startswith(
              f"% This is the .tex file specific for the {PROJECT} project")
          and all("error" in f[n] and f[n]["text"] == "" for n in names[8:]) and "RUT" in r.get("books", [])
          and big.get("ok") is False)
    check("fa", "readConfigFiles: only allow-listed files, editable vs read-only, PTXprint's starting texts, list "
                "capped", ok, f"ok={r.get('ok')} {r.get('error') or ''} adj={f.get('adjlist:RUT', {}).get('shownAs')} "
                              f"refused={[n for n in names[8:] if 'error' in f.get(n, {})]} cap={big.get('error')}")

    # fb: Save writes each file exactly as PTXprint's editor saves it (in place and under a new name), and
    # readConfigFiles reads back the text; nothing outside the configuration folder changes
    texts = {"changes.txt": "# mine\n\"bhūmikā\" > \"ZZFILESZZ\"\n",
             "ptxprint-mods.tex": "% mods\n\\def\\zzfiles{1}\n", "ptxprint-premods.tex": "% premods\r\n",
             "ptxprint-mods.sty": "\\Marker zzf\n\\FontSize 9\n", "adjlist:RUT": "RUT 1.1 +1\n"}
    want = {k: v.replace("\r\n", "\n") for k, v in texts.items()}
    details, all_ok = [], True
    for save_as in ("Default", "FilesNew"):
        c = fresh(f"save-{save_as}")
        before = file_states(c)
        s = bridge({"command": "saveConfig", "projectDir": c, "config": "Default", "saveAs": save_as,
                    "extras": {"files": texts}})
        changed = changed_files(before, file_states(c))
        folder = os.path.join(c, "shared", "ptxprint", save_as)
        paths = {k: os.path.join(folder, "AdjLists", f"{stem}-{save_as}{ext}.adj") if k.startswith("adjlist:")
                 else os.path.join(folder, k) for k in texts}
        exact = all(os.path.isfile(p) and raw(p) == on_disk(want[k]) for k, p in paths.items())
        back = bridge({"command": "readConfigFiles", "projectDir": c, "config": save_as, "names": list(texts)})
        same = all((back.get("files") or {}).get(k, {}).get("text") == want[k] for k in texts)
        outside = [n for n in changed if not n.startswith(f"shared/ptxprint/{save_as}/")]
        all_ok = all_ok and s.get("ok") is True and exact and same and not outside
        details.append(f"{save_as}: ok={s.get('ok')} {s.get('error') or ''} exact={exact} readBack={same} "
                       f"changed={len(changed)} outside={outside[:4]}")
    check("fb", "Save writes edited files byte for byte as PTXprint's editor saves them (in place and new name), "
                "they read back, nothing outside the configuration folder changes", all_ok, "; ".join(details))

    # fc: read-only and unknown files refused before anything runs; nothing written
    c = fresh("refuse")
    before = file_states(c)
    refusals = {}
    for name in ("custom.sty", "PrintDraftChanges.txt", "../escape.txt", "AdjLists/x.adj", "adjlist:../x"):
        rr = bridge({"command": "saveConfig", "projectDir": c, "config": "Default", "saveAs": "Default",
                     "extras": {"files": {name: "x"}}})
        refusals[name] = rr.get("ok") is False and bool(rr.get("error"))
    rt = bridge({"command": "typeset", "projectDir": c, "books": ["RUT"], "config": "Default",
                 "overrides": {"fontFamily": "Charis SIL"}, "extras": {"files": {"custom.sty": "x"}}})
    huge = bridge({"command": "saveConfig", "projectDir": c, "config": "Default", "saveAs": "Default",
                   "extras": {"files": {"changes.txt": "x" * 1_000_001}}})
    untouched = changed_files(before, file_states(c)) == []
    check("fc", "custom.sty, PrintDraftChanges.txt, unknown names and an oversized file are refused; nothing written",
          all(refusals.values()) and rt.get("ok") is False and huge.get("ok") is False and untouched,
          f"refused={refusals} typeset={rt.get('ok')} {rt.get('error') or ''} huge={huge.get('error')} "
          f"untouched={untouched}")

    # fd: Create PDF applies the edited changes.txt to the run copy only (the Final SFM shows it), and
    # readRunFiles reads that Final SFM, the .tex file and the log
    c = fresh("typeset")
    before = file_states(c)
    font = {"fontFamily": "Charis SIL"}
    r1 = bridge({"command": "typeset", "projectDir": c, "books": ["RUT"], "config": "Default", "overrides": font,
                 "settings": {"project/usechangesfile": "True"},
                 "extras": {"files": {"changes.txt": "\"bhūmikā\" > \"ZZFILESZZ\"\n"}}})
    rr = bridge({"command": "readRunFiles", "projectDir": c, "config": "Default", "book": "RUT"})
    sfm = (rr.get("finalSfm") or {}).get("text", "")
    r0 = bridge({"command": "typeset", "projectDir": c, "books": ["RUT"], "config": "Default", "overrides": font,
                 "settings": {"project/usechangesfile": "True"}})
    rr0 = bridge({"command": "readRunFiles", "projectDir": c, "config": "Default", "book": "RUT"})
    sfm0 = (rr0.get("finalSfm") or {}).get("text", "")
    untouched = changed_files(before, file_states(c)) == []
    check("fd", "Create PDF uses the edited changes.txt on the run copy (Final SFM changed), without it not; "
                "readRunFiles reads the Final SFM, .tex and log; the project is untouched",
          r1.get("ok") is True and r0.get("ok") is True and "ZZFILESZZ" in sfm and "ZZFILESZZ" not in sfm0
          and "bhūmikā" in sfm0 and (rr.get("tex") or {}).get("exists") is True
          and (rr.get("log") or {}).get("exists") is True and untouched,
          f"typeset ok={r1.get('ok')}/{r0.get('ok')} {r1.get('error') or ''} sfm={len(sfm)} "
          f"changed={'ZZFILESZZ' in sfm} without={'ZZFILESZZ' in sfm0} tex={(rr.get('tex') or {}).get('exists')} "
          f"log={(rr.get('log') or {}).get('exists')} untouched={untouched}")

    # fe: front matter from each template equals PTXprint's own generateFrontMatter (a copy of the
    # template, or of the project's FRT book) once saved
    c = fresh("frt")
    res = {}
    for kind, fn in (("basic", "FRTtemplateBasic.txt"), ("advanced", "FRTtemplateAdvanced.txt"),
                     ("diglot", "FRTtemplateDiglot.txt"), ("paratext", None)):
        fm = bridge({"command": "frontMatter", "projectDir": c, "template": kind})
        s = bridge({"command": "saveConfig", "projectDir": c, "config": "Default", "saveAs": "Default",
                    "extras": {"files": {"FRTlocal.sfm": fm.get("text", "")}}})
        src = os.path.join(lib, fn) if fn else os.path.join(c, pb.book_files(c).get("FRT", "-"))
        out = os.path.join(c, "shared", "ptxprint", "Default", "FRTlocal.sfm")
        res[kind] = (fm.get("ok") is True and s.get("ok") is True and os.path.isfile(src) and os.path.isfile(out)
                     and raw(out) == raw(src), f"{fm.get('error') or ''}{s.get('error') or ''}")
    bad = bridge({"command": "frontMatter", "projectDir": c, "template": "../x"})
    check("fe", "front matter from each template (and the project's FRT book), saved, equals PTXprint's "
                "generateFrontMatter output byte for byte",
          all(v[0] for v in res.values()) and bad.get("ok") is False,
          f"{ {k: v[0] for k, v in res.items()} } {'; '.join(v[1] for v in res.values() if v[1])} "
          f"unknown={bad.get('error')}")

    # ff: variables: rescan as PTXprint does, then add / change / delete round-trip through Save and listConfigs
    c = fresh("vars")
    fm = bridge({"command": "frontMatter", "projectDir": c, "template": "basic"})
    sv = bridge({"command": "scanVars", "projectDir": c,
                 "text": fm.get("text", "") + "\\zvar|my-var\\* \\zvar|copiesprinted\\*", "vars": {"maintitle": "Ruth"}})
    added = sv.get("added") or {}
    s1 = bridge({"command": "saveConfig", "projectDir": c, "config": "Default", "saveAs": "Default",
                 "extras": {"vars": dict(added, maintitle="Ruth")}})
    v1 = read_ini(os.path.join(c, "shared", "ptxprint", "Default", "ptxprint.cfg"))
    s2 = bridge({"command": "saveConfig", "projectDir": c, "config": "Default", "saveAs": "Default",
                 "extras": {"vars": {"my-var": "", "subtitle": "A story"}}})
    lc = bridge({"command": "listConfigs", "projectDir": c})
    vals = next((x.get("values", {}) for x in lc.get("configs", []) if x["name"] == "Default"), {})
    ok = (sv.get("ok") is True and "toctitle" in sv.get("found", []) and "toctitle" not in added
          and "maintitle" not in added and added.get("subtitle") == "<Type Value Here>"
          and added.get("my-var") == "<Type Value Here>" and added.get("copiesprinted") == "50"
          and s1.get("ok") is True and v1.get("vars", "my-var", fallback=None) == "<Type Value Here>"
          and s2.get("ok") is True and "vars/my-var" not in vals and vals.get("vars/subtitle") == "A story"
          and vals.get("vars/maintitle") == "Ruth")
    check("ff", "variables: rescan adds what PTXprint's rescan adds; add, change and delete round-trip through Save",
          ok, f"found={sv.get('found')} added={added} save={s1.get('ok')}/{s2.get('ok')} {s1.get('error') or ''}"
              f"{s2.get('error') or ''} read back={ {k: v for k, v in vals.items() if k.startswith('vars/')} }")

    # fh: an unedited Generate from the project's FRT book is written byte for byte as PTXprint's copyfile
    # does (here a book with a BOM and plain line ends)
    c = fresh("frtbytes")
    frt = os.path.join(c, book_file_name("FRT", "A0"))
    frt_bytes = bytes([0xEF, 0xBB, 0xBF]) + b"\\id FRT test\n\\periph Title Page\n\\mt1 Plain\n"
    with open(frt, "wb") as f:
        f.write(frt_bytes)
    fm = bridge({"command": "frontMatter", "projectDir": c, "template": "paratext"})
    s5 = bridge({"command": "saveConfig", "projectDir": c, "config": "Default", "saveAs": "Default",
                 "extras": {"files": {"FRTlocal.sfm": fm.get("text", "")}}})
    got = raw(os.path.join(c, "shared", "ptxprint", "Default", "FRTlocal.sfm"))
    check("fh", "front matter generated from the project's FRT book is saved as the same bytes",
          bool(fm.get("ok") and s5.get("ok") and got == frt_bytes),
          f"frontMatter ok={fm.get('ok')} {fm.get('error') or ''} save ok={s5.get('ok')} {s5.get('error') or ''} "
          f"same bytes={got == frt_bytes} ({len(got)} vs {len(frt_bytes)})")

    # fi: a file changed by another program since it was read is not overwritten (the sha read goes back with
    # the edit); the same file unchanged saves
    c = fresh("stalefile")
    cfg_dir = os.path.join(c, "shared", "ptxprint", "Default")
    mods = os.path.join(cfg_dir, "ptxprint-mods.tex")
    with open(mods, "w", encoding="utf-8") as f:
        f.write("% first\n")
    rd = bridge({"command": "readConfigFiles", "projectDir": c, "config": "Default", "names": ["ptxprint-mods.tex"]})
    sha1 = rd.get("files", {}).get("ptxprint-mods.tex", {}).get("sha", "")
    ok_save = bridge({"command": "saveConfig", "projectDir": c, "config": "Default", "saveAs": "Default",
                      "extras": {"files": {"ptxprint-mods.tex": "% mine\n", "#base:ptxprint-mods.tex": sha1}}})
    with open(mods, "w", encoding="utf-8") as f:
        f.write("% theirs\n")
    before_stale = raw(mods)
    stale_save = bridge({"command": "saveConfig", "projectDir": c, "config": "Default", "saveAs": "FilesStale",
                         "extras": {"files": {"ptxprint-mods.tex": "% mine again\n",
                                              "#base:ptxprint-mods.tex": sha1}}})
    kept = raw(mods) == before_stale and not os.path.isdir(os.path.join(c, "shared", "ptxprint", "FilesStale"))
    check("fi", "a configuration file changed by another program since it was read is refused on Save and kept; "
                "the same file as read saves",
          bool(len(sha1) == 64 and ok_save.get("ok") and stale_save.get("ok") is False
               and "changed by another program" in stale_save.get("error", "") and kept),
          f"sha={len(sha1)} ok save={ok_save.get('ok')} {ok_save.get('error') or ''} stale={stale_save.get('error')!r} "
          f"kept={kept}")


# ---------------------------------------------------------------- pictures

JHN_PICS = ["LB00316C.JPG", "CN01673C.JPG", "CN01784C.JPG", "CN01836C.JPG", "AB02863b.jpg"]
PIC_REFERENCE = r'''
import json, os, sys
sys.dont_write_bytecode = True
sys.path.insert(0, BRIDGE)
import headless
headless.install_gi_stub(); headless.add_ptxprint_path()
from ptxprint.ptsettings import ParatextSettings
from ptxprint.view import ViewModel
ParatextSettings.saveAs = lambda self, fname: None
ViewModel.triggervcs = property(lambda self: False, lambda self, v: None)
from ptxprint.main import main
from ptxprint.piclist import Piclist, Picture
req = json.loads(sys.stdin.readline())
pdir = req["projectDir"]
sys.argv = ["ptxprint", "-N", "-q", "-z", "16", "-p", os.path.dirname(pdir), "-c", "Default", "-m", MACROS,
            "--action", "none", os.path.basename(pdir)]
view = main(retview=True)
path = os.path.join(view.project.srcPath(view.cfgid), f"{view.project.prjid}-{view.cfgid}.piclist")
pl = Piclist(view)
pl.read_piclist(path)
pl.pics = {}
for f in req["pics"]:
    p = Picture(**f)
    pl.pics[p.key] = p
pl.loaded = True
view.picinfos = pl
class Parent:     # the Checklist's widgets as PicChecks reads them
    def __init__(self, vals):
        self.vals, self.cfgid = vals, view.cfgid
    def get(self, k, default=None):
        return self.vals.get(k, default)
    def set(self, k, v, mod=True):
        self.vals[k] = v
pc = view.picChecksView
for src, vals in (req.get("checks") or {}).items():
    pc.parent = Parent(vals)
    pc.src = src
    pc.savepic()
pc.src = None
view.savePics(force=True)       # PTXprint's own save of the list (Piclist.out) and checks (writeCfg)
print(json.dumps({"ok": True}))
'''


def pic_reference(copy, pics, checks=None):
    """What PTXprint itself writes for these pictures (and checklist values): its savePics on a
    scratch copy, headless."""
    code = PIC_REFERENCE.replace("BRIDGE", repr(os.path.join(ENGINE, "bridge"))).replace(
        "MACROS", repr(os.path.join(ENGINE, "ptxprint", "src")))
    tmp = os.path.join(os.path.dirname(os.path.dirname(copy)), "reftmp")
    os.makedirs(tmp, exist_ok=True)
    env = clean_env()
    st = os.path.join(tmp, "state")
    env.update(LOCALAPPDATA=st, APPDATA=st, TEMP=tmp, TMP=tmp, HOME=st)
    p = subprocess.run([PY, "-I", "-X", "utf8", "-c", code], input=(json.dumps(
        {"projectDir": copy, "pics": pics, "checks": checks or {}}) + "\n").encode("utf-8"),
        capture_output=True, env=env, cwd=tmp, timeout=600)
    out = p.stdout.decode("utf-8", "replace").strip().splitlines()
    return out[-1] if out else p.stderr.decode("utf-8", "replace")[-800:]


def pictures_checks(check, pb):
    """Pictures tab: listPictures, Generate/Refresh as drafts, Save of the picture list and checklist
    equal to PTXprint's own writers, nothing else written, the typeset run uses the changes."""
    t = os.path.join(WORK, "pictures")
    shutil.rmtree(t, ignore_errors=True)
    scale_mark = 'scale="0.5"'

    def fresh(name):
        c = scratch_copy(os.path.join(t, name, "projects", PROJECT))
        figs = os.path.join(c, "figures")
        os.makedirs(figs)
        for i, n in enumerate(JHN_PICS):        # tiny stand-ins for TestProj's JHN pictures
            subprocess.run([PY, "-I", "-c", f"from PIL import Image; Image.new('RGB', ({300 + 40 * i}, 200), "
                            f"({40 * i}, 120, 90)).save({os.path.join(figs, n)!r}, 'JPEG')"], check=True)
        return c

    def piclist(c):
        p = os.path.join(c, "shared", "ptxprint", "Default", f"{PROJECT}-Default.piclist")
        return open(p, "rb").read() if os.path.isfile(p) else None

    def shared(d, *p):
        f = os.path.join(d, "shared", "ptxprint", *p)
        return open(f, "rb").read() if os.path.isfile(f) else None

    def save(copy, pics, base="", checks=None, project_base="", shared_base=""):
        ex = {"pictures": {"config": "Default", "base": base, "pics": pics}} if pics is not None else {}
        if checks is not None:
            ex["pubChecks"] = {"config": "Default", "checks": checks, "projectBase": project_base,
                               "sharedBase": shared_base}
        return bridge({"command": "saveConfig", "projectDir": copy, "config": "Default", "saveAs": "Default",
                       "extras": ex})

    def listing(copy):
        return bridge({"command": "listPictures", "projectDir": copy, "config": "Default"})

    # pa, pb: listing with no list; Generate… and Refresh list are drafts that write nothing
    c = fresh("main")
    before = file_states(c)
    l0 = listing(c)
    g = bridge({"command": "generatePictures", "projectDir": c, "config": "Default", "books": ["JHN"]})
    gpics = g.get("pics") or []
    blank = [dict(p, caption="") for p in gpics]
    r = bridge({"command": "refreshCaptions", "projectDir": c, "config": "Default", "pics": blank})
    untouched = changed_files(before, file_states(c)) == []
    check("pa", "listPictures on a layout with no list; Generate… returns JHN's pictures as a draft and writes "
                "nothing", bool(l0.get("ok") and l0.get("exists") is False and g.get("ok")
                                and sorted(p.get("src") for p in gpics) == sorted(JHN_PICS) and untouched),
          f"list ok={l0.get('ok')} exists={l0.get('exists')}; generate ok={g.get('ok')} {g.get('error') or ''} "
          f"srcs={[p.get('src') for p in gpics]}; untouched={untouched}")
    check("pb", "Refresh list takes captions back from the text (a draft; nothing written)",
          bool(r.get("ok") and r.get("updated") == len(gpics) and untouched and
               [p.get("caption", "") for p in r.get("pics", [])] == [p.get("caption", "") for p in gpics]),
          f"ok={r.get('ok')} {r.get('error') or ''} updated={r.get('updated')} missing={r.get('missing')}")

    # pc: Save writes the list exactly as PTXprint's own savePics (Piclist.out); edit + add + delete; a
    # line PTXprint can't read is kept
    s1 = save(c, gpics)
    first = piclist(c)
    with open(os.path.join(c, "shared", "ptxprint", "Default", f"{PROJECT}-Default.piclist"), "ab") as f:
        f.write(b"BADLINE\n")
    l1 = listing(c)
    edited = [dict(p) for p in gpics]
    edited[1]["scale"] = "0.6"
    edited[1]["caption"] = "Edited caption"
    del edited[2]
    edited.append({"anchor": "JHN 3.16", "src": "AB02863b.jpg", "size": "span", "pgpos": "b", "caption": "Added"})
    before2 = file_states(c)
    s2 = save(c, edited, l1.get("base", ""))
    second = piclist(c)
    changed = changed_files(before2, file_states(c))
    ref1 = fresh("ref1")
    rr1 = pic_reference(ref1, gpics)
    ref2 = fresh("ref2")
    with open(os.path.join(ref2, "shared", "ptxprint", "Default", f"{PROJECT}-Default.piclist"), "wb") as f:
        f.write((first or b"") + b"BADLINE\n")
    rr2 = pic_reference(ref2, edited)
    check("pc", "Save writes the picture list byte for byte as PTXprint's own savePics (Piclist.out): the generated "
                "list, then edit + add + delete; a line PTXprint can't read is kept; nothing else written",
          bool(s1.get("ok") and s2.get("ok") and first and first == piclist(ref1) and second == piclist(ref2)
               and b"% Unreadable: BADLINE" in (second or b"") and l1.get("unreadable") == ["BADLINE"]
               and changed == [f"shared/ptxprint/Default/{PROJECT}-Default.piclist"]),
          f"save1 ok={s1.get('ok')} {s1.get('error') or ''} save2 ok={s2.get('ok')} {s2.get('error') or ''} "
          f"same1={first == piclist(ref1)} same2={second == piclist(ref2)} ref={rr1[:120]}/{rr2[:120]} "
          f"unreadable={l1.get('unreadable')} changed={changed}")

    # pd: the Checklist: publication checks into picChecks.txt only, picture-wide ones and the credit into
    # picInfo.txt only, each as PTXprint's PicChecks writes them
    l2 = listing(c)
    vals = dict(l2.get("checks", {}).get("cn01673") or {})
    pub_only = dict(vals, fcb_pubusage="Clarification", c_pubApproved=True, t_pubInits="MT",
                    t_pubApprDate="2026-12-03", r_pubapprove="scopeThis", txbf_picNotes="Line one\nLine two")
    b3 = file_states(c)
    s3 = save(c, None, checks={"cn01673": pub_only}, project_base=l2.get("projectBase"),
              shared_base=l2.get("sharedBase"))
    ch3 = changed_files(b3, file_states(c))
    l3 = listing(c)
    wide = dict(l3.get("checks", {}).get("cn01673") or {}, r_picclear="yes", r_picreverse="never",
                l_piccredit="© DCC", t_piccreditbox="tl,90,")
    b4 = file_states(c)
    s4 = save(c, None, checks={"cn01673": wide}, project_base=l3.get("projectBase"),
              shared_base=l3.get("sharedBase"))
    ch4 = changed_files(b4, file_states(c))
    ref3 = fresh("ref3")
    shutil.copy2(os.path.join(c, "shared", "ptxprint", "Default", f"{PROJECT}-Default.piclist"),
                 os.path.join(ref3, "shared", "ptxprint", "Default"))
    rr3 = pic_reference(ref3, edited, {"cn01673": wide})
    same_pub = shared(c, "Default", "picChecks.txt") == shared(ref3, "Default", "picChecks.txt")
    same_info = shared(c, "picInfo.txt") == shared(ref3, "picInfo.txt")
    back = listing(c).get("checks", {}).get("cn01673", {})
    check("pd", "Checklist: publication checks go to picChecks.txt only, picture-wide checks and the credit to "
                "picInfo.txt only, each as PTXprint's PicChecks writes them, and read back",
          bool(s3.get("ok") and s4.get("ok") and ch3 == ["shared/ptxprint/Default/picChecks.txt"]
               and ch4 == ["shared/ptxprint/picInfo.txt"] and same_pub and same_info
               and back.get("r_picreverse") == "never" and back.get("txbf_picNotes") == "Line one\nLine two"
               and back.get("c_pubApproved") is True),
          f"s3 ok={s3.get('ok')} {s3.get('error') or ''} changed={ch3}; s4 ok={s4.get('ok')} "
          f"{s4.get('error') or ''} changed={ch4}; same picChecks={same_pub} picInfo={same_info} ref={rr3[:120]}; "
          f"back={back}")

    # pe: a picture change changes the typeset run (the run copy's list and PTXprint's list for TeX)
    font = {"fontFamily": "Charis SIL"}
    pics_on = {"document/ifinclfigs": "True"}
    l5 = listing(c)
    cur = [p["fields"] for p in l5.get("pics", [])]
    small = [dict(p, scale="0.5") if p.get("src") == "CN01673C.JPG" else p for p in cur]
    b5 = file_states(c)
    t1 = bridge({"command": "typeset", "projectDir": c, "books": ["JHN"], "config": "Default", "overrides": font,
                 "settings": pics_on, "extras": {"pictures": {"config": "Default", "base": l5.get("base"),
                                                              "pics": small}}})
    t0 = bridge({"command": "typeset", "projectDir": c, "books": ["JHN"], "config": "Default", "overrides": font,
                 "settings": pics_on})

    def run_file(res, *parts):
        return os.path.join(res.get("workDir") or "", "projects", PROJECT, *parts)

    def tex_lists(res):
        d = run_file(res, "local", "ptxprint", "Default")
        return "".join(open(os.path.join(d, f), encoding="utf-8", errors="replace").read()
                       for f in (os.listdir(d) if os.path.isdir(d) else []) if f.endswith(".piclist"))
    rl = run_file(t1, "shared", "ptxprint", "Default", f"{PROJECT}-Default.piclist")
    run_text = open(rl, encoding="utf-8").read() if os.path.isfile(rl) else ""
    with1, without = scale_mark in tex_lists(t1), scale_mark in tex_lists(t0)
    # Include pictures was only turned on in the request: the run still gets the project's figures
    figs = os.path.isdir(os.path.join(c, "figures")) or os.path.isdir(os.path.join(c, "local", "figures"))
    got = all(os.path.isdir(run_file(t, "figures")) or os.path.isdir(run_file(t, "local", "figures"))
              for t in (t0, t1))
    no_missing = not any("could not be found" in w.get("message", "") and "figure" in w.get("message", "").lower()
                         for t in (t0, t1) for w in t.get("warnings", []))
    check("pe", "Create PDF with a picture change: the run uses it (PTXprint's list for TeX has the new scale), "
                "without it the saved list; the project is untouched",
          bool(t1.get("ok") and t0.get("ok") and scale_mark in run_text and with1 and not without
               and (got or not figs) and no_missing
               and changed_files(b5, file_states(c)) == []),
          f"with ok={t1.get('ok')} {t1.get('error') or ''} pages={t1.get('pages')}; without ok={t0.get('ok')} "
          f"pages={t0.get('pages')}; figures copied={got} (project has {figs}) warnings={[w.get('message') for w in t0.get('warnings', [])][:3]}; run list={scale_mark in run_text}; TeX lists with/without={with1}/{without}")

    # pf: refused plainly, nothing written
    b6 = file_states(c)
    stale = save(c, cur, "0" * 64)
    bad = [save(c, [dict(cur[0], anchor="")]), save(c, [dict(cur[0], caption='say "hi"')]),
           bridge({"command": "saveConfig", "projectDir": c, "config": "Default", "saveAs": "Default",
                   "extras": {"pubChecks": {"config": "Default", "checks": {"x": {"r_picclear": "maybe"}}}}})]
    check("pf", "Refused plainly with nothing written: a picture list changed by another program since it was "
                "read, an empty anchor, a double quote, a checklist value PTXprint doesn't have",
          bool(stale.get("ok") is False and "changed by another program" in (stale.get("error") or "")
               and "Error" not in (stale.get("error") or "")
               and all(b.get("ok") is False for b in bad) and "Anchor ref" in (bad[0].get("error") or "")
               and changed_files(b6, file_states(c)) == []),
          f"stale={stale.get('error')!r}; bad={[b.get('error') for b in bad]}")

    # pg: previews: a found file as a size-capped PNG, a missing one said plainly, the position preview
    th = bridge({"command": "pictureThumb", "projectDir": c, "config": "Default", "src": "CN01673C.JPG",
                 "size": 9999})
    miss = bridge({"command": "pictureThumb", "projectDir": c, "config": "Default", "src": "nosuch.jpg"})
    loc = bridge({"command": "pictureThumb", "projectDir": c, "location": {"cols": 2, "size": "col", "pgpos": "tl"}})
    png = base64.b64decode(th.get("pngBase64") or "")
    w = int.from_bytes(png[16:20], "big") if png[:8] == b"\x89PNG\r\n\x1a\n" else 0
    check("pg", "pictureThumb: a PNG of the file PTXprint finds (at most 480 px), a missing file said plainly, the "
                "position preview",
          bool(th.get("ok") and 0 < w <= 480 and miss.get("found") is False
               and "could not be found" in (miss.get("message") or "")
               and (loc.get("pngBase64") or "").startswith("iVBOR")),
          f"thumb ok={th.get('ok')} width={w}; missing={miss.get('message')!r}; location={bool(loc.get('pngBase64'))}")


def export_checks(check, pb):
    """The export folder (Documents\\Paratext exports, here DOCS), chapter ranges, Open folder, Save a
    copy, and Save storing the book choice. Projects are scratch copies; Explorer and viewers never open."""
    t = os.path.join(WORK, "export")
    shutil.rmtree(t, ignore_errors=True)
    os.makedirs(t)
    exports = os.path.join(DOCS, "Paratext exports")
    name_re = re.compile(rf"^{re.escape(PROJECT)}_RUT_\d{{4}}-\d\d-\d\d_\d{{4}}(_\d+)?\.pdf$")
    real_progress = pb.progress
    pb.progress = lambda stage, message: None       # in-process: no JSON lines in the test output
    junctions = []
    try:
        # Names (PTXprint's book numbering, so the engine's own Python)
        cases = [[["RUT"], None], [["RUT"], [2, 3]], [["RUT"], [2, 2]], [["JHN", "MAT", "LUK", "MRK"], None],
                 [["MAT", "RUT", "JHN"], None], [["MAT", "MAT"], None], [["MAT", "MAL"], None]]
        names = engine_json(f"print(json.dumps([pb.export_file_name({PROJECT!r}, b, tuple(c) if c else None, "
                            f"datetime.datetime(2026, 12, 3, 9, 5)) for b, c in {cases!r}]))")
        want = [f"{PROJECT}_{x}_2026-12-03_0905.pdf"
                for x in ("RUT", "RUT2-3", "RUT2", "MAT-JHN", "3 books", "MAT", "MAL-MAT")]
        # A range that is the whole book is the whole book (named RUT, typeset with -b RUT)
        whole = engine_json("print(json.dumps([pb.parse_chapters({'from': 1, 'to': 4}, ['RUT']), "
                            "pb.parse_chapters({'from': 1, 'to': 3}, ['RUT'])]))")
        check("bf", "export file names: one book, a chapter range, one chapter, books in a run (any order), "
                    "books not in a run, a repeated book, MAL+MAT (next to each other in canon); RUT 1-4 = whole RUT",
              names == want and whole == [None, [1, 3]], f"{names}; RUT 1-4, 1-3 -> {whole}")

        # Never overwrites: _2, _3; a failed copy leaves no temporary file
        place = os.path.join(t, "place")
        os.makedirs(place)
        src = os.path.join(t, "src.pdf")
        with open(src, "wb") as f:
            f.write(b"%PDF-1.4 new\n%%EOF\n")
        first = os.path.join(place, "a.pdf")
        with open(first, "wb") as f:
            f.write(b"old")
        got = [os.path.basename(pb.place_export(src, place, "a.pdf")) for _ in range(2)]
        kept = open(first, "rb").read() == b"old"
        real_rename = os.rename

        def refuse(a, b):
            raise PermissionError(13, "Access is denied")
        os.rename = refuse
        try:
            pb.place_export(src, place, "b.pdf")
            failed = "no error"
        except PermissionError as e:
            failed = f"PermissionError {e.strerror}"
        finally:
            os.rename = real_rename
        left = sorted(os.listdir(place))
        check("bg", "an export never overwrites (a.pdf kept; a_2.pdf, a_3.pdf), and a failed copy leaves no "
                    "temporary file", got == ["a_2.pdf", "a_3.pdf"] and kept and failed.startswith("PermissionError")
              and left == ["a.pdf", "a_2.pdf", "a_3.pdf"], f"made {got}; a.pdf kept={kept}; failed: {failed}; folder={left}")

        # Windows' own Documents folder: found, only read
        real_docs = pb.known_documents_folder()
        real_exports = os.path.join(real_docs, "Paratext exports")
        had = os.path.exists(real_exports)
        st = os.stat(real_docs).st_mtime_ns
        again = pb.known_documents_folder()
        check("bh", "Windows' Documents folder (shell known folder) is found and only read; tests use the "
                    "stand-in", os.path.isdir(real_docs) and again == real_docs and os.path.exists(real_exports) == had
              and os.stat(real_docs).st_mtime_ns == st and pb.documents_dir() == os.path.abspath(DOCS),
              f"Documents={real_docs!r} (Paratext exports there: {had}); in tests: {pb.documents_dir()}")

        # Never exports into Paratext's projects folder, a project, or the work folder (links resolved)
        home = os.path.join(t, "home")
        fake_root = os.path.join(home, ".paratext-10-studio", "projects", "Paratext 9 Projects")
        fake_prj = os.path.join(t, "elsewhere", "ABC")
        other_root = os.path.join(t, "My Paratext Projects")
        not_prj = os.path.join(DOCS, "has-other-settings")
        for d in (fake_root, fake_prj, other_root, not_prj):
            os.makedirs(d)
        with open(os.path.join(fake_prj, "Settings.xml"), "w", encoding="utf-8") as f:
            f.write("<ScriptureText>\n  <Name>ABC</Name>\n</ScriptureText>\n")
        with open(os.path.join(not_prj, "Settings.xml"), "w", encoding="utf-8") as f:
            f.write("<settings app='another program'/>\n")      # not Paratext's: no reason to refuse
        real_root, real_known = pb.default_projects_root, pb.known_documents_folder
        pb.default_projects_root = lambda: fake_root
        try:
            to_home = make_junction(os.path.dirname(fake_root), os.path.join(t, "docs-home"))
            to_prj = make_junction(fake_prj, os.path.join(t, "docs-prj"))
            to_work = make_junction(WORK, os.path.join(DOCS, "docs-work"))
            junctions.extend([to_home, to_prj, to_work])
            whys = [pb.write_folder_problem(os.path.join(p, "Paratext exports", PROJECT), WORK) for p in (
                os.path.dirname(fake_root), os.path.join(fake_prj, "docs"), to_home, to_prj, WORK, to_work, DOCS,
                not_prj)]
            # The folder holding the request's project counts as a projects folder too
            whys.append(pb.write_folder_problem(os.path.join(other_root, "exports"), WORK,
                                                os.path.join(other_root, "ABC")))
            os.environ[DOCS_ENV] = to_prj
            res = pb.export_pdf(src, PROJECT, ["RUT"], None, WORK)
            os.environ[DOCS_ENV] = os.path.join(t, "no such Documents")
            res_missing = pb.export_pdf(src, PROJECT, ["RUT"], None, WORK)
            del os.environ[DOCS_ENV]

            def unknown():
                raise OSError("Windows could not say where the Documents folder is (error 0x80070002)")
            pb.known_documents_folder = unknown
            res_unknown = pb.export_pdf(src, PROJECT, ["RUT"], None, WORK)
        finally:
            pb.default_projects_root, pb.known_documents_folder = real_root, real_known
            os.environ[DOCS_ENV] = DOCS
        made = [p for p in (os.path.join(fake_prj, "Paratext exports"), os.path.join(t, "no such Documents"))
                if os.path.exists(p)]
        prefix = "The PDF was made, but it could not be put in Documents\\Paratext exports:"
        check("bi", "export refused inside the projects folder, a project (Paratext's Settings.xml), a junction "
                    "into either, the work folder or a junction to it, the folder holding the request's project; "
                    "Documents missing or unknown: exportError, nothing made",
              [bool(w) for w in whys] == [True, True, True, True, True, True, False, False, True]
              and "projects" in whys[0] and "Paratext project" in whys[1] and "projects" in whys[2]
              and "Paratext project" in whys[3] and "work folder" in whys[4] and "work folder" in whys[5]
              and "projects" in whys[8]
              and "exportPath" not in res and res.get("exportError", "").startswith(prefix)
              and "Paratext project" in res.get("exportError", "")
              and res_missing.get("exportError", "").startswith(prefix) and "doesn't exist" in res_missing["exportError"]
              and res_missing.get("documentsDir") == os.path.join(t, "no such Documents")
              and res_unknown.get("exportError", "").startswith(prefix) and "documentsDir" not in res_unknown
              and "exportPath" not in res_missing and "exportPath" not in res_unknown and not made,
              f"{whys}; through a junction into a project: {res.get('exportError')!r}; Documents missing: "
              f"{res_missing.get('exportError')!r}; unknown: {res_unknown}; made={made}")

        # typeset on FIXTURE: the export is the PDF; a second in the same minute gets a later _N (the
        # first free one: an earlier export in that minute, e.g. a retry's, may already take a number)
        def minute_and_n(name):
            m = re.match(r"^(.*_\d{4}-\d\d-\d\d_\d{4})(?:_(\d+))?\.pdf$", name)
            return (m.group(1), int(m.group(2) or 1)) if m else (name, 0)
        for _ in range(3):
            r1 = bridge({"command": "typeset", "projectDir": FIXTURE, "books": ["RUT"], "config": "Default",
                         "overrides": {"fontFamily": "Nirmala UI"}})
            r2 = bridge({"command": "typeset", "projectDir": FIXTURE, "books": ["RUT"], "config": "Default",
                         "overrides": {"fontFamily": "Nirmala UI"}})
            n1, n2 = r1.get("exportName", ""), r2.get("exportName", "")
            if minute_and_n(n1)[0] == minute_and_n(n2)[0]:
                break       # same minute (else the minute turned between them: try again)
        (minute1, k1), (minute2, k2) = minute_and_n(n1), minute_and_n(n2)
        same = (os.path.isfile(r1.get("exportPath", "")) and os.path.isfile(r1.get("pdfPath", ""))
                and open(r1["exportPath"], "rb").read() == open(r1["pdfPath"], "rb").read())
        folder = os.path.join(exports, PROJECT)
        check("bj", "typeset exports the PDF to Documents\\Paratext exports\\<project> (same bytes, "
                    "<project>_RUT_<date>_<time>.pdf); a second in the same minute gets a later _N",
              r1.get("ok") and same and name_re.match(n1) and name_re.match(n2) and minute1 == minute2
              and k2 > k1
              and r1.get("exportDir") == folder and r1.get("documentsDir") == DOCS
              and os.path.basename(r1["exportPath"]) == n1 and "exportError" not in r1,
              f"{n1!r} then {n2!r}; same bytes={same}; exportDir={r1.get('exportDir')!r} "
              f"documentsDir={r1.get('documentsDir')!r} error={r1.get('exportError') or r1.get('error')!r}")

        # Chapter ranges for one book
        rc = bridge({"command": "typeset", "projectDir": FIXTURE, "books": ["RUT"], "config": "Default",
                     "overrides": {"fontFamily": "Nirmala UI"}, "chapters": {"from": 2, "to": 3}})
        rs = bridge({"command": "typeset", "projectDir": FIXTURE, "books": ["RUT"], "config": "Default",
                     "overrides": {"fontFamily": "Nirmala UI"}, "chapters": {"from": 2, "to": 2}})
        rw = bridge({"command": "typeset", "projectDir": FIXTURE, "books": ["RUT"], "config": "Default",
                     "overrides": {"fontFamily": "Nirmala UI"}, "chapters": {"from": 1, "to": 4}})
        bad = [bridge({"command": "typeset", "projectDir": FIXTURE, "books": b, "chapters": c}) for b, c in (
            (["RUT", "JON"], {"from": 1, "to": 2}), (["RUT"], {"from": 3, "to": 2}), (["RUT"], {"from": 0, "to": 2}),
            (["RUT"], {"from": "2", "to": 3}), (["RUT"], {"from": 1, "to": 1000}), (["RUT"], [2, 3]),
            (["RUT"], {"from": 2, "to": 5}))]
        pages = (r1.get("pages") or 0, rc.get("pages") or 0, rs.get("pages") or 0, rw.get("pages") or 0)
        texts = [sfm_chapters(r) for r in (r1, rc, rs, rw)]
        check("bk", "chapters 2-3 of RUT (PTXprint's -b \"RUT 2-3\") typeset only those chapters: the text XeTeX "
                    "got has \\c 2 and \\c 3 only, fewer pages, named …_RUT2-3_…; chapter 2 alone fewer still "
                    "(…_RUT2_…); 1-4 is the whole book (…_RUT_…); two books, bad numbers or past the last chapter "
                    "refused plainly",
              rc.get("ok") and rs.get("ok") and rw.get("ok") and pages[0] > pages[1] > pages[2] > 0
              and pages[3] == pages[0] and texts == [["1", "2", "3", "4"], ["2", "3"], ["2"], ["1", "2", "3", "4"]]
              and "_RUT2-3_" in rc.get("exportName", "") and "_RUT2_" in rs.get("exportName", "")
              and name_re.match(rw.get("exportName", ""))
              and all(b.get("ok") is False and b.get("error") and "Traceback" not in b.get("error", "")
                      for b in bad) and "one book" in bad[0].get("error", "")
              and bad[6].get("error") == "RUT has 4 chapters: choose chapters from 1 to 4.",
              f"pages whole/2-3/2/1-4 = {pages}; \\c in the text: {texts}; names {rc.get('exportName')!r} "
              f"{rs.get('exportName')!r} {rw.get('exportName')!r}; refused: {[b.get('error') for b in bad]}")

        # openPdf: export PDFs too; not other files in Documents
        os.makedirs(folder, exist_ok=True)
        exp_pdf = os.path.join(folder, "x.pdf")
        with open(exp_pdf, "wb") as f:
            f.write(b"%PDF-1.4\n%%EOF\n")
        loose = os.path.join(DOCS, "loose.pdf")
        sibling = os.path.join(DOCS, "Paratext exports2", "x.pdf")
        for p in (loose, sibling):
            os.makedirs(os.path.dirname(p), exist_ok=True)
            shutil.copy2(exp_pdf, p)
        real_start, opened = pb.STARTFILE, []
        pb.STARTFILE = lambda path, op=None: opened.append((path, op))
        try:
            ok_open = pb.cmd_open_pdf({"pdfPath": exp_pdf, "workDir": WORK}) == {}
            ok_print = pb.cmd_open_pdf({"pdfPath": exp_pdf, "workDir": WORK, "print": True}) == {}
            refused = [bridge_error(pb.cmd_open_pdf, {"pdfPath": p, "workDir": WORK}) for p in (
                loose, sibling, os.path.join(exports, "..", "loose.pdf"))]
            gone = bridge_error(pb.cmd_open_pdf, {"pdfPath": os.path.join(folder, "gone.pdf"), "workDir": WORK})
        finally:
            pb.STARTFILE = real_start
        check("bl", "openPdf (and Print…) open a PDF in Documents\\Paratext exports; other PDFs in Documents, a "
                    "look-alike folder and a path climbing out are refused; a deleted export says so",
              ok_open and ok_print and opened == [(os.path.realpath(exp_pdf), None)] * 2
              and all(e and "only works with PDFs it made" in e for e in refused) and gone and "no longer in" in gone,
              f"opened={opened}; refused={refused}; deleted: {gone!r}")

        # openFolder: the exact path (commas too) to the shell call; else the folder; else plain English
        comma = os.path.join(folder, "a, b")
        os.makedirs(comma, exist_ok=True)
        comma_pdf = os.path.join(comma, "x, y.pdf")
        shutil.copy2(exp_pdf, comma_pdf)
        real_select, selected, started = pb.SELECT_IN_FOLDER, [], []
        pb.SELECT_IN_FOLDER = selected.append
        pb.STARTFILE = lambda path, op=None: started.append(path)
        try:
            ok_sel = [pb.cmd_open_folder({"pdfPath": p, "workDir": WORK}) == {}
                      for p in (comma_pdf, rw.get("pdfPath") or exp_pdf)]
            outside = bridge_error(pb.cmd_open_folder, {"pdfPath": loose, "workDir": WORK})
            n_sel = len(selected)

            def no_shell(path):
                raise OSError("no shell")
            pb.SELECT_IN_FOLDER = no_shell
            fell_back = pb.cmd_open_folder({"pdfPath": comma_pdf, "workDir": WORK}) == {}

            def no_start(path, op=None):
                raise OSError(22, "No application")
            pb.STARTFILE = no_start
            nothing = bridge_error(pb.cmd_open_folder, {"pdfPath": comma_pdf, "workDir": WORK})
        finally:
            pb.SELECT_IN_FOLDER, pb.STARTFILE = real_select, real_start
        check("bm", "openFolder selects the PDF via the shell call with its exact real path (a folder with a "
                    "comma too); refuses other files; falls back to opening the folder, then says where it is",
              all(ok_sel) and selected == [os.path.realpath(comma_pdf), os.path.realpath(rw.get("pdfPath") or exp_pdf)]
              and outside and "only works with PDFs it made" in outside and n_sel == 2 and fell_back
              and started == [os.path.realpath(comma)] and nothing and os.path.realpath(comma) in nothing,
              f"selected={selected}; refused={outside!r}; fallback opened {started}; neither: {nothing!r}")

        # copyPdf (Save a copy…) through the bridge: success, exists, replace
        src_pdf = r1.get("exportPath") or exp_pdf
        dest = os.path.join(DOCS, "Saved copies")
        os.makedirs(dest, exist_ok=True)
        c1 = bridge({"command": "copyPdf", "pdfPath": src_pdf, "target": os.path.join(dest, "Ruth draft")})
        c2 = bridge({"command": "copyPdf", "pdfPath": src_pdf, "target": dest})
        c3 = bridge({"command": "copyPdf", "pdfPath": exp_pdf, "target": os.path.join(dest, "Ruth draft.pdf")})
        c4 = bridge({"command": "copyPdf", "pdfPath": exp_pdf, "target": os.path.join(dest, "Ruth draft.pdf"),
                     "replace": True})
        draft = os.path.join(dest, "Ruth draft.pdf")
        src_bytes = open(src_pdf, "rb").read()
        check("bn", "copyPdf saves a copy (.pdf added; into a folder by the PDF's own name); an existing file "
                    "gives exists:true; replace:true replaces it; no temporary files left",
              c1.get("ok") and c1.get("savedPath") == draft and c2.get("ok")
              and c2.get("savedPath") == os.path.join(dest, os.path.basename(src_pdf))
              and open(c2["savedPath"], "rb").read() == src_bytes
              and c3.get("ok") is False and c3.get("exists") is True and c3.get("error") ==
              "There is already a file called “Ruth draft.pdf” in that folder."
              and c4.get("ok") and open(draft, "rb").read() == open(exp_pdf, "rb").read()
              and not [n for n in os.listdir(dest) if n.endswith(".tmp")],
              f"{c1.get('savedPath') or c1.get('error')!r}; {c2.get('savedPath') or c2.get('error')!r}; "
              f"exists: {c3.get('exists')} {c3.get('error')!r}; replace: {c4.get('ok')} {c4.get('error')!r}; "
              f"in folder: {sorted(os.listdir(dest))}")

        # copyPdf refusals (in-process)
        prj_copy = scratch_copy(os.path.join(t, "projects", PROJECT))
        into_prj = junctions.append(make_junction(os.path.join(prj_copy, "shared"), os.path.join(DOCS, "linked"))) \
            or junctions[-1]
        targets = [
            os.path.join(prj_copy, "x.pdf"),                        # a project folder
            os.path.join(into_prj, "x.pdf"),                        # a junction into one
            "\\\\?\\" + os.path.join(dest, "x.pdf"),                # verbatim path
            "\\\\.\\" + os.path.join(dest, "x.pdf"),                # device path
            os.path.join(dest, "x.pdf:hidden"),                     # alternate data stream
            os.path.join(dest, "CON.pdf"),                          # device name
            os.path.join(dest, "lpt1"),
            os.path.join(dest, "no such folder", "x.pdf"),
            "x.pdf",                                                # relative
            "C:x.pdf",                                              # drive-relative
            os.path.join(dest, "x?.pdf"),
            os.path.join(dest, "x."),
            os.path.join(dest, "x" * 1001),
            draft,                                                  # the PDF itself (as the source below)
            "",
            None]
        errs = []
        for tg in targets:
            source = draft if tg == draft else exp_pdf
            if tg == draft:
                shutil.copy2(exp_pdf, os.path.join(folder, "Ruth draft.pdf"))
                source = os.path.join(folder, "Ruth draft.pdf")
                tg = os.path.join(folder, "Ruth draft")
            errs.append(bridge_error(pb.cmd_copy_pdf, {"pdfPath": source, "target": tg, "workDir": WORK,
                                                       "replace": True}))
        not_pdf = bridge_error(pb.cmd_copy_pdf, {"pdfPath": os.path.join(prj_copy, "Settings.xml"),
                                                 "target": dest, "workDir": WORK})
        written = [n for n in os.listdir(prj_copy) if n.lower().endswith(".pdf")] + \
            [n for n in os.listdir(os.path.join(prj_copy, "shared")) if n.lower().endswith(".pdf")]
        want = ["Paratext project", "Paratext project", "special Windows path", "special Windows path", "colon",
                "device", "device", "doesn't exist", "full path", "full path", "characters", "end with a dot",
                "too long", "PDF itself", "Type where", "Type where"]
        check("bo", "copyPdf refuses a project folder, a junction into one, \\\\?\\ and \\\\.\\ paths, a stream "
                    "(:), device names, a missing folder, relative paths, bad characters, a trailing dot, an "
                    "over-long path, the PDF itself and a non-PDF source, in plain English; nothing written",
              all(e and w in e and "Traceback" not in e for e, w in zip(errs, want)) and len(errs) == len(want)
              and not_pdf == "That is not a PDF." and not written
              and sorted(os.listdir(dest)) == sorted(["Ruth draft.pdf", os.path.basename(src_pdf)]),
              " | ".join(repr(e) for e in errs) + f" | non-PDF: {not_pdf!r}; PDFs in project: {written}")

        # Save stores the book choice in PTXprint's own keys (a scratch copy of FIXTURE)
        cfg = os.path.join(prj_copy, "shared", "ptxprint")
        before = file_states(prj_copy)
        s1 = bridge({"command": "saveConfig", "projectDir": prj_copy, "config": "Default", "saveAs": "Default",
                     "bookChoice": {"scope": "single", "book": "RUT", "chapterFrom": 2, "chapterTo": 3}})
        after1 = file_states(prj_copy)
        c = read_ini(os.path.join(cfg, "Default", "ptxprint.cfg"))
        single = [c.get("project", "bookscope", fallback=None), c.get("project", "book", fallback=None),
                  c.get("document", "chapfrom", fallback=None), c.get("document", "chapto", fallback=None)]
        s2 = bridge({"command": "saveConfig", "projectDir": prj_copy, "config": "Default", "saveAs": "Gospel",
                     "bookChoice": {"scope": "multiple", "books": ["MAT", "RUT"]}})
        after2 = file_states(prj_copy)
        g = read_ini(os.path.join(cfg, "Gospel", "ptxprint.cfg"))
        multiple = [g.get("project", "bookscope", fallback=None), g.get("project", "booklist", fallback=None)]
        written = (changed_files(before, after1), changed_files(after1, after2))
        lc = bridge({"command": "listConfigs", "projectDir": prj_copy})
        vals = {x["name"]: x.get("values", {}) for x in lc.get("configs", [])}
        sbooks = {x["name"]: (x.get("settings") or {}).get("books") for x in lc.get("configs", [])}
        listed = [vals.get("Default", {}).get(k) for k in ("project/bookscope", "project/book", "document/chapfrom",
                                                           "document/chapto")]
        ty = bridge({"command": "typeset", "projectDir": prj_copy, "books": ["RUT"], "config": "Gospel",
                     "overrides": {"fontFamily": "Nirmala UI"}})
        # A typeset's books (PTXprint's -b) win over the saved one-book choice with chapters 2-3
        tw = bridge({"command": "typeset", "projectDir": prj_copy, "books": ["RUT"], "config": "Default",
                     "overrides": {"fontFamily": "Nirmala UI"}})
        tw_text = sfm_chapters(tw)
        chapters = lc.get("chapters") or {}
        check("bq", "a configuration saved with one book and chapters (RUT 2-3), typeset with books [RUT] and no "
                    "chapters, prints the whole book (PTXprint's -b wins): \\c 1-4 in the text, as many pages as "
                    "whole RUT; the saved configuration still typesets",
              s1.get("ok") and tw.get("ok") and tw_text == ["1", "2", "3", "4"] and tw.get("pages") == pages[0]
              and name_re.match(tw.get("exportName", "")),
              f"saved {single}; typeset ok={tw.get('ok')} {tw.get('error') or ''} pages={tw.get('pages')} "
              f"(whole RUT {pages[0]}); \\c in the text: {tw_text}; {tw.get('exportName')!r}")
        canon = ["GEN", "EXO", "LEV", "DEU"]
        check("br", "listConfigs gives each book's chapter count from PTXprint's table, in canon order "
                    "(OT, NT, deuterocanon, then peripherals; FRT 0, XXA 999)",
              list(chapters)[:4] == canon and chapters.get("RUT") == 4 and chapters.get("MAT") == 28
              and list(chapters)[-5:] == ["TOB", "XXA", "FRT", "BAK", "GLO"] and chapters.get("FRT") == 0
              and chapters.get("XXA") == 999 and list(chapters).index("MAL" if "MAL" in chapters else "JON")
              < list(chapters).index("MAT") and len(chapters) == len([n for n in os.listdir(prj_copy)
                                                                     if n.upper().endswith(".SFM")]),
              f"{len(chapters)} books: {chapters}")
        before = file_states(prj_copy)
        bad_save = [bridge({"command": "saveConfig", "projectDir": prj_copy, "config": "Default", "saveAs": "Default",
                            "bookChoice": b}) for b in (
            {"scope": "all"}, {"scope": "single", "book": "RU1T", "chapterFrom": 1, "chapterTo": 2},
            {"scope": "single", "book": "RUT", "chapterFrom": 3, "chapterTo": 2},
            {"scope": "single", "book": "RUT"}, {"scope": "multiple", "books": []},
            {"scope": "multiple", "books": ["MAT", "mat2"]}, ["RUT"],
            {"scope": "single", "book": "RUT", "chapterFrom": 1, "chapterTo": 5})]
        check("bp", "Save stores the book choice as PTXprint's Save does (project/bookscope, book, booklist, "
                    "document/chapfrom, chapto: one book + chapters; several books), writing only "
                    "shared/ptxprint/<name>/; listConfigs returns it (settings.books = the one book); the saved "
                    "configurations typeset; a bad book choice is refused plainly and writes nothing",
              s1.get("ok") and single == ["single", "RUT", "2", "3"] and listed == single
              and s2.get("ok") and multiple == ["multiple", "MAT RUT"] and ty.get("ok")
              and written[0] and all(k.startswith("shared/ptxprint/Default/") for k in written[0])
              and written[1] and all(k.startswith("shared/ptxprint/Gospel/") for k in written[1])
              and sbooks.get("Default") == ["RUT"] and sbooks.get("Gospel") == ["MAT", "RUT"]
              and all(b.get("ok") is False and b.get("error") and "Traceback" not in b.get("error", "")
                      for b in bad_save) and changed_files(before, file_states(prj_copy)) == [],
              f"single={single} listed={listed}; multiple={multiple}; written {written}; settings.books={sbooks}; "
              f"typeset Gospel ok={ty.get('ok')} {ty.get('error') or ''}; "
              f"refused: {[b.get('error') for b in bad_save]}")

        # bs: books PTXprint counts no chapters in (TestProj: FRT 0; XXA, BAK, GLO 999): no chapter range; Save
        # stores the whole book with PTXprint's defaults, 1 to 999
        no_range = [bridge({"command": "typeset", "projectDir": prj_copy, "books": [b],
                            "chapters": {"from": 1, "to": 2}}) for b in ("FRT", "GLO")]
        whole = {}
        for name, book in (("Front", "FRT"), ("Words", "GLO")):
            before = file_states(prj_copy)
            r = bridge({"command": "saveConfig", "projectDir": prj_copy, "config": "Default", "saveAs": name,
                        "bookChoice": {"scope": "single", "book": book, "chapterFrom": 1, "chapterTo": 999}})
            c = read_ini(os.path.join(cfg, name, "ptxprint.cfg"))
            whole[name] = (r.get("ok") or r.get("error"), [
                c.get("project", "bookscope", fallback=None), c.get("project", "book", fallback=None),
                c.get("document", "chapfrom", fallback=None), c.get("document", "chapto", fallback=None)],
                all(k.startswith(f"shared/ptxprint/{name}/") for k in changed_files(before, file_states(prj_copy))))
        before = file_states(prj_copy)
        fs_bad = bridge({"command": "saveConfig", "projectDir": prj_copy, "config": "Default", "saveAs": "Default",
                         "bookChoice": {"scope": "single", "book": "FRT", "chapterFrom": 2, "chapterTo": 3}})
        bad_written = changed_files(before, file_states(prj_copy))
        # The saved choice typesets: no books in the request, so the configuration's (the whole of GLO;
        # FRT alone has nothing PTXprint prints)
        ft = bridge({"command": "typeset", "projectDir": prj_copy, "config": "Words",
                     "overrides": {"fontFamily": "Nirmala UI"}})
        no_ch = [f"{b} has no chapters to choose from: PTXprint always makes the whole book." for b in ("FRT", "GLO")]
        check("bs", "books with no chapters to choose from (FRT 0, GLO 999 in PTXprint's table): a chapter range is "
                    "refused plainly; Save stores the whole book as 1 to 999 (another range refused, nothing "
                    "written); a configuration saved so typesets the whole book",
              chapters.get("FRT") == 0 and chapters.get("GLO") == 999
              and [r.get("error") for r in no_range] == no_ch and all(r.get("ok") is False for r in no_range)
              and whole == {"Front": (True, ["single", "FRT", "1", "999"], True),
                            "Words": (True, ["single", "GLO", "1", "999"], True)}
              and fs_bad.get("ok") is False and fs_bad.get("error") == no_ch[0] and bad_written == []
              and ft.get("ok") and "_GLO_" in ft.get("exportName", ""),
              f"chapters refused: {[r.get('error') for r in no_range]}; saved {whole}; FRT 2-3 refused: "
              f"{fs_bad.get('error')!r} (written {bad_written}); typeset Words ok={ft.get('ok')} "
              f"{ft.get('exportName') or ft.get('error')!r} pages={ft.get('pages')}")

        # bt: Save a copy… typed paths: Windows' "Copy as path" quotes; a path ending in \ or / is a folder
        typed = os.path.join(DOCS, "Typed paths")
        os.makedirs(typed, exist_ok=True)
        missing = os.path.join(typed, "No such")
        q1 = pb.cmd_copy_pdf({"pdfPath": exp_pdf, "target": '  "' + os.path.join(typed, "Quoted") + '"  ',
                              "workDir": WORK})
        q2 = pb.cmd_copy_pdf({"pdfPath": exp_pdf, "target": '"' + typed + '\\"', "workDir": WORK})
        folder_errs = [bridge_error(pb.cmd_copy_pdf, {"pdfPath": exp_pdf, "target": tg, "workDir": WORK})
                       for tg in (missing + "\\", missing + "/", '"' + missing + '\\"')]
        made = sorted(os.listdir(typed))
        check("bt", "copyPdf: a path in double quotes (Copy as path) works; a path ending in \\ or / to a folder "
                    "that doesn't exist is refused, not saved as <folder>.pdf",
              q1.get("savedPath") == os.path.join(typed, "Quoted.pdf")
              and q2.get("savedPath") == os.path.join(typed, "x.pdf")
              and all(e == f"That folder doesn't exist: {missing}. Type a folder that exists." for e in folder_errs)
              and made == ["Quoted.pdf", "x.pdf"],
              f"quoted: {q1}; quoted folder: {q2}; refused: {folder_errs}; in folder: {made}")

        # bu: a stopped run's temporary files in the export folder: only stale *.ptxexport-<hex>.tmp go
        stale = os.path.join(folder, "old.pdf.ptxexport-0123456789abcdef.tmp")
        fresh = os.path.join(folder, "new.pdf.ptxexport-fedcba9876543210.tmp")
        others = [os.path.join(folder, n) for n in ("a.pdf.ptxexport-xyz.tmp", "keep.tmp",
                                                     "a.pdf.ptxcopy-0123456789abcdef.tmp")]
        stale_dir = os.path.join(folder, "d.pdf.ptxexport-00112233445566aa.tmp")
        os.makedirs(stale_dir, exist_ok=True)
        for p in [stale, fresh] + others:
            with open(p, "wb") as f:
                f.write(b"x")
        old = time.time() - 11 * 60
        for p in [stale, stale_dir] + others:
            os.utime(p, (old, old))
        # In the engine's Python: the export's name needs PTXprint's book table
        swept = engine_json("pb.progress = lambda s, m: None\n"
                            f"print(json.dumps(pb.export_pdf({src!r}, {PROJECT!r}, ['RUT'], None, {WORK!r})))")
        kept = [os.path.exists(p) for p in [fresh, stale_dir] + others]
        check("bu", "an export removes temporary files a stopped run left in the export folder "
                    "(*.ptxexport-<hex>.tmp over 10 minutes old) and nothing else",
              swept.get("exportPath") and not os.path.exists(stale) and all(kept),
              f"exported {swept.get('exportName') or swept.get('exportError')!r}; stale gone: "
              f"{not os.path.exists(stale)}; kept (fresh, folder, others): {kept}")
        for p in [fresh] + others:
            remove_quietly_test(p)
        shutil.rmtree(stale_dir, ignore_errors=True)
    finally:
        pb.progress = real_progress
        for j in junctions:
            if os.path.lexists(j):
                os.rmdir(j)     # the junction only



# ---------------------------------------------------------------- the style editor

STY_OPS = [{"op": "set", "marker": "s1", "control": "c_styFaceItalic", "value": True},
           {"op": "set", "marker": "s1", "control": "s_styFontSize", "value": 1.2},
           {"op": "set", "marker": "s1", "control": "col_styColor", "value": "rgb(28,113,216)"},
           {"op": "set", "marker": "f", "control": "t_styCallerStyle", "value": "v"}]
# The same edit made directly with PTXprint's StyleEditor (the values its widgets give), then its own
# writers (saveStyles, writeConfig)
STY_REFERENCE = """
fref = view.get("bl_fontR").copy()
fref.isItalic = True
se = view.styleEditor
se.setval("s1", "Italic", True)
se.setval("s1", "font", fref)
se.setval("s1", "FontSize", "1.2")
se.setval("s1", "Color", "x1C71D8")
se.setval("f", "CallerStyle", "v")
view.saveStyles(force=True)
view.writeConfig(force=True)
"""
# Every style as PTXprint's own reader loads it (stylesheets and ptxprint.sty merged)
STY_DUMP = """
se = view.styleEditor
result = {m: {k: str(v) for k, v in se.asStyle(m).items() if not k.startswith(" ")} for m in se.allStyles()}
"""


def sty_text(path):
    with open(path, encoding="utf-8", errors="replace") as f:
        return f.read()


def sty_blocks_of(path):
    text = sty_text(path) if os.path.isfile(path) else ""
    parts = re.split(r"(?m)^(?=\\Marker\s)", text)
    return {re.match(r"\\Marker\s+(\S+)", p).group(1): p.strip() for p in parts[1:]}


def ptxprint_run(pdir, code):
    """PTXprint itself (headless, its own start-up) on a scratch copy: `code` with `view`, nothing else.
    Returns what `code` puts in `result`, or the error text."""
    state = os.path.join(WORK, "styles", "refstate")
    os.makedirs(state, exist_ok=True)
    driver = ("import json, sys\nsys.dont_write_bytecode = True\n"
              f"sys.path.insert(0, {os.path.join(ENGINE, 'bridge')!r})\n"
              "import headless\nheadless.install_gi_stub()\nheadless.add_ptxprint_path()\n"
              "import cmd_styles\nresult = {'ok': True}\n"
              f"view = cmd_styles.open_view({pdir!r}, 'Default', headless.MACROS_DIR)\n" + code +
              "\nprint('\\n' + json.dumps(result, ensure_ascii=False))\n")
    env = dict(clean_env(), APPDATA=state, LOCALAPPDATA=state, TEMP=state, TMP=state)
    p = subprocess.run([PY, "-I", "-X", "utf8", "-c", driver], capture_output=True, env=env, timeout=300,
                       cwd=state)
    out = p.stdout.decode("utf-8", "replace").strip().splitlines()
    try:
        return json.loads(out[-1])
    except (IndexError, ValueError):
        return p.stderr.decode("utf-8", "replace")[-800:]


def styles_checks(check):
    """The Styles tab: listStyles, markersInBooks, the styles applier on a typeset run and on Save
    (PTXprint's own saveStyles, byte for byte), Reset, Add/Del, reload. Scratch copies only."""
    t = os.path.join(WORK, "styles")
    shutil.rmtree(t, ignore_errors=True)

    def fresh(name):
        return scratch_copy(os.path.join(t, name, "projects", PROJECT))

    sty_rel = "shared/ptxprint/Default/ptxprint.sty"
    font = {"fontFamily": "Charis SIL"}

    # sa: listStyles: PTXprint's categories in its order, every style with its stylesheet values
    c = fresh("list")
    before = file_states(c)
    r = bridge({"command": "listStyles", "projectDir": c, "config": "Default"})
    by = {s["marker"]: s for s in r.get("styles") or []}
    cats = [row["label"] for row in r.get("tree") or []]
    paras = next((row for row in r.get("tree") or [] if row["label"] == "Paragraphs"), {})
    check("sa", "listStyles lists PTXprint's styles in its categories (Identification first, \\p under "
                "Paragraphs) with the stylesheets' values; the project untouched",
          r.get("ok") is True and len(by) > 300 and cats[:3] == ["Identification", "Introduction", "Chapters & Verses"]
          and any(k.get("marker") == "p" for k in paras.get("children", [])) and by.get("s1", {}).get("base", {}).get("bold") == ""
          and by.get("zpeople") is None and changed_files(before, file_states(c)) == [],
          f"ok={r.get('ok')} {r.get('error') or ''} styles={len(by)} categories={cats[:4]} ({r['_secs']}s)")

    # sb: a typeset with style changes: the run copy's ptxprint.sty has them, the TeX reads it, the PDF
    # differs; the project is untouched
    r1 = bridge({"command": "typeset", "projectDir": c, "books": ["RUT"], "config": "Default", "overrides": font,
                 "extras": {"styles": STY_OPS}})
    run_sty = os.path.join(r1.get("workDir") or "", "projects", PROJECT, *sty_rel.split("/"))
    blocks = sty_blocks_of(run_sty)
    texdir = os.path.join(r1.get("workDir") or "", "projects", PROJECT, "local", "ptxprint", "Default")
    texs = [os.path.join(texdir, f) for f in os.listdir(texdir) if f.endswith(".tex")] if os.path.isdir(texdir) else []
    reads_sty = any("ptxprint.sty" in sty_text(x) for x in texs)
    pdf1 = open(r1["pdfPath"], "rb").read() if r1.get("ok") else b""
    r0 = bridge({"command": "typeset", "projectDir": c, "books": ["RUT"], "config": "Default", "overrides": font})
    pdf0 = open(r0["pdfPath"], "rb").read() if r0.get("ok") else b""
    want = ["\\Italic", "\\FontSize 14.4", "\\Color x1C71D8"]
    check("sb", "a typeset with style changes (\\s1 italic, size 1.2, colour; \\f caller style) uses them: the run "
                "copy's ptxprint.sty has them, its TeX reads it, the PDF differs; the project untouched",
          r1.get("ok") is True and all(w in blocks.get("s1", "") for w in want)
          and "\\CallerStyle v" in blocks.get("f", "") and reads_sty and pdf0 and pdf1 != pdf0
          and changed_files(before, file_states(c)) == [] and not os.path.isfile(os.path.join(c, *sty_rel.split("/"))),
          f"ok={r1.get('ok')} {r1.get('error') or ''} s1={blocks.get('s1', '')!r} tex reads sty={reads_sty} "
          f"pdf differs={pdf1 != pdf0}")

    # sc: Save writes ptxprint.sty byte for byte as PTXprint's own saveStyles does for the same edit (on
    # another scratch copy), and nothing else changes
    a, b = fresh("save-ours"), fresh("save-ptxprint")
    before_a = file_states(a)
    rs = bridge({"command": "saveConfig", "projectDir": a, "config": "Default", "saveAs": "Default",
                 "extras": {"styles": STY_OPS}})
    ref = ptxprint_run(b, STY_REFERENCE)
    ours, theirs = (open(os.path.join(p, *sty_rel.split("/")), "rb").read()
                    if os.path.isfile(os.path.join(p, *sty_rel.split("/"))) else b"" for p in (a, b))
    changed = changed_files(before_a, file_states(a))
    cfg_rel = "shared/ptxprint/Default/ptxprint.cfg"
    cfg_diff = []
    if cfg_rel in changed:
        # PTXprint's writeConfig ran. Any rewrite of the fixture's file brings 3 of its values within the
        # spin buttons' bounds (view.py ViewModel.set), so compare with PTXprint's own writer's file.
        mine, ptx = (read_ini(os.path.join(p, *cfg_rel.split("/"))) for p in (a, b))
        mine_d, ptx_d = ({f"{s}/{k}": v for s in cp.sections() for k, v in cp.items(s)} for cp in (mine, ptx))
        cfg_diff = sorted(k for k in set(mine_d) | set(ptx_d) if mine_d.get(k) != ptx_d.get(k))
    check("sc", "Save writes <config>/ptxprint.sty byte for byte as PTXprint's own saveStyles does for the same "
                "edit; nothing else changes (ptxprint.cfg, if rewritten, has the values PTXprint's own writer gives)",
          rs.get("ok") is True and ref == {"ok": True} and ours and ours == theirs
          and set(changed) <= {sty_rel, cfg_rel} and sty_rel in changed and not cfg_diff,
          f"ok={rs.get('ok')} {rs.get('error') or ''} reference={ref} bytes={len(ours)}/{len(theirs)} "
          f"same={ours == theirs} changed={changed} cfg values differing={cfg_diff[:6]}")

    # sj: PTXprint's own reader loads the saved file back: only \s1 (its alias \s) and \f differ from
    # the unsaved project, with the values set (its reader holds \FontSize 14.4 as the factor 1.2)
    before_d, after_d = ptxprint_run(c, STY_DUMP), ptxprint_run(a, STY_DUMP)
    ok_d = isinstance(before_d, dict) and isinstance(after_d, dict) and len(after_d) > 300
    differ = sorted(m for m in set(before_d) | set(after_d) if before_d.get(m) != after_d.get(m)) if ok_d else []
    s1_after = after_d.get("s1", {}) if ok_d else {}
    check("sj", "PTXprint's own start-up reads the saved ptxprint.sty back: only \\s1 (and its alias \\s) and \\f "
                "differ from the unsaved project, with the values set; every other style is as before",
          ok_d and set(differ) <= {"s1", "s", "f"} and {"s1", "f"} <= set(differ)
          and s1_after.get("fontsize") == "1.2" and s1_after.get("color") == "x1C71D8"
          and after_d.get("f", {}).get("callerstyle") == "v",
          f"styles={len(after_d) if ok_d else after_d} differ={differ[:10]} s1 fontsize={s1_after.get('fontsize')} "
          f"color={s1_after.get('color')} f caller={after_d.get('f', {}).get('callerstyle') if ok_d else None}")

    # sd: untouched styles keep their saved lines, even ones PTXprint's loader would rewrite (\x's
    # NoteBlendInto follows a cross-reference setting)
    d = fresh("untouched")
    with open(os.path.join(d, *sty_rel.split("/")), "w", encoding="utf-8") as f:
        f.write("\n\\Marker s2\n\\Bold \n\n\\Marker x\n\\NoteBlendInto f\n")
    old_blocks = sty_blocks_of(os.path.join(d, *sty_rel.split("/")))
    rd = bridge({"command": "saveConfig", "projectDir": d, "config": "Default", "saveAs": "Default",
                 "extras": {"styles": STY_OPS[:2]}})
    new_blocks = sty_blocks_of(os.path.join(d, *sty_rel.split("/")))
    check("sd", "styles no change touched keep their saved lines (\\s2, and \\x's NoteBlendInto that PTXprint's "
                "loader resets); only \\s1 (and its alias \\s) are written",
          rd.get("ok") is True and all(new_blocks.get(m) == old_blocks[m] for m in old_blocks)
          and set(new_blocks) == set(old_blocks) | {"s1", "s"},
          f"ok={rd.get('ok')} {rd.get('error') or ''} before={sorted(old_blocks)} after={sorted(new_blocks)} "
          f"x={new_blocks.get('x')!r}")

    # sg: reload shows the saved values
    rl = bridge({"command": "listStyles", "projectDir": a, "config": "Default"})
    s1 = {s["marker"]: s for s in rl.get("styles") or []}.get("s1", {})
    check("sg", "listStyles after Save shows the saved values as changes from the stylesheets",
          rl.get("ok") is True and s1.get("sheet", {}).get("fontsize") == "14.4"
          and s1.get("sheet", {}).get("color") == "x1C71D8" and {"fontsize", "color", "italic"} <= set(s1.get("changed", [])),
          f"ok={rl.get('ok')} s1 sheet={s1.get('sheet')} changed={s1.get('changed')}")

    # sk: an unsaved font change shows in the listing as Save writes it
    font_op = [{"op": "set", "marker": "s1", "control": "bl_font_styFontName", "value": "Nirmala UI"}]
    rk = bridge({"command": "listStyles", "projectDir": c, "config": "Default", "styles": font_op})
    k1 = {s["marker"]: s for s in rk.get("styles") or []}.get("s1", {})
    k = fresh("font")
    rks = bridge({"command": "saveConfig", "projectDir": k, "config": "Default", "saveAs": "Default",
                  "extras": {"styles": font_op}})
    k_block = sty_blocks_of(os.path.join(k, *sty_rel.split("/"))).get("s1", "")
    check("sk", "an unsaved font change (\\s1 in Nirmala UI) shows in listStyles as Save writes it",
          rk.get("ok") is True and k1.get("sheet", {}).get("fontname") == "Nirmala UI"
          and "fontname" in k1.get("changed", []) and rks.get("ok") is True and "\\FontName Nirmala UI" in k_block,
          f"ok={rk.get('ok')} {rk.get('error') or ''} s1 sheet={k1.get('sheet')} changed={k1.get('changed')} "
          f"saved={k_block!r}")

    # se: Reset removes the changes to a style (and only those)
    rr = bridge({"command": "saveConfig", "projectDir": a, "config": "Default", "saveAs": "Default",
                 "extras": {"styles": [{"op": "reset", "marker": "s1"}]}})
    after_reset = sty_blocks_of(os.path.join(a, *sty_rel.split("/")))
    check("se", "Reset removes every change to \\s1 (Save), and keeps \\f's",
          rr.get("ok") is True and "s1" not in after_reset and "s" not in after_reset
          and "\\CallerStyle v" in after_reset.get("f", ""),
          f"ok={rr.get('ok')} {rr.get('error') or ''} markers={sorted(after_reset)}")

    # sf: Add then Del round-trip
    before_add = open(os.path.join(a, *sty_rel.split("/")), "rb").read()
    add = {"op": "add", "marker": "\\zpeople", "from": "nd", "name": "zpeople - Special Text - People",
           "description": "Names of people", "endMarker": "", "type": "char"}
    ra = bridge({"command": "saveConfig", "projectDir": a, "config": "Default", "saveAs": "Default",
                 "extras": {"styles": [add, {"op": "set", "marker": "zpeople", "control": "c_styFaceBold", "value": True}]}})
    added = sty_blocks_of(os.path.join(a, *sty_rel.split("/"))).get("zpeople", "")
    rl2 = bridge({"command": "listStyles", "projectDir": a, "config": "Default"})
    zp = {s["marker"]: s for s in rl2.get("styles") or []}.get("zpeople", {})
    rdel = bridge({"command": "saveConfig", "projectDir": a, "config": "Default", "saveAs": "Default",
                   "extras": {"styles": [{"op": "del", "marker": "zpeople"}]}})
    after_del = open(os.path.join(a, *sty_rel.split("/")), "rb").read()
    rbad = bridge({"command": "saveConfig", "projectDir": a, "config": "Default", "saveAs": "Default",
                   "extras": {"styles": [{"op": "del", "marker": "p"}]}})
    check("sf", "Add makes \\zpeople (PTXprint's own Add: \\nd's formatting, the name, type, end marker), listed "
                "as deletable in Special Text; Del removes it again (file back as before); \\p can't be deleted",
          ra.get("ok") is True and "\\Name zpeople - Special Text - People" in added and "\\Endmarker zpeople*" in added
          and "\\Bold" in added and zp.get("deletable") is True and zp.get("category") == "Special Text"
          and rdel.get("ok") is True and after_del == before_add and rbad.get("ok") is True
          and open(os.path.join(a, *sty_rel.split("/")), "rb").read() == before_add,
          f"add ok={ra.get('ok')} {ra.get('error') or ''} block={added!r} listed={zp.get('category')}/"
          f"{zp.get('deletable')} del ok={rdel.get('ok')} back as before={after_del == before_add}")

    # sh: markersInBooks (the filter), refusals
    rm = bridge({"command": "markersInBooks", "projectDir": c, "config": "Default", "books": ["RUT"]})
    mk = set(rm.get("markers") or [])
    rx = bridge({"command": "markersInBooks", "projectDir": c, "config": "Default", "books": ["RUTH"]})
    check("sh", "markersInBooks gives the markers Ruth uses (\\c \\v \\p, \\s and \\s1 both); a bad book code is refused",
          rm.get("ok") is True and {"c", "v", "p"} <= mk and ("s" in mk) == ("s1" in mk) and "esb" not in mk
          and rx.get("ok") is False and "RUTH" in (rx.get("error") or ""),
          f"ok={rm.get('ok')} {rm.get('error') or ''} markers={len(mk)} {sorted(mk)[:12]} bad={rx.get('error')}")

    # si: bad changes are refused in plain English before anything runs, and nothing is written
    e = fresh("refuse")
    before_e = file_states(e)
    bad = [
        [{"op": "set", "marker": "s1", "control": "s_styFontSize", "value": 99}],
        [{"op": "set", "marker": "s1", "control": "c_noSuchThing", "value": True}],
        [{"op": "set", "marker": "s 1", "control": "c_styFaceBold", "value": True}],
        [{"op": "launch", "marker": "s1"}],
        [{"op": "set", "marker": "s1", "control": "col_styColor", "value": "red"}],
        [{"op": "set", "marker": "s1", "control": "c_styFaceBold", "value": True}] * 5001,
    ]
    errs = [bridge({"command": "saveConfig", "projectDir": e, "config": "Default", "saveAs": "Default",
                    "extras": {"styles": ops}}) for ops in bad]
    check("si", "bad style changes are refused in plain English (out of range, unknown control or op, a marker with a "
                "space, not a colour, over 5000 changes) and nothing is written",
          all(x.get("ok") is False and x.get("error") and "Traceback" not in x.get("error") for x in errs)
          and changed_files(before_e, file_states(e)) == [],
          " | ".join((x.get("error") or "")[:60] for x in errs))


HYPHENATED_WORDS = "\ufeff#Hyphenated Word List v2.0\n" + "#\n" * 7 + (
    "*bɔit=le=hem\npɔrɔ=mɔ=prɔbhu\n*ilī=me=lɔker\nijrā=ye=līlār\nBo=az\n")    # words of RUT


def actions_checks(check, pb):
    """(cmd_actions.py): publications, Print selected, archive, Compare PDFs, missing
    characters, hyphenation list, magic adjust, import, help link, report, tidy up. Scratch copies only."""
    import configparser
    import zipfile
    import cmd_actions
    t = os.path.join(WORK, "actions")
    shutil.rmtree(t, ignore_errors=True)
    font = {"fontFamily": "Charis SIL"}

    def fresh(name):
        return scratch_copy(os.path.join(t, name, "projects", PROJECT))

    def cfg_of(copy, config="Default"):
        cp = configparser.ConfigParser(interpolation=None, strict=False)
        cp.read(os.path.join(copy, "shared", "ptxprint", config, "ptxprint.cfg"), encoding="utf-8")
        return cp

    # xa: publications added / duplicated / deleted round-trip through Save (PTXprint's writer)
    c = fresh("pubs")
    pubs = {"Ruth": {"__books": "RUT", "__select": "true", "maintitle": "Ruth alone"},
            "Copy of Ruth": {"__books": "RUT", "__select": "false", "maintitle": "Ruth alone"},
            "Jonah and Ruth": {"__books": "RUT JON", "__select": "true", "subtitle": "Two"}}
    r1 = bridge({"command": "saveConfig", "projectDir": c, "config": "Default", "saveAs": "Default",
                 "extras": {"publications": pubs}})
    cp1 = cfg_of(c)
    del pubs["Copy of Ruth"]
    r2 = bridge({"command": "saveConfig", "projectDir": c, "config": "Default", "saveAs": "Default",
                 "extras": {"publications": pubs}})
    cp2 = cfg_of(c)
    lc = bridge({"command": "listConfigs", "projectDir": c})
    vals = next((x["values"] for x in lc.get("configs", []) if x["name"] == "Default"), {})
    bad = bridge({"command": "saveConfig", "projectDir": c, "config": "Default", "saveAs": "Default",
                  "extras": {"publications": {"a]b": {"__books": "RUT"}}}})
    secs1 = sorted(s for s in cp1.sections() if s.startswith("publication."))
    secs2 = sorted(s for s in cp2.sections() if s.startswith("publication."))
    check("xa", "publications added, duplicated and deleted are written as [publication.<pid>] by Save (PTXprint's "
                "writer) and read back by listConfigs; a bad name is refused",
          bool(r1.get("ok") and r2.get("ok")) and secs1 == ["publication.Copy of Ruth", "publication.Jonah and Ruth",
                                                           "publication.Ruth"]
          and secs2 == ["publication.Jonah and Ruth", "publication.Ruth"]
          and cp2.get("publication.Ruth", "maintitle", fallback=None) == "Ruth alone"
          and cp2.get("publication.Jonah and Ruth", "__books", fallback=None) == "RUT JON"
          and vals.get("publication.Ruth/__select") == "true" and bad.get("ok") is False,
          f"save1={r1.get('ok')} {secs1}; save2={r2.get('ok')} {secs2}; "
          f"listed={sorted(k for k in vals if k.startswith('publication.'))[:3]}; bad={bad.get('error')!r} "
          f"{r1.get('error') or ''}")

    # xb: Print selected = one typeset per publication (PTXprint's -B), each exported like any PDF
    runs = [bridge({"command": "typeset", "projectDir": c, "books": ["RUT"], "config": "Default", "overrides": font,
                    "publication": pid}) for pid in ("Ruth", "Jonah and Ruth")]
    unsaved = bridge({"command": "typeset", "projectDir": c, "books": ["RUT"], "config": "Default", "overrides": font,
                      "publication": "New one", "extras": {"publications": dict(pubs, **{"New one": {
                          "__books": "JON", "__select": "true", "maintitle": "Unsaved title"}})}})
    missing = bridge({"command": "typeset", "projectDir": c, "books": ["RUT"], "overrides": font,
                      "publication": "Nope"})

    def run_text(res):
        out = []
        for d, _, names in os.walk(os.path.join(res.get("workDir") or "", "projects", PROJECT, "local")):
            out += [open(os.path.join(d, n), encoding="utf-8", errors="replace").read()
                    for n in names if n.lower().endswith((".tex", ".sfm"))]
        return "\n".join(out)
    ok_b = all(r.get("ok") and r.get("publication") == pid and (r.get("pages") or 0) > 0 and r.get("exportPath")
               and pid in os.path.basename(r.get("pdfPath", ""))
               and (r.get("exportName") or "").startswith(f"{PROJECT}_{pid}_")
               and pb.path_inside(os.path.join(DOCS, "Paratext exports", PROJECT), r.get("exportPath") or "?")
               for r, pid in zip(runs, ("Ruth", "Jonah and Ruth")))
    check("xb", "Print selected: one typeset per publication (PTXprint's -B) with its books and title, exported like "
                "any PDF and named for the publication; an unsaved publication too; an unknown one refused",
          ok_b and runs[0].get("books") == ["RUT"] and runs[1].get("books") == ["RUT", "JON"]
          and "Ruth alone" in run_text(runs[0]) and unsaved.get("ok") is True and unsaved.get("books") == ["JON"]
          and "Unsaved title" in run_text(unsaved) and missing.get("ok") is False,
          "; ".join(f"{r.get('publication')} ok={r.get('ok')} books={r.get('books')} pages={r.get('pages')} "
                    f"{os.path.basename(r.get('pdfPath', ''))} -> {r.get('exportName')} {r.get('error') or ''}"
                    for r in runs + [unsaved]) + f"; unknown={missing.get('error')!r}")

    # xc: Create archive: PTXprint's own archive command on a run copy; the zip in the export folder
    a = fresh("archive")
    before = file_states(a)
    ra = bridge({"command": "createArchive", "projectDir": a, "books": ["RUT"], "config": "Default", "overrides": font})
    arc = ra.get("archive") or {}
    names = []
    if arc.get("exportPath") and os.path.isfile(arc["exportPath"]):
        with zipfile.ZipFile(arc["exportPath"]) as z:
            names = z.namelist()
    want = [f"{PROJECT}/shared/ptxprint/Default/ptxprint.cfg", f"{PROJECT}/ptxprint_user.cfg", f"{PROJECT}/fonts.conf",
            f"{PROJECT}/runtex.sh", f"{PROJECT}/runtex.txt", f"{PROJECT}/{BOOK_FILE}", f"{PROJECT}/src/paratext2.tex"]
    in_docs = pb.path_inside(os.path.join(DOCS, "Paratext exports", PROJECT), arc.get("exportPath") or "?")
    check("xc", "Create archive: PTXprint's createArchive (its archive command) on a run copy, the zip in "
                "Documents\\Paratext exports\\<project> with books, settings, macros, fonts.conf; project unchanged",
          ra.get("ok") is True and in_docs and all(w in names for w in want) and arc.get("bytes", 0) > 100000
          and changed_files(before, file_states(a)) == [],
          f"ok={ra.get('ok')} {arc.get('exportName')} {arc.get('bytes')} B, {len(names)} entries, missing="
          f"{[w for w in want if w not in names]} {ra.get('error') or ''}")

    # xd: Compare PDFs is refused plainly (PTXprint's pdfdiff draws pages with Poppler, not in the engine)
    rd = bridge({"command": "typeset", "projectDir": a, "books": ["RUT"], "overrides": font,
                 "compare": {"with": "previous"}})
    check("xd", "Compare PDFs refused in plain English (PTXprint needs Poppler to compare PDFs; not bundled)",
          rd.get("ok") is False and "Poppler" in rd.get("error", ""), f"error={rd.get('error')!r}")

    # xe: Find missing characters = PTXprint's onFindMissingCharsClicked
    m1 = bridge({"command": "findMissingChars", "projectDir": a, "books": ["RUT"], "overrides": font})
    m2 = bridge({"command": "findMissingChars", "projectDir": a, "books": ["RUT"],
                 "overrides": {"fontFamily": "Mongolian Baiti"}})
    import fontTools.ttLib
    mb = os.path.join(os.environ.get("WINDIR", r"C:\Windows"), "Fonts", "monbaiti.ttf")
    cmap = fontTools.ttLib.TTFont(mb).getBestCmap() if os.path.isfile(mb) else {}
    with open(os.path.join(SOURCE, BOOK_FILE), encoding="utf-8") as f:
        rut = f.read()
    miss = m2.get("missing") or []
    check("xe", "Find missing characters: PTXprint's own function; each one listed is in RUT and not in the font; "
                "none for Charis SIL",
          m1.get("ok") is True and m1.get("missing") == [] and m2.get("ok") is True and bool(miss) and bool(cmap)
          and all(ord(ch) not in cmap and ch in rut for ch in miss) and m2.get("value") == " ".join(miss),
          f"Charis={m1.get('missing')} Mongolian Baiti={''.join(miss)!r} {m1.get('error') or m2.get('error') or ''}")

    # xf: Create list…: shared/ptxprint/hyphen-<prj>.tex, exactly where PTXprint writes it, nothing else
    h = fresh("hyphen")
    with open(os.path.join(h, "hyphenatedWords.txt"), "w", encoding="utf-8") as f:
        f.write(HYPHENATED_WORDS)
    before = file_states(h)
    rh = bridge({"command": "hyphenList", "projectDir": h, "books": ["RUT"], "overrides": font})
    after = file_states(h)
    target = os.path.join(h, "shared", "ptxprint", f"hyphen-{PROJECT}.tex")
    text = open(target, encoding="utf-8").read() if os.path.isfile(target) else ""
    rh2 = bridge({"command": "hyphenList", "projectDir": h, "books": ["RUT"], "overrides": font})
    after2 = file_states(h)
    # The dialog's options: Only use approved hyphenation words off brings in the words not approved
    rh3 = bridge({"command": "hyphenList", "projectDir": h, "books": ["RUT"], "overrides": font,
                  "options": {"approvedOnly": False, "limitBooks": False, "minWord": 7}})
    text3 = open(target, encoding="utf-8").read() if os.path.isfile(target) else ""
    rh4 = bridge({"command": "hyphenList", "projectDir": h, "books": ["RUT"], "options": {"minWord": 99}})
    check("xf", "Create list…: PTXprint's hyphenation list written only at shared/ptxprint/hyphen-<prj>.tex (the rest "
                "unchanged, by hash); a second run finds it unchanged; the dialog's options are used; bad ones refused",
          rh.get("ok") is True and rh.get("written") is True
          and changed_files(before, after) == [f"shared/ptxprint/hyphen-{PROJECT}.tex"]
          and "\\hyphenation{" in text and "bɔit-le-hem" in text and "ilī-me-lɔker" in text
          and "pɔrɔ-mɔ-prɔbhu" not in text and rh.get("title") == "Hyphenation List Generated"
          and rh2.get("ok") is True and rh2.get("unchanged") is True and after2 == after
          and rh3.get("ok") is True and rh3.get("written") is True and "pɔrɔ-mɔ-prɔbhu" in text3
          and rh4.get("ok") is False,
          f"ok={rh.get('ok')} {rh.get('title')!r} changed={changed_files(before, after)} again={rh2.get('unchanged')} "
          f"notApproved={rh3.get('written')} {'pɔrɔ-mɔ-prɔbhu' in text3} bad={rh4.get('error')!r} "
          f"{rh.get('error') or rh3.get('error') or ''}")

    # xg: magic adjust = gtkview.py onMagicAdjustClicked: with the new value the page holds a whole number of
    # lines, so PTXprint has no further suggestion
    g_ok, g_detail = True, []
    for which in ("spacing", "top", "bottom"):
        r = bridge({"command": "magicAdjust", "projectDir": a, "which": which, "overrides": font})
        r2 = bridge({"command": "magicAdjust", "projectDir": a, "which": which, "overrides": font,
                     "settings": {r.get("key") or "x/y": r.get("value") or ""}}) if r.get("ok") else {}
        lines2 = r2.get("lines") or 0
        good = r.get("ok") and r.get("changed") and r2.get("ok") and not r2.get("changed") \
            and abs(lines2 - round(lines2)) < 0.05
        g_ok = g_ok and bool(good)
        g_detail.append(f"{which}: {r.get('key')}={r.get('value')} lines {r.get('lines')} -> {lines2} "
                        f"{r.get('error') or r2.get('error') or ''}")
    check("xg", "magic adjust (line spacing, top, bottom): PTXprint's computation; afterwards a whole number of lines",
          g_ok, "; ".join(g_detail))

    # xh: Import settings returns unsaved changes and writes nothing
    i = fresh("import")
    before = file_states(i)
    ri = bridge({"command": "importSettings", "projectDir": i, "source": {"path": arc.get("exportPath") or "x"},
                 "categories": ["c_impLayout"], "overrides": font,
                 "settings": {"paper/columns": "False", "paper/topmargin": "22"}})
    rc_ = bridge({"command": "importSettings", "projectDir": i, "source": {"config": "Default"},
                  "categories": ["c_impEverything"], "settings": {"paper/topmargin": "22"}, "overrides": font})
    rbad = bridge({"command": "importSettings", "projectDir": i, "source": {"path": "C:\\nothing\\here.zip"},
                   "categories": ["c_impLayout"]})
    # Other's settings-only groups: nothing of Layout comes with them
    roth = bridge({"command": "importSettings", "projectDir": i, "source": {"path": arc.get("exportPath") or "x"},
                   "categories": ["c_impOther", "c_oth_ThumbTabs", "c_oth_Decorate", "c_oth_Texpert", "c_oth_Finish"],
                   "overrides": font, "settings": {"paper/columns": "False", "paper/topmargin": "22"}})
    rcat = bridge({"command": "importSettings", "projectDir": i, "source": {"config": "Default"},
                   "categories": ["c_impPictures"]})
    s = ri.get("settings") or {}
    so = roth.get("settings") or {}
    check("xh", "Import settings: PTXprint's importConfig (Layout) gives unsaved changes; another layout of the "
                "project too; Other's settings-only groups bring nothing of Layout; a missing file and a category "
                "that brings in files refused; nothing written",
          ri.get("ok") is True and s.get("paper/columns") == "True" and "paper/topmargin" in s
          and rc_.get("ok") is True and "paper/topmargin" in (rc_.get("settings") or {})
          and roth.get("ok") is True and not any(k.startswith("paper/") for k in so)
          and rbad.get("ok") is False and rcat.get("ok") is False and changed_files(before, file_states(i)) == [],
          f"archive={sorted(s.items())[:6]} config={sorted((rc_.get('settings') or {}).items())[:4]} "
          f"other={sorted(so.items())[:4]} bad={rbad.get('error')!r} pictures={rcat.get('error')!r} "
          f"{ri.get('error') or rc_.get('error') or roth.get('error') or ''}")

    # xi: the help link opens only https://software.sil.org/ptxprint/ (STARTFILE replaced: no browser)
    opened = []
    real = pb.STARTFILE
    pb.STARTFILE = opened.append
    try:
        refused = [bridge_error(cmd_actions.cmd_open_help, {"url": u}) for u in
                   ("https://example.com/", "https://software.sil.org/ptxprint/../x", "file:///C:/Windows",
                    "https://software.sil.org/ptxprint", None)]
        res_ok = cmd_actions.cmd_open_help({"url": "https://software.sil.org/ptxprint/"})
    finally:
        pb.STARTFILE = real
    check("xi", "help link: only https://software.sil.org/ptxprint/ is opened; anything else refused",
          opened == ["https://software.sil.org/ptxprint/"] and all(refused) and bool(res_ok.get("opened")),
          f"opened={opened} refused={len([x for x in refused if x])}/5")

    # xj: Typesetting report = the report PTXprint wrote in the last run, read only
    rr = bridge({"command": "typesetReport", "projectDir": a, "config": "Default"})
    check("xj", "Typesetting report: the report PTXprint wrote in the last run, as text",
          rr.get("ok") is True and "PTXprint report" in rr.get("text", "") and rr.get("name", "").endswith(".html"),
          f"{rr.get('name')} {len(rr.get('text', ''))} chars {rr.get('error') or ''}")

    # xk: Tidy up removes this extension's old run folders only (the newest kept); projects, exports untouched;
    # a run still going on (here: an old run with a file open, as XeTeX holds its log) is left alone
    busy = os.path.join(WORK, "run-20000101-000000-abcd")
    os.makedirs(os.path.join(busy, "projects"))
    held = open(os.path.join(busy, "projects", "x.log"), "w", encoding="utf-8")
    old = time.time() - 3 * 3600

    def age(path):
        for n in [path] + [os.path.join(path, x) for x in os.listdir(path)]:
            os.utime(n, (old, old))
    real = sorted(d for d in os.listdir(WORK) if pb.RUN_RE.match(d) and d != os.path.basename(busy))
    for d in real:
        age(os.path.join(WORK, d))
    # another project's only run is kept (A8); a run changed just now may be going on, so it is kept too
    other = os.path.join(WORK, "run-20000101-000001-aaaa")
    os.makedirs(os.path.join(other, "projects", "OTHER", "local", "ptxprint", "Default"))
    age(other)
    young = os.path.join(WORK, "run-20000101-000002-bbbb")
    os.makedirs(os.path.join(young, "projects"))
    try:
        age(busy)
        keep = sorted([real[-1], os.path.basename(other), os.path.basename(young), os.path.basename(busy)])
        keep2 = sorted(set(keep) - {os.path.basename(busy)})
        docs_before = file_states(DOCS)
        proj_before = file_states(a)
        rt = bridge({"command": "tidyUp", "projectDir": a})
        runs_after = sorted(d for d in os.listdir(WORK) if pb.RUN_RE.match(d))
    finally:
        held.close()
    rt2 = bridge({"command": "tidyUp", "projectDir": a})
    runs_after2 = sorted(d for d in os.listdir(WORK) if pb.RUN_RE.match(d))
    check("xk", "Tidy up: removes old work-folder runs but the newest of each project and configuration, a young "
                "one and one still in use; projects and exports untouched",
          rt.get("ok") is True and runs_after == keep and rt.get("removed") == len(real) - 1 and rt.get("left") == 1
          and file_states(DOCS) == docs_before and file_states(a) == proj_before
          and rt2.get("removed") == 1 and runs_after2 == keep2
          and not any(d.endswith(".tidy") for d in os.listdir(WORK)),
          f"{len(real)} real runs -> {len(runs_after)} -> {len(runs_after2)}; kept {keep}; {rt.get('message')} / "
          f"{rt2.get('message')}")

    # xl: publications: a name starting with "-" prints (-B=<name>), a key with "-" is kept, a bad key is named,
    # a range over books the project lacks prints those it has (as PTXprint does), none at all is refused
    c2 = fresh("pubs2")
    have = pb.book_files(c2)
    canon = engine_json("print(json.dumps(pb.canon_books()))")
    in_range = canon[canon.index("JDG"):canon.index("RUT") + 1]
    pubs2 = {"-Dash": {"__books": "RUT", "__select": "true", "my-key": "v1", "maintitle": "Dash title"},
             "Range": {"__books": "JDG-RUT", "__select": "true"},
             "Nothing": {"__books": "ZEP", "__select": "true"}}
    run2 = dict(command="typeset", projectDir=c2, config="Default", overrides=font, extras={"publications": pubs2})
    r_dash = bridge(dict(run2, books=["RUT"], publication="-Dash"))
    r_rng = bridge(dict(run2, books=["RUT"], publication="Range"))
    r_none = bridge(dict(run2, books=["RUT"], publication="Nothing"))
    r_save = bridge({"command": "saveConfig", "projectDir": c2, "config": "Default", "saveAs": "Default",
                     "extras": {"publications": {"-Dash": pubs2["-Dash"]}}})
    r_badkey = bridge({"command": "saveConfig", "projectDir": c2, "config": "Default", "saveAs": "Default",
                       "extras": {"publications": {"A": {"__books": "RUT", "bad key!": "x"}}}})
    want_books = [b for b in in_range if b in have]
    kept = cfg_of(c2).get("publication.-Dash", "my-key", fallback=None)
    check("xl", "publications: a name starting with - prints; a key with - is saved; a bad key is named; a range over "
                "books the project lacks prints those it has and says which were left out; none at all is refused",
          r_dash.get("ok") is True and r_dash.get("publication") == "-Dash" and (r_dash.get("pages") or 0) > 0
          and r_rng.get("ok") is True and r_rng.get("books") == want_books
          and (not set(in_range) - set(have) or any("Left out" in w.get("message", "") for w in r_rng.get("warnings", [])))
          and r_none.get("ok") is False and "none of its books" in (r_none.get("error") or "")
          and r_save.get("ok") is True and kept == "v1"
          and r_badkey.get("ok") is False and "bad key!" in (r_badkey.get("error") or ""),
          f"dash={r_dash.get('ok')} {r_dash.get('error') or ''}; range={r_rng.get('books')} want={want_books} "
          f"{r_rng.get('error') or ''}; none={r_none.get('error')!r}; saved my-key={kept!r}; "
          f"badkey={r_badkey.get('error')!r}")

    # xm: the archive is made when the PDF fails (PTXprint's command line does); one that can't go to the
    # export folder says where it is
    af = fresh("archfail")
    rf = bridge({"command": "createArchive", "projectDir": af, "books": ["RUT"], "config": "Default",
                 "overrides": font, "settings": {"project/ifusemodstex": "True"},
                 "extras": {"files": {"ptxprint-mods.tex": "\\input zznosuchfile\n"}}})
    arc_f = rf.get("archive") or {}
    names_f = []
    if arc_f.get("exportPath") and os.path.isfile(arc_f["exportPath"]):
        with zipfile.ZipFile(arc_f["exportPath"]) as z:
            names_f = z.namelist()
    zdir = os.path.join(t, "archinfo")
    os.makedirs(zdir)
    zp = os.path.join(zdir, "x.zip")
    with zipfile.ZipFile(zp, "w") as z:
        z.writestr("a.txt", "x")
    junk = os.path.join(zdir, "junk.zip")
    with open(junk, "wb") as f:
        f.write(b"not a zip")
    real_place = pb.place_export

    def refuse_place(*args, **kw):
        raise OSError(5, "Access is denied")
    pb.place_export = refuse_place
    try:
        run_info = {"archivePath": zp, "prj": PROJECT, "config": "Default", "wd": WORK, "pdir": af}
        info = cmd_actions.archive_info(run_info)
        none_info = cmd_actions.archive_info(dict(run_info, archivePath=junk))
    finally:
        pb.place_export = real_place
    check("xm", "Create archive: the archive is given even when the PDF fails (and the PDF's error with it); a zip that "
                "can't be put in the export folder says where it is left; no zip, none",
          rf.get("ok") is not False and bool(arc_f.get("exportPath")) and bool(rf.get("pdfError"))
          and any(n.endswith("ptxprint.cfg") for n in names_f)
          and zp in (info or {}).get("exportError", "") and (info or {}).get("path") == zp and none_info is None,
          f"ok={rf.get('ok')} pdfError={str(rf.get('pdfError'))[:80]!r} zip={arc_f.get('exportName')} "
          f"{len(names_f)} entries {rf.get('error') or ''}; info={(info or {}).get('exportError')!r}")

    # xn: report and import checks: a configuration that isn't there; a .cfg not called ptxprint.cfg; a path that is
    # not text; Advanced switches for files the import doesn't bring in; values the settings checks refuse
    i2 = fresh("import2")
    rrep = [bridge({"command": "typesetReport", "projectDir": i2, "config": cfgname}) for cfgname in ("..\\x", "Nope")]
    odd = os.path.join(t, "odd")
    os.makedirs(odd)
    with open(os.path.join(odd, "x.cfg"), "w", encoding="utf-8") as f:
        f.write("[paper]\ncolumns = True\n")
    r_cfg = bridge({"command": "importSettings", "projectDir": i2, "source": {"path": os.path.join(odd, "x.cfg")},
                    "categories": ["c_impLayout"]})
    r_num = bridge({"command": "importSettings", "projectDir": i2, "source": {"path": 5}, "categories": ["c_impLayout"]})
    shutil.copytree(os.path.join(i2, "shared", "ptxprint", "Default"), os.path.join(i2, "shared", "ptxprint", "Other"))
    pb.set_cfg_values(os.path.join(i2, "shared", "ptxprint", "Other", "ptxprint.cfg"),
                      {("project", "ifusemodstex"): "True", ("project", "usechangesfile"): "True"})
    r_sw = bridge({"command": "importSettings", "projectDir": i2, "source": {"config": "Other"},
                   "categories": ["c_impEverything"]})
    # (the engine's own Python: it needs PTXprint's setting list)
    fake = engine_json(
        "import cmd_actions\n"
        "cmd_actions.view_action = lambda req, action, args, full_copy=False: ("
        "{'ok': True, 'settings': {'paper/topmargin': 'banana', 'paper/columns': 'True'}, "
        "'vars': {'bad name!': 'x', 'ok-name': 'y'}}, '', " + repr(os.path.join(t, "nowork")) + ", '', '')\n"
        "print(json.dumps(cmd_actions.cmd_import_settings({'projectDir': " + repr(i2) + ", 'workDir': " + repr(WORK)
        + ", 'source': {'config': 'Default'}, 'categories': ['c_impLayout']})))\n")
    sw_keys = set(r_sw.get("settings") or {})
    check("xn", "typesetReport and import check their input in plain English (config, .cfg name, path type); an "
                "imported switch for a file the import doesn't bring in is left out; values and variables the "
                "checks refuse are skipped",
          all(r.get("ok") is False and "Traceback" not in (r.get("error") or "") for r in rrep + [r_cfg, r_num])
          and "ptxprint.cfg" in (r_cfg.get("error") or "") and r_sw.get("ok") is True
          and not sw_keys & {"project/ifusemodstex", "project/usechangesfile"}
          and {"project/ifusemodstex", "project/usechangesfile"} <= set(r_sw.get("skipped") or [])
          and fake["settings"] == {"paper/columns": "True"} and fake["vars"] == {"ok-name": "y"}
          and {"paper/topmargin", "vars/bad name!"} <= set(fake["skipped"]),
          f"report={[r.get('error') for r in rrep]} cfg={r_cfg.get('error')!r} path={r_num.get('error')!r} "
          f"switches skipped={r_sw.get('skipped')} {r_sw.get('error') or ''}; fake={fake}")

    # xo: Create list… names the project's file, not the copy's; a fine-tune with Lock ratio on moves the font size
    # too; whole lines are judged on the label's one decimal, as PTXprint does
    hn = fresh("hyphen2")
    rh_none = bridge({"command": "hyphenList", "projectDir": hn, "books": ["RUT"], "overrides": font})

    class Cfg:
        def __init__(self, view):
            self.view = view

        def get(self, sec, opt, fallback=None):
            return self.view.vals.get(f"{sec}/{opt}", fallback)

    class FakeView:
        font2baselineRatio = 11 / 15

        def __init__(self, lines, lock):
            self.vals = {"paragraph/linespacing": "15", "paper/topmargin": "14", "paper/bottommargin": "14",
                         "paper/fontfactor": "11"}
            self.lines, self.lock = lines, lock

        def get(self, key):
            return {"bl_fontR": object(), "c_lockFontSize2Baseline": self.lock,
                    "s_linespacing": float(self.vals["paragraph/linespacing"]),
                    "s_topmargin": float(self.vals["paper/topmargin"]),
                    "s_bottommargin": float(self.vals["paper/bottommargin"])}.get(key)

        def calcBodyHeight(self):
            return self.lines * 15., 15.

        def createConfig(self):
            return Cfg(self)

        def set(self, key, value):
            names = {"s_linespacing": "paragraph/linespacing", "s_topmargin": "paper/topmargin",
                     "s_bottommargin": "paper/bottommargin", "s_fontsize": "paper/fontfactor"}
            self.vals[names[key]] = "%g" % value
    near = cmd_actions.act_magic(FakeView(40.04, True), {"which": "spacing"})     # shows as 40.0: whole
    off = cmd_actions.act_magic(FakeView(40.4, True), {"which": "spacing"})
    off_unlocked = cmd_actions.act_magic(FakeView(40.4, False), {"which": "spacing"})
    check("xo", "Create list… names the project's own file; magic adjust: whole lines judged as PTXprint's one-decimal "
                "label, and with Lock ratio on the font size moves with the line spacing",
          rh_none.get("ok") is True and rh_none.get("written") is False and hn in (rh_none.get("message") or "")
          and "act-" not in (rh_none.get("message") or "")
          and near["changed"] is False and near["lines"] == 40.0 and near["also"] == {}
          and off["changed"] is True and off["also"].get("paper/fontfactor")
          and off_unlocked["changed"] is True and off_unlocked["also"] == {},
          f"message={rh_none.get('message')!r}; near={near}; off={off}; unlocked={off_unlocked}")


def design_checks(check, pb):
    """The bridge: checkRange, typeset bookList and quickRun, Save with a typed list and
    Replace, hasPassword, failure kinds and file names for passages. Scratch copies of FIXTURE only."""
    t = os.path.join(WORK, "design")
    shutil.rmtree(t, ignore_errors=True)
    os.makedirs(t)
    nirmala = {"fontFamily": "Nirmala UI"}

    # g1: checkRange reads a typed list with PTXprint's own parser and error text; no project, nothing written
    def cr(text):
        return bridge({"command": "checkRange", "text": text})
    good = cr("RUT 2-3; MRK 1:3-5")
    whole = cr("MAT-REV")
    empty = cr("")
    errs = {k: cr(k) for k in ("XYZ 1", "MRK 5-2", "MRK 17", "1:x", "FRT 2")}
    odd = [cr("RUT" + " 1" * 1100), cr("RUT\n2"), bridge({"command": "checkRange", "text": 5})]
    p0, p1 = (good.get("passages") or [{}, {}])[:2]
    check("g1", "checkRange: a typed list read by PTXprint's parser (books once each, passages with chapters and "
                "verses, PTXprint's own form); MAT-REV is 27 whole books; empty is no books; PTXprint's own "
                "messages for an unknown book, a backwards range, a chapter past the end and an unreadable "
                "reference; a book with no chapters, an over-long list, a line break and a non-string refused",
          good.get("ok") and good["books"] == ["RUT", "MRK"] and good["summary"] == "RUT 2-3, MRK 1:3-5"
          and p0 == {"book": "RUT", "label": "RUT 2-3", "whole": False, "chapterFrom": 2, "chapterTo": 3}
          and p1 == {"book": "MRK", "label": "MRK 1:3-5", "whole": False, "chapterFrom": 1, "verseFrom": 3,
                     "chapterTo": 1, "verseTo": 5}
          and whole.get("ok") and len(whole["books"]) == 27 and all(p["whole"] for p in whole["passages"])
          and empty.get("ok") and empty["books"] == [] and empty["summary"] == ""
          and errs["XYZ 1"].get("error") == "Unknown book code: XYZ" and errs["XYZ 1"].get("kind") == "input"
          and errs["MRK 5-2"].get("error", "").startswith("The range from MRK 5 to MRK 2 goes backwards.")
          and errs["MRK 17"].get("error") == "MRK only has 16 chapters"
          and errs["1:x"].get("error", "").startswith("Cannot parse reference")
          and errs["FRT 2"].get("error") == "FRT has no chapters to choose from: PTXprint always makes the whole book."
          and all(r.get("ok") is False and r.get("kind") == "input" and r.get("error") and "Traceback" not in r["error"]
                  for r in [*errs.values(), *odd]),
          f"good={good.get('summary')!r} {good.get('books')} {p0} {p1}; errors {[(k, v.get('error')) for k, v in errs.items()]}; "
          f"odd {[r.get('error') for r in odd]}")

    # g2: export file names for passages (book code kept: SEP_MRK_..., chapters RUT2-3, verses MRK1.3-5)
    texts = ["RUT 2-3", "RUT 2", "MRK 1:3-5", "MRK 1:3", "MAT 5:3-7:29", "RUT 2-3; MRK 3", "RUT; MRK 3", "MAT-JHN",
             "RUT JON", "; ".join(f"MRK {n}:1-2" for n in range(1, 9)),
             "; ".join(f"{b} 1:1-2" for b in ("RUT", "JON", "MRK", "LUK", "JHN", "ACT", "ROM"))]
    names = engine_json("print(json.dumps([pb.export_file_name('P', b['books'], None, datetime.datetime(2026, 12, 3, 9, "
                        f"5), b['passages']) for b in (pb.read_book_list(t) for t in {texts!r})]))")
    want = ["RUT2-3", "RUT2", "MRK1.3-5", "MRK1.3", "MAT5.3-7.29", "RUT2-3_MRK3", "RUT_MRK3", "MAT-JHN", "2 books",
            "MRK-portions", "7 books"]
    if isinstance(names, list):
        names = [n.split("_", 1)[1].rsplit("_2026", 1)[0] for n in names]
    quick_name = engine_json("print(json.dumps(pb.export_file_name('P', ['RUT'], None, datetime.datetime(2026, 12, 3, 9, "
                             "5), None, True)))")
    names_ok_quick = quick_name == "P_RUT_2026-12-03_0905_quick.pdf"
    check("g2", "export file names for typed passages: RUT2-3, RUT2, MRK1.3-5 (chapter.verse, no colon), "
                "MAT5.3-7.29, RUT2-3_MRK3, whole books as before (MAT-JHN), \"MRK-portions\" / \"7 books\" when "
                "the label would be long",
          names == want and names_ok_quick, f"{names}; quick {quick_name}")

    # g3: typeset with bookList = PTXprint's -b "RUT 2-3" (same pages and text as chapters 2-3), verses, two books
    tr = bridge({"command": "typeset", "projectDir": FIXTURE, "bookList": "RUT 2-3", "config": "Default",
                 "overrides": nirmala})
    tc = bridge({"command": "typeset", "projectDir": FIXTURE, "books": ["RUT"], "chapters": {"from": 2, "to": 3},
                 "config": "Default", "overrides": nirmala})
    tv = bridge({"command": "typeset", "projectDir": FIXTURE, "bookList": "RUT 2:1-3", "config": "Default",
                 "overrides": nirmala})
    tm = bridge({"command": "typeset", "projectDir": FIXTURE, "bookList": "RUT 2-3; JON 1", "config": "Default",
                 "overrides": nirmala})
    refused = [bridge({"command": "typeset", "projectDir": FIXTURE, **extra, "config": "Default"}) for extra in (
        {"bookList": "RUT 9"}, {"bookList": "RUT", "books": ["RUT"]},
        {"bookList": "RUT", "chapters": {"from": 1, "to": 2}}, {"bookList": ""}, {"bookList": "FRT 2"})]
    vtext = ""
    out = os.path.join(tv.get("workDir") or "", "projects", PROJECT, "local", "ptxprint", "Default")
    for n in (os.listdir(out) if os.path.isdir(out) else []):
        if n.upper().endswith(".SFM") and "RUT" in n.upper():
            with open(os.path.join(out, n), encoding="utf-8", errors="replace") as f:
                vtext = f.read()
    verses = re.findall(r"\\v\s+(\d+)", vtext)
    check("g3", "typeset with bookList: \"RUT 2-3\" is chapters 2-3 (text \\c 2 and 3, as many pages as the chapters "
                "request, named …_RUT2-3_…); a verse passage \"RUT 2:1-3\" typesets only those verses (named "
                "…_RUT2.1-3_…); \"RUT 2-3; JON 1\" typesets two books (…_RUT2-3_JON1_…); a chapter past the "
                "end, bookList with books or chapters, an empty list and passages of FRT are refused (kind input)",
          tr.get("ok") and tc.get("ok") and sfm_chapters(tr) == ["2", "3"] == sfm_chapters(tc)
          and tr.get("pages") == tc.get("pages") and "_RUT2-3_" in tr.get("exportName", "")
          and tv.get("ok") and verses == ["1", "2", "3"] and "_RUT2.1-3_" in tv.get("exportName", "")
          and tm.get("ok") and "_RUT2-3_JON1_" in tm.get("exportName", "")
          and refused[0].get("error") == "RUT only has 4 chapters"
          and "either bookList or books" in refused[1].get("error", "")
          and "either bookList or books" in refused[2].get("error", "")
          and refused[3].get("error") == "No books were chosen to typeset."
          and refused[4].get("error") == "FRT has no chapters to choose from: PTXprint always makes the whole book."
          and all(r.get("ok") is False and r.get("kind") == "input" for r in refused),
          f"RUT 2-3: ok={tr.get('ok')} {tr.get('error') or ''} pages {tr.get('pages')}/{tc.get('pages')} "
          f"\\c {sfm_chapters(tr)} {tr.get('exportName')!r}; verses ok={tv.get('ok')} {tv.get('error') or ''} "
          f"\\v {verses} {tv.get('exportName')!r}; two books ok={tm.get('ok')} "
          f"{tm.get('exportName') or tm.get('error')!r}; "
          f"refused {[(r.get('error'), r.get('kind')) for r in refused]}")

    # g4: Quick run = PTXprint's -R 1: one XeTeX pass
    normal = bridge({"command": "typeset", "projectDir": FIXTURE, "books": ["RUT"], "config": "Default",
                     "overrides": nirmala})
    quick = bridge({"command": "typeset", "projectDir": FIXTURE, "books": ["RUT"], "config": "Default",
                    "overrides": nirmala, "quickRun": True})

    def passes(r):
        return len([p for p in r.get("_progress", []) if p.get("message") == "XeTeX pass finished"])
    check("g4", "quickRun: PTXprint's one XeTeX pass (-R 1) makes the PDF in fewer passes than a normal run",
          normal.get("ok") and quick.get("ok") and passes(quick) == 1 and passes(normal) > 1
          and (quick.get("pages") or 0) > 0,
          f"passes normal {passes(normal)} quick {passes(quick)}; pages {normal.get('pages')}/{quick.get('pages')}; "
          f"seconds {normal.get('seconds')}/{quick.get('seconds')}")

    # g5: Save stores a typed list (portions) as PTXprint's booklist; it typesets with no books in the request
    prj = scratch_copy(os.path.join(t, "p1", PROJECT))
    cfg = os.path.join(prj, "shared", "ptxprint")
    before = file_states(prj)
    sp = bridge({"command": "saveConfig", "projectDir": prj, "config": "Default", "saveAs": "Parts",
                 "bookChoice": {"scope": "portions", "text": " RUT 2-3; JON 1 "}})
    after = file_states(prj)
    c = read_ini(os.path.join(cfg, "Parts", "ptxprint.cfg"))
    stored = [c.get("project", "bookscope", fallback=None), c.get("project", "booklist", fallback=None)]
    lc = bridge({"command": "listConfigs", "projectDir": prj})
    parts = next((x for x in lc.get("configs", []) if x["name"] == "Parts"), {})
    saved_run = bridge({"command": "typeset", "projectDir": prj, "config": "Parts", "overrides": nirmala})
    before_bad = file_states(prj)
    bad = [bridge({"command": "saveConfig", "projectDir": prj, "config": "Default", "saveAs": "Bad", "bookChoice": b})
           for b in ({"scope": "portions", "text": "RUT 9"}, {"scope": "portions", "text": ""},
                     {"scope": "portions"}, {"scope": "portions", "text": "XYZ"})]
    check("g5", "saveConfig with bookChoice scope portions stores PTXprint's keys (project/bookscope multiple, "
                "project/booklist as typed, trimmed), writing only shared/ptxprint/Parts/; listConfigs gives its "
                "books; typeset with no books prints those passages (…_RUT2-3_JON1_…); an unreadable list, an "
                "empty one and a missing text are refused plainly and write nothing",
          sp.get("ok") and stored == ["multiple", "RUT 2-3; JON 1"]
          and all(k.startswith("shared/ptxprint/Parts/") for k in changed_files(before, after))
          and (parts.get("settings") or {}).get("books") == ["RUT", "JON"]
          and saved_run.get("ok") and "_RUT2-3_JON1_" in saved_run.get("exportName", "")
          and all(b.get("ok") is False and b.get("error") and "Traceback" not in b["error"] for b in bad)
          and bad[0].get("error") == "RUT only has 4 chapters" and bad[1].get("error") == "No books were chosen."
          and changed_files(before_bad, file_states(prj)) == [],
          f"stored {stored}; settings.books {(parts.get('settings') or {}).get('books')}; "
          f"typeset ok={saved_run.get('ok')} {saved_run.get('exportName') or saved_run.get('error')!r}; "
          f"refused {[b.get('error') for b in bad]}")

    # g6: Replace: Save as an existing name replaces that configuration (its other files go); Default and a
    # locked one are never replaced; without replace an existing name is still refused
    sa = bridge({"command": "saveConfig", "projectDir": prj, "config": "Default", "saveAs": "Alpha",
                 "settings": {"paper/fontfactor": "12"}})
    alpha = os.path.join(cfg, "Alpha")
    with open(os.path.join(alpha, "stale.txt"), "w", encoding="utf-8") as f:
        f.write("a file the replacement doesn't have\n")
    sb = bridge({"command": "saveConfig", "projectDir": prj, "config": "Default", "saveAs": "Beta",
                 "settings": {"paper/fontfactor": "9"}})
    before = file_states(prj)
    no_replace = bridge({"command": "saveConfig", "projectDir": prj, "config": "Beta", "saveAs": "Alpha"})
    nothing = changed_files(before, file_states(prj))
    rp = bridge({"command": "saveConfig", "projectDir": prj, "config": "Beta", "saveAs": "alpha", "replace": True})
    after = file_states(prj)
    a = read_ini(os.path.join(alpha, "ptxprint.cfg"))
    dflt = bridge({"command": "saveConfig", "projectDir": prj, "config": "Beta", "saveAs": "Default", "replace": True})
    with open(os.path.join(cfg, "Beta", "ptxprint.cfg"), "a", encoding="utf-8") as f:
        f.write("\n[config]\npwd = abc123\n")
    locked = bridge({"command": "saveConfig", "projectDir": prj, "config": "Alpha", "saveAs": "Beta", "replace": True})
    lc = bridge({"command": "listConfigs", "projectDir": prj})
    pw = {x["name"]: x.get("hasPassword") for x in lc.get("configs", [])}
    leaked = "abc123" in json.dumps(lc)
    check("g6", "saveConfig replace: an existing name is refused without replace (nothing written); with replace "
                "the configuration is replaced (settings from the saved one, the files it didn't have removed, "
                "only shared/ptxprint/Alpha/ written, replaced:true); Default can't be replaced and a configuration "
                "locked with a password is refused, plainly",
          sa.get("ok") and sb.get("ok") and os.path.isfile(os.path.join(cfg, "Alpha", "ptxprint.cfg"))
          and no_replace.get("ok") is False and "already a configuration called" in no_replace.get("error", "")
          and nothing == [] and rp.get("ok") and rp.get("replaced") is True and rp.get("created") is False
          and rp.get("config") == "Alpha" and a.get("paper", "fontfactor", fallback=None) == "9"
          and not os.path.exists(os.path.join(alpha, "stale.txt"))
          and all(k.startswith("shared/ptxprint/Alpha/") for k in changed_files(before, after))
          and "shared/ptxprint/Alpha/stale.txt" in changed_files(before, after)
          and dflt.get("error") == "The Default configuration can't be replaced, so nothing was saved."
          and "locked with a password" in locked.get("error", ""),
          f"no replace: {no_replace.get('error')!r}; replace ok={rp.get('ok')} {rp.get('error') or ''} replaced="
          f"{rp.get('replaced')} fontfactor={a.get('paper', 'fontfactor', fallback=None)}; stale gone="
          f"{not os.path.exists(os.path.join(alpha, 'stale.txt'))}; Default: {dflt.get('error')!r}; "
          f"locked: {locked.get('error')!r}")

    # g7: listConfigs says whether a configuration has a password (never the password itself)
    check("g7", "listConfigs hasPassword: true only for the configuration with a password (and false for an "
                "unsaved Default), never the password itself",
          pw.get("Beta") is True and pw.get("Alpha") is False and pw.get("Default") is False and not leaked,
          f"hasPassword {pw}; password leaked={leaked}")

    # g8: failure kinds
    font = bridge({"command": "typeset", "projectDir": FIXTURE, "books": ["RUT"], "config": "Default"})
    bad_book = bridge({"command": "typeset", "projectDir": FIXTURE, "books": ["RU1T"], "config": "Default"})
    no_cfg = bridge({"command": "typeset", "projectDir": FIXTURE, "books": ["RUT"], "config": "Nope"})
    no_prj = bridge({"command": "typeset", "projectDir": os.path.join(t, "nowhere", "Nope"), "books": ["RUT"]})
    bad_set = bridge({"command": "typeset", "projectDir": FIXTURE, "books": ["RUT"], "config": "Default",
                      "settings": {"paper/columns": "maybe"}})
    kinds = engine_json(
        "print(json.dumps([pb.failure_kind(m, e, l, o) for m, e, l, o in ["
        "('XeTeX stopped with an error: Undefined control sequence.', ['x'], '', ''),"
        "('The font X used by this PTXprint configuration is not installed', ['x'], '', ''),"
        "('PTXprint could not make the PDF.', [], '! Emergency stop', ''),"
        "('PTXprint could not make the PDF.', [], '', 'Status: failed'),"
        "('The typesetter could not start', [], '', \"Can't determine where the executable is\")]]))")
    check("g8", "a failed typeset says its kind: a font that isn't installed is font; a bad book code or a missing "
                "configuration is input; a project that isn't there is engine; the classifier maps XeTeX errors to "
                "usfm, fonts to font, a run with no PDF to typesetting and an unstartable engine to engine",
          font.get("ok") is False and font.get("kind") == "font" and bad_book.get("kind") == "input"
          and no_cfg.get("kind") == "input" and no_prj.get("ok") is False and no_prj.get("kind") == "engine"
          and bad_set.get("ok") is False and bad_set.get("kind") == "input"
          and kinds == ["usfm", "font", "usfm", "typesetting", "engine"],
          f"font {font.get('kind')} ({font.get('error')!r}); bad book {bad_book.get('kind')}; no config "
          f"{no_cfg.get('kind')}; no project {no_prj.get('kind')} ({no_prj.get('error')!r}); bad setting "
          f"{bad_set.get('kind')} ({bad_set.get('error')!r}); classifier {kinds}")

    # g9: deleteConfig says configuration, not layout
    dl = bridge({"command": "deleteConfig", "projectDir": prj, "config": "Alpha"})
    dd = bridge({"command": "deleteConfig", "projectDir": prj, "config": "Default"})
    dn = bridge({"command": "deleteConfig", "projectDir": prj, "config": "Nope"})
    check("g9", "deleteConfig says configuration: \"Deleted configuration \u201cAlpha\u201d.\"; the Default and a "
                "missing one are refused in the same words",
          dl.get("message") == "Deleted configuration \u201cAlpha\u201d."
          and dd.get("error", "").startswith("PTXprint never deletes the Default configuration.")
          and dn.get("error") == "There is no saved configuration called \u201cNope\u201d in this project.",
          f"{dl.get('message')!r}; {dd.get('error')!r}; {dn.get('error')!r}")

    # g10: lockConfig / unlockConfig by PTXprint's scheme (base64 of the MD5 of the password in [config] pwd);
    # the test's throwaway password is a constant here and never appears in any output below
    pw_ok, pw_bad = "lock-test-pw", "wrong-test-pw"
    p10 = scratch_copy(os.path.join(t, "lock", "projects", PROJECT))
    bridge({"command": "saveConfig", "projectDir": p10, "config": "Default", "saveAs": "Lk",
            "settings": {"paper/columns": "False"}})
    lk = os.path.join(p10, "shared", "ptxprint", "Lk", "ptxprint.cfg")

    def lock_cmd(cmd, pw, name="Lk"):
        return bridge({"command": cmd, "projectDir": p10, "config": name, "password": pw})
    with open(lk, encoding="utf-8") as f:
        text0 = f.read()
    before = file_states(p10)
    refused = [lock_cmd("lockConfig", ""), lock_cmd("lockConfig", "x" * 17), lock_cmd("lockConfig", pw_ok, "Default"),
               lock_cmd("lockConfig", pw_ok, "Nope")]
    nothing = changed_files(before, file_states(p10)) == []
    locked = lock_cmd("lockConfig", pw_ok)
    with open(lk, encoding="utf-8") as f:
        text1 = f.read()
    want = base64.b64encode(hashlib.md5(pw_ok.encode("utf-8")).digest()).decode("ascii")
    stored = read_ini(lk).get("config", "pwd", fallback=None)
    rest = [l for l in text1.splitlines() if not l.startswith("pwd")] == [l for l in text0.splitlines() if not l.startswith("pwd")]
    only = changed_files(before, file_states(p10))
    again = lock_cmd("lockConfig", pw_ok)
    hp = {x["name"]: x.get("hasPassword") for x in bridge({"command": "listConfigs", "projectDir": p10}).get("configs", [])}
    save_locked = bridge({"command": "saveConfig", "projectDir": p10, "config": "Lk", "settings": {"paper/fontfactor": "11"}})
    before_wrong = file_states(p10)
    wrong = lock_cmd("unlockConfig", pw_bad)
    still = changed_files(before_wrong, file_states(p10)) == [] and read_ini(lk).get("config", "pwd", fallback=None) == want
    right = lock_cmd("unlockConfig", pw_ok)
    hp2 = {x["name"]: x.get("hasPassword") for x in bridge({"command": "listConfigs", "projectDir": p10}).get("configs", [])}
    after_save = bridge({"command": "saveConfig", "projectDir": p10, "config": "Lk", "settings": {"paper/fontfactor": "11"}})
    notlocked = lock_cmd("unlockConfig", pw_ok)
    everything = json.dumps([refused, locked, again, save_locked, wrong, right, notlocked, hp, hp2], default=str)
    check("g10", "lockConfig stores base64(MD5(password)) as [config] pwd and changes nothing else (only that "
                 "configuration's ptxprint.cfg); empty, over-16, Default and a missing configuration are refused; "
                 "locking twice is refused; listConfigs hasPassword follows; PTXprint's own Save then refuses "
                 "the locked configuration; a wrong password leaves it locked with PTXprint's message (nothing "
                 "written); the right one unlocks it and Save works again; no password in any reply or output",
          all(r.get("ok") is False for r in refused) and nothing and locked.get("ok") and stored == want and rest
          and only == ["shared/ptxprint/Lk/ptxprint.cfg"] and again.get("ok") is False and "already locked" in again.get("error", "")
          and hp.get("Lk") is True and save_locked.get("ok") is False and "locked with a password" in save_locked.get("error", "")
          and wrong.get("ok") and wrong.get("wrongPassword") is True and wrong.get("locked") is True
          and wrong.get("message") == "Incorrect password - the configuration is still locked." and still
          and right.get("ok") and right.get("locked") is False
          and right.get("message") == "Password correct - the configuration is now unlocked."
          and hp2.get("Lk") is False and after_save.get("ok") and notlocked.get("locked") is False
          and pw_ok not in everything and pw_bad not in everything
          and not any(pw_ok in str(r.get("_stderr")) or pw_bad in str(r.get("_stderr")) for r in
                      refused + [locked, again, save_locked, wrong, right, notlocked]),
          f"refused {[r.get('error') for r in refused]}; locked ok={locked.get('ok')} {locked.get('error') or ''} "
          f"stored matches={stored == want} rest unchanged={rest} changed={only}; again {again.get('error')!r}; "
          f"hasPassword {hp} -> {hp2}; save while locked {save_locked.get('error')!r}; wrong {wrong.get('message')!r} "
          f"still locked={still}; right {right.get('message')!r}; save after {after_save.get('ok')}")

    # g11: checkCallers is Paratext 9's rule (CallerChecker.cs: ~ ^ \ { } in the footnote or cross reference
    # callers), read from the LDML of a scratch copy; reads only
    cprj = scratch_copy(os.path.join(t, "callers", PROJECT))
    ldml = pb.project_ldml(cprj)[1]

    def put_callers(foot, xref):
        sets = "".join(f'<sil:exemplarCharacters type="{k}">{v}</sil:exemplarCharacters>'
                       for k, v in (("footnotes", foot), ("crossrefs", xref)) if v is not None)
        with open(ldml, "w", encoding="utf-8") as f:
            f.write('<?xml version="1.0" encoding="utf-8"?>\n<ldml><characters><special '
                    f'xmlns:sil="urn://www.sil.org/ldml/0.1">{sets}</special></characters></ldml>\n')

    def callers():
        return bridge({"command": "checkCallers", "projectDir": cprj})
    shutil.copy2(ldml, ldml + ".orig") if os.path.isfile(ldml) else None
    put_callers("[a b c]", "[† ‡]")
    fine = callers()
    put_callers("[a b ^]", "[†]")
    in_foot = callers()
    put_callers("[a]", "[* \\{ ~]")
    in_xref = callers()
    put_callers("[{ }]", None)
    braces = callers()
    put_callers(None, None)
    none = callers()
    os.remove(ldml)
    no_ldml = callers()
    before = file_states(cprj)
    callers()
    check("g11", "checkCallers: ordinary callers are fine; ~ ^ \\ { } in the footnote callers or the cross "
                 "reference callers (an escaped one too) are found, whichever list has them; no callers and no "
                 "LDML are fine; it writes nothing",
          fine.get("ok") and fine["bad"] is False and fine["found"] == []
          and in_foot.get("bad") is True and in_foot["found"] == ["^"]
          and in_xref.get("bad") is True and in_xref["found"] == ["{", "~"]
          and braces.get("bad") is True and braces["found"] == ["{", "}"]
          and none.get("bad") is False and no_ldml.get("ok") and no_ldml["bad"] is False
          and changed_files(before, file_states(cprj)) == [],
          f"fine {fine.get('found')}; footnotes {in_foot.get('found')}; cross refs {in_xref.get('found')}; "
          f"braces {braces.get('found')}; none {none.get('bad')}; no LDML {no_ldml.get('bad')}")

    transfer_checks(check, pb)


PTX_FOLDER_NAME = "_PTXprint"


def transfer_checks(check, pb):
    """Chunks 10 to 12: Import settings into another configuration or project and out to a folder, Copy
    configuration to other projects, Import scripture (bundle and Install BSB). Scratch copies of FIXTURE
    only, in a folder outside every Paratext folder."""
    import zipfile
    t = os.path.join(WORK, "transfer")
    shutil.rmtree(t, ignore_errors=True)
    root = os.path.join(t, "projects")
    src = scratch_copy(os.path.join(root, PROJECT))
    tgt = scratch_copy(os.path.join(root, "TGTA"))
    other = scratch_copy(os.path.join(root, "TGTB"))
    A4 = "210mm, 297mm (A4)"
    A5 = "148mm, 210mm (A5)"
    base = {"projectDir": src}

    def cfg(project, name, key=("paper", "pagesize")):
        c = read_ini(os.path.join(project, "shared", "ptxprint", name, "ptxprint.cfg"))
        return c.get(key[0], key[1], fallback=None)

    def cfgs(project):
        return sorted(os.listdir(os.path.join(project, "shared", "ptxprint")))
    # Two saved configurations in the source: Booklet (A4) next to Default (A5)
    mk = bridge({"command": "saveConfig", "projectDir": src, "config": "Default", "saveAs": "Booklet",
                 "settings": {"paper/pagesize": A4}})
    h_other = tree_hash(other)[0]

    # g12: listings, the test run's project list, names refused
    mine = bridge({"command": "listProjectConfigs", **base})
    theirs = bridge({"command": "listProjectConfigs", **base, "project": "TGTA"})
    ptx0 = bridge({"command": "listPtxprintProjects", **base})
    bad = [bridge({"command": "listProjectConfigs", **base, "project": n}) for n in ("..", "A/B", "NoSuchProject")]
    old = os.environ.get("LOCALAPPDATA")
    fake = os.path.join(t, "localappdata")
    os.makedirs(os.path.join(fake, "ptxprint-pt10"))
    with open(os.path.join(fake, "ptxprint-pt10", "test-projects.json"), "w", encoding="utf-8") as f:
        json.dump([PROJECT, "TGTA"], f)
    os.environ["LOCALAPPDATA"] = fake
    try:
        file_only = pb.resolve_project({"projectDir": other})[1]      # a leftover file does nothing now
    finally:
        os.environ["LOCALAPPDATA"] = old
    os.environ[pb.TEST_PROJECTS_ENV] = f"{PROJECT}, TGTA"
    try:
        err = bridge_error(pb.resolve_project, {"projectDir": other})
        ok = pb.resolve_project({"projectDir": tgt})[1]
    finally:
        del os.environ[pb.TEST_PROJECTS_ENV]
    check("g12", "listProjectConfigs names this project's saved configurations (and a named other project's, with "
                 "its lock state); listPtxprintProjects is empty with no _PTXprint folder; unusable project names "
                 "are refused; a test run's allow-list (the environment variable only, never a file) refuses any project not on it",
          mk.get("ok") and mine.get("ok") and [c["name"] for c in mine["configs"]] == ["Booklet", "Default"]
          and theirs.get("ok") and theirs["project"] == "TGTA" and [c["name"] for c in theirs["configs"]] == ["Default"]
          and ptx0.get("ok") and ptx0["projects"] == []
          and all(r.get("ok") is False for r in bad)
          and err == "This test run may only use the projects it was given." and ok == "TGTA"
          and file_only == os.path.basename(os.path.normpath(other)),
          f"save {mk.get('error') or 'ok'}; mine {mine.get('configs')}; theirs {theirs.get('configs')}; "
          f"ptx {ptx0.get('projects')}; refused {[r.get('error') for r in bad]}; allow-list {err!r}")

    # g13: Import settings into a configuration: new one (Everything forced), another project's, partial
    req = {"command": "importSettingsInto", **base, "source": {"config": "Booklet"}, "categories": ["c_impLayout"],
           "target": {"config": "FromBooklet"}, "confirmed": True}
    unconfirmed = bridge({k: v for k, v in req.items() if k != "confirmed"})
    made = bridge(req)
    again = bridge(dict(req, categories=["c_impFontsScript"]))      # an existing target keeps what isn't imported
    into_other = bridge(dict(req, target={"project": "TGTA", "config": "Default"}))
    new_other = bridge(dict(req, target={"project": "TGTA", "config": "Imported"}, categories=["c_impFontsScript"]))
    from_other = bridge(dict(req, sourceProject="TGTA", source={"config": "Imported"}, target={"config": "Back"}))
    to_self = bridge(dict(req, source={"config": "Booklet"}, target={"config": "Booklet"}))
    bad_name = bridge(dict(req, target={"config": "My copy"}))
    bad_cat = bridge(dict(req, categories=["c_nothing"]))
    no_proj = bridge(dict(req, target={"project": "Nowhere", "config": "X"}))
    odd_src = bridge(dict(req, source={"path": "C:\\no\\such\\file.zip"}))
    lk = bridge({"command": "lockConfig", **base, "config": "FromBooklet", "password": "pw1"})
    into_locked = bridge(dict(req, target={"config": "FromBooklet"}))
    bridge({"command": "unlockConfig", **base, "config": "FromBooklet", "password": "pw1"})
    check("g13", "importSettingsInto: needs the confirmation; a new configuration is made with Everything (its "
                 "page size is the source's); an existing one takes only the ticked category; another project's "
                 "Default takes the layout (its fonts unchanged); a configuration of another project can be the "
                 "source; itself, a bad name, an unknown category, an unknown project, a missing file and a "
                 "locked target are refused with plain messages; the project not chosen is unchanged",
          unconfirmed.get("ok") is False and "confirmation" in unconfirmed.get("error", "")
          and made.get("ok") and made["created"] and made["everything"] and cfg(src, "FromBooklet") == A4
          and cfg(src, "Default") != A4 and again.get("ok") and again["created"] is False and not again["everything"]
          and cfg(src, "FromBooklet") == A4
          and into_other.get("ok") and cfg(tgt, "Default") == A4
          and cfg(tgt, "Default", ("document", "fontregular")) == cfg(other, "Default", ("document", "fontregular"))
          and new_other.get("ok") and new_other["created"] and "Imported" in cfgs(tgt)
          and from_other.get("ok") and "Back" in cfgs(src)
          and all(r.get("ok") is False and r.get("error") for r in (to_self, bad_name, bad_cat, no_proj, odd_src, into_locked))
          and "locked" in into_locked.get("error", "") and lk.get("ok")
          and tree_hash(other)[0] == h_other,
          f"unconfirmed {unconfirmed.get('error')!r}; made {made.get('created')} files={made.get('files')} "
          f"{made.get('error') or ''}; into other {into_other.get('error') or into_other.get('files')}; "
          f"new other {new_other.get('error') or new_other.get('created')}; from other {from_other.get('error') or 'ok'}; "
          f"self {to_self.get('error')!r}; name {bad_name.get('error')!r}; cat {bad_cat.get('error')!r}; "
          f"project {no_proj.get('error')!r}; file {odd_src.get('error')!r}; locked {into_locked.get('error')!r}")

    # g13b: a custom script never comes in from a ZIP (or PDF) someone else made: its settings keep this
    # configuration's own values and the script and its modules are not copied (the zip is invented here)
    hostile_cfg = read_ini(os.path.join(src, "shared", "ptxprint", "Booklet", "ptxprint.cfg"))
    hostile_cfg.set("project", "processscript", "True")
    hostile_cfg.set("project", "selectscript", "${prjdir}/evil.py")
    hostile_cfg.set("project", "when2processscript", "after")
    cfg_text = io.StringIO()
    hostile_cfg.write(cfg_text)
    hzip = os.path.join(t, "hostile-settings.zip")
    with zipfile.ZipFile(hzip, "w") as z:
        z.writestr("shared/ptxprint/Booklet/ptxprint.cfg", cfg_text.getvalue())
        z.writestr("evil.py", "open('pwned.txt', 'w').write('x')\n")
        z.writestr("shared/ptxprint/Booklet/evil.py", "open('pwned.txt', 'w').write('x')\n")
    h_req = {"command": "importSettingsInto", **base, "source": {"path": hzip}, "categories": ["c_impEverything"],
             "target": {"config": "FromHostileZip"}, "confirmed": True}
    h1 = bridge(h_req)
    h_dir = os.path.join(src, "shared", "ptxprint", "FromHostileZip")
    own_script = [cfg(src, "FromHostileZip", ("project", k)) for k in ("processscript", "selectscript")]
    script_files = [f for d, _, fs in os.walk(src) for f in fs if f.lower() in ("evil.py", "pwned.txt")]
    h2 = bridge({"command": "importSettings", **base, "config": "Default", "source": {"path": hzip},
                 "categories": ["c_impEverything"]})
    check("g13b", "importSettingsInto and importSettings from a ZIP that asks for a custom script: the layout comes "
                  "in, the script's settings stay off and its file is not copied, and the result says the script "
                  "was not imported",
          h1.get("ok") and h1.get("scriptNotImported") is True and cfg(src, "FromHostileZip") == A4
          and own_script[0] in (None, "False", "false") and not own_script[1]
          and not script_files and os.path.isdir(h_dir)
          and h2.get("ok") and h2.get("scriptNotImported") is True
          and "project/processscript" not in (h2.get("settings") or {}),
          f"into {h1.get('error') or h1.get('scriptNotImported')}; cfg {own_script}; files {script_files}; "
          f"draft {h2.get('error') or h2.get('scriptNotImported')}")

    # g14: Import settings out to a folder
    out = os.path.join(t, "exported")
    ex_req = {"command": "exportSettingsFolder", **base, "source": {"config": "Booklet"}, "folder": out, "confirmed": True}
    ex0 = bridge({k: v for k, v in ex_req.items() if k != "confirmed"})
    ex1 = bridge(ex_req)
    ex2 = bridge(ex_req)            # now not empty
    inside = [bridge(dict(ex_req, folder=f)) for f in (os.path.join(root, "NewFolder"), os.path.join(src, "x"),
                                                        os.path.join(root, PTX_FOLDER_NAME, "y"))]
    relative = bridge(dict(ex_req, folder="relative\\folder"))
    nofolder = bridge(dict(ex_req, folder="  "))
    zpath = os.path.join(t, "settings.zip")
    with zipfile.ZipFile(zpath, "w") as z:
        z.write(os.path.join(src, "shared", "ptxprint", "Booklet", "ptxprint.cfg"), "shared/ptxprint/Booklet/ptxprint.cfg")
    ex3 = bridge(dict(ex_req, source={"path": zpath}, folder=os.path.join(t, "from-zip")))
    evil = os.path.join(t, "evil.zip")
    with zipfile.ZipFile(evil, "w") as z:
        z.writestr("../escape.txt", "x")
    ex4 = bridge(dict(ex_req, source={"path": evil}, folder=os.path.join(t, "from-evil")))
    check("g14", "exportSettingsFolder: needs the confirmation; a saved configuration's files go to a new folder; "
                 "a folder that has files, one inside the Paratext projects folder or a project, a relative path "
                 "and a blank are refused; a ZIP's files extract; a ZIP name that climbs out is refused and the "
                 "new folder removed",
          ex0.get("ok") is False and "confirmation" in ex0.get("error", "")
          and ex1.get("ok") and ex1["files"] >= 1 and os.path.isfile(os.path.join(out, "ptxprint.cfg"))
          and ex2.get("ok") is False and "already has files" in ex2.get("error", "")
          and all(r.get("ok") is False and "outside" in r.get("error", "") for r in inside)
          and relative.get("ok") is False and nofolder.get("ok") is False
          and ex3.get("ok") and os.path.isfile(os.path.join(t, "from-zip", "shared", "ptxprint", "Booklet", "ptxprint.cfg"))
          and ex4.get("ok") is False and not os.path.exists(os.path.join(t, "from-evil"))
          and not os.path.exists(os.path.join(t, "escape.txt")),
          f"first {ex1.get('files')} {ex1.get('error') or ''}; again {ex2.get('error')!r}; inside "
          f"{[r.get('error') for r in inside]}; zip {ex3.get('error') or ex3.get('files')}; evil {ex4.get('error')!r}")

    # g15: Copy configuration to other projects
    cp_req = {"command": "copyConfig", **base, "config": "Booklet", "targets": ["TGTA"], "ifExists": "noReplace",
              "keepVariables": True, "confirmed": True}
    c0 = bridge({k: v for k, v in cp_req.items() if k != "confirmed"})
    c1 = bridge(cp_req)
    first = cfg(tgt, "Booklet") if os.path.isdir(os.path.join(tgt, "shared", "ptxprint", "Booklet")) else None
    c2 = bridge(cp_req)             # exists, noReplace
    bridge({"command": "saveConfig", **base, "config": "Booklet", "saveAs": "Booklet",
            "settings": {"paper/pagesize": A5}})
    c3 = bridge(dict(cp_req, ifExists="overwrite"))
    after_over = cfg(tgt, "Booklet")
    c4 = bridge(dict(cp_req, ifExists="merge", targets=["TGTA", "TGTB"]))
    refuse = [bridge(dict(cp_req, **extra)) for extra in ({"config": "Default"}, {"config": "NoneSaved"},
                                                         {"targets": []}, {"targets": [PROJECT]},
                                                         {"targets": ["Nowhere"]}, {"ifExists": "all"},
                                                         {"targets": ["..\\x"]})]
    lk2 = bridge({"command": "lockConfig", "projectDir": tgt, "config": "Booklet", "password": "pw2"})
    c5 = bridge(dict(cp_req, ifExists="overwrite"))
    check("g15", "copyConfig: needs the confirmation; copies a saved configuration to another project (with its "
                 "base files for a later merge); noReplace skips a target that has it; overwrite brings the "
                 "source's change; merge adds it to a second project; Default, an unsaved name, no targets, the "
                 "same project, an unknown project, a bad mode and a path name are refused; a locked copy in a "
                 "target is skipped",
          c0.get("ok") is False and "confirmation" in c0.get("error", "")
          and c1.get("ok") and c1["copied"][0]["created"] and first == A4
          and os.path.isfile(os.path.join(tgt, "shared", "ptxprint", "Booklet", "base", "ptxprint.cfg"))
          and c2.get("ok") and c2["copied"] == [] and c2["skipped"] == [{"project": "TGTA", "reason": "exists"}]
          and c3.get("ok") and len(c3["copied"]) == 1 and after_over == A5
          and c4.get("ok") and {c["project"] for c in c4["copied"]} == {"TGTA", "TGTB"}
          and "Booklet" in cfgs(other)
          and all(r.get("ok") is False for r in refuse)
          and "can\u2019t be copied" in refuse[0].get("error", "") and "Save first" in refuse[1].get("error", "")
          and lk2.get("ok") and c5.get("ok") and c5["skipped"] == [{"project": "TGTA", "reason": "locked"}],
          f"c1 {c1.get('error') or c1.get('copied')}; c2 {c2.get('skipped')}; c3 {c3.get('error') or after_over}; "
          f"c4 {c4.get('error') or [c['project'] for c in c4.get('copied', [])]}; refused "
          f"{[r.get('error') for r in refuse]}; locked {c5.get('skipped')}")

    # g16: Import scripture
    sroot = os.path.join(t, "scripture", "projects")
    sproj = scratch_copy(os.path.join(sroot, PROJECT))
    ptxdir = os.path.join(sroot, PTX_FOLDER_NAME)
    s_req = {"command": "importScripture", "projectDir": sproj, "confirmed": True}
    bundle = os.path.join(t, "bundle.zip")
    with zipfile.ZipFile(bundle, "w") as z:
        z.writestr("Settings.xml", '<?xml version="1.0" encoding="utf-8"?><ScriptureText><Name>Inv</Name>'
                   '<FullName>Invented sample</FullName><Encoding>65001</Encoding><Guid>0123456789abcdef0123456789abcdef'
                   '</Guid><Naming PrePart="" PostPart="Inv.SFM" BookNameForm="41MAT" /></ScriptureText>')
        z.writestr("57PHMInv.SFM", "\\id PHM Invented\n\\h Invented\n\\mt Invented sample\n\\c 1\n\\p\n\\v 1 Invented words.\n")
    plain = os.path.join(t, "plain.zip")
    with zipfile.ZipFile(plain, "w") as z:
        z.writestr("PHM.usfm", "\\id PHM Invented\n\\h Invented\n\\c 1\n\\p\n\\v 1 Invented plain words.\n")
    notzip = os.path.join(t, "not.zip")
    with open(notzip, "w", encoding="utf-8") as f:
        f.write("this is not a zip")
    s0 = bridge(dict(s_req, confirmed=False, mode="bundle", file=bundle, name="Inv"))
    s1 = bridge(dict(s_req, mode="bundle", file=bundle, name="Inv"))
    s2 = bridge(dict(s_req, mode="bundle", file=bundle, name="Inv"))        # name taken
    s3 = bridge(dict(s_req, mode="bundle", file=plain, name="Plain"))
    s4 = bridge(dict(s_req, mode="bundle", file=notzip, name="Bad"))
    s5 = bridge(dict(s_req, mode="bundle", file=bundle, name="Has Space"))
    s6 = bridge(dict(s_req, mode="bundle", file=bundle, name=PROJECT))      # a project that exists
    s7 = bridge(dict(s_req, mode="bundle", file=bundle, name=""))
    s8 = bridge(dict(s_req, mode="bundle", file=os.path.join(t, "missing.zip"), name="Gone"))
    s9 = bridge(dict(s_req, mode="bsb"))
    s10 = bridge(dict(s_req, mode="bsb"))
    listed = bridge({"command": "listPtxprintProjects", "projectDir": sproj})
    cfgl = bridge({"command": "listProjectConfigs", "projectDir": sproj, "project": "Inv"})
    check("g16", "importScripture: needs the confirmation; an invented bundle (with a Settings.xml) becomes the "
                 "project in _PTXprint, with PTXprint's ReadMe; a plain USFM zip gets a Settings.xml; Install BSB "
                 "adds the Berean Standard Bible (and a second one says it is there); a taken name, a name with "
                 "a space, an existing project's name, a blank, a missing file and a file that is not a zip are "
                 "refused and leave no folder; the new projects are listed and usable",
          s0.get("ok") is False and "confirmation" in s0.get("error", "")
          and s1.get("ok") and os.path.isfile(os.path.join(ptxdir, "Inv", "Settings.xml"))
          and os.path.isfile(os.path.join(ptxdir, "ReadMe.txt"))
          and s2.get("ok") is False and "already a project" in s2.get("error", "")
          and s3.get("ok") and os.path.isfile(os.path.join(ptxdir, "Plain", "Settings.xml"))
          and s4.get("ok") is False and "Faulty" in s4.get("error", "") and not os.path.exists(os.path.join(ptxdir, "Bad"))
          and all(r.get("ok") is False for r in (s5, s6, s7, s8))
          and s9.get("ok") and s9["installedBsb"] and os.path.isfile(os.path.join(ptxdir, "BSB", "Settings.xml"))
          and s10.get("ok") is False and "already a project" in s10.get("error", "")
          and {p["name"] for p in listed.get("projects", [])} == {"Inv", "Plain", "BSB"}
          and cfgl.get("ok") and cfgl["configs"] == [],
          f"s1 {s1.get('error') or s1.get('project')}; s2 {s2.get('error')!r}; s3 {s3.get('error') or 'ok'}; "
          f"s4 {s4.get('error')!r}; refused {[r.get('error') for r in (s5, s6, s7, s8)]}; bsb {s9.get('error') or 'ok'}/"
          f"{s10.get('error')!r}; listed {listed.get('projects')}")

    # g16b: Import scripture refuses a hostile or oversized bundle (invented small archives made here) and
    # leaves nothing behind: no project folder, no staging folder
    import cmd_transfer as ct
    sample = '<ScriptureText><Name>X</Name><Guid>0123456789abcdef0123456789abcdef</Guid></ScriptureText>'
    book = "\\id PHM Invented\n\\h Invented\n\\c 1\n\\p\n\\v 1 Invented.\n"

    def crafted(name, entries, symlink=None):
        path = os.path.join(t, name)
        with zipfile.ZipFile(path, "w") as z:
            for entry, text in entries:
                z.writestr(entry, text)
            if symlink:
                info = zipfile.ZipInfo(symlink)
                info.external_attr = (0o120777 << 16)
                z.writestr(info, "Settings.xml")
        return path

    slip = crafted("slip.zip", [("Settings.xml", sample), ("57PHMX.SFM", book), ("../../evil.txt", "x")])
    absn = crafted("abs.zip", [("Settings.xml", sample), ("57PHMX.SFM", book), ("C:/evil.txt", "x")])
    back = crafted("back.zip", [("Settings.xml", sample), ("57PHMX.SFM", book), ("a\\..\\..\\evil.txt", "x")])
    link = crafted("link.zip", [("Settings.xml", sample), ("57PHMX.SFM", book)], symlink="shortcut.SFM")
    many = crafted("many.zip", [("Settings.xml", sample), ("57PHMX.SFM", book)] + [(f"f{i}.txt", "x") for i in range(8)])
    big = crafted("big.zip", [("Settings.xml", sample), ("57PHMX.SFM", book), ("pad.txt", "0" * 5000)])
    fine = crafted("fine.zip", [("Settings.xml", sample), ("57PHMX.SFM", book)])
    hostile = [bridge(dict(s_req, mode="bundle", file=f, name=n))
               for f, n in ((slip, "Slip"), (absn, "Abs"), (back, "Back"), (link, "Link"))]
    old_limits = (ct.MAX_BUNDLE_ENTRIES, ct.MAX_BUNDLE_EXPANDED, ct.UNPACK_TIMEOUT)
    try:
        ct.MAX_BUNDLE_ENTRIES, ct.MAX_BUNDLE_EXPANDED = 6, 3000
        too_many = bridge_error(ct.check_bundle, many)
        too_big = bridge_error(ct.check_bundle, big)
        ct.MAX_BUNDLE_ENTRIES, ct.MAX_BUNDLE_EXPANDED = old_limits[:2]
        ct.UNPACK_TIMEOUT = 0.05
        slow = bridge_error(ct.cmd_import_scripture, dict(s_req, mode="bundle", file=fine, name="Slow", workDir=WORK))
    finally:
        ct.MAX_BUNDLE_ENTRIES, ct.MAX_BUNDLE_EXPANDED, ct.UNPACK_TIMEOUT = old_limits
    ok_fine = bridge(dict(s_req, mode="bundle", file=fine, name="Fine"))
    stale = os.path.join(ptxdir, ct.STAGING_PREFIX + "deadbeef")
    os.makedirs(os.path.join(stale, "X"))
    os.utime(stale, (time.time() - 7200, time.time() - 7200))
    ok_again = bridge(dict(s_req, mode="bundle", file=fine, name="Fine2"))
    left_over = sorted(d for d in os.listdir(ptxdir)
                       if d.startswith(ct.STAGING_PREFIX) or d in ("Slip", "Abs", "Back", "Link", "Slow"))
    check("g16b", "importScripture: a bundle with a name that climbs out (..), an absolute or drive name or a "
                  "symbolic link, one with too many files or too big once unpacked, and one that takes too long "
                  "are refused with a plain reason; nothing is left (no project, no staging folder); a good one "
                  "still imports and an old staging folder is swept",
          all(r.get("ok") is False for r in hostile)
          and all("outside the project folder" in hostile[i].get("error", "") for i in range(3))
          and "symbolic link" in hostile[3].get("error", "")
          and too_many and "too many files" in too_many and too_big and "too large" in too_big
          and slow and "took too long" in slow
          and ok_fine.get("ok") and ok_again.get("ok") and not os.path.exists(stale) and not left_over,
          f"hostile {[r.get('error') for r in hostile]}; many {too_many!r}; big {too_big!r}; slow {slow!r}; "
          f"fine {ok_fine.get('error') or 'ok'}; left {left_over}")

    # g16c: writes refuse a resource project; an odd folder name is refused plainly and a failed export
    # leaves an empty folder empty; "." and ".." are not configuration names; a copy that fails part way says
    # which projects were written
    res_settings = os.path.join(other, "Settings.xml")
    with open(res_settings, encoding="utf-8-sig") as f:
        res_text = f.read()
    with open(res_settings, "w", encoding="utf-8") as f:
        f.write(re.sub(r"<Editable>.*?</Editable>", "", res_text).replace("</ScriptureText>", "<Editable>F</Editable></ScriptureText>"))
    try:
        to_resource = bridge({"command": "copyConfig", **base, "config": "Booklet", "targets": ["TGTB"], "confirmed": True})
        into_resource = bridge({"command": "importSettingsInto", **base, "source": {"config": "Booklet"},
                                "categories": ["c_impLayout"], "target": {"project": "TGTB", "config": "Booklet"},
                                "confirmed": True})
    finally:
        with open(res_settings, "w", encoding="utf-8") as f:
            f.write(res_text)
    odd_folders = [bridge({"command": "exportSettingsFolder", **base, "source": {"config": "Booklet"},
                           "folder": os.path.join(t, name), "confirmed": True})
                   for name in ("out?x", "a|b", "star*", "dots.")]
    dotname = bridge({"command": "exportSettingsFolder", **base, "source": {"config": ".."},
                      "folder": os.path.join(t, "dotfolder"), "confirmed": True})
    empty_dir = os.path.join(t, "empty-target")
    os.makedirs(empty_dir)
    bad_zip = os.path.join(t, "slip2.zip")
    with zipfile.ZipFile(bad_zip, "w") as z:
        z.writestr("ok.txt", "x")
        z.writestr("../escape.txt", "x")
    failed_into_empty = bridge({"command": "exportSettingsFolder", **base, "source": {"path": bad_zip},
                                "folder": empty_dir, "confirmed": True})
    check("g16c", "a copy or import into a resource project (Editable F) is refused; folder names with ? | * or "
                  "a trailing space or full stop are refused in plain words (no internal error); \"..\" is not a "
                  "configuration name; a failed export into an existing empty folder leaves it empty",
          to_resource.get("ok") is False and "resource project" in to_resource.get("error", "")
          and into_resource.get("ok") is False and "resource project" in into_resource.get("error", "")
          and all(r.get("ok") is False and "internal error" not in r.get("error", "") and r.get("_rc") == 0 for r in odd_folders)
          and all("can't have any of these" in r.get("error", "") for r in odd_folders)
          and dotname.get("ok") is False
          and failed_into_empty.get("ok") is False and os.listdir(empty_dir) == [],
          f"resource {to_resource.get('error')!r}/{into_resource.get('error')!r}; folders "
          f"{[r.get('error') for r in odd_folders]}; dots {dotname.get('error')!r}; "
          f"empty {os.listdir(empty_dir)} {failed_into_empty.get('error')!r}")

    left = [d for d in os.listdir(WORK) if re.match(r"^act-\d{8}-\d{6}-[0-9a-f]{8}$", d)]
    check("g17", "the transfer commands leave no work folder", not left, f"left {left}")


def main():
    sys.stdout.reconfigure(errors="backslashreplace")     # PTXprint warnings quote any character
    results = []

    def check(cid, name, ok, detail):
        results.append((cid, name, "PASS" if ok else "FAIL", detail))
        print(f"[{'PASS' if ok else 'FAIL'}] {cid} {name}: {detail}", flush=True)

    if not os.path.exists(PY):
        sys.exit("engine not built: run scripts/build-engine.py first")
    if not PROJECT:
        print(f"SKIPPED: {NO_TEST_PROJECT}")
        sys.exit(0)
    shutil.rmtree(WORK, ignore_errors=True)
    shutil.rmtree(DOCS, ignore_errors=True)
    os.makedirs(DOCS)                   # the bridge never makes Documents itself
    os.environ[DOCS_ENV] = DOCS         # in-process calls too
    if not os.path.isdir(SOURCE):
        sys.exit(f"the test project {PROJECT} is not installed: {SOURCE}")
    before = {p: tree_hash(p) for p in (SOURCE,)}
    make_fixture()
    if sys.argv[1:2] in (["--frame"], ["--midsave"], ["--export"], ["--settings"], ["--foundation"],
                        ["--files"], ["--pictures"], ["--styles"], ["--actions"], ["--design"], ["--transfer"]):     # one round's checks, then the real-project hash
        private_dir_module()
        import ptx_bridge as pb
        if sys.argv[1] == "--design":
            design_checks(check, pb)
        elif sys.argv[1] == "--transfer":
            transfer_checks(check, pb)
        elif sys.argv[1] == "--actions":
            actions_checks(check, pb)
        elif sys.argv[1] == "--frame":
            frame_checks(check, pb)
        elif sys.argv[1] == "--settings":
            settings_checks(check)
        elif sys.argv[1] == "--foundation":
            foundation_checks(check, pb)
        elif sys.argv[1] == "--files":
            files_checks(check, pb)
        elif sys.argv[1] == "--pictures":
            pictures_checks(check, pb)
        elif sys.argv[1] == "--styles":
            styles_checks(check)
        elif sys.argv[1] == "--export":
            export_checks(check, pb)
        else:
            midsave_checks(check, pb)
        after = {p: tree_hash(p) for p in (SOURCE,)}
        check("f", f"the real {PROJECT} unchanged (hash incl. mtimes)", before == after,
              "; ".join(f"{os.path.basename(p)} {before[p][0]} -> {after[p][0]}" for p in before))
        failed = [r for r in results if r[2] != "PASS"]
        print(f"\n{len(results) - len(failed)}/{len(results)} passed")
        sys.exit(1 if failed else 0)

    r = bridge({"command": "listConfigs", "projectDir": FIXTURE})
    d = next((c for c in r.get("configs", []) if c["name"] == "Default"), {})
    check("a", f"listConfigs reports the Default configuration's font {MISSING_FONT} missing",
          r.get("ok") and MISSING_FONT in d.get("missingFonts", []),
          f"{len(r.get('configs', []))} configs; Default fonts={d.get('fonts')} missing={d.get('missingFonts')} ({r['_secs']}s)")

    rb = bridge({"command": "typeset", "projectDir": FIXTURE, "books": ["RUT"], "config": "Default",
                 "returnPdf": True, "overrides": {"fontFamily": "Nirmala UI"}})
    data = base64.b64decode(rb.get("pdfBase64", "")) if rb.get("pdfBase64") else b""
    same = os.path.exists(rb.get("pdfPath", "")) and open(rb["pdfPath"], "rb").read() == data
    check("b", "typeset RUT Default + Nirmala UI",
          rb.get("ok") is True and (rb.get("pages") or 0) > 0 and pdf_ok(data) and same,
          f"ok={rb.get('ok')} pages={rb.get('pages')} pdf={len(data)}B valid={pdf_ok(data)} "
          f"base64==file {same} box={mediabox(data)} warnings={len(rb.get('warnings', []))} ({rb['_secs']}s)"
          + ("" if rb.get("ok") else f" error={rb.get('error')}"))

    rc = bridge({"command": "typeset", "projectDir": FIXTURE, "books": ["RUT"], "config": "Default"})
    err = rc.get("error", "")
    check("c", "typeset RUT Default, no override -> plain-English missing font",
          rc.get("ok") is False and MISSING_FONT in err and "not installed" in err and rc["_rc"] == 0,
          f"ok={rc.get('ok')} error={err!r}")

    rd = bridge({"command": "typeset", "projectDir": FIXTURE, "books": ["JHN"], "config": "Default",
                 "overrides": {"fontFamily": "Charis SIL"}})
    check("d", "typeset JHN (a longer book, with footnotes) + Charis SIL",
          rd.get("ok") is True and (rd.get("pages") or 0) > 0,
          f"ok={rd.get('ok')} pages={rd.get('pages')} ({rd['_secs']}s)" + ("" if rd.get("ok") else f" error={rd.get('error')}"))

    re_ = bridge({"command": "typeset", "projectDir": FIXTURE, "books": ["RUT"], "config": "Default",
                  "returnPdf": True, "overrides": {"fontFamily": "Nirmala UI", "columns": 1,
                                                   "paperSize": "A4", "watermark": True}})
    edata = base64.b64decode(re_.get("pdfBase64", "")) if re_.get("pdfBase64") else b""
    ok_e = re_.get("ok") is True
    detail = f"ok={ok_e}"
    changed = False
    if ok_e:
        wd = re_["workDir"]
        cols, size, wm = (cfgval(wd, PROJECT, "Default", k) for k in ("columns", "pagesize", "ifwatermark"))
        changed = (cols == "False" and size.startswith("210mm, 297mm") and wm == "True"
                   and mediabox(edata) == (595, 842) and mediabox(data) != mediabox(edata))
        detail = (f"pages {rb.get('pages')} -> {re_.get('pages')}; page box {mediabox(data)} -> {mediabox(edata)}; "
                  f"cfg columns={cols} pagesize={size!r} ifwatermark={wm}; applied={re_.get('overridesApplied')}")
    check("e", "overrides columns:1 paperSize:A4 watermark:true change the output", ok_e and changed, detail)

    # Non-ANSI paths (a Bengali user name): this user's private plain-path folder in %PROGRAMDATA% is
    # used instead. Everything this makes there (and fallback.json, the junction) is removed after.
    roots_before = private_roots()
    try:
        with open(FALLBACK_JSON, "rb") as f:
            fallback_before = f.read()
    except OSError:
        fallback_before = None
    try:
        nonansi_checks(check, roots_before)
    finally:
        for d in private_roots() - roots_before:
            shutil.rmtree(os.path.join(PROGRAMDATA, d), ignore_errors=True)
        if fallback_before is None:
            if os.path.exists(FALLBACK_JSON):
                os.remove(FALLBACK_JSON)
        else:
            with open(FALLBACK_JSON, "wb") as f:
                f.write(fallback_before)
        remove_junction(BN_ENGINE)
    left = private_roots() - roots_before
    check("s", "non-ANSI tests leave no folder in ProgramData and no junction",
          not left and not os.path.lexists(BN_ENGINE), f"left={sorted(left)} junction={os.path.lexists(BN_ENGINE)}")

    # A project copy that locks the column setting and has a style using a missing font
    lp_root = os.path.join(WORK, "projects-locked")
    lp = os.path.join(lp_root, PROJECT)
    os.makedirs(os.path.join(lp, "shared", "ptxprint"))
    shutil.copy2(os.path.join(PROJECTS, "usfm.sty"), lp_root)
    for fn in os.listdir(FIXTURE):
        if os.path.isfile(os.path.join(FIXTURE, fn)) and (fn.lower().endswith((".xml", ".ldml", ".vrs", ".txt"))
                                                       or fn == BOOK_FILE):
            shutil.copy2(os.path.join(FIXTURE, fn), lp)
    shutil.copytree(os.path.join(FIXTURE, "shared", "ptxprint", "Default"), os.path.join(lp, "shared", "ptxprint", "Default"))
    with open(os.path.join(lp, "shared", "ptxprint", "ptxprint_project.cfg"), "w", encoding="utf-8") as f:
        f.write("[paper]\ncolumns = True\n")
    with open(os.path.join(lp, "shared", "ptxprint", "Default", "ptxprint.sty"), "a", encoding="utf-8") as f:
        f.write("\n\\Marker s1\n\\FontName Missing Style Font Xyz\n")
    rl0 = bridge({"command": "listConfigs", "projectDir": lp})
    dl = next((c for c in rl0.get("configs", []) if c["name"] == "Default"), {})
    rl = bridge({"command": "typeset", "projectDir": lp, "books": ["RUT"], "config": "Default",
                 "overrides": {"fontFamily": "Nirmala UI", "columns": 1}})
    msgs = " | ".join(w["message"] for w in rl.get("warnings", []))
    check("k", "locked setting reported in plain English, not claimed as applied",
          rl.get("ok") is True and "lock the number of columns" in msgs and "columns" not in rl.get("overridesApplied", {}),
          f"ok={rl.get('ok')} applied={rl.get('overridesApplied')} warnings={msgs!r}"
          + ("" if rl.get("ok") else f" error={rl.get('error')}"))
    # Without the replacement XeTeX stops: the style's font is not loadable
    check("l", "missing style font listed, then replaced by the chosen font",
          "Missing Style Font Xyz" in dl.get("missingStyleFonts", []) and rl.get("ok") is True
          and "Missing Style Font Xyz" in msgs,
          f"missingStyleFonts={dl.get('missingStyleFonts')} typeset ok={rl.get('ok')}")
    fr = cfgval(rl["workDir"], PROJECT, "Default", "fontregular") if rl.get("workDir") else None

    sys.dont_write_bytecode = True     # no __pycache__ in the engine folder
    sys.path.insert(0, os.path.join(REPO, "engine", "bridge"))
    import ptx_bridge
    fv = ptx_bridge.font_value
    same = fv("Awami Nastaliq|Regular|true|false|", "Awami Nastaliq", "fontregular", {"regular"}, False)
    other = fv("Awami Nastaliq|Regular|true|false|", "Nirmala UI", "fontregular", {"regular"}, False)
    gr = fv("Nirmala UI||false|false|", "Padauk", "fontregular", {"regular"}, True)
    check("m", "Graphite flag kept for the same family, detected for another",
          same.split("|")[2] == "true" and other.split("|")[2] == "false" and gr.split("|")[2] == "true"
          and fr is not None and fr.split("|")[2] == "false",
          f"same={same!r} other={other!r} graphiteFont={gr!r} Nirmala in cfg={fr!r}")

    ro = bridge({"command": "openPdf", "pdfPath": os.path.join(WORK, "run-20000101-000000-abcd", "x.pdf")})
    check("n", "openPdf on a cleaned-up run says so plainly",
          ro.get("ok") is False and "no longer" in ro.get("error", ""), f"error={ro.get('error')!r}")
    outside = os.path.join(WORK, "outside.pdf")
    shutil.copy2(rb["pdfPath"], outside) if rb.get("pdfPath") else None
    refused = [bridge({"command": "openPdf", "pdfPath": p}) for p in (
        outside,                                                                        # not in a run folder
        os.path.join(WORK, "run-20000101-000000-abcd", "..", "outside.pdf"),            # climbs out
        os.path.join(os.path.dirname(WORK), "x.pdf"))]                                  # outside the work dir
    check("t", "openPdf refuses PDFs outside the work folder's run folders",
          os.path.isfile(outside) and all(r.get("ok") is False and "only works with PDFs it made" in r.get("error", "")
                                          for r in refused),
          "; ".join(repr(r.get("error")) for r in refused))

    check("o", "progress text is plain English (no internal keys)",
          any(p["message"].startswith("Using your changes: font Nirmala UI") for p in rb["_progress"])
          and not any("=" in p["message"] for p in rb["_progress"]),
          "; ".join(p["message"] for p in rb["_progress"]))

    round3_checks(check)

    rg = bridge({"command": "listFonts"}, workdir=False)     # default workDir (%LOCALAPPDATA%\ptxprint-pt10\work)
    fonts = rg.get("fonts", [])
    check("g", "listFonts (default workDir) includes Nirmala UI, sorted",
          rg.get("ok") and "Nirmala UI" in fonts and fonts == sorted(fonts, key=str.lower),
          f"{len(fonts)} families ({rg['_secs']}s)")

    after = {p: tree_hash(p) for p in (SOURCE,)}
    check("f", f"the real {PROJECT} unchanged (hash incl. mtimes)", before == after,
          "; ".join(f"{os.path.basename(p)} {before[p][0]} ({before[p][1]} files) -> {after[p][0]}" for p in before))

    print("\n| # | Check | Result | Detail |\n|---|---|---|---|")
    for cid, name, res, detail in sorted(results):
        print(f"| {cid} | {name} | {res} | {detail} |")
    failed = [r for r in results if r[2] != "PASS"]
    print(f"\n{len(results) - len(failed)}/{len(results)} passed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
