// The room: turns messages and clicks into agent work, and holds the approval points.
import { randomUUID } from 'node:crypto';
import { runAgent as realRunAgent } from './agents.mjs';
import { script } from './scripts.mjs';
import { emptyPreferences } from './tools.mjs';
import { agentAllowed, defaultAgent, emailsIn, isHttpUrl, isNoOpenJobSite, parseCommand } from './rules.mjs';
import { companyKey } from '../scripts/lib.mjs';
import { descriptionFile } from '../scripts/search-jobs.mjs';
import fs from 'node:fs';

const MAX_AT_ONCE = 3;
const DAY = 86_400_000;
const s = (n) => (n === 1 ? '' : 's');
export class UserError extends Error {}

export class Room {
  constructor(store, { runAgent = realRunAgent } = {}) {
    this.store = store;
    this.runAgent = runAgent;
    this.aborts = new Map();
    this.waiters = new Map();
    // Work that was going when the server stopped can be started again with one click.
    const lost = store.state.runs;
    store.state.runs = [];
    for (const t of Object.values(store.state.threads)) if (t.stage === 'outreach') t.stage = 'sending';
    for (const r of lost) this.failed(r, 'the app was closed while it was working');
    for (const text of store.recovered || []) { this.say('main', text, { tone: 'error' }); store.emit('problem', { source: 'storage', detail: text }); }
  }

  name(slug) { const t = this.store.thread(slug); return `${t.company} – ${t.title}`; }
  say(channel, text, extra = {}) { return this.store.post({ channel, from: 'room', text, ...extra }); }
  /** For the history. Nothing in the room depends on it. */
  log(run, status, extra = {}) { this.store.emit('run', { run, status, ...extra }); }
  busy(agent, channel) { return this.store.state.runs.some((r) => r.agent === agent && r.channel === channel); }

  // ---- Running agents -------------------------------------------------------------------------
  /** Queue a step. Resolves true when it worked. */
  start(agent, channel, input) {
    const run = { id: randomUUID(), agent, channel, status: 'waiting', activity: 'Waiting to start', input };
    this.store.state.runs.push(run);
    this.log(run, 'waiting');
    this.store.runsChanged();
    const done = new Promise((resolve) => this.waiters.set(run.id, resolve));
    this.pump();
    return done;
  }

  pump() {
    const { runs } = this.store.state;
    for (const run of runs) {
      if (runs.filter((r) => r.status === 'working').length >= MAX_AT_ONCE) return;
      if (run.status !== 'waiting' || runs.some((r) => r.status === 'working' && r.agent === run.agent && r.channel === run.channel)) continue;
      run.status = 'working'; run.activity = 'Reading the room';
      this.log(run, 'working');
      this.store.runsChanged();
      this.work(run);
    }
  }

  async work(run) {
    const { store } = this;
    const { agent, channel } = run;
    const slug = channel === 'main' ? null : channel;
    const abort = new AbortController();
    this.aborts.set(run.id, abort);
    let ok = false, made = null;
    try {
      const out = await this.runAgent({ agent, store, slug, run, signal: abort.signal, onActivity: (activity) => { if (run.activity !== activity) { run.activity = activity; store.runsChanged(); } } });
      if (out.text) store.post({ channel, from: agent, text: out.text });
      if (!store.state.introduced.includes(agent)) store.state.introduced.push(agent);
      made = out.cards.map((c) => c.type).concat(out.facts?.opened ? 'thread' : []).join(', ') || null;
      this.publish(run, out.cards, out.facts);
      const missing = this.missing(run, out);
      if (missing) { this.failed(run, missing); this.log(run, 'failed', { error: missing, made }); } else { ok = true; this.log(run, 'done', { made }); }
      if (ok && slug && store.thread(slug).quick && store.thread(slug).stage === 'resume' && out.cards.some((c) => c.type === 'resume')) this.afterQuickResume(slug);
    } catch (e) {
      if (e.cards) this.publish(run, e.cards, e.facts);
      this.failed(run, e.message);
      this.log(run, e.stopped ? 'stopped' : 'failed', { error: e.message, made });
    } finally {
      this.aborts.delete(run.id);
      store.state.runs = store.state.runs.filter((r) => r.id !== run.id);
      store.runsChanged();
      this.waiters.get(run.id)?.(ok);
      this.waiters.delete(run.id);
      this.pump();
    }
  }

  /** Post what the agent made, and move the thread to its next stop. */
  publish(run, cards, facts) {
    const { store } = this;
    const { agent, channel } = run;
    for (const card of cards) {
      if (['people', 'resume', 'shortlist'].includes(card.type)) {
        for (const m of store.messages(channel)) if (m.card?.type === card.type && m.card.status !== 'approved') { m.card.status = 'replaced'; store.updateMessage(m); }
      }
      if (card.type === 'shortlist') card.status = 'waiting';
      if (card.type === 'people') card.people = [...store.people(channel).filter((p) => p.emailStatus === 'posted'), ...card.people];
      if (card.type === 'people') { store.writeJob(channel, 'people.json', card.people); store.setThread(channel, { stage: 'people' }); }
      if (card.type === 'resume') {
        if (store.thread(channel).quick) card.status = 'ready'; // a pasted job has no approval stops
        else store.setThread(channel, { stage: 'resume_review' });
      }
      if (['email', 'linkedin'].includes(card.type)) {
        for (const m of store.messages(channel)) if (m.card?.type === card.type && m.card.entryId === card.entryId && !!m.card.followUp === !!card.followUp && !m.card.replaced && !m.card.done) { m.card.replaced = true; store.updateMessage(m); }
      }
      store.post({ channel, from: agent, text: '', card });
    }
    if (facts?.opened) this.openThread(facts.opened, run);
  }

  openThread({ summary, ...job }, run) {
    const { store } = this;
    store.setThread(job.slug, { ...job, stage: job.quick ? 'resume' : 'research', createdAt: new Date().toISOString() });
    if (!run.input.pick) store.set({ pendingLink: null });
    store.post({ channel: 'main', from: 'scout', text: `📌 **${job.company} – ${job.title}**`, link: job.slug });
    if (job.quick) {
      const [contact] = store.people(job.slug);
      store.post({ channel: job.slug, from: 'scout', text: `**${job.company} – ${job.title}**\n\n${summary}\n\n${[job.url && `[Job post](${job.url})`, contact ? `Apply to: ${contact.email}` : 'No email address in the post'].filter(Boolean).join(' · ')}\n\n@resume please review my resume for this job, then tailor it.` });
      return void this.start('resume', job.slug, { quick: true, task: 'Follow A PASTED JOB: score the current resume first with post_review, then tailor it and score the result.', expects: 'resume' });
    }
    store.post({ channel: job.slug, from: 'scout', text: `**${job.company} – ${job.title}**\n\n${summary}\n\n[Job post](${job.url})\n\n@research please research this job.` });
    this.start('research', job.slug, { task: 'Research this job: company summary and people to ask for a referral.', expects: 'people' });
  }

  missing(run, { cards, text }) {
    const { expects } = run.input;
    if (expects && !cards.some((c) => c.type === expects)) return `it finished without ${{ people: 'a people list', resume: 'a resume PDF', email: 'any drafts', linkedin: 'any drafts' }[expects]}`;
    return !text && !cards.length ? 'it finished without an answer' : null;
  }

  failed(run, why) {
    this.say(run.channel, `**@${run.agent}** didn't finish: ${why}`, { retry: { agent: run.agent, input: run.input, runId: run.id }, tone: 'error' });
  }

  stop(id) {
    const run = this.store.state.runs.find((r) => r.id === id);
    if (!run) return;
    if (run.status === 'working') return this.aborts.get(id)?.abort();
    this.store.state.runs = this.store.state.runs.filter((r) => r.id !== id);
    this.failed(run, 'stopped');
    this.log(run, 'stopped');
    this.store.runsChanged();
    this.waiters.get(id)?.(false); this.waiters.delete(id);
  }

  retry(messageId) {
    const m = this.store.state.messages.find((x) => x.id === messageId);
    if (!m?.retry) throw new UserError('Nothing to retry here.');
    const { agent, input } = m.retry;
    input.retryOf = m.retry.runId;
    const t = this.store.thread(m.channel);
    if (t && !agentAllowed(agent, t.stage)) throw new UserError('This job is waiting for your approval first.');
    delete m.retry;
    this.store.updateMessage(m);
    // Entries may have been sent, answered or closed since the first try.
    if (input.followUps) return this.draftFollowUps(input.followUps, input.early);
    this.start(agent, m.channel, input);
  }

  // ---- Profile --------------------------------------------------------------------------------
  setResume({ text, fileName, pages, links }) {
    this.store.set({ resume: { text, fileName, pages, links, addedAt: new Date().toISOString() }, suggested: null });
    this.store.post({ from: 'you', text: `Added my resume: ${fileName}` });
    this.start('scout', 'main', { task: 'The user just added their resume. Set up the profile: call suggest_preferences, then summarise it.' });
  }

  find(preferences) {
    if (preferences) this.store.set({ preferences: { ...emptyPreferences(), ...preferences } });
    this.message('main', '@scout find me jobs');
  }

  // ---- Messages -------------------------------------------------------------------------------
  message(channel, text) {
    const { store } = this;
    // A long text in the main channel is a pasted job post, unless it is addressed to someone.
    if (channel === 'main' && text.length >= 300 && store.state.resume && !parseCommand(text).mention) return this.quick(text);
    if (channel !== 'main' && !store.thread(channel)) throw new UserError('That thread does not exist.');
    const posted = store.post({ channel, from: 'you', text });
    try {
      return channel === 'main' ? this.inMain(text, posted) : this.inThread(channel, text, posted);
    } catch (e) {
      if (!(e instanceof UserError)) throw e;
      this.say(channel, e.message);
    }
  }

  inMain(text, posted) {
    const { store } = this;
    const cmd = parseCommand(text);
    if (cmd.type === 'go') return this.pick(cmd.numbers);
    if (cmd.type === 'follow-ups') return this.followUps();
    if (cmd.type === 'follow-up-company') return this.followUpCompany(cmd.company);
    if (cmd.type === 'yes' && store.state.pendingFollowUp) return this.confirmFollowUp();
    if (cmd.mention && cmd.mention !== 'scout') throw new UserError(cmd.mention === 'email' ? 'In this channel @email does "follow-ups" and "follow up with <company>". For anything else, open the job\'s thread.' : `@${cmd.mention} works inside a job's thread. Open one from the list on the left.`);
    if (!store.state.resume) throw new UserError('Add your resume first. Everything the agents write is based on it.');
    const link = /https?:\/\/[^\s<>"]+/.exec(text)?.[0].replace(/[.,)]+$/, '');
    let task = `The user wrote:\n${text}`;
    if (link && isHttpUrl(link)) {
      store.set({ pendingLink: link });
      if (isNoOpenJobSite(link)) task += '\n\n(The site they linked to must not be opened.)';
    }
    this.start('scout', 'main', { task, messageId: posted.id });
  }

  pick(numbers) {
    const { store } = this;
    const m = store.lastCard('main', 'shortlist');
    if (!m) throw new UserError('There is no shortlist yet. Ask @scout to find jobs first.');
    const jobs = numbers.map((n) => m.card.jobs.find((j) => j.number === n));
    if (!jobs.length || jobs.some((j) => !j)) throw new UserError(`Pick numbers from the shortlist: 1 to ${m.card.jobs.length}.`);
    const waiting = store.state.runs.map((r) => r.input.pick?.url);
    const fresh = jobs.filter((j) => !waiting.includes(j.url) && !Object.values(store.state.threads).some((t) => t.url === j.url));
    if (!fresh.length) throw new UserError('Those jobs already have a thread.');
    m.card.picked = [...new Set([...(m.card.picked || []), ...fresh.map((j) => j.number)])];
    store.updateMessage(m);
    for (const pick of fresh) {
      let description = ''; try { description = fs.readFileSync(descriptionFile(pick.url, store.dir), 'utf8'); } catch { /* the scout will look for it */ }
      this.start('scout', 'main', {
        pick, task: `The user picked this job. Open its thread.\n${JSON.stringify(pick, null, 1)}\n\n${description ? `Full description:\n<document>\n${description}\n</document>` : 'The full description is not saved yet.'}`,
      });
    }
  }

  inThread(slug, text, posted) {
    const t = this.store.thread(slug);
    const cmd = parseCommand(text);
    const gate = { people: 'research', resume_review: 'resume' }[t.stage];
    if (cmd.type === 'approve' && gate && (!cmd.mention || cmd.mention === gate)) return this.approve(slug);
    if (cmd.type === 'approve' && t.quick) throw new UserError('There is nothing to approve here. Send the email when you like it, or say what to change.');
    if (cmd.type === 'sent' && ['sending', 'outreach'].includes(t.stage)) return this.sentNumbers(slug, cmd);
    if (cmd.type === 'follow-ups' || cmd.type === 'follow-up-company') return this.followUpJob(slug);
    if (cmd.type === 'yes' && this.store.state.pendingFollowUp === slug) return this.confirmFollowUp();
    let agent = cmd.mention || defaultAgent(t.stage, this.store.snapshot().tracker.jobs[slug]?.status === 'interviewing');
    if (agent === 'email' && agentAllowed(agent, t.stage) && !this.canEmail(slug, text)) {
      if (cmd.mention) throw new UserError('Nobody here has an email address, so @email was not started. If you find one, type it here, for example: @email the address of <name> is name@company.com');
      agent = t.quick ? 'resume' : 'linkedin';
    }
    if (agent === 'scout') throw new UserError('@scout works in the main channel.');
    if (!agentAllowed(agent, t.stage)) {
      throw new UserError(t.stage === 'people' ? 'Approve the people list first, then @resume starts.' : t.stage === 'resume_review' ? 'Approve the resume first, then @email and @linkedin start.' : `@${agent} starts after the steps before it are approved.`);
    }
    this.start(agent, slug, { task: `The user wrote:\n${text}`, messageId: posted.id });
  }

  /** Writing an email costs a run, so @email starts only when there is somebody to send it to. */
  canEmail(slug, text = '') {
    return emailsIn(text).length > 0 || this.store.people(slug).some((p) => p.email) || this.store.snapshot().tracker.entries.some((e) => e.job === slug && e.channel === 'email');
  }

  // ---- Approvals ------------------------------------------------------------------------------
  approve(slug, { messageId, remove = [] } = {}) {
    const { store } = this;
    const t = store.thread(slug);
    if (!t) throw new UserError('That thread does not exist.');
    const type = { people: 'people', resume_review: 'resume' }[t.stage];
    const m = type && store.lastCard(slug, type);
    if (!m || m.card.status !== 'waiting' || (messageId && m.id !== messageId)) throw new UserError('There is nothing waiting for your approval here.');
    if (this.busy(type === 'people' ? 'research' : 'resume', slug)) throw new UserError('A new version is being made. Wait for it, then approve.');
    if (type === 'people') {
      const people = m.card.people.filter((_, i) => !remove.includes(i));
      store.writeJob(slug, 'people.json', people);
      m.card = { ...m.card, people, status: 'approved' };
      store.updateMessage(m);
      // Asked for on a pasted job: its resume is ready, and its contact has been written to.
      if (t.quick && store.readJob(slug, 'resume.pdf') !== null) return this.outreach(slug, people.filter((p) => p.emailStatus !== 'posted'), 'You approved the list.');
      store.setThread(slug, { stage: 'resume' });
      this.say(slug, `You approved the list (${people.length} ${people.length === 1 ? 'person' : 'people'}). @resume is next.`);
      return void this.start('resume', slug, { task: 'Score the current resume for this job, then tailor it and score the result.', expects: 'resume' });
    }
    m.card.status = 'approved';
    store.updateMessage(m);
    this.outreach(slug, store.people(slug), 'You approved the resume.');
  }

  /** Draft messages for these people, but only on the channels they can be reached on. */
  outreach(slug, people, intro) {
    const { store } = this;
    const names = (list) => list.map((p) => p.name).join(', ');
    const byEmail = people.filter((p) => p.email), byLinkedin = people.filter((p) => p.linkedin), unreachable = people.filter((p) => !p.email && !p.linkedin);
    if (!byEmail.length && !byLinkedin.length) {
      store.setThread(slug, { stage: 'sending' });
      return void this.say(slug, `${intro} ${people.length ? `No email or LinkedIn link was found for ${names(people)}` : 'There is nobody to message'}, so apply directly${this.applyLink(slug)}.`);
    }
    const who = [byEmail.length && '@email', byLinkedin.length && '@linkedin'].filter(Boolean);
    this.say(slug, `${intro} ${who.join(' and ')} ${who.length > 1 ? 'are' : 'is'} drafting now.${byEmail.length ? '' : ' No email addresses were found, so no emails are written.'}${unreachable.length ? ` Skipped, with no email or LinkedIn link: ${names(unreachable)}.` : ''}`);
    this.draft(slug, [
      byEmail.length && ['email', { task: `Draft a referral email for: ${names(byEmail)}. Nobody else has an email address.`, expects: 'email' }],
      byLinkedin.length && ['linkedin', { task: `Draft one connection note each for: ${names(byLinkedin)}. Nobody else has a LinkedIn link.`, expects: 'linkedin' }],
    ].filter(Boolean));
  }

  applyLink(slug) { const { url } = this.store.thread(slug); return url ? ` with the [job post](${url})` : ''; }

  draft(slug, steps) {
    const { store } = this;
    store.setThread(slug, { stage: 'outreach' });
    Promise.all(steps.map(([agent, input]) => this.start(agent, slug, input))).then((ok) => {
      if (store.thread(slug).stage !== 'outreach') return;
      store.setThread(slug, { stage: 'sending' });
      if (ok.some(Boolean)) this.say(slug, `Your turn: send the messages you like, then mark them as sent.${store.thread(slug).url ? ` You can also just apply${this.applyLink(slug)}.` : ''}`);
    });
  }

  // ---- A job post the user pasted -------------------------------------------------------------
  /** Straight to review, resume and email: the user chose the job, and the post names who to write to. */
  quick(text) {
    const { store } = this;
    if (!store.state.resume) throw new UserError('Add your resume first. Everything the agents write is based on it.');
    const link = /https?:\/\/[^\s<>"]+/.exec(text)?.[0].replace(/[.,)]+$/, '');
    if (text.length < 150) {
      if (!link) throw new UserError('That is too short to be a job post. Paste the full description, or a link to it.');
      if (isNoOpenJobSite(link)) throw new UserError("That site can't be opened by the agents. Copy the job description from the page and paste it here, together with the link.");
    }
    // "Here is the link" followed by "here is the description" is one job.
    const before = store.messages('main').findLast((m) => m.from === 'you')?.text;
    const source = !link && store.state.pendingLink && before?.includes(store.state.pendingLink) ? `${store.state.pendingLink}\n\n${text}` : text;
    store.post({ channel: 'main', from: 'you', text });
    this.start('scout', 'main', { quick: true, source, task: 'The user pasted this job post. Follow THE USER PASTED A JOB.' });
  }

  /** The first tailored resume of a pasted job is done: write to the address in the post, if there is one. */
  afterQuickResume(slug) {
    const contacts = this.store.people(slug).filter((p) => p.email);
    if (contacts.length) return this.draft(slug, [['email', { task: `Write the application email to ${contacts.map((p) => p.name).join(', ')}, the contact in the job post. Follow APPLYING TO A JOB POST.`, expects: 'email' }]]);
    this.store.setThread(slug, { stage: 'sending' });
    this.say(slug, `The post has no email address, so no email was written. ${this.store.thread(slug).url ? `Apply${this.applyLink(slug)}, using the resume above.` : ''} If you find an address, type it here: @email write to name@company.com`);
  }

  // ---- Tracking -------------------------------------------------------------------------------
  tracker(...args) { return script('tracker', args, { dir: this.store.dir }); }

  async markSent(messageId) {
    const m = this.store.state.messages.find((x) => x.id === messageId);
    const c = m?.card;
    if (!c?.entryId || c.replaced || c.done) throw new UserError('That draft was already handled.');
    const entry = this.store.snapshot().tracker.entries.find((e) => e.id === c.entryId);
    if (!c.followUp && entry?.status !== 'drafted') throw new UserError(`${c.person} is already marked ${entry?.status}.`);
    c.done = true; // set first, so a double click counts once
    try { await this.tracker(...(c.followUp ? ['followed-up', '--id', c.entryId] : ['mark', '--id', c.entryId, '--status', 'sent'])); } catch (e) { c.done = false; throw new UserError(e.message); }
    this.store.updateMessage(m);
    this.store.trackerChanged();
    // Sending the email in the post is how you apply for that job.
    if (c.type === 'email' && c.emailStatus === 'posted' && !c.followUp && !this.store.snapshot().tracker.jobs[entry.job]) await this.jobStatus(entry.job, 'applied');
    return c;
  }

  async markReplied(entryId) {
    const e = this.store.snapshot().tracker.entries.find((x) => x.id === entryId);
    if (!e) throw new UserError('That entry does not exist.');
    await this.tracker('mark', '--id', entryId, '--status', 'replied');
    this.store.trackerChanged();
    if (this.store.thread(e.job)) this.say(e.job, `${e.person} replied. If it is about an interview, tell @prep: "they replied, interview Friday".`);
  }

  async jobStatus(slug, status) {
    if (!this.store.thread(slug)) throw new UserError('That thread does not exist.');
    await this.tracker('job-status', '--job', slug, '--set', status);
    this.store.trackerChanged();
    this.say(slug, `Marked as ${status}.`);
  }

  async sentNumbers(slug, { mention, numbers, all }) {
    try {
      const unsent = (type) => this.store.messages(slug).filter((m) => m.card?.type === type && !m.card.done && !m.card.replaced);
      const channelType = mention === 'linkedin' || (!mention && !unsent('email').length && unsent('linkedin').length) ? 'linkedin' : 'email';
      const open = unsent(channelType);
      const followUps = open.filter((m) => m.card.followUp);
      const drafts = followUps.length ? followUps : open;
      if (!drafts.length) throw new UserError(`There are no unsent ${channelType === 'email' ? 'emails' : 'LinkedIn messages'} here.`);
      if (!numbers.length && !all && !followUps.length && drafts.length > 1) throw new UserError('Which ones? For example: sent 1, 2.');
      const chosen = numbers.length ? drafts.filter((m) => numbers.includes(m.card.number)) : drafts;
      if (!chosen.length || (numbers.length && chosen.length !== numbers.length)) throw new UserError(`Unsent numbers here: ${drafts.map((m) => m.card.number).join(', ')}.`);
      const names = [];
      for (const m of chosen) names.push((await this.markSent(m.id)).person);
      this.store.post({ channel: slug, from: channelType, text: `Logged as sent: ${names.join(', ')}.` });
    } catch (e) { this.say(slug, e instanceof UserError ? e.message : `That could not be saved: ${e.message}`); }
  }

  // ---- Follow-ups -----------------------------------------------------------------------------
  async followUps() {
    const { data } = await this.tracker('due', '--days', 5);
    if (!data.length) return void this.store.post({ from: 'email', text: 'No follow-ups due today.' });
    return this.draftFollowUps(data, false);
  }

  async draftFollowUps(entries, early) {
    const { data: allowed } = await this.tracker('due', '--days', early ? 0 : 5);
    const wanted = new Set(entries.map((e) => e.id));
    const byJob = Map.groupBy(allowed.filter((e) => wanted.has(e.id) && this.store.thread(e.job)), (e) => e.job);
    if (!byJob.size) return void this.store.post({ from: 'email', text: 'No follow-ups due any more.' });
    const results = await Promise.all([...byJob].map(async ([job, list]) => {
      const ok = await this.start('email', job, { followUps: list, early, expects: 'email', task: `Draft a follow-up for each of these entries:\n${JSON.stringify(list, null, 1)}` });
      return ok && `${this.name(job)} (${list.length})`;
    }));
    const done = results.filter(Boolean);
    if (done.length) this.store.post({ from: 'email', text: `Follow-ups are ready in ${done.length} thread${s(done.length)}: ${done.join(', ')}.` });
  }

  followUpCompany(company) {
    const key = companyKey(company);
    const jobs = Object.values(this.store.state.threads).filter((t) => companyKey(t.company).includes(key));
    if (!key || !jobs.length) throw new UserError(`There is no thread for "${company}".`);
    if (jobs.length > 1) throw new UserError(`Which one? Say "follow-ups" inside its thread:\n${jobs.map((t) => `- ${this.name(t.slug)}`).join('\n')}`);
    return this.followUpJob(jobs[0].slug, 'main');
  }

  async followUpJob(slug, channel = slug) {
    const { data } = await this.tracker('due', '--job', slug, '--days', 0);
    if (!data.length) return void this.store.post({ channel, from: 'email', text: `**${this.name(slug)}**: nobody to follow up with. I only follow up on sent emails without a reply, at most twice, and not once a job is interviewing, rejected or offered.` });
    const youngest = Math.min(...data.map((e) => (Date.now() - Date.parse(e.sentAt)) / DAY));
    if (youngest < 5) {
      const n = Math.floor(youngest);
      this.store.set({ pendingFollowUp: slug });
      return void this.store.post({ channel, from: 'email', text: `**${this.name(slug)}**: the last email went out ${n ? `${n} day${s(n)} ago` : 'today'}. Follow up already?`, card: { type: 'confirm', status: 'waiting' } });
    }
    return this.draftFollowUps(data, false);
  }

  async confirmFollowUp() {
    const slug = this.store.state.pendingFollowUp;
    if (!slug) throw new UserError('There is nothing to confirm.');
    this.store.set({ pendingFollowUp: null });
    for (const m of this.store.state.messages) if (m.card?.type === 'confirm' && m.card.status === 'waiting') { m.card.status = 'approved'; this.store.updateMessage(m); }
    const { data } = await this.tracker('due', '--job', slug, '--days', 0);
    return this.draftFollowUps(data, true);
  }
}
