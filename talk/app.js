// Talk Lab page code. Records on the phone; loudness is measured on the phone. The transcript
// comes from the browser's speech recognition (on Android Chrome that goes through Google),
// or from text you type or paste.
(function () {
  'use strict';
  const C = window.TalkCore;
  const KEY = 'talk-v1';
  const $ = id => document.getElementById(id);
  let mode = localStorage.getItem(KEY + '-mode') || 'speaking';
  if (!C.MODES[mode]) mode = 'speaking';
  let rec = null, result = null, levels = [], laughs = [], finalText = '', t0 = 0, tick = null;

  const status = t => { $('status').textContent = t; };
  const esc = t => String(t || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function setMode(m) {
    mode = m; localStorage.setItem(KEY + '-mode', m);
    document.querySelector(`input[name=mode][value=${m}]`).checked = true;
    $('mode-label').textContent = C.MODES[m].label;
    $('brief').textContent = C.MODES[m].brief;
    $('laugh').hidden = m !== 'comedy' || !rec;
    if (result) score();
  }
  document.querySelectorAll('input[name=mode]').forEach(r => r.addEventListener('change', () => setMode(r.value)));

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

  async function start() {
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); }
    catch (e) { status('No microphone: allow the mic for this page and try again.'); return; }
    levels = []; laughs = []; finalText = ''; $('laugh-n').textContent = '0';
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    const src = ac.createMediaStreamSource(stream);
    const an = ac.createAnalyser(); an.fftSize = 2048; src.connect(an);
    const buf = new Float32Array(an.fftSize);
    const chunks = [];
    const mr = window.MediaRecorder ? new MediaRecorder(stream) : null;
    if (mr) { mr.ondataavailable = e => e.data.size && chunks.push(e.data); mr.start(); }
    t0 = performance.now();
    tick = setInterval(() => {
      an.getFloatTimeDomainData(buf);
      let s = 0; for (const v of buf) s += v * v;
      const rms = Math.sqrt(s / buf.length), db = 20 * Math.log10(Math.max(rms, 1e-6));
      const t = (performance.now() - t0) / 1000;
      levels.push({ t, db });
      $('meter').firstElementChild.style.width = Math.max(0, Math.min(100, (db + 60) * 2)) + '%';
      $('timer').textContent = `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
    }, 50);

    let recog = null, live = true;
    if (SR) {
      recog = new SR(); recog.continuous = true; recog.interimResults = true; recog.lang = 'en-US';
      recog.onresult = e => {
        let interim = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          if (e.results[i].isFinal) finalText += e.results[i][0].transcript.trim() + ' ';
          else interim += e.results[i][0].transcript;
        }
        status('Hearing: ' + (interim || finalText.split(' ').slice(-8).join(' ')));
      };
      recog.onend = () => { if (live) try { recog.start(); } catch { /* already running */ } };   // Android stops after silences
      recog.onerror = e => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { live = false; status('Speech-to-text is not available here. Record anyway and paste a transcript after.'); } };
      try { recog.start(); } catch { /* ignore */ }
    } else status('This browser has no speech-to-text. Record anyway; paste or type a transcript after.');

    rec = {
      stop: () => new Promise(res => {
        live = false; clearInterval(tick);
        if (recog) try { recog.stop(); } catch { /* ignore */ }
        const done = () => { stream.getTracks().forEach(t => t.stop()); ac.close(); res(chunks.length ? new Blob(chunks, { type: mr.mimeType || 'audio/webm' }) : null); };
        if (mr && mr.state !== 'inactive') { mr.onstop = () => setTimeout(done, recog ? 600 : 0); mr.stop(); } else setTimeout(done, recog ? 600 : 0);
      })
    };
    $('rec').textContent = 'Stop'; $('rec').classList.add('rec');
    $('laugh').hidden = mode !== 'comedy';
    if (SR) status('Recording...');
  }

  async function stop() {
    const blob = await rec.stop(); rec = null;
    $('rec').textContent = 'Start recording'; $('rec').classList.remove('rec'); $('laugh').hidden = true;
    $('meter').firstElementChild.style.width = '0';
    if (blob) { $('playback').src = URL.createObjectURL(blob); $('playback').hidden = false; }
    $('transcript').value = finalText.trim();
    score();
    status(finalText.trim() ? 'Done. Check the transcript below.' : 'Done. No transcript came through: type or paste it below and tap Update.');
  }

  function score() {
    const text = $('transcript').value;
    result = C.analyze({ levels, text, laughs, mode });
    $('results').hidden = false; $('coach').hidden = false;
    const r = result;
    $('summary').textContent = `${C.fmt(r.length, 's')} of talking, ${r.words} words, ${r.runs} phrases. Pauses (0.6 to 2 s): ${C.fmt(r.pauses, '/min')}.`;
    $('checks').tBodies[0].innerHTML = r.checks.map(c => `<tr><td>${c.label}</td><td class="${c.ok === false ? 'bad' : c.ok ? 'ok' : ''}">${C.fmt(c.value, c.unit)}</td><td>${C.fmt(c.lo, c.unit)} to ${C.fmt(c.hi, c.unit)}</td></tr>`).join('');
    const fixes = r.checks.filter(c => c.ok === false);
    $('fixes').innerHTML = fixes.length ? fixes.map(c => `<p><b>${esc(c.label)}.</b> ${esc(c.fix)}</p>`).join('') : '<p style="border-color:var(--good)">Everything measured is on target. Let Claude judge the content.</p>';
    $('prompt').value = C.claudePrompt(r, text, 'me');
  }

  $('rec').onclick = () => (rec ? stop() : start());
  $('laugh').onclick = () => { laughs.push((performance.now() - t0) / 1000); $('laugh-n').textContent = laughs.length; };
  $('update').onclick = () => { score(); status('Updated.'); };

  $('copy').onclick = async () => {
    try { await navigator.clipboard.writeText($('prompt').value); } catch { $('prompt').select(); document.execCommand('copy'); }
    $('copy').textContent = 'Copied'; setTimeout(() => { $('copy').textContent = 'Copy for Claude'; }, 2000);
  };

  const history = () => JSON.parse(localStorage.getItem(KEY) || '[]');
  function renderHistory() {
    const h = history();
    $('history-empty').hidden = h.length > 0;
    $('history').tBodies[0].innerHTML = h.map(s => `<tr><td>${s.date}</td><td>${C.MODES[s.mode] ? C.MODES[s.mode].label : esc(s.mode)}</td><td>${C.fmt(s.length, 's')}</td><td>${C.fmt(s.wpm, '')}</td><td>${C.fmt(s.fillers, '/min')}</td><td>${C.fmt(s.stalls, '/min')}</td><td>${s.onTarget} of ${s.of}</td></tr>`).join('');
  }
  $('log').onclick = () => {
    if (!result) return;
    const h = history();
    const r = result;
    h.unshift({ date: new Date().toLocaleDateString('en-CA'), mode: r.mode, length: r.length, wpm: r.wpm, fillers: r.fillers, stalls: r.stalls, run: r.run, trailOff: r.trailOff, laughs: r.laughs, onTarget: r.checks.filter(c => c.ok).length, of: r.checks.length, text: $('transcript').value.slice(0, 5000) });
    localStorage.setItem(KEY, JSON.stringify(h.slice(0, 300)));
    renderHistory(); $('log').textContent = 'Saved'; setTimeout(() => { $('log').textContent = 'Save to history'; }, 2000);
  };

  setMode(mode);
  renderHistory();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
