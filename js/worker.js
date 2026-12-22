// 写真の読み取りを、画面とは別のスレッドで動かす。使う部品はすべてこのサイトの中にあり、写真はどこにも送らない
import * as ort from '../lib/ort.wasm.bundle.min.mjs';
import './reader.js';
const PARTS = { wasm: '../lib/ort-wasm.gz', det: '../models/det.gz', rec: '../models/rec.gz', own: '../models/own.gz', dict: '../models/dict.txt' }, SIZE = {"wasm": 3798999, "det": 1618242, "rec": 4138814, "own": 634769, "dict": 27157};
let ready = null;
async function unzip(buf) {
  const h = new Uint8Array(buf, 0, 2);  // 置き場所によっては、届いた時点で展開されている
  return h[0] === 0x1f && h[1] === 0x8b ? new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : buf;
}
async function prepare() {
  const all = Object.values(SIZE).reduce((a, b) => a + b, 0), now = {}; let told = 0;
  const get = async k => {
    const r = await fetch(new URL(PARTS[k], import.meta.url)); if (!r.ok) throw new Error(`${k} ${r.status}`);
    const rd = r.body.getReader(), part = []; now[k] = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; part.push(value); now[k] = Math.min(SIZE[k], now[k] + value.length); const n = Object.values(now).reduce((a, b) => a + b, 0); if (n - told > all / 60) { told = n; postMessage({ got: { now: n, all } }); } }
    return unzip(await new Blob(part).arrayBuffer());
  };
  const [wasm, det, rec, own, dict] = await Promise.all(['wasm', 'det', 'rec', 'own', 'dict'].map(k => SIZE[k] ? get(k) : null));
  postMessage({ got: { now: all, all } });
  Object.assign(ort.env.wasm, { wasmBinary: wasm, numThreads: 1, proxy: false }); ort.env.logLevel = 'error';
  const o = { executionProviders: ['wasm'] }, open = b => ort.InferenceSession.create(new Uint8Array(b), o), D = await open(det), R = await open(rec), W = own && await open(own), T = (d, s) => new ort.Tensor('float32', d, s), first = r => Object.values(r)[0];
  return { dict: new TextDecoder().decode(dict).split('\n'),
    det: async (d, h, w) => first(await D.run({ x: T(d, [1, 3, h, w]) })).data,
    rec: async (d, n, w) => { const r = first(await R.run({ x: T(d, [n, 3, 48, w]) })); return { p: r.data, T: r.dims[1], C: r.dims[2] }; },
    own: W && (async (d, n) => { const r = first(await W.run({ x: T(d, [n, 1, 32, 128]) })); return { p: r.data, T: r.dims[1] }; }) };
}
const net = () => ready ??= prepare().catch(e => { ready = null; throw e; });
onmessage = async ({ data }) => {
  const { id, type } = data;
  try {
    const n = await net(); if (type === 'load') return postMessage({ id, out: true });
    const { error, y, m, name, first, days, f } = await Reader.scan({ w: data.w, h: data.h, d: new Uint8ClampedArray(data.buf) }, n, (step, v) => postMessage({ id, step, v }));
    postMessage({ id, out: error ? { error } : { y, m, name, first, days, f: { th: f.th, cx: f.cx, cy: f.cy } } });
  } catch (e) { console.error(e); postMessage({ id, fail: 'engine' }); }
};
