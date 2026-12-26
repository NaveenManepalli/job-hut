# Project architecture audit

| | |
|---|---|
| Audited | Job Hut (`job-hut/`) and the package inside it, Job Fetch API (`job-hut/job-fetch-api/`) |
| Date | 26 December 2026 |
| Code version | Working copy on top of commit `24ce8e2`. The Job Fetch API and its connection to Job Hut are **not committed yet** |
| Method | Read the source, ran the 31 automated tests, read all 100 company boards live, called every Job Fetch API route |
| Not tested | JSearch, SerpApi and Hunter were not called, to save quota. The Job Hut server and its agents were not started for this audit |

**Scope note.** The repository has no project named "Job Discovery API". The two parts above are the only job discovery code in it. The intended design used for comparison is the source list in the audit request (P1, P2, P3). That list is not written anywhere in this repository.

**Status words**

| Word | Meaning |
|---|---|
| Implemented | Code exists and does this |
| Partial | Code exists, but covers only some of it |
| Indirect | No connector. Such jobs can only arrive through a search service or an agent's web search |
| Planned | Written in a project document, no code |
| Missing | No code and no plan in the repository |

## 1. Executive summary

Job Hut is a local web app for one job seeker. It finds jobs, researches companies, tailors a resume and drafts messages. The user approves each step and sends everything themselves.

Job discovery has three automatic sources: company job boards (no key), and JSearch and SerpApi (optional keys).

**What the audit found**

- **Company boards work.** Greenhouse, Lever and Ashby are implemented. All 100 listed companies answered, giving 1,673 unique jobs in India or remote.
- **Most of the intended source list is not there.** Workable, individual career pages, Wellfound, Y Combinator, We Work Remotely, Remote OK, Naukri and Foundit have no connector.
- **There is no database.** All data is in JSON, text, HTML and PDF files.
- **Company discovery is manual.** A person adds a company with a command. Nothing finds companies automatically.
- **Role matching is code. Experience, skills and salary filtering is mostly the AI agent's judgement.**
- **Jobs are not checked again after they are shortlisted.** A job that closes later stays in the user's list with no warning.
- **Few junior jobs.** By title, 61 of 1,673 jobs are intern or entry level.

## 2. Business logic

### 2.1 Problem, purpose and users

| Question | Answer from the code |
|---|---|
| Problem | Finding suitable jobs and applying well takes many separate steps |
| Purpose | One local workspace from job search to follow-up. Nothing is sent automatically |
| Main user | One job seeker in India, on their own computer. There are no accounts and no multi-user support |
| Second user | A developer who runs `job-fetch-api` alone and reads jobs from its web API |
| Business model | None in the code: no payments, plans or usage tracking |

### 2.2 How job discovery works

1. The user adds a resume. `@scout` suggests roles, skills, places and experience from it.
2. The user sets preferences and clicks **Search jobs**.
3. `@scout` (a Claude agent) chooses 2 or 3 searches. Code allows at most 5 per request (`server/tools.mjs:31`).
4. Each search asks every available source at the same time and merges the answers (`scripts/search-jobs.mjs:148`).
5. `@scout` reads up to 60 results per search and posts a shortlist of at most 8.
6. The user picks jobs with "go 1, 3". Each opens its own thread.

### 2.3 How sources are prioritised

There is no P1/P2/P3 setting. The order comes from the code:

| Rule | Where |
|---|---|
| All sources are asked together. None waits for another to fail | `scripts/search-jobs.mjs:153` |
| Company boards come first in the list, then JSearch, then SerpApi | `scripts/search-jobs.mjs:152` |
| JSearch and SerpApi are used only when their key is set | `scripts/search-jobs.mjs:150-151` |
| For duplicates, the company's own link and source name win | `scripts/search-jobs.mjs:79-81` |
| Agent web search is used when fewer than 5 good jobs are found | Instruction in `agents/scout.md`, not enforced by code |

### 2.4 Filtering

| Filter | How it works | Status |
|---|---|---|
| Role | Compares title words. The job type must match, so "engineer" does not return "manager". General titles such as "Software Engineer II" stay in, ranked lower | Implemented, `lib/match.mjs:38` |
| Location | City names with old and new spellings, India, or remote | Implemented, `lib/match.mjs:17` |
| Experience | "junior" or "senior" in the query raises or lowers jobs by title. It never removes them. The agent drops the rest by judgement | Partial |
| Skills | Skill words in the query raise the score when found in the title or description. The agent compares with the resume | Partial |
| Salary | Agent instruction only | Partial. 1,665 of 1,673 company board jobs show no salary |
| Date | `days` filter. Job Hut's default of 30 days is not applied to company boards, because a job still listed there is treated as open | Implemented |

The company board search returns the best 25 jobs per search to Job Hut.

### 2.5 Company discovery and board registration

| Step | Status |
|---|---|
| Keep a list of companies | Implemented: `job-fetch-api/companies.json`, 100 entries |
| Add a company from a Greenhouse, Lever or Ashby link | Implemented: `cli.mjs add <link> --name "Name"`. It reads the board before saving |
| Guess a board from a company name | Partial: `scripts/check-posting.mjs:52` tries two spellings to check one job. It does not register the company |
| Find new companies automatically | Missing |
| Add a company in the web page or through the web API | Missing |

### 2.6 Matching, duplicates and verification

**Score for one job** (`lib/match.mjs:38-60`): 2 points, plus up to 10 for role words in the title, plus up to 4 for words in the description, plus or minus 6 when both the query and the title show a level. A query with only general words, such as "software engineer", gives 5 points instead.

**Duplicates are removed in two places:**

| Place | Rule |
|---|---|
| Inside Job Fetch API (`lib/index.mjs:120`) | Same company, title and location |
| Between sources (`scripts/search-jobs.mjs:72`) | Same link, or same company with at least 60% similar titles. Different seniority is never a duplicate. Two jobs from company boards are not merged here |

**Verification:**

| Check | Status |
|---|---|
| Every shortlist link came from a search or a page the agent opened | Implemented, `server/tools.mjs:99-100` |
| A remote search ran first | Implemented, `server/tools.mjs:98` |
| Job is still open, for company boards | Implemented while searching: closed jobs disappear at the next refresh |
| Job is still open, for JSearch, SerpApi and web results | Missing in code. `@scout` can use `check_posting`, but it does not have to |
| Job is still open after a thread is opened | Missing |

### 2.7 What the user gets

A numbered shortlist with company, title, place, salary if known, source, link and a short reason. For each picked job: company research, people to contact, a scored one-page resume PDF, message drafts, a tracker entry and an Excel download.

## 3. Directory tree

```
job-hut/
├── server/                 Web server and workflow
│   ├── index.mjs           Entry point, web routes, hourly job refresh
│   ├── room.mjs            Workflow: stages, approvals, agent queue
│   ├── agents.mjs          Runs one Claude agent for one step
│   ├── tools.mjs           What each agent may do, with checks
│   ├── rules.mjs           Pure rules: stages, scores, blocked sites
│   ├── store.mjs           Saves room.json and job folders
│   ├── scripts.mjs         Runs helper scripts as child processes
│   └── excel.mjs           Excel download
├── scripts/                Helper commands
│   ├── search-jobs.mjs     Joins all job sources
│   ├── refresh-jobs.mjs    Refreshes company boards
│   ├── check-posting.mjs   Reads one job from a board
│   ├── hunter.mjs          Work email lookup
│   ├── tracker.mjs         Outreach and job status
│   ├── links.mjs           Gmail draft links
│   ├── make-pdf.mjs        Resume HTML to PDF
│   └── lib.mjs             Shared helpers
├── job-fetch-api/          Stand-alone job fetcher, no npm packages
│   ├── cli.mjs             serve, refresh, search, add
│   ├── server.mjs          Read-only web API
│   ├── companies.json      Company registry
│   ├── lib/boards.mjs      Greenhouse, Lever and Ashby connectors
│   ├── lib/index.mjs       Refresh, save, search
│   ├── lib/match.mjs       Location, level and score rules
│   ├── lib/text.mjs        Text helpers
│   └── test/               6 tests
├── agents/                 Instructions for the six agents
├── web/src/                React page
├── test/                   25 tests
├── workspace/              User data, not in Git
├── Dockerfile, docker-compose.yml
└── README.md, PLAN.md, job-hunt upgrade plan.md
```

## 4. Architecture

```mermaid
flowchart LR
  B[React page] -- HTTP and live events --> S[Express server<br/>server/index.mjs]
  S --> R[Workflow<br/>room.mjs]
  R --> A[Claude agent<br/>agents.mjs]
  A --> T[Agent tools<br/>tools.mjs]
  R --> ST[(room.json and job folders)]
  T --> ST
  T -- child process --> SJ[search-jobs.mjs]
  S -- start and hourly --> RJ[refresh-jobs.mjs]
  SJ --> JF[Job Fetch library]
  RJ --> JF
  SJ --> P[JSearch, SerpApi]
  JF --> C[(Saved boards)]
  JF --> G[Greenhouse, Lever, Ashby]
  D[Another developer] --> W[Job Fetch web API<br/>started separately] --> JF
```

### 4.1 Entry points

| Command | Starts |
|---|---|
| `npm start` | Job Hut on port 4310 (`server/index.mjs`) |
| `node job-fetch-api/cli.mjs serve` | Job Fetch web API on port 4320 |

Job Hut uses the Job Fetch **library** directly. It does not start or call the Job Fetch web API.

### 4.2 How the parts communicate

| From | To | How |
|---|---|---|
| Browser | Server | HTTP POST for actions, server-sent events for live updates |
| Server | Workflow | Direct function calls |
| Workflow | Agents | Claude Agent SDK, at most 3 at once, 15 minutes each |
| Agents | App data | Only the tools in `server/tools.mjs`. They have no shell or file access |
| Tools | Scripts | Child process. Results as JSON, notes as text |
| Scripts | Job Fetch | JavaScript import |

### 4.3 Background work and schedules

| Task | When | Limits |
|---|---|---|
| Job Hut board refresh | At start, then hourly. Reads boards older than 6 hours | Only while the app runs |
| Refresh inside a search | Boards older than 24 hours | Waits up to 45 seconds |
| Job Fetch web API refresh | At start, then every 30 minutes. Same 6-hour rule | Only while it runs |
| Agent queue | In memory, up to 3 at once | Work lost in a restart is shown with a retry button |

There is no cron job, queue service or operating system scheduler.

### 4.4 Configuration

| Variable | Used by | Default |
|---|---|---|
| `JSEARCH_RAPIDAPI_KEY`, `SERPAPI_KEY` | Job search | Empty: source is skipped |
| `HUNTER_API_KEY` | People research | Empty: email lookup tools are not offered |
| `FAST_MODEL`, `STRONG_MODEL` | Agents | `sonnet`, `opus` |
| `PORT`, `HOST` | Both servers | 4310 or 4320, `127.0.0.1` |
| `JOBHUT_DATA` | Job Hut | `workspace/` |
| `JOB_FETCH_DIR`, `JOB_FETCH_KEEP` | Job Fetch commands | `job-fetch-data`, `india` |
| `CLAUDE_CODE_OAUTH_TOKEN` | Docker only | Empty |

`.env` is loaded by Job Hut, is ignored by Git and Docker builds, and its search and Hunter keys are removed from the agents' environment (`server/agents.mjs:87`).

## 5. Job acquisition

### 5.1 Status matrix

| Priority | Source | Status | File |
|---|---|---|---|
| P1 | Greenhouse | **Implemented**, 63 companies, live check passed | `job-fetch-api/lib/boards.mjs:18` |
| P1 | Lever | **Implemented**, 16 companies, live check passed. EU boards not supported in the collector | `job-fetch-api/lib/boards.mjs:26` |
| P1 | Ashby | **Implemented**, 21 companies, live check passed | `job-fetch-api/lib/boards.mjs:41` |
| P1 | Workable | **Missing** | None |
| P1 | Individual career pages | **Indirect**: an agent can open a page. No automatic collection | `WebFetch` in `server/agents.mjs:98` |
| P2 | Wellfound | **Indirect** | None |
| P2 | Y Combinator | **Indirect** | None |
| P2 | We Work Remotely | **Indirect** | None |
| P2 | Remote OK | **Indirect**. Mentioned in the upgrade plan and left out on purpose, because it had almost no jobs in India | None |
| P3 | Naukri | **Indirect, and opening its pages is blocked on purpose** | `server/rules.mjs:14` |
| P3 | Foundit | **Indirect** | None |
| Extra | JSearch (RapidAPI) | **Implemented**, optional key. Last used successfully earlier on the audit day | `scripts/search-jobs.mjs:101` |
| Extra | SerpApi (Google Jobs) | **Implemented**, optional key. Last used successfully earlier on the audit day | `scripts/search-jobs.mjs:122` |

Only the sources marked Implemented have request code. The rest have no endpoint, sign-in, error handling or rate limit to report.

### 5.2 Implemented connectors

| | Greenhouse | Lever | Ashby |
|---|---|---|---|
| Method | `GET boards-api.greenhouse.io/v1/boards/{slug}/jobs` | `GET api.lever.co/v0/postings/{slug}?mode=json` | `GET api.ashbyhq.com/posting-api/job-board/{slug}?includeCompensation=true` |
| Sign-in | None | None | None |
| Description | Second request per job, only when needed, then saved | In the list | In the list |
| Salary | Never filled | When published | When published |
| Requests at once | 8 | 5 | 6 |
| Unlisted jobs | Not applicable | Not applicable | Skipped |

**Shared handling:** 20-second timeout per request. A failed board keeps its last saved jobs, is tried again after 30 minutes at the earliest, and is left out of results after 7 days without a successful read. The error appears in `/companies`. There is no automatic retry within one refresh, and no special handling of HTTP 429 or `Retry-After`.

| | JSearch | SerpApi |
|---|---|---|
| Method | `GET jsearch.p.rapidapi.com/search-v2` | `GET serpapi.com/search.json`, `engine=google_jobs` |
| Sign-in | Key in a header | Key in the address, as SerpApi requires. Error messages never show the address |
| Pages | Up to 2 per search | Up to 2 per search |
| Errors | Clear messages for 401, 402, 403, 404 and 429. If page 2 fails, page 1 is kept | Same |
| Quota protection | Same search reused for 6 hours | Same |

### 5.3 Reading one job

`scripts/check-posting.mjs` reads a single Greenhouse, Lever or Ashby job by link, or by company and title. It supports Lever EU. It is a separate implementation from the collector.

## 6. External API configuration

| Check | Result |
|---|---|
| Endpoints centralised | **Partial.** Collector endpoints are in one file. The same three providers are repeated in `check-posting.mjs` |
| Provider settings separate from request logic | **Partial.** The `BOARDS` table separates them in the collector. JSearch, SerpApi and Hunter mix address, parameters and logic |
| Reusable HTTP client | **Partial.** Two `getJson` functions exist, with different timeouts and errors: `scripts/lib.mjs:36` and `job-fetch-api/lib/boards.mjs:10` |
| Company board names stored separately | **Yes**, in `companies.json` |
| Secrets in environment variables | **Yes.** No key was found in the source |

**Hardcoded external addresses**

| Provider | Files |
|---|---|
| Greenhouse | `lib/boards.mjs:20,24` and `scripts/check-posting.mjs:30,47` (**duplicated**) |
| Lever | `lib/boards.mjs:28` and `scripts/check-posting.mjs:31,47` (**duplicated**) |
| Ashby | `lib/boards.mjs:43` and `scripts/check-posting.mjs:32` (**duplicated**) |
| JSearch | `scripts/search-jobs.mjs:107` |
| SerpApi | `scripts/search-jobs.mjs:128` |
| Hunter | `scripts/hunter.mjs:9` |
| Gmail compose link | `scripts/links.mjs:5` |

Fixed public addresses in code are normal. The duplication is the maintenance risk.

## 7. Data and storage

**There is no database, so there are no tables, foreign keys, models or migrations.** Files are linked by names and ids.

### 7.1 Files and relationships

```mermaid
erDiagram
  COMPANY ||--o| SAVED_BOARD : "board + slug"
  SAVED_BOARD ||--o{ JOB : contains
  JOB ||--o| DESCRIPTION : "job id"
  SHORTLIST_JOB |o--o| THREAD : "url"
  JOB |o--o{ SHORTLIST_JOB : "url"
  THREAD ||--|| JOB_FOLDER : "slug"
  THREAD ||--o{ TRACKER_ENTRY : "slug"
  THREAD ||--o{ MESSAGE : "slug"
```

| File in `workspace/` | Content |
|---|---|
| `room.json` | Resume text, preferences, threads, messages, running work |
| `tracker.json` | Outreach entries and a status per job |
| `jobs/<slug>/` | `job.md`, `research.md`, `people.json`, resume HTML and PDF |
| `cache/job-fetch/india/<board>-<slug>.json` | Saved jobs of one company |
| `cache/job-fetch/descriptions/` | Greenhouse descriptions |
| `cache/searches/`, `cache/descriptions/` | Saved searches and descriptions |

At the time of the audit, the real `workspace/` had no `cache/job-fetch` folder yet. It is created when Job Hut is next started or searches.

### 7.2 Job record

| Field | Type | Note |
|---|---|---|
| `id` | text | `<board>-<slug>-<provider id>` |
| `title`, `company`, `url`, `source` | text | Always present |
| `locations` | list | Joined into `location` in results |
| `remote` | yes/no | |
| `country`, `team`, `salary`, `postedAt` | text or null | `country` is not in the API answer |
| `description` | text | Lever and Ashby. Greenhouse saves it separately |
| `level` | text or null | Worked out from the title on each search, not saved |

Saved board file: `{ fetchedAt, triedAt, jobs, error? }`

### 7.3 Registries

- **Company registry** (`companies.json`): `{ name, board, slug }`. There is no website, industry, city, status or date added.
- **Source registry: missing as data.** The nearest thing is the `BOARDS` table in code. Sources cannot be switched on, off or reordered in configuration.

### 7.4 From raw data to a job record

Provider answer → `rows` takes the list → `map` renames fields → jobs without id, title or an `https` link are dropped → company name and id are added → only jobs open to India are kept → saved to file. JSearch and SerpApi use their own converters (`scripts/search-jobs.mjs:41-53`).

**The raw answer is not saved**, so a conversion mistake can only be fixed by reading the board again.

### 7.5 Freshness and availability

| Question | Answer |
|---|---|
| When was a board read? | `fetchedAt`, shown as `readAt` in `/companies` |
| How is a closed job noticed? | It is missing from the next read and disappears |
| Is there a closed date or history? | No |
| When was a job first seen? | Not saved. `postedAt` comes from the provider |
| Are old posts shown? | Yes. 682 of 1,673 open jobs were posted more than 90 days ago |

## 8. API inventory

### 8.1 Job Fetch API (port 4320)

No sign-in. Open to any website (CORS `*`). Read only. All four routes were called in this audit and worked.

| Method and URL | Parameters | Response | Purpose |
|---|---|---|---|
| `GET /` | None | `{ name, use, example }` | Help |
| `GET /jobs` | `q`, `location`, `remote=true`, `company`, `days` 1–365, `limit` 1–100, `page` | `{ total, page, limit, jobs[] }` | Search |
| `GET /jobs/{id}` | Job id | One job with `description` | Details |
| `GET /companies` | None | `{ companies: [{ name, board, slug, jobs, readAt, error }] }` | Coverage and health |

Errors are `{ error }` with 400, 404, 405 or 500.

### 8.2 Job Hut (port 4310)

Used by its own page, on this computer only. POST routes return `{ ok: true }` or `{ error }`. All are implemented. Automated tests cover the workflow and access rules, but not every route one by one.

| Method and URL | Input | Purpose |
|---|---|---|
| `GET /api/state` | None | Full app state, and which keys are set (yes or no only) |
| `GET /api/events` | None | Live updates |
| `POST /api/resume` | PDF up to 10 MB, `?name=` | Add resume |
| `POST /api/resume-text` | `text` | Correct resume text |
| `POST /api/preferences` | Roles, skills, locations, experience, industries, salary, portfolio | Save preferences |
| `POST /api/find` | `preferences` (optional) | **Start a job search** |
| `POST /api/messages` | `channel`, `text` | Talk to an agent |
| `POST /api/quick` | `text` | Paste a job |
| `POST /api/approve` | `slug`, `messageId`, `remove[]` | Approve people or resume |
| `POST /api/sent` | `messageId` | Mark as sent |
| `POST /api/replied` | `entryId` | Mark as replied |
| `POST /api/job-status` | `slug`, `status` | Applied, interviewing, rejected, offer |
| `POST /api/confirm-follow-up` | None | Confirm an early follow-up |
| `POST /api/retry` | `messageId` | Retry failed work |
| `POST /api/stop` | `runId` | Stop an agent |
| `GET /api/resume.pdf` | None | Original resume |
| `GET /api/jobs/{slug}/resume.pdf` | `slug` | Tailored resume |
| `GET /api/tracker.xlsx` | None | Excel download |

`POST /api/find` returns before the search ends. Results arrive through live updates.

## 9. Technology stack

| Area | Actual choice |
|---|---|
| Language | JavaScript (ES modules), Node.js 22.12 or newer |
| Web server | Express 5.3 for Job Hut, Node's own `http` for Job Fetch |
| Page | React 19.3, Vite 8.4, react-markdown 10.1 |
| AI | Claude Agent SDK 0.3.357 with the user's Claude Code login |
| Input checks | Zod 4.6 for agent tools |
| Database | None, files only |
| HTTP client | Node's own `fetch` |
| Browser automation | Puppeteer 26.3, **only to make resume PDFs, not for scraping** |
| Files | unpdf 3.1 (read PDF), write-excel-file 4.1 |
| Scheduler | `setInterval` |
| Tests | Node's own test runner, 31 tests |
| Deployment | `npm start`, or Docker. No CI pipeline and no hosted version |

`@anthropic-ai/sdk` and `@modelcontextprotocol/sdk` are listed in `package.json` but are not imported by the project's own code.

## 10. Execution flows

### A. Application startup

1. Load `.env`, if there is one.
2. Read `room.json`, or start empty. Show unfinished work with a retry button.
3. Read the links from an older saved resume, if they are missing.
4. Start the board refresh in a child process and repeat it hourly.
5. Listen on `127.0.0.1:4310`.

### B. A user searches for jobs

1. The page calls `POST /api/find`. The server saves the preferences and queues `@scout`.
2. `@scout` gets the resume, preferences and existing threads, then calls `search_jobs`.
3. `search-jobs.mjs` returns a saved answer if the same search ran within 6 hours.
4. Otherwise it asks company boards, JSearch and SerpApi together. One failing source does not stop the others.
5. Results are filtered, merged and saved.
6. `@scout` calls `post_shortlist`. Code checks the links and that a remote search ran.
7. The shortlist appears on the page. The user picks, and a thread opens.

### C. Background job acquisition

1. Find boards older than 6 hours. Stop if there are none.
2. Take a lock, so two programs do not download the same boards.
3. Read Greenhouse, Lever and Ashby at the same time, within each one's limit.
4. Replace each company's saved file in one step. On an error, keep the old jobs.
5. Delete descriptions of closed jobs and release the lock.

### D. Company registration

1. A person finds a careers link and runs `cli.mjs add <link> --name "Name"`.
2. The link gives the provider and board name. Other sites are refused.
3. The board is read once to prove that it works.
4. The company is added to `companies.json` in alphabetical order.
5. Its jobs are saved at the next refresh. A running web API must be restarted, because it reads the list only at start.

Automatic discovery before step 1 does not exist.

### E. ATS request and normalisation

1. `fetchBoard` builds the address from the provider and board name.
2. `getJson` sends the request with a 20-second limit.
3. `rows` and `map` convert the answer (section 7.4).
4. `openToIndia` keeps jobs in India, jobs open worldwide or to Asia, and remote jobs with no country.
5. The result is saved. Searching reads the saved files. Job Hut first re-reads any board older than 24 hours, and Greenhouse descriptions are fetched when needed.

## 11. Gaps

### 11.1 Missing or incomplete

| Gap | Effect | Priority |
|---|---|---|
| Few junior roles and local employers | A real no-key test for a junior profile in Chennai gave 5 jobs, all from web search, none from the 100 boards | High |
| No re-check of shortlisted and saved jobs | The user may prepare an application for a closed job | High |
| No Workable or general career page connector | Many companies cannot be added | High |
| No P2 or P3 connectors | Startup, remote and Indian job board listings arrive only indirectly | Medium |
| No automatic company discovery | The list grows only by hand | Medium |
| No source registry | Sources cannot be switched or ordered without editing code | Medium |

### 11.2 Correctness

| Finding | Where |
|---|---|
| The word "new" in a title counts as entry level: "Software Engineer, New Products" | `lib/match.mjs:31` |
| "Lead" and "manager" always count as senior: "Lead Generation Executive" | `lib/match.mjs:30` |
| A saved Greenhouse description is not updated if the company edits the job | `lib/index.mjs:98` |
| Two real openings with the same company, title and place show as one in search | `lib/index.mjs:120` |
| Lever EU works for one job but not in the collector | `lib/boards.mjs:28,72` |
| A search saved while one source was failing is reused for 6 hours | `scripts/search-jobs.mjs:179` |

### 11.3 Duplicate responsibilities and coupling

- Board requests and conversion exist in both `check-posting.mjs` and `boards.mjs`.
- City lists exist in both `search-jobs.mjs` and `match.mjs`. Remote detection is written in several places.
- Two HTTP helpers and two file locks do similar work.
- `search-jobs.mjs` holds connectors, merging, caching and the command in one file.
- Scripts import files inside `job-fetch-api/lib` directly, so the package's file names cannot change freely.

### 11.4 Hardcoded values

India and its city list, refresh ages, timeouts, requests at once, 25 results per search, the 7-day limit and the score weights are all fixed in code. This is reasonable for one user, but supporting another country needs a code change.

### 11.5 Security and configuration

| Finding | Level |
|---|---|
| Job Fetch has no sign-in or request limit. This is safe on `127.0.0.1`, but not if put on the internet as it is | Medium, only if hosted |
| Job Hut has no sign-in and relies on local-only access and address checks. It must not be hosted publicly | Medium, only if hosted |
| Personal data in `workspace/` is not encrypted | Low, on the user's own computer |
| `job-fetch-api` has no licence, so other developers have no clear permission to use it | Medium for sharing |
| Git has older versions of some files staged. A plain `git commit` would save a mix of old and new code | Medium, before the next commit |
| `PLAN.md` still describes JSearch and SerpApi as the main source | Low |

Good practice already in place: secrets stay out of Git, agents have no shell, blocked sites are enforced in code, private addresses are refused, and POST requests from other websites are rejected.

### 11.6 Scale and maintenance

- Every search reads all saved jobs. This is fast with 1,673 jobs, but memory use grows with the list.
- `room.json` is rewritten in full on each change, and grows with every message.
- `cache/searches` and `cache/descriptions` are never cleaned up.
- Refresh stops when the app is closed.
- No CI runs the tests automatically, and no test warns when a provider changes its format.

These are acceptable for a local, single-user app. They matter only if it becomes a shared service.

## 12. Recommended roadmap

Keep the parts that work: the three connectors, the shared job format, merging, the approval steps and file storage for local use.

| Step | Work | Why |
|---|---|---|
| 1 | Fix the level rules and re-check a job before the shortlist and before applying | Small changes, direct benefit |
| 2 | Add companies that hire juniors in Indian cities. Use one set of connectors for collecting and checking | Fixes the biggest result gap |
| 3 | Add Workable, then a reader for structured job data on company career pages | Covers more employers without a key |
| 4 | Move source settings into one registry: name, priority, on or off, limits | Makes P1, P2 and P3 real settings |
| 5 | Check access and terms for Remote OK, We Work Remotely, Y Combinator and Wellfound. Build only what is allowed and useful in India | Avoids work on blocked sources |
| 6 | Suggest new companies from JSearch, SerpApi and pasted jobs, for a person to approve | Grows the list |
| 7 | Add a licence, CI and cache clean-up. Add request limits and a database **only if** the API will be hosted | Prepares for other developers |

Naukri and Foundit should stay indirect unless they offer permitted access. Opening Naukri pages is currently blocked as a project rule.

## 13. Working today and still to do

| Working today | Still to be implemented |
|---|---|
| Greenhouse, Lever and Ashby for 100 companies, without a key | Workable and career page connectors |
| Optional JSearch and SerpApi | Wellfound, Y Combinator, We Work Remotely, Remote OK, Naukri and Foundit connectors |
| One job format, search, ranking and duplicate removal | Stronger experience, skills and salary filters in code |
| Hourly refresh while the app runs | Re-checking saved jobs, and job history |
| Adding a company by command | Automatic company discovery, and adding companies in the page |
| Stand-alone read-only web API with 4 routes | Licence, request limits and hosting |
| Full workflow from shortlist to resume, drafts and tracker | Source registry, and a database if it is ever shared |
