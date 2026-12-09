// Learning memory store (Phase 6). node:sqlite is built into Node (≥ 22.13): one local file,
// no database server, no login. Everything goes through this module so the backend can be
// swapped later without touching callers. Stores no images, no transcripts (docs/DECISIONS.md D36–D38).
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { skillKey, updateMastery } from './learning.js';

// node:sqlite prints an "experimental" warning on Node 22 — hide only that one.
const emit = process.emitWarning;
process.emitWarning = function (w, ...rest) {
  if (/SQLite/i.test(String(w?.message ?? w))) return undefined;
  return emit.call(process, w, ...rest);
};
let sqlite = null;
try { sqlite = await import('node:sqlite'); } catch { sqlite = null; } finally { process.emitWarning = emit; }

export const sqliteAvailable = () => Boolean(sqlite);

const SCHEMA_VERSION = 2;
const SCHEMA = `
CREATE TABLE IF NOT EXISTS students (
  id         TEXT PRIMARY KEY,
  grade      INTEGER,
  created_at INTEGER NOT NULL,
  last_seen  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  grade      INTEGER,
  started_at INTEGER NOT NULL,
  ended_at   INTEGER,
  end_reason TEXT
);
CREATE INDEX IF NOT EXISTS sessions_by_student ON sessions(student_id, started_at DESC);
CREATE TABLE IF NOT EXISTS events (
  id         INTEGER PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  ts         INTEGER NOT NULL,
  kind       TEXT NOT NULL,
  data       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_by_session ON events(session_id, id);
-- v2 (Phase 6.2): what was learned
CREATE TABLE IF NOT EXISTS summaries (
  session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  source     TEXT NOT NULL,          -- 'llm' | 'basic'
  data       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS summaries_by_student ON summaries(student_id, created_at DESC);
CREATE TABLE IF NOT EXISTS skills (
  student_id   TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  key          TEXT NOT NULL,
  subject      TEXT,
  label        TEXT NOT NULL,
  mastery      REAL NOT NULL,
  attempts     INTEGER NOT NULL,
  last_outcome TEXT,
  updated_at   INTEGER NOT NULL,
  PRIMARY KEY (student_id, key)
);
CREATE TABLE IF NOT EXISTS misconceptions (
  id          INTEGER PRIMARY KEY,
  student_id  TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  skill       TEXT,
  description TEXT NOT NULL,
  evidence    TEXT,
  status      TEXT NOT NULL DEFAULT 'open',
  times       INTEGER NOT NULL DEFAULT 1,
  first_seen  INTEGER NOT NULL,
  last_seen   INTEGER NOT NULL,
  session_id  TEXT
);
CREATE INDEX IF NOT EXISTS misconceptions_by_student ON misconceptions(student_id, status, last_seen DESC);
-- Human-tutor handoffs (one row per request): what was briefed and how the tutor answered.
CREATE TABLE IF NOT EXISTS handovers (
  id TEXT PRIMARY KEY,
  student_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  state TEXT NOT NULL,
  outcome TEXT,
  outcome_when TEXT,
  summary TEXT,
  call_id TEXT
);
CREATE INDEX IF NOT EXISTS handovers_by_student ON handovers(student_id, created_at DESC);
`;

const plain = (row) => (row ? { ...row } : null);
const sessionRow = (r) => r && ({
  id: r.id, studentId: r.student_id, grade: r.grade ?? null,
  startedAt: r.started_at, endedAt: r.ended_at ?? null, endReason: r.end_reason ?? null,
});

/** Open (or create) the store. file = path or ':memory:'. */
export function openStore(file) {
  if (!sqlite) throw new Error('node:sqlite is not available (needs Node 22.13 or newer)');
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
  const db = new sqlite.DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  // v1 → v2: learning preferences on the student row
  if (!db.prepare('PRAGMA table_info(students)').all().some((c) => c.name === 'prefs')) db.exec('ALTER TABLE students ADD COLUMN prefs TEXT');
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);

  const q = {
    upsertStudent: db.prepare(`INSERT INTO students (id, grade, created_at, last_seen) VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET grade = COALESCE(excluded.grade, students.grade), last_seen = excluded.last_seen`),
    insertSession: db.prepare('INSERT INTO sessions (id, student_id, grade, started_at) VALUES (?, ?, ?, ?)'),
    endSession: db.prepare('UPDATE sessions SET ended_at = ?, end_reason = ? WHERE id = ? AND ended_at IS NULL'),
    getSession: db.prepare('SELECT * FROM sessions WHERE id = ?'),
    insertEvent: db.prepare('INSERT INTO events (session_id, ts, kind, data) VALUES (?, ?, ?, ?)'),
    events: db.prepare('SELECT ts, kind, data FROM events WHERE session_id = ? ORDER BY id'),
    sessions: db.prepare('SELECT * FROM sessions WHERE student_id = ? ORDER BY started_at DESC LIMIT ?'),
    counts: db.prepare('SELECT kind, COUNT(*) AS n FROM events WHERE session_id = ? GROUP BY kind'),
    topics: db.prepare("SELECT data FROM events WHERE session_id = ? AND kind = 'topic' ORDER BY id LIMIT 6"),
    open: db.prepare('SELECT s.id, s.started_at, (SELECT MAX(ts) FROM events e WHERE e.session_id = s.id) AS last FROM sessions s WHERE s.ended_at IS NULL'),
    deleteStudent: db.prepare('DELETE FROM students WHERE id = ?'),
    saveHandover: db.prepare(`INSERT INTO handovers (id, student_id, created_at, updated_at, state, outcome, outcome_when, summary, call_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at, state = excluded.state, outcome = excluded.outcome, outcome_when = excluded.outcome_when, summary = excluded.summary, call_id = excluded.call_id`),
    handoversOf: db.prepare('SELECT id, created_at, updated_at, state, outcome, outcome_when, summary FROM handovers WHERE student_id = ? ORDER BY created_at DESC LIMIT ?'),
    deleteHandovers: db.prepare('DELETE FROM handovers WHERE student_id = ?'),
    countSessions: db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE student_id = ?'),
    hasSummary: db.prepare('SELECT 1 FROM summaries WHERE session_id = ?'),
    insertSummary: db.prepare('INSERT INTO summaries (session_id, student_id, created_at, source, data) VALUES (?, ?, ?, ?, ?)'),
    summaryOf: db.prepare('SELECT source, data, created_at FROM summaries WHERE session_id = ?'),
    lastSummary: db.prepare(`SELECT su.data, su.created_at, s.ended_at, s.started_at FROM summaries su JOIN sessions s ON s.id = su.session_id
      WHERE su.student_id = ? ORDER BY s.started_at DESC LIMIT 1`),
    countSummaries: db.prepare('SELECT COUNT(*) AS n FROM summaries WHERE student_id = ?'),
    getSkill: db.prepare('SELECT mastery, attempts FROM skills WHERE student_id = ? AND key = ?'),
    upsertSkill: db.prepare(`INSERT INTO skills (student_id, key, subject, label, mastery, attempts, last_outcome, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(student_id, key) DO UPDATE SET label = excluded.label, mastery = excluded.mastery, attempts = excluded.attempts,
      last_outcome = excluded.last_outcome, updated_at = excluded.updated_at`),
    skills: db.prepare('SELECT key, subject, label, mastery, attempts, last_outcome, updated_at FROM skills WHERE student_id = ? ORDER BY updated_at DESC LIMIT ?'),
    openMisconceptions: db.prepare("SELECT id, skill, description, times, last_seen FROM misconceptions WHERE student_id = ? AND status = 'open' ORDER BY last_seen DESC LIMIT ?"),
    addMisconception: db.prepare('INSERT INTO misconceptions (student_id, skill, description, evidence, first_seen, last_seen, session_id) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    bumpMisconception: db.prepare("UPDATE misconceptions SET times = times + 1, last_seen = ?, evidence = COALESCE(?, evidence), status = 'open' WHERE id = ? AND student_id = ?"),
    resolveMisconception: db.prepare("UPDATE misconceptions SET status = 'resolved', last_seen = ? WHERE id = ? AND student_id = ?"),
    resolvedMisconceptions: db.prepare("SELECT id, skill, description, times, last_seen FROM misconceptions WHERE student_id = ? AND status = 'resolved' ORDER BY last_seen DESC LIMIT ?"),
    getPrefs: db.prepare('SELECT prefs FROM students WHERE id = ?'),
    setPrefs: db.prepare('UPDATE students SET prefs = ? WHERE id = ?'),
  };
  const prefsOf = (id) => { try { return JSON.parse(q.getPrefs.get(id)?.prefs || '{}'); } catch { return {}; } };

  const tx = (fn) => {
    db.exec('BEGIN');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (err) { db.exec('ROLLBACK'); throw err; }
  };

  return {
    touchStudent(id, grade = null, now = Date.now()) {
      q.upsertStudent.run(id, grade ?? null, now, now);
    },
    startSession({ id, studentId, grade = null, now = Date.now() }) {
      tx(() => {
        q.upsertStudent.run(studentId, grade ?? null, now, now);
        q.insertSession.run(id, studentId, grade ?? null, now);
      });
      return id;
    },
    endSession(id, reason = 'stopped', now = Date.now()) {
      return q.endSession.run(now, reason, id).changes > 0;
    },
    getSession: (id) => sessionRow(plain(q.getSession.get(id))),
    /** events: [{ ts, kind, data }] already sanitised. */
    addEvents(sessionId, events) {
      if (!events.length) return 0;
      tx(() => { for (const e of events) q.insertEvent.run(sessionId, e.ts, e.kind, JSON.stringify(e.data)); });
      return events.length;
    },
    sessionEvents: (sessionId) => q.events.all(sessionId).map((r) => ({ ts: r.ts, kind: r.kind, data: JSON.parse(r.data) })),
    /** Recent sessions with event counts and topic titles (for the progress view / verification). */
    listSessions(studentId, limit = 20) {
      return q.sessions.all(studentId, limit).map((r) => {
        const counts = Object.fromEntries(q.counts.all(r.id).map((c) => [c.kind, c.n]));
        const topics = q.topics.all(r.id).map((t) => JSON.parse(t.data)).map((t) => [t.subject, t.title].filter(Boolean).join(': '));
        return { ...sessionRow(plain(r)), counts, topics, summarized: Boolean(q.hasSummary.get(r.id)) };
      });
    },
    /** Sessions left open by a crash/restart: close them at their last activity. */
    closeStale(reason = 'server_restart') {
      const rows = q.open.all();
      for (const r of rows) q.endSession.run(r.last ?? r.started_at, reason, r.id);
      return rows.length;
    },
    /** Delete a student and everything recorded for them (cascade). */
    deleteStudent(id) {
      const sessions = q.countSessions.get(id).n;
      const removed = q.deleteStudent.run(id).changes > 0;
      q.deleteHandovers.run(id);
      return { removed, sessions };
    },
    /** Insert or update one handoff row. h = { id, studentId, createdAt, state, outcome, outcomeWhen, summary, callId }. */
    saveHandover(h, now = Date.now()) {
      q.saveHandover.run(h.id, h.studentId ?? null, h.createdAt ?? now, now, h.state, h.outcome ?? null, h.outcomeWhen ?? null, h.summary ? JSON.stringify(h.summary) : null, h.callId ?? null);
    },
    handoversOf(studentId, limit = 10) {
      return q.handoversOf.all(studentId, limit).map((r) => ({
        id: r.id, createdAt: r.created_at, updatedAt: r.updated_at, state: r.state, outcome: r.outcome, outcomeWhen: r.outcome_when,
        summary: (() => { try { return JSON.parse(r.summary || 'null'); } catch { return null; } })(),
      }));
    },
    hasSummary: (sessionId) => Boolean(q.hasSummary.get(sessionId)),
    getSummary(sessionId) {
      const r = q.summaryOf.get(sessionId);
      return r ? { source: r.source, createdAt: r.created_at, ...JSON.parse(r.data) } : null;
    },

    /**
     * Save a normalised summary and fold it into the student's learning model, atomically:
     * skills (mastery), misconceptions (new / seen again / resolved), preferences.
     */
    applySummary(sessionId, summary, { source = 'llm', now = Date.now() } = {}) {
      const session = sessionRow(plain(q.getSession.get(sessionId)));
      if (!session) throw new Error('session not found');
      const sid = session.studentId;
      return tx(() => {
        if (q.hasSummary.get(sessionId)) return false;
        q.insertSummary.run(sessionId, sid, now, source, JSON.stringify(summary));
        for (const sk of summary.skills || []) {
          const key = skillKey(sk.subject, sk.skill);
          const old = q.getSkill.get(sid, key);
          q.upsertSkill.run(sid, key, sk.subject ?? null, sk.skill, updateMastery(old?.mastery, sk.outcome), (old?.attempts ?? 0) + 1, sk.outcome, now);
        }
        for (const m of summary.misconceptions || []) {
          const bumped = Number.isInteger(m.sameAs) && q.bumpMisconception.run(now, m.evidence ?? null, m.sameAs, sid).changes > 0;
          if (!bumped) q.addMisconception.run(sid, m.skill ?? null, m.description, m.evidence ?? null, now, now, sessionId);
        }
        for (const id of summary.resolved || []) q.resolveMisconception.run(now, id, sid);
        const p = summary.preferences || {};
        if (p.mode || p.language) q.setPrefs.run(JSON.stringify({ ...prefsOf(sid), ...Object.fromEntries(Object.entries(p).filter(([, v]) => v)) }), sid);
        return true;
      });
    },

    /** Everything Aria needs to know about a returning student (null if nothing summarised yet). */
    profile(studentId, { skillLimit = 30, misconceptionLimit = 10 } = {}) {
      const last = q.lastSummary.get(studentId);
      if (!last) return null;
      const data = JSON.parse(last.data);
      return {
        sessions: q.countSummaries.get(studentId).n,
        last: { endedAt: last.ended_at ?? last.created_at, summary: data.summary, topics: data.topics || [], nextSteps: data.nextSteps || [] },
        skills: q.skills.all(studentId, skillLimit).map((r) => ({ key: r.key, subject: r.subject, label: r.label, mastery: r.mastery, attempts: r.attempts, lastOutcome: r.last_outcome, updatedAt: r.updated_at })),
        misconceptions: q.openMisconceptions.all(studentId, misconceptionLimit).map((r) => ({ id: r.id, skill: r.skill, description: r.description, times: r.times, lastSeen: r.last_seen })),
        prefs: prefsOf(studentId),
      };
    },
    /**
     * Progress view: profile + resolved mistakes + history (sessions that have content, each with
     * its summary). One call for the Progress panel.
     */
    overview(studentId, { limit = 30 } = {}) {
      const profile = this.profile(studentId, { skillLimit: 60, misconceptionLimit: 20 });
      const resolved = q.resolvedMisconceptions.all(studentId, 10).map((r) => ({ id: r.id, skill: r.skill, description: r.description, times: r.times, lastSeen: r.last_seen }));
      const sessions = this.listSessions(studentId, limit).map((x) => {
        const sum = x.summarized ? this.getSummary(x.id) : null;
        return {
          id: x.id, startedAt: x.startedAt, endedAt: x.endedAt, grade: x.grade,
          minutes: x.endedAt ? Math.max(1, Math.round((x.endedAt - x.startedAt) / 60000)) : null,
          topics: sum?.topics?.length ? sum.topics.map((t) => [t.subject, t.topic].filter(Boolean).join(': ')) : x.topics,
          summary: sum?.summary || null,
          nextSteps: sum?.nextSteps || [],
          strengths: sum?.strengths || [],
          counts: x.counts,
        };
      }).filter((x) => x.summary || Object.keys(x.counts).length);
      return { profile, resolved, sessions };
    },
    close: () => db.close(),
  };
}
