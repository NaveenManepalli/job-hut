# Job Hut

A workplace for six job-hunting agents and you, running on your own computer. The agents search, research and write. You make every decision, and nothing is ever sent for you.

The new Job Fetch service (Python) is a separate project, in its own folder next to this one. Job Hut does not need it.

The first plan is in [PLAN.md](PLAN.md). What is being built now, and how far it is, is in [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md).

## Start it

You need Node 22.13 or newer, and to be signed in to Claude Code on this computer (run `claude` once).

```bash
npm install
npm run build
npm start
```

Open <http://localhost:4310>. No keys are needed: Job Hut reads the public job boards of about 100 companies that hire in India, using the [Job Fetch API](job-fetch-api/README.md) in this folder.

To find jobs at more companies, copy `.env.example` to `.env` and add any of these keys:

| Key | Needed? | Where |
|---|---|---|
| `JSEARCH_RAPIDAPI_KEY` | Optional, adds more jobs | JSearch on RapidAPI, free Basic plan |
| `SERPAPI_KEY` | Optional, adds more jobs | serpapi.com, free plan |
| `HUNTER_API_KEY` | Optional | hunter.io, needs a work email |

Restart after you change `.env`.

The agents use your Claude Code login only. A Claude API key is never used, even if `ANTHROPIC_API_KEY` is set on this computer.

### With Docker

A container can't see this computer's Claude Code login. Run `claude setup-token`, put the result in `.env` as `CLAUDE_CODE_OAUTH_TOKEN`, then:

```bash
docker compose up --build
```

To start the separate Job Fetch service with it, see `docker-compose.both.yml`.

## Use it

1. Drop in your resume (PDF).
2. Fill in what you want, or leave fields empty to go by your resume. Click **Search jobs**.
3. Pick jobs from the shortlist. Each one gets its own thread.
4. In the thread, approve the people list, then the resume. You see a score for your current resume and one for the tailored resume. For a job you started earlier, type `@resume score my resume for this job`.
5. Send the drafts yourself, and mark them as sent.
6. Set each job's status (Applied, Interviewing, Rejected, Offer) at the top of its thread. **Tracker > Download Excel** gives you every job, link, contact, date and response in one file. It is a copy: download it again after changes, and edits made in Excel don't come back into Job Hut.

**Found a job yourself?** Open **Paste a job** and paste the whole post. You get, in one go: a review of your current resume against what the job asks for, a tailored resume, and an application email to the address in the post. There are no approval stops, and you still send everything yourself. Marking that email as sent also marks the job as applied.

Everything also works by typing:

| Message | What happens |
|---|---|
| `Hey @scout find me jobs` | Shortlist of 5–8 jobs |
| `Hey @scout go 1, 3` | One thread per picked job |
| `Hey @scout check this job <link>` | Starts a job you found yourself |
| `approved` | The next agent starts |
| `@email sent 1, 2` or `@linkedin sent 1` | Logs what you sent |
| `@email the address of Asha is asha@company.com` | Writes an email to someone whose address you found |
| `@email follow-ups` | Drafts for emails sent 5 or more days ago |
| `@email follow up with Google` | Follow-ups for one company |
| `@prep they replied, interview Friday` | Topics, questions and a plan |
| `@prep mock interview` | One question at a time |

## Is it working, and is my data safe?

Open **Health** in the menu. It shows each part of the app, the background work and recent problems.

- Your data is backed up once a day to `workspace/backups/`, and the newest 7 are kept. `npm run backup` makes one now. To put one back, stop Job Hut and run `npm run restore -- 2026-12-26` with the date you want.
- Once a day Job Hut checks whether your saved jobs are still open, and tells you in the thread when one is gone. It never changes your own status. Many sites don't give a clear answer, and then it says so.

## Rules that the code enforces

The agents are told these rules, and the server also checks them, so a wrong answer can't get around them:

- In a shortlisted job, the next agent can't start until you approve. A job you paste yourself runs straight through. Agents can't start each other.
- Agents have no shell and no file access, and never see your API keys.
- LinkedIn, Indeed, Naukri, Glassdoor and AmbitionBox pages can't be opened.
- @email starts only when somebody has an email address. Otherwise only LinkedIn notes are written.
- A connection note is at most 200 characters, LinkedIn's limit for free accounts, and carries your portfolio link if you saved one.
- An email address is saved only if Hunter returned it or you typed it in the thread. A profile link is saved only if a search showed it.
- Both scores are worked out by code from one requirement table. Each match must quote the resume being scored, the tailored one is scored after it is written, and a skill missing from your real resume stays missing.
- A second score counts how many of the job's exact words each resume contains, the way resume scanners do. Words that are new in the tailored resume are listed for you to check.
- Your LinkedIn and GitHub links must be in every tailored resume.
- A resume must be one page. A number that isn't in your real resume is rejected.
- Every job search includes a remote search.
- A job whose own page or job board says it is gone can't be put on a shortlist.
- At most 2 follow-ups per person, and none after a reply or once a job is interviewing, rejected or offered.

The code can't check every sentence. Read the resume before you approve it.

## Where things are

| Path | What |
|---|---|
| `agents/` | Each agent's instructions, and `ROOM.md` for all of them. Edit freely |
| `scripts/` | Helper scripts. Each one also runs on its own, e.g. `node scripts/tracker.mjs jobs` |
| `server/` | The room: approvals, agents, web server |
| `web/` | The page |
| `job-fetch-api/` | The built-in job fetcher (Node.js), used for every search, and a saved list of YC companies. Ask @scout, e.g. "which YC companies work on payments?" |
| `workspace/` | Your data: `jobs/<company>-<role>/`, `tracker.json`, `room.json`, `jobhut.db` (history), `backups/`. Never committed |

`npm test` runs the tests. `npm run dev` runs the page with live reload next to `npm start`.

## Differences from the plan

- The plan mentions Discord threads and Switch Console. This app replaces both.
- Agents call the scripts through fixed tools instead of typing commands. That is what makes the rules above enforceable.
- The resume text comes straight from the PDF, not from an agent retyping it. You can correct it under **Resume and preferences**.
- Searches repeated within 6 hours reuse the saved result, to protect the free monthly quotas.
