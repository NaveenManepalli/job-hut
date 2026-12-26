// Reads the public job boards that companies publish with Greenhouse, Lever and Ashby.
// These are the tools' own public addresses, made for showing jobs on other sites. No key is needed.
import { decodeEntities, htmlToText } from './text.mjs';

const enc = encodeURIComponent;
const list = (...v) => [...new Set(v.flat().filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()))];
const remoteWord = (s) => /\b(remote|anywhere|work from home|wfh|distributed)\b/i.test(s);
const date = (v) => { const d = new Date(v ?? NaN); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };

export async function getJson(url, { signal, timeout = 20_000 } = {}) {
  const limit = AbortSignal.timeout(timeout);
  const res = await fetch(url, { headers: { 'User-Agent': 'job-fetch-api' }, signal: signal ? AbortSignal.any([signal, limit]) : limit });
  if (!res.ok) { await res.body?.cancel(); throw new Error(`HTTP ${res.status}`); }
  return res.json();
}

export const BOARDS = {
  greenhouse: {
    label: 'Greenhouse', parallel: 8,
    url: (s) => `https://boards-api.greenhouse.io/v1/boards/${enc(s)}/jobs`,
    rows: (body) => body.jobs,
    // The short list has no description. It is 40 times smaller, so descriptions are read per job, when needed.
    map: (j) => ({ key: j.id, title: j.title, locations: list(String(j.location?.name || '').split(/[;|]/)), remote: remoteWord(j.location?.name || ''), salary: null, team: null, postedAt: date(j.first_published || j.updated_at), url: j.absolute_url }),
    describe: async (slug, key, o) => htmlToText(decodeEntities((await getJson(`https://boards-api.greenhouse.io/v1/boards/${enc(slug)}/jobs/${enc(key)}`, o)).content || '')),
  },
  lever: {
    label: 'Lever', parallel: 5,
    url: (s) => `https://api.lever.co/v0/postings/${enc(s)}?mode=json`,
    rows: (body) => body,
    map: (j) => {
      const locations = list(j.categories?.allLocations || [], j.categories?.location);
      const pay = j.salaryRange;
      return {
        key: j.id, title: j.text, locations, remote: j.workplaceType === 'remote' || remoteWord(locations.join(' ')), country: j.country || null,
        salary: pay?.min || pay?.max ? `${list(String(pay.min || ''), String(pay.max || '')).join(' – ')} ${pay.currency || ''}`.trim() : null,
        team: j.categories?.team || null, postedAt: date(j.createdAt), url: j.hostedUrl,
        description: [j.descriptionPlain, ...(j.lists || []).map((l) => `${l.text}\n${htmlToText(l.content)}`), j.additionalPlain].filter(Boolean).join('\n\n').trim(),
      };
    },
  },
  ashby: {
    label: 'Ashby', parallel: 6,
    url: (s) => `https://api.ashbyhq.com/posting-api/job-board/${enc(s)}?includeCompensation=true`,
    rows: (body) => body.jobs.filter((j) => j.isListed !== false),
    map: (j) => {
      const locations = list(j.location, (j.secondaryLocations || []).map((l) => l.location));
      return {
        key: j.id, title: j.title, locations, country: j.address?.postalAddress?.addressCountry || null,
        remote: (j.workplaceType ? j.workplaceType === 'Remote' : !!j.isRemote) || remoteWord(locations.join(' ')),
        salary: j.compensation?.compensationTierSummary || null, team: j.team || j.department || null, postedAt: date(j.publishedAt), url: j.jobUrl,
        description: j.descriptionPlain || htmlToText(j.descriptionHtml),
      };
    },
  },
};

const isWeb = (u) => { try { return new URL(u).protocol === 'https:'; } catch { return false; } };

/** All open jobs of one company, in one shape. */
export async function fetchBoard({ board, slug, name }, options) {
  const b = BOARDS[board];
  const rows = b.rows(await getJson(b.url(slug), options));
  if (!Array.isArray(rows)) throw new Error('unexpected answer');
  return rows.map(b.map).filter((j) => j.key && j.title && isWeb(j.url))
    .map(({ key, ...j }) => ({ id: `${board}-${slug}-${key}`, company: name, source: `${name} careers (${b.label})`, ...j, title: j.title.trim() }));
}

/** "https://jobs.lever.co/acme/123" -> { board: 'lever', slug: 'acme' }, or null. */
export function companyFromUrl(raw) {
  let u; try { u = new URL(raw); } catch { return null; }
  const slug = u.searchParams.get('for') || decodeURIComponent(u.pathname.split('/')[1] || '');
  const board = /^(job-)?boards(\.eu)?\.greenhouse\.io$/.test(u.hostname) ? 'greenhouse' : u.hostname === 'jobs.lever.co' ? 'lever' : u.hostname === 'jobs.ashbyhq.com' ? 'ashby' : null;
  return board && /^[\w.-]+$/.test(slug) ? { board, slug } : null;
}
