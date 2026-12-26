import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../server/store.mjs';
import { Room } from '../server/room.mjs';
import { Records } from '../server/records.mjs';
import { createMaintenance } from '../server/maintenance.mjs';
import { health, jobFetchHealth } from '../server/health.mjs';
import { createApp } from '../server/index.mjs';
import { backup, listBackups, restore } from '../server/backup.mjs';
import { checkPosting } from '../server/postings.mjs';

const until = async (fn) => { for (let i = 0; i < 400; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 10)); } assert.fail(`timed out: ${fn}`); };
function setup(t, { agent, check, run, before } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhut-'));
  before?.(dir);
  const store = new Store(dir);
  const records = new Records(store);
  const opened = [records];
  t.after(() => { for (const r of opened) r.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const room = new Room(store, { runAgent: agent || (async () => ({ text: 'done', cards: [], facts: {} })) });
  const maintenance = createMaintenance({ store, room, records, check, run });
  store.state.resume = { text: 'r', fileName: 'r.pdf', pages: 1 };
  const all = (sql, ...a) => records.db.prepare(sql).all(...a).map((x) => ({ ...x }));
  return { opened, dir, store, records, room, maintenance, all, idle: () => !store.state.runs.length };
}
const thread = (slug, more) => ({ slug, company: 'Acme', title: 'Dev', url: `https://acme.com/${slug}`, stage: 'people', createdAt: '2026-01-01T00:00:00.000Z', ...more });
const damage = (file) => fs.writeFileSync(file, 'this is not what it was'.repeat(400));

test('history is kept: picks, approvals, stages, runs, drafts and sent messages', async (t) => {
  const { store, room, all, idle } = setup(t, { agent: async ({ agent, run, slug, store: s }) => {
    if (agent === 'scout' && run.input.pick) { s.writeJob('acme-dev', 'job.md', 'the job'); return { text: 'ok', cards: [], facts: { opened: { slug: 'acme-dev', company: 'Acme', title: 'Dev', url: run.input.pick.url, location: 'Pune', summary: 's' } } }; }
    if (agent === 'scout') return { text: 'ok', cards: [{ type: 'shortlist', jobs: [1, 2].map((number) => ({ number, company: 'Acme', title: 'Dev', url: `https://acme.com/${number}` })) }], facts: {} };
    if (agent === 'research') return { text: 'ok', cards: [{ type: 'people', status: 'waiting', people: [{ name: 'Asha', email: 'a@acme.com', emailStatus: 'checked' }] }], facts: {} };
    if (agent === 'resume') return { text: 'ok', cards: [{ type: 'resume', status: 'waiting', changes: [], gaps: [] }], facts: {} };
    const id = String((await room.tracker('add', '--job', slug, '--person', 'Asha', '--channel', 'email')).data); s.trackerChanged();
    return { text: 'ok', cards: [{ type: 'email', number: 1, entryId: id, person: 'Asha' }], facts: {} };
  } });
  room.message('main', 'find jobs'); await until(idle);
  room.message('main', 'go 2'); await until(() => store.thread('acme-dev')?.stage === 'people' && idle());
  room.approve('acme-dev'); await until(() => store.thread('acme-dev').stage === 'resume_review' && idle());
  room.approve('acme-dev'); await until(() => store.thread('acme-dev').stage === 'sending' && idle());
  await room.message('acme-dev', 'sent 1'); await room.jobStatus('acme-dev', 'applied'); await room.jobStatus('acme-dev', 'rejected');
  assert.deepEqual(all('SELECT number, picked FROM shortlist_items ORDER BY number'), [{ number: 1, picked: 0 }, { number: 2, picked: 1 }]);
  assert.deepEqual(all('SELECT kind FROM approvals WHERE decided_at IS NOT NULL ORDER BY decided_at, kind').map((x) => x.kind).sort(), ['people', 'resume']);
  assert.deepEqual(all('SELECT stage FROM stage_history ORDER BY id').map((x) => x.stage), ['research', 'people', 'resume', 'resume_review', 'outreach', 'sending']);
  assert.deepEqual(all('SELECT status FROM status_history ORDER BY id').map((x) => x.status), ['applied', 'rejected']);
  assert.deepEqual(all('SELECT status FROM outreach_history ORDER BY id').map((x) => x.status), ['drafted', 'sent']);
  assert.deepEqual(all('SELECT DISTINCT status FROM agent_runs'), [{ status: 'done' }]);
  assert.equal(all('SELECT * FROM agent_runs').length, 5);
  assert.equal(all('SELECT * FROM people')[0].email, 'a@acme.com');
  assert.equal(all('SELECT * FROM messages').length, store.state.messages.length);
});

test('existing files are copied in without being changed, and copying twice adds nothing', (t) => {
  const old = { resume: { text: 'r' }, threads: { a: thread('a') }, runs: [], introduced: [], messages: [{ id: 'm1', channel: 'a', from: 'research', at: '2026-01-02T00:00:00.000Z', text: '', card: { type: 'people', status: 'approved', people: [] } }] };
  const tracker = [{ id: '1', job: 'a', person: 'Asha', channel: 'email', to: 'a@a.com', status: 'sent', createdAt: '2026-01-02T00:00:00.000Z', sentAt: '2026-01-03T00:00:00.000Z' }];
  const { dir, records, all } = setup(t, { before: (d) => { fs.writeFileSync(path.join(d, 'room.json'), JSON.stringify(old)); fs.writeFileSync(path.join(d, 'tracker.json'), JSON.stringify(tracker)); } });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'room.json'))), old);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'tracker.json'))), tracker);
  const count = () => ['jobs', 'messages', 'approvals', 'outreach', 'outreach_history', 'stage_history'].map((x) => all(`SELECT count(*) n FROM ${x}`)[0].n);
  const first = count(); assert.deepEqual(first, [1, 1, 1, 1, 1, 1]);
  assert.equal(all('SELECT decided_at FROM approvals')[0].decided_at, null, 'a time nobody saved is not made up');
  assert.ok(records.syncAll()); assert.deepEqual(count(), first);
});

test('a broken history database never stops the room', async (t) => {
  const { store, records, room, idle } = setup(t);
  records.db.close(); t.mock.method(console, 'error', () => {});
  room.message('main', 'hello'); await until(idle);
  assert.equal(store.messages('main').at(-1).text, 'done');
  assert.ok(records.problem);
  assert.equal((await health({ store, records })).parts.database.state, 'down');
});

test('failed and interrupted runs are recorded, and a retry points to the first try', async (t) => {
  let broken = true;
  const { opened, store, records, room, all, idle } = setup(t, { agent: async () => { if (broken) throw new Error('no network'); return { text: 'ok', cards: [], facts: {} }; } });
  room.message('main', 'hello'); await until(idle); broken = false;
  room.retry(store.messages('main').at(-1).id); await until(idle);
  const [a, b] = all('SELECT id, status, error, retry_of FROM agent_runs ORDER BY queued_at, rowid');
  assert.deepEqual([a.status, a.error, b.status, b.retry_of], ['failed', 'no network', 'done', a.id]);
  assert.equal(records.report().failedRuns, 1);
  store.emit('run', { run: { id: 'z', agent: 'scout', channel: 'main', input: {} }, status: 'working' }); store.emit('run', { run: { id: 'z', agent: 'scout', channel: 'main', input: {} }, status: 'waiting' });
  opened.push(new Records(new Store(store.dir)));
  assert.equal(all("SELECT status FROM agent_runs WHERE id = 'z'")[0].status, 'interrupted');
});

test('damaged files are replaced by the newest backup, and the damaged ones are kept', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { opened, dir, store, records } = setup(t);
  store.setThread('a', thread('a')); store.post({ text: 'remember me' });
  backup(dir, records); records.close();
  damage(path.join(dir, 'room.json')); damage(path.join(dir, 'jobhut.db'));
  const store2 = new Store(dir); assert.ok(store2.messages('main').some((m) => m.text === 'remember me'));
  const records2 = new Records(store2); opened.push(records2);
  assert.match(store2.recovered[0], /room.json was damaged/);
  assert.equal(records2.db.prepare('SELECT count(*) n FROM jobs').get().n, 1);
  assert.match(records2.db.prepare("SELECT detail FROM events WHERE source = 'database'").get().detail, /restored from the backup/);
  assert.equal(fs.readdirSync(dir).filter((f) => f.includes('.damaged-') && !/-(wal|shm)$/.test(f)).length, 2);
});
test('a damaged file without a backup is left alone', (t) => {
  const { dir } = setup(t); damage(path.join(dir, 'tracker.json'));
  assert.throws(() => new Store(dir), /no backup.*Nothing was changed/s);
  assert.ok(fs.existsSync(path.join(dir, 'tracker.json')));
  assert.throws(() => backup(dir, null), /damaged, so no backup/);
});
test('backup, restore and keeping only the newest seven', (t) => {
  const { dir, store, records } = setup(t);
  store.post({ text: 'old' }); store.writeJob('a', 'job.md', 'text');
  for (let d = 1; d <= 9; d++) fs.mkdirSync(path.join(dir, 'backups', `2025-01-0${d}`), { recursive: true });
  const day = backup(dir, records); assert.equal(listBackups(dir).length, 7); assert.equal(listBackups(dir)[0], day);
  store.post({ text: 'new' }); fs.writeFileSync(path.join(dir, 'jobs', 'a', 'job.md'), 'changed'); records.close();
  const aside = restore(dir, day);
  assert.deepEqual(new Store(dir).messages('main').map((m) => m.text), ['old']);
  assert.equal(fs.readFileSync(path.join(dir, 'jobs', 'a', 'job.md'), 'utf8'), 'text');
  assert.match(fs.readFileSync(path.join(dir, 'backups', aside, 'room.json'), 'utf8'), /new/);
  assert.throws(() => restore(dir, '../../x'), /no backup/);
});

test('re-checking a job tells the user once and never touches their own status', async (t) => {
  let state = 'closed';
  const { store, room, maintenance, all } = setup(t, { check: async () => ({ state, detail: 'gone', checkedAt: new Date().toISOString() }) });
  store.setThread('a', thread('a')); store.setThread('b', thread('b')); store.setThread('c', thread('c', { url: null }));
  await room.jobStatus('a', 'applied'); await room.jobStatus('b', 'rejected');
  assert.match(await maintenance.run('check-postings'), /0 open, 1 closed/);
  await maintenance.run('check-postings'); state = 'unknown'; await maintenance.run('check-postings');
  assert.equal(store.thread('a').posting.state, 'closed', 'a failed look-up does not undo what is known');
  assert.equal(store.messages('a').filter((m) => /looks closed/.test(m.text)).length, 1);
  assert.equal(store.snapshot().tracker.jobs.a.status, 'applied');
  assert.equal(store.thread('b').posting, undefined);
  assert.equal(all('SELECT * FROM posting_checks').length, 3);
});
test('only the site itself can say a job is closed', async (t) => {
  const answers = { 'https://a.com/gone': [404], 'https://a.com/ok': [200], 'https://a.com/no': [403], 'https://a.com/moved': [302, 'http://127.0.0.1/x'], 'https://a.com/next': [301, '/gone'] };
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (u) => { asked.push(String(u)); const [status, location] = answers[u] || [500]; return new Response(null, { status, headers: location ? { location } : {} }); });
  const states = {}; for (const u of Object.keys(answers)) states[u.slice(14)] = (await checkPosting(u)).state;
  assert.deepEqual(states, { gone: 'closed', ok: 'unknown', no: 'unknown', moved: 'unknown', next: 'closed' });
  await checkPosting('https://www.linkedin.com/jobs/1'); assert.ok(!asked.some((u) => /127|linkedin/.test(u)));
});

test('a failed task is tried again soon and shown in the health report', async (t) => {
  t.mock.method(console, 'error', () => {});
  let bad = true;
  const { store, records, maintenance } = setup(t, { run: async () => { if (bad) throw new Error('offline'); return { data: { read: 3, failed: [] } }; }, check: async () => ({ state: 'open', checkedAt: '' }) });
  maintenance.start(); t.after(() => maintenance.stop());
  await assert.rejects(maintenance.run('refresh-jobs'), /offline/);
  const task = () => maintenance.status().find((x) => x.name === 'refresh-jobs');
  assert.equal(task().error, 'offline'); assert.ok(Date.parse(task().next) - Date.now() < 11 * 60_000);
  let h = await health({ store, records, maintenance }); assert.equal(h.status, 'warn'); assert.equal(h.parts.schedule.state, 'warn');
  bad = false; await maintenance.run('refresh-jobs'); assert.equal(task().error, null);
  assert.ok(Date.parse(task().next) - Date.now() > 50 * 60_000);
  await maintenance.run('backup'); await maintenance.run('check-data');
  h = await health({ store, records, maintenance }); assert.equal(h.parts.backup.state, 'ok'); assert.equal(h.parts.storage.state, 'ok');
});
test('the Job Fetch service can be off, up or down without hurting Job Hut', async () => {
  assert.equal((await jobFetchHealth('')).state, 'off');
  assert.equal((await jobFetchHealth('http://a.test', async () => Response.json({ service: 'job-fetch', status: 'ok', version: '1' }))).state, 'ok');
  assert.equal((await jobFetchHealth('http://b.test', async () => { throw new Error('refused'); })).state, 'down');
  assert.equal((await jobFetchHealth('http://c.test', async () => Response.json({ hello: 1 }))).state, 'down');
});
test('health, run-task and check-posting over HTTP', async (t) => {
  const { store, room, records, maintenance } = setup(t, { check: async () => ({ state: 'open', detail: 'x', checkedAt: '2026-01-01' }) });
  store.setThread('a', thread('a'));
  const server = createApp(store, room, { records, maintenance }).listen(0, '127.0.0.1'); t.after(() => server.close());
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const post = (url, body) => fetch(`${base}/${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const report = await (await fetch(`${base}/health`)).json(); assert.equal(report.parts.database.state, 'ok');
  assert.equal((await post('run-task', { name: 'constructor' })).status, 400); assert.equal((await post('run-task', { name: 'backup' })).status, 200);
  assert.equal((await post('check-posting', { slug: 'nope' })).status, 400);
  assert.equal((await post('check-posting', { slug: 'a' })).status, 200); assert.equal(store.thread('a').posting.state, 'open');
});
