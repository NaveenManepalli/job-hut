// node scripts/refresh-jobs.mjs
// Saves the open jobs of every company in job-fetch-api/companies.json. No key needed.
import { isMain, print, run } from './lib.mjs';
import { jobFetch } from './search-jobs.mjs';

if (isMain(import.meta.url)) run(async () => print(await jobFetch().refresh()));
