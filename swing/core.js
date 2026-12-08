// Swing Lab core: all the geometry and scoring, no page code.
// Input is a list of pose frames from MediaPipe Pose Landmarker:
//   frames = [{ t: seconds, lm: [{x, y, visibility}] x33 or null }]
// x and y are 0..1 of the video width and height; they are scaled to pixels here so
// angles are true for any video shape. Works in the browser (window.SwingCore) and in Node.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SwingCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // MediaPipe landmark numbers. L and R are the player's own left and right.
  const P = { nose: 0, lSh: 11, rSh: 12, lEl: 13, rEl: 14, lWr: 15, rWr: 16, lHip: 23, rHip: 24, lKn: 25, rKn: 26, lAn: 27, rAn: 28 };

  // Each sport is one entry. A new sport (golf) is a new entry plus its own swing finder.
  // lo/hi are the target range; edit them with your coach's numbers.
  const SPORTS = {
    tennis_forehand: {
      label: 'Tennis forehand',
      camera: 'Film from behind, on the fence or a tripod at waist height, landscape, whole body in frame.',
      minGapSec: 0.9,          // two forehands can't be closer than this
      prepSec: 1.2,            // how far before contact to look for the turn and the knee load
      finishSec: 0.6,          // how far after contact to look for the finish
      metrics: [
        { key: 'turn', label: 'Unit turn', unit: '%', lo: 35, hi: 100, fix: 'Turn the shoulders earlier. Non-hitting hand on the racket throat until the ball bounces.' },
        { key: 'kneeLoad', label: 'Knee bend at load', unit: '°', lo: 110, hi: 155, fix: 'Sit into the legs before the swing. Knees bent like a quarter squat, then push up through the ball.' },
        { key: 'elbow', label: 'Hitting elbow at contact', unit: '°', lo: 100, hi: 180, fix: 'Arm is jammed at contact. Make room: step away from the ball and hit it further from the body.' },
        { key: 'contactHeight', label: 'Contact height', unit: '%', lo: 15, hi: 100, fix: 'Ball is low at contact. Move your feet so you meet it between waist and shoulder.' },
        { key: 'headStill', label: 'Head movement at contact', unit: '', lo: 0, hi: 0.15, fix: 'Head moves at contact. Keep eyes on the contact point until the ball is gone.' },
        { key: 'finish', label: 'Finish over the shoulder', unit: '%', lo: 60, hi: 100, fix: 'Swing stops short. Finish with the racket over the opposite shoulder, catch it with the other hand.' },
        { key: 'base', label: 'Stance width', unit: '×', lo: 1.2, hi: 3, fix: 'Feet too close. Wider base, about one and a half shoulder widths.' }
      ]
    }
  };

  const px = (p, w, h) => p ? { x: p.x * w, y: p.y * h, v: p.visibility == null ? 1 : p.visibility } : null;
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  // angle at b between a-b-c, degrees 0..180
  function angle(a, b, c) {
    const v1 = { x: a.x - b.x, y: a.y - b.y }, v2 = { x: c.x - b.x, y: c.y - b.y };
    const d = Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y);
    if (!d) return NaN;
    return Math.acos(Math.max(-1, Math.min(1, (v1.x * v2.x + v1.y * v2.y) / d))) * 180 / Math.PI;
  }
  const median = a => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); if (!s.length) return NaN; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const mean = a => { const s = a.filter(Number.isFinite); return s.length ? s.reduce((x, y) => x + y, 0) / s.length : NaN; };

  // Body points for one frame, in pixels, named by role (hit = hitting side, off = other side).
  function body(f, hand, w, h) {
    if (!f || !f.lm) return null;
    const L = i => px(f.lm[i], w, h);
    const right = hand !== 'left';
    const b = {
      nose: L(P.nose),
      hitSh: L(right ? P.rSh : P.lSh), offSh: L(right ? P.lSh : P.rSh),
      hitEl: L(right ? P.rEl : P.lEl), hitWr: L(right ? P.rWr : P.lWr),
      hitHip: L(right ? P.rHip : P.lHip), offHip: L(right ? P.lHip : P.rHip),
      lKn: L(P.lKn), rKn: L(P.rKn), lAn: L(P.lAn), rAn: L(P.rAn), lHip: L(P.lHip), rHip: L(P.rHip)
    };
    if (Object.values(b).some(p => !p)) return null;
    b.shMid = mid(b.hitSh, b.offSh); b.hipMid = mid(b.hitHip, b.offHip);
    b.torso = dist(b.shMid, b.hipMid);
    b.shW = dist(b.hitSh, b.offSh);
    return b.torso > 0 ? b : null;
  }

  // Hitting-wrist speed in torso lengths per second, lightly smoothed.
  function wristSpeed(bodies, times) {
    const raw = bodies.map((b, i) => {
      if (!i || !b || !bodies[i - 1]) return NaN;
      const dt = times[i] - times[i - 1];
      return dt > 0 ? dist(b.hitWr, bodies[i - 1].hitWr) / ((b.torso + bodies[i - 1].torso) / 2) / dt : NaN;
    });
    return raw.map((_, i) => mean(raw.slice(Math.max(0, i - 1), i + 2)));
  }

  // Contact moments: peaks of wrist speed, well above the clip's normal movement, spaced apart.
  function findSwings(speed, times, minGapSec) {
    const ok = speed.filter(Number.isFinite);
    if (ok.length < 5) return [];
    const top = Math.max(...ok), base = median(ok);
    const floor = Math.max(base * 3, top * 0.45, 2);   // 2 torso lengths a second is a slow swing
    const peaks = [];
    for (let i = 1; i < speed.length - 1; i++) {
      const s = speed[i];
      if (!(s >= floor) || !(s >= (speed[i - 1] || 0)) || !(s > (speed[i + 1] || 0))) continue;
      const last = peaks[peaks.length - 1];
      if (last != null && times[i] - times[last] < minGapSec) { if (s > speed[last]) peaks[peaks.length - 1] = i; continue; }
      peaks.push(i);
    }
    return peaks;
  }

  const inWindow = (times, t0, t1) => times.map((t, i) => (t >= t0 && t <= t1 ? i : -1)).filter(i => i >= 0);

  function swingMetrics(bodies, times, c, cfg) {
    const b = bodies[c];
    const prep = inWindow(times, times[c] - cfg.prepSec, times[c]).filter(i => bodies[i]);
    const after = inWindow(times, times[c], times[c] + cfg.finishSec).filter(i => bodies[i]);
    const near = inWindow(times, times[c] - 0.15, times[c] + 0.15).filter(i => bodies[i]);

    // Unit turn, seen from behind: shoulders look narrow when turned side-on.
    const widths = prep.map(i => bodies[i].shW / bodies[i].torso);
    const turn = widths.length ? (1 - Math.min(...widths) / Math.max(...widths)) * 100 : NaN;

    const knee = i => mean([angle(bodies[i].lHip, bodies[i].lKn, bodies[i].lAn), angle(bodies[i].rHip, bodies[i].rKn, bodies[i].rAn)]);
    const kneeLoad = prep.length ? Math.min(...prep.map(knee)) : NaN;

    const elbow = angle(b.hitSh, b.hitEl, b.hitWr);
    const contactHeight = (b.hipMid.y - b.hitWr.y) / (b.hipMid.y - b.shMid.y) * 100;

    const nx = near.map(i => bodies[i].nose.x), ny = near.map(i => bodies[i].nose.y);
    const headStill = near.length > 1 ? Math.hypot(Math.max(...nx) - Math.min(...nx), Math.max(...ny) - Math.min(...ny)) / b.torso : NaN;

    // Finish: how high the hitting hand gets, up to the opposite shoulder (100%), after contact.
    const fin = after.map(i => { const q = bodies[i]; return (q.hipMid.y - q.hitWr.y) / (q.hipMid.y - q.offSh.y) * 100; });
    const finish = fin.length ? Math.min(100, Math.max(0, Math.max(...fin))) : NaN;

    const base = dist(b.lAn, b.rAn) / b.shW;
    return { t: times[c], index: c, turn, kneeLoad, elbow, contactHeight, headStill, finish, base };
  }

  // Main entry. Returns swings, the average of each metric, and a pass/fix check per metric.
  function analyze(frames, opts) {
    const o = Object.assign({ hand: 'right', w: 1920, h: 1080, sport: 'tennis_forehand' }, opts || {});
    const cfg = SPORTS[o.sport];
    const times = frames.map(f => f.t);
    const bodies = frames.map(f => body(f, o.hand, o.w, o.h));
    const tracked = bodies.filter(Boolean).length;
    const speed = wristSpeed(bodies, times);
    const swings = findSwings(speed, times, cfg.minGapSec).map(c => swingMetrics(bodies, times, c, cfg));
    const avg = {};
    for (const m of cfg.metrics) avg[m.key] = mean(swings.map(s => s[m.key]));
    const checks = cfg.metrics.map(m => {
      const v = avg[m.key];
      const ok = Number.isFinite(v) ? v >= m.lo && v <= m.hi : null;
      return { key: m.key, label: m.label, unit: m.unit, value: v, lo: m.lo, hi: m.hi, ok, fix: ok === false ? m.fix : '' };
    });
    return { sport: o.sport, hand: o.hand, frames: frames.length, tracked, swings, avg, checks, speed };
  }

  function fmt(v, unit) {
    if (!Number.isFinite(v)) return '–';
    if (unit === '×' || unit === '') return v.toFixed(2) + (unit || '');
    return Math.round(v) + unit;
  }

  // The text Nate pastes into Claude with the contact-frame picture.
  function claudePrompt(res, who) {
    const cfg = SPORTS[res.sport];
    const lines = res.checks.map(c => `- ${c.label}: ${fmt(c.value, c.unit)} (target ${fmt(c.lo, c.unit)} to ${fmt(c.hi, c.unit)})${c.ok === false ? '  <- outside target' : ''}`);
    return [
      `Act as a tennis coach for ${who || 'my son'}, a junior player. ${cfg.label}, ${res.hand}-handed.`,
      `Pose tracking on a phone video filmed from behind measured ${res.swings.length} swings. Averages:`,
      ...lines,
      '',
      'Notes on the numbers: unit turn is how side-on the shoulders get before the swing; contact height 0% is hip level and 100% is shoulder level; head movement is in torso lengths; stance width is ankles over shoulder width.',
      'The picture attached is the contact frame with the tracked skeleton.',
      'Give me the top two fixes in plain words, one drill for each that we can do in 15 minutes, and what to film next session to check it worked. Keep it short.'
    ].join('\n');
  }

  return { P, SPORTS, angle, body, wristSpeed, findSwings, analyze, fmt, claudePrompt, median, mean };
});
