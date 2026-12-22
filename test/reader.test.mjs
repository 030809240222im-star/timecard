// 行と列の割り出し (js/reader.js) の試験。写真や読み取り部品は使わない
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const R = new Function(readFileSync(new URL('../js/reader.js', import.meta.url), 'utf8') + '\nreturn Reader')();
const num = (v, y) => ({ text: String(v), cu: 0, cv: y, h: 60, w: 70, conf: .99 });

test('日付の数字が下の端で続けて読めなくても、その下の行が1つに重ならない', () => {
  const D = R.dayColumn(Array.from({ length: 27 }, (_, i) => num(i + 1, (i + 1) * 100)), 3000);
  for (const r of [28, 29, 30, 31]) assert.ok(Math.abs(D.row(r * 100) - r) < .05, `${r}行目が ${D.row(r * 100)}`);
});
test('上の端でも同じ', () => {
  const D = R.dayColumn(Array.from({ length: 26 }, (_, i) => num(i + 6, (i + 6) * 100)), 3000);
  for (const r of [1, 2, 3, 4, 5]) assert.ok(Math.abs(D.row(r * 100) - r) < .05, `${r}行目が ${D.row(r * 100)}`);
});
test('番号を読み落とした端の行は表に含め、「合計」の行は含めない', () => {
  const items = Array.from({ length: 15 }, (_, i) => num(i + 1, (i + 1) * 100)), D = R.dayColumn(items, 3000), L = { row: (u, v) => D.row(v) }, t = r => ({ cu: 400, cv: r * 100 });
  assert.deepEqual(R.reach([t(1), t(15), t(16), t(17)], D, L, items), [1, 17]);
  assert.deepEqual(R.reach([t(1), t(15), t(16), t(17)], D, L, [...items, { text: '合計', cu: 20, cv: 1600, h: 60, w: 120, conf: .9 }]), [1, 15]);
  assert.deepEqual(R.reach([t(1), t(15), t(16)], D, L, [...items, { text: '日', cu: 90, cv: 1600, h: 60, w: 60, conf: .9 }]), [1, 16]);
  assert.deepEqual(R.reach([t(1), t(15), t(17.5)], D, L, items), [1, 15]);
});
test('一番上の1行だけが前の月（31、1、2…）でも、その行を落とさない', () => {
  const rows = [31, ...Array.from({ length: 15 }, (_, i) => i + 1)], D = R.dayColumn(rows.map((v, i) => num(v, 500 + i * 100)), 3000);
  assert.deepEqual([D.lo, D.hi, D.M], [0, 15, -31]);
  const E = R.dayColumn([{ ...num(31, 380), cu: 300 }, ...rows.slice(1).map((v, i) => num(v, 600 + i * 100))], 3000);  // 列から外れた 31 は関係ない
  assert.deepEqual([E.lo, E.M], [1, 0]);
});
