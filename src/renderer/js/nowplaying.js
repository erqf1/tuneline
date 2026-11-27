// „Jetzt läuft“: großes Cover auf verschwommenem Hintergrund, Visualizer und die nächsten Songs.
import { h, $ } from './ui.js';
import { icon, svg } from './icons.js';
import { S, t, songOf, titleOf, artistOf, coverUrl, fmtTime, hueFor, albumKey } from './state.js';

let A = null;
let raf = 0;
let canvas = null;
let mode = 'bars';
let peaks = null;

export function setActions(a) {
  A = a;
}
export const isOpen = () => !!$('#now');

export function open() {
  if (isOpen()) return;
  mode = S.settings.visual || 'bars';
  const root = h('div', { id: 'now', tabindex: '-1' },
    h('div', { class: 'now-bg' }),
    h('div', { class: 'now-top' },
      h('button', { class: 'icon-btn', title: `${t('close')} (Esc)`, onclick: close }, icon('collapse', 20)),
      h('div', { class: 'spacer' }),
      h('div', { class: 'seg vis-seg' }, [['bars', t('visBars')], ['wave', t('visWave')], ['ring', t('visRing')], ['off', t('visOff')]].map(([v, l]) => h('button', { class: v === mode ? 'on' : '', text: l, onclick: (e) => {
        mode = v;
        S.settings.visual = v;
        A.saveSettings();
        e.currentTarget.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === e.currentTarget));
      } })))),
    h('div', { class: 'now-main' },
      h('div', { class: 'now-left' },
        h('div', { class: 'now-cover' }),
        h('div', { class: 'now-title' }),
        h('div', { class: 'now-artist' })),
      h('div', { class: 'now-right' }, h('h3', { text: t('upNext') }), h('div', { class: 'now-next' }))),
    canvas = h('canvas', { class: 'now-vis' }));
  document.body.append(root);
  root.focus();
  update();
  loop();
}
export function close() {
  cancelAnimationFrame(raf);
  raf = 0;
  const el = $('#now');
  if (el) el.remove();
  canvas = null;
}

export function update() {
  const root = $('#now');
  if (!root) return;
  const p = S.player.path;
  const s = songOf(p);
  const url = coverUrl(s);
  const hue = hueFor((s && (s.album || s.artist)) || p || '');
  root.style.setProperty('--h', hue);
  $('.now-bg', root).style.backgroundImage = url ? `url("${url}")` : 'none';
  const cov = $('.now-cover', root);
  cov.replaceChildren(url ? h('img', { src: url, alt: '', draggable: 'false' }) : h('div', { class: 'ph', style: { '--h': hue }, html: svg('note', 120) }));
  $('.now-title', root).textContent = p ? titleOf(s, p) : t('nothingPlaying');
  const artist = $('.now-artist', root);
  artist.replaceChildren();
  if (s && s.artist) artist.append(h('a', { text: s.artist, onclick: () => {
    close();
    A.open('artist', (s.albumArtist || s.artist).toLowerCase());
  } }));
  if (s && s.album) artist.append(' · ', h('a', { text: s.album, onclick: () => {
    close();
    A.open('album', albumKey(s));
  } }));
  const next = $('.now-next', root);
  const q = S.player.queue;
  const upcoming = q.slice(S.player.pos + 1, S.player.pos + 9);
  next.replaceChildren(...upcoming.map((path, i) => {
    const x = songOf(path);
    return h('button', { class: 'next-item', onclick: () => S.player.jump(S.player.pos + 1 + i) },
      h('span', { class: 'n', text: i + 1 }),
      h('span', { class: 'tt' }, h('span', { class: 'name', text: titleOf(x, path) }), h('span', { class: 'sub', text: artistOf(x) })),
      h('span', { class: 'time', text: x && x.duration ? fmtTime(x.duration) : '' }));
  }));
  if (!upcoming.length) next.append(h('div', { class: 'hint', text: S.player.repeat === 'all' ? t('repeatAllNote') : t('queueEnd') }));
}

// ---------------------------------------------------------------- Visualizer
function loop() {
  raf = requestAnimationFrame(loop);
  if (!canvas) return;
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
  if (mode === 'off' || !an) return;
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#84cc16';
  if (mode === 'wave') {
    const data = new Uint8Array(an.fftSize);
    an.getByteTimeDomainData(data);
    g.lineWidth = 2.5;
    g.strokeStyle = accent;
    g.shadowColor = accent;
    g.shadowBlur = 14;
    g.beginPath();
    for (let i = 0; i < data.length; i += 2) {
      const x = (i / data.length) * w, y = hgt / 2 + ((data[i] - 128) / 128) * hgt * 0.42;
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    g.stroke();
    return;
  }
  const bins = new Uint8Array(an.frequencyBinCount);
  an.getByteFrequencyData(bins);
  const n = mode === 'ring' ? 96 : Math.max(24, Math.min(96, Math.floor(w / 14)));
  // logarithmisch verteilt: Bässe bekommen mehr Platz
  const vals = new Float32Array(n);
  const sr = S.player.ctx ? S.player.ctx.sampleRate : 48000;
  const fMin = 35, fMax = 16000;
  for (let i = 0; i < n; i++) {
    const f0 = fMin * Math.pow(fMax / fMin, i / n), f1 = fMin * Math.pow(fMax / fMin, (i + 1) / n);
    const b0 = Math.floor((f0 / (sr / 2)) * bins.length), b1 = Math.max(b0 + 1, Math.floor((f1 / (sr / 2)) * bins.length));
    let m = 0;
    for (let b = b0; b < b1 && b < bins.length; b++) m = Math.max(m, bins[b]);
    vals[i] = m / 255;
  }
  if (!peaks || peaks.length !== n) peaks = new Float32Array(n);
  for (let i = 0; i < n; i++) peaks[i] = Math.max(vals[i], peaks[i] - 0.012);
  g.fillStyle = accent;
  g.shadowColor = accent;
  g.shadowBlur = 18;
  if (mode === 'ring') {
    const cx = w / 2, cy = hgt / 2, r = Math.min(w, hgt) * 0.18;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2, len = 4 + Math.pow(vals[i], 1.6) * Math.min(w, hgt) * 0.28;
      g.save();
      g.translate(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      g.rotate(a + Math.PI / 2);
      g.globalAlpha = 0.45 + vals[i] * 0.55;
      g.fillRect(-2, -len, 4, len);
      g.restore();
    }
    g.globalAlpha = 1;
    return;
  }
  const gap = 4, bw = (w - gap * (n - 1)) / n;
  for (let i = 0; i < n; i++) {
    const v = Math.pow(vals[i], 1.5);
    const bh = Math.max(3, v * hgt * 0.92);
    g.globalAlpha = 0.35 + v * 0.65;
    const x = i * (bw + gap);
    g.beginPath();
    g.roundRect(x, hgt - bh, bw, bh, Math.min(4, bw / 2));
    g.fill();
    g.globalAlpha = 0.9;
    g.fillRect(x, hgt - Math.max(3, Math.pow(peaks[i], 1.5) * hgt * 0.92) - 4, bw, 2);
  }
  g.globalAlpha = 1;
}
