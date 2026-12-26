import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { send, useRoom } from './api.js';
import { Action, AGENTS, Avatar, Text } from './ui.jsx';
import { Card } from './Cards.jsx';
import { Preferences, Welcome } from './Profile.jsx';
import { Health } from './Health.jsx';
import './styles.css';

const STEPS = [['research', 'Research'], ['people', 'Approve people'], ['resume', 'Resume'], ['resume_review', 'Approve resume'], ['outreach', 'Drafts'], ['sending', 'Send']];
const QUICK = STEPS.filter(([k]) => ['resume', 'outreach', 'sending'].includes(k));
const stageAt = (s) => STEPS.findIndex(([k]) => k === s);
const STATUS = { applied: 'Applied', interviewing: 'Interviewing', rejected: 'Rejected', offer: 'Offer' };
const POSTING = { open: 'Still listed on the company board', closed: 'This job looks closed', unknown: 'Could not tell if it is still open' };
const needsYou = (t) => t.stage === 'people' || t.stage === 'resume_review';
const label = (t, state) => STATUS[state.tracker.jobs[t.slug]?.status] || (state.runs.some((r) => r.channel === t.slug) ? 'Working…' : needsYou(t) ? 'Needs your approval' : t.stage === 'sending' ? 'Ready to send' : STEPS[stageAt(t.stage)][1]);

function useView() {
  const read = () => decodeURIComponent(location.hash.slice(1));
  const [view, setView] = useState(read);
  useEffect(() => { const f = () => setView(read()); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  return [view, (v) => { location.hash = v; }];
}

function Sidebar({ state, view, go }) {
  const threads = Object.values(state.threads).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const item = (id, children) => <button type="button" key={id} className="nav" aria-current={view === id ? 'page' : undefined} onClick={() => go(id)}>{children}</button>;
  return (
    <nav className="side" aria-label="Rooms">
      <p className="brand">Job Hut</p>
      {item('main', 'Main channel')}
      {item('paste', 'Paste a job')}
      {item('profile', 'Resume and preferences')}
      {item('tracker', 'Tracker')}
      {item('health', 'Health')}
      <h2>Jobs</h2>
      {threads.map((t) => item(t.slug, <><span className="job-name">{t.company}<span className="sub">{t.title}</span></span><span className={`state${needsYou(t) && !state.runs.some((r) => r.channel === t.slug) ? ' you' : ''}`}>{label(t, state)}</span></>))}
      {!threads.length && <p className="hint pad">Each job you pick gets its own thread here.</p>}
      <h2 className="agents-title">Agents</h2>
      <ul className="agents">{Object.entries(AGENTS).map(([k, a]) => { const busy = state.runs.some((r) => r.agent === k && r.status === 'working'); return <li key={k} className={busy ? 'busy' : ''}><Avatar who={k} busy={busy} /><span>@{k}<span className="sub">{busy ? 'Working…' : a.job}</span></span></li>; })}</ul>
    </nav>
  );
}

function Message({ m, state, go }) {
  const who = m.from;
  const time = <time dateTime={m.at}>{new Date(m.at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</time>;
  if (who === 'room') return <div className={`msg note${m.tone === 'error' ? ' bad' : ''}`}><Text>{m.text}</Text>{m.retry && <Action run={() => send('retry', { messageId: m.id })}>Try again</Action>}</div>;
  return (
    <article className="msg">
      <Avatar who={who} />
      <div className="grow">
        <p className="who"><strong>{who === 'you' ? 'You' : AGENTS[who].name}</strong>{time}</p>
        {m.text && (who === 'you' ? <p className="body">{m.text}</p> : <Text>{m.text}</Text>)}
        {m.link && <button type="button" onClick={() => go(m.link)}>Open thread</button>}
        {m.card && <Card message={m} channel={m.channel} state={state} />}
      </div>
    </article>
  );
}

function Composer({ channel, thread, scored }) {
  const unscored = thread && !scored && ['resume_review', 'outreach', 'sending'].includes(thread.stage);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!text.trim() || busy) return;
    setBusy(true); setError('');
    try { await send('messages', { channel, text }); setText(''); } catch (e) { setError(e.message); }
    setBusy(false);
  };
  const quick = unscored ? ['@resume score my resume for this job'] : thread ? (thread.stage === 'sending' ? ['@prep they replied, interview Friday', '@prep mock interview', '@email follow-ups'] : []) : ['@scout find me jobs', '@email follow-ups'];
  return (
    <form className="composer" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      {!text && quick.length > 0 && <div className="options">{quick.map((q) => <button type="button" className="chip" key={q} onClick={() => setText(q)}>{q}</button>)}</div>}
      <div className="row">
        <textarea aria-label="Message" rows={Math.min(8, text.split('\n').length)} value={text} onChange={(e) => setText(e.target.value)}
          placeholder={thread ? 'Reply, or ask for a change' : 'Message @scout, or paste a full job post'}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }} />
        <button className="primary" disabled={!text.trim() || busy}>Send</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}

function ThreadHead({ t, state }) {
  const steps = t.quick && QUICK.some(([k]) => k === t.stage) ? QUICK : STEPS;
  const at = steps.findIndex(([k]) => k === t.stage);
  const status = state.tracker.jobs[t.slug]?.status || '';
  return (
    <header className="head">
      <div className="head-row">
        <h1>{t.company} – {t.title}</h1>
        <select aria-label="Job status" value={status} onChange={(e) => send('job-status', { slug: t.slug, status: e.target.value }).catch((x) => alert(x.message))}>
          <option value="" disabled>Set status</option>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {t.url && <a className="button" href={t.url} target="_blank" rel="noreferrer">Apply link</a>}
      </div>
      <p className="sub">{[t.location, t.salary].filter(Boolean).join(' · ')}</p>
      {t.url && <p className={`sub posting${t.posting?.state === 'closed' ? ' closed' : ''}`}>{POSTING[t.posting?.state] || 'Not checked yet if it is still open'}{t.posting && ` (checked ${new Date(t.posting.checkedAt).toLocaleDateString([], { month: 'short', day: 'numeric' })})`} <Action className="quiet" run={() => send('check-posting', { slug: t.slug })}>Check now</Action></p>}
      <ol className="steps">{steps.map(([k, v], i) => <li key={k} className={i < at ? 'past' : i === at ? (needsYou(t) || k === 'sending' ? 'now you' : 'now') : ''} aria-current={i === at ? 'step' : undefined}>{v}</li>)}</ol>
    </header>
  );
}

function Channel({ state, channel, go }) {
  const thread = state.threads[channel];
  const messages = useMemo(() => state.messages.filter((m) => m.channel === channel), [state.messages, channel]);
  const runs = state.runs.filter((r) => r.channel === channel);
  const box = useRef(null);
  const stick = useRef(true);
  useLayoutEffect(() => { stick.current = true; }, [channel]);
  useLayoutEffect(() => { if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight; }, [messages, runs.length, channel]);
  return (
    <main className="channel">
      {thread ? <ThreadHead t={thread} state={state} /> : <header className="head"><h1>Main channel</h1><p className="sub">@scout posts jobs here. Each job you pick opens its own thread.</p></header>}
      <div className="messages" ref={box} onScroll={(e) => { const b = e.currentTarget; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 80; }}>
        {messages.map((m) => <Message key={m.id} m={m} state={state} go={go} />)}
        <div aria-live="polite">{runs.map((r) => <div className="msg run" key={r.id}><Avatar who={r.agent} busy={r.status === 'working'} /><p className="grow"><strong>{AGENTS[r.agent].name}</strong><span className="sub">{r.activity}</span></p><Action className="quiet" run={() => send('stop', { runId: r.id })}>Stop</Action></div>)}</div>
      </div>
      <Composer key={channel} channel={channel} thread={thread} scored={state.messages.some((m) => m.channel === channel && m.card?.type === 'review' && m.card.words)} />
    </main>
  );
}

function PasteJob({ go }) {
  const [text, setText] = useState('');
  return (
    <main className="page">
      <h1>Paste a job</h1>
      <p className="lead">Found a job yourself? Paste the whole post, with the link and email address if it has them.</p>
      <div className="field">
        <label htmlFor="f-job">Job post</label>
        <textarea id="f-job" rows={14} value={text} onChange={(e) => setText(e.target.value)} placeholder="Job title, company, description, apply link, email address…" />
        <p className="hint">You get a review of your current resume for this job, a tailored resume, and an email to the address in the post. LinkedIn, Indeed and Naukri links can't be opened, so paste their text.</p>
      </div>
      <Action className="primary" disabled={!text.trim()} run={async () => { await send('quick', { text }); go('main'); }}>Review and write</Action>
    </main>
  );
}

function Tracker({ state, go }) {
  const threads = Object.values(state.threads);
  const count = (slug, s) => state.tracker.entries.filter((e) => e.job === slug && e.status === s).length;
  return (
    <main className="page wide">
      <h1>Tracker</h1>
      <p className="lead">Every job you picked, and what you sent.</p>
      {threads.length ? (
        <div className="scroll"><table>
          <thead><tr><th>Job</th><th>Status</th><th className="n">Drafted</th><th className="n">Sent</th><th className="n">Replied</th></tr></thead>
          <tbody>{threads.map((t) => <tr key={t.slug}><td><button type="button" className="link" onClick={() => go(t.slug)}>{t.company}</button><span className="sub">{t.title}</span></td><td>{label(t, state)}</td>{['drafted', 'sent', 'replied'].map((s) => <td className="n" key={s}>{count(t.slug, s)}</td>)}</tr>)}</tbody>
        </table></div>
      ) : <p>No jobs yet. Pick some from a shortlist in the main channel.</p>}
      <div className="buttons"><Action className="primary" run={async () => { await send('messages', { channel: 'main', text: '@email follow-ups' }); go('main'); }}>Check for follow-ups</Action>{threads.length > 0 && <a className="button" href="/api/tracker.xlsx" download>Download Excel</a>}</div>
    </main>
  );
}

function App() {
  const state = useRoom();
  const [view, go] = useView();
  if (!state) return <main className="welcome"><p>Opening Job Hut…</p></main>;
  const offline = !state.online && <p className="offline" role="alert">Job Hut stopped. Start it again in the terminal, and this page reconnects.</p>;
  if (!state.room.resume) return <>{offline}<Welcome /></>;
  const shown = view || (state.room.preferences || state.messages.some((m) => m.card) ? 'main' : 'profile');
  return (
    <>
      {offline}
      <div className="app">
        <Sidebar state={state} view={shown} go={go} />
        {shown === 'profile' ? <Preferences key={state.room.resume.addedAt} state={state} onSearch={() => go('main')} /> : shown === 'paste' ? <PasteJob go={go} /> : shown === 'tracker' ? <Tracker state={state} go={go} /> : shown === 'health' ? <Health /> : <Channel state={state} channel={state.threads[shown] ? shown : 'main'} go={go} />}
      </div>
    </>
  );
}
createRoot(document.getElementById('root')).render(<App />);
