// 計算と、読み取り結果の整理。画面には触らない。
// 表1つ = {id,name,y,m,closing,rules,days:{日:{in,out,mid,brk,note,chk,ed}},ask}
//   closing 締め日(31=月末)  mid 途中の外出→戻り  brk 休憩(分, null=自動)  chk 要確認の理由  ed 手で直した項目
//   lead 退勤から始まる行の、その退勤と残り。前の日の夜勤の続きなら link でつなぐ
//   hold 読み取りに自信がなく、入力を待っている項目 {in|out|brk: {alt:候補, img:切り抜き}}。残っている日は計算に入れない
const L = (() => {
  // bk 休憩の打刻がない日: six=6時間を超えたら bm 分 / law=法律の最低時間 / fixed=毎日 bm 分 / none=引かない
  // unit 端数(分)  start 始業時刻(''=打刻どおり)  std 残業の基準(分)
  const RULES = { bk: 'six', bm: 60, unit: 1, start: '', std: 480 };
  const WEEK = '日月火水木金土';
  const pad = n => String(n).padStart(2, '0');
  const squeeze = s => String(s ?? '').normalize('NFKC').replace(/\s/g, '');

  // "0855" "８：５５" "8時55分" → "8:55"。空は ""、読めなければ null
  function time(s) {
    s = squeeze(s).replace('時', ':').replace(/分$/, '').replace('.', ':').replace(/:$/, ':00');
    if (!s) return '';
    const m = /^(\d{1,2}):(\d{1,2})$/.exec(s) || /^(\d{1,2})(\d{2})$/.exec(s) || /^(\d{1,2})$/.exec(s);
    if (!m) return null;
    const h = +m[1], n = +(m[2] || 0);
    return h < 48 && n < 60 ? h + ':' + pad(n) : null;
  }
  const mins = t => { if (!t) return null; const [h, m] = t.split(':'); return h * 60 + +m; };
  // 休憩の入力。"60" "1:00" "100" "1" はどれも60分
  function span(s) {
    s = squeeze(s).replace(/分$/, '');
    if (!s) return '';
    if (/^\d{1,2}$/.test(s)) return +s > 0 && +s < 4 ? s * 60 : +s;
    const t = time(s);
    return t ? mins(t) : null;
  }
  const hm = n => Math.floor(n / 60) + ':' + pad(n % 60);
  const dec = n => (n / 60).toFixed(2);

  // その月分に入る日を順に返す。closing=20 なら前月21日〜当月20日
  function period(y, m, closing) {
    const end = closing > 28;
    const a = end ? Date.UTC(y, m - 1, 1) : Date.UTC(y, m - 2, closing + 1);
    const b = end ? Date.UTC(y, m, 0) : Date.UTC(y, m - 1, closing);
    const out = [];
    for (let t = a; t <= b; t += 864e5) {
      const D = new Date(t), d = D.getUTCDate(), mo = D.getUTCMonth() + 1;
      out.push({ d, mo, w: D.getUTCDay(), date: `${D.getUTCFullYear()}-${pad(mo)}-${pad(d)}` });
    }
    return out;
  }

  // 入り(i)と出(o)の並び → 最初の出勤、最後の退勤、あいだの外出→戻り
  function shape(ev) {
    const e = [...ev], r = { in: null, out: null, mid: [], gap: false };
    if (e[0]?.k === 'i') r.in = e.shift();
    if (e.at(-1)?.k === 'o') r.out = e.pop();
    for (let i = 0; i < e.length; i++) if (e[i].k === 'o' && e[i + 1]?.k === 'i') r.mid.push([e[i], e[++i]]); else r.gap = true;
    return r;
  }
  const events = pairs => pairs.flatMap(([a, b]) => [a && { k: 'i', t: a }, b && { k: 'o', t: b }].filter(Boolean));
  function reduce(pairs) { const s = shape(events(pairs)); return { in: s.in?.t ?? '', out: s.out?.t ?? '', mid: s.mid.map(m => m.map(e => e.t)), gap: s.gap }; }

  function ruleBreak(stay, r) {
    if (r.bk === 'none') return 0;
    if (r.bk === 'fixed') return r.bm;
    if (r.bk === 'law') return stay <= 360 ? 0 : stay - 45 <= 480 ? 45 : 60;
    return stay > 360 ? r.bm : 0;
  }
  const after = (t, base) => { while (t < base) t += 1440; return t; };  // 日付をまたいだ時刻
  const NIGHT = [[0, 300], [1320, 1740], [2760, 3180]];  // 22時〜翌5時

  function calc(day, r) {
    const zero = { state: 'off', work: 0, brk: 0, how: '', ot: 0, night: 0 };
    const i = mins(day?.in), o = mins(day?.out);
    if (day?.hold) return { ...zero, state: 'hold' };
    if (i == null && o == null) return zero;
    if (i == null || o == null) return { ...zero, state: 'miss' };
    const u = r.unit || 1, up = t => Math.ceil(t / u) * u, down = t => Math.floor(t / u) * u;
    const end = after(o, i), start = mins(r.start);
    const cut = [start != null && i < start && start < end ? start : i];
    for (const [a, b] of day.mid || []) {
      const x = after(mins(a), i), y = after(mins(b), x);
      if (y <= end) cut.push(x, y);
    }
    cut.push(end);
    const seg = [];
    for (let k = 0; k < cut.length; k += 2) if (down(cut[k + 1]) > up(cut[k])) seg.push([up(cut[k]), down(cut[k + 1])]);
    const stay = Math.max(0, down(end) - up(cut[0]));
    let brk, how;
    if (day.brk != null) [brk, how] = [day.brk, 'hand'];
    else if (cut.length > 2) [brk, how] = [stay - seg.reduce((s, [a, b]) => s + b - a, 0), 'punch'];
    else [brk, how] = [ruleBreak(stay, r), 'rule'];
    const work = Math.max(0, stay - brk);
    let night = 0;
    for (const [a, b] of seg) for (const [p, q] of NIGHT) night += Math.max(0, Math.min(b, q) - Math.max(a, p));
    return { state: 'ok', work, brk, how, ot: Math.max(0, work - r.std), night: Math.min(night, work) };
  }

  function total(c) {
    const t = { days: 0, work: 0, brk: 0, ot: 0, night: 0, miss: 0, hold: 0, held: 0, lost: [] }, seen = new Set();
    for (const { d } of period(c.y, c.m, c.closing)) {
      seen.add(d);
      const r = calc(c.days[d], c.rules);
      if (r.state === 'miss') t.miss++;
      if (r.state === 'hold') { t.hold++; t.held += Object.keys(c.days[d].hold).length; }
      if (r.state === 'ok') { t.days++; for (const k of ['work', 'brk', 'ot', 'night']) t[k] += r[k]; }
    }
    for (const d in c.days) if (!seen.has(+d) && (c.days[d].in || c.days[d].out || c.days[d].hold)) t.lost.push(+d);
    return t;
  }

  // ふだんの時刻がそろっている人だけ、大きく外れた打刻を挙げる（8と3の読み違いなど）
  function odd(c) {
    const out = {}, days = Object.entries(c.days).filter(([, x]) => x.in && x.out);
    for (const [f, early, late] of [['in', 120, 300], ['out', 150, 300]]) {
      const v = days.map(([d, x]) => [d, mins(x[f])]), s = v.map(x => x[1]).sort((a, b) => a - b), usual = s[s.length >> 1];
      if (s.length < 5 || s.filter(t => Math.abs(t - usual) <= 60).length < s.length * .7) continue;
      for (const [d, t] of v) {
        const g = t - usual;
        if (g <= -early || g >= late) (out[d] ??= {})[f] = `いつもより${Math.round(Math.abs(g) / 60)}時間ほど${g < 0 ? '早い' : '遅い'}時刻です`;
      }
    }
    return out;
  }

  // ---- 端末内の読み取り結果（Reader.scan）を受け取る ----
  const int = (v, a, b) => { const n = Number(v); return v != null && v !== '' && Number.isInteger(n) && n >= a && n <= b ? n : null; };
  const str = (v, n) => typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '';
  // 昼の打刻の候補から、休憩が何分になりうるかを、ありそうな順に
  function rests(mid) {
    const out = [], best = mid.map(([a, b]) => [a.c?.alt?.[0] ?? a.t, b.c?.alt?.[0] ?? b.t]);
    mid.forEach(([a, b], k) => {
      const A = a.c?.hold ? a.c.alt : [a.t], B = b.c?.hold ? b.c.alt : [b.t];
      A.slice(0, 3).forEach((x, i) => B.slice(0, 3).forEach((y, j) => { const n = best.reduce((s, m, q) => { const [p, r] = q === k ? [x, y] : m; return p && r ? s + (mins(r) - mins(p) + 1440) % 1440 : NaN; }, 0); if (n > 0 && n <= 300) out.push([i + j, n]); }));
    });
    return [...new Set(out.sort((a, b) => a[0] - b[0]).map(x => x[1]))].slice(0, 4);
  }
  const waiting = e => ({ alt: e.c.alt ?? [], ...(e.c.img && { img: e.c.img }), ...(e.c.why && { why: e.c.why }) });
  // 見くらべるための切り抜きを、欄ごとに集める
  function pics(s) {
    const p = {}, add = (f, list) => { const v = list.map(e => e?.c?.pic).filter(Boolean); if (v.length) p[f] = v; };
    add('in', [s.in]); add('out', [s.out]); add('brk', s.mid.flat()); return Object.keys(p).length ? { pic: p } : {};
  }
  function build(s) {
    const x = { in: '', out: '', mid: [], chk: {} }, hold = {};
    for (const f of ['in', 'out']) if (s[f]) { if (s[f].c?.hold) hold[f] = waiting(s[f]); else x[f] = s[f].t; }
    if (s.mid.some(m => m.some(e => e.c?.hold))) { const img = s.mid.flat().map(e => e.c?.img).filter(Boolean); const why = s.mid.flat().map(e => e.c?.hold && e.c.why).find(Boolean); hold.brk = { alt: rests(s.mid), ...(img.length && { img }), ...(why && { why }) }; }
    else x.mid = s.mid.map(m => m.map(e => e.t));
    if (s.in && !s.out) x.chk.out = '退勤の打刻がありません'; else if (!s.in && s.out) x.chk.in = '出勤の打刻がありません';
    if (s.gap) x.chk.brk = '休憩の打刻が片方だけです';
    if (x.in && x.out) {
      let t = mins(x.in); const end = after(mins(x.out), t);
      for (const v of x.mid.flat()) t = after(mins(v), t);
      if (t > end) x.chk.brk = '休憩の打刻の順番が合いません';
    }
    return { ...x, ...(Object.keys(hold).length && { hold }), ...pics(s) };
  }
  function row(o) {
    const ev = o.cells ? o.cells.map(c => ({ k: c.role, t: c.t, c })) : events(o.p ?? []), note = str(o.note, 40);
    let s = shape(ev), lead;
    if (ev[0]?.k === 'o') {
      const rest = shape(ev.slice(1)), e = ev[0];
      lead = { t: e.t, ...(e.c?.hold && { hold: waiting(e) }), ...(e.c?.pic && { pic: e.c.pic }), rest: build(rest) };
      if (rest.in && !rest.out) s = rest;  // 前の月から続く夜勤の退勤など。この日の出勤はあとにある
    }
    if (!ev.length && !note) return null;
    const x = build(s);
    if (o.rest && !x.mid.length) {  // 休憩の時間が書いてある欄
      if (o.rest.hold && !x.hold?.brk) x.hold = { ...x.hold, brk: { alt: (o.rest.alt ?? []).slice(0, 4), ...(o.rest.img && { img: [o.rest.img] }), ...(o.rest.why && { why: o.rest.why }) } };
      if (o.rest.pic) x.pic = { ...x.pic, brk: [o.rest.pic] };
    }
    return { ...x, brk: int(o.brk, 0, 600), note, ...(lead && { lead }) };
  }
  function fromScan(r, photo) {
    const days = {};
    for (const o of r.days) { const x = row(o); if (x) days[o.d] = x; }
    return { photos: [photo], name: str(r.name, 30), y: int(r.y, 2000, 2099), m: int(r.m, 1, 12), closing: r.first == null ? null : r.first === 1 ? 31 : r.first - 1, days };
  }
  // 保留や要確認の項目に、本人が入れた値を入れる。v が '' か null なら「打刻なし」
  function settle(x, f, v) {
    x[f] = v; x.ed = { ...x.ed, [f]: 1 }; if (v === null) delete x.ed[f];
    if (x.chk) delete x.chk[f];
    delete x.lead;
    if (x.hold) { delete x.hold[f]; if (!Object.keys(x.hold).length) delete x.hold; }
    return x;
  }
  // 1文字だけ違う氏名は読み違いとみなし、前に使った氏名に合わせる
  function nearName(name, names) {
    const n = squeeze(name), same = names.find(x => squeeze(x) === n); if (same || n.length < 3) return same ?? name;
    const near = names.filter(x => { const q = squeeze(x); return q.length === n.length && [...q].filter((ch, i) => ch !== n[i]).length === 1; });
    return near.length === 1 ? near[0] : name;
  }

  // 年や月が写っていないときの推定。today は "YYYY-MM-DD"
  function month(h, today) {
    const [ty, tm] = today.split('-').map(Number), c = h.closing ?? 31;
    if (h.m) {
      let y = h.y ?? ty + 1;
      if (!h.y) while (period(y, h.m, c)[0].date > today) y--;
      return { y, m: h.m, sure: true };
    }
    const ds = Object.keys(h.days).map(Number);
    for (let k = ty * 12 + tm; ; k--) {
      const y = Math.floor(k / 12), m = k % 12 + 1, p = period(y, m, c);
      if (p[0].date <= today && ds.every(d => p.some(x => x.d === d && x.date <= today))) return { y, m, sure: false };
    }
  }

  // 夜勤の退勤が翌日の行に印字されていたら、前の日の出勤につなぐ（あいだが16時間以内のときだけ）
  function link(c) {
    const P = period(c.y, c.m, c.closing);
    for (let i = 1; i < P.length; i++) {
      const a = c.days[P[i - 1].d], b = c.days[P[i].d], l = b?.lead, start = a && (mins(a.in) ?? (a.hold?.in ? mins(a.hold.in.alt[0]) ?? 1320 : null));
      if (!l || start == null || a.out || a.hold?.out || a.ed || b.ed || (mins(l.t) ?? 420) + 1440 - start > 960) continue;
      a.chk = { ...a.chk }; delete a.chk.out;
      if (l.hold) a.hold = { ...a.hold, out: l.hold }; else a.out = l.t;
      if (l.pic) a.pic = { ...a.pic, out: [l.pic] };
      delete b.hold; delete b.lead; delete b.pic; Object.assign(b, l.rest);
      if (!b.in && !b.out && !b.note && !b.hold) delete c.days[P[i].d];
    }
  }

  // 読み取った分を cards に加える。同じ人・同じ月は1つの表にまとめ、手で直した日は残す
  function merge(cards, reads, ctx) {
    const from = [], fresh = [];
    let prev = null;
    const diff = (c, h) => { const both = Object.keys(h.days).filter(d => c.days[d] && !c.days[d].ed);
      return both.filter(d => c.days[d].in !== h.days[d].in || c.days[d].out !== h.days[d].out).length > both.length / 3; };
    for (const h of reads) {
      const ds = Object.keys(h.days), photos = h.photos ?? [h.photo];
      if (!ds.length) continue;
      let c = ctx.into?.(h);
      if (c);
      else if (prev && (!h.name || !h.m) && photos[0] - prev.photo <= 1 && ds.every(d => !prev.c.days[d])
        && (!h.name || !prev.c.name || squeeze(h.name) === squeeze(prev.c.name)) && (!h.m || prev.c.ask || h.m === prev.c.m)) {
        c = prev.c;  // 続けて撮った裏面
        if (!c.name) c.name = h.name;
        if (c.ask && h.m) { const w = month({ ...h, closing: h.closing ?? c.closing }, ctx.today); c.y = w.y; c.m = w.m; c.ask = false; }
      }
      else {
        const own = ctx.demo ? [] : cards.filter(x => !x.demo && squeeze(x.name) === squeeze(h.name));
        const last = h.name ? [...own].sort((a, b) => b.y * 12 + b.m - a.y * 12 - a.m)[0] : null;
        const closing = h.closing ?? last?.closing ?? ctx.closing, when = month({ ...h, closing }, ctx.today);
        c = own.find(x => x.y === when.y && x.m === when.m && (h.name || !diff(x, h)));
        if (!c) {
          c = { id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), name: h.name, y: when.y, m: when.m, closing,
            rules: { ...(last?.rules ?? ctx.rules) }, days: {}, ask: !when.sure, ...(ctx.demo && { demo: true }) };
          cards.push(c);
        }
      }
      for (const d of ds) if (!c.days[d]?.ed) { c.days[d] = h.days[d]; fresh.push([c, d]); }
      prev = { photo: Math.max(...photos), c };
      from.push({ photos, id: c.id, name: h.name });
    }
    const seen = new Map();
    for (const c of new Set(fresh.map(x => x[0]))) {
      link(c); seen.set(c, odd(c));
      for (const d in c.days) if (c.days[d].lead) c.days[d].lead = JSON.parse(JSON.stringify(c.days[d].lead, (k, v) => k === 'img' || k === 'pic' ? undefined : v));  // つながらなかった分の切り抜きは持たない
    }
    for (const [c, d] of fresh) {
      const x = c.days[d];
      if (!x) continue;
      x.chk = { ...seen.get(c)[d], ...x.chk };
      if (calc(x, { ...RULES, bk: 'none' }).work >= 960) x.chk.out ??= '出勤から退勤まで16時間以上あります';
    }
    return { ids: [...new Set(from.map(x => x.id))], from, added: fresh.length };
  }

  // 2つの表を1つに。どちらかを手で直した日は、直したほうを残す
  const join = (a, b) => { for (const d in b.days) if (!a.days[d] || (b.days[d].ed && !a.days[d].ed)) a.days[d] = b.days[d]; };

  // ---- 月ごと ----
  function months(list) {
    const rows = list.map(c => ({ c, t: total(c) }))
      .sort((p, q) => q.c.y * 12 + q.c.m - p.c.y * 12 - p.c.m || p.c.name.localeCompare(q.c.name, 'ja'));
    const sum = { days: 0, work: 0, ot: 0, night: 0, miss: 0, held: 0 };
    for (const { t } of rows) for (const k in sum) sum[k] += t[k];
    return { rows, sum };
  }
  function monthTable(list) {
    const { rows, sum } = months(list), line = t => [t.days, hm(t.work), dec(t.work), hm(t.ot), hm(t.night), t.miss, t.held].map(String);
    return [['月分', '氏名', '出勤日数', '就業時間', '就業時間(10進)', '残業', '深夜', '打刻もれ', '保留'],
      ...rows.map(({ c, t }) => [`${c.y}年${c.m}月`, c.name, ...line(t)]), ['合計', '', ...line(sum)]];
  }

  // ---- 書き出し ----
  const HEAD = ['日付', '曜日', '出勤', '退勤', '休憩', '就業時間', '就業時間(10進)', '残業', '深夜', '備考'];
  function table(c) {
    const rows = period(c.y, c.m, c.closing).map(({ d, w, date }) => {
      const x = c.days[d], r = calc(x, c.rules), at = [date.replaceAll('-', '/'), WEEK[w], x?.in || '', x?.out || ''];
      if (r.state !== 'ok') return [...at, '', '', '', '', '', [x?.note, r.state === 'miss' && '打刻もれ', r.state === 'hold' && '保留'].filter(Boolean).join('・')];
      return [...at, hm(r.brk), hm(r.work), dec(r.work), hm(r.ot), hm(r.night), x.note || ''];
    });
    const t = total(c);
    return [HEAD, ...rows, ['合計', t.days + '日', '', '', hm(t.brk), hm(t.work), dec(t.work), hm(t.ot), hm(t.night), '']];
  }
  const plain = v => { v = String(v ?? ''); return /^[=+@]|^-./.test(v) ? "'" + v : v; };  // 備考が数式として動かないように
  const csv = rows => '\ufeff' + rows.map(r => r.map(v => (v = plain(v), /[",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v)).join(',') + '\r\n').join('');
  const tsv = rows => rows.map(r => r.map(plain).join('\t')).join('\n');

  return { RULES, WEEK, time, mins, span, hm, dec, period, reduce, calc, total, odd, fromScan, settle, nearName, month, merge, join, months, monthTable, table, csv, tsv, squeeze };
})();
