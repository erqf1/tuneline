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
    // Einblendungen sofort beenden (unsichtbare Fenster spielen sie nicht immer ab)
    await js('document.getAnimations().forEach((a) => { try { if (Number.isFinite(a.effect.getComputedTiming().endTime)) a.finish(); } catch {} }); 1');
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
    const gnomeBtns = (fg, bg) => {
      const c = (x, d) => `<circle cx="${x}" cy="12" r="12" fill="${bg}"/><path d="${d}" stroke="${fg}" stroke-width="1.6" fill="none" stroke-linecap="round"/>`;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="24">${c(12, 'M8 15.5h8')}${c(48, 'M44 8.5h8v7h-8z')}${c(84, 'M80.5 8.5l7 7M87.5 8.5l-7 7')}</svg>`;
      return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
    };
    const capCss = `
      .tb-caption { display: flex; align-items: center; justify-content: flex-end; overflow: hidden; }
      :root[data-look="fluent"] .tb-caption::before { content: "\\E921\\E922\\E8BB"; width: 138px; flex: none; text-indent: 18px; letter-spacing: 36px; white-space: nowrap; overflow: hidden; font: 10px/1 "Segoe Fluent Icons"; color: var(--text); }
      :root[data-look="adwaita"] .tb-caption::before { content: ""; width: 96px; height: 24px; margin-right: 12px; flex: none; background: ${gnomeBtns('#ffffff', 'rgba(255,255,255,0.1)')}; }
      :root[data-look="adwaita"][data-theme="light"] .tb-caption::before { background: ${gnomeBtns('#2e3436', 'rgba(0,0,6,0.08)')}; }`;
    await js(`(() => { const st = document.createElement('style'); st.textContent = ${JSON.stringify(capCss)}; document.head.append(st); return 1; })()`);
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
    await js('__tl.N.close()');
    await sleep(400);
    await js('__tl.S.settings.nowLayout = "corner"; __tl.S.settings.nowSide = "next"; __tl.S.settings.visual = "pulse"; __tl.N.open()');
    await sleep(1800);
    await shot('now-corner');
    await js('__tl.N.close(); __tl.S.settings.nowLayout = "center"; __tl.S.settings.visual = "off"; __tl.P.pause()');
    await sleep(400);
    // Discord-Dashboard mit Beispieldaten (kein echter Bot nötig)
    await js(`(() => {
      const songs = __tl.S.songs.filter((s) => s.cover);
      const tr = (s, who) => ({ id: s.path, title: s.title, artist: s.artist, duration: s.duration, cover: 'tune://app/cover/' + s.cover, requester: who });
      const names = ['Mira', 'Jonas', 'Lea', 'Kai'];
      const av = (n, c) => 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="' + c + '"/><text x="32" y="42" font-size="30" text-anchor="middle" fill="white" font-family="sans-serif">' + n[0] + '</text></svg>');
      const cur = songs[3];
      __tl.DC.demo({ status: 'online', error: '', invite: 'https://discord.com', syncing: true,
        user: { id: '1', name: 'Tuneline', avatar: '' },
        log: [{ kind: 'play', text: 'Mira: ' + songs[5].title, at: Date.now() - 60000 }, { kind: 'play', text: 'Jonas: ' + songs[8].album, at: Date.now() - 300000 }, { kind: 'join', text: 'Musik & Chillen', at: Date.now() - 900000 }, { kind: 'ready', text: 'Tuneline', at: Date.now() - 1000000 }],
        guilds: [{ id: 'g', name: 'Freunde', icon: '', voice: [
          { id: 'a', name: 'Musik & Chillen', members: names.map((n, i) => ({ name: n, avatar: av(n, ['#7c3aed', '#0ea5e9', '#f43f5e', '#f59e0b'][i]) })) },
          { id: 'b', name: 'Zocken', members: [] }, { id: 'c', name: 'Lernen', members: [] }],
          session: { channelId: 'a', mode: 'queue', paused: false, volume: 1, loop: 'all', index: 0, elapsed: 74, at: Date.now(), more: 0,
            current: tr(cur, 'Mira'), queue: songs.slice(4, 12).map((s, i) => tr(s, names[i % 4])), history: [] } }] });
      __tl.open('discord');
    })()`);
    await sleep(1500);
    await shot('discord');
    await js('__tl.P.pause()');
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
    await sleep(300);
    await js('(() => { const p = document.querySelector(".path-hint"); if (p) p.textContent = __tl.S.info.platform === "win32" ? "C:\\\\Users\\\\Du\\\\Music\\\\Lumen Kollektiv\\\\Nachtfahrt\\\\02 Rücklichter.mp3" : "~/Music/Lumen Kollektiv/Nachtfahrt/02 Rücklichter.mp3"; return 1; })()');
    await shot('tags');
    await closeDialog();
    // Statistik mit erfundenem Verlauf der letzten Wochen
    await js(`__tl.X.loadHistory(true).then((h) => { const songs = __tl.S.songs; const now = Date.now(); for (let i = 0; i < 260; i++) { const s = songs[(i * 7 + (i % 5)) % Math.min(songs.length, 14 + (i % 9))]; h.push({ p: s.path, t: now - Math.floor((i * 2.6 + (i % 7)) * 3600 * 1000), d: Math.round(s.duration) }); } __tl.open("stats"); })`);
    await sleep(800);
    await shot('stats');
    await js('__tl.S.settings.mode = "light"; __tl.theme(); __tl.open("artists")');
    await shot('light');
    await js('__tl.S.settings.mode = "dark"; __tl.S.settings.look = "adwaita"; __tl.theme(); __tl.open("home")');
    await sleep(600);
    await shot('linux');
    await js('__tl.S.settings.mode = "light"; __tl.theme(); __tl.open("album", ' + JSON.stringify(nacht.key) + ')');
    await sleep(600);
    await shot('linux-light');
  } catch (e) {
    console.log('Fehler:', e && e.stack ? e.stack : e);
    app.exit(1);
    return;
  }
  app.exit(0);
};
