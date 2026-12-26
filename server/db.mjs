// Opens Job Hut's database, brings it up to date and checks that it is healthy. Node's built-in SQLite, so nothing to install.
import fs from 'node:fs';
import path from 'node:path';
import * as sqlite from 'node:sqlite';

const Database = sqlite.DatabaseSync ?? sqlite.Database; // renamed in newer Node versions
const MIGRATIONS = path.join(import.meta.dirname, 'migrations');
const migrations = () => fs.readdirSync(MIGRATIONS).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort();

export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { try { db.exec('ROLLBACK'); } catch { /* already rolled back */ } throw e; }
}

function migrate(db) {
  const files = migrations();
  const at = db.prepare('PRAGMA user_version').get().user_version;
  if (at > files.length) throw Object.assign(new Error('the database was made by a newer version of Job Hut'), { newer: true });
  files.slice(at).forEach((f, i) => transaction(db, () => {
    db.exec(fs.readFileSync(path.join(MIGRATIONS, f), 'utf8'));
    db.exec(`PRAGMA user_version = ${at + i + 1}`);
  }));
}

export function openDatabase(file) {
  const db = new Database(file);
  try {
    db.exec('PRAGMA busy_timeout = 3000; PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    const [{ quick_check: health }] = db.prepare('PRAGMA quick_check(1)').all();
    if (health !== 'ok') throw new Error(`the database is damaged: ${health}`);
    migrate(db);
    return db;
  } catch (e) { db.close(); throw e; }
}

const damaged = (e) => /damaged|malformed|not a database|corrupt/i.test(e.message);
/**
 * Opens the database. A damaged file is kept under another name, and the newest good backup takes its place.
 * Returns { db, recovered }, where recovered says in words what happened, or null.
 */
export function openOrRecover(file, backups = []) {
  try { return { db: openDatabase(file), recovered: null }; } catch (e) {
    if (!damaged(e)) throw e;
    const aside = `${file}.damaged-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    for (const end of ['', '-wal', '-shm']) if (fs.existsSync(file + end)) fs.renameSync(file + end, aside + end);
    for (const b of backups) {
      try { openDatabaseReadOnly(b).close(); fs.copyFileSync(b, file); return { db: openDatabase(file), recovered: `The database was damaged. It was restored from the backup in ${path.basename(path.dirname(b))}.` }; } catch { fs.rmSync(file, { force: true }); }
    }
    return { db: openDatabase(file), recovered: 'The database was damaged and there was no backup, so a new one was made from your saved files. Older history is lost.' };
  }
}

function openDatabaseReadOnly(file) {
  const db = new Database(file, { readOnly: true });
  try { if (db.prepare('PRAGMA quick_check(1)').get().quick_check !== 'ok') throw new Error('damaged'); return db; } catch (e) { db.close(); throw e; }
}
