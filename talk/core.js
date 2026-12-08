// Talk Lab core: all the counting and scoring, no page code.
// Inputs:
//   levels = [{ t: seconds, db: loudness in dB }] sampled about 20 times a second while recording
//   text   = the transcript (speech recognition, or typed / pasted)
//   laughs = [seconds] times the listener tapped "Laugh" (comedy)
// Works in the browser (window.TalkCore) and in Node.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TalkCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const PAUSE = 0.6, STALL = 2.0, JOIN = 0.25;   // seconds: a pause, a stall, a gap too short to count

  // Filler words and phrases. Speech recognition often drops "um" and "uh", so counts run low.
  const FILLERS = ['um', 'umm', 'uh', 'uhh', 'er', 'erm', 'ah', 'like', 'you know', 'i mean', 'kind of', 'sort of', 'basically', 'actually', 'literally', 'right', 'so yeah', 'or whatever', 'stuff like that'];

  // Each mode is one entry. lo/hi are the target range: starting points, tune them over time.
  const MODES = {
    speaking: {
      label: 'Public speaking', coach: 'a public speaking coach',
      brief: 'A point, a meeting update or a short talk. 1 to 3 minutes. Say the point in the first 30 seconds.',
      metrics: [
        { key: 'length', label: 'Length', unit: 's', lo: 60, hi: 180, fix: 'Aim for 1 to 3 minutes. Shorter forces the point; longer wanders.' },
        { key: 'wpm', label: 'Pace', unit: ' wpm', lo: 130, hi: 170, fix: 'Pace is off. Conversational is 130 to 170 words a minute. Slow down on the key line.' },
        { key: 'fillers', label: 'Fillers per minute', unit: '/min', lo: 0, hi: 3, fix: 'Swap the filler for a silent pause. Silence reads as confidence.' },
        { key: 'stalls', label: 'Stalls (2 s+) per minute', unit: '/min', lo: 0, hi: 1, fix: 'Word searches show. Use a bridge phrase ("the point is", "what that means is") while the word comes.' },
        { key: 'run', label: 'Average run between pauses', unit: 's', lo: 2.5, hi: 12, fix: 'Staccato bursts. Plan the whole sentence, then say it in one breath.' },
        { key: 'trailOff', label: 'Sentence-end drop', unit: ' dB', lo: 0, hi: 8, fix: 'Sentences trail off. Land the last word: same volume as the first.' },
        { key: 'variety', label: 'Loudness variety', unit: ' dB', lo: 1.5, hi: 20, fix: 'Flat delivery. Push the important words, drop for the asides.' }
      ],
      rubric: 'Score 1 to 5 on: point stated in the first 30 seconds; structure (no more than 3 points, easy to follow); plain words a project manager would use; strong close or clear ask. Then give the two changes that would help most, and rewrite the opening two sentences.'
    },
    story: {
      label: 'Storytelling', coach: 'a storytelling coach (Matthew Dicks, Storyworthy style)',
      brief: 'One story from Homework for Life. 2 to 5 minutes. Find the five-second moment; end on the change.',
      metrics: [
        { key: 'length', label: 'Length', unit: 's', lo: 120, hi: 300, fix: 'Aim for 2 to 5 minutes. Cut throat-clearing at the start.' },
        { key: 'wpm', label: 'Pace', unit: ' wpm', lo: 120, hi: 165, fix: 'Pace is off. Stories breathe at 120 to 165 words a minute. Slow the turn.' },
        { key: 'fillers', label: 'Fillers per minute', unit: '/min', lo: 0, hi: 3, fix: 'Swap the filler for a silent pause.' },
        { key: 'stalls', label: 'Stalls (2 s+) per minute', unit: '/min', lo: 0, hi: 1.5, fix: 'Lost the thread. Fix only the first line, the key line and the last line; tell the scenes fresh.' },
        { key: 'run', label: 'Average run between pauses', unit: 's', lo: 2, hi: 12, fix: 'Choppy. Tell it in scenes, one breath per beat.' },
        { key: 'trailOff', label: 'Sentence-end drop', unit: ' dB', lo: 0, hi: 8, fix: 'Sentences trail off. Land the last word.' },
        { key: 'variety', label: 'Loudness variety', unit: ' dB', lo: 1.5, hi: 20, fix: 'Flat delivery. Drop your voice for the turn, lift it for the stakes.' }
      ],
      rubric: 'Score 1 to 5 on: the five-second moment of change is clear; opens with the opposite of the ending; no throat-clearing; stakes (I wanted something and might not get it); present tense and scenes, not summary; slows down at the turn; ends on the change, not a lesson. Then give the two changes that would help most, and rewrite the first and last lines.'
    },
    comedy: {
      label: 'Comedy', coach: 'a stand-up comedy coach',
      brief: 'One bit, 30 seconds to 3 minutes. Have someone tap Laugh when they laugh.',
      metrics: [
        { key: 'length', label: 'Length', unit: 's', lo: 30, hi: 180, fix: 'Keep a bit under 3 minutes. Cut to the laugh.' },
        { key: 'wpm', label: 'Pace', unit: ' wpm', lo: 140, hi: 185, fix: 'Pace is off. Tight and quick on setups, slow on the punch.' },
        { key: 'fillers', label: 'Fillers per minute', unit: '/min', lo: 0, hi: 2, fix: 'Fillers kill timing. Cut every word that is not setup or punch.' },
        { key: 'stalls', label: 'Stalls (2 s+) per minute', unit: '/min', lo: 0, hi: 2, fix: 'Dead air that is not a laugh pause. Know the next line cold.' },
        { key: 'laughs', label: 'Laughs per minute', unit: '/min', lo: 3, hi: 999, fix: 'Not enough laughs yet. Shorter setups, more tags after each punch.' },
        { key: 'trailOff', label: 'Sentence-end drop', unit: ' dB', lo: 0, hi: 8, fix: 'Punch words fade. Hit the last word; it is the joke.' },
        { key: 'variety', label: 'Loudness variety', unit: ' dB', lo: 1.5, hi: 20, fix: 'Flat delivery. Act it out: voices, volume, attitude.' }
      ],
      rubric: 'Score 1 to 5 on: setup is short and clear; punch word lands at the end of the line; tags after the punch; word economy; attitude or point of view. Mark where laughs came and where they should have. Then punch up two lines and suggest one tag.'
    }
  };

  const mean = a => { const s = a.filter(Number.isFinite); return s.length ? s.reduce((x, y) => x + y, 0) / s.length : NaN; };
  const sd = a => { const s = a.filter(Number.isFinite); if (s.length < 2) return NaN; const m = mean(s); return Math.sqrt(s.reduce((x, y) => x + (y - m) ** 2, 0) / (s.length - 1)); };
  const pct = (a, p) => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN; };

  function words(text) { return (String(text || '').toLowerCase().match(/[a-z0-9']+/g) || []); }

  // Count filler words and phrases, longest first so "you know" is not also two words.
  function countFillers(text) {
    let s = ' ' + words(text).join(' ') + ' ';
    const found = {};
    for (const f of [...FILLERS].sort((a, b) => b.length - a.length)) {
      const re = new RegExp(' ' + f.replace(/ /g, ' ') + ' ', 'g');
      let n = 0;
      s = s.replace(re, () => { n++; return ' | '; });
      // "like" and "right" are fillers only some of the time; count half
      if (n) found[f] = (f === 'like' || f === 'right' || f === 'actually' || f === 'so yeah') ? n / 2 : n;
    }
    const total = Object.values(found).reduce((a, b) => a + b, 0);
    return { total, found };
  }

  // Speech runs from the loudness trace. Speech = louder than the room by 12 dB (adaptive).
  function segments(levels) {
    if (!levels || levels.length < 3) return { runs: [], gaps: [], floor: NaN, threshold: NaN };
    const dbs = levels.map(l => l.db);
    const floor = pct(dbs, 0.1), peak = pct(dbs, 0.95);
    const threshold = Math.min(floor + 12, floor + (peak - floor) * 0.5);
    const raw = [];
    let cur = null;
    const step = (levels[levels.length - 1].t - levels[0].t) / (levels.length - 1) || 0.05;
    for (const l of levels) {
      if (l.db >= threshold) {
        if (cur && l.t - cur.end <= JOIN + step) cur.end = l.t;
        else { cur = { start: l.t, end: l.t }; raw.push(cur); }
      }
    }
    // runs = speech joined across gaps shorter than a pause
    const runs = [];
    for (const r of raw) {
      const last = runs[runs.length - 1];
      if (last && r.start - last.end < PAUSE) last.end = r.end;
      else runs.push({ start: r.start, end: r.end });
    }
    const real = runs.filter(r => r.end - r.start >= 0.15);
    const gaps = real.slice(1).map((r, i) => r.start - real[i].end);
    for (const r of real) {
      const inRun = levels.filter(l => l.t >= r.start && l.t <= r.end && l.db >= threshold);
      r.db = mean(inRun.map(l => l.db));
      const tail = levels.filter(l => l.t >= r.end - 0.3 && l.t <= r.end && l.db >= threshold);
      const body = inRun.filter(l => l.t < r.end - 0.3);
      r.drop = r.end - r.start >= 1 && body.length && tail.length ? pct(body.map(l => l.db), 0.5) - mean(tail.map(l => l.db)) : NaN;
    }
    return { runs: real, gaps, floor, threshold };
  }

  function analyze({ levels, text, laughs, mode }) {
    const cfg = MODES[mode || 'speaking'];
    const seg = segments(levels || []);
    const runs = seg.runs;
    const length = runs.length ? runs[runs.length - 1].end - runs[0].start : (levels && levels.length ? levels[levels.length - 1].t - levels[0].t : 0);
    const min = length / 60;
    const w = words(text).length;
    const fill = countFillers(text);
    const out = {
      mode: mode || 'speaking', length, words: w,
      wpm: w && min > 0 ? w / min : NaN,
      fillers: w && min > 0 ? fill.total / min : NaN,
      fillerList: fill.found,
      pauses: min > 0 ? seg.gaps.filter(g => g >= PAUSE && g < STALL).length / min : NaN,
      stalls: min > 0 ? seg.gaps.filter(g => g >= STALL).length / min : NaN,
      run: mean(runs.map(r => r.end - r.start)),
      trailOff: mean(runs.map(r => r.drop)),
      variety: runs.length >= 3 ? sd(runs.map(r => r.db)) : NaN,
      laughs: laughs && laughs.length && min > 0 ? laughs.length / min : (mode === 'comedy' ? 0 : NaN),
      runs: runs.length
    };
    out.checks = cfg.metrics.map(m => {
      const v = out[m.key];
      const ok = Number.isFinite(v) ? v >= m.lo && v <= m.hi : null;
      return { key: m.key, label: m.label, unit: m.unit, value: v, lo: m.lo, hi: m.hi, ok, fix: ok === false ? m.fix : '' };
    });
    return out;
  }

  function fmt(v, unit) {
    if (!Number.isFinite(v)) return '–';
    if (unit === 's') return v >= 60 ? `${Math.floor(v / 60)}:${String(Math.floor(v % 60)).padStart(2, '0')}` : v.toFixed(v < 10 ? 1 : 0) + 's';
    if (v >= 999) return 'no cap';
    if (unit === '/min' || unit === ' dB') return v.toFixed(1) + unit;
    return Math.round(v) + unit;
  }

  // The text Nate pastes into Claude: numbers, the rubric for the mode, and the transcript.
  function claudePrompt(res, text, who) {
    const cfg = MODES[res.mode];
    const lines = res.checks.map(c => `- ${c.label}: ${fmt(c.value, c.unit)} (target ${fmt(c.lo, c.unit)} to ${fmt(c.hi, c.unit)})${c.ok === false ? '  <- outside target' : ''}`);
    const fl = Object.entries(res.fillerList || {}).map(([k, n]) => `${k} ${n}`).join(', ');
    return [
      `Act as ${cfg.coach} for ${who || 'me'}. ${cfg.label} rep, recorded on my phone.`,
      'Measured from the recording:',
      ...lines,
      fl ? `Fillers heard: ${fl}. (Speech recognition drops many "um"s, so the real count is likely higher.)` : '',
      'Sentence-end drop is how much quieter the last words of each phrase are than the rest. Stalls are silences of 2 seconds or more.',
      '',
      cfg.rubric,
      'Keep it short: scores, two changes, the rewrite. Plain words.',
      '',
      'Transcript:',
      '"""',
      String(text || '').trim() || '(no transcript)',
      '"""'
    ].filter(l => l !== '').join('\n').replace('\nTranscript:', '\n\nTranscript:').replace('\n' + cfg.rubric, '\n\n' + cfg.rubric);
  }

  return { MODES, FILLERS, words, countFillers, segments, analyze, fmt, claudePrompt, mean, sd };
});
