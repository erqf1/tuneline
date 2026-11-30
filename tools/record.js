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
    await js('__tl.S.settings.language = "' + (process.env.TUNELINE_LANG || 'de') + '"; __tl.S.settings.visual = "pulse"; __tl.S.settings.nowLayout = "center"; __tl.S.settings.nowSide = "next"; __tl.actions.rebuild()');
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
  } catch (e) {
    console.log('Fehler:', e && e.stack ? e.stack : e);
    app.exit(1);
    return;
  }
  app.exit(0);
};
