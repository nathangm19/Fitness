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

  // Each sport is one entry. lo/hi are the target range; edit them with your coach's numbers.
  //   track: which point's speed finds the swing (hitWr = hitting wrist, hands = both hands together)
  //   arm:   which arm the picture highlights (hit = hitting arm, lead = golf lead arm)
  const SPORTS = {
    tennis_forehand: {
      label: 'Tennis forehand', unitName: 'forehand', coach: 'a tennis coach', track: 'hitWr', arm: 'hit', score: 'tennis',
      camera: 'Film from behind, on the fence or a tripod at waist height, landscape, whole body in frame.',
      clip: '5 to 10 forehands in one clip, 20 seconds max. Slow-motion or 60 fps is better.',
      view: 'filmed from behind',
      minGapSec: 0.9,          // two forehands can't be closer than this
      prepSec: 1.2,            // how far before contact to look for the turn and the knee load
      finishSec: 0.6,          // how far after contact to look for the finish
      notes: 'Unit turn is how side-on the shoulders get before the swing; contact height 0% is hip level and 100% is shoulder level; head movement is in torso lengths; stance width is ankles over shoulder width.',
      metrics: [
        { key: 'turn', label: 'Unit turn', unit: '%', lo: 35, hi: 100, fix: 'Turn the shoulders earlier. Non-hitting hand on the racket throat until the ball bounces.' },
        { key: 'kneeLoad', label: 'Knee bend at load', unit: '°', lo: 110, hi: 155, fix: 'Sit into the legs before the swing. Knees bent like a quarter squat, then push up through the ball.' },
        { key: 'elbow', label: 'Hitting elbow at contact', unit: '°', lo: 100, hi: 180, fix: 'Arm is jammed at contact. Make room: step away from the ball and hit it further from the body.' },
        { key: 'contactHeight', label: 'Contact height', unit: '%', lo: 15, hi: 100, fix: 'Ball is low at contact. Move your feet so you meet it between waist and shoulder.' },
        { key: 'headStill', label: 'Head movement at contact', unit: '', lo: 0, hi: 0.15, fix: 'Head moves at contact. Keep eyes on the contact point until the ball is gone.' },
        { key: 'finish', label: 'Finish over the shoulder', unit: '%', lo: 60, hi: 100, fix: 'Swing stops short. Finish with the racket over the opposite shoulder, catch it with the other hand.' },
        { key: 'base', label: 'Stance width', unit: '×', lo: 1.2, hi: 3, fix: 'Feet too close. Wider base, about one and a half shoulder widths.' }
      ]
    },
    golf_swing: {
      label: 'Golf swing', unitName: 'swing', coach: 'a golf coach', track: 'hands', arm: 'lead', score: 'golf',
      camera: 'Film face-on: camera level with the hands, straight in front of the chest, landscape, club and whole body in frame.',
      clip: 'One clip per swing works best, up to 3 swings in 20 seconds. Slow-motion or 60 fps is better.',
      view: 'filmed face-on',
      minGapSec: 3,            // full swings are at least this far apart
      prepSec: 2.5,            // how far before impact to look for address and the top
      finishSec: 1.2,          // how far after impact to look for the finish
      notes: 'Tempo is backswing time over downswing time (tour average is about 3); shoulder turn is how side-on the shoulders get at the top; head sway is in torso lengths; hip shift is in shoulder widths toward the target; finish height 100% is hands at shoulder level; weight at finish 100% is hips over the lead foot.',
      metrics: [
        { key: 'tempo', label: 'Tempo (back : down)', unit: ':1', lo: 2.3, hi: 3.7, fix: 'Rhythm is off. Count "one-two" going back and "three" coming down.' },
        { key: 'turn', label: 'Shoulder turn at the top', unit: '%', lo: 40, hi: 100, fix: 'Short turn. Turn the lead shoulder under the chin before the arms lift.' },
        { key: 'leadArm', label: 'Lead arm at the top', unit: '°', lo: 150, hi: 180, fix: 'Lead arm folds at the top. Shorter backswing with a straight, not locked, lead arm.' },
        { key: 'headSway', label: 'Head sway', unit: '', lo: 0, hi: 0.2, fix: 'Head drifts. Turn around the spine, keep the head over the ball until impact.' },
        { key: 'hipShift', label: 'Hip shift to target at impact', unit: '×', lo: 0.05, hi: 0.6, fix: 'Weight stays back or slides. Bump the lead hip toward the target to start the downswing, then turn.' },
        { key: 'finish', label: 'Finish height', unit: '%', lo: 100, hi: 200, fix: 'Swing stops early. Swing through to a full finish, hands high.' },
        { key: 'weightFinish', label: 'Weight on lead foot at finish', unit: '%', lo: 60, hi: 130, fix: 'Falls back at the finish. Hold the finish 3 seconds, belt buckle to the target, back heel up.' }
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

  // Body points for one frame, in pixels, named by role.
  // hit = racket / dominant side, off = other side. For golf, lead = the side nearer the target
  // (left side for a right-handed golfer) and trail = the other.
  function body(f, hand, w, h) {
    if (!f || !f.lm) return null;
    const L = i => px(f.lm[i], w, h);
    const right = hand !== 'left';
    const b = {
      nose: L(P.nose),
      hitSh: L(right ? P.rSh : P.lSh), offSh: L(right ? P.lSh : P.rSh),
      hitEl: L(right ? P.rEl : P.lEl), hitWr: L(right ? P.rWr : P.lWr),
      offEl: L(right ? P.lEl : P.rEl), offWr: L(right ? P.lWr : P.rWr),
      hitHip: L(right ? P.rHip : P.lHip), offHip: L(right ? P.lHip : P.rHip),
      hitAn: L(right ? P.rAn : P.lAn), offAn: L(right ? P.lAn : P.rAn),
      lKn: L(P.lKn), rKn: L(P.rKn), lAn: L(P.lAn), rAn: L(P.rAn), lHip: L(P.lHip), rHip: L(P.rHip)
    };
    if (Object.values(b).some(p => !p)) return null;
    b.shMid = mid(b.hitSh, b.offSh); b.hipMid = mid(b.hitHip, b.offHip);
    b.hands = mid(b.hitWr, b.offWr);
    b.torso = dist(b.shMid, b.hipMid);
    b.shW = dist(b.hitSh, b.offSh);
    return b.torso > 0 ? b : null;
  }

  // Speed of one tracked point in torso lengths per second, lightly smoothed.
  function wristSpeed(bodies, times, key) {
    const k = key || 'hitWr';
    const raw = bodies.map((b, i) => {
      if (!i || !b || !bodies[i - 1]) return NaN;
      const dt = times[i] - times[i - 1];
      return dt > 0 ? dist(b[k], bodies[i - 1][k]) / ((b.torso + bodies[i - 1].torso) / 2) / dt : NaN;
    });
    return raw.map((_, i) => mean(raw.slice(Math.max(0, i - 1), i + 2)));
  }

  // Contact moments: peaks of speed, well above the clip's normal movement, spaced apart.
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

  function tennisMetrics(bodies, times, c, cfg) {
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

  // Golf, face-on. c is impact (peak hand speed). Works back to the top (hands highest) and
  // to address (hands last still before the takeaway).
  function golfMetrics(bodies, times, c, cfg, speed) {
    const b = bodies[c];
    const pre = inWindow(times, times[c] - cfg.prepSec, times[c]).filter(i => bodies[i] && i < c);
    const after = inWindow(times, times[c], times[c] + cfg.finishSec).filter(i => bodies[i] && i > c);
    const out = { t: times[c], index: c };
    if (!pre.length) return out;

    let top = pre[0];
    for (const i of pre) if (bodies[i].hands.y < bodies[top].hands.y) top = i;
    // address: walk back from the top until the hands are nearly still
    const still = speed[c] * 0.12;
    let start = pre[0];
    for (let i = top - 1; i >= pre[0]; i--) { if (bodies[i] && Number.isFinite(speed[i]) && speed[i] < still) { start = i; break; } }
    const a = bodies[start], tp = bodies[top];

    const down = times[c] - times[top], back = times[top] - times[start];
    out.tempo = down > 0 && back > 0 ? back / down : NaN;
    out.turn = (1 - (tp.shW / tp.torso) / (a.shW / a.torso)) * 100;
    out.leadArm = angle(tp.offSh, tp.offEl, tp.offWr);
    out.headSway = Math.max(...pre.filter(i => i >= start).concat(c).map(i => Math.abs(bodies[i].nose.x - a.nose.x))) / a.torso;
    const toTarget = Math.sign(a.offSh.x - a.hitSh.x) || 1;        // lead side is the target side
    out.hipShift = (b.hipMid.x - a.hipMid.x) * toTarget / a.shW;
    const fin = after.map(i => { const q = bodies[i]; return (q.hipMid.y - q.hands.y) / (q.hipMid.y - q.shMid.y) * 100; });
    out.finish = fin.length ? Math.max(0, Math.min(200, Math.max(...fin))) : NaN;
    const end = after.length ? bodies[after[after.length - 1]] : null;
    out.weightFinish = end ? (end.hipMid.x - end.hitAn.x) / (end.offAn.x - end.hitAn.x) * 100 : NaN;
    out.top = top; out.address = start;
    return out;
  }

  // Main entry. Returns swings, the average of each metric, and a pass/fix check per metric.
  function analyze(frames, opts) {
    const o = Object.assign({ hand: 'right', w: 1920, h: 1080, sport: 'tennis_forehand' }, opts || {});
    const cfg = SPORTS[o.sport];
    const times = frames.map(f => f.t);
    const bodies = frames.map(f => body(f, o.hand, o.w, o.h));
    const tracked = bodies.filter(Boolean).length;
    const speed = wristSpeed(bodies, times, cfg.track);
    const swings = findSwings(speed, times, cfg.minGapSec).map(c =>
      cfg.score === 'golf' ? golfMetrics(bodies, times, c, cfg, speed) : tennisMetrics(bodies, times, c, cfg));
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
    if (unit === ':1') return v.toFixed(1) + unit;
    return Math.round(v) + unit;
  }

  // The text Nate pastes into Claude with the contact-frame picture.
  function claudePrompt(res, who) {
    const cfg = SPORTS[res.sport];
    const lines = res.checks.map(c => `- ${c.label}: ${fmt(c.value, c.unit)} (target ${fmt(c.lo, c.unit)} to ${fmt(c.hi, c.unit)})${c.ok === false ? '  <- outside target' : ''}`);
    return [
      `Act as ${cfg.coach} for ${who || 'my son'}. ${cfg.label}, ${res.hand}-handed.`,
      `Pose tracking on a phone video ${cfg.view} measured ${res.swings.length} swing${res.swings.length === 1 ? '' : 's'}. Averages:`,
      ...lines,
      '',
      'Notes on the numbers: ' + cfg.notes,
      `The picture attached is the ${cfg.score === 'golf' ? 'impact' : 'contact'} frame with the tracked skeleton.`,
      'Give me the top two fixes in plain words, one drill for each that we can do in 15 minutes, and what to film next session to check it worked. Keep it short.'
    ].join('\n');
  }

  return { P, SPORTS, angle, body, wristSpeed, findSwings, analyze, fmt, claudePrompt, median, mean };
});
