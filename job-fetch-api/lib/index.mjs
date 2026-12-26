// Collects jobs from the companies in companies.json, saves them on this computer, and searches them.
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { BOARDS, fetchBoard } from './boards.mjs';
import { asksTooMuch, experience } from './experience.mjs';
import { level, matchesLocation, openToIndia, relevance } from './match.mjs';

export { asksTooMuch, experience } from './experience.mjs';

export { searchYc, ycCompanies } from './yc.mjs';
export { BOARDS, companyFromUrl, fetchBoard } from './boards.mjs';
export const COMPANIES_FILE = path.join(import.meta.dirname, '..', 'companies.json');

const HOUR = 3_600_000;
const FORGET = 7 * 24 * HOUR; // a board we could not read for a week is left out: its jobs may be closed
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value));
  fs.renameSync(tmp, file);
}
async function pool(items, size, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => { while (queue.length) await fn(queue.shift()); }));
}

/** dir: where jobs are saved. keep: 'india' (jobs open to people in India) or 'all'. */
export function createJobFetch({ dir, companies = readJson(COMPANIES_FILE), keep = 'india' }) {
  if (!Array.isArray(companies)) throw new Error('companies.json is missing or not valid JSON');
  const wrong = companies.find((c) => !BOARDS[c.board] || !/^[\w.-]+$/.test(c.slug || '') || !c.name);
  if (wrong) throw new Error(`companies.json has a wrong entry: ${JSON.stringify(wrong)}`);
  const boardFile = (c) => path.join(dir, keep, `${c.board}-${c.slug}.json`);
  const textFile = (id) => path.join(dir, 'descriptions', `${id.replace(/[^\w.-]/g, '_')}.json`);
  const lock = path.join(dir, 'refresh.lock');
  const memory = new Map();

  const load = (c) => {
    const file = boardFile(c);
    let at; try { at = fs.statSync(file).mtimeMs; } catch { return null; }
    if (memory.get(file)?.at !== at) memory.set(file, { at, data: readJson(file) });
    return memory.get(file).data;
  };
  const due = (c, maxAge) => {
    const s = load(c);
    return !s || Date.now() - s.triedAt > (s.error ? Math.min(maxAge, HOUR / 2) : maxAge);
  };

  // Two programs may ask at once. The second waits for the first instead of downloading everything again.
  async function takeLock(until) {
    fs.mkdirSync(dir, { recursive: true });
    for (;;) {
      try { fs.mkdirSync(lock); return true; } catch (e) { if (e.code !== 'EEXIST' && e.code !== 'EPERM') throw e; }
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 60_000) { fs.rmdirSync(lock); continue; } } catch { continue; }
      if (Date.now() > until) return false;
      await sleep(250);
    }
  }

  /** Reads every board older than maxAge again. A board that fails keeps its last saved jobs. */
  async function refresh({ maxAge = 6 * HOUR, wait = 90_000 } = {}) {
    const report = { read: 0, failed: [], late: 0 };
    if (!companies.some((c) => due(c, maxAge))) return report;
    const until = Date.now() + wait;
    if (!await takeLock(until)) return report;
    const stop = AbortSignal.timeout(Math.max(1, until - Date.now()));
    try {
      const todo = companies.filter((c) => due(c, maxAge));
      await Promise.all(Object.keys(BOARDS).map((board) => pool(todo.filter((c) => c.board === board), BOARDS[board].parallel, async (c) => {
        if (stop.aborted) { report.late++; return; }
        const now = Date.now();
        try {
          const jobs = (await fetchBoard(c, { signal: stop })).filter((j) => keep === 'all' || openToIndia(j));
          writeJson(boardFile(c), { fetchedAt: now, triedAt: now, jobs });
          report.read++;
        } catch (e) {
          if (stop.aborted) { report.late++; return; }
          const error = e.name === 'TimeoutError' ? 'timed out' : e.message;
          report.failed.push(`${c.name}: ${error}`);
          writeJson(boardFile(c), { fetchedAt: 0, jobs: [], ...load(c), triedAt: now, error });
        }
        try { fs.utimesSync(lock, new Date(), new Date()); } catch { /* lock already gone */ }
      })));
      tidy();
    } finally { try { fs.rmdirSync(lock); } catch { /* already gone */ } }
    return report;
  }

  /** Removes saved descriptions of jobs that closed. */
  function tidy() {
    const folder = path.join(dir, 'descriptions');
    if (!fs.existsSync(folder)) return;
    const open = new Set(all().map((j) => path.basename(textFile(j.id))));
    for (const f of fs.readdirSync(folder)) if (!open.has(f)) fs.rmSync(path.join(folder, f), { force: true });
  }

  const all = () => companies.flatMap((c) => { const s = load(c); return s && Date.now() - s.fetchedAt < FORGET ? s.jobs : []; });

  async function description(job, options) {
    if (job.description) return job.description;
    const saved = readJson(textFile(job.id));
    if (saved) return saved.text;
    const c = companies.find((x) => job.id.startsWith(`${x.board}-${x.slug}-`));
    const text = await BOARDS[c.board].describe(c.slug, job.id.slice(`${c.board}-${c.slug}-`.length), options);
    writeJson(textFile(job.id), { text });
    return text;
  }

  const shape = (j) => ({
    id: j.id, title: j.title, company: j.company, location: j.locations.join('; ') || null, remote: j.remote,
    level: level(j.title), team: j.team, salary: j.salary, postedAt: j.postedAt, url: j.url, source: j.source,
  });

  /** Searches saved jobs. describe: also read the descriptions of the best matches and rank by them. years: with describe, jobs that ask for clearly more go last. */
  async function search({ query = '', location = '', remote = false, days, company = '', limit = 20, page = 1, describe = false, years } = {}) {
    const oldest = days ? Date.now() - days * 24 * HOUR : null;
    const rank = (list) => list.sort((a, b) => b.score - a.score || String(b.job.postedAt).localeCompare(String(a.job.postedAt)));
    const seen = new Set();
    const found = rank(all()
      .filter((j) => (!remote || j.remote) && matchesLocation(j, location) && (!company || j.company.toLowerCase().includes(company.toLowerCase())) && (!oldest || Date.parse(j.postedAt) >= oldest))
      .map((job) => ({ job, score: relevance(job, query) })).filter((x) => x.score > 0)
      // The same role is often posted once per city.
      .filter(({ job }) => { const k = `${job.company}|${job.title}|${job.locations}`.toLowerCase(); return !seen.has(k) && seen.add(k); }));
    if (describe) {
      const top = found.slice(0, Math.max(limit * page, years === undefined ? 40 : 80));
      await pool(top, 8, async (x) => { try { x.text = await description(x.job); x.score = relevance(x.job, query, x.text); if (years !== undefined && asksTooMuch(experience(x.job.title, x.text), years)) x.score = Math.max(x.score - 20, 0) / 100; } catch { x.text = ''; } });
      rank(top); found.splice(0, top.length, ...top);
    }
    return { total: found.length, page, limit, jobs: found.slice((page - 1) * limit, page * limit).map(({ job, text }) => ({ ...shape(job), ...(describe && { description: text || '', experience: experience(job.title, text) }) })) };
  }

  async function get(id) {
    const job = all().find((j) => j.id === id);
    if (!job) return null;
    const text = await description(job);
    return { ...shape(job), description: text, experience: experience(job.title, text) };
  }

  const status = () => companies.map((c) => {
    const s = load(c);
    return { name: c.name, board: c.board, slug: c.slug, jobs: s?.jobs.length ?? 0, readAt: s?.fetchedAt ? new Date(s.fetchedAt).toISOString() : null, error: s?.error ?? null };
  });

  return { refresh, search, get, status };
}
