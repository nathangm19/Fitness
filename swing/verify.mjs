// Verifier for Swing Lab. Run from the repo root:  node swing/verify.mjs
// 1. Core tests: a made-up right-handed forehand (landmarks drawn by hand) must be found and scored.
// 2. Page test: the app loads in a headless phone browser, loads the pose model, tracks a short
//    clip with no person in it, and says it found no forehands instead of crashing.
//    Needs Playwright and ffmpeg. Set MP_LOCAL=/path/to/@mediapipe/tasks-vision and
//    MODEL_LOCAL=/path/to/pose_landmarker_lite.task to serve MediaPipe from disk.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const req = createRequire(import.meta.url);
const C = req('./core.js');
let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  got: ' + JSON.stringify(got)}`); };

/* ---------- 1. core ---------- */
// Player seen from behind, right-handed, 1920x1080, 30 fps, swings at 1.5 s and 3.5 s.
function fakeFrames({ swings = [1.5, 3.5], len = 5, jammed = false, tall = false } = {}) {
  const frames = [];
  for (let t = 0; t < len; t += 1 / 30) {
    const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 1 }));
    const set = (i, x, y) => { lm[i] = { x: x / 1920, y: y / 1080, visibility: 1 }; };
    let k = 0, turn = 0, swingT = null;
    for (const s of swings) if (Math.abs(t - s) < 0.9) swingT = t - s;   // -0.9..0.9 around contact
    if (swingT != null) {
      turn = swingT < 0 ? Math.min(1, (swingT + 0.9) / 0.6) : Math.max(0, 1 - swingT / 0.3);
      k = swingT < 0 ? Math.min(1, (swingT + 0.9) / 0.5) : Math.max(0, 1 - swingT / 0.5);
    }
    const half = 90 * (1 - 0.6 * turn);           // shoulders look narrow when turned
    set(0, 960, 300);
    set(11, 960 - half, 400); set(12, 960 + half, 400);         // L, R shoulder (R is image right from behind)
    set(23, 920, 600); set(24, 1000, 600);
    const knee = tall ? 0 : 40 * k;                // knees push forward/out to bend
    set(25, 900 - knee, 750); set(26, 1020 + knee, 750);
    set(27, 860, 900); set(28, 1060, 900);
    set(13, 860, 500);
    // hitting arm: slow before, very fast through contact, ends above left shoulder
    let wx = 1100, wy = 560;
    if (swingT != null) {
      if (swingT < -0.1) { wx = 1150; wy = 560; }
      else if (swingT <= 0.2) { const p = (swingT + 0.1) / 0.3; wx = 1150 - 400 * p; wy = 560 - 260 * p; }
      else if (swingT <= 0.5) { wx = 750; wy = 300; }
      else { const p = (swingT - 0.5) / 0.4; wx = 750 + 350 * p; wy = 300 + 260 * p; }   // slow recovery
    }
    const ex = jammed ? (960 + half + wx) / 2 + 60 : (960 + half + wx) / 2, ey = jammed ? 470 : (400 + wy) / 2;
    set(14, ex, ey); set(16, wx, wy);
    frames.push({ t: Math.round(t * 1000) / 1000, lm });
  }
  return frames;
}

let r = C.analyze(fakeFrames(), { hand: 'right', w: 1920, h: 1080 });
check('finds both forehands', r.swings.length === 2, r.swings.map(s => s.t));
check('contact near 1.5 s and 3.5 s', r.swings.length === 2 && Math.abs(r.swings[0].t - 1.5) < 0.2 && Math.abs(r.swings[1].t - 3.5) < 0.2, r.swings.map(s => s.t));
check('unit turn measured (about 60%)', r.avg.turn > 45 && r.avg.turn < 75, r.avg.turn);
check('knees bent at load', r.avg.kneeLoad < 160, r.avg.kneeLoad);
check('finish reaches the opposite shoulder', r.avg.finish >= 90, r.avg.finish);
check('head still', r.avg.headStill < 0.05, r.avg.headStill);
check('stance width about 1.6 shoulders', r.avg.base > 1.0 && r.avg.base < 3, r.avg.base);
check('every check has a value', r.checks.every(c => Number.isFinite(c.value)), r.checks);

const tall = C.analyze(fakeFrames({ tall: true }), { hand: 'right', w: 1920, h: 1080 });
check('standing tall is flagged', tall.checks.find(c => c.key === 'kneeLoad').ok === false, tall.avg.kneeLoad);

const still = C.analyze(fakeFrames({ swings: [] }), { hand: 'right', w: 1920, h: 1080 });
check('no swing, no forehands', still.swings.length === 0, still.swings);

const empty = C.analyze([{ t: 0, lm: null }, { t: 0.033, lm: null }], {});
check('no body in frame does not crash', empty.swings.length === 0 && empty.tracked === 0, empty);

const lefty = C.analyze(fakeFrames(), { hand: 'left', w: 1920, h: 1080 });
check('left-hand setting reads the other arm (no swings in this clip)', lefty.swings.length === 0, lefty.swings.length);

const text = C.claudePrompt(r, 'Ishmael');
check('Claude prompt names the player and the numbers', text.includes('Ishmael') && text.includes('Unit turn') && text.includes('2 swings'), text);
check('angle helper: right angle', Math.round(C.angle({ x: 0, y: 1 }, { x: 0, y: 0 }, { x: 1, y: 0 })) === 90, null);

// Golf, face-on, right-handed: lead (left) side is on image right. Address 0-1.0 s, top at 1.9 s,
// impact at 2.2 s (3:1 tempo), finish by 2.8 s with hands high and hips over the lead foot.
function fakeGolf({ bentArm = false, sway = 0 } = {}) {
  const frames = [];
  const lerp = (a, b, p) => a + (b - a) * Math.max(0, Math.min(1, p));
  for (let t = 0; t < 4; t += 1 / 30) {
    const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 1 }));
    const set = (i, x, y) => { lm[i] = { x: x / 1920, y: y / 1080, visibility: 1 }; };
    let hx = 960, hy = 620, turn = 0, hip = 0;
    if (t >= 1.0 && t < 1.9) { const p = (t - 1.0) / 0.9; hx = lerp(960, 820, p); hy = lerp(620, 300, p); turn = p; }
    else if (t >= 1.9 && t < 2.2) { const p = ((t - 1.9) / 0.3) ** 2; hx = lerp(820, 960, p); hy = lerp(300, 620, p); turn = 1 - p; hip = 20 * p; }
    else if (t >= 2.2) { const p = (t - 2.2) / 0.6; hx = lerp(960, 1080, p); hy = lerp(620, 280, p); hip = lerp(20, 95, p); }
    const half = 90 * (1 - 0.6 * turn);
    set(0, 960 + sway * turn * 100, 300);
    set(12, 960 - half, 400); set(11, 960 + half, 400);              // R (trail) image left, L (lead) image right
    set(24, 920 + hip, 600); set(23, 1000 + hip, 600);
    set(26, 900, 750); set(25, 1020, 750); set(28, 860, 900); set(27, 1060, 900);
    // lead arm: shoulder -> hands, elbow on the line (straight) or bent out
    const lsx = 960 + half, lsy = 400;
    const ex = (lsx + hx) / 2 + (bentArm ? 40 : 0), ey = (lsy + hy) / 2 + (bentArm ? -80 : 0);
    set(13, ex, ey); set(15, hx + 5, hy); set(16, hx - 5, hy); set(14, (960 - half + hx) / 2, (400 + hy) / 2);
    frames.push({ t: Math.round(t * 1000) / 1000, lm });
  }
  return frames;
}
const g = C.analyze(fakeGolf(), { hand: 'right', w: 1920, h: 1080, sport: 'golf_swing' });
check('golf: finds the one swing', g.swings.length === 1, g.swings.map(s => s.t));
check('golf: impact near 2.2 s', g.swings.length === 1 && Math.abs(g.swings[0].t - 2.2) < 0.1, g.swings.map(s => s.t));
check('golf: tempo about 3:1', g.avg.tempo > 2.6 && g.avg.tempo < 3.4, g.avg.tempo);
check('golf: shoulder turn about 60%', g.avg.turn > 50 && g.avg.turn < 70, g.avg.turn);
check('golf: straight lead arm passes', g.checks.find(c => c.key === 'leadArm').ok === true, g.avg.leadArm);
check('golf: steady head passes', g.checks.find(c => c.key === 'headSway').ok === true, g.avg.headSway);
check('golf: hips shift toward target', g.avg.hipShift > 0.05 && g.avg.hipShift < 0.6, g.avg.hipShift);
check('golf: high finish', g.avg.finish >= 100, g.avg.finish);
check('golf: weight on lead foot at finish', g.avg.weightFinish >= 60, g.avg.weightFinish);
const gb = C.analyze(fakeGolf({ bentArm: true, sway: 1 }), { hand: 'right', w: 1920, h: 1080, sport: 'golf_swing' });
check('golf: bent lead arm flagged', gb.checks.find(c => c.key === 'leadArm').ok === false, gb.avg.leadArm);
check('golf: head sway flagged', gb.checks.find(c => c.key === 'headSway').ok === false, gb.avg.headSway);
check('golf: Claude prompt is a golf prompt', C.claudePrompt(g, 'Nate').includes('golf coach') && C.claudePrompt(g, 'Nate').includes('Tempo'), null);

/* ---------- 2. page ---------- */
let pw = null;
try { pw = req('playwright'); } catch { console.log('SKIP  page test (Playwright not installed)'); }
if (pw) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'swing-'));
  const clip = path.join(tmp, 'empty-court.mp4');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=green:s=640x360:d=2:r=30', '-pix_fmt', 'yuv420p', clip]);
  const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };
  const server = http.createServer((q, res) => {
    let p = path.join(here, decodeURIComponent(new URL(q.url, 'http://x').pathname));
    if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
    if (!p.startsWith(here) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res);
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const browser = await pw.chromium.launch();
  const page = await browser.newPage({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  if (process.env.MP_LOCAL) await page.route('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/**', route => {
    const f = path.join(process.env.MP_LOCAL, new URL(route.request().url()).pathname.split('@1.3.0/')[1]);
    route.fulfill({ path: f, contentType: TYPES[path.extname(f)] || 'application/octet-stream' });
  });
  if (process.env.MODEL_LOCAL) await page.route('https://storage.googleapis.com/mediapipe-models/**', route => route.fulfill({ path: process.env.MODEL_LOCAL }));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  check('page opens with the camera hint', (await page.textContent('#camera-hint')).includes('behind'), null);
  await page.setInputFiles('#file', clip);
  await page.waitForFunction(() => /Done|wrong/.test(document.getElementById('status').textContent), null, { timeout: 120000 });
  const st = await page.textContent('#status'), sum = await page.textContent('#summary');
  check('tracks a clip end to end', st === 'Done.', st);
  check('empty court: says no forehands found', sum.includes('Could not find a player'), sum);
  check('no page errors', errors.length === 0, errors);
  await page.screenshot({ path: path.join(tmp, 'swing-lab.png'), fullPage: true });
  console.log('screenshot: ' + path.join(tmp, 'swing-lab.png'));
  await page.click('text=Golf swing');
  check('golf picker swaps the camera hint', (await page.textContent('#camera-hint')).includes('face-on'), await page.textContent('#camera-hint'));
  await page.reload();
  check('sport choice is remembered', await page.isChecked('input[value=golf_swing]'), null);
  await page.screenshot({ path: path.join(tmp, 'swing-lab-golf.png'), fullPage: true });
  await browser.close(); server.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
