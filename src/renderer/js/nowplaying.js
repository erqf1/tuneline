// „Jetzt läuft“: großes Cover auf verschwommenem Hintergrund, Songtext oder die nächsten Songs daneben.
// Anordnung (Mitte / unten links), Seitenleiste und Visualizer lassen sich im Menü oben rechts wählen.
import { h, $, showMenu } from './ui.js';
import { icon, svg } from './icons.js';
import { S, t, songOf, titleOf, artistOf, coverUrl, fmtTime, hueFor, albumKey } from './state.js';

let A = null;
let raf = 0;
let canvas = null;
export const FEATURES_12 = true;
let lyricsFor = null;
let lyrics = null; // { lines: [{ t, text }] | null, plain, state }
let lyricIndex = -1;
let nextLimit = 200;
let shownPath = undefined;
let bgFront = 0;
let tint = { r: 132, g: 204, b: 22 }; // Farbe aus dem Cover, für den Visualizer
let spec = null; // geglättetes Spektrum 0..1
let bass = 0;

const VISUALS = ['off', 'pulse', 'wave', 'ring'];
const layout = () => (S.settings.nowLayout === 'corner' ? 'corner' : 'center');
const side = () => (['next', 'lyrics', 'off'].includes(S.settings.nowSide) ? S.settings.nowSide : 'next');
const visual = () => (VISUALS.includes(S.settings.visual) ? S.settings.visual : 'off');

export function setActions(a) {
  A = a;
}
export const isOpen = () => !!$('#now') && !$('#now').classList.contains('out');

export function open() {
  if (isOpen()) return;
  const old = $('#now');
  if (old) old.remove();
  const tab = (id, label) => h('button', { class: id === side() ? 'on' : '', text: label, 'data-side': id, onclick: () => setOpt('nowSide', id) });
  const root = h('div', { id: 'now', tabindex: '-1' },
    h('div', { class: 'now-bg' }), h('div', { class: 'now-bg' }),
    canvas = h('canvas', { class: 'now-vis' }),
    h('div', { class: 'now-top' },
      h('div', { class: 'spacer' }),
      h('button', { class: 'icon-btn', title: t('tempo'), onclick: (e) => A.tempoMenu(e) }, icon('wave', 18)),
      h('button', { class: 'icon-btn now-view-btn', title: t('nowView'), onclick: viewMenu }, icon('layout', 18))),
    h('div', { class: 'now-main' },
      h('div', { class: 'now-info' },
        h('div', { class: 'now-cover' }),
        h('div', { class: 'now-meta' }, h('div', { class: 'now-title' }), h('div', { class: 'now-artist' }))),
      h('div', { class: 'now-panel' },
        h('div', { class: 'seg side-seg' }, tab('next', t('upNext')), tab('lyrics', t('lyrics'))),
        h('div', { class: 'now-next' }),
        h('div', { class: 'now-lyrics' }))),
    h('button', { class: 'now-close', title: `${t('close')} (Esc)`, onclick: close }, icon('collapse', 18)));
  shownPath = undefined;
  applyLayout(root);
  document.body.append(root);
  root.focus();
  update();
  loop();
}
function applyLayout(root = $('#now')) {
  if (!root) return;
  root.dataset.layout = layout();
  root.dataset.side = side();
  root.dataset.vis = visual();
  root.querySelectorAll('.side-seg button').forEach((b) => b.classList.toggle('on', b.dataset.side === side()));
}
function setOpt(key, value) {
  S.settings[key] = value;
  A.saveSettings();
  applyLayout();
  update();
}
function viewMenu(e) {
  const r = e.currentTarget.getBoundingClientRect();
  showMenu([
    { header: t('nowLayout') },
    { label: t('nowLayoutCenter'), checked: layout() === 'center', run: () => setOpt('nowLayout', 'center') },
    { label: t('nowLayoutCorner'), checked: layout() === 'corner', run: () => setOpt('nowLayout', 'corner') },
    '-',
    { header: t('nowSide') },
    { label: t('upNext'), checked: side() === 'next', run: () => setOpt('nowSide', 'next') },
    { label: t('lyrics'), checked: side() === 'lyrics', run: () => setOpt('nowSide', 'lyrics') },
    { label: t('nowSideOff'), checked: side() === 'off', run: () => setOpt('nowSide', 'off') },
    '-',
    { header: t('visualizer') },
    ...[['off', t('visOff')], ['pulse', t('visPulse')], ['wave', t('visWave')], ['ring', t('visRing')]].map(([v, l]) => ({ label: l, checked: visual() === v, run: () => setOpt('visual', v) })),
  ], r.right, r.bottom + 6, { alignRight: true });
}
export function close() {
  const el = $('#now');
  if (!el || el.classList.contains('out')) return;
  el.classList.add('out');
  const done = () => {
    if (!el.classList.contains('out')) return;
    cancelAnimationFrame(raf);
    raf = 0;
    canvas = null;
    el.remove();
  };
  if (S.settings.motion === false || matchMedia('(prefers-reduced-motion: reduce)').matches) done();
  else setTimeout(done, 200);
}

export function update() {
  const root = $('#now');
  if (!root || root.classList.contains('out')) return;
  const p = S.player.path;
  const s = songOf(p);
  const url = coverUrl(s);
  const hue = hueFor((s && (s.album || s.artist)) || p || '');
  root.style.setProperty('--h', hue);
  if (shownPath !== p) {
    const first = shownPath === undefined;
    shownPath = p;
    // Hintergrund überblenden, Cover kurz einblenden
    const bgs = root.querySelectorAll('.now-bg');
    bgFront = first ? 0 : 1 - bgFront;
    bgs[bgFront].style.backgroundImage = url ? `url("${url}")` : 'none';
    bgs[bgFront].classList.add('on');
    bgs[1 - bgFront].classList.remove('on');
    const cov = $('.now-cover', root);
    cov.replaceChildren(url ? h('img', { src: url, alt: '', draggable: 'false' }) : h('div', { class: 'ph', style: { '--h': hue }, html: svg('note', 120) }));
    if (!first) {
      cov.classList.remove('swap');
      void cov.offsetWidth;
      cov.classList.add('swap');
      const meta = $('.now-meta', root);
      meta.classList.remove('swap');
      void meta.offsetWidth;
      meta.classList.add('swap');
    }
    readTint(url, hue);
  }
  $('.now-title', root).textContent = p ? titleOf(s, p) : t('nothingPlaying');
  const artist = $('.now-artist', root);
  artist.replaceChildren();
  if (s && s.artist) artist.append(h('a', { text: s.artist, onclick: () => {
    close();
    A.open('artist', (s.albumArtist || s.artist).toLowerCase());
  } }));
  if (s && s.album) artist.append(h('span', { class: 'dot', text: ' · ' }), h('a', { text: s.album, onclick: () => {
    close();
    A.open('album', albumKey(s));
  } }));
  const next = $('.now-next', root);
  const lyr = $('.now-lyrics', root);
  next.classList.toggle('hidden', side() !== 'next');
  lyr.classList.toggle('hidden', side() !== 'lyrics');
  if (side() === 'next') {
    const q = S.player.queue;
    const upcoming = q.slice(S.player.pos + 1, S.player.pos + 1 + nextLimit);
    next.replaceChildren(...upcoming.map((path, i) => {
      const x = songOf(path);
      return h('button', { class: 'next-item', onclick: () => S.player.playUpcoming(S.player.pos + 1 + i) },
        h('span', { class: 'n', text: i + 1 }),
        h('span', { class: 'tt' }, h('span', { class: 'name', text: titleOf(x, path) }), h('span', { class: 'sub', text: artistOf(x) })),
        h('span', { class: 'time', text: x && x.duration ? fmtTime(x.duration) : '' }));
    }));
    const rest = q.length - (S.player.pos + 1) - upcoming.length;
    if (rest > 0) next.append(h('button', { class: 'btn more-btn', text: t('showMoreN', { n: rest }), onclick: () => {
      nextLimit += 200;
      update();
    } }));
    if (!upcoming.length) next.append(h('div', { class: 'hint', text: S.player.repeat === 'all' ? t('repeatAllNote') : S.player.radio && S.settings.autoplay !== false ? t('autoplayNote') : t('queueEnd') }));
  }
  if (side() === 'lyrics') loadLyrics(p, s);
}

/** Mittlere Farbe des Covers (kräftig gemacht), damit der Visualizer zum Bild passt */
function readTint(url, hue) {
  const fallback = () => {
    const c = hslToRgb(hue / 360, 0.6, 0.6);
    tint = c;
  };
  if (!url) return fallback();
  const img = new Image();
  img.onload = () => {
    try {
      const c = document.createElement('canvas');
      c.width = c.height = 16;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0, 16, 16);
      const d = g.getImageData(0, 0, 16, 16).data;
      let r = 0, gg = 0, b = 0, w = 0;
      for (let i = 0; i < d.length; i += 4) {
        const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
        const sat = mx ? (mx - mn) / mx : 0;
        const k = 0.15 + sat * sat * 2 + (mx > 40 ? 0.2 : 0); // bunte Pixel zählen mehr
        r += d[i] * k;
        gg += d[i + 1] * k;
        b += d[i + 2] * k;
        w += k;
      }
      const [hh, ss] = rgbToHsl(r / w, gg / w, b / w);
      tint = hslToRgb(hh, Math.max(0.5, Math.min(0.9, ss * 1.4)), 0.62);
    } catch {
      fallback();
    }
  };
  img.onerror = fallback;
  img.src = url;
}
function rgbToHsl(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const hh = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [hh / 6, s, l];
}
function hslToRgb(hh, s, l) {
  const f = (n) => {
    const k = (n + hh * 12) % 12, a = s * Math.min(l, 1 - l);
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return { r: f(0), g: f(8), b: f(4) };
}

// ---------------------------------------------------------------- Songtexte (LRCLIB, im Hauptprozess zwischengespeichert)
async function loadLyrics(p, s) {
  const lyr = $('#now .now-lyrics');
  if (!lyr) return;
  if (lyricsFor === p && lyrics) return renderLyrics();
  lyricsFor = p;
  lyrics = { state: 'loading' };
  lyricIndex = -1;
  renderLyrics();
  if (!p) return;
  const r = await window.api.lyrics({ path: p, title: titleOf(s, p), artist: (s && s.artist) || '', album: (s && s.album) || '', duration: (s && s.duration) || 0 });
  if (lyricsFor !== p) return;
  lyrics = { state: r && (r.synced || r.plain) ? 'ok' : 'none', lines: r && r.synced ? parseLrc(r.synced) : null, plain: r && r.plain };
  renderLyrics();
}
function parseLrc(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const tags = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    const words = line.replace(/\[[^\]]*\]/g, '').trim();
    for (const m of tags) out.push({ t: Number(m[1]) * 60 + Number(m[2]), text: words });
  }
  return out.sort((a, b) => a.t - b.t);
}
function renderLyrics() {
  const lyr = $('#now .now-lyrics');
  if (!lyr) return;
  if (!lyrics || lyrics.state === 'loading') return lyr.replaceChildren(h('div', { class: 'hint', text: t('lyricsLoading') }));
  if (lyrics.state === 'none') return lyr.replaceChildren(h('div', { class: 'hint lyr-none', text: t('lyricsNone') }));
  if (lyrics.lines && lyrics.lines.length) {
    lyr.replaceChildren(...lyrics.lines.map((l, i) => h('div', { class: 'lyr-line', 'data-i': i, text: l.text || '♪', onclick: () => S.player.seek(l.t) })));
    lyricIndex = -1;
    syncLyrics();
  } else lyr.replaceChildren(h('div', { class: 'lyr-plain', text: lyrics.plain || '' }));
}
export function syncLyrics() {
  if (side() !== 'lyrics' || !lyrics || !lyrics.lines) return;
  const tNow = S.player.time + 0.25;
  let i = -1;
  for (let k = 0; k < lyrics.lines.length; k++) if (lyrics.lines[k].t <= tNow) i = k; else break;
  if (i === lyricIndex) return;
  lyricIndex = i;
  const lyr = $('#now .now-lyrics');
  if (!lyr) return;
  lyr.querySelectorAll('.lyr-line').forEach((el) => {
    const k = Number(el.dataset.i);
    el.classList.toggle('on', k === i);
    el.classList.toggle('past', k < i);
  });
  const cur = lyr.querySelector('.lyr-line.on');
  if (cur) lyr.scrollTo({ top: cur.offsetTop - lyr.clientHeight * 0.38, behavior: 'smooth' });
}

// ---------------------------------------------------------------- Visualizer
// Spektrum in dB, logarithmisch verteilt, Höhen angehoben (sonst wirken sie immer leer),
// schnell hoch, langsam runter – so folgt er dem Takt, ohne zu zappeln.
function readSpectrum(an, n) {
  const db = new Float32Array(an.frequencyBinCount);
  an.getFloatFrequencyData(db);
  const sr = S.player.ctx ? S.player.ctx.sampleRate : 48000;
  const fMin = 40, fMax = 14000;
  if (!spec || spec.length !== n) spec = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const f0 = fMin * Math.pow(fMax / fMin, i / n), f1 = fMin * Math.pow(fMax / fMin, (i + 1) / n);
    const b0 = Math.floor((f0 / (sr / 2)) * db.length), b1 = Math.max(b0 + 1, Math.floor((f1 / (sr / 2)) * db.length));
    let sum = 0, cnt = 0;
    for (let b = b0; b < b1 && b < db.length; b++) {
      sum += db[b];
      cnt++;
    }
    const tilt = 9 * (i / n); // +9 dB zu den Höhen hin
    const v = Math.max(0, Math.min(1, ((cnt ? sum / cnt : -120) + tilt + 82) / 58));
    const shaped = v * v;
    spec[i] += (shaped - spec[i]) * (shaped > spec[i] ? 0.55 : 0.12);
  }
  let lo = 0;
  const nb = Math.max(2, Math.round(n * 0.12));
  for (let i = 0; i < nb; i++) lo += spec[i];
  lo /= nb;
  bass += (lo - bass) * (lo > bass ? 0.5 : 0.08);
  return spec;
}
function coverBox() {
  const cov = $('#now .now-cover');
  if (!cov || !canvas) return null;
  const a = cov.getBoundingClientRect(), c = canvas.getBoundingClientRect();
  return { x: a.left - c.left + a.width / 2, y: a.top - c.top + a.height / 2, size: a.width };
}
const rgba = (a) => `rgba(${tint.r}, ${tint.g}, ${tint.b}, ${a})`;

function loop() {
  raf = requestAnimationFrame(loop);
  if (!canvas) return;
  syncLyrics();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth, hgt = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hgt * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(hgt * dpr);
  }
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, hgt);
  const an = S.player.analyser;
  const cov = $('#now .now-cover');
  const mode = visual();
  if (mode === 'off' || !an || !S.player.playing) {
    bass *= 0.9;
    if (cov) cov.style.setProperty('--pulse', mode === 'pulse' ? (1 + bass * 0.04).toFixed(4) : '1');
    if (mode === 'off' || !an) return;
  }
  const box = coverBox();
  if (mode === 'pulse') {
    readSpectrum(an, 48);
    if (cov) cov.style.setProperty('--pulse', (1 + bass * 0.045).toFixed(4));
    if (!box) return;
    // weiches Leuchten hinter dem Cover, atmet mit dem Bass
    const r = box.size * (0.62 + bass * 0.5);
    const grad = g.createRadialGradient(box.x, box.y, box.size * 0.2, box.x, box.y, r * 1.6);
    grad.addColorStop(0, rgba(0.18 + bass * 0.55));
    grad.addColorStop(0.45, rgba(0.08 + bass * 0.22));
    grad.addColorStop(1, rgba(0));
    g.fillStyle = grad;
    g.fillRect(0, 0, w, hgt);
    return;
  }
  if (mode === 'wave') {
    const n = 64;
    const v = readSpectrum(an, n);
    // gespiegelt: Bass in der Mitte, Höhen nach außen; weiche Kurve, die nach oben ausläuft
    const base = hgt, amp = Math.min(hgt * 0.24, 230);
    const pts = [];
    for (let i = n - 1; i >= 0; i--) pts.push(v[i]);
    for (let i = 0; i < n; i++) pts.push(v[i]);
    const step = w / (pts.length - 1);
    const edge = (k) => Math.sin((k / (pts.length - 1)) * Math.PI); // an den Rändern ruhiger
    for (const layer of [{ a: 0.18, s: 1.25, blur: 40 }, { a: 0.5, s: 1, blur: 18 }]) {
      g.beginPath();
      g.moveTo(0, base);
      let px = 0, py = base - pts[0] * amp * layer.s * edge(0);
      g.lineTo(px, py);
      for (let k = 1; k < pts.length; k++) {
        const x = k * step, y = base - pts[k] * amp * layer.s * (0.25 + 0.75 * edge(k));
        g.quadraticCurveTo(px, py, (px + x) / 2, (py + y) / 2);
        px = x;
        py = y;
      }
      g.lineTo(w, base);
      g.closePath();
      const grad = g.createLinearGradient(0, base - amp * 1.3, 0, base);
      grad.addColorStop(0, rgba(0));
      grad.addColorStop(1, rgba(layer.a));
      g.fillStyle = grad;
      g.shadowColor = rgba(0.6);
      g.shadowBlur = layer.blur;
      g.fill();
    }
    g.shadowBlur = 0;
    return;
  }
  // Ring: feine Strahlen rund um das Cover, links und rechts gespiegelt
  if (!box) return;
  const half = 60;
  const v = readSpectrum(an, half);
  const r0 = box.size * 0.74;
  const maxLen = box.size * 0.32;
  g.lineCap = 'round';
  g.lineWidth = Math.max(2, box.size / 150);
  g.shadowColor = rgba(0.8);
  g.shadowBlur = 12;
  for (let k = 0; k < half * 2; k++) {
    const i = k < half ? k : half * 2 - 1 - k;
    const a = (k / (half * 2)) * Math.PI * 2 - Math.PI / 2;
    const len = 2 + v[i] * maxLen;
    const cs = Math.cos(a), sn = Math.sin(a);
    g.strokeStyle = rgba(0.35 + v[i] * 0.65);
    g.beginPath();
    g.moveTo(box.x + cs * r0, box.y + sn * r0);
    g.lineTo(box.x + cs * (r0 + len), box.y + sn * (r0 + len));
    g.stroke();
  }
  g.shadowBlur = 0;
}
