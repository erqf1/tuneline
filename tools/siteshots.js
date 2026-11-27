'use strict';

// Bilder für die Website (unsichtbar, stumm): TUNELINE_DEMO=<ordner> npx electron . --siteshots <ordner>
// Die Demo-Bibliothek kommt aus tools/demo-music.py (erfundene Alben, selbst gemalte Cover).
const fs = require('fs');
const path = require('path');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = async function siteshots(win, dir, { lib, app }) {
  const js = (code) => win.webContents.executeJavaScript(code);
  const until = async (fn, ms = 20000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await fn()) return true;
      await sleep(150);
    }
    return false;
  };
  const shot = async (name) => {
    await js('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
    await sleep(400);
    win.webContents.invalidate();
    await sleep(150);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(dir, `${name}.png`), img.toPNG());
    console.log('Bild', name);
  };
  const closeDialog = () => js('document.querySelector(".overlay") && document.querySelector(".overlay").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))');
  try {
    win.webContents.setAudioMuted(true);
    win.setContentSize(1440, 900);
    await until(() => js('!!window.__tl'));
    await js('__tl.S.settings.language = "' + (process.env.TUNELINE_LANG || 'de') + '"; __tl.actions.rebuild()');
    const demo = process.env.TUNELINE_DEMO;
    lib.addFolder(demo);
    await until(() => lib.songs.length >= 30 && !lib.total, 60000);
    // etwas Verlauf, damit Start und Meistgehört gefüllt sind
    const now = Date.now();
    lib.songs.forEach((s, i) => {
      s.plays = (i * 7) % 23;
      s.lastPlayed = s.plays ? now - i * 3600 * 1000 : 0;
      s.liked = i % 4 === 0;
      s.added = now - i * 86400 * 1000;
    });
    lib.touch();
    await sleep(800);
    const albums = await js('__tl.albums().map((a) => ({ key: a.key, name: a.name }))');
    const nacht = albums.find((a) => a.name === 'Nachtfahrt');
    const tracks = await js(`__tl.sortAlbumTracks(__tl.albums().find((a) => a.key === ${JSON.stringify(nacht.key)}).songs).map((s) => s.path)`);
    await js(`__tl.actions.play(${JSON.stringify(tracks)}, 1); __tl.P.pause()`);
    await until(() => js('__tl.P.duration > 0'));
    await js('__tl.P.seek(64)');
    await js('__tl.open("albums")');
    await sleep(2500);
    await js('__tl.open("home")');
    await sleep(2500);
    await shot('home');
    await js('__tl.open("songs")');
    await shot('songs');
    await js(`__tl.open("album", ${JSON.stringify(nacht.key)})`);
    await shot('album');
    await js('__tl.open("albums")');
    await shot('albums');
    await js(`__tl.open("album", ${JSON.stringify(nacht.key)}); __tl.toggleQueue()`);
    await shot('queue');
    await js('__tl.toggleQueue()');
    // Jetzt läuft mit Visualizer: dafür muss Ton laufen (stumm geschaltet)
    await js('__tl.P.resume()');
    await sleep(1500);
    await js('__tl.N.open()');
    await sleep(1800);
    await shot('now');
    await js('__tl.N.close(); __tl.P.pause()');
    await js('__tl.S.settings.eq = { on: true, preset: "bass", gains: [6,5,4,2,0,0,0,0,0,0] }; void __tl.D.openEq()');
    await shot('eq');
    await closeDialog();
    // neutraler Ordner: auf der Website soll kein echter Benutzerpfad stehen
    await js('__tl.S.settings.dlDir = __tl.S.info.platform === "win32" ? "C:\\\\Users\\\\Du\\\\Music\\\\Tuneline" : "~/Music/Tuneline"; __tl.S.settings.getTab = "search"; __tl.S.settings.getSource = "youtube"; void __tl.actions.openDownload()');
    await sleep(300);
    await js('document.querySelector(".get-search input").value = "Lumen Kollektiv Nachtfahrt"');
    await shot('download');
    await closeDialog();
    await js(`void __tl.D.editTags(${JSON.stringify(tracks[1])})`);
    await shot('tags');
    await closeDialog();
    // Statistik mit erfundenem Verlauf der letzten Wochen
    await js(`__tl.X.loadHistory(true).then((h) => { const songs = __tl.S.songs; const now = Date.now(); for (let i = 0; i < 260; i++) { const s = songs[(i * 7 + (i % 5)) % Math.min(songs.length, 14 + (i % 9))]; h.push({ p: s.path, t: now - Math.floor((i * 2.6 + (i % 7)) * 3600 * 1000), d: Math.round(s.duration) }); } __tl.open("stats"); })`);
    await sleep(800);
    await shot('stats');
    await js('__tl.S.settings.mode = "light"; __tl.theme(); __tl.open("artists")');
    await shot('light');
    await js('__tl.S.settings.mode = "dark"; __tl.S.settings.look = "acryl"; __tl.theme(); __tl.open("home")');
    await shot('acryl');
  } catch (e) {
    console.log('Fehler:', e && e.stack ? e.stack : e);
    app.exit(1);
    return;
  }
  app.exit(0);
};
