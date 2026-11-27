'use strict';

// Spotify liefert nur Angaben (Titel, Interpret, Album, Cover) - der Ton kommt danach von YouTube.
// Suchen geht über die offizielle Web-API mit eigenem kostenlosen Entwicklerschlüssel (Client-ID + Secret).
// Links zu Songs, Alben und Playlists gehen auch ohne Schlüssel über die öffentliche Einbett-Seite.

let token = null; // { key, value, until }

async function getToken(net, id, secret) {
  const key = `${id}:${secret}`;
  if (token && token.key === key && Date.now() < token.until) return token.value;
  const res = await net.fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(key).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials',
  });
  if (!res.ok) throw new Error(res.status === 400 || res.status === 401 ? 'spotifyKey' : `Spotify: HTTP ${res.status}`);
  const j = await res.json();
  token = { key, value: j.access_token, until: Date.now() + (j.expires_in - 60) * 1000 };
  return token.value;
}

const trackOf = (t, album) => ({
  source: 'spotify',
  id: t.id,
  title: t.name,
  artist: (t.artists || []).map((a) => a.name).join(', '),
  album: (album || t.album || {}).name || '',
  duration: (t.duration_ms || 0) / 1000,
  cover: (((album || t.album || {}).images || [])[0] || {}).url || '',
  year: parseInt(((album || t.album || {}).release_date || '').slice(0, 4), 10) || 0,
  track: t.track_number || 0,
});

async function search(net, q, id, secret) {
  const tok = await getToken(net, id, secret);
  const res = await net.fetch(`https://api.spotify.com/v1/search?type=track&limit=20&q=${encodeURIComponent(q)}`, { headers: { Authorization: `Bearer ${tok}` } });
  if (!res.ok) throw new Error(`Spotify: HTTP ${res.status}`);
  const j = await res.json();
  return ((j.tracks && j.tracks.items) || []).map((t) => trackOf(t));
}

/** open.spotify.com/(intl-xx/)track|album|playlist/<id> */
function parseLink(url) {
  const m = /open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|album|playlist)\/([A-Za-z0-9]+)/.exec(url);
  return m ? { type: m[1], id: m[2] } : null;
}

async function resolve(net, url, id, secret) {
  const link = parseLink(url);
  if (!link) return null;
  if (id && secret) {
    try {
      const tok = await getToken(net, id, secret);
      const get = async (u) => {
        const r = await net.fetch(u, { headers: { Authorization: `Bearer ${tok}` } });
        if (!r.ok) throw new Error(`Spotify: HTTP ${r.status}`);
        return r.json();
      };
      if (link.type === 'track') return { title: '', items: [trackOf(await get(`https://api.spotify.com/v1/tracks/${link.id}`))] };
      if (link.type === 'album') {
        const a = await get(`https://api.spotify.com/v1/albums/${link.id}`);
        return { title: a.name, items: a.tracks.items.map((t) => trackOf(t, a)) };
      }
      const pl = await get(`https://api.spotify.com/v1/playlists/${link.id}`);
      const items = [];
      let page = pl.tracks;
      while (page) {
        for (const it of page.items) if (it.track && it.track.id) items.push(trackOf(it.track));
        page = page.next && items.length < 1000 ? await get(page.next) : null;
      }
      return { title: pl.name, items };
    } catch {
      // weiter ohne Schlüssel
    }
  }
  return resolveEmbed(net, link);
}

/** Ohne Schlüssel: die Einbett-Seite enthält Titel, Interpreten und Länge als JSON */
async function resolveEmbed(net, link) {
  const res = await net.fetch(`https://open.spotify.com/embed/${link.type}/${link.id}`, { headers: { 'User-Agent': 'Mozilla/5.0 Tuneline' } });
  if (!res.ok) throw new Error(`Spotify: HTTP ${res.status}`);
  const html = await res.text();
  const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new Error('Spotify: keine Angaben gefunden');
  const data = JSON.parse(m[1]);
  let entity = null;
  const walk = (o, depth) => {
    if (!o || typeof o !== 'object' || entity || depth > 12) return;
    if ((o.trackList && Array.isArray(o.trackList)) || (o.type === 'track' && o.name)) {
      entity = o;
      return;
    }
    for (const v of Object.values(o)) walk(v, depth + 1);
  };
  walk(data, 0);
  if (!entity) throw new Error('Spotify: keine Angaben gefunden');
  const cover = ((((entity.visualIdentity || {}).image) || [])
    .sort((a, b) => (b.maxWidth || 0) - (a.maxWidth || 0))[0] || {}).url || (((entity.coverArt || {}).sources || [])[0] || {}).url || '';
  if (entity.trackList) {
    return {
      title: entity.name || entity.title || '',
      items: entity.trackList.map((t, i) => ({
        source: 'spotify', id: (t.uri || '').split(':').pop() || String(i), title: t.title || t.name || '',
        artist: t.subtitle || '', album: link.type === 'album' ? entity.name || '' : '', duration: (t.duration || 0) / 1000,
        cover: link.type === 'album' ? cover : '', track: link.type === 'album' ? i + 1 : 0, year: 0,
      })).filter((t) => t.title),
    };
  }
  return {
    title: '',
    items: [{
      source: 'spotify', id: link.id, title: entity.name || entity.title || '', artist: (entity.artists || []).map((a) => a.name).join(', '),
      album: '', duration: (entity.duration || 0) / 1000, cover, track: 0, year: 0,
    }],
  };
}

module.exports = { search, resolve, parseLink };
