# Job Hut + Job Fetch: plan and status

Last updated 26 December 2026.

## Two applications

```mermaid
flowchart LR
  U[Browser] --> H[Job Hut<br/>Node.js, port 4310]
  H --> W[(workspace files<br/>+ jobhut.db)]
  H --> N[Built-in job fetcher<br/>job-hut/job-fetch-api, Node.js]
  H -. health check today,<br/>jobs in Phase 6 .-> F[Job Fetch<br/>Python, port 8001]
  F --> D[(jobfetch.db)]
```

- **Job Hut** owns the user's side of a job: resume, picks, approvals, drafts, status, history.
- **Job Fetch** (the separate folder `job-fetch-api/` **next to** `job-hut/`) owns companies, sources and job posts. It knows nothing about users.
- They talk over HTTP only. Neither opens the other's database.

## Status

| Phase | What | Status |
|---|---|---|
| 0 | Inspect the repository | Done |
| 1 | Improve Job Hut | Done |
| 2 | Python foundation | Done |
| 3 | Greenhouse, Lever, Ashby in Python, compared with Node.js. Then Workable and career pages | Done. All 13,776 shared jobs were the same as in Node.js. Career pages are off until the user turns them on |
| 4 | Finding companies, permitted job boards, scheduler | Started. Done: updates on chosen days that download only what changed, a table of YC companies, finding careers pages, emails and job boards on their websites. YC's own site is not read: its terms forbid it. Not done: other job boards |
| 5 | Classification, duplicates, freshness, search | Not started |
| 6 | Job Hut searches through Job Fetch, with the built-in fetcher as fallback | Not started |
| 7 | Final checks and retiring the Node.js fetcher | Not started |

## Decisions

| Decision | Why |
|---|---|
| The Python app is its own project, next to `job-hut/` and not inside it | It must work, be downloaded and be published without Job Hut. The folder with the same name *inside* `job-hut/` is the older Node.js fetcher, which stays until Phase 7 |
| Job Hut uses SQLite, built into Node.js 22.13 and newer | One user, one computer, nothing to install |
| `room.json` and `tracker.json` stay the master copy; the database is filled from them | No risky change to existing data, and going back is easy. The database adds the history the files never kept |
| Job Fetch uses SQLAlchemy and Alembic, SQLite by default | Runs without a database server. PostgreSQL is one setting away; the tests pass on both |
| Its web requests use ordinary (not async) database calls | SQLite has no real async mode. FastAPI runs them in threads. Fetching from the internet will be async |
| A failed agent is not started again by itself | Every run uses the user's Claude limit. "Try again" stays one click. Background tasks do retry by themselves, after 2, 10 and 30 minutes |
| Seniority guessed from a title only changes the order | A job is never dropped because of a guess |

## Job Hut's database (`workspace/jobhut.db`)

| Table | Holds |
|---|---|
| `profile_versions` | Every version of the resume text and preferences |
| `jobs`, `stage_history`, `status_history` | Each job, and when its step or status changed |
| `job_documents` | Every version of the job description, research and tailored resume |
| `people` | Contacts per job |
| `messages` | Every message and card |
| `shortlist_items` | Jobs shown, and which were picked |
| `approvals` | What was approved and when. The time is empty for approvals older than this database |
| `outreach`, `outreach_history` | Drafts, sent messages, replies, follow-ups |
| `agent_runs` | Each agent run: result, error, and which run it retried |
| `posting_checks` | Each check whether a job is still open |
| `events`, `task_runs` | Problems, and the state of background work |

Tables change only through numbered files in `server/migrations/`. Job Fetch's tables are described in the README of that project.

## Backup, restore and going back

- A backup is made once a day in `workspace/backups/<date>/`. The newest 7 are kept. They hold personal data, like the rest of `workspace/`.
- `npm run backup` makes one now. `npm run backup -- list` shows them.
- `npm run restore -- <date>` puts one back. Stop Job Hut first. What was there before is kept next to the backups.
- If `room.json`, `tracker.json` or the database is damaged at start, the newest good backup is used and the damaged file is kept.
- **Going back to the version before Phase 1:** use the older code and delete `workspace/jobhut.db*`. The other files kept their format; the only addition is a `posting` note on each job, which older code ignores.
- **Removing Job Fetch:** stop it and take `JOB_FETCH_API_URL` out of `.env`. Job Hut does not need it.
