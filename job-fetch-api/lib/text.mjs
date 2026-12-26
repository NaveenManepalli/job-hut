// Text helpers. No dependencies.
export function decodeEntities(s) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', bull: '•', middot: '·', hellip: '…' };
  const cp = (n, raw) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : raw);
  return String(s).replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, hex, dec, name) =>
    hex ? cp(parseInt(hex, 16), m) : dec ? cp(Number(dec), m) : named[name.toLowerCase()] ?? m);
}

export function htmlToText(html) {
  return decodeEntities(String(html ?? '')
    .replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<br\s*\/?>|<\/(p|div|h[1-6]|ul|ol|li|section|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Lower-case words, with common job title spellings made the same: "Front-end Developer" = "frontend engineer". */
export const words = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/front[\s-]end/g, 'frontend').replace(/back[\s-]end/g, 'backend').replace(/full[\s-]stack/g, 'fullstack').replace(/react[\s-]native/g, 'reactnative')
  .replace(/\b(node|react|next|vue)[\s.]?js\b/g, '$1').replace(/\bgolang\b/g, 'go').replace(/(^|[\s,/(])\.net\b/g, '$1dotnet')
  .replace(/\bprogrammer\b/g, 'engineer').replace(/\bquality assurance\b/g, 'qa').replace(/\bsdet\b/g, 'qa automation engineer').replace(/\bml\b/g, 'machine learning')
  .replace(/\bsr\b/g, 'senior').replace(/\bjr\b/g, 'junior').replace(/\b(sde|swe)(?=\d|\b)/g, 'software engineer ').replace(/\bdeveloper\b/g, 'engineer')
  .split(/[^\p{L}\p{N}+#]+/u).filter(Boolean);
