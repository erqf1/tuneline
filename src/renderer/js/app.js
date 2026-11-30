// Tuneline - Oberfläche: Seitenleiste, Ansichten, Warteschlange, Player-Leiste, Medientasten.
import { h, $, showMenu, prompt, confirm, toast, dialogOpen, menuOpen, closeMenus } from './ui.js';
import { applyTheme, skinOf } from './theme.js';
import { icon, svg, logoSvg, useGlyphs } from './icons.js';
import { EQ_PRESETS } from './player.js';
import {
  S, api, t, saveSettings, setLibrary, onChange, songOf, titleOf, artistOf, coverUrl, fmtTime, albumKey, albums, sortAlbumTracks,
} from './state.js';
import * as V from './views.js';
import * as N from './nowplaying.js';
import * as DC from './discord.js';
import * as D from './dialogs.js';
import * as X from './extras.js';
import * as J from './jobs.js';

const P = S.player;
// Fehler sammeln (für den Selbsttest)
window.addEventListener('error', (e) => (window.__errors = window.__errors || []).push(String(e.message)));
window.addEventListener('unhandledrejection', (e) => (window.__errors = window.__errors || []).push(String(e.reason && e.reason.message || e.reason)));
const history = [];
let dragDepth = 0;
let glyphsOn = false;
let built = false;

// ---------------------------------------------------------------- Einstellungen
function withDefaults(s) {
  const lang = (navigator.language || 'en').slice(0, 2);
  const out = {
    language: ['en', 'de', 'es', 'fr', 'it', 'pt', 'nl', 'pl', 'tr', 'ru', 'ja', 'zh'].includes(lang) ? lang : 'en',
    mode: 'system', look: 'auto', accent: '#84cc16',
    volume: 0.8, shuffle: false, repeat: 'off', crossfade: 0, normalize: false, resume: true,
    eq: { on: false, preset: 'flat', gains: EQ_PRESETS.flat.slice() },
    sort: { key: 'added', dir: -1 }, albumSort: 'name', visual: 'off', showQueue: false,
    dlFormat: 'mp3', dlWhole: true, dlDir: '', view: { kind: 'home', key: null }, state: null,
    nowLayout: 'center', autoplay: true, motion: true,
    ...s,
  };
  // 1.3: Visualizer ist neu und standardmäßig aus (alte Balken gibt es nicht mehr)
  if (!out.vis13) {
    out.visual = 'off';
    out.vis13 = true;
  }
  return out;
}
function skin() {
  return skinOf(S.settings.look, S.info.platform);
}
function theme() {
  const dark = S.settings.mode === 'dark' || (S.settings.mode === 'system' && S.info.dark);
  const sk = skin();
  applyTheme(S.settings.accent, dark, sk);
  const root = document.documentElement;
  root.dataset.platform = S.info.platform;
  // eigene Titelleiste, die Fensterknöpfe zeichnet das System darüber (Windows 11 / GNOME)
  root.dataset.chrome = S.info.chrome && S.info.chrome.overlay ? 'overlay' : 'native';
  root.dataset.mica = S.info.chrome && S.info.chrome.mica && sk === 'fluent' ? 'on' : 'off';
  // Windows-Symbole gibt es nur unter Windows
  const g = sk === 'fluent' && S.info.platform === 'win32';
  if (g !== glyphsOn) {
    glyphsOn = g;
    useGlyphs(g);
    if (built) {
      build();
      V.render();
    }
  }
  document.documentElement.dataset.motion = S.settings.motion === false ? 'off' : 'on';
}

// ---------------------------------------------------------------- Aktionen (auch für Ansichten und Dialoge)
const actions = {
  updateBotDot: () => {
    const d = $('#bot-dot');
    if (d) d.classList.toggle('on', !!(S.bot && S.bot.status === 'online'));
  },
  saveSettings: () => saveSettings(),
  theme,
  // braucht dieses Aussehen eine eigene Titelleiste? (Windows 11 / GNOME, nicht unter macOS)
  skinChrome: () => ['fluent', 'adwaita'].includes(skin()) && S.info.platform !== 'darwin',
  logo: logoSvg,
  rebuild: () => {
    build();
    V.render();
  },
  updateBar: () => updateBar(),
  play: (paths, i) => {
    if (!paths.length) return;
    P.playList(paths, i);
  },
  shufflePlay: (paths) => {
    if (!paths.length) return;
    if (!P.shuffle) toggleShuffle();
    P.playList(paths, Math.floor(Math.random() * paths.length));
  },
  playNext: (paths) => {
    P.playNext(paths);
    toast(t('addedNext', { n: paths.length }));
  },
  enqueue: (paths) => {
    P.enqueue(paths);
    toast(t('addedQueue', { n: paths.length }));
  },
  open,
  back,
  editTags: (p) => D.editTags(p),
  openExport: (paths) => D.openExport(paths),
  share: (p) => D.openShare(p),
  shareAlbum: (a) => D.openShareAlbum(a),
  findCover: (o) => D.findCover(o),
  removeSongs,
  playlistMenu,
  playlistActions,
  importFiles,
  openDownload: () => D.openDownload(),
  importVidline,
  tempoMenu: (e) => X.tempoMenu(e),
  trashSongs: (p) => X.trashSongs(p),
  rerender: () => V.render(),
  remoteDialog: () => X.remoteDialog(),
  duplicates: () => X.openDuplicates(),
  discord: () => X.updateDiscord(),
};
V.setActions(actions);
N.setActions(actions);
D.setActions(actions);
X.setActions(actions);
DC.setActions(actions);

function open(kind, key = null) {
  const cur = S.view;
  if (cur.kind !== kind || cur.key !== key) history.push({ ...cur });
  if (history.length > 50) history.shift();
  S.view = { kind, key };
  S.settings.view = S.view;
  saveSettings();
  if (N.isOpen()) N.close();
  closeMenus();
  renderSide();
  V.render();
  $('#content .scroll')?.scrollTo(0, 0);
}
function back() {
  const prev = history.pop();
  S.view = prev || { kind: 'home', key: null };
  renderSide();
  V.render();
}

async function removeSongs(paths) {
  if (await V.confirmRemove(paths.length) !== 'ok') return;
  api.removeSongs(paths);
}
function playlistMenu(paths) {
  return [
    { label: t('newPlaylist'), run: async () => {
      const name = await prompt(t('newPlaylist'), t('playlistName'), '', { okLabel: t('create'), cancelLabel: t('cancel') });
      if (name && name.trim()) {
        await api.createPlaylist(name.trim(), paths);
        toast(t('addedToPlaylist', { n: paths.length, name: name.trim() }));
      }
    } },
    ...(S.playlists.length ? ['-'] : []),
    ...S.playlists.map((pl) => ({ label: pl.name, run: () => {
      api.addToPlaylist(pl.id, paths);
      toast(t('addedToPlaylist', { n: paths.length, name: pl.name }));
    } })),
  ];
}
function playlistActions(pl, x, y) {
  showMenu([
    { label: t('rename'), run: async () => {
      const name = await prompt(t('rename'), t('playlistName'), pl.name, { okLabel: t('save'), cancelLabel: t('cancel') });
      if (name && name.trim()) api.renamePlaylist(pl.id, name.trim());
    } },
    { label: t('exportM3u'), run: async () => {
      if (await api.exportM3u(pl.id)) toast(t('exported'));
    } },
    '-',
    { label: t('deletePlaylist'), run: async () => {
      const r = await confirm(t('deletePlaylist'), t('deletePlaylistText', { name: pl.name }), [{ label: t('cancel'), value: 'cancel' }, { label: t('delete'), value: 'ok', danger: true }]);
      if (r !== 'ok') return;
      await api.deletePlaylist(pl.id);
      if (S.view.kind === 'playlist' && S.view.key === pl.id) open('home');
    } },
  ], x, y);
}
async function importFiles() {
  const files = await api.openDialog({ title: t('importFiles') });
  if (files.length) api.importPaths(files);
}
async function importVidline() {
  const n = await api.importVidline();
  if (n < 0) toast(t('vidlineNone'));
  else toast(t('vidlineDone', { n }));
  S.info.vidline = false;
}

// ---------------------------------------------------------------- Aufbau
function navItem(kind, label, ic, key = null) {
  const on = S.view.kind === kind && (key == null || S.view.key === key);
  return h('button', { class: `nav ${on ? 'on' : ''}`, onclick: () => open(kind, key) }, icon(ic, 18), h('span', { text: label }));
}
function renderSide() {
  const side = $('#side');
  if (!side) return;
  const lists = S.playlists.map((pl) => {
    const el = h('button', { class: `nav pl ${S.view.kind === 'playlist' && S.view.key === pl.id ? 'on' : ''}`, onclick: () => open('playlist', pl.id) }, icon('list', 18), h('span', { text: pl.name }));
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      playlistActions(pl, e.clientX, e.clientY);
    });
    el.addEventListener('dragover', (e) => {
      if (![...e.dataTransfer.types].includes('application/x-tuneline')) return;
      e.preventDefault();
      el.classList.add('drop');
    });
    el.addEventListener('dragleave', () => el.classList.remove('drop'));
    el.addEventListener('drop', (e) => {
      el.classList.remove('drop');
      const raw = e.dataTransfer.getData('application/x-tuneline');
      if (!raw) return;
      e.preventDefault();
      e.stopPropagation();
      const d = JSON.parse(raw);
      api.addToPlaylist(pl.id, d.paths);
      toast(t('addedToPlaylist', { n: d.paths.length, name: pl.name }));
    });
    return el;
  });
  const busy = S.busy.total ? h('div', { class: 'scan' }, h('div', { class: 'scan-text', text: t('scanning', { done: S.busy.done, total: S.busy.total }) }),
    h('div', { class: 'progress' }, h('i', { style: { width: `${(S.busy.done / Math.max(1, S.busy.total)) * 100}%` } }))) : null;
  side.replaceChildren(
    h('div', { class: 'brand' }, h('span', { class: 'logo', html: logoSvg(28) }), 'Tuneline'),
    h('div', { class: 'nav-group' },
      navItem('home', t('home'), 'home'),
      navItem('songs', t('songs'), 'note'),
      navItem('albums', t('albums'), 'album'),
      navItem('artists', t('artists'), 'artist'),
      navItem('liked', t('liked'), 'heart'),
      navItem('recent', t('recent'), 'clock'),
      navItem('top', t('mostPlayed'), 'fire'),
      navItem('stats', t('stats'), 'chart'),
      h('div', { class: 'nav-bot' }, navItem('discord', 'Discord', 'discord'), h('i', { id: 'bot-dot', class: `bot-dot ${S.bot && S.bot.status === 'online' ? 'on' : ''}` }))),
    h('div', { class: 'nav-title' }, h('span', { text: t('playlists') }),
      h('button', { class: 'icon-btn small', title: t('newPlaylist'), html: svg('plus', 16), onclick: async () => {
        const name = await prompt(t('newPlaylist'), t('playlistName'), '', { okLabel: t('create'), cancelLabel: t('cancel') });
        if (name && name.trim()) open('playlist', await api.createPlaylist(name.trim(), []));
      } }),
      h('button', { class: 'icon-btn small', title: t('importM3u'), html: svg('file', 15), onclick: async () => {
        const r = await api.importM3u();
        if (r) open('playlist', r.id);
      } })),
    h('div', { class: 'nav-group lists' }, lists.length ? lists : h('p', { class: 'hint pad-s', text: t('noPlaylists') })),
    busy || '',
    h('div', { class: 'side-foot' },
      h('button', { id: 'nav-get', class: 'nav nav-get', onclick: () => D.openDownload() }, icon('download', 18), h('span', { text: t('downloadLink') }), h('b', { class: 'nav-count' }), h('i', { class: 'nav-prog' }, h('i'))),
      h('button', { class: 'nav', onclick: () => D.openSettings() }, icon('settings', 18), h('span', { text: t('settings') }))));
}

function renderTop() {
  const search = h('input', { id: 'search', class: 'search', type: 'search', placeholder: t('searchPh'), value: S.search, spellcheck: 'false' });
  let timer = null;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      S.search = search.value.trim();
      if (S.search && ['home', 'albums', 'artists', 'recent', 'top'].includes(S.view.kind) === false) V.render();
      else if (S.search && S.view.kind === 'home') open('songs');
      else V.render();
    }, 160);
  });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      search.value = '';
      S.search = '';
      V.render();
      search.blur();
    } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
      e.preventDefault();
      V.focusTable();
    }
  });
  const backBtn = h('button', { class: 'icon-btn back-btn', title: t('back'), onclick: back }, icon('back', 18));
  const qBtn = h('button', { id: 'q-btn', class: `icon-btn ${S.settings.showQueue ? 'on' : ''}`, title: `${t('queue')} (Q)`, onclick: toggleQueue }, icon('queue', 18));
  const tb = $('#titlebar');
  if (tb) {
    // Titelleiste wie bei Windows-/GNOME-Programmen: links Zurück + Name, Suche in der Mitte, rechts Platz für die Fensterknöpfe
    tb.replaceChildren(
      h('div', { class: 'tb-side' }, backBtn, h('span', { class: 'tb-logo', html: logoSvg(16) }), h('span', { class: 'tb-name', text: 'Tuneline' })),
      h('div', { class: 'tb-main' }, h('label', { class: 'search-wrap' }, icon('search', 16), search), qBtn),
      h('div', { class: 'tb-caption' }));
    return;
  }
  $('#topbar').replaceChildren(
    backBtn,
    h('label', { class: 'search-wrap' }, icon('search', 16), search),
    h('div', { class: 'spacer' }),
    qBtn);
}

function build() {
  document.documentElement.lang = S.settings.language;
  const overlay = document.documentElement.dataset.chrome === 'overlay';
  $('#app').replaceChildren(
    overlay ? h('header', { id: 'titlebar' }) : '',
    h('aside', { id: 'side' }),
    h('main', { id: 'main' }, overlay ? '' : h('div', { id: 'topbar' }), h('div', { id: 'content' })),
    h('aside', { id: 'queue', class: S.settings.showQueue ? '' : 'hidden' }),
    h('footer', { id: 'bar' }));
  built = true;
  renderSide();
  renderTop();
  renderQueue();
  buildBar();
}

// ---------------------------------------------------------------- Warteschlange rechts
function toggleQueue() {
  S.settings.showQueue = !S.settings.showQueue;
  saveSettings();
  $('#queue').classList.toggle('hidden', !S.settings.showQueue);
  $('#q-btn')?.classList.toggle('on', S.settings.showQueue);
  renderQueue();
}
function renderQueue() {
  const box = $('#queue');
  if (!box || box.classList.contains('hidden')) return;
  const cur = P.path;
  const s = songOf(cur);
  const up = P.queue.slice(P.pos + 1);
  const item = (path, idx, now = false) => {
    const x = songOf(path);
    const el = h('div', { class: `q-item ${now ? 'now' : ''}`, draggable: now ? 'false' : 'true', onclick: (e) => {
      if (!now && !e.target.closest('button')) P.playUpcoming(idx);
    } },
      V.coverEl(x || path, 38),
      h('span', { class: 'tt' }, h('span', { class: 'name', text: titleOf(x, path) }), h('span', { class: 'sub', text: artistOf(x) })),
      now ? null : h('button', { class: 'icon-btn small', title: t('remove'), html: svg('close', 14), onclick: () => P.removeAt([idx]) }));
    if (!now) {
      el.addEventListener('dragstart', (e) => e.dataTransfer.setData('application/x-tl-queue', String(idx)));
      el.addEventListener('dragover', (e) => {
        if (![...e.dataTransfer.types].includes('application/x-tl-queue')) return;
        e.preventDefault();
        el.classList.add('drop-before');
      });
      el.addEventListener('dragleave', () => el.classList.remove('drop-before'));
      el.addEventListener('drop', (e) => {
        el.classList.remove('drop-before');
        const from = Number(e.dataTransfer.getData('application/x-tl-queue'));
        if (!Number.isFinite(from)) return;
        e.preventDefault();
        P.move([from], idx);
      });
      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        showMenu([
          { label: t('play'), run: () => P.playUpcoming(idx) },
          { label: t('removeFromQueue'), run: () => P.removeAt([idx]) },
          { label: t('addToPlaylist'), submenu: () => playlistMenu([path]) },
        ], e.clientX, e.clientY);
      });
    }
    return el;
  };
  box.replaceChildren(
    h('div', { class: 'q-head' }, h('h3', { text: t('queue') }), h('div', { class: 'spacer' }),
      up.length ? h('button', { class: 'btn small', text: t('clear'), onclick: () => P.clearUpcoming() }) : null,
      h('button', { class: 'icon-btn small', title: t('close'), html: svg('close', 14), onclick: toggleQueue })),
    h('div', { class: 'q-scroll' },
      h('div', { class: 'q-label', text: t('nowPlaying') }),
      cur ? item(cur, P.pos, true) : h('p', { class: 'hint', text: t('nothingPlaying') }),
      h('div', { class: 'q-label', text: `${t('upNext')}${up.length ? ` · ${up.length}` : ''}` }),
      up.length ? up.slice(0, 300).map((p, i) => item(p, P.pos + 1 + i)) : h('p', { class: 'hint', text: t('queueEmpty') })));
  void s;
}

// ---------------------------------------------------------------- Player-Leiste
let seekDrag = false;
function buildBar() {
  const vol = h('input', { id: 'vol', type: 'range', min: 0, max: 3, step: 0.01, value: P.volume, title: t('volume'), oninput: (e) => {
    P.setVolume(Number(e.target.value));
    S.settings.volume = P.volume;
    saveSettings();
  } });
  vol.addEventListener('wheel', (e) => {
    e.preventDefault();
    P.setVolume(P.volume + (e.deltaY < 0 ? 0.05 : -0.05));
    S.settings.volume = P.volume;
    saveSettings();
  }, { passive: false });
  const seek = h('input', { id: 'seek', type: 'range', min: 0, max: 1000, step: 1, value: 0 });
  seek.addEventListener('input', () => {
    seekDrag = true;
    $('#t-cur').textContent = fmtTime((seek.value / 1000) * P.duration);
    paintRange(seek);
  });
  seek.addEventListener('change', () => {
    P.seek((seek.value / 1000) * P.duration);
    seekDrag = false;
  });
  $('#bar').replaceChildren(
    h('div', { class: 'bar-left' },
      h('div', { id: 'bar-cover', class: 'bar-cover', title: `${t('nowPlaying')} (N)` }),
      h('div', { class: 'bar-text' }, h('div', { id: 'bar-title', class: 'name' }), h('div', { id: 'bar-artist', class: 'sub' })),
      h('span', { class: 'bar-dc', title: t('onDiscordHint') }, icon('discord', 13), t('onDiscord')),
      h('button', { id: 'bar-like', class: 'like', title: `${t('like')} (L)`, onclick: () => {
        const s = songOf(P.path);
        if (s) api.like([s.path], !s.liked);
      } })),
    h('div', { class: 'bar-mid' },
      h('div', { class: 'controls' },
        h('button', { id: 'b-shuffle', class: 'icon-btn', title: `${t('shuffle')} (S)`, onclick: toggleShuffle }, icon('shuffle', 18)),
        h('button', { class: 'icon-btn', title: t('prev'), onclick: () => P.prev() }, icon('prev', 20)),
        h('button', { id: 'b-play', class: 'play-btn', title: `${t('playPause')} (Space)`, onclick: () => P.toggle() }),
        h('button', { class: 'icon-btn', title: t('next'), onclick: () => P.next() }, icon('next', 20)),
        h('button', { id: 'b-repeat', class: 'icon-btn', title: `${t('repeat')} (R)`, onclick: cycleRepeat })),
      h('div', { class: 'seek-row' }, h('span', { id: 't-cur', class: 'time', text: '0:00' }), h('div', { class: 'seek-wrap' }, h('span', { class: 'saber-hilt' }), seek), h('span', { id: 't-dur', class: 'time', text: '0:00' }))),
    h('div', { class: 'bar-right' },
      h('button', { id: 'b-tempo', class: 'icon-btn', title: t('tempo'), onclick: (e) => X.tempoMenu(e) }, icon('wave', 17)),
      h('button', { id: 'b-sleep', class: 'icon-btn', title: t('sleepTimer'), onclick: sleepMenu }, icon('moon', 17)),
      h('button', { id: 'b-eq', class: 'icon-btn', title: t('equalizer'), onclick: () => D.openEq() }, icon('eq', 18)),
      h('button', { class: 'icon-btn', title: `${t('queue')} (Q)`, onclick: toggleQueue }, icon('queue', 18)),
      h('button', { id: 'b-mute', class: 'icon-btn', title: `${t('mute')} (M)`, onclick: () => P.toggleMute() }),
      vol,
      h('button', { class: 'icon-btn', title: `${t('nowPlaying')} (N)`, onclick: () => (N.isOpen() ? N.close() : N.open()) }, icon('expand', 17))));
  // Klick auf eine freie Stelle der Leiste: Jetzt läuft auf/zu (wie der Knopf rechts)
  $('#bar').addEventListener('click', (e) => {
    // composedPath statt closest: Knöpfe tauschen beim Klick ihr Symbol aus, dann hängt e.target nicht mehr im Knopf
    if (e.composedPath().some((el) => el instanceof Element && el.matches('button, input, a, select, .seek-row'))) return;
    if (N.isOpen()) N.close();
    else if (P.path) N.open();
  });
  updateBar();
  updateTrack();
}
function paintRange(el) {
  const pct = ((el.value - el.min) / (el.max - el.min)) * 100;
  el.style.setProperty('--p', `${pct}%`);
}
function updateBar() {
  const play = $('#b-play');
  if (!play) return;
  play.innerHTML = svg(P.playing ? 'pause' : 'play', 22);
  $('#b-shuffle').classList.toggle('on', P.shuffle);
  const rep = $('#b-repeat');
  rep.innerHTML = svg(P.repeat === 'one' ? 'repeat1' : 'repeat', 18);
  rep.classList.toggle('on', P.repeat !== 'off');
  $('#b-mute').innerHTML = svg(P.muted || P.volume === 0 ? 'mute' : P.volume < 0.45 ? 'volLow' : 'volume', 18);
  const vol = $('#vol');
  vol.value = P.muted ? 0 : P.volume;
  paintRange(vol);
  $('#b-eq').classList.toggle('on', !!S.settings.eq.on);
  $('#b-sleep').classList.toggle('on', !!P.sleepAt);
  $('#b-tempo').classList.toggle('on', P.effect !== 'none' || Math.abs(P.rate - 1) > 0.001);
  const s = songOf(P.path);
  const like = $('#bar-like');
  like.innerHTML = svg(s && s.liked ? 'heartFill' : 'heart', 17);
  like.classList.toggle('on', !!(s && s.liked));
  like.classList.toggle('hidden', !s);
  updateTime();
}
function updateTime() {
  const seek = $('#seek');
  if (!seek) return;
  const d = P.duration;
  if (!seekDrag) {
    seek.value = d ? Math.round((P.time / d) * 1000) : 0;
    $('#t-cur').textContent = fmtTime(P.time);
    paintRange(seek);
  }
  $('#t-dur').textContent = fmtTime(d || (songOf(P.path)?.duration || 0));
  if (N.isOpen()) {
    const np = $('#now .now-seek');
    if (np) np.value = seek.value;
  }
  if ('mediaSession' in navigator && d && P.path) {
    try {
      navigator.mediaSession.setPositionState({ duration: d, position: Math.min(P.time, d), playbackRate: P.effectiveRate() });
    } catch {
      // egal
    }
  }
}
let lastTrack = null;
// Kleines Extra wie bei Spotify: bei Star-Wars-Musik wird der Fortschrittsbalken ein Lichtschwert
const SW = /star wars|skywalker|\bjedi\b|\bsith\b|mandalorian|clone wars|rogue one|\bandor\b|ahsoka|kenobi|darth|vader|\byoda\b|imperial march|cantina band|duel of the fates|binary sunset|across the stars|grogu|boba fett|bad batch|force awakens|last jedi|phantom menace|attack of the clones|revenge of the sith|a new hope|empire strikes back|throne room|princess leia|han solo|the force theme|kylo ren|the mandalorian|krieg der sterne/i;
const SW_RED = /vader|sith|imperial|empire|emperor|palpatine|kylo|maul|duel of the fates|dark side|first order|death star|inquisitor/i;
const SW_GREEN = /yoda|qui-gon|return of the jedi|luke'?s theme|dagobah/i;
export function saberColor(s) {
  if (!s) return '';
  const fields = [s.title, s.album, s.artist, s.albumArtist, s.genre].filter(Boolean);
  if (!SW.test(fields.join(' '))) return '';
  // der Titel zählt vor dem Album: „Yoda's Theme“ aus „The Empire Strikes Back“ ist grün
  for (const f of fields) {
    if (/windu/i.test(f)) return 'purple';
    if (SW_GREEN.test(f)) return 'green';
    if (SW_RED.test(f)) return 'red';
  }
  return 'blue';
}
function applySaber(s) {
  const row = $('#bar .seek-row');
  if (!row) return;
  const c = S.settings.saber === false ? '' : saberColor(s);
  if ((row.dataset.saber || '') === c) return;
  if (c) {
    row.dataset.saber = c;
    row.classList.remove('ignite');
    void row.offsetWidth;
    row.classList.add('ignite');
  } else delete row.dataset.saber;
}

async function updateTrack() {
  const p = P.path;
  const s = songOf(p);
  const cov = $('#bar-cover');
  if (cov) cov.replaceChildren(p ? V.coverEl(s || p, 56) : h('div', { class: 'cover empty-cover', html: svg('note', 22) }));
  const title = $('#bar-title'), artist = $('#bar-artist');
  if (title) {
    title.textContent = p ? titleOf(s, p) : t('nothingPlaying');
    artist.replaceChildren();
    if (s && s.artist) artist.append(h('a', { text: s.artist, onclick: () => open('artist', (s.albumArtist || s.artist).toLowerCase()) }));
    else if (p) artist.append(t('unknownArtist'));
  }
  updateBar();
  applySaber(s);
  V.refreshNow();
  renderQueue();
  if (N.isOpen()) N.update();
  api.nowPlaying({ title: p ? `${titleOf(s, p)}${s && s.artist ? ` – ${s.artist}` : ''} · Tuneline` : 'Tuneline', playing: P.playing });
  if (p === lastTrack) return;
  lastTrack = p;
  // Windows-Medienanzeige, Medientasten, Sperrbildschirm
  if ('mediaSession' in navigator) {
    const artwork = [];
    const url = coverUrl(s);
    if (url) {
      try {
        const blob = await (await fetch(url)).blob();
        const data = await new Promise((r) => {
          const fr = new FileReader();
          fr.onload = () => r(fr.result);
          fr.readAsDataURL(blob);
        });
        artwork.push({ src: data, sizes: '600x600', type: 'image/jpeg' });
      } catch {
        // ohne Bild
      }
    }
    if (P.path !== p) return;
    navigator.mediaSession.metadata = p ? new MediaMetadata({ title: titleOf(s, p), artist: (s && s.artist) || '', album: (s && s.album) || '', artwork }) : null;
  }
}
function toggleShuffle() {
  P.setShuffle(!P.shuffle);
  S.settings.shuffle = P.shuffle;
  saveSettings();
}
function cycleRepeat() {
  P.cycleRepeat();
  S.settings.repeat = P.repeat;
  saveSettings();
}
function sleepMenu(e) {
  const r = e.currentTarget.getBoundingClientRect();
  const left = P.sleepAt > 0 ? Math.max(1, Math.round((P.sleepAt - Date.now()) / 60000)) : 0;
  const set = (min) => {
    P.sleepAt = min === -1 ? -1 : min ? Date.now() + min * 60000 : 0;
    updateBar();
    if (min) toast(min === -1 ? t('sleepEndToast') : t('sleepToast', { n: min }));
  };
  showMenu([
    { header: P.sleepAt === -1 ? t('sleepAfterSong') : left ? t('sleepLeft', { n: left }) : t('sleepTimer') },
    ...[15, 30, 45, 60, 90].map((m) => ({ label: t('minutes', { n: m }), run: () => set(m) })),
    { label: t('sleepAfterSong'), checked: P.sleepAt === -1, run: () => set(-1) },
    '-',
    { label: t('off'), disabled: !P.sleepAt, run: () => set(0) },
  ], r.right, r.top - 4, { alignRight: true });
}

// Bilder für die Taskleisten-Knöpfe (Windows)
function thumbIcons() {
  const draw = (name) => {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    if (name === 'play') {
      g.beginPath();
      g.moveTo(10, 6);
      g.lineTo(26, 16);
      g.lineTo(10, 26);
      g.closePath();
      g.fill();
    } else if (name === 'pause') {
      g.fillRect(8, 6, 6, 20);
      g.fillRect(18, 6, 6, 20);
    } else {
      const dir = name === 'next' ? 1 : -1;
      g.save();
      if (dir < 0) {
        g.translate(32, 0);
        g.scale(-1, 1);
      }
      g.beginPath();
      g.moveTo(6, 7);
      g.lineTo(20, 16);
      g.lineTo(6, 25);
      g.closePath();
      g.fill();
      g.fillRect(21, 7, 4, 18);
      g.restore();
    }
    return c.toDataURL('image/png');
  };
  api.thumbIcons({ play: draw('play'), pause: draw('pause'), prev: draw('prev'), next: draw('next') });
}

// ---------------------------------------------------------------- Tastatur
function setupKeys() {
  document.addEventListener('keydown', (e) => {
    if (dialogOpen() || menuOpen()) return;
    const typing = e.target.closest && e.target.closest('input[type="text"], input[type="search"], input:not([type]), textarea, select');
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key;
    if (mod && k.toLowerCase() === 'f') {
      e.preventDefault();
      $('#search')?.focus();
      $('#search')?.select();
      return;
    }
    if (mod && k.toLowerCase() === 'o') {
      e.preventDefault();
      importFiles();
      return;
    }
    if (typing) return;
    if (k === 'Escape' && N.isOpen()) {
      N.close();
      return;
    }
    if (k === ' ' && !(e.target.tagName === 'BUTTON')) {
      e.preventDefault();
      P.toggle();
    } else if (mod && k === 'ArrowRight') {
      e.preventDefault();
      P.next();
    } else if (mod && k === 'ArrowLeft') {
      e.preventDefault();
      P.prev();
    } else if (mod && (k === 'ArrowUp' || k === 'ArrowDown')) {
      e.preventDefault();
      P.setVolume(P.volume + (k === 'ArrowUp' ? 0.05 : -0.05));
      S.settings.volume = P.volume;
      saveSettings();
    } else if (!mod && (k === 'ArrowRight' || k === 'ArrowLeft') && !e.target.closest('.table') && e.target.type !== 'range') {
      e.preventDefault();
      P.seek(P.time + (k === 'ArrowRight' ? 5 : -5));
    } else if (!mod && !e.altKey) {
      const lk = k.toLowerCase();
      if (lk === 'm') P.toggleMute();
      else if (lk === 's') toggleShuffle();
      else if (lk === 'r') cycleRepeat();
      else if (lk === 'q') toggleQueue();
      else if (lk === 'n') (N.isOpen() ? N.close() : N.open());
      else if (lk === 'l') {
        const s = songOf(P.path);
        if (s) api.like([s.path], !s.liked);
      }
    }
  });
}

// ---------------------------------------------------------------- Dateien hineinziehen, Öffnen mit
function setupDrop() {
  const hint = h('div', { class: 'drop-hint hidden' });
  document.body.append(hint);
  const fromOutside = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', (e) => {
    if (!fromOutside(e)) return;
    e.preventDefault();
    dragDepth++;
    hint.textContent = S.view.kind === 'playlist' ? t('dropToPlaylist') : t('dropHere');
    hint.classList.remove('hidden');
  });
  window.addEventListener('dragover', (e) => {
    if (fromOutside(e)) e.preventDefault();
  });
  window.addEventListener('dragleave', (e) => {
    if (!fromOutside(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) hint.classList.add('hidden');
  });
  window.addEventListener('drop', (e) => {
    if (!fromOutside(e)) return;
    e.preventDefault();
    dragDepth = 0;
    hint.classList.add('hidden');
    const paths = [...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean);
    if (paths.length) api.importPaths(paths, S.view.kind === 'playlist' ? S.view.key : null);
  });
}
/** „Öffnen mit Tuneline“: aufnehmen und gleich abspielen */
async function openFiles(paths) {
  if (!paths || !paths.length) return;
  const files = await api.importPaths(paths);
  if (files.length) P.playList(files, 0);
}

// ---------------------------------------------------------------- Player-Ereignisse
function wirePlayer() {
  P.addEventListener('state', () => {
    updateBar();
    V.refreshNow();
    api.nowPlaying({ title: document.title, playing: P.playing });
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = P.path ? (P.playing ? 'playing' : 'paused') : 'none';
    X.updateDiscord();
    rememberState();
  });
  P.addEventListener('track', updateTrack);
  P.addEventListener('queue', () => {
    renderQueue();
    if (N.isOpen()) N.update();
    rememberState();
  });
  P.addEventListener('time', () => {
    updateTime();
    rememberState(true);
  });
  P.addEventListener('volume', updateBar);
  P.addEventListener('played', (e) => {
    api.played(e.detail.path);
    X.noteHistory(e.detail.path);
  });
  P.addEventListener('sleep', () => {
    updateBar();
    toast(t('sleepDone'));
  });
  P.addEventListener('error', (e) => toast(t('playError', { name: titleOf(songOf(e.detail.path), e.detail.path) }), { kind: 'error' }));
  if ('mediaSession' in navigator) {
    const ms = navigator.mediaSession;
    ms.setActionHandler('play', () => P.toggle());
    ms.setActionHandler('pause', () => P.pause());
    ms.setActionHandler('previoustrack', () => P.prev());
    ms.setActionHandler('nexttrack', () => P.next());
    ms.setActionHandler('seekto', (d) => P.seek(d.seekTime));
    ms.setActionHandler('seekbackward', (d) => P.seek(P.time - (d.seekOffset || 10)));
    ms.setActionHandler('seekforward', (d) => P.seek(P.time + (d.seekOffset || 10)));
    try {
      ms.setActionHandler('stop', () => P.stop());
    } catch {
      // egal
    }
  }
  // Globale Tastenkürzel (Hauptprozess meldet sie, auch wenn Tuneline im Hintergrund ist)
  api.onShortcut((a) => {
    if (a === 'toggle') P.toggle();
    else if (a === 'next') P.next();
    else if (a === 'prev') P.prev();
    else if (a === 'volUp' || a === 'volDown') {
      P.setVolume(P.volume + (a === 'volUp' ? 0.05 : -0.05));
      S.settings.volume = P.volume;
      saveSettings();
    } else if (a === 'mute') P.toggleMute();
    else if (a === 'shuffle') toggleShuffle();
    else if (a === 'repeat') cycleRepeat();
    else if (a === 'now') {
      if (!N.isOpen() && P.path) N.open();
    } else if (a === 'like') {
      const s = songOf(P.path);
      if (s) {
        api.like([s.path], !s.liked);
        toast(t(s.liked ? 'unlike' : 'like'));
      }
    }
  });
  api.onCommand((c) => {
    if (c === 'toggle') P.toggle();
    else if (c === 'next') P.next();
    else if (c === 'prev') P.prev();
  });
}
// Warteschlange und Stelle merken, damit es nach dem Neustart weitergeht
let stateTimer = null;
function rememberState(lazy = false) {
  if (!S.settings.resume) return;
  if (lazy && stateTimer) return;
  clearTimeout(stateTimer);
  stateTimer = setTimeout(() => {
    stateTimer = null;
    S.settings.state = P.queue.length ? { queue: P.queue.slice(0, 2000), pos: P.pos, time: P.time } : null;
    saveSettings();
  }, lazy ? 5000 : 800);
}

// ---------------------------------------------------------------- Start
async function main() {
  S.info = await api.info();
  S.settings = withDefaults(await api.getSettings());
  theme();
  DC.init();
  J.init();
  // Fortschritt der Hintergrund-Aufträge in der Seitenleiste
  const paintGet = () => {
    const b = $('#nav-get');
    if (!b) return;
    const act = J.active();
    const run = act.find((j) => j.state === 'running');
    b.classList.toggle('busy', act.length > 0);
    b.querySelector('.nav-count').textContent = act.length ? String(act.length) : '';
    b.querySelector('.nav-prog i').style.width = run ? `${Math.round(run.ratio * 100)}%` : '0%';
    b.title = run ? `${run.label} · ${run.status}` : '';
  };
  J.onChange(paintGet);
  // Geteilte Songs (tuneline://song?…): in der Bibliothek suchen, sonst auf YouTube suchen
  const openShared = (sh) => {
    if (!sh || !(sh.title || sh.album)) return;
    const norm = (x) => String(x || '').toLowerCase().replace(/\s*[([].*?[)\]]\s*/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    if (sh.kind === 'album' || !sh.title) {
      // geteiltes Album: alle Songs des Albums in Reihenfolge, sonst auf YouTube suchen
      const nal = norm(sh.album), na = norm(sh.artist);
      let tracks = S.songs.filter((x) => norm(x.album) === nal && (!na || norm(x.albumArtist || x.artist) === na || norm(x.artist) === na));
      if (!tracks.length) tracks = S.songs.filter((x) => norm(x.album) === nal);
      if (tracks.length) {
        const list = sortAlbumTracks(tracks);
        P.playList(list.map((x) => x.path), 0);
        toast(t('shareFound', { title: sh.album }));
      } else {
        toast(t('shareNotFound'));
        D.openDownload('', 'search', { search: [sh.artist, sh.album].filter(Boolean).join(' ') });
      }
      return;
    }
    const nt = norm(sh.title), na = norm(sh.artist);
    const hit = S.songs.find((x) => norm(x.title) === nt && (!na || norm(x.artist) === na || norm(x.albumArtist) === na))
      || S.songs.find((x) => norm(x.title) === nt);
    if (hit) {
      P.playList([hit.path], 0);
      toast(t('shareFound', { title: titleOf(hit, hit.path) }));
    } else {
      toast(t('shareNotFound'));
      D.openDownload('', 'search', { search: [sh.artist, sh.title].filter(Boolean).join(' ') });
    }
  };
  api.onShare(openShared);
  setTimeout(() => api.sharePending().then(openShared), 1200);
  window.__share = openShared;
  P.setVolume(S.settings.volume);
  // Nach einem einzelnen Song: zufällige Songs, die nicht gerade erst liefen
  P.pickRandom = (queue, n) => {
    if (S.settings.autoplay === false) return [];
    const recent = new Set(queue.slice(-60));
    const pool = S.songs.filter((x) => !x.missing && !recent.has(x.path));
    const out = [];
    while (pool.length && out.length < n) out.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0].path);
    return out;
  };
  P.shuffle = !!S.settings.shuffle;
  P.repeat = S.settings.repeat;
  P.crossfade = S.settings.crossfade;
  P.normalize = !!S.settings.normalize;
  P.setEq(S.settings.eq.gains, S.settings.eq.on);
  P.setTempo(S.settings.rate || 1, S.settings.effect || 'none');
  setLibrary(await api.library());
  S.view = S.settings.view && S.settings.view.kind ? S.settings.view : { kind: 'home', key: null };
  build();
  V.render();
  wirePlayer();
  setupKeys();
  setupDrop();
  thumbIcons();
  // nach dem Neustart: da weitermachen, wo man aufgehört hat (pausiert)
  const st = S.settings.state;
  if (S.settings.resume && st && st.queue && st.queue.length) {
    const target = st.queue[st.pos];
    P.queue = st.queue.filter((p) => S.byPath.has(p));
    P.pos = Math.max(0, P.queue.indexOf(target));
    if (P.queue.length) P.load(false, P.queue[P.pos] === target ? st.time || 0 : 0);
    else P.pos = -1;
  }
  let libTimer = null;
  api.onLibrary((snap) => {
    setLibrary(snap);
    clearTimeout(libTimer);
    libTimer = setTimeout(() => {
      renderSide();
      V.render();
      updateTrack();
      if (N.isOpen()) N.update();
    }, 80);
  });
  let progTimer = null;
  api.onProgress((p) => {
    S.busy = p;
    clearTimeout(progTimer);
    progTimer = setTimeout(renderSide, p.total ? 250 : 0);
  });
  api.onOpenFiles(openFiles);
  api.onRemote((c) => X.handleRemote(c));
  api.onSystemTheme((dark) => {
    S.info.dark = dark;
    theme();
  });
  api.onClosing(() => {
    clearTimeout(stateTimer);
    if (S.settings.resume) S.settings.state = P.queue.length ? { queue: P.queue.slice(0, 2000), pos: P.pos, time: P.time } : null;
    saveSettings(true);
  });
  // Erster Start und Vidline hatte das Musik-Plugin: Bibliothek gleich übernehmen
  if (S.info.vidline && !S.songs.length) {
    const n = await api.importVidline();
    if (n > 0) toast(t('vidlineDone', { n }), { ms: 5000 });
    S.info.vidline = false;
  }
  openFiles(await api.initialFiles());
  if (S.info.selfTest) {
    window.__tl = { X, S, P, t, DC, J, saberColor, applySaber, open, render: V.render, N, D, actions, theme, skin, renderQueue, toggleQueue, albums, sortAlbumTracks, albumKey };
  }
}

onChange(() => {});
main();
