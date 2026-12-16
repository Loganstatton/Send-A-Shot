"""Persistent episodic memory (SQLite), one database per experiment.

Each agent's memories are stored and retrieved separately: an agent can only
ever recall rows with its own agent id. Retrieval mixes salience (emotional
intensity at encoding time), recency and overlap with what is currently
perceived or felt.
"""
from __future__ import annotations

import json
import sqlite3
import threading

SCHEMA = """
CREATE TABLE IF NOT EXISTS memories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent TEXT NOT NULL,
  tick INTEGER NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  valence REAL NOT NULL DEFAULT 0,
  salience REAL NOT NULL DEFAULT 0.1,
  tags TEXT NOT NULL DEFAULT '',
  long_term INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS mem_agent ON memories(agent, tick);
CREATE TABLE IF NOT EXISTS log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tick INTEGER NOT NULL,
  channel TEXT NOT NULL,
  agent TEXT,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS log_channel ON log(channel, id);
"""


class MemoryStore:
    def __init__(self, path):
        self.path = path
        self.lock = threading.Lock()
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.executescript(SCHEMA)
        self.db.commit()
        self._pending = 0

    def close(self):
        with self.lock:
            self.db.commit()
            self.db.close()

    def commit(self):
        with self.lock:
            self.db.commit()
            self._pending = 0

    def _maybe_commit(self):
        self._pending += 1
        if self._pending > 50:
            self.db.commit()
            self._pending = 0

    def add(self, agent, tick, kind, text, valence=0.0, salience=0.1, tags=()):
        with self.lock:
            cur = self.db.execute(
                "INSERT INTO memories(agent,tick,kind,text,valence,salience,tags) VALUES (?,?,?,?,?,?,?)",
                (agent, tick, kind, text, float(valence), float(salience), " ".join(sorted(set(tags)))))
            self._maybe_commit()
            return cur.lastrowid

    def consolidate(self, agent, since_tick, threshold=0.35):
        """Promote salient memories since a tick to long-term (done during sleep)."""
        with self.lock:
            cur = self.db.execute(
                "UPDATE memories SET long_term=1 WHERE agent=? AND tick>=? AND salience>=?",
                (agent, since_tick, threshold))
            # unpromoted, faint, old memories fade away
            self.db.execute(
                "DELETE FROM memories WHERE agent=? AND long_term=0 AND tick<? AND salience<0.15",
                (agent, since_tick - 2880))
            self.db.commit()
            return cur.rowcount

    def recall(self, agent, now, cues, limit=6, exclude_after=None):
        """Retrieve memories by salience, recency and cue overlap. Own memories only."""
        cues = set(cues)
        with self.lock:
            rows = self.db.execute(
                "SELECT id,tick,kind,text,valence,salience,tags,long_term FROM memories "
                "WHERE agent=? ORDER BY id DESC LIMIT 1500", (agent,)).fetchall()
        scored = []
        for r in rows:
            if exclude_after is not None and r[1] >= exclude_after:
                continue
            tags = set(r[6].split())
            overlap = len(tags & cues)
            age_days = max(0, now - r[1]) / 1440.0
            score = r[5] * 1.5 + overlap * 0.6 + 0.4 / (1 + age_days) + (0.3 if r[7] else 0)
            if overlap or r[5] > 0.4:
                scored.append((score, r))
        scored.sort(key=lambda t: -t[0])
        out = [dict(id=r[0], tick=r[1], kind=r[2], text=r[3], valence=r[4], salience=r[5], long_term=r[7])
               for _, r in scored[:limit]]
        out.sort(key=lambda m: m["tick"])
        return out

    def list(self, agent, limit=200, offset=0, query=None, long_term_only=False):
        sql = "SELECT id,tick,kind,text,valence,salience,long_term FROM memories WHERE agent=?"
        args = [agent]
        if query:
            sql += " AND text LIKE ?"
            args.append(f"%{query}%")
        if long_term_only:
            sql += " AND long_term=1"
        sql += " ORDER BY id DESC LIMIT ? OFFSET ?"
        args += [limit, offset]
        with self.lock:
            rows = self.db.execute(sql, args).fetchall()
        return [dict(id=r[0], tick=r[1], kind=r[2], text=r[3], valence=r[4], salience=r[5], long_term=r[6])
                for r in rows]

    def count(self, agent):
        with self.lock:
            return self.db.execute("SELECT COUNT(*), SUM(long_term) FROM memories WHERE agent=?",
                                   (agent,)).fetchone()

    def log(self, tick, channel, data, agent=None):
        with self.lock:
            cur = self.db.execute("INSERT INTO log(tick,channel,agent,data) VALUES (?,?,?,?)",
                                  (tick, channel, agent, json.dumps(data)))
            self._maybe_commit()
            return cur.lastrowid

    def read_log(self, channel=None, after_id=0, limit=200, agent=None, newest=False):
        sql = "SELECT id,tick,channel,agent,data FROM log WHERE id>?"
        args = [after_id]
        if channel:
            chans = channel.split(",")
            sql += " AND channel IN (%s)" % ",".join("?" * len(chans))
            args += chans
        if agent:
            sql += " AND agent=?"
            args.append(agent)
        sql += (" ORDER BY id DESC" if newest else " ORDER BY id ASC") + " LIMIT ?"
        args.append(limit)
        with self.lock:
            rows = self.db.execute(sql, args).fetchall()
        out = [dict(id=r[0], tick=r[1], channel=r[2], agent=r[3], **json.loads(r[4])) for r in rows]
        if newest:
            out.reverse()
        return out
