// Is a saved job still open? Uses the job board's own answer where there is one, and otherwise only the page's status code.
import { checkUrl, parseBoardUrl } from '../scripts/check-posting.mjs';
import { blockedReason } from './rules.mjs';

const answer = (state, detail) => ({ state, detail, checkedAt: new Date().toISOString() });

/** { state: 'open' | 'closed' | 'unknown', detail, checkedAt }. "closed" only when the site itself says the job is gone. */
export async function checkPosting(url, { timeout = 10_000 } = {}) {
  if (!url) return answer('unknown', 'no link');
  if (parseBoardUrl(url)) {
    try { return (await checkUrl(url)).found ? answer('open', 'listed on the company board') : answer('closed', 'no longer on the company board'); } catch (e) { return answer('unknown', e.message); }
  }
  try {
    let at = url;
    for (let hop = 0; hop < 5; hop++) {
      // Checked at every step, so a redirect can't lead to a site that must stay closed or to this computer.
      if (blockedReason(at)) return answer('unknown', 'this site is never opened');
      const res = await fetch(at, { redirect: 'manual', headers: { 'User-Agent': 'job-hut' }, signal: AbortSignal.timeout(timeout) });
      await res.body?.cancel();
      const next = res.status >= 300 && res.status < 400 && res.headers.get('location');
      if (next) { at = new URL(next, at).href; continue; }
      if (res.status === 404 || res.status === 410) return answer('closed', `the page is gone (HTTP ${res.status})`);
      // A page that loads can still say "position filled", so this is not proof that the job is open.
      return answer('unknown', res.ok ? 'the page still loads' : `HTTP ${res.status}`);
    }
    return answer('unknown', 'too many redirects');
  } catch (e) { return answer('unknown', e.name === 'TimeoutError' ? 'timed out' : 'could not be reached'); }
}
