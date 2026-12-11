// Verifier for Talk Lab. Run from the repo root:  node talk/verify.mjs
// 1. Core tests on a made-up loudness trace and transcripts.
// 2. Page test: headless phone browser with Chromium's fake microphone records 4 seconds,
//    then a pasted transcript updates the numbers and the Claude prompt. Needs Playwright.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const req = createRequire(import.meta.url);
const C = req('./core.js');
let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  got: ' + JSON.stringify(got)}`); };

/* ---------- 1. core ---------- */
// 60 s at 20 samples a second. Room at -60 dB, speech at -25 dB with syllable wobble.
// Phrases of 4 s with 0.4 s breaths (not pauses), a 1 s pause every 3rd phrase, a 3 s stall at 30 s.
function trace({ trail = 0, flat = false } = {}) {
  const lv = [];
  const speech = [];
  let t = 0.5, n = 0;
  while (t < 59) {
    const len = 4, loud = flat ? -25 : -25 + (n % 3) * 3;
    speech.push([t, t + len, loud]);
    t += len + (t > 29 && t < 34 ? 3 : n % 3 === 2 ? 1 : 0.4);
    n++;
  }
  for (let i = 0; i <= 1200; i++) {
    const tt = i / 20;
    const s = speech.find(([a, b]) => tt >= a && tt <= b);
    let db = -60 + Math.sin(i) * 1.5;
    if (s) { db = s[2] + Math.sin(i * 1.7) * 2; if (tt > s[1] - 0.3) db -= trail; }
    lv.push({ t: tt, db });
  }
  return lv;
}
const text150 = Array.from({ length: 150 }, (_, i) => (i % 25 === 0 ? 'um' : 'word')).join(' ');   // 6 "um"
let r = C.analyze({ levels: trace(), text: text150, mode: 'speaking' });
check('length about 58 s', r.length > 55 && r.length < 60, r.length);
check('pace from words / minutes (about 155 wpm)', r.wpm > 145 && r.wpm < 165, r.wpm);
check('fillers per minute (6 in ~1 min)', r.fillers > 5 && r.fillers < 7, r.fillers);
check('one stall found', r.stalls > 0.9 && r.stalls < 1.2, r.stalls);
check('pauses found (1 s gaps)', r.pauses >= 2, r.pauses);
check('breaths join phrases into runs (3 phrases, ~12.8 s, shorter near the stall)', r.run > 8 && r.run < 13, r.run);
check('no trail-off when there is none', r.trailOff < 3, r.trailOff);
check('loudness variety seen', r.variety > 1.5, r.variety);
const t2 = C.analyze({ levels: trace({ trail: 12, flat: true }), text: text150, mode: 'speaking' });
check('trail-off flagged when phrase ends drop 12 dB', t2.checks.find(c => c.key === 'trailOff').ok === false, t2.trailOff);
check('flat delivery flagged', t2.checks.find(c => c.key === 'variety').ok === false, t2.variety);

const f = C.countFillers('So, um, I mean, you know, it was like really big. I like pizza. Uh, right.');
check('filler phrases count once, "like"/"right" half', f.found['you know'] === 1 && f.found['i mean'] === 1 && f.found.um === 1 && f.found.uh === 1 && f.found.like === 1 && f.found.right === 0.5, f.found);
check('no transcript: pace is blank, not zero', Number.isNaN(C.analyze({ levels: trace(), text: '', mode: 'story' }).wpm), null);
const com = C.analyze({ levels: trace(), text: text150, laughs: [5, 12, 20, 33, 41], mode: 'comedy' });
check('comedy: laughs per minute', com.laughs > 4.5 && com.laughs < 5.6, com.laughs);
check('empty trace does not crash', C.analyze({ levels: [], text: '', mode: 'speaking' }).length === 0, null);
const p = C.claudePrompt(r, 'hello there um', 'me');
check('prompt has rubric, numbers and transcript', p.includes('first 30 seconds') && p.includes('Pace') && p.includes('hello there um'), p);
check('story prompt uses the five-second moment', C.claudePrompt(C.analyze({ levels: trace(), text: 'x', mode: 'story' }), 'x').includes('five-second moment'), null);

/* ---------- 2. page ---------- */
let pw = null;
try { pw = req('playwright'); } catch { console.log('SKIP  page test (Playwright not installed)'); }
if (pw) {
  const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
  const server = http.createServer((q, res) => {
    let fp = path.join(here, decodeURIComponent(new URL(q.url, 'http://x').pathname));
    if (fs.existsSync(fp) && fs.statSync(fp).isDirectory()) fp = path.join(fp, 'index.html');
    if (!fp.startsWith(here) || !fs.existsSync(fp)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(fp)] || 'application/octet-stream' }); fs.createReadStream(fp).pipe(res);
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const browser = await pw.chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, permissions: ['microphone'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.click('text=Comedy');
  check('comedy brief shows', (await page.textContent('#brief')).includes('Laugh'), null);
  await page.click('#rec');
  await page.waitForTimeout(300);
  check('laugh button shows while recording comedy', await page.isVisible('#laugh'), null);
  await page.click('#laugh'); await page.click('#laugh');
  await page.waitForTimeout(4000);
  await page.click('#rec');
  await page.waitForSelector('#results:not([hidden])', { timeout: 10000 });
  const timer = await page.textContent('#timer');
  check('timer ran about 4 s', /^0:0[3-5]$/.test(timer), timer);
  const levelsSeen = await page.evaluate(() => document.getElementById('summary').textContent);
  check('summary shows after recording', levelsSeen.includes('words'), levelsSeen);
  await page.fill('#transcript', 'So um I walked in and the whole crew was staring at me like I had two heads. You know what I mean?');
  await page.click('#update');
  const prompt = await page.inputValue('#prompt');
  check('pasted transcript reaches the Claude prompt', prompt.includes('two heads') && prompt.includes('comedy coach'), prompt.slice(0, 200));
  check('laugh taps counted', prompt.includes('Laughs per minute'), null);
  await page.click('#log');
  check('rep saved to history', (await page.textContent('#history tbody')).includes('Comedy'), await page.textContent('#history tbody'));
  check('no page errors', errors.length === 0, errors);
  const shot = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'talk-')), 'talk-lab.png');
  await page.screenshot({ path: shot, fullPage: true });
  console.log('screenshot: ' + shot);
  await browser.close(); server.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
