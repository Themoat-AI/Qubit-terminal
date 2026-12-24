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
  const { leave, home } = route.meta, st = route.at(t);
  $('kids').textContent = num(st.kids);
  $('clock').textContent = when(t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  if (document.activeElement !== $('time') || mode !== 'hold') $('time').value = t;
  if (!flying()) {
    $('where').textContent = t >= home ? 'Santa is home at the North Pole' : 'Santa is loading the sleigh';
    $('sub').textContent = t >= home ? 'Every stop was made before dawn. Drag the slider to watch the night again.'
      : `He leaves the North Pole in ${gap(leave - nowT())}. Drag the slider to preview the night.`;
    $('err').textContent = 'Parked'; $('ping').textContent = '\u00a0';
  } else if (est) {
    const s = route.stops[filter.nearest(est.p)], away = km(s.p, est.p);
    $('where').textContent = `Santa is ${away > 400 ? 'heading past' : est.roof > .5 ? 'in' : 'over'} ${s.name}, ${country(s.cc)}`;
    const to = route.stops[est.to];
    $('sub').textContent = est.roof > .5 ? 'On the rooftops now.'
      : `Flying at ${num(route.meta.speed_kmh)} km/h.` + (to && est.pTo > .3 ? ` Probably heading for ${to.name} (${Math.round(est.pTo * 100)}%).` : '');
    $('err').textContent = `within ${num(Math.max(5, est.r90))} km`;
    const p = pings.at(-1);
    $('ping').textContent = p ? `Last sighting: ${p.kind === 'ir' ? 'infrared, Rudolph\u2019s nose' : 'radar'}. Cloud over ${s.name}: ${s.cloud}%.`
      : `No sightings for 40 seconds. Cloud over ${s.name}: ${s.cloud}%.`;
  }
  town(); hoursNow();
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
    im.data[o] = 255; im.data[o + 1] = 232; im.data[o + 2] = 232; im.data[o + 3] = Math.max(0, cl - 45) * 1.5;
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
  sea.addColorStop(0, '#8f1a35'); sea.addColorStop(1, '#4d0616');
  g.fillStyle = sea; g.fillRect(0, 0, W, H);
  g.beginPath(); path(land.shape); g.fillStyle = '#b8415a'; g.fill();
  g.beginPath(); path(land.borders); g.strokeStyle = '#8f2a42'; g.lineWidth = .7; g.stroke();
  cloudLayer(rad, W / 2, H / 2, W, H);
  // night side, from the real position of the sun
  const day = (Date.UTC(route.meta.year, 11, 24) - Date.UTC(route.meta.year, 0, 0)) / 864e5 + t / 86400;
  const dec = -23.44 * Math.cos(2 * Math.PI * (day + 10) / 365.24);
  g.beginPath(); path(d3.geoCircle().center([-(t / 3600 - 12) * 15 + 180, -dec]).radius(90)());
  g.fillStyle = 'rgba(38,2,14,.42)'; g.fill();

  const mid = vec(-view[1], -view[0]), at = route.index(t), z = 1 + close * 2.2;
  const seen = p => p[0] * mid[0] + p[1] * mid[1] + p[2] * mid[2] > .02;
  for (const done of [false, true]) {
    g.fillStyle = done ? '#fff6f0' : 'rgba(250,176,186,.55)'; g.beginPath();
    route.stops.forEach((s, i) => {
      if ((i <= at) !== done || !seen(s.p)) return;
      const [x, y] = proj([s.lon, s.lat]), r = (done ? .75 : .6) * z * (1 + Math.min(1.6, Math.sqrt(s.kids / 3e6)));
      g.moveTo(x + r, y); g.arc(x, y, r, 0, 7);
    });
    g.fill();
  }
  if (flying()) {
    const tail = route.stops.slice(Math.max(0, at - 40), at + 1);
    g.lineWidth = 1.6 + close; g.strokeStyle = '#bdeaf6'; g.lineJoin = 'round';
    for (let i = 1; i <= tail.length; i++) {
      const a = tail[i - 1], b = i < tail.length ? [tail[i].lon, tail[i].lat] : [ll[1], ll[0]];
      g.globalAlpha = .1 + .9 * i / tail.length;
      g.beginPath(); path({ type: 'LineString', coordinates: [[a.lon, a.lat], b] }); g.stroke();
    }
    g.globalAlpha = 1;
    if (close > .5 && est) {
      g.fillStyle = 'rgba(189,234,246,.4)'; g.beginPath();
      for (const a of filter.parts || []) { const q = geo(a.p), [x, y] = proj([q[1], q[0]]); g.rect(x - 1, y - 1, 2, 2); }
      g.fill();
      g.beginPath(); path(d3.geoCircle().center([ll[1], ll[0]]).radius(Math.max(5, est.r90) / R * 180 / Math.PI)());
      g.strokeStyle = '#bdeaf6'; g.lineWidth = 2; g.stroke();
      for (const p of pings) {
        if (!seen(p.p)) continue;
        const q = geo(p.p), [x, y] = proj([q[1], q[0]]);
        g.globalAlpha = 1 - (t - p.t) / 40; g.beginPath(); g.strokeStyle = '#fff'; g.arc(x, y, p.kind === 'ir' ? 7 : 3, 0, 7); g.stroke();
      }
      g.globalAlpha = 1; g.font = '600 14px Figtree,sans-serif'; g.textAlign = 'left';
      const boxes = [];
      for (const s of route.stops.filter(s => seen(s.p) && km(s.p, here) < 700).sort((a, b) => b.kids - a.kids).slice(0, 14)) {
        const [x, y] = proj([s.lon, s.lat]), w = g.measureText(s.name).width;
        const hit = boxes.some(b => x < b[0] + b[2] + 8 && x + w + 8 > b[0] && Math.abs(y - b[1]) < 18)
          || (Math.abs(x + w / 2 - W / 2) < 60 + w / 2 && y > H / 2 - 62 && y < H / 2 + 8);
        if (hit || boxes.length > 7) continue;
        boxes.push([x, y, w]); g.fillStyle = 'rgba(77,6,22,.75)'; g.fillRect(x + 6, y - 9, w + 8, 18);
        g.fillStyle = '#fff6f0'; g.fillText(s.name, x + 10, y + 5);
      }
    }
  }
  if (mine && seen(mine.p)) {
    const [x, y] = proj([mine.lon, mine.lat]);
    g.fillStyle = '#fff'; g.strokeStyle = '#2b050d'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x - 6, y - 11); g.arc(x, y - 14, 6.7, Math.PI * .85, Math.PI * 2.15); g.closePath(); g.fill(); g.stroke();
  }
  g.restore();
  g.beginPath(); g.arc(W / 2, H / 2, full, 0, 7); g.strokeStyle = '#e9a3ae'; g.lineWidth = 2; g.stroke();
  if (seen(here) && sprite.complete) {
    const [x, y] = proj([ll[1], ll[0]]), w = Math.max(92, W * .19), h = w * 88 / 240, nx = flying() && route.stops[at + 1];
    let flip = false;
    if (nx) { const q = proj([nx.lon, nx.lat]); flip = q[0] < x - 1; }
    g.save(); g.translate(x, y - h * .62); if (flip) g.scale(-1, 1); g.drawImage(sprite, -w / 2, -h / 2, w, h); g.restore();
    g.fillStyle = '#bdeaf6'; g.beginPath(); g.arc(x, y, 3.5, 0, 7); g.fill();
  }
}

// ---------- town search ----------
const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
let hits = [], pick = 0;
function choose(c, guessed) {
  mine = { ...c, p: vec(c.lat, c.lon), guessed }; $('town').value = label(c); shut(); town();
  if (!guessed) try { localStorage.setItem('santa-town', JSON.stringify([c.name, c.cc, c.lat])); } catch {}
}
function town() {
  if (!mine) return;
  const s = route.stops[mine.stop], d = s.start - nowT();
  const local = new Date((base + s.start + s.utc * 3600) * 1000);
  const at = `${clock(local, { timeZone: 'UTC' })} ${local.toLocaleDateString([], { weekday: 'long', timeZone: 'UTC' })}`;
  const head = document.createElement('strong'), rest = document.createElement('span');
  head.textContent = d > 0 ? `About ${at}` : `Santa came at about ${at}`;
  rest.textContent = (d > 0 ? `That's ${mine.name} time, ${gap(d)} from now. Be asleep by 9.` : `That's ${mine.name} time, ${gap(d)} ago.`)
    + (mine.guessed ? ' Guessed from your clock; type your own town above.' : '');
  $('eta').replaceChildren(head, rest);
}
function shut() { $('list').hidden = true; $('town').setAttribute('aria-expanded', 'false'); $('town').removeAttribute('aria-activedescendant'); }
function show() {
  $('list').replaceChildren(...hits.map((c, i) => {
    const li = document.createElement('li');
    li.id = 'hit' + i; li.role = 'option'; li.setAttribute('aria-selected', i === pick);
    li.textContent = label(c);
    const same = hits.filter(h => label(h) === label(c)).length > 1;
    if (same) li.textContent += ` (near ${route.stops[c.stop].name})`;
    li.onpointerdown = e => { e.preventDefault(); choose(c); };
    return li;
  }));
  $('list').hidden = !hits.length; $('town').setAttribute('aria-expanded', String(!!hits.length));
  if (hits.length) $('town').setAttribute('aria-activedescendant', 'hit' + pick);
}
$('town').addEventListener('focus', e => e.target.select());
$('town').addEventListener('blur', shut);
$('town').addEventListener('input', e => {
  const [q, where] = fold(e.target.value).split(',').map(s => s.trim());
  hits = []; pick = 0;
  if (q.length > 1) for (const c of towns) {                // biggest towns first
    if (c.key.startsWith(q) && (!where || fold(country(c.cc)).startsWith(where) || fold(label(c)).startsWith(`${q}, ${where}`))) hits.push(c);
    if (hits.length === 8) break;
  }
  show();
  if (q.length > 1 && towns.length && !hits.length) $('eta').textContent = 'No town by that name. Try the nearest bigger one.';
});
$('town').addEventListener('keydown', e => {
  if (!hits.length || $('list').hidden) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { pick = (pick + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length; show(); e.preventDefault(); }
  else if (e.key === 'Enter') { choose(hits[pick]); e.preventDefault(); }
  else if (e.key === 'Escape') shut();
});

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
  held = true; const k = 90 / proj.scale();
  view = [drag[2] + (e.clientX - drag[0]) * k, Math.max(-85, Math.min(85, drag[3] - (e.clientY - drag[1]) * k))];
};
cv.onpointerup = cv.onpointercancel = () => drag = null;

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
Promise.all([json('route.json'), json('countries-110m.json'), json('clouds.json'), json('score.json')]).then(([r, world, c, score]) => {
  route = new Route(r); filter = new Filter(route); base = Date.UTC(route.meta.year, 11, 24) / 1000;
  land = { shape: topojson.feature(world, world.objects.land), borders: topojson.mesh(world, world.objects.countries, (a, b) => a !== b) };
  clouds = { ...c, d: Uint8Array.from(atob(c.data), x => x.charCodeAt(0)) };
  const m = route.meta;
  $('time').min = m.leave; $('time').max = m.home; t = clamp(nowT());
  const rows = (id, list, unit) => {
    const max = Math.max(...list.map(x => x[1]));
    $(id).innerHTML = list.map(([n, v], i) => `<div class="${i === list.length - 1 ? 'win' : ''}"><span>${n}</span><b>${num(v)} ${unit}</b><u style="--w:${v / max * 100}%"></u></div>`).join('');
  };
  rows('speeds', [['Time zone by time zone', m.sweep_kmh], ['Always the quickest next stop', m.nearest_kmh], ['Optimised route', m.speed_kmh]], 'km/h');
  rows('errors', [['Latest sighting alone, typical error', score.raw_median], ['Particle filter, typical error', score.est_median]], 'km');
  $('skytext').textContent = `Flight times use NOAA's forecast of the wind at about 10 km up, and the clouds on the globe are the same forecast. `
    + `Over ${num(m.distance_km)} km, winds average a ${Math.abs(m.tailwind_kmh)} km/h ${m.tailwind_kmh < 0 ? 'headwind' : 'tailwind'}. He has to head west with the night, while the jet stream blows east.`;
  $('foot').textContent = `The sleigh and its sensor readings are simulated. The world it flies through is real: ${num(m.towns)} towns from GeoNames, `
    + `${(m.children / 1e9).toFixed(2)} billion children aged 0 to 12 from UN World Population Prospects 2024, and wind and cloud from NOAA GFS runs of ${m.gfs.join(' and ')}. `
    + `Towns are grouped into ${num(route.stops.length)} stops. How long he spends at each is our assumption.`;
  hours(); words(); requestAnimationFrame(frame);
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
}).catch(e => { $('where').textContent = 'The sleigh is out of range'; $('sub').textContent = `Could not load the tracker (${e.message}). Reload to try again.`; });
}
