/* The page: live clock, globe, town search and charts. Tracking lives in tracker.js. */
{
const $ = id => document.getElementById(id);
const { Route, Filter, km, geo, slerp, vec, STEP, R } = Santa;
const num = n => Math.round(n).toLocaleString();
const regions = new Intl.DisplayNames(undefined, { type: 'region' });
const country = cc => { try { return regions.of(cc); } catch { return cc; } };
const label = c => `${c.name}, ${c.state ? c.state + ', ' : ''}${country(c.cc)}`;
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const json = f => fetch(f).then(r => { if (!r.ok) throw Error(f + ' ' + r.status); return r.json(); });

let route, filter, land, clouds, towns = [], base, mine = null;
let t = 0, mode = 'live', est = null, prev = null, tick = null, close = 0, pings = [];
let view = [0, -20], held = false, lastDraw = 0, lastText = 0;

const nowT = () => Date.now() / 1000 - base;
const clamp = x => Math.min(route.meta.home, Math.max(route.meta.leave, x));
const when = s => new Date((base + s) * 1000);
const clock = (d, o = {}) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', ...o });
const gap = s => {
  const m = Math.round(Math.abs(s) / 60), h = Math.floor(m / 60);
  return h >= 48 ? Math.round(h / 24) + ' days' : h ? `${h} h ${m % 60} min` : m < 1 ? 'less than a minute' : `${m} min`;
};

// ---------- tracking ----------
function track() {
  const k = Math.floor(t / STEP);
  if (tick === null || k < tick || k - tick > 150) { pings = []; est = filter.warm(k); prev = est; tick = k; return; }
  while (tick < k) {
    prev = est; est = filter.step(++tick) || est;
    if (est) for (const kind of ['ir', 'radar']) if (est.z[kind]) pings.push({ kind, p: est.z[kind], t: tick * STEP });
  }
  pings = pings.filter(p => t - p.t < 40);
}
const flying = () => t > route.meta.leave && t < route.meta.home;
const where = () => !flying() || !est ? route.pole : prev ? slerp(prev.p, est.p, Math.min(1, t / STEP - tick)) : est.p;

// ---------- words ----------
function words() {
  const { leave, home } = route.meta, st = route.at(t), say = (id, x) => { if ($(id).textContent !== x) $(id).textContent = x; };
  say('kids', num(st.kids));
  say('clock', when(t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }));
  if (document.activeElement !== $('time') || mode !== 'hold') $('time').value = t;
  const done = route.stops[st.mode === 'roof' || st.mode === 'wait' ? st.i - 1 : st.i];
  say('last', flying() && done ? `${done.name}, ${country(done.cc)}` : 'North Pole');
  say('flown', `${num(flown(st))} km`);
  say('away', mine ? `${num(km(where(), mine.p))} km` : 'Add your town');
  if (!flying()) {
    say('state', t >= home ? 'Every stop made before dawn' : `Leaving in ${gap(leave - nowT())}`);
    say('where', t >= home ? 'Home at the North Pole' : 'Loading the sleigh');
    say('next', t >= home ? 'Bed' : route.stops[0].name); say('err', 'Parked'); say('ping', 'Drag the slider to watch the night.');
  } else if (est) {
    const s = route.stops[filter.nearest(est.p)], away = km(s.p, est.p);
    say('state', est.roof > .5 ? 'Santa is delivering in' : away > 400 ? 'Santa is heading past' : 'Santa is flying over');
    say('where', `${s.name}, ${country(s.cc)}`);
    const to = route.stops[est.to];
    say('next', est.roof <= .5 && to && est.pTo > .3 ? `${to.name} (${Math.round(est.pTo * 100)}% sure)` : 'Working it out');
    say('err', `within ${num(Math.max(5, est.r90))} km`);
    const p = pings.at(-1);
    say('ping', (p ? `Last sighting: ${p.kind === 'ir' ? 'infrared, Rudolph\u2019s nose' : 'radar'}.` : 'No sightings for 40 seconds.')
      + ` Cloud over ${s.name}: ${s.cloud}%. Sleigh speed: ${num(route.meta.speed_kmh)} km/h.`);
  }
  town(); hoursNow(); why(st); air(); report();
}
function flown(st) {
  if (t <= route.meta.leave) return 0;
  const c = st.i < 0 ? 0 : route.km[st.i], a = st.i < 0 ? route.pole : route.stops[st.i].p;
  return c + km(a, st.p);
}

// ---------- globe ----------
const cv = $('globe'), g = cv.getContext('2d');
const proj = d3.geoOrthographic().clipAngle(90), path = d3.geoPath(proj, g);
const puff = document.createElement('canvas'), pg = puff.getContext('2d');
const sprite = new Image();
sprite.src = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="480" height="176" viewBox="0 0 240 88">
<g fill="none" stroke="#fff6f0" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
<path d="M10 80h72c10 0 14-6 12-13M28 80V68M72 80V68"/><path d="M92 54Q130 62 178 40" stroke-width="1.6"/>
<path d="M128 52l-9 14 4 10M136 53l2 13-6 9M160 50l12 10 10-3M155 52l6 15 10 2" stroke-width="4"/>
<path d="M188 37l12 9 9-3M183 40l8 14 9 1M160 40l-11 13 2 9" stroke-width="0"/>
<path d="M171 27c-4-6-10-7-13-13M167 21l-9 1M174 26c0-7-4-11-3-17M173 17l6-6" stroke-width="2.4"/></g>
<path d="M8 34c8-3 12 4 14 12h44c10 0 12-10 22-12 8 0 8 10 3 12-3 14-9 24-22 24H30C16 70 12 52 8 34z" fill="#d3203f" stroke="#fff6f0" stroke-width="2.5"/>
<path d="M18 46C10 22 26 12 36 16c12 2 14 18 10 30z" fill="#c98f5c"/><path d="M27 17l6-7 6 7z" fill="#8a5a34"/>
<path d="M48 46c-1-14 4-20 12-20s14 8 13 20z" fill="#d3203f"/><circle cx="63" cy="22" r="7.5" fill="#f6c7a8"/>
<path d="M56 23c0 12 14 13 15 1-4 3-10 3-15-1z" fill="#fff"/><path d="M54 18C54 6 66 4 71 16z" fill="#d3203f"/><path d="M54 18l17-2" stroke="#fff" stroke-width="4" stroke-linecap="round"/><circle cx="52" cy="10" r="3" fill="#fff"/>
<path d="M68 36l20 8" stroke="#d3203f" stroke-width="6" stroke-linecap="round"/>
<path d="M122 42c8-7 26-6 34-5 4-3 6-10 12-12 6-1 9 2 17 7 3 3 0 6-4 6-5 0-7 0-9 4-3 9-10 12-20 12-10 1-20 2-27 1-5-2-7-8-3-13z" fill="#c98f5c"/>
<path d="M121 43l-6-3 4 8z" fill="#fff6f0"/><circle cx="174" cy="31" r="1.6" fill="#2b050d"/><circle cx="187" cy="34" r="4.5" fill="#ff2f45"/></svg>`);

function cloudLayer(rad, cx, cy, cw, ch) {
  // Real forecast cloud, sampled per pixel of a small canvas and stretched over the globe
  const W = 200, H = Math.max(1, Math.round(W * ch / cw)), im = pg.createImageData(W, H), sc = cw / W;
  puff.width = W; puff.height = H;
  const f = Math.min(clouds.steps - 1.001, Math.max(0, (t - clouds.first_s) / clouds.every_s)), k = Math.floor(f), w = f - k;
  const { rows, cols, d } = clouds, n = rows * cols;
  const lam = -proj.rotate()[0] * Math.PI / 180, ph = -proj.rotate()[1] * Math.PI / 180, sp = Math.sin(ph), cp = Math.cos(ph);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const X = ((x + .5) * sc - cx) / rad, Y = (cy - (y + .5) * sc) / rad, q = X * X + Y * Y;
    if (q >= .995) continue;
    const Z = Math.sqrt(1 - q), la = Math.asin(Y * cp + Z * sp), lo = lam + Math.atan2(X, Z * cp - Y * sp);
    const r = Math.min(rows - 1.001, Math.max(0, (90 - la * 57.29578) / 180 * rows)), c = ((lo * 57.29578 / 360 * cols) % cols + cols) % cols;
    const r0 = Math.floor(r), c0 = Math.floor(c) % cols, c1 = (c0 + 1) % cols, a = r - r0, b = c - Math.floor(c);
    const v = o => (1 - a) * ((1 - b) * d[o + r0 * cols + c0] + b * d[o + r0 * cols + c1]) + a * ((1 - b) * d[o + (r0 + 1) * cols + c0] + b * d[o + (r0 + 1) * cols + c1]);
    const cl = (1 - w) * v(k * n) + w * v((k + 1) * n), o = 4 * (y * W + x);
    im.data[o] = 255; im.data[o + 1] = 255; im.data[o + 2] = 255; im.data[o + 3] = Math.max(0, cl - 40) * 2.1;
  }
  pg.putImageData(im, 0, 0);
  g.drawImage(puff, 0, 0, cw, ch);
}

function draw() {
  const dpr = Math.min(2, devicePixelRatio || 1), W = cv.clientWidth, H = cv.clientHeight;
  if (!W) return;
  if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const here = where(), ll = geo(here), full = Math.min(W, H) / 2 - 4, rad = full * (1 + 8 * close);
  const goal = [-ll[1], -Math.max(-55, Math.min(55, ll[0] * (close > .5 ? 1 : .7)))];
  if (close > .5) goal[1] = -ll[0];
  if (!held) {
    const e = still || mode === 'fast' ? 1 : .08, dl = ((goal[0] - view[0]) % 360 + 540) % 360 - 180;
    view = [view[0] + dl * e, view[1] + (goal[1] - view[1]) * e];
  }
  proj.rotate(view).translate([W / 2, H / 2]).scale(rad);
  g.save();
  g.beginPath(); g.arc(W / 2, H / 2, full, 0, 7); g.clip();      // the close-up stays in the round window
  const sea = g.createRadialGradient(W * .38, H * .3, 0, W / 2, H / 2, full);
  sea.addColorStop(0, '#3f9be6'); sea.addColorStop(1, '#0f4596');
  g.fillStyle = sea; g.fillRect(0, 0, W, H);
  g.beginPath(); path(land.shape); g.fillStyle = '#58b96b'; g.fill();
  g.beginPath(); path(land.borders); g.strokeStyle = '#3b9350'; g.lineWidth = .7; g.stroke();
  cloudLayer(rad, W / 2, H / 2, W, H);
  // night side, from the real position of the sun
  const day = (Date.UTC(route.meta.year, 11, 24) - Date.UTC(route.meta.year, 0, 0)) / 864e5 + t / 86400;
  const dec = -23.44 * Math.cos(2 * Math.PI * (day + 10) / 365.24);
  g.beginPath(); path(d3.geoCircle().center([-(t / 3600 - 12) * 15 + 180, -dec]).radius(90)());
  g.fillStyle = 'rgba(6,14,58,.5)'; g.fill();

  const mid = vec(-view[1], -view[0]), at = route.index(t), z = 1 + close * 2.2;
  const seen = p => p[0] * mid[0] + p[1] * mid[1] + p[2] * mid[2] > .02;
  for (const done of [false, true]) {
    g.fillStyle = done ? '#ffffff' : 'rgba(255,214,92,.85)'; g.beginPath();
    route.stops.forEach((s, i) => {
      if ((i <= at) !== done || !seen(s.p)) return;
      const [x, y] = proj([s.lon, s.lat]), r = (done ? .75 : .6) * z * (1 + Math.min(1.6, Math.sqrt(s.kids / 3e6)));
      g.moveTo(x + r, y); g.arc(x, y, r, 0, 7);
    });
    g.fill();
  }
  if (flying()) {
    const tail = route.stops.slice(Math.max(0, at - 40), at + 1);
    g.lineWidth = 1.6 + close; g.strokeStyle = '#ff4a4f'; g.lineJoin = 'round';
    for (let i = 1; i <= tail.length; i++) {
      const a = tail[i - 1], b = i < tail.length ? [tail[i].lon, tail[i].lat] : [ll[1], ll[0]];
      g.globalAlpha = .1 + .9 * i / tail.length;
      g.beginPath(); path({ type: 'LineString', coordinates: [[a.lon, a.lat], b] }); g.stroke();
    }
    g.globalAlpha = 1;
    for (const s of tail.slice(-9, -1)) if (seen(s.p)) {        // a present at each of the latest stops
      const [x, y] = proj([s.lon, s.lat]), q = 4 + close * 5;
      g.fillStyle = '#d9282f'; g.fillRect(x - q, y - q * 1.6, q * 2, q * 1.6);
      g.fillStyle = '#ffcf4a'; g.fillRect(x - q * .22, y - q * 1.6, q * .44, q * 1.6); g.fillRect(x - q * .6, y - q * 2, q * 1.2, q * .4);
    }
    if (close > .5 && est) {
      g.fillStyle = 'rgba(255,255,255,.55)'; g.beginPath();
      for (const a of filter.parts || []) { const q = geo(a.p), [x, y] = proj([q[1], q[0]]); g.rect(x - 1, y - 1, 2, 2); }
      g.fill();
      g.beginPath(); path(d3.geoCircle().center([ll[1], ll[0]]).radius(Math.max(5, est.r90) / R * 180 / Math.PI)());
      g.strokeStyle = '#ffcf4a'; g.lineWidth = 2.5; g.stroke();
      for (const p of pings) {
        if (!seen(p.p)) continue;
        const q = geo(p.p), [x, y] = proj([q[1], q[0]]);
        g.globalAlpha = 1 - (t - p.t) / 40; g.beginPath(); g.strokeStyle = '#fff'; g.arc(x, y, p.kind === 'ir' ? 7 : 3, 0, 7); g.stroke();
      }
      g.globalAlpha = 1; g.font = '600 14px Nunito,sans-serif'; g.textAlign = 'left';
      const boxes = [];
      for (const s of route.stops.filter(s => seen(s.p) && km(s.p, here) < 700).sort((a, b) => b.kids - a.kids).slice(0, 14)) {
        const [x, y] = proj([s.lon, s.lat]), w = g.measureText(s.name).width;
        const hit = boxes.some(b => x < b[0] + b[2] + 8 && x + w + 8 > b[0] && Math.abs(y - b[1]) < 18)
          || (Math.abs(x + w / 2 - W / 2) < 60 + w / 2 && y > H / 2 - 62 && y < H / 2 + 8);
        if (hit || boxes.length > 7) continue;
        boxes.push([x, y, w]); g.fillStyle = 'rgba(12,31,87,.8)'; g.fillRect(x + 6, y - 9, w + 8, 18);
        g.fillStyle = '#ffffff'; g.fillText(s.name, x + 10, y + 5);
      }
    }
  }
  if (mine && seen(mine.p)) {
    const [x, y] = proj([mine.lon, mine.lat]);
    g.fillStyle = '#fff'; g.strokeStyle = '#2b050d'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x - 6, y - 11); g.arc(x, y - 14, 6.7, Math.PI * .85, Math.PI * 2.15); g.closePath(); g.fill(); g.stroke();
  }
  g.restore();
  g.beginPath(); g.arc(W / 2, H / 2, full, 0, 7); g.strokeStyle = 'rgba(190,226,255,.9)'; g.lineWidth = 3; g.stroke();
  if (seen(here) && sprite.complete) {
    const [x, y] = proj([ll[1], ll[0]]), w = Math.max(92, W * .19), h = w * 88 / 240, nx = flying() && route.stops[at + 1];
    let flip = false;
    if (nx) { const q = proj([nx.lon, nx.lat]); flip = q[0] < x - 1; }
    g.save(); g.translate(x, y - h * .62); if (flip) g.scale(-1, 1); g.drawImage(sprite, -w / 2, -h / 2, w, h); g.restore();
    g.fillStyle = '#ff4a4f'; g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill();
  }
}

// ---------- town search ----------
const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function choose(c, guessed) {
  mine = { ...c, p: vec(c.lat, c.lon), guessed }; $('town').value = label(c); town();
  if (!guessed) try { localStorage.setItem('santa-town', JSON.stringify([c.name, c.cc, c.lat])); } catch {}
}
function town() {
  if (!mine) return;
  const s = route.stops[mine.stop], d = s.start - nowT();
  const local = new Date((base + s.start + s.utc * 3600) * 1000);
  const at = `${clock(local, { timeZone: 'UTC' })} ${local.toLocaleDateString([], { weekday: 'long', timeZone: 'UTC' })}`;
  const head = document.createElement('strong'), rest = document.createElement('span');
  head.textContent = `${at}. `;
  rest.textContent = (d > 0 ? `That's ${mine.name} time. Be asleep by 9.` : `That's ${mine.name} time, ${gap(d)} ago.`)
    + (mine.guessed ? ' Guessed from your clock; type your own town.' : '');
  $('eta').replaceChildren(head, rest);
  const q = Math.max(0, Math.floor(d)), two = x => String(x).padStart(2, '0');
  $('left').textContent = d > 0 ? `${Math.floor(q / 3600)}:${two(Math.floor(q / 60) % 60)}:${two(q % 60)}` : 'He\u2019s been!';
}
function finder(id, onPick, onMiss) {                          // a text box that suggests towns, biggest first
  const box = $(id), list = $(id + '-list');
  let hits = [], pick = 0;
  const shut = () => { list.hidden = true; box.setAttribute('aria-expanded', 'false'); box.removeAttribute('aria-activedescendant'); };
  const take = c => { shut(); onPick(c); };
  const show = () => {
    list.replaceChildren(...hits.map((c, i) => {
      const li = document.createElement('li');
      li.id = `${id}-${i}`; li.role = 'option'; li.setAttribute('aria-selected', i === pick); li.textContent = label(c);
      if (hits.filter(h => label(h) === label(c)).length > 1) li.textContent += ` (near ${route.stops[c.stop].name})`;
      li.onpointerdown = e => { e.preventDefault(); take(c); };
      return li;
    }));
    list.hidden = !hits.length; box.setAttribute('aria-expanded', String(!!hits.length));
    if (hits.length) box.setAttribute('aria-activedescendant', `${id}-${pick}`);
  };
  box.addEventListener('focus', () => box.select());
  box.addEventListener('blur', shut);
  box.addEventListener('input', () => {
    const [q, where] = fold(box.value).split(',').map(s => s.trim());
    hits = []; pick = 0;
    if (q.length > 1) for (const c of towns) {
      if (c.key.startsWith(q) && (!where || fold(country(c.cc)).startsWith(where) || fold(label(c)).startsWith(`${q}, ${where}`))) hits.push(c);
      if (hits.length === 8) break;
    }
    show();
    if (q.length > 1 && towns.length && !hits.length) onMiss('No town by that name. Try the nearest bigger one.');
  });
  box.addEventListener('keydown', e => {
    if (!hits.length || list.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { pick = (pick + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length; show(); e.preventDefault(); }
    else if (e.key === 'Enter') { take(hits[pick]); e.preventDefault(); }
    else if (e.key === 'Escape') shut();
  });
}
finder('town', choose, m => $('eta').textContent = m);
finder('aim', c => { $('aim').value = label(c); point({ ...c, p: vec(c.lat, c.lon) }); }, m => $('irtext').textContent = m);

// ---------- hour chart ----------
let bins = [];
function hours() {
  const h0 = Math.floor(route.stops[0].start / 3600), n = Math.floor(route.stops.at(-1).start / 3600) - h0 + 1;
  bins = Array.from({ length: n }, (_, i) => ({ h: h0 + i, kids: 0, by: {} }));
  for (const s of route.stops) { const b = bins[Math.floor(s.start / 3600) - h0]; b.kids += s.kids; b.by[s.cc] = (b.by[s.cc] || 0) + s.kids; }
  const max = Math.max(...bins.map(b => b.kids)), big = bins.find(b => b.kids === max);
  const top = b => country(Object.entries(b.by).sort((x, y) => y[1] - x[1])[0]?.[0] || 'AQ');
  $('peak').textContent = `Busiest hour: ${num(max / 1e6)} million children, mostly in ${top(big)}`;
  $('hours').replaceChildren(...bins.map(b => {
    const i = document.createElement('i'); i.style.setProperty('--h', Math.max(1, b.kids / max * 100) + '%');
    const say = `${clock(when(b.h * 3600))}: ${b.kids >= 1e6 ? (b.kids / 1e6).toFixed(1) + ' million' : num(b.kids)} children, most of them in ${top(b)}.`;
    i.tabIndex = 0; i.role = 'img'; i.ariaLabel = say;
    i.onpointerenter = i.onfocus = i.onclick = () => $('tip').textContent = say;
    return i;
  }));
  $('ticks').replaceChildren(...[0, .25, .5, .75, 1].map(f => {
    const s = document.createElement('span'); s.textContent = when(bins[Math.round(f * (n - 1))].h * 3600).toLocaleTimeString([], { weekday: 'short', hour: 'numeric' }); return s;
  }));
}
function hoursNow() {
  const h = Math.floor(t / 3600);
  [...$('hours').children].forEach((e, i) => { const c = bins[i].h < h ? 'past' : bins[i].h === h ? 'cur' : ''; if (e.className !== c) e.className = c; });
}

// ---------- air camera ----------
let aim = null, shots = null, sky = null, wx = null, airKey = '', reportAt = 0;
const passes = new Map(), sheets = new Map();                  // decoded infrared hours; photo sheets
const stopNow = () => aim ? aim.stop : !flying() || !est ? Math.max(0, Math.min(route.stops.length - 1, route.index(t))) : filter.nearest(est.p);
function point(c) {
  aim = c; $('follow').ariaPressed = !c; if (!c) $('aim').value = '';
  airKey = ''; reportAt = 0;
}
function pass() {                                              // newest infrared picture not later than the clock
  const h = sky.hours.filter(h => h * 3600 <= t).at(-1) ?? sky.hours[0];
  if (!passes.has(h)) {
    passes.set(h, null);
    const im = new Image();
    im.onload = () => {
      const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
      const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0);
      const d = x.getImageData(0, 0, im.width, im.height).data, a = new Uint8Array(im.width * im.height);
      for (let i = 0; i < a.length; i++) a[i] = d[i * 4];
      passes.set(h, { h, a, w: im.width, H: im.height }); airKey = '';
      for (const k of passes.keys()) if (passes.size > 4 && k !== h) { passes.delete(k); break; }
    };
    im.src = `air/ir${h}.webp`;
  }
  return passes.get(h) || [...passes.values()].filter(Boolean).at(-1);
}
const merc = la => Math.log(Math.tan(Math.PI / 4 + la * Math.PI / 360));
function heat(P, lat, lon) {                                   // brightness 0-255 (bright = cold), or null where no satellite looks
  if (Math.abs(lat) > sky.lat - .1) return null;
  const m = merc(sky.lat), y = (m - merc(lat)) / (2 * m) * (P.H - 1), x = ((lon + 180) / 360 * P.w + P.w) % P.w;
  const x0 = Math.floor(x), y0 = Math.min(P.H - 2, Math.floor(y)), a = x - x0, b = y - y0, x1 = (x0 + 1) % P.w, o = y0 * P.w;
  const v = (1 - b) * ((1 - a) * P.a[o + x0] + a * P.a[o + x1]) + b * ((1 - a) * P.a[o + P.w + x0] + a * P.a[o + P.w + x1]);
  return v > 252 && lat < -45 ? null : v;
}
const fit = c => {
  const d = Math.min(2, devicePixelRatio || 1), W = c.clientWidth, H = c.clientHeight;
  if (c.width !== Math.round(W * d) || c.height !== Math.round(H * d)) { c.width = Math.round(W * d); c.height = Math.round(H * d); }
  const x = c.getContext('2d'); x.setTransform(d, 0, 0, d, 0, 0); return [x, W, H];
};
const small = document.createElement('canvas');
function air() {
  if (!sky || !shots) return;
  const at = aim ? [aim.lat, aim.lon] : geo(where()), i = stopNow(), s = route.stops[i], P = pass(), span = +$('height').value;
  const key = [at.map(v => v.toFixed(1)), i, P?.h, span, $('ir').clientWidth, sheets.get(i >> 6)?.complete].join();
  if (key === airKey || !P) return;
  airKey = key;
  const name = aim ? (aim.near ? `the ${aim.near}` : label(aim)) : flying() ? `${s.name}, ${country(s.cc)}` : 'the North Pole';
  $('airtitle').textContent = `Air camera over ${name}`;
  // heat picture, sampled straight from the satellite mosaic
  const [x, W, H] = fit($('ir')), w = 350, h = Math.round(w * H / W), k = span / w / R, q = small.getContext('2d');
  small.width = w; small.height = h;
  const im = q.createImageData(w, h), la0 = at[0] * Math.PI / 180, sn = Math.sin(la0), cs = Math.cos(la0);
  for (let y = 0, o = 0; y < h; y++) for (let u = 0; u < w; u++, o += 4) {
    const X = (u + .5 - w / 2) * k, Y = (h / 2 - y - .5) * k, c = Math.hypot(X, Y) || 1e-9, sc = Math.sin(c), cc = Math.cos(c);
    const la = Math.asin(Math.max(-1, Math.min(1, cc * sn + Y * sc * cs / c))), lo = at[1] + Math.atan2(X * sc, c * cs * cc - Y * sn * sc) * 180 / Math.PI;
    const v = heat(P, la * 180 / Math.PI, ((lo + 540) % 360 + 360) % 360 - 180), g = v === null ? 0 : Math.max(0, Math.min(1, (v - 70) / 150));
    im.data[o] = v === null ? 20 : 12 + 243 * g; im.data[o + 1] = v === null ? 45 : 24 + 231 * g; im.data[o + 2] = v === null ? 115 : 62 + 193 * g; im.data[o + 3] = 255;
  }
  q.putImageData(im, 0, 0); x.imageSmoothingEnabled = true; x.drawImage(small, 0, 0, W, H);
  const pr = d3.geoAzimuthalEquidistant().rotate([-at[1], -at[0]]).translate([W / 2, H / 2]).scale(W / span * R).clipExtent([[0, 0], [W, H]]), pa = d3.geoPath(pr, x);
  x.lineWidth = 1.2; x.strokeStyle = 'rgba(255,207,74,.85)'; x.beginPath(); pa(land.coast); x.stroke();
  x.lineWidth = .7; x.strokeStyle = 'rgba(255,207,74,.45)'; x.beginPath(); pa(land.borders); x.stroke();
  x.strokeStyle = '#ff4a4f'; x.lineWidth = 2; x.beginPath(); x.arc(W / 2, H / 2, 14, 0, 7); x.stroke();
  const bar = span > 4000 ? 1000 : span > 1500 ? 500 : 100;
  x.fillStyle = '#fff'; x.fillRect(16, H - 20, bar / span * W, 3); x.font = '700 14px Nunito,sans-serif'; x.textAlign = 'left'; x.fillText(`${bar} km`, 16, H - 28);
  if (!aim && sprite.complete) x.drawImage(sprite, W / 2 - 48, H / 2 - 52, 96, 35);
  const age = nowT() - P.h * 3600, v = heat(P, at[0], at[1]);
  $('irtext').textContent = `Real picture from ${when(P.h * 3600).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    + (age > 0 && age < 864e2 ? `, ${gap(age)} ago. ` : '. ') + 'It senses heat, so it works at night: white is cold cloud or frozen ground, dark is warm. '
    + (v === null ? 'No satellite in this set covers this spot.' : aim ? '' : 'Each dot of the picture is kilometres wide, so the sleigh is drawn in.');
  // close-up photo
  const [z, A] = fit($('photo')), date = shots.dates[i], sh = i >> 6, away = aim ? km(aim.p, s.p) : 0;
  if (!sheets.has(sh)) { const g2 = new Image(); g2.onload = () => airKey = ''; g2.src = `air/${sh}.webp`; sheets.set(sh, g2); }
  const g2 = sheets.get(sh), n = i % 64;
  z.fillStyle = '#142d73'; z.fillRect(0, 0, A, A);
  if (date && g2.complete && g2.naturalWidth) {
    z.imageSmoothingQuality = 'high'; z.drawImage(g2, n % 8 * shots.px, (n >> 3) * shots.px, shots.px, shots.px, 0, 0, A, A);
    if (!aim && flying() && sprite.complete) z.drawImage(sprite, A / 2 - A * .17, A / 2 - A * .07, A * .34, A * .125);
    z.fillStyle = '#fff'; z.fillRect(16, A - 20, A / shots.km * 2, 3); z.font = '700 14px Nunito,sans-serif'; z.fillText('2 km', 16, A - 28);
  } else { z.fillStyle = '#d3e0fa'; z.font = '700 16px Nunito,sans-serif'; z.textAlign = 'center'; z.fillText(date ? 'Loading photo' : 'No clear photo of this stop', A / 2, A / 2); z.textAlign = 'left'; }
  $('phototext').textContent = date ? `${s.name}${away > 6 ? `, the nearest stop with a photo, ${num(away)} km away` : ''}. Taken in daylight on ${new Date(date + 'T12:00').toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' })}, ${shots.km} km across.`
    : `The satellite had no clear view of ${s.name} in the months checked.`;
}
$('follow').onclick = () => point(null);
$('lucky').onclick = () => { const c = towns[Math.floor(Math.random() ** 2 * Math.min(towns.length, 20000))]; if (c) { $('aim').value = label(c); point({ ...c, p: vec(c.lat, c.lon) }); } };
$('height').oninput = () => airKey = '';

// ---------- flight report ----------
const compass = (a, b) => {
  const r = Math.PI / 180, y = Math.sin((b.lon - a.lon) * r) * Math.cos(b.lat * r), x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lon - a.lon) * r);
  return ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round((Math.atan2(y, x) / r + 360) % 360 / 45) % 8];
};
let ranks, usual, sums;
function prepare() {
  const S = route.stops; ranks = []; sums = {};
  S.map((s, i) => [s.kids, i]).sort((a, b) => b[0] - a[0]).forEach(([, i], r) => ranks[i] = r + 1);
  usual = d3.median(S, (s, i) => i ? km(s.p, S[i - 1].p) : 0);
  for (const s of S) sums[s.cc] = (sums[s.cc] || 0) + s.kids;
}
function insights(i) {
  const S = route.stops, s = S[i], a = S[i - 1] || { name: 'the North Pole', p: route.pole, lat: 90, lon: 0, depart: route.meta.leave };
  const m = route.meta, v = m.speed_kmh, [roof, snow, high, tail, cross] = wx[i], hop = km(a.p, s.p), stay = s.depart - s.start;
  const st = route.at(t), left = m.children - st.kids, dawn = (29 - s.utc) * 3600 - s.depart, bed = s.start - (21 - s.utc) * 3600;
  const got = d3.sum(S, q => q.cc === s.cc ? (q.depart <= t ? q.kids : q.start <= t ? q.kids * (t - q.start) / (q.depart - q.start) : 0) : 0) / sums[s.cc];
  const sound = 331.3 * Math.sqrt(1 + high / 273.15) * 3.6, ground = Math.sqrt(v * v - cross * cross) + tail, saved = (hop / v - hop / ground) * 3600;
  const post = d3.least(route.posts, p => km(p.p, s.p)), pd = km(post.p, s.p), local = new Date((base + s.start + s.utc * 3600) * 1000);
  const P = sky && [...passes.values()].filter(Boolean).at(-1), h = P && heat(P, s.lat, s.lon);
  const at = Math.max(0, route.index(t)), far = d3.greatest(d3.range(at + 1, S.length), q => km(S[q].p, S[q - 1].p));
  const share = st.kids / m.children, time = (t - m.leave) / (m.home - m.leave), dec = x => x.toLocaleString(undefined, { maximumFractionDigits: 1 });
  return [
    ['Arrives, local time', clock(local, { timeZone: 'UTC' }), `${gap(bed)} after bedtime, with ${gap(dawn)} to spare before the 5 am cut-off.`],
    ['Children at this stop', num(s.kids), `Number ${num(ranks[i])} of ${num(S.length)} stops by size. It covers every town within about 130 km on the same clock.`],
    [`${country(s.cc)} so far`, `${Math.round(got * 100)}% done`, `${num(sums[s.cc] * got)} of ${num(sums[s.cc])} children there have had their visit.`],
    ['Time on the rooftops', `${dec(stay)} seconds`, `That is ${num(s.kids / stay)} presents a second. Bigger stops get longer, but not in proportion, so he works faster in cities.`],
    ['Hop to get here', `${num(hop)} km`, `From ${a.name}, heading ${compass(a, s)}. It takes ${dec(s.arrive - a.depart)} seconds. A typical hop is ${num(usual)} km.`],
    ['Speed against sound', `Mach ${num(v / sound)}`, `Air at sleigh height is ${high}\u00b0C here, so sound manages only ${num(sound)} km/h. He holds ${num(v)} km/h all night.`],
    ['Wind on the way in', `${Math.abs(tail)} km/h ${tail < 0 ? 'headwind' : 'tailwind'}`, `It ${saved < 0 ? 'costs' : 'saves'} him ${Math.abs(saved) < .1 ? 'less than a tenth of a second' : dec(Math.abs(saved)) + ' seconds'} on this hop, plus ${cross} km/h pushing sideways.`],
    ['Stopping on a roof', `${num(v / 3.6 / 9.81)} g`, `The force if he brakes from full speed in one second. Fighter pilots pass out at about 9 g. The plan ignores braking time.`],
    ['Weather on the roof', `${roof}\u00b0C`, snow > 0 ? `About ${snow} cm of snow is lying in the forecast, so expect tracks.` : roof > 20 ? 'No snow, and warm for a fur-trimmed suit.' : 'No snow is lying in the forecast, so no tracks to find.'],
    ['Cloud overhead', `${s.cloud}%`, s.cloud > 70 ? 'Infrared will mostly lose Rudolph\u2019s nose here, so the tracker leans on its map and radar.' : s.cloud > 30 ? 'Patchy: some infrared sightings of Rudolph\u2019s nose will get through.' : 'Clear enough for infrared to follow Rudolph\u2019s nose down to the roof.'],
    ['Seen from space', h == null ? 'No reading' : h > 170 ? 'Very cold' : h > 125 ? 'Cool' : 'Warm', h == null ? 'The heat picture doesn\u2019t cover this spot.' : h > 170 && roof > 5 && s.cloud < 30 ? 'The real heat picture shows high cloud here, though the forecast expected a mostly clear sky.' : h > 170 ? 'The real heat picture is bright here: high cloud tops or deeply frozen ground.' : h > 125 ? 'The real heat picture is mid-grey here: low cloud or chilly ground.' : 'The real heat picture is dark here: warm ground or sea, with little high cloud.'],
    ['Nearest radar', `${num(pd)} km`, `At ${post.name}. ${pd < 700 ? 'Within its 700 km reach, so he shows up whenever he is airborne.' : 'Beyond its 700 km reach, so only infrared can help.'}`],
    ['Left in the sack', `${num(left / 1000)} tonnes`, `One present each at 1 kg, which is our guess. That is ${dec(left / 1000 / 52310)} times the weight of the Titanic.`],
    ['Pace', share >= time ? 'Ahead' : 'Behind an even pace', `${Math.round(share * 100)}% of presents delivered in ${Math.round(time * 100)}% of the night. Asia is early and crowded, so he builds a lead there.`],
    ['Longest flight left', far === undefined ? 'None' : `${num(km(S[far].p, S[far - 1].p))} km`, far === undefined ? 'Only the trip home remains.' : `${S[far - 1].name} to ${S[far].name}, at ${clock(when(S[far - 1].depart))} your time.`],
    ['Room for delay', gap(d3.min(S.slice(Math.max(at, 0)), q => (29 - q.utc) * 3600 - q.depart)), 'The tightest stop still to come has only this long before its children wake. Lose more and somebody sees him.'],
  ];
}
function report() {
  if (!wx || Date.now() - reportAt < 1500) return;
  reportAt = Date.now();
  const i = stopNow(), s = route.stops[i], done = s.depart <= t;
  $('reporttitle').textContent = `Flight report: ${s.name}, ${country(s.cc)}`;
  $('reportnote').textContent = aim ? `${done ? 'Santa has been here.' : `Santa gets here in ${gap(s.start - t)}.`}${km(aim.p, s.p) > 6 ? ` This is the stop that covers ${aim.near ? 'the spot you chose' : aim.name}.` : ''} Press Follow Santa above to go back to him.`
    : 'Updates as he moves. Point the air camera at any place to get its report instead.';
  const rows = insights(i), box = $('cards');
  if (box.children.length !== rows.length) box.replaceChildren(...rows.map(() => { const d = el('div'); d.append(el('span'), el('b'), el('p')); return d; }));
  rows.forEach((r, k) => r.forEach((x, j) => { const e = box.children[k].children[j]; if (e.textContent !== x) e.textContent = x; }));
}
function why(st) {                                             // the reasons behind the headline card
  const say = (id, x) => { const e = $(id + '-why'); if (e.textContent !== x) e.textContent = x; };
  const S = route.stops, i = st.mode === 'fly' ? st.i : st.i - 1, a = S[i], m = route.meta;
  say('last', a ? `He left ${gap(t - a.depart)} ago after ${num(a.kids)} presents in ${(a.depart - a.start).toFixed(0)} seconds.` : 'He hasn\u2019t made a stop yet.');
  say('next', est?.cands?.length ? 'The tracker\u2019s best guesses: ' + est.cands.map(([q, w]) => `${S[q].name} ${Math.round(w * 100)}%`).join(', ') + '. It weighs distance, bedtimes and which way he seems to be going.' : 'He is on the ground, so there is no direction to go on yet.');
  say('kids', `${(st.kids / m.children * 100).toFixed(1)}% of ${num(m.children)} children. He averages ${num(st.kids / Math.max(1, t - m.leave))} a second.`);
  say('flown', `That is ${(flown(st) / 40075).toFixed(1)} times around the Earth, out of ${(m.distance_km / 40075).toFixed(1)} in the whole night.`);
  say('away', mine ? `Flat out he could reach ${mine.name} in ${gap(km(where(), mine.p) / m.speed_kmh * 3600)}, but he has other children to see first.` : 'Type your town on the right.');
  if (!flying() || !est) return say('err', 'He is at the North Pole.');
  const last = pings.at(-1), off = km(est.p, st.p);
  say('err', `The tracker is 90% sure he is inside this circle. ${last?.kind === 'radar' ? 'Radar has him, so it is tight.' : last ? 'Infrared alone is good to about 60 km.' : 'Nothing has seen him for 40 seconds, so it is spreading.'} It is actually ${num(off)} km out right now.`);
}

// ---------- street cameras ----------
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const pct = c => 100 / (1 + Math.exp(-c.margin));      // 50% = the sighting line
const like = c => `${Math.round(pct(c))} of the 50 points needed`;
let feed = null;
async function cams() {
  try { feed = await json('cameras.json?' + Math.floor(Date.now() / 6e4)); }
  catch { if (!feed) $('camnote').textContent = 'No camera scan yet. Run cctv.py to make one.'; return; }
  const all = feed.cameras, hits = all.filter(c => c.hit), top = all[0], at = new Date(feed.scanned);
  const near = route.stops.reduce((a, s, i) => { const d = km(s.p, vec(51.51, -.13)); return d < a[0] ? [d, s] : a; }, [1e9])[1];
  const due = clock(new Date((base + near.start) * 1000), { timeZone: 'Europe/London' }), off = Math.abs(at / 1000 - base - near.start) / 60;
  $('verdict').textContent = !hits.length ? `No Santa on ${num(all.length)} London cameras yet`
    : `${hits.length === 1 ? 'One camera' : num(hits.length) + ' cameras'} saw something. Is it him?`;
  $('camnote').textContent = `Real street cameras, last checked ${at.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}. `
    + (!hits.length ? `The route puts Santa over London at ${due} London time. Below are the frames that look most like him so far.`
      : `Outlined in red. ` + (off < 20 ? `The route has Santa over London right about then, so look closely.` : `Probably not: he isn't due over London until ${due} London time, and red buses often fool the computer.`));
  $('peek').src = top.img; $('peekname').textContent = hits.length ? 'Is this him?' : 'No camera sighting yet';
  $('peektext').textContent = hits.length ? `${top.name} passed both looks.` : `Closest: ${top.name}, ${like(top)}.`;
  $('wall').replaceChildren(...all.filter(c => c.img).slice(0, 6).map(c => {
    const f = el('figure', c.hit ? 'hit' : ''), d = el('div'), im = el('img'), cap = el('figcaption');
    im.src = c.img; im.alt = `Street camera at ${c.name}`; im.loading = 'lazy'; d.append(im);
    const [x, y, s] = c.box.map(Number);
    if (s) { const b = el('i'); Object.assign(b.style, { left: x / 3.52 + '%', top: y / 2.88 + '%', width: s / 3.52 + '%', height: s / 2.88 + '%' }); d.append(b); }
    cap.append(el('b', '', c.name), `${c.hit ? 'Passed both looks. Is it him?' : `${like(c)}. Looks like ${c.other}.`}`); f.append(d, cap); return f;
  }));
  city();
}
function city() {
  const W = 500, H = 400, C = feed.cameras, X = d3.extent(C, c => +c.lon), Y = d3.extent(C, c => +c.lat);
  const k = Math.min((W - 40) / ((X[1] - X[0]) * .622), (H - 40) / (Y[1] - Y[0]));
  const svg = d3.select('#city').attr('viewBox', `0 0 ${W} ${H}`); svg.selectAll('*').remove();
  svg.selectAll('circle').data([...C].reverse()).join('circle')
    .attr('cx', c => W / 2 + (c.lon - (X[0] + X[1]) / 2) * .622 * k).attr('cy', c => H / 2 - (c.lat - (Y[0] + Y[1]) / 2) * k)
    .attr('r', c => 2.6 + pct(c) / 12).attr('fill', c => c.hit ? '#ff4a4f' : d3.interpolateRgb('#5f8bdc', '#ffcf4a')(Math.min(1, pct(c) / 45)))
    .attr('stroke', '#142d73').attr('stroke-width', .8)
    .on('pointerenter click', (e, c) => $('pick').textContent = `${c.name}: ${like(c)}. Looks like ${c.other}.`);
}

// ---------- scenery ----------
function scene() {
  const tree = (x, y, h) => `<path d="M${x} ${y - h}l${h * .3} ${h * .45}h-${h * .12}l${h * .22} ${h * .45}h-${h * .8}l${h * .22}-${h * .45}h-${h * .12}z" fill="#1f7a4d"/><path d="M${x} ${y - h}l${h * .16} ${h * .24}q-${h * .16} ${h * .1}-${h * .32} 0z" fill="#fff"/><path d="M${x - 3} ${y - h * .1}h6v${h * .12}h-6z" fill="#7a4a2c"/>`;
  const house = (x, y, w, c) => `<path d="M${x} ${y}v-${w * .6}h${w}v${w * .6}z" fill="${c}"/><path d="M${x + w * .68} ${y}v-${w * .6}h${w * .32}v${w * .6}z" fill="#0c1f57" opacity=".16"/><path d="M${x + w * .7} ${y - w * .78}v-${w * .34}h${w * .14}v${w * .4}z" fill="#8d3b35"/>
    <path d="M${x - w * .1} ${y - w * .55}L${x + w / 2} ${y - w * 1.05}L${x + w * 1.1} ${y - w * .55}q-${w * .1} ${w * .1}-${w * .2} 0t-${w * .2} 0t-${w * .2} 0t-${w * .2} 0t-${w * .2} 0t-${w * .2} 0z" fill="#fff"/>
    <path d="M${x + w * .14} ${y - w * .42}h${w * .2}v${w * .2}h-${w * .2}zM${x + w * .64} ${y - w * .42}h${w * .2}v${w * .2}h-${w * .2}z" fill="#ffcf4a"/><path d="M${x + w * .4} ${y}v-${w * .32}q${w * .1}-${w * .1} ${w * .2} 0v${w * .32}z" fill="#7a2f2f"/>`;
  $('village').innerHTML = `<path d="M0 92Q180 30 380 82T760 70T1200 60V170H0z" fill="#a9cdf3"/>${[60, 420, 470, 700, 1010, 1130].map((x, i) => tree(x, 96 + i % 2 * 6, 44 + i % 3 * 9)).join('')}
    <path d="M0 126Q260 72 520 116T980 104T1200 118V170H0z" fill="#d6e8fb"/>${house(150, 122, 62, '#e8574f')}${house(236, 118, 50, '#f3a63c')}${house(610, 124, 66, '#4a8fd8')}${house(846, 114, 54, '#e8574f')}${house(922, 114, 60, '#53a87a')}
    ${tree(330, 134, 62)}${tree(560, 136, 54)}${tree(770, 130, 66)}${tree(1070, 134, 70)}${tree(90, 142, 58)}<path d="M0 150Q300 118 640 148T1200 140V171H0z" fill="#f3f9ff"/>`;
  const c = $('snow'), q = c.getContext('2d'), F = Array.from({ length: 110 }, () => [Math.random(), Math.random(), .6 + Math.random() * 2, Math.random() * 7]);
  const fall = ms => {
    const W = c.clientWidth, H = c.clientHeight; if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    q.clearRect(0, 0, W, H); q.fillStyle = 'rgba(255,255,255,.75)'; q.beginPath();
    for (const [x, y, r, p] of F) { const X = x * W + 14 * Math.sin(ms / 2600 + p), Y = (y + ms * r / 9e4) % 1 * H; q.moveTo(X + r, Y); q.arc(X, Y, r, 0, 7); }
    q.fill(); if (!still) setTimeout(() => requestAnimationFrame(fall), 40);
  };
  requestAnimationFrame(fall);
}

// ---------- controls ----------
function setMode(m) {
  mode = m; $('live').ariaPressed = m === 'live'; $('fast').ariaPressed = m === 'fast';
}
$('live').onclick = () => { setMode('live'); held = false; };
$('fast').onclick = () => { if (mode === 'fast') setMode('hold'); else { if (t >= route.meta.home) t = route.meta.leave; setMode('fast'); held = false; } };
$('zoom').onclick = () => { const on = $('zoom').ariaPressed !== 'true'; $('zoom').ariaPressed = on; held = false; };
$('time').oninput = e => { t = +e.target.value; setMode('hold'); held = false; };
let drag = null;
cv.onpointerdown = e => { drag = [e.clientX, e.clientY, ...view]; cv.setPointerCapture(e.pointerId); };
cv.onpointermove = e => {
  if (!drag) return;
  if (Math.hypot(e.clientX - drag[0], e.clientY - drag[1]) < 6) return;
  held = true; const k = 90 / proj.scale();
  view = [drag[2] + (e.clientX - drag[0]) * k, Math.max(-85, Math.min(85, drag[3] - (e.clientY - drag[1]) * k))];
};
cv.onpointercancel = () => drag = null;
cv.onpointerup = e => {
  const tap = drag && Math.hypot(e.clientX - drag[0], e.clientY - drag[1]) < 6, b = cv.getBoundingClientRect(); drag = null;
  const x = e.clientX - b.left, y = e.clientY - b.top;
  if (!tap || Math.hypot(x - b.width / 2, y - b.height / 2) > Math.min(b.width, b.height) / 2) return;
  const g2 = proj.invert([x, y]); if (!g2) return;
  held = false; const p = vec(g2[1], g2[0]), stop = filter.nearest(p), s = route.stops[stop];
  $('aim').value = ''; point({ lat: g2[1], lon: g2[0], p, stop, near: `${km(p, s.p) < 150 ? 'area around' : 'open space nearest'} ${s.name}` });
  $('air').scrollIntoView();
};

let last = 0;
function frame(ms) {
  requestAnimationFrame(frame);
  if (ms - lastDraw < 33) return;                            // 30 fps is plenty and kind to phones
  const dt = Math.min(.2, (ms - last) / 1000); last = lastDraw = ms;
  // paused time still runs on from where the slider was left
  t = clamp(mode === 'live' ? nowT() : t + dt * (mode === 'fast' ? 60 : 1));
  const want = $('zoom').ariaPressed === 'true' ? 1 : 0;
  close = still ? want : Math.abs(want - close) < .005 ? want : close + (want - close) * .12;
  if (flying()) track(); else { tick = null; est = null; }
  draw();
  if (ms - lastText > 400) { lastText = ms; words(); }
}

// ---------- start ----------
Promise.all([json('route.json'), json('countries-110m.json'), json('clouds.json'), json('score.json'), json('eyes_score.json')]).then(([r, world, c, score, eye]) => {
  route = new Route(r); filter = new Filter(route); base = Date.UTC(route.meta.year, 11, 24) / 1000;
  land = { shape: topojson.feature(world, world.objects.land), coast: topojson.mesh(world, world.objects.countries, (a, b) => a === b), borders: topojson.mesh(world, world.objects.countries, (a, b) => a !== b) };
  clouds = { ...c, d: Uint8Array.from(atob(c.data), x => x.charCodeAt(0)) };
  const m = route.meta;
  let far = 0; route.km = route.stops.map((s, i) => far += km(s.p, i ? route.stops[i - 1].p : route.pole));
  $('time').min = m.leave; $('time').max = m.home; t = clamp(nowT());
  const rows = (id, list, unit) => {
    const max = Math.max(...list.map(x => x[1]));
    $(id).innerHTML = list.map(([n, v], i) => `<div class="${i === list.length - 1 ? 'win' : ''}"><span>${n}</span><b>${num(v)} ${unit}</b><u style="--w:${v / max * 100}%"></u></div>`).join('');
  };
  rows('speeds', [['Time zone by time zone', m.sweep_kmh], ['Always the quickest next stop', m.nearest_kmh], ['Optimised route', m.speed_kmh]], 'km/h');
  rows('errors', [['Latest sighting alone, typical error', score.raw_median], ['Particle filter, typical error', score.est_median]], 'km');
  $('eyetext').textContent = `A Google image model compares each camera clip with phrases like \u201csanta claus\u201d and \u201ca red London bus\u201d, zooming in on red and moving patches. `
    + `Each camera learns its own normal score, and a sudden jump gets a second, closer look. It can't tell Santa from someone in a good costume.`;
  $('eyes').innerHTML = [['Real Santa photos recognised', eye.photo_recall], ['Santas hidden in street scenes, found', eye.planted_recall], ['Ordinary people mistaken for him', eye.people_fooled]]
    .map(([n, v], i) => `<div class="${i < 2 ? 'win' : ''}"><span>${n}</span><b>${Math.round(v * 100)}%</b><u style="--w:${v * 100}%"></u></div>`).join('');
  $('foot').textContent = `The sleigh, its infrared and its radar are simulated. The street cameras are real, and so is the world he flies through: ${num(m.towns)} towns from GeoNames, `
    + `${(m.children / 1e9).toFixed(2)} billion children aged 0 to 12 from UN World Population Prospects 2024, and wind and cloud from NOAA GFS runs of ${m.gfs.join(' and ')}. `
    + `Towns are grouped into ${num(route.stops.length)} stops. How long he spends at each is our assumption.`;
  prepare(); hours(); words(); requestAnimationFrame(frame);
  Promise.all([json('photos.json'), json('infrared.json'), json('weather.json')]).then(([a, b, w]) => { shots = a; sky = b; wx = w; }).catch(e => $('irtext').textContent = `The air camera could not load (${e.message}).`); scene(); cams(); setInterval(cams, 120000);
  return fetch('towns.csv').then(r => r.text());
}).then(csv => {
  towns = csv.trim().split('\n').slice(1).map(l => { const [name, cc, lat, lon, stop, state] = l.split(','); return { name, cc, lat: +lat, lon: +lon, stop: +stop, state, key: fold(name) }; });
  let saved = null; try { saved = JSON.parse(localStorage.getItem('santa-town')); } catch {}
  const old = saved && towns.find(c => c.name === saved[0] && c.cc === saved[1] && Math.abs(c.lat - saved[2]) < .02);
  const city = fold((Intl.DateTimeFormat().resolvedOptions().timeZone || '').split('/').pop().replace(/_/g, ' '));
  const guess = towns.find(c => c.key === city || c.key === city + ' city');
  if (document.activeElement === $('town')) $('town').dispatchEvent(new Event('input'));
  else if (old) choose(old); else if (guess) choose(guess, true);
  if (!mine) $('eta').textContent = 'Type a town to see when he arrives.';
}).catch(e => { $('where').textContent = 'The sleigh is out of range'; $('ping').textContent = `Could not load the tracker (${e.message}). Reload to try again.`; });
}
