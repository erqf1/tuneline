// Gemeinsamer Zustand der Oberfläche und kleine Helfer, die alle Teile brauchen.
import i18n from '../../shared/i18n.js';
import { Player } from './player.js';

export const api = window.api;
export const S = {
  settings: {},
  info: {},
  songs: [],
  byPath: new Map(),
  playlists: [],
  folders: [],
  busy: { done: 0, total: 0 },
  view: { kind: 'home', key: null },
  search: '',
  player: new Player(),
  listeners: new Set(),
};

export const t = (key, vars) => i18n.t(S.settings.language, key, vars);
export const LANGS = i18n.LANGS;

let saveTimer = null;
export function saveSettings(now = false) {
  clearTimeout(saveTimer);
  const go = () => api.setSettings(S.settings);
  if (now) return go();
  saveTimer = setTimeout(go, 600);
}

export function setLibrary(snap) {
  S.songs = snap.songs || [];
  S.playlists = snap.playlists || [];
  S.folders = snap.folders || [];
  S.byPath = new Map(S.songs.map((s) => [s.path, s]));
  for (const f of S.listeners) f('library');
}
export function changed(what) {
  for (const f of S.listeners) f(what);
}
export function onChange(f) {
  S.listeners.add(f);
}

// ---------------------------------------------------------------- Angaben anzeigen
export const baseName = (p) => String(p).split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
export const songOf = (p) => S.byPath.get(p) || null;
export const titleOf = (s, p) => (s && s.title) || baseName(p || (s && s.path) || '');
export const artistOf = (s) => (s && s.artist) || t('unknownArtist');
export const albumOf = (s) => (s && s.album) || t('unknownAlbum');
export const albumArtistOf = (s) => (s && (s.albumArtist || s.artist)) || t('unknownArtist');
export const coverUrl = (s) => (s && s.cover ? `tune://app/cover/${s.cover}` : null);

export function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
export function fmtTotal(sec) {
  const m = Math.round(sec / 60);
  if (m < 60) return t('minutes', { n: m });
  return t('hoursMinutes', { h: Math.floor(m / 60), m: m % 60 });
}
export const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export const cmp = (a, b) => collator.compare(a || '', b || '');

/** Farbe für Platzhalter-Cover aus dem Namen */
export function hueFor(text) {
  let h = 0;
  for (const c of String(text)) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

/** Albumschlüssel: Album + Albuminterpret (sonst mischen sich gleichnamige Alben) */
export const albumKey = (s) => `${(s.album || '').toLowerCase()}\u0001${(s.albumArtist || s.artist || '').toLowerCase()}`;
export const artistKey = (s) => (s.albumArtist || s.artist || '').toLowerCase();

export function albums() {
  const map = new Map();
  for (const s of S.songs) {
    if (!s.album) continue;
    const k = albumKey(s);
    let a = map.get(k);
    if (!a) map.set(k, (a = { key: k, name: s.album, artist: s.albumArtist || s.artist || '', songs: [], cover: '', year: 0, added: 0, plays: 0 }));
    a.songs.push(s);
    if (!a.cover && s.cover) a.cover = s.cover;
    if (s.year) a.year = Math.max(a.year, s.year);
    a.added = Math.max(a.added, s.added || 0);
    a.plays += s.plays || 0;
  }
  return [...map.values()];
}
export function artists() {
  const map = new Map();
  for (const s of S.songs) {
    const name = s.albumArtist || s.artist;
    if (!name) continue;
    const k = name.toLowerCase();
    let a = map.get(k);
    if (!a) map.set(k, (a = { key: k, name, songs: [], cover: '', plays: 0 }));
    a.songs.push(s);
    if (!a.cover && s.cover) a.cover = s.cover;
    a.plays += s.plays || 0;
  }
  return [...map.values()];
}
export const sortAlbumTracks = (list) => list.slice().sort((a, b) => (a.disc || 0) - (b.disc || 0) || (a.track || 0) - (b.track || 0) || cmp(a.title, b.title));

export function matches(s, q) {
  if (!q) return true;
  const hay = `${s.title || baseName(s.path)} ${s.artist} ${s.album} ${s.albumArtist} ${s.genre}`.toLowerCase();
  return q.toLowerCase().split(/\s+/).every((w) => hay.includes(w));
}
