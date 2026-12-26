import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { htmlToText, titleSimilarity } from '../scripts/lib.mjs';
import { ageDays, cleanUrl, fromJSearch, fromSerp, mergeJobs, search, serpLocation } from '../scripts/search-jobs.mjs';
import { parseBoardUrl } from '../scripts/check-posting.mjs';
import { dueEntries } from '../scripts/tracker.mjs';
import { gmailLink } from '../scripts/links.mjs';
import { script } from '../server/scripts.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhut-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('merge keeps the fuller version and says both APIs found it', () => {
  const a = fromJSearch({ job_title: 'Front-end Developer', employer_name: 'Acme Technologies Pvt Ltd', job_apply_link: 'https://a.com/1', job_description: 'x'.repeat(3000), job_location: 'Pune' });
  const b = fromSerp({ title: 'Frontend Engineer', company_name: 'Acme', apply_options: [{ link: 'https://b.com/1?utm_source=g&id=2' }], via: 'via Foo', detected_extensions: { salary: '₹10L' } });
  const { jobs, duplicates } = mergeJobs([a, b]);
  assert.equal(jobs.length, 1); assert.equal(duplicates, 1);
  assert.equal(jobs[0].api, 'both'); assert.equal(jobs[0].salary, '₹10L'); assert.equal(jobs[0].url, 'https://a.com/1');
});
test('similar openings on one company board both stay', () => {
  const job = (n, title) => ({ title, company: 'Acme', url: `https://jobs.lever.co/acme/${n}`, api: 'companies', description: '' });
  assert.equal(mergeJobs([job(1, 'Software Engineer, Payments'), job(2, 'Software Engineer, Payments Risk')]).jobs.length, 2);
});
test('different seniority is not a duplicate', () => {
  assert.equal(titleSimilarity('Senior Backend Engineer', 'Backend Engineer'), 0);
  assert.equal(titleSimilarity('SDE 2', 'SDE 3'), 0);
});
test('links are cleaned and unsafe ones dropped', () => {
  assert.equal(cleanUrl('https://x.com/a?utm_source=1&id=2&UTM_medium=3'), 'https://x.com/a?id=2');
  assert.equal(cleanUrl('javascript:alert(1)'), null);
});
test('ages and cities', () => {
  assert.equal(ageDays('3 days ago'), 3); assert.equal(ageDays('2 weeks ago'), 14); assert.equal(ageDays(null), null);
  assert.equal(serpLocation('Bengaluru'), 'Bengaluru, Karnataka, India'); assert.equal(serpLocation('Remote'), 'India');
});
test('search uses every source, pages with cursors, and survives one failing', async (t) => {
  const calls = [];
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
  let serpDown = false;
  t.mock.method(globalThis, 'fetch', async (u, o) => {
    calls.push({ u: new URL(u), o });
    if (u.hostname === 'serpapi.com') return serpDown ? json({}, 429) : json({ jobs_results: [{ title: 'Dev', company_name: 'B', apply_options: [{ link: 'https://b.com' }] }] });
    return json({ data: { jobs: [{ job_title: `Dev ${u.searchParams.get('cursor') || 'one'}`, employer_name: 'A', job_apply_link: `https://a.com/${u.searchParams.get('cursor')}` }], cursor: 'next' } });
  });
  process.env.JSEARCH_RAPIDAPI_KEY = 'k1'; process.env.SERPAPI_KEY = 'k2';
  const own = async () => [{ title: 'Dev', company: 'B', url: 'https://jobs.lever.co/b/1', source: 'B careers (Lever)', api: 'companies', postedAt: '2020-01-01', description: '' }];
  const r = await search({ query: 'dev', location: 'Pune' }, own);
  assert.deepEqual(r.found, { companies: 1, jsearch: 2, serpapi: 1 });
  const b = r.jobs.find((j) => j.company === 'B');
  assert.equal(r.duplicates, 1); assert.equal(b.url, 'https://jobs.lever.co/b/1', 'the company page wins'); assert.equal(b.postedAt, '2020-01-01', 'still on the board, so still open');
  assert.equal(calls.filter((c) => c.u.hostname.startsWith('jsearch')).length, 2);
  assert.equal(calls.find((c) => c.u.hostname.startsWith('jsearch')).o.headers['X-RapidAPI-Key'], 'k1');
  serpDown = true;
  const down = async () => { throw new Error('offline'); };
  assert.equal((await search({ query: 'dev', location: 'Remote' }, down)).jobs.length, 2);
  delete process.env.JSEARCH_RAPIDAPI_KEY; delete process.env.SERPAPI_KEY;
  const before = calls.length;
  assert.equal((await search({ query: 'dev', location: 'Pune' }, own)).jobs.length, 1);
  assert.equal(calls.length, before, 'no key, no paid request');
});
test('board URLs', () => {
  assert.deepEqual(parseBoardUrl('https://job-boards.greenhouse.io/acme/jobs/12?gh=1'), { board: 'greenhouse', slug: 'acme', id: '12' });
  assert.equal(parseBoardUrl('https://jobs.lever.co/acme/ab-1/apply').id, 'ab-1');
  assert.equal(parseBoardUrl('https://evil.com/jobs.lever.co/acme/1'), null);
});
test('gmail link is encoded; html becomes text', () => {
  assert.match(gmailLink({ subject: 'A & B', body: 'x\n=1' }), /&to=&su=A%20%26%20B&body=x%0A%3D1$/);
  assert.equal(htmlToText('<style>p{top:9px}</style><p>A&amp;B</p><ul><li>c</li></ul>'), 'A&B\n\n- c');
});
test('tracker keeps every parallel write and applies the follow-up rules', async () => {
  const run = async (...a) => (await script('tracker', a, { dir })).data;
  const ids = await Promise.all(Array.from({ length: 6 }, (_, i) => run('add', '--job', 'a-b', '--person', `P${i}`, '--channel', i ? 'email' : 'linkedin')));
  assert.equal(new Set(ids).size, 6);
  const id = String(await run('add', '--job', 'a-b', '--person', 'P1', '--channel', 'email'));
  assert.equal((await run('list', '--job', 'a-b')).length, 6);
  assert.equal((await run('mark', '--id', id, '--status', 'sent')).status, 'sent');
  assert.equal((await run('due', '--days', 5)).length, 0);
  assert.equal((await run('due', '--days', 0, '--job', 'a-b')).length, 1);
  await run('followed-up', '--id', id); await run('followed-up', '--id', id);
  await assert.rejects(run('followed-up', '--id', id), /already had 2/);
  assert.equal((await run('due', '--days', 0)).length, 0);
});
test('closed jobs are never due', () => {
  const e = { job: 'j', channel: 'email', status: 'sent', sentAt: '2020-01-01', followUps: 0 };
  assert.equal(dueEntries({ entries: [e], jobs: {} }, { days: 5 }).length, 1);
  for (const status of ['interviewing', 'rejected', 'offer']) assert.equal(dueEntries({ entries: [e], jobs: { j: { status } } }, { days: 5 }).length, 0);
});
test('a resume becomes a one-page PDF', async () => {
  fs.mkdirSync(path.join(dir, 'jobs', 'x'), { recursive: true });
  fs.copyFileSync('scripts/resume-template.html', path.join(dir, 'jobs', 'x', 'resume.html'));
  const { data } = await script('make-pdf', ['jobs/x/resume.html'], { dir });
  assert.equal(data.pages, 1); assert.ok(fs.existsSync(data.pdf));
});
