// node scripts/search-jobs.mjs --query "frontend developer" --location "Bengaluru" [--days 14]
// Searches JSearch and SerpApi together, removes duplicates, prints a JSON array.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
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
    const i = out.findIndex((o) => o.url === job.url || (companyKey(o.company) === companyKey(job.company) && titleSimilarity(o.title, job.title) >= 0.6));
    if (i < 0) { out.push(job); continue; }
    duplicates++;
    const [best, other] = detail(job) > detail(out[i]) ? [job, out[i]] : [out[i], job];
    const merged = { ...best };
    for (const k of ['salary', 'postedAt', 'companyWebsite', 'location']) merged[k] ??= other[k];
    merged.api = best.api === other.api ? best.api : 'both';
    out[i] = merged;
  }
  return { jobs: out, duplicates };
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

export async function search({ query, location, days = 30 }) {
  const [a, b] = await Promise.allSettled([jsearch(query, location), serpapi(query, location)]);
  for (const r of [a, b]) if (r.status === 'rejected') warn(`Warning: ${r.reason.message}`);
  const found = { jsearch: a.value?.length ?? 0, serpapi: b.value?.length ?? 0 };
  if (a.status === 'rejected' && b.status === 'rejected') {
    warn('Warning: both job APIs failed, so there are no results');
    return { jobs: [], found, duplicates: 0, failed: true };
  }
  const { jobs, duplicates } = mergeJobs([...(a.value || []), ...(b.value || [])]);
  return { jobs: jobs.filter((j) => { const age = ageDays(j.postedAt); return age === null || age <= days; }), found, duplicates };
}

if (isMain(import.meta.url)) run(async () => {
  loadEnv();
  const { query, location = 'India', days = '30' } = args(['query', 'location', 'days']);
  if (!query) throw new Error('--query is required');
  if (!(Number(days) > 0)) throw new Error('--days must be a positive number');
  // Repeating a search within 6 hours reuses the answer: free plans have ~100 calls a month.
  const sources = [!!process.env.JSEARCH_RAPIDAPI_KEY, !!process.env.SERPAPI_KEY];
  const cache = path.join(dataDir(), 'cache', 'searches', `${hash(JSON.stringify([query.toLowerCase(), location.toLowerCase(), days, sources]))}.json`);
  let result;
  if (fs.existsSync(cache) && Date.now() - fs.statSync(cache).mtimeMs < 6 * 3_600_000) {
    result = JSON.parse(fs.readFileSync(cache, 'utf8'));
    warn('Reused a search from the last 6 hours');
  } else {
    result = await search({ query, location, days: Number(days) });
    if (result.jobs.length) { fs.mkdirSync(path.dirname(cache), { recursive: true }); fs.writeFileSync(cache, JSON.stringify(result)); }
  }
  for (const j of result.jobs) if (j.description) {
    const f = descriptionFile(j.url);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, j.description);
  }
  warn(`JSearch: ${result.found.jsearch}, SerpApi: ${result.found.serpapi}, duplicates removed: ${result.duplicates}`);
  print(result.jobs.map(({ description, ...j }) => j));
});
