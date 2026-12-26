import { useEffect, useState } from 'react';
import { send } from './api.js';
import { Action } from './ui.jsx';

const PARTS = { app: 'Job Hut', storage: 'Saving files', database: 'History database', backup: 'Backups', agents: 'Agents', schedule: 'Background work', jobFetchApi: 'Job Fetch service' };
const WORD = { ok: 'Working', warn: 'Needs a look', down: 'Not working', off: 'Not used' };
const when = (t) => (t ? new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'not yet');

export function Health() {
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const load = async () => {
    try {
      const res = await fetch('/api/health');
      if (!res.ok) throw new Error();
      setReport(await res.json()); setError('');
    } catch { setError('The health report could not be loaded. Restart Job Hut if it was updated just now.'); }
  };
  useEffect(() => { load(); const t = setInterval(load, 15_000); return () => clearInterval(t); }, []);
  const run = (name) => async () => { try { await send('run-task', { name }); } finally { await load(); } };
  return (
    <main className="page wide">
      <h1>Health</h1>
      <p className="lead">Is everything working, and is your data safe?</p>
      {error && <p className="error" role="alert">{error}</p>}
      {report && <>
        <div className="scroll"><table>
          <thead><tr><th>Part</th><th>State</th><th>Details</th></tr></thead>
          <tbody>{Object.entries(PARTS).map(([k, name]) => <tr key={k}><td>{name}</td><td className={`health ${report.parts[k].state}`}>{WORD[report.parts[k].state]}</td><td>{report.parts[k].detail}</td></tr>)}</tbody>
        </table></div>
        <h2>Background work</h2>
        <div className="scroll"><table>
          <thead><tr><th>Task</th><th>Last worked</th><th>Next</th><th></th></tr></thead>
          <tbody>{report.tasks.map((t) => <tr key={t.name}><td>{t.label}<span className="sub">{t.error || t.result}</span></td><td>{when(t.lastOk)}</td><td>{t.running ? 'running now' : when(t.next)}</td><td><Action className="quiet" done="Done" run={run(t.name)}>Run now</Action></td></tr>)}</tbody>
        </table></div>
        {report.recent.length > 0 && <>
          <h2>Problems in the last 24 hours</h2>
          <ul>{report.recent.map((e, i) => <li key={i}>{when(e.at)} · {e.source}: {e.detail}</li>)}</ul>
        </>}
      </>}
    </main>
  );
}
