'use strict';

// Kurze Videos für die Website (unsichtbar, stumm), aufgenommen aus der echten App mit der Demo-Bibliothek:
// TUNELINE_DEMO=<ordner> npx electron . --record <ausgabeordner>
// Bilder kommen per beginFrameSubscription, ein Takt schreibt 30 Bilder/s an FFmpeg (H.264-MP4).
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { ffmpegPath } = require('../src/tools');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const W = 1440, H = 900, FPS = 30;

module.exports = async function record(win, dir, { lib, app }) {
  const js = (code) => win.webContents.executeJavaScript(code);
  const until = async (fn, ms = 20000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await fn()) return true;
      await sleep(150);
    }
    return false;
  };
  let last = null;
  win.webContents.beginFrameSubscription(false, (img) => {
    last = img;
  });
  const clip = async (name, steps) => {
    const out = path.join(dir, `${name}.mp4`);
    await sleep(300);
    win.webContents.invalidate();
    await sleep(200);
    if (!last) last = await win.webContents.capturePage();
    const size = last.getSize();
    const ff = spawn(ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'bgra', '-s', `${size.width}x${size.height}`, '-r', String(FPS), '-i', 'pipe:0',
      '-vf', `scale=${W}:${H}:flags=lanczos,format=yuv420p`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '24', '-movflags', '+faststart', '-an', out], { windowsHide: true, stdio: ['pipe', 'ignore', 'inherit'] });
    let frames = 0;
    const tick = setInterval(() => {
      if (!last) return;
      const s = last.getSize();
      if (s.width !== size.width || s.height !== size.height) return;
      ff.stdin.write(last.toBitmap());
      frames++;
    }, 1000 / FPS);
    try {
      await steps();
    } finally {
      clearInterval(tick);
      ff.stdin.end();
      await new Promise((r) => ff.on('close', r));
    }
    console.log('Video', name, `${(frames / FPS).toFixed(1)} s`, `${Math.round(fs.statSync(out).size / 1024)} KB`);
  };
  // sanft scrollen wie ein Mensch
  const scroll = (y, ms = 1400) => js(`new Promise((r) => { const sc = document.querySelector('#content .scroll'); const a = sc.scrollTop, t0 = performance.now(); const step = (t) => { const k = Math.min(1, (t - t0) / ${ms}); const e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; sc.scrollTop = a + (${y} - a) * e; if (k < 1) requestAnimationFrame(step); else r(); }; requestAnimationFrame(step); })`);
  try {
    win.webContents.setAudioMuted(true);
    win.setContentSize(W, H);
    await until(() => js('!!window.__tl'));
    await js('__tl.S.settings.language = "' + (process.env.TUNELINE_LANG || 'de') + '"; __tl.S.settings.visual = "pulse"; __tl.S.settings.nowLayout = "center"; __tl.S.settings.nowSide = "next"; __tl.S.settings.dlDir = __tl.S.info.platform === "win32" ? ["C:", "Users", "Du", "Music", "Tuneline"].join(String.fromCharCode(92)) : "~/Music/Tuneline"; __tl.actions.rebuild()');
    lib.addFolder(process.env.TUNELINE_DEMO);
    await until(() => lib.songs.length >= 30 && !lib.total, 60000);
    const now = Date.now();
    lib.songs.forEach((s, i) => {
      s.plays = (i * 7) % 23;
      s.lastPlayed = s.plays ? now - i * 3600 * 1000 : 0;
      s.liked = i % 4 === 0;
      s.added = now - i * 86400 * 1000;
    });
    lib.touch();
    await sleep(1000);
    const nacht = await js('(() => { const a = __tl.albums().find((x) => x.name === "Nachtfahrt"); return { key: a.key, tracks: __tl.sortAlbumTracks(a.songs).map((s) => s.path) }; })()');
    await js('__tl.open("home")');
    await sleep(2500);

    // 1) Rundgang: Start → Album → abspielen → Jetzt läuft
    await clip('rundgang', async () => {
      await sleep(900);
      await scroll(420);
      await sleep(700);
      await scroll(0, 1000);
      await sleep(400);
      await js(`__tl.open("album", ${JSON.stringify(nacht.key)})`);
      await sleep(1600);
      await js(`__tl.actions.play(${JSON.stringify(nacht.tracks)}, 1)`);
      await sleep(1500);
      await js('__tl.N.open()');
      await sleep(3800);
      await js('__tl.N.close()');
      await sleep(700);
    });
    // 2) Jetzt läuft unten links mit Leuchten
    await js('__tl.S.settings.nowLayout = "corner"; __tl.N.open()');
    await sleep(1500);
    await clip('jetzt-laeuft', async () => {
      await sleep(2500);
      await js('__tl.P.next()');
      await sleep(3500);
    });
    await js('__tl.N.close(); __tl.S.settings.nowLayout = "center"; __tl.P.pause()');
    await sleep(600);
    // 3) Bibliothek: Alben durchblättern
    await js('__tl.open("albums")');
    await sleep(1500);
    await clip('alben', async () => {
      await sleep(600);
      await scroll(600, 2200);
      await sleep(500);
      await scroll(0, 1600);
      await sleep(600);
    });
    // 4) Warteschlange: drei Exporte laufen im Hintergrund, Fenster offen
    const demoPaths = await js('__tl.S.songs.slice(0, 3).map((s) => s.path)');
    const tmpExport = path.join(dir, 'export-tmp');
    await js('void __tl.D.openDownload("", "search")');
    await sleep(800);
    await clip('warteschlange', async () => {
      await sleep(500);
      for (const p of demoPaths) {
        await js(`__tl.J.add('export', { paths: [${JSON.stringify(p)}], effect: 'nightcore', format: 'mp3', dir: ${JSON.stringify(tmpExport)}, addToLibrary: false }, __tl.S.songs.find((s) => s.path === ${JSON.stringify(p)}).title + ' · Nightcore')`);
        await sleep(450);
      }
      await sleep(5500);
    });
    await js('document.querySelector(".overlay") && document.querySelector(".overlay").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))');
    await sleep(600);
    // 5) Export-Dialog: Effekte durchklicken
    await js(`void __tl.D.openExport([${JSON.stringify(nacht.tracks[0])}])`);
    await sleep(800);
    await clip('export', async () => {
      await sleep(700);
      for (const i of [1, 2, 0]) {
        await js(`document.querySelectorAll(".export .seg")[0].children[${i}].click()`);
        await sleep(1100);
      }
      await js('document.querySelectorAll(".export .seg")[1].children[3].click()');
      await sleep(900);
    });
    await js('document.querySelector(".overlay") && document.querySelector(".overlay").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))');
    await sleep(500);
    // 6) Lichtschwert: Fortschrittsbalken zündet und wächst
    await js(`__tl.actions.play(${JSON.stringify(nacht.tracks)}, 2)`);
    await sleep(800);
    await js('__tl.P.seek(5); __tl.applySaber(null)');
    await sleep(400);
    await clip('lichtschwert', async () => {
      await sleep(500);
      await js('__tl.applySaber({ title: "The Imperial March", album: "Star Wars" })');
      await sleep(1600);
      await js('__tl.P.seek(__tl.P.duration * 0.45)');
      await sleep(1400);
      await js('__tl.applySaber({ title: "Main Title", album: "Star Wars" })');
      await sleep(1600);
      await js('__tl.applySaber({ title: "Yoda\'s Theme", album: "Star Wars" })');
      await sleep(1600);
    });
    await js('__tl.applySaber(null); __tl.P.pause()');
    // 7) Discord-Dashboard mit Beispieldaten
    await js(`(() => {
      const songs = __tl.S.songs.filter((s) => s.cover);
      const tr = (s, who) => ({ id: s.path, title: s.title, artist: s.artist, duration: s.duration, cover: 'tune://app/cover/' + s.cover, requester: who });
      const names = ['Mira', 'Jonas', 'Lea', 'Kai'];
      const av = (n, c) => 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="' + c + '"/><text x="32" y="42" font-size="30" text-anchor="middle" fill="white" font-family="sans-serif">' + n[0] + '</text></svg>');
      __tl.DC.demo({ status: 'online', error: '', invite: 'https://discord.com', syncing: true, user: { id: '1', name: 'Tuneline', avatar: '' },
        log: [{ kind: 'play', text: 'Mira: ' + songs[5].title, at: Date.now() - 60000 }, { kind: 'play', text: 'Jonas: ' + songs[8].album, at: Date.now() - 300000 }, { kind: 'join', text: 'Musik & Chillen', at: Date.now() - 900000 }],
        guilds: [{ id: 'g', name: 'Freunde', icon: '', voice: [
          { id: 'a', name: 'Musik & Chillen', members: names.map((n, i) => ({ name: n, avatar: av(n, ['#7c3aed', '#0ea5e9', '#f43f5e', '#f59e0b'][i]) })) },
          { id: 'b', name: 'Zocken', members: [] }, { id: 'c', name: 'Lernen', members: [] }],
          session: { channelId: 'a', mode: 'queue', paused: false, volume: 1, loop: 'all', index: 0, elapsed: 74, at: Date.now(), more: 0,
            current: tr(songs[3], 'Mira'), queue: songs.slice(4, 12).map((s, i) => tr(s, names[i % 4])), history: [] } }] });
      __tl.open('discord');
    })()`);
    await sleep(1500);
    await clip('discord', async () => {
      await sleep(5000);
    });
    // 8) Statistik
    await js(`__tl.X.loadHistory(true).then((h) => { const songs = __tl.S.songs; const now = Date.now(); for (let i = 0; i < 260; i++) { const s = songs[(i * 7 + (i % 5)) % Math.min(songs.length, 14 + (i % 9))]; h.push({ p: s.path, t: now - Math.floor((i * 2.6 + (i % 7)) * 3600 * 1000), d: Math.round(s.duration) }); } __tl.open("stats"); })`);
    await sleep(1500);
    await clip('statistik', async () => {
      await sleep(600);
      await scroll(500, 2000);
      await sleep(600);
      await scroll(0, 1500);
      await sleep(500);
    });
  } catch (e) {
    console.log('Fehler:', e && e.stack ? e.stack : e);
    app.exit(1);
    return;
  }
  app.exit(0);
};
