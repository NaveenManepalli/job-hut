import { useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Mascot } from './Mascot.jsx';

export const AGENTS = {
  scout: { name: 'Job Scout', job: 'Finds matching jobs' },
  research: { name: 'Researcher', job: 'Company and people' },
  resume: { name: 'Resume Tailor', job: 'One-page resume per job' },
  email: { name: 'Email', job: 'Referral emails, follow-ups' },
  linkedin: { name: 'LinkedIn', job: 'Connection notes' },
  prep: { name: 'Interview Prep', job: 'Topics, questions, mock interviews' },
};
export const Avatar = ({ who, busy }) => (who === 'you' ? <span className="avatar" aria-hidden="true">You</span> : <Mascot who={who} busy={busy} />);

const Link = ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>;
export const Text = ({ children }) => <div className="md"><Markdown remarkPlugins={[remarkGfm]} disallowedElements={['img']} components={{ a: Link }}>{children}</Markdown></div>;

/** A button that runs something on the server and shows what went wrong next to itself. */
export function Action({ run, children, className = '', done, disabled, ...rest }) {
  const [state, setState] = useState({});
  const click = async () => {
    setState({ busy: true });
    try { await run(); setState(done ? { ok: true } : {}); if (done) setTimeout(() => setState({}), 1600); } catch (e) { setState({ error: e.message }); }
  };
  return <span className="action"><button type="button" className={className} disabled={disabled || state.busy} onClick={click} {...rest}>{state.ok ? done : children}</button>{state.error && <span className="error" role="alert">{state.error}</span>}</span>;
}
export const Copy = ({ text, children = 'Copy' }) => <Action className="quiet" done="Copied" run={() => navigator.clipboard.writeText(text)}>{children}</Action>;

export function Chips({ label, hint, value, onChange, options = [], placeholder }) {
  const [text, setText] = useState('');
  const has = (v) => value.some((x) => x.toLowerCase() === v.toLowerCase());
  const add = (raw) => {
    const next = [...value];
    for (const v of raw.split(',').map((x) => x.trim()).filter(Boolean)) if (!next.some((x) => x.toLowerCase() === v.toLowerCase())) next.push(v);
    onChange(next); setText('');
  };
  const id = `f-${label.replace(/\W/g, '')}`;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="chips">
        {value.map((v) => <button type="button" key={v} className="chip on" aria-label={`Remove ${v}`} onClick={() => onChange(value.filter((x) => x !== v))}>{v} <span aria-hidden="true">×</span></button>)}
        <input id={id} value={text} placeholder={value.length ? 'Add another' : placeholder} onChange={(e) => setText(e.target.value)} onBlur={() => text.trim() && add(text)}
          onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ',') && text.trim()) { e.preventDefault(); add(text); } else if (e.key === 'Backspace' && !text) onChange(value.slice(0, -1)); }} />
      </div>
      {options.some((o) => !has(o)) && <div className="options">{options.filter((o) => !has(o)).map((o) => <button type="button" key={o} className="chip" onClick={() => add(o)}>+ {o}</button>)}</div>}
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}
