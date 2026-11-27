# Erzeugt eine Demo-Bibliothek für die Website-Bilder: erfundene Alben, selbst gemalte Cover (Pillow),
# Ton aus FFmpeg (Akkorde + leises Rauschen, damit der Visualizer etwas zu zeigen hat).
# Aufruf: python tools/demo-music.py <zielordner>
import math
import pathlib
import random
import subprocess
import sys

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
FF = next((p for p in [ROOT / 'vendor' / 'win-x64' / 'ffmpeg.exe', ROOT / 'vendor' / 'linux-x64' / 'ffmpeg'] if p.exists()), 'ffmpeg')
OUT = pathlib.Path(sys.argv[1])
S = 900

ALBUMS = [
    ('Nachtfahrt', 'Lumen Kollektiv', 2025, 'synth', ['Autobahn bei Nacht', 'Rücklichter', 'Neonregen', 'Tankstelle 3 Uhr', 'Heimweg']),
    ('Glasmeer', 'Mira Vale', 2024, 'waves', ['Ebbe', 'Salz auf der Haut', 'Leuchtturm', 'Unter Wasser']),
    ('Polarlicht', 'Nord & Nebel', 2025, 'aurora', ['Nordwind', 'Grünes Band', 'Minus zwanzig', 'Stille über Tromsø']),
    ('Kupferstadt', 'Hafen 9', 2023, 'blocks', ['Kräne', 'Schichtwechsel', 'Rost', 'Fähre um sechs']),
    ('Sommerkabel', 'Kai Berg', 2024, 'circles', ['Hitzefrei', 'Freibad', 'Kabel im Gras', 'Letzter Bus']),
    ('Neon Garten', 'Pixelherz', 2025, 'grid', ['Cyan', 'Magenta', 'Zwischenspeicher', 'Level 2']),
    ('Bernstein', 'Die Lichter', 2022, 'sun', ['Goldene Stunde', 'Herbstlaub', 'Langsam', 'Funkenflug']),
    ('Stille Räume', 'Ana Loft', 2025, 'line', ['Morgens', 'Fenster', 'Teppich', 'Nichts sagen']),
]
PALETTES = {
    'synth': ['#1e1b4b', '#7c3aed', '#ec4899', '#f472b6'],
    'waves': ['#082f49', '#0369a1', '#38bdf8', '#e0f2fe'],
    'aurora': ['#020617', '#0f766e', '#2dd4bf', '#a78bfa'],
    'blocks': ['#1c1917', '#9a3412', '#c2410c', '#fbbf24'],
    'circles': ['#fef3c7', '#f43f5e', '#fb923c', '#1e3a8a'],
    'grid': ['#0c0a1d', '#d946ef', '#22d3ee', '#f0abfc'],
    'sun': ['#451a03', '#b45309', '#f59e0b', '#fde68a'],
    'line': ['#e7e5e4', '#a8a29e', '#57534e', '#84cc16'],
}


def hexrgb(h):
    h = h.lstrip('#')
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def gradient(c0, c1, vertical=True):
    img = Image.new('RGB', (S, S))
    d = ImageDraw.Draw(img)
    a, b = hexrgb(c0), hexrgb(c1)
    for i in range(S):
        t = i / (S - 1)
        col = tuple(int(a[k] + (b[k] - a[k]) * t) for k in range(3))
        d.line([(0, i), (S, i)] if vertical else [(i, 0), (i, S)], fill=col)
    return img


def font(size, bold=True):
    for name in (['segoeuib.ttf', 'arialbd.ttf'] if bold else ['segoeui.ttf', 'arial.ttf']):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def cover(style, title, artist, path):
    p = PALETTES[style]
    rnd = random.Random(title)
    img = gradient(p[0], p[1])
    layer = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    if style == 'synth':
        d.ellipse([200, 140, 700, 640], fill=hexrgb(p[2]) + (255,))
        for k in range(9):
            y = 420 + k * 26
            d.rectangle([150, y, 750, y + 8 + k], fill=hexrgb(p[0]) + (255,))
        for k in range(14):
            x = -400 + k * 120
            d.line([(450, 560), (x, S)], fill=hexrgb(p[3]) + (120,), width=3)
        d.line([(0, 560), (S, 560)], fill=hexrgb(p[3]) + (200,), width=4)
    elif style == 'waves':
        for k in range(9):
            pts = [(x, 300 + k * 60 + 30 * math.sin(x / 70 + k)) for x in range(0, S + 20, 20)]
            d.line(pts, fill=hexrgb(p[2 + k % 2]) + (90 + k * 15,), width=10)
    elif style == 'aurora':
        for k in range(5):
            pts = [(x, 260 + k * 40 + 90 * math.sin(x / 160 + k * 0.7)) for x in range(-40, S + 40, 20)]
            d.line(pts, fill=hexrgb(p[2] if k % 2 else p[3]) + (150,), width=60)
        layer = layer.filter(ImageFilter.GaussianBlur(28))
        d = ImageDraw.Draw(layer)
        for _ in range(120):
            x, y = rnd.randrange(S), rnd.randrange(S // 2)
            d.ellipse([x, y, x + 3, y + 3], fill=(255, 255, 255, 180))
        d.polygon([(0, S), (0, 700), (220, 600), (420, 720), (650, 580), (S, 700), (S, S)], fill=(2, 6, 23, 255))
    elif style == 'blocks':
        for _ in range(26):
            w, h = rnd.randrange(60, 220), rnd.randrange(120, 520)
            x = rnd.randrange(-40, S)
            d.rectangle([x, S - h, x + w, S], fill=hexrgb(p[rnd.randrange(1, 4)]) + (rnd.randrange(140, 255),))
        d.ellipse([620, 90, 760, 230], fill=hexrgb(p[3]) + (255,))
    elif style == 'circles':
        for k in range(7):
            r = 380 - k * 50
            d.ellipse([450 - r, 470 - r, 450 + r, 470 + r], fill=hexrgb(p[1 + k % 3]) + (255,))
    elif style == 'grid':
        for k in range(0, S, 60):
            d.line([(k, 0), (k, S)], fill=hexrgb(p[2]) + (70,), width=2)
            d.line([(0, k), (S, k)], fill=hexrgb(p[1]) + (70,), width=2)
        for _ in range(9):
            x, y = rnd.randrange(0, S, 60), rnd.randrange(0, S, 60)
            d.rectangle([x, y, x + 120, y + 60], fill=hexrgb(p[rnd.randrange(1, 4)]) + (230,))
    elif style == 'sun':
        for k in range(30):
            a = k / 30 * math.pi * 2
            d.line([(450, 450), (450 + math.cos(a) * 700, 450 + math.sin(a) * 700)], fill=hexrgb(p[3]) + (40,), width=18)
        d.ellipse([260, 260, 640, 640], fill=hexrgb(p[2]) + (255,))
        d.ellipse([320, 320, 580, 580], fill=hexrgb(p[3]) + (255,))
    elif style == 'line':
        img = gradient(p[0], '#d6d3d1')
        d.line([(120, 640), (780, 640)], fill=hexrgb(p[3]) + (255,), width=10)
        d.rectangle([520, 220, 700, 600], fill=hexrgb(p[2]) + (255,))
    img = Image.alpha_composite(img.convert('RGBA'), layer)
    d = ImageDraw.Draw(img)
    dark = style == 'line' or style == 'circles'
    ink = (28, 25, 23) if dark else (255, 255, 255)
    d.text((60, 60), title.upper(), font=font(58), fill=ink)
    d.text((62, 132), artist, font=font(34, False), fill=ink)
    img.convert('RGB').save(path, quality=92)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    rnd = random.Random(7)
    for title, artist, year, style, tracks in ALBUMS:
        folder = OUT / artist / title
        folder.mkdir(parents=True, exist_ok=True)
        cov = folder / 'cover.jpg'
        cover(style, title, artist, cov)
        root = rnd.choice([98, 110, 123, 131, 147])
        for i, name in enumerate(tracks, 1):
            secs = rnd.randrange(150, 260)
            f = [root * m * rnd.choice([1, 1.25, 1.5]) for m in (1, 2, 3, 4)]
            expr = '+'.join(f'{0.18 / (k + 1):.3f}*sin(2*PI*{fr:.1f}*t)' for k, fr in enumerate(f))
            beat = f'*(0.6+0.4*sin(2*PI*{rnd.choice([1.6, 2, 2.2])}*t))'
            out = folder / f'{i:02d} {name}.mp3'
            subprocess.run([str(FF), '-v', 'error', '-y',
                            '-f', 'lavfi', '-i', f'aevalsrc=({expr}){beat}:s=44100:d={secs}',
                            '-f', 'lavfi', '-i', f'anoisesrc=color=pink:amplitude=0.04:d={secs}',
                            '-i', str(cov),
                            '-filter_complex', '[0:a][1:a]amix=inputs=2:normalize=0[a]',
                            '-map', '[a]', '-map', '2:v', '-c:a', 'libmp3lame', '-b:a', '96k', '-c:v', 'mjpeg', '-disposition:v', 'attached_pic',
                            '-id3v2_version', '3', '-metadata', f'title={name}', '-metadata', f'artist={artist}', '-metadata', f'album={title}',
                            '-metadata', f'track={i}', '-metadata', f'date={year}', '-metadata', 'genre=Demo', str(out)], check=True)
        print('fertig', title)


main()
