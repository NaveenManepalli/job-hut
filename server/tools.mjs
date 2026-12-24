// What each agent can do. Agents have no shell and no file access: only these tools, plus web search.
import fs from 'node:fs';
import { tool, createSdkMcpServer } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { descriptionFile } from '../scripts/search-jobs.mjs';
import { slugify } from './store.mjs';
import { NOTE_LIMIT, emailsIn, shortLink, inventedNumbers, isHttpUrl, isLinkedInProfile, wordCount } from './rules.mjs';
import { script } from './scripts.mjs';

const reply = (v) => ({ content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v, null, 1) }] });
const wrap = (fn) => async (args) => {
  try { return reply(await fn(args)); } catch (e) { return { ...reply(`Not done: ${e.message}`), isError: true }; }
};
const define = (name, description, schema, fn) => tool(name, description, schema, wrap(fn));

/** ctx: { store, slug, cards, facts, run } where cards are posted after the agent's own message. */
export function toolsFor(agent, ctx) {
  const { store, slug, cards, facts, run } = ctx;
  const dir = store.dir;
  const sh = (name, args) => script(name, args, { dir });

  const searchOne = define('search_jobs', 'Search JSearch and SerpApi together. Set remote=true for remote jobs; otherwise give a city.', {
    query: z.string().min(2).describe('Role only, e.g. "backend engineer java"'),
    location: z.string().optional().describe('City, e.g. "Bengaluru"'),
    remote: z.boolean().default(false),
    days: z.number().int().min(1).max(30).default(30),
  }, async ({ query, location, remote, days }) => {
    if (!remote && !location) throw new Error('give a location, or set remote=true');
    if (++facts.searches > 5) throw new Error('5 searches is the limit per request, to save the monthly quota');
    const { data, notes } = await sh('search-jobs', ['--query', query, '--location', remote ? 'Remote' : location, '--days', days]);
    if (remote) facts.remoteSearched = true;
    for (const j of data) facts.jobs.set(j.url, j);
    const jobs = data.slice(0, 40).map((j) => {
      let about = ''; try { about = fs.readFileSync(descriptionFile(j.url, dir), 'utf8').replace(/\s+/g, ' ').slice(0, 450); } catch { /* none */ }
      return { ...j, about };
    });
    return { notes, jobs };
  });

  const checkPosting = define('check_posting', 'Read a job from a public Greenhouse, Lever or Ashby board: by url, or by company and title.', {
    url: z.string().optional(), company: z.string().optional(), title: z.string().optional(),
  }, async ({ url, company, title }) => (await sh('check-posting', url ? ['--url', url] : ['--company', company || '', '--title', title || ''])).data);

  const sets = {
    scout: () => [
      searchOne, checkPosting,
      define('suggest_preferences', "Save what the resume suggests, used for any preference the user leaves empty.", {
        roles: z.array(z.string()).max(5), skills: z.array(z.string()).max(15), locations: z.array(z.string()).max(5), experience: z.string(),
      }, async (s) => { store.set({ suggested: s }); return 'Saved.'; }),
      define('update_preferences', 'Change the Preferences document. Only when the user asked for the change. Pass only fields that change.', {
        roles: z.array(z.string()).optional(), skills: z.array(z.string()).optional(), locations: z.array(z.string()).optional(),
        experience: z.string().optional(), industries: z.array(z.string()).optional(), minSalary: z.string().optional(),
      }, async (p) => { store.set({ preferences: { ...emptyPreferences(), ...store.state.preferences, ...p } }); return 'Saved.'; }),
      define('correct_resume', 'Correct the Resume document using the user\'s own words. Only when the user asked for this correction.', {
        find: z.string().min(1).describe('Exact text now in the resume'), replace: z.string(),
      }, async ({ find, replace }) => {
        const r = store.state.resume;
        if (!r) throw new Error('there is no resume yet');
        if (r.text.split(find).length !== 2) throw new Error('that text must appear exactly once in the resume');
        store.set({ resume: { ...r, text: r.text.replace(find, () => replace) } });
        return 'Saved.';
      }),
      define('post_shortlist', 'Post the numbered shortlist: best first, 5 to 8 jobs when that many really fit. Call once, at the end.', {
        jobs: z.array(z.object({
          company: z.string(), title: z.string(), location: z.string(), remote: z.boolean(), salary: z.string().nullable().optional(),
          url: z.string(), why: z.string().describe('Why it fits, under 12 words'),
        })).min(1).max(8),
      }, async ({ jobs }) => {
        if (!facts.remoteSearched) throw new Error('a remote search must always run first. Call search_jobs with remote=true');
        const bad = jobs.find((j) => !isHttpUrl(j.url) || !(facts.jobs.has(j.url) || facts.seen(j.url)));
        if (bad) throw new Error(`the link for ${bad.company} did not come from a search or a page you opened`);
        cards.push({ type: 'shortlist', jobs: jobs.map((j, i) => ({ number: i + 1, ...j, salary: facts.jobs.get(j.url)?.salary ?? j.salary ?? null, source: facts.jobs.get(j.url)?.source ?? null })) });
        return 'The shortlist will appear under your message. Do not repeat it in text.';
      }),
      define('open_job_thread', 'Save job.md and open the thread for the job the user picked or handed over.', {
        company: z.string().min(1), title: z.string().min(1), location: z.string(),
        description: z.string().min(150).describe('The full job description, word for word'),
        summary: z.string().describe('3 to 5 short markdown bullets'),
      }, async ({ company, title, location, description, summary }) => {
        const job = run.input.pick || (store.state.pendingLink && { url: store.state.pendingLink });
        if (!job) throw new Error('the user has not picked a job. Only they can start one');
        if (facts.opened) throw new Error('a thread was already opened in this step');
        const base = slugify(`${company} ${title}`);
        if (!base) throw new Error('the company and title need Latin letters for the folder name');
        const clash = Object.values(store.state.threads).find((t) => t.url === job.url);
        if (clash) throw new Error(`this job already has a thread: ${clash.company} – ${clash.title}`);
        let s = base; for (let i = 2; store.thread(s); i++) s = `${base}-${i}`;
        store.writeJob(s, 'job.md', `# ${title}\n\n- Company: ${company}\n- Location: ${location}\n- Apply link: ${job.url}\n${job.salary ? `- Salary: ${job.salary}\n` : ''}\n## Description\n\n${description}\n`);
        facts.opened = { slug: s, company, title, location, url: job.url, salary: job.salary || null, summary };
        return 'Done. The thread opens now, and @research starts in it.';
      }),
    ],

    research: () => {
      const hunter = !!process.env.HUNTER_API_KEY;
      const emails = facts.emails;
      const remember = (email, patch) => email && emails.set(email.toLowerCase(), { ...emails.get(email.toLowerCase()), ...patch });
      return [
        define('save_research', 'Save research.md for this job.', { markdown: z.string().min(50) }, async ({ markdown }) => { store.writeJob(slug, 'research.md', markdown); facts.researched = true; return 'Saved.'; }),
        ...(hunter ? [
          define('hunter_domain', 'Hunter domain search. Once per job.', { domain: z.string() }, async ({ domain }) => {
            const { data } = await sh('hunter', ['domain', '--domain', domain, '--out', `jobs/${slug}/hunter.json`]);
            facts.saw(data);
            for (const p of data.people || []) remember(p.email, { acceptAll: data.acceptAll });
            return data;
          }),
          define('hunter_find', 'Find the email of one person at a domain.', { domain: z.string(), first: z.string(), last: z.string() }, async ({ domain, first, last }) => {
            if (++facts.finds > 3) throw new Error('3 lookups per job is the limit');
            const { data } = await sh('hunter', ['find', '--domain', domain, '--first', first, '--last', last]);
            remember(data.email, {}); return data;
          }),
          define('hunter_verify', 'Verify an email that Hunter returned.', { email: z.string() }, async ({ email }) => {
            if (!emails.has(email.toLowerCase())) throw new Error('only emails that Hunter returned can be verified');
            if (++facts.verifies > 3) throw new Error('3 verifications per job is the limit');
            const { data } = await sh('hunter', ['verify', '--email', email]);
            remember(email, { status: data.status }); return data;
          }),
        ] : []),
        define('save_people', 'Save people.json and post the numbered list for approval. An empty list is fine when nobody could be found.', {
          people: z.array(z.object({
            name: z.string().min(2), role: z.string(), linkedin: z.string().nullable(), email: z.string().nullable(),
            confirmed: z.boolean().describe('true only if a result shows they work there now'), evidence: z.string().describe('URL of the page or search result'),
            note: z.string().describe('One line: why them'),
          })).max(3),
        }, async ({ people }) => {
          const clean = people.map((p) => {
            if (!isHttpUrl(p.evidence) || !facts.seen(p.evidence)) throw new Error(`${p.name}: the evidence link must be one from your search results`);
            if (p.linkedin && !isLinkedInProfile(p.linkedin)) throw new Error(`${p.name}: that is not a LinkedIn profile link; use null`);
            if (p.linkedin && !facts.seen(p.linkedin)) throw new Error(`${p.name}: copy the LinkedIn link exactly as a search result showed it, or use null`);
            const known = p.email && emails.get(p.email.toLowerCase());
            if (p.email && !known) throw new Error(`${p.name}: only an email that Hunter returned can be saved; use null`);
            return { ...p, emailStatus: !p.email ? 'none' : known.status === 'valid' && !known.acceptAll ? 'checked' : 'unconfirmed' };
          });
          cards.push({ type: 'people', people: clean, status: 'waiting' });
          return 'The list will appear under your message with an Approve button. Do not repeat it in text.';
        }),
      ];
    },

    resume: () => [
      define('write_resume', 'Save resume.html and render resume.pdf. Returns the page count. Must be complete HTML based on the template.', { html: z.string().min(500) }, async ({ html }) => {
        facts.pages = null;
        if (/\{\{\w+\}\}/.test(html)) throw new Error('some {{PLACEHOLDERS}} from the template are still there');
        const invented = inventedNumbers(html, store.state.resume?.text || '');
        if (invented.length) throw new Error(`these numbers are not in the user's resume: ${invented.join(', ')}. Use the resume's own numbers, written the same way`);
        // A draft is kept apart until it is submitted, so an approved PDF is never half-replaced.
        store.writeJob(slug, 'draft.html', html);
        facts.pages = (await sh('make-pdf', [store.jobPath(slug, 'draft.html')])).data.pages;
        return facts.pages === 1 ? 'One page. You can submit it.' : `${facts.pages} pages. Cut it to one page and write it again.`;
      }),
      define('submit_resume', 'Post the finished one-page PDF for approval.', {
        changes: z.array(z.string()).min(1).max(6), gaps: z.array(z.string()).describe('Job requirements the resume does not meet'),
      }, async ({ changes, gaps }) => {
        if (facts.pages !== 1) throw new Error('write_resume must succeed with exactly one page first');
        for (const ext of ['html', 'pdf']) fs.copyFileSync(store.jobPath(slug, `draft.${ext}`), store.jobPath(slug, `resume.${ext}`));
        cards.push({ type: 'resume', changes, gaps, url: store.thread(slug).url, status: 'waiting', version: Date.now() });
        return 'The PDF, changes, gaps and apply link will appear under your message. Do not repeat them in text.';
      }),
    ],

    email: () => [
      run.input.followUps
        ? define('save_follow_up', 'Save one follow-up for an entry you were given.', { entryId: z.string(), body: z.string() }, async ({ entryId, body }) => {
          const entry = run.input.followUps.find((e) => e.id === entryId);
          if (!entry) throw new Error('that entry is not due');
          if (facts.drafted.has(entryId)) throw new Error('already saved');
          if (wordCount(body) >= 60) throw new Error(`${wordCount(body)} words; keep it under 60`);
          const first = store.state.messages.findLast((m) => m.card?.type === 'email' && m.card.entryId === entryId && !m.card.followUp);
          const subject = `Re: ${(first?.card.subject || `${store.thread(slug).title} at ${store.thread(slug).company}`).replace(/^Re:\s*/i, '')}`;
          const { data: link } = await sh('links', ['gmail', ...(entry.to ? ['--to', entry.to] : []), '--subject', subject, '--body', body]);
          facts.drafted.add(entryId);
          cards.push({ type: 'email', followUp: true, done: false, number: facts.drafted.size, entryId, person: entry.person, role: first?.card.role || '', to: entry.to, emailStatus: first?.card.emailStatus || (entry.to ? 'unconfirmed' : 'none'), subject, body, link });
          return 'Saved. It will appear under your message.';
        })
        : define('save_email_draft', 'Save one referral email. The address comes from the approved people list, or from the user.', {
          person: z.string().describe('Name exactly as in the people list'), subject: z.string(), body: z.string(),
          address: z.string().optional().describe("Only when the user typed this person's email address in the thread"),
        }, async ({ person, subject, body, address }) => {
          const p = approvedPerson(person);
          if (address) {
            const typed = store.messages(slug).filter((m) => m.from === 'you').flatMap((m) => emailsIn(m.text));
            if (!typed.includes(address.trim().toLowerCase())) throw new Error('only an address that the user typed in this thread can be used');
            Object.assign(p, { email: address.trim(), emailStatus: 'unconfirmed' });
          }
          if (!p.email) throw new Error(`${p.name} has no email address, so do not write them an email; skip them`);
          if (wordCount(subject) >= 8) throw new Error('the subject must be under 8 words');
          if (wordCount(body) >= 120) throw new Error(`${wordCount(body)} words; keep the body under 120`);
          const { data: link } = await sh('links', ['gmail', '--to', p.email, '--subject', subject, '--body', body]);
          const { data: id } = await sh('tracker', ['add', '--job', slug, '--person', p.name, '--channel', 'email', '--to', p.email]);
          if (address) store.writeJob(slug, 'people.json', store.people(slug).map((x) => (x.name === p.name ? { ...x, email: p.email, emailStatus: p.emailStatus } : x)));
          store.trackerChanged();
          put({ type: 'email', number: p.number, entryId: String(id), person: p.name, role: p.role, to: p.email, emailStatus: p.emailStatus, subject, body, link });
          return 'Saved. It will appear under your message.';
        }),
      markMessage(),
    ],

    linkedin: () => [
      define('save_linkedin_draft', 'Save the connection note for one person.', {
        person: z.string().describe('Name exactly as in the people list'), note: z.string(),
        followUp: z.string().optional().describe('A message for after they accept. Only when the user asked for one'),
      }, async ({ person, note, followUp }) => {
        const p = approvedPerson(person);
        if (!p.linkedin) throw new Error(`${p.name} has no LinkedIn link; skip them and say so`);
        if ([...note].length > NOTE_LIMIT) throw new Error(`the note is ${[...note].length} characters; LinkedIn allows ${NOTE_LIMIT}`);
        // The first drafts always carry the link. Later the user may ask for a note without it.
        const portfolio = shortLink(store.state.preferences?.portfolio);
        if (run.input.expects && portfolio && !note.includes(portfolio)) throw new Error(`the note must include the user's portfolio link, written exactly as ${portfolio}`);
        if (followUp && wordCount(followUp) >= 80) throw new Error('keep the follow-up under 80 words');
        const { data: id } = await sh('tracker', ['add', '--job', slug, '--person', p.name, '--channel', 'linkedin', '--to', p.linkedin]);
        store.trackerChanged();
        put({ type: 'linkedin', number: p.number, entryId: String(id), person: p.name, role: p.role, to: p.linkedin, note, ...(followUp && { after: followUp }) });
        return 'Saved. It will appear under your message.';
      }),
      markMessage(),
    ],

    prep: () => [
      define('mark_interviewing', 'Record that this company replied and interviews are under way.', {}, async () => {
        await sh('tracker', ['job-status', '--job', slug, '--set', 'interviewing']);
        store.trackerChanged(); return 'Saved.';
      }),
    ],
  };

  /** Rewriting a draft in the same run replaces it. */
  function put(card) {
    const i = cards.findIndex((c) => c.entryId === card.entryId);
    if (i >= 0) cards[i] = card; else cards.push(card);
  }
  function markMessage() {
    return define('mark_message', 'Record that a message was sent, or that someone replied. Only when the user said so.', {
      entryId: z.string(), status: z.enum(['sent', 'replied']),
    }, async ({ entryId, status }) => {
      if (!store.snapshot().tracker.entries.some((e) => e.id === entryId && e.job === slug)) throw new Error('no such entry in this job');
      await sh('tracker', ['mark', '--id', entryId, '--status', status]); store.trackerChanged(); return 'Saved.';
    });
  }
  function approvedPerson(name) {
    if (!['outreach', 'sending'].includes(store.thread(slug)?.stage)) throw new Error('the user has not approved the resume yet');
    const people = store.people(slug);
    const i = people.findIndex((p) => p.name.toLowerCase() === name.trim().toLowerCase());
    if (i < 0) throw new Error(`${name} is not on the approved list: ${people.map((p) => p.name).join(', ')}`);
    return { ...people[i], number: i + 1 };
  }

  return createSdkMcpServer({ name: 'room', version: '1.0.0', tools: sets[agent](), alwaysLoad: true });
}

export const emptyPreferences = () => ({ roles: [], skills: [], locations: [], experience: '', industries: [], minSalary: '', portfolio: '' });
