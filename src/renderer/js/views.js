// Ansichten der Bibliothek: Start, Songs, Alben, Interpreten, Playlists, Lieblingssongs, Verlauf, Meistgehört.
import { h, $, showMenu, prompt, confirm, toast } from './ui.js';
import { icon, svg } from './icons.js';
import * as X from './extras.js';
import * as DC from './discord.js';
import {
  S, api, t, songOf, titleOf, artistOf, albumOf, coverUrl, fmtTime, fmtTotal, cmp, hueFor, albums, artists,
  sortAlbumTracks, matches, albumKey, baseName,
} from './state.js';

const ROW = 52;
let A = null; // Aktionen aus app.js
export function setActions(a) {
  A = a;
}

// ---------------------------------------------------------------- Cover
export function coverEl(s, size, { round = false, cls = '' } = {}) {
  // s: Song, Cover-Dateiname (.jpg) oder ein Name für das Platzhalter-Bild
  const url = typeof s === 'string' ? (/\.jpg$/i.test(s) ? `tune://app/cover/${s}` : null) : coverUrl(s);
  const el = h('div', { class: `cover ${round ? 'round' : ''} ${cls}`, style: { width: `${size}px`, height: `${size}px` } });
  if (url) {
    const img = h('img', { src: url, decoding: 'async', draggable: 'false', alt: '' });
    img.addEventListener('error', () => img.replaceWith(placeholder(s, size)));
    el.append(img);
  } else el.append(placeholder(s, size));
  return el;
}
function placeholder(s, size) {
  const name = typeof s === 'object' && s ? s.album || s.artist || s.path : String(s || '');
  const hue = hueFor(name);
  return h('div', { class: 'ph', style: { '--h': hue }, html: svg('note', Math.round(size * 0.42)) });
}

// ---------------------------------------------------------------- Kopf der Ansicht
function header(title, sub, { cover = null, round = false, actions = [], back = null } = {}) {
  const head = h('div', { class: `view-head ${cover ? 'big' : ''}` });
  if (back) head.append(h('button', { class: 'icon-btn back', title: t('back'), onclick: back }, icon('back', 18)));
  if (cover) head.append(cover);
  head.append(h('div', { class: 'vh-text' },
    cover ? h('div', { class: 'vh-kicker', text: sub.kicker || '' }) : null,
    h('h1', { text: title }),
    h('div', { class: 'vh-sub', text: sub.text || '' }),
    actions.length ? h('div', { class: 'vh-actions' }, actions) : null));
  return head;
}
function playButtons(getPaths) {
  return [
    h('button', { class: 'btn primary', onclick: () => A.play(getPaths(), 0) }, icon('play', 16), t('play')),
    h('button', { class: 'btn', onclick: () => A.shufflePlay(getPaths()) }, icon('shuffle', 16), t('shuffle')),
  ];
}
const sumDuration = (list) => list.reduce((n, s) => n + (s.duration || 0), 0);
const countLine = (list) => `${t('songsN', { n: list.length })} · ${fmtTotal(sumDuration(list))}`;

// ---------------------------------------------------------------- Songliste (nur sichtbare Zeilen werden gebaut)
/**
 * rows: [{ path, song }] in Anzeige-Reihenfolge.
 * opts: { playlist, numbered: 'track'|'index', plays, sortable, onSort }
 */
function songTable(rows, opts = {}) {
  const wrap = h('div', { class: 'table', tabindex: '0' });
  const cols = h('div', { class: `t-head ${opts.plays ? 'with-plays' : ''}` },
    h('span', { class: 'c-num', text: '#' }),
    sortHead('title', t('colTitle'), opts),
    sortHead('album', t('colAlbum'), opts),
    opts.plays ? h('span', { class: 'c-plays', text: t('colPlays') }) : null,
    h('span', { class: 'c-like' }),
    sortHead('duration', t('colTime'), opts, 'c-time'));
  const body = h('div', { class: 'rows', style: { height: `${rows.length * ROW}px` } });
  wrap.append(cols, body);
  const sel = new Set();
  let anchor = -1;
  let rendered = new Map();
  const scroller = () => wrap.closest('.scroll');

  const paint = () => {
    const sc = scroller();
    if (!sc) return;
    const top = Math.max(0, sc.scrollTop - body.offsetTop);
    const first = Math.max(0, Math.floor(top / ROW) - 8);
    const last = Math.min(rows.length, Math.ceil((top + sc.clientHeight) / ROW) + 8);
    const keep = new Map();
    for (let i = first; i < last; i++) {
      let el = rendered.get(i);
      if (!el) {
        el = row(i);
        body.append(el);
      }
      keep.set(i, el);
    }
    for (const [i, el] of rendered) if (!keep.has(i)) el.remove();
    rendered = keep;
  };
  const refreshRows = () => {
    for (const [i, el] of rendered) {
      el.classList.toggle('sel', sel.has(i));
      const playing = rows[i].path === S.player.path;
      el.classList.toggle('now', playing);
      el.classList.toggle('paused', playing && !S.player.playing);
    }
  };
  wrap._refresh = refreshRows;
  wrap._paint = paint;
  wrap._selected = () => [...sel].sort((a, b) => a - b);

  function row(i) {
    const { path: p, song: s } = rows[i];
    const num = opts.numbered === 'track' ? (s && s.track) || '' : i + 1;
    const el = h('div', { class: `t-row ${opts.plays ? 'with-plays' : ''} ${s && s.missing ? 'missing' : ''}`, style: { top: `${i * ROW}px` }, draggable: 'true', 'data-i': i },
      h('span', { class: 'c-num' }, h('span', { class: 'n', text: num }), h('span', { class: 'eqbars' }, h('i'), h('i'), h('i')),
        h('button', { class: 'rowplay', html: svg('play', 14), onclick: (e) => {
          e.stopPropagation();
          A.play(rows.map((r) => r.path), i);
        } })),
      h('span', { class: 'c-title' }, coverEl(s || p, 36),
        h('span', { class: 'tt' }, h('span', { class: 'name', text: titleOf(s, p) }),
          h('span', { class: 'sub' }, s && s.artist ? h('a', { text: s.artist, onclick: (e) => {
            e.stopPropagation();
            A.open('artist', (s.albumArtist || s.artist).toLowerCase());
          } }) : t('unknownArtist')))),
      h('span', { class: 'c-album' }, s && s.album ? h('a', { text: s.album, onclick: (e) => {
        e.stopPropagation();
        A.open('album', albumKey(s));
      } }) : ''),
      opts.plays ? h('span', { class: 'c-plays', text: s ? s.plays || 0 : 0 }) : null,
      h('span', { class: 'c-like' }, h('button', { class: `like ${s && s.liked ? 'on' : ''}`, html: svg(s && s.liked ? 'heartFill' : 'heart', 16), title: t('like'), onclick: (e) => {
        e.stopPropagation();
        if (s) api.like([s.path], !s.liked);
      } })),
      h('span', { class: 'c-time', text: s && s.duration ? fmtTime(s.duration) : '' }),
      h('button', { class: 'icon-btn small more', html: svg('more', 16), onclick: (e) => {
        e.stopPropagation();
        if (!sel.has(i)) select(i, false, false);
        const r = e.currentTarget.getBoundingClientRect();
        menu(r.right, r.bottom, true);
      } }));
    el.classList.toggle('sel', sel.has(i));
    const playing = p === S.player.path;
    el.classList.toggle('now', playing);
    el.classList.toggle('paused', playing && !S.player.playing);
    el.addEventListener('mousedown', (e) => {
      if (e.button === 2 && sel.has(i)) return;
      if (e.button === 0 || e.button === 2) select(i, e.ctrlKey || e.metaKey, e.shiftKey);
    });
    el.addEventListener('dblclick', () => A.play(rows.map((r) => r.path), i));
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      menu(e.clientX, e.clientY);
    });
    el.addEventListener('dragstart', (e) => {
      if (!sel.has(i)) select(i, false, false);
      const idx = [...sel].sort((a, b) => a - b);
      e.dataTransfer.setData('application/x-tuneline', JSON.stringify({ paths: idx.map((k) => rows[k].path), playlist: opts.playlist || null, indexes: idx }));
      e.dataTransfer.effectAllowed = 'copyMove';
    });
    if (opts.playlist) {
      el.addEventListener('dragover', (e) => {
        if (![...e.dataTransfer.types].includes('application/x-tuneline')) return;
        e.preventDefault();
        const r = el.getBoundingClientRect();
        el.classList.toggle('drop-before', e.clientY < r.top + r.height / 2);
        el.classList.toggle('drop-after', e.clientY >= r.top + r.height / 2);
      });
      el.addEventListener('dragleave', () => el.classList.remove('drop-before', 'drop-after'));
      el.addEventListener('drop', (e) => {
        const raw = e.dataTransfer.getData('application/x-tuneline');
        el.classList.remove('drop-before', 'drop-after');
        if (!raw) return;
        e.preventDefault();
        e.stopPropagation();
        const d = JSON.parse(raw);
        const r = el.getBoundingClientRect();
        const to = e.clientY < r.top + r.height / 2 ? i : i + 1;
        if (d.playlist === opts.playlist) api.movePlaylistItems(opts.playlist, d.indexes, to);
        else api.addToPlaylist(opts.playlist, d.paths);
      });
    }
    return el;
  }

  function select(i, add, range) {
    if (range && anchor >= 0) {
      if (!add) sel.clear();
      const [a, b] = anchor < i ? [anchor, i] : [i, anchor];
      for (let k = a; k <= b; k++) sel.add(k);
    } else if (add) {
      if (sel.has(i)) sel.delete(i);
      else sel.add(i);
      anchor = i;
    } else {
      sel.clear();
      sel.add(i);
      anchor = i;
    }
    refreshRows();
  }

  function menu(x, y, alignRight = false) {
    const idx = [...sel].sort((a, b) => a - b);
    if (!idx.length) return;
    const paths = idx.map((i) => rows[i].path);
    const one = idx.length === 1 ? rows[idx[0]] : null;
    const allLiked = paths.every((p) => songOf(p)?.liked);
    const items = [
      { label: t('play'), run: () => A.play(rows.map((r) => r.path), idx[0]) },
      { label: t('playNext'), run: () => A.playNext(paths) },
      { label: t('addToQueue'), run: () => A.enqueue(paths) },
      '-',
      { label: t('addToPlaylist'), submenu: () => A.playlistMenu(paths) },
      { label: allLiked ? t('unlike') : t('like'), run: () => api.like(paths, !allLiked) },
      { label: t('exportAs'), run: () => A.openExport(paths) },
      ...(one && one.song ? [{ label: t('share'), run: () => A.share(one.path) }] : []),
      '-',
    ];
    if (one && one.song) {
      items.push({ label: t('editTags'), run: () => A.editTags(one.path) });
      items.push({ label: t('findCover'), run: () => A.findCover({ paths: [one.path], artist: one.song.albumArtist || one.song.artist, album: one.song.album, title: one.song.title }) });
      if (one.song.album) items.push({ label: t('goToAlbum'), run: () => A.open('album', albumKey(one.song)) });
      if (one.song.artist) items.push({ label: t('goToArtist'), run: () => A.open('artist', (one.song.albumArtist || one.song.artist).toLowerCase()) });
      items.push({ label: t('showInFolder'), run: () => api.reveal(one.path) });
      items.push('-');
    }
    if (opts.playlist) items.push({ label: t('removeFromPlaylist'), run: () => api.removeFromPlaylist(opts.playlist, idx) });
    items.push({ label: t('removeFromLibrary'), run: () => A.removeSongs(paths) });
    items.push({ label: t('deleteFile'), run: () => X.trashSongs(paths) });
    showMenu(items, x, y, { alignRight });
  }

  wrap.addEventListener('keydown', (e) => {
    const cur = anchor;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      const n = Math.max(0, Math.min(rows.length - 1, (cur < 0 ? -1 : cur) + (e.key === 'ArrowDown' ? 1 : -1)));
      select(n, false, e.shiftKey);
      anchor = n;
      const sc = scroller();
      const y = body.offsetTop + n * ROW;
      if (y < sc.scrollTop + 50) sc.scrollTop = y - 50;
      else if (y + ROW > sc.scrollTop + sc.clientHeight) sc.scrollTop = y + ROW - sc.clientHeight;
    } else if (e.key === 'Enter' && cur >= 0) {
      e.preventDefault();
      e.stopPropagation();
      A.play(rows.map((r) => r.path), cur);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      rows.forEach((_r, k) => sel.add(k));
      refreshRows();
    } else if (e.key === 'Delete' && sel.size) {
      e.preventDefault();
      const idx = [...sel].sort((a, b) => a - b);
      if (opts.playlist) api.removeFromPlaylist(opts.playlist, idx);
      else A.removeSongs(idx.map((i) => rows[i].path));
    } else if (e.key === 'ContextMenu' && sel.size) {
      e.preventDefault();
      const el = rendered.get(anchor);
      const r = (el || wrap).getBoundingClientRect();
      menu(r.left + 60, r.bottom);
    }
  });
  if (!rows.length) wrap.append(h('div', { class: 'none', text: S.search ? t('noResults') : t('nothingHere') }));
  return wrap;
}
function sortHead(key, label, opts, cls = `c-${key}`) {
  if (!opts.sortable) return h('span', { class: cls, text: label });
  const cur = S.settings.sort || { key: 'added', dir: -1 };
  return h('span', { class: `${cls} sortable ${cur.key === key ? 'on' : ''}`, onclick: () => opts.onSort(key) },
    label, cur.key === key ? h('i', { class: 'arrow', text: cur.dir > 0 ? '↑' : '↓' }) : null);
}

// ---------------------------------------------------------------- Kacheln (Alben, Interpreten)
function card({ cover, round, title, sub, onOpen, getPaths, menuItems, shuffle }) {
  const play = h('button', { class: 'card-play', title: t('play'), html: svg('play', 20), onclick: (e) => {
    e.stopPropagation();
    A.play(getPaths(), 0);
  } });
  const mix = shuffle ? h('button', { class: 'card-shuffle', title: t('shufflePlay'), html: svg('shuffle', 16), onclick: (e) => {
    e.stopPropagation();
    A.shufflePlay(getPaths());
  } }) : null;
  const el = h('div', { class: `card ${round ? 'round' : ''}`, tabindex: '0', onclick: onOpen },
    h('div', { class: 'card-cover' }, cover, mix, play),
    h('div', { class: 'card-title', text: title }),
    h('div', { class: 'card-sub', text: sub }));
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') onOpen();
  });
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const paths = getPaths();
    showMenu([
      { label: t('play'), run: () => A.play(paths, 0) },
      { label: t('shufflePlay'), run: () => A.shufflePlay(paths) },
      { label: t('playNext'), run: () => A.playNext(paths) },
      { label: t('addToQueue'), run: () => A.enqueue(paths) },
      '-',
      { label: t('addToPlaylist'), submenu: () => A.playlistMenu(paths) },
      { label: t('exportAs'), run: () => A.openExport(paths) },
      ...(menuItems || []),
    ], e.clientX, e.clientY);
  });
  el.draggable = true;
  el.addEventListener('dragstart', (e) => {
    e.dataTransfer.setData('application/x-tuneline', JSON.stringify({ paths: getPaths(), playlist: null, indexes: [] }));
  });
  return el;
}
function albumCard(a) {
  return card({
    cover: coverEl(a.cover || a.name, 168), title: a.name, sub: [a.artist, a.year || ''].filter(Boolean).join(' · '),
    onOpen: () => A.open('album', a.key), getPaths: () => sortAlbumTracks(a.songs).map((s) => s.path),
    menuItems: ['-', { label: t('share'), run: () => A.shareAlbum(a) }, { label: t('findCover'), run: () => A.findCover({ paths: a.songs.map((s) => s.path), artist: a.artist, album: a.name }) }],
  });
}
function artistCard(a) {
  return card({
    cover: coverEl(a.cover || a.name, 168, { round: true }), round: true, title: a.name, sub: t('songsN', { n: a.songs.length }),
    onOpen: () => A.open('artist', a.key), getPaths: () => sortAlbumTracks(a.songs).map((s) => s.path),
  });
}
function playlistCard(pl) {
  const rows = pl.paths.map((p) => ({ path: p, song: songOf(p) }));
  const m = mosaic(rows);
  m.classList.remove('hero');
  m.style.width = '';
  m.style.height = '';
  return card({
    cover: m, title: pl.name, sub: t('songsN', { n: pl.paths.length }), shuffle: true,
    onOpen: () => A.open('playlist', pl.id), getPaths: () => pl.paths.slice(),
  });
}
function grid(list) {
  return h('div', { class: 'grid' }, list);
}
function shelf(title, list, more) {
  if (!list.length) return null;
  return h('section', { class: 'shelf' }, h('div', { class: 'shelf-head' }, h('h2', { text: title }), more ? h('button', { class: 'link', text: t('showAll'), onclick: more }) : null),
    h('div', { class: 'shelf-row' }, list));
}

// ---------------------------------------------------------------- Ansichten
function rowsOf(list) {
  return list.map((s) => ({ path: s.path, song: s }));
}
function sorted(list) {
  const { key, dir } = S.settings.sort || { key: 'added', dir: -1 };
  const f = {
    title: (a, b) => cmp(a.title || baseName(a.path), b.title || baseName(b.path)),
    artist: (a, b) => cmp(a.artist, b.artist) || cmp(a.album, b.album) || (a.track || 0) - (b.track || 0),
    album: (a, b) => cmp(a.album, b.album) || (a.disc || 0) - (b.disc || 0) || (a.track || 0) - (b.track || 0),
    duration: (a, b) => (a.duration || 0) - (b.duration || 0),
    added: (a, b) => (a.added || 0) - (b.added || 0),
    plays: (a, b) => (a.plays || 0) - (b.plays || 0),
  }[key] || (() => 0);
  return list.slice().sort((a, b) => f(a, b) * dir);
}
function setSort(key) {
  const cur = S.settings.sort || { key: 'added', dir: -1 };
  S.settings.sort = { key, dir: cur.key === key ? -cur.dir : key === 'added' || key === 'plays' ? -1 : 1 };
  A.saveSettings();
  render();
}

function emptyLibrary() {
  return h('div', { class: 'welcome' },
    h('div', { class: 'w-logo', html: A.logo(84) }),
    h('h1', { text: t('welcomeTitle') }),
    h('p', { text: t('welcomeText') }),
    h('div', { class: 'w-actions' },
      h('button', { class: 'btn primary big', onclick: () => api.addFolder() }, icon('folder', 18), t('addMusicFolder')),
      h('button', { class: 'btn big', onclick: () => A.importFiles() }, icon('file', 18), t('importFiles')),
      h('button', { class: 'btn big', onclick: () => A.openDownload() }, icon('search', 18), t('downloadLink'))),
    S.info.vidline ? h('button', { class: 'btn big vidline', onclick: () => A.importVidline() }, icon('download', 18), t('takeVidline')) : null,
    h('p', { class: 'hint', text: t('welcomeHint') }));
}

function viewHome() {
  const root = h('div', { class: 'page' });
  const hour = new Date().getHours();
  const allPaths = () => S.songs.filter((x) => !x.missing).map((x) => x.path);
  root.append(h('div', { class: 'view-head home-head' }, h('div', { class: 'vh-text' }, h('h1', { text: t(hour >= 5 && hour < 11 ? 'goodMorning' : hour >= 11 && hour < 18 ? 'goodDay' : 'goodEvening') }),
    h('div', { class: 'vh-sub', text: `${t('songsN', { n: S.songs.length })} · ${t('albumsN', { n: albums().length })} · ${fmtTotal(sumDuration(S.songs))}` })),
  S.songs.length ? h('div', { class: 'vh-actions' },
    h('button', { class: 'btn primary', onclick: () => A.shufflePlay(allPaths()) }, icon('shuffle', 16), t('shuffleAll')),
    h('button', { class: 'btn', onclick: () => A.play(sorted(S.songs.filter((x) => !x.missing)).map((x) => x.path), 0) }, icon('play', 16), t('playAll'))) : null));
  const recentSongs = S.songs.filter((s) => s.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed);
  const recentAlbums = [];
  const seen = new Set();
  for (const s of recentSongs) {
    const k = s.album ? albumKey(s) : null;
    if (!k || seen.has(k)) continue;
    seen.add(k);
    recentAlbums.push(k);
    if (recentAlbums.length >= 12) break;
  }
  const all = albums();
  const byKey = new Map(all.map((a) => [a.key, a]));
  const add = (x) => x && root.append(x);
  add(shelf(t('recentlyPlayed'), recentAlbums.map((k) => byKey.get(k)).filter(Boolean).map(albumCard), () => A.open('recent')));
  add(shelf(t('newlyAdded'), all.sort((a, b) => b.added - a.added).slice(0, 12).map(albumCard), () => A.open('albums')));
  const pls = (S.playlists || []).filter((pl) => pl.paths && pl.paths.length);
  add(shelf(t('playlists'), pls.map(playlistCard), null));
  const top = S.songs.filter((s) => s.plays).sort((a, b) => b.plays - a.plays).slice(0, 8);
  if (top.length) {
    root.append(h('section', { class: 'shelf' }, h('div', { class: 'shelf-head' }, h('h2', { text: t('mostPlayed') }), h('button', { class: 'link', text: t('showAll'), onclick: () => A.open('top') })),
      h('div', { class: 'quick' }, top.map((s, i) => h('button', { class: 'quick-item', ondblclick: () => A.play(top.map((x) => x.path), i), onclick: () => A.play(top.map((x) => x.path), i) },
        coverEl(s, 48), h('span', { class: 'tt' }, h('span', { class: 'name', text: titleOf(s) }), h('span', { class: 'sub', text: t('playsN', { n: s.plays }) })))))));
  }
  const artistsTop = artists().sort((a, b) => b.plays - a.plays || b.songs.length - a.songs.length).slice(0, 10);
  add(shelf(t('artists'), artistsTop.map(artistCard), () => A.open('artists')));
  if (root.childElementCount === 1) root.append(h('p', { class: 'hint pad', text: t('homeEmpty') }));
  return root;
}

function viewSongs(kind) {
  let list;
  let title;
  let plays = false;
  let sortable = true;
  if (kind === 'liked') {
    list = S.songs.filter((s) => s.liked);
    title = t('liked');
  } else if (kind === 'recent') {
    list = S.songs.filter((s) => s.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, 300);
    title = t('recent');
    sortable = false;
  } else if (kind === 'top') {
    list = S.songs.filter((s) => s.plays).sort((a, b) => b.plays - a.plays || b.lastPlayed - a.lastPlayed).slice(0, 300);
    title = t('mostPlayed');
    plays = true;
    sortable = false;
  } else {
    list = S.songs;
    title = t('songs');
  }
  list = list.filter((s) => matches(s, S.search));
  if (sortable) list = sorted(list);
  const getPaths = () => list.map((s) => s.path);
  const root = h('div', { class: 'page' }, header(title, { text: countLine(list) }, { actions: list.length ? playButtons(getPaths) : [] }));
  root.append(songTable(rowsOf(list), { plays, sortable, onSort: setSort }));
  return root;
}

function viewAlbums() {
  const list = albums().filter((a) => !S.search || matches({ title: '', artist: a.artist, album: a.name, path: '' }, S.search));
  const by = S.settings.albumSort || 'name';
  list.sort(by === 'artist' ? (a, b) => cmp(a.artist, b.artist) || cmp(a.name, b.name) : by === 'year' ? (a, b) => b.year - a.year || cmp(a.name, b.name) : by === 'added' ? (a, b) => b.added - a.added : (a, b) => cmp(a.name, b.name));
  const sortSel = h('select', { class: 'mini-select', onchange: (e) => {
    S.settings.albumSort = e.target.value;
    A.saveSettings();
    render();
  } }, [['name', t('sortName')], ['artist', t('sortArtist')], ['year', t('sortYear')], ['added', t('sortAdded')]].map(([v, l]) => h('option', { value: v, text: l, selected: v === by })));
  return h('div', { class: 'page' }, header(t('albums'), { text: t('albumsN', { n: list.length }) }, { actions: [sortSel] }),
    list.length ? grid(list.map(albumCard)) : h('div', { class: 'none', text: S.search ? t('noResults') : t('nothingHere') }));
}

function viewArtists() {
  const list = artists().filter((a) => !S.search || a.name.toLowerCase().includes(S.search.toLowerCase())).sort((a, b) => cmp(a.name, b.name));
  return h('div', { class: 'page' }, header(t('artists'), { text: t('artistsN', { n: list.length }) }),
    list.length ? grid(list.map(artistCard)) : h('div', { class: 'none', text: S.search ? t('noResults') : t('nothingHere') }));
}

function viewAlbum(key) {
  const a = albums().find((x) => x.key === key);
  if (!a) return viewAlbums();
  const tracks = sortAlbumTracks(a.songs).filter((s) => matches(s, S.search));
  const getPaths = () => tracks.map((s) => s.path);
  return h('div', { class: 'page' },
    header(a.name, { kicker: t('album'), text: [a.artist, a.year || '', countLine(tracks)].filter(Boolean).join(' · ') },
      { cover: coverEl(a.cover || a.name, 196, { cls: 'hero' }), back: () => A.back(), actions: [...playButtons(getPaths),
        ...(a.cover ? [] : [h('button', { class: 'btn find-cover', onclick: () => A.findCover({ paths: a.songs.map((s) => s.path), artist: a.artist, album: a.name }) }, icon('search', 16), t('findCover'))])] }),
    songTable(rowsOf(tracks), { numbered: 'track' }));
}

function viewArtist(key) {
  const a = artists().find((x) => x.key === key);
  if (!a) return viewArtists();
  const own = albums().filter((al) => al.songs.some((s) => (s.albumArtist || s.artist || '').toLowerCase() === key)).sort((x, y) => y.year - x.year || cmp(x.name, y.name));
  const songs = sorted(a.songs.filter((s) => matches(s, S.search)));
  const getPaths = () => songs.map((s) => s.path);
  const root = h('div', { class: 'page' },
    header(a.name, { kicker: t('artist'), text: `${t('albumsN', { n: own.length })} · ${countLine(a.songs)}` },
      { cover: coverEl(a.cover || a.name, 196, { round: true, cls: 'hero' }), back: () => A.back(), actions: playButtons(getPaths) }));
  if (own.length) root.append(shelf(t('albums'), own.map(albumCard)));
  root.append(h('h2', { class: 'sub-h', text: t('songs') }), songTable(rowsOf(songs), { sortable: true, onSort: setSort }));
  return root;
}

function viewPlaylist(id) {
  const pl = S.playlists.find((p) => p.id === id);
  if (!pl) return viewHome();
  const all = pl.paths.map((p) => ({ path: p, song: songOf(p) }));
  const rows = S.search ? all.filter((r) => r.song && matches(r.song, S.search)) : all;
  const getPaths = () => rows.map((r) => r.path);
  const firstCover = all.find((r) => r.song && r.song.cover);
  const more = h('button', { class: 'icon-btn', title: t('more'), html: svg('more', 18), onclick: (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    A.playlistActions(pl, r.left, r.bottom);
  } });
  const root = h('div', { class: 'page' },
    header(pl.name, { kicker: t('playlist'), text: countLine(rows.map((r) => r.song).filter(Boolean)) },
      { cover: mosaic(all), actions: [...(rows.length ? playButtons(getPaths) : []), more] }));
  // Ziehen ans Ende der Liste
  const table = songTable(rows, { playlist: S.search ? null : id, numbered: 'index' });
  table.addEventListener('dragover', (e) => {
    if ([...e.dataTransfer.types].includes('application/x-tuneline')) e.preventDefault();
  });
  table.addEventListener('drop', (e) => {
    const raw = e.dataTransfer.getData('application/x-tuneline');
    if (!raw) return;
    e.preventDefault();
    const d = JSON.parse(raw);
    if (d.playlist === id) api.movePlaylistItems(id, d.indexes, pl.paths.length);
    else api.addToPlaylist(id, d.paths);
  });
  root.append(table);
  if (!all.length) root.append(h('p', { class: 'hint pad', text: t('playlistEmpty') }));
  void firstCover;
  return root;
}
/** Playlist-Bild: vier Cover im Quadrat */
function mosaic(rows) {
  const covers = [...new Set(rows.map((r) => r.song && r.song.cover).filter(Boolean))].slice(0, 4);
  if (covers.length < 4) return coverEl(covers[0] || 'playlist', 196, { cls: 'hero' });
  return h('div', { class: 'cover hero mosaic', style: { width: '196px', height: '196px' } }, covers.map((c) => h('img', { src: `tune://app/cover/${c}`, alt: '', draggable: 'false' })));
}

// ---------------------------------------------------------------- Zeichnen
let current = null;
export function render() {
  const main = $('#content');
  if (!main) return;
  const scroll = main.querySelector('.scroll');
  const v = S.view;
  const keepScroll = current && current.kind === v.kind && current.key === v.key ? (scroll ? scroll.scrollTop : 0) : 0;
  let page;
  if (!S.songs.length && !['playlist', 'discord'].includes(v.kind)) page = emptyLibrary();
  else if (v.kind === 'home') page = viewHome();
  else if (v.kind === 'songs' || v.kind === 'liked' || v.kind === 'recent' || v.kind === 'top') page = viewSongs(v.kind);
  else if (v.kind === 'albums') page = viewAlbums();
  else if (v.kind === 'artists') page = viewArtists();
  else if (v.kind === 'album') page = viewAlbum(v.key);
  else if (v.kind === 'artist') page = viewArtist(v.key);
  else if (v.kind === 'playlist') page = viewPlaylist(v.key);
  else if (v.kind === 'stats') page = X.viewStats(header, coverEl);
  else if (v.kind === 'discord') page = DC.view();
  else page = viewHome();
  // Einblenden nur beim Wechsel der Ansicht, nicht bei jedem Neuzeichnen
  if (!(current && current.kind === v.kind && current.key === v.key)) page.classList.add('enter');
  const sc = h('div', { class: 'scroll' }, page);
  main.replaceChildren(sc);
  current = { kind: v.kind, key: v.key };
  sc.scrollTop = keepScroll;
  const table = sc.querySelector('.table');
  if (table) {
    table._paint();
    sc.addEventListener('scroll', () => table._paint(), { passive: true });
    new ResizeObserver(() => table._paint()).observe(sc);
  }
}
/** nur die Markierung der laufenden Zeile auffrischen (ohne neu zu bauen) */
export function refreshNow() {
  const table = document.querySelector('#content .table');
  if (table) table._refresh();
}
export function focusTable() {
  const table = document.querySelector('#content .table');
  if (table) table.focus();
}
export function confirmRemove(n) {
  return confirm(t('removeTitle'), t('removeText', { n }), [{ label: t('cancel'), value: 'cancel' }, { label: t('remove'), value: 'ok', danger: true }]);
}
export { prompt, toast };
