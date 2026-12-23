// node scripts/make-pdf.mjs jobs/SLUG/resume.html
// Renders the HTML to an A4 PDF next to it, prints { pdf, pages }.
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer';
import { getDocumentProxy } from 'unpdf';
import { args, dataDir, isMain, print, run } from './lib.mjs';

if (isMain(import.meta.url)) run(async () => {
  const input = args([])._[0];
  if (!input) throw new Error('pass the path to an .html file');
  const html = [path.resolve(input), path.resolve(dataDir(), input)].find((f) => fs.existsSync(f));
  if (!html || !html.endsWith('.html')) throw new Error(`no .html file at ${input}`);
  const browser = await puppeteer.launch({ args: process.env.PUPPETEER_NO_SANDBOX ? ['--no-sandbox'] : [] });
  try {
    const page = await browser.newPage();
    // A resume is static: no scripts, no network.
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    page.on('request', (r) => (/^(data|about):/.test(r.url()) ? r.continue() : r.abort()));
    await page.setContent(fs.readFileSync(html, 'utf8'), { waitUntil: 'load', timeout: 20_000 });
    const pdf = html.replace(/\.html$/, '.pdf');
    const bytes = await page.pdf({ format: 'a4', printBackground: true, preferCSSPageSize: false });
    fs.writeFileSync(pdf, bytes);
    print({ pdf, pages: (await getDocumentProxy(new Uint8Array(bytes))).numPages });
  } finally { await browser.close(); }
});
