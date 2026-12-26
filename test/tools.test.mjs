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
  assert.deepEqual(tools.map((x) => x.name).sort(), ['check_posting', 'correct_resume', 'open_job_thread', 'post_shortlist', 'search_jobs', 'suggest_preferences', 'update_preferences']);
  assert.ok(tools.find((x) => x.name === 'search_jobs').inputSchema.properties.years);
  const post = (...n) => client.callTool({ name: 'post_shortlist', arguments: { jobs: n.map((i) => ({ company: `C${i}`, title: 'Dev', location: 'Pune', remote: false, url: `https://a.com/${i}`, why: 'fits' })) } });
  const refused = await post(1, 2, 3); assert.ok(refused.isError); assert.match(refused.content[0].text, /closed.*C2/); assert.equal(cards.length, 0);
  assert.ok(!(await post(1, 3)).isError); assert.equal(cards[0].jobs.length, 2);
});
