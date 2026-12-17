"""Save slots, autosave, backups, checkpoints and branching timelines.

Each save slot is a folder holding one SQLite database (genesis.db). The
database holds the being's memory tables, the timeline, the administrator log
and a snapshot of the world and body state. SQLite runs in WAL mode, so a crash
loses at most the last few seconds.

saves/<slot>/genesis.db
saves/<slot>/backups/<time>.db       rotating copies made by autosave
saves/<slot>/checkpoints/<name>.db   named checkpoints you create
"""
from __future__ import annotations

import datetime as _dt
import json
import os
import re
import shutil
import sqlite3

STATE_SCHEMA = """
CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS timeline(id INTEGER PRIMARY KEY, t INTEGER, kind TEXT, text TEXT, data TEXT, real_time TEXT);
CREATE INDEX IF NOT EXISTS tl_t ON timeline(t);
CREATE TABLE IF NOT EXISTS admin_log(id INTEGER PRIMARY KEY, t INTEGER, real_time TEXT, request TEXT, commands TEXT, result TEXT);
CREATE TABLE IF NOT EXISTS snapshots(id INTEGER PRIMARY KEY, t INTEGER, real_time TEXT, label TEXT, world TEXT);
"""


def now_iso():
    return _dt.datetime.now().isoformat(timespec="seconds")


def safe_name(s):
    s = re.sub(r"[^A-Za-z0-9 _-]+", "", s or "").strip().replace(" ", "_")
    return s[:48] or "world"


class Store:
    def __init__(self, root, slot):
        self.root = root
        self.slot = safe_name(slot)
        self.dir = os.path.join(root, self.slot)
        os.makedirs(os.path.join(self.dir, "backups"), exist_ok=True)
        os.makedirs(os.path.join(self.dir, "checkpoints"), exist_ok=True)
        self.path = os.path.join(self.dir, "genesis.db")
        self.recovered_from = None
        self.db = self._open()

    def _open(self):
        if os.path.exists(self.path) and not _healthy(self.path):
            bk = self.latest_backup()
            if bk:
                bad = self.path + ".damaged-" + _dt.datetime.now().strftime("%Y%m%d%H%M%S")
                shutil.move(self.path, bad)
                for ext in ("-wal", "-shm"):
                    if os.path.exists(self.path + ext): os.remove(self.path + ext)
                shutil.copy2(bk, self.path)
                self.recovered_from = bk
        db = sqlite3.connect(self.path, check_same_thread=False, isolation_level=None)
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("PRAGMA synchronous=NORMAL")
        db.executescript(STATE_SCHEMA)
        return db

    # ------------------------------------------------------------ kv state
    def put(self, key, value):
        self.db.execute("INSERT OR REPLACE INTO kv(key,value) VALUES(?,?)", (key, json.dumps(value, separators=(",", ":"))))

    def get(self, key, default=None):
        r = self.db.execute("SELECT value FROM kv WHERE key=?", (key,)).fetchone()
        return json.loads(r[0]) if r else default

    def has_world(self):
        return self.get("world") is not None

    # ------------------------------------------------------------ timeline / admin
    def timeline_add(self, t, kind, text, data=None):
        self.db.execute("INSERT INTO timeline(t,kind,text,data,real_time) VALUES(?,?,?,?,?)",
                        (t, kind, text[:2000], json.dumps(data or {}), now_iso()))

    def timeline(self, n=200, kinds=None, before=None, after=None):
        q, args = "SELECT t,kind,text,data,real_time FROM timeline", []
        conds = []
        if kinds:
            conds.append("kind IN (" + ",".join("?" * len(kinds)) + ")"); args += list(kinds)
        if before is not None:
            conds.append("t<?"); args.append(before)
        if after is not None:
            conds.append("t>=?"); args.append(after)
        if conds: q += " WHERE " + " AND ".join(conds)
        q += " ORDER BY id DESC LIMIT ?"; args.append(n)
        rows = self.db.execute(q, args).fetchall()
        return [{"t": r[0], "kind": r[1], "text": r[2], "data": json.loads(r[3] or "{}"), "real_time": r[4]} for r in reversed(rows)]

    def admin_add(self, t, request, commands, result):
        self.db.execute("INSERT INTO admin_log(t,real_time,request,commands,result) VALUES(?,?,?,?,?)",
                        (t, now_iso(), request, json.dumps(commands), result[:2000]))

    def admin_log(self, n=100):
        rows = self.db.execute("SELECT t,real_time,request,commands,result FROM admin_log ORDER BY id DESC LIMIT ?", (n,)).fetchall()
        return [{"t": r[0], "real_time": r[1], "request": r[2], "commands": json.loads(r[3] or "[]"), "result": r[4]} for r in reversed(rows)]

    def snapshot(self, t, label, world_dict):
        self.db.execute("INSERT INTO snapshots(t,real_time,label,world) VALUES(?,?,?,?)", (t, now_iso(), label, json.dumps(world_dict)))
        ids = [r[0] for r in self.db.execute("SELECT id FROM snapshots ORDER BY id DESC").fetchall()]
        for i in ids[60:]:
            self.db.execute("DELETE FROM snapshots WHERE id=?", (i,))

    def snapshots(self):
        return [{"id": r[0], "t": r[1], "real_time": r[2], "label": r[3]} for r in self.db.execute("SELECT id,t,real_time,label FROM snapshots ORDER BY id").fetchall()]

    def snapshot_world(self, sid):
        r = self.db.execute("SELECT world FROM snapshots WHERE id=?", (sid,)).fetchone()
        return json.loads(r[0]) if r else None

    # ------------------------------------------------------------ copies
    def _copy_to(self, dest):
        tmp = dest + ".tmp"
        out = sqlite3.connect(tmp)
        with out:
            self.db.backup(out)
        out.close()
        os.replace(tmp, dest)

    def backup(self, keep=6):
        dest = os.path.join(self.dir, "backups", _dt.datetime.now().strftime("%Y%m%d-%H%M%S") + ".db")
        self._copy_to(dest)
        files = sorted(os.listdir(os.path.join(self.dir, "backups")))
        for f in files[:-keep]:
            try: os.remove(os.path.join(self.dir, "backups", f))
            except OSError: pass
        return dest

    def latest_backup(self):
        d = os.path.join(self.dir, "backups")
        files = sorted(f for f in os.listdir(d) if f.endswith(".db")) if os.path.isdir(d) else []
        for f in reversed(files):
            p = os.path.join(d, f)
            if _healthy(p): return p
        return None

    def checkpoint(self, name):
        dest = os.path.join(self.dir, "checkpoints", safe_name(name) + ".db")
        self._copy_to(dest)
        return os.path.basename(dest)[:-3]

    def checkpoints(self):
        d = os.path.join(self.dir, "checkpoints")
        return [{"name": f[:-3], "modified": _dt.datetime.fromtimestamp(os.path.getmtime(os.path.join(d, f))).isoformat(timespec="seconds")}
                for f in sorted(os.listdir(d)) if f.endswith(".db")]

    def close(self):
        try: self.db.close()
        except Exception: pass


def _healthy(path):
    try:
        c = sqlite3.connect(path)
        ok = c.execute("PRAGMA quick_check").fetchone()[0] == "ok"
        c.close()
        return ok
    except sqlite3.DatabaseError:
        return False


def list_slots(root):
    out = []
    if not os.path.isdir(root):
        return out
    for s in sorted(os.listdir(root)):
        p = os.path.join(root, s, "genesis.db")
        if os.path.exists(p):
            meta = {}
            try:
                c = sqlite3.connect(p)
                r = c.execute("SELECT value FROM kv WHERE key='meta'").fetchone()
                meta = json.loads(r[0]) if r else {}
                c.close()
            except sqlite3.DatabaseError:
                meta = {"damaged": True}
            out.append({"slot": s, "modified": _dt.datetime.fromtimestamp(os.path.getmtime(p)).isoformat(timespec="seconds"), **meta})
    return out


def branch(root, slot, checkpoint, new_slot):
    """Start a new timeline (save slot) from a checkpoint of another slot."""
    src = os.path.join(root, safe_name(slot), "checkpoints", safe_name(checkpoint) + ".db")
    if not os.path.exists(src):
        raise FileNotFoundError(f"No checkpoint {checkpoint} in {slot}")
    new = safe_name(new_slot)
    d = os.path.join(root, new)
    if os.path.exists(os.path.join(d, "genesis.db")):
        raise FileExistsError(f"Save slot {new} already exists")
    os.makedirs(d, exist_ok=True)
    shutil.copy2(src, os.path.join(d, "genesis.db"))
    c = sqlite3.connect(os.path.join(d, "genesis.db"))
    r = c.execute("SELECT value FROM kv WHERE key='meta'").fetchone()
    meta = json.loads(r[0]) if r else {}
    meta.update(branched_from={"slot": slot, "checkpoint": checkpoint, "at": now_iso()}, name=new)
    c.execute("INSERT OR REPLACE INTO kv(key,value) VALUES('meta',?)", (json.dumps(meta),))
    c.commit(); c.close()
    return new
