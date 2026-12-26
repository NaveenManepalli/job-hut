// What each agent can do. Agents have no shell and no file access: only these tools, plus web search.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { tool, createSdkMcpServer } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { descriptionFile } from '../scripts/search-jobs.mjs';
import { searchYc, ycCompanies } from '../job-fetch-api/lib/yc.mjs';
import { companyKey, htmlToText } from '../scripts/lib.mjs';
import { slugify } from './store.mjs';
import { NOTE_LIMIT, emailsIn, fitScore, hasWord, inventedNumbers, isHttpUrl, isLinkedInProfile, reviewProblem, shortLink, wordCount, wordScore } from './rules.mjs';
import { script } from './scripts.mjs';
import { checkPosting as isOpen } from './postings.mjs';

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

  const searchOne = define('search_jobs', 'Search the job boards of about 100 companies, plus JSearch and SerpApi when they have a key. Set remote=true for remote jobs; otherwise give a city.', {
    query: z.string().min(2).describe('Role only, e.g. "backend engineer java"'),
    location: z.string().optional().describe('City, e.g. "Bengaluru"'),
    remote: z.boolean().default(false),
    days: z.number().int().min(1).max(30).default(30),
    years: z.number().min(0).max(40).optional().describe("The user's years of experience. Jobs that ask for clearly more are marked tooSenior and listed last"),
  }, async ({ query, location, remote, days, years }) => {
    if (!remote && !location) throw new Error('give a location, or set remote=true');
    if (++facts.searches > 5) throw new Error('5 searches is the limit per request, to keep each request short');
    const { data, notes } = await sh('search-jobs', ['--query', query, '--location', remote ? 'Remote' : location, '--days', days, ...(years === undefined ? [] : ['--years', years])]);
    if (remote) facts.remoteSearched = true;
    for (const j of data) facts.jobs.set(j.url, j);
    const jobs = data.slice(0, 60).map((j) => {
      let about = ''; try { about = fs.readFileSync(descriptionFile(j.url, dir), 'utf8').replace(/\s+/g, ' ').slice(0, 450); } catch { /* none */ }
      return { ...j, about };
    });
    return { notes, jobs };
  });

  const checkPosting = define('check_posting', 'Read a job from a public Greenhouse, Lever or Ashby board: by url, or by company and title.', {
    url: z.string().optional(), company: z.string().optional(), title: z.string().optional(),
  }, async ({ url, company, title }) => (await sh('check-posting', url ? ['--url', url] : ['--company', company || '', '--title', title || ''])).data);

  const service = process.env.JOB_FETCH_API_URL;
  const searchYcCompanies = define('search_yc_companies', "Search the saved list of companies funded by Y Combinator: what they do, website, careers page and the email they published. Not a complete list. Null means not known.", {
    query: z.string().default('').describe('Words from the name, niche or category, e.g. "payments". Few words find more. Empty lists all'),
    field: z.enum(['software', 'hardware', 'both']).optional(), year: z.number().int().optional().describe('The year YC funded it'),
    hasEmail: z.boolean().optional(), hasCareers: z.boolean().optional(), page: z.number().int().min(1).max(100).default(1),
  }, (q) => searchYc({ ...q, limit: 25, service }));

  const sets = {
    scout: () => (run.input.quick ? [
      checkPosting,
      define('open_pasted_job', 'Open the thread for the job post the user pasted.', {
        company: z.string().min(1).describe('"Unnamed company" when the post does not say'), title: z.string().min(1), location: z.string(),
        applyLink: z.string().nullable().describe('The link to apply, copied exactly, or null'),
        contactEmail: z.string().nullable().describe('The address to send applications to, copied exactly, or null'),
        contactName: z.string().nullable().describe('The person named with that address, or null'),
        description: z.string().optional().describe('Only when the description came from a page you opened: word for word. Leave out when the user pasted it'),
        summary: z.string().describe('3 to 5 short markdown bullets, including anything the post asks applicants to send'),
      }, async ({ company, title, location, applyLink, contactEmail, contactName, description, summary }) => {
        const { source } = run.input;
        const given = (v) => source.toLowerCase().includes(v.toLowerCase()) || facts.seen(v);
        if (facts.opened) throw new Error('a thread was already opened in this step');
        if (applyLink && !(isHttpUrl(applyLink) && given(applyLink))) throw new Error('copy the apply link exactly as the post shows it, or use null');
        if (contactEmail && !(emailsIn(contactEmail)[0] === contactEmail.toLowerCase() && given(contactEmail))) throw new Error('copy the email address exactly as the post shows it, or use null');
        const about = description || source;
        if (about.trim().length < 150) throw new Error('there is no job description yet. Open the link, or ask the user to paste the full post');
        const base = slugify(`${company} ${title}`);
        if (!base) throw new Error('the company and title need Latin letters for the folder name');
        const clash = applyLink && Object.values(store.state.threads).find((t) => t.url === applyLink);
        if (clash) throw new Error(`this job already has a thread: ${clash.company} – ${clash.title}`);
        let s = base; for (let i = 2; store.thread(s); i++) s = `${base}-${i}`;
        store.writeJob(s, 'job.md', `# ${title}\n\n- Company: ${company}\n- Location: ${location}\n- Apply link: ${applyLink || 'none given'}\n- Contact: ${contactEmail ? `${contactName || 'not named'}, ${contactEmail}` : 'none given'}\n\n## Description\n\n${about}\n`);
        store.writeJob(s, 'people.json', contactEmail ? [postedContact(contactName || 'Hiring team', contactEmail, applyLink)] : []);
        facts.opened = { slug: s, company, title, location, url: applyLink || null, salary: null, quick: true, summary };
        return 'Done. The thread opens now, and @resume starts in it.';
      }),
    ] : [
      searchOne, searchYcCompanies, checkPosting,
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
        const states = await Promise.all(jobs.map((j) => (ctx.checkPosting || isOpen)(j.url)));
        const closed = jobs.filter((_, i) => states[i].state === 'closed');
        if (closed.length) throw new Error(`these jobs are closed, so leave them out: ${closed.map((j) => `${j.company} – ${j.title}`).join('; ')}`);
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
    ]),

    research: () => {
      const hunter = !!process.env.HUNTER_API_KEY;
      const emails = facts.emails;
      const remember = (email, patch) => email && emails.set(email.toLowerCase(), { ...emails.get(email.toLowerCase()), ...patch });
      return [
        define('save_research', 'Save research.md for this job.', { markdown: z.string().min(50) }, async ({ markdown }) => { store.writeJob(slug, 'research.md', markdown); facts.researched = true; return 'Saved.'; }),
        define('company_contact', "The email address this job's company published on its own website, if it is a YC company we know. Free, so call it first.", {}, async () => {
          const { companies } = await ycCompanies({ service });
          const c = companies.find((x) => companyKey(x.name) === companyKey(store.thread(slug).company));
          if (!c?.email || !c.emailPage) return 'No published address is known for this company.';
          facts.saw(c.emailPage); remember(c.email, { published: c.emailPage });
          return { company: c.name, website: c.website, email: c.email, kind: c.emailKind === 'jobs' ? 'for applicants' : 'general address', evidence: c.emailPage };
        }),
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
            if (p.email && !known) throw new Error(`${p.name}: only an email that Hunter or company_contact returned can be saved; use null`);
            if (known?.published) return { ...p, emailStatus: 'published', evidence: known.published, note: 'Published by the company' };
            return { ...p, emailStatus: !p.email ? 'none' : known.status === 'valid' && !known.acceptAll ? 'checked' : 'unconfirmed' };
          });
          cards.push({ type: 'people', people: clean, status: 'waiting' });
          return 'The list will appear under your message with an Approve button. Do not repeat it in text.';
        }),
      ];
    },

    resume: () => [
      define('post_review', "Score the user's CURRENT resume against this job, before tailoring. The room works out the score from your table.", {
        requirements: z.array(z.object({
          requirement: z.string().describe('One thing the job asks for, under 10 words'), must: z.boolean().describe('true for a must-have, false for nice-to-have'),
          now: z.enum(['clear', 'weak', 'missing']).describe('In the current resume: clear = a recruiter sees it at once; weak = there, but buried, vague or partial; missing = not there'),
          evidence: z.string().describe('The words in the Resume document that show it, copied exactly. Empty when missing'),
        })).min(3).max(12),
        jobWords: z.array(z.string()).min(6).max(20).describe('The words a resume scanner would look for in this job: skills, tools, the role, kinds of work. Each copied exactly from job.md, 1 to 3 words. No benefits, company names or personal traits'),
        verdict: z.string().describe('2 to 3 plain sentences as the person hiring for this job: would you shortlist the current resume, and why or why not'),
        advantage: z.string().describe('1 to 2 sentences: what tailoring can really improve here and what it cannot fix. If the gain is small, say so'),
      }, async ({ requirements, jobWords, verdict, advantage }) => {
        const problem = reviewProblem(requirements, 'now', store.state.resume?.text || '');
        if (problem) throw new Error(problem);
        const job = `${store.thread(slug).title}\n${store.readJob(slug, 'job.md') || ''}`;
        const unknown = jobWords.filter((w) => !hasWord(job, w));
        if (unknown.length) throw new Error(`these are not in job.md: ${unknown.join(', ')}. Copy the job's own words`);
        const words = jobWords.filter((w, i) => jobWords.findIndex((x) => hasWord(x, w) && hasWord(w, x)) === i).map((w) => ({ word: w.trim(), now: hasWord(store.state.resume.text, w) }));
        for (const m of store.messages(slug)) if (m.card?.type === 'review' && m.card.status !== 'replaced') { m.card.status = 'replaced'; store.updateMessage(m); }
        const card = { type: 'review', requirements, verdict, advantage, now: fitScore(requirements, 'now'), words, wordsNow: wordScore(words, 'now'), resume: resumeId() };
        // Posted at once, so the user can read it while the resume is being made.
        store.post({ channel: slug, from: 'resume', card });
        facts.score = null;
        return `Posted: the current resume scores ${card.now}, and has ${card.wordsNow}% of the job's words. It lacks: ${words.filter((w) => !w.now).map((w) => w.word).join(', ') || 'none'}.`;
      }),
      define('write_resume', 'Save resume.html and render resume.pdf. Returns the page count. Must be complete HTML based on the template.', { html: z.string().min(500) }, async ({ html }) => {
        facts.pages = null; facts.score = null;
        if (!currentReview()) throw new Error('call post_review first, so the user has a score for the current resume');
        if (/\{\{\w+\}\}/.test(html)) throw new Error('some {{PLACEHOLDERS}} from the template are still there');
        const invented = inventedNumbers(html, [store.state.resume?.text, ...(store.state.resume?.links || [])].join(' ') || '');
        if (invented.length) throw new Error(`these numbers are not in the user's resume: ${invented.join(', ')}. Use the resume's own numbers, written the same way`);
        const lost = (store.state.resume?.links || []).filter((l) => /^https?:\/\/([\w-]+\.)?(linkedin|github)\.com\/[^/]+(\/[^/]+)?\/?$/i.test(l) && !html.includes(`href="${l}"`));
        if (lost.length) throw new Error(`the contact line must link to these, written exactly: ${lost.map((l) => `<a href="${l}">${shortLink(l)}</a>`).join(' ')}`);
        // A draft is kept apart until it is submitted, so an approved PDF is never half-replaced.
        store.writeJob(slug, 'draft.html', html);
        facts.pages = (await sh('make-pdf', [store.jobPath(slug, 'draft.html')])).data.pages;
        return facts.pages === 1 ? 'One page. Now call score_tailored.' : `${facts.pages} pages. Cut it to one page and write it again.`;
      }),
      define('score_tailored', 'Score the TAILORED resume as it was really written, against the same requirements as post_review. Scores the version you just wrote, or else the saved one.', {
        items: z.array(z.object({
          requirement: z.string().describe('Exactly as in post_review'),
          shown: z.enum(['clear', 'weak', 'missing']).describe('Same meaning as in post_review. Partial experience stays weak, however well it is worded'),
          evidence: z.string().describe('The words in the tailored resume that show it, copied exactly. Empty when missing'),
        })).min(3).max(12),
      }, async ({ items }) => {
        const m = currentReview();
        if (!m) throw new Error('call post_review first');
        const html = store.readJob(slug, facts.pages === 1 ? 'draft.html' : 'resume.html');
        if (!html) throw new Error('there is no tailored resume yet');
        const same = (x, y) => x.trim().toLowerCase() === y.trim().toLowerCase();
        const requirements = m.card.requirements.map((r) => { const i = items.find((x) => same(x.requirement, r.requirement)); return i && { ...r, after: i.shown, proof: i.evidence }; });
        if (requirements.includes(undefined) || items.length !== requirements.length) throw new Error(`score exactly these requirements: ${m.card.requirements.map((r) => r.requirement).join(' | ')}`);
        const text = htmlToText(html);
        const problem = reviewProblem(requirements, 'after', text);
        if (problem) throw new Error(problem);
        const words = m.card.words.map((w) => ({ ...w, after: hasWord(text, w.word) }));
        facts.score = { requirements, now: m.card.now, after: fitScore(requirements, 'after'), words, wordsNow: m.card.wordsNow, wordsAfter: wordScore(words, 'after') };
        const absent = words.filter((w) => !w.after).map((w) => w.word).join(', ');
        if (facts.pages !== 1) { showScore(m, facts.score); const last = store.lastCard(slug, 'resume'); if (last) { last.card.score = short(facts.score); store.updateMessage(last); } }
        return `The current resume scores ${facts.score.now}, the tailored one ${facts.score.after}. Job's exact words: ${facts.score.wordsNow}% before, ${facts.score.wordsAfter}% now.${absent && ` Not in the tailored resume: ${absent}.`}${facts.pages === 1 ? ' If the real experience truly covers one of those words, use it in a sentence about that work. Leave out the rest. If something the user really has is still weak because of how it is written, improve it and score again. Otherwise call submit_resume.' : ''}`;
      }),
      define('submit_resume', 'Post the finished one-page PDF for approval.', {
        changes: z.array(z.string()).min(1).max(6), gaps: z.array(z.string()).describe('Job requirements the resume does not meet'),
      }, async ({ changes, gaps }) => {
        if (facts.pages !== 1) throw new Error('write_resume must succeed with exactly one page first');
        if (!facts.score) throw new Error('call score_tailored first');
        for (const ext of ['html', 'pdf']) fs.copyFileSync(store.jobPath(slug, `draft.${ext}`), store.jobPath(slug, `resume.${ext}`));
        showScore(currentReview(), facts.score);
        cards.push({ type: 'resume', changes, gaps, score: short(facts.score), url: store.thread(slug).url, status: 'waiting', version: Date.now() });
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
          const p = approvedPerson(person, address);
          if (address) {
            const typed = store.messages(slug).filter((m) => m.from === 'you').flatMap((m) => emailsIn(m.text));
            if (!typed.includes(address.trim().toLowerCase())) throw new Error('only an address that the user typed in this thread can be used');
            Object.assign(p, { email: address.trim(), emailStatus: p.emailStatus === 'posted' || (p.emailStatus === 'published' && p.email === address.trim()) ? p.emailStatus : 'unconfirmed' });
          }
          if (!p.email) throw new Error(`${p.name} has no email address, so do not write them an email; skip them`);
          // An application to the address in the job post has more to say than a referral request.
          const [subjectMax, bodyMax] = ['posted', 'published'].includes(p.emailStatus) ? [16, 180] : [8, 120];
          if (wordCount(subject) >= subjectMax) throw new Error(`the subject must be under ${subjectMax} words`);
          if (wordCount(body) >= bodyMax) throw new Error(`${wordCount(body)} words; keep the body under ${bodyMax}`);
          const { data: link } = await sh('links', ['gmail', '--to', p.email, '--subject', subject, '--body', body]);
          const { data: id } = await sh('tracker', ['add', '--job', slug, '--person', p.name, '--channel', 'email', '--to', p.email]);
          if (address) {
            const { number, ...known } = p, people = store.people(slug);
            store.writeJob(slug, 'people.json', people.some((x) => x.name === p.name) ? people.map((x) => (x.name === p.name ? known : x)) : [...people, known]);
          }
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

  /** A score only counts for the resume it was made from. */
  function resumeId() { return createHash('sha1').update(store.state.resume?.text || '').digest('hex').slice(0, 12); }
  function currentReview() { const m = store.lastCard(slug, 'review'); return m?.card.resume === resumeId() && m.card.words ? m : null; }
  function showScore(m, { requirements, after, words, wordsAfter }) { Object.assign(m.card, { requirements, after, words, wordsAfter }); store.updateMessage(m); }
  function short({ now, after, requirements, words, wordsNow, wordsAfter }) { return { now, after, wordsNow, wordsAfter, added: words.filter((w) => w.after && !w.now).map((w) => w.word), absent: words.filter((w) => !w.after).map((w) => w.word), missing: requirements.filter((r) => r.must && r.after === 'missing').map((r) => r.requirement) }; }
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
  function approvedPerson(name, address) {
    if (!['outreach', 'sending'].includes(store.thread(slug)?.stage)) throw new Error('the user has not approved the resume yet');
    const people = store.people(slug);
    const i = people.findIndex((p) => p.name.toLowerCase() === name.trim().toLowerCase());
    if (i < 0 && address && store.thread(slug).quick) return { ...postedContact(name.trim(), address.trim()), number: people.length + 1 };
    if (i < 0) throw new Error(`${name} is not on the approved list: ${people.map((p) => p.name).join(', ')}`);
    return { ...people[i], number: i + 1 };
  }

  return createSdkMcpServer({ name: 'room', version: '1.0.0', tools: sets[agent](), alwaysLoad: true });
}

const postedContact = (name, email, link) => ({ name, role: 'Contact for applications', linkedin: null, email, confirmed: true, evidence: link || null, note: 'From the job post', emailStatus: 'posted' });

export const emptyPreferences = () => ({ roles: [], skills: [], locations: [], experience: '', industries: [], minSalary: '', portfolio: '' });
