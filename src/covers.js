'use strict';

// Cover im Netz suchen – ohne Schlüssel: iTunes (bis 1000 px), Deezer (cover_xl, 1000 px) und als Ersatz
// MusicBrainz + Cover Art Archive. MusicBrainz erlaubt nur eine Anfrage pro Sekunde.
const UA = 'Tuneline (https://github.com/erqf1/tuneline)';

const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/\s*[([](deluxe|remaster(ed)?|expanded|anniversary|special|bonus|explicit|edition|version|single|ep)[^)\]]*[)\]]/g, '')
  .replace(/\s+-\s+(single|ep)$/g, '').replace(/&/g, 'and').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const same = (a, b) => !!a && !!b && norm(a) === norm(b);
/** Interpret passt auch, wenn einer „A & B“ und der andere nur „A“ hat */
const artistFits = (want, got) => {
  if (!want || !got) return false;
  const w = norm(want), g = norm(got);
  return w === g || g.startsWith(`${w} `) || w.startsWith(`${g} `) || g.split(' and ').includes(w);
};

class CoverFinder {
  constructor(fetcher) {
    this.fetch = fetcher;
    this.mbNext = 0;
    this.mbQueue = Promise.resolve();
  }
  async json(url, opts = {}) {
    const res = await this.fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, ...opts });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }
  /** MusicBrainz: Anfragen nacheinander, mindestens 1,1 s Abstand */
  mb(url) {
    const run = async () => {
      const wait = this.mbNext - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      this.mbNext = Date.now() + 1100;
      return this.json(url);
    };
    const p = this.mbQueue.then(run, run);
    this.mbQueue = p.catch(() => {});
    return p;
  }

  async itunes({ artist, album, title }) {
    const term = [artist, album || title].filter(Boolean).join(' ');
    const j = await this.json(`https://itunes.apple.com/search?${new URLSearchParams({ term, entity: album ? 'album' : 'song', limit: '10', media: 'music' })}`);
    return (j.results || []).filter((r) => r.artworkUrl100).map((r) => ({
      source: 'iTunes', artist: r.artistName || '', album: r.collectionName || '',
      url: r.artworkUrl100.replace(/\/\d+x\d+bb\./, '/1000x1000bb.'), thumb: r.artworkUrl100.replace(/\/\d+x\d+bb\./, '/300x300bb.'), width: 1000, height: 1000,
    }));
  }
  async deezer({ artist, album, title }) {
    const q = album ? `artist:"${artist || ''}" album:"${album}"` : `artist:"${artist || ''}" track:"${title || ''}"`;
    const j = await this.json(`https://api.deezer.com/search/${album ? 'album' : 'track'}?${new URLSearchParams({ q, limit: '10' })}`);
    return (j.data || []).map((r) => {
      const a = album ? r : r.album || {};
      return a.cover_xl ? { source: 'Deezer', artist: (r.artist && r.artist.name) || '', album: a.title || '', url: a.cover_xl, thumb: a.cover_medium || a.cover_xl, width: 1000, height: 1000 } : null;
    }).filter(Boolean);
  }
  async musicbrainz({ artist, album }) {
    if (!album) return [];
    const q = `releasegroup:"${album.replace(/"/g, '')}"${artist ? ` AND artist:"${artist.replace(/"/g, '')}"` : ''}`;
    const j = await this.mb(`https://musicbrainz.org/ws/2/release-group/?${new URLSearchParams({ query: q, fmt: 'json', limit: '5' })}`);
    return (j['release-groups'] || []).filter((g) => g.score >= 80).map((g) => ({
      source: 'MusicBrainz', artist: ((g['artist-credit'] || [])[0] || {}).name || '', album: g.title || '',
      url: `https://coverartarchive.org/release-group/${g.id}/front-1200`, thumb: `https://coverartarchive.org/release-group/${g.id}/front-250`, width: 1200, height: 1200,
    }));
  }

  /**
   * Alle Quellen fragen. Liefert Treffer, die passendsten zuerst; sure = Interpret und Album passen genau.
   * { sources } schränkt ein, z. B. ['itunes'] im Test.
   */
  async search(info, { sources = ['itunes', 'deezer', 'musicbrainz'] } = {}) {
    const jobs = { itunes: () => this.itunes(info), deezer: () => this.deezer(info), musicbrainz: () => this.musicbrainz(info) };
    const settled = await Promise.allSettled(sources.map((k) => jobs[k]()));
    const all = [];
    let failed = 0;
    settled.forEach((r) => {
      if (r.status === 'fulfilled') all.push(...r.value);
      else failed++;
    });
    const seen = new Set();
    const out = [];
    for (const r of all) {
      if (seen.has(r.url)) continue;
      seen.add(r.url);
      const albumOk = info.album ? same(info.album, r.album) : true;
      const artistOk = info.artist ? artistFits(info.artist, r.artist) : false;
      out.push({ ...r, sure: !!(info.album && albumOk && artistOk), rank: (albumOk ? 2 : 0) + (artistOk ? 2 : 0) + (r.source === 'iTunes' ? 0.2 : r.source === 'Deezer' ? 0.1 : 0) });
    }
    out.sort((a, b) => b.rank - a.rank);
    return { items: out.slice(0, 18), offline: failed === sources.length && !out.length };
  }

  /** Bild laden (für die Bibliothek und zum Einbetten) */
  async download(url) {
    const res = await this.fetch(url, { headers: { 'User-Agent': UA } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }
}

module.exports = { CoverFinder, norm, same, artistFits };
