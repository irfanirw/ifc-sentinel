// Clash narrow phase off the main thread.
//   in:  { pairs: [{ ka, kb, box, a:{min,max}, b:{min,max} }], tris: { [k]: Float32Array } }
//   out: { type:'progress', done, total } · { type:'done', clashes:[{ i, kind, depth, point }] }
import { narrowPair } from './core.js';

self.onmessage = ({ data: { pairs, tris } }) => {
  const clashes = [];
  let last = 0;
  pairs.forEach((p, i) => {
    const A = tris[p.ka], B = tris[p.kb];
    if (A && B) {
      const r = narrowPair(A, B, p);
      if (r) clashes.push({ i, ...r });
    }
    if (i - last >= 50 || i === pairs.length - 1) { last = i; self.postMessage({ type: 'progress', done: i + 1, total: pairs.length }); }
  });
  self.postMessage({ type: 'done', clashes });
};
