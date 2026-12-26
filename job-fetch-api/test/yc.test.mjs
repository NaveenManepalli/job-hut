import test from 'node:test';
import assert from 'node:assert/strict';
import { createJobFetch, searchYc, ycCompanies } from '../lib/index.mjs';
import { createServer } from '../server.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const names = async (o) => (await searchYc({ limit: 100, ...o })).companies.map((c) => c.name);

test('the saved YC list is complete, clean and searched without the internet', async (t) => {
  t.mock.method(globalThis, 'fetch', () => { throw new Error('no internet here'); });
  const { from, companies } = await ycCompanies();
  assert.equal(from, 'built-in list'); assert.ok(companies.length > 100);
  for (const c of companies) if (c.email) assert.ok(c.emailPage, `${c.name}: an address needs the page it came from`);
  assert.ok((await names({ query: 'payment' })).includes('Stripe'));
  assert.ok((await names({ hasEmail: true })).includes('Petcube')); assert.ok(!(await names({ hasEmail: false })).includes('Petcube'));
  assert.deepEqual(await names({ query: 'zzz nothing' }), []);
  assert.ok((await names({ field: 'software', year: 2009 })).includes('Airbnb'));
});
test('a running Job Fetch is used first, and a broken one never stops the search', async () => {
  const item = { name: 'New Co', website: 'javascript:alert(1)', funded_year: 2026, field: 'odd', email: 'jobs@new.co', email_kind: 'jobs', email_page: 'https://new.co/jobs', careers_url: 'https://new.co/jobs' };
  const asked = []; const pages = async (u) => { asked.push(u.search); return Response.json({ items: asked.length === 1 ? Array(100).fill(item) : [item], total: 101 }); };
  const r = await searchYc({ service: 'http://127.0.0.1:1', ask: pages });
  assert.equal(r.from, 'Job Fetch'); assert.equal(r.total, 101); assert.equal(asked.length, 2);
  assert.deepEqual([r.companies[0].website, r.companies[0].field, r.companies[0].fundedYear, r.companies[0].email], [null, null, 2026, 'jobs@new.co']);
  for (const ask of [async () => { throw new Error('down'); }, async () => new Response('x', { status: 500 }), async () => Response.json({ items: [], total: 0 }), async () => Response.json({ hello: 1 })])
    assert.equal((await searchYc({ service: 'http://127.0.0.1:1', ask })).from, 'built-in list');
});
test('the web API serves the YC list and checks its input', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yc-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const server = createServer(createJobFetch({ dir, companies: [] })); await new Promise((r) => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  const ask = async (q) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/yc-companies${q}`); return { status: r.status, body: await r.json() }; };
  const r = await ask('?email=true&limit=5'); assert.equal(r.status, 200); assert.equal(r.body.companies.length, 5); assert.ok(r.body.companies.every((c) => c.email));
  assert.equal((await ask('?field=food')).status, 400); assert.equal((await ask('?year=1')).status, 400);
});
