'use strict';
/* COD Master V9 – toàn bộ xử lý âm thanh. Chạy trong Worker để giao diện không bị đứng.
   dspMain phải tự chứa: nó được chuyển thành chuỗi để tạo Worker. */
function dspMain(scope) {
  const SR = 48000;
  const db = x => 20 * Math.log10(Math.max(1e-12, x));
  const pdb = x => 10 * Math.log10(Math.max(1e-15, x));
  const amp = d => 10 ** (d / 20);
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  /* ---------- FFT ---------- */
  function makeFFT(n) {
    const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2), rev = new Uint32Array(n);
    for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = -Math.sin(2 * Math.PI * i / n); }
    for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; while (j & bit) { j ^= bit; bit >>= 1; } j ^= bit; rev[i] = j; }
    return function (re, im) {
      for (let i = 1; i < n; i++) { const j = rev[i]; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
      for (let len = 2; len <= n; len <<= 1) {
        const half = len >> 1, step = n / len;
        for (let i = 0; i < n; i += len) for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j, b = a + half, wr = cos[k], wi = sin[k];
          const vr = re[b] * wr - im[b] * wi, vi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - vr; im[b] = im[a] - vi; re[a] += vr; im[a] += vi;
        }
      }
    };
  }

  /* ---------- Đo lường ---------- */
  const HOP = 4800;
  function energyFrames(L, R) {
    const n = L.length, energy = new Float64Array(Math.ceil(n / HOP));
    for (const a of [L, R]) {
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0, v1 = 0, v2 = 0;
      for (let f = 0, i = 0; f < energy.length; f++) {
        let e = 0;
        for (const end = Math.min(n, (f + 1) * HOP); i < end; i++) {
          const x = a[i], y = 1.53512485958697 * x - 2.69169618940638 * x1 + 1.19839281085285 * x2 + 1.69065929318241 * y1 - .73248077421585 * y2;
          const z = y - 2 * y1 + y2 + 1.99004745483398 * v1 - .99007225036621 * v2;
          x2 = x1; x1 = x; y2 = y1; y1 = y; v2 = v1; v1 = z; e += z * z;
        }
        energy[f] += e;
      }
    }
    return energy;
  }
  function lufsOf(ev, n) {
    const es = [];
    for (let j = 0; j + 3 < ev.length && (j + 4) * HOP <= n; j++) { const v = (ev[j] + ev[j + 1] + ev[j + 2] + ev[j + 3]) / (4 * HOP); if (-.691 + pdb(v) >= -70) es.push(v); }
    if (!es.length) return -70;
    const mean = es.reduce((s, x) => s + x, 0) / es.length, g = es.filter(x => x >= mean * .1);
    return -.691 + pdb(g.reduce((s, x) => s + x, 0) / g.length);
  }
  /* FIR nội suy 4x (sinc cửa sổ Kaiser, 16 hệ số/pha) để bắt đỉnh nằm giữa hai mẫu */
  const TAPS = 16, PHASES = (() => {
    const bes = x => { let s = 1, t = 1; for (let k = 1; k < 25; k++) { t *= (x / 2 / k) ** 2; s += t; } return s; }, out = [];
    for (let p = 1; p < 4; p++) {
      const h = new Float64Array(TAPS); let sum = 0;
      for (let k = 0; k < TAPS; k++) { const t = k - (TAPS / 2 - 1) - p / 4, w = t / (TAPS / 2); h[k] = Math.sin(Math.PI * t) / (Math.PI * t) * bes(7 * Math.sqrt(Math.max(0, 1 - w * w))) / bes(7); sum += h[k]; }
      for (let k = 0; k < TAPS; k++) h[k] /= sum; out.push(h);
    }
    return out;
  })();
  function interPeak(a, i) {
    let p = 0; const o = i - (TAPS / 2 - 1), n = a.length;
    for (const h of PHASES) { let s = 0; for (let k = 0; k < TAPS; k++) { const j = o + k; if (j >= 0 && j < n) s += a[j] * h[k]; } s = Math.abs(s); if (s > p) p = s; }
    return p;
  }
  function samplePeak(L, R) { let p = 0; for (const a of [L, R]) for (let i = 0; i < a.length; i++) { const v = Math.abs(a[i]); if (v > p) p = v; } return p; }
  function truePeak(L, R) {
    let p = samplePeak(L, R);
    for (const a of [L, R]) { const gate = p * .7; for (let i = 0; i < a.length - 1; i++) if (Math.abs(a[i]) > gate || Math.abs(a[i + 1]) > gate) { const v = interPeak(a, i); if (v > p) p = v; } }
    return p;
  }
  function view(L, R) {
    const bins = 1200, n = L.length, max = new Float32Array(bins), rms = new Float32Array(bins);
    for (let j = 0; j < bins; j++) {
      const a = Math.floor(j * n / bins), b = Math.floor((j + 1) * n / bins); let m = 0, e = 0;
      for (let i = a; i < b; i++) { const l = Math.abs(L[i]), r = Math.abs(R[i]), v = l > r ? l : r; if (v > m) m = v; e += l * l + r * r; }
      max[j] = m; rms[j] = Math.sqrt(e / Math.max(1, 2 * (b - a)));
    }
    const energy = energyFrames(L, R);
    return { max, rms, energy, n, hop: HOP, lufs: lufsOf(energy, n), peak: db(samplePeak(L, R)), tp: db(truePeak(L, R)) };
  }
  const quantile = (v, q) => { if (!v.length) return 0; const a = v.slice().sort((x, y) => x - y); return a[Math.floor((a.length - 1) * q)]; };

  const BANDS = [[50, 150], [150, 510], [510, 2000], [2000, 5300], [5300, 9500], [9500, 15500], [325, 475], [200, 310], [490, 620], [690, 910], [540, 670], [950, 1250]];
  function profile(L, R) {
    const N = 2048, fft = makeFFT(N), re = new Float64Array(N), im = new Float64Array(N), n = L.length;
    const win = Float64Array.from({ length: N }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / (N - 1)));
    const ranges = BANDS.map(([a, z]) => [Math.max(1, Math.round(a * N / SR)), Math.round(z * N / SR)]);
    const rows = [], total = new Float64Array(BANDS.length); let count = 0, mid = 0, side = 0;
    for (let t = 0; t < n; t += SR * 2) {
      const end = Math.min(n, t + SR * 2), e = new Float64Array(BANDS.length); let frames = 0, energy = 0;
      for (let s = t; s < end; s += SR / 4) {
        for (let i = 0; i < N; i++) { const l = L[s + i] || 0, r = R[s + i] || 0; re[i] = l * win[i]; im[i] = r * win[i]; energy += l * l + r * r; mid += (l + r) * (l + r) / 4; side += (l - r) * (l - r) / 4; }
        fft(re, im);
        for (let k = 0; k < ranges.length; k++) for (let j = ranges[k][0]; j < ranges[k][1]; j++) e[k] += (re[j] * re[j] + im[j] * im[j] + re[N - j] * re[N - j] + im[N - j] * im[N - j]) / 2;
        frames += 2;
      }
      const audible = energy / (frames * N) > 1e-7, r = Array.from(e, x => x / frames);
      rows.push({ t: t / SR, e: r, audible });
      if (audible) { e.forEach((x, i) => total[i] += x); count += frames; }
    }
    const rel = (a, b) => 10 * Math.log10((a + 1e-12) / (b + 1e-12)), act = rows.filter(r => r.audible);
    const med = [3, 4, 5].map(j => quantile(act.map(r => rel(r.e[j], r.e[2])), .5));
    const excess = [3, 4, 5].map((j, i) => Math.max(0, quantile(act.map(r => rel(r.e[j], r.e[2])), .95) - med[i]));
    const plan = rows.map(r => { const c = [3, 4, 5].map((j, i) => r.audible ? -clamp((rel(r.e[j], r.e[2]) - med[i] - 3) * .45, 0, 3) : 0); return { t: r.t, harsh: c[0], ess: c[1], fizz: c[2] }; });
    const avg = Array.from(total, x => x / Math.max(1, count)), dens = k => avg[k] / Math.max(1, ranges[k][1] - ranges[k][0]);
    const prom = (a, l, r) => count ? rel(dens(a), (dens(l) + dens(r)) / 2) : 0;
    return { plan, med, excess, relative: avg.slice(0, 6).map(x => rel(x, avg[2])), mud: prom(6, 7, 8), box: prom(9, 10, 11), sideMid: mid + side > 1e-12 ? 10 * Math.log10((side + 1e-12) / (mid + 1e-12)) : 0, audible: count > 0 };
  }

  /* ---------- Khử rè ---------- */
  /* 1. Đỉnh bị cắt phẳng trong file gốc: dựng lại đường cong. 2. Tiếng lách tách đơn lẻ: nối lại. */
  function bridge(a, s, e) { // thay các mẫu s..e bằng Hermite bậc 3
    const n = a.length; if (s < 3 || e > n - 4) return;
    const p0 = a[s - 1], p1 = a[e + 1], len = e - s + 2, m0 = (a[s - 1] - a[s - 2]) * len, m1 = (a[e + 2] - a[e + 1]) * len;
    for (let i = s; i <= e; i++) { const t = (i - s + 1) / len, t2 = t * t, t3 = t2 * t; a[i] = (2 * t3 - 3 * t2 + 1) * p0 + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * p1 + (t3 - t2) * m1; }
  }
  function repair(a) {
    const n = a.length; let peak = 0, clips = 0, clicks = 0;
    for (let i = 0; i < n; i++) { const v = Math.abs(a[i]); if (v > peak) peak = v; }
    if (peak > .2) {
      const thr = peak * .997, tol = peak * .0006;
      for (let i = 3; i < n - 4; i++) if (Math.abs(a[i]) >= thr) {
        let e = i; while (e + 1 < n - 4 && a[e + 1] * a[i] > 0 && Math.abs(a[e + 1]) >= thr && Math.abs(a[e + 1] - a[e]) <= tol) e++;
        if (e - i >= 2 && e - i < 60) {
          const lim = Math.abs(a[i]), sg = Math.sign(a[i]); bridge(a, i, e);
          for (let k = i; k <= e; k++) a[k] = sg * clamp(Math.abs(a[k]), lim, lim * 1.6);
          clips++;
        }
        i = e;
      }
    }
    // Lách tách: vọt lên rồi tắt ngay, hai bên đều êm (tiếng trống thì phía sau vẫn vang nên không bị đụng tới)
    const B = 48, blocks = Math.floor(n / B), env = new Float32Array(blocks), d = i => a[i - 1] - 3 * a[i] + 3 * a[i + 1] - a[i + 2];
    for (let b = 0; b < blocks; b++) { let m = 0; for (let i = Math.max(1, b * B); i < Math.min(n - 2, (b + 1) * B); i++) { const v = Math.abs(d(i)); if (v > m) m = v; } env[b] = m; }
    for (let b = 6; b < blocks - 7; b++) {
      let near = 0; for (let k = 2; k <= 6; k++) near = Math.max(near, env[b - k], env[b + k]);
      if (env[b] < .02 || env[b] < near * 7) continue;
      let s = -1, e = -1; const th = Math.max(near * 2.5, env[b] * .12);
      for (let i = (b - 1) * B; i < (b + 2) * B; i++) if (Math.abs(d(i)) > th) { if (s < 0) s = i; e = i; }
      if (s > 0 && e - s <= 40) { bridge(a, s - 1, e + 2); clicks++; b += 2; }
    }
    return { clips, clicks };
  }
  /* 3. Làm sạch theo phổ, tập trung vào kênh giữa (nơi có giọng hát):
     - tiếng rè lấp giữa các họa âm của giọng -> hạ xuống
     - vùng chói / cộng hưởng 2–9 kHz -> hạ mềm đúng lúc nó nổi lên
     - âm gió -> hạ khi vượt mức bình thường của chính bài đó */
  function spectralClean(L, R, amount, plan, med, tick) {
    const N = 4096, H = 1024, n = L.length, fft = makeFFT(N), hz = SR / N, K = Math.round(16000 / hz);
    const win = Float64Array.from({ length: N }, (_, i) => Math.sin(Math.PI * i / N));
    const re = new Float64Array(N), im = new Float64Array(N), P = new Float64Array(K + 1), D = new Float64Array(K + 1), G = new Float64Array(K + 1), T = new Float64Array(K + 1);
    const cp = new Float64Array(K + 2), cd = new Float64Array(K + 2), pk = new Float64Array(K + 1);
    const bin = f => Math.round(f / hz), ramp = (f, a, b, c, d) => clamp((f - a) / (b - a), 0, 1) * clamp((d - f) / (d - c), 0, 1);
    const wV = new Float64Array(K + 1), wR = new Float64Array(K + 1), wS = new Float64Array(K + 1), wH = new Float64Array(K + 1), bells = [3700, 7500, 11500].map(() => new Float64Array(K + 1));
    for (let k = 1; k <= K; k++) {
      const f = k * hz; wV[k] = ramp(f, 700, 1400, 9000, 13000); wR[k] = ramp(f, 1800, 2600, 8500, 11000); wS[k] = ramp(f, 4600, 5800, 10500, 13500); wH[k] = ramp(f, 2000, 2800, 5000, 6200);
      [3700, 7500, 11500].forEach((c, i) => bells[i][k] = Math.exp(-((Math.log2(f / c) / [.45, .36, .36][i]) ** 2)));
    }
    const outL = new Float32Array(n), outR = new Float32Array(n), W = 9;
    const [b0, b1, h0, h1, s0, s1] = [510, 2000, 2000, 5300, 5300, 9500].map(bin); let cut = 0, frames = 0, hiAvg = -60;
    for (let pos = -N + H, fr = 0; pos < n; pos += H, fr++) {
      if (tick && fr % 400 === 0) tick(clamp(pos / n, 0, 1));
      for (let i = 0; i < N; i++) { const j = pos + i, ok = j >= 0 && j < n, l = ok ? L[j] : 0, r = ok ? R[j] : 0; re[i] = (l + r) * .5 * win[i]; im[i] = (l - r) * .5 * win[i]; }
      fft(re, im);
      let level = 0;
      for (let k = 1; k <= K; k++) { const mr = (re[k] + re[N - k]) * .5, mi = (im[k] - im[N - k]) * .5, p = mr * mr + mi * mi; P[k] = P[k] * .4 + p * .6 + 1e-14; level += p; }
      T.fill(0);
      if (amount > 0 && level > 1e-3) {
        for (let k = 1; k <= K; k++) { D[k] = pdb(P[k]); cp[k + 1] = cp[k] + P[k]; cd[k + 1] = cd[k] + D[k]; }
        const mean = (c, a, z) => { a = Math.max(1, a); z = Math.min(K, z); return (c[z + 1] - c[a]) / (z - a + 1); };
        // đỉnh cục bộ ±W bin
        for (let k = 1; k <= K; k++) { let m = -200; for (let j = Math.max(1, k - W); j <= Math.min(K, k + W); j++) if (D[j] > m) m = D[j]; pk[k] = m; }
        const band = (a, z) => cp[z + 1] - cp[a], body = band(b0, b1) + 1e-12;
        const sib = pdb(band(s0, s1) / body) - med[1] - 5, har = pdb(band(h0, h1) / body) - med[0] - 4;
        const cs = -clamp(sib * .6, 0, 8 * amount), ch = -clamp(har * .5, 0, 4.5 * amount), loud = band(b0, b1) > 1e-2 ? 1 : 0;
        // hơi rè bám theo giọng: phần thân giọng có cao độ rõ mà phía trên lại toàn nhiễu. Bỏ qua lúc có tiếng gõ (chũm chọe, snare)
        const flat = (a, z) => pdb(mean(cp, a, z)) - mean(cd, a, z), sung = clamp((flat(bin(600), bin(2000)) - 7) / 4, 0, 1), hiNow = pdb(band(h0, s1)), hit = clamp((hiNow - hiAvg - 3) / 4, 0, 1);
        hiAvg += (hiNow - hiAvg) * (hiNow > hiAvg ? .06 : .25);
        for (let k = bin(700); k <= K; k++) {
          const tonal = clamp((pdb(mean(cp, k - 45, k + 45)) - mean(cd, k - 45, k + 45) - 4) / 3, 0, 1);
          const valley = tonal * clamp((pk[k] - D[k] - 6) * .8, 0, 13 * amount);
          const reson = clamp((pdb(mean(cp, k - 12, k + 12)) - pdb(mean(cp, Math.round(k * .72), Math.round(k * 1.35))) - 3) * .8 * amount, 0, 6 * amount);
          T[k] = -Math.max(valley, 7 * amount * sung * (1 - tonal) * (1 - hit)) * wV[k] - reson * wR[k] + loud * (cs * wS[k] + ch * wH[k]);
        }
      }
      if (plan && plan.length) {
        const t = (pos + N / 2) / SR / 2 - .5, i = clamp(Math.floor(t), 0, plan.length - 1), q = plan[Math.min(plan.length - 1, i + 1)], u = clamp(t - i, 0, 1), p = plan[i];
        const g = ['harsh', 'ess', 'fizz'].map(k => (p[k] || 0) * (1 - u) + (q[k] || 0) * u);
        if (g[0] || g[1] || g[2]) for (let k = 1; k <= K; k++) T[k] += g[0] * bells[0][k] + g[1] * bells[1][k] + g[2] * bells[2][k];
      }
      let prev = T[1], acc = 0;
      for (let k = 1; k <= K; k++) {
        const tg = .25 * prev + .5 * T[k] + .25 * (k < K ? T[k + 1] : T[k]); prev = T[k];
        G[k] += (tg - G[k]) * (tg < G[k] ? .65 : .35); acc += G[k];
        if (G[k] > -.02) continue;
        // M nhân g, S nhân căn g: giữ độ rộng của nhạc nền
        const g = Math.exp(G[k] * .1151292546), h = Math.sqrt(g), j = N - k;
        const mr = (re[k] + re[j]) * .5 * g, mi = (im[k] - im[j]) * .5 * g, sr = (im[k] + im[j]) * .5 * h, si = (re[j] - re[k]) * .5 * h;
        re[k] = mr - si; im[k] = mi + sr; re[j] = mr + si; im[j] = sr - mi;
      }
      cut += acc / K; frames++;
      // nghịch đảo bằng cách đổi chỗ thực/ảo
      fft(im, re);
      for (let i = 0; i < N; i++) { const j = pos + i; if (j < 0 || j >= n) continue; const w = win[i] * .5 / N, m = re[i] * w, s = im[i] * w; outL[j] += m + s; outR[j] += m - s; }
    }
    return { L: outL, R: outR, cut: -cut / Math.max(1, frames) };
  }

  /* ---------- EQ, nén, bão hòa, độ rộng ---------- */
  function biquad(type, f, q, g) {
    const A = 10 ** (g / 40), w = 2 * Math.PI * f / SR, c = Math.cos(w), s = Math.sin(w); let b0, b1, b2, a0, a1, a2;
    if (type === 'peak') { const al = s / (2 * q); b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A; }
    else {
      const al = s / 2 * Math.SQRT2, k = 2 * Math.sqrt(A) * al, m = type === 'low' ? 1 : -1;
      b0 = A * ((A + 1) - m * (A - 1) * c + k); b1 = m * 2 * A * ((A - 1) - m * (A + 1) * c); b2 = A * ((A + 1) - m * (A - 1) * c - k);
      a0 = (A + 1) + m * (A - 1) * c + k; a1 = -m * 2 * ((A - 1) + m * (A + 1) * c); a2 = (A + 1) + m * (A - 1) * c - k;
    }
    return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
  }
  function runBiquad(a, [b0, b1, b2, a1, a2]) { let z1 = 0, z2 = 0; for (let i = 0; i < a.length; i++) { const x = a[i], y = b0 * x + z1; z1 = b1 * x - a1 * y + z2; z2 = b2 * x - a2 * y; a[i] = y; } }
  const EQ = [['low', 160, .7, 'low'], ['peak', 1500, .8, 'mid'], ['high', 10500, .7, 'air'], ['peak', 3700, 1.6, 'harsh'], ['peak', 7500, 2, 'ess'], ['peak', 400, 3, 'mud'], ['peak', 800, 3, 'box'], ['peak', 11500, 2, 'fizz']];
  function compress(L, R, th, ratio) {
    if (ratio <= 1.001) return 0;
    const n = L.length, C = 16, att = 1 - Math.exp(-C / (.02 * SR)), rel = 1 - Math.exp(-C / (.22 * SR)), rmsK = 1 - Math.exp(-C / (.012 * SR)), knee = 10, hp = Math.exp(-2 * Math.PI * 110 / SR);
    let e = 0, gr = 0, cur = 1, lx = 0, ly = 0, rx = 0, ry = 0, most = 0;
    for (let i = 0; i < n; i += C) {
      const end = Math.min(n, i + C); let p = 0;
      for (let j = i; j < end; j++) { ly = hp * (ly + L[j] - lx); lx = L[j]; ry = hp * (ry + R[j] - rx); rx = R[j]; p += Math.max(ly * ly, ry * ry); }
      e += (p / C * 2 - e) * rmsK;
      const o = pdb(e) - th, want = o <= -knee / 2 ? 0 : o >= knee / 2 ? o * (1 - 1 / ratio) : (1 - 1 / ratio) * (o + knee / 2) ** 2 / (2 * knee);
      gr += (want - gr) * (want > gr ? att : rel); if (gr > most) most = gr;
      const next = amp(-gr), step = (next - cur) / C;
      for (let j = i; j < end; j++) { cur += step; L[j] *= cur; R[j] *= cur; }
      cur = next;
    }
    return most;
  }
  /* Bão hòa nhẹ: chuẩn hóa để không bao giờ cắt cụt, lấy mẫu 2x chống răng cưa */
  function saturate(a, drive) {
    if (drive <= 0) return;
    const k = drive * .045, h = PHASES[1], n = a.length, f = x => Math.tanh(k * x) / k - x, half = new Float32Array(n);
    for (let i = 0; i < n; i++) { let s = 0; const o = i - 7; for (let t = 0; t < TAPS; t++) { const j = o + t; if (j >= 0 && j < n) s += a[j] * h[t]; } half[i] = f(s); }
    for (let i = 0; i < n; i++) { let s = 0; const o = i - 8; for (let t = 0; t < TAPS; t++) { const j = o + t; if (j >= 0 && j < n) s += half[j] * h[t]; } a[i] += .5 * (f(a[i]) + s); }
  }
  /* ---------- Limiter nhìn trước: gain luôn là đường cong mượt, không bao giờ nhảy bậc ---------- */
  function limiter(L, R, ceiling) {
    const n = L.length, cap = amp(ceiling - .1), A = 240, req = new Float32Array(n).fill(1), gate = cap * .7;
    for (const a of [L, R]) for (let i = 0; i < n; i++) {
      const v = Math.abs(a[i]), w = i + 1 < n ? Math.abs(a[i + 1]) : 0; if (v < gate && w < gate) continue;
      const p = interPeak(a, i); let q = cap / Math.max(v, p); if (q < req[i]) req[i] = q; q = cap / p; if (i + 1 < n && q < req[i + 1]) req[i + 1] = q;
    }
    const trace = new Float32Array(Math.ceil(n / HOP)), g = new Float32Array(n), dq = new Int32Array(n); let head = 0, tail = 0, r = 1; const rel = 1 - Math.exp(-1 / (.2 * SR));
    for (let i = 0, j = 0; i < n; i++) {
      for (const lim = Math.min(n - 1, i + A); j <= lim; j++) { while (tail > head && req[dq[tail - 1]] >= req[j]) tail--; dq[tail++] = j; }
      while (dq[head] < i - A) head++;
      r = Math.min(req[dq[head]], r + (1 - r) * rel); g[i] = r;
    }
    const box = (src, half) => { const out = new Float32Array(n), len = 2 * half + 1; let s = 0; const at = i => src[i < 0 ? 0 : i >= n ? n - 1 : i]; for (let i = -half; i <= half; i++) s += at(i); for (let i = 0; i < n; i++) { out[i] = s / len; s += at(i + half + 1) - at(i - half); } return out; };
    const s = box(box(g, A / 2), A / 2); let min = 1;
    for (let i = 0; i < n; i++) { const v = s[i]; if (v < min) min = v; const t = (i / HOP) | 0, d = 1 - v; if (d > trace[t]) trace[t] = d; L[i] *= v; R[i] *= v; }
    for (let t = 0; t < trace.length; t++) trace[t] = -db(1 - trace[t]);
    const p = truePeak(L, R), real = amp(ceiling); if (p > real) { const k = real / p; for (let i = 0; i < n; i++) { L[i] *= k; R[i] *= k; } }
    return { gr: -db(min), trace };
  }
  /* Giới hạn mức kéo to để limiter không phải ép quá sâu (nguồn gây rè) */
  const MAX_GR = 5;
  function safeGain(L, R, want, ceiling) {
    const peaks = []; for (let i = 0; i < L.length; i += 2400) { let p = 0; for (let j = i, e = Math.min(L.length, i + 2400); j < e; j++) p = Math.max(p, Math.abs(L[j]), Math.abs(R[j])); peaks.push(p); }
    return Math.min(want, ceiling + MAX_GR - db(quantile(peaks, .98)));
  }

  function master(L, R, o, tick) {
    const s = o.settings, amount = clamp((s.clean || 0) / 100, 0, 1); let fixed = { clips: 0, clicks: 0 }, cut = 0;
    tick(2, 'Đang tìm chỗ vỡ tiếng'); const prof = o.profile || profile(L, R);
    if (amount > 0) for (const a of [L, R]) { const f = repair(a); fixed.clips += f.clips; fixed.clicks += f.clicks; }
    if (amount > 0 || (o.plan && o.plan.some(p => p.harsh || p.ess || p.fizz))) {
      const c = spectralClean(L, R, amount, o.plan, prof.med, f => tick(6 + 52 * f, amount > 0 ? 'Đang khử rè giọng hát' : 'Đang cân EQ theo đoạn')); L = c.L; R = c.R; cut = c.cut;
    }
    tick(60, 'Đang cân EQ'); for (const [type, f, q, key] of EQ) if (Math.abs(s[key] || 0) > .01) { const c = biquad(type, f, q, s[key]); runBiquad(L, c); runBiquad(R, c); }
    tick(66, 'Đang nén nhẹ'); compress(L, R, s.th, s.ratio);
    if (s.drive > 0) { saturate(L, s.drive); saturate(R, s.drive); }
    if (Math.abs(s.width - 100) > .1) { const w = s.width / 100; for (let i = 0; i < L.length; i++) { const m = (L[i] + R[i]) * .5, d = (L[i] - R[i]) * .5 * w; L[i] = m + d; R[i] = m - d; } }
    tick(74, 'Đang chỉnh độ to'); const lu = lufsOf(energyFrames(L, R), L.length);
    let want = lu <= -69 ? 0 : clamp(o.target - lu, -24, 18); const gain = safeGain(L, R, want, o.ceiling), k = amp(gain);
    for (let i = 0; i < L.length; i++) { L[i] *= k; R[i] *= k; }
    tick(80, 'Đang giữ đỉnh'); let lim = limiter(L, R, o.ceiling), total = gain;
    // limiter làm nhỏ đi một chút: bù thêm một lần, chỉ khi chưa phải ép nhiều
    const short = want === gain ? o.target - lufsOf(energyFrames(L, R), L.length) : 0;
    if (short > .15 && lim.gr < 4 && lu > -69) {
      const x = Math.min(short * 1.15, 1.5), g2 = amp(x); for (let i = 0; i < L.length; i++) { L[i] *= g2; R[i] *= g2; }
      const l2 = limiter(L, R, o.ceiling); lim.trace.forEach((q, i) => lim.trace[i] = q + l2.trace[i]); lim = { gr: Math.max(...lim.trace), trace: lim.trace }; total += x;
    }
    tick(90, 'Đang đo lại'); const v = view(L, R), after = profile(L, R);
    return { L, R, view: v, after, gr: lim.gr, trace: lim.trace, gain: total, held: lu > -69 && o.target - v.lufs > .7, fixed, cut };
  }

  /* ---------- WAV ---------- */
  function wav(L, R, bits) {
    const n = L.length, k = bits / 8, out = new Uint8Array(44 + n * 2 * k), v = new DataView(out.buffer), str = (o, s) => { for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i); };
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 2 * k, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true); v.setUint32(24, SR, true); v.setUint32(28, SR * 2 * k, true); v.setUint16(32, 2 * k, true); v.setUint16(34, bits, true); str(36, 'data'); v.setUint32(40, n * 2 * k, true);
    const scale = 2 ** (bits - 1); let o = 44;
    for (let i = 0; i < n; i++) for (let c = 0; c < 2; c++) { const q = clamp(Math.round((c ? R[i] : L[i]) * scale + Math.random() - Math.random()), -scale, scale - 1); out[o++] = q & 255; out[o++] = (q >> 8) & 255; if (k === 3) out[o++] = (q >> 16) & 255; }
    return out.buffer;
  }

  const api = { analyze: d => ({ view: view(d.L, d.R), profile: profile(d.L, d.R) }), profile: d => profile(d.L, d.R), master: (d, tick) => master(d.L, d.R, d, tick), wav: d => wav(d.L, d.R, d.bits) };
  if (scope) scope.onmessage = e => {
    const { id, op, data } = e.data;
    try {
      const r = api[op](data, (p, text) => scope.postMessage({ id, p, text })), t = [];
      if (r instanceof ArrayBuffer) t.push(r); else if (r.L) t.push(r.L.buffer, r.R.buffer);
      scope.postMessage({ id, r }, t);
    } catch (x) { scope.postMessage({ id, error: x.message }); }
  };
  return Object.assign(api, { limiter, repair, spectralClean, saturate, truePeak, view, compress, biquad, runBiquad, lufsOf, energyFrames });
}
if (typeof module !== 'undefined') module.exports = dspMain;
