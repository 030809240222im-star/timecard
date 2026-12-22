// 就業時間の計算 (js/logic.js) の試験
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../js/logic.js', import.meta.url), 'utf8');
const code = html;
const L = new Function(code + '\nreturn L')();
const R = (o = {}) => ({ ...L.RULES, ...o });
const eq = assert.deepEqual;

// ---- 時刻の入力 ----
test('時刻: コロン付き・数字だけ・全角・漢字を同じ形にそろえる', () => {
  for (const [a, b] of [['8:55', '8:55'], ['0855', '8:55'], ['855', '8:55'], ['１８：０３', '18:03'], ['18.03', '18:03'],
    ['8時5分', '8:05'], ['8時', '8:00'], ['9', '9:00'], ['25:30', '25:30'], ['2530', '25:30'], [' 08:05 ', '8:05'], ['', '']])
    assert.equal(L.time(a), b, a);
});
test('時刻: ありえない値は null', () => {
  for (const a of ['12:60', '49:00', 'abc', '8:5:1', '12345']) assert.equal(L.time(a), null, a);
});
test('休憩の入力: 2桁までは分、3桁以上やコロン付きは時:分', () => {
  for (const [a, b] of [['60', 60], ['45', 45], ['90', 90], ['1:00', 60], ['100', 60], ['0:45', 45], ['0', 0], ['1', 60], ['', ''], ['x', null]])
    assert.equal(L.span(a), b, a);
});
test('時間の表示', () => {
  assert.equal(L.hm(0), '0:00'); assert.equal(L.hm(485), '8:05'); assert.equal(L.hm(10110), '168:30');
  assert.equal(L.dec(10110), '168.50'); assert.equal(L.dec(488), '8.13');
});

// ---- 締め日と期間 ----
test('期間: 月末締め', () => {
  const p = L.period(2026, 12, 31);
  assert.equal(p.length, 31);
  eq([p[0].date, p[0].w, p.at(-1).date, p.at(-1).w], ['2026-12-01', 2, '2026-12-31', 4]);
  assert.equal(L.period(2027, 2, 31).length, 28);
  assert.equal(L.period(2028, 2, 31).length, 29);
});
test('期間: 20日締めは前月21日から当月20日、年もまたぐ', () => {
  const p = L.period(2026, 12, 20);
  eq([p[0].date, p.at(-1).date, p.length], ['2026-11-21', '2026-12-20', 30]);
  assert.equal(L.period(2027, 1, 15)[0].date, '2026-12-16');
  const q = L.period(2027, 3, 28);
  eq([q[0].date, q.at(-1).date], ['2027-03-01', '2027-03-28']);
});

// ---- 打刻の並び → 出勤・退勤・休憩 ----
test('打刻: 2回・4回・6回', () => {
  eq(L.reduce([['8:55', '18:03']]), { in: '8:55', out: '18:03', mid: [], gap: false });
  eq(L.reduce([['8:55', '12:01'], ['12:58', '18:03']]), { in: '8:55', out: '18:03', mid: [['12:01', '12:58']], gap: false });
  eq(L.reduce([['8:55', '12:01'], ['12:58', '17:00'], ['17:30', '20:10']]),
    { in: '8:55', out: '20:10', mid: [['12:01', '12:58'], ['17:00', '17:30']], gap: false });
});
test('打刻: 朝の入と夕の退が別の列にあっても1日とみなす', () =>
  eq(L.reduce([['8:55', null], [null, '18:03']]), { in: '8:55', out: '18:03', mid: [], gap: false }));
test('打刻: 片方だけの日', () => {
  eq(L.reduce([[null, '18:03']]), { in: '', out: '18:03', mid: [], gap: false });
  eq(L.reduce([['8:55', '12:01'], ['12:58', null]]), { in: '8:55', out: '', mid: [['12:01', '12:58']], gap: false });
  eq(L.reduce([]), { in: '', out: '', mid: [], gap: false });
});
test('打刻: 昼の片方だけ抜けていれば gap で知らせる', () =>
  eq(L.reduce([['8:55', null], ['12:58', '18:03']]), { in: '8:55', out: '18:03', mid: [], gap: true }));

// ---- 1日の計算 ----
const day = (i, o, x = {}) => ({ in: i, out: o, mid: [], brk: null, ...x });
const pick = (r, ...k) => k.map(x => r[x]);
test('標準: 9:00-18:00 は休憩60分を引いて8時間', () =>
  eq(pick(L.calc(day('9:00', '18:00'), R()), 'state', 'work', 'brk', 'how', 'ot', 'night'), ['ok', 480, 60, 'rule', 0, 0]));
test('標準: 8:55-18:03 は8時間8分、残業8分', () =>
  eq(pick(L.calc(day('8:55', '18:03'), R()), 'work', 'ot'), [488, 8]));
test('標準: 6時間ちょうどまでは休憩を引かない', () => {
  eq(pick(L.calc(day('10:00', '16:00'), R()), 'work', 'brk'), [360, 0]);
  eq(pick(L.calc(day('10:00', '16:01'), R()), 'work', 'brk'), [301, 60]);
});
test('休憩の打刻があればそれを使い、自動の休憩は重ねて引かない', () =>
  eq(pick(L.calc(day('8:55', '18:03', { mid: [['12:01', '12:58']] }), R()), 'work', 'brk', 'how'), [491, 57, 'punch']));
test('手で入れた休憩がいちばん優先', () =>
  eq(pick(L.calc(day('8:55', '18:03', { mid: [['12:01', '12:58']], brk: 45 }), R()), 'work', 'brk', 'how'), [503, 45, 'hand']));
test('手で休憩0分にもできる', () =>
  eq(pick(L.calc(day('9:00', '18:00', { brk: 0 }), R()), 'work', 'brk'), [540, 0]));
test('夜勤: 22:00-7:00 は日をまたぐ。深夜は22時から5時の7時間', () =>
  eq(pick(L.calc(day('22:00', '7:00'), R()), 'work', 'night'), [480, 420]));
test('25:30 のような書き方', () =>
  eq(pick(L.calc(day('17:00', '25:30'), R()), 'work', 'night'), [450, 210]));
test('早朝4時からの1時間も深夜', () =>
  assert.equal(L.calc(day('4:00', '13:00'), R()).night, 60));
test('深夜の休憩の打刻は深夜時間から除く', () =>
  eq(pick(L.calc(day('20:00', '5:00', { mid: [['0:00', '1:00']] }), R()), 'work', 'brk', 'night'), [480, 60, 360]));
test('打刻が片方だけなら計算せず miss', () => {
  eq(pick(L.calc(day('8:55', ''), R()), 'state', 'work'), ['miss', 0]);
  eq(pick(L.calc(day('', '18:00'), R()), 'state', 'work'), ['miss', 0]);
});
test('打刻のない日は off', () => {
  assert.equal(L.calc(day('', '', { note: '有休' }), R()).state, 'off');
  assert.equal(L.calc(undefined, R()).state, 'off');
});
test('始業時刻より早い出勤は始業から数える。遅い出勤はそのまま', () => {
  assert.equal(L.calc(day('8:40', '18:00'), R({ start: '9:00' })).work, 480);
  assert.equal(L.calc(day('9:10', '18:00'), R({ start: '9:00' })).work, 470);
});
test('始業前に終わった早朝だけの勤務は、始業時刻の影響を受けない', () =>
  assert.equal(L.calc(day('5:00', '8:00'), R({ start: '9:00' })).work, 180));
test('端数15分: 出勤は切り上げ、退勤は切り捨て', () => {
  assert.equal(L.calc(day('8:55', '18:03'), R({ unit: 15 })).work, 480);
  eq(pick(L.calc(day('8:55', '18:03', { mid: [['12:01', '12:58']] }), R({ unit: 15 })), 'work', 'brk'), [480, 60]);
});
test('休憩ルール: 法律の最低時間', () => {
  const w = (i, o) => pick(L.calc(day(i, o), R({ bk: 'law' })), 'work', 'brk');
  eq(w('9:00', '15:00'), [360, 0]);
  eq(w('9:00', '15:30'), [345, 45]);
  eq(w('9:00', '17:45'), [480, 45]);
  eq(w('9:00', '17:46'), [466, 60]);
});
test('休憩ルール: 毎日固定・引かない', () => {
  assert.equal(L.calc(day('9:00', '13:00'), R({ bk: 'fixed', bm: 30 })).work, 210);
  assert.equal(L.calc(day('9:00', '18:00'), R({ bk: 'none' })).work, 540);
});
test('残業の基準を7時間30分にできる', () =>
  assert.equal(L.calc(day('9:00', '18:00'), R({ std: 450 })).ot, 30));
test('休憩が滞在時間より長くてもマイナスにならない', () =>
  assert.equal(L.calc(day('9:00', '9:30', { brk: 60 }), R()).work, 0));
test('同じ分に2回押しただけなら0分', () =>
  assert.equal(L.calc(day('9:00', '9:00'), R()).work, 0));

// ---- 月の合計 ----
const card = (o = {}) => ({ id: 'a', name: '山田 太郎', y: 2026, m: 12, closing: 31, rules: R(), days: {}, ...o });
test('月合計: 日数・就業・残業・深夜・打刻もれ', () => {
  const t = L.total(card({ days: { 1: day('9:00', '18:00'), 2: day('8:55', '18:03'), 3: day('8:50', ''), 4: day('', '', { note: '有休' }), 5: day('13:00', '23:00') } }));
  eq(pick(t, 'days', 'work', 'ot', 'night', 'miss'), [3, 480 + 488 + 540, 8 + 60, 60, 1]);
});
test('月合計: その月にない日は数えず、lost で知らせる', () => {
  const t = L.total(card({ m: 11, days: { 30: day('9:00', '18:00'), 31: day('9:00', '18:00') } }));
  eq(pick(t, 'days', 'work'), [1, 480]); eq(t.lost, [31]);
});

// ---- いつもと違う時刻 ----
test('いつもの時刻から大きく外れた打刻を見つける（8→3 の読み違いなど）', () => {
  const days = {}; for (let d = 1; d <= 10; d++) days[d] = day(`8:5${d % 10}`, '18:05');
  days[11] = day('3:55', '18:02'); days[12] = day('8:52', '13:03');
  const o = L.odd(card({ days }));
  eq(Object.keys(o), ['11', '12']); assert.match(o[11].in, /早い/); assert.match(o[12].out, /早い/);
});
test('シフト勤務のように時刻がばらばらなら指摘しない', () => {
  const days = {}; ['6:00', '9:00', '13:00', '6:10', '22:00', '13:05', '9:10', '6:05'].forEach((t, i) => days[i + 1] = day(t, t.replace(/^\d+/, h => (+h + 8) % 24)));
  eq(L.odd(card({ days })), {});
});

// ---- 月の推定 ----
test('月の推定: 年がなければ、もう始まっているいちばん新しい年', () => {
  eq(L.month({ y: null, m: 12, closing: 31, days: {} }, '2026-12-22'), { y: 2026, m: 12, sure: true });
  eq(L.month({ y: null, m: 12, closing: 31, days: {} }, '2027-01-10'), { y: 2026, m: 12, sure: true });
  eq(L.month({ y: null, m: 1, closing: 20, days: {} }, '2026-12-22'), { y: 2027, m: 1, sure: true });
});
test('月の推定: 月もなければ、打刻がすべて過去になるいちばん新しい月。確認が必要', () => {
  eq(L.month({ y: null, m: null, closing: 31, days: { 3: {}, 21: {} } }, '2026-12-22'), { y: 2026, m: 12, sure: false });
  eq(L.month({ y: null, m: null, closing: 31, days: { 3: {}, 30: {} } }, '2026-12-22'), { y: 2026, m: 11, sure: false });
  eq(L.month({ y: null, m: null, closing: 31, days: { 31: {} } }, '2027-01-05'), { y: 2026, m: 12, sure: false });
});

// ---- 取り込み ----
const read = (o = {}) => ({ photo: 1, name: '山田太郎', y: 2026, m: 12, closing: 31, days: {}, ...o });
const ctx = { today: '2026-12-22', closing: 31, rules: L.RULES };
test('取り込み: 表と裏は1つの表になる', () => {
  const cards = [];
  L.merge(cards, [read({ days: { 1: day('9:00', '18:00') } }), read({ photo: 2, name: '山田 太郎', days: { 16: day('9:00', '18:00') } })], ctx);
  assert.equal(cards.length, 1); eq(Object.keys(cards[0].days), ['1', '16']);
});
test('取り込み: 手で直した日は読み直しても残す', () => {
  const cards = [card({ days: { 1: day('9:00', '19:00', { ed: { out: 1 } }), 2: day('9:00', '18:00') } })];
  const r = L.merge(cards, [read({ days: { 1: day('9:00', '18:00'), 2: day('9:05', '18:00') } })], ctx);
  eq([cards.length, cards[0].days[1].out, cards[0].days[2].in], [1, '19:00', '9:05']);
  eq(r.ids, ['a']);
});
test('取り込み: 氏名が違えば別の表', () => {
  const cards = [];
  L.merge(cards, [read({ days: { 1: day('9:00', '18:00') } }), read({ name: '鈴木花子', days: { 1: day('9:00', '18:00') } })], ctx);
  eq(cards.map(c => c.name), ['山田太郎', '鈴木花子']);
});
test('取り込み: 氏名がない裏面は、直前の写真の続きとしてつなぐ', () => {
  const cards = [];
  L.merge(cards, [read({ photo: 1, days: { 1: day('9:00', '18:00') } }), read({ photo: 2, name: '', y: null, m: null, closing: null, days: { 17: day('9:00', '18:00') } })], ctx);
  assert.equal(cards.length, 1); eq(Object.keys(cards[0].days), ['1', '17']);
});
test('取り込み: 氏名のない別人のカード（同じ日に違う時刻）は混ぜない', () => {
  const cards = [];
  L.merge(cards, [read({ photo: 1, name: '', days: { 1: day('9:00', '18:00') } }), read({ photo: 2, name: '', days: { 1: day('13:00', '22:00') } })], ctx);
  assert.equal(cards.length, 2);
});
test('取り込み: 同じ人の前の月の計算ルールを引き継ぐ', () => {
  const cards = [card({ id: 'n', m: 11, closing: 20, rules: R({ unit: 15, std: 450 }) })];
  L.merge(cards, [read({ closing: null, days: { 1: day('9:00', '18:00') } })], ctx);
  eq([cards[1].rules.unit, cards[1].rules.std, cards[1].closing], [15, 450, 20]);
});
test('取り込み: 月が分からない写真には印を付ける', () => {
  const cards = [];
  L.merge(cards, [read({ y: null, m: null, days: { 1: day('9:00', '18:00') } })], ctx);
  eq([cards[0].y, cards[0].m, cards[0].ask], [2026, 12, true]);
});
test('取り込み: 打刻が1日もないカードは作らない', () => {
  const cards = [];
  L.merge(cards, [read()], ctx);
  assert.equal(cards.length, 0);
});

// ---- 書き出し ----
test('書き出し: 1日1行と合計行', () => {
  const rows = L.table(card({ days: { 1: day('8:55', '18:03', { note: '直行, "会議"' }), 3: day('8:50', '') } }));
  eq(rows[0], ['日付', '曜日', '出勤', '退勤', '休憩', '就業時間', '就業時間(10進)', '残業', '深夜', '備考']);
  eq(rows[1], ['2026/12/01', '火', '8:55', '18:03', '1:00', '8:08', '8.13', '0:08', '0:00', '直行, "会議"']);
  eq(rows[2], ['2026/12/02', '水', '', '', '', '', '', '', '', '']);
  eq(rows[3].slice(2), ['8:50', '', '', '', '', '', '', '打刻もれ']);
  eq(rows.at(-1), ['合計', '1日', '', '', '1:00', '8:08', '8.13', '0:08', '0:00', '']);
  assert.equal(rows.length, 33);
});
test('書き出し: CSV はExcelで文字化けせず、数式にもならない', () => {
  const s = L.csv([['a', 'b,c', '"d"', '=1+1', '-', '8:55']]);
  assert.equal(s, '\ufeffa,"b,c","""d""",\'=1+1,-,8:55\r\n');
});

// ---- 読み取り結果の点検（追加） ----
test('取り込み: 滞在16時間以上は要確認にする', () => {
  const cards = [];
  L.merge(cards, [read({ days: { 1: day('8:00', '7:30', { chk: {} }), 2: day('9:00', '18:00', { chk: {} }) } })], ctx);
  assert.match(cards[0].days[1].chk.out, /16時間/); eq(cards[0].days[2].chk, {});
});
test('取り込み: サンプルは本物の表と混ざらない', () => {
  const cards = [card({ name: '見本 花子', days: { 1: day('9:00', '18:00') } })];
  L.merge(cards, [read({ name: '見本 花子', days: { 2: day('9:00', '18:00') } })], { ...ctx, demo: true });
  eq(cards.map(c => !!c.demo), [false, true]);
  L.merge(cards, [read({ name: '見本 花子', days: { 3: day('9:00', '18:00') } })], ctx);
  eq(cards.map(c => Object.keys(c.days)), [['1', '3'], ['2']]);
});
test('取り込み: 読み直しは、氏名や月を直したあとの表にも戻せる', () => {
  const cards = [card({ name: '山田 次郎', m: 10, days: { 1: day('9:00', '18:00') } })];
  const r = L.merge(cards, [read({ days: { 1: day('9:05', '18:00') } })], { ...ctx, into: () => cards[0] });
  eq([cards.length, cards[0].name, cards[0].m, cards[0].days[1].in, r.ids], [1, '山田 次郎', 10, '9:05', ['a']]);
});
test.skip('返事: 打刻もれと、順番の合わない休憩は要確認', () => {
  const r = L.parse('{"card":{}}\n{"d":1,"p":[["8:55","?"]]}\n{"d":2,"p":[["8:55",null]]}\n{"d":3,"p":[["8:55","19:01"],["12:58","18:03"]]}\n{"d":4,"p":[["22:00","1:00"],["2:00","7:00"]]}', true).cards[0].days;
  assert.match(r[1].chk.out, /読み取れない/); assert.match(r[2].chk.out, /ありません/); assert.match(r[3].chk.brk, /順番/); eq(r[4].chk, {});
});
test('まとめる: 2つの表を1つに。手で直した日を優先する', () => {
  const a = card({ days: { 1: day('9:00', '18:00'), 2: day('9:00', '18:00') } });
  const b = card({ id: 'b', days: { 2: day('9:00', '19:00', { ed: { out: 1 } }), 16: day('9:00', '18:00') } });
  L.join(a, b);
  eq(Object.keys(a.days), ['1', '2', '16']); assert.equal(a.days[2].out, '19:00');
});
test('月次の一覧: 新しい月から、同じ月は氏名順。合計つき', () => {
  const list = [card({ id: 'x', m: 11, days: { 2: day('9:00', '18:00') } }), card({ id: 'z', name: '鈴木 花子', days: { 1: day('9:00', '19:00') } }), card({ id: 'y', name: '佐藤 一', days: { 1: day('9:00', '18:00') } })];
  const m = L.months(list);
  eq(m.rows.map(r => r.c.id), ['y', 'z', 'x']); eq([m.sum.days, m.sum.work, m.sum.ot], [3, 480 + 540 + 480, 60]);
  eq(L.monthTable(list)[1], ['2026年12月', '佐藤 一', '1', '8:00', '8.00', '0:00', '0:00', '0', '0']);
  eq(L.monthTable(list).at(-1).slice(0, 4), ['合計', '', '3', '25:00']);
});
test.skip('返事: 表と裏の写真番号を両方おぼえる', () => {
  eq(L.parse('{"card":{"photo":[1,2]}}\n{"card":{"photo":2}}\n{"card":{}}', true).cards.map(c => c.photos), [[1, 2], [2], [1]]);
});
test('取り込み: どの写真がどの表になったかを返す', () => {
  const cards = [];
  const r = L.merge(cards, [{ ...read({ days: { 1: day('9:00', '18:00') } }), photos: [1, 2] }, { ...read({ name: '', y: null, m: null, days: { 20: day('9:00', '18:00') } }), photos: [3] }], ctx);
  assert.equal(cards.length, 1);
  eq(r.from, [{ photos: [1, 2], id: cards[0].id, name: '山田太郎' }, { photos: [3], id: cards[0].id, name: '' }]);
});
test('書き出し: 貼り付け用も数式にならない', () => assert.equal(L.tsv([['a', '=1'], ['8:55', '-']]), "a\t'=1\n8:55\t-"));

// ---- 夜勤: 退勤が翌日の行に印字されるカード ----
const scan = (o = {}) => L.fromScan({ name: '夜勤太郎', y: 2026, m: 11, first: 1, days: [], ...o }, o.photo ?? 1);
const got = lines => { const cards = []; L.merge(cards, [scan({ days: lines })], ctx); return cards[0]; };
test('夜勤: 翌日の行の退勤を、前の日の出勤につなぐ', () => {
  const c = got([{ d: 5, p: [['22:00', null]] }, { d: 6, p: [[null, '7:00'], ['22:05', null]] }, { d: 7, p: [[null, '7:02']] }]);
  eq(Object.keys(c.days), ['5', '6']);
  eq([c.days[5].in, c.days[5].out, c.days[6].in, c.days[6].out], ['22:00', '7:00', '22:05', '7:02']);
  eq([c.days[5].chk, c.days[6].chk], [{}, {}]);
  eq(pick(L.total(c), 'days', 'work', 'miss'), [2, 480 + 477, 0]);
});
test('夜勤: 月はじめの行にある前月分の退勤は、その日の出勤のじゃまをしない', () => {
  const c = got([{ d: 1, p: [[null, '7:00'], ['22:00', null]] }, { d: 2, p: [[null, '7:05']] }]);
  eq([c.days[1].in, c.days[1].out, Object.keys(c.days)], ['22:00', '7:05', ['1']]);
});
test('夜勤: 退勤だけの行は、つないだら消える', () => {
  const c = got([{ d: 5, p: [['22:00', null]] }, { d: 6, p: [[null, '7:00']] }]);
  eq(Object.keys(c.days), ['5']); eq([c.days[5].out, c.days[5].chk], ['7:00', {}]);
});
test('夜勤ではない朝の打刻忘れは、前の日につながない', () => {
  const c = got([{ d: 5, p: [['9:00', '18:00']] }, { d: 6, p: [[null, '12:01'], ['12:58', '18:03']] }]);
  eq([c.days[6].in, c.days[6].out, c.days[6].mid], ['', '18:03', [['12:01', '12:58']]]); assert.ok(c.days[6].chk.in);
});
test('退勤忘れと翌日の出勤忘れが続いても、33時間勤務にはしない', () => {
  const c = got([{ d: 5, p: [['8:55', null]] }, { d: 6, p: [[null, '18:05']] }]);
  eq([c.days[5].out, c.days[6].out], ['', '18:05']); assert.equal(L.total(c).miss, 2);
});
test('夜勤: 裏面をあとから読み込んでも、15日と16日がつながる', () => {
  const cards = [], one = d => [scan({ days: [d] })];
  L.merge(cards, one({ d: 15, p: [['22:00', null]] }), ctx); L.merge(cards, one({ d: 16, p: [[null, '7:00']] }), ctx);
  eq([cards.length, cards[0].days[15].out, Object.keys(cards[0].days)], [1, '7:00', ['15']]);
});

// ---- 保留: 読み取りに自信がない打刻は、値を入れずに本人の入力を待つ ----
const cell = (t, role, o = {}) => ({ t, role, hold: false, sure: .99, alt: [t], ...o });
const D1 = (o = {}) => ({ d: 3, p: [['8:55', '18:03']], brk: null, note: '', cells: [cell('8:55', 'i'), cell('18:03', 'o')], ...o });
test('保留: 自信のない退勤は空のまま、候補だけ残す', () => {
  const x = scan({ days: [D1({ cells: [cell('8:55', 'i'), cell('18:03', 'o', { hold: true, alt: ['18:03', '18:08'], img: 'data:x' })] })] }).days[3];
  eq([x.in, x.out], ['8:55', '']); eq(x.hold, { out: { alt: ['18:03', '18:08'], img: 'data:x' } }); eq(x.chk, {});
});
test('保留: その日は計算に入れず、件数を知らせる', () => {
  const h = day('8:55', '', { hold: { out: { alt: ['18:03'] } } });
  eq(pick(L.calc(h, R()), 'state', 'work'), ['hold', 0]);
  const t = L.total(card({ days: { 1: day('9:00', '18:00'), 2: h, 3: day('8:50', '') } }));
  eq(pick(t, 'days', 'work', 'miss', 'hold'), [1, 480, 1, 1]);
});
test('保留: 昼の打刻が読めなければ、休憩を保留にして候補の分数を出す', () => {
  const x = scan({ days: [D1({ p: [['8:55', '12:01'], ['12:58', '18:03']], cells: [cell('8:55', 'i'), cell('12:01', 'o', { hold: true, alt: ['12:01', '12:07'], img: 'a' }), cell('12:58', 'i', { img: 'b' }), cell('18:03', 'o')] })] }).days[3];
  eq([x.in, x.out, x.mid], ['8:55', '18:03', []]); eq(x.hold.brk, { alt: [57, 51], img: ['a', 'b'] });
  assert.equal(L.calc(x, R()).state, 'hold');
});
test('保留: まったく読めないときは候補なし', () => {
  const x = scan({ days: [{ d: 3, p: [['8:55', null]], cells: [cell('8:55', 'i'), cell(null, 'o', { hold: true, alt: [], img: 'z' })] }] }).days[3];
  eq([x.in, x.out, x.hold], ['8:55', '', { out: { alt: [], img: 'z' } }]);
});
test('保留: 入力すると解けて、計算に入る', () => {
  const x = day('8:55', '', { hold: { out: { alt: ['18:03'] } } });
  L.settle(x, 'out', '18:08'); eq([x.out, x.hold, L.calc(x, R()).state], ['18:08', undefined, 'ok']);
  const y = day('8:55', '18:00', { hold: { brk: { alt: [57] } } }); L.settle(y, 'brk', 45); eq([y.brk, y.hold, L.calc(y, R()).work], [45, undefined, 500]);
});
test('保留: 「打刻なし」で解くと、打刻もれか休みになる', () => {
  const x = day('8:55', '', { hold: { out: { alt: [] } } }); L.settle(x, 'out', ''); eq([x.hold, L.calc(x, R()).state], [undefined, 'miss']);
  const y = day('8:55', '18:00', { hold: { brk: { alt: [] } } }); L.settle(y, 'brk', null); eq(pick(L.calc(y, R()), 'state', 'brk', 'how'), ['ok', 60, 'rule']);
});
test('保留: 書き出しでは空欄にして、備考に保留と書く', () => {
  const r = L.table(card({ days: { 1: day('8:55', '', { hold: { out: { alt: ['18:03'] } }, note: '直行' }) } }))[1];
  eq(r.slice(2), ['8:55', '', '', '', '', '', '', '直行・保留']);
});
test('保留: 月次の一覧にも件数が出る', () => eq(L.monthTable([card({ days: { 1: day('8:55', '', { hold: { out: { alt: [] } } }) } })])[0].at(-1), '保留'));
test('保留: 読み直しても、手で入れた日は変えない', () => {
  const cards = [card({ days: { 3: day('8:55', '18:08', { ed: { out: 1 } }) } })];
  L.merge(cards, [{ ...scan({ name: '山田太郎', m: 12, days: [D1({ cells: [cell('8:55', 'i'), cell('18:03', 'o', { hold: true })] })] }) }], ctx);
  eq([cards[0].days[3].out, cards[0].days[3].hold], ['18:08', undefined]);
});
test('夜勤: 翌日の行の退勤が保留なら、つないだ先を保留にする', () => {
  const c = got([{ d: 5, p: [['22:00', null]], cells: [cell('22:00', 'i')] }, { d: 6, p: [[null, '7:00']], cells: [cell('7:00', 'o', { hold: true, alt: ['7:00', '7:06'], img: 'q' })] }]);
  eq(Object.keys(c.days), ['5']); eq([c.days[5].out, c.days[5].hold], ['', { out: { alt: ['7:00', '7:06'], img: 'q' } }]);
});
// ---- 裏面のつなぎ方・氏名 ----
const half = (o, ds) => ({ ...read({ days: Object.fromEntries(ds.map(d => [d, day('9:00', '18:00')])) }), ...o });
test('取り込み: 氏名か月のどちらかしか写っていない裏面も、直前の表の続きにする', () => {
  for (const back of [{ name: '', m: 12, y: 2026 }, { name: '山田 太郎', m: null, y: null, closing: null }]) {
    const cards = []; L.merge(cards, [half({ photo: 1 }, [1, 2]), half({ photo: 2, ...back }, [16, 17])], ctx);
    eq([cards.length, Object.keys(cards[0].days), cards[0].m], [1, ['1', '2', '16', '17'], 12]);
  }
});
test('取り込み: 直前の写真と月や人が食い違えば、つながない', () => {
  for (const back of [{ name: '', m: 11 }, { name: '鈴木 一郎', m: null, y: null }]) {
    const cards = []; L.merge(cards, [half({ photo: 1 }, [1, 2]), half({ photo: 2, ...back }, [16, 17])], ctx); assert.equal(cards.length, 2);
  }
});
test('氏名: 1文字だけの読み違いは、前に使った氏名に合わせる', () => {
  const names = ['山田 太郎', '佐藤 花子', '林 健'];
  eq([L.nearName('山囲太郎', names), L.nearName('佐藤花子', names), L.nearName('林建', names), L.nearName('高橋健', names)], ['山田 太郎', '佐藤 花子', '林建', '高橋健']);
  assert.equal(L.nearName('山囲太郎', ['山田 太郎', '山岡 太郎']), '山囲太郎');
});

test('保留: 片づけたあとに、切り抜きの画像を残さない', () => {
  const cards = [], c = (t, role, o = {}) => cell(t, role, { img: 'data:image', ...o });
  L.merge(cards, [scan({ days: [{ d: 6, p: [], cells: [c('12:01', 'o', { hold: true }), c('12:58', 'i'), c('18:03', 'o', { hold: true })] }] })], ctx);
  const x = cards[0].days[6]; assert.ok(!JSON.stringify(x.lead).includes('data:image')); L.settle(x, 'out', '18:03'); if (x.hold?.brk) L.settle(x, 'brk', 57);
  assert.ok(!JSON.stringify(x).includes('data:image'));
});

test('休憩の欄だけが読めない日は、休憩を保留にして候補と切り抜きを出す', () => {
  const c = L.fromScan({ y: 2026, m: 10, name: '', first: 1, days: [{ d: 1, cells: [{ t: '9:00', role: 'i' }, { t: '18:00', role: 'o' }], brk: null, rest: { hold: true, alt: [60, 66], img: 'data:x', why: 'far' }, note: '' }] }, 1), x = c.days[1];
  assert.deepEqual([x.in, x.out], ['9:00', '18:00']);
  assert.deepEqual(x.hold, { brk: { alt: [60, 66], img: ['data:x'], why: 'far' } });
  L.settle(x, 'brk', 45); assert.equal(x.hold, undefined); assert.equal(x.brk, 45);
});

test('見くらべ: 切り抜きが、出勤・退勤・休憩のそれぞれについてくる', () => {
  const x = scan({ days: [D1({ cells: [cell('8:55', 'i', { pic: 'a' }), cell('12:01', 'o', { pic: 'b' }), cell('12:58', 'i', { pic: 'c' }), cell('18:03', 'o', { pic: 'd' })] })] }).days[3];
  eq(x.pic, { in: ['a'], out: ['d'], brk: ['b', 'c'] });
  const y = scan({ days: [D1({ cells: [cell('8:55', 'i', { pic: 'a' }), cell('18:03', 'o', { pic: 'd' })], brk: 45, rest: { hold: false, alt: [45], pic: 'r' } })] }).days[3];
  eq([y.pic, y.brk, y.hold], [{ in: ['a'], out: ['d'], brk: ['r'] }, 45, undefined]);
  eq(scan({ days: [D1({ cells: [cell('8:55', 'i'), cell('18:03', 'o')] })] }).days[3].pic, undefined);
});
test('見くらべ: 翌日の行に印字された夜勤の退勤は、切り抜きも前の日へ移る', () => {
  const cards = []; L.merge(cards, [scan({ name: '夜勤太郎', y: 2026, m: 10, first: 1, days: [
    { d: 1, cells: [cell('22:00', 'i', { pic: 'a' })] }, { d: 2, cells: [cell('6:02', 'o', { pic: 'b' }), cell('21:58', 'i', { pic: 'c' })] }, { d: 3, cells: [cell('6:01', 'o', { pic: 'e' })] }] })], { today: '2026-12-22', closing: 31, rules: L.RULES });
  const D = cards[0].days; eq([D[1].out, D[1].pic, D[2].in, D[2].out, D[2].pic, D[3]], ['6:02', { in: ['a'], out: ['b'] }, '21:58', '6:01', { in: ['c'], out: ['e'] }, undefined]);
});
test('保留: ほかの日と大きく違うなどの理由がついてくる', () => {
  eq(scan({ days: [D1({ cells: [cell('1:23', 'i', { hold: true, alt: ['1:23', '8:23'], why: 'far' }), cell('18:03', 'o')] })] }).days[3].hold, { in: { alt: ['1:23', '8:23'], why: 'far' } });
});
