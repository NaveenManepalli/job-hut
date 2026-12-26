// Companies funded by Y Combinator. Searched on this computer: the list in yc-companies.json, or the newer one of the separate Job Fetch service when it runs.
import fs from 'node:fs';
import path from 'node:path';
import { words } from './text.mjs';

export const YC_FILE = path.join(import.meta.dirname, '..', 'yc-companies.json');
const FIELDS = { software: ['software', 'both'], hardware: ['hardware', 'both'], both: ['both'] };
const text = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 500) : null);
const link = (v) => { try { return /^https?:$/.test(new URL(v).protocol) ? v : null; } catch { return null; } };
const year = (v) => (Number.isInteger(v) ? v : null);

/** One shape for both places. Unknown values are null, never guessed. */
const shape = (c) => ({
  name: text(c.name), website: link(c.website), batch: text(c.batch), fundedYear: year(c.fundedYear ?? c.funded_year), closedYear: year(c.closedYear ?? c.closed_year), stage: text(c.stage),
  niche: text(c.niche), category: text(c.category), field: Object.hasOwn(FIELDS, c.field ?? '') ? c.field : null,
  email: /^[^@\s<>]+@[\w-]+(\.[\w-]+)+$/.test(c.email ?? '') ? c.email : null, emailKind: text(c.emailKind ?? c.email_kind), emailPage: link(c.emailPage ?? c.email_page), careersUrl: link(c.careersUrl ?? c.careers_url),
});

async function fromService(url, ask) {
  const found = [];
  for (let page = 1; page <= 200; page++) {
    const u = new URL('/api/v1/yc-companies', url); u.search = new URLSearchParams({ limit: 100, page });
    const res = await ask(u, { signal: AbortSignal.timeout(3000), redirect: 'error' });
    const body = res.ok ? await res.json() : null;
    if (!Array.isArray(body?.items)) throw new Error('unexpected answer');
    found.push(...body.items);
    if (found.length >= body.total || !body.items.length) break;
  }
  if (!found.length) throw new Error('empty list');
  return found;
}

/** service: the address of a running Job Fetch, if there is one. Without an answer from it, the list in this folder is used. */
export async function ycCompanies({ service, file = YC_FILE, ask = fetch } = {}) {
  let list, from = 'built-in list';
  if (service) try { list = await fromService(service, ask); from = 'Job Fetch'; } catch { /* the list in this folder is always there */ }
  list ??= JSON.parse(fs.readFileSync(file, 'utf8'));
  return { from, companies: list.map(shape).filter((c) => c.name) };
}

export async function searchYc({ query = '', category = '', field, year: funded, hasEmail, hasCareers, limit = 20, page = 1, ...source } = {}) {
  const { from, companies } = await ycCompanies(source);
  const has = (value, want) => { const w = new Set(words(value ?? '')); return words(want).every((x) => w.has(x)); };
  const found = companies.filter((c) => !c.closedYear && has(`${c.name} ${c.niche ?? ''} ${c.category ?? ''}`, query) && has(c.category, category) && (!field || FIELDS[field]?.includes(c.field))
    && (!funded || c.fundedYear === funded) && (hasEmail === undefined || !!c.email === hasEmail) && (hasCareers === undefined || !!c.careersUrl === hasCareers))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
  return { from, total: found.length, page, limit, companies: found.slice((page - 1) * limit, page * limit) };
}
