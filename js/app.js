// 画面。計算は L（logic.js）、写真の読み取りは別スレッドの worker.js にまかせる。通信はしない
{
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const { WEEK, hm, dec } = L;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const pad = n => String(n).padStart(2, '0');
const wait = ms => new Promise(r => setTimeout(r, ms));
const today = (D = new Date()) => `${D.getFullYear()}-${pad(D.getMonth() + 1)}-${pad(D.getDate())}`;
const uid = () => 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const calm = matchMedia('(prefers-reduced-motion:reduce)'), wide = matchMedia('(min-width:1000px)'), touch = matchMedia('(pointer:coarse)');

// cards 表の一覧  cur 開いている表  feed 写真を入れる画面  run 読み取り中  pics 写真  src 写真番号→そこから作った表  box 写真番号→欄の位置  skip あとで入力する保留
const S = { cards: [], cur: null, tab: 'd', feed: false, run: null, msg: '', pics: [], src: {}, box: {}, pi: 0, zoom: 1, pic: null, undo: [], store: 'wait', who: '*', skip: new Set() };
const get = id => S.cards.find(c => c.id === id), cur = () => get(S.cur);
const newest = () => S.cards.filter(c => !c.demo).sort((a, b) => (b.at || 0) - (a.at || 0))[0];
const month = c => `${c.y}年${c.m}月分`, who = c => c.name || '氏名なし';
const names = () => [...new Set(S.cards.filter(c => !c.demo && c.name).sort((a, b) => (b.at || 0) - (a.at || 0)).map(c => c.name))];

// ---------- 保存（このブラウザの中だけ。写真は入れず、保留の欄の切り抜きだけを持つ） ----------
const Box = (() => {
  const db = new Promise(ok => { try { const r = indexedDB.open('timecard', 1); r.onupgradeneeded = () => r.result.createObjectStore('cards', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = r.onblocked = () => ok(null); } catch { ok(null); } });
  const run = (mode, fn) => db.then(d => { if (!d) throw new Error('nostore'); return new Promise((ok, ng) => { const t = d.transaction('cards', mode), q = fn(t.objectStore('cards')); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => ng(t.error); }); });
  return { all: () => run('readonly', s => s.getAll()), put: c => run('readwrite', s => s.put(c)), del: id => run('readwrite', s => s.delete(id)) };
})();
const tell = 'BroadcastChannel' in self ? new BroadcastChannel('timecard') : null;  // 別のタブで直したら、こちらも読み直す
const done = p => p.then(() => { S.bad = false; tell?.postMessage(1); }, () => { S.bad = true; }).then(status);
const save = c => { c.at = Date.now(); if (!c.demo) { done(Box.put(JSON.parse(JSON.stringify(c)))); if (!S.kept) { S.kept = true; navigator.storage?.persist?.().catch(() => {}); } } };
const drop = id => done(Box.del(id));
async function load() {
  try {
    const all = await Box.all(), mem = S.cards.filter(c => c.demo || !all.some(a => a.id === c.id && a.at >= (c.at || 0)) && c.at == null);
    S.cards = [...mem, ...all.filter(c => c?.y && c.m && c.days).map(c => ({ closing: 31, name: '', ...c, rules: { ...L.RULES, ...c.rules } }))]; S.store = 'ok';
  } catch { S.store = 'none'; }
  if (!cur()) S.cur = newest()?.id ?? null;
  if ($('#card').contains(document.activeElement) || $('#ask').contains(document.activeElement)) S.stale = true; else draw();
}
tell?.addEventListener('message', load);
document.addEventListener('focusout', () => setTimeout(() => { if (S.stale && !document.activeElement?.matches('input,select')) { S.stale = false; draw(); } }));
function status() {
  const c = cur(); $('#sv').textContent = !c ? '' : c.demo ? 'サンプルなので保存しません。' : S.store === 'none' || S.bad ? 'このブラウザには保存できません。必要な表は書き出してください。' : c.at ? 'この端末に自動で保存しました。' : '';
}

// ---------- 元に戻す・お知らせ ----------
const mark = (...ids) => { S.undo.push(ids.map(id => [id, JSON.stringify(get(id) ?? null)])); if (S.undo.length > 60) S.undo.shift(); };
function undo() {
  const u = S.undo.pop();
  if (!u) return;
  for (const [id, j] of u) {
    const o = JSON.parse(j), i = S.cards.findIndex(c => c.id === id);
    if (o) { if (i < 0) S.cards.push(o); else S.cards[i] = o; save(o); } else if (i >= 0) { S.cards.splice(i, 1); drop(id); }
  }
  const back = u.find(([, j]) => j !== 'null');
  if (back) S.cur = back[0]; else if (!cur()) S.cur = newest()?.id ?? null;
  draw(); toast('元に戻しました');
}
let gone;
function toast(text, act, fn) {
  const t = $('#toast'), b = t.lastElementChild;
  t.firstElementChild.textContent = text; b.hidden = !act; b.textContent = act || ''; b.onclick = () => { t.hidden = true; fn(); };
  t.hidden = false; clearTimeout(gone); gone = setTimeout(() => t.hidden = true, act ? 9000 : 5000);
}
const dockSize = new ResizeObserver(() => document.body.style.setProperty('--dock', $('#dock').offsetHeight + 28 + 'px'));
dockSize.observe($('#dock'));

// ---------- 画面の切り替え ----------
function draw() {
  const c = cur(), d = S.tab === 'd', feed = d && (!!S.run || S.feed || !c), opening = d && S.store === 'wait';
  $('#td').setAttribute('aria-selected', d); $('#tm').setAttribute('aria-selected', !d);
  $('#open').hidden = !opening; $('#feed').hidden = !feed || opening; $('#day').hidden = !d || feed; $('#mon').hidden = d;
  $('#more').hidden = feed || !S.cards.length;
  if (feed) drawFeed(); else if (d) drawCard(); else drawMonths();
  drawAsk();
}
const tab = t => { S.tab = t; draw(); };
$('#td').onclick = () => tab('d'); $('#tm').onclick = () => tab('m');
$('#nav [role=tablist]').onkeydown = e => { if (/Arrow(Left|Right)/.test(e.key)) { tab(S.tab === 'd' ? 'm' : 'd'); $(S.tab === 'd' ? '#td' : '#tm').focus(); } };
$('#more').onclick = $('#n1').onclick = () => { S.tab = 'd'; S.feed = true; S.msg = ''; draw(); scrollTo(0, 0); };
$('#back').onclick = () => { S.feed = false; S.msg = ''; draw(); };

// ---------- 読み取り（別スレッド） ----------
let worker = null, seq = 0; const jobs = new Map();
function engine() {
  if (worker) return worker;
  worker = new Worker('js/worker.js', { type: 'module' });
  worker.onmessage = ({ data }) => {
    if (data.got) { if (S.run) { S.run.got = data.got; drawFeed(); } return; }
    const j = jobs.get(data.id); if (!j) return;
    if (data.step) return j.step(data.v);
    jobs.delete(data.id); if (data.fail) j.ng(new Error(data.fail)); else j.ok(data.out);
  };
  worker.onerror = e => { e.preventDefault(); halt(new Error('engine')); };
  return worker;
}
function halt(e) { worker?.terminate(); worker = null; for (const j of jobs.values()) j.ng(e); jobs.clear(); }
const ask = (msg, move = [], step = () => {}) => new Promise((ok, ng) => { const id = ++seq; jobs.set(id, { ok, ng, step }); engine().postMessage({ id, ...msg }, move); });
const warm = () => ask({ type: 'load' }).catch(() => {});  // 写真を選んでいるあいだに、部品を先に受け取っておく

// ---------- 写真を入れる ----------
const SHOW = [[1, '8:55', '18:03'], [2, '8:52', '17:31'], [3, '9:00', '18:10'], [4, '8:58', '19:24'], [5, '8:54', '18:02'], [6, '', '']];
function slip(rows) {
  $('#live').innerHTML = '<li><b>日</b><i>出勤</i><i>退勤</i></li>' + rows.map(([d, a, b]) => `<li><b>${esc(d)}</b><i>${esc(a)}</i><i>${esc(b)}</i></li>`).join('');
}
function drawFeed() {
  const r = S.run, any = S.cards.length > 0, parts = r?.got && r.got.now < r.got.all;
  $('#rec').classList.toggle('on', !!r && !r.show);  // 待っている間はカードが機械に入り、読めたら出てくる
  $('#lead').innerHTML = (r ? '読み取っています' : any ? '次のタイムカードを|入れてください' : 'タイムカードの|写真から、|日ごとと月の|就業時間を|表にします').split('|').map(t => `<span>${t}</span>`).join('');
  $('#prog').hidden = !r && !S.msg; $('#gauge').hidden = !r;
  $('#prog').textContent = !r ? S.msg : parts ? `読み取りの部品を受け取っています（はじめの1回だけ、約${Math.round(r.got.all / 1e6)}MB）` : r.n > 1 ? `${r.n}枚のうち${Math.min(r.n, r.k + 1)}枚目を読んでいます。` : '写真の文字を読んでいます。';
  if (r) $('#gauge i').style.width = (parts ? r.got.now / r.got.all : Math.min(1, (r.k + (r.v || 0)) / r.n)) * 100 + '%';
  $('#pickers').hidden = $('#fine').hidden = $('#safe').hidden = $('#or').hidden = $('#help').hidden = !!r; $('#stop').hidden = !r;
  $('#back').hidden = !cur(); $('#demo').hidden = any;
  if (!r) slip(SHOW);
}
// 読めた打刻を、上から順にカードへ押していく
async function stampAll(days) {
  const rows = days.map(o => { const c = o.cells, i = c.find(x => x.role === 'i'), z = [...c].reverse().find(x => x.role === 'o'), t = x => !x ? '' : x.hold ? '保留' : x.t; return [o.d, t(i), t(z) || o.note]; }), n = Math.max(2, Math.floor(($('.mouth').clientHeight - 74) / 27));
  S.run.show = true; drawFeed();
  for (let k = Math.min(rows.length, calm.matches ? rows.length : 1); k <= rows.length && S.run; k += Math.max(1, Math.ceil(rows.length / 14))) {
    slip([...rows.slice(Math.max(0, k - n), k), ['', '', '']]);
    if (!calm.matches) { $('#rec').animate([{ transform: 'none' }, { transform: 'translateY(4px)' }, { transform: 'none' }], 90); await wait(95); }
  }
  slip([...rows.slice(-n), ['', '', '']]);
}
function clock() {
  const D = new Date(), m = D.getMinutes();
  $('#hh').setAttribute('transform', `rotate(${D.getHours() % 12 * 30 + m / 2} 84 117)`); $('#mh').setAttribute('transform', `rotate(${m * 6} 84 117)`);
  $('#lcd').textContent = S.run ? '読取中' : `${D.getHours()}:${pad(m)}`;
}
clock(); setInterval(clock, 2000);

const toBlob = (cv, type = 'image/jpeg', q = .85) => new Promise((ok, ng) => cv.toBlob(b => b ? ok(b) : ng(new Error('blob')), type, q));
// 写真を、向きを直して読みやすい大きさで開く
async function open(p) {
  const img = new Image(), url = URL.createObjectURL(p.file);
  try {
    img.src = url; await img.decode();
    const W = img.naturalWidth, H = img.naturalHeight, k = Math.min(1, Math.sqrt(8e6 / (W * H)), 3300 / Math.max(W, H)), cv = document.createElement('canvas');
    cv.width = Math.round(W * k); cv.height = Math.round(H * k); const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, cv.width, cv.height);
    p.w = cv.width; p.h = cv.height; p.url = URL.createObjectURL(await toBlob(cv)); return cv;
  } finally { URL.revokeObjectURL(url); }
}
// 欄を1つ切り抜く。f は読み取りのときに直した傾き
function crop(cv, f, b, H = 72, q = .72) {
  const k = H / b.h, c = document.createElement('canvas'), g = c.getContext('2d'); c.height = H; c.width = Math.round(Math.min(320, b.w * k));
  g.scale(k, k); g.translate(-b.x, -b.y); g.rotate(-f.th); g.translate(-f.cx, -f.cy); g.imageSmoothingQuality = 'high'; g.drawImage(cv, 0, 0); return c.toDataURL('image/jpeg', q);
}
const cut = (u, alt) => /^data:image\/jpeg;base64,[\w+/=]+$/.test(u) ? `<img src="${u}" alt="${esc(alt)}">` : '';
const WHY = {
  empty: '文字が見つかりませんでした。カードがはっきり写るように、明るい所で撮ってください。',
  nodays: '日付の列（1〜31の数字）が見つかりませんでした。カード全体が入るように、真上から撮ってください。',
  notimes: '打刻が見つかりませんでした。カード全体が入るように、明るい所で撮ってください。',
  open: 'この形式の写真は開けませんでした。JPEGかPNGにしてください。',
  engine: '読み取りの部品を動かせませんでした。電波のある所で開き直してください。それでもだめなら、ブラウザを新しくしてください。',
};
async function take(files, opt = {}) {
  if (S.run) return;
  const list = [...files].filter(f => f.type.startsWith('image/') || /\.(jpe?g|png|webp|hei[cf])$/i.test(f.name)).slice(0, 40);
  if (!list.length) return toast('写真（JPEGかPNG）を選んでください');
  const run = S.run = { n: list.length, k: 0, v: 0 }; S.tab = 'd'; S.msg = ''; draw(); clock(); slip([1, 2, 3, 4, 5, 6].map(d => [d, '', ''])); scrollTo(0, 0);
  const reads = [], bad = []; let stop = false; run.stop = () => { stop = true; halt(new Error('stop')); };
  for (const file of list) {
    if (stop) break;
    run.v = 0; run.show = false; drawFeed();
    try {
      const p = { file }; let cv; try { cv = await open(p); } catch { throw new Error('open'); }
      const px = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height), r = await ask({ type: 'scan', w: cv.width, h: cv.height, buf: px.data.buffer }, [px.data.buffer], v => { run.v = v; drawFeed(); });
      if (r.error) throw new Error(r.error);
      const i = S.pics.push(p) - 1, all = r.days.flatMap(o => o.cells), at = S.box[i] = { f: r.f, w: p.w, h: p.h, days: {}, tough: all.filter(x => x.hold).length >= Math.max(3, all.length * .1) };
      for (const o of r.days) {
        const held = o.cells.some(x => x.hold);
        for (const x of o.cells) { x.pic = crop(cv, r.f, x.box, 56, .5); if (held) x.img = crop(cv, r.f, x.box); }
        if (o.rest) { o.rest.pic = crop(cv, r.f, o.rest.box, 56, .5); if (o.rest.hold) o.rest.img = crop(cv, r.f, o.rest.box); }
        const c = [...o.cells], b = at.days[o.d] = {}; if (c[0]?.role === 'i') b.in = [c.shift().box]; if (c.at(-1)?.role === 'o') b.out = [c.pop().box]; if (c.length || o.rest) b.brk = c.length ? c.map(x => x.box) : [o.rest.box];
      }
      cv.width = cv.height = 0; r.name = L.nearName(r.name, names());
      if (!stop) { reads.push(L.fromScan(r, i + 1)); await stampAll(r.days); }
    } catch (e) { if (e.message !== 'stop') bad.push(WHY[e.message] || WHY.engine); if (e.message !== 'stop' && !WHY[e.message]) console.error(e); }
    run.k++;
  }
  const last = newest(), before = new Map(S.cards.map(c => [c.id, JSON.stringify(c)])), m = L.merge(S.cards, reads, { today: today(), closing: last?.closing ?? 31, rules: last?.rules ?? L.RULES, demo: opt.demo });
  for (const { photos, id } of m.from) for (const p of photos) { (S.src[p - 1] ??= []).push(id); if (S.box[p - 1].tough) get(id).look ??= true; }  // 迷った字の多いカードは、はじめから写真と並べて見せる
  S.run = null; clock();
  if (m.ids.length) {
    S.undo.push(m.ids.map(id => [id, before.get(id) ?? 'null'])); S.cur = m.ids[0]; S.feed = false; S.pi = 0; S.skip.clear();
    for (const id of m.ids) save(get(id));
    const c = cur(), held = m.ids.reduce((s, id) => s + L.total(get(id)).held, 0);
    toast((m.ids.length > 1 ? `${m.ids.length}つの表ができました。` : `${month(c)}の${m.added}日分を表にしました。`) + (held ? `保留が${held}か所あります。` : '') + (bad.length ? `${bad.length}枚は読めませんでした。` : ''));
  } else { S.feed = true; S.msg = bad[0] || (stop ? '読み取りをやめました。' : WHY.notimes); }
  draw(); scrollTo(0, 0);
}
for (const el of [$('#pick'), $('#cam')]) { el.onclick = warm; el.onchange = () => { const f = [...el.files]; el.value = ''; if (f.length) take(f); }; }
$('#stop').onclick = () => S.run?.stop();
let over = 0;
const hasFile = e => [...e.dataTransfer?.types || []].includes('Files');
addEventListener('dragenter', e => { if (hasFile(e)) { over++; $('#drop').hidden = !!S.run; } });
addEventListener('dragleave', e => { if (hasFile(e) && --over <= 0) { over = 0; $('#drop').hidden = true; } });
addEventListener('dragover', e => { if (hasFile(e)) e.preventDefault(); });
addEventListener('drop', e => { if (!hasFile(e)) return; e.preventDefault(); over = 0; $('#drop').hidden = true; take(e.dataTransfer.files); });
addEventListener('paste', e => { const f = [...e.clipboardData?.files || []]; if (f.length) { e.preventDefault(); take(f); } });
$('#blank').onclick = () => {
  const n = newest(), [y, m] = today().split('-').map(Number), c = { id: uid(), name: n?.name ?? '', y, m, closing: n?.closing ?? 31, rules: { ...(n?.rules ?? L.RULES) }, days: {} };
  S.cards.push(c); S.cur = c.id; S.feed = false; S.msg = ''; draw();
};

// ---------- 日ごとの表 ----------
$('#mm').innerHTML = Array.from({ length: 12 }, (_, i) => `<option>${i + 1}</option>`).join('');
const row = d => $(`#days tr[data-d="${d}"]`);
function drawCard() {
  const c = cur(), Y = new Date().getFullYear(), lo = Math.min(Y - 5, c.y), hi = Math.max(Y + 1, c.y);
  const list = [...new Set([c, ...[...S.cards].sort((a, b) => (b.at || 0) - (a.at || 0))])].slice(0, 12).sort((a, b) => b.y * 12 + b.m - a.y * 12 - a.m || a.name.localeCompare(b.name, 'ja'));
  $('#chips').hidden = list.length < 2;
  $('#chips').innerHTML = list.map(x => `<button data-id="${esc(x.id)}" aria-pressed="${x === c}">${x.m}月 ${esc(who(x))}${asks(x).length ? '<i title="確認する所があります"></i>' : ''}</button>`).join('');
  const on = $('#chips [aria-pressed=true]'); $('#chips').scrollLeft = on.offsetLeft - $('#chips').offsetLeft - 24;
  $('#yy').innerHTML = Array.from({ length: hi - lo + 1 }, (_, i) => `<option>${hi - i}</option>`).join('');
  $('#yy').value = c.y; $('#mm').value = c.m; $('#nm').value = c.name; $('#smp').hidden = !c.demo;
  const pics = Object.values(c.days).some(x => x.pic), look = pics && !!c.look; $('#cw').hidden = !pics; $('#cmp').checked = look; $('#cn').hidden = !look; $('#days').classList.toggle('look', look);
  const P = L.period(c.y, c.m, c.closing), open = new Set($$('#days .open').map(t => t.dataset.d));
  $('#days tbody').innerHTML = P.map(({ d, mo, w }) => {
    const n = `${mo}月${d}日`, j = f => `--r:${(d * 7 + f * 3) % 5 - 2}`;
    return `<tr role="row" data-d="${d}" class="w${w}"><th role="rowheader" scope="row"><button class="dn" aria-expanded="false" aria-label="${n}（${WEEK[w]}）の備考">${d}<small>${WEEK[w]}</small></button></th>`
      + [['in', '出勤', 0], ['out', '退勤', 1], ['brk', '休憩', 2]].map(([f, t, k]) => `<td role="cell" data-c style="${j(k)}"><span class="pc" hidden></span><input id="f${d}${f}" data-f="${f}" inputmode="numeric" autocomplete="off" maxlength="8" aria-label="${n} ${t}"></td>`).join('')
      + `<td role="cell" class="w"></td><td role="cell" class="o"></td><td role="cell" class="n"></td><td role="cell" class="memo"><input id="f${d}note" data-f="note" autocomplete="off" maxlength="40" placeholder="備考" aria-label="${n} 備考"><span class="ng"></span><span class="md"></span></td></tr>`;
  }).join('');
  for (const { d } of P) { fill(c, d); if (open.has(String(d))) row(d).classList.add('open'); }
  sums(c); drawPic(); status();
  $('#un').hidden = !S.undo.length;
}
function fill(c, d) {
  const tr = row(d), x = c.days[d] || {}, r = L.calc(x, c.rules), ok = r.state === 'ok', q = s => tr.querySelector(s);
  for (const f of ['in', 'out', 'brk']) {
    const el = q(`[data-f=${f}]`), held = !!x.hold?.[f], lone = !held && f !== 'brk' && (x.in || x.out || x.hold) && !x[f];
    el.value = held ? '' : f === 'brk' ? ok ? hm(r.brk) : x.brk != null ? hm(x.brk) : '' : x[f] || '';
    el.placeholder = held ? '保留' : lone ? '打刻なし' : '';
    const pc = el.previousElementSibling, v = c.look ? x.pic?.[f] : null; pc.hidden = !v; const at = v && f === 'brk' && !x.ed?.brk && (x.mid || []).flat().length === v.length ? x.mid.flat() : [];
    pc.innerHTML = v ? v.map((u, i) => cut(u, `${d}日の${NAME[f]}の写真`) + (at[i] ? `<small>${esc(at[i])}</small>` : '')).join('') : '';  // 休憩は、昼の打刻も1つずつ見くらべられるように
    el.parentNode.className = [x.ed?.[f] && 'pen', held && 'hold', x.chk?.[f] && 'chk', f === 'brk' && r.how === 'rule' && 'auto', lone && 'gone'].filter(Boolean).join(' ');
  }
  q('.w').textContent = ok ? hm(r.work) : ''; q('.o').textContent = r.ot ? hm(r.ot) : ''; q('.n').textContent = r.night ? hm(r.night) : '';
  q('[data-f=note]').value = x.note || ''; q('.ng').textContent = r.night ? `深夜 ${hm(r.night)}` : '';
  q('.md').textContent = (x.mid || []).map(m => m.join('〜')).join('、');
  tr.classList.toggle('has', !!(x.note || r.night));
}
function sums(c) {
  const t = L.total(c), r = c.rules, w = [];
  $('#sw').textContent = hm(t.work); $('#sd').textContent = `${dec(t.work)}時間`;
  $('#sl').innerHTML = [['出勤', t.days + '日'], ['残業', hm(t.ot)], ['深夜', hm(t.night)], ['1日平均', hm(t.days ? Math.round(t.work / t.days) : 0)]].map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('');
  $('#days tfoot').innerHTML = `<tr role="row"><th role="rowheader" scope="row">計</th><td role="cell">${t.days}日</td><td role="cell"></td><td role="cell" class="b">${hm(t.brk)}</td><td role="cell" class="w">${hm(t.work)}</td><td role="cell" class="o">${hm(t.ot)}</td><td role="cell" class="n">${hm(t.night)}</td><td role="cell" class="memo"></td></tr>`;
  if (t.held) w.push(`保留が${t.held}か所あります。その日は合計に入っていません。`);
  if (t.miss) w.push(`出勤か退勤の打刻がない日が${t.miss}日あります。その日は合計に入っていません。`);
  if (t.lost.length) w.push(`${month(c)}にはない日（${t.lost.join('日、')}日）の打刻があります。月が合っているか確かめてください。`);
  $('#warn').textContent = w.join(' '); $('#warn').hidden = !w.length;
  $('#rt').textContent = `${c.closing > 28 ? '月末' : c.closing + '日'}締め。休憩の打刻がない日は、`
    + { six: `6時間を超えたら${r.bm}分引いています。`, law: '法律の最低時間（45分か60分）を引いています。', fixed: `毎日${r.bm}分引いています。`, none: '何も引いていません。' }[r.bk]
    + (r.start ? `${r.start}より早い出勤は${r.start}から数えています。` : '') + (r.unit > 1 ? `端数は${r.unit}分単位です。` : '') + `残業は1日${hm(r.std)}を超えた分です。`;
}
function changed(c, d) { save(c); if (d) fill(c, d); sums(c); $('#un').hidden = false; drawAsk(); status(); }
$('#chips').onclick = e => { const b = e.target.closest('button'); if (b) { S.cur = b.dataset.id; S.pi = 0; S.zoomed = false; draw(); } };

$('#cmp').onchange = e => { const c = cur(); c.look = e.target.checked; save(c); drawCard(); drawAsk(); };
const table = $('#days');
table.addEventListener('change', e => {
  const el = e.target, f = el.dataset.f, c = cur(), d = el.closest('tr')?.dataset.d;
  if (!f) return;
  let v = f === 'note' ? el.value.trim() : f === 'brk' ? L.span(el.value) : L.time(el.value);
  if (v === null) { fill(c, d); return toast('時刻として読めませんでした。0855 か 8:55 のように入れてください'); }
  if (f === 'brk' && v === '') v = null;
  const x = c.days[d] ?? { in: '', out: '', mid: [], brk: null, note: '', chk: {} };
  if (x[f] === v && !(x.hold?.[f] && v)) return fill(c, d);
  mark(c.id);
  const asked = el.parentNode.classList.contains('now');
  c.days[d] = L.settle(x, f, v); changed(c, d);
  if (asked) setTimeout(() => drawAsk(true), 60);  // 確認中の欄を直したら、次の確認へ
});
table.addEventListener('focusin', e => { if (e.target.dataset.f && e.target.dataset.f !== 'note') e.target.select(); });
table.addEventListener('keydown', e => {
  const f = e.target.dataset?.f, step = { Enter: e.shiftKey ? -1 : 1, ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!f || !step || e.isComposing) return;
  if (e.key === 'Enter' && e.target.parentNode.classList.contains('now')) return e.target.blur();
  const all = $$(`#days [data-f=${f}]`), to = all[all.indexOf(e.target) + step];
  e.preventDefault(); if (to && to.offsetParent) to.focus(); else e.target.blur();
});
table.addEventListener('click', e => { const b = e.target.closest('.dn'); if (b) b.setAttribute('aria-expanded', b.closest('tr').classList.toggle('open')); });
function rename() {
  const c = cur(), name = $('#nm').value.replace(/\s+/g, ' ').trim(), y = +$('#yy').value, m = +$('#mm').value;
  if (c.name === name && c.y === y && c.m === m) return;
  mark(c.id); if (c.y !== y || c.m !== m) delete c.ask;
  Object.assign(c, { name, y, m }); save(c); draw();
  const twin = !c.demo && S.cards.find(x => x !== c && !x.demo && L.squeeze(x.name) === L.squeeze(name) && x.y === y && x.m === m);
  if (twin) toast(`${month(c)}の${who(c)}の表がもう1つあります`, '1つにまとめる', () => {
    mark(c.id, twin.id); L.join(c, twin); S.cards.splice(S.cards.indexOf(twin), 1); drop(twin.id); save(c); draw();
  });
}
$('#yy').onchange = $('#mm').onchange = $('#nm').onchange = rename;
$('#nm').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) e.target.blur(); };
$('#un').onclick = undo;
$('#del').onclick = () => {
  const c = cur(); mark(c.id); S.cards.splice(S.cards.indexOf(c), 1); if (!c.demo) drop(c.id);
  S.cur = newest()?.id ?? null; draw(); toast(`${month(c)}の${who(c)}の表を消しました`, '元に戻す', undo);
};

// ---------- 保留の入力と、写真との見比べ ----------
const mine = c => S.pics.map((_, i) => i).filter(i => S.src[i]?.includes(c.id));
const NAME = { in: '出勤', out: '退勤', brk: '休憩' };
const WHYHOLD = { far: 'ほかの日と大きく違うので、', order: '前後の打刻と順番が合わないので、', sum: 'カードの実働時間と計算が合わないので、' };
function asks(c) {
  const a = [];
  if (c.ask) a.push({ key: 'ym', b: '何月分かを読み取れませんでした', s: `${month(c)}で合っていますか？ 違うときは上の欄で直してください。`, chips: [[1, `${c.m}月分で合っている`]] });
  if (!c.name && !c.demo && !c.noname && names().length) a.push({ key: 'name', b: 'だれのカードですか？', s: '氏名を読み取れませんでした。', chips: names().slice(0, 5).map(n => [n, n]), input: '氏名を入力', none: '氏名なし' });
  for (const { d, w } of L.period(c.y, c.m, c.closing)) for (const f of ['in', 'brk', 'out']) {
    const x = c.days[d], h = x?.hold?.[f], why = x?.chk?.[f]; if (!h && !why) continue;
    const now = f === 'brk' ? why && x.in && x.out ? L.calc(x, c.rules).brk : null : x[f] || null, say = v => f === 'brk' ? `${v}分` : v;
    a.push({ key: d + f, d, f, held: !!h, b: `${d}日(${WEEK[w]}) ${NAME[f]}`, img: [].concat(h?.img ?? []),
      s: h ? h.alt.length ? `${WHYHOLD[h.why] || '自信がないので'}保留にしました。合うものを押すか、入力してください。` : '読み取れなかったので保留にしました。写真を見て入力してください。' : why + '。',
      chips: h ? h.alt.map(v => [v, say(v)]) : now != null ? [[now, `${say(f === 'brk' ? now : now)} で合っている`]] : [], input: f === 'brk' ? '何分' : '時刻', none: f === 'brk' ? '打刻なし（自動で引く）' : '打刻なし' });
  }
  return a;
}
const todo = c => asks(c).filter(a => !S.skip.has(c.id + a.key));
function drawAsk(go) {
  const c = S.tab === 'd' && !S.run && !$('#day').hidden && cur(), all = c ? asks(c) : [], list = c ? todo(c) : [], a = list[0], el = $('#ask');
  for (const t of $$('.now')) t.classList.remove('now');
  $('#ym').classList.toggle('ask1', a?.key === 'ym'); el.hidden = !all.length; el.classList.toggle('mini', !a);
  if (!all.length) return drawSpot();
  $('#more2').textContent = `入力していない所が${all.length}か所あります。続きを入力する`;
  if (!a) return drawSpot();
  $('#ab').textContent = a.b + (list.length > 1 ? `（あと${list.length}か所）` : ''); $('#as').textContent = a.s; $('#later').hidden = false;
  $('#crop').innerHTML = a.img?.map(u => cut(u, a.b + 'の切り抜き')).join('') || ''; $('#crop').hidden = !a.img?.length;
  $('#av').innerHTML = a.chips.map(([v, t], i) => `<button type="button" class="btn${i ? '' : ' go'}" data-v="${esc(v)}">${esc(t)}</button>`).join('');
  const i = $('#ai'); if (i.dataset.key !== c.id + a.key) { i.value = ''; i.dataset.key = c.id + a.key; }
  i.hidden = $('#aok').hidden = !a.input; i.placeholder = a.input || ''; i.inputMode = a.key === 'name' ? 'text' : 'numeric'; i.maxLength = a.key === 'name' ? 30 : 8; i.setAttribute('aria-label', `${a.b} ${a.input || ''}`);
  $('#none1').hidden = !a.none; $('#none1').textContent = a.none || '';
  const t = a.key === 'ym' ? $('#ym') : a.key === 'name' ? $('.nm') : row(a.d).querySelector(`[data-f=${a.f}]`).parentNode;
  if (a.d) t.classList.add('now');
  drawSpot(a); if (go) seek(t);
}
// 保留を1つ片づけて、次へ進む
function answer(v) {
  const c = cur(), a = todo(c)[0]; if (!a) return;
  if (a.key === 'name') { if (v) { mark(c.id); $('#nm').value = v; rename(); } else { mark(c.id); c.noname = true; save(c); draw(); } return drawAsk(true); }
  if (a.key === 'ym') { mark(c.id); delete c.ask; changed(c); return drawAsk(true); }
  let val = v; if (a.f === 'brk') val = v === '' || v == null ? null : typeof v === 'number' ? v : L.span(String(v)); else val = v === '' || v == null ? '' : L.time(v);
  if (v !== '' && v != null && (val === null || val === '')) return toast(a.f === 'brk' ? '60 か 1:00 のように入れてください' : '時刻として読めませんでした。0855 か 8:55 のように入れてください');
  mark(c.id); L.settle(c.days[a.d], a.f, val); changed(c, a.d); drawAsk(true);
  if (!asks(c).length) { toast('保留と確認が、すべて終わりました。' + (c.look ? '読めた数字も、写真と見くらべておくと安心です。' : '')); drawCard(); }
}
$('#av').onclick = e => { const b = e.target.closest('button'); if (b) answer(todo(cur())[0].f === 'brk' ? +b.dataset.v : b.dataset.v); };
$('#pickv').onsubmit = e => { e.preventDefault(); const i = $('#ai'), v = i.value.trim(); if (!v) return i.focus(); i.value = ''; answer(v); if (!$('#ask').hidden && !$('#ask').classList.contains('mini') && !i.hidden && !touch.matches) i.focus(); };
$('#none1').onclick = () => answer('');
$('#later').onclick = () => { const c = cur(), a = todo(c)[0]; if (a) S.skip.add(c.id + a.key); drawAsk(true); };
$('#more2').onclick = () => { S.skip.clear(); drawAsk(true); };
// 写真と下の帯に隠れない所まで動かす
function seek(t) {
  const b = t.getBoundingClientRect(), pic = !wide.matches && !$('#pic').hidden ? $('#pic').offsetHeight : 0, top = pic + 40, end = innerHeight - $('#dock').offsetHeight;
  if (b.top < top || b.bottom > end - 8) scrollBy({ top: b.top + b.height / 2 - (top + end) / 2, behavior: calm.matches ? 'auto' : 'smooth' });
}
function drawPic() {
  const c = cur(), list = mine(c), on = list.length > 0 && (S.pic ?? wide.matches);
  $('#see').hidden = !list.length || on; $('#pic').hidden = !on; $('#cols').classList.toggle('two', on);
  if (!on) return;
  S.pi %= list.length;
  const p = S.pics[list[S.pi]], i = $('#pi'); if (i.src !== p.url) i.src = p.url;
  $('#pw').style.width = S.zoom * 100 + '%'; $('#pn').hidden = list.length < 2; $('#pn').textContent = `写真 ${S.pi + 1}/${list.length}`;
}
// 写真の上で、いま見ている欄を囲む
function drawSpot(a) {
  const c = cur(), sp = $('#spot'); sp.hidden = true; if (!a?.d || $('#pic').hidden) return;
  const list = mine(c), k = list.findIndex(i => S.box[i].days[a.d]?.[a.f]); if (k < 0) return;
  if (S.pi !== k) { S.pi = k; drawPic(); }
  const g = S.box[list[k]], b = g.days[a.d][a.f], x0 = Math.min(...b.map(q => q.x)), y0 = Math.min(...b.map(q => q.y)), w = Math.max(...b.map(q => q.x + q.w)) - x0, h = Math.max(...b.map(q => q.y + q.h)) - y0, u = x0 + w / 2, v = y0 + h / 2, { th, cx, cy } = g.f;
  const x = cx + u * Math.cos(th) - v * Math.sin(th), y = cy + u * Math.sin(th) + v * Math.cos(th);
  if (!S.zoomed) { S.zoom = Math.min(5, Math.max(1, .3 * g.w / w)); $('#pw').style.width = S.zoom * 100 + '%'; }  // その欄が読める大きさまで寄る
  sp.hidden = false; sp.style.cssText = `left:${(x - w / 2) / g.w * 100}%;top:${(y - h / 2) / g.h * 100}%;width:${w / g.w * 100}%;height:${h / g.h * 100}%;transform:rotate(${th}rad)`;
  const go = () => { const p = $('#pan'); p.scrollTo(x / g.w * p.scrollWidth - p.clientWidth / 2, y / g.h * p.scrollHeight - p.clientHeight / 2); }; if ($('#pi').complete) go(); else $('#pi').onload = go;
}
const showPic = v => { S.pic = v; drawPic(); drawAsk(v); };
$('#see').onclick = () => showPic(true); $('#px').onclick = () => showPic(false);
$('#pn').onclick = () => { S.pi++; drawPic(); $('#spot').hidden = true; };
const zoom = k => { S.zoomed = true; const p = $('#pan'), x = (p.scrollLeft + p.clientWidth / 2) / p.scrollWidth, y = (p.scrollTop + p.clientHeight / 2) / p.scrollHeight;
  S.zoom = Math.min(5, Math.max(1, S.zoom * k)); drawPic(); p.scrollTo(x * p.scrollWidth - p.clientWidth / 2, y * p.scrollHeight - p.clientHeight / 2); };
$('#zi').onclick = () => zoom(1.5); $('#zo').onclick = () => zoom(1 / 1.5);
wide.addEventListener('change', draw);
// 画面のキーボードに、入力欄が隠れないようにする
const vv = window.visualViewport; if (vv) { const f = () => { const k = innerHeight - vv.height - vv.offsetTop; $('#dock').style.transform = k > 80 ? `translateY(${-k}px)` : ''; }; vv.addEventListener('resize', f); vv.addEventListener('scroll', f); }

// ---------- 計算ルール ----------
$('#r-cl').innerHTML = '<option value="31">月末</option>' + Array.from({ length: 28 }, (_, i) => `<option value="${i + 1}">${i + 1}日</option>`).join('');
function drawRules() {
  const c = cur(), r = c.rules, P = L.period(c.y, c.m, c.closing), f = p => `${p.mo}/${p.d}`;
  $('#r-cl').value = c.closing > 28 ? 31 : c.closing; $('#r-bk').value = r.bk; $('#r-bm').value = r.bm; $('#r-st').value = r.start; $('#r-sd').value = hm(r.std); $('#r-un').value = r.unit;
  $('#r-bmw').hidden = !/six|fixed/.test(r.bk);
  $('#r-bh').textContent = r.bk === 'law' ? '働いた時間が6時間を超えたら45分、8時間を超えたら60分です。' : '休憩の打刻がある日は、いつも打刻どおりに引きます。';
  $('#rh').textContent = `計算ルール（${f(P[0])}〜${f(P.at(-1))}）`;
  $('#r-all').hidden = c.demo || S.cards.filter(x => !x.demo).length < 2;
}
$('#ro').onclick = () => { drawRules(); $('#rules').showModal(); };
$('#rules').addEventListener('change', e => {
  const c = cur(), r = { ...c.rules }, v = e.target.value; let closing = c.closing;
  switch (e.target.id) {
    case 'r-cl': closing = +v; break;
    case 'r-bk': r.bk = v; break;
    case 'r-bm': r.bm = L.span(v) || r.bm; break;
    case 'r-st': r.start = L.time(v) ?? r.start; break;
    case 'r-sd': r.std = L.mins(L.time(v)) || r.std; break;
    case 'r-un': r.unit = +v;
  }
  mark(c.id); c.rules = r; c.closing = closing; save(c); drawRules(); drawCard(); drawAsk();
});
$('#r-ok').onclick = () => $('#rules').close();
$('#rules').onclick = e => { if (e.target.id === 'rules') e.target.close(); };
$('#r-all').onclick = () => {
  const c = cur(), rest = S.cards.filter(x => x !== c && !x.demo);
  mark(...rest.map(x => x.id)); for (const x of rest) { x.rules = { ...c.rules }; x.closing = c.closing; save(x); }
  $('#rules').close(); draw(); toast(`ほかの${rest.length}つの表も同じルールにしました`, '元に戻す', undo);
};

// ---------- 月ごとの表 ----------
const listed = () => S.cards.filter(c => !c.demo && (S.who === '*' || c.name === S.who));
function drawMonths() {
  const real = S.cards.filter(c => !c.demo), names = [...new Set(real.map(c => c.name))].sort((a, b) => a.localeCompare(b, 'ja'));
  if (!names.includes(S.who)) S.who = '*';
  $('#mc').hidden = !real.length; $('#bs').hidden = !real.length; $('#none').hidden = !!real.length; $('#wl').hidden = names.length < 2;
  $('#who').innerHTML = `<option value="*">全員</option>` + names.map(n => `<option value="${esc(n)}">${esc(n || '氏名なし')}</option>`).join(''); $('#who').value = S.who;
  const { rows, sum } = L.months(listed()), top = Math.max(1, ...rows.map(r => r.t.work)), avg = t => hm(t.days ? Math.round(t.work / t.days) : 0);
  $('#mt tbody').innerHTML = rows.map(({ c, t }) => `<tr><th scope="row"><button class="lnk" data-id="${esc(c.id)}">${c.y}年${c.m}月</button><small>${esc(who(c))}</small>${t.held ? `<small>保留${t.held}か所</small>` : ''}${t.miss ? `<small>打刻もれ${t.miss}日</small>` : ''}</th>`
    + `<td>${t.days}日</td><td><b>${hm(t.work)}</b><span class="bar"><i style="width:${t.work / top * 100}%"></i></span></td><td>${hm(t.ot)}</td><td class="n">${hm(t.night)}</td><td class="n">${avg(t)}</td></tr>`).join('');
  $('#mt tfoot').innerHTML = rows.length < 2 ? '' : `<tr><th scope="row">合計</th><td>${sum.days}日</td><td>${hm(sum.work)}</td><td>${hm(sum.ot)}</td><td class="n">${hm(sum.night)}</td><td class="n">${avg(sum)}</td></tr>`;
}
$('#who').onchange = e => { S.who = e.target.value; drawMonths(); };
$('#mt').onclick = e => { const b = e.target.closest('[data-id]'); if (b) { S.cur = b.dataset.id; S.feed = false; S.pi = 0; tab('d'); scrollTo(0, 0); } };

// ---------- 書き出し ----------
async function give(name, blob) {
  const file = new File([blob], name, { type: blob.type });
  if (touch.matches && navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); return true; } catch (e) { if (e.name === 'AbortError') return false; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); return true;
}
let lib;
const excel = () => lib ??= new Promise((ok, ng) => { const s = document.createElement('script'); s.src = 'lib/exceljs.min.js'; s.onload = () => ok(window.ExcelJS); s.onerror = () => { lib = null; ng(new Error('lib')); }; document.head.append(s); });
function book(X, cards, index) {
  const wb = new X.Workbook(), used = new Set(), thin = { style: 'thin', color: { argb: 'FFE0A595' } }, box = { top: thin, left: thin, bottom: thin, right: thin };
  const tint = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } }), T = '[h]:mm', at = v => v ? L.mins(v) / 1440 : null;
  const dress = (row, fmts, o = {}) => fmts.forEach((f, i) => { const c = row.getCell(i + 1); c.border = box; c.alignment = { horizontal: i === o.left ? 'left' : 'center', vertical: 'middle' };
    c.font = { name: 'Yu Gothic', size: 11, bold: !!o.bold }; if (f) c.numFmt = f; if (o.fill) c.fill = tint(o.fill); });
  const page = { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 1, horizontalCentered: true };
  if (index) {
    const ws = wb.addWorksheet('月次一覧', { views: [{ state: 'frozen', ySplit: 1 }], pageSetup: { ...page, fitToHeight: 0 } }), { rows } = L.months(cards), fm = [null, null, '0"日"', T, '0.00', T, T, '0"日"', '0"件"'];
    ws.columns = [14, 20, 11, 12, 17, 10, 10, 11, 9].map(width => ({ width }));
    ws.addRow(L.monthTable([])[0]); dress(ws.getRow(1), fm, { fill: 'FFFBE3DB', bold: true });
    rows.forEach(({ c, t }, i) => { const n = i + 2; ws.addRow([`${c.y}年${c.m}月`, c.name, t.days, t.work / 1440, { formula: `D${n}*24`, result: t.work / 60 }, t.ot / 1440, t.night / 1440, t.miss, t.held]); dress(ws.getRow(n), fm); });
    const n = rows.length + 1, k = n + 1, { sum } = L.months(cards), s = (col, result) => ({ formula: `SUM(${col}2:${col}${n})`, result });
    ws.addRow(['合計', '', s('C', sum.days), s('D', sum.work / 1440), { formula: `D${k}*24`, result: sum.work / 60 }, s('F', sum.ot / 1440), s('G', sum.night / 1440), s('H', sum.miss), s('I', sum.held)]);
    dress(ws.getRow(k), fm, { fill: 'FFFBE3DB', bold: true });
  }
  for (const { c, t } of L.months(cards).rows) {
    const base = `${c.y}-${pad(c.m)} ${who(c)}`.replace(/[\\/?*[\]:']/g, ' ').slice(0, 27); let name = base;
    for (let i = 2; used.has(name); i++) name = `${base} ${i}`;
    used.add(name);
    const P = L.period(c.y, c.m, c.closing), end = 4 + P.length, fm = ['m/d', null, T, T, T, T, '0.00', T, T, null], day = p => p.date.replaceAll('-', '/');
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 4 }], pageSetup: page });
    ws.columns = [9, 6, 9, 9, 9, 11, 16, 9, 9, 28].map(width => ({ width }));
    ws.addRow([`${month(c)} 就業時間`]).font = { name: 'Yu Gothic', bold: true, size: 16 };
    ws.addRow([`氏名 ${who(c)}　　期間 ${day(P[0])}〜${day(P.at(-1))}`]).font = { name: 'Yu Gothic', size: 11 }; ws.addRow([$rule(c)]).font = { name: 'Yu Gothic', size: 9, color: { argb: 'FF7A5A50' } };
    ws.addRow(L.table(c)[0]); dress(ws.getRow(4), fm, { fill: 'FFFBE3DB', bold: true });
    P.forEach((p, i) => {
      const x = c.days[p.d], r = L.calc(x, c.rules), ok = r.state === 'ok', n = 5 + i;
      ws.addRow([new Date(p.date + 'T00:00:00Z'), WEEK[p.w], at(x?.in), at(x?.out), ...(ok ? [r.brk / 1440, r.work / 1440, { formula: `F${n}*24`, result: r.work / 60 }, r.ot / 1440, r.night / 1440] : [null, null, null, null, null]),
        [x?.note, r.state === 'miss' && '打刻もれ', r.state === 'hold' && '保留'].filter(Boolean).join('・')]);
      dress(ws.getRow(n), fm, { left: 9, fill: p.w % 6 ? '' : 'FFFDF3EF' });
    });
    const s = (col, v) => ({ formula: `SUM(${col}5:${col}${end})`, result: v / 1440 }), k = end + 1;
    ws.addRow(['合計', '', { formula: `COUNT(F5:F${end})`, result: t.days }, null, s('E', t.brk), s('F', t.work), { formula: `F${k}*24`, result: t.work / 60 }, s('H', t.ot), s('I', t.night), '']);
    dress(ws.getRow(k), [null, null, '0"日"', ...fm.slice(3)], { fill: 'FFFBE3DB', bold: true });
  }
  return wb;
}
const $rule = c => { const was = $('#rt').textContent; sums(c); const s = $('#rt').textContent; if (cur()) sums(cur()); return s || was; };
async function copy(text) {
  try { await navigator.clipboard.writeText(text); } catch {
    const t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0'; document.body.append(t); t.select(); const ok = document.execCommand('copy'); t.remove(); if (!ok) throw 0;
  }
}
async function send(kind, btn) {
  const m = S.tab === 'm', cards = m ? listed() : [cur()], c = cards[0], rows = m ? L.monthTable(cards) : L.table(c);
  const name = (m ? `就業時間_月次一覧_${today()}` : `就業時間_${c.y}-${pad(c.m)}_${L.squeeze(who(c))}`).replace(/[\\/:*?"<>|]/g, '');
  if (kind === 'copy') return copy(L.tsv(rows)).then(() => toast('コピーしました。Excelやスプレッドシートに貼り付けられます'), () => toast('この画面ではコピーできませんでした'));
  const was = btn.textContent; btn.disabled = true; btn.textContent = '準備しています…';
  try {
    const blob = kind === 'csv' ? new Blob([L.csv(rows)], { type: 'text/csv' }) : new Blob([await book(await excel(), cards, m).xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const held = cards.reduce((s, c) => s + L.total(c).held, 0); if (await give(`${name}.${kind}`, blob)) toast(held ? `保存しました。保留が${held}か所残っています` : '保存しました');
  } catch (e) { console.error(e); toast('ファイルを作れませんでした。「表をコピー」を使ってください'); } finally { btn.disabled = false; btn.textContent = was; }
}
for (const b of $$('[data-x]')) b.onclick = () => send(b.dataset.x, b);
$('#bs').onclick = () => give(`タイムカード集計_バックアップ_${today()}.json`, new Blob([JSON.stringify({ app: 'timecard', v: 1, cards: S.cards.filter(c => !c.demo) }, (k, v) => k === 'pic' ? undefined : v)], { type: 'application/json' })).then(ok => ok && toast('バックアップを保存しました'));
$('#bf').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const o = JSON.parse(await f.text()); if (o.app !== 'timecard' || !Array.isArray(o.cards)) throw 0;
    const ok = o.cards.filter(c => typeof c?.id === 'string' && +c.y > 1999 && +c.m >= 1 && +c.m <= 12 && c.days && typeof c.days === 'object'); mark(...ok.map(c => c.id)); let n = 0;
    for (const c of ok) { const i = S.cards.findIndex(x => x.id === c.id); if (i >= 0 && (S.cards[i].at || 0) >= (c.at || 0)) continue; const at = c.at, x = { closing: 31, name: '', ...c, rules: { ...L.RULES, ...c.rules } }; if (i < 0) S.cards.push(x); else S.cards[i] = x; save(x); x.at = at || x.at; n++; }
    draw(); toast(n ? `${n}つの表を読み込みました` : 'すべて、いまの表のほうが新しいので変えませんでした');
  } catch { toast('このファイルは、このアプリのバックアップではないようです'); }
};

// ---------- サンプルのカード（絵を描いて、本物と同じ手順で読み取る。3日ぶんは手書き） ----------
async function sampleCard() {
  const D = new Date(), last = new Date(D.getFullYear(), D.getMonth() - 1, 1), y = last.getFullYear(), m = last.getMonth() + 1, P = L.period(y, m, 31);
  const glyphs = `0123456789:${y}年${m}月分氏名見本花子有休タイムカード日出勤外出戻り退`;
  await Promise.all(['38px "TC Dot"', '700 30px "TC Gothic"', '600 40px "TC Pen"'].map(f => document.fonts.load(f, glyphs))).catch(() => {});
  const cv = document.createElement('canvas'), g = cv.getContext('2d');
  cv.width = 1240; cv.height = 2140; let s = 11; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647;
  const wood = g.createLinearGradient(0, 0, 1240, 2140); wood.addColorStop(0, '#a08a74'); wood.addColorStop(1, '#75614f'); g.fillStyle = wood; g.fillRect(0, 0, 1240, 2140);
  g.translate(620, 1070); g.rotate(-.014); g.translate(-470, -1000);
  g.fillStyle = 'rgba(40,24,14,.4)'; g.fillRect(14, 20, 940, 2000);
  g.beginPath(); g.moveTo(0, 0); g.lineTo(870, 0); g.lineTo(940, 70); g.lineTo(940, 2000); g.lineTo(0, 2000); g.closePath(); g.fillStyle = '#fbf5ea'; g.fill();
  const form = '#bd4327', X = [30, 140, 335, 525, 715, 910], y0 = 262, h = 54, put = (t, x, yy, font, color, al = 'center') => { g.font = font; g.fillStyle = color; g.textAlign = al; g.textBaseline = 'middle'; g.fillText(t, x, yy); };
  put('タイムカード', 40, 60, '700 44px "TC Gothic",sans-serif', form, 'left'); put(`${y}年 ${m}月分`, 560, 62, '700 36px "TC Gothic",sans-serif', form, 'left');
  put('氏名', 40, 148, '30px "TC Gothic",sans-serif', form, 'left'); put('見本 花子', 150, 144, '600 52px "TC Pen",cursive', '#2b2a2a', 'left');
  g.strokeStyle = form; g.lineWidth = 2; g.beginPath(); g.moveTo(130, 184); g.lineTo(520, 184);
  for (let i = 0; i <= P.length + 1; i++) { const yy = i ? y0 + (i - 1) * h : y0 - 46; g.moveTo(X[0], yy); g.lineTo(X[5], yy); }
  for (const x of X) { g.moveTo(x, y0 - 46); g.lineTo(x, y0 + P.length * h); } g.stroke();
  ['日', '出勤', '外出', '戻り', '退勤'].forEach((t, i) => put(t, (X[i] + X[i + 1]) / 2, y0 - 22, '26px "TC Gothic",sans-serif', form));
  const write = (t, k, yy) => { g.save(); g.translate((X[k] + X[k + 1]) / 2 + rnd() * 10 - 5, yy + rnd() * 6 - 3); g.rotate(-.05 + rnd() * .04); put(t, 0, 0, '600 46px "TC Pen",cursive', '#2b2a2a'); g.restore(); };
  const stamp = (t, k, yy) => { g.save(); g.translate((X[k] + X[k + 1]) / 2 + rnd() * 14 - 7, yy + rnd() * 8 - 4); g.rotate(rnd() * .03 - .015); g.globalAlpha = .72 + rnd() * .28; put(t, 0, 0, '40px "TC Dot",monospace', '#34348c'); g.restore(); };
  let n = 0;
  for (const { d, w } of P) {
    const yy = y0 + (d - 1) * h + h / 2; put(d, 85, yy, '700 30px "TC Gothic",sans-serif', form);
    if (w % 6 === 0) continue;
    n++;
    if (n === 6) { put('有休', 430, yy, '600 40px "TC Pen",cursive', '#2b2a2a'); continue; }
    const at = (H, M) => `${H}:${pad(M)}`, hour = [18, 18, 19, 18, 20][n % 5];
    const mark = n % 8 === 3 ? write : stamp; mark(at(8, 48 + Math.floor(rnd() * 11)), 1, yy);
    if (n % 4 === 1) { stamp(at(12, Math.floor(rnd() * 5)), 2, yy); stamp(at(12, 54 + Math.floor(rnd() * 6)), 3, yy); }
    if (n === 9) continue;
    const t = at(hour, Math.floor(rnd() * 48)); mark(t, 4, yy);
    if (n === 13) stamp(t.replace(/\d$/, x => (+x + 3) % 10), 4, yy + 3);
  }
  return new File([await toBlob(cv, .9)], 'sample.jpg', { type: 'image/jpeg' });
}
$('#demo').onclick = async () => { warm(); take([await sampleCard()], { demo: true }); };

// ---------- はじまり ----------
draw(); load();
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
