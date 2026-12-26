// Which jobs fit a search. Works on saved jobs, so it never uses the internet.
import { words } from './text.mjs';

const CITIES = [
  ['bengaluru', 'bangalore'], ['gurugram', 'gurgaon'], ['mumbai', 'bombay'], ['chennai', 'madras'], ['delhi', 'new delhi'], ['kolkata', 'calcutta'], ['kochi', 'cochin'],
  ['mysuru', 'mysore'], ['mangaluru', 'mangalore'], ['thiruvananthapuram', 'trivandrum'], ['vadodara', 'baroda'], ['visakhapatnam', 'vizag'],
  ...['hyderabad', 'pune', 'noida', 'ahmedabad', 'jaipur', 'indore', 'coimbatore', 'chandigarh', 'mohali', 'nagpur', 'thane', 'faridabad', 'bhubaneswar', 'lucknow', 'surat', 'bhopal', 'madurai', 'vijayawada'].map((c) => [c]),
];
const INDIA = new RegExp(`\\b(india|${CITIES.flat().join('|')})\\b`, 'i');
const EVERYWHERE = /\b(worldwide|anywhere|global|apac|asia)\b/i;

export const inIndia = (job) => job.locations.some((l) => INDIA.test(l)) || /^(in|ind|india)$/i.test(job.country || '');
/** "Remote" with no country named. The post itself has to say who can apply. */
const bareRemote = (job) => job.remote && !job.country && job.locations.every((l) => !l.replace(/\b(remote|fully|hybrid|first|work from home)\b|[^a-z]/gi, ''));
export const openToIndia = (job) => inIndia(job) || (job.remote && job.locations.some((l) => EVERYWHERE.test(l))) || bareRemote(job);

export function matchesLocation(job, location) {
  const want = String(location).split(',')[0].trim().toLowerCase();
  if (!want) return true;
  if (want === 'india') return openToIndia(job);
  const names = CITIES.find((c) => c.includes(want)) || [want];
  const where = job.locations.join(' ; ').toLowerCase();
  return names.some((n) => where.includes(n));
}

/** intern, entry, senior or null, going by the title only. */
export function level(title) {
  const text = words(title).join(' ');
  const has = (re) => re.test(` ${text} `);
  if (has(/ (intern|internship|trainee|apprentice) /)) return 'intern';
  if (has(/ (junior|fresher|associate) (\S+ ){0,2}(manager|architect) /)) return 'entry';
  // "Lead Generation" is a kind of work, not a rank.
  if (has(/ (senior|staff|principal|architect|director|head|manager|vp|iii|iv|3|4) | lead (?!generation|gen |qualification)/)) return 'senior';
  // "New" is a rank only in "new grad": "Software Engineer, New Products" is not a junior job.
  return has(/ (junior|graduate|fresher|freshers|entry|associate|i|1) | new (grad|grads|college|joiner) | early career /) ? 'entry' : null;
}

const KINDS = new Set(['engineer', 'analyst', 'designer', 'manager', 'scientist', 'architect', 'tester', 'consultant', 'administrator', 'writer', 'recruiter', 'accountant']);
const PLAIN = new Set([...KINDS, 'software', 'senior', 'junior', 'fresher', 'entry', 'level', 'staff', 'principal', 'lead', 'intern', 'associate', 'and', 'or', 'in', 'of', 'the', 'a', 'job', 'jobs', 'role', 'india', 'remote', 'i', 'ii', 'iii']);

/** 0 when the job does not fit the query. Higher is better. */
export function relevance(job, query, description = job.description || '') {
  const q = [...new Set(words(query))];
  if (!q.length) return 1;
  const title = new Set(words(job.title));
  const kinds = q.filter((w) => KINDS.has(w));
  if (kinds.length && !kinds.some((k) => title.has(k))) return 0;
  const special = q.filter((w) => !PLAIN.has(w));
  let score;
  if (special.length) {
    const inTitle = special.filter((w) => title.has(w)).length;
    // "Software Engineer II" may well be a backend Java job, so it stays in, lower down.
    const general = title.has('software') && title.has('engineer') && (!kinds.length || kinds.includes('engineer'));
    if (!inTitle && !general) return 0;
    const about = new Set(words(description));
    score = 2 + 10 * (inTitle / special.length) + 4 * (special.filter((w) => about.has(w)).length / special.length);
  } else {
    if (!q.filter((w) => w === 'software' || KINDS.has(w)).every((w) => title.has(w))) return 0;
    score = 5;
  }
  const want = level(query), is = level(job.title);
  if (want && is) score += want === is ? 6 : -6;
  return Math.max(score, 0.1);
}
