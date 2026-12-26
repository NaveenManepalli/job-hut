import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../server/store.mjs';
import { Room } from '../server/room.mjs';
import { createApp } from '../server/index.mjs';
import { blockedReason, fitScore, hasWord, inventedNumbers, parseCommand, reviewProblem } from '../server/rules.mjs';

const until = async (fn) => { for (let i = 0; i < 400; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 10)); } assert.fail(`timed out: ${fn}`); };
const PEOPLE = [{ name: 'Asha R', role: 'Engineer', linkedin: 'https://www.linkedin.com/in/asha', email: 'asha@acme.com', emailStatus: 'checked' }, { name: 'Vik S', role: 'Lead', linkedin: null, email: null, emailStatus: 'none' }];

function setup(t, agent) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhut-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const store = new Store(dir);
  const calls = [];
  const room = new Room(store, { runAgent: async (o) => {
    calls.push(o.agent);
    if (agent) { const r = await agent(o); if (r) return r; }
    const { slug, run } = o;
    const out = (cards = [], facts = {}) => ({ text: `${o.agent} done`, cards, facts });
    if (o.agent === 'scout' && run.input.pick) return out([], { opened: { slug: 'acme-dev', company: 'Acme', title: 'Dev', url: run.input.pick.url, location: 'Pune', summary: '- s' } });
    if (o.agent === 'scout') return out([{ type: 'shortlist', jobs: [{ number: 1, company: 'Acme', title: 'Dev', url: 'https://acme.com/1' }] }]);
    if (o.agent === 'research') return out([{ type: 'people', people: PEOPLE, status: 'waiting' }]);
    if (o.agent === 'resume') return out([{ type: 'resume', changes: ['x'], gaps: [], status: 'waiting' }]);
    if (o.agent === 'email' || o.agent === 'linkedin') {
      const id = run.input.followUps ? run.input.followUps[0].id : String((await room.tracker('add', '--job', slug, '--person', 'Asha R', '--channel', o.agent)).data);
      return out([{ type: o.agent, number: 1, entryId: id, person: 'Asha R', ...(run.input.followUps && { followUp: true, done: false }) }]);
    }
    return out();
  } });
  store.state.resume = { text: 'r', fileName: 'r.pdf', pages: 1 };
  return { store, room, calls, last: (c) => store.messages(c).at(-1) };
}

test('the whole pipeline stops at every approval', async (t) => {
  const { store, room, calls, last } = setup(t);
  const idle = () => !store.state.runs.length;
  room.message('main', 'Hey @scout find me jobs'); await until(idle);
  assert.deepEqual(calls, ['scout']);
  room.message('main', 'Hey @scout go 9'); assert.match(last('main').text, /1 to 1/);
  room.message('main', 'Hey @scout go 1'); await until(() => store.thread('acme-dev')?.stage === 'people' && idle());
  assert.deepEqual(calls, ['scout', 'scout', 'research']);

  room.message('acme-dev', '@resume start'); assert.match(last('acme-dev').text, /Approve the people list first/);
  room.message('acme-dev', '@email write to them'); assert.match(last('acme-dev').text, /Approve the people list first/);
  room.approve('acme-dev', { remove: [1] }); await until(() => store.thread('acme-dev').stage === 'resume_review' && idle());
  assert.deepEqual(store.people('acme-dev').map((p) => p.name), ['Asha R']);
  assert.throws(() => room.approve('acme-dev', { messageId: 'old' }), /nothing waiting/);
  assert.ok(!calls.includes('email'));

  room.message('acme-dev', 'approved'); await until(() => store.thread('acme-dev').stage === 'sending' && idle());
  assert.deepEqual(calls.slice(-2).sort(), ['email', 'linkedin']);
  await room.message('acme-dev', '@email sent 1');
  await room.message('acme-dev', '@linkedin sent 1');
  assert.deepEqual(store.snapshot().tracker.entries.map((e) => e.status), ['sent', 'sent']);
  await room.message('acme-dev', 'sent 1'); assert.match(last('acme-dev').text, /no unsent emails/);

  await room.message('main', '@email follow-ups'); assert.equal(last('main').text, 'No follow-ups due today.');
  await room.message('main', '@email follow up with Acme'); assert.match(last('main').text, /today\. Follow up already/);
  await room.message('main', 'yes'); assert.match(last('main').text, /Follow-ups are ready in 1 thread: Acme/);
  await room.message('acme-dev', 'sent');
  assert.equal(store.snapshot().tracker.entries.find((e) => e.channel === 'email').followUps, 1);
});

test('no email address means no email run', async (t) => {
  const { store, room, calls, last } = setup(t);
  const idle = () => !store.state.runs.length;
  const open = (slug, people) => {
    store.setThread(slug, { slug, company: 'Acme', title: 'Dev', url: 'https://a.com', stage: 'resume_review' });
    store.writeJob(slug, 'people.json', people);
    store.post({ channel: slug, from: 'resume', card: { type: 'resume', changes: [], gaps: [], status: 'waiting' } });
    calls.length = 0; room.approve(slug);
  };
  open('only-linkedin', [{ ...PEOPLE[0], email: null }, PEOPLE[1]]); await until(() => store.thread('only-linkedin').stage === 'sending' && idle());
  assert.deepEqual(calls, ['linkedin']);
  assert.ok(store.messages('only-linkedin').some((m) => /No email addresses were found.*Skipped.*Vik S/.test(m.text)));
  room.message('only-linkedin', '@email write to them'); assert.match(last('only-linkedin').text, /@email was not started/);
  room.message('only-linkedin', 'make the note warmer'); await until(idle);
  assert.deepEqual(calls, ['linkedin', 'linkedin']);
  await room.message('only-linkedin', 'sent 1'); assert.equal(store.snapshot().tracker.entries[0].status, 'sent');
  room.message('only-linkedin', '@email the address of Asha R is asha@acme.com'); await until(idle);
  assert.equal(calls.at(-1), 'email');

  open('nobody', [PEOPLE[1]]); assert.equal(store.thread('nobody').stage, 'sending');
  assert.deepEqual(calls, []); assert.match(last('nobody').text, /No email or LinkedIn link was found for Vik S/);
});

test('a pasted job goes straight to resume and email, without approvals', async (t) => {
  const POST = `React developer at Beta. ${'Build web apps. '.repeat(25)}Send your CV to jobs@beta.com`;
  let contact = [{ name: 'Hiring team', role: 'Contact', email: 'jobs@beta.com', linkedin: null, emailStatus: 'posted' }], n = 0;
  const { store, room, calls, last } = setup(t, async ({ agent, slug, run, store: s }) => {
    if (agent === 'scout' && run.input.quick) {
      const id = `beta-${++n}`; s.writeJob(id, 'people.json', contact);
      return { text: 'ok', cards: [], facts: { opened: { slug: id, company: 'Beta', title: 'React', url: null, location: '', quick: true, summary: '- s' } } };
    }
    if (agent === 'email') return { text: 'ok', facts: {}, cards: [{ type: 'email', number: 1, person: 'Hiring team', emailStatus: 'posted', entryId: String((await room.tracker('add', '--job', slug, '--person', 'Hiring team', '--channel', 'email', '--to', 'jobs@beta.com')).data) }] };
  });
  const idle = () => !store.state.runs.length;
  room.message('main', POST); await until(() => store.thread('beta-1')?.stage === 'sending' && idle());
  assert.deepEqual(calls, ['scout', 'resume', 'email']);
  assert.equal(store.lastCard('beta-1', 'resume').card.status, 'ready');
  room.message('beta-1', 'approved'); assert.match(last('beta-1').text, /nothing to approve/);
  room.message('beta-1', '@resume shorter please'); await until(idle);
  assert.equal(store.thread('beta-1').stage, 'sending'); assert.equal(calls.filter((c) => c === 'email').length, 1);
  await room.message('beta-1', 'sent 1'); assert.equal(store.snapshot().tracker.jobs['beta-1'].status, 'applied');

  contact = []; calls.length = 0;
  room.quick(POST); await until(() => store.thread('beta-2')?.stage === 'sending' && idle());
  assert.deepEqual(calls, ['scout', 'resume']); assert.match(last('beta-2').text, /no email address/);
  assert.throws(() => room.quick('https://www.linkedin.com/jobs/view/1'), /can't be opened/);
  assert.throws(() => room.quick('react dev'), /too short/);
  calls.length = 0; room.message('main', `@scout ${POST}`); await until(idle); assert.equal(store.thread('beta-3'), undefined);
});
test('a review cannot invent a match, and code does the scoring', () => {
  const r = (requirement, now, after, evidence = '', must = true) => ({ requirement, now, after, evidence, must });
  const resume = 'Built APIs in Node.js and\nReact at Demo Labs';
  const good = [r('Node', 'clear', 'clear', 'Node.js'), r('React', 'weak', 'clear', 'and React at'), r('AWS', 'missing', 'missing', '', false)];
  assert.equal(reviewProblem(good, 'now', resume), null);
  assert.deepEqual([fitScore(good, 'now'), fitScore(good, 'after')], [60, 80]);
  assert.match(reviewProblem([r('AWS', 'missing', 'clear')], 'after', resume), /must be missing/);
  assert.match(reviewProblem([r('AWS', 'clear', 'clear', 'AWS Lambda')], 'now', resume), /word for word/);
  assert.match(reviewProblem([{ ...r('Node', 'clear', 'clear', 'Node.js'), proof: 'Node expert' }], 'after', resume), /tailored resume/);
});

test('exact job words are found the way a scanner does', () => {
  const text = 'Full-stack work: REST API, PostgreSQL and Node.js. Mobile applications.';
  for (const w of ['fullstack', 'Full Stack', 'REST APIs', 'Node.js', 'mobile application']) assert.ok(hasWord(text, w), w);
  for (const w of ['SQL', 'NoSQL', 'AWS', 'Java', 'Node']) assert.ok(!hasWord(text, w), w);
});

test('prep before approval does not unlock the outreach agents', async (t) => {
  const { store, room, last } = setup(t);
  store.setThread('acme-dev', { slug: 'acme-dev', company: 'Acme', title: 'Dev', url: 'https://a.com', stage: 'people' });
  await room.jobStatus('acme-dev', 'interviewing');
  room.message('acme-dev', '@prep they replied'); await until(() => !store.state.runs.length);
  room.message('acme-dev', '@email write'); assert.match(last('acme-dev').text, /Approve the people list first/);
});

test('a failure is shown with a retry, and lost work is found after a restart', async (t) => {
  let broken = true;
  const { store, room, last } = setup(t, () => { if (broken) throw new Error('no network'); });
  room.message('main', 'find jobs'); await until(() => !store.state.runs.length);
  assert.match(last('main').text, /no network/);
  broken = false; room.retry(last('main').id); await until(() => !store.state.runs.length);
  assert.equal(last('main').card.type, 'shortlist');
  store.state.runs = [{ id: 'x', agent: 'scout', channel: 'main', status: 'working', input: { task: 'x' } }]; store.save();
  const again = new Store(store.dir); new Room(again);
  assert.match(again.messages('main').at(-1).text, /app was closed/); assert.equal(again.state.runs.length, 0);
});

test('pages that must stay closed', () => {
  for (const u of ['https://in.linkedin.com/in/x', 'https://www.naukri.com/j', 'https://linkedin.com./x', 'http://127.0.0.1/', 'http://[::1]/', 'http://localhost:4310', 'http://2130706433/', 'file:///c:/x', 'https://www.glassdoor.co.in/a']) assert.ok(blockedReason(u), u);
  for (const u of ['https://boards.greenhouse.io/a', 'https://notlinkedin.com/x']) assert.equal(blockedReason(u), null, u);
});
test('numbers the resume does not have are caught', () => {
  const resume = 'Cut latency by 40% for 1,200 users. +91 98765 43210. 2021 - 2023.';
  assert.deepEqual(inventedNumbers('<style>a{top:77px}</style><p>40% of 1200 users, +919876543210, 2021–2023, don&#39;t</p>', resume), []);
  assert.deepEqual(inventedNumbers('<p>Cut latency by 60% for 1,200 users</p>', resume), ['60']);
});
test('typed commands', () => {
  const type = (s) => parseCommand(s).type;
  assert.deepEqual(parseCommand('Hey @scout go 1, 3 and 4'), { type: 'go', mention: 'scout', numbers: [1, 3, 4] });
  for (const s of ['approved', '@research approved', 'Approve the list', 'looks good!']) assert.equal(type(s), 'approve', s);
  for (const s of ['approved except Asha', 'not approved', 'go for it', 'looks good but shorten it']) assert.equal(type(s), 'talk', s);
  assert.equal(type('Hey @email follow-ups'), 'follow-ups'); assert.equal(parseCommand('follow up with Google').company, 'Google');
  assert.equal(type('sent 1, 2'), 'sent'); assert.equal(type('sent it to the wrong person'), 'talk');
});
test('the web server only talks to this page', async (t) => {
  const { store, room } = setup(t);
  const server = createApp(store, room).listen(0, '127.0.0.1'); t.after(() => server.close());
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (url, body, headers) => fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  assert.equal((await fetch(`${base}/api/state`)).status, 200);
  assert.equal((await post('/api/messages', { text: 'hi' }, { origin: 'https://evil.com' })).status, 403);
  assert.equal((await fetch(`${base}/api/jobs/..%2f..%2fx/resume.pdf`)).status, 404);
  assert.equal((await post('/api/preferences', { portfolio: 'asha.dev/' })).status, 200);
  assert.equal(store.state.preferences.portfolio, 'https://asha.dev/');
  for (const bad of ['javascript:alert(1)', 'my site', `https://a.com/${'x'.repeat(90)}`]) assert.equal((await post('/api/preferences', { portfolio: bad })).status, 400, bad);
  const r = await fetch(`${base}/api/resume`, { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: 'hello' });
  assert.match((await r.json()).error, /not a PDF/);
});
