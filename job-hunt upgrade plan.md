# Job Hunt upgrade plan

Job Hut depends on two separate things:

1. **Job search**: our own Job Fetch API (no key), plus JSearch and SerpApi if you add their keys.
2. **Claude Code login**: does the thinking and writing.

This note explains how each part works today, when it stops, and what we can upgrade.

# Part 1: Job search keys

## What each key does

| Key | Name in `.env` | What it does | Free limit per month |
|---|---|---|---|
| JSearch (RapidAPI) | `JSEARCH_RAPIDAPI_KEY` | Finds jobs posted online | About 100 requests (check your RapidAPI page) |
| SerpApi | `SERPAPI_KEY` | Reads Google's job results | 250 searches, at most 50 an hour |

- Both bring jobs that sites like LinkedIn, Indeed, Naukri and company pages have already posted.
- Job Hut asks both together, joins the results and removes duplicates.
- Both keys are now optional. Job Hut's own Job Fetch API searches about 100 companies without a key. The keys add jobs from other companies.

## How the limit gets used

- One "find me jobs" request normally runs 2 or 3 searches.
- Each search uses up to 2 requests from each service.
- So one "find me jobs" uses about **4 to 6 requests from each key**.
- Repeating the same search within 6 hours uses the saved result and costs nothing.

## What happens when a limit ends

| Situation | Job search |
|---|---|
| Both keys have limit left | Works fully |
| One key reaches its limit | Still works with the other key, but may find fewer jobs |
| **Both keys reach their limit** | **Still works with the Job Fetch API, but finds fewer jobs** |
| Both keys are missing or wrong in `.env` | Still works with the Job Fetch API, but finds fewer jobs |

**Job search now stops only when there is no internet, or when the Claude login that @scout uses has stopped (Part 2).**

## What still works without the keys

- Job search in the companies on our list
- Paste a job
- Resume review, scores and the tailored resume
- Emails and LinkedIn notes
- Company research and interview prep
- Tracker and Excel download
- All jobs and data already saved

## What to do when both key limits end

1. Find a job yourself and use **Paste a job**.
2. Keep working on the jobs already in your list.
3. Wait for the monthly reset, or move to a paid plan (from about $25 a month).

## Keep the keys safe

- Keep them only in the `.env` file, one per line: `NAME=key`.
- Never share them, put them on GitHub or show them in a screenshot.
- If a key is seen by someone else, make a new one on the service's website and replace it in `.env`.
- Restart Job Hut after changing `.env`.

# Part 2: Claude Code login

Emails, LinkedIn notes and resume tailoring are written by Claude, using the Claude Code login on this computer. There is no Claude API key, and the job search keys are not used for this work.

## Who does what

| Work | Who does it |
|---|---|
| Finding job listings | Our Job Fetch API, plus JSearch and SerpApi if they have a key |
| Picking the best 5 to 8 jobs | Claude |
| Company research and finding people | Claude, with its own web search |
| Reviewing and tailoring the resume | Claude |
| Emails, LinkedIn notes and interview prep | Claude |
| Making the PDF, calculating scores, Gmail links, tracker and Excel | Job Hut's own code (no key, no Claude) |

For the scores, Claude judges each job requirement and the code works out the percentage.

## When the Claude part stops

| Situation | What happens |
|---|---|
| Claude usage limit ends | All agents stop until it resets. This includes @scout, so there is no job shortlist either |
| Logged out of Claude Code | All agents stop until you log in again |

Saved jobs, finished resumes, the tracker and the Excel download still work.

## What Claude sees

The resume text and the job details are sent to Claude to do this work. They are not processed only on this computer.

# Part 3: Upgrade plan

Goal: depend less on the job search keys and on Claude. Step 1 is built. The rest is not.

| Step | Upgrade | What it gives | What to know |
|---|---|---|---|
| 1 (**done**) | Job Fetch API: reads the job boards of about 100 companies (Greenhouse, Lever, Ashby) without a key | Job search works with no key and no monthly limit | Covers only the companies on the list. Few junior jobs. Remote job feeds were left out: they had almost no jobs in India |
| 2 | Keep JSearch and SerpApi as extra sources | Wide search across LinkedIn, Indeed and Naukri listings | Monthly limits stay |
| 3 | Keep Claude for resumes and emails | Best quality where it matters most | Claude usage limit stays |
| 4 | Try a free AI model on this computer (Ollama) as an on/off setting | Works without Claude | Slower and weaker writing on this laptop (4 GB graphics memory). Web research needs a replacement |

Compare the local model with Claude on one real job before switching.

*Limits and prices were checked in December 2026 and can change.*
