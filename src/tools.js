'use strict';

// FFmpeg (Tags schreiben, Hilfe für yt-dlp) und yt-dlp (Musik per Link). yt-dlp wird beim ersten
// Benutzen von GitHub geladen und danach einmal am Tag aktuell gehalten - wie früher im Vidline-Musik-Plugin.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

let ffBinary = null;
function ffmpegPath() {
  if (ffBinary) return ffBinary;
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const os = { win32: 'win', darwin: 'mac' }[process.platform] || 'linux';
  const dirs = [path.join(process.resourcesPath || '', 'ffmpeg'), path.join(__dirname, '..', 'vendor', `${os}-${process.arch}`)];
  ffBinary = process.env.TUNELINE_FFMPEG || dirs.map((d) => path.join(d, exe)).find((p) => fs.existsSync(p)) || 'ffmpeg';
  return ffBinary;
}

function run(bin, args, { onLine, env } = {}) {
  const child = spawn(bin, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: env || process.env });
  let err = '';
  let rest = '';
  const feed = (d) => {
    if (!onLine) return;
    rest += d.toString('utf8');
    const lines = rest.split(/\r?\n|\r/);
    rest = lines.pop();
    lines.forEach((l) => l.trim() && onLine(l.trim()));
  };
  child.stdout.on('data', feed);
  child.stderr.on('data', (d) => {
    err = (err + d.toString('utf8')).slice(-8000);
    feed(d);
  });
  const done = new Promise((resolve) => {
    child.on('error', (e) => resolve({ code: -1, err: String(e.message) }));
    child.on('close', (code) => resolve({ code: code ?? -1, err }));
  });
  return { child, done };
}

// ---------------------------------------------------------------- Tags schreiben
const canEmbedCover = (file) => ['mp3', 'm4a', 'flac'].includes(path.extname(file).slice(1).toLowerCase());

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Angaben in die Datei schreiben. tags: { title, artist, album, albumArtist, year, track, genre }
 * cover: Pfad zu einem JPEG (neu), 'remove' (weg) oder null (bleibt). Der Ton wird nur kopiert, nie neu kodiert.
 */
async function writeTags(file, tags, cover) {
  const ext = path.extname(file).slice(1).toLowerCase();
  const out = file.replace(/(\.[^.]+)$/, '.tuneline-tmp$1');
  const embed = canEmbedCover(file);
  const newCover = embed && cover && cover !== 'remove';
  const a = ['-hide_banner', '-v', 'error', '-y', '-i', file];
  if (newCover) a.push('-i', cover);
  a.push('-map', '0:a');
  if (newCover) a.push('-map', '1:v:0');
  else if (!(embed && cover === 'remove')) a.push('-map', '0:v?');
  a.push('-c', 'copy', '-map_metadata', '0');
  const fields = [['title', tags.title], ['artist', tags.artist], ['album', tags.album], ['album_artist', tags.albumArtist],
    ['date', tags.year], ['track', tags.track], ['genre', tags.genre]];
  // ogg und opus nehmen die Angaben der Tonspur und nicht die der Datei
  const streamTags = ['ogg', 'oga', 'opus'].includes(ext);
  for (const [k, v] of fields) {
    const val = `${k}=${String(v ?? '').trim()}`;
    a.push('-metadata', val);
    if (streamTags) a.push('-metadata:s:a:0', val);
  }
  if (ext === 'mp3') a.push('-id3v2_version', '3');
  if (newCover) a.push('-disposition:v:0', 'attached_pic', '-metadata:s:v:0', 'title=Album cover', '-metadata:s:v:0', 'comment=Cover (front)');
  a.push(out);
  const r = await run(ffmpegPath(), a).done;
  let size = 0;
  try {
    size = fs.statSync(out).size;
  } catch {
    size = 0;
  }
  if (r.code !== 0 || !size) {
    try {
      fs.unlinkSync(out);
    } catch {
      // egal
    }
    return { ok: false, error: (r.err || '').trim().slice(-600) };
  }
  // Windows gibt eine eben geschlossene Datei (etwa vom Abspielen) manchmal erst kurz darauf frei
  const keep = `${file}.tuneline-alt`;
  let moved = false;
  for (let i = 0; i < 40 && !moved; i++) {
    try {
      fs.renameSync(file, keep);
      moved = true;
    } catch {
      await sleep(100);
    }
  }
  if (!moved) {
    try {
      fs.unlinkSync(out);
    } catch {
      // egal
    }
    return { ok: false, error: file, busy: true };
  }
  try {
    fs.renameSync(out, file);
  } catch (e) {
    fs.renameSync(keep, file);
    return { ok: false, error: String(e.message) };
  }
  try {
    fs.unlinkSync(keep);
  } catch {
    // egal
  }
  return { ok: true };
}

// ---------------------------------------------------------------- yt-dlp
function ytDlpUrl() {
  const base = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/';
  if (process.platform === 'win32') return `${base}yt-dlp.exe`;
  if (process.platform === 'darwin') return `${base}yt-dlp_macos`;
  return base + (process.arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux');
}

// YouTube-Titel wie „Interpret - Titel (Official Video)“: Interpret und Titel trennen, Zusätze weglassen.
// Ohne Bindestrich bleibt der Kanal (ohne „ - Topic“) der Interpret.
const TAG_FIX = [
  '--parse-metadata', '%(artist,creator,uploader,channel)s:%(meta_artist)s',
  '--replace-in-metadata', 'meta_artist', ' - Topic$', '',
  '--parse-metadata', '%(track,title)s:%(meta_title)s',
  '--parse-metadata', 'title:(?P<meta_artist>.+?) [-–—] (?P<meta_title>.+)',
  '--replace-in-metadata', 'meta_title', '(?i)\\s*[\\(\\[](official|offizielles|lyrics?|audio|video|music video|visuali[sz]er|hd|hq|4k|mv|clip officiel)[^\\)\\]]*[\\)\\]]', '',
  '--replace-in-metadata', 'meta_title', '\\s+$', '',
  '--parse-metadata', '%(meta_title)s:%(title)s',
];

const AUDIO_EXT = /\.(mp3|m4a|aac|flac|wav|ogg|oga|opus|weba)(?:$|[?#])/i;

class Downloader {
  constructor(dir, net) {
    this.dir = dir;
    this.net = net;
    this.bin = path.join(dir, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
    this.stamp = path.join(dir, 'yt-dlp-checked.txt');
    this.proc = null;
  }
  installed() {
    return fs.existsSync(this.bin);
  }
  /** yt-dlp laden (beim ersten Mal) */
  async setup(onStatus) {
    if (this.installed()) return true;
    onStatus({ phase: 'setup' });
    fs.mkdirSync(this.dir, { recursive: true });
    const res = await this.net.fetch(ytDlpUrl(), { headers: { 'User-Agent': 'Tuneline' } });
    if (!res.ok) throw new Error(`yt-dlp: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const tmp = `${this.bin}.part`;
    fs.writeFileSync(tmp, buf);
    if (process.platform !== 'win32') fs.chmodSync(tmp, 0o755);
    fs.renameSync(tmp, this.bin);
    fs.writeFileSync(this.stamp, String(Date.now()));
    return true;
  }
  /** einmal am Tag: yt-dlp -U (Seiten ändern sich ständig) */
  async maybeUpdate(onStatus) {
    let last = 0;
    try {
      last = Number(fs.readFileSync(this.stamp, 'utf8')) || 0;
    } catch {
      last = 0;
    }
    if (Date.now() - last < 24 * 3600 * 1000) return;
    onStatus({ phase: 'update' });
    await run(this.bin, ['-U']).done;
    try {
      fs.writeFileSync(this.stamp, String(Date.now()));
    } catch {
      // egal
    }
  }
  running() {
    return !!this.proc;
  }
  /** YouTube durchsuchen (ohne zu laden): Titel, Kanal, Länge, Vorschaubild. Normale Song-Versionen zuerst. */
  async search(q) {
    // schnelle eigene Suche (ca. 1 s); geht die nicht, wie bisher über yt-dlp
    try {
      const ys = require('./ytsearch.js');
      const r = await ys.search(q, { fetchImpl: this.net ? (u, o) => this.net.fetch(u, o) : undefined });
      if (r.videos.length) {
        return r.videos.slice(0, 20).map((v) => {
          const { artist, title } = ys.split(v);
          return { source: 'youtube', id: v.id, title, artist, album: '', duration: v.duration || 0, cover: v.cover || '', url: v.url };
        });
      }
    } catch {
      // weiter mit yt-dlp
    }
    await this.setup(() => {});
    const out = [];
    const { done } = run(this.bin, ['--flat-playlist', '--no-warnings', '-J', `ytsearch20:${q}`], {
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
      onLine: (l) => out.push(l),
    });
    const r = await done;
    let j = null;
    try {
      j = JSON.parse(out.find((l) => l.startsWith('{')) || '');
    } catch {
      j = null;
    }
    if (!j) throw new Error(r.err || 'yt-dlp');
    return (j.entries || []).filter((e) => e && e.id).map((e) => {
      const thumbs = (e.thumbnails || []).filter((x) => x.url).sort((a, b) => (a.width || 0) - (b.width || 0));
      return {
        source: 'youtube', id: e.id, title: e.title || '', artist: (e.channel || e.uploader || '').replace(/ - Topic$/, ''),
        album: '', duration: e.duration || 0, cover: (thumbs.find((x) => (x.width || 0) >= 300) || thumbs[thumbs.length - 1] || {}).url || '',
        url: e.url && /^https?:/.test(e.url) ? e.url : `https://www.youtube.com/watch?v=${e.id}`,
      };
    });
  }
  /**
   * Einen Treffer laden. YouTube: direkt. Spotify: passenden Ton auf YouTube suchen, danach die
   * Angaben und das Cover von Spotify in die Datei schreiben.
   */
  async downloadOne(item, opts, onStatus) {
    if (item.source === 'spotify') {
      const q = `${item.artist} - ${item.title}`.trim();
      // beste normale Version suchen (Länge wie bei Spotify), sonst wie bisher
      let url = `ytsearch1:${q} audio`;
      try {
        const v = await require('./ytsearch.js').best(q, { fetchImpl: this.net ? (u, o) => this.net.fetch(u, o) : undefined, expect: { duration: item.duration, artist: item.artist } });
        if (v) url = v.url;
      } catch {
        // egal
      }
      const r = await this.download({ ...opts, url, wholeList: false }, onStatus);
      if (!r.ok || !r.files[0]) return r;
      let cover = null;
      if (item.cover) {
        try {
          const res = await this.net.fetch(item.cover);
          if (res.ok) {
            cover = path.join(require('os').tmpdir(), `tuneline-sp-${Date.now()}.jpg`);
            fs.writeFileSync(cover, Buffer.from(await res.arrayBuffer()));
          }
        } catch {
          cover = null;
        }
      }
      await writeTags(r.files[0], { title: item.title, artist: item.artist, album: item.album, albumArtist: '', year: item.year || '', track: item.track || '', genre: '' }, cover);
      if (cover) fs.promises.unlink(cover).catch(() => {});
      return r;
    }
    return this.download({ ...opts, url: item.url, wholeList: false }, onStatus);
  }
  /** Direkter Link zu einer Musikdatei (…/song.mp3): einfach herunterladen, nichts umwandeln */
  async downloadDirect(url, dir, onStatus) {
    fs.mkdirSync(dir, { recursive: true });
    const res = await this.net.fetch(url, { headers: { 'User-Agent': 'Tuneline' } });
    if (!res.ok) return { ok: false, files: [], error: `HTTP ${res.status}` };
    const type = res.headers.get('content-type') || '';
    let name = '';
    const cd = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(res.headers.get('content-disposition') || '');
    if (cd) name = decodeURIComponent(cd[1]);
    if (!name) name = decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
    const ext = (AUDIO_EXT.exec(name) || [])[1] || ({ 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/flac': 'flac', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/aac': 'aac', 'audio/opus': 'opus' })[type.split(';')[0]];
    if (!ext) return { ok: false, files: [], error: 'notAudio' };
    name = (name.replace(/[\\/:*?"<>|]/g, '_').replace(AUDIO_EXT, '') || 'download').slice(0, 120);
    let file = path.join(dir, `${name}.${ext}`);
    for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, `${name} (${i}).${ext}`);
    const total = Number(res.headers.get('content-length')) || 0;
    const tmp = `${file}.part`;
    const out = fs.createWriteStream(tmp);
    let got = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length;
      if (!out.write(Buffer.from(value))) await new Promise((r) => out.once('drain', r));
      onStatus({ phase: 'download', ratio: total ? got / total : 0, index: 1, count: 1, title: name });
    }
    await new Promise((r) => out.end(r));
    fs.renameSync(tmp, file);
    return { ok: true, files: [file], listTitle: '' };
  }
  static isDirect(url) {
    try {
      return AUDIO_EXT.test(new URL(url).pathname);
    } catch {
      return false;
    }
  }
  cancel() {
    if (this.proc) this.proc.kill();
  }
  /**
   * Link herunterladen. opts: { url, format: mp3|m4a|opus, wholeList, dir }
   * Liefert { ok, files, listTitle, error }
   */
  async download(opts, onStatus) {
    await this.setup(onStatus);
    await this.maybeUpdate(onStatus).catch(() => {});
    fs.mkdirSync(opts.dir, { recursive: true });
    const started = Date.now();
    const a = ['--newline', '--no-colors', '--ignore-errors', '--no-mtime', '--progress',
      '-x', '--audio-format', opts.format || 'mp3', '--audio-quality', '0',
      ...TAG_FIX,
      '--embed-metadata', '--embed-thumbnail', '--convert-thumbnails', 'jpg',
      '-P', opts.dir, '-o', '%(title)s.%(ext)s',
      opts.wholeList ? '--yes-playlist' : '--no-playlist',
      '--progress-template', 'download:TLPROG\t%(progress._percent_str)s\t%(info.playlist_index|1)s\t%(info.n_entries|1)s\t%(info.title)s',
      '--print', 'after_move:TLFILE\t%(playlist_title|)s\t%(filepath)s'];
    const ff = ffmpegPath();
    if (path.isAbsolute(ff)) a.push('--ffmpeg-location', ff);
    a.push(opts.url);
    const files = [];
    let listTitle = '';
    let lastError = '';
    const log = [];
    // sonst kommen Umlaute in Titeln unter Windows kaputt an
    const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' };
    const { child, done } = run(this.bin, a, {
      env,
      onLine: (line) => {
        if (line.startsWith('TLPROG\t')) {
          const f = line.split('\t');
          const pct = parseFloat(String(f[1]).replace('%', '')) || 0;
          const idx = Math.max(1, parseInt(f[2], 10) || 1), n = Math.max(1, parseInt(f[3], 10) || 1);
          onStatus({ phase: 'download', ratio: ((idx - 1) + pct / 100) / n, index: idx, count: n, title: f[4] || '' });
        } else if (line.startsWith('TLFILE\t')) {
          const f = line.split('\t');
          if (!listTitle) listTitle = (f[1] || '').trim();
          if (f[2] && fs.existsSync(f[2])) files.push(f[2]);
        } else {
          log.push(line);
          if (log.length > 200) log.shift();
          if (line.startsWith('ERROR')) lastError = line;
        }
      },
    });
    this.proc = child;
    const r = await done;
    this.proc = null;
    // Abgebrochen: angefangene Teile wegräumen
    try {
      for (const n of fs.readdirSync(opts.dir)) {
        if (!/\.(part|ytdl)$|\.part-Frag/.test(n)) continue;
        const p = path.join(opts.dir, n);
        if (fs.statSync(p).mtimeMs >= started - 2000) fs.unlinkSync(p);
      }
    } catch {
      // egal
    }
    if (!files.length) return { ok: false, files, listTitle, error: lastError || `yt-dlp: ${r.code}`, log: log.join('\n') };
    return { ok: true, files, listTitle, log: log.join('\n') };
  }
}

module.exports = { ffmpegPath, writeTags, canEmbedCover, Downloader, run };
