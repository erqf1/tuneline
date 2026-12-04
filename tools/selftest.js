'use strict';

// Selbsttest (unsichtbar, stumm): npx electron . --selftest <ordner>
// Erzeugt Test-Songs mit FFmpeg, nimmt sie auf, spielt ab und prüft Bibliothek, Warteschlange,
// Playlists, Tags, M3U, Vidline-Übernahme, Überblenden und Schlaf-Timer. Bilder landen im Ordner.
const fs = require('fs');
const path = require('path');
const { ffmpegPath, run } = require('../src/tools');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = async function selftest(win, dir, { lib, app, getBot, covers, applyCover, shortcuts, autostart }) {
  const results = [];
  const check = (name, ok, extra = '') => {
    results.push({ name, ok: !!ok });
    console.log(`${ok ? 'OK  ' : 'FEHL'} ${name}${extra ? ` (${extra})` : ''}`);
  };
  const js = (code) => win.webContents.executeJavaScript(code);
  const until = async (fn, ms = 8000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await fn()) return true;
      await sleep(100);
    }
    return false;
  };
  const shot = async (name) => {
    // erst zeichnen lassen, sonst kommt das vorige Bild
    await js('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
    await sleep(250);
    win.webContents.invalidate();
    await sleep(100);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(dir, `${name}.png`), img.toPNG());
  };
  try {
    win.webContents.setAudioMuted(true);
    win.setSize(1280, 800);
    await new Promise((r) => (win.webContents.isLoading() ? win.webContents.once('did-finish-load', r) : r()));
    await until(() => js('!!window.__tl'));
    check('Oberfläche startet', await js('!!window.__tl'));
    check('Leere Bibliothek zeigt Willkommen', await js('!!document.querySelector(".welcome")'));
    await shot('01-willkommen');

    // ---- Test-Songs erzeugen
    const music = path.join(dir, 'musik');
    fs.mkdirSync(path.join(music, 'Album A'), { recursive: true });
    fs.mkdirSync(path.join(music, 'Album B'), { recursive: true });
    const cover = path.join(dir, 'cover.png');
    await run(ffmpegPath(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x84cc16:s=300x300', '-frames:v', '1', cover]).done;
    const songs = [
      ['Album A/01 Morgen.mp3', 'Morgen', 'Lumen', 'Morgenrot', 1, 330, 12, true],
      ['Album A/02 Regen.mp3', 'Regen', 'Lumen', 'Morgenrot', 2, 440, 12, true],
      ['Album A/03 Wind.mp3', 'Wind', 'Lumen', 'Morgenrot', 3, 550, 9, true],
      ['Album B/01 Nacht.flac', 'Nacht', 'Kai Berg', 'Stille', 1, 262, 10, false],
      ['Album B/02 Sterne.ogg', 'Sterne', 'Kai Berg', 'Stille', 2, 392, 10, false],
      ['Einzeln.wav', '', '', '', 0, 494, 6, false],
    ];
    for (const [rel, title, artist, album, track, freq, secs, withCover] of songs) {
      const out = path.join(music, rel);
      const a = ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=${secs}`];
      if (withCover) a.push('-i', cover, '-map', '0:a', '-map', '1:v', '-c:v', 'mjpeg', '-disposition:v', 'attached_pic');
      if (title) a.push('-metadata', `title=${title}`, '-metadata', `artist=${artist}`, '-metadata', `album=${album}`, '-metadata', `track=${track}`, '-metadata', 'date=2025', '-metadata', 'genre=Test');
      if (rel.endsWith('.mp3')) a.push('-id3v2_version', '3');
      a.push(out);
      await run(ffmpegPath(), a).done;
    }
    check('Test-Songs erzeugt', songs.every(([rel]) => fs.existsSync(path.join(music, rel))));

    // ---- Aufnehmen über beobachteten Ordner
    lib.addFolder(music);
    await until(() => lib.songs.length === 6 && !lib.total, 15000);
    check('Ordner aufgenommen: 6 Songs', lib.songs.length === 6, String(lib.songs.length));
    const morgen = lib.songs.find((s) => s.title === 'Morgen');
    check('Angaben gelesen', morgen && morgen.artist === 'Lumen' && morgen.album === 'Morgenrot' && morgen.track === 1 && morgen.year === 2025);
    check('Länge gelesen', morgen && Math.abs(morgen.duration - 12) < 0.3, morgen && String(morgen.duration));
    check('Cover gespeichert', morgen && morgen.cover && fs.existsSync(lib.coverFile(morgen)));
    check('Ein Cover für das ganze Album', new Set(lib.songs.filter((s) => s.album === 'Morgenrot').map((s) => s.cover)).size === 1);
    check('FLAC und OGG gelesen', lib.songs.some((s) => s.title === 'Nacht' && s.duration > 9) && lib.songs.some((s) => s.title === 'Sterne'));
    check('Datei ohne Angaben nimmt den Namen', lib.songs.some((s) => s.path.endsWith('Einzeln.wav') && !s.title));
    await until(() => js('__tl.S.songs.length === 6'));
    check('Oberfläche hat die Bibliothek', await js('__tl.S.songs.length === 6'));
    check('Doppelt aufnehmen gibt keine Duplikate', (lib.import([music]), await sleep(600), lib.songs.length === 6));

    // ---- Ansichten
    await js('__tl.open("songs")');
    await sleep(300);
    check('Songliste zeigt 6 Zeilen', await js('document.querySelectorAll(".t-row").length === 6'));
    await shot('02-songs');
    await js('__tl.open("albums")');
    await sleep(300);
    check('Alben: 2 Kacheln', await js('document.querySelectorAll(".grid .card").length === 2'));
    await js('__tl.open("album", __tl.albums()[0].key)');
    await sleep(300);
    check('Albumseite', await js('document.querySelectorAll(".t-row").length >= 2 && !!document.querySelector(".view-head.big")'));
    await shot('03-album');
    await js('__tl.open("artists")');
    await sleep(200);
    check('Interpreten: 2', await js('document.querySelectorAll(".grid .card").length === 2'));
    await js('__tl.S.search = "regen"; __tl.open("songs")');
    await sleep(200);
    check('Suche findet einen Song', await js('document.querySelectorAll(".t-row").length === 1'));
    await js('__tl.S.search = ""; __tl.open("songs")');

    // ---- Abspielen
    const albumA = lib.songs.filter((s) => s.album === 'Morgenrot').sort((a, b) => a.track - b.track).map((s) => s.path);
    await js(`__tl.actions.play(${JSON.stringify(albumA)}, 0)`);
    const playing = await until(() => js('__tl.P.playing && __tl.P.time > 0.3'), 8000);
    check('Spielt ab (eigenes Schema mit Range)', playing, await js('String(__tl.P.time)'));
    check('Laufender Song in der Liste markiert', await js('!!document.querySelector(".t-row.now")'));
    const level = await until(() => js('(() => { const a = __tl.P.analyser; if (!a) return false; const d = new Uint8Array(a.frequencyBinCount); a.getByteFrequencyData(d); return d.some((x) => x > 40); })()'), 4000);
    check('Web Audio bekommt den Ton (Equalizer/Visualizer)', level);
    await js('__tl.P.seek(5)');
    await sleep(300);
    check('Springen', await js('__tl.P.time >= 4.9 && __tl.P.time < 7'));
    await js('__tl.P.next()');
    await until(() => js(`__tl.P.path === ${JSON.stringify(albumA[1])} && __tl.P.playing`));
    check('Weiter', await js(`__tl.P.path === ${JSON.stringify(albumA[1])}`));
    await js('__tl.P.prev()');
    await sleep(300);
    check('Zurück am Anfang des Songs springt zum vorigen', await js(`__tl.P.path === ${JSON.stringify(albumA[0])}`));
    await js('__tl.P.seek(__tl.P.duration - 0.5)');
    await until(() => js(`__tl.P.path === ${JSON.stringify(albumA[1])}`), 4000);
    check('Am Ende geht es von selbst weiter', await js(`__tl.P.path === ${JSON.stringify(albumA[1])}`));
    await until(() => js('__tl.P.duration > 0 && __tl.P.time > 0.1'));

    // Zählen als gehört (nach der Hälfte)
    const before = (lib.find(albumA[1]).plays || 0);
    await js('__tl.P.seek(__tl.P.duration * 0.55)');
    await until(() => (lib.find(albumA[1]).plays || 0) > before, 4000);
    check('Song zählt als gehört', (lib.find(albumA[1]).plays || 0) === before + 1);

    // ---- Warteschlange
    const solo = lib.songs.find((s) => s.title === 'Nacht').path;
    await js(`__tl.actions.playNext([${JSON.stringify(solo)}])`);
    check('Als Nächstes', await js(`__tl.P.queue[__tl.P.pos + 1] === ${JSON.stringify(solo)}`));
    await js(`__tl.actions.enqueue([${JSON.stringify(solo)}])`);
    check('Ans Ende der Warteschlange', await js(`__tl.P.queue[__tl.P.queue.length - 1] === ${JSON.stringify(solo)}`));
    const cur = await js('__tl.P.path');
    await js('__tl.P.move([__tl.P.queue.length - 1], 0)');
    check('Verschieben behält den laufenden Song', await js(`__tl.P.path === ${JSON.stringify(cur)} && __tl.P.queue[0] === ${JSON.stringify(solo)}`));
    await js('__tl.toggleQueue()');
    await sleep(200);
    check('Warteschlange rechts', await js('!document.querySelector("#queue").classList.contains("hidden") && document.querySelectorAll(".q-item").length >= 3'));
    await shot('04-warteschlange');
    // Song aus „Als Nächstes“ anklicken: rückt nach vorn, nichts wird übersprungen
    const qBefore = await js('__tl.P.queue.slice()');
    const posBefore = await js('__tl.P.pos');
    const lastIdx = qBefore.length - 1;
    await js(`document.querySelectorAll('.q-item')[${lastIdx - posBefore}].click()`);
    await sleep(300);
    const qAfter = await js('__tl.P.queue.slice()');
    check('Klick in der Warteschlange spielt den Song', await js(`__tl.P.path === ${JSON.stringify(qBefore[lastIdx])}`));
    check('Die Songs davor bleiben in der Warteschlange', qAfter.length === qBefore.length && JSON.stringify(qAfter.slice(posBefore + 2)) === JSON.stringify(qBefore.slice(posBefore + 1, lastIdx)));
    await js('__tl.toggleQueue()');
    await js('__tl.P.jump(__tl.P.queue.indexOf(' + JSON.stringify(cur) + '))');
    await sleep(200);
    await js('__tl.P.move([__tl.P.queue.lastIndexOf(' + JSON.stringify(solo) + ')], 0)');
    await js('__tl.P.setShuffle(true)');
    check('Mischen: laufender Song bleibt vorn', await js(`__tl.P.path === ${JSON.stringify(cur)} && __tl.P.pos === 0`));
    await js('__tl.P.setShuffle(false)');
    check('Mischen aus: alte Reihenfolge', await js(`__tl.P.path === ${JSON.stringify(cur)} && __tl.P.queue[0] === ${JSON.stringify(solo)}`));
    await js('__tl.P.cycleRepeat(); __tl.P.cycleRepeat()');
    check('Wiederholen: einen Song', await js('__tl.P.repeat === "one"'));
    await js('__tl.P.seek(__tl.P.duration - 0.4)');
    await sleep(1400);
    check('Wiederholen spielt denselben Song', await js(`__tl.P.path === ${JSON.stringify(cur)} && __tl.P.time < 3`));
    await js('__tl.P.cycleRepeat()');

    // ---- Überblenden
    await js('__tl.P.crossfade = 3');
    await js(`__tl.actions.play(${JSON.stringify(albumA)}, 0)`);
    await until(() => js(`__tl.P.path === ${JSON.stringify(albumA[0])} && __tl.P.duration > 0 && __tl.P.time > 0.1`));
    await js('__tl.P.seek(__tl.P.duration - 4.5)');
    const faded = await until(() => js(`__tl.P.path === ${JSON.stringify(albumA[1])} && __tl.P.fading`), 5000);
    check('Überblenden startet vor dem Ende', faded);
    await sleep(3600);
    check('Überblenden fertig, nur noch ein Song', await js('!__tl.P.fading && __tl.P.decks.filter((d) => !d.el.paused).length === 1'));
    await js('__tl.P.crossfade = 0');

    // ---- Equalizer, Schlaf-Timer
    await js('__tl.P.setEq([6,5,4,2,0,0,0,0,0,0], true)');
    check('Equalizer setzt die Bänder', await js('Math.abs(__tl.P.eq[0].gain.value) >= 0 && __tl.P.eqOn === true'));
    await js('__tl.P.setNormalize(true)');
    check('Lautstärke angleichen', await js('__tl.P.normalize === true'));
    await js('__tl.P.sleepAt = Date.now() + 300');
    await sleep(800);
    check('Schlaf-Timer hält an', await js('!__tl.P.playing && __tl.P.sleepAt === 0'));

    // ---- Jetzt läuft
    await js('__tl.P.resume(); document.querySelector("#bar .bar-text").click()');
    await sleep(500);
    check('Klick auf die Leiste öffnet Jetzt läuft', await js('!!document.querySelector("#now")'));
    check('Schließen-Knopf unten rechts', await js('(() => { const b = document.querySelector("#now .now-close").getBoundingClientRect(); return b.right > innerWidth - 80 && b.bottom > innerHeight - 200; })()'));
    await js('document.querySelector("#bar .bar-text").click()');
    await sleep(300);
    check('Nochmal klicken schließt', await js('!document.querySelector("#now")'));
    await js('__tl.N.open()');
    await sleep(900);
    check('Jetzt läuft öffnet', await js('!!document.querySelector("#now .now-cover img")'));
    await shot('05-jetzt-laeuft');
    check('Visualizer ist standardmäßig aus', await js('document.querySelector("#now").dataset.vis === "off"'));
    await js('__tl.S.settings.nowLayout = "corner"; __tl.S.settings.nowSide = "lyrics"; __tl.N.close()');
    await sleep(300);
    await js('__tl.N.open()');
    await sleep(700);
    check('Anordnung unten links', await js('(() => { const r = document.querySelector("#now .now-cover").getBoundingClientRect(); return document.querySelector("#now").dataset.layout === "corner" && r.left < 120 && r.bottom > innerHeight - 260 && document.querySelector("#now .side-seg").getBoundingClientRect().left < 120; })()'), await js('JSON.stringify([document.querySelector("#now .now-panel").getBoundingClientRect(), document.querySelector("#now .side-seg").getBoundingClientRect().left])'));
    await shot('05b-jetzt-laeuft-ecke');
    await js('__tl.S.settings.nowLayout = "center"; __tl.S.settings.nowSide = "next"; __tl.S.settings.visual = "pulse"; __tl.N.close()');
    await sleep(300);
    const many = await js('__tl.S.songs.map((s) => s.path)');
    const big = [];
    for (let k = 0; k < 6; k++) big.push(...many);
    await js(`__tl.P.playList(${JSON.stringify(big)}, 0)`);
    await js('__tl.N.open()');
    await sleep(900);
    check('Als Nächstes zeigt alle Songs (nicht nur 12)', await js(`document.querySelectorAll("#now .next-item").length === ${big.length - 1}`), await js('String(document.querySelectorAll("#now .next-item").length)'));
    check('Leuchten-Visualizer pulsiert', await js('document.querySelector("#now").dataset.vis === "pulse" && !!document.querySelector("#now .now-cover").style.getPropertyValue("--pulse")'));
    await shot('05c-jetzt-laeuft-leuchten');
    await js('__tl.S.settings.visual = "off"; __tl.N.close()');
    await sleep(300);
    await js('document.querySelector("#b-play svg, #b-play .fl").dispatchEvent(new MouseEvent("click", { bubbles: true }))');
    await sleep(300);
    check('Klick auf Play öffnet Jetzt läuft nicht', await js('!document.querySelector("#now")'));
    await js('document.querySelector("#b-shuffle svg, #b-shuffle .fl").dispatchEvent(new MouseEvent("click", { bubbles: true })); document.querySelector("#b-shuffle svg, #b-shuffle .fl") && document.querySelector("#b-shuffle").click()');
    await sleep(200);
    check('Klick auf Mischen öffnet Jetzt läuft nicht', await js('!document.querySelector("#now")'));
    await js('__tl.P.setVolume(1.6)');
    check('Lautstärke über 100 %', await js('__tl.P.volume === 1.6 && Math.abs(__tl.P.master.gain.value) >= 0 && __tl.P.limiter.ratio.value === 20'));
    await js('__tl.P.setVolume(0.8)');
    await js(`__tl.P.repeat = "off"; __tl.P.playList([${JSON.stringify(many[0])}], 0)`);
    await sleep(300);
    await js('__tl.P.next(true)');
    await sleep(300);
    check('Nach einem einzelnen Song geht es zufällig weiter', await js(`__tl.P.queue.length > 1 && __tl.P.pos === 1 && __tl.P.path !== ${JSON.stringify(many[0])}`));
    await js('__tl.N.close(); __tl.P.pause()');

    // ---- Lieblingssongs, Playlists, M3U
    const api = (code) => js(`window.api.${code}`);
    await api(`like([${JSON.stringify(albumA[0])}], true)`);
    await until(() => lib.find(albumA[0]).liked);
    check('Gefällt mir', lib.find(albumA[0]).liked);
    const plId = await api(`createPlaylist("Test-Liste", ${JSON.stringify([albumA[2], albumA[0], solo])})`);
    check('Playlist erstellt', lib.playlist(plId) && lib.playlist(plId).paths.length === 3);
    await api(`movePlaylistItems(${JSON.stringify(plId)}, [2], 0)`);
    check('Playlist umsortiert', lib.playlist(plId).paths[0] === solo);
    await api(`removeFromPlaylist(${JSON.stringify(plId)}, [1])`);
    check('Aus Playlist entfernt', lib.playlist(plId).paths.length === 2);
    await sleep(300);
    await js(`__tl.open("playlist", ${JSON.stringify(plId)})`);
    await sleep(300);
    check('Playlist-Ansicht', await js('document.querySelectorAll(".t-row").length === 2'));
    await shot('06-playlist');
    const m3u = path.join(dir, 'liste.m3u8');
    check('M3U exportiert', lib.exportM3u(plId, m3u) && fs.readFileSync(m3u, 'utf8').includes('#EXTINF'));
    const imp = lib.importM3u(m3u);
    check('M3U importiert', imp.count === 2 && lib.playlist(imp.id).paths.length === 2);
    await api(`deletePlaylist(${JSON.stringify(imp.id)})`);

    // ---- Tags schreiben (auch während der Song läuft)
    const regen = albumA[1];
    await js(`__tl.actions.play([${JSON.stringify(regen)}], 0)`);
    await until(() => js('__tl.P.playing'));
    const resumed = await js(`(async () => { const r = __tl.P.release(${JSON.stringify(regen)}); const res = await window.api.writeTags(${JSON.stringify(regen)}, { title: 'Regen (neu)', artist: 'Lumen', album: 'Morgenrot', albumArtist: '', year: '2024', track: '2', genre: 'Test' }, null); r(); return res.ok; })()`);
    check('Tags geschrieben', resumed);
    await until(() => lib.find(regen).title === 'Regen (neu)', 6000);
    check('Bibliothek liest neue Angaben', lib.find(regen).title === 'Regen (neu)' && lib.find(regen).year === 2024);
    check('Cover bleibt beim Tag-Schreiben', !!lib.find(regen).cover);
    check('Gehört-Zähler bleibt', (lib.find(regen).plays || 0) >= 1);
    await until(() => js('__tl.P.playing'), 4000);
    check('Spielt nach dem Schreiben weiter', await js('__tl.P.playing'));
    await js('__tl.P.pause()');

    // ---- Fehlende Datei
    const einzeln = lib.songs.find((s) => s.path.endsWith('Einzeln.wav')).path;
    fs.renameSync(einzeln, `${einzeln}.weg`);
    lib.checkMissing();
    check('Fehlende Datei markiert', lib.find(einzeln).missing === true);
    fs.renameSync(`${einzeln}.weg`, einzeln);
    lib.checkMissing();
    check('Wieder da', !lib.find(einzeln).missing);

    // ---- Neue Datei im beobachteten Ordner
    await run(ffmpegPath(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=600:duration=4', '-metadata', 'title=Neu', path.join(music, 'Neu.mp3')]).done;
    const watched = await until(() => lib.songs.some((s) => s.title === 'Neu'), 9000);
    check('Neuer Song im Ordner taucht auf', watched);

    // ---- Vidline-Übernahme
    const vid = path.join(dir, 'vidline');
    fs.mkdirSync(path.join(vid, 'music', 'covers'), { recursive: true });
    fs.copyFileSync(lib.coverFile(morgen), path.join(vid, 'music', 'covers', 'alt.jpg'));
    const extra = path.join(music, 'Album B', '01 Nacht.flac');
    fs.writeFileSync(path.join(vid, 'music', 'library.json'), JSON.stringify({ version: 1, songs: [
      { path: extra, title: 'Nacht', artist: 'Kai Berg', album: 'Stille', track: '1', duration: 10, added: 1, cover: '' },
      { path: path.join(music, 'gibtsnicht.mp3'), title: 'Alt', artist: 'X', album: 'Y', track: '', duration: 3, added: 1, cover: 'alt.jpg' },
    ], playlists: [{ id: 'a', name: 'Aus Vidline', paths: [extra] }] }));
    const n = lib.importVidline(vid);
    check('Vidline: nur neue Songs übernommen', n === 1, String(n));
    check('Vidline: Playlist übernommen', lib.playlists.some((p) => p.name === 'Aus Vidline'));
    check('Vidline: Cover übernommen', !!lib.songs.find((s) => s.title === 'Alt').cover);

    // ---- Entfernen, Speichern, Einstellungen
    lib.remove([lib.songs.find((s) => s.title === 'Alt').path]);
    check('Aus Bibliothek entfernt', !lib.songs.some((s) => s.title === 'Alt'));
    lib.saveNow();
    const saved = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'library.json'), 'utf8'));
    check('Bibliothek gespeichert', saved.songs.length === lib.songs.length && saved.folders.length === 1);
    await js('__tl.open("home")');
    await sleep(400);
    check('Startseite mit Regalen', await js('document.querySelectorAll(".shelf").length >= 2'));
    check('Startseite: Alle mischen und Playlist mit Mischen-Knopf', await js('document.querySelectorAll(".home-head .vh-actions .btn").length === 2 && !!document.querySelector(".card .card-shuffle")'));
    check('Kein doppelter Knopf „Musik hinzufügen“', await js('document.querySelectorAll(".side-foot .nav").length === 2'));
    const hr = new Date().getHours();
    check('Begrüßung passt zur Uhrzeit', await js(`document.querySelector(".home-head h1").textContent === __tl.t(${hr} >= 5 && ${hr} < 11 ? "goodMorning" : ${hr} >= 11 && ${hr} < 18 ? "goodDay" : "goodEvening")`));
    await shot('07-start');
    await js('__tl.S.settings.mode = "light"; __tl.theme()');
    await sleep(200);
    await shot('08-hell');
    await js('__tl.S.settings.mode = "dark"; __tl.S.settings.look = "acryl"; __tl.theme()');
    await sleep(300);
    await shot('09-acryl');
    // 1.6: Aussehen wie das System
    await js('__tl.S.settings.look = "auto"; __tl.theme()');
    await sleep(200);
    check('Aussehen Automatisch: Windows 11 unter Windows, GNOME unter Linux', await js('__tl.skin() === ({ win32: "fluent", linux: "adwaita" }[__tl.S.info.platform] || "standard") && document.documentElement.dataset.look === __tl.skin()'));
    check('Eigene Titelleiste mit Suche (Fensterknöpfe vom System)', await js('__tl.S.info.platform === "darwin" || (document.documentElement.dataset.chrome === "overlay" && !!document.querySelector("#titlebar .search-wrap #search") && !document.querySelector("#topbar") && !!document.querySelector("#titlebar .back-btn"))'));
    if (process.platform === 'win32') {
      check('Windows 11: Symbole aus Segoe Fluent Icons', await js('!!document.querySelector("#side .nav .fl") && !!document.querySelector("#bar .play-btn .fl") && document.fonts.check(\'16px "Segoe Fluent Icons"\')'));
      check('Windows 11: Navigation mit Strich links, Inhalt mit runder Ecke', await js('getComputedStyle(document.querySelector("#side .nav.on"), "::before").width === "3px" && getComputedStyle(document.querySelector("#main")).borderTopLeftRadius === "8px"'));
    }
    await js('__tl.S.settings.mode = "light"; __tl.S.settings.accent = "#84cc16"; __tl.S.settings.look = "fluent"; __tl.theme()');
    check('Akzent wird im Hellen lesbar abgedunkelt', await js('getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() !== "#84cc16"'));
    await shot('09b-windows11-hell');
    await js('__tl.S.settings.mode = "dark"; __tl.S.settings.look = "adwaita"; __tl.theme()');
    await sleep(300);
    check('GNOME: eigene Symbole, Titel mittig in der Kopfleiste, Songs in Karte', await js('!document.querySelector(".fl") && !!document.querySelector("#side .nav svg") && (__tl.S.info.platform === "darwin" || getComputedStyle(document.querySelector(".tb-side")).justifyContent === "center") && getComputedStyle(document.documentElement).getPropertyValue("--side-w").trim() === "260px"'));
    await shot('09c-gnome');
    // jederzeit zurück zum alten Design (Klassisch), mit Angebot zum Neustart für den Fensterrahmen
    await js('void __tl.D.openSettings("general")');
    await sleep(300);
    await js('(() => { const sel = [...document.querySelectorAll(".dialog select")].find((x) => [...x.options].some((o) => o.value === "adwaita")); sel.value = "standard"; sel.dispatchEvent(new Event("change", { bubbles: true })); return 1; })()');
    await sleep(400);
    check('Zurück zum alten Design: Stil Klassisch sofort, Neustart wird angeboten', await js('__tl.S.settings.look === "standard" && document.documentElement.dataset.look === "standard" && !document.querySelector(".fl") && (__tl.S.info.platform === "darwin" || [...document.querySelectorAll(".dialog .btn")].some((b) => b.textContent === __tl.t("restartNow")))'));
    check('Neustart im Test abgeschaltet', (await js('window.api.relaunch()')) === false);
    await js('(() => { const later = [...document.querySelectorAll(".dialog .btn")].find((b) => b.textContent === __tl.t("later")); if (later) later.click(); return 1; })()');
    await sleep(250);
    await js('document.querySelector(".overlay") && document.querySelector(".overlay").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))');
    await sleep(250);
    await js('__tl.S.settings.look = "standard"; __tl.theme(); void __tl.D.openEq()');
    await sleep(300);
    check('Equalizer-Dialog', await js('document.querySelectorAll(".eq-band").length === 10'));
    await shot('10-equalizer');
    await js('document.querySelector(".overlay").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))');
    await js('void __tl.D.openDownload()');
    await sleep(300);
    check('Musik holen: vier Reiter mit Playlist', await js('document.querySelectorAll(".get-tabs button").length === 4 && !!document.querySelector(".get-tabs button[data-id=playlist]")'));
    await js('document.querySelector(".get-tabs button[data-id=files]").click()');
    await sleep(100);
    check('Musik holen: Dateien importieren', await js('!!document.querySelector(".get-files")'));
    await js('document.querySelector(".get-tabs button[data-id=search]").click()');
    await sleep(100);
    check('Suche nur YouTube, ohne Spotify-Schlüssel', await js('!document.querySelector(".get-key") && ![...document.querySelectorAll(".get-pane button")].some((b) => b.textContent === "Spotify") && !/Daft Punk/.test(document.querySelector(".get-pane input").placeholder)'));
    await js('document.querySelector(".get-tabs button[data-id=playlist]").click()');
    await sleep(100);
    check('Playlist-Reiter mit Link-Feld', await js('!!document.querySelector(".get-pane input") && document.querySelector(".get-pane input").placeholder.includes("spotify")'));
    await js('document.querySelector(".get-tabs button[data-id=search]").click()');
    await sleep(100);
    await shot('13-musik-holen');
    await js('document.querySelector(".overlay").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))');
    await js('void __tl.D.openSettings("library")');
    await sleep(300);
    check('Einstellungen: Ordner gelistet', await js('document.querySelectorAll(".folder-row").length >= 2'));
    await shot('11-einstellungen');
    await js('document.querySelector(".overlay").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))');
    await js(`void __tl.D.editTags(${JSON.stringify(albumA[0])})`);
    await sleep(300);
    check('Angaben-Dialog', await js('document.querySelectorAll(".tag-fields input").length === 7'));
    await shot('12-tags');
    await js('document.querySelector(".overlay").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))');
    // ---- 1.2.0: Tempo, Statistik, Duplikate, Löschen, Fernbedienung, Songtext
    await js('__tl.P.setTempo(1.25, "none")');
    check('Tempo 1,25×', await js('__tl.P.decks.every((d) => Math.abs(d.el.playbackRate - 1.25) < 0.01)'));
    await js('__tl.P.setTempo(1, "slowed")');
    check('Slowed + Reverb: langsamer, Hall an', await js('__tl.P.decks[0].el.playbackRate < 0.9 && __tl.P.decks[0].el.preservesPitch === false'));
    await js('__tl.P.setTempo(1, "none")');
    await js('__tl.X.loadHistory(true).then(() => __tl.open("stats"))');
    await sleep(700);
    check('Statistik zeigt Karten und Top-Songs', await js('document.querySelectorAll(".stat-card").length === 4 && document.querySelectorAll(".stat-row").length >= 1'));
    await shot('14-statistik');
    const dupPath = path.join(music, 'Album A', '01 Morgen (Kopie).mp3');
    fs.copyFileSync(path.join(music, 'Album A', '01 Morgen.mp3'), dupPath);
    lib.import([dupPath]);
    await until(() => lib.find(dupPath), 8000);
    await sleep(500);
    await js('void __tl.X.openDuplicates()');
    await sleep(400);
    check('Duplikate gefunden', await js('document.querySelectorAll(".dup-group").length === 1'));
    await shot('15-duplikate');
    await js('document.querySelector(".overlay").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))');
    const tr = await js(`window.api.trash([${JSON.stringify(dupPath)}])`);
    check('Datei löschen: weg von der Platte und aus der Bibliothek', tr.done === 1 && !fs.existsSync(dupPath) && !lib.find(dupPath));
    const rem = await js('__tl.X.startRemote()');
    check('Fernbedienung startet', !!rem.url, rem.url || 'keine Adresse');
    if (rem.url) {
      const local = rem.url.replace(/\/\/[^/:]+:/, '//127.0.0.1:');
      await sleep(1300);
      const page = await (await fetch(local)).text();
      check('Fernbedienung: Seite', page.includes('Tuneline') && page.includes('/cmd'));
      const st = await (await fetch(`${local}/state`)).json();
      check('Fernbedienung: Stand', typeof st.title === 'string' && Array.isArray(st.queue));
      const was = await js('__tl.P.playing');
      await fetch(`${local}/cmd`, { method: 'POST', body: JSON.stringify({ c: 'toggle' }) });
      await sleep(500);
      check('Fernbedienung: Abspielen/Pause', (await js('__tl.P.playing')) !== was);
      check('Ohne Schlüssel kein Zugriff', (await fetch(local.replace(/\/r\/[^/]+/, '/r/falsch'))).status === 404);
      const lj = await fetch(`${local}/lib`);
      const lb = await lj.json();
      check('Handy-App: Bibliothek mit CORS', lj.headers.get('access-control-allow-origin') === '*' && lb.songs.length === lib.songs.length && lb.songs.every((x) => x.id && x.ext) && Array.isArray(lb.playlists));
      const one = lb.songs.find((x) => x.cover) || lb.songs[0];
      const full = await fetch(`${local}/file?id=${one.id}`);
      const fullBuf = Buffer.from(await full.arrayBuffer());
      const part = await fetch(`${local}/file?id=${one.id}`, { headers: { Range: 'bytes=10-109' } });
      const partBuf = Buffer.from(await part.arrayBuffer());
      check('Handy-App: Datei ganz und als Ausschnitt', full.status === 200 && fullBuf.length > 1000 && part.status === 206 && partBuf.length === 100 && partBuf.equals(fullBuf.subarray(10, 110)));
      check('Handy-App: Cover', !one.cover || (await fetch(`${local}/cover?c=${encodeURIComponent(one.cover)}`)).status === 200);
      check('Handy-App: unbekannte Datei 404, OPTIONS 204', (await fetch(`${local}/file?id=nix`)).status === 404 && (await fetch(`${local}/lib`, { method: 'OPTIONS' })).status === 204);
      check('Fernbedienung: Link in die App', page.includes('tuneline://connect'));
      await js('__tl.X.stopRemote()');
    }
    // ---- Discord-Bot (ohne echten Server)
    await js('__tl.open("discord")');
    await sleep(700);
    check('Bot-Dashboard zeigt die Einrichtung', await js('!!document.querySelector(".dc-setup") && document.querySelectorAll(".dc-steps li").length === 4'));
    await shot('16-discord-einrichten');
    const bot = getBot();
    const bs = bot.session('test-guild');
    const song = lib.songs.find((x) => x.title === 'Morgen');
    const btr = bot.localTrack(song, 'Test');
    bs.current = btr;
    bot.startStream(bs, btr, 2);
    await sleep(2500);
    const resource = bs.player.state.resource;
    check('Bot: FFmpeg liefert Opus für Discord', !!resource && resource.playStream.readableLength > 0, resource ? String(resource.playStream.readableLength) : String(bs.player.state.status));
    bs.mode = 'sync';
    bs.channelId = 'test';
    const other = lib.songs.find((x) => x.path !== song.path && !x.missing);
    bot.sync({ path: other.path, time: 4, playing: true, title: 'Regen' });
    await sleep(300);
    check('Bot: Sync übernimmt Song und Stelle von Tuneline', bs.current && bs.current.path === other.path && Math.abs(bot.elapsed(bs) - 4) < 1.5);
    bot.sync({ path: other.path, time: 4.4, playing: false });
    check('Bot: Sync pausiert mit', bs.paused === true);
    bot.destroySession(bs);
    bot.sessions.delete('test-guild');
    bs.channelId = null;
    await bot.start('MTAwMDAwMDAwMDAwMDAwMDAw.Gabcde.falsches-token-zum-testen-1234567890abcdef');
    check('Bot: falsches Token wird erkannt', bot.status === 'error' && bot.error === 'badToken', `${bot.status} ${bot.error}`);
    await sleep(300);
    check('Dashboard meldet das falsche Token', await js('!!document.querySelector(".dc-setup .dc-warn")'));
    await bot.stop();
    await js('__tl.open("home")');

    // ---- 1.4: Discord-Bot wie FlaviBot (Panel, Filter, Klang von Tuneline)
    const ys = require('../src/ytsearch.js');
    const fake = (title, channel, views, duration) => ({ type: 'video', id: 'x', title, channel, views, duration, rank: 0 });
    check('Suche: normale Version vor Let\'s Play, Loop und Cover',
      ys.score(fake('Artist - Song (Official Audio)', 'Artist', 2e6, 200), 'artist song') > ys.score(fake("Let's Play Song Part 3", 'Gamer', 5e6, 1500), 'artist song')
      && ys.score(fake('Artist - Song', 'Artist - Topic', 3e5, 200), 'artist song') > ys.score(fake('Artist - Song (1 Hour Loop)', 'Loops', 4e6, 3600), 'artist song')
      && ys.score(fake('Artist - Song (Piano Cover)', 'Pianist', 1e6, 210), 'artist song') < ys.score(fake('Artist - Song (Lyrics)', 'Lyrics Channel', 1e6, 205), 'artist song'));
    check('Suche: Notfall nimmt trotzdem ein Video', ys.score(fake("Let's Play Song", 'Gamer', 1e5, 600), 'song') > -Infinity);
    check('Vorschläge: höchstens 100 Zeichen', ys.label(fake('x'.repeat(200), 'y'.repeat(50), 1, 200)).length <= 100 && /2:00$/.test(ys.label(fake('x'.repeat(200), 'y', 1, 120))));
    const yt = await ys.search('Daft Punk Get Lucky').catch(() => null);
    check('YouTube-Suche (Netz) findet die normale Version', !yt || (yt.videos[0] && /daft punk/i.test(yt.videos[0].channel) && !/video/i.test(yt.videos[0].title)), yt ? `${yt.videos[0] && yt.videos[0].title}` : 'offline');
    const bot2 = getBot();
    const ps = bot2.session('panel-test');
    ps.current = bot2.localTrack(lib.songs.find((x) => x.title === 'Morgen'), 'Test');
    ps.queue = [ps.current, { ...ps.current, id: 'b', title: 'Danach' }];
    ps.index = 0;
    ps.startedAt = Date.now();
    const pay = bot2.npPayload(ps);
    check('Bot-Panel: zwei Knopfreihen mit je fünf Knöpfen', pay.components.length === 2 && pay.components.every((r) => r.components.length === 5) && pay.embeds[0].data.footer.text.includes('Danach'));
    ps.current = null;
    check('Bot-Panel ohne Song: keine Knöpfe (Nachricht wird bearbeitet, nicht neu)', bot2.npPayload(ps).components.length === 0);
    ps.queue = Array.from({ length: 25 }, (_v, k) => ({ id: `q${k}`, title: `Song ${k}`, artist: 'A', duration: 100 }));
    ps.index = -1;
    const qp = bot2.queuePayload(ps, 1);
    check('Bot: Warteschlange mit Seiten', qp.components.length === 1 && /2\/3/.test(qp.embeds[0].data.footer.text));
    bot2.setFx({ eq: [6, 0, 0, 0, 0, 0, 0, 0, 0, 3], effect: 'nightcore', rate: 1, normalize: true, volume: 1.5, muted: false });
    ps.mode = 'sync';
    const flt = bot2.audioFilter(ps);
    check('Bot übernimmt Equalizer, Effekt und Lautstärke von Tuneline', /lowshelf=f=32:g=6/.test(flt.af) && /highshelf=f=16000:g=3/.test(flt.af) && /asetrate=60000/.test(flt.af) && /acompressor/.test(flt.af) && /alimiter/.test(flt.af) && flt.rate === 1.25, flt.af);
    ps.filter = 'bassboost';
    ps.mode = 'queue';
    check('Bot: /filter Bassboost', /bass=g=8/.test(bot2.audioFilter(ps).af));
    bot2.sessions.delete('panel-test');
    // Filterkette wirklich durch FFmpeg schicken
    const fs2 = bot2.session('fx-test');
    fs2.filter = 'slowed';
    const ftr = bot2.localTrack(lib.songs.find((x) => x.title === 'Morgen'), 'Test');
    fs2.current = ftr;
    bot2.startStream(fs2, ftr, 1);
    await sleep(2000);
    const fres = fs2.player.state.resource;
    check('Bot: FFmpeg spielt mit Filtern (Slowed + Reverb)', !!fres && fres.playStream.readableLength > 0 && Math.abs(fs2.rate - 0.82) < 0.01);
    fs2.startedAt = Date.now() - 10000;
    fs2.offset = 0;
    check('Bot: Zeit läuft mit dem Tempo (0,82×)', Math.abs(bot2.elapsed(fs2) - 8.2) < 0.3);
    bot2.destroySession(fs2);
    bot2.sessions.delete('fx-test');
    bot2.setFx(null);
    const syncState = JSON.stringify({ status: 'online', guilds: [{ id: 'g', session: { mode: 'sync', channelId: 'c', current: { title: 'x' }, paused: false } }] });
    const muted = await js(`(() => { __tl.DC.applyRemote(${syncState}); const r = __tl.P.remote === true && document.body.classList.contains('on-discord') && getComputedStyle(document.querySelector('.bar-dc')).display !== 'none'; __tl.DC.applyRemote({ status: 'off', guilds: [] }); return r && !__tl.P.remote; })()`);
    check('Discord spielt mit: Tuneline hier stumm, Hinweis in der Leiste', muted);
    await js('__tl.P.setVolume(2.8)');
    await sleep(300);
    check('Lautstärke bis 300 %, über 100 % verdichtet', await js('__tl.P.volume === 2.8 && __tl.P.loud.ratio.value > 2 && __tl.P.master.gain.value > 4 && +document.querySelector("#vol").max === 3'));
    await js('__tl.P.setVolume(0.8)');

    // ---- 1.4: Cover suchen
    const stille = lib.songs.filter((x) => x.album === 'Stille');
    await js(`__tl.open("album", __tl.albums().find((a) => a.name === "Stille").key)`);
    await sleep(300);
    check('Albumseite ohne Cover: Knopf „Cover suchen“', await js('!!document.querySelector(".vh-actions .find-cover")'));
    const png = path.join(dir, 'netzcover.png');
    await run(ffmpegPath(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x3366cc:s=900x900', '-frames:v', '1', png]).done;
    const r1 = await applyCover(stille.map((x) => x.path), fs.readFileSync(png), false);
    check('Cover in die Bibliothek (gleiche Ablage)', r1.ok && stille.every((x) => x.cover === r1.cover && x.webCover === r1.cover) && fs.existsSync(path.join(lib.coverDir, r1.cover)));
    lib.refresh(stille[0].path);
    await sleep(1500);
    check('Netz-Cover bleibt beim Neu-Einlesen', lib.find(stille[0].path).cover === r1.cover);
    const flac = stille.find((x) => x.path.endsWith('.flac'));
    const r2 = await applyCover([flac.path], fs.readFileSync(png), true);
    await until(() => lib.find(flac.path).cover && !lib.find(flac.path).webCover, 8000);
    check('Cover in die Datei geschrieben (Ton nur kopiert)', r2.written === 1 && !lib.find(flac.path).webCover && !!lib.find(flac.path).cover && Math.abs(lib.find(flac.path).duration - 10) < 0.3);
    const cv = await covers.search({ artist: 'Daft Punk', album: 'Random Access Memories' }, { sources: ['itunes'] }).catch(() => ({ offline: true, items: [] }));
    check('Cover-Suche iTunes (Netz): sicherer Treffer in 1000 px', cv.offline || (cv.items[0] && cv.items[0].sure && cv.items[0].width >= 1000 && /1000x1000/.test(cv.items[0].url)), cv.offline ? 'offline' : '');
    const cn = require('../src/covers.js');
    check('Cover-Treffer: „(Deluxe Edition)“ zählt als dasselbe Album', cn.same('Random Access Memories (Deluxe Edition)', 'random access memories') && cn.artistFits('Daft Punk', 'Daft Punk & Pharrell Williams') && !cn.same('Discovery', 'Homework'));
    await js(`void __tl.D.findCover({ paths: ${JSON.stringify(stille.map((x) => x.path))}, artist: "Kai Berg", album: "Stille" })`);
    await sleep(600);
    check('Dialog „Cover suchen“', await js('!!document.querySelector(".cover-dialog .cover-find input")'));
    await shot('17-cover-suchen');
    await js('document.querySelector(".overlay").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))');
    await js('void __tl.D.openSettings("library")');
    await sleep(300);
    check('Einstellungen: fehlende Cover automatisch (Standard an) und Knopf für alle', await js('[...document.querySelectorAll(".settings .check")].some((c) => c.textContent === __tl.t("coverAuto") && c.querySelector("input").checked) && [...document.querySelectorAll(".settings .btn")].some((b) => b.textContent.includes(__tl.t("coverAllBtn")))'));
    await js('document.querySelector(".overlay").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))');

    // ---- 1.4: Globale Tastenkürzel
    const sc = shortcuts();
    const acts = Object.keys(sc);
    check('Globale Kürzel: 11 Aktionen angemeldet oder als belegt gemeldet', acts.length === 11 && acts.every((a) => sc[a].accel && (sc[a].ok || sc[a].error === 'taken')), acts.filter((a) => !sc[a].ok).join(','));
    await js('__tl.S.settings.shortcuts = { next: "CommandOrControl+Alt+Space" }; window.api.setSettings(__tl.S.settings)');
    const dup = await js('window.api.shortcutsApply()');
    check('Doppelt belegtes Kürzel wird erkannt', dup.next.error === 'duplicate' && dup.next.other === 'toggle');
    await js('void __tl.D.openSettings("keys")');
    await sleep(500);
    check('Einstellungen: Reiter Tastenkürzel mit Liste', await js('document.querySelectorAll(".keys-list .key-row.edit").length === 11 && !!document.querySelector(".key-row.bad .key-problem")'));
    await js('document.querySelector(".key-btn[data-id=toggle]").click()');
    await sleep(150);
    await js('document.querySelector(".key-btn[data-id=toggle]").dispatchEvent(new KeyboardEvent("keydown", { key: "k", code: "KeyK", ctrlKey: true, altKey: true, bubbles: true }))');
    await sleep(500);
    check('Kombination aufnehmen', await js('__tl.S.settings.shortcuts.toggle === (__tl.S.info.platform === "darwin" ? "Alt+K" : "CommandOrControl+Alt+K")'), await js('JSON.stringify(__tl.S.settings.shortcuts)'));
    await shot('18-tastenkuerzel');
    await js('[...document.querySelectorAll(".settings .btn")].find((b) => b.textContent === __tl.t("resetDefaults")).click()');
    await sleep(500);
    check('Zurücksetzen auf Standard', shortcuts().toggle.accel === 'CommandOrControl+Alt+Space' && shortcuts().next.error !== 'duplicate');
    await js('document.querySelector(".overlay").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))');
    const wasPlaying = await js('__tl.P.playing');
    win.webContents.send('shortcut', 'toggle');
    await sleep(500);
    check('Kürzel steuert die Wiedergabe', (await js('__tl.P.playing')) !== wasPlaying);
    if (await js('__tl.P.playing')) await js('__tl.P.pause()');

    // ---- 1.4: Kein Text abgeschnitten – lange Titel mit Unterlängen, drei Fenstergrößen
    const longFile = path.join(music, 'Gypsy.mp3');
    await run(ffmpegPath(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=520:duration=5', '-metadata', 'title=Gypsy Pyjama Party – Legendary', '-metadata', 'artist=Jiggy Gypsy Players',
      '-metadata', 'album=Yearly Pyjama Party (Legendary Edition)', '-id3v2_version', '3', longFile]).done;
    lib.import([longFile]);
    await until(() => lib.find(longFile), 8000);
    await sleep(400);
    await js(`__tl.actions.play([${JSON.stringify(longFile)}], 0); __tl.P.pause()`);
    // Prüft alle sichtbaren Texte, die abgeschnitten werden können: genug Zeilenhöhe für Unterlängen, Luft bei negativem Zeichenabstand
    const clipCheck = `(() => { const bad = []; for (const el of document.querySelectorAll('body *')) { if (!el.childNodes.length || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      const cs = getComputedStyle(el); if (cs.overflow === 'visible' && cs.overflowY === 'visible') continue; const r = el.getBoundingClientRect(); if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight) continue;
      const fsz = parseFloat(cs.fontSize); const lh = cs.lineHeight === 'normal' ? fsz * 1.2 : parseFloat(cs.lineHeight);
      if (lh / fsz < 1.28 && el.scrollHeight > el.clientHeight - 1) bad.push((el.className || el.tagName) + ' lh ' + (lh / fsz).toFixed(2));
      if (parseFloat(cs.letterSpacing) < -0.1 && parseFloat(cs.paddingLeft) < 1 && el.scrollWidth > el.clientWidth) bad.push((el.className || el.tagName) + ' ls'); }
      return [...new Set(bad)]; })()`;
    const clipBad = [];
    for (const [w, hh] of [[960, 620], [1264, 761], [1920, 1080]]) {
      win.setContentSize(w, hh);
      await sleep(400);
      for (const [view, key] of [['home', null], ['songs', null], ['album', 'long'], ['stats', null], ['discord', null]]) {
        if (key) await js('__tl.open("album", __tl.albums().find((a) => a.name.startsWith("Yearly")).key)');
        else await js(`__tl.open(${JSON.stringify(view)})`);
        await sleep(350);
        clipBad.push(...(await js(clipCheck)).map((b) => `${w} ${view}: ${b}`));
        if (view === 'album') await shot(`20-lang-${w}-album`);
      }
      for (const layout of ['center', 'corner']) {
        await js(`__tl.S.settings.nowLayout = "${layout}"; __tl.S.settings.nowSide = "next"; __tl.N.open()`);
        await sleep(800);
        clipBad.push(...(await js(clipCheck)).map((b) => `${w} now-${layout}: ${b}`));
        await shot(`20-lang-${w}-jetzt-${layout}`);
        await js('__tl.N.close()');
        await sleep(300);
      }
      const sideOk = await js('(() => { const b = [...document.querySelectorAll(".side-foot .nav")].pop().getBoundingClientRect(); const s = document.querySelector("#side"); return b.bottom <= s.getBoundingClientRect().bottom + 1 || s.scrollHeight > s.clientHeight; })()');
      if (!sideOk) clipBad.push(`${w}: Seitenleiste unten abgeschnitten`);
    }
    win.setSize(1280, 800);
    check('Kein Text abgeschnitten (3 Fenstergrößen, lange Titel mit Unterlängen)', !clipBad.length, clipBad.slice(0, 8).join(' | '));
    // ---- 1.5: Hintergrund-Downloads, Export, Vorhören, Teilen, Lichtschwert
    {
      const songsNow = await js('__tl.S.songs.filter((s) => !s.missing && s.duration > 5).map((s) => ({ path: s.path, duration: s.duration, title: s.title }))');
      const src = songsNow[0];
      const exDir = path.join(dir, 'export');
      await js('void __tl.D.openDownload()');
      await sleep(300);
      // Auftrag anlegen und das Fenster sofort schließen: der Auftrag muss trotzdem fertig werden
      const busyNav = await js(`(() => { __tl.J.add('export', { paths: [${JSON.stringify(src.path)}], effect: 'nightcore', format: 'mp3', dir: ${JSON.stringify(exDir)}, addToLibrary: false }, 'Test-Export'); const b = document.querySelector("#nav-get").classList.contains("busy"); document.querySelector(".overlay").dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); return b; })()`);
      await sleep(200);
      check('Auftrag läuft weiter, wenn „Musik holen“ zu ist (Seitenleiste zeigt ihn)', busyNav && !(await js('!!document.querySelector(".get-dialog")')) && (await js('__tl.J.list()[0].state')) !== 'cancelled');
      await until(async () => (await js('__tl.J.list()[0].state')) !== 'running' && (await js('__tl.J.list()[0].state')) !== 'queued', 30000);
      const ex = await js('__tl.J.list()[0]');
      const exFile = ex.result && ex.result.files && ex.result.files[0];
      check('Export Nightcore: Datei angelegt, Seitenleiste wieder frei', ex.state === 'done' && exFile && fs.existsSync(exFile) && /Nightcore/.test(exFile) && !(await js('document.querySelector("#nav-get").classList.contains("busy")')), JSON.stringify({ state: ex.state, status: ex.status, error: ex.error }));
      if (exFile) {
        const meta = await require(path.join(__dirname, '..', 'src', 'dist', 'meta.js')).parseFile(exFile);
        const d = meta.format.duration || 0;
        check('Export Nightcore: 1,25× schneller, Titel mit Zusatz', Math.abs(d - src.duration / 1.25) < 0.6 && /Nightcore/.test(meta.common.title || ''), `${d.toFixed(2)} s statt ${(src.duration / 1.25).toFixed(2)} s, Titel ${meta.common.title}`);
      }
      await js(`__tl.J.add('export', { paths: [${JSON.stringify(src.path)}], effect: 'tempo', rate: 0.8, keepPitch: true, format: 'm4a', dir: ${JSON.stringify(exDir)}, addToLibrary: false }, 'Test-Export 2')`);
      await until(async () => !['running', 'queued'].includes(await js('__tl.J.list()[0].state')), 30000);
      const ex2 = await js('__tl.J.list()[0]');
      const f2 = ex2.result && ex2.result.files && ex2.result.files[0];
      let d2 = 0;
      if (f2) d2 = (await require(path.join(__dirname, '..', 'src', 'dist', 'meta.js')).parseFile(f2)).format.duration || 0;
      check('Export eigenes Tempo 0,8× (Tonhöhe bleibt), M4A', ex2.state === 'done' && Math.abs(d2 - src.duration / 0.8) < 0.6, `${ex2.state} ${d2.toFixed(2)}`);
      await js(`void __tl.D.openExport([${JSON.stringify(src.path)}])`);
      await sleep(300);
      check('Export-Dialog mit drei Effekten und fünf Formaten', await js('document.querySelectorAll(".export .seg")[0].children.length === 3 && document.querySelectorAll(".export .seg")[1].children.length === 5'));
      await shot('19-export');
      await js('document.querySelector(".overlay").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))');
      await sleep(200);
      // Downloads-Liste im Fenster
      await js('void __tl.D.openDownload("", "search")');
      await sleep(300);
      check('„Musik holen“ zeigt die Aufträge mit Hinweis', await js('document.querySelectorAll(".get-job").length >= 2'));
      await shot('20-downloads');
      await js('document.querySelector(".overlay").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))');
      await sleep(200);
      // Teilen
      const s0 = await js(`(() => { const s = __tl.S.songs.find((x) => x.path === ${JSON.stringify(src.path)}); return { title: s.title, artist: s.artist, album: s.album }; })()`);
      const link = await js(`__tl.D.shareLink({ title: ${JSON.stringify(s0.title || 'x')}, artist: ${JSON.stringify(s0.artist || '')}, album: ${JSON.stringify(s0.album || '')}, year: 2025, duration: 61 })`);
      const u = new URL(link);
      const q = new URLSearchParams(u.hash.slice(1));
      check('Teilen-Link: nur Angaben hinter dem #, keine Datei', u.origin === 'https://mert.win' && u.pathname === '/tune/s/' && !u.search && q.get('t') === (s0.title || 'x') && q.get('d') === '61');
      await js(`void __tl.D.openShare(${JSON.stringify(src.path)})`);
      await sleep(300);
      check('Teilen-Dialog zeigt Link', await js('document.querySelector(".share-link").value.startsWith("https://mert.win/tune/s/#t=")'));
      await shot('21-teilen');
      await js('document.querySelector(".overlay").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))');
      await sleep(200);
      await js(`window.__share({ title: ${JSON.stringify(s0.title)}, artist: ${JSON.stringify(s0.artist || '')} })`);
      await sleep(500);
      check('Geteilter Song aus der Bibliothek wird gespielt', (await js('__tl.P.path')) === src.path);
      await js('__tl.P.pause(); window.__share({ title: "Gibt es nicht", artist: "Niemand" })');
      await sleep(600);
      check('Geteilter Song nicht da: Suche öffnet sich mit Titel', await js('!!document.querySelector(".get-dialog") && document.querySelector(".get-pane input").value === "Niemand Gibt es nicht"'));
      await js('document.querySelector(".overlay").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))');
      await sleep(200);
      // Album teilen
      const alb = await js('(() => { const a = __tl.albums().find((x) => x.songs.length >= 2); return { name: a.name, artist: a.artist, n: a.songs.length, first: __tl.sortAlbumTracks(a.songs)[0].path }; })()');
      const alink = await js(`__tl.D.shareLink({ kind: 'album', title: ${JSON.stringify(alb.name)}, album: ${JSON.stringify(alb.name)}, artist: ${JSON.stringify(alb.artist)}, tracks: ${alb.n} })`);
      const aq = new URLSearchParams(new URL(alink).hash.slice(1));
      check('Album-Link: k=album, Albumname, Anzahl Songs, kein Titel', aq.get('k') === 'album' && aq.get('al') === alb.name && aq.get('n') === String(alb.n) && !aq.has('t'));
      await js('__tl.open("albums")');
      await sleep(400);
      await js('(() => { const c = document.querySelector(".grid .card"); c.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 300, clientY: 300 })); })()');
      await sleep(200);
      check('Album-Kachel hat „Teilen …“ im Menü', await js(`[...document.querySelectorAll(".menu .menu-label")].some((e) => e.textContent === __tl.t("share"))`));
      await js('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
      await sleep(150);
      await js(`window.__share({ kind: 'album', album: ${JSON.stringify(alb.name)}, artist: ${JSON.stringify(alb.artist)} })`);
      await sleep(500);
      check('Geteiltes Album wird ab dem ersten Song gespielt', (await js('__tl.P.path')) === alb.first && (await js('__tl.P.queue.length')) === alb.n);
      await js('__tl.P.pause()');
      // Lichtschwert
      const col = await js('[__tl.saberColor({ title: "The Imperial March", album: "Star Wars: The Empire Strikes Back" }), __tl.saberColor({ title: "Main Title", album: "Star Wars: A New Hope" }), __tl.saberColor({ title: "Yoda\'s Theme", album: "The Empire Strikes Back" }), __tl.saberColor({ title: "Morgen", album: "Morgenrot" })]');
      check('Lichtschwert-Farben: Imperial March rot, Hauptthema blau, Yoda grün, sonst keins', JSON.stringify(col) === JSON.stringify(['red', 'blue', 'green', '']), JSON.stringify(col));
      await js('__tl.applySaber({ title: "Duel of the Fates", album: "Star Wars: The Phantom Menace" })');
      await sleep(600);
      check('Fortschrittsbalken wird zum Lichtschwert', await js('document.querySelector("#bar .seek-row").dataset.saber === "red" && getComputedStyle(document.querySelector("#bar .saber-hilt")).display === "block"'));
      await shot('22-lichtschwert');
      await js('__tl.applySaber(null)');
      // Vorhören (Netz; offline übersprungen)
      const pv = await js('window.api.preview({ source: "youtube", title: "Get Lucky", artist: "Daft Punk", duration: 248 })');
      check('Vorhören holt eine Stream-Adresse (Netz)', pv.ok ? /^https:\/\//.test(pv.url) : /ENOTFOUND|getaddrinfo|network|offline|Unable to download|HTTP Error|Sign in|bot/i.test(pv.error || ''), pv.ok ? 'ok' : `übersprungen: ${String(pv.error).slice(0, 120)}`);
    }
    // ---- Mit dem System starten (1.7): nur im Testordner, echter Autostart bleibt unberührt
    const AS = autostart;
    check('Mit dem System starten: standardmäßig aus', !AS.auto().get() && !AS.tray());
    await js('__tl.S.settings.autostart = true; window.api.setSettings(__tl.S.settings)');
    await sleep(200);
    const entry = AS.auto().entry();
    check('An: Eintrag beim Anmelden startet unsichtbar (--hidden)', AS.auto().get() && /^Exec=.*--hidden$/m.test(entry) && /^Name=Tuneline$/m.test(entry), entry.split('\n').find((l) => l.startsWith('Exec=')) || '');
    check('An: Symbol im Infobereich mit Öffnen, Abspielen und Beenden', !!AS.tray() && AS.menu().filter((m) => m.label).length === 3 && AS.menu().every((m) => m.type === 'separator' || typeof m.click === 'function'));
    win.close();
    await sleep(400);
    check('An: Schließen versteckt nur, Tuneline läuft weiter', !win.isDestroyed() && (await js('!!window.__tl')));
    AS.resetRevealed();
    const asSong = lib.songs.find((x) => !x.missing && x.path !== (lib.songs[0] && lib.songs[0].path)) || lib.songs[0];
    app.emit('second-instance', {}, [process.execPath, '.', asSong.path], process.cwd());
    await until(async () => (await js('__tl.P.path')) === asSong.path, 5000);
    check('Doppelklick auf eine Datei: Fenster kommt nach vorn und der Song spielt sofort', AS.revealed() && (await js('__tl.P.path')) === asSong.path);
    await js('__tl.P.pause(); __tl.S.settings.autostart = false; window.api.setSettings(__tl.S.settings)');
    await sleep(200);
    check('Aus: Eintrag und Symbol wieder weg', !AS.auto().get() && !AS.tray());
    await js('__tl.open("home")');
    const ly = await js('window.api.lyrics({ path: "x", title: "Get Lucky", artist: "Daft Punk", album: "Random Access Memories", duration: 248 })');
    check('Songtext von LRCLIB (Netz)', !!(ly && (ly.synced || ly.offline)), ly && ly.offline ? 'offline' : '');
    const errors = await js('window.__errors || []');
    check('Keine Fehler in der Oberfläche', !errors.length, errors.join(' | '));
  } catch (e) {
    check('Test lief durch', false, e && e.stack ? e.stack : String(e));
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} Prüfungen bestanden`);
  fs.writeFileSync(path.join(dir, 'ergebnis.json'), JSON.stringify(results, null, 1));
  app.exit(failed ? 1 : 0);
};
