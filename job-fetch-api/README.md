# Job Fetch API

Open jobs in India from about 100 companies, in one format. No API key, no sign-up and no npm packages to install.

It reads the public job boards that companies publish with Greenhouse, Lever and Ashby, saves the jobs on your computer, and lets you search them. It is the job search inside [Job Hut](../README.md), and it also works alone.

## Start

You need Node.js 22.12 or newer. Download this folder, open a terminal in it, and run:

```
node cli.mjs serve
```

Then open <http://localhost:4320/jobs?q=backend+engineer&location=Bengaluru>. The first start takes a few seconds to read the job boards. After that they are read again when they are 6 hours old.

## Web API

| Address | Returns |
|---|---|
| `GET /jobs` | Matching jobs, best first |
| `GET /jobs/{id}` | One job with its full description |
| `GET /yc-companies` | Companies funded by Y Combinator: `q`, `category`, `field`, `year`, `email=true`, `careers=true`, `limit`, `page` |
| `GET /companies` | The companies covered, and when each was last read |

Filters for `/jobs`:

| Name | Example | Meaning |
|---|---|---|
| `q` | `react developer` | Role and skills. Add `junior` or `senior` to rank that level first |
| `location` | `Pune` | A city, or `India` |
| `remote` | `true` | Only remote jobs |
| `company` | `Razorpay` | One company |
| `days` | `14` | Posted in the last 14 days |
| `limit`, `page` | `50`, `2` | Up to 100 jobs a page, 20 if left out |

```json
{
  "total": 9, "page": 1, "limit": 1,
  "jobs": [{
    "id": "lever-coupa-0145c259-eeed-4fde-ba34-ce73d4f9718f",
    "title": "Sr. Lead Software Engineer (12+ years) - ROR - 12005",
    "company": "Coupa", "location": "Pune, India", "remote": false, "level": "senior",
    "team": "Coupa Advantage", "salary": null, "postedAt": "2026-12-16T21:37:31.713Z",
    "url": "https://jobs.lever.co/coupa/0145c259-eeed-4fde-ba34-ce73d4f9718f",
    "source": "Coupa careers (Lever)"
  }]
}
```

`level` is `intern`, `entry`, `senior` or `null`, and goes by the title only. Errors come back as `{ "error": "..." }`.

## Use it in JavaScript

```js
import { createJobFetch } from './job-fetch-api/lib/index.mjs';

const jobs = createJobFetch({ dir: './job-data' });
await jobs.refresh();
const { total, jobs: found } = await jobs.search({ query: 'backend engineer', location: 'Pune' });
const full = await jobs.get(found[0].id); // with the description
```

## Add a company

Open the company's careers page. If its job links start with `boards.greenhouse.io`, `job-boards.greenhouse.io`, `jobs.lever.co` or `jobs.ashbyhq.com`, run:

```
node cli.mjs add https://jobs.lever.co/acme --name "Acme"
```

This checks the board and adds it to `companies.json`.

## YC companies

`yc-companies.json` holds 154 companies funded by Y Combinator, mostly older and better known ones: a small part of all of them. The names and descriptions come from Wikidata (CC0), and the careers pages and email addresses from what the companies publish on their own websites (26 December 2026). Missing means not known. YC's own website is not read, because its terms forbid robots and scraping.

```
node cli.mjs yc "payments"
```

Searching it never uses the internet. This list doesn't update itself. The separate Python Job Fetch service keeps it up to date, and Job Hut uses that newer list when `JOB_FETCH_API_URL` is set and the service runs.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `4320` | Port of the web API |
| `HOST` | `127.0.0.1` | This computer only. `0.0.0.0` opens it to your network |
| `JOB_FETCH_DIR` | `job-fetch-data` | Where jobs are saved |
| `JOB_FETCH_KEEP` | `india` | `all` keeps jobs from every country |

If you put it on the internet, run it behind a proxy that limits requests. It has no login and no request limit of its own.

## What it does not do

- It covers only the companies in `companies.json`. Companies that use other hiring systems, such as TCS or Infosys, are not included.
- It does not read LinkedIn, Indeed or Naukri.
- Greenhouse jobs have no salary field here.
- "Remote" with no country is included, because the company did not say who can apply. Check the post.
- If a board can't be read, its last saved jobs are shown for up to 7 days.
