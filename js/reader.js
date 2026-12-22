// 写真から打刻を読む。画面にもネットにも触らない。画像と、モデルを動かす関数だけを受け取る
//   img = {w,h,d:RGBA}   net = {det(data,h,w)→確率の地図, rec(data,n,w)→{p,T,C}, dict:[文字]}
const Reader = (() => {
  // ---------- 画像 ----------
  // 縮小して読むときにギザギザにならないよう、半分ずつの大きさも用意しておく
  function pyramid(img) {
    const L = [img];
    while (L.length < 4 && Math.min(L.at(-1).w, L.at(-1).h) > 200) {
      const a = L.at(-1), w = a.w >> 1, h = a.h >> 1, d = new Uint8ClampedArray(w * h * 4), s = a.w * 4;
      for (let y = 0; y < h; y++) for (let x = 0, o = y * w * 4, i = y * 2 * s; x < w; x++, o += 4, i += 8)
        for (let c = 0; c < 3; c++) d[o + c] = (a.d[i + c] + a.d[i + 4 + c] + a.d[i + s + c] + a.d[i + s + 4 + c] + 2) >> 2;
      L.push({ w, h, d });
    }
    return L;
  }
  // まっすぐに直した座標 (u,v) → 写真の座標。th は傾き、(cx,cy) は回転の中心
  const turn = f => (u, v) => [f.cx + u * f.c - v * f.s, f.cy + u * f.s + v * f.c];
  const frame = (img, th) => ({ cx: img.w / 2, cy: img.h / 2, c: Math.cos(th), s: Math.sin(th), th });
  // 直した座標の長方形を W×H に写し取り、モデルの入力（BGR, CHW）にする
  function grab(pyr, f, u0, v0, uw, vh, W, H, out, at, mean, std) {
    const k = uw / W, lv = Math.max(0, Math.min(pyr.length - 1, Math.floor(Math.log2(Math.max(k, vh / H)) + .35))), { w, h, d } = pyr[lv], z = 1 / (1 << lv), n = W * H;
    const dx = k * f.c * z, dy = k * f.s * z, q = vh / H, pl = out.stride || W;
    for (let j = 0; j < H; j++) {
      const v = v0 + (j + .5) * q, u = u0 + .5 * k;
      let x = (f.cx + u * f.c - v * f.s) * z - .5, y = (f.cy + u * f.s + v * f.c) * z - .5;
      for (let i = 0; i < W; i++, x += dx, y += dy) {
        const xx = x < 0 ? 0 : x > w - 1.001 ? w - 1.001 : x, yy = y < 0 ? 0 : y > h - 1.001 ? h - 1.001 : y, xi = xx | 0, yi = yy | 0, a = xx - xi, b = yy - yi, p = (yi * w + xi) * 4, r = p + w * 4, o = at + j * pl + i;
        const w0 = (1 - a) * (1 - b), w1 = a * (1 - b), w2 = (1 - a) * b, w3 = a * b;
        for (let c = 0; c < 3; c++) out.d[o + c * out.plane] = ((d[p + 2 - c] * w0 + d[p + 6 - c] * w1 + d[r + 2 - c] * w2 + d[r + 6 - c] * w3) / 255 - mean[c]) / std[c];
      }
    }
    return n;
  }

  // ---------- 文字のある場所を探す ----------
  const MEAN = [.485, .456, .406], STD = [.229, .224, .225], up32 = n => Math.max(32, Math.round(n / 32) * 32);
  async function detect(pyr, f, r, side, net) {
    const k = Math.min(1.6, side / Math.max(r.w, r.h)), W = up32(r.w * k), H = up32(r.h * k), out = { d: new Float32Array(3 * W * H), plane: W * H };
    grab(pyr, f, r.x, r.y, r.w, r.h, W, H, out, 0, MEAN, STD);
    const P = await net.det(out.d, H, W), sx = r.w / W, sy = r.h / H, seen = new Uint8Array(W * H), stack = new Int32Array(W * H), boxes = [];
    for (let s = 0; s < W * H; s++) {
      if (seen[s] || P[s] < .3) continue;
      let top = 0, n = 0, sum = 0, X = 0, Y = 0, XX = 0, YY = 0, XY = 0, x0 = W, x1 = 0, y0 = H, y1 = 0; stack[top++] = s; seen[s] = 1;
      while (top) {
        const p = stack[--top], x = p % W, y = (p / W) | 0; n++; sum += P[p]; X += x; Y += y; XX += x * x; YY += y * y; XY += x * y;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const a = x + dx, b = y + dy, q = b * W + a; if (a >= 0 && b >= 0 && a < W && b < H && !seen[q] && P[q] >= .3) { seen[q] = 1; stack[top++] = q; } }
      }
      const w = x1 - x0 + 1, h = y1 - y0 + 1;
      if (n < 12 || h < 3 || sum / n < .5) continue;
      X /= n; Y /= n;
      const a = XX / n - X * X, b = YY / n - Y * Y, c = XY / n - X * Y, th = .5 * Math.atan2(2 * c, a - b), e = Math.sqrt(((a - b) / 2) ** 2 + c * c), g = w * h * 1.6 / (2 * (w + h));  // g: 縁を広げる量
      boxes.push({ x: r.x + (x0 - g) * sx, y: r.y + (y0 - g) * sy, w: (w + 2 * g) * sx, h: (h + 2 * g) * sy, th, long: Math.sqrt(((a + b) / 2 + e + 1) / ((a + b) / 2 - e + 1)), n });
    }
    return boxes;
  }

  // ---------- 文字を読む ----------
  // 時刻の欄では数字と「:」しか出ないので、似た字も数字とみなして確率をまとめる
  const ALIKE = ['0OoDQ〇○口', '1lI|i!丨｜', '2Zz', '3', '4', '5Ss', '6', '7', '8B', '9g', ':：;.·・,,'];
  async function read(pyr, f, boxes, net) {
    if (!net.map) { net.map = new Int8Array(net.dict.length).fill(-1); ALIKE.forEach((s, i) => { for (const ch of s) { const k = net.dict.indexOf(ch); if (k > 0) net.map[k] = i; } }); net.bar = new Uint8Array(net.dict.length); for (const ch of '|丨｜!iIl') { const k = net.dict.indexOf(ch); if (k > 0) net.bar[k] = 1; } }
    const todo = boxes.map((b, i) => ({ b, i, W: Math.max(48, Math.min(960, Math.ceil(48 * b.w / b.h / 8) * 8)) })).sort((a, b) => a.W - b.W), res = [];
    for (let i = 0; i < todo.length;) {
      const part = [todo[i]]; while (part.length < 8 && i + part.length < todo.length && todo[i + part.length].W <= Math.max(96, part[0].W * 1.35)) part.push(todo[i + part.length]);
      i += part.length;
      const W = Math.max(...part.map(t => t.W)), plane = 48 * W, d = new Float32Array(part.length * 3 * plane);
      part.forEach(({ b, W: w }, n) => grab(pyr, f, b.x, b.y, b.w, b.h, w, 48, { d, plane, stride: W }, n * 3 * plane, [.5, .5, .5], [.5, .5, .5]));
      const { p, T, C } = await net.rec(d, part.length, W);
      part.forEach(({ b, i: k, W: w }, n) => {
        const Q = new Float32Array(T * 12), free = []; let last = 0;
        for (let t = 0; t < T; t++) {
          const o = (n * T + t) * C; let m = 0, v = -1;
          for (let c = 0; c < C; c++) { const x = p[o + c]; if (x > v) { v = x; m = c; } const g = net.map[c]; if (g >= 0) Q[t * 12 + g + 1] += x; if (net.bar[c]) Q[t * 12 + 11] += x * .5; }
          Q[t * 12] = p[o];
          if (m && m !== last) free.push({ c: net.dict[m] ?? '', p: v, u: b.x + (t + .5) / T * W / w * b.w });
          last = m;
        }
        res[k] = { ...b, cu: b.x + b.w / 2, cv: b.y + b.h / 2, text: free.map(x => x.c).join(''), conf: free.length ? free.reduce((s, x) => s + x.p, 0) / free.length : 0, chars: free, Q, T };
      });
    }
    return res;
  }

  // 時刻専用の小さな読み取り器で読む。入力は白黒32×128で、紙の明るさとインクの濃さをそろえておく
  function gray(pyr, f, b, W, H) {
    const o = { d: new Float32Array(3 * W * H), plane: W * H }; grab(pyr, f, b.x, b.y, b.w, b.h, W, H, o, 0, [0, 0, 0], [1, 1, 1]);
    const g = new Float32Array(W * H); for (let i = 0; i < W * H; i++) g[i] = o.d[i] * .114 + o.d[i + W * H] * .587 + o.d[i + 2 * W * H] * .299;
    return g;
  }
  const pct = (g, q) => { const a = Float32Array.from(g).sort(); return a[Math.min(a.length - 1, Math.floor(a.length * q))]; };
  async function readOwn(pyr, f, boxes, net) {
    const res = [];
    for (let i = 0; i < boxes.length; i += 16) {
      const part = boxes.slice(i, i + 16), d = new Float32Array(part.length * 32 * 128), Ws = [];
      part.forEach((b, n) => {
        const W = Math.max(24, Math.min(128, Math.round(32 * b.w / b.h))), g = gray(pyr, f, b, W, 32), hi = pct(g, .88), lo = pct(g, .02), c = Math.max(hi - lo, .12); Ws.push(W);
        for (let y = 0; y < 32; y++) for (let x = 0; x < W; x++) d[(n * 32 + y) * 128 + x] = Math.max(-.25, Math.min(1.25, (hi - g[y * W + x]) / c));
      });
      const { p, T } = await net.own(d, part.length);
      part.forEach((b, n) => { const t = Math.ceil(Ws[n] / 4); res.push({ Q: p.slice(n * T * 12, (n * T + t) * 12), T: t }); });
    }
    return res;
  }

  // 数字と「:」だけの読みを、もっともらしい順に並べる（CTCのビーム探索）
  function guesses({ Q, T }) {
    let beam = new Map([['', [1, 0]]]);
    for (let t = 0; t < T; t++) {
      const next = new Map(), add = (s, i, v) => { let e = next.get(s); if (!e) next.set(s, e = [0, 0]); e[i] += v; };
      let sum = 1e-4; for (let c = 0; c < 12; c++) sum += Q[t * 12 + c];
      for (const [s, [b, nb]] of beam) {
        add(s, 0, (b + nb) * Q[t * 12] / sum);
        const end = s ? '0123456789:'.indexOf(s.at(-1)) : -1;
        for (let g = 0; g < 11; g++) { const v = Q[t * 12 + g + 1] / sum; if (v < 1e-5) continue; const ch = '0123456789:'[g]; if (g === end) { add(s, 1, nb * v); add(s + ch, 1, b * v); } else add(s + ch, 1, (b + nb) * v); }
      }
      beam = new Map([...next].sort((a, b) => b[1][0] + b[1][1] - a[1][0] - a[1][1]).slice(0, 14));
      let top = 0; for (const [, e] of beam) top = Math.max(top, e[0] + e[1]); for (const [, e] of beam) { e[0] /= top; e[1] /= top; }
    }
    return [...beam].map(([s, e]) => [s, e[0] + e[1]]).sort((a, b) => b[1] - a[1]);
  }
  // 時刻としての候補 [{t:分, p:確からしさ}]。時刻に見えない読みのぶんは確からしさから引かれる
  function clocks(it) {
    const g = guesses(it), ok = new Map(); let all = 1e-9;
    for (const [s, p] of g) {
      all += p; const m = /^(\d{1,2}):?(\d{2})$/.exec(s);
      if (m && +m[1] < 30 && +m[2] < 60) { const t = +m[1] * 60 + +m[2]; ok.set(t, (ok.get(t) || 0) + p); continue; }
      const b = /^(\d{1,2})1(\d{2})$/.exec(s);  // 19:03 が 19103 に見えたとき。これだけでは採用しない弱い候補
      if (b && +b[1] < 30 && +b[2] < 60) { const t = +b[1] * 60 + +b[2]; ok.set(t, (ok.get(t) || 0) + p * .35); }
    }
    return [...ok].map(([t, p]) => ({ t, p: p / all })).sort((a, b) => b.p - a.p).slice(0, 6);
  }
  // 性質の違う読みを突き合わせる。どちらかが認めない時刻は、自信が大きく下がる
  function fuse(lists) {
    const ts = new Set(lists.flatMap(l => l.map(x => x.t))), r = [...ts].map(t => ({ t, v: lists.reduce((s, l) => s + Math.log(Math.max(2e-3, l.find(x => x.t === t)?.p || 0)), 0) }));
    if (!r.length) return { sure: 0, alt: [] };
    r.sort((a, b) => b.v - a.v);
    const top = r[0].v, z = r.reduce((s, x) => s + Math.exp(x.v - top), 0), mass = Math.min(1, Math.exp(top / lists.length) * 1.6);  // どの読みもぼんやりしているときは信用しない
    return { t: r[0].t, sure: mass / z, alt: r.slice(0, 4).map(x => x.t), agree: lists.length < 4 ? lists.every(l => l[0]?.t === r[0].t) : [[0, 1], [2, 3]].every(([a, b]) => { const m = new Map(); for (const x of [...lists[a], ...lists[b]]) m.set(x.t, (m.get(x.t) || 0) + x.p); return [...m].sort((x, y) => y[1] - x[1])[0]?.[0] === r[0].t; }) };
  }

  // ---------- 表の形を割り出す ----------
  const med = a => { const b = [...a].sort((x, y) => x - y); return b.length ? b[b.length >> 1] : 0; };
  const tidy = s => s.normalize('NFKC').replace(/\s/g, '');
  // くっついて1つに読まれた時刻を、文字の位置で切り分ける
  function split(it) {
    const cs = it.chars, s = cs.map(c => { const g = ALIKE.findIndex(a => a.includes(c.c)); return g < 0 ? '#' : '0123456789:'[g]; }).join(''), out = [];
    const re = /\d{1,2}:\d{2}/g; let m;
    while ((m = re.exec(s))) out.push([m.index, m.index + m[0].length - 1]);
    if (out.length < 2) return null;
    const cw = med(cs.slice(1).map((c, i) => c.u - cs[i].u)) || it.h * .5, cut = [it.x];
    for (let i = 1; i < out.length; i++) cut.push((cs[out[i - 1][1]].u + cs[out[i][0]].u) / 2);
    cut.push(it.x + it.w);
    return out.map((_, i) => ({ x: cut[i] - (i ? cw * .08 : 0), y: it.y, w: cut[i + 1] - cut[i] + cw * .16, h: it.h, th: it.th, long: 3, part: true }));
  }

  // 1〜31 が上から順に並ぶ列を探し、日付→縦の位置を決める
  function dayColumn(items, H) {
    const c = [];
    for (const it of items) {
      const t = tidy(it.text), m = /^(\d{1,2})[日月火水木金土()（）]*$/.exec(t) || /^\d{1,2}[\/.月](\d{1,2})[日月火水木金土()（）]*$/.exec(t);
      if (m && +m[1] >= 1 && +m[1] <= 31) c.push({ v: +m[1], x: it.cu, y: it.cv, h: it.h, w: it.w, p: it.conf });
    }
    let best = null;
    for (const a of c) for (const b of c) {
      const n = b.v - a.v, dy = b.y - a.y;
      if (n < 1 || n > 12 || dy <= 0) continue;
      const q = dy / n, k = (b.x - a.x) / dy;
      if (q < H * .008 || q > H * .12 || Math.abs(k) > .2 || q < Math.min(a.h, b.h) * .55) continue;
      const on = c.filter(t => Math.abs(t.x - a.x - k * (t.y - a.y)) < Math.max(a.h, q * .35) && Math.abs((t.y - a.y) / q - (t.v - a.v)) < .3 + .014 * Math.abs(t.v - a.v));
      const score = new Set(on.map(t => t.v)).size - n * .01;
      if (!best || score > best.score) best = { score, on, q, k, a };
    }
    if (!best || best.score < 3.5) return null;
    // 同じ列で、月をまたいだ続き（31 の次の 1 など）も拾う
    let on = [...best.on];
    const sort = () => on.sort((p, r) => p.y - r.y); sort();
    const key = new Map(on.map(t => [t, t.v])); let span = 0;
    for (const dir of [1, -1]) {
      const rest = c.filter(t => !key.has(t) && (dir > 0 ? t.y > on.at(-1).y : t.y < on[0].y)).sort((p, r) => dir * (p.y - r.y)); let last = dir > 0 ? on.at(-1) : on[0], q = best.q, M = 0, k = best.k;
      for (let i = 0; i < rest.length; i++) {
        const t = rest[i], r = key.get(last) + (t.y - last.y) / q; if (Math.abs(t.x - last.x - k * (t.y - last.y)) > Math.max(best.a.h * .9, q * .4)) continue;
        if (Math.abs(r - t.v - M) > .38) {
          const N = Math.round(r) - t.v; if (M || dir * N < 27 || dir * N > 32 || Math.abs(r - Math.round(r)) > .38) continue;
          const lone = dir < 0 && Math.round(r) === 0 && t.v > 27 && t.p > .8 && Math.abs(r) < .2;  // 1日のすぐ上に1行だけある、前の月の末日
          if (!lone && !rest.slice(i + 1, i + 9).some(u => u.v !== t.v && Math.abs((u.y - t.y) / q - (u.v - t.v)) < .3 && Math.abs(u.x - t.x - k * (u.y - t.y)) < q * .4)) continue;
          M = span = N;
        }
        key.set(t, t.v + M); on.push(t); const n = key.get(t) - key.get(last); if (n) q = q * .75 + (t.y - last.y) / n * .25; last = t;
      }
      sort();
    }
    // 同じ番号が2つあれば確かなほうを残し、順番に並ばないものは外す
    const by = new Map(); for (const t of on) { const r = key.get(t), o = by.get(r); if (!o || t.p > o.p) by.set(r, t); }
    let pts = [...by].map(([r, t]) => ({ r, x: t.x, y: t.y })).sort((p, q) => p.r - q.r); pts = pts.filter((p, i) => !i || p.y > pts[i - 1].y);
    const q = med(pts.slice(1).map((p, i) => (p.y - pts[i].y) / (p.r - pts[i].r)));
    const at = r => { let i = pts.findIndex(p => p.r >= r); if (i < 0) i = pts.length - 1; const a = pts[Math.max(0, i - 1)], b = pts[i]; if (b.r === r) return b.y; if (r > pts.at(-1).r) { const u = pts[Math.max(0, pts.length - 6)], v = pts.at(-1); return v.y + (r - v.r) * (v.y - u.y) / Math.max(1, v.r - u.r) || v.y + (r - v.r) * q; } if (r < pts[0].r) { const u = pts[0], v = pts[Math.min(pts.length - 1, 5)]; return u.y - (u.r - r) * (v.y - u.y) / Math.max(1, v.r - u.r); } return a.y + (b.y - a.y) * (r - a.r) / (b.r - a.r); };
    const row = y => { let lo = pts[0].r - 8, hi = pts.at(-1).r + 8; for (let i = 0; i < 28; i++) { const m = (lo + hi) / 2; if (at(m) < y) lo = m; else hi = m; } return (lo + hi) / 2; };
    const X = med(pts.map(p => p.x - best.k * p.y));
    return { lo: pts[0].r, hi: pts.at(-1).r, M: span, q, k: best.k, X, x: y => X + best.k * y, at, row, h: med(on.map(t => t.h)), n: pts.length, right: med(on.map(t => t.w)) / 2 };
  }

  // 番号を読み落とした端の行も、打刻が行の間隔どおりに並んでいれば含める。「合計」などの行と、それより先は含めない
  function reach(times, D, L, items) {
    const label = items.filter(it => { const t = tidy(it.text); return /計|合|平均|日数/.test(t) && !/\d/.test(t) && it.cu < D.x(it.cv) + D.right * 4; }).map(it => L.row(it.cu, it.cv));
    const end = Math.min(D.hi + 4, ...label.filter(r => r > D.hi + .4).map(r => Math.round(r) - 1)), top = Math.max(D.lo - 4, ...label.filter(r => r < D.lo - .4).map(r => Math.round(r) + 1));
    let lo = D.lo, hi = D.hi;
    for (const t of times) { const r = L.row(t.cu, t.cv), k = Math.round(r); if (Math.abs(r - k) < .3) { if (k > hi && k <= end) hi = k; if (k < lo && k >= top) lo = k; } }
    return [lo, hi];
  }

  // 写真のゆがみ（下へ行くほど傾きが変わる）を、時刻が行にぴったり乗るように合わせる
  function level(times, days, boxes) {
    const y0 = days.at(days.lo), y1 = days.at(days.hi), ym = (y0 + y1) / 2, yh = Math.max(1, (y1 - y0) / 2), wide = boxes.filter(b => b.long > 2.6 && Math.abs(b.th) < .5 && b.cv > y0 - days.q && b.cv < y1 + days.q), ref = wide.length >= 6 ? med(wide.map(b => Math.tan(b.th))) : 0;
    let best = null;
    for (let a = -30; a <= 30; a++) for (let b = -16; b <= 16; b++) {
      const s0 = ref + a * .0015, s1 = b * .002; let e = (a * a * .0016 + b * b * .0012) * .4;
      for (const t of times) { const r = days.row(t.cv - (s0 + s1 * (t.cv - ym) / yh) * (t.cu - days.x(t.cv))); const d = Math.abs(r - Math.round(r)); e += Math.min(d, .4) ** 2 * 4 / Math.sqrt(times.length + 4); }
      if (!best || e < best.e) best = { e, s0, s1 };
    }
    const s = y => best.s0 + best.s1 * Math.max(-1.3, Math.min(1.3, (y - ym) / yh));
    return { slope: s, row: (x, y) => days.row(y - s(y) * (x - days.x(y))), y: (r, x) => { const y = days.at(r); return y + s(y) * (x - days.x(y)); }, ym };
  }

  // 時刻の列に分ける
  function columns(times, days, lev, hs = []) {
    const tw = med(times.map(t => t.w)), sg = 2 * (tw * .2) ** 2, wd = Math.max(...times.map(t => t.cu - days.x(t.cv)), tw * 2), un = (t, k) => { const v = t.cv - lev.ym, x0 = days.x(lev.ym); return x0 + (t.cu - x0 - days.k * v) / (1 + k * v / wd); };
    let best = null;
    for (let i = -24; i <= 24; i++) {
      const k = i * .006, u = times.map(t => un(t, k)); let e = -i * i * .004 * times.length;
      for (let a = 0; a < u.length; a++) for (let b = a + 1; b < u.length; b++) { const d = u[a] - u[b]; if (Math.abs(d) < tw) e += Math.exp(-d * d / sg); }
      if (!best || e > best.e) best = { e, k, u };
    }
    const { k, u } = best, hx = hs.map(h => ({ x: un(h, k), role: h.role })).sort((a, b) => a.x - b.x), cols = [], hp = Math.max(tw * .85, Math.min(...hx.slice(1).map((h, i) => h.x - hx[i].x)));
    if (hx.length > 1) for (const h of hx) cols.push({ x: h.x, role: h.role, ids: [], head: true });
    const ord = u.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]).filter(([x, i]) => { if (hx.length < 2) return true; const c = cols.reduce((a, b) => Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a); if (Math.abs(c.x - x) < hp * .62) { c.ids.push(i); return false; } return true; });
    const known = cols.length; for (const [x, i] of ord) { const c = cols.length > known && cols.at(-1); if (!c || x - c.last > tw * .42) cols.push({ u: [x], ids: [i], last: x }); else { c.u.push(x); c.ids.push(i); c.last = x; } }
    for (const c of cols) { if (c.u) c.x = med(c.u); else if (c.ids.length > 3) c.x = c.x * .4 + med(c.ids.map(i => u[i])) * .6; c.t = c.ids.map(i => times[i]); }
    cols.sort((a, b) => a.x - b.x);
    const x0 = days.x(lev.ym);
    return { cols, tw, x: (c, y) => x0 + (c.x - x0) * (1 + k * (y - lev.ym) / wd) + days.k * (y - lev.ym), un: t => un(t, k) };
  }

  // ---------- 見出し・年月・氏名・書き込み ----------
  const HEAD = [[/休憩/, 'b'], [/[実实實]|[労劳勞][働動动]|就業時間|勤務時間|合[計计]|累[計计]|[時时][間间]$|^[計计]$|日数|遅刻|早退/, 'x'], [/出勤|出社|始業|開始|入室|[戻戾]|再入|^入$|入り/, 'i'], [/退勤|退社|終業|終了|退室|外出|^退$|退出/, 'o'], [/^出$/, '?']];
  const WORDS = ['有給休暇', '有休', '有給', '欠勤', '代休', '振休', '公休', '特休', '祝日', '半休', '早退', '遅刻', '直行直帰', '直行', '直帰', '研修', '出張', '夏季休暇', '年末年始', '休日', '休み'];
  // 表の1行目のすぐ上にある見出しの並びを拾う。「出」は「入」と対なら出、「退」と対なら入り
  function heads(items, D) {
    const top = D.at(D.lo), H = [];
    for (const it of items) { if (it.cv > top - D.q * .2 || it.cv < top - D.q * 6 - it.h || it.cu < D.x(it.cv) + D.right) continue; const t = tidy(it.text), r = HEAD.find(([re]) => re.test(t)); if (r) H.push({ cu: it.cu, cv: it.cv, h: it.h, role: r[1], t }); }
    if (!H.length) return [];
    const base = H.filter(h => /[io?]/.test(h.role)).sort((a, b) => b.cv - a.cv)[0]; if (!base) return [];
    const line = H.filter(h => Math.abs(h.cv - base.cv) < Math.max(base.h, D.q * .5) + Math.abs(h.cu - base.cu) * .07), into = line.some(h => h.t === '入');
    return line.map(h => ({ ...h, role: h.role === '?' ? (into ? 'o' : 'i') : h.role }));
  }
  function title(items, D) {
    const L = items.filter(it => it.cv < D.at(D.lo) - D.q * .4).sort((a, b) => a.cv - b.cv), line = [];
    for (const it of L) { const g = line.find(g => Math.abs(g.v - it.cv) < it.h * .55); if (g) g.a.push(it); else line.push({ v: it.cv, a: [it] }); }
    let y = null, m = null, name = '';
    for (const g of line) {
      g.a.sort((a, b) => a.cu - b.cu); const t = tidy(g.a.map(x => x.text).join('')); let r;
      if ((r = /(20\d\d)[年.\/-](\d{1,2})月?/.exec(t)) && +r[2] >= 1 && +r[2] <= 12) { y ??= +r[1]; m ??= +r[2]; }
      else if ((r = /(?:令和|R)(\d{1,2}|元)[年.\/-](\d{1,2})月?/.exec(t)) && +r[2] >= 1 && +r[2] <= 12) { y ??= 2018 + (r[1] === '元' ? 1 : +r[1]); m ??= +r[2]; }
      else if ((r = /(\d{1,2})月(?:分|度)/.exec(t)) && +r[1] >= 1 && +r[1] <= 12) m ??= +r[1];
      const n = g.a.findIndex(x => /氏名|名前/.test(tidy(x.text)));
      if (n >= 0 && !name) {
        const own = tidy(g.a[n].text).replace(/^.*(氏名|名前)[:]?/, ''), next = own ? g.a[n] : g.a[n + 1], s = own || (next && next.cu - g.a[n].cu < g.a[n].h * 14 ? tidy(next.text) : '');
        if (s && next.conf > .8 && !/\d|年|月/.test(s)) name = s.slice(0, 20);
      }
    }
    return { y, m, name };
  }

  // ---------- 1日分の打刻を、入りと出の組にする ----------
  const gapOf = (a, b) => (b - a + 2880) % 1440;
  function order(ev) {
    let best = null;
    for (const s of ev) {
      const o = ev.map(e => ({ e, d: gapOf(s.t, e.t) })).sort((a, b) => a.d - b.d || (a.e === s ? -1 : 1)); if (o[0].e !== s) continue;
      let bad = o[0].e.role === 'i' ? 0 : .5; for (let i = 1; i < o.length; i++) if (o[i].e.role === o[i - 1].e.role) bad++;
      const cost = bad * 3000 + o.at(-1).d + (o.at(-1).d > 1080 ? 2000 : 0); if (!best || cost < best.cost) best = { cost, bad, ev: o.map(x => x.e), span: o.at(-1).d };
    }
    return best;
  }
  function pairs(ev) {
    const p = [];
    for (const e of ev) if (e.role === 'i') p.push([e, null]); else if (p.length && !p.at(-1)[1]) p.at(-1)[1] = e; else p.push([null, e]);
    return p;
  }
  // 欄の見出しが読めないときのために、欄の役目をいくつか仮定して、いちばん無理のないものを選ぶ
  // ほかの2つの欄から計算できる欄は打刻ではない。「退勤−出勤−休憩」と合うなら実働、ほとんど同じ短い時間が並ぶなら休憩
  function derived(C, base, known, rows) {
    const guess = base.slice(), all = [...rows.values()], n = C.cols.length; let extra = false;
    const a = Math.max(0, known.indexOf('i')), b = known.includes('o') ? known.lastIndexOf('o') : a + 1;
    for (let c = 0; c < n; c++) {
      if (c === a || c === b || /[io]/.test(known[c] || '')) continue;
      const v = all.filter(x => x[c]?.t != null).map(x => ({ v: x[c].t, a: x[a]?.t, b: x[b]?.t })), full = v.filter(x => x.a != null && x.b != null);
      const fits = [0, 45, 60, 75, 90].map(k => full.filter(x => Math.abs(gapOf(x.a, x.b) - k - x.v) <= 1).length), most = Math.max(0, ...fits), sum = fits.reduce((p, q) => p + q, 0);
      if (v.length > 2 && v.filter(x => x.v > 0 && x.v <= 120).length > v.length * .8) { guess[c] = 'b'; extra = true; }
      else if (most >= 3 && sum >= full.length * .25) { guess[c] = 'x'; extra = true; }
      // 「休憩」の時間の欄より右にあって、見出しが読めず、長さらしい値（3〜14時間）が並ぶ欄も打刻ではない
      else if (!known[c] && known.slice(0, c).includes('b') && v.length > 2 && med(v.map(x => x.v)) >= 180 && med(v.map(x => x.v)) <= 840) { guess[c] = 'x'; extra = true; }
    }
    return { guess, extra };
  }
  function roles(C, known, rows) {
    const n = C.cols.length, gap = Math.min(...C.cols.slice(1).map((c, i) => c.x - C.cols[i].x), 1e9); let k = 0; const idx = C.cols.map((c, i) => i ? (k += Math.max(1, Math.round((c.x - C.cols[i - 1].x) / Math.max(gap, C.tw * .8)))) : 0);
    const base = idx.map(i => i % 2 ? 'o' : 'i'), tryout = [], { guess, extra } = derived(C, base, known, rows);
    if (known.some(Boolean)) tryout.push([known.map((r, i) => r || guess[i]), 1.5]);
    if (extra) tryout.push([guess, 1]);
    tryout.push([base, .6]); if (n === 4) tryout.push([['i', 'o', 'o', 'i'], .3]); if (n === 2) tryout.push([['i', 'o'], .5]);
    let best = null;
    for (const [role, bonus] of tryout) {
      let good = 0, all = 0;
      for (const [, cells] of rows) { const ev = cells.map((e, c) => e && /[io]/.test(role[c]) ? { t: e.t, role: role[c] } : null).filter(Boolean); if (!ev.length) continue; all++; const o = order(ev); if (!o.bad && o.span <= 1080) good += ev.length % 2 ? .4 : 1; }
      const v = good / Math.max(1, all) + bonus * .12; if (!best || v > best.v) best = { v, role };
    }
    return best;
  }

  // ---------- ほかの日や前後の打刻と見くらべて、読み違いらしい時刻を保留にする ----------
  // 1文字だけ違う時刻（先頭の数字が抜けた・余分についた場合も含む）
  function nearby(t) {
    const h = String(Math.floor(t / 60)), m = String(t % 60).padStart(2, '0'), out = new Set(), add = (h, m) => { if (h !== '' && +h < 24 && +m < 60 && !/^0\d/.test(h)) out.add(+h * 60 + +m); };
    for (let d = 0; d < 10; d++) { for (let i = 0; i < h.length; i++) add(h.slice(0, i) + d + h.slice(i + 1), m); add(h, d + m[1]); add(h, m[0] + d); if (h.length < 2 && d) add(d + h, m); }
    if (h.length > 1) add(h.slice(1), m); out.delete(t); return [...out];
  }
  function doubt(C, cells, role) {
    const wait = (it, alt, why) => { if (!it.hold) it.why = why; it.alt = [...new Set([...alt, ...it.alt])].slice(0, 4); it.sure = Math.min(it.sure, .5); it.hold = it.forced = true; }, punch = i => /[io]/.test(role[i]);
    // 時刻の順番が合わない日は、先頭の「1」を足すと合う欄を疑う（2:55 → 12:55）
    const c0 = role.indexOf('i'), start = med([...cells.values()].map(a => a[c0]?.t).filter(t => t != null));
    for (const a of cells.values()) {
      const ev = a.map((it, i) => it && it.t != null && punch(i) ? { it, i, t: it.t, role: role[i] } : null).filter(Boolean), good = e => { const o = order(e); return !o.bad && o.span <= 1080; };
      if (ev.length < 2 || good(ev)) continue;
      const low = ev.filter(e => e.t < 600 && !(e.i === c0 && Math.abs(e.t - start) < 120)); let best = null;
      for (let k = 1; k < 1 << low.length; k++) { const pick = low.filter((_, j) => k >> j & 1); if ((!best || pick.length < best.length) && good(ev.map(e => pick.includes(e) ? { ...e, t: e.t + 600 } : e))) best = pick; }
      for (const e of best || []) wait(e.it, [e.t + 600, e.t], 'order');
    }
    C.cols.forEach((_, i) => {
      const list = [...cells.values()].map(a => a[i]).filter(it => it && it.t != null), v = list.filter(it => !it.hold).map(it => it.t); if (v.length < 5) return;
      const mid = med(v), dev = med(v.map(t => Math.abs(t - mid)));
      if (role[i] === 'b') { const same = v.filter(t => t === mid).length; if (same >= v.length * .7) for (const it of list) if (!it.hold && it.t !== mid && nearby(it.t).includes(mid) && v.filter(t => t === it.t).length < 2) wait(it, [it.t, mid], 'far'); return; }
      if (!punch(i)) return;
      const far = Math.max(45, dev * 6), near = Math.max(20, dev * 2.5), long = v.filter(t => t >= 1440).length;
      for (const it of list) {
        if (it.hold) continue;
        const off = t => Math.abs(t - mid), alt = nearby(it.t).sort((a, b) => off(a) - off(b));
        // 「28:34」のような24時を過ぎた書き方が、この1つだけ
        if (it.t >= 1440 && long < 3) { wait(it, [it.t, ...alt.slice(0, 2)], 'far'); continue; }
        // ふだんから大きく外れ、1文字違えばふだんどおりで、似た時刻がほかの日にない
        if (off(it.t) >= far && alt.length && off(alt[0]) <= near && v.filter(t => Math.abs(t - it.t) <= 45).length < 3) wait(it, [it.t, ...alt.filter(t => off(t) <= near).slice(0, 2)], 'far');
      }
    });
    // 実働の欄があれば検算する。「退勤−出勤−休憩」とぴったり合えば採用し、出勤か退勤が1文字違えば合う日は保留にする
    const I = role.indexOf('i'), O = role.lastIndexOf('o'), B = role.indexOf('b'), X = role.indexOf('x');
    if (I < 0 || O < 0 || X < 0 || role.filter(r => /[io]/.test(r)).length !== 2) return;
    const full = [...cells.values()].filter(a => [I, O, X].every(i => a[i]?.t != null)), count = new Map(), left = a => gapOf(a[I].t, a[O].t) - a[X].t;
    for (const a of full) count.set(left(a), (count.get(left(a)) || 0) + 1);
    const usual = [...count].filter(([k, n]) => n > 2 && k >= 0 && k <= 180).map(x => x[0]), fit = (a, i, o) => { const k = gapOf(i, o) - a[X].t; return usual.includes(k) || (B >= 0 && a[B]?.t != null && a[B].t === k); };
    const right = full.filter(a => fit(a, a[I].t, a[O].t)); if (right.length < 5 || right.length < full.length * .5) return;
    for (const a of full) {
      const i = a[I], o = a[O];
      if (fit(a, i.t, o.t)) { for (const it of [i, o]) { it.hold = it.forced = false; delete it.why; it.sure = Math.max(it.sure, .99); it.proved = true; } continue; }
      const near = (it, f) => [...new Set([...it.alt, ...nearby(it.t)])].filter(t => t !== it.t && f(t)), pi = near(i, t => fit(a, t, o.t)), po = near(o, t => fit(a, i.t, t));
      if (a[X].sure < .9 || !a[X].agree) continue;
      if (pi.length) wait(i, i.hold && !i.forced ? [pi[0], i.t] : [i.t, pi[0]], 'sum'); if (po.length) wait(o, o.hold && !o.forced ? [po[0], o.t] : [o.t, po[0]], 'sum');
    }
  }

  // ---------- 1枚の写真を読む ----------
  const show = t => Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
  async function scan(img, net, say = () => {}, opt = {}) {
    const KEEP = opt.keep ?? .98, pyr = pyramid(img), room = th => { const c = Math.abs(Math.cos(th)), s = Math.abs(Math.sin(th)), w = img.w * c + img.h * s, h = img.w * s + img.h * c; return { x: -w / 2, y: -h / 2, w, h }; };
    say('find', .03);
    const first = await detect(pyr, frame(img, 0), room(0), 960, net);
    if (first.length < 8) return { error: 'empty' };
    // 横向きやさかさまの写真は、文字がいちばん読める向きに起こす
    const lying = first.filter(b => b.h > b.w * 1.4).length > first.filter(b => b.w > b.h * 1.4).length, near = a => a - Math.PI * Math.round(a / Math.PI);
    let pick = null;
    for (const q of lying ? [Math.PI / 2, -Math.PI / 2] : [0, Math.PI]) {
      const f = frame(img, q), c = Math.cos(q), s = Math.sin(q), long = first.filter(b => b.long > 2).sort((a, b) => b.n - a.n).slice(0, 14).map(b => { const x = b.x + b.w / 2, y = b.y + b.h / 2, w = lying ? b.h : b.w, h = lying ? b.w : b.h; return { x: x * c + y * s - w / 2, y: -x * s + y * c - h / 2, w, h }; });
      const v = (await read(pyr, f, long, net)).reduce((s, x) => s + x.conf * (x.text.length > 1 ? 1 : .5), 0) / Math.max(1, long.length); if (!pick || v > pick.v) pick = { v, q }; if (v > .86) break;
    }
    const skew = med(first.filter(b => b.long > 2.2).map(b => near(b.th - pick.q))), f = frame(img, pick.q + skew), c = f.c, s = f.s;
    const at = first.map(b => { const x = b.x + b.w / 2, y = b.y + b.h / 2; return [x * c + y * s, -x * s + y * c]; }), xs = at.map(p => p[0]).sort((a, b) => a - b), ys = at.map(p => p[1]).sort((a, b) => a - b), R = room(f.th), m = R.w * .06;
    const area = { x: Math.max(R.x, xs[0] - m), y: Math.max(R.y, ys[0] - m) }; area.w = Math.min(R.x + R.w, xs.at(-1) + m) - area.x; area.h = Math.min(R.y + R.h, ys.at(-1) + m) - area.y;
    say('read', .15);
    let items = await read(pyr, f, await detect(pyr, f, area, opt.side ?? 1600, net), net); const cut = [];
    items = items.filter(it => { const p = split(it); if (p) cut.push(...p); return !p; }); items.push(...await read(pyr, f, cut, net));
    const D = dayColumn(items, area.h);
    if (!D) return { error: 'nodays', items: items.length };
    const glued = items.filter(it => it.x < D.x(it.cv) + D.right * .4 && it.x + it.w > D.x(it.cv) + D.right + D.h * 1.6 && it.cv > D.at(D.lo) - D.q * 3 && it.cv < D.at(D.hi) + D.q * 3 && /\d{3,}/.test(it.text.replace(/\D/g, '')));
    if (glued.length) { items = items.filter(it => !glued.includes(it)); items.push(...await read(pyr, f, glued.map(it => { const x = D.x(it.cv) + D.right + D.h * .12; return { x, y: it.y, w: it.x + it.w - x, h: it.h, th: it.th, long: 3 }; }), net)); }
    const loose = t => [...tidy(t)].map(ch => { const g = ALIKE.findIndex(a => a.includes(ch)); return g < 0 ? ch : '0123456789:'[g]; }).join('');
    const inside = it => it.cu > D.x(it.cv) + Math.max(D.right, D.h * .5) + D.h * .3 && it.cv > D.at(D.lo) - D.q * (D.lo > 1 && D.lo !== 16 && D.lo !== 21 ? 3.4 : 1.2) && it.cv < D.at(D.hi) + D.q * 3.4;
    const times = items.filter(it => inside(it) && /^\D?\d{1,2}:\d{2}\D?$/.test(loose(it.text)) && (it.c = clocks(it))[0]?.p > .3);
    if (times.length < 2) return { error: 'notimes', days: D.n };
    say('sort', .55);
    const L = level(times, D, items), C = columns(times, D, L, heads(items, D));
    C.cols = C.cols.filter(c => c.head || c.t.length > 1 || times.length < 8 || c.t[0].c[0].p > .8);
    const [lo, hi] = reach(times, D, L, items);
    const cells = new Map(), put = (r, c, it) => { if (!cells.has(r)) cells.set(r, C.cols.map(() => null)); const a = cells.get(r), o = a[c]; if (!o || it.c[0].p > o.c[0].p) a[c] = it; };
    C.cols.forEach((col, i) => { for (const it of col.t) { const r = Math.round(L.row(it.cu, it.cv)); if (r >= lo && r <= hi) { it.t = it.c[0].t; put(r, i, it); } } });
    const known = C.cols.map(c => c.role || null), plainR = roles(C, known, cells), pm = t => t != null && t < 720 ? t + 720 : t;
    // 午後6時を 6:03 と印字する12時間表示の機械。朝の出勤に対して、そのままでは15時間を超える列だけを直してみて、つじつまが合うほうを採る
    const calc = derived(C, C.cols.map(() => 'i'), known, cells).guess, noon = C.cols.map((_, i) => { if (!i || /[bx]/.test((known[i] || '') + calc[i])) return false; const both = [...cells.values()].map(a => [a[0]?.t, a[i]?.t]).filter(([a, b]) => a != null && b != null && a >= 240 && a < 720), late = both.filter(([a, b]) => b < 720 && gapOf(a, b) > 900 && gapOf(a, b + 720) < 900); return late.length > 2 && late.length >= both.length * .6; });
    const pmR = noon.some(Boolean) ? roles(C, known, new Map([...cells].map(([r, a]) => [r, a.map((it, i) => it && { t: noon[i] ? pm(it.t) : it.t })]))) : null, use12 = pmR && pmR.v > plainR.v + .04, role = (use12 ? pmR : plainR).role; if (!use12) noon.fill(false);
    const wide = C.cols.map((c, i) => Math.min(i ? c.x - C.cols[i - 1].x : 1e9, i < C.cols.length - 1 ? C.cols[i + 1].x - c.x : 1e9, C.tw * 1.7));
    // 読めなかった欄も1つずつ確かめる。数字らしいものがある欄は必ず読み直し、決まらなければ保留にする
    const frameOf = (r, i) => { const x = C.x(C.cols[i], L.y(r, C.cols[i].x)), w = Math.max(wide[i], C.tw * 1.02), h = Math.min(D.q * .94, C.tw * .95), y = L.y(r, x); return { x: x - w / 2, y: y - h / 2, w, h, cu: x, cv: y }; };
    const kana = /[\u3041-\u30ff\u4e00-\u9fff]/, text = items.filter(it => inside(it) && kana.test(it.text) && loose(it.text).replace(/\D/g, '').length < 2 && it.conf > .45), used = new Set([...cells.values()].flat());
    const stray = items.filter(it => inside(it) && !used.has(it) && !text.includes(it) && /\d/.test(loose(it.text))), near2 = (b, c) => Math.min(b.x + b.w, c.x + c.w) - Math.max(b.x, c.x);
    const depth = med(times.slice(0, 60).map(it => { const g = gray(pyr, f, it, 48, 16); return pct(g, .85) - pct(g, .04); })), look = [];
    for (let r = lo; r <= hi; r++) for (let i = 0; i < C.cols.length; i++) {
      if (cells.get(r)?.[i]) continue;
      const b = frameOf(r, i), core = { x: b.cu - C.tw * .36, w: C.tw * .72 };
      const s = stray.find(t => Math.abs(L.row(t.cu, t.cv) - r) < .5 && near2(t, core) > core.w * .5);
      if (s) { const x0 = Math.max(s.x, b.x - s.h * .1), x1 = Math.min(s.x + s.w, b.x + b.w + s.h * .1); look.push({ x: x0, y: s.y, w: x1 - x0, h: s.h, r, i, cx: b.cu, seen: true }); continue; }
      if (text.some(t => Math.abs(t.cv - b.cv) < D.q * .5 && near2(t, b) > 0)) continue;
      if (hasInk(gray(pyr, f, b, 64, 28), 64, 28, depth)) look.push({ ...b, r, i, cx: b.cu });
    }
    // 枠の中心にいちばん近い時刻だけを切り出して、もう一度読む
    const aim = it => {
      const t = it.chars.map(c => loose(c.c || '#')[0] || '#').join(''), re = /\d{1,2}[:1]\d{2}/g; let m, best = null;
      while ((m = re.exec(t))) { const a = it.chars[m.index], z = it.chars[m.index + m[0].length - 1], d = Math.abs((a.u + z.u) / 2 - it.cx); if (!best || d < best.d) best = { d, a: a.u, z: z.u, n: m[0].length }; }
      if (!best || best.d > C.tw * .5) return null;
      const cw = (best.z - best.a) / (best.n - 1); return { ...it, x: best.a - cw * .75, w: best.z - best.a + cw * 1.5 };
    };
    let again = await read(pyr, f, look, net); const finer = again.map(aim), ok2 = finer.map((b, i) => b && b.w < again[i].w * .9 ? i : -1).filter(i => i >= 0), re = await read(pyr, f, ok2.map(i => finer[i]), net); ok2.forEach((i, n) => again[i] = re[n]);
    for (const it of again) { it.c = clocks(it); it.t = it.c[0]?.t; it.found = true; if (!it.c.length) it.c = [{ t: null, p: 0 }]; put(it.r, it.i, it); }
    say('check', .75);
    // もう1つの読み取り器でも読み、食い違うものは保留にする
    const list = [...cells].flatMap(([r, a]) => a.map((it, i) => it && { it, r, i }).filter(Boolean)), own = net.own ? await readOwn(pyr, f, list.map(x => x.it), net) : null;
    const other = list.map(({ it }) => ({ x: it.x - it.h * .06, y: it.y + it.h * .08, w: it.w + it.h * .12, h: it.h * .84 })), second = await read(pyr, f, other, net), ownT = own && await readOwn(pyr, f, other, net);
    // 「7:02」と読めた欄は、左に「1」や「2」が隠れていないかを広げて確かめる
    const short = list.map((x, n) => x.it.t != null && x.it.t < 600 ? n : -1).filter(n => n >= 0), leftBox = short.map(n => { const { it } = list[n], g = it.h * .62; return { x: it.x - g, y: it.y, w: it.w + g, h: it.h }; }), left = await read(pyr, f, leftBox, net), hidden = new Map();
    short.forEach((n, k) => { const { it } = list[n], b = left[k], c = clocks(b)[0], cs = b.chars.filter(c => /\d/.test(loose(c.c))); if (c && c.t >= 600 && c.t % 600 === it.t % 600 && c.p > .15) hidden.set(n, c.t); else if (cs.length && cs[0].u < it.x - it.h * .12 && /[12]/.test(loose(cs[0].c))) hidden.set(n, it.t + 600 * +loose(cs[0].c)); });
    const mid = C.cols.map((c, i) => { const v = list.filter(x => x.i === i && x.it.t != null).map(x => x.it.t); return v.length > 4 ? med(v) : null; });
    list.forEach(({ it }, n) => {
      const lists = [it.c.filter(x => x.t != null), clocks(second[n])]; if (own) lists.push(clocks(own[n]), clocks(ownT[n]));
      const v = fuse(lists); it.lists = lists; Object.assign(it, { sure: v.sure, alt: v.alt ?? [], agree: v.agree }); if (v.t != null) it.t = v.t; it.hold = !(v.sure >= KEEP && v.agree) || v.t == null;
      const h = hidden.get(n), m = mid[list[n].i], up = [600, 1200].map(a => it.t + a).find(t => m != null && Math.abs(it.t - m) > 270 && Math.abs(t - m) < 170);  // 欄のふだんの時刻より10時間早ければ、先頭の1が欠けた疑い
      if (h != null && h !== it.t || up) { const t = h ?? up; it.alt = [...new Set([t, it.t, ...it.alt])].slice(0, 4); it.sure = Math.min(it.sure, .5); it.hold = it.forced = true; if (h != null && up === h) it.t = h; }
    });
    // 罫線や汚れを拾っただけの欄は捨てる（どの読み取り器にも時刻に見えないもの）
    for (const { it, r, i } of list) if (it.found && !it.seen && it.hold && it.lists.every(l => !(l[0]?.p > .3)) && (own ? guesses(own[list.findIndex(x => x.it === it)])[0]?.[0] === '' || !scrawl(gray(pyr, f, it, 64, 28), 64, 28, depth) : !scrawl(gray(pyr, f, it, 64, 28), 64, 28, depth))) cells.get(r)[i] = null;
    for (const a of cells.values()) a.forEach((it, i) => { if (it && noon[i]) { it.t = pm(it.t); it.alt = [...new Set(it.alt.map(pm))]; } });
    doubt(C, cells, role);
    // 日付の番号に直す（前の月から続く表では 31 の次が 1 になる）
    const day = r => D.M > 0 && r > D.M ? r - D.M : D.M < 0 && r < 1 ? r - D.M : r, out = [], box = it => ({ x: it.x - it.h * .25, y: it.y - it.h * .2, w: it.w + it.h * .5, h: it.h * 1.4 });
    const words = text.filter(t => !/^[日月火水木金土()]+$/.test(tidy(t.text)));
    // 夜勤の退勤が、翌日の行に印字される機械かどうか
    const ev = r => (cells.get(r) || []).map((it, i) => it && /[io]/.test(role[i]) ? { it, t: it.t ?? (role[i] === 'i' ? 540 : 1080), role: role[i] } : null).filter(Boolean);
    let same = 0, next = 0; for (let r = lo; r <= hi; r++) { const a = ev(r), b = ev(r + 1), i = a.find(e => e.role === 'i'), o = a.find(e => e.role === 'o'), n = b.find(e => e.role === 'o'); if (i && o && a.length === 2 && o.t < i.t) { next += !(n && n.t < i.t); same += 0; } if (a.length === 1 && a[0].role === 'i' && a[0].t > 960 && n && n.t < 720) same++; if (a.length === 1 && a[0].role === 'o' && a[0].t < 720) { const p = ev(r - 1).find(e => e.role === 'i'); if (p && p.t > 960) same++; } }
    const later = same > 0 && same > next;
    for (let r = lo; r <= hi; r++) {
      const e = ev(r), d = day(r), brk = (cells.get(r) || []).find((it, i) => it && role[i] === 'b'), note = words.filter(t => Math.round(L.row(t.cu, t.cv)) === r).map(t => { const s = tidy(t.text); return WORDS.find(w => s.includes(w)) || (t.conf > .9 && s.length <= 10 ? s : ''); }).filter(Boolean)[0] || '';
      if ((!e.length && !note) || d < 1 || d > 31) continue;
      let o = e.length ? order(e) : null; if (later && e.length > 1 && e.some(x => x.role === 'o' && x.t < 720) && e.some(x => x.role === 'i' && x.t > 960)) o = { ev: [...e].sort((a, b) => a.t - b.t), bad: 0 };
      const P = o ? pairs(o.ev) : [], q = x => x && x.it.t != null ? show(x.it.t) : null;
      out.push({ d, p: P.map(([a, b]) => [q(a), q(b)]), brk: brk && !brk.hold ? brk.t : null, ...(brk && { rest: { hold: brk.hold, alt: brk.alt.filter(t => t <= 300), box: box(brk), ...(brk.why && { why: brk.why }) } }), note, odd: !!o?.bad,
        cells: P.flat().filter(Boolean).map(x => ({ t: q(x), role: x.role, hold: x.it.hold, sure: x.it.sure, ...(x.it.why && { why: x.it.why }), ...(opt.debug && { agree: x.it.agree, forced: x.it.forced }), alt: x.it.alt.map(show), box: box(x.it) })) });
    }
    const top = day(lo), end = day(hi), first1 = D.M ? top > 28 ? null : top : top === 1 && end >= 28 ? 1 : null;
    say('done', 1);
    return { ...title(items, D), first: first1, days: out, f, role, area, rows: [lo, hi], q: D.q, ...(opt.debug && { dbg: { items, L, C, D, day, cells, frameOf } }), cellBox: (d, i) => { for (let r = lo; r <= hi; r++) if (day(r) === d) return frameOf(r, i); } };
  }
  // 欄の中に罫線以外のインクがあるか
  function marks(g, W, H, depth) {
    const hi = pct(g, .82), th = Math.max(.05, depth * .3), on = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) on[i] = hi - g[i] > th ? 1 : 0;
    for (let y = 0; y < H; y++) { let n = 0; for (let x = 0; x < W; x++) n += on[y * W + x]; if (n > W * .62) for (let k = Math.max(0, y - 1); k <= Math.min(H - 1, y + 1); k++) on.fill(0, k * W, k * W + W); }
    for (let x = 0; x < W; x++) { let n = 0; for (let y = 0; y < H; y++) n += on[y * W + x]; if (n > H * .8) for (let y = 0; y < H; y++) for (let k = Math.max(0, x - 1); k <= Math.min(W - 1, x + 1); k++) on[y * W + k] = 0; }
    const st = []; let n = 0, x0 = W, x1 = 0, y0 = H, y1 = 0;
    for (let s = 0; s < W * H; s++) {
      if (on[s] !== 1) continue;
      let c = 0, a = W, b = 0, p = H, q = 0, sx = 0; st.push(s); on[s] = 2;
      while (st.length) { const k = st.pop(), x = k % W, y = (k / W) | 0; c++; sx += x; a = Math.min(a, x); b = Math.max(b, x); p = Math.min(p, y); q = Math.max(q, y); for (const d of [-1, 1, -W, W, -W - 1, -W + 1, W - 1, W + 1]) { const m = k + d; if (m >= 0 && m < W * H && Math.abs(m % W - x) <= 1 && on[m] === 1) { on[m] = 2; st.push(m); } } }
      const mx = sx / c / W; if (c < 4 || mx < .13 || mx > .87 || (a < 2 && b < W * .22) || (b > W - 3 && a > W * .78) || q < H * .16 || p > H * .84) continue;
      n += c; x0 = Math.min(x0, a); x1 = Math.max(x1, b); y0 = Math.min(y0, p); y1 = Math.max(y1, q);
    }
    return { n: n / (W * H), w: Math.max(0, x1 - x0) / W, h: Math.max(0, y1 - y0) / H };
  }
  const hasInk = (g, W, H, d) => { const m = marks(g, W, H, d); return m.n > .012 && m.h > .15; };
  const scrawl = (g, W, H, d) => { const m = marks(g, W, H, d); return m.n > .035 && m.w > .25 && m.h > .28; };

  return { pyramid, frame, turn, grab, detect, read, readOwn, guesses, clocks, fuse, split, dayColumn, reach, level, columns, scan, show, med, tidy };
})();
globalThis.Reader = Reader;
