/* Santa tracker: sensors and state estimation. Runs in the page and in Node.
 *
 * The planned route plays the part of the real sleigh. Simulated sensors look at it
 * through tonight's real cloud, and a particle filter works out where the sleigh is.
 * The filter knows the map, the bedtimes and roughly how fast reindeer fly. It is
 * never told the route.
 */
(function (root) {
  const R = 6371, RAD = Math.PI / 180, STEP = 2;             // km, -, seconds per tick
  const IR = 60, RADAR = 8, RANGE = 700, CLUTTER = 0.03;     // km, km, km, false-alarm rate
  const PD = 0.9;                                            // radar detection probability

  const vec = (lat, lon) => {
    const c = Math.cos(lat * RAD);
    return [c * Math.cos(lon * RAD), c * Math.sin(lon * RAD), Math.sin(lat * RAD)];
  };
  const geo = p => [Math.atan2(p[2], Math.hypot(p[0], p[1])) / RAD, Math.atan2(p[1], p[0]) / RAD];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const km = (a, b) => R * 2 * Math.asin(Math.min(1, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 2));
  const unit = p => { const n = Math.hypot(p[0], p[1], p[2]); return [p[0] / n, p[1] / n, p[2] / n]; };
  const slerp = (a, b, f) => {
    const w = km(a, b) / R;
    if (w < 1e-9) return a;
    const s = Math.sin(w), p = Math.sin((1 - f) * w) / s, q = Math.sin(f * w) / s;
    return unit([p * a[0] + q * b[0], p * a[1] + q * b[1], p * a[2] + q * b[2]]);
  };
  // Seeded generator, so that everybody watching sees the same radar noise
  const rng = seed => {
    let s = (seed * 2654435761) >>> 0;
    const u = () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    u.n = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
    return u;
  };
  const jitter = (p, sd, r) => {
    const s = sd / R;
    return unit([p[0] + s * r.n(), p[1] + s * r.n(), p[2] + s * r.n()]);
  };

  class Route {
    constructor(json) {
      this.meta = json.meta;
      this.stops = json.stops.map(([name, cc, lat, lon, utc, kids, arrive, start, depart, cloud]) =>
        ({ name, cc, lat, lon, utc, kids, arrive, start, depart, cloud, p: vec(lat, lon) }));
      this.pole = vec(90, 0);
      let c = 0;
      this.cum = this.stops.map(s => c += s.kids);
      // radar posts: the most populous stops, at least 1,500 km apart
      this.posts = [];
      for (const s of [...this.stops].sort((a, b) => b.kids - a.kids))
        if (this.posts.length < 40 && this.posts.every(q => km(q.p, s.p) > 1500)) this.posts.push(s);
    }
    index(t) {                                               // last stop reached by time t, or -1
      let lo = -1, hi = this.stops.length - 1;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; this.stops[m].arrive <= t ? lo = m : hi = m - 1; }
      return lo;
    }
    at(t) {                                                  // the sleigh itself
      const { leave, home } = this.meta, i = this.index(t), s = this.stops[i], n = this.stops[i + 1];
      if (t <= leave || t >= home) return { p: this.pole, mode: 'home', i, kids: t >= home ? this.cum.at(-1) : 0 };
      if (s && t < s.depart) {
        const f = Math.max(0, (t - s.start) / (s.depart - s.start));
        return { p: s.p, mode: t < s.start ? 'wait' : 'roof', i, kids: this.cum[i] - s.kids * (1 - f) };
      }
      const a = s ? s.depart : leave, b = n ? n.arrive : home;
      return { p: slerp(s ? s.p : this.pole, n ? n.p : this.pole, (t - a) / (b - a)), mode: 'fly', i, kids: s ? this.cum[i] : 0 };
    }
  }

  // What the sensors report on tick k
  function sense(route, k) {
    const r = rng(k + 7), s = route.at(k * STEP), roof = s.mode !== 'fly', out = { ir: null, radar: null };
    const cloud = roof && s.i >= 0 ? route.stops[s.i].cloud / 100 : 0;
    const fake = () => jitter(s.p, 900, r);                  // a satellite or an airliner, not a sleigh
    const u = r(), w = r();
    if (k % 2 === 0) {                                       // infrared: Rudolph's nose, blocked by cloud
      if (u < CLUTTER) out.ir = fake();
      else if (w >= cloud) out.ir = jitter(s.p, IR, r);
    }
    if (!roof && route.posts.some(q => km(q.p, s.p) < RANGE) && r() < PD)   // radar: airborne only
      out.radar = r() < CLUTTER ? fake() : jitter(s.p, RADAR, r);
    return out;
  }

  class Filter {
    constructor(route, n = 1200, seed = 1) {
      this.route = route; this.n = n; this.r = rng(seed);
      this.seen = new Uint8Array(route.stops.length);
      this.near = new Array(route.stops.length);
      this.parts = null; this.last = null;
    }
    neighbours(i) {
      if (!this.near[i]) {
        const S = this.route.stops, p = S[i].p;
        this.near[i] = S.map((s, j) => [dot(s.p, p), j]).sort((a, b) => b[0] - a[0]).slice(1, 17)
          .map(([, j]) => [j, km(p, S[j].p)]);
      }
      return this.near[i];
    }
    nearest(p) {
      let b = 0, m = -2;
      this.route.stops.forEach((s, i) => { const d = dot(s.p, p); if (d > m) { m = d; b = i; } });
      return b;
    }
    open(i, t) { const h = t / 3600 + this.route.stops[i].utc; return h > 20.9 && h < 29.1; }
    stay(i) {                                                // rooftop time, known to about a quarter
      const s = this.route.stops[i];
      return (s.depart - s.start) * Math.exp(0.25 * this.r.n());
    }
    next(i, t) {                                             // where from here: near, asleep, not done yet
      const N = this.neighbours(i);
      const w = N.map(([j, d]) => Math.exp(-d / 55) * (this.open(j, t) ? 1 : 1e-3) * (this.seen[j] ? 0.02 : 1));
      let u = this.r() * w.reduce((a, b) => a + b, 0), q = 0;
      while (q < w.length - 1 && (u -= w[q]) > 0) q++;
      return N[q][0];
    }
    speed() { return this.route.meta.speed_kmh / 3600 * (1 + 0.03 * this.r.n()); }
    spawn(p, t) {
      const c = this.nearest(p);
      if (this.r() < 0.4) return { p: this.route.stops[c].p, roof: true, at: c, left: this.stay(c) * this.r(), w: 1 };
      let to = this.r() < 0.3 ? c : this.next(c, t);
      if (this.r() < 0.25)                                   // perhaps on an ocean crossing
        for (let q = 0; q < 20 && !(this.open(to, t) && !this.seen[to]); q++) to = Math.floor(this.r() * this.seen.length);
      return { p, roof: false, at: to, v: this.speed(), w: 1 };
    }
    step(k) {
      const t = k * STEP, z = sense(this.route, k), S = this.route.stops, r = this.r;
      const fix = z.radar || z.ir, sd = z.radar ? RADAR : IR;
      if (fix) this.last = fix;
      if (!this.parts) {
        if (!fix) return null;
        this.parts = Array.from({ length: this.n }, () => this.spawn(jitter(fix, sd, r), t));
      }
      const P = this.parts;
      // predict
      for (const a of P) {
        let dt = STEP;
        while (dt > 0) {
          if (a.roof) {
            if (a.left > dt) { a.left -= dt; break; }
            dt -= a.left; a.roof = false; a.at = this.next(a.at, t); a.v = this.speed();
          } else {
            const d = km(a.p, S[a.at].p), go = a.v * dt;
            if (go < d) { a.p = slerp(a.p, S[a.at].p, go / d); break; }
            dt -= d / a.v; a.p = S[a.at].p; a.roof = true; a.left = this.stay(a.at);
          }
        }
      }
      // weigh against what the sensors saw, and did not see
      const like = (p, z, s) => (1 - CLUTTER) * Math.exp(-0.5 * (km(p, z) / s) ** 2) / (s * s) + CLUTTER / 900 ** 2 * 0.5;
      let sum = 0;
      for (const a of P) {
        if (z.ir) a.w *= like(a.p, z.ir, IR) * (a.roof ? 1.02 - S[a.at].cloud / 100 : 1);
        else if (k % 2 === 0) a.w *= a.roof ? 0.02 + S[a.at].cloud / 100 : 0.02;
        if (z.radar) a.w *= a.roof ? 1e-9 : like(a.p, z.radar, RADAR + 4);
        else if (!a.roof && this.route.posts.some(q => dot(q.p, a.p) > 0.99397)) a.w *= 1 - PD;
        sum += a.w;
      }
      if (!(sum > 0)) { this.parts = null; return this.step(k); }
      let ess = 0;
      for (const a of P) { a.w /= sum; ess += a.w * a.w; }
      const out = this.estimate(t, z);
      // resample, keeping a few fresh guesses at the latest fix in case we are lost
      if (1 / ess < this.n / 2 || fix) {
        const fresh = fix ? Math.round(this.n * 0.06) : 0, m = this.n - fresh, Q = [];
        let c = P[0].w, i = 0;
        const u0 = r() / m;
        for (let q = 0; q < m; q++) {
          while (u0 + q / m > c && i < P.length - 1) c += P[++i].w;
          Q.push({ ...P[i], w: 1 });
        }
        for (let q = 0; q < fresh; q++) Q.push(this.spawn(jitter(fix, sd, r), t));
        this.parts = Q;
      }
      return out;
    }
    estimate(t, z) {
      const m = [0, 0, 0], roofs = new Map(), next = new Map();
      let roof = 0;
      for (const a of this.parts) {
        for (let q = 0; q < 3; q++) m[q] += a.w * a.p[q];
        if (a.roof) { roof += a.w; roofs.set(a.at, (roofs.get(a.at) || 0) + a.w); }
        else next.set(a.at, (next.get(a.at) || 0) + a.w);
      }
      const p = unit(m);
      for (const [i, w] of roofs) if (w > 0.5) this.seen[i] = 1;
      const d = this.parts.map(a => [km(a.p, p), a.w]).sort((a, b) => a[0] - b[0]);
      let c = 0, r90 = 0;
      for (const [x, w] of d) { c += w; r90 = x; if (c >= 0.9) break; }
      const top = M => [...M].reduce((a, b) => b[1] > a[1] ? b : a, [-1, 0]);
      const [to, pw] = top(next);
      const cands = [...next].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([i, w]) => [i, w / (1 - roof || 1)]);
      return { t, p, r90, roof, cands, at: top(roofs)[0], to, pTo: roof < 1 ? pw / (1 - roof) : 0, z };
    }
    warm(k, ticks = 90) {                                    // catch up after opening the page or a jump in time
      this.parts = null;
      this.route.stops.forEach((s, i) => this.seen[i] = s.depart < (k - ticks) * STEP ? 1 : 0);
      let e = null;
      for (let q = k - ticks; q <= k; q++) e = this.step(q) || e;
      return e;
    }
  }

  const api = { Route, Filter, sense, vec, geo, km, slerp, STEP, R };
  if (typeof module !== 'undefined') module.exports = api; else root.Santa = api;
})(typeof window === 'undefined' ? globalThis : window);
