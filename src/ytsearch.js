'use strict';

// Schnelle YouTube-Suche ohne Schlüssel (interne Such-API der Webseite, ~1 s statt 3–5 s mit yt-dlp).
// Bewertet die Treffer so, dass die normale Song-Version gewinnt: „Official Audio“, „- Topic“-Kanäle (Art Tracks)
// und Lyrics vor Musikvideos; Let's Plays, Covers, Loops, Slowed-Versionen usw. nur, wenn nichts anderes passt
// oder die Suche genau danach fragt. Wird vom Discord-Bot (gebündelt) und von „Musik holen“ benutzt.

const CLIENT = { clientName: 'WEB', clientVersion: '2.20251110.01.00', hl: 'en', gl: 'DE' };
const cache = new Map(); // Suche -> { at, items }

const parseTime = (s) => String(s || '').split(':').reduce((n, x) => n * 60 + (Number(x) || 0), 0);
const parseViews = (s) => Number(String(s || '').replace(/[^\d]/g, '')) || 0;
const textOf = (o) => (o ? o.simpleText || (o.runs || []).map((r) => r.text).join('') : '');
const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function walk(o, out) {
  if (Array.isArray(o)) {
    for (const v of o) walk(v, out);
  } else if (o && typeof o === 'object') {
    if (o.videoRenderer) out.push({ kind: 'video', r: o.videoRenderer });
    else if (o.playlistRenderer) out.push({ kind: 'playlist', r: o.playlistRenderer });
    else if (o.lockupViewModel) out.push({ kind: 'lockup', r: o.lockupViewModel });
    else for (const v of Object.values(o)) walk(v, out);
  }
  return out;
}

function parse(json) {
  const items = [];
  const seen = new Set();
  for (const { kind, r } of walk(json, [])) {
    if (kind === 'video' && r.videoId && !seen.has(r.videoId)) {
      seen.add(r.videoId);
      const thumbs = (r.thumbnail && r.thumbnail.thumbnails) || [];
      items.push({
        type: 'video', id: r.videoId, url: `https://www.youtube.com/watch?v=${r.videoId}`,
        title: textOf(r.title), channel: textOf(r.ownerText || r.longBylineText), duration: parseTime(textOf(r.lengthText)),
        views: parseViews(textOf(r.viewCountText)), live: !r.lengthText, cover: thumbs.length ? thumbs[thumbs.length - 1].url.split('?')[0] : `https://i.ytimg.com/vi/${r.videoId}/hqdefault.jpg`,
      });
    } else if (kind === 'playlist' && r.playlistId && !seen.has(r.playlistId)) {
      seen.add(r.playlistId);
      items.push({ type: 'playlist', id: r.playlistId, url: `https://www.youtube.com/playlist?list=${r.playlistId}`, title: textOf(r.title), channel: textOf(r.shortBylineText || r.longBylineText), count: Number(r.videoCount) || 0 });
    } else if (kind === 'lockup' && r.contentId && /PLAYLIST|ALBUM|MIX/i.test(String(r.contentType || '')) && !seen.has(r.contentId) && !/^RD/.test(r.contentId)) {
      seen.add(r.contentId);
      const meta = (r.metadata && r.metadata.lockupMetadataViewModel) || {};
      const title = (meta.title && meta.title.content) || '';
      const rows = JSON.stringify(meta.metadata || {});
      const count = Number((/"(\d+) (?:videos|episodes|tracks)"/.exec(JSON.stringify(r)) || [])[1]) || 0;
      const by = (/"content":"([^"]+)"/.exec(rows) || [])[1] || '';
      items.push({ type: 'playlist', id: r.contentId, url: `https://www.youtube.com/playlist?list=${r.contentId}`, title, channel: by, count });
    }
  }
  return items;
}

// Wörter, die auf eine andere Version oder gar keinen Song hindeuten
const BAD = [
  ["let'?s ?play", 9], ['gameplay', 8], ['walkthrough', 9], ['playthrough', 9], ['speedrun', 8], ['part \\d+', 4], ['folge \\d+', 6], ['episode', 5],
  ['reaction', 8], ['reacts?', 6], ['review', 6], ['tutorial', 8], ['how to', 7], ['lesson', 6], ['karaoke', 7], ['instrumental', 5],
  ['piano', 5], ['guitar', 4], ['drum', 4], ['cover', 6], ['remix', 4], ['slowed', 6], ['sped ?up', 6], ['nightcore', 6], ['reverb', 4], ['8d', 5],
  ['bass ?boost', 5], ['loop(ed)?', 6], ['\\d+ ?(hours?|hrs?|stunden?)', 8], ['1 ?h\\b', 6], ['10 ?min', 6], ['extended', 4], ['mashup', 6],
  ['live', 3], ['concert', 5], ['rehearsal', 6], ['trailer', 6], ['teaser', 6], ['tiktok', 4], ['#shorts', 7], ['shorts', 4], ['edit', 3],
  ['sound ?effects?', 6], ['podcast', 7], ['interview', 7], ['full album', 5], ['compilation', 5], ['mix\\b', 3], ['type beat', 6], ['parody', 6],
  ['a ?c+apella', 6], ['\\bver(sion)?\\b\\.?', 2], ['anniversary', 3], ['metal', 2], ['epic', 2], ['【', 2],
  ['music video', 2.5], ['official video', 2.5], ['official mv', 2.5], ['\\bmv\\b', 2], ['video clip', 2.5], ['visuali[sz]er', 1],
];
const GOOD = [['soundtrack', 1], ['\\bost\\b', 1], ['official audio', 4], ['\\baudio\\b', 2.5], ['lyrics?', 1.5], ['lyric video', 1.5], ['official song', 2]];

/** Wie gut passt der Treffer zur Suche? expect: { duration, artist, title } aus Spotify (optional) */
function score(it, query, expect = {}) {
  if (it.type !== 'video') return -Infinity;
  const q = norm(query);
  const t = norm(it.title);
  const ch = norm(it.channel);
  let s = Math.log10(it.views + 10) * 1.4 + Math.max(0, 10 - (it.rank || 0)) * 0.2; // Aufrufe und YouTubes eigene Reihenfolge
  const words = q.split(' ').filter((w) => w.length > 1);
  if (words.length) s += (words.filter((w) => t.includes(w) || ch.includes(w)).length / words.length) * 6;
  if (/ - topic$/i.test(it.channel)) s += 4.5;
  if (/vevo$/i.test(it.channel)) s += 1;
  if (words.some((w) => w.length > 2 && ch.replace(/ topic$/, '').split(' ').includes(w))) s += 2; // Kanal = Interpret
  for (const [re, w] of GOOD) if (new RegExp(re, 'i').test(it.title) && !new RegExp(re, 'i').test(query)) s += w;
  for (const [re, w] of BAD) {
    const rx = new RegExp(re, 'i');
    if (rx.test(it.title) && !rx.test(query)) s -= w;
  }
  if (it.live) s -= 10;
  if (it.duration > 15 * 60) s -= 7;
  else if (it.duration > 9 * 60) s -= 2.5;
  if (it.duration && it.duration < 45) s -= 6;
  if (expect.duration && it.duration) {
    const diff = Math.abs(expect.duration - it.duration);
    s += diff <= 3 ? 4 : diff <= 10 ? 2 : -Math.min(6, diff / 15);
  }
  if (expect.artist && norm(`${it.channel} ${it.title}`).includes(norm(expect.artist).split(' ')[0])) s += 2;
  return s;
}

async function rawSearch(query, { fetchImpl = globalThis.fetch, timeout = 4000 } = {}) {
  const key = query.toLowerCase().trim();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 15 * 60 * 1000) return hit.items;
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeout) : null;
  try {
    const res = await fetchImpl('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36' },
      body: JSON.stringify({ context: { client: CLIENT }, query }),
      signal: ctl ? ctl.signal : undefined,
    });
    if (!res.ok) throw new Error(`YouTube ${res.status}`);
    const items = parse(await res.json());
    cache.set(key, { at: Date.now(), items });
    if (cache.size > 300) cache.delete(cache.keys().next().value);
    return items;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Videos nach Passung sortiert (beste zuerst), dazu gefundene Playlists */
async function search(query, opts = {}) {
  const items = await rawSearch(query, opts);
  const videos = items.filter((x) => x.type === 'video').map((x, rank) => ({ ...x, rank })).map((x) => ({ ...x, score: score(x, query, opts.expect) }));
  videos.sort((a, b) => b.score - a.score);
  return { videos, playlists: items.filter((x) => x.type === 'playlist') };
}

/** Der beste Song für eine Suche (oder null) */
async function best(query, opts = {}) {
  const { videos } = await search(query, opts);
  return videos[0] || null;
}

/** Passende Songs zu einem Video (YouTube-Mix) – für Autoplay. Let's Plays, Loops usw. fliegen raus. */
async function related(videoId, { fetchImpl = globalThis.fetch, timeout = 5000, exclude = [] } = {}) {
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeout) : null;
  try {
    const res = await fetchImpl('https://www.youtube.com/youtubei/v1/next?prettyPrint=false', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36' },
      body: JSON.stringify({ context: { client: CLIENT }, videoId, playlistId: `RD${videoId}` }),
      signal: ctl ? ctl.signal : undefined,
    });
    if (!res.ok) throw new Error(`YouTube ${res.status}`);
    const json = await res.json();
    const out = [];
    const lockups = [];
    const seen = new Set([videoId, ...exclude]);
    const visit = (o) => {
      if (Array.isArray(o)) return o.forEach(visit);
      if (!o || typeof o !== 'object') return undefined;
      // Videos ohne Mix: Vorschläge aus der Seitenleiste (lockupViewModel)
      const l = o.lockupViewModel;
      if (l && l.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO' && l.contentId && !seen.has(l.contentId)) {
        seen.add(l.contentId);
        const meta = (l.metadata && l.metadata.lockupMetadataViewModel) || {};
        const rows = (((meta.metadata || {}).contentMetadataViewModel || {}).metadataRows || []);
        const channel = (((rows[0] || {}).metadataParts || [])[0] || {}).text;
        const dur = (/"text":"(\d+:\d{2}(?::\d{2})?)"/.exec(JSON.stringify(l.contentImage || {})) || [])[1];
        const it = { type: 'video', id: l.contentId, url: `https://www.youtube.com/watch?v=${l.contentId}`, title: (meta.title && meta.title.content) || '', channel: (channel && channel.content) || '',
          duration: parseTime(dur), views: 1e6, cover: `https://i.ytimg.com/vi/${l.contentId}/hqdefault.jpg` };
        it.score = score(it, '');
        if (it.duration >= 60 && it.duration <= 9 * 60 && it.score > 4) lockups.push(it);
        return undefined;
      }
      const r = o.playlistPanelVideoRenderer;
      if (r && r.videoId && !seen.has(r.videoId)) {
        seen.add(r.videoId);
        const it = { type: 'video', id: r.videoId, url: `https://www.youtube.com/watch?v=${r.videoId}`, title: textOf(r.title), channel: textOf(r.longBylineText || r.shortBylineText),
          duration: parseTime(textOf(r.lengthText)), views: 1e6, cover: `https://i.ytimg.com/vi/${r.videoId}/hqdefault.jpg` };
        it.score = score(it, '');
        // nur, was nach einem normalen Song aussieht
        if (it.duration >= 60 && it.duration <= 9 * 60 && it.score > 4) out.push(it);
        return undefined;
      }
      return Object.values(o).forEach(visit);
    };
    visit(json);
    return out.length ? out : lockups;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Titel säubern: „(Official Audio)“ usw. weg, Interpret aus „Interpret - Titel“ oder dem Kanal */
function split(it) {
  let title = String(it.title || '').replace(/\s*[([](official\s+)?(music\s+)?(audio|video|lyrics?|lyric video|visuali[sz]er|mv|hd|hq|4k)[^)\]]*[)\]]/gi, '').trim();
  const channel = String(it.channel || '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();
  let artist = channel;
  const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(title);
  if (m) {
    artist = m[1].trim();
    title = m[2].trim();
  }
  return { artist, title: title || it.title };
}

/** Text für Vorschläge: „Interpret - Titel - 2:41“ (max. 100 Zeichen, wie Discord es will) */
function label(it) {
  const fmt = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
  if (it.type === 'playlist') return `📁 ${it.title}${it.count ? ` (${it.count})` : ''}${it.channel ? ` – ${it.channel}` : ''}`.slice(0, 100);
  const { artist, title } = split(it);
  const head = `🎵 ${artist ? `${artist} - ` : ''}${title}`;
  const tail = it.duration ? ` - ${fmt(it.duration)}` : '';
  return head.length + tail.length > 100 ? `${head.slice(0, 99 - tail.length)}…${tail}` : head + tail;
}

module.exports = { search, best, related, score, parse, split, label, norm };
