// How many years of experience a job asks for, read from its own words.
import { level } from './match.mjs';

const N = '(\\d{1,2})(?:\\.\\d)?';
const YEARS = '(?:years?|yrs?)\\b';
const MONTHS = new RegExp(`\\b\\d{1,2}\\s*months?\\s*(?:-|–|—|to)\\s*${N}\\s*${YEARS}`, 'gi');
const RANGE = new RegExp(`\\b${N}\\s*\\+?\\s*(?:years?|yrs?)?\\s*(?:-|–|—|to)\\s*${N}\\s*\\+?\\s*${YEARS}`, 'gi');
const LEAST = new RegExp(`\\b(?:minimum(?:\\s+of)?|min\\.?|at\\s+least|over|more\\s+than)\\s+${N}\\s*\\+?\\s*${YEARS}|\\b${N}\\s*(?:\\+|plus|or\\s+more)\\s*${YEARS}|\\b${N}\\s*${YEARS}\\s+(?:or\\s+more|and\\s+above|minimum)`, 'gi');
const MOST = new RegExp(`\\b(?:up\\s*to|less\\s+than|under|maximum(?:\\s+of)?|max\\.?)\\s+${N}\\s*${YEARS}`, 'gi');
const PLAIN = new RegExp(`\\b${N}\\s*${YEARS}`, 'gi');
const FRESHER = /\b(freshers?\s+(?:can|may|are|welcome|only|with)|no\s+(?:prior\s+|previous\s+|work\s+)?experience\s+(?:is\s+)?(?:required|needed|necessary))\b/i;

/** The number has to be about the applicant's experience: not a company's age, a notice period or a degree. */
function aboutExperience(text, start, end) {
  const before = text.slice(Math.max(0, start - 45), start), after = text.slice(end, end + 70);
  if (/\b(?:our|we|company|founded|for\s+(?:the\s+)?(?:past|last)|past|last|next|over\s+the)[^\w.\n;]*$/i.test(before) || /^\W*(?:ago|old|of\s+age|in\s+business|degree|bachelor|contract|bond|warranty|anniversary)/i.test(after)) return false;
  return /\bexp(?:erience)?\b/i.test(after.split(/[.\n;](?=\s|$)/)[0]) || /\bexp(?:erience)?\b[^.\n;]*$/i.test(before) || /^['’]?\s*(?:of|in|working|building|developing|writing|as|with|hands)\b/i.test(after);
}
const quote = (text, start, end) => text.slice(Math.max(0, start - 30), end + 50).replace(/\s+/g, ' ').trim();

/**
 * { min, max, method: 'stated' | 'title' | 'unknown', evidence }.
 * "stated" is in the text; "title" is a guess from words like Junior or Senior, with no numbers made up.
 */
export function experience(title, description = '') {
  const text = String(description);
  // The first number in a post is normally the total asked for. Later ones are about single skills.
  const hits = [];
  const find = (re, make) => { for (const m of text.matchAll(re)) if (aboutExperience(text, m.index, m.index + m[0].length)) hits.push({ at: m.index, end: m.index + m[0].length, ...make(m.slice(1).filter((x) => x !== undefined).map(Number)) }); };
  find(RANGE, ([min, max]) => ({ min, max, rank: 0 }));
  find(MONTHS, ([max]) => ({ min: 0, max, rank: 0 }));
  find(LEAST, ([min]) => ({ min, max: null, rank: 1 }));
  find(MOST, ([max]) => ({ min: 0, max, rank: 1 }));
  find(PLAIN, ([min]) => ({ min, max: null, rank: 2 }));
  const real = hits.filter((h) => h.min <= 30 && (h.max === null || (h.max >= h.min && h.max <= 40)));
  const [first] = real.sort((a, b) => a.at - b.at || a.rank - b.rank);
  if (first) {
    // "2-4 years" also matches "4 years": keep the reading that covers the most text.
    const best = real.filter((h) => h.at < first.end).sort((a, b) => a.rank - b.rank)[0];
    return { min: best.min, max: best.max, method: 'stated', evidence: quote(text, best.at, best.end) };
  }
  const fresher = FRESHER.exec(text);
  if (fresher) return { min: 0, max: null, method: 'stated', evidence: quote(text, fresher.index, fresher.index + fresher[0].length) };
  return { min: null, max: null, method: level(title) ? 'title' : 'unknown', evidence: level(title) ? title : null };
}

/** True when the post asks for clearly more years than the user has, or names no years but has a senior title and the user has under 3. Unknown is never too much. */
export const asksTooMuch = (exp, years) => (exp?.method === 'stated' ? exp.min !== null && exp.min > years + 1 : exp?.method === 'title' && years < 3 && level(exp.evidence) === 'senior');
