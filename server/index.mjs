// The web server. Listens on this computer only.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import express from 'express';
import { extractText, getDocumentProxy } from 'unpdf';
import { ROOT, dataDir, loadEnv } from '../scripts/lib.mjs';
import { SLUG, Store } from './store.mjs';
import { Room, UserError } from './room.mjs';
import { Records } from './records.mjs';
import { createMaintenance } from './maintenance.mjs';
import { health } from './health.mjs';
import { trackerExcel } from './excel.mjs';
import { isHttpUrl, shortLink } from './rules.mjs';

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

export async function readPdf(bytes) {
  if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw new UserError('That file is not a PDF.');
  let out;
  try {
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    const links = new Set();
    for (let i = 1; i <= Math.min(pdf.numPages, 5); i++) for (const a of await (await pdf.getPage(i)).getAnnotations()) if (a.url && isHttpUrl(a.url)) links.add(a.url);
    const { totalPages, text } = await extractText(pdf, { mergePages: false });
    out = { pages: totalPages, links: [...links], text: text.join('\n\n').trim() };
  } catch { throw new UserError('That PDF could not be read. Is it password protected?'); }
  if (out.text.length < 200) throw new UserError('That PDF has almost no text in it, so it is probably a scan. Export your resume as a normal PDF and try again.');
  return out;
}

const strings = (v, max = 20) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').map((x) => x.trim().slice(0, 80)).filter(Boolean).slice(0, max) : []);
const string = (v, max = 80) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function createApp(store, room, { records, maintenance } = {}) {
  const app = express();
  app.disable('x-powered-by');
  // Other websites open in the same browser must not be able to talk to this app.
  app.use((req, res, next) => {
    const { host = '', origin } = req.headers;
    if (!LOCAL.test(host)) return res.status(403).json({ error: 'Open this app at localhost.' });
    if (req.method !== 'GET' && origin && new URL(origin).host !== host) return res.status(403).json({ error: 'Wrong origin.' });
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'no-referrer' });
    next();
  });
  app.use(express.json({ limit: '1mb' }));

  const trouble = (source, e) => { console.error(e); store.emit('problem', { source, detail: e.message }); };
  const post = (url, fn) => app.post(url, async (req, res) => {
    try { await fn(req.body || {}, req); res.json({ ok: true }); } catch (e) {
      if (!(e instanceof UserError)) trouble(url, e);
      res.status(e instanceof UserError ? 400 : 500).json({ error: e instanceof UserError ? e.message : 'Something went wrong. The terminal has the details.' });
    }
  });
  const background = (promise) => Promise.resolve(promise).catch((e) => { trouble('room', e); room.say('main', `Something went wrong: ${e.message}`, { tone: 'error' }); });

  const keys = () => ({ jsearch: !!process.env.JSEARCH_RAPIDAPI_KEY, serpapi: !!process.env.SERPAPI_KEY, hunter: !!process.env.HUNTER_API_KEY });
  app.get('/api/state', (req, res) => res.json({ ...store.snapshot(), keys: keys() }));
  app.get('/api/events', (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(': hello\n\n');
    const send = (e) => res.write(`data: ${JSON.stringify(e)}\n\n`);
    const beat = setInterval(() => res.write(': beat\n\n'), 25_000);
    store.on('event', send);
    req.on('close', () => { clearInterval(beat); store.off('event', send); });
  });

  app.post('/api/resume', express.raw({ type: 'application/pdf', limit: '10mb' }), async (req, res) => {
    try {
      if (!Buffer.isBuffer(req.body)) throw new UserError('Send your resume as a PDF.');
      const { text, pages, links } = await readPdf(req.body);
      fs.writeFileSync(path.join(store.dir, 'resume.pdf'), req.body);
      let fileName = 'resume.pdf'; try { fileName = string(decodeURIComponent(req.query.name || ''), 120) || fileName; } catch { /* keep default */ }
      room.setResume({ text, pages, fileName, links });
      res.json({ ok: true });
    } catch (e) {
      if (!(e instanceof UserError)) console.error(e);
      res.status(400).json({ error: e instanceof UserError ? e.message : 'The resume could not be saved.' });
    }
  });
  post('/api/resume-text', ({ text }) => {
    if (!store.state.resume) throw new UserError('Add a resume first.');
    if (typeof text !== 'string' || text.trim().length < 200) throw new UserError('That is too short to be a resume.');
    store.set({ resume: { ...store.state.resume, text: text.trim() } });
  });
  const portfolio = (v) => {
    const raw = string(v, 500);
    if (!raw) return '';
    const url = /^[a-z][a-z\d+.-]*:/i.test(raw) ? raw : `https://${raw}`;
    if (!isHttpUrl(url) || /\s/.test(raw) || !new URL(url).hostname.includes('.')) throw new UserError('The portfolio link is not a web address. Example: https://yourname.com');
    if (shortLink(url).length > 80) throw new UserError('The portfolio link is too long for a LinkedIn note. Use one under 80 characters.');
    return url;
  };
  const preferences = (p) => ({ portfolio: portfolio(p.portfolio), roles: strings(p.roles), skills: strings(p.skills, 40), locations: strings(p.locations), experience: string(p.experience), industries: strings(p.industries), minSalary: string(p.minSalary) });
  post('/api/preferences', (b) => store.set({ preferences: preferences(b) }));
  post('/api/find', (b) => {
    if (!store.state.resume) throw new UserError('Add your resume first.');
    room.find(b.preferences && preferences(b.preferences));
  });
  post('/api/messages', ({ channel, text }) => {
    if (typeof text !== 'string' || !text.trim() || text.length > 60_000) throw new UserError('Write a message first.');
    background(room.message(string(channel) || 'main', text.trim()));
  });
  post('/api/quick', ({ text }) => {
    if (typeof text !== 'string' || !text.trim() || text.length > 60_000) throw new UserError('Paste the job post first.');
    room.quick(text.trim());
  });
  post('/api/approve', ({ slug, messageId, remove }) => room.approve(string(slug), { messageId, remove: Array.isArray(remove) ? remove : [] }));
  post('/api/sent', ({ messageId }) => room.markSent(messageId));
  post('/api/replied', ({ entryId }) => room.markReplied(string(entryId)));
  post('/api/job-status', ({ slug, status }) => {
    if (!['applied', 'interviewing', 'rejected', 'offer'].includes(status)) throw new UserError('Unknown status.');
    return room.jobStatus(string(slug), status);
  });
  post('/api/confirm-follow-up', () => { background(room.confirmFollowUp()); });
  post('/api/retry', ({ messageId }) => { const work = room.retry(messageId); background(work); });
  app.get('/api/health', async (req, res) => {
    try { res.json(await health({ store, records, maintenance })); } catch (e) { trouble('health', e); res.status(500).json({ error: 'The health report could not be made. The terminal has the details.' }); }
  });
  post('/api/run-task', async ({ name }) => {
    if (!maintenance?.status().some((t) => t.name === name)) throw new UserError('Unknown task.');
    try { await maintenance.run(name); } catch (e) { throw new UserError(`That did not work: ${e.message}`); }
  });
  post('/api/check-posting', async ({ slug }) => {
    if (!maintenance || !store.thread(string(slug))?.url) throw new UserError('This job has no link to check.');
    await maintenance.recheckOne(string(slug));
  });
  post('/api/stop', ({ runId }) => room.stop(runId));

  const pdf = (res, file, name) => (fs.existsSync(file) ? res.set({ 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store', 'Content-Disposition': `inline; filename="${name}"` }).send(fs.readFileSync(file)) : res.status(404).send('Not found'));
  app.get('/api/resume.pdf', (req, res) => pdf(res, path.join(store.dir, 'resume.pdf'), 'resume.pdf'));
  app.get('/api/jobs/:slug/resume.pdf', (req, res) => (SLUG.test(req.params.slug) ? pdf(res, store.jobPath(req.params.slug, 'resume.pdf'), 'resume.pdf') : res.status(404).end()));

  app.get('/api/tracker.xlsx', async (req, res) => {
    try {
      const { threads, tracker } = store.snapshot();
      const file = await trackerExcel({ threads, tracker, people: (slug) => store.people(slug) });
      const now = new Date();
      const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
      res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="job-applications-${day}.xlsx"` }).send(file);
    } catch (e) { console.error(e); res.status(500).send('The Excel file could not be made. The terminal has the details.'); }
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  app.use(express.static(path.join(ROOT, 'web', 'dist')));
  app.use((err, req, res, next) => { res.status(err.status || 500).json({ error: err.type === 'entity.too.large' ? 'That file is over 10 MB.' : 'Bad request.' }); });
  return app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.join(ROOT, 'server', 'index.mjs')) {
  loadEnv();
  const port = Number(process.env.PORT) || 4310, host = process.env.HOST || '127.0.0.1';
  // Checked before any data is opened: a second copy of the app must not write to the same files.
  await new Promise((resolve) => {
    const probe = net.createServer().once('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Job Hut is already running at http://localhost:${port}` : e.message); process.exit(1); });
    probe.listen(port, host, () => probe.close(resolve));
  });
  const store = new Store(dataDir());
  const records = new Records(store);
  const room = new Room(store);
  records.syncAll();
  const maintenance = createMaintenance({ store, room, records });
  // A resume added before links were kept: read them from the saved PDF.
  const saved = path.join(store.dir, 'resume.pdf');
  if (store.state.resume && !store.state.resume.links && fs.existsSync(saved)) {
    try { store.set({ resume: { ...store.state.resume, links: (await readPdf(fs.readFileSync(saved))).links } }); } catch { /* the text still works */ }
  }
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { maintenance.stop(); records.close(); process.exit(0); });
  if (!fs.existsSync(path.join(ROOT, 'web', 'dist', 'index.html'))) console.log('The web page is not built yet. Run: npm run build');
  createApp(store, room, { records, maintenance }).listen(port, host, (err) => {
    if (err) { console.error(err.message); process.exit(1); }
    maintenance.start();
    console.log(`Job Hut is open at http://localhost:${port}`);
  });
}
