const assert = require('assert'), fs = require('fs'), vm = require('vm'), dsp = require('../app/src/main/assets/dsp.js')(null), SR = 48000;
new vm.Script(fs.readFileSync('app/src/main/assets/app.js', 'utf8'));
const S = { clean: 0, low: 0, mid: 0, air: 0, harsh: 0, ess: 0, th: 0, ratio: 1, drive: 0, width: 100, mud: 0, box: 0, fizz: 0 };
const run = (x, s = {}, target = -14, plan = []) => dsp.master({ L: x.slice(), R: x.slice(), settings: { ...S, ...s }, target, ceiling: -1, plan }, () => { });
const rms = a => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length), dB = v => 20 * Math.log10(v + 1e-12);
// Giọng (họa âm tới 1,65 kHz) và trống trầm: đầu vào không có gì trên 3,5 kHz, nên mọi thứ trên đó là tiếng rè do app tạo ra
const n = SR * 8, x = new Float32Array(n);
for (let i = 0; i < n; i++) { const t = i / SR, b = t % .5; let v = 0; for (let k = 1; k < 6; k++) v += Math.sin(2 * Math.PI * 330 * k * t + k) / k; x[i] = v * .2 + .5 * Math.sin(2 * Math.PI * 55 * b) * Math.exp(-b * 9) * (1 - Math.exp(-b * 300)) * (.5 + .5 * Math.cos(Math.PI * b / .5)); }
const high = a => { const o = a.slice(); for (let i = 0; i < 5; i++) dsp.runBiquad(o, dsp.biquad('low', 4500, .7, -40)); return dB(rms(o.slice(SR, n - SR)) / rms(a)); };
for (const [s, t] of [[{}, -10], [{ th: -22, ratio: 3, drive: 4 }, -10], [{ th: -18, ratio: 1.7, drive: 2 }, -14]]) {
  const m = run(x, s, t), h = high(m.L); assert(h < -65, 'App tạo tiếng rè: ' + h.toFixed(1) + ' dB'); assert(m.view.tp <= -.98, 'Vượt đỉnh ' + m.view.tp); assert(m.L.every(Number.isFinite)); console.log('rè', h.toFixed(1), 'dB; TP', m.view.tp.toFixed(2), 'LUFS', m.view.lufs.toFixed(2));
}
assert(Math.abs(run(x).view.lufs + 14) < .5);
// Khử rè = tắt, không EQ: chỉ thay đổi độ to
{ const y = x.map(v => v * .3), m = run(y, {}, -20), k = m.L[SR] / y[SR]; let e = 0; for (let i = 0; i < n; i++) e = Math.max(e, Math.abs(m.L[i] - y[i] * k)); assert(e < 1e-4, 'Không trong suốt ' + e); }
// Lọc phổ với mức 0 phải trả lại đúng bản gốc
{ const c = dsp.spectralClean(x, x, 0, [], [0, 0, 0]); let e = 0; for (let i = 0; i < n; i++) e = Math.max(e, Math.abs(c.L[i] - x[i])); assert(e < 1e-5, 'Tái tạo sai ' + e); }
// Tiếng lách tách được nối, tín hiệu sạch không bị đụng
{ const y = x.slice(); for (let i = 9000; i < n - 100; i += 17777) { y[i] += .4; y[i + 1] -= .3; } const c = y.slice(), r = dsp.repair(c), q = x.slice(), r2 = dsp.repair(q); assert(r.clicks > 15); assert.equal(r2.clicks, 0); assert(rms(c.map((v, i) => v - x[i])) < rms(y.map((v, i) => v - x[i])) * .3); }
// Đầu vào xấu: im lặng, rất ngắn, đỉnh vượt 0 dB
for (const y of [new Float32Array(SR * 3), new Float32Array(3000).fill(.1), x.map(v => v * 4)]) { const m = run(y, { clean: 90, th: -20, ratio: 2, drive: 3 }, -14, dsp.profile({ L: y, R: y }).plan); assert(m.L.every(Number.isFinite)); assert(m.view.tp <= -.98); }
for (const bits of [16, 24]) { const w = new DataView(dsp.wav({ L: x, R: x, bits })); assert.equal(w.byteLength, 44 + n * 2 * bits / 8); assert.equal(w.getUint16(34, true), bits); assert.equal(w.getUint32(40, true), n * 2 * bits / 8); }
console.log('OK');
