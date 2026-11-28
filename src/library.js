'use strict';

// Musikbibliothek: Songs, Playlists und beobachtete Ordner. Die Musikdateien bleiben, wo sie sind;
// gespeichert werden nur Angaben und verkleinerte Cover (userData/covers).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');

const AUDIO = ['mp3', 'm4a', 'aac', 'flac', 'wav', 'ogg', 'oga', 'opus', 'weba', 'webm', 'mka', 'aiff', 'aif', 'wma', 'ape', 'wv'];
const extOf = (p) => path.extname(p).slice(1).toLowerCase();
const isAudio = (p) => AUDIO.includes(extOf(p));
const norm = (p) => path.resolve(p);
const sameFile = process.platform === 'win32' || process.platform === 'darwin'
  ? (a, b) => a.toLowerCase() === b.toLowerCase()
  : (a, b) => a === b;
const keyOf = process.platform === 'win32' || process.platform === 'darwin' ? (p) => p.toLowerCase() : (p) => p;

class Library extends EventEmitter {
  constructor(dir, { nativeImage } = {}) {
    super();
    this.dir = dir;
    this.file = path.join(dir, 'library.json');
    this.coverDir = path.join(dir, 'covers');
    this.nativeImage = nativeImage;
    this.songs = [];
    this.byKey = new Map();
    this.playlists = [];
    this.folders = [];
    this.queue = [];
    this.running = 0;
    this.done = 0;
    this.total = 0;
    this.saveTimer = null;
    this.changeTimer = null;
    this.watchers = new Map();
    this.watchTimer = null;
    this.load();
  }

  // ---------------------------------------------------------------- Laden und Speichern
  load() {
    let data = {};
    try {
      data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      data = {};
    }
    this.songs = Array.isArray(data.songs) ? data.songs.filter((s) => s && s.path) : [];
    this.playlists = Array.isArray(data.playlists) ? data.playlists.filter((p) => p && p.id) : [];
    this.folders = Array.isArray(data.folders) ? data.folders.filter(Boolean) : [];
    this.migratedVidline = !!data.migratedVidline;
    this.index();
  }
  index() {
    this.byKey = new Map(this.songs.map((s) => [keyOf(s.path), s]));
  }
  saveNow() {
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, songs: this.songs, playlists: this.playlists, folders: this.folders, migratedVidline: this.migratedVidline }));
    fs.renameSync(tmp, this.file);
  }
  /** speichern und Bescheid sagen, beides gesammelt */
  touch() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      try {
        this.saveNow();
      } catch {
        // nächster Versuch beim nächsten Ändern
      }
    }, 500);
    clearTimeout(this.changeTimer);
    this.changeTimer = setTimeout(() => this.emit('changed'), 150);
  }
  snapshot() {
    return { songs: this.songs, playlists: this.playlists, folders: this.folders, busy: this.total > 0, done: this.done, total: this.total };
  }
  find(p) {
    return this.byKey.get(keyOf(p)) || null;
  }
  coverFile(s) {
    return s && s.cover ? path.join(this.coverDir, s.cover) : null;
  }

  // ---------------------------------------------------------------- Aufnehmen
  /** Dateien und Ordner (rekursiv) in Musikdateien auflösen */
  expand(paths) {
    const out = [];
    const visit = (p, depth) => {
      let st;
      try {
        st = fs.statSync(p);
      } catch {
        return;
      }
      if (st.isDirectory()) {
        if (depth > 24) return;
        let names = [];
        try {
          names = fs.readdirSync(p);
        } catch {
          return;
        }
        names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
        for (const n of names) if (!n.startsWith('.')) visit(path.join(p, n), depth + 1);
      } else if (st.isFile() && isAudio(p)) out.push(norm(p));
    };
    for (const p of paths) visit(p, 0);
    return out;
  }

  /** Aufnehmen; Angaben werden im Hintergrund gelesen. Liefert die Pfade in Reihenfolge. */
  import(paths, toPlaylist = null) {
    const files = this.expand(paths);
    const known = [];
    for (const f of files) {
      if (this.find(f)) {
        known.push(f);
        continue;
      }
      if (this.queue.some((j) => sameFile(j.path, f))) continue;
      this.queue.push({ path: f, playlist: toPlaylist, refresh: false });
      this.total++;
    }
    if (toPlaylist && known.length) this.addToPlaylist(toPlaylist, known);
    this.emit('progress', { done: this.done, total: this.total });
    this.pump();
    return files;
  }
  refresh(p) {
    if (!this.find(p)) return;
    this.queue.push({ path: norm(p), playlist: null, refresh: true });
    this.total++;
    this.pump();
  }
  pump() {
    while (this.running < 4 && this.queue.length) {
      const job = this.queue.shift();
      this.running++;
      this.scan(job).catch(() => {}).finally(() => {
        this.running--;
        this.done++;
        if (!this.queue.length && !this.running) {
          this.done = 0;
          this.total = 0;
        }
        this.emit('progress', { done: this.done, total: this.total });
        this.pump();
      });
    }
  }

  async scan(job) {
    const { parseFile } = require('./dist/meta.js');
    let st = null;
    try {
      st = fs.statSync(job.path);
    } catch {
      return;
    }
    let meta = null;
    try {
      meta = await parseFile(job.path, { duration: false, skipPostHeaders: true });
      if (!meta.format.duration) meta = await parseFile(job.path, { duration: true, skipPostHeaders: true });
    } catch {
      meta = null;
    }
    const c = (meta && meta.common) || {};
    const pic = c.picture && c.picture[0];
    let cover = '';
    if (pic && pic.data && this.nativeImage) cover = this.saveCover(Buffer.from(pic.data));
    const old = this.find(job.path);
    // Cover aus dem Netz (nur in der Bibliothek, nicht in der Datei) bleibt beim Neu-Einlesen
    const webCover = !cover && old && old.webCover ? old.webCover : '';
    if (webCover) cover = webCover;
    const song = {
      path: job.path,
      title: (c.title || '').trim(),
      artist: (c.artist || (c.artists && c.artists.join(', ')) || '').trim(),
      albumArtist: (c.albumartist || '').trim(),
      album: (c.album || '').trim(),
      track: c.track && c.track.no ? c.track.no : 0,
      disc: c.disk && c.disk.no ? c.disk.no : 0,
      year: c.year || 0,
      genre: (c.genre && c.genre[0]) || '',
      duration: (meta && meta.format.duration) || 0,
      added: old ? old.added : Date.now(),
      plays: old ? old.plays || 0 : 0,
      lastPlayed: old ? old.lastPlayed || 0 : 0,
      liked: old ? !!old.liked : false,
      cover,
      webCover,
      size: st.size,
      mtime: st.mtimeMs,
    };
    if (old) {
      if (old.cover && old.cover !== cover) this.dropCover(old.cover, old);
      Object.assign(old, song);
    } else {
      this.songs.push(song);
      this.byKey.set(keyOf(song.path), song);
      if (!cover) this.emit('added-nocover', song);
    }
    if (job.playlist) this.addToPlaylist(job.playlist, [song.path]);
    this.touch();
  }

  /** Cover verkleinert als JPEG ablegen; gleiche Bilder (ein Album) teilen sich eine Datei */
  saveCover(buf) {
    try {
      const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 20);
      const name = `${hash}.jpg`;
      const file = path.join(this.coverDir, name);
      if (fs.existsSync(file)) return name;
      let img = this.nativeImage.createFromBuffer(buf);
      if (img.isEmpty()) return '';
      const { width, height } = img.getSize();
      if (Math.max(width, height) > 600) img = img.resize(width >= height ? { width: 600, quality: 'best' } : { height: 600, quality: 'best' });
      fs.mkdirSync(this.coverDir, { recursive: true });
      fs.writeFileSync(file, img.toJPEG(88));
      return name;
    } catch {
      return '';
    }
  }
  /** Cover für Songs setzen (z. B. aus der Cover-Suche). Gleiche Ablage wie die Cover aus den Dateien. */
  setCover(paths, buf) {
    const name = this.saveCover(buf);
    if (!name) return '';
    for (const p of paths) {
      const s = this.find(p);
      if (!s) continue;
      const old = s.cover;
      s.cover = name;
      s.webCover = name;
      if (old && old !== name) this.dropCover(old, null);
    }
    this.touch();
    return name;
  }
  dropCover(name, except) {
    if (!name || this.songs.some((s) => s !== except && s.cover === name)) return;
    try {
      fs.unlinkSync(path.join(this.coverDir, name));
    } catch {
      // egal
    }
  }

  remove(paths) {
    const keys = new Set(paths.map(keyOf));
    const gone = this.songs.filter((s) => keys.has(keyOf(s.path)));
    this.songs = this.songs.filter((s) => !keys.has(keyOf(s.path)));
    for (const s of gone) this.dropCover(s.cover, null);
    for (const pl of this.playlists) pl.paths = pl.paths.filter((p) => !keys.has(keyOf(p)));
    this.index();
    this.touch();
  }

  // ---------------------------------------------------------------- Statistik und Herz
  played(p) {
    const s = this.find(p);
    if (!s) return;
    s.plays = (s.plays || 0) + 1;
    s.lastPlayed = Date.now();
    this.touch();
  }
  setLiked(paths, on) {
    for (const p of paths) {
      const s = this.find(p);
      if (s) s.liked = !!on;
    }
    this.touch();
  }
  /** fehlende Dateien markieren (Ordner umbenannt, Platte ab) */
  checkMissing() {
    let changed = false;
    for (const s of this.songs) {
      const missing = !fs.existsSync(s.path);
      if (!!s.missing !== missing) {
        s.missing = missing;
        changed = true;
      }
    }
    if (changed) this.touch();
  }

  // ---------------------------------------------------------------- Playlists
  createPlaylist(name, paths = []) {
    const id = crypto.randomUUID();
    this.playlists.push({ id, name: String(name || '').trim() || 'Playlist', paths: [], created: Date.now() });
    if (paths.length) this.addToPlaylist(id, paths);
    this.touch();
    return id;
  }
  playlist(id) {
    return this.playlists.find((p) => p.id === id) || null;
  }
  renamePlaylist(id, name) {
    const p = this.playlist(id);
    if (p && String(name).trim()) p.name = String(name).trim();
    this.touch();
  }
  deletePlaylist(id) {
    this.playlists = this.playlists.filter((p) => p.id !== id);
    this.touch();
  }
  addToPlaylist(id, paths) {
    const p = this.playlist(id);
    if (!p) return;
    for (const f of paths) p.paths.push(norm(f));
    this.touch();
  }
  removeFromPlaylist(id, indexes) {
    const p = this.playlist(id);
    if (!p) return;
    const drop = new Set(indexes);
    p.paths = p.paths.filter((_x, i) => !drop.has(i));
    this.touch();
  }
  movePlaylistItems(id, indexes, to) {
    const p = this.playlist(id);
    if (!p) return;
    const sel = [...new Set(indexes)].sort((a, b) => a - b).filter((i) => i >= 0 && i < p.paths.length);
    const moving = sel.map((i) => p.paths[i]);
    const before = sel.filter((i) => i < to).length;
    const rest = p.paths.filter((_x, i) => !sel.includes(i));
    rest.splice(Math.max(0, Math.min(rest.length, to - before)), 0, ...moving);
    p.paths = rest;
    this.touch();
  }

  /** M3U-Playlist lesen: relative Pfade zählen ab dem Ordner der Datei */
  importM3u(file) {
    const text = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
    const base = path.dirname(file);
    const paths = [];
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      if (/^[a-z]+:\/\//i.test(line) && !line.startsWith('file://')) continue;
      let p = line.startsWith('file://') ? decodeURIComponent(line.replace(/^file:\/\/\/?/, process.platform === 'win32' ? '' : '/')) : line;
      if (!path.isAbsolute(p)) p = path.join(base, p);
      if (isAudio(p) && fs.existsSync(p)) paths.push(norm(p));
    }
    const name = path.basename(file).replace(/\.m3u8?$/i, '');
    const id = this.createPlaylist(name);
    this.import(paths, null);
    this.addToPlaylist(id, paths);
    return { id, count: paths.length };
  }
  exportM3u(id, file) {
    const p = this.playlist(id);
    if (!p) return false;
    const lines = ['#EXTM3U'];
    for (const f of p.paths) {
      const s = this.find(f);
      if (s) lines.push(`#EXTINF:${Math.round(s.duration || 0)},${s.artist ? `${s.artist} - ` : ''}${s.title || path.basename(f)}`);
      lines.push(f);
    }
    fs.writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');
    return true;
  }

  // ---------------------------------------------------------------- Beobachtete Ordner
  addFolder(dir) {
    dir = norm(dir);
    if (!this.folders.some((f) => sameFile(f, dir))) this.folders.push(dir);
    this.touch();
    this.import([dir]);
    this.watch();
  }
  removeFolder(dir) {
    this.folders = this.folders.filter((f) => !sameFile(f, dir));
    this.touch();
    this.watch();
  }
  /** beim Start: neue Dateien aus den beobachteten Ordnern aufnehmen */
  rescanFolders() {
    if (this.folders.length) this.import(this.folders.filter((f) => fs.existsSync(f)));
  }
  watch() {
    for (const [dir, w] of this.watchers) {
      if (!this.folders.some((f) => sameFile(f, dir))) {
        w.close();
        this.watchers.delete(dir);
      }
    }
    for (const dir of this.folders) {
      if (this.watchers.has(dir) || !fs.existsSync(dir)) continue;
      try {
        const w = fs.watch(dir, { recursive: true }, (_ev, name) => {
          if (!name || !isAudio(String(name))) return;
          clearTimeout(this.watchTimer);
          // erst wenn das Kopieren durch ist
          this.watchTimer = setTimeout(() => {
            this.rescanFolders();
            this.checkMissing();
          }, 2500);
        });
        w.on('error', () => {});
        this.watchers.set(dir, w);
      } catch {
        // Ordner nicht beobachtbar - dann nur beim Start
      }
    }
  }
  close() {
    for (const w of this.watchers.values()) w.close();
    this.watchers.clear();
    if (this.saveTimer) this.saveNow();
  }

  // ---------------------------------------------------------------- Aus Vidline übernehmen
  static vidlineDir(home, appData) {
    if (process.platform === 'win32') return path.join(appData, 'WSoftware', 'VideoEditor');
    if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'WSoftware', 'VideoEditor');
    return path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'WSoftware', 'VideoEditor');
  }
  /** Bibliothek des alten Vidline-Musik-Plugins übernehmen. Liefert die Zahl neuer Songs (oder -1, wenn es keine gibt). */
  importVidline(dir) {
    const file = path.join(dir, 'music', 'library.json');
    let data;
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return -1;
    }
    let added = 0;
    for (const o of data.songs || []) {
      if (!o.path || this.find(o.path)) continue;
      let cover = '';
      if (o.cover) {
        try {
          cover = this.saveCover(fs.readFileSync(path.join(dir, 'music', 'covers', o.cover)));
        } catch {
          cover = '';
        }
      }
      const s = {
        path: norm(o.path), title: o.title || '', artist: o.artist || '', albumArtist: '', album: o.album || '',
        track: parseInt(o.track, 10) || 0, disc: 0, year: 0, genre: '', duration: o.duration || 0,
        added: o.added || Date.now(), plays: 0, lastPlayed: 0, liked: false, cover, size: 0, mtime: 0,
      };
      this.songs.push(s);
      this.byKey.set(keyOf(s.path), s);
      added++;
    }
    for (const p of data.playlists || []) {
      if (!p.name || this.playlists.some((x) => x.name === p.name)) continue;
      this.playlists.push({ id: crypto.randomUUID(), name: p.name, paths: (p.paths || []).map(norm), created: Date.now() });
    }
    this.migratedVidline = true;
    this.touch();
    // fehlende Angaben (Jahr, Genre, Albuminterpret) nachlesen
    for (const s of this.songs) if (!s.size && fs.existsSync(s.path)) this.refresh(s.path);
    return added;
  }
}

module.exports = { Library, AUDIO, isAudio, extOf };
