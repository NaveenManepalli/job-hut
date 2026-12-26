#!/usr/bin/env node
// job-fetch-api serve | refresh | search "backend engineer" [--location Pune] [--remote] | yc "payments" | add <careers page link> --name "Acme"
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { COMPANIES_FILE, companyFromUrl, createJobFetch, fetchBoard, searchYc } from './lib/index.mjs';
import { inIndia } from './lib/match.mjs';
import { createServer } from './server.mjs';

const { values: o, positionals: [command = 'serve', text = ''] } = parseArgs({
  allowPositionals: true,
  options: { location: { type: 'string' }, remote: { type: 'boolean' }, days: { type: 'string' }, limit: { type: 'string' }, name: { type: 'string' }, dir: { type: 'string' }, keep: { type: 'string' }, port: { type: 'string' } },
});
const keep = o.keep || process.env.JOB_FETCH_KEEP || 'india';
const dir = path.resolve(o.dir || process.env.JOB_FETCH_DIR || 'job-fetch-data');
const open = () => {
  if (!['india', 'all'].includes(keep)) throw new Error('keep must be "india" or "all"');
  return createJobFetch({ dir, keep });
};
const told = (r) => { console.error(`Read ${r.read} companies${r.failed.length ? `, ${r.failed.length} failed (${r.failed.join('; ')})` : ''}${r.late ? `, ${r.late} not reached in time` : ''}`); };

const commands = {
  async serve() {
    const jobs = open();
    const port = Number(o.port || process.env.PORT) || 4320;
    const host = process.env.HOST || '127.0.0.1';
    createServer(jobs).listen(port, host, () => {
      console.error(`Job Fetch API: http://localhost:${port}/jobs?q=backend+engineer&location=Bengaluru`);
      const update = () => jobs.refresh().then((r) => { if (r.read || r.failed.length) told(r); }, (e) => console.error(e));
      update(); setInterval(update, 1_800_000);
    }).on('error', (e) => { console.error(e.message); process.exit(1); });
  },
  async refresh() { told(await open().refresh()); },
  async search() {
    const jobs = open();
    const r = await jobs.refresh(); if (r.read || r.failed.length) told(r);
    console.log(JSON.stringify(await jobs.search({ query: text, location: o.location, remote: o.remote, days: Number(o.days) || undefined, limit: Number(o.limit) || 20 }), null, 2));
  },
  async yc() { console.log(JSON.stringify(await searchYc({ query: text, limit: Number(o.limit) || 20 }), null, 2)); },
  async add() {
    const found = companyFromUrl(text);
    if (!found || !o.name) throw new Error('use: add <Greenhouse, Lever or Ashby careers page link> --name "Company name"');
    const companies = JSON.parse(fs.readFileSync(COMPANIES_FILE, 'utf8'));
    if (companies.some((c) => c.board === found.board && c.slug === found.slug)) throw new Error('that company is already in the list');
    const company = { name: o.name, ...found };
    const jobs = await fetchBoard(company);
    companies.push(company);
    companies.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
    fs.writeFileSync(COMPANIES_FILE, `[\n${companies.map((c) => `  ${JSON.stringify(c)}`).join(',\n')}\n]\n`);
    console.error(`Added ${o.name}: ${jobs.length} open jobs, ${jobs.filter(inIndia).length} in India`);
  },
};
try {
  if (!Object.hasOwn(commands, command)) throw new Error(`unknown command "${command}". Use serve, refresh, search, yc or add`);
  await commands[command]();
} catch (e) { console.error(`Error: ${e.message}`); process.exitCode = 1; }
