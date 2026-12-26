// Turns everything saved about the user's jobs into one Excel file. Read-only: it never changes the data.
import writeExcelFile from 'write-excel-file/node';

const FOLLOW_UP_DAYS = 5;
const STAGE = { research: 'Researching', people: 'Approve the people list', resume: 'Writing the resume', resume_review: 'Approve the resume', outreach: 'Drafting messages', sending: 'Apply and send messages' };
const RESULT = { interviewing: 'Interviewing', rejected: 'Rejected', offer: 'Offer' };
const SENT = { drafted: 'Drafted', sent: 'Sent', replied: 'Replied' };
const COLOURS = { Applied: '#DDF3E4', Replied: '#DDEBFA', Interviewing: '#FFF0C7', Offer: '#BFE8CC', Rejected: '#FADBD8', Sent: '#DDF3E4' };

const latest = (dates) => dates.filter(Boolean).sort().at(-1) || null;
const addDays = (iso, n) => { const d = new Date(iso); d.setDate(d.getDate() + n); return d.toISOString(); };
const lines = (list) => list.filter(Boolean).join('\n');

export function trackerRows({ threads, tracker, people }) {
  const jobs = [], contacts = [];
  for (const t of Object.values(threads)) {
    const entries = tracker.entries.filter((e) => e.job === t.slug);
    const job = tracker.jobs[t.slug] || {};
    const contacted = entries.filter((e) => e.sentAt);
    const replied = entries.filter((e) => e.status === 'replied');
    const due = (e) => (e.channel === 'email' && e.status === 'sent' && (e.followUps || 0) < 2 && !RESULT[job.status] ? addDays(e.sentAt, FOLLOW_UP_DAYS) : null);
    const team = people(t.slug);
    // Someone who was messaged stays in the sheet even if the people list was made again later.
    for (const e of entries) if (!team.some((p) => p.name === e.person)) team.push({ name: e.person, [e.channel === 'email' ? 'email' : 'linkedin']: e.to });

    jobs.push({
      company: t.company, role: t.title, location: t.location, salary: t.salary, url: t.url, added: t.createdAt,
      applied: job.status ? 'Applied' : 'Not applied yet', appliedAt: job.appliedAt,
      people: lines(team.map((p) => p.name)), emails: lines(team.map((p) => p.email)), linkedins: lines(team.map((p) => p.linkedin)),
      sent: contacted.length, contactedAt: latest(contacted.map((e) => e.sentAt)),
      followUp: entries.map(due).filter(Boolean).sort()[0] || null,
      response: RESULT[job.status] || (replied.length ? 'Replied' : job.status || contacted.length ? 'No response yet' : ''),
      respondedAt: latest([RESULT[job.status] && job.updatedAt, ...replied.map((e) => e.repliedAt)]),
      next: job.status ? '' : STAGE[t.stage] || '',
    });
    for (const p of team) {
      const of = (channel) => entries.findLast((e) => e.person === p.name && e.channel === channel);
      const email = of('email'), linkedin = of('linkedin');
      const state = (e) => (e ? SENT[e.status] : t.stage === 'people' ? 'List not approved yet' : 'Not drafted');
      contacts.push({
        company: t.company, role: t.title, name: p.name, position: p.role, email: p.email, emailCheck: { checked: 'Checked', posted: 'From the job post', published: 'Published by the company', unconfirmed: 'Not confirmed' }[p.emailStatus],
        emailState: state(email), emailAt: email?.sentAt, followUps: email?.followUps || 0, followUp: email && due(email),
        linkedin: p.linkedin, linkedinState: state(linkedin), linkedinAt: linkedin?.sentAt, repliedAt: latest([email?.repliedAt, linkedin?.repliedAt]),
      });
    }
  }
  return { jobs, contacts };
}

const base = { alignVertical: 'top', wrap: true };
const text = (v) => (v ? { ...base, type: String, value: String(v).slice(0, 32_000) } : { ...base, value: null });
const number = (v) => ({ ...base, type: Number, value: v });
const status = (v) => ({ ...text(v), ...(COLOURS[v] && { backgroundColor: COLOURS[v] }) });
// Excel dates have no time zone, so the user's own calendar day is written as if it were UTC.
const date = (iso) => {
  if (!iso) return { ...base, value: null };
  const d = new Date(iso);
  return { ...base, type: Date, value: new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())), format: 'dd mmm yyyy' };
};
// Excel refuses text over 255 characters inside a formula, so a longer link is written out in full instead.
const link = (label) => (url) => {
  if (!/^https?:\/\//i.test(url || '')) return text(url);
  if (url.length > 255) return { ...text(url), wrap: false };
  const q = (s) => `"${s.replace(/"/g, '""')}"`;
  return { ...base, type: String, value: label, formula: `HYPERLINK(${q(url)},${q(label)})`, textColor: '#0563C1', textDecoration: { underline: true } };
};

const JOBS = [
  ['No.', 6, (r, i) => number(i + 1)], ['Company', 24, (r) => ({ ...text(r.company), fontWeight: 'bold' })], ['Role', 34, (r) => text(r.role)],
  ['Location', 20, (r) => text(r.location)], ['Salary', 18, (r) => text(r.salary)], ['Apply link', 14, (r) => link('Open job')(r.url)],
  ['Apply status', 16, (r) => status(r.applied)], ['Applied on', 13, (r) => date(r.appliedAt)],
  ['Response status', 17, (r) => status(r.response)], ['Response on', 13, (r) => date(r.respondedAt)],
  ['Contacts', 24, (r) => text(r.people)], ['Contact email', 30, (r) => text(r.emails)], ['LinkedIn', 42, (r) => text(r.linkedins)],
  ['Messages sent', 11, (r) => number(r.sent)], ['Last contacted', 14, (r) => date(r.contactedAt)], ['Follow up on', 13, (r) => date(r.followUp)],
  ['Next step', 26, (r) => text(r.next)], ['Added on', 13, (r) => date(r.added)],
];
const CONTACTS = [
  ['Company', 24, (r) => ({ ...text(r.company), fontWeight: 'bold' })], ['Role', 34, (r) => text(r.role)], ['Contact', 24, (r) => text(r.name)], ['Their position', 30, (r) => text(r.position)],
  ['Email', 30, (r) => text(r.email)], ['Email check', 14, (r) => text(r.emailCheck)], ['Email status', 20, (r) => status(r.emailState)], ['Email sent on', 14, (r) => date(r.emailAt)],
  ['Follow-ups sent', 11, (r) => number(r.followUps)], ['Follow up on', 13, (r) => date(r.followUp)],
  ['LinkedIn', 14, (r) => link('Open profile')(r.linkedin)], ['LinkedIn status', 20, (r) => status(r.linkedinState)], ['LinkedIn sent on', 14, (r) => date(r.linkedinAt)], ['Replied on', 13, (r) => date(r.repliedAt)],
];

const sheet = (name, columns, rows) => ({
  sheet: name, orientation: 'landscape', stickyRowsCount: 1, autoFilter: { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: columns.length } }, columns: columns.map(([, width]) => ({ width })),
  data: [columns.map(([value]) => ({ ...base, value, fontWeight: 'bold', textColor: '#FFFFFF', backgroundColor: '#12746C' })), ...rows.map((r, i) => columns.map(([, , cell]) => cell(r, i)))],
});

export function trackerExcel(input) {
  const { jobs, contacts } = trackerRows(input);
  return writeExcelFile([sheet('Applications', JOBS, jobs), sheet('Contacts', CONTACTS, contacts)]).toBuffer();
}
