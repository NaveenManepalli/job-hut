import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { asksTooMuch, companyFromUrl, createJobFetch, experience } from '../lib/index.mjs';
import { inIndia, level, matchesLocation, openToIndia, relevance } from '../lib/match.mjs';
import { createServer } from '../server.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jobfetch-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
let n = 0; const fresh = () => path.join(root, String(++n));
const companies = [{ name: 'Acme', board: 'greenhouse', slug: 'acme' }, { name: 'Bolt', board: 'lever', slug: 'bolt' }, { name: 'Cove', board: 'ashby', slug: 'cove' }];
const gh = (id, title, name) => ({ id, title, location: { name }, absolute_url: `https://boards.greenhouse.io/acme/jobs/${id}`, first_published: '2026-01-05T00:00:00Z' });
const web = () => ({
  calls: [], down: new Set(), acme: [gh(1, 'Software Engineer II', 'Bangalore, India'), gh(2, 'Backend Engineer', 'Austin, USA'), gh(3, 'Sales Engineer', 'Bengaluru')],
  install(t) {
    t.mock.method(globalThis, 'fetch', async (url) => {
      this.calls.push(url);
      const host = new URL(url).hostname;
      if (this.down.has(host)) return new Response('{}', { status: 500 });
      if (host.startsWith('boards-api')) return Response.json(/jobs\/\d+$/.test(url) ? { content: '&lt;p&gt;Java &amp;amp; Spring&lt;/p&gt;' } : { jobs: this.acme });
      if (host.includes('lever')) return Response.json([{ id: 'x', text: 'Senior Backend Developer', categories: { location: 'Pune', allLocations: ['Pune', 'Bengaluru'] }, country: 'IN', workplaceType: 'hybrid', createdAt: 1767225600000, hostedUrl: 'https://jobs.lever.co/bolt/x', descriptionPlain: 'Java' }]);
      return Response.json({ jobs: [
        { id: 'r', title: 'Backend Engineer', location: 'Remote', isRemote: true, publishedAt: '2026-01-02', jobUrl: 'https://jobs.ashbyhq.com/cove/r', descriptionPlain: 'Go' },
        { id: 'h', title: 'Hidden Backend Engineer', location: 'India', isListed: false, jobUrl: 'https://jobs.ashbyhq.com/cove/h' },
        { id: 'u', title: 'Backend Engineer', location: 'United States', isRemote: true, jobUrl: 'https://jobs.ashbyhq.com/cove/u' }] });
    });
    return this;
  },
});

test('three job tools become one list, with only jobs open to India', async (t) => {
  web().install(t);
  const jobs = createJobFetch({ dir: fresh(), companies });
  assert.equal((await jobs.refresh()).read, 3);
  const r = await jobs.search({ query: 'backend developer' });
  assert.deepEqual(r.jobs.map((j) => j.id).sort(), ['ashby-cove-r', 'greenhouse-acme-1', 'lever-bolt-x']);
  assert.equal(r.jobs.at(-1).id, 'greenhouse-acme-1', 'a general title comes after exact ones');
  assert.deepEqual((await jobs.search({ query: 'backend engineer', remote: true })).jobs.map((j) => j.id), ['ashby-cove-r']);
  assert.deepEqual((await jobs.search({ location: 'Bangalore' })).total, 3);
  assert.equal((await jobs.get('greenhouse-acme-1')).description, 'Java & Spring');
  assert.equal(await jobs.get('greenhouse-acme-2'), null);
});
test('saved jobs are reused, survive a failing board, and closed ones go away', async (t) => {
  const w = web().install(t);
  const jobs = createJobFetch({ dir: fresh(), companies });
  await jobs.refresh(); await jobs.refresh();
  assert.equal(w.calls.length, 3);
  const file = (await jobs.get('greenhouse-acme-1')) && 'greenhouse-acme-1.json';
  w.down.add('api.lever.co'); w.acme = [];
  await new Promise((r) => setTimeout(r, 5));
  const report = await jobs.refresh({ maxAge: 0 });
  assert.deepEqual(report.failed, ['Bolt: HTTP 500']);
  assert.deepEqual((await jobs.search({})).jobs.map((j) => j.id).sort(), ['ashby-cove-r', 'lever-bolt-x']);
  assert.ok(jobs.status().find((c) => c.slug === 'bolt').error);
  assert.ok(!fs.readdirSync(path.join(root, String(n), 'descriptions')).includes(file));
});
test('two refreshes at once download each board once', async (t) => {
  const w = web().install(t); const dir = fresh();
  await Promise.all([createJobFetch({ dir, companies }).refresh(), createJobFetch({ dir, companies }).refresh()]);
  assert.equal(w.calls.length, 3);
});
test('places, levels and titles', () => {
  const at = (locations, more) => ({ title: '', locations: [].concat(locations), remote: false, ...more });
  assert.ok(inIndia(at('IN - Bangalore'))); assert.ok(!inIndia(at('Indianapolis, Indiana')));
  assert.ok(openToIndia(at('Remote - APAC', { remote: true }))); assert.ok(!openToIndia(at('Remote - US', { remote: true })));
  assert.ok(matchesLocation(at('Gurgaon'), 'Gurugram, Haryana')); assert.ok(!matchesLocation(at('Pune'), 'Mumbai'));
  assert.equal(level('SDE-1'), 'entry'); assert.equal(level('Sr. SDE'), 'senior'); assert.equal(level('Data Analyst'), null);
  const score = (title, q, d) => relevance({ title }, q, d);
  assert.equal(score('Sales Engineer', 'backend engineer'), 0);
  assert.equal(score('Product Manager', 'software engineer'), 0);
  assert.equal(score('Cloud Native Engineer', 'react native developer'), 0);
  assert.ok(score('SDE2', 'software engineer') > 0);
  assert.ok(score('Software Engineer', 'java developer', 'Java') > score('Software Engineer', 'java developer', 'Go'));
  assert.ok(score('SDE I', 'junior backend engineer') > score('Senior Backend Engineer', 'junior backend engineer'));
  assert.ok(score('Junior Backend Engineer', 'junior backend engineer') > score('Staff Backend Engineer', 'junior backend engineer'));
});
test('titles that only sound junior or senior', () => {
  const is = { 'Software Engineer, New Products': null, 'New Grad Software Engineer': 'entry', 'Lead Generation Specialist': null, 'Lead Engineer': 'senior', 'Tech Lead': 'senior', 'Associate Product Manager': 'entry', 'Associate Director': 'senior', 'SDE Intern': 'intern', 'Junior Architect': 'entry' };
  for (const [title, want] of Object.entries(is)) assert.equal(level(title), want, title);
  const score = (title, q) => relevance({ title }, q);
  assert.ok(score('Node Developer', 'Node.js developer') > 10); assert.ok(score('SDET II', 'QA engineer') > 10); assert.ok(score('ML Engineer', 'machine learning engineer') > 10);
});
test('years of experience come from the words of the post, or are unknown', () => {
  const read = (text, title = 'Engineer') => { const { min, max, method } = experience(title, text); return [min, max, method]; };
  assert.deepEqual(read('We need 2-4 years of experience in Java and 1+ years with AWS'), [2, 4, 'stated']);
  assert.deepEqual(read('Minimum 3 years of hands-on experience'), [3, null, 'stated']);
  assert.deepEqual(read('5+ years building web apps'), [5, null, 'stated']);
  assert.deepEqual(read('Experience: 0 months – 5 years'), [0, 5, 'stated']);
  assert.deepEqual(read('We are a 10 year old company. 2+ years of experience'), [2, null, 'stated']);
  assert.deepEqual(read('Freshers can apply'), [0, null, 'stated']);
  assert.deepEqual(read('For the past 12 years we have built software. You must be 18 years of age.'), [null, null, 'unknown']);
  assert.deepEqual(read('', 'Senior Engineer'), [null, null, 'title']);
  assert.match(experience('x', 'You have 2 to 3 yrs experience.').evidence, /2 to 3 yrs/);
  assert.ok(asksTooMuch({ method: 'stated', min: 5 }, 1)); assert.ok(!asksTooMuch({ method: 'stated', min: 2 }, 1)); assert.ok(!asksTooMuch({ method: 'unknown', min: null }, 0));
  assert.ok(asksTooMuch(experience('Staff Engineer'), 1)); assert.ok(!asksTooMuch(experience('Senior Engineer'), 4)); assert.ok(!asksTooMuch(experience('Junior Engineer'), 0));
});
test('careers links give the board name, other sites do not', () => {
  assert.deepEqual(companyFromUrl('https://job-boards.greenhouse.io/acme/jobs/1'), { board: 'greenhouse', slug: 'acme' });
  assert.equal(companyFromUrl('https://evil.com/jobs.lever.co/acme'), null);
});
test('the web API answers, checks its input and is read only', async (t) => {
  const real = globalThis.fetch;
  const jobs = createJobFetch({ dir: fresh(), companies });
  const mocked = web().install(t); await jobs.refresh(); t.mock.restoreAll();
  assert.equal(mocked.calls.length, 3);
  const server = createServer(jobs); await new Promise((r) => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  const ask = async (p, o) => { const r = await real(`http://127.0.0.1:${server.address().port}${p}`, o); return { status: r.status, cors: r.headers.get('access-control-allow-origin'), body: await r.json() }; };
  const r = await ask('/jobs?q=backend+engineer&location=Pune');
  assert.equal(r.status, 200); assert.equal(r.cors, '*'); assert.equal(r.body.total, 1); assert.equal(r.body.jobs[0].company, 'Bolt');
  assert.equal((await ask('/jobs/lever-bolt-x')).body.description, 'Java');
  assert.equal((await ask('/companies')).body.companies.length, 3);
  assert.equal((await ask('/jobs?limit=5000')).status, 400);
  assert.equal((await ask('/jobs/%E0%A4%A')).status, 400);
  assert.equal((await ask('/jobs/nothing')).status, 404);
  assert.equal((await ask('/jobs', { method: 'POST' })).status, 405);
});
