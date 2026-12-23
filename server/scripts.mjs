// Runs the helper scripts for the agents. No shell, so nothing an agent writes can become a command.
import { execFile } from 'node:child_process';
import path from 'node:path';
import { ROOT } from '../scripts/lib.mjs';

export function script(name, args, { dir, timeout = 90_000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [path.join(ROOT, 'scripts', `${name}.mjs`), ...args.map(String)],
      { cwd: ROOT, timeout, maxBuffer: 20e6, windowsHide: true, env: { ...process.env, JOBHUT_DATA: dir } },
      (err, stdout, stderr) => {
        const notes = stderr.trim();
        if (err) return reject(new Error(notes.replace(/^Error: /, '') || `${name} ${err.killed ? 'timed out' : 'failed'}`));
        let data; try { data = JSON.parse(stdout); } catch { data = stdout.trim(); }
        resolve({ data, notes });
      });
  });
}
