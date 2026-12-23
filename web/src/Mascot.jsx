// The crew: one little octopus, six colours, each with the tool of its job.
const CREW = {
  scout: ['#35b39a', '#1d7d6b'], research: ['#6d8df0', '#3f5cc0'], resume: ['#f6a04d', '#c46a17'],
  email: ['#f47c92', '#c4465f'], linkedin: ['#4fb4e6', '#1f7fb0'], prep: ['#a98bee', '#7553c4'],
};
const INK = '#22302d';

const TOOLS = {
  // Magnifying glass
  scout: <g><path d="m51 47 6 7" stroke={INK} strokeWidth="4" strokeLinecap="round" /><circle cx="46" cy="41" r="8" fill="#e9fbff" fillOpacity=".92" stroke={INK} strokeWidth="2.600" /><path d="M42 39c.6-2 2-3 4-3" stroke="#fff" strokeWidth="2" strokeLinecap="round" fill="none" /></g>,
  // Round glasses
  research: <g fill="none" stroke={INK} strokeWidth="2.400"><circle cx="23.500" cy="29" r="7.500" /><circle cx="40.500" cy="29" r="7.500" /><path d="M31 28q1-1.500 2 0M16 28l-4-2M48 28l4-2" strokeLinecap="round" /></g>,
  // Pencil
  resume: <g transform="rotate(28 50 42)"><path d="M46.500 30h7v18h-7z" fill="#ffd95a" stroke={INK} strokeWidth="2" /><path d="M46.500 48h7L50 56z" fill="#fff1d8" stroke={INK} strokeWidth="2" strokeLinejoin="round" /><path d="M46.500 26h7v4h-7z" fill="#ff8fa3" stroke={INK} strokeWidth="2" /></g>,
  // Envelope with a heart
  email: <g stroke={INK} strokeWidth="2.200" strokeLinejoin="round"><rect x="37" y="39" width="22" height="16" rx="3" fill="#fff" /><path d="m38 41 10 8 10-8" fill="none" /><path d="M48 53.500c-4-2.600-3-5.500-1-5.200l1 1 1-1c2-.3 3 2.600-1 5.200z" fill="#f0506e" stroke="none" /></g>,
  // Two chain links
  linkedin: <g fill="none" stroke={INK} strokeWidth="6" transform="rotate(-24 47 47)"><rect x="35" y="42" width="14" height="9" rx="4.500" /><rect x="45" y="42" width="14" height="9" rx="4.500" /><g stroke="#ffe08a" strokeWidth="2.400"><rect x="35" y="42" width="14" height="9" rx="4.500" /><rect x="45" y="42" width="14" height="9" rx="4.500" /></g></g>,
  // Graduation cap
  prep: <g strokeLinejoin="round"><path d="M21 13v5c6 4 16 4 22 0v-5z" fill="#3b3357" /><path d="M32 3 11 11l21 8 21-8z" fill="#4c4270" stroke={INK} strokeWidth="1.600" /><path d="M48 12v9" stroke="#ffd95a" strokeWidth="2.200" strokeLinecap="round" /><circle cx="48" cy="22.500" r="2.400" fill="#ffd95a" /></g>,
};

export function Mascot({ who, busy, size }) {
  const [body, dark] = CREW[who];
  return (
    <svg className={`mascot${busy ? ' busy' : ''}`} viewBox="0 0 64 64" style={size && { width: size, height: size }} aria-hidden="true">
      <g className="legs" fill={dark}>
        <path d="M13 42c-1 7-6 7-8 5s-4 2-1 5c5 4 14 2 16-7z" /><path d="M51 42c1 7 6 7 8 5s4 2 1 5c-5 4-14 2-16-7z" />
        <path d="M19 44c0 8-3 10-5 11s0 5 4 4c6-1 9-7 9-14z" /><path d="M45 44c0 8 3 10 5 11s0 5-4 4c-6-1-9-7-9-14z" />
        <path d="M27 45c0 6-1 10-1 13s5 4 6 0c1 4 6 3 6 0s-1-7-1-13z" />
      </g>
      <path d="M32 8c-13 0-21 9-21 21 0 8 3 13 6 17 3 3 27 3 30 0 3-4 6-9 6-17C53 17 45 8 32 8z" fill={body} />
      <ellipse cx="23" cy="16.500" rx="6" ry="3.200" fill="#fff" opacity=".35" transform="rotate(-28 23 16.500)" />
      <g className="eyes"><circle cx="23.500" cy="29" r="5.400" fill="#fff" /><circle cx="40.500" cy="29" r="5.400" fill="#fff" /><circle cx="24.300" cy="29.600" r="3.300" fill={INK} /><circle cx="39.700" cy="29.600" r="3.300" fill={INK} /><circle cx="25.500" cy="28.200" r="1.200" fill="#fff" /><circle cx="40.900" cy="28.200" r="1.200" fill="#fff" /></g>
      <ellipse cx="17.500" cy="36" rx="3" ry="1.900" fill="#ff7d93" opacity=".6" /><ellipse cx="46.500" cy="36" rx="3" ry="1.900" fill="#ff7d93" opacity=".6" />
      <path d="M28.500 36.500q3.500 4 7 0" fill="none" stroke={INK} strokeWidth="2.200" strokeLinecap="round" />
      {TOOLS[who]}
    </svg>
  );
}
