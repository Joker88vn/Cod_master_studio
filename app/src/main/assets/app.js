'use strict';
const $ = id => document.getElementById(id), all = q => document.querySelectorAll(q);
const db = x => 20 * Math.log10(Math.max(1e-12, x)), amp = d => 10 ** (d / 20), clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const fmt = (n, d = 1) => Number.isFinite(n) ? n.toFixed(d).replace('-', '−').replace('.', ',') : '–';
const clock = s => Math.floor(Math.max(0, s) / 60) + ':' + String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0');

/* ---------- Thông số ---------- */
const GROUPS = [
  ['Âm sắc', [['low', 'Bass', -6, 6, .1, 'dB'], ['mid', 'Rõ giọng', -6, 6, .1, 'dB'], ['air', 'Độ sáng', -6, 6, .1, 'dB']]],
  ['Bớt khó nghe', [['harsh', 'Bớt chói (3,7 kHz)', -6, 0, .1, 'dB'], ['ess', 'Bớt âm gió (7,5 kHz)', -6, 0, .1, 'dB'], ['fizz', 'Bớt xì (11,5 kHz)', -4, 0, .1, 'dB'], ['mud', 'Bớt ù (400 Hz)', -3, 0, .1, 'dB'], ['box', 'Bớt đục (800 Hz)', -3, 0, .1, 'dB']]],
  ['Lực và không gian', [['th', 'Ngưỡng nén', -36, 0, 1, 'dB'], ['ratio', 'Tỉ lệ nén', 1, 6, .1, ':1'], ['drive', 'Độ ấm', 0, 20, 1, ''], ['width', 'Độ rộng stereo', 0, 150, 1, '%']]]
];
const PARAMS = GROUPS.flatMap(g => g[1]), ORDER = ['low', 'mid', 'air', 'harsh', 'ess', 'th', 'ratio', 'drive', 'width', 'mud', 'box', 'fizz'];
const PRESETS = [
  ['Bolero Lính', 'Ấm, giọng gần', [.8, .5, 0, -1, -1, -18, 1.7, 2, 100]], ['Bolero Warm', 'Dày, bớt chói', [1, 0, -.5, -1.5, -1, -18, 2, 3, 100]],
  ['Rock Ballad', 'Chắc, rộng', [1.5, 1.5, .5, -1, -1, -22, 3, 4, 110]], ['Pop Ballad', 'Sáng, rõ lời', [1, 1, 1, -1, -1, -20, 2.5, 3, 105]],
  ['Acoustic', 'Mộc, thoáng', [0, .5, 0, -.5, -.5, -16, 1.5, 1, 100]], ['Cinematic', 'Sâu, mở rộng', [1.5, 0, 1, -1, -1, -17, 2, 2, 115]],
  ['Natural Vocal', 'Giọng dịu', [0, .5, -.5, -2, -2, -18, 2, 0, 100]], ['Clean Neutral', 'Giữ màu gốc', [0, 0, 0, 0, 0, 0, 1, 0, 100]]
];
const CLEAN = { 0: 'Không đụng vào giọng hát.', 35: 'Chỉ dọn phần rè lộ rõ, giữ nguyên độ sáng.', 60: 'Dọn tiếng rè, chói và âm gió. Hợp với hầu hết nhạc Suno.', 90: 'Dành cho bài rè nhiều. Giọng sẽ tối đi một chút.' };
const TARGETS = { '-18': 'Rất thoáng, dành cho nhạc cần động lực lớn.', '-16': 'Nhẹ nhàng, hợp nhạc mộc.', '-14': 'Đúng mức chuẩn của YouTube và Spotify.', '-12': 'To hơn mức chuẩn, giọng vẫn sạch.', '-10': 'Rất to. App sẽ dừng sớm nếu giọng bắt đầu bị ép quá.' };
const S = { clean: 60, target: -14, preset: 7 };
for (const p of PARAMS) S[p[0]] = 0;

let ctx = null, buffers = [], raw = null, master = null, rawView = null, masterView = null, prof = null, plan = [], trace = null, applied = null, report = [];
let busy = false, dirty = false, rawDirty = false, listen = 'raw', monitor = 'stereo', playing = false, offset = 0, startAt = 0, length = 0, player = null, selection = null, filename = 'COD_Master', tab = 'master';

const settings = () => { const s = { clean: S.clean }; for (const k of ORDER) s[k] = S[k]; return s; };
let statusTimer = 0;
function status(text, bad = false) { const e = $('status'); clearTimeout(statusTimer); e.textContent = text; e.hidden = !text; e.classList.toggle('bad', bad); if (text && !bad) statusTimer = setTimeout(() => { e.hidden = true; }, 6000); }
function stage(p, text) { $('working').hidden = p === null; if (p === null) return; $('bar').style.transform = 'scaleX(' + p / 100 + ')'; if (text) $('stage').textContent = text; }

/* ---------- Worker xử lý âm thanh ---------- */
const engine = (() => {
  let w = null, local = null, seq = 0; const jobs = new Map();
  const fallback = () => local || (local = dspMain(null));
  function boot() {
    try {
      w = new Worker(URL.createObjectURL(new Blob(['(' + dspMain + ')(self)'], { type: 'text/javascript' })));
      w.onmessage = e => { const j = jobs.get(e.data.id); if (!j) return; if (e.data.text) return j.tick && j.tick(e.data.p, e.data.text); jobs.delete(e.data.id); e.data.error ? j.no(Error(e.data.error)) : j.ok(e.data.r); };
      w.onerror = e => { const list = [...jobs.values()]; jobs.clear(); w = null; for (const j of list) j.no(Error(e.message || 'Bộ xử lý âm thanh bị dừng')); };
    } catch (e) { w = null; }
  }
  boot();
  return (op, L, R, data = {}, tick) => new Promise((ok, no) => {
    const d = { ...data, L: L.slice(), R: R.slice() };
    if (!w) return setTimeout(() => { try { ok(fallback()[op](d, tick || (() => { }))); } catch (e) { no(e); } }, 60);
    const id = ++seq; jobs.set(id, { ok, no, tick }); w.postMessage({ id, op, data: d }, [d.L.buffer, d.R.buffer]);
  });
})();
const run = (b, op, data, tick) => engine(op, b.getChannelData(0), b.getChannelData(1), data, tick);

/* ---------- Trạng thái nút ---------- */
function refresh() {
  const has = buffers.length > 0, ready = has && raw && !rawDirty;
  for (const id of ['play', 'seek']) $(id).disabled = !ready;
  $('render').disabled = $('export').disabled = busy || !has; $('refmatch').disabled = busy || !has;
  $('render').textContent = master ? (dirty ? 'Cập nhật master' : 'Làm lại master') : 'Làm bản master';
  $('render').classList.toggle('main', has && (!master || dirty)); $('export').classList.toggle('main', !!master && !dirty);
  $('open').disabled = $('pick').disabled = busy; $('loop').disabled = !selection;
  $('reportDownload').disabled = !report.length || dirty || busy;
  for (const b of all('[data-listen]')) { const m = b.dataset.listen; b.disabled = !ready || ((m === 'master' || m === 'delta') && !master); b.classList.toggle('on', has && m === listen); }
}
async function job(fn, fail) {
  if (busy) return; busy = true; refresh();
  try { await fn(); } catch (e) { console.error(e); status(fail + ': ' + e.message, true); }
  finally { busy = false; stage(null); refresh(); }
}
function changed(remix) {
  if (configureLive) configureLive();
  if (!buffers.length) return; dirty = true;
  if (remix) { rawDirty = true; stop(); }
  refresh();
}

/* ---------- Điều khiển ---------- */
let configureLive = null;
function setParam(k, v) { S[k] = Number(v); const i = $(k), p = PARAMS.find(x => x[0] === k); i.value = v; i.style.setProperty('--f', (S[k] - p[2]) / (p[3] - p[2]) * 100 + '%'); $('o' + k).textContent = fmt(S[k], p[4] < 1 ? 1 : 0) + (p[5] === ':1' || p[5] === '%' ? p[5] : p[5] && ' ' + p[5]); }
for (const [name, list] of GROUPS) {
  const s = document.createElement('section'); s.innerHTML = '<h3>' + name + '</h3>';
  for (const [k, label, min, max, step] of list) { const l = document.createElement('label'); l.className = 'slider'; l.innerHTML = `<span>${label}</span><output id="o${k}"></output><input type="range" id="${k}" min="${min}" max="${max}" step="${step}">`; s.append(l); }
  $('controls').append(s);
  for (const [k] of list) $(k).oninput = e => { setParam(k, e.target.value); changed(); };
}
function choose(box, value) { for (const b of $(box).children) { const on = b.dataset.v === String(value); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); } }
function setClean(v) { S.clean = v; choose('clean', v); $('cleannote').textContent = CLEAN[v]; }
function setTarget(v) { S.target = v; choose('target', v); $('targetnote').textContent = TARGETS[v]; }
function setPreset(i) { S.preset = i; choose('presets', i); ORDER.forEach((k, j) => setParam(k, PRESETS[i][2][j] ?? 0)); if (prof) tonal(); }
/* cắt ù/đục theo kết quả đo của chính bài đang mở */
function tonal() { for (const k of ['mud', 'box']) setParam(k, prof.audible ? -clamp((prof[k] - 4) * .22, 0, 1.5) : 0); }
PRESETS.forEach(([n, d], i) => { const b = document.createElement('button'); b.dataset.v = i; b.innerHTML = `<b>${n}</b><span>${d}</span>`; $('presets').append(b); });
for (const v of [-18, -16, -14, -12, -10]) { const b = document.createElement('button'); b.dataset.v = v; b.textContent = '−' + -v; $('target').append(b); }
for (const [box, fn] of [['clean', setClean], ['target', setTarget], ['presets', setPreset]]) $(box).onclick = e => { const b = e.target.closest('button'); if (b) { fn(Number(b.dataset.v)); changed(); } };
setPreset(7); setClean(60); setTarget(-14);
for (const id of ['ceiling', 'sections']) $(id).onchange = () => changed();
$('reset').onclick = () => { setPreset(S.preset); changed(); status('Đã về thông số của ' + PRESETS[S.preset][0] + '.'); };
$('savePreset').onclick = () => { try { localStorage.setItem('cod-v7', JSON.stringify({ preset: S.preset, settings: settings(), target: S.target, ceiling: +$('ceiling').value, sections: $('sections').checked, bits: +$('bits').value })); status('Đã lưu thông số.'); } catch (e) { status('Không lưu được thông số: ' + e.message, true); } };
$('restorePreset').onclick = () => {
  let s = null; try { s = JSON.parse(localStorage.getItem('cod-v7')); } catch (e) { } if (!s) return status('Chưa có thông số nào được lưu.', true);
  setPreset(clamp(s.preset | 0, 0, 7)); for (const k of ORDER) if (Number.isFinite(s.settings?.[k])) setParam(k, s.settings[k]);
  if (s.settings?.clean in CLEAN) setClean(s.settings.clean); if (s.target in TARGETS) setTarget(Number(s.target)); $('ceiling').value = s.ceiling; $('sections').checked = !!s.sections; $('bits').value = s.bits; changed(); status('Đã mở thông số đã lưu.');
};
for (const b of all('nav button')) b.onclick = () => { tab = b.dataset.tab; document.body.dataset.tab = tab; for (const x of all('nav button')) x.classList.toggle('on', x === b); for (const p of all('.tab')) p.hidden = p.dataset.panel !== tab; document.querySelector('main').scrollTop = 0; drawWave(); drawMonitor(); };

/* ---------- Sóng âm: nửa trên là bản gốc, nửa dưới là bản master ---------- */
function fit(c) { const d = Math.min(2, devicePixelRatio || 1), w = Math.max(1, Math.round(c.clientWidth * d)), h = Math.max(1, Math.round(c.clientHeight * d)); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } return [c.getContext('2d'), w, h, d]; }
function drawWave() {
  const [x, w, h, d] = fit($('timeline')); x.clearRect(0, 0, w, h); if (!rawView) return;
  const mid = h / 2, step = 4 * d, bar = 3 * d, gap = 3 * d, area = mid - gap - 4 * d;
  const half = (v, up, on) => {
    const peak = up ? '#f6ecdd' : '#eab64f';
    for (let i = 0, n = Math.floor(w / step); i < n; i++) {
      let p = 0, r = 0; if (v) for (let j = Math.floor(i * 1200 / n), e = Math.max(j + 1, Math.floor((i + 1) * 1200 / n)); j < e; j++) { p = Math.max(p, v.max[j]); r = Math.max(r, v.rms[j]); }
      const leaf = .82 + .18 * Math.abs(Math.sin(i * 12.9898) * 43758.5453 % 1); // ánh vàng lá không đều
      x.fillStyle = peak; const ph = v ? Math.max(d, Math.min(1, p) * area) : d, rh = Math.min(1, r * 1.25) * area;
      x.globalAlpha = (on ? .42 : .16) * leaf; x.fillRect(i * step, up ? mid - gap - ph : mid + gap, bar, ph);
      if (v) { x.globalAlpha = (on ? 1 : .32) * leaf; x.fillRect(i * step, up ? mid - gap - rh : mid + gap, bar, rh); }
    }
  };
  half(rawView, true, listen !== 'master'); half(masterView, false, listen === 'master' || listen === 'delta');
  x.globalAlpha = 1; x.fillStyle = '#ef6a52';
  if ($('sections').checked) for (const p of plan) if (hot(p)) x.fillRect(p.t / length * w, mid - d, Math.max(2 * d, 2 / length * w - d), 2 * d);
  moveHead();
}
const hot = p => p.harsh < -.1 || p.ess < -.1 || p.fizz < -.1;
let waveW = 0;
function moveHead() { const p = position(); $('head').style.transform = 'translateX(' + (length ? p / length * waveW : 0) + 'px)'; const t = clock(p); if ($('time').textContent !== t) $('time').textContent = t; }
new ResizeObserver(() => { waveW = $('wave').clientWidth; drawWave(); }).observe($('wave'));

/* ---------- Phát nhạc: Gốc và Master chạy song song, đổi bản không bị ngắt ---------- */
const position = () => playing ? clamp(ctx.currentTime - startAt, 0, length) : offset;
function levels() {
  let a = 1, b = 1; if ($('match').checked && rawView && masterView) { const d = masterView.lufs - rawView.lufs; if (Math.abs(d) < 50) { if (d > 0) b = amp(-d); else a = amp(d); } }
  return { a, b, raw: listen === 'raw' || (listen !== 'live' && !master) ? a : listen === 'delta' ? -a * .5 : 0, master: listen === 'master' ? b : listen === 'delta' ? b * .5 : 0, live: listen === 'live' ? 1 : 0 };
}
const MATRIX = { stereo: [1, 0, 0, 1], mono: [.5, .5, .5, .5], side: [.5, -.5, -.5, .5] };
function liveGraph(c, dest) {
  const eq = [['lowshelf', 160, .7, 'low'], ['peaking', 1500, .8, 'mid'], ['highshelf', 10500, .7, 'air'], ['peaking', 3700, 1.6, 'harsh'], ['peaking', 7500, 2, 'ess'], ['peaking', 400, 3, 'mud'], ['peaking', 800, 3, 'box'], ['peaking', 11500, 2, 'fizz']].map(([t, f, q, k]) => { const n = c.createBiquadFilter(); n.type = t; n.frequency.value = f; n.Q.value = q; return [n, k]; });
  const input = c.createGain(), comp = c.createDynamicsCompressor(), trim = c.createGain(), sh = c.createWaveShaper(), split = c.createChannelSplitter(2), merge = c.createChannelMerger(2), m = [];
  comp.attack.value = .02; comp.release.value = .22; comp.knee.value = 10; sh.oversample = '2x'; sh.channelCount = 2; sh.channelCountMode = 'explicit';
  let last = input; for (const [n] of eq) { last.connect(n); last = n; } last.connect(comp).connect(trim).connect(sh).connect(split);
  for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) { const g = c.createGain(); split.connect(g, a); g.connect(merge, 0, b); m.push([g, a === b]); }
  merge.connect(dest); let old = -1;
  configureLive = () => {
    for (const [n, k] of eq) n.gain.setTargetAtTime(S[k], c.currentTime, .02);
    comp.threshold.value = S.th; comp.ratio.value = S.ratio;
    // bù phần tự khuếch đại của bộ nén trình duyệt, chừa 12 dB để không cắt cụt đỉnh
    trim.gain.value = amp(S.th * (1 - 1 / S.ratio) * .6) / 4;
    if (old !== S.drive) { old = S.drive; const k = old * .045, a = new Float32Array(8193); for (let i = 0; i < a.length; i++) { const v = (2 * i / 8192 - 1) * 4; a[i] = k ? Math.tanh(k * v) / k : v; } sh.curve = a; }
    for (const [g, same] of m) g.gain.setTargetAtTime((1 + (same ? 1 : -1) * S.width / 100) / 2, c.currentTime, .02);
  };
  configureLive(); return input;
}
function route() { // áp mức nghe hiện tại vào trình phát, chuyển mượt 20 ms
  if (!player) return; const l = levels(), t = ctx.currentTime;
  if (listen === 'live' && !player.live) { player.live = ctx.createGain(); player.live.gain.value = 0; player.live.connect(player.bus); player.src.connect(liveGraph(ctx, player.live)); }
  player.g.gain.setTargetAtTime(l.raw, t, .008); if (player.m) player.m.gain.setTargetAtTime(l.master, t, .008); if (player.live) player.live.gain.setTargetAtTime(l.live, t, .008);
  MATRIX[monitor].forEach((v, i) => player.mx[i].gain.setTargetAtTime(v, t, .008));
}
function stop() {
  if (playing) offset = position(); playing = false; $('play').classList.remove('playing'); $('play').setAttribute('aria-label', 'Phát'); configureLive = null;
  if (player) { const p = player; player = null; p.out.gain.setTargetAtTime(0, ctx.currentTime, .006); for (const s of [p.src, p.msrc]) if (s) try { s.stop(ctx.currentTime + .05); } catch (e) { } setTimeout(() => p.out.disconnect(), 120); }
  cancelAnimationFrame(frame); moveHead();
}
async function start() {
  if (playing || !raw || rawDirty) return; await ctx.resume(); if (playing) return; if (offset >= length - .05) offset = 0;
  const l = levels(), bus = ctx.createGain(), out = ctx.createGain(), split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2), tap = ctx.createChannelSplitter(2);
  out.gain.value = 0; out.gain.setTargetAtTime(1, ctx.currentTime, .006); bus.channelCount = 2; bus.channelCountMode = 'explicit'; bus.connect(split);
  const mx = MATRIX[monitor].map((v, i) => { const g = ctx.createGain(); g.gain.value = v; split.connect(g, i >> 1); g.connect(merge, 0, i & 1); return g; });
  merge.connect(out).connect(ctx.destination); merge.connect(tap);
  const an = [0, 1].map(i => { const a = ctx.createAnalyser(); a.fftSize = 2048; a.smoothingTimeConstant = .72; tap.connect(a, i); return a; });
  const at = ctx.currentTime + .03, source = (b, gain) => { const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = b; g.gain.value = gain; s.connect(g).connect(bus); s.start(at, offset); return [s, g]; };
  const [src, g] = source(raw, l.raw); let msrc = null, m = null; if (master) [msrc, m] = source(master, l.master);
  player = { src, g, msrc, m, bus, out, mx, an, live: null }; startAt = at - offset; playing = true; $('play').classList.add('playing'); $('play').setAttribute('aria-label', 'Tạm dừng'); route(); tick();
}
async function seek(t) { const was = playing; stop(); offset = clamp(t, 0, length); moveHead(); if (was && offset < length) await start(); }
let frame = 0, beat = 0;
function tick() {
  if (!playing) return; const p = position();
  if ($('loop').checked && selection && p >= selection[1]) { seek(selection[0]); return; }
  if (p >= length) { stop(); offset = 0; moveHead(); return; }
  if (document.activeElement !== $('seek') || !dragging) $('seek').value = p; moveHead();
  if (tab === 'measure' && ++beat % 2 === 0) { drawMonitor(); if (beat % 8 === 0) meters(p); }
  frame = requestAnimationFrame(tick);
}
let dragging = false, resume = false;
$('seek').onpointerdown = () => { dragging = true; };
$('seek').oninput = () => { if (dragging && playing) { stop(); resume = true; } offset = +$('seek').value; if (selection && (offset < selection[0] || offset > selection[1])) select(null); moveHead(); if (!dragging) seek(offset); };
const release = () => { if (!dragging) return; dragging = false; $('seek').blur(); if (resume) { resume = false; start(); } }; window.addEventListener('pointerup', release); window.addEventListener('pointercancel', release);
$('play').onclick = () => playing ? stop() : start().catch(e => status('Không phát được: ' + e.message, true));
for (const b of all('[data-listen]')) b.onclick = () => { listen = b.dataset.listen; refresh(); route(); note(); drawWave(); };
for (const b of all('[data-monitor]')) b.onclick = () => { monitor = b.dataset.monitor; for (const x of all('[data-monitor]')) x.classList.toggle('on', x === b); route(); };
$('match').onchange = () => { route(); note(); };
function note() { const l = levels(); $('matchnote').textContent = listen === 'live' ? 'Nghe ngay EQ, nén, độ ấm và độ rộng khi kéo. Khử rè và giữ đỉnh chỉ có trong bản master.' : listen === 'delta' ? 'Đây là những gì app đã thêm hoặc bớt so với bản gốc.' : master && $('match').checked ? 'Đang cân cho dễ so: gốc ' + fmt(db(l.a)) + ' dB, master ' + fmt(db(l.b)) + ' dB. File lưu ra không bị ảnh hưởng.' : ''; }

/* ---------- Đồng hồ đo ---------- */
function local(v, pos, sec) { const last = clamp(Math.floor(pos * 10) + 1, 1, v.energy.length), first = Math.max(0, last - Math.round(sec * 10)); let e = 0; for (let i = first; i < last; i++) e += v.energy[i]; return -.691 + 10 * Math.log10(Math.max(1e-12, e / Math.max(1, Math.min(v.n, last * v.hop) - first * v.hop))); }
const bufL = new Float32Array(2048), bufR = new Float32Array(2048), bufF = new Uint8Array(1024);
function meters(p) {
  let lr = 0, ll = 0, rr = 0, pk = 0; for (let i = 0; i < 2048; i++) { const a = bufL[i], b = bufR[i]; lr += a * b; ll += a * a; rr += b * b; pk = Math.max(pk, Math.abs(a), Math.abs(b)); }
  const v = listen === 'master' ? masterView : listen === 'raw' ? rawView : null, l = levels(), adj = v ? db(listen === 'master' ? l.b : l.a) : 0, ok = v && monitor === 'stereo';
  $('moment').textContent = ok ? fmt(local(v, p, .4) + adj) : '–'; $('short').textContent = ok ? fmt(local(v, p, 3) + adj) : '–'; $('peaknow').textContent = fmt(db(pk)); $('rms').textContent = fmt(db(Math.sqrt((ll + rr) / 4096)));
  $('phase').textContent = ll * rr > 1e-12 ? fmt(lr / Math.sqrt(ll * rr), 2) : '–'; $('grnow').textContent = listen === 'master' && trace ? fmt(trace[Math.min(trace.length - 1, Math.floor(p * 10))]) : '–';
}
function drawMonitor() {
  if (tab !== 'measure') return; const [s, w, h, d] = fit($('spectrum')), [q, pw, ph] = fit($('phaseplot')); s.clearRect(0, 0, w, h); q.clearRect(0, 0, pw, ph);
  q.strokeStyle = '#5a353a'; q.lineWidth = d; q.beginPath(); q.moveTo(pw / 2, 0); q.lineTo(pw / 2, ph); q.moveTo(0, ph / 2); q.lineTo(pw, ph / 2); q.stroke(); if (!player) return;
  player.an[0].getFloatTimeDomainData(bufL); player.an[1].getFloatTimeDomainData(bufR); player.an[0].getByteFrequencyData(bufF);
  const n = 64; s.fillStyle = '#eab64f'; for (let i = 0; i < n; i++) { const a = 40 * 500 ** (i / n), b = 40 * 500 ** ((i + 1) / n); let m = 0; for (let j = Math.max(1, Math.floor(a / 23.44)), e = Math.max(j + 1, Math.ceil(b / 23.44)); j < e && j < 1024; j++) m = Math.max(m, bufF[j]); const y = m / 255 * h; s.fillRect(i * w / n, h - y, w / n - 2 * d, y); }
  q.fillStyle = '#f6ecdd'; q.globalAlpha = .55; const k = ph * .48; for (let i = 0; i < 2048; i += 4) q.fillRect(pw / 2 + (bufR[i] - bufL[i]) * k * 1.4, ph / 2 - (bufL[i] + bufR[i]) * k * .7, 2 * d, 2 * d); q.globalAlpha = 1;
}

/* ---------- Báo cáo ---------- */
function showReport() {
  for (const [v, ids] of [[rawView, ['rawL', 'rawP', 'rawTP']], [masterView, ['lufs', 'pk', 'tp']]]) ['lufs', 'peak', 'tp'].forEach((k, i) => $(ids[i]).textContent = v ? fmt(v[k]) : '–');
  $('gr').textContent = applied ? fmt(applied.gr) : '–'; $('trackmeta').textContent = rawView ? clock(length) + ', ' + fmt(rawView.lufs) + ' LUFS' + (masterView ? ', master ' + fmt(masterView.lufs) + ' LUFS' : '') : 'Âm thanh được xử lý ngay trên máy';
  report = []; const box = $('diagnosis'); box.replaceChildren(); if (!applied || !prof) { box.innerHTML = '<p class="note">' + (rawView ? 'Làm bản master để xem app xử lý những gì.' : 'Mở một bài hát để xem kết quả đo.') + '</p>'; return; }
  const a = applied, s = a.s, add = (name, before, action, after, did) => report.push({ name, before, action, after, did }), dB = x => fmt(x) + ' dB';
  add('Khử rè giọng', '', s.clean ? 'Mức ' + { 35: 'nhẹ', 60: 'vừa', 90: 'mạnh' }[s.clean] + (a.fixed.clips + a.fixed.clicks ? `, nối lại ${a.fixed.clips} chỗ vỡ tiếng và ${a.fixed.clicks} tiếng lách tách` : ', không thấy chỗ vỡ tiếng trong file gốc') : 'Đang tắt', '', !!s.clean);
  [['harsh', 'Độ chói', 3], ['ess', 'Âm gió', 4], ['fizz', 'Tiếng xì', 5]].forEach(([k, name, j], i) => { const g = Math.min(0, ...a.plan.map(p => p[k] || 0)) + s[k]; add(name, 'Lúc cao nhất hơn bình thường ' + dB(prof.excess[i]), g < -.05 ? 'giảm tối đa ' + dB(-g) : 'giữ nguyên', 'còn ' + dB(a.after.excess[i]), g < -.05); });
  for (const [k, name] of [['mud', 'Tiếng ù 400 Hz'], ['box', 'Tiếng đục 800 Hz']]) add(name, 'So với vùng bên cạnh ' + dB(prof[k]), s[k] < -.05 ? 'giảm ' + dB(-s[k]) : 'giữ nguyên', 'sau xử lý ' + dB(a.after[k]), s[k] < -.05);
  add('Độ to', fmt(rawView.lufs) + ' LUFS', 'mục tiêu ' + fmt(a.target, 0), 'đạt ' + fmt(masterView.lufs) + ' LUFS' + (a.held ? ', app dừng ở đây để giọng không bị ép rè' : ''), Math.abs(rawView.lufs - masterView.lufs) > .5);
  add('Đỉnh âm thanh', fmt(rawView.tp) + ' dBTP', a.gr > .1 ? 'limiter giữ lại tối đa ' + dB(a.gr) : 'không cần giữ', 'còn ' + fmt(masterView.tp) + ' dBTP', a.gr > .1);
  add('Độ rộng', 'Hai bên so với giữa ' + dB(prof.sideMid), s.width === 100 ? 'giữ nguyên' : 'chỉnh ' + s.width + '%', 'sau xử lý ' + dB(a.after.sideMid), s.width !== 100);
  ['Bass', 'Trầm trung', 'Trung', 'Rõ lời', 'Độ sáng', 'Dải rất cao'].forEach((name, i) => { if (i !== 2) add('Cân bằng: ' + name, 'So với dải trung ' + dB(prof.relative[i]), '', 'sau xử lý ' + dB(a.after.relative[i]), false); });
  for (const r of report) { const e = document.createElement('div'), b = document.createElement('b'), t = document.createElement('span'); e.className = 'diag' + (r.did ? ' did' : ''); b.textContent = r.name; t.textContent = [r.before, r.action, r.after].filter(Boolean).join(', ') + '.'; e.append(b, t); box.append(e); }
}
function showPlan() {
  const box = $('sectionreport'), act = plan.filter(hot).length; box.replaceChildren(); $('segmentSummary').textContent = plan.length ? (act ? act + ' trên ' + plan.length + ' ô bị chói (màu đỏ). ' : 'Không có đoạn nào chói bất thường. ') + 'Mỗi ô là 2 giây, bấm để nghe.' : 'Mỗi ô là 2 giây nhạc. Bấm để nghe đoạn đó.';
  const f = document.createDocumentFragment(); plan.forEach((p, i) => { const b = document.createElement('button'); b.textContent = clock(p.t); b.dataset.i = i; if (hot(p)) b.className = 'act'; f.append(b); }); box.append(f);
}
function select(i) {
  selection = i === null ? null : [plan[i].t, Math.min(length, plan[i].t + 2)]; for (const b of $('sectionreport').children) b.classList.toggle('sel', +b.dataset.i === i); if (!selection) $('loop').checked = false; $('loop').disabled = !selection;
  const e = $('selection'); e.hidden = !selection; if (selection) { e.style.left = selection[0] / length * 100 + '%'; e.style.width = (selection[1] - selection[0]) / length * 100 + '%'; }
}
$('sectionreport').onclick = async e => { const b = e.target.closest('button'); if (!b || !raw) return; select(+b.dataset.i); await seek(selection[0]); start(); };
$('loop').onchange = () => { if ($('loop').checked && selection) seek(selection[0]); };
$('reportDownload').hidden = !!window.Native;
$('reportDownload').onclick = () => save(new Blob([JSON.stringify({ version: 9, filename, settings: applied.s, target: applied.target, ceiling: applied.ceiling, measurements: report, segments: applied.plan }, null, 2)], { type: 'application/json' }), filename + '_COD_Report.json');

/* ---------- Mở nhạc ---------- */
$('open').onclick = $('pick').onclick = () => $('files').click();
$('files').onchange = () => { const f = Array.from($('files').files); $('files').value = ''; if (f.length) load(f); };
const makeCtx = () => { if (!ctx) { ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'playback' }); } return ctx; };
function clearSong() { stop(); select(null); buffers = []; raw = master = rawView = masterView = prof = trace = applied = null; plan = []; report = []; dirty = rawDirty = false; length = offset = 0; listen = 'raw'; $('seek').value = 0; $('deck').classList.add('empty'); $('trackname').textContent = 'Chưa có bài hát'; showReport(); showPlan(); drawWave(); }
function load(fs) {
  return job(async () => {
    if (fs.length > 6) throw Error('chọn tối đa 6 track'); makeCtx(); clearSong(); stage(2, 'Đang đọc nhạc'); $('tracks').replaceChildren(); $('trackbox').hidden = fs.length < 2;
    try {
      let total = 0;
      for (const [i, f] of fs.entries()) {
        stage(2 + 14 * i / fs.length, 'Đang đọc ' + f.name); let b; try { b = await ctx.decodeAudioData(await f.arrayBuffer()); } catch (e) { throw Error('điện thoại không đọc được file ' + f.name); }
        if (b.duration > 720) throw Error('bài dài quá 12 phút'); if (b.numberOfChannels > 2) throw Error('chỉ nhận file mono hoặc stereo'); if ((total += b.length * b.numberOfChannels) > 70e6) throw Error('tổng dung lượng quá lớn, hãy bớt số track'); buffers.push(b);
        if (fs.length > 1) { const l = document.createElement('label'); l.className = 'slider'; const n = document.createElement('span'), o = document.createElement('output'), r = document.createElement('input'); n.textContent = f.name; o.textContent = '0 dB'; Object.assign(r, { type: 'range', min: -24, max: 12, step: .5, id: 'gain' + i }); r.value = 0; const show = () => { r.style.setProperty('--f', (+r.value + 24) / 36 * 100 + '%'); o.textContent = fmt(+r.value) + ' dB'; }; r.oninput = () => { show(); changed(true); }; show(); l.append(n, o, r); $('tracks').append(l); }
      }
      length = Math.max(...buffers.map(b => b.duration)); $('seek').max = length; filename = fs[0].name.replace(/\.[^.]+$/, ''); $('trackname').textContent = fs.length > 1 ? filename + ' và ' + (fs.length - 1) + ' track' : filename; await mix();
    } catch (e) { clearSong(); throw e; }
    if ($('automatic').checked) { tonal(); await render(); } else status('Đã mở bài. Bấm "Làm bản master" khi sẵn sàng.');
  }, 'Chưa xong');
}
async function mix() {
  stop(); stage(16, 'Đang chuẩn bị bản gốc'); const g = buffers.map((_, i) => amp($('gain' + i) ? +$('gain' + i).value : 0) / buffers.length);
  if (buffers.length === 1 && buffers[0].numberOfChannels === 2) raw = buffers[0];
  else { const c = new OfflineAudioContext(2, Math.max(...buffers.map(b => b.length)), 48000); buffers.forEach((b, i) => { const s = c.createBufferSource(), v = c.createGain(); s.buffer = b; v.gain.value = g[i]; s.connect(v).connect(c.destination); s.start(); }); raw = await c.startRendering(); }
  stage(22, 'Đang đo bản gốc'); const r = await run(raw, 'analyze'); rawView = r.view; prof = r.profile; plan = prof.plan; rawDirty = false; $('deck').classList.remove('empty'); showPlan(); showReport(); drawWave();
}
async function render() {
  if (rawDirty || !raw) { master = masterView = applied = trace = null; report = []; listen = 'raw'; await mix(); }
  const s = settings(), o = { settings: s, plan: $('sections').checked ? plan : [], target: S.target, ceiling: +$('ceiling').value, profile: prof }; dirty = false; // chỉnh thêm trong lúc xử lý sẽ bật lại dirty
  const r = await run(raw, 'master', o, (p, t) => stage(28 + p * .72, t)); stage(100, 'Xong');
  const b = new AudioBuffer({ length: r.L.length, numberOfChannels: 2, sampleRate: 48000 }); b.copyToChannel(r.L, 0); b.copyToChannel(r.R, 1);
  const was = playing; stop(); master = b; masterView = r.view; trace = r.trace; applied = { s, plan: o.plan, target: o.target, ceiling: o.ceiling, after: r.after, gr: r.gr, gain: r.gain, held: r.held, fixed: r.fixed }; listen = 'master';
  showReport(); note(); drawWave(); status(r.held ? 'Xong, dừng ở ' + fmt(r.view.lufs) + ' LUFS để giọng không bị rè.' : 'Xong bản master, ' + fmt(r.view.lufs) + ' LUFS.'); if (was) await start();
}
$('render').onclick = () => job(render, 'Chưa làm được bản master');
$('refmatch').onclick = () => $('ref').click();
$('ref').onchange = () => { const f = $('ref').files[0]; $('ref').value = ''; if (!f) return; job(async () => {
  stage(20, 'Đang nghe bài mẫu'); if (rawDirty) { master = masterView = applied = trace = null; listen = 'raw'; await mix(); } let b = await ctx.decodeAudioData(await f.arrayBuffer()); if (b.duration > 720) throw Error('bài mẫu dài quá 12 phút');
  const L = b.getChannelData(0), t = await engine('profile', L, b.numberOfChannels > 1 ? b.getChannelData(1) : L); for (const [k, i] of [['low', 0], ['mid', 3], ['air', 5]]) setParam(k, clamp((t.relative[i] - prof.relative[i]) * .6, -3, 3));
  changed(); $('refstatus').textContent = 'Đã chỉnh Bass, Rõ giọng và Độ sáng theo ' + f.name + '. Bấm "Cập nhật master" để nghe.';
}, 'Chưa đọc được bài mẫu'); };
document.addEventListener('dragover', e => e.preventDefault()); document.addEventListener('drop', e => { e.preventDefault(); const f = Array.from(e.dataTransfer.files); if (f.length && !busy) load(f); });

/* ---------- Lưu WAV ---------- */
function save(blob, name) { const u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); }
let exported = null; window.exportResult = (ok, msg) => { status(msg, !ok); if (exported) { exported(); exported = null; } };
const base64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
$('export').onclick = () => job(async () => {
  if (!master || dirty) await render(); stop(); stage(5, 'Đang tạo file WAV'); const bits = +$('bits').value, name = (filename + '_COD_Master_' + bits + 'bit.wav').replace(/[\\/:*?"<>|]/g, '_');
  const wav = new Blob([await run(master, 'wav', { bits })], { type: 'audio/wav' }); if (!window.Native) { save(wav, name); return status('Đã tải WAV xuống.'); }
  const N = window.Native; let err = N.begin(wav.size, name); if (err) throw Error(err);
  try { for (let i = 0; i < wav.size; i += 786432) { err = N.chunk(await base64(wav.slice(i, i + 786432))); if (err) throw Error(err); stage(10 + 88 * i / wav.size, 'Đang chuyển file ra máy'); } } catch (e) { N.cancel(); throw e; }
  stage(100, 'Chọn nơi lưu'); const done = new Promise(r => { exported = r; }); err = N.finish(); if (err) { exported = null; throw Error(err); } await done;
}, 'Chưa lưu được WAV');

refresh(); showReport(); note();
