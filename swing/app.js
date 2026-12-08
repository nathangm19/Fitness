// Swing Lab page code. Pose tracking runs on the phone (MediaPipe); the video never leaves it.
const C = window.SwingCore;
let SPORT = localStorage.getItem('swing-v1-sport') || 'tennis_forehand';
if (!C.SPORTS[SPORT]) SPORT = 'tennis_forehand';
let CFG = C.SPORTS[SPORT];
const MP = window.SWING_MP_BASE || 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0';
const MODEL = window.SWING_MODEL_URL || 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task';
const STEP = 1 / 30, MAX_SEC = 20, KEY = 'swing-v1';
const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28]];

const $ = id => document.getElementById(id);
const video = $('video'), canvas = $('frame'), ctx = canvas.getContext('2d');
let landmarker = null, frames = [], result = null, current = 0;

function setSport(key) {
  SPORT = key; CFG = C.SPORTS[key];
  localStorage.setItem('swing-v1-sport', key);
  document.querySelector(`input[name=sport][value=${key}]`).checked = true;
  $('camera-hint').textContent = CFG.camera;
  $('clip-hint').textContent = CFG.clip;
  $('sport-label').textContent = CFG.label;
  $('results').hidden = true; $('coach').hidden = true; result = null;
}
document.querySelectorAll('input[name=sport]').forEach(r => r.addEventListener('change', () => setSport(r.value)));
$('who').value = localStorage.getItem(KEY + '-who') || '';
$('who').addEventListener('change', () => localStorage.setItem(KEY + '-who', $('who').value.trim()));
const hand = () => document.querySelector('input[name=hand]:checked').value;
const status = t => { $('status').textContent = t; };

async function getLandmarker() {
  if (landmarker) return landmarker;
  status('Loading the pose model (first time only, about 6 MB)...');
  const vision = await import(MP + '/vision_bundle.mjs');
  const fileset = await vision.FilesetResolver.forVisionTasks(MP + '/wasm');
  const make = delegate => vision.PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MODEL, delegate }, runningMode: 'VIDEO', numPoses: 1
  });
  try { landmarker = await make('GPU'); } catch { landmarker = await make('CPU'); }
  return landmarker;
}

const seek = t => new Promise(res => { video.addEventListener('seeked', res, { once: true }); video.currentTime = t; });

async function track(file) {
  const lm = await getLandmarker();
  video.src = URL.createObjectURL(file);
  await new Promise((res, rej) => { video.onloadeddata = res; video.onerror = () => rej(new Error('This phone could not open that video.')); });
  const end = Math.min(video.duration || 0, MAX_SEC);
  frames = [];
  $('prog').hidden = false;
  let ts = 0;
  for (let t = 0; t < end; t += STEP) {
    await seek(t);
    ts = Math.max(ts + 1, Math.round(t * 1000));
    const out = lm.detectForVideo(video, ts);
    frames.push({ t, lm: out.landmarks && out.landmarks[0] ? out.landmarks[0].map(p => ({ x: p.x, y: p.y, visibility: p.visibility })) : null });
    $('prog').value = t / end;
    if (frames.length % 15 === 0) status(`Tracking... ${Math.round(t)} of ${Math.round(end)} s`);
  }
  $('prog').hidden = true;
}

function draw(frame) {
  const w = video.videoWidth, h = video.videoHeight, s = Math.min(1, 1280 / w);
  canvas.width = Math.round(w * s); canvas.height = Math.round(h * s);
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  if (!frame || !frame.lm) return;
  const P = i => [frame.lm[i].x * canvas.width, frame.lm[i].y * canvas.height];
  const leftArm = CFG.arm === 'lead' ? hand() !== 'left' : hand() === 'left';
  const hit = leftArm ? [11, 13, 15] : [12, 14, 16];
  ctx.lineWidth = Math.max(3, canvas.width / 300); ctx.lineCap = 'round';
  for (const [a, b] of BONES) {
    ctx.strokeStyle = hit.includes(a) && hit.includes(b) ? '#fbbf24' : '#38bdf8';
    ctx.beginPath(); ctx.moveTo(...P(a)); ctx.lineTo(...P(b)); ctx.stroke();
  }
  ctx.fillStyle = '#fff';
  for (const i of [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) { const [x, y] = P(i); ctx.beginPath(); ctx.arc(x, y, ctx.lineWidth, 0, 7); ctx.fill(); }
}

async function show(i) {
  current = i;
  const s = result.swings[i];
  await seek(s.t);
  draw(frames[s.index]);
  document.querySelectorAll('#swing-picker .btn').forEach((b, j) => b.classList.toggle('on', j === i));
}

function render() {
  const r = result;
  $('results').hidden = false;
  if (!r.swings.length) {
    $('summary').textContent = r.tracked
      ? `Tracked the body in ${r.tracked} of ${r.frames} frames but found no ${CFG.unitName}s. Check the whole body is in frame and the camera is still.`
      : 'Could not find a player in this clip. Film the whole body, head to feet. ' + CFG.camera;
    $('coach').hidden = true; $('checks').hidden = true; $('fixes').innerHTML = ''; $('swing-picker').innerHTML = '';
    draw(frames.find(f => f.lm)); return;
  }
  $('checks').hidden = false;
  $('summary').textContent = `Found ${r.swings.length} ${CFG.unitName}${r.swings.length > 1 ? 's' : ''}. Body tracked in ${Math.round(100 * r.tracked / r.frames)}% of frames. Numbers below are the average. Tap a swing to see its ${CFG.score === 'golf' ? 'impact' : 'contact'} frame.`;
  $('swing-picker').innerHTML = r.swings.map((s, i) => `<button class="btn small">#${i + 1} · ${s.t.toFixed(1)}s</button>`).join('');
  document.querySelectorAll('#swing-picker .btn').forEach((b, i) => b.onclick = () => show(i));
  $('checks').tBodies[0].innerHTML = r.checks.map(c => `<tr><td>${c.label}</td><td class="${c.ok === false ? 'bad' : c.ok ? 'ok' : ''}">${C.fmt(c.value, c.unit)}</td><td>${C.fmt(c.lo, c.unit)} to ${C.fmt(c.hi, c.unit)}</td></tr>`).join('');
  const fixes = r.checks.filter(c => c.ok === false);
  $('fixes').innerHTML = fixes.length ? fixes.map(c => `<p><b>${c.label}.</b> ${c.fix}</p>`).join('') : '<p style="border-color:var(--good)">Everything is inside the target ranges. Tighten the ranges or film a harder drill.</p>';
  $('coach').hidden = false;
  $('prompt').value = C.claudePrompt(r, $('who').value.trim() || 'the player');
  show(0);
}

$('file').addEventListener('change', async e => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    await track(f);
    status('Working out the swings...');
    result = C.analyze(frames, { hand: hand(), w: video.videoWidth, h: video.videoHeight, sport: SPORT });
    render();
    status('Done.');
  } catch (err) { status('Something went wrong: ' + (err.message || err)); $('prog').hidden = true; }
  e.target.value = '';
});

$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('prompt').value); $('copy').textContent = 'Copied'; }
  catch { $('prompt').select(); document.execCommand('copy'); $('copy').textContent = 'Copied'; }
  setTimeout(() => { $('copy').textContent = 'Copy for Claude'; }, 2000);
};

$('save-img').onclick = () => canvas.toBlob(async blob => {
  const name = `swing-${new Date().toISOString().slice(0, 10)}-${current + 1}.jpg`;
  const file = new File([blob], name, { type: 'image/jpeg' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch { /* fall through to download */ } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
}, 'image/jpeg', 0.9);

const history = () => JSON.parse(localStorage.getItem(KEY) || '[]');
function renderHistory() {
  const h = history();
  $('history-empty').hidden = h.length > 0;
  const esc = t => String(t || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  $('history').tBodies[0].innerHTML = h.map(s => {
    const cfg = C.SPORTS[s.sport || 'tennis_forehand'];
    const on = s.onTarget != null ? s.onTarget : cfg.metrics.filter(m => Number.isFinite(s.avg[m.key]) && s.avg[m.key] >= m.lo && s.avg[m.key] <= m.hi).length;
    return `<tr><td>${s.date}</td><td>${esc(s.who)}</td><td>${cfg.label}</td><td>${s.swings}</td><td>${on} of ${cfg.metrics.length}</td></tr>`;
  }).join('');
}
$('log').onclick = () => {
  if (!result) return;
  const h = history();
  h.unshift({ date: new Date().toLocaleDateString('en-CA'), who: $('who').value.trim(), sport: SPORT, swings: result.swings.length, avg: result.avg, onTarget: result.checks.filter(c => c.ok).length });
  localStorage.setItem(KEY, JSON.stringify(h.slice(0, 200)));
  renderHistory(); $('log').textContent = 'Saved';
  setTimeout(() => { $('log').textContent = 'Save to history'; }, 2000);
};
setSport(SPORT);
renderHistory();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
