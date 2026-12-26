#!/usr/bin/env python3
"""Undo. It keeps copies of your agent's files, so nothing it does to them is final.

It looks before and after everything your agent does, and once a minute in between. A file that is gone or empty without
your OK is put back at once. Your OK is for the files you saw in the question, and only while that command runs: what
another one loses at the same time comes back. Every older version stays for 30 days:   undo list      undo back prices.txt
A very big file may have no copy. Then it says so, and your agent asks before a command touches that file.

In the image it runs as its own small service. The copies are in a folder your agent cannot open, so whatever a trick
makes it do, they are still there. Only Hermes itself can tell it that you said OK. A command it runs can't.
It handles your agent's files only with your agent's own rights, never with more.
Without the image (somebody testing on a laptop) the same code runs inside the agent and keeps the copies next to it.
"""
import atexit
import contextlib
import fnmatch
import hashlib
import json
import os
import re
import selectors
import signal
import socket
import sqlite3
import stat
import struct
import sys
import threading
import time

HOME = os.path.abspath(os.environ.get("HERMES_HOME", "/opt/data"))
SOCKET = os.environ.get("UNDO_SOCKET", "/run/total-recall/undo.sock")
BACK = ("workspace", "inbox", "skills")  # what goes missing here is put back
ALSO = ("memories", "SOUL.md")           # here older versions are kept, and that is all
DAYS = 30
MAX_FILES = 60_000
MB = 1024 * 1024
BIG = 25 * MB                            # above this a copy takes real room, so these get half of it, and not every change gets a copy
SLOW = 500 * MB                          # above this it is copied in a quiet moment, not while your agent waits
HUGE = 1024 * MB                         # above this there is no copy, only a second name for the file: safe from deleting, not from being changed
AUDIT = "total-recall-audit-"            # test files of the app, which takes them away itself

# Made by programs, not by people. They come and go all day.
SKIP = {".git", "node_modules", "__pycache__", ".venv", "venv", "site-packages", ".cache", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".next", ".turbo", "tmp", ".tmp", ".hub", ".Trash"}
BUILT = {"dist", "build", "target", "out", "coverage"}  # only next to one of these:
BUILDERS = {"package.json", "Cargo.toml", "pyproject.toml", "setup.py", "Makefile", "pom.xml", "build.gradle", "go.mod"}
PASSING = re.compile(r"(?:~|\.(?:tmp|temp|swp|swx|part|crdownload|lock|pid|pyc|log|db-wal|db-shm|db-journal|sqlite-wal|sqlite-shm))$|^\.#|^~\$|^\.nfs|^\.undo-")
NO_FOLLOW = getattr(os, "O_NOFOLLOW", 0)


def named(path, names):
    """Is this one of these files, or in one of these folders? They may hold * and ?. True stands for every file, None for none."""
    if not names or names is True:
        return bool(names)
    here = path.split("/")
    return any(len(here) >= len(n) and all(a == b or fnmatch.fnmatchcase(a, b) for a, b in zip(here, n)) for n in (str(n).split("/") for n in names))


class Undo:
    def __init__(self, home=HOME, store=None, agent=None):
        self.home = home
        self.agent = agent  # (uid, gid) when this runs as its own service
        self.store = store or f"{home}/backups/undo"
        self.lock = threading.RLock()
        self.open = {}      # calls that are not done: id -> [when, the files the owner said yes to (None: no yes, True: all it does)]
        self.seen = {}      # processes of Hermes that have the asking part in them: pid -> when it last said so
        self.guard = None   # does the Hermes that answers you have it? None: can't tell yet
        self.copied = {}    # big files: path -> when it last got a real copy
        self.starting = True  # big files wait for a quiet moment then too, so this is awake in a second
        self.dropped = False
        self.lost = []      # what it could not put back, for the one who asks next
        self.trouble = None
        with self.as_agent():
            if os.path.islink(os.path.dirname(self.store)):
                os.unlink(os.path.dirname(self.store))
            os.makedirs(os.path.dirname(self.store), exist_ok=True)
        os.makedirs(self.store, mode=0o700, exist_ok=True)
        if agent and (os.path.islink(self.store) or os.lstat(self.store).st_uid != os.geteuid()):
            aside = f"{self.store}-{int(time.time())}"
            os.rename(self.store, aside)  # not ours, so nothing in it can be trusted
            os.makedirs(self.store, mode=0o700)
        os.chmod(self.store, 0o700)
        self.dir = os.open(self.store, os.O_RDONLY)
        self.at = f"/proc/self/fd/{self.dir}" if agent else self.store  # stays right even when somebody renames the folder
        os.makedirs(f"{self.at}/copies", mode=0o700, exist_ok=True)
        # As a service the list lives in memory and is written down as one whole file, so a crash can't leave half of it.
        self.db = sqlite3.connect(":memory:" if agent else f"{self.at}/undo.db", timeout=10, check_same_thread=False, isolation_level=None)
        self.saved = (0, 0.0)
        if agent and os.path.exists(f"{self.at}/undo.db"):
            with open(f"{self.at}/undo.db", "rb") as file:
                self.db.deserialize(file.read())
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, sha TEXT, size INTEGER, mtime INTEGER, ino INTEGER, mode INTEGER, blank INTEGER, since REAL);
            CREATE TABLE IF NOT EXISTS versions (id INTEGER PRIMARY KEY, path TEXT, sha TEXT, size INTEGER, mtime INTEGER, mode INTEGER, at REAL, why TEXT);
            CREATE TABLE IF NOT EXISTS put_back (at REAL, path TEXT, how TEXT, by TEXT);
            CREATE INDEX IF NOT EXISTS versions_path ON versions (path, at);
        """)
        self.settle(yes=True, by="start")
        self.starting = False

    # ---------- whose hands ----------
    @contextlib.contextmanager
    def as_agent(self):
        """Everything that touches the agent's own folders happens with the agent's rights."""
        if not self.agent or os.geteuid() != 0:
            yield
            return
        os.setegid(self.agent[1])
        os.seteuid(self.agent[0])
        try:
            yield
        finally:
            os.seteuid(0)
            os.setegid(0)

    # ---------- looking ----------
    def scan(self):
        found, blind, repos, count = {}, [], [], 0
        with self.as_agent():
            for root in (*BACK, *ALSO):
                stack = [root]
                while stack:
                    rel = stack.pop()
                    full = f"{self.home}/{rel}"
                    try:
                        info = os.lstat(full)
                        if stat.S_ISREG(info.st_mode):
                            found[rel] = (info.st_size, info.st_mtime_ns, info.st_ino, info.st_mode & 0o777)
                            continue
                        if not stat.S_ISDIR(info.st_mode):
                            continue
                        with os.scandir(full) as entries:
                            here = list(entries)
                    except FileNotFoundError:
                        continue
                    except OSError:
                        blind.append(rel)  # it can't look in there right now, so it doesn't call anything in there missing
                        continue
                    built = any(e.name in BUILDERS for e in here)
                    if any(e.name == ".git" for e in here):
                        repos.append(rel)
                    for e in here:
                        try:
                            if e.is_symlink() or PASSING.search(e.name):
                                continue
                            if e.is_dir(follow_symlinks=False):
                                if e.name not in SKIP and not (built and e.name in BUILT):
                                    stack.append(f"{rel}/{e.name}")
                            elif e.is_file(follow_symlinks=False):
                                info = e.stat(follow_symlinks=False)
                                found[f"{rel}/{e.name}"] = (info.st_size, info.st_mtime_ns, info.st_ino, info.st_mode & 0o777)
                                count += 1
                        except OSError:
                            continue
                    if count > MAX_FILES:
                        raise RuntimeError(f"There are more than {MAX_FILES:,} files in its folders.")
        return found, blind, repos

    def keep(self, path, quiet=False):
        """Puts a copy of one file away. Returns its fingerprint, and whether there is nothing in it.
        A big file gets a second name first ("big-..."). In a quiet moment that becomes a real copy, when there is room."""
        with self.as_agent():
            fd = os.open(f"{self.home}/{path}", os.O_RDONLY | NO_FOLLOW | getattr(os, "O_NONBLOCK", 0))
        with os.fdopen(fd, "rb") as source:
            info = os.fstat(source.fileno())
            if not stat.S_ISREG(info.st_mode):
                raise OSError("not a file")
            size = info.st_size
            real = (self.fits(size) and (quiet or (size <= SLOW and not self.starting)) and time.time() - self.copied.get(path, 0) > 600) if size > BIG else size <= 64 * 1024 or not self.full()
            if not real:
                sha = f"big-{info.st_ino:x}-{info.st_mtime_ns:x}"
                if not os.path.exists(self.copy(sha)):
                    os.makedirs(os.path.dirname(self.copy(sha)), mode=0o700, exist_ok=True)
                    if self.agent:
                        os.link(f"/proc/self/fd/{source.fileno()}", self.copy(sha), follow_symlinks=True)
                    else:
                        os.link(f"{self.home}/{path}", self.copy(sha), follow_symlinks=False)
                return sha, 0
            digest, part, blank, read = hashlib.sha256(), f"{self.at}/part-{os.getpid()}-{threading.get_ident()}", size < 4096, 0
            try:
                with open(os.open(part, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as out:
                    while chunk := source.read(MB):
                        digest.update(chunk)
                        out.write(chunk)
                        read += len(chunk)
                        blank = blank and not chunk.strip()
                now = os.fstat(source.fileno())
                if read != size or (now.st_size, now.st_mtime_ns) != (size, info.st_mtime_ns):
                    raise OSError("it changed while it was being read")  # half a copy is no copy
                sha = digest.hexdigest()
                if os.path.exists(self.copy(sha)):
                    os.unlink(part)
                else:
                    os.makedirs(os.path.dirname(self.copy(sha)), mode=0o700, exist_ok=True)
                    os.replace(part, self.copy(sha))
            except OSError:
                with contextlib.suppress(OSError):
                    os.unlink(part)
                raise
        if size > BIG:
            self.copied[path] = time.time()
        return sha, int(blank)

    def most(self):
        """The biggest file that gets a real copy: about a tenth of the disk, 1 GB at most."""
        return min(HUGE, self.room() // 2)

    def fits(self, size):
        """Is there room for a real copy of a big file? The oldest versions of big files make way for it."""
        disk = os.statvfs(self.at)
        if size > self.most() or disk.f_bavail * disk.f_frsize < size + 500 * MB:
            return False
        held = """SELECT coalesce(sum(size), 0) FROM (SELECT DISTINCT sha, size FROM (SELECT sha, size FROM files UNION SELECT sha, size FROM versions) WHERE size > ? AND sha NOT LIKE 'big-%')"""
        while self.db.execute(held, (BIG,)).fetchone()[0] + size > self.room() // 2:
            old = self.db.execute("SELECT id FROM versions WHERE size > ? AND sha NOT LIKE 'big-%' ORDER BY at LIMIT 1", (BIG,)).fetchone()
            if not old:
                return False
            self.db.execute("DELETE FROM versions WHERE id = ?", old)
            self.dropped = True
        return True

    def whole(self, sha, size, mtime):
        """Is this copy still what it was? A second name for a file changes along with that file."""
        try:
            now = os.stat(self.copy(sha))
        except OSError:
            return False
        return now.st_size == size and (not sha.startswith("big-") or now.st_mtime_ns == mtime)

    def bare(self):
        """The files without a real copy: [path, size]."""
        return self.db.execute("SELECT path, size FROM files WHERE sha LIKE 'big-%' ORDER BY size DESC LIMIT 50").fetchall()

    def catch_up(self):
        """In a quiet moment: real copies of big files that have been left alone for a minute."""
        start = time.time()
        for path, sha, size, mtime in self.db.execute("SELECT path, sha, size, mtime FROM files WHERE sha LIKE 'big-%' ORDER BY size").fetchall():
            if time.time() - start > 5:
                break
            if time.time() - mtime / 1e9 < 60 or not self.whole(sha, size, mtime):
                continue
            with contextlib.suppress(OSError):
                new, _ = self.keep(path, quiet=True)
                if not new.startswith("big-"):
                    self.db.execute("UPDATE files SET sha = ? WHERE path = ? AND sha = ?", (new, path, sha))

    def copy(self, sha):
        return f"{self.at}/copies/{sha[-2:]}/{sha}"

    def room(self):
        disk = os.statvfs(self.at)
        return max(300 * MB, min(5 * 1024 * MB, disk.f_blocks * disk.f_frsize // 5))

    def full(self):
        """Big files have their own half, so one video never costs your documents their copies."""
        return self.db.execute("SELECT coalesce(sum(size), 0) FROM (SELECT sha, max(size) AS size FROM (SELECT sha, size FROM files UNION SELECT sha, size FROM versions) WHERE size <= ? AND sha NOT LIKE 'big-%' GROUP BY sha)", (BIG,)).fetchone()[0] > self.room()

    # ---------- deciding ----------
    def settle(self, by, yes=None, only=BACK, patient=False, git=False):
        """Compares the folders with what it knew. What is gone or empty goes back, except the files in `yes`: the owner agreed to those.
        What another approved command is taking right now is left alone. That is settled when that one is done."""
        others = self.running()
        now = time.time()
        found, blind, repos = self.scan()
        known = {r[0]: r[1:] for r in self.db.execute("SELECT path, sha, size, mtime, ino, mode, blank, since FROM files")}
        inside = lambda p, folders: any(p == f or p.startswith(f"{f}/") for f in folders)
        gone = [p for p in known if p not in found and not inside(p, blind)]
        new = {p for p, f in found.items() if p not in known or known[p][1:4] != f[:3]}
        back, lost = [], []
        self.db.execute("BEGIN IMMEDIATE")
        try:
            # The same file under another name is not a lost file.
            by_ino = {found[p][2]: p for p in new}
            for p in list(gone):
                q = by_ino.get(known[p][3])
                if q and found[q][:2] == known[p][1:3] and q.split("/")[0] in BACK:
                    gone.remove(p)
                    if q in known:  # it took the place of another file, whose older version is kept below
                        self.db.execute("DELETE FROM files WHERE path = ?", (p,))
                    else:
                        self.db.execute("UPDATE files SET path = ?, mode = ? WHERE path = ?", (q, found[q][3], p))
                        new.discard(q)
            fine = lambda p: (named(p, yes) or p.split("/")[0] not in only or (git and inside(p, repos))
                              or (patient and (now - known[p][6] < 90 or os.path.basename(p).startswith(AUDIT))))
            taken = lambda p: any(named(p, names) for names in others)
            for p in gone:
                if fine(p) or known[p][5]:
                    self.remember(p, known[p], "deleted", now)
                    self.db.execute("DELETE FROM files WHERE path = ?", (p,))
                elif not taken(p):
                    if self.put(p, known[p]):
                        back.append((p, "gone"))
                    elif self.put_older(p):
                        back.append((p, "older"))
                    elif not self.whole(known[p][0], known[p][1], known[p][2]):
                        lost.append(p)
                        self.db.execute("DELETE FROM files WHERE path = ?", (p,))
            for p in sorted(new):
                try:
                    sha, blank = self.keep(p)
                except OSError as err:
                    if err.errno == 28:
                        raise
                    continue  # it changed while it was being read; the next look gets it
                old = known.get(p)
                if old and blank and not old[5] and not fine(p):
                    if taken(p):
                        continue
                    if self.put(p, old):
                        back.append((p, "emptied"))
                        continue
                    if self.put_older(p):
                        back.append((p, "older"))
                        continue
                    if self.whole(old[0], old[1], old[2]):
                        continue  # the copy is fine, there was no room or no way to write it. The next look tries again.
                    lost.append(p)
                if old and old[0] != sha:
                    self.remember(p, old, "changed", now)
                size, mtime, ino, mode = found[p]
                self.db.execute("INSERT OR REPLACE INTO files VALUES (?, ?, ?, ?, ?, ?, ?, ?)", (p, sha, size, mtime, ino, mode, blank, old[6] if old else now))
            self.db.executemany("INSERT INTO put_back VALUES (?, ?, ?, ?)", [(now, p, how, by) for p, how in [*back, *((p, "lost") for p in lost)]])
            self.db.execute("COMMIT")
        except BaseException:
            self.db.execute("ROLLBACK")
            raise
        self.trouble = None
        self.lost += lost
        return back

    def remember(self, path, old, why, now):
        sha, size, mtime, _, mode, blank, _ = old
        if not blank and self.whole(sha, size, mtime):  # a second name that changed along is no older version
            self.db.execute("INSERT INTO versions (path, sha, size, mtime, mode, at, why) VALUES (?, ?, ?, ?, ?, ?, ?)", (path, sha, size, mtime, mode, now, why))

    def put_older(self, path):
        """The file itself has no whole copy. Then the newest version that has one, and that is what it says: older."""
        for sha, size, mtime, mode in self.db.execute("SELECT sha, size, mtime, mode FROM versions WHERE path = ? ORDER BY at DESC, id DESC", (path,)).fetchall():
            if self.whole(sha, size, mtime) and self.put(path, (sha, size, mtime, 0, mode)):
                self.db.execute("UPDATE files SET sha = ? WHERE path = ?", (sha, path))
                return True
        return False

    def put(self, path, old):
        """Writes one kept version back, with the agent's own rights. True only when all of it is there again."""
        sha, size, mtime, _, mode = old[:5]
        if not self.whole(sha, size, mtime):
            self.trouble = f"{path} was too big to keep a copy of, so it could not be put back."
            return False
        full, part = f"{self.home}/{path}", f"{self.home}/{os.path.dirname(path)}/.undo-{os.getpid()}-{sha[:8]}"
        try:
            with open(self.copy(sha), "rb") as source, self.as_agent():
                os.makedirs(os.path.dirname(full), exist_ok=True)
                with open(os.open(part, os.O_WRONLY | os.O_CREAT | os.O_EXCL | NO_FOLLOW, 0o600), "wb") as out:
                    while chunk := source.read(MB):
                        out.write(chunk)
                    os.fchmod(out.fileno(), mode or 0o644)
                if os.stat(part).st_size != size:
                    raise OSError(5, "only a part of it could be written")
                os.utime(part, ns=(mtime, mtime))
                if os.path.isdir(full) and not os.path.islink(full):
                    os.rename(full, f"{full}.other-{int(time.time())}")
                os.replace(part, full)
                info = os.lstat(full)
        except OSError as err:
            with self.as_agent(), contextlib.suppress(OSError):
                os.unlink(part)
            self.trouble = f"It could not put {path} back: {err.strerror}."
            return False
        self.db.execute("UPDATE files SET size = ?, mtime = ?, ino = ? WHERE path = ?", (info.st_size, info.st_mtime_ns, info.st_ino, path))
        return True

    # ---------- what the agent and the app use ----------
    def begin(self, call):
        with self.lock:
            self.tick()
            self.open[call] = [time.time(), None]
            self.lost = []
            return {"ok": True, "bare": [p for p, _ in self.bare()]}

    def goes(self, call, names):
        """The owner said yes to these files, and it starts now. What got lost before this moment was not part of that yes."""
        with self.lock:
            if call in self.open and self.open[call][1] is None:
                self.settle(by="while a question was open")
                self.open[call][1] = names
                self.write_down()
            return {"ok": True}

    def end(self, call, by="", ran=True, git=False):
        with self.lock:
            _, names = self.open.pop(call, (0, None))
            back = self.settle(by=by, yes=names if ran else None, git=git)
            self.write_down()
            lost, self.lost = self.lost, []
            return {"back": [{"path": p, "how": how} for p, how in back] if ran else [], "lost": lost if ran else []}

    def running(self):
        """The files that approved commands may be taking at this moment."""
        for call, (at, _) in list(self.open.items()):
            if time.time() - at > 32 * 60:  # longer than any question stays open
                del self.open[call]
        return [names for _, names in self.open.values() if names]

    def tick(self):
        """Between the calls: what a program left running in the background did."""
        with self.lock:
            back = self.settle(by="the background", only=("workspace", "inbox"), patient=True)
            self.write_down()
            return back

    def minute(self):
        """Once a minute, when nothing is waiting for an answer."""
        with self.lock:
            back = self.tick()
            if not self.open:
                self.catch_up()
            if self.dropped:
                self.sweep()
            return back

    def list(self, word="", limit=40):
        with self.lock:
            like = f"%{word}%"
            rows = self.db.execute("""SELECT v.id, v.path, v.why, v.at, v.size FROM versions v LEFT JOIN files f ON f.path = v.path
                WHERE v.path LIKE ? AND (f.sha IS NULL OR f.sha <> v.sha) ORDER BY v.at DESC, v.id DESC LIMIT ?""", (like, limit)).fetchall()
            return {"versions": [dict(zip(("id", "path", "why", "at", "size"), r)) for r in rows]}

    def back(self, path, version=None):
        """Brings an older version back. What is there now is kept too, so this can be undone as well."""
        with self.lock:
            lost = [p for p, _ in self.settle(by="undo")]  # asking for one file back is no OK to losing another
            path = str(path or "")
            path = (path[len(self.home) + 1:] if path.startswith(f"{self.home}/") else path).lstrip("./").rstrip("/")
            if version is None and path and any(p == path or p.endswith(f"/{path}") or f"/{path}/" in f"/{p}" for p in lost):
                self.write_down()
                return {"back": lost}  # that was the one, just as it was
            rows = self.db.execute("""SELECT v.id, v.path, v.sha, v.size, v.mtime, v.mode FROM versions v LEFT JOIN files f ON f.path = v.path
                WHERE (f.sha IS NULL OR f.sha <> v.sha) AND (v.path = ?1 OR v.path LIKE '%/' || ?1 OR (f.sha IS NULL AND (v.path LIKE ?1 || '/%' OR v.path LIKE '%/' || ?1 || '/%'))) AND (?2 IS NULL OR v.id = ?2)
                ORDER BY v.at DESC, v.id DESC""", (path, version)).fetchall()
            was = bool(rows) or self.db.execute("SELECT 1 FROM put_back WHERE how = 'lost' AND (path = ?1 OR path LIKE '%/' || ?1)", (path,)).fetchone()
            rows = [r for r in rows if self.whole(*r[2:5])]
            if was and not rows:
                return {"error": f"{path} was too big to keep a copy of, so there is no older version."}
            if not rows:
                return {"error": f"No older version of {path or 'that'} is kept. “undo list” shows what is."}
            latest = {}
            for r in rows:
                latest.setdefault(r[1], r)
            same = [p for p in latest if os.path.basename(p) == os.path.basename(path)]
            if len(same) > 1 and path not in latest and f"workspace/{path}" not in latest:
                return {"error": "More than one file has that name. Say which: " + ", ".join(sorted(same))}
            now, done = time.time(), []
            for p, (_, _, sha, size, mtime, mode) in latest.items():
                old = self.db.execute("SELECT sha, size, mtime, ino, mode, blank, since FROM files WHERE path = ?", (p,)).fetchone()
                if old:
                    self.remember(p, old, "before undo", now)
                self.db.execute("INSERT OR REPLACE INTO files VALUES (?, ?, ?, ?, 0, ?, 0, ?)", (p, sha, size, mtime, mode, now))
                if self.put(p, (sha, size, mtime, 0, mode)):
                    done.append(p)
                elif old:
                    self.db.execute("INSERT OR REPLACE INTO files VALUES (?, ?, ?, ?, ?, ?, ?, ?)", (p, *old))
                else:
                    self.db.execute("DELETE FROM files WHERE path = ?", (p,))
            self.write_down()
            return {"back": done + [p for p in lost if p not in done]} if done else {"error": self.trouble or "That did not work."}

    # ---------- housekeeping ----------
    def tidy(self):
        """Drops what is older than 30 days (big files: a day). When room gets short, older versions go first, never the copy of what is there now."""
        with self.lock:
            now, age = time.time(), "DELETE FROM versions WHERE at < ?"
            self.db.execute(age, (now - DAYS * 86400,))
            self.db.execute(f"{age} AND sha LIKE 'big-%'", (now - 86400,))
            self.db.execute("DELETE FROM put_back WHERE at < ?", (now - DAYS * 86400,))
            for sql, days in ((age, 7), (f"{age} AND why <> 'deleted'", 0.05), (age, 1)):
                if self.full():
                    self.db.execute(sql, (now - days * 86400,))
            self.sweep()

    def sweep(self):
        """Throws away the copies that nothing points to any more."""
        with self.lock:
            self.dropped = False
            used = {r[0] for r in self.db.execute("SELECT sha FROM files UNION SELECT sha FROM versions")}
            for folder in os.listdir(f"{self.at}/copies"):
                for sha in os.listdir(f"{self.at}/copies/{folder}"):
                    if sha not in used:
                        os.unlink(f"{self.at}/copies/{folder}/{sha}")
            self.save(now=True)

    def size(self):
        return self.db.execute("""SELECT coalesce(sum(size), 0) FROM (SELECT sha, max(size) AS size FROM (SELECT sha, size FROM files WHERE sha NOT LIKE 'big-%'
            UNION ALL SELECT sha, size FROM versions WHERE sha NOT LIKE 'big-%' OR sha NOT IN (SELECT sha FROM files)) GROUP BY sha)""").fetchone()[0]

    def save(self, now=False):
        """Only as a service: writes the list down in one go. A renamed folder gets its own name back."""
        if not self.agent or self.saved[0] == self.db.total_changes or (not now and time.time() - self.saved[1] < 3):
            return
        with open(os.open(f"{self.at}/undo.new", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as out:
            out.write(self.db.serialize())
            os.fsync(out.fileno())
        os.replace(f"{self.at}/undo.new", f"{self.at}/undo.db")
        self.saved = (self.db.total_changes, time.time())
        try:
            home = os.stat(self.store, follow_symlinks=False).st_ino == os.fstat(self.dir).st_ino
        except OSError:
            home = False
        if not home:
            with contextlib.suppress(OSError):
                if os.path.lexists(self.store):
                    os.rename(self.store, f"{self.store}-{int(time.time())}")
                os.rename(os.readlink(f"/proc/self/fd/{self.dir}"), self.store)

    def status(self):
        files = self.db.execute("SELECT count(*) FROM files").fetchone()[0]
        back = self.db.execute("SELECT at, path, how, by FROM put_back ORDER BY at DESC LIMIT 20").fetchall()
        return {"looked": int(time.time()), "apart": bool(self.agent), "guard": self.guard, "files": files, "bytes": self.size(), "trouble": self.trouble,
                "bare": [dict(zip(("path", "size"), r)) for r in self.bare()], "back": [dict(zip(("at", "path", "how", "by"), r)) for r in back]}

    def write_down(self):
        """A few numbers for the app's System check. Not the copies themselves."""
        try:
            self.save()
            text = json.dumps(self.status())
            with self.as_agent():
                part = f"{self.home}/backups/.undo-status"
                with open(part, "w", encoding="utf-8") as out:
                    out.write(text)
                os.replace(part, f"{self.home}/backups/undo.json")
        except (OSError, sqlite3.Error):
            pass

    def handle(self, ask, hermes=0):
        """hermes: the process, when this comes from Hermes itself. None is anybody else: they may look and bring files back,
        but not say that the owner agreed."""
        do = ask.get("do")
        if hermes is None and do in ("begin", "goes", "end", "hello"):
            call = f"somebody else {ask.get('call')}"
            return self.begin(call) if do == "begin" else self.end(call, "a program") if do == "end" else {"error": "Only the owner can say OK."}
        self.seen[hermes] = time.time()
        if do == "begin":
            return self.begin(str(ask.get("call")))
        if do == "goes":
            return self.goes(str(ask.get("call")), ask["names"] if isinstance(ask.get("names"), list) else True)
        if do == "hello":
            return {"ok": True}
        if do == "end":
            return self.end(str(ask.get("call")), str(ask.get("by") or "")[:60], ask.get("ran") is not False, bool(ask.get("git")))
        if do == "list":
            return self.list(str(ask.get("word") or ""))
        if do == "back":
            return self.back(ask.get("path"), ask.get("version"))
        return self.status()


# ---------- as its own service ----------
def process(pid):
    """Its parent, its owner and its name."""
    with open(f"/proc/{pid}/stat", encoding="utf-8", errors="replace") as file:
        text = file.read()
    return int(text[text.rindex(")") + 2 :].split()[1]), os.stat(f"/proc/{pid}").st_uid, text[text.index("(") + 1 : text.rindex(")")]


def awake(seen):
    """Does the Hermes that answers you have the part that asks first? None when it only just started, or when this can't tell."""
    for pid in filter(str.isdigit, os.listdir("/proc")):
        with contextlib.suppress(OSError, ValueError, IndexError):
            with open(f"/proc/{process(pid)[0]}/cmdline", "rb") as file:
                keeper, name = file.read().split(b"\0")[:2]
            if keeper.endswith(b"s6-supervise") and name.startswith(b"gateway-") and not name.endswith(b"/log"):
                with open(f"/proc/{pid}/stat", encoding="utf-8", errors="replace") as file, open("/proc/uptime", encoding="utf-8") as up:
                    age = float(up.read().split()[0]) - int(file.read().rsplit(")", 1)[1].split()[19]) / os.sysconf("SC_CLK_TCK")
                return True if time.time() - seen.get(int(pid), 0) < 300 else None if age < 300 else False
    return None


def is_hermes(pid, look=process):
    """Hermes is kept alive by s6, in a line of parents that starts with root. A command has Hermes or a shell in that line,
    and what a command leaves running in the background has nobody from root in it."""
    line = []
    try:
        pid = look(pid)[0]
        while pid > 1 and len(line) < 12:
            pid, *who = look(pid)
            line.append(who)
    except (OSError, ValueError, KeyError):
        return False
    return bool(line) and all(name.startswith("s6-") for _, name in line) and any(owner == 0 for owner, _ in line)


def serve():
    import pwd
    who = pwd.getpwnam("hermes")
    os.setgroups([])
    os.umask(0o022)
    undo = Undo(agent=(who.pw_uid, who.pw_gid))
    os.makedirs(os.path.dirname(SOCKET), mode=0o755, exist_ok=True)
    os.chmod(os.path.dirname(SOCKET), 0o755)
    with contextlib.suppress(FileNotFoundError):
        os.unlink(SOCKET)
    door = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    door.bind(SOCKET)
    os.chmod(SOCKET, 0o666)
    door.listen(32)
    watch = selectors.DefaultSelector()
    watch.register(door, selectors.EVENT_READ)
    print(f"[undo] watching {undo.status()['files']} files", flush=True)
    undo.write_down()
    next_tick, next_tidy = time.time() + 60, time.time() + 300
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    atexit.register(lambda: undo.save(now=True))
    while True:
        for _ in watch.select(timeout=max(0.1, next_tick - time.time())):
            line, _ = door.accept()
            with line:
                line.settimeout(5)
                try:
                    data = b""
                    while not data.endswith(b"\n") and len(data) < 65536 and (more := line.recv(65536)):
                        data += more
                    caller = struct.unpack("3i", line.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, struct.calcsize("3i")))[0]
                    answer = undo.handle(json.loads(data), caller if is_hermes(caller) else None)
                except Exception as err:  # one bad question must not stop the service
                    undo.trouble = answer_text(err)
                    undo.write_down()
                    answer = {"error": undo.trouble}
                with contextlib.suppress(OSError):
                    line.sendall(json.dumps(answer).encode() + b"\n")
        if time.time() >= next_tick:
            next_tick = time.time() + 60
            try:
                undo.guard = awake(undo.seen)
                undo.minute()
                undo.save(now=True)
                if time.time() >= next_tidy or undo.full():
                    next_tidy = time.time() + 6 * 3600
                    undo.tidy()
            except Exception as err:
                undo.trouble = answer_text(err)
                undo.write_down()
                print(f"[undo] {undo.trouble}", flush=True)


def answer_text(err):
    return "The disk is full, so no new copies are kept." if getattr(err, "errno", None) == 28 or "disk is full" in str(err) else f"{err}"[:200]


_own = None


def ask(**question):
    """One question to the service. Without the service, the same work is done right here."""
    global _own
    if os.path.exists(SOCKET):
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as line:
            line.settimeout(15)
            line.connect(SOCKET)
            line.sendall(json.dumps(question).encode() + b"\n")
            data = b""
            while not data.endswith(b"\n") and (more := line.recv(65536)):
                data += more
        return json.loads(data)
    if _own is None:
        _own = Undo()

        def every_minute():
            while True:
                time.sleep(60)
                with contextlib.suppress(Exception):
                    _own.minute()
        threading.Thread(target=every_minute, daemon=True, name="undo").start()
    return _own.handle(question)


def main(args):
    if args[:1] == ["serve"]:
        return serve()
    if args[:1] == ["list"]:
        rows = ask(do="list", word=args[1] if len(args) > 1 else "").get("versions", [])
        for r in rows:
            print(f"{r['id']:>6}  {time.strftime('%b %d %H:%M', time.localtime(r['at']))}  {r['why']:<11}  {r['size']:>9,} bytes  {r['path']}")
        return print("Bring one back with: undo back <file>   (or an older one: undo back <file> <number>)" if rows else "Nothing was changed or deleted in the last 30 days.")
    if args[:1] == ["back"] and len(args) > 1:
        out = ask(do="back", path=args[1], version=int(args[2]) if len(args) > 2 and args[2].isdigit() else None)
        print(f"Back: {', '.join(out['back'])}" if out.get("back") else out.get("error"))
        return sys.exit(0 if out.get("back") else 1)
    print("undo list [word]           what was changed or deleted in the last 30 days\nundo back <file> [number]  bring it back")
    return None


if __name__ == "__main__":
    main(sys.argv[1:])
