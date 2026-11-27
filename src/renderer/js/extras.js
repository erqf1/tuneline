// 1.2.0: Statistik und Rückblick, Duplikate, Tempo-Menü, Discord-Status, Handy-Fernbedienung.
import { h, $, dialog, confirm, toast, showMenu } from './ui.js';
import { icon, svg } from './icons.js';
import QRCode from 'qrcode';
import { S, api, t, songOf, titleOf, artistOf, coverUrl, fmtTime, fmtTotal, saveSettings, baseName } from './state.js';

let A = null;
export function setActions(a) {
  A = a;
}

// ---------------------------------------------------------------- Statistik und Rückblick
let historyCache = null;
export async function loadHistory(force = false) {
  if (!historyCache || force) historyCache = await api.history();
  return historyCache;
}
export function noteHistory(path) {
  const s = songOf(path);
  if (historyCache && s) historyCache.push({ p: path, t: Date.now(), d: Math.round(s.duration || 0) });
}
const PERIODS = { week: 7, month: 30, year: 365, all: 0 };

export function viewStats(header, coverEl) {
  const root = h('div', { class: 'page stats' });
  const period = S.settings.statsPeriod || 'month';
  const seg = h('div', { class: 'seg' }, Object.keys(PERIODS).map((k) => h('button', { class: k === period ? 'on' : '', text: t(`period_${k}`), onclick: () => {
    S.settings.statsPeriod = k;
    saveSettings();
    A.rerender();
  } })));
  root.append(header(t('stats'), { text: t('statsSub') }, { actions: [seg] }));
  const body = h('div', { class: 'stats-body' }, h('p', { class: 'hint', text: '…' }));
  root.append(body);
  loadHistory().then((items) => fillStats(body, items, period, coverEl));
  return root;
}

function fillStats(body, items, period, coverEl) {
  const days = PERIODS[period];
  const since = days ? Date.now() - days * 86400 * 1000 : 0;
  let list = items.filter((x) => x.t >= since);
  // Gesamt: auch Hörzahlen von vor dem Verlauf (Tuneline 1.0/1.1) mitzählen
  const legacy = period === 'all' ? S.songs.filter((s) => (s.plays || 0) > 0) : [];
  const bySong = new Map();
  for (const x of list) bySong.set(x.p, (bySong.get(x.p) || 0) + 1);
  if (period === 'all') for (const s of legacy) bySong.set(s.path, Math.max(bySong.get(s.path) || 0, s.plays || 0));
  const plays = [...bySong.values()].reduce((a, b) => a + b, 0);
  const seconds = period === 'all'
    ? [...bySong.entries()].reduce((n, [p, c]) => n + c * ((songOf(p) || {}).duration || 0), 0)
    : list.reduce((n, x) => n + (x.d || 0), 0);
  const byArtist = new Map();
  for (const [p, c] of bySong) {
    const s = songOf(p);
    const a = s && (s.albumArtist || s.artist);
    if (a) byArtist.set(a, (byArtist.get(a) || 0) + c);
  }
  const topSongs = [...bySong.entries()].filter(([p]) => songOf(p)).sort((a, b) => b[1] - a[1]).slice(0, 10);
  const topArtists = [...byArtist.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  if (!plays) {
    body.replaceChildren(h('p', { class: 'hint pad', text: t('statsEmpty') }));
    return;
  }
  const best = topSongs[0] && songOf(topSongs[0][0]);
  const card = (big, label) => h('div', { class: 'stat-card' }, h('b', { text: big }), h('span', { text: label }));
  // Balken: Tage (Woche/Monat) oder Monate (Jahr/Gesamt)
  const buckets = [];
  if (period === 'week' || period === 'month') {
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400 * 1000);
      buckets.push({ key: d.toDateString(), label: d.getDate(), v: 0 });
    }
    for (const x of list) {
      const b = buckets.find((k) => k.key === new Date(x.t).toDateString());
      if (b) b.v += (x.d || 0) / 60;
    }
  } else {
    const n = new Date();
    for (let i = 11; i >= 0; i--) {
      const d = new Date(n.getFullYear(), n.getMonth() - i, 1);
      buckets.push({ key: `${d.getFullYear()}-${d.getMonth()}`, label: d.toLocaleDateString(S.settings.language, { month: 'short' }), v: 0 });
    }
    for (const x of items) {
      const d = new Date(x.t);
      const b = buckets.find((k) => k.key === `${d.getFullYear()}-${d.getMonth()}`);
      if (b) b.v += (x.d || 0) / 60;
    }
  }
  const max = Math.max(1, ...buckets.map((b) => b.v));
  body.replaceChildren(
    h('div', { class: 'stat-cards' },
      card(fmtTotal(seconds), t('statMinutes')),
      card(String(plays), t('statPlays')),
      card(String(bySong.size), t('statSongs')),
      card(topArtists[0] ? topArtists[0][0] : '–', t('statTopArtist'))),
    best ? h('div', { class: 'recap' },
      coverEl(best, 150, { cls: 'hero' }),
      h('div', {}, h('div', { class: 'vh-kicker', text: t(`recap_${period}`) }), h('h2', { text: titleOf(best) }), h('div', { class: 'vh-sub', text: `${artistOf(best)} · ${t('playsN', { n: topSongs[0][1] })}` }),
        h('button', { class: 'btn primary', onclick: () => A.play(topSongs.map(([p]) => p), 0) }, icon('play', 16), t('statPlayTop')))) : null,
    h('div', { class: 'chart' }, buckets.map((b) => h('div', { class: 'bar-col', title: `${Math.round(b.v)} min` }, h('i', { style: { height: `${Math.max(2, (b.v / max) * 100)}%` } }), h('span', { text: b.label })))),
    h('div', { class: 'stat-lists' },
      h('div', {}, h('h2', { class: 'sub-h', text: t('statTopSongs') }), ...topSongs.map(([p, c], i) => {
        const s = songOf(p);
        return h('div', { class: 'stat-row', onclick: () => A.play(topSongs.map(([x]) => x), i) }, h('span', { class: 'n', text: i + 1 }), coverEl(s, 40), h('span', { class: 'tt' }, h('span', { class: 'name', text: titleOf(s) }), h('span', { class: 'sub', text: artistOf(s) })), h('span', { class: 'c', text: t('playsN', { n: c }) }));
      })),
      h('div', {}, h('h2', { class: 'sub-h', text: t('statTopArtists') }), ...topArtists.map(([a, c], i) => h('div', { class: 'stat-row', onclick: () => A.open('artist', a.toLowerCase()) },
        h('span', { class: 'n', text: i + 1 }), h('span', { class: 'tt' }, h('span', { class: 'name', text: a })), h('span', { class: 'c', text: t('playsN', { n: c }) }))))));
}

// ---------------------------------------------------------------- Duplikate
const norm = (x) => String(x || '').toLowerCase().replace(/\s*[([].*?[)\]]/g, '').replace(/[^a-z0-9äöüß]+/g, ' ').trim();
const fmtRank = { flac: 5, wav: 4, m4a: 3, opus: 3, ogg: 2, mp3: 2 };
export async function openDuplicates() {
  const groups = new Map();
  for (const s of S.songs) {
    const key = `${norm(s.artist)}|${norm(s.title || baseName(s.path))}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  const found = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    // nur wirklich gleich lange Songs zusammen (Live-Versionen und Remixe bleiben getrennt)
    const sorted = list.slice().sort((a, b) => (a.duration || 0) - (b.duration || 0));
    let cur = [sorted[0]];
    for (let i = 1; i < sorted.length; i++) {
      if (Math.abs((sorted[i].duration || 0) - (cur[0].duration || 0)) <= 3) cur.push(sorted[i]);
      else {
        if (cur.length > 1) found.push(cur);
        cur = [sorted[i]];
      }
    }
    if (cur.length > 1) found.push(cur);
  }
  const ext = (p) => p.split('.').pop().toLowerCase();
  const score = (s) => (fmtRank[ext(s.path)] || 1) * 1e12 + (s.size || 0) + (s.missing ? -1e15 : 0) + (s.plays || 0);
  const pick = new Set(); // zum Entfernen markiert
  for (const g of found) {
    const best = g.slice().sort((a, b) => score(b) - score(a))[0];
    for (const s of g) if (s !== best) pick.add(s.path);
  }
  const body = h('div', { class: 'dups' });
  if (!found.length) body.append(h('p', { class: 'hint', text: t('dupsNone') }));
  else {
    body.append(h('p', { class: 'hint', text: t('dupsHint', { n: found.length }) }));
    for (const g of found) {
      body.append(h('div', { class: 'dup-group' }, ...g.map((s) => {
        const box = h('input', { type: 'checkbox', checked: pick.has(s.path), onchange: (e) => (e.target.checked ? pick.add(s.path) : pick.delete(s.path)) });
        return h('label', { class: 'dup-row' }, box, h('span', { class: 'tt' }, h('span', { class: 'name', text: `${titleOf(s)} – ${artistOf(s)}` }),
          h('span', { class: 'sub', text: `${ext(s.path).toUpperCase()} · ${((s.size || 0) / 1048576).toFixed(1)} MB · ${s.path}` })));
      })));
    }
  }
  const res = await dialog({ title: t('dupsTitle'), body, wide: true, buttons: found.length ? [
    { label: t('cancel'), value: null },
    { label: t('dupsTrash'), value: 'trash', danger: true },
    { label: t('dupsRemove'), value: 'remove', primary: true },
  ] : [{ label: t('close'), value: null, primary: true }] });
  if (!res || !pick.size) return;
  if (res === 'trash') {
    const r = await api.trash([...pick]);
    toast(t('trashDone', { n: r.done }));
  } else {
    await api.removeSongs([...pick]);
    toast(t('dupsRemoved', { n: pick.size }));
  }
}

// ---------------------------------------------------------------- Löschen (Papierkorb)
export async function trashSongs(paths) {
  const r = await confirm(t('trashTitle'), t('trashText', { n: paths.length }), [{ label: t('cancel'), value: 'cancel' }, { label: t('trashBtn'), value: 'ok', danger: true }]);
  if (r !== 'ok') return;
  for (const p of paths) S.player.release(p);
  const res = await api.trash(paths);
  toast(res.failed.length ? t('trashSome', { n: res.done, f: res.failed.length }) : t('trashDone', { n: res.done }), { kind: res.failed.length ? 'error' : '' });
}

// ---------------------------------------------------------------- Tempo und Effekte
export function tempoMenu(e) {
  const r = e.currentTarget.getBoundingClientRect();
  const P = S.player;
  const set = (rate, effect) => {
    P.setTempo(rate, effect);
    S.settings.rate = P.rate;
    S.settings.effect = P.effect;
    saveSettings();
    A.updateBar();
  };
  showMenu([
    { header: t('tempo') },
    ...[0.75, 0.9, 1, 1.1, 1.25, 1.5].map((x) => ({ label: `${x.toLocaleString(S.settings.language)}×`, checked: P.effect === 'none' && Math.abs(P.rate - x) < 0.001, run: () => set(x, 'none') })),
    '-',
    { header: t('effects') },
    { label: t('fxNightcore'), checked: P.effect === 'nightcore', run: () => set(1, P.effect === 'nightcore' ? 'none' : 'nightcore') },
    { label: t('fxSlowed'), checked: P.effect === 'slowed', run: () => set(1, P.effect === 'slowed' ? 'none' : 'slowed') },
  ], r.right, r.top - 4, { alignRight: true });
}

// ---------------------------------------------------------------- Discord-Status
let lastDiscord = '';
export function updateDiscord() {
  const on = !!S.settings.discord && !!S.settings.discordId;
  const P = S.player;
  const s = songOf(P.path);
  let activity = null;
  if (on && P.path && P.playing) {
    const now = Date.now();
    const rate = P.effectiveRate ? P.effectiveRate() : 1;
    activity = { title: titleOf(s, P.path), artist: (s && s.artist) || '', album: (s && s.album) || '', start: Math.round(now - (P.time / rate) * 1000), end: P.duration ? Math.round(now + ((P.duration - P.time) / rate) * 1000) : undefined };
  }
  const key = JSON.stringify([on, S.settings.discordId, activity && activity.title, activity && Math.round(activity.start / 5000)]);
  if (key === lastDiscord) return;
  lastDiscord = key;
  api.discord({ on, appId: S.settings.discordId, activity });
}

// ---------------------------------------------------------------- Handy-Fernbedienung
let remoteTimer = null;
export async function startRemote() {
  const r = await api.remoteStart();
  if (!r.url) return r;
  clearInterval(remoteTimer);
  remoteTimer = setInterval(pushRemote, 1000);
  pushRemote();
  return r;
}
export function stopRemote() {
  clearInterval(remoteTimer);
  remoteTimer = null;
  api.remoteStop();
}
function pushRemote() {
  const P = S.player;
  const s = songOf(P.path);
  api.remoteState({
    title: P.path ? titleOf(s, P.path) : t('nothingPlaying'), artist: (s && s.artist) || '', playing: P.playing, time: P.time, duration: P.duration,
    volume: P.volume, cover: (s && s.cover) || '', nextLabel: t('upNext'),
    queue: P.queue.slice(P.pos + 1, P.pos + 21).map((p, i) => ({ i: P.pos + 1 + i, title: titleOf(songOf(p), p), artist: artistOf(songOf(p)) })),
  });
}
export function handleRemote(c) {
  const P = S.player;
  if (c.c === 'toggle') P.toggle();
  else if (c.c === 'next') P.next();
  else if (c.c === 'prev') P.prev();
  else if (c.c === 'seek') P.seek(Number(c.t) || 0);
  else if (c.c === 'volume') {
    P.setVolume(Number(c.v));
    S.settings.volume = P.volume;
    saveSettings();
  } else if (c.c === 'upcoming') P.playUpcoming(Number(c.i));
  setTimeout(pushRemote, 150);
}
export async function remoteDialog() {
  const box = h('div', { class: 'remote' }, h('p', { class: 'hint', text: t('remoteStarting') }));
  const close = dialog({ title: t('remoteTitle'), body: box, buttons: [{ label: t('remoteStop'), value: 'stop' }, { label: t('close'), value: null, primary: true }] });
  const r = await startRemote();
  if (!r.url) box.replaceChildren(h('p', { class: 'hint', text: t('remoteNoNet') }));
  else {
    const qr = await QRCode.toDataURL(r.url, { margin: 1, width: 240, color: { dark: '#111311', light: '#ffffff' } });
    box.replaceChildren(h('img', { class: 'qr', src: qr, alt: '' }), h('p', { text: t('remoteScan') }), h('code', { class: 'remote-url', text: r.url }), h('p', { class: 'hint', text: t('remoteHint') }));
  }
  const res = await close;
  if (res === 'stop') {
    stopRemote();
    toast(t('remoteStopped'));
  }
}
export const remoteRunning = () => !!remoteTimer;
export { svg };
