// The room's state: profile, threads, messages. One JSON file, one writer (this process).
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { dataDir, words } from '../scripts/lib.mjs';
import { readTracker } from '../scripts/tracker.mjs';

export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const slugify = (s) => words(s).join('-').replace(/[^a-z0-9-]/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 80).replace(/-$/, '');

export class Store extends EventEmitter {
  constructor(dir = dataDir()) {
    super();
    this.dir = dir;
    this.file = path.join(dir, 'room.json');
    fs.mkdirSync(path.join(dir, 'jobs'), { recursive: true });
    const empty = { resume: null, preferences: null, suggested: null, threads: {}, messages: [], runs: [], pendingLink: null, pendingFollowUp: null, introduced: [] };
    this.state = { ...empty, ...(fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : {}) };
  }

  save() {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 1));
    fs.renameSync(tmp, this.file);
  }

  /** Change something, save it, and tell every open browser tab. */
  set(patch) {
    Object.assign(this.state, patch);
    this.save();
    this.emit('event', { type: 'room', room: this.publicRoom() });
  }

  post(message) {
    const m = { id: randomUUID(), channel: 'main', at: new Date().toISOString(), text: '', ...message };
    this.state.messages.push(m);
    this.save();
    this.emit('event', { type: 'message', message: m });
    return m;
  }

  updateMessage(m) {
    this.save();
    this.emit('event', { type: 'message', message: m });
  }

  thread(slug) { return this.state.threads[slug]; }
  setThread(slug, patch) {
    this.state.threads[slug] = { ...this.state.threads[slug], ...patch };
    this.save();
    this.emit('event', { type: 'thread', thread: this.state.threads[slug] });
  }

  messages(channel) { return this.state.messages.filter((m) => m.channel === channel); }
  lastCard(channel, type) { return this.state.messages.findLast((m) => m.channel === channel && m.card?.type === type); }

  trackerChanged() { this.emit('event', { type: 'tracker', tracker: readTracker(this.dir) }); }
  runsChanged() { this.save(); this.emit('event', { type: 'runs', runs: this.publicRuns() }); }
  publicRuns() { return this.state.runs.map(({ id, agent, channel, status, activity }) => ({ id, agent, channel, status, activity })); }

  publicRoom() {
    const { resume, preferences, suggested } = this.state;
    return { resume, preferences, suggested };
  }
  snapshot() {
    return { room: this.publicRoom(), threads: this.state.threads, messages: this.state.messages, runs: this.publicRuns(), tracker: readTracker(this.dir) };
  }

  jobPath(slug, name = '') {
    if (!SLUG.test(slug)) throw new Error('bad job folder name');
    return path.join(this.dir, 'jobs', slug, name);
  }
  readJob(slug, name) { try { return fs.readFileSync(this.jobPath(slug, name), 'utf8'); } catch { return null; } }
  writeJob(slug, name, content) {
    fs.mkdirSync(this.jobPath(slug), { recursive: true });
    fs.writeFileSync(this.jobPath(slug, name), typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  }
  people(slug) { const raw = this.readJob(slug, 'people.json'); return raw ? JSON.parse(raw) : []; }
}
