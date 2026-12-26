// Daily copies of the user's data in workspace/backups/, and how to put one back.
import fs from 'node:fs';
import path from 'node:path';

const FILES = ['room.json', 'tracker.json'];
const root = (dir) => path.join(dir, 'backups');
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const good = (file) => { try { JSON.parse(fs.readFileSync(file, 'utf8')); return true; } catch { return false; } };

export const listBackups = (dir) => { try { return fs.readdirSync(root(dir)).filter((d) => DAY.test(d)).sort().reverse(); } catch { return []; } };
export const backupFiles = (dir, name) => listBackups(dir).map((d) => path.join(root(dir), d, name)).filter((f) => fs.existsSync(f));

// PDFs can be made again from the saved HTML, so only the uploaded resume is kept as PDF.
const copyData = (from, to) => {
  for (const f of [...FILES, 'resume.pdf']) if (fs.existsSync(path.join(from, f))) fs.copyFileSync(path.join(from, f), path.join(to, f));
  if (fs.existsSync(path.join(from, 'jobs'))) fs.cpSync(path.join(from, 'jobs'), path.join(to, 'jobs'), { recursive: true });
};

/** One backup per day; a second one on the same day replaces it. Never saves a damaged file over a good copy. */
export function backup(dir, records, { keep = 7 } = {}) {
  for (const f of FILES) if (fs.existsSync(path.join(dir, f)) && !good(path.join(dir, f))) throw new Error(`${f} is damaged, so no backup was made. The older backups are untouched`);
  const now = new Date();
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  const to = path.join(root(dir), day), tmp = path.join(root(dir), `${day}.tmp`);
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  copyData(dir, tmp);
  if (records?.db) records.copyTo(path.join(tmp, 'jobhut.db'));
  fs.rmSync(to, { recursive: true, force: true });
  fs.renameSync(tmp, to);
  for (const old of listBackups(dir).slice(keep)) fs.rmSync(path.join(root(dir), old), { recursive: true, force: true });
  return day;
}

/** Puts a backup back. What is there now is kept in backups/before-restore-<time>. The app must be stopped. */
export function restore(dir, day) {
  const from = path.join(root(dir), day);
  if (!DAY.test(day) || !fs.existsSync(from)) throw new Error(`there is no backup of ${day}. Available: ${listBackups(dir).join(', ') || 'none'}`);
  if (!good(path.join(from, 'room.json'))) throw new Error('that backup has no usable room.json');
  const aside = path.join(root(dir), `before-restore-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.mkdirSync(aside, { recursive: true });
  copyData(dir, aside);
  for (const end of ['', '-wal', '-shm']) { const f = path.join(dir, `jobhut.db${end}`); if (fs.existsSync(f)) fs.renameSync(f, path.join(aside, `jobhut.db${end}`)); }
  if (!fs.existsSync(path.join(from, 'tracker.json'))) fs.rmSync(path.join(dir, 'tracker.json'), { force: true });
  copyData(from, dir);
  if (fs.existsSync(path.join(from, 'jobhut.db'))) fs.copyFileSync(path.join(from, 'jobhut.db'), path.join(dir, 'jobhut.db'));
  return path.basename(aside);
}
