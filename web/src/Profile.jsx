import { useState } from 'react';
import { send } from './api.js';
import { Action, AGENTS, Chips } from './ui.jsx';
import { Mascot } from './Mascot.jsx';

export function ResumeDrop({ compact }) {
  const [over, setOver] = useState(false);
  const [state, setState] = useState({});
  const upload = async (file) => {
    if (!file) return;
    if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) return setState({ error: 'Your resume needs to be a PDF.' });
    setState({ busy: true });
    try { await send(`resume?name=${encodeURIComponent(file.name)}`, file); setState({}); } catch (e) { setState({ error: e.message }); }
  };
  return (
    <label className={`drop${over ? ' over' : ''}${compact ? ' compact' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); upload(e.dataTransfer.files[0]); }}>
      <input type="file" accept="application/pdf,.pdf" disabled={state.busy} onChange={(e) => { upload(e.target.files[0]); e.target.value = ''; }} />
      <strong>{state.busy ? 'Reading your resume…' : compact ? 'Replace with a new PDF' : 'Drop your resume here'}</strong>
      {!compact && <span>PDF, up to 10 MB. Or click to choose a file.</span>}
      {state.error && <span className="error" role="alert">{state.error}</span>}
    </label>
  );
}

export const Welcome = () => (
  <main className="welcome">
    <ul className="crew">{Object.entries(AGENTS).map(([k, a]) => <li key={k}><Mascot who={k} size={72} /><strong>{a.name}</strong></li>)}</ul>
    <h1>Meet your crew. They need your resume.</h1>
    <p>Six agents find jobs, research companies, tailor your resume and draft messages. You approve every step, and nothing is ever sent for you.</p>
    <ResumeDrop />
    <p className="hint">Your files stay in this project's workspace folder. The agents read the text through Claude to do their work.</p>
  </main>
);

const EXPERIENCE = ['Fresher', '0–1 years', '1–3 years', '3–5 years', '5–8 years', '8–12 years', '12+ years'];
const OPTIONS = {
  roles: ['Full Stack Developer', 'Backend Engineer', 'Frontend Developer', 'Java Developer', 'Mobile Developer'],
  locations: ['Remote', 'Bengaluru', 'Hyderabad', 'Chennai', 'Pune', 'Mumbai', 'Gurugram', 'Noida'],
  industries: ['Fintech', 'SaaS', 'E-commerce', 'Healthcare', 'EdTech', 'AI', 'Gaming'],
};

export function Preferences({ state, onSearch }) {
  const { preferences, suggested, resume } = state.room;
  const [p, setP] = useState({ roles: [], skills: [], locations: [], experience: '', industries: [], minSalary: '', portfolio: '', ...preferences });
  const set = (k) => (v) => setP((old) => ({ ...old, [k]: v }));
  const pick = (k) => (suggested?.[k]?.length ? suggested[k] : OPTIONS[k] || []);
  const reading = !suggested && state.runs.some((r) => r.agent === 'scout');
  const noKeys = !state.keys.jsearch && !state.keys.serpapi;
  const [text, setText] = useState(null);
  return (
    <main className="page">
      <h1>What are you looking for?</h1>
      <p className="lead">Leave anything empty and @scout goes by your resume. Remote jobs are always searched too.</p>
      {noKeys && <p className="notice">No job search key is set, so @scout can only use a basic web search. Add <code>JSEARCH_RAPIDAPI_KEY</code> or <code>SERPAPI_KEY</code> to the <code>.env</code> file and restart.</p>}
      <form onSubmit={(e) => e.preventDefault()}>
        <Chips label="Roles" value={p.roles} onChange={set('roles')} options={pick('roles')} placeholder="Type a role and press Enter" />
        <Chips label="Skills" value={p.skills} onChange={set('skills')} options={pick('skills')} placeholder="Type a skill and press Enter" hint={reading ? '@scout is reading your resume and will suggest some.' : null} />
        <Chips label="Locations" value={p.locations} onChange={set('locations')} options={[...new Set([...pick('locations'), ...OPTIONS.locations])]} placeholder="Type a city and press Enter" />
        <div className="field">
          <label htmlFor="f-exp">Experience</label>
          <select id="f-exp" value={p.experience} onChange={(e) => set('experience')(e.target.value)}>
            <option value="">{suggested?.experience ? `From resume: ${suggested.experience}` : 'Go by my resume'}</option>
            {[...new Set([p.experience, ...EXPERIENCE])].filter(Boolean).map((x) => <option key={x}>{x}</option>)}
          </select>
        </div>
        <Chips label="Industries I like" value={p.industries} onChange={set('industries')} options={OPTIONS.industries} placeholder="Any industry" />
        <div className="field">
          <label htmlFor="f-sal">Minimum salary (optional)</label>
          <input id="f-sal" value={p.minSalary} onChange={(e) => set('minSalary')(e.target.value)} placeholder="e.g. ₹18 LPA" />
        </div>
        <div className="field">
          <label htmlFor="f-port">Portfolio link (optional)</label>
          <input id="f-port" type="text" inputMode="url" value={p.portfolio} onChange={(e) => set('portfolio')(e.target.value)} placeholder="e.g. https://yourname.com" />
          <p className="hint">@linkedin puts this in every connection note.</p>
        </div>
        <div className="buttons">
          <Action className="primary" run={async () => { await send('find', { preferences: p }); onSearch(); }}>Search jobs</Action>
          <Action done="Saved" run={() => send('preferences', p)}>Save only</Action>
        </div>
      </form>
      <section className="resume-box">
        <h2>Your resume</h2>
        <p><a href="/api/resume.pdf" target="_blank" rel="noreferrer">{resume.fileName}</a> · {resume.pages} page{resume.pages === 1 ? '' : 's'}</p>
        <ResumeDrop compact />
        {text === null ? <button type="button" className="quiet" onClick={() => setText(resume.text)}>Check the text the agents read</button> : (
          <>
            <label htmlFor="f-text">This text is the only source of truth about you. Fix anything the PDF reader got wrong.</label>
            <textarea id="f-text" rows={18} value={text} onChange={(e) => setText(e.target.value)} />
            <div className="buttons"><Action className="primary" run={async () => { await send('resume-text', { text }); setText(null); }}>Save text</Action><button type="button" onClick={() => setText(null)}>Cancel</button></div>
          </>
        )}
      </section>
    </main>
  );
}
