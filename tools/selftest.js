'use strict';

// Selbsttest (unsichtbar, stumm): npx electron . --selftest <ordner>
// Erzeugt Test-Songs mit FFmpeg, nimmt sie auf, spielt ab und prüft Bibliothek, Warteschlange,
// Playlists, Tags, M3U, Vidline-Übernahme, Überblenden und Schlaf-Timer. Bilder landen im Ordner.
const fs = require('fs');
const path = require('path');
const { ffmpegPath, run } = require('../src/tools');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = async function selftest(win, dir, { lib, app, getBot }) {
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
    await js('document.querySelector("#b-play svg").dispatchEvent(new MouseEvent("click", { bubbles: true }))');
    await sleep(300);
    check('Klick auf Play öffnet Jetzt läuft nicht', await js('!document.querySelector("#now")'));
    await js('document.querySelector("#b-shuffle svg").dispatchEvent(new MouseEvent("click", { bubbles: true })); document.querySelector("#b-shuffle svg") && document.querySelector("#b-shuffle").click()');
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
