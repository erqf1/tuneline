'use strict';

// Tuneline-Bot ohne PC: derselbe Discord-Bot wie in Tuneline, als eigener Dienst (Docker, z. B. CasaOS).
// Spielt YouTube, Spotify-Links (Ton von YouTube), SoundCloud und die Musik aus /music.
// Einstellungen über Umgebungsvariablen:
//   DISCORD_TOKEN   Bot-Token (oder Datei /data/token.txt)
//   BOT_LANG        de oder en (Standard: de)
//   STAY_247        1 = Bot bleibt standardmäßig im Kanal, auch wenn er leer ist
//   MUSIC_DIR       Musikordner (Standard: /music), DATA_DIR Datenordner (Standard: /data)
//   SPOTIFY_ID / SPOTIFY_SECRET  optional, sonst gehen Spotify-Links über die Einbett-Seite
//   PORT            Statusseite (Standard: 8484)
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const DATA = process.env.DATA_DIR || '/data';
const MUSIC = process.env.MUSIC_DIR || '/music';
const PORT = Number(process.env.PORT) || 8484;
const LANG = process.env.BOT_LANG || 'de';
const AUDIO = ['mp3', 'm4a', 'aac', 'flac', 'wav', 'ogg', 'oga', 'opus', 'webm', 'mka', 'aiff', 'wma'];

const { TuneBot } = require('../tools/bot-entry.js');
const spotify = require('../src/spotify.js');
const { Lyrics } = require('../src/extras.js');

fs.mkdirSync(path.join(DATA, 'covers'), { recursive: true });
const log = (...a) => console.log(new Date().toISOString().slice(0, 19), ...a);

// ---------------------------------------------------------------- yt-dlp (Python-Zipapp, läuft auf x64 und ARM)
const YTDLP = path.join(DATA, 'yt-dlp');
let ytReady = null;
function run(bin, args) {
  return new Promise((resolve) => {
    const p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('error', (e) => resolve({ code: -1, out: e.message }));
    p.on('close', (code) => resolve({ code, out }));
  });
}
async function ytdlp() {
  if (!ytReady) {
    ytReady = (async () => {
      if (!fs.existsSync(YTDLP)) {
        log('lade yt-dlp …');
        const res = await fetch('https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp');
        if (!res.ok) throw new Error(`yt-dlp: HTTP ${res.status}`);
        fs.writeFileSync(`${YTDLP}.part`, Buffer.from(await res.arrayBuffer()), { mode: 0o755 });
        fs.renameSync(`${YTDLP}.part`, YTDLP);
      }
      return YTDLP;
    })().catch((e) => {
      ytReady = null;
      throw e;
    });
  }
  return ytReady;
}
// YouTube ändert sich ständig: einmal am Tag aktualisieren
setInterval(async () => {
  if (fs.existsSync(YTDLP)) log('yt-dlp -U:', (await run(YTDLP, ['-U'])).out.trim().split('\n').pop());
}, 24 * 3600 * 1000);

// ---------------------------------------------------------------- Musik aus /music (Titel, Interpret, Cover) und M3U-Playlists
let library = { songs: [], playlists: [] };
async function scanMusic() {
  if (!fs.existsSync(MUSIC)) return;
  const { parseFile } = await import('music-metadata');
  const crypto = require('crypto');
  const cacheFile = path.join(DATA, 'library.json');
  let cache = {};
  try {
    cache = Object.fromEntries(JSON.parse(fs.readFileSync(cacheFile, 'utf8')).songs.map((x) => [x.path, x]));
  } catch {
    cache = {};
  }
  const files = [];
  const m3u = [];
  const walk = (dir, depth = 0) => {
    if (depth > 20) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (AUDIO.includes(path.extname(e.name).slice(1).toLowerCase())) files.push(p);
      else if (/\.m3u8?$/i.test(e.name)) m3u.push(p);
    }
  };
  walk(MUSIC);
  const songs = [];
  for (const f of files) {
    const st = fs.statSync(f);
    const old = cache[f];
    if (old && old.mtime === st.mtimeMs) {
      songs.push(old);
      continue;
    }
    try {
      const meta = await parseFile(f, { duration: true, skipPostHeaders: true });
      const c = meta.common || {};
      let cover = '';
      const pic = c.picture && c.picture[0];
      if (pic && pic.data) {
        cover = `${crypto.createHash('sha1').update(pic.data).digest('hex').slice(0, 20)}.jpg`;
        const cf = path.join(DATA, 'covers', cover);
        if (!fs.existsSync(cf)) fs.writeFileSync(cf, pic.data);
      }
      songs.push({ path: f, title: c.title || '', artist: c.artist || '', albumArtist: c.albumartist || '', album: c.album || '', duration: meta.format.duration || 0, cover, mtime: st.mtimeMs });
    } catch {
      songs.push({ path: f, title: '', artist: '', album: '', duration: 0, cover: '', mtime: st.mtimeMs });
    }
  }
  const playlists = m3u.map((file) => {
    const base = path.dirname(file);
    const paths = fs.readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
      .map((l) => (path.isAbsolute(l) ? l : path.join(base, l))).filter((p) => songs.some((x) => x.path === p));
    return { id: file, name: path.basename(file).replace(/\.m3u8?$/i, ''), paths };
  });
  library = { songs, playlists };
  fs.writeFileSync(cacheFile, JSON.stringify({ songs }));
  log(`Musik: ${songs.length} Songs, ${playlists.length} Playlists`);
}

// ---------------------------------------------------------------- Bot
const token = (process.env.DISCORD_TOKEN || (fs.existsSync(path.join(DATA, 'token.txt')) ? fs.readFileSync(path.join(DATA, 'token.txt'), 'utf8') : '')).trim();
const lyrics = new Lyrics(path.join(DATA, 'lyrics'), (u, o) => fetch(u, o));
let state = { status: 'off', guilds: [], log: [] };
const fetchNet = { fetch: (u, o) => fetch(u, o) };
const bot = new TuneBot({
  ffmpeg: () => process.env.FFMPEG || 'ffmpeg',
  ytdlp,
  spotify: { parseLink: spotify.parseLink, resolve: (u) => spotify.resolve(fetchNet, u, process.env.SPOTIFY_ID || '', process.env.SPOTIFY_SECRET || '') },
  library: () => library,
  coverFile: (name) => path.join(DATA, 'covers', path.basename(name)),
  onState: (st) => {
    if (st.status !== state.status) log('Status:', st.status, st.error || '');
    state = st;
  },
  lang: () => LANG,
  lyrics: (info) => lyrics.get(info),
  cookies: () => path.join(DATA, 'cookies.txt'),
  stay: process.env.STAY_247 === '1',
  // kein tuneline(): /sync gibt es nur in der App auf dem PC
});

// ---------------------------------------------------------------- Statusseite (nur lesen)
const esc = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (sec) => `${Math.floor((sec || 0) / 60)}:${String(Math.floor((sec || 0) % 60)).padStart(2, '0')}`;
function page() {
  const g = (state.guilds || []).map((x) => {
    const s = x.session;
    const cur = s && s.current;
    const ch = s && s.channelId ? (x.voice.find((v) => v.id === s.channelId) || {}).name : '';
    return `<section><h2>${esc(x.name)}</h2>${cur ? `<p class="now"><b>${esc(cur.title)}</b> ${esc(cur.artist)} <span>${fmt(s.elapsed)} / ${fmt(cur.duration)}${s.paused ? ' · Pause' : ''}</span></p>` : '<p class="muted">Läuft nichts</p>'}
      ${ch ? `<p class="muted">Kanal: ${esc(ch)} · Lautstärke ${Math.round(s.volume * 100)} % · Filter ${esc(s.filter)}${s.autoplay ? ' · Autoplay' : ''}${s.stay ? ' · 24/7' : ''}</p>` : ''}
      ${s && s.queue.length ? `<ol>${s.queue.slice(0, 15).map((q) => `<li>${esc(q.title)} <span class="muted">${esc(q.artist)}</span></li>`).join('')}</ol>` : ''}</section>`;
  }).join('');
  const lg = (state.log || []).slice(0, 15).map((l) => `<li class="${l.kind}">${new Date(l.at).toLocaleTimeString('de-DE')} · ${esc(l.text)}</li>`).join('');
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="10"><title>Tuneline-Bot</title>
<style>body{font:14px/1.5 system-ui,sans-serif;margin:0 auto;max-width:760px;padding:20px 16px;background:#141614;color:#e8eae6}h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:0 0 6px}
section{border:1px solid #2a2d29;border-radius:8px;padding:12px 14px;margin:12px 0}.muted,span{color:#9aa096}.now b{color:#fff}ol{margin:6px 0 0;padding-left:22px}.error{color:#f87171}ul{padding-left:18px}</style>
<h1>Tuneline-Bot</h1><p class="muted">${esc(state.user ? state.user.name : '')} · ${esc(state.status)}${state.error ? ` (${esc(state.error)})` : ''} · ${library.songs.length} Songs in /music</p>
${state.invite ? `<p><a style="color:#a3e635" href="${esc(state.invite)}">Zu einem Server einladen</a></p>` : ''}${g}<h2>Verlauf</h2><ul>${lg}</ul>`;
}
http.createServer((req, res) => {
  if (req.url === '/state') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ...state, songs: library.songs.length }));
  }
  if (req.url === '/health') {
    res.writeHead(state.status === 'online' ? 200 : 503);
    return res.end(state.status);
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  return res.end(page());
}).listen(PORT, () => log(`Statusseite auf Port ${PORT}`));

// ---------------------------------------------------------------- Start
(async () => {
  await scanMusic().catch((e) => log('Musik:', e.message));
  setInterval(() => scanMusic().catch(() => {}), 30 * 60 * 1000);
  ytdlp().catch((e) => log(e.message));
  if (!token) {
    log('Kein Token: DISCORD_TOKEN setzen oder /data/token.txt anlegen.');
    return;
  }
  // Netz beim Hochfahren noch nicht da? Jede Minute neu versuchen (außer das Token ist falsch)
  for (;;) {
    await bot.start(token);
    if (bot.status === 'online' || bot.status === 'connecting') break;
    log('Fehler:', bot.error);
    if (bot.error === 'badToken' || bot.error === 'noToken') return;
    await new Promise((r) => setTimeout(r, 60000));
  }
})();
const stop = async () => {
  await bot.stop().catch(() => {});
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
