// node scripts/links.mjs gmail [--to a@b.com] --subject "..." --body "..."
import { args, isMain, print, run, warn } from './lib.mjs';

export const gmailLink = ({ to = '', subject, body }) =>
  `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

if (isMain(import.meta.url)) run(async () => {
  const { _, to, subject, body } = args(['to', 'subject', 'body']);
  if (_[0] !== 'gmail') throw new Error('use: links.mjs gmail --subject "..." --body "..."');
  if (!subject || !body) throw new Error('--subject and --body are required');
  const link = gmailLink({ to, subject, body });
  if (link.length > 2000) warn(`Warning: this link is ${link.length} characters; some browsers cut links over 2000`);
  print(link);
});
