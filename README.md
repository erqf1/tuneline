# Tuneline

Deine Musik an einem Ort: Bibliothek mit Alben, Interpreten und Playlists, Equalizer, Überblenden und Musik per Link.
Tuneline ist der Nachfolger des Musik-Plugins von [Vidline](https://mert.win/vid/) – als eigenes Programm und mit deutlich mehr drin.

**Website:** https://mert.win/tune/ · **Download:** [Releases](https://github.com/erqf1/tuneline/releases/latest)

## Was Tuneline kann

- **Bibliothek** – Songs, Alben, Interpreten, Lieblingssongs, zuletzt gehört und meistgehört. Titel, Alben und Cover liest Tuneline aus den Dateien.
- **Beobachtete Ordner** – neue Songs im Musikordner tauchen von selbst auf, fehlende werden markiert.
- **Playlists** – erstellen, per Ziehen sortieren, als M3U importieren und exportieren.
- **Warteschlange** – „Als Nächstes“, „Zur Warteschlange“, umsortieren, Zufall und Wiederholen.
- **Jetzt läuft** – großes Cover auf verschwommenem Hintergrund, mittig oder unten links, mit Songtext oder Warteschlange daneben und einem Visualizer in den Farben des Covers (Leuchten, Welle, Ring – standardmäßig aus).
- **Klang** – 10-Band-Equalizer mit Voreinstellungen, Lautstärke angleichen, Überblenden (0–12 s) oder lückenlos, Lautstärke bis 300 %.
- **Windows-Medienanzeige** – Cover und Titel in der Lautstärke-Anzeige, Medientasten und Knöpfe in der Taskleiste.
- **Angaben bearbeiten** – Titel, Interpret, Album, Jahr, Genre und Cover (MP3, M4A, FLAC); der Ton wird nur kopiert.
- **Cover suchen** – fehlende Cover bei iTunes, Deezer und MusicBrainz/Cover Art Archive finden (Rechtsklick → „Cover suchen …“ oder alle auf einmal). Nach dem Import automatisch, aber nur bei sicherem Treffer. Auf Wunsch auch direkt in die Datei.
- **Globale Tastenkürzel** – Abspielen/Pause, Weiter, Zurück, Lautstärke, Stumm, Gefällt mir, Mischen, Wiederholen, Jetzt läuft und Fenster zeigen – auch wenn Tuneline im Hintergrund ist. Frei belegbar (Standard: Strg+Alt+Leertaste, Strg+Alt+→/←/↑/↓ …), Konflikte werden angezeigt.
- **Musik holen** – auf YouTube oder Spotify suchen, Links zu Songs, Alben und Playlists einfügen oder MP3-Direktlinks laden. Dafür nutzt Tuneline [yt-dlp](https://github.com/yt-dlp/yt-dlp), das beim ersten Benutzen geladen wird. Lad nur herunter, was du darfst.
- **Downloads im Hintergrund** – „Musik holen“ einfach schließen, die Warteschlange läuft weiter; Fortschritt in der Seitenleiste. Treffer vorher **vorhören**.
- **Exportieren mit Effekt** – Songs, Alben und Playlists als Slowed + Reverb, Nightcore oder in eigenem Tempo speichern (MP3, M4A, Opus, FLAC, WAV).
- **Teilen** – Link zu einer Seite mit den Song-Angaben (keine Datei); von dort auf YouTube oder direkt in Tuneline öffnen.
- **Songtexte** – synchron mitlaufend von [LRCLIB](https://lrclib.net).
- **Statistik und Rückblick** – Hörzeit, Top-Songs und Top-Interpreten für Woche, Monat und Jahr.
- **Tempo und Effekte** – 0,75× bis 1,5×, Nightcore, Slowed + Reverb.
- **Discord-Bot** – eigener Musik-Bot für deinen Server, der direkt in Tuneline läuft: `/play` mit Vorschlägen beim Tippen (YouTube, Spotify-, SoundCloud-Links – nimmt die normale Song-Version statt Musikvideo oder Let's Play), `/library` und `/playlist` aus deiner Bibliothek, `/sync` spielt genau mit, was Tuneline gerade spielt – mit Equalizer, Effekten und Lautstärke, Tuneline selbst ist dann stumm. Ein einziges Player-Panel im Kanal, das sich selbst aktualisiert, dazu `/filter` (Bassboost, Nightcore, Slowed + Reverb, Vaporwave, 8D), `/seek`, `/lyrics`, `/autoplay`, `/247`. Dashboard mit Sprachkanälen, Zuhörern und Warteschlange.
- **Handy-Fernbedienung** – QR-Code scannen und Tuneline im WLAN vom Handy steuern. Die [Handy-App](https://github.com/erqf1/tuneline-mobile) holt sich darüber Songs und Playlists.
- **Aufräumen** – Duplikate finden, Dateien in den Papierkorb löschen. Den Discord-Status kannst du einschalten, er ist standardmäßig aus.
- **Sieht aus wie das System** (1.6): unter Windows wie ein Windows-11-Programm (Titelleiste mit den Fensterknöpfen von Windows, Mica, Segoe UI Variable, Windows-Symbole), unter Linux im GNOME-Stil (libadwaita: Kopfleisten, runde Knöpfe, Listen in Karten). Unter Einstellungen → Stil auch Klassisch und Acryl.
- **Mit dem System starten** (1.7, Einstellung, standardmäßig aus): startet beim Anmelden unsichtbar (`--hidden`) mit Symbol im Infobereich; Songs gehen per Doppelklick sofort auf, Schließen versteckt nur. Windows/macOS über die Anmeldeelemente, Linux über `~/.config/autostart` (`src/autostart.js`).
- **Schlaf-Timer**, **Weitermachen nach dem Neustart**, Hell/Dunkel, Akzentfarbe, 12 Sprachen. Neues Logo: eine Schallplatte mit Tonarm (`assets/logo/`).

Aus Vidline umgestiegen? Beim ersten Start übernimmt Tuneline die Bibliothek, Cover und Playlists des alten Musik-Plugins automatisch.

## Entwickeln

```bash
npm install
npm run ffmpeg      # FFmpeg nach vendor/ (zum Tags-Schreiben und für yt-dlp)
npm start
```

- `src/main.js` – Hauptprozess: Fenster, eigenes Schema `tune://` (Oberfläche, Musik mit Range-Anfragen, Cover vom selben Ursprung, sonst bekäme Web Audio nur Stille), Updates
- `src/library.js` – Bibliothek, Playlists, beobachtete Ordner, Vidline-Übernahme
- `src/tools.js` – Tags schreiben mit FFmpeg, yt-dlp
- `src/covers.js` – Cover-Suche (iTunes, Deezer, MusicBrainz)
- `src/ytsearch.js` – schnelle YouTube-Suche mit Bewertung (normale Song-Version zuerst)
- `tools/bot-entry.js` – Discord-Bot
- `src/renderer/js/player.js` – zwei Audio-Decks für Überblenden, Web Audio mit Equalizer und Analyse
- `npx electron . --selftest <ordner>` – unsichtbarer, stummer Selbsttest (über 150 Prüfungen, erzeugt Test-Songs mit FFmpeg)
- `npx electron . --siteshots <ordner>` – Bilder für die Website

## Lizenz

Apache License 2.0
