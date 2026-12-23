// node scripts/hunter.mjs domain --domain razorpay.com --out jobs/SLUG/hunter.json
// node scripts/hunter.mjs find   --domain razorpay.com --first Rahul --last Sharma
// node scripts/hunter.mjs verify --email rahul.sharma@razorpay.com
import fs from 'node:fs';
import path from 'node:path';
import { args, dataDir, getJson, isMain, loadEnv, print, run } from './lib.mjs';

async function hunter(endpoint, params) {
  const u = new URL(`https://api.hunter.io/v2/${endpoint}`);
  u.search = new URLSearchParams({ ...params, api_key: process.env.HUNTER_API_KEY });
  return (await getJson(u, { name: 'Hunter' })).data || {};
}

if (isMain(import.meta.url)) run(async () => {
  loadEnv();
  const a = args(['domain', 'out', 'first', 'last', 'email']);
  const need = (...names) => { for (const n of names) if (!a[n]) throw new Error(`--${n} is required`); };
  const command = a._[0];
  if (!['domain', 'find', 'verify'].includes(command)) throw new Error('use one of: domain, find, verify');
  if (!process.env.HUNTER_API_KEY) return print('{"enabled": false}');
  if (command === 'domain') {
    need('domain');
    const out = a.out && path.resolve(dataDir(), a.out);
    if (out && fs.existsSync(out)) return print(fs.readFileSync(out, 'utf8').trim());
    const d = await hunter('domain-search', { domain: a.domain, department: 'it', limit: '10' });
    const result = {
      organization: d.organization ?? null, pattern: d.pattern ?? null, acceptAll: !!d.accept_all,
      people: (d.emails || []).map((e) => ({ firstName: e.first_name, lastName: e.last_name, position: e.position, email: e.value, confidence: e.confidence, linkedin: e.linkedin })),
    };
    if (out) { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, JSON.stringify(result, null, 2)); }
    print(result);
  } else if (command === 'find') {
    need('domain', 'first', 'last');
    const d = await hunter('email-finder', { domain: a.domain, first_name: a.first, last_name: a.last });
    print({ email: d.email ?? null, score: d.score ?? null });
  } else {
    need('email');
    const d = await hunter('email-verifier', { email: a.email });
    print({ email: a.email, status: d.status ?? null, score: d.score ?? null });
  }
});
