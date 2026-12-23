// node scripts/check-posting.mjs --url "https://jobs.lever.co/acme/1234..."
// node scripts/check-posting.mjs --company "Razorpay" --title "Frontend Engineer"
// Reads public Greenhouse, Lever and Ashby job boards. No key needed.
import { args, decodeEntities, getJson, htmlToText, isMain, print, run, titleSimilarity, words } from './lib.mjs';

const enc = encodeURIComponent;
const missing = (board = null, url = null) => ({ found: false, board, url, title: null, company: null, location: null, description: null });

export function parseBoardUrl(raw) {
  let u; try { u = new URL(raw); } catch { return null; }
  const p = u.pathname.split('/').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
  const h = u.hostname.toLowerCase();
  if (/^(job-)?boards(\.eu)?\.greenhouse\.io$/.test(h)) {
    if (p[0] === 'embed') { const slug = u.searchParams.get('for'), id = u.searchParams.get('token'); return slug && id ? { board: 'greenhouse', slug, id } : null; }
    return p[1] === 'jobs' && p[2] ? { board: 'greenhouse', slug: p[0], id: p[2] } : null;
  }
  if (/^jobs(\.eu)?\.lever\.co$/.test(h)) return p[1] ? { board: 'lever', slug: p[0], id: p[1], eu: h.includes('.eu.') } : null;
  if (h === 'jobs.ashbyhq.com') return p[1] ? { board: 'ashby', slug: p[0], id: p[1] } : null;
  return null;
}

const greenhouse = (j, slug) => ({ found: true, board: 'greenhouse', url: j.absolute_url, title: j.title, company: j.company_name || slug, location: j.location?.name || null, description: htmlToText(decodeEntities(j.content || '')) });
const lever = (j, slug) => ({
  found: true, board: 'lever', url: j.hostedUrl, title: j.text, company: slug, location: j.categories?.location || null,
  description: [j.descriptionPlain, ...(j.lists || []).map((l) => `${l.text}\n${htmlToText(l.content)}`), j.additionalPlain].filter(Boolean).join('\n\n').trim(),
});
const ashby = (j, slug) => ({ found: true, board: 'ashby', url: j.jobUrl, title: j.title, company: slug, location: j.location || null, description: j.descriptionPlain || htmlToText(j.descriptionHtml) });

const BOARDS = {
  greenhouse: { list: async (s) => (await getJson(`https://boards-api.greenhouse.io/v1/boards/${enc(s)}/jobs?content=true`, { name: 'Greenhouse' })).jobs, map: greenhouse, title: (j) => j.title },
  lever: { list: (s, eu) => getJson(`https://api${eu ? '.eu' : ''}.lever.co/v0/postings/${enc(s)}?mode=json`, { name: 'Lever' }), map: lever, title: (j) => j.text },
  ashby: { list: async (s) => (await getJson(`https://api.ashbyhq.com/posting-api/job-board/${enc(s)}`, { name: 'Ashby' })).jobs.filter((j) => j.isListed !== false), map: ashby, title: (j) => j.title },
};

async function orNull(promise) {
  try { return await promise; } catch (e) { if (e.status === 404) return null; throw e; }
}

export async function checkUrl(url) {
  const ref = parseBoardUrl(url);
  if (!ref) throw new Error('that is not a Greenhouse, Lever or Ashby job URL');
  const { board, slug, id, eu } = ref;
  if (board === 'ashby') {
    const job = (await orNull(BOARDS.ashby.list(slug)))?.find((j) => j.id === id || j.jobUrl?.includes(id));
    return job ? ashby(job, slug) : missing(board, url);
  }
  const api = board === 'greenhouse' ? `https://boards-api.greenhouse.io/v1/boards/${enc(slug)}/jobs/${enc(id)}` : `https://api${eu ? '.eu' : ''}.lever.co/v0/postings/${enc(slug)}/${enc(id)}?mode=json`;
  const job = await orNull(getJson(api, { name: board === 'greenhouse' ? 'Greenhouse' : 'Lever' }));
  return job ? BOARDS[board].map(job, slug) : missing(board, url);
}

export async function checkCompany(company, title) {
  const w = words(company).filter((x) => !['pvt', 'private', 'ltd', 'limited', 'inc', 'llc'].includes(x));
  const slugs = [...new Set([w.join(''), w.join('-')])].filter(Boolean);
  const tries = slugs.flatMap((s) => Object.values(BOARDS).map(async (b) => ({ b, s, jobs: await b.list(s) })));
  let best = { score: 0 };
  for (const r of await Promise.allSettled(tries)) {
    if (r.status !== 'fulfilled' || !Array.isArray(r.value.jobs)) continue;
    for (const job of r.value.jobs) {
      const score = titleSimilarity(title, r.value.b.title(job));
      if (score > best.score) best = { score, ...r.value, job };
    }
  }
  return best.score >= 0.6 ? best.b.map(best.job, company) : missing();
}

if (isMain(import.meta.url)) run(async () => {
  const { url, company, title } = args(['url', 'company', 'title']);
  if (url) print(await checkUrl(url));
  else if (company && title) print(await checkCompany(company, title));
  else throw new Error('pass --url, or --company and --title');
});
