-- Job Hut's own database. Job Hut owns the user's side of a job; it never holds Job Fetch's tables.
CREATE TABLE profile_versions (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('resume', 'preferences', 'suggested')),
  hash TEXT NOT NULL, data TEXT NOT NULL, saved_at TEXT NOT NULL
) STRICT;
CREATE TABLE jobs (
  slug TEXT PRIMARY KEY, company TEXT NOT NULL, title TEXT NOT NULL, location TEXT, url TEXT, salary TEXT,
  stage TEXT NOT NULL, status TEXT, quick INTEGER NOT NULL DEFAULT 0, created_at TEXT, updated_at TEXT NOT NULL,
  posting_state TEXT, posting_detail TEXT, posting_checked_at TEXT,
  job_fetch_id TEXT -- the id of this job in the Job Fetch service, once the two are connected
) STRICT;
CREATE INDEX jobs_url ON jobs (url);
CREATE TABLE stage_history (id INTEGER PRIMARY KEY, slug TEXT NOT NULL REFERENCES jobs (slug), stage TEXT NOT NULL, at TEXT NOT NULL) STRICT;
CREATE TABLE status_history (id INTEGER PRIMARY KEY, slug TEXT NOT NULL REFERENCES jobs (slug), status TEXT NOT NULL, at TEXT NOT NULL) STRICT;
CREATE TABLE posting_checks (id INTEGER PRIMARY KEY, slug TEXT NOT NULL REFERENCES jobs (slug), state TEXT NOT NULL, detail TEXT, at TEXT NOT NULL) STRICT;
CREATE TABLE job_documents (slug TEXT NOT NULL REFERENCES jobs (slug), name TEXT NOT NULL, hash TEXT NOT NULL, content TEXT NOT NULL, saved_at TEXT NOT NULL, PRIMARY KEY (slug, name, hash)) STRICT;
CREATE TABLE people (
  slug TEXT NOT NULL REFERENCES jobs (slug), name TEXT NOT NULL, role TEXT, linkedin TEXT, email TEXT, email_status TEXT, evidence TEXT, note TEXT,
  current INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL, PRIMARY KEY (slug, name)
) STRICT;
CREATE TABLE messages (id TEXT PRIMARY KEY, channel TEXT NOT NULL, sender TEXT, at TEXT NOT NULL, body TEXT NOT NULL, card_type TEXT, card TEXT) STRICT;
CREATE INDEX messages_channel ON messages (channel, at);
CREATE TABLE shortlist_items (
  message_id TEXT NOT NULL, number INTEGER NOT NULL, url TEXT NOT NULL, company TEXT, title TEXT, location TEXT, source TEXT,
  shown_at TEXT NOT NULL, picked INTEGER NOT NULL DEFAULT 0, picked_at TEXT, PRIMARY KEY (message_id, number)
) STRICT;
-- decided_at is empty for approvals made before this database existed: the time was never kept.
CREATE TABLE approvals (message_id TEXT PRIMARY KEY, slug TEXT NOT NULL, kind TEXT NOT NULL, decided_at TEXT) STRICT;
CREATE TABLE outreach (
  id TEXT PRIMARY KEY, slug TEXT NOT NULL, person TEXT NOT NULL, channel TEXT NOT NULL, recipient TEXT, status TEXT NOT NULL,
  created_at TEXT, sent_at TEXT, replied_at TEXT, follow_ups INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE outreach_history (id INTEGER PRIMARY KEY, outreach_id TEXT NOT NULL REFERENCES outreach (id), status TEXT NOT NULL, follow_ups INTEGER NOT NULL, at TEXT NOT NULL) STRICT;
CREATE TABLE agent_runs (
  id TEXT PRIMARY KEY, agent TEXT NOT NULL, channel TEXT NOT NULL, task TEXT, status TEXT NOT NULL,
  queued_at TEXT NOT NULL, started_at TEXT, finished_at TEXT, error TEXT, made TEXT, retry_of TEXT
) STRICT;
CREATE INDEX agent_runs_finished ON agent_runs (finished_at);
CREATE TABLE events (id INTEGER PRIMARY KEY, at TEXT NOT NULL, level TEXT NOT NULL CHECK (level IN ('info', 'warn', 'error')), source TEXT NOT NULL, detail TEXT NOT NULL) STRICT;
CREATE INDEX events_at ON events (at);
CREATE TABLE task_runs (name TEXT PRIMARY KEY, last_run TEXT, last_ok TEXT, error TEXT, failures INTEGER NOT NULL DEFAULT 0) STRICT;
