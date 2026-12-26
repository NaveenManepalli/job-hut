import { useState } from 'react';
import { send } from './api.js';
import { Action, Copy } from './ui.jsx';

function Shortlist({ card, state }) {
  const [on, setOn] = useState([]);
  const old = card.status === 'replaced';
  const threadFor = (j) => Object.values(state.threads).find((t) => t.url === j.url);
  return (
    <div className={`card${old ? ' old' : ''}`}>
      <ol className="jobs">
        {card.jobs.map((j) => {
          const taken = card.picked?.includes(j.number) || threadFor(j);
          return (
            <li key={j.number}>
              <label>
                <input type="checkbox" disabled={old || !!taken} checked={!!taken || on.includes(j.number)} onChange={(e) => setOn(e.target.checked ? [...on, j.number] : on.filter((n) => n !== j.number))} />
                <span className="num">{j.number}</span>
                <span className="grow"><strong>{j.title}</strong><span className="sub">{[j.company, j.location, j.remote && !/remote/i.test(j.location) && 'Remote', j.salary].filter(Boolean).join(' · ')}</span><span>{j.why}</span></span>
              </label>
              <a href={j.url} target="_blank" rel="noreferrer">View{j.source ? ` on ${j.source}` : ' post'}</a>
            </li>
          );
        })}
      </ol>
      {!old && <div className="buttons"><Action className="primary" disabled={!on.length} run={async () => { await send('messages', { channel: 'main', text: `go ${[...on].sort((a, b) => a - b).join(', ')}` }); setOn([]); }}>{on.length ? `Go with ${on.length} job${on.length === 1 ? '' : 's'}` : 'Pick the jobs you want'}</Action></div>}
      {old && <p className="hint">Replaced by a newer shortlist.</p>}
    </div>
  );
}

const EMAIL = { checked: '✅', unconfirmed: '⚠️ unconfirmed:', posted: 'From the job post:', published: 'Published by the company:' };
const Address = ({ p, to }) => (to ? <span>{EMAIL[p.emailStatus]} {to}</span> : <span className="muted">No email found</span>);

function People({ message, card, channel }) {
  const [out, setOut] = useState([]);
  const waiting = card.status === 'waiting';
  const left = card.people.length - out.length;
  return (
    <div className={`card${waiting ? ' waiting' : ''}${card.status === 'replaced' ? ' old' : ''}`}>
      {!card.people.length && <p>Nobody could be confirmed. You can still continue: you get a tailored resume and the apply link.</p>}
      <ol className="people">
        {card.people.map((p, i) => (
          <li key={i} className={out.includes(i) ? 'removed' : ''}>
            <span className="num">{i + 1}</span>
            <div className="grow">
              <strong>{p.name}</strong>{!p.confirmed && <span className="tag">not confirmed</span>}
              <span className="sub">{p.role}</span><span>{p.note}</span>
              <span className="links">{p.linkedin && <a href={p.linkedin} target="_blank" rel="noreferrer">LinkedIn</a>}{p.evidence && <a href={p.evidence} target="_blank" rel="noreferrer">Source</a>}<Address p={p} to={p.email} /></span>
            </div>
            {waiting && <button type="button" className="quiet" onClick={() => setOut(out.includes(i) ? out.filter((x) => x !== i) : [...out, i])}>{out.includes(i) ? 'Keep' : 'Remove'}</button>}
          </li>
        ))}
      </ol>
      {waiting && <div className="buttons"><Action className="primary" run={() => send('approve', { slug: channel, messageId: message.id, remove: out })}>{left ? `Approve ${left} ${left === 1 ? 'person' : 'people'}` : 'Continue without messaging anyone'}</Action></div>}
      <Status card={card} />
    </div>
  );
}
const Status = ({ card }) => (card.status === 'approved' ? <p className="hint ok">You approved this.</p> : card.status === 'replaced' ? <p className="hint">Replaced by a newer version.</p> : null);

const Bar = ({ label, n }) => <div className="fit"><span>{label}</span><span className="track"><span style={{ width: `${n || 0}%` }} /></span><strong>{n == null ? '…' : `${n}%`}</strong></div>;
const Words = ({ s }) => (s.wordsNow == null ? null : <><h3>The job's exact words</h3><Bar label="Current resume" n={s.wordsNow} /><Bar label="Tailored resume" n={s.wordsAfter} /></>);
const gained = (s) => (s.after > s.now ? `+${s.after - s.now} points from tailoring.` : s.after < s.now ? `${s.now - s.after} points lower after tailoring. Ask @resume to fix it.` : 'Same score after tailoring.');

function Resume({ message, card, channel }) {
  const src = `/api/jobs/${channel}/resume.pdf?v=${card.version}`;
  const old = card.status === 'replaced';
  return (
    <div className={`card${card.status === 'waiting' ? ' waiting' : ''}${old ? ' old' : ''}`}>
      <div className="resume-card">
        {!old && <iframe title="Tailored resume" src={`${src}#toolbar=0&navpanes=0&view=FitH`} />}
        <div className="grow">
          {card.score && <><h3>Score for this job</h3><Bar label="Current resume" n={card.score.now} /><Bar label="Tailored resume" n={card.score.after} /><p><strong>{gained(card.score)}</strong>{card.score.missing.length > 0 && ` Must-haves you don't show: ${card.score.missing.join(', ')}.`}</p><Words s={card.score} />{card.score.added?.length > 0 && <p><strong>Newly added, check they are true for you:</strong> {card.score.added.join(', ')}.</p>}{card.score.absent?.length > 0 && <p>Still not in your resume: {card.score.absent.join(', ')}.</p>}</>}
          <h3>What changed</h3><ul>{card.changes.map((c, i) => <li key={i}>{c}</li>)}</ul>
          <h3>Gaps</h3>{card.gaps.length ? <ul>{card.gaps.map((c, i) => <li key={i}>{c}</li>)}</ul> : <p>None found.</p>}
          {!old && <p className="links"><a href={src} target="_blank" rel="noreferrer">Open the PDF</a><a href={src} download={`resume-${channel}.pdf`}>Download</a>{card.url && <a href={card.url} target="_blank" rel="noreferrer">Apply here with this resume</a>}</p>}
        </div>
      </div>
      {card.status === 'waiting' && <div className="buttons"><Action className="primary" run={() => send('approve', { slug: channel, messageId: message.id })}>Approve resume</Action><span className="hint">Or reply with what to change.</span></div>}
      {card.status === 'ready' && <p className="hint">Want something different? Reply with what to change.</p>}
      <Status card={card} />
    </div>
  );
}

function Draft({ message, card, channel, state }) {
  const entry = state.tracker.entries.find((e) => e.id === card.entryId);
  const unsent = !card.replaced && !card.done && (card.followUp || entry?.status === 'drafted');
  const email = card.type === 'email';
  return (
    <div className={`card draft${card.replaced ? ' old' : ''}`}>
      <p className="draft-head"><span className="num">{card.number}</span><span className="grow"><strong>{card.person}</strong><span className="sub">{card.role}</span></span><span className="tag">{card.replaced ? 'replaced' : card.followUp ? (card.done ? 'follow-up sent' : 'follow-up') : entry?.status}</span></p>
      {email ? (
        <>
          <p><Address p={card} to={card.to} />{!card.to && <span className="muted">. Find it yourself and add it in the To field.</span>}</p>
          <p><strong>{card.subject}</strong></p><p className="body">{card.body}</p>
          {!card.replaced && <div className="buttons"><a className="button primary" href={card.link} target="_blank" rel="noreferrer">Open in Gmail</a><Copy text={card.body}>Copy text</Copy>{!card.followUp && <a href={`/api/jobs/${channel}/resume.pdf`} download={`resume-${channel}.pdf`}>Get resume.pdf to attach</a>}</div>}
        </>
      ) : (
        <>
          <h3>Connection note <span className="muted">{[...card.note].length}/200 characters</span></h3><p className="body">{card.note}</p>
          {card.after && <><h3>After they accept</h3><p className="body">{card.after}</p></>}
          {!card.replaced && <div className="buttons"><a className="button primary" href={card.to} target="_blank" rel="noreferrer">Open profile</a><Copy text={card.note}>Copy note</Copy>{card.after && <Copy text={card.after}>Copy follow-up</Copy>}</div>}
        </>
      )}
      {unsent && <div className="buttons"><Action run={() => send('sent', { messageId: message.id })}>I sent it</Action></div>}
      {!unsent && !card.replaced && entry?.status === 'sent' && <div className="buttons"><span className="hint ok">Sent {new Date(entry.sentAt).toLocaleDateString()}</span><Action className="quiet" run={() => send('replied', { entryId: entry.id })}>They replied</Action></div>}
    </div>
  );
}

const SHOWN = { clear: 'Clear', weak: 'Weak', missing: 'Missing' };
function Review({ card }) {
  const old = card.status === 'replaced';
  return (
    <div className={`card${old ? ' old' : ''}`}>
      <h3>Your resume for this job</h3>
      <Bar label="Current resume" n={card.now} /><Bar label="Tailored resume" n={card.after} />
      <p><strong>{card.after == null ? 'The tailored score appears once that resume is written.' : gained(card)}</strong> {card.advantage}</p>
      <Words s={card} />
      <h3>As the person hiring</h3><p>{card.verdict}</p>
      <div className="scroll"><table>
        <thead><tr><th>The job asks for</th><th>Current</th><th>Tailored</th></tr></thead>
        <tbody>{card.requirements.map((r, i) => <tr key={i}><td>{r.requirement}{!r.must && <span className="tag">nice to have</span>}{r.evidence && r.now !== 'missing' && <span className="sub">“{r.evidence}”</span>}</td><td className={`fit-${r.now}`}>{SHOWN[r.now]}</td><td className={r.after && `fit-${r.after}`}>{SHOWN[r.after] || '…'}</td></tr>)}</tbody>
      </table></div>
      <p className="hint">The percentage is how much of what the job asks for a recruiter can see in your resume, with must-haves counted double. The second score is how many of the job's exact words are in it, which is what resume scanners look for. Neither is your chance of being selected, and other sites score in their own way.</p>
      <Status card={card} />
    </div>
  );
}

const Confirm = ({ card }) => (card.status === 'waiting' ? <div className="buttons"><Action className="primary" run={() => send('confirm-follow-up')}>Yes, draft it now</Action></div> : null);

const TYPES = { shortlist: Shortlist, people: People, resume: Resume, review: Review, confirm: Confirm };
export function Card(props) {
  const { card } = props.message;
  const C = TYPES[card.type] || Draft;
  return <C {...props} card={card} />;
}
