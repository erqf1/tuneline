# Tuneline-Bot auf CasaOS (privat)

Derselbe Discord-Bot wie in Tuneline, aber als eigener Dienst – läuft auch, wenn der PC aus ist.
Spielt YouTube, Spotify-Links, SoundCloud und die Musik aus `/music` (inkl. `.m3u`-Playlists). `/sync` gibt es nur in der App auf dem PC.

## Einrichten

1. Beim ersten Mal baut GitHub das Image (`.github/workflows/bot-image.yml`, läuft bei Änderungen an Bot/Server auf `main`, oder per Hand unter Actions → „Bot-Image (CasaOS)“ → Run workflow).
   Danach einmal auf GitHub unter Packages → `tuneline-bot` → Package settings die Sichtbarkeit auf **Public** stellen (sonst braucht CasaOS ein Login für ghcr.io).
2. CasaOS → App Store → **+** → *Benutzerdefinierte App installieren* → *Importieren* → Inhalt von `docker-compose.yml` einfügen.
3. In der App `DISCORD_TOKEN` eintragen (Discord Developer Portal → Bot → Reset Token) und den Musikordner prüfen (`/DATA/Media/Music`).
4. Statusseite: `http://<casaos-ip>:8484`.

**Wichtig:** Den Bot mit demselben Token nicht gleichzeitig in Tuneline auf dem PC starten (in Tuneline unter Discord → ⋯ → „Beim Start von Tuneline mitstarten“ aus). Sonst antworten zwei Bots auf jeden Befehl.

## Wenn YouTube „Bist du ein Bot?“ fragt

Cookies aus dem Browser als `cookies.txt` (Netscape-Format, z. B. mit der Erweiterung „Get cookies.txt LOCALLY“) nach `/DATA/AppData/tuneline-bot/cookies.txt` legen. Der Bot nimmt sie automatisch.

## Ohne GitHub-Image

Auf dem Server im geklonten Repo: `docker build -f server/Dockerfile -t tuneline-bot .` und in der Compose-Datei `image: tuneline-bot` eintragen.
