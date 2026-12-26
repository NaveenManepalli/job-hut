import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Store } from '../server/store.mjs';
import { toolsFor } from '../server/tools.mjs';

test('@scout cannot put a closed job on the shortlist, and gets no new powers', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhut-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const cards = [], states = { 'https://a.com/1': 'open', 'https://a.com/2': 'closed', 'https://a.com/3': 'unknown' };
  const facts = { remoteSearched: true, jobs: new Map(Object.keys(states).map((u) => [u, {}])), seen: () => false };
  const { instance } = toolsFor('scout', { store: new Store(dir), slug: null, cards, facts, run: { input: {} }, checkPosting: async (u) => ({ state: states[u] }) });
  const [a, b] = InMemoryTransport.createLinkedPair(); const client = new Client({ name: 'test', version: '1' });
  await Promise.all([instance.connect(a), client.connect(b)]); t.after(() => client.close());
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((x) => x.name).sort(), ['check_posting', 'correct_resume', 'open_job_thread', 'post_shortlist', 'search_jobs', 'search_yc_companies', 'suggest_preferences', 'update_preferences']);
  assert.ok(tools.find((x) => x.name === 'search_jobs').inputSchema.properties.years);
  const post = (...n) => client.callTool({ name: 'post_shortlist', arguments: { jobs: n.map((i) => ({ company: `C${i}`, title: 'Dev', location: 'Pune', remote: false, url: `https://a.com/${i}`, why: 'fits' })) } });
  const refused = await post(1, 2, 3); assert.ok(refused.isError); assert.match(refused.content[0].text, /closed.*C2/); assert.equal(cards.length, 0);
  assert.ok(!(await post(1, 3)).isError); assert.equal(cards[0].jobs.length, 2);
});

test('a published company address reaches the people list, and nobody can add one by hand', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhut-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new Store(dir); t.mock.method(store, 'thread', () => ({ company: 'Petcube Inc', title: 'Dev' }));
  let web = ''; const cards = [];
  const facts = { emails: new Map(), saw: (v) => { web += `\n${v}`; }, seen: (u) => web.includes(u) };
  const { instance } = toolsFor('research', { store, slug: 'petcube-dev', cards, facts, run: { input: {} } });
  const [a, b] = InMemoryTransport.createLinkedPair(); const client = new Client({ name: 'test', version: '1' });
  await Promise.all([instance.connect(a), client.connect(b)]); t.after(() => client.close());
  const save = (email, evidence) => client.callTool({ name: 'save_people', arguments: { people: [{ name: 'Hiring team', role: 'Contact', linkedin: null, email, confirmed: true, evidence, note: 'x' }] } });
  assert.ok((await save('careers@petcube.com', 'https://petcube.com/careers/')).isError, 'not before the tool gave it');
  const got = JSON.parse((await client.callTool({ name: 'company_contact', arguments: {} })).content[0].text);
  assert.equal(got.email, 'careers@petcube.com'); assert.equal(got.kind, 'for applicants');
  assert.ok((await save('ceo@petcube.com', got.evidence)).isError);
  assert.ok(!(await save(got.email, got.evidence)).isError);
  assert.equal(cards[0].status, 'waiting'); assert.equal(cards[0].people[0].emailStatus, 'published'); assert.equal(cards[0].people[0].note, 'Published by the company');
});
