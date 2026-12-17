"""Memory, kept in SQLite.

* episodes      - what happened, when, where, what it perceived, how it felt,
                  what it believed, the outcome, and how important it was.
                  Each has a strength that fades unless the memory is important
                  or recalled; faint unimportant episodes are eventually
                  dropped after being folded into autobiography.
* knowledge     - semantic memory: general statements learned from experience,
                  each with confidence and the episodes that support it.
* beliefs       - competing hypotheses about big questions (what the voice is,
                  what the world is, what it itself is), each with a credence.
* self_model    - who it thinks it is, what it can do, what it values...
* chapters      - autobiographical summaries made during consolidation.
* goals         - active and abandoned goals.
* skills live on the being (procedural memory) and grow by practice.

Retrieval scores recency, importance, strength and relevance. Relevance uses
embeddings from a local embedding model when one is available, otherwise word
overlap (diagnostics report which one is in use).
"""
from __future__ import annotations

import json
import math
import re
import sqlite3
import struct

SCHEMA = """
CREATE TABLE IF NOT EXISTS episodes(
  id INTEGER PRIMARY KEY, t INTEGER, x INTEGER, y INTEGER, kind TEXT, what TEXT, observed TEXT,
  feeling TEXT, belief TEXT, outcome TEXT, importance REAL, strength REAL, recalls INTEGER DEFAULT 0,
  last_recall INTEGER, tags TEXT, emb BLOB, consolidated INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS ep_t ON episodes(t);
CREATE TABLE IF NOT EXISTS knowledge(
  id INTEGER PRIMARY KEY, statement TEXT UNIQUE, confidence REAL, first_t INTEGER, last_t INTEGER,
  support TEXT, contradicted INTEGER DEFAULT 0, emb BLOB);
CREATE TABLE IF NOT EXISTS beliefs(
  id INTEGER PRIMARY KEY, question TEXT, hypothesis TEXT, credence REAL, first_t INTEGER, last_t INTEGER,
  history TEXT, UNIQUE(question, hypothesis));
CREATE TABLE IF NOT EXISTS self_model(key TEXT PRIMARY KEY, value TEXT, t INTEGER);
CREATE TABLE IF NOT EXISTS self_history(id INTEGER PRIMARY KEY, t INTEGER, key TEXT, old TEXT, new TEXT);
CREATE TABLE IF NOT EXISTS chapters(id INTEGER PRIMARY KEY, t0 INTEGER, t1 INTEGER, summary TEXT, importance REAL, emb BLOB);
CREATE TABLE IF NOT EXISTS goals(
  id INTEGER PRIMARY KEY, text TEXT, why TEXT, status TEXT, created INTEGER, updated INTEGER, progress TEXT, priority REAL);
CREATE TABLE IF NOT EXISTS conversation(id INTEGER PRIMARY KEY, t INTEGER, who TEXT, text TEXT, real_time TEXT);
CREATE TABLE IF NOT EXISTS thoughts(id INTEGER PRIMARY KEY, t INTEGER, kind TEXT, text TEXT, fidelity TEXT);
"""

SELF_KEYS = ["name", "self_portrait", "who_i_am", "fears", "wants", "abilities", "limitations", "history", "values", "reality", "purpose", "the_voice"]
_WORD = re.compile(r"[a-z]{3,}")
_STOP = set("the and you your that with this from have was were are for not but its they them there then what when into onto "
            "about which some just like very more been will would could their these those has had did does how who why one two".split())


def _words(t):
    return {w for w in _WORD.findall((t or "").lower()) if w not in _STOP}


def _pack(v):
    return struct.pack(f"{len(v)}f", *v) if v else None


def _unpack(b):
    return list(struct.unpack(f"{len(b) // 4}f", b)) if b else None


def _cos(a, b):
    if not a or not b or len(a) != len(b):
        return 0.0
    s = sum(x * y for x, y in zip(a, b)); na = math.sqrt(sum(x * x for x in a)); nb = math.sqrt(sum(x * x for x in b))
    return s / (na * nb) if na and nb else 0.0


NON_NAMES = {"", "unknown", "none", "n/a", "na", "unnamed", "nameless", "no name", "null", "?", "i don't know", "i do not know"}


def _goal_words(text):
    w = set(re.findall(r"[a-z']+", text.lower()))
    return w - {"to", "the", "a", "an", "and", "my", "i", "of", "for", "it", "this", "that"}


class Memory:
    def __init__(self, db: sqlite3.Connection, embedder=None):
        self.db = db
        self.db.executescript(SCHEMA)
        self.embedder = embedder  # callable(list[str]) -> list[vec] | None
        self.working: list[dict] = []  # recent observations / intentions (working memory)

    # ------------------------------------------------------------ embedding
    def _embed(self, text):
        if not self.embedder:
            return None
        v = self.embedder([text])
        return v[0] if v else None

    def retrieval_mode(self):
        return "embeddings" if self.embedder and getattr(self.embedder, "__self__", None) and self.embedder.__self__.embed_ok else "word overlap"

    # ------------------------------------------------------------ working memory
    def note(self, t, text, kind="obs"):
        self.working.append({"t": t, "kind": kind, "text": text})
        del self.working[:-14]

    # ------------------------------------------------------------ episodes
    def add_episode(self, t, x, y, kind, what, observed="", feeling="", belief="", outcome="", importance=0.3, tags=()):
        emb = _pack(self._embed(what + " " + outcome)) if importance >= 0.35 else None
        cur = self.db.execute("INSERT INTO episodes(t,x,y,kind,what,observed,feeling,belief,outcome,importance,strength,last_recall,tags,emb) "
                              "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                              (t, x, y, kind, what[:600], observed[:800], feeling[:200], belief[:300], outcome[:400],
                               round(importance, 3), 1.0, t, json.dumps(list(tags)), emb))
        return cur.lastrowid

    def recall(self, query, now, k=8, kinds=None, min_importance=0.0):
        """Most relevant memories. Recalling strengthens them."""
        qv = self._embed(query) if query else None
        qw = _words(query)
        rows = self.db.execute("SELECT id,t,kind,what,outcome,feeling,importance,strength,emb,x,y FROM episodes WHERE importance>=? "
                               "ORDER BY importance*strength DESC, t DESC LIMIT 1500", (min_importance,)).fetchall()
        scored = []
        for r in rows:
            if kinds and r[2] not in kinds:
                continue
            age_days = max(0.0, (now - r[1]) / 1440)
            rec = 1.0 / (1.0 + age_days / 3)
            if qv and r[8]:
                rel = max(0.0, _cos(qv, _unpack(r[8])))
            else:
                w = _words(r[3] + " " + (r[4] or ""))
                rel = len(qw & w) / (1 + math.sqrt(len(qw) * max(1, len(w)))) * 2 if qw else 0.0
            s = 1.0 * rel + 0.6 * r[6] + 0.35 * rec + 0.25 * r[7]
            scored.append((s, r))
        scored.sort(key=lambda z: -z[0])
        out = []
        for s, r in scored[:k]:
            self.db.execute("UPDATE episodes SET recalls=recalls+1, last_recall=?, strength=MIN(1.0,strength+0.1) WHERE id=?", (now, r[0]))
            out.append({"id": r[0], "t": r[1], "kind": r[2], "what": r[3], "outcome": r[4], "feeling": r[5], "importance": r[6]})
        return sorted(out, key=lambda m: m["t"])

    def recent_episodes(self, n=10, since=None):
        q = "SELECT id,t,kind,what,outcome,feeling,importance FROM episodes " + ("WHERE t>=? " if since is not None else "") + "ORDER BY t DESC LIMIT ?"
        rows = self.db.execute(q, ((since, n) if since is not None else (n,))).fetchall()
        return [dict(zip(("id", "t", "kind", "what", "outcome", "feeling", "importance"), r)) for r in reversed(rows)]

    def fade(self, days):
        """Gradual forgetting: unimportant, unrecalled memories weaken; faint ones that have been
        consolidated into autobiography are deleted."""
        self.db.execute("UPDATE episodes SET strength=MAX(0.0, strength - ? * (1.0 - importance) * (1.0 - importance))", (0.04 * days,))
        self.db.execute("DELETE FROM episodes WHERE strength<0.05 AND importance<0.3 AND consolidated=1")

    # ------------------------------------------------------------ semantic knowledge
    def learn(self, statement, confidence, t, support_ids=()):
        statement = statement.strip()[:300]
        if not statement:
            return
        row = self.db.execute("SELECT id,confidence,support FROM knowledge WHERE statement=?", (statement,)).fetchone()
        if row:
            sup = list(dict.fromkeys(json.loads(row[2] or "[]") + list(support_ids)))[-20:]
            c = row[1] + (confidence - row[1]) * 0.5
            self.db.execute("UPDATE knowledge SET confidence=?, last_t=?, support=? WHERE id=?", (round(c, 3), t, json.dumps(sup), row[0]))
        else:
            self.db.execute("INSERT INTO knowledge(statement,confidence,first_t,last_t,support,emb) VALUES(?,?,?,?,?,?)",
                            (statement, round(confidence, 3), t, t, json.dumps(list(support_ids)), _pack(self._embed(statement))))

    def knows(self, statement) -> bool:
        return self.db.execute("SELECT 1 FROM knowledge WHERE statement=?", (statement.strip()[:300],)).fetchone() is not None

    def revise(self, statement, confidence, t):
        self.db.execute("UPDATE knowledge SET confidence=?, last_t=?, contradicted=contradicted+? WHERE statement=?",
                        (round(confidence, 3), t, 1 if confidence < 0.3 else 0, statement))

    def knowledge(self, query=None, k=15):
        rows = self.db.execute("SELECT statement,confidence,emb,first_t FROM knowledge ORDER BY confidence DESC, last_t DESC LIMIT 400").fetchall()
        if query:
            qv = self._embed(query); qw = _words(query)
            def rel(r):
                if qv and r[2]: return _cos(qv, _unpack(r[2]))
                return len(qw & _words(r[0])) / 3
            rows = sorted(rows, key=lambda r: -(rel(r) + 0.3 * r[1]))
        return [{"statement": r[0], "confidence": r[1], "since": r[3]} for r in rows[:k]]

    # ------------------------------------------------------------ beliefs (competing hypotheses)
    def set_belief(self, question, hypothesis, credence, t, why=""):
        question, hypothesis = question.strip()[:120], hypothesis.strip()[:240]
        if not question or not hypothesis:
            return
        credence = max(0.0, min(1.0, float(credence)))
        row = self.db.execute("SELECT id,credence,history FROM beliefs WHERE question=? AND hypothesis=?", (question, hypothesis)).fetchone()
        if row:
            hist = json.loads(row[2] or "[]"); hist.append([t, round(credence, 3), why[:160]]); hist = hist[-30:]
            self.db.execute("UPDATE beliefs SET credence=?, last_t=?, history=? WHERE id=?", (round(credence, 3), t, json.dumps(hist), row[0]))
        else:
            self.db.execute("INSERT INTO beliefs(question,hypothesis,credence,first_t,last_t,history) VALUES(?,?,?,?,?,?)",
                            (question, hypothesis, round(credence, 3), t, t, json.dumps([[t, round(credence, 3), why[:160]]])))

    def beliefs(self, min_credence=0.0):
        rows = self.db.execute("SELECT question,hypothesis,credence,first_t,last_t,history FROM beliefs WHERE credence>=? ORDER BY question, credence DESC",
                               (min_credence,)).fetchall()
        return [{"question": r[0], "hypothesis": r[1], "credence": r[2], "first_t": r[3], "last_t": r[4], "history": json.loads(r[5] or "[]")} for r in rows]

    # ------------------------------------------------------------ self model
    def set_self(self, key, value, t):
        if key not in SELF_KEYS or not isinstance(value, str) or not value.strip():
            return
        value = value.strip()[:500]
        if key == "name" and value.lower().strip(" .!?'\"") in NON_NAMES:
            return  # "unknown", "none" etc. are the absence of a name, not a name
        old = self.db.execute("SELECT value FROM self_model WHERE key=?", (key,)).fetchone()
        if old and old[0] == value:
            return
        self.db.execute("INSERT OR REPLACE INTO self_model(key,value,t) VALUES(?,?,?)", (key, value, t))
        self.db.execute("INSERT INTO self_history(t,key,old,new) VALUES(?,?,?,?)", (t, key, old[0] if old else None, value))

    def self_model(self):
        return {k: v for k, v in self.db.execute("SELECT key,value FROM self_model").fetchall()}

    def self_history(self, n=60):
        rows = self.db.execute("SELECT t,key,old,new FROM self_history ORDER BY id DESC LIMIT ?", (n,)).fetchall()
        return [{"t": r[0], "key": r[1], "old": r[2], "new": r[3]} for r in rows]

    # ------------------------------------------------------------ autobiography
    def add_chapter(self, t0, t1, summary, importance):
        self.db.execute("INSERT INTO chapters(t0,t1,summary,importance,emb) VALUES(?,?,?,?,?)",
                        (t0, t1, summary[:2000], importance, _pack(self._embed(summary[:1000]))))

    def chapters(self, n=8, query=None):
        rows = self.db.execute("SELECT t0,t1,summary,importance,emb FROM chapters ORDER BY t0").fetchall()
        if query and len(rows) > n:
            qv = self._embed(query); qw = _words(query)
            keep = sorted(rows, key=lambda r: -((_cos(qv, _unpack(r[4])) if qv and r[4] else len(qw & _words(r[2])) / 5) + 0.3 * r[3]))[:n - 2]
            rows = sorted(set(keep) | set(rows[-2:]), key=lambda r: r[0])
        else:
            rows = rows[-n:]
        return [{"t0": r[0], "t1": r[1], "summary": r[2], "importance": r[3]} for r in rows]

    def unconsolidated(self, before_t, limit=80):
        rows = self.db.execute("SELECT id,t,kind,what,outcome,feeling,importance FROM episodes WHERE consolidated=0 AND t<? ORDER BY t LIMIT ?",
                               (before_t, limit)).fetchall()
        return [dict(zip(("id", "t", "kind", "what", "outcome", "feeling", "importance"), r)) for r in rows]

    def mark_consolidated(self, ids):
        self.db.executemany("UPDATE episodes SET consolidated=1 WHERE id=?", [(i,) for i in ids])

    # ------------------------------------------------------------ goals
    def add_goal(self, text, why, t, priority=0.5):
        text = text.strip()[:200]
        if not text:
            return None, False
        # The same goal reworded ("To explore X" / "explore X.") is not a new goal.
        mine = _goal_words(text)
        for gid, other in self.db.execute("SELECT id,text FROM goals WHERE status='active'").fetchall():
            ow = _goal_words(other)
            if mine and ow and len(mine & ow) / len(mine | ow) >= 0.7:
                return gid, False
        return self.db.execute("INSERT INTO goals(text,why,status,created,updated,progress,priority) VALUES(?,?,?,?,?,?,?)",
                               (text, why[:200], "active", t, t, "", priority)).lastrowid, True

    def update_goal(self, gid, t, status=None, progress=None):
        if status:
            self.db.execute("UPDATE goals SET status=?, updated=? WHERE id=?", (status, t, gid))
        if progress:
            self.db.execute("UPDATE goals SET progress=?, updated=? WHERE id=?", (progress[:300], t, gid))

    def goals(self, status="active", n=12):
        rows = self.db.execute("SELECT id,text,why,status,created,updated,progress,priority FROM goals WHERE status=? ORDER BY priority DESC, updated DESC LIMIT ?",
                               (status, n)).fetchall()
        return [dict(zip(("id", "text", "why", "status", "created", "updated", "progress", "priority"), r)) for r in rows]

    # ------------------------------------------------------------ conversation & thought log
    def say(self, t, who, text, real_time=""):
        self.db.execute("INSERT INTO conversation(t,who,text,real_time) VALUES(?,?,?,?)", (t, who, text[:2000], real_time))

    def conversation(self, n=40):
        rows = self.db.execute("SELECT t,who,text,real_time FROM conversation ORDER BY id DESC LIMIT ?", (n,)).fetchall()
        return [{"t": r[0], "who": r[1], "text": r[2], "real_time": r[3]} for r in reversed(rows)]

    def thought(self, t, kind, text, fidelity="high"):
        self.db.execute("INSERT INTO thoughts(t,kind,text,fidelity) VALUES(?,?,?,?)", (t, kind, text[:1200], fidelity))

    def thoughts(self, n=50, kind=None):
        q = "SELECT t,kind,text,fidelity FROM thoughts " + ("WHERE kind=? " if kind else "") + "ORDER BY id DESC LIMIT ?"
        rows = self.db.execute(q, ((kind, n) if kind else (n,))).fetchall()
        return [{"t": r[0], "kind": r[1], "text": r[2], "fidelity": r[3]} for r in reversed(rows)]

    def counts(self):
        c = {}
        for tbl in ("episodes", "knowledge", "beliefs", "chapters", "goals", "conversation", "thoughts"):
            c[tbl] = self.db.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0]
        return c
