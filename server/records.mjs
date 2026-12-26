// Job Hut's lasting memory. room.json and tracker.json stay the working files; this keeps a searchable copy of them
// plus the history they don't hold: versions, approvals, agent runs, status changes, checks and errors.
// A problem here is reported, and never stops the room.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { readTracker } from '../scripts/tracker.mjs';
import { openOrRecover, transaction } from './db.mjs';
import { backupFiles } from './backup.mjs';

const hash = (s) => createHash('sha1').update(s).digest('hex');
const now = () => new Date().toISOString();
const text = (v) => (v === undefined || v === null ? null : String(v));

export class Records {
  constructor(store) {
    this.store = store;
    this.file = path.join(store.dir, 'jobhut.db');
    this.problem = null;
    this.db = null;
    this.cache = new Map();
    try {
      const { db, recovered } = openOrRecover(this.file, backupFiles(store.dir, 'jobhut.db'));
      this.db = db;
      if (recovered) { this.event('warn', 'database', recovered); console.error(recovered); }
    } catch (e) { this.failed(e); }
    // Runs that were going when the app last stopped.
    this.safe(() => this.q("UPDATE agent_runs SET status = 'interrupted', finished_at = ?, error = 'the app was closed' WHERE status IN ('waiting', 'working')").run(now()));
    this.syncAll();
    store.on('event', (e) => this.onEvent(e));
    store.on('run', (r) => this.onRun(r));
    store.on('problem', ({ source, detail, level = 'error' }) => this.event(level, source, detail));
  }

  q(sql) { let s = this.cache.get(sql); if (!s) this.cache.set(sql, s = this.db.prepare(sql)); return s; }
  failed(e) { if (this.problem !== e.message) console.error(`The history database has a problem: ${e.message}. Job Hut keeps working from its files.`); this.problem = e.message; }
  safe(fn) {
    if (!this.db) return undefined;
    try { const r = fn(); this.problem = null; return r; } catch (e) { this.failed(e); return undefined; }
  }
  tx(fn) { return this.safe(() => transaction(this.db, fn)); }

  onEvent(e) {
    if (e.type === 'message') this.tx(() => this.message(e.message));
    if (e.type === 'thread') this.tx(() => { this.job(e.thread); this.documents(e.thread.slug); });
    if (e.type === 'tracker') this.tx(() => this.tracker(e.tracker));
    if (e.type === 'room') this.tx(() => this.profile());
  }

  /** Copies everything from the files. Safe to repeat: it only adds what is missing or changed. */
  syncAll() {
    return this.tx(() => {
      this.profile();
      for (const t of Object.values(this.store.state.threads)) { this.job(t); this.documents(t.slug); }
      for (const m of this.store.state.messages) this.message(m, true);
      this.tracker(readTracker(this.store.dir), true);
      return true;
    });
  }

  profile() {
    const { resume, preferences, suggested } = this.store.state;
    for (const [kind, value] of Object.entries({ resume, preferences, suggested })) {
      if (!value) continue;
      const data = JSON.stringify(value), h = hash(data);
      if (this.q('SELECT hash FROM profile_versions WHERE kind = ? ORDER BY id DESC LIMIT 1').get(kind)?.hash !== h) this.q('INSERT INTO profile_versions (kind, hash, data, saved_at) VALUES (?, ?, ?, ?)').run(kind, h, data, now());
    }
  }

  job(t) {
    const before = this.q('SELECT stage FROM jobs WHERE slug = ?').get(t.slug);
    const p = t.posting || {};
    this.q(`INSERT INTO jobs (slug, company, title, location, url, salary, stage, quick, created_at, updated_at, posting_state, posting_detail, posting_checked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (slug) DO UPDATE SET company = excluded.company, title = excluded.title, location = excluded.location, url = excluded.url, salary = excluded.salary, stage = excluded.stage,
      updated_at = excluded.updated_at, posting_state = excluded.posting_state, posting_detail = excluded.posting_detail, posting_checked_at = excluded.posting_checked_at`)
      .run(t.slug, t.company || '', t.title || '', text(t.location), text(t.url), text(t.salary), t.stage, t.quick ? 1 : 0, text(t.createdAt), now(), text(p.state), text(p.detail), text(p.checkedAt));
    if (before?.stage !== t.stage) this.q('INSERT INTO stage_history (slug, stage, at) VALUES (?, ?, ?)').run(t.slug, t.stage, now());
  }

  documents(slug) {
    for (const name of ['job.md', 'research.md', 'resume.html']) {
      const content = this.store.readJob(slug, name);
      if (content) this.q('INSERT OR IGNORE INTO job_documents (slug, name, hash, content, saved_at) VALUES (?, ?, ?, ?, ?)').run(slug, name, hash(content), content, now());
    }
    this.people(slug);
  }

  people(slug) {
    const list = this.store.people(slug);
    this.q('UPDATE people SET current = 0 WHERE slug = ?').run(slug);
    for (const p of list) this.q(`INSERT INTO people (slug, name, role, linkedin, email, email_status, evidence, note, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (slug, name) DO UPDATE SET role = excluded.role, linkedin = excluded.linkedin, email = excluded.email, email_status = excluded.email_status, evidence = excluded.evidence, note = excluded.note, current = 1, updated_at = excluded.updated_at`)
      .run(slug, p.name, text(p.role), text(p.linkedin), text(p.email), text(p.emailStatus), text(p.evidence), text(p.note), now());
  }

  /** old: copied from the files at start, so the time of a click is not known. */
  message(m, old = false) {
    const card = m.card ? JSON.stringify(m.card) : null;
    this.q('INSERT INTO messages (id, channel, sender, at, body, card_type, card) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET body = excluded.body, card_type = excluded.card_type, card = excluded.card')
      .run(m.id, m.channel, text(m.from), m.at, m.text || '', text(m.card?.type), card);
    if (m.card?.type === 'shortlist') for (const j of m.card.jobs) {
      const picked = (m.card.picked || []).includes(j.number) ? 1 : 0;
      this.q(`INSERT INTO shortlist_items (message_id, number, url, company, title, location, source, shown_at, picked, picked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (message_id, number) DO UPDATE SET picked_at = CASE WHEN shortlist_items.picked = 0 THEN excluded.picked_at ELSE shortlist_items.picked_at END, picked = excluded.picked`)
        .run(m.id, j.number, j.url, text(j.company), text(j.title), text(j.location), text(j.source), m.at, picked, picked && !old ? now() : null);
    }
    if (['people', 'resume'].includes(m.card?.type) && m.card.status === 'approved') this.q('INSERT OR IGNORE INTO approvals (message_id, slug, kind, decided_at) VALUES (?, ?, ?, ?)').run(m.id, m.channel, m.card.type, old ? null : now());
  }

  tracker({ entries, jobs }, old = false) {
    for (const e of entries) {
      const before = this.q('SELECT status, follow_ups FROM outreach WHERE id = ?').get(e.id);
      this.q(`INSERT INTO outreach (id, slug, person, channel, recipient, status, created_at, sent_at, replied_at, follow_ups) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET recipient = excluded.recipient, status = excluded.status, sent_at = excluded.sent_at, replied_at = excluded.replied_at, follow_ups = excluded.follow_ups`)
        .run(e.id, e.job, e.person, e.channel, text(e.to), e.status, text(e.createdAt), text(e.sentAt), text(e.repliedAt), e.followUps || 0);
      if (before?.status !== e.status || before?.follow_ups !== (e.followUps || 0)) this.q('INSERT INTO outreach_history (outreach_id, status, follow_ups, at) VALUES (?, ?, ?, ?)').run(e.id, e.status, e.followUps || 0, (old && (e.repliedAt || e.sentAt || e.createdAt)) || now());
    }
    for (const [slug, { status, updatedAt }] of Object.entries(jobs)) {
      const j = this.q('SELECT status FROM jobs WHERE slug = ?').get(slug);
      if (!j || j.status === status) continue;
      this.q('UPDATE jobs SET status = ?, updated_at = ? WHERE slug = ?').run(status, now(), slug);
      this.q('INSERT INTO status_history (slug, status, at) VALUES (?, ?, ?)').run(slug, status, updatedAt || now());
    }
    for (const slug of new Set(entries.map((e) => e.job))) if (this.store.thread(slug)) this.people(slug);
  }

  onRun({ run, status, error = null, made = null }) {
    this.safe(() => {
      if (status === 'waiting') this.q('INSERT OR REPLACE INTO agent_runs (id, agent, channel, task, status, queued_at, retry_of) VALUES (?, ?, ?, ?, ?, ?, ?)').run(run.id, run.agent, run.channel, text(run.input.task)?.slice(0, 2000) ?? null, status, now(), text(run.input.retryOf));
      else if (status === 'working') this.q('UPDATE agent_runs SET status = ?, started_at = ? WHERE id = ?').run(status, now(), run.id);
      else this.q('UPDATE agent_runs SET status = ?, finished_at = ?, error = ?, made = ? WHERE id = ?').run(status, now(), text(error), text(made), run.id);
      if (status === 'failed') this.event('error', `agent:${run.agent}`, error || 'failed');
    });
  }

  posting(slug, { state, detail, checkedAt }) { this.safe(() => this.q('INSERT INTO posting_checks (slug, state, detail, at) VALUES (?, ?, ?, ?)').run(slug, state, text(detail), checkedAt)); }
  event(level, source, detail) { this.safe(() => this.q('INSERT INTO events (at, level, source, detail) VALUES (?, ?, ?, ?)').run(now(), level, source, String(detail).slice(0, 2000))); }
  task(name, error = null) {
    this.safe(() => this.q(`INSERT INTO task_runs (name, last_run, last_ok, error, failures) VALUES (:name, :at, :ok, :error, :bad)
      ON CONFLICT (name) DO UPDATE SET last_run = :at, last_ok = coalesce(:ok, last_ok), error = :error, failures = CASE WHEN :bad = 0 THEN 0 ELSE failures + 1 END`)
      .run({ name, at: now(), ok: error ? null : now(), error, bad: error ? 1 : 0 }));
  }
  tasks() { return Object.fromEntries((this.safe(() => this.q('SELECT * FROM task_runs').all()) || []).map((t) => [t.name, { ...t }])); }

  report() {
    const day = new Date(Date.now() - 86_400_000).toISOString();
    return this.safe(() => ({
      failedRuns: this.q("SELECT count(*) n FROM agent_runs WHERE status IN ('failed', 'interrupted') AND finished_at > ?").get(day).n,
      finishedRuns: this.q("SELECT count(*) n FROM agent_runs WHERE status = 'done' AND finished_at > ?").get(day).n,
      recent: this.q("SELECT at, level, source, detail FROM events WHERE level != 'info' AND at > ? ORDER BY id DESC LIMIT 10").all(day).map((x) => ({ ...x })),
    })) || { failedRuns: 0, finishedRuns: 0, recent: [] };
  }

  /** What is wrong with the saved data, in words. Reads only. */
  integrity() {
    const { store } = this, problems = [];
    if (!this.db) return [`the history database is not open: ${this.problem}`];
    const check = this.safe(() => this.db.prepare('PRAGMA quick_check(1)').get().quick_check);
    if (check !== 'ok') problems.push(`the history database is damaged: ${check ?? this.problem}`);
    const links = this.safe(() => this.db.prepare('PRAGMA foreign_key_check').all()) || [];
    if (links.length) problems.push(`${links.length} history rows point to a job that is missing`);
    for (const slug of Object.keys(store.state.threads)) if (store.readJob(slug, 'job.md') === null) problems.push(`the job description file of ${slug} is missing`);
    const { entries } = readTracker(store.dir);
    for (const e of entries) if (!store.thread(e.job)) problems.push(`tracker entry ${e.id} belongs to a job that has no thread (${e.job})`);
    const saved = this.safe(() => this.q('SELECT count(*) n FROM messages').get().n);
    if (saved !== undefined && saved < store.state.messages.length) problems.push('some messages are not in the history database');
    return problems;
  }

  cleanup(days = 90) { return this.safe(() => Number(this.q('DELETE FROM events WHERE at < ?').run(new Date(Date.now() - days * 86_400_000).toISOString()).changes)) || 0; }
  /** A complete copy, made while the app is running. */
  copyTo(file) { if (!this.db) throw new Error(this.problem || 'the database is not open'); fs.rmSync(file, { force: true }); this.db.prepare('VACUUM INTO ?').run(file); }
  close() { this.cache.clear(); try { this.db?.close(); } catch { /* already closed */ } this.db = null; }
}
