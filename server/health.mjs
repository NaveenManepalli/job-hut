// One report on how Job Hut is doing. Holds no keys, no job texts and nothing from the resume.
import fs from 'node:fs';
import path from 'node:path';
import { listBackups } from './backup.mjs';

const started = Date.now();
let asked = null;

/** Is the separate Job Fetch service up? Asked at most every 15 seconds. */
export async function jobFetchHealth(url = process.env.JOB_FETCH_API_URL, ask = fetch) {
  if (!url) return { state: 'off', detail: 'not connected; the built-in job fetcher is used' };
  if (asked?.url === url && Date.now() - asked.at < 15_000) return asked.answer;
  const answer = (async () => {
    try {
      const res = await ask(new URL('/api/v1/health', url), { signal: AbortSignal.timeout(3000), redirect: 'error' });
      const body = await res.json();
      return body?.service === 'job-fetch' && body.status === 'ok' ? { state: 'ok', detail: `version ${String(body.version).slice(0, 20)}` } : { state: 'down', detail: `answered, but is not healthy (HTTP ${res.status})` };
    } catch (e) { return { state: 'down', detail: e.name === 'TimeoutError' ? 'no answer in 3 seconds' : 'could not be reached' }; }
  })();
  asked = { url, at: Date.now(), answer };
  return answer;
}

function storage(dir) {
  try {
    const probe = path.join(dir, '.write-test');
    fs.writeFileSync(probe, 'ok'); fs.rmSync(probe);
    const { bavail, bsize } = fs.statfsSync(dir);
    const freeMb = Math.round((bavail * bsize) / 1e6);
    return { state: freeMb < 200 ? 'warn' : 'ok', detail: freeMb < 200 ? `only ${freeMb} MB free on this disk` : 'files can be saved', freeMb };
  } catch (e) { return { state: 'down', detail: `files can't be saved: ${e.code || e.message}`, freeMb: null }; }
}

export async function health({ store, records, maintenance }) {
  const tasks = maintenance?.status() ?? [];
  const activity = records?.report() ?? { failedRuns: 0, finishedRuns: 0, recent: [] };
  const [lastBackup = null] = listBackups(store.dir);
  const parts = {
    app: { state: 'ok', detail: `running for ${Math.round((Date.now() - started) / 60_000)} minutes` },
    database: records?.db && !records.problem ? { state: 'ok', detail: 'history is being saved' } : { state: 'down', detail: records?.problem || 'not open' },
    storage: storage(store.dir),
    jobFetchApi: await jobFetchHealth(),
    agents: { state: activity.failedRuns ? 'warn' : 'ok', detail: `${store.state.runs.length} working or waiting; last 24 hours: ${activity.finishedRuns} finished, ${activity.failedRuns} failed` },
    schedule: tasks.some((t) => t.error) ? { state: 'warn', detail: `${tasks.filter((t) => t.error).map((t) => t.label).join(', ')} failed and will be tried again` } : { state: 'ok', detail: 'background work is on time' },
    backup: lastBackup ? { state: 'ok', detail: `last one: ${lastBackup}` } : { state: 'warn', detail: 'no backup yet' },
  };
  // The room works without the history database and without Job Fetch, so only storage makes it "down".
  const status = parts.storage.state === 'down' ? 'down' : Object.values(parts).some((p) => ['down', 'warn'].includes(p.state)) ? 'warn' : 'ok';
  return { status, parts, tasks, recent: activity.recent };
}
