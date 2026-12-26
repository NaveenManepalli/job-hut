// Jobs Job Hut does for itself: refresh, re-check, back up, clean up. A failed one is tried again sooner, and shown in Health.
import fs from 'node:fs';
import path from 'node:path';
import { script } from './scripts.mjs';
import { backup } from './backup.mjs';
import { checkPosting } from './postings.mjs';

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const RETRY = [2 * MINUTE, 10 * MINUTE, 30 * MINUTE];
const FINISHED = ['rejected', 'offer'];

function deleteOlder(folder, age, keep = new Set()) {
  let n = 0;
  if (!fs.existsSync(folder)) return n;
  for (const f of fs.readdirSync(folder)) {
    const file = path.join(folder, f);
    if (keep.has(file) || !fs.statSync(file).isFile() || Date.now() - fs.statSync(file).mtimeMs < age) continue;
    fs.rmSync(file, { force: true }); n++;
  }
  return n;
}

export function createMaintenance({ store, room, records, check = checkPosting, run = script }) {
  /** Looks up every job the user is still working on. Only the "still listed" note changes, never the user's own status. */
  async function recheck() {
    const { jobs } = store.snapshot().tracker;
    const todo = Object.values(store.state.threads).filter((t) => t.url && !FINISHED.includes(jobs[t.slug]?.status));
    const queue = [...todo], count = { open: 0, closed: 0, unknown: 0 };
    await Promise.all([0, 1, 2].map(async () => { while (queue.length) { const t = queue.shift(); count[(await recheckOne(t.slug)).state]++; } }));
    return `${count.open} open, ${count.closed} closed, ${count.unknown} could not be told`;
  }
  async function recheckOne(slug) {
    const result = await check(store.thread(slug).url);
    const before = store.thread(slug).posting?.state;
    // A site that is down today says nothing new about a job already known to be closed or open.
    const posting = result.state === 'unknown' && before && before !== 'unknown' ? { ...store.thread(slug).posting, triedAt: result.checkedAt } : result;
    store.setThread(slug, { posting });
    records.posting(slug, result);
    if (result.state === 'closed' && before !== 'closed') room.say(slug, `This job looks closed: ${result.detail}. Everything you have here stays saved. If you have not applied yet, check the [job post](${store.thread(slug).url}) first.`);
    if (result.state === 'open' && before === 'closed') room.say(slug, 'This job is listed again.');
    return result;
  }

  const TASKS = {
    'refresh-jobs': { label: 'Refresh company jobs', every: HOUR, delay: 0, fn: async () => {
      const { data } = await run('refresh-jobs', [], { dir: store.dir, timeout: 120_000 });
      if (data?.failed?.length && !data.read) throw new Error(`no company board could be read (${data.failed.length} failed)`);
      return data?.read ? `${data.read} boards read, ${data.failed.length} failed` : 'still fresh';
    } },
    'check-postings': { label: 'Check that saved jobs are still open', every: DAY, delay: MINUTE, fn: recheck },
    backup: { label: 'Back up your data', every: DAY, delay: 20_000, fn: async () => `saved as ${backup(store.dir, records)}` },
    'check-data': { label: 'Check the saved data', every: DAY, delay: 10_000, fn: async () => {
      if (!records.syncAll()) throw new Error(records.problem || 'the history database is not open');
      const problems = records.integrity();
      for (const p of problems) records.event('warn', 'check-data', p);
      return problems.length ? `${problems.length} to look at: ${problems.slice(0, 3).join('; ')}` : 'no problems';
    } },
    'clean-up': { label: 'Remove old temporary files', every: 7 * DAY, delay: 2 * MINUTE, fn: async () => {
      const cache = path.join(store.dir, 'cache');
      const files = deleteOlder(path.join(cache, 'searches'), 7 * DAY) + deleteOlder(path.join(cache, 'descriptions'), 60 * DAY);
      return `${files} files and ${records.cleanup()} old log lines removed`;
    } },
  };
  const state = Object.fromEntries(Object.keys(TASKS).map((name) => [name, { running: null, next: null, result: null }]));
  const timers = new Map();

  function plan(name, wait) {
    clearTimeout(timers.get(name));
    state[name].next = new Date(Date.now() + wait).toISOString();
    const t = setTimeout(() => runTask(name).catch(() => {}), wait);
    t.unref(); timers.set(name, t);
  }

  /** Runs a task now. Asking twice gives the same run. */
  function runTask(name) {
    if (!Object.hasOwn(TASKS, name)) return Promise.reject(new Error(`there is no task called ${name}`));
    const s = state[name];
    s.running ??= (async () => {
      let wait = TASKS[name].every;
      try {
        s.result = await TASKS[name].fn();
        records.task(name);
        return s.result;
      } catch (e) {
        records.task(name, e.message);
        records.event('error', name, e.message);
        console.error(`${TASKS[name].label}: ${e.message}`);
        wait = Math.min(wait, RETRY[Math.min((records.tasks()[name]?.failures || 1) - 1, RETRY.length - 1)]);
        throw e;
      } finally { s.running = null; if (timers.has(name)) plan(name, wait); }
    })();
    return s.running;
  }

  return {
    run: runTask, recheckOne,
    /** Picks up where the last start left off, so restarting often does not repeat daily work. */
    start() {
      const last = records.tasks();
      for (const [name, t] of Object.entries(TASKS)) {
        const ok = Date.parse(last[name]?.last_ok ?? '');
        plan(name, Math.max(t.delay, Number.isNaN(ok) || name === 'refresh-jobs' ? 0 : ok + t.every - Date.now()));
      }
    },
    stop() { for (const t of timers.values()) clearTimeout(t); timers.clear(); },
    status() {
      const saved = records.tasks();
      return Object.entries(TASKS).map(([name, t]) => ({ name, label: t.label, running: !!state[name].running, lastRun: saved[name]?.last_run ?? null, lastOk: saved[name]?.last_ok ?? null, error: saved[name]?.error ?? null, result: state[name].result, next: state[name].next }));
    },
  };
}
