import { useEffect, useReducer } from 'react';

export async function send(url, body = {}) {
  const file = body instanceof File;
  let res;
  try {
    res = await fetch(`/api/${url}`, { method: 'POST', headers: { 'Content-Type': file ? 'application/pdf' : 'application/json' }, body: file ? body : JSON.stringify(body) });
  } catch { throw new Error('Job Hut is not running. Start it again in the terminal.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'That did not work.');
}

function reduce(state, e) {
  switch (e.type) {
    case 'all': return { ...e.state, online: true };
    case 'offline': return state && { ...state, online: false };
    case 'room': return { ...state, room: e.room };
    case 'runs': return { ...state, runs: e.runs };
    case 'tracker': return { ...state, tracker: e.tracker };
    case 'thread': return { ...state, threads: { ...state.threads, [e.thread.slug]: e.thread } };
    case 'message': {
      const i = state.messages.findIndex((m) => m.id === e.message.id);
      return { ...state, messages: i < 0 ? [...state.messages, e.message] : state.messages.with(i, e.message) };
    }
    default: return state;
  }
}

/** The room's state, kept live. Events that arrive while the snapshot loads are applied after it. */
export function useRoom() {
  const [state, dispatch] = useReducer(reduce, null);
  useEffect(() => {
    let queue = [];
    const source = new EventSource('/api/events');
    source.onopen = async () => {
      queue = [];
      try {
        dispatch({ type: 'all', state: await (await fetch('/api/state')).json() });
        queue.forEach(dispatch);
        queue = null;
      } catch { dispatch({ type: 'offline' }); }
    };
    source.onmessage = (m) => { const e = JSON.parse(m.data); if (queue) queue.push(e); else dispatch(e); };
    source.onerror = () => { queue = []; dispatch({ type: 'offline' }); };
    return () => source.close();
  }, []);
  return state;
}
