// Reads and writes tracker.json: every outreach message, and a status per job.
//   add --job SLUG --person "Name" --channel email|linkedin [--to ADDRESS_OR_URL]
//   mark --id ID --status sent|replied
//   due --days 5 [--job SLUG]
//   followed-up --id ID
//   list --job SLUG
//   job-status --job SLUG --set applied|interviewing|rejected|offer
//   jobs
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { args, dataDir, isMain, print, run } from './lib.mjs';

const file = (dir = dataDir()) => path.join(dir, 'tracker.json');
export function readTracker(dir) {
  let raw;
  try { raw = fs.readFileSync(file(dir), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return { entries: [], jobs: {} }; throw e; }
  const data = JSON.parse(raw);
  return Array.isArray(data) ? { entries: data, jobs: {} } : { ...data, entries: data.entries || [], jobs: data.jobs || {} };
}

// Two agents write at the same time, so each change takes a lock and replaces the file in one step.
async function update(change) {
  fs.mkdirSync(dataDir(), { recursive: true });
  const lock = `${file()}.lock`;
  for (let i = 0; ; i++) {
    try { fs.mkdirSync(lock); break; } catch (e) {
      if (!['EEXIST', 'EPERM'].includes(e.code)) throw e;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 10_000) fs.rmdirSync(lock); } catch { /* just released */ }
      if (i > 400) throw new Error('tracker.json is locked by another process');
      await sleep(15 + Math.random() * 25);
    }
  }
  try {
    const data = readTracker();
    const result = change(data);
    const tmp = `${file()}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file());
    return result;
  } finally { fs.rmdirSync(lock); }
}

const byId = (data, id) => data.entries.find((e) => e.id === id) || (() => { throw new Error(`no tracker entry with id ${id}`); })();
const CLOSED = ['interviewing', 'rejected', 'offer'];

export function dueEntries(data, { days, job, now = Date.now() }) {
  return data.entries.filter((e) => e.channel === 'email' && e.status === 'sent' && (e.followUps || 0) < 2
    && (!job || e.job === job) && !CLOSED.includes(data.jobs[e.job]?.status) && now - Date.parse(e.sentAt) >= days * 86_400_000);
}

if (isMain(import.meta.url)) run(async () => {
  const a = args(['job', 'person', 'channel', 'to', 'id', 'status', 'days', 'set']);
  const need = (...names) => { for (const n of names) if (!a[n]) throw new Error(`--${n} is required`); };
  const oneOf = (name, list) => { need(name); if (!list.includes(a[name])) throw new Error(`--${name} must be one of: ${list.join(', ')}`); };
  const now = new Date().toISOString();
  switch (a._[0]) {
    case 'add':
      need('job', 'person'); oneOf('channel', ['email', 'linkedin']);
      return print(await update((d) => {
        // Redrafting the same unsent message keeps its entry instead of adding a second one.
        const same = d.entries.find((e) => e.job === a.job && e.person === a.person && e.channel === a.channel && e.status === 'drafted');
        if (same) { same.to = a.to || null; return same.id; }
        const id = String(d.entries.reduce((m, e) => Math.max(m, Number(e.id) || 0), 0) + 1);
        d.entries.push({ id, job: a.job, person: a.person, channel: a.channel, to: a.to || null, status: 'drafted', createdAt: now, sentAt: null, followUps: 0 });
        return id;
      }));
    case 'mark':
      need('id'); oneOf('status', ['sent', 'replied']);
      return print(await update((d) => { const e = byId(d, a.id); e.status = a.status; if (a.status === 'sent') e.sentAt = now; else e.repliedAt ??= now; return e; }));
    case 'followed-up':
      need('id');
      return print(await update((d) => {
        const e = byId(d, a.id);
        if (e.status !== 'sent') throw new Error(`entry ${a.id} is "${e.status}", not "sent"`);
        if ((e.followUps || 0) >= 2) throw new Error(`entry ${a.id} already had 2 follow-ups`);
        e.followUps = (e.followUps || 0) + 1; e.sentAt = now; return e;
      }));
    case 'due': {
      const days = Number(a.days ?? 5);
      if (!(days >= 0)) throw new Error('--days must be 0 or more');
      return print(dueEntries(readTracker(), { days, job: a.job }));
    }
    case 'list': need('job'); return print(readTracker().entries.filter((e) => e.job === a.job));
    case 'job-status':
      need('job'); oneOf('set', ['applied', 'interviewing', 'rejected', 'offer']);
      return print(await update((d) => (d.jobs[a.job] = { ...d.jobs[a.job], status: a.set, updatedAt: now, ...(a.set === 'applied' && { appliedAt: d.jobs[a.job]?.appliedAt || now }) })));
    case 'jobs': {
      const d = readTracker();
      return print([...new Set([...Object.keys(d.jobs), ...d.entries.map((e) => e.job)])].map((job) => {
        const count = (s) => d.entries.filter((e) => e.job === job && e.status === s).length;
        return { job, status: d.jobs[job]?.status ?? null, drafted: count('drafted'), sent: count('sent'), replied: count('replied') };
      }));
    }
    default: throw new Error('use one of: add, mark, due, followed-up, list, job-status, jobs');
  }
});
