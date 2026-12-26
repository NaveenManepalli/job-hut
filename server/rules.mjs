// The checks that hold no matter what an agent writes. Pure functions, covered by tests.
import { isIP } from 'node:net';
import { htmlToText } from '../scripts/lib.mjs';

/** Order of a job thread. Each "_review"/"people" stop waits for the user. */
export const STAGES = ['research', 'people', 'resume', 'resume_review', 'outreach', 'sending'];
export const stageIndex = (s) => STAGES.indexOf(s);
/** The earliest stage at which each agent may work in a thread. */
const OPENS_AT = { research: 'research', resume: 'resume', email: 'outreach', linkedin: 'outreach', prep: 'research' };
export const agentAllowed = (agent, stage) => agent in OPENS_AT && stageIndex(stage) >= stageIndex(OPENS_AT[agent]);
export const defaultAgent = (stage, interviewing = false) => (interviewing && stage === 'sending' ? 'prep'
  : { research: 'research', people: 'research', resume: 'resume', resume_review: 'resume', outreach: 'email', sending: 'email' }[stage]);

const NO_OPEN = ['linkedin.com', 'indeed.com', 'naukri.com', 'glassdoor.com', 'glassdoor.co.in', 'ambitionbox.com', 'lnkd.in'];
const under = (host, domain) => host === domain || host.endsWith(`.${domain}`);
/** Why an agent may not open this page, or null when it may. */
export function blockedReason(raw) {
  let u; try { u = new URL(raw); } catch { return 'That is not a valid URL.'; }
  if (!/^https?:$/.test(u.protocol)) return 'Only http and https pages can be opened.';
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  const hit = NO_OPEN.find((d) => under(host, d));
  if (hit) return `${hit} pages must never be opened. Use search result snippets, or ask the user to paste the text.`;
  if (isIP(host.replace(/[[\]]/g, '')) || !host.includes('.') || /\.(local|internal|localhost)$/.test(host)) return 'Only public websites can be opened.';
  return null;
}
export const isNoOpenJobSite = (raw) => { const r = blockedReason(raw); return !!r && r.includes('must never'); };
export const isLinkedInProfile = (raw) => { try { const u = new URL(raw); return u.protocol === 'https:' && under(u.hostname, 'linkedin.com') && /^\/in\/[^/]+/.test(u.pathname); } catch { return false; } };
export const isHttpUrl = (raw) => { try { return /^https?:$/.test(new URL(raw).protocol); } catch { return false; } };

const numbers = (text) => (text.match(/\d[\d,.]*/g) || []).map((n) => n.replace(/,/g, '').replace(/\.+$/, ''));
/** Numbers in a tailored resume that the real resume does not contain. */
export function inventedNumbers(html, resume) {
  const known = new Set(numbers(resume));
  const digits = resume.replace(/\D/g, '');
  return [...new Set(numbers(htmlToText(html)))].filter((n) => !known.has(n) && !(n.replace(/\D/g, '').length >= 5 && digits.includes(n.replace(/\D/g, ''))));
}
/** LinkedIn's limit for a connection note on a free account. */
export const NOTE_LIMIT = 200;
/** How a link is written inside a note: LinkedIn still makes it clickable, and it saves characters. */
export const shortLink = (url) => (url || '').replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');
/** Email addresses written in a text. */
export const emailsIn = (text) => (text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) || []).map((e) => e.toLowerCase());
const letters = (s) => s.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '');
const SHOWN = { missing: 0, weak: 0.5, clear: 1 };
/** Checks one side of a score table (now: the real resume, after: the tailored one) against that resume's text. Returns what is wrong, or null. */
export function reviewProblem(requirements, when, text) {
  const all = letters(text);
  for (const r of requirements) {
    if (when === 'after' && r.now === 'missing' && r.after !== 'missing') return `"${r.requirement}" is not in the user's real resume, so it must be missing. If the tailored resume claims it, take it out`;
    const quote = letters((when === 'now' ? r.evidence : r.proof) || '');
    if (r[when] !== 'missing' && (quote.length < 2 || !all.includes(quote))) return `"${r.requirement}": the evidence must be copied word for word from the ${when === 'now' ? 'Resume document' : 'tailored resume'}`;
  }
  return null;
}
const plain = (s) => ` ${s.toLowerCase().normalize('NFKC').replace(/full[\s-]?stack/g, 'full stack').replace(/[^\p{L}\p{N}+#.]+/gu, ' ').split(' ').map((w) => w.replace(/^\.+|\.+$/g, '')).map((w) => (w.length > 3 && /[^s]s$/.test(w) && !w.endsWith('.js') ? w.slice(0, -1) : w)).filter(Boolean).join(' ')} `;
/** Whether a text contains a job's exact word, the way a resume scanner looks for it. Plurals and hyphens don't matter; SQL is not found in PostgreSQL. */
export const hasWord = (text, word) => plain(text).includes(plain(word));
/** 0-100: how many of the job's exact words a resume contains. */
export const wordScore = (words, when) => Math.round((100 * words.filter((w) => w[when]).length) / words.length);
/** 0-100: how much of what the job asks for a recruiter can see. Must-haves count double. */
export function fitScore(requirements, when) {
  const weight = (r) => (r.must ? 2 : 1);
  return Math.round((100 * requirements.reduce((n, r) => n + weight(r) * SHOWN[r[when]], 0)) / requirements.reduce((n, r) => n + weight(r), 0));
}
export const wordCount = (s) => s.trim().split(/\s+/).filter(Boolean).length;

const APPROVE = /^(?:hey\s+)?(?:@(\w+)[\s,:]+)?(?:yes[,\s]+)?(?:approved?|i approve|lgtm|looks good)(?:\s+(?:it|this|the\s+(?:list|resume)))?\s*[.!]*$/i;
const list = (s) => [...new Set((s.match(/\d+/g) || []).map(Number))];
/** Turns a typed message into a command the room handles itself, or null for "ask the agent". */
export function parseCommand(text) {
  const t = text.trim();
  const mention = /(?:^|\s)@(scout|research|resume|email|linkedin|prep)\b/i.exec(t)?.[1].toLowerCase() || null;
  const bare = t.replace(/^(?:hey\s+)?(?:@\w+[\s,:]*)?/i, '').trim();
  let m;
  if (/^go\s+(?:with\s+)?\d+(?:[\s,&]|and|\d)*[.!]*$/i.test(bare)) return { type: 'go', mention, numbers: list(bare) };
  if (APPROVE.test(t)) return { type: 'approve', mention };
  if (/^sent(?:\s+(?:all|\d+(?:[\s,&]|and|\d)*))?[.!]*$/i.test(bare)) return { type: 'sent', mention, numbers: list(bare), all: /all/i.test(bare) };
  if ((m = /^follow[\s-]?ups?\s+with\s+(.+?)[.!?]*$/i.exec(bare))) return { type: 'follow-up-company', mention, company: m[1] };
  if (/^(?:any\s+)?follow[\s-]?ups?(?:\s+(?:today|due))?[.!?]*$/i.test(bare)) return { type: 'follow-ups', mention };
  if (/^(?:yes|yep|yeah|ok|okay|sure|go ahead|confirm)[.! ]*$/i.test(bare)) return { type: 'yes', mention };
  return { type: 'talk', mention };
}
