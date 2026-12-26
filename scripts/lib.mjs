// Shared helpers for the command-line scripts. No npm packages.
import { parseArgs } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { decodeEntities, htmlToText, words } from '../job-fetch-api/lib/text.mjs';

export { decodeEntities, htmlToText, words };

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Real environment variables win over .env, so a key can be blanked for one command.
export function loadEnv() {
  try { process.loadEnvFile(path.join(ROOT, '.env')); } catch { /* no .env yet */ }
}

/** Where jobs/, tracker.json and caches live. */
export const dataDir = () => path.resolve(process.env.JOBHUT_DATA || path.join(ROOT, 'workspace'));

export const isMain = (url) => !!process.argv[1] && url === pathToFileURL(fs.realpathSync(process.argv[1])).href;

export const warn = (msg) => process.stderr.write(`${String(msg).replace(/\s+/g, ' ').trim()}\n`);
export const print = (value) => process.stdout.write(`${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}\n`);

export function args(names) {
  const options = Object.fromEntries(names.map((n) => [n, { type: 'string' }]));
  const { values, positionals } = parseArgs({ options, allowPositionals: true, strict: true });
  return { ...values, _: positionals };
}

export async function run(main) {
  try { await main(); } catch (e) { warn(`Error: ${e.message}`); process.exitCode = 1; }
}

/** GET JSON with a timeout. Errors never include the URL, because it can hold a key. */
export async function getJson(url, { headers = {}, timeout = 25_000, name = 'API' } = {}) {
  let res;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(timeout) });
  } catch (e) {
    throw Object.assign(new Error(`${name} ${e.name === 'TimeoutError' ? 'timed out' : 'could not be reached'}`), { status: 0 });
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const why = { 401: 'rejected the key', 403: 'refused the request (is the key subscribed?)', 402: 'has run out of credits', 404: 'found nothing', 429: 'quota or rate limit reached' }[res.status];
    throw Object.assign(new Error(`${name} ${why || `returned HTTP ${res.status}`}`), { status: res.status, body });
  }
  if (body === null) throw Object.assign(new Error(`${name} returned something that is not JSON`), { status: res.status });
  return body;
}

const NOISE = new Set(['pvt', 'private', 'ltd', 'limited', 'inc', 'llc', 'llp', 'corp', 'corporation', 'technologies', 'technology', 'india', 'the', 'co', 'company', 'gmbh', 'plc']);
export const companyKey = (s) => { const w = words(s); return (w.filter((x) => !NOISE.has(x)).join('') || w.join('')); };

const LEVEL = /^(senior|junior|lead|staff|principal|intern|internship|trainee|manager|head|director|architect|i|ii|iii|iv|\d+)$/;
/** 0..1. Different seniority always scores 0: "Senior X" is not a duplicate of "X". */
export function titleSimilarity(a, b) {
  const A = new Set(words(a)), B = new Set(words(b));
  const level = (s) => [...s].filter((w) => LEVEL.test(w)).sort().join();
  if (!A.size || !B.size || level(A) !== level(B)) return 0;
  const both = [...A].filter((w) => B.has(w)).length;
  return both / (A.size + B.size - both);
}
