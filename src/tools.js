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
