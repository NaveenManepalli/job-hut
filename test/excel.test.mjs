import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { trackerExcel, trackerRows } from '../server/excel.mjs';
import { script } from '../server/scripts.mjs';
import { createApp } from '../server/index.mjs';
import { Store } from '../server/store.mjs';

const thread = (slug, stage, more) => ({ slug, company: slug, title: 'Dev', location: 'Pune', url: 'https://x.com/a?b=1&c="2"', salary: null, stage, createdAt: '2026-12-01T10:00:00Z', ...more });
const entry = (id, job, more) => ({ id, job, person: 'Asha', channel: 'email', to: 'a@x.com', status: 'sent', sentAt: '2026-12-10T10:00:00Z', followUps: 0, ...more });
const team = [{ name: 'Asha', role: 'Lead', email: 'a@x.com', linkedin: null, emailStatus: 'checked' }, { name: 'Vik', role: 'Dev', email: null, linkedin: 'https://www.linkedin.com/in/vik', emailStatus: 'none' }];

test('each job shows its apply status, response and follow-up date', () => {
  const { jobs, contacts } = trackerRows({
    threads: { new: thread('new', 'people'), mailed: thread('mailed', 'sending'), answered: thread('answered', 'sending'), lost: thread('lost', 'sending') },
    tracker: {
      entries: [entry('1', 'mailed'), entry('2', 'answered', { status: 'replied', repliedAt: '2026-12-12T10:00:00Z' }), entry('3', 'lost'), entry('4', 'mailed', { person: 'Old Contact', to: 'o@x.com', status: 'drafted', sentAt: null })],
      jobs: { answered: { status: 'applied', appliedAt: '2026-12-09T10:00:00Z' }, lost: { status: 'rejected', updatedAt: '2026-12-15T10:00:00Z', appliedAt: '2026-12-08T10:00:00Z' } },
    },
    people: () => structuredClone(team),
  });
  const by = Object.fromEntries(jobs.map((j) => [j.company, j]));
  assert.deepEqual([by.new.applied, by.new.response, by.new.next], ['Not applied yet', '', 'Approve the people list']);
  assert.deepEqual([by.mailed.response, by.mailed.sent, by.mailed.followUp], ['No response yet', 1, '2026-12-15T10:00:00.000Z']);
  assert.deepEqual([by.answered.applied, by.answered.response, by.answered.respondedAt, by.answered.followUp], ['Applied', 'Replied', '2026-12-12T10:00:00Z', null]);
  assert.deepEqual([by.lost.response, by.lost.appliedAt, by.lost.followUp], ['Rejected', '2026-12-08T10:00:00Z', null]);
  assert.equal(contacts.find((c) => c.company === 'new').emailState, 'List not approved yet');
  assert.equal(contacts.find((c) => c.name === 'Old Contact').email, 'o@x.com');
});

test('the applied date survives later status changes, and replies get a date', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhut-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const run = async (...a) => (await script('tracker', a, { dir })).data;
  const first = await run('job-status', '--job', 'a', '--set', 'applied');
  const later = await run('job-status', '--job', 'a', '--set', 'interviewing');
  assert.ok(first.appliedAt); assert.equal(later.appliedAt, first.appliedAt); assert.equal(later.status, 'interviewing');
  const id = String(await run('add', '--job', 'a', '--person', 'Asha', '--channel', 'email'));
  await run('mark', '--id', id, '--status', 'sent');
  assert.ok((await run('mark', '--id', id, '--status', 'replied')).repliedAt);
});

test('the download is an Excel file, also with no jobs', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhut-'));
  const store = new Store(dir);
  const server = createApp(store, {}).listen(0, '127.0.0.1');
  t.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  await new Promise((r) => server.once('listening', r));
  store.setThread('acme-dev', thread('acme-dev', 'sending'));
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/tracker.xlsx`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /job-applications-\d{4}-\d\d-\d\d\.xlsx/);
  assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0, 2).toString(), 'PK');
  assert.equal((await trackerExcel({ threads: {}, tracker: { entries: [], jobs: {} }, people: () => [] })).subarray(0, 2).toString(), 'PK');
});
