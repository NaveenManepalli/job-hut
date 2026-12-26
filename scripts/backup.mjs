// npm run backup               make a backup now (the app may be running)
// npm run backup -- list       show the backups
// npm run restore -- 2026-12-26   put one back (stop the app first)
import net from 'node:net';
import path from 'node:path';
import { dataDir, isMain, loadEnv, print, run } from './lib.mjs';
import { backup, listBackups, restore } from '../server/backup.mjs';
import { openDatabase } from '../server/db.mjs';
import fs from 'node:fs';

const appIsRunning = (port) => new Promise((resolve) => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); resolve(true); }); s.once('error', () => resolve(false)); });

if (isMain(import.meta.url)) run(async () => {
  loadEnv();
  const [command = 'make', day = ''] = process.argv.slice(2);
  const dir = dataDir();
  if (command === 'list') return print(listBackups(dir).join('\n') || 'No backups yet');
  if (command === 'restore') {
    if (await appIsRunning(Number(process.env.PORT) || 4310)) throw new Error('stop Job Hut first, then restore');
    return print(`Restored ${day}. What was there before is kept in workspace/backups/${restore(dir, day)}`);
  }
  if (command !== 'make') throw new Error('use: backup, backup -- list, or restore -- <date>');
  const file = path.join(dir, 'jobhut.db');
  const db = fs.existsSync(file) ? openDatabase(file) : null;
  try { print(`Saved in workspace/backups/${backup(dir, db && { db, copyTo: (f) => db.prepare('VACUUM INTO ?').run(f) })}`); } finally { db?.close(); }
});
