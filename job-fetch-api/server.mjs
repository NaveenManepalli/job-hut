// The web API. Read only: it hands out public job posts and keeps nothing about who asks.
import http from 'node:http';

const number = (v, name, min, max, fallback) => {
  if (v === null || v === '') return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw Object.assign(new Error(`${name} must be a whole number from ${min} to ${max}`), { status: 400 });
  return n;
};
const HELP = {
  name: 'job-fetch-api',
  use: {
    '/jobs': 'q, location, remote=true, company, days, limit (up to 100), page',
    '/jobs/{id}': 'one job with its full description',
    '/companies': 'the companies covered, and when each was last read',
  },
  example: '/jobs?q=backend+engineer&location=Bengaluru',
};

export function createServer(jobs) {
  return http.createServer(async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff' });
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify(body));
    };
    try {
      if (!['GET', 'HEAD'].includes(req.method)) return send(405, { error: 'Only GET is supported' });
      const u = new URL(req.url, 'http://localhost');
      const text = (k) => (u.searchParams.get(k) || '').trim().slice(0, 200);
      if (u.pathname === '/') return send(200, HELP);
      if (u.pathname === '/companies') return send(200, { companies: jobs.status() });
      if (u.pathname === '/jobs') {
        return send(200, await jobs.search({
          query: text('q'), location: text('location'), company: text('company'), remote: text('remote') === 'true',
          days: number(u.searchParams.get('days'), 'days', 1, 365), limit: number(u.searchParams.get('limit'), 'limit', 1, 100, 20), page: number(u.searchParams.get('page'), 'page', 1, 10_000, 1),
        }));
      }
      if (u.pathname.startsWith('/jobs/')) {
        const job = await jobs.get(decodeURIComponent(u.pathname.slice(6)));
        return job ? send(200, job) : send(404, { error: 'No open job has that id' });
      }
      send(404, { error: 'Not found. Open / to see what is available' });
    } catch (e) {
      const status = e.status || (e instanceof URIError || e.code === 'ERR_INVALID_URL' ? 400 : 500);
      if (status === 500) console.error(e);
      send(status, { error: status === 500 ? 'Something went wrong. Try again later' : e.message });
    }
  });
}
