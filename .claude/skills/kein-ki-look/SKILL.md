---
name: kein-ki-look
description: Prüft und überarbeitet Oberflächen (HTML/CSS, Electron, Websites), damit sie nicht „nach KI“ bzw. vibe-coded aussehen. Benutzen, bevor neue UI gebaut wird, wenn jemand sagt „sieht zu sehr nach KI aus“, „zu generisch“, „zu AI-mäßig“, oder bei einem Design-Review. Enthält Erkennungsliste, Gegenmittel, grep-Befehle fürs Audit und eine Abnahme-Checkliste.
---

# Kein KI-Look

KI-gebaute Oberflächen sehen nicht hässlich aus, sondern **gleich**: Sie nehmen überall den Durchschnitt der Vorlagen (Tailwind-Standards, Starter-Templates, Dribbble). Das Gegenmittel ist nicht „mehr Effekte“, sondern **bewusste, wenige Entscheidungen** – und die Inhalte (Cover, Fotos, echte Daten) die Farbe und das Bild tragen lassen.

## 1. Woran man den KI-Look erkennt

Gewichtung: **hart** = sofort erkennbar, fast immer raus. **mittel** = in Maßen okay, gehäuft verräterisch. **leicht** = nur im Zusammenspiel.

### Farbe und Flächen
- **hart** Verläufe als Deko: lila→blau, violett→indigo, grün→türkis, Verlaufstext in Überschriften, Verlaufsknöpfe.
- **hart** Leuchtende „Blobs“/Orbs: verschwommene Kreise mit `radial-gradient` + `blur`, die im Hintergrund schweben oder animiert driften.
- **hart** Tailwind-Standardfarben ungeändert: `indigo-500 #6366f1`, `violet-500`, `emerald/green-500 #22c55e`, `slate/zinc`-Grautöne 1:1.
- **mittel** Glassmorphism überall (`backdrop-filter: blur` auf Karten, Leisten, Knöpfen), Neon-Akzent auf fast-schwarzem Grund, mehrere konkurrierende Sättigungen.
- **mittel** Jede Auswahl/jeder Hover als „Akzent mit 10–15 % Deckkraft“-Fläche – wirkt wie Template.

### Formen und Tiefe
- **hart** Alles ist eine Karte, Karten in Karten, jede mit Rand + Schatten + großem Radius (16–24 px).
- **hart** Alle Knöpfe als Pillen (`border-radius: 9999px`), dazu Pillen-Badges mit Punkt („● Online“) auf allem.
- **mittel** Weiche große Schatten unter allem, auch unter Dingen, die nicht schweben.
- **mittel** Viele verschiedene Radien ohne System – oder nur ein riesiger Radius für alles.
- **leicht** Rand UND Schatten UND Hintergrundton gleichzeitig, um eine Fläche abzusetzen (einer reicht).

### Bewegung
- **hart** Jede Karte hebt sich beim Hover (`translateY(-2..-4px)`) und/oder wächst (`scale(1.05)`), dazu ein Glow-Schatten.
- **hart** Federnde Überschwinger (`cubic-bezier(.34,1.56,.64,1)`) an Knöpfen, Icons, Badges.
- **mittel** Gestaffeltes Einblenden jedes Elements beim Seitenwechsel, Dauer-Animationen (pulsierende Punkte, driftende Hintergründe, „Atmen“).
- **leicht** Listenzeilen rutschen beim Hover zur Seite (`translateX`).

### Schrift
- **hart** Inter (oder Roboto/Open Sans) ohne Grund, alles in einem Schnitt, Hierarchie nur über Größe.
- **mittel** Riesige fette Überschriften mit stark negativem Zeichenabstand (`letter-spacing: -.02em` und enger) überall.
- **mittel** Kleine GROSSBUCHSTABEN-Labels mit weitem Abstand über jedem Abschnitt („KICKER“).

### Icons und Inhalte
- **hart** Emojis als Icons in der Oberfläche (🚀 ✨ 🎵 ✅ in Knöpfen, Überschriften, Listen).
- **hart** „Iconitis“: großes Icon in abgerundetem Farbquadrat über jeder Überschrift/Karte.
- **hart** Hero mittig + drei gleiche Feature-Karten darunter.
- **mittel** Nummerierte Schritte in bunten Kreisen (①②③), Status-Punkte an allem.
- **mittel** Platzhalter-Inhalte: „John Doe“, „Lorem ipsum“, perfekte runde Zahlen, Stockfoto-Avatare.

### Texte (gilt für UI-Texte, Website, README)
- **hart** Slogans statt Information („Deine Musik. Neu gedacht.“, „Nahtlos“, „Mühelos“, „Das Erlebnis“), „– fertig.“, „ganz einfach“.
- **mittel** Gedankenstrich-Ketten (– … – …), Dreierlisten in jedem Satz, Ausrufezeichen, Marketing-Superlative.
- **leicht** Jeder Hinweis erklärt, statt knapp zu sagen, was passiert.

## 2. Was stattdessen

**Grundsatz:** Eine Oberfläche wirkt gemacht, wenn man merkt, dass jemand *weggelassen* hat. Pro Bildschirm eine klare Hauptsache.

- **Farbe:** Neutrale Grautöne mit leichtem, bewusst gewähltem Farbstich. Akzent nur für die *eine* Hauptaktion und den aktuellen Zustand (laufender Song, aktiver Reiter). Farbe kommt aus dem Inhalt (Album-Cover, Fotos), nicht aus Deko-Verläufen. Verläufe nur, wenn sie aus dem Inhalt abgeleitet sind (z. B. Cover-Farbe hinter „Jetzt läuft“).
- **Flächen:** Ebenen durch Tonstufen oder Haarlinien (`1px` in `--line`) trennen – nicht durch Schatten. Schatten nur für Dinge, die wirklich schweben (Menüs, Dialoge, Tooltips, Cover-Artwork). Karten sparsam: eine Liste ist eine Liste, keine Kartenstapel.
- **Radien:** Höchstens drei Werte im ganzen Projekt (z. B. 4 / 6 / 10 px). Knöpfe in Werkzeugleisten eckig-abgerundet (4–6 px), nicht als Pille. Pillen nur für echte Chips/Filter oder Segmente, wenn überhaupt.
- **Bewegung:** Nur wo sie etwas erklärt (räumlicher Übergang, Zustandswechsel). 120–200 ms, `ease-out`, kein Überschwingen. Hover = Farbe/Fläche ändern, nicht bewegen. Keine Dauer-Animationen außer echtem Fortschritt/Wiedergabe. Immer `prefers-reduced-motion` und eine App-Einstellung respektieren.
- **Schrift:** Bei Desktop-Apps die Systemschrift der Plattform (Windows: Segoe UI Variable, macOS: SF) – das wirkt nativ statt „Web-Template“. Hierarchie über Gewicht *und* Farbe (Text/gedämpft), wenig Größenstufen. Zeichenabstand höchstens leicht negativ bei sehr großen Größen; bei abgeschnittenem Text (`overflow:hidden`) dann `padding-inline` geben.
- **Dichte:** Lieber dichter und ordentlich ausgerichtet (Tabellenzahlen `font-variant-numeric: tabular-nums`, rechtsbündige Zeiten, feste Spalten) als luftig und leer. Echte Programme zeigen Informationen.
- **Icons:** Ein durchgehendes Icon-Set (SVG), gleiche Strichstärke, gefüllt für aktiv. Keine Emojis in der App-Oberfläche (in Chat-Nachrichten, z. B. Discord-Bots, sind sie normal).
- **Texte:** Kurz, konkret, sachlich. Sagen, was passiert („3 Songs hinzugefügt“), nicht wie toll es ist. Ein Satz statt drei.
- **Details, die nach Mensch aussehen:** Tastenkürzel im Tooltip, sinnvolle Leerzustände mit *einer* Aktion, Kontextmenüs, Rechtsklick, Ziehen & Ablegen, Fenstergrößen bedacht, nichts abgeschnitten.

## 3. Audit-Ablauf

1. **Bestand aufnehmen** (im Projektordner, Pfade anpassen):
   ```bash
   grep -rnE "linear-gradient|radial-gradient|conic-gradient" --include=*.css --include=*.html --include=*.js src | grep -v dist
   grep -rnE "border-radius:\s*(99|999|9999)px|border-radius:\s*50%" --include=*.css src
   grep -rnE "translate[XY]?\(-?[0-9]+px\)|scale\(1\.[0-9]+\)" --include=*.css src | grep -i hover
   grep -rnE "cubic-bezier\(\.3[0-9]?, ?1\.[0-9]" --include=*.css src
   grep -rnE "backdrop-filter" --include=*.css src
   grep -rnE "animation:.*infinite" --include=*.css src
   grep -rnoP "[\x{1F300}-\x{1FAFF}\x{2600}-\x{27BF}]" --include=*.js --include=*.html src | grep -v dist
   grep -rnE "#6366f1|#8b5cf6|#a855f7|#22c55e|#10b981|Inter\b" --include=*.css --include=*.js src
   ```
2. **Screenshots** in mehreren Größen machen (klein ~960×620, mittel ~1280×800, groß 1920×1080), hell und dunkel, mit echten langen Inhalten. Nicht nach Code beurteilen, sondern nach Bild.
3. **Treffer nach Gewichtung abarbeiten:** erst alle „hart“-Punkte, dann gehäufte „mittel“-Punkte. Nicht alles entfernen – Bewegung, Akzent und Schatten bleiben, wo sie Bedeutung tragen.
4. **Zentral ändern, nicht flicken:** Radien, Schatten, Dauer/Easing als CSS-Variablen (`--radius`, `--radius-sm`, `--shadow-float`, `--dur`, `--ease`) und dann überall nutzen.
5. **Vorher/Nachher-Screenshots** vergleichen und dem Nutzer zeigen.

## 4. Abnahme-Checkliste

- [ ] Kein Deko-Verlauf, kein Blob/Orb, kein Verlaufstext.
- [ ] Höchstens 3 Radien; Knöpfe nicht alle als Pillen.
- [ ] Schatten nur an schwebenden Ebenen und Artwork.
- [ ] Hover bewegt nichts (kein Heben, Rutschen, Wachsen); kein Überschwingen.
- [ ] Keine Dauer-Animationen außer Wiedergabe/Fortschritt; reduzierte Bewegung respektiert.
- [ ] Keine Emojis in der App-Oberfläche; ein Icon-Set.
- [ ] Akzentfarbe nur für Hauptaktion und aktuellen Zustand.
- [ ] Schrift passt zur Plattform; Hierarchie über Gewicht und Farbe.
- [ ] Kein Text abgeschnitten (Unterlängen, Ränder, Fenstergrößen geprüft).
- [ ] Texte kurz und konkret, keine Slogans.
