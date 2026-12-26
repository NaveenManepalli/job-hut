// node scripts/search-jobs.mjs --query "frontend developer" --location "Bengaluru" [--days 14] [--years 2]
// Searches the company job boards (no key), plus JSearch and SerpApi when they have a key. Removes duplicates, prints a JSON array.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { asksTooMuch, createJobFetch, experience } from '../job-fetch-api/lib/index.mjs';
import { args, companyKey, dataDir, getJson, isMain, loadEnv, print, run, titleSimilarity, warn } from './lib.mjs';

const STATES = {
  bengaluru: 'Karnataka', bangalore: 'Karnataka', mysuru: 'Karnataka', mysore: 'Karnataka', mangaluru: 'Karnataka', hyderabad: 'Telangana', chennai: 'Tamil Nadu',
  coimbatore: 'Tamil Nadu', madurai: 'Tamil Nadu', mumbai: 'Maharashtra', 'navi mumbai': 'Maharashtra', thane: 'Maharashtra', pune: 'Maharashtra', nagpur: 'Maharashtra',
  delhi: 'Delhi', 'new delhi': 'Delhi', gurugram: 'Haryana', gurgaon: 'Haryana', faridabad: 'Haryana', noida: 'Uttar Pradesh', 'greater noida': 'Uttar Pradesh',
  lucknow: 'Uttar Pradesh', kolkata: 'West Bengal', ahmedabad: 'Gujarat', vadodara: 'Gujarat', surat: 'Gujarat', jaipur: 'Rajasthan', kochi: 'Kerala',
  thiruvananthapuram: 'Kerala', trivandrum: 'Kerala', indore: 'Madhya Pradesh', bhopal: 'Madhya Pradesh', chandigarh: 'Chandigarh', mohali: 'Punjab',
  visakhapatnam: 'Andhra Pradesh', vijayawada: 'Andhra Pradesh', bhubaneswar: 'Odisha', goa: 'Goa',
};
const isRemote = (s) => /^\s*(remote|anywhere|work from home|wfh)\b/i.test(s || '');

export function serpLocation(location) {
  const city = String(location || '').split(',')[0].trim();
  const state = STATES[city.toLowerCase()];
  return state ? `${city}, ${state}, India` : 'India';
}

export function cleanUrl(raw) {
  try {
    const u = new URL(raw);
    if (!/^https?:$/.test(u.protocol)) return null;
    for (const k of [...u.searchParams.keys()]) if (/^utm_/i.test(k)) u.searchParams.delete(k);
    return u.href;
  } catch { return null; }
}

function salaryText(j) {
  if (j.job_salary_string) return j.job_salary_string;
  const { job_min_salary: min, job_max_salary: max } = j;
  if (!min && !max) return null;
  return `${[min, max].filter(Boolean).join(' – ')} ${j.job_salary_currency || ''} ${j.job_salary_period ? `per ${String(j.job_salary_period).toLowerCase()}` : ''}`.replace(/\s+/g, ' ').trim();
}

export const fromJSearch = (j) => ({
  title: j.job_title, company: j.employer_name, location: j.job_location || j.job_city || null, remote: !!j.job_is_remote,
  salary: salaryText(j), postedAt: j.job_posted_at_datetime_utc || j.job_posted_at || null, url: cleanUrl(j.job_apply_link),
  source: j.job_publisher || null, api: 'jsearch', companyWebsite: j.employer_website || null, description: j.job_description || '',
});

export const fromSerp = (j) => ({
  title: j.title, company: j.company_name, location: j.location || null,
  remote: !!j.detected_extensions?.work_from_home || /\b(anywhere|remote|work from home)\b/i.test(j.location || ''),
  salary: j.detected_extensions?.salary || null, postedAt: j.detected_extensions?.posted_at || null,
  url: cleanUrl(j.apply_options?.[0]?.link), source: String(j.via || '').replace(/^via\s+/i, '') || null,
  api: 'serpapi', companyWebsite: null, description: j.description || '',
});

/** Age in days from an ISO date or "3 days ago"; null when unknown. */
export function ageDays(postedAt, now = Date.now()) {
  if (!postedAt) return null;
  const rel = /(\d+)\+?\s*(minute|hour|day|week|month)/i.exec(postedAt);
  if (rel) return rel[1] * { minute: 1 / 1440, hour: 1 / 24, day: 1, week: 7, month: 30 }[rel[2].toLowerCase()];
  const t = Date.parse(postedAt);
  return Number.isNaN(t) ? null : (now - t) / 86_400_000;
}

const detail = (j) => Object.values(j).filter((v) => v !== null && v !== '' && v !== false).length + Math.min(j.description.length / 1000, 5);

export function mergeJobs(list) {
  const out = [];
  let duplicates = 0;
  for (const job of list) {
    if (!job.title || !job.company || !job.url) continue;
    // Two posts on a company's own board are two openings, however alike the titles are.
    const i = out.findIndex((o) => o.url === job.url || (!(o.api === 'companies' && job.api === 'companies') && companyKey(o.company) === companyKey(job.company) && titleSimilarity(o.title, job.title) >= 0.6));
    if (i < 0) { out.push(job); continue; }
    duplicates++;
    const [best, other] = detail(job) > detail(out[i]) ? [job, out[i]] : [out[i], job];
    const merged = { ...best };
    for (const k of ['salary', 'postedAt', 'companyWebsite', 'location']) merged[k] ??= other[k];
    merged.api = best.api === other.api ? best.api : 'both';
    // The company's own page is the safest place to apply.
    const own = [best, other].find((j) => j.api === 'companies');
    if (own) Object.assign(merged, { url: own.url, source: own.source, api: 'companies' });
    out[i] = merged;
  }
  return { jobs: out, duplicates };
}

export const jobFetch = () => createJobFetch({ dir: path.join(dataDir(), 'cache', 'job-fetch') });

/** Jobs saved from the companies' own boards. The app refreshes them in the background; this only fills gaps. */
async function companyJobs(query, location, days, years) {
  const jobs = jobFetch();
  const report = await jobs.refresh({ maxAge: 24 * 3_600_000, wait: 45_000 });
  if (report.failed.length) warn(`Note: ${report.failed.length} company boards could not be read`);
  if (jobs.status().every((c) => !c.readAt)) throw new Error('Company boards could not be reached');
  const remote = isRemote(location);
  // A job still on the company's board is open, so the widest date range means any age.
  const { jobs: found } = await jobs.search({ query, location: remote ? 'India' : location, remote, days: days < 30 ? days : undefined, limit: 25, describe: true, years });
  return found.map((j) => ({ title: j.title, company: j.company, location: j.location, remote: j.remote, salary: j.salary, postedAt: j.postedAt, url: cleanUrl(j.url), source: j.source, api: 'companies', companyWebsite: null, description: j.description }));
}

async function jsearch(query, location) {
  const key = process.env.JSEARCH_RAPIDAPI_KEY;
  if (!key) throw new Error('JSearch skipped: JSEARCH_RAPIDAPI_KEY is empty');
  const jobs = [];
  let cursor;
  for (let page = 0; page < 2; page++) {
    const u = new URL('https://jsearch.p.rapidapi.com/search-v2');
    u.search = new URLSearchParams({ query: isRemote(location) ? `${query} remote in India` : `${query} in ${location}`, country: 'in', date_posted: 'month', ...(cursor && { cursor }) });
    try {
      const body = await getJson(u, { name: 'JSearch', headers: { 'X-RapidAPI-Key': key, 'X-RapidAPI-Host': 'jsearch.p.rapidapi.com' } });
      jobs.push(...(body.data?.jobs || []));
      cursor = body.data?.cursor;
    } catch (e) {
      if (!page) throw e;
      warn(`Warning: ${e.message} on page 2; using page 1`); break;
    }
    if (!cursor) break;
  }
  return jobs.map(fromJSearch);
}

async function serpapi(query, location) {
  const key = process.env.SERPAPI_KEY;
  if (!key) throw new Error('SerpApi skipped: SERPAPI_KEY is empty');
  const jobs = [];
  let token;
  for (let page = 0; page < 2; page++) {
    const u = new URL('https://serpapi.com/search.json');
    u.search = new URLSearchParams({ engine: 'google_jobs', q: isRemote(location) ? `${query} remote` : query, location: serpLocation(location), gl: 'in', hl: 'en', api_key: key, ...(token && { next_page_token: token }) });
    try {
      const body = await getJson(u, { name: 'SerpApi' });
      if (body.error && !/hasn't returned any results/i.test(body.error)) throw new Error(`SerpApi: ${String(body.error).replaceAll(key, '***')}`);
      jobs.push(...(body.jobs_results || []));
      token = body.serpapi_pagination?.next_page_token;
    } catch (e) {
      if (!page) throw e;
      warn(`Warning: ${e.message} on page 2; using page 1`); break;
    }
    if (!token) break;
  }
  return jobs.map(fromSerp);
}

const hash = (s) => createHash('sha1').update(s).digest('hex');
/** Full descriptions are kept on disk so later steps don't spend another API call. */
export const descriptionFile = (url, dir = dataDir()) => path.join(dir, 'cache', 'descriptions', `${hash(url)}.txt`);

export async function search({ query, location, days = 30, years }, companies = companyJobs) {
  const keyed = [];
  if (process.env.JSEARCH_RAPIDAPI_KEY) keyed.push(['jsearch', jsearch]);
  if (process.env.SERPAPI_KEY) keyed.push(['serpapi', serpapi]);
  const sources = [['companies', companies], ...keyed];
  const results = await Promise.allSettled(sources.map(([, fn]) => fn(query, location, days, years)));
  const found = {}, lists = [];
  results.forEach((r, i) => {
    const [name] = sources[i];
    if (r.status === 'rejected') warn(`Warning: ${r.reason.message}`);
    found[name] = r.value?.length ?? 0;
    lists.push(...(r.value || []).filter((j) => { const age = name === 'companies' ? null : ageDays(j.postedAt); return age === null || age <= days; }));
  });
  if (results.every((r) => r.status === 'rejected')) warn('Warning: every job source failed, so there are no results');
  return { ...mergeJobs(lists), found };
}

if (isMain(import.meta.url)) run(async () => {
  loadEnv();
  const { query, location = 'India', days = '30', years } = args(['query', 'location', 'days', 'years']);
  if (!query) throw new Error('--query is required');
  if (!(Number(days) > 0)) throw new Error('--days must be a positive number');
  if (years !== undefined && !(years !== '' && Number(years) >= 0)) throw new Error('--years must be 0 or more');
  // Repeating a search within 6 hours reuses the answer: free plans have ~100 calls a month.
  const sources = [!!process.env.JSEARCH_RAPIDAPI_KEY, !!process.env.SERPAPI_KEY];
  const cache = path.join(dataDir(), 'cache', 'searches', `${hash(JSON.stringify([query.toLowerCase(), location.toLowerCase(), days, sources, 'companies', ...(years === undefined ? [] : [Number(years)])]))}.json`);
  let result;
  if (fs.existsSync(cache) && Date.now() - fs.statSync(cache).mtimeMs < 6 * 3_600_000) {
    result = JSON.parse(fs.readFileSync(cache, 'utf8'));
    warn('Reused a search from the last 6 hours');
  } else {
    result = await search({ query, location, days: Number(days), years: years === undefined ? undefined : Number(years) });
    if (result.jobs.length) { fs.mkdirSync(path.dirname(cache), { recursive: true }); fs.writeFileSync(cache, JSON.stringify(result)); }
  }
  for (const j of result.jobs) if (j.description) {
    const f = descriptionFile(j.url);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, j.description);
  }
  // Nothing is dropped: jobs that ask for clearly more years go last, and unknown ones stay where they were.
  let jobs = result.jobs.map((j) => ({ ...j, experience: experience(j.title, j.description) }));
  if (years !== undefined) {
    jobs = jobs.map((j) => ({ ...j, tooSenior: asksTooMuch(j.experience, Number(years)) }));
    jobs.sort((a, b) => a.tooSenior - b.tooSenior);
    const n = jobs.filter((j) => j.tooSenior).length;
    if (n) warn(`${n} ask for clearly more than ${years} years, listed last`);
  }
  const names = { companies: 'Company boards', jsearch: 'JSearch', serpapi: 'SerpApi' };
  warn(`${Object.entries(result.found).map(([k, n]) => `${names[k]}: ${n}`).join(', ')}, duplicates removed: ${result.duplicates}`);
  print(jobs.map(({ description, ...j }) => j));
});
