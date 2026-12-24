// Score the tracker against the sleigh: node evaluate.js
// Eight stretches of the night run in parallel; writes web/score.json.
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const fs = require('fs'), path = require('path');
const { Route, Filter, km, STEP } = require('./web/tracker.js');
const web = path.join(__dirname, 'web');
const load = () => new Route(JSON.parse(fs.readFileSync(path.join(web, 'route.json'))));

if (isMainThread) {
  const { leave, home } = load().meta, parts = 8, from = leave + 600, span = (home - 600 - from) / parts;
  const minutes = Number(process.argv[2] || 60);
  Promise.all(Array.from({ length: parts }, (_, i) => new Promise((ok, no) => {
    const a = Math.round((from + span * i) / STEP);
    new Worker(__filename, { workerData: [a, Math.min(a + minutes * 60 / STEP, Math.round((from + span * (i + 1)) / STEP)), i] })
      .on('message', ok).on('error', no);
  }))).then(rs => {
    const all = k => rs.flatMap(r => r[k]);
    const q = (v, p) => [...v].sort((a, b) => a - b)[Math.floor(p * (v.length - 1))];
    const mean = v => v.reduce((a, b) => a + b, 0) / v.length;
    const est = all('est'), raw = all('raw'), next = all('next');
    const out = {
      ticks: est.length, est_median: +q(est, .5).toFixed(1), raw_median: +q(raw, .5).toFixed(1),
      est_p95: +q(est, .95).toFixed(1), raw_p95: +q(raw, .95).toFixed(1),
      coverage90: +mean(all('hit')).toFixed(3), mode: +mean(all('mode')).toFixed(3),
      next_right: +mean(next).toFixed(3), next_claimed: +mean(all('claim')).toFixed(3),
    };
    console.log(out);
    console.log('median error by stretch, km:', rs.map(r => +q(r.est, .5).toFixed(1)).join('  '));
    fs.writeFileSync(path.join(web, 'score.json'), JSON.stringify(out) + '\n');
  });
} else {
  const [a, b, seed] = workerData, route = load(), f = new Filter(route, 1200, seed + 1);
  const o = { est: [], raw: [], hit: [], mode: [], next: [], claim: [] };
  f.warm(a);
  for (let k = a + 1; k < b; k++) {
    const e = f.step(k), s = route.at(k * STEP);
    if (!e) continue;
    const d = km(e.p, s.p);
    o.est.push(d); o.raw.push(km(f.last, s.p)); o.hit.push(d <= e.r90 + 1 ? 1 : 0);
    o.mode.push((e.roof > .5) === (s.mode !== 'fly') ? 1 : 0);
    if (s.mode === 'fly' && e.roof < .5 && s.i + 1 < route.stops.length) { o.next.push(e.to === s.i + 1 ? 1 : 0); o.claim.push(e.pTo); }
  }
  parentPort.postMessage(o);
}
