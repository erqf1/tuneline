'use strict';

// Extras für 1.2.0: Songtexte (LRCLIB), Hörverlauf für die Statistik, Discord-Status, Handy-Fernbedienung.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const crypto = require('crypto');

// ---------------------------------------------------------------- Songtexte
// LRCLIB: freie Songtext-Datenbank mit Zeitstempeln. Ergebnisse (auch „nichts gefunden“) werden zwischengespeichert.
class Lyrics {
  constructor(dir, fetcher) {
    this.dir = dir;
    this.fetch = fetcher;
  }
  file(info) {
    const key = crypto.createHash('sha1').update(`${info.artist}\u0001${info.title}\u0001${Math.round(info.duration || 0)}`.toLowerCase()).digest('hex').slice(0, 20);
    return path.join(this.dir, `${key}.json`);
  }
  async get(info) {
    const file = this.file(info);
    try {
      const c = JSON.parse(fs.readFileSync(file, 'utf8'));
      // „nichts gefunden“ nach einer Woche nochmal versuchen
      if (c.synced || c.plain || Date.now() - (c.at || 0) < 7 * 86400 * 1000) return c;
    } catch {
      // noch nicht da
    }
    const headers = { 'User-Agent': 'Tuneline (https://github.com/erqf1/tuneline)' };
    let hit = null;
    const title = String(info.title || '').replace(/\s*[([](feat|ft|with)\.?[^)\]]*[)\]]/i, '').trim();
    try {
      if (info.artist && title) {
        const q = new URLSearchParams({ artist_name: info.artist, track_name: title });
        if (info.album) q.set('album_name', info.album);
        if (info.duration) q.set('duration', String(Math.round(info.duration)));
        const r = await this.fetch(`https://lrclib.net/api/get?${q}`, { headers });
        if (r.ok) hit = await r.json();
      }
      if (!hit || (!hit.syncedLyrics && !hit.plainLyrics)) {
        const r = await this.fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(`${info.artist || ''} ${title}`.trim())}`, { headers });
        if (r.ok) {
          const list = await r.json();
          const d = info.duration || 0;
          hit = (list || []).filter((x) => x.syncedLyrics || x.plainLyrics)
            .sort((a, b) => (!!b.syncedLyrics - !!a.syncedLyrics) || (Math.abs((a.duration || 0) - d) - Math.abs((b.duration || 0) - d)))[0] || null;
          if (hit && d && Math.abs((hit.duration || 0) - d) > 12) hit = null;
        }
      }
    } catch {
      return { synced: '', plain: '', offline: true };
    }
    const out = { synced: (hit && hit.syncedLyrics) || '', plain: (hit && hit.plainLyrics) || '', at: Date.now() };
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(out));
    } catch {
      // egal
    }
    return out;
  }
}

// ---------------------------------------------------------------- Hörverlauf (für Statistik und Rückblick)
class History {
  constructor(file) {
    this.file = file;
    this.items = [];
    this.timer = null;
    try {
      this.items = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      this.items = [];
    }
  }
  add(entry) {
    this.items.push(entry);
    if (this.items.length > 200000) this.items.splice(0, this.items.length - 200000);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.save(), 2000);
  }
  save() {
    clearTimeout(this.timer);
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.items));
      fs.renameSync(`${this.file}.tmp`, this.file);
    } catch {
      // nächster Versuch beim nächsten Song
    }
  }
}

// ---------------------------------------------------------------- Discord-Status (Rich Presence über die lokale IPC-Verbindung)
class Discord {
  constructor() {
    this.sock = null;
    this.ready = false;
    this.appId = '';
    this.pending = null;
    this.retry = null;
  }
  pipes() {
    const out = [];
    for (let i = 0; i < 10; i++) {
      if (process.platform === 'win32') out.push(`\\\\?\\pipe\\discord-ipc-${i}`);
      else {
        const base = process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || process.env.TMP || '/tmp';
        out.push(path.join(base, `discord-ipc-${i}`));
        for (const sub of ['app/com.discordapp.Discord', 'snap.discord']) out.push(path.join(base, sub, `discord-ipc-${i}`));
      }
    }
    return out;
  }
  frame(op, data) {
    const json = Buffer.from(JSON.stringify(data));
    const head = Buffer.alloc(8);
    head.writeInt32LE(op, 0);
    head.writeInt32LE(json.length, 4);
    return Buffer.concat([head, json]);
  }
  connect(appId) {
    if (!appId) return;
    if (this.sock && this.appId === appId) return;
    this.close();
    this.appId = appId;
    const tryPipe = (list) => {
      if (!list.length) {
        this.retry = setTimeout(() => this.connect(this.appId), 30000);
        return;
      }
      const s = net.createConnection(list[0]);
      s.once('error', () => tryPipe(list.slice(1)));
      s.once('connect', () => {
        this.sock = s;
        s.removeAllListeners('error');
        s.on('error', () => this.drop());
        s.on('close', () => this.drop());
        s.on('data', (buf) => {
          if (buf.length >= 8 && buf.readInt32LE(0) === 1 && !this.ready) {
            this.ready = true;
            if (this.pending) this.set(this.pending);
          }
        });
        s.write(this.frame(0, { v: 1, client_id: this.appId }));
      });
    };
    tryPipe(this.pipes());
  }
  drop() {
    this.sock = null;
    this.ready = false;
    if (this.appId && !this.retry) this.retry = setTimeout(() => {
      this.retry = null;
      this.connect(this.appId);
    }, 30000);
  }
  /** a: { title, artist, album, start, end } oder null zum Entfernen */
  set(a) {
    this.pending = a;
    if (!this.sock || !this.ready) return;
    const activity = a ? {
      type: 2, // „Hört“
      details: String(a.title || '').slice(0, 120) || 'Tuneline',
      state: String(a.artist || '').slice(0, 120) || undefined,
      timestamps: a.start ? { start: a.start, end: a.end } : undefined,
      assets: { large_text: String(a.album || 'Tuneline').slice(0, 120) },
    } : null;
    this.sock.write(this.frame(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity }, nonce: crypto.randomUUID() }));
  }
  close() {
    clearTimeout(this.retry);
    this.retry = null;
    this.appId = '';
    this.pending = null;
    if (this.sock) {
      try {
        this.sock.destroy();
      } catch {
        // egal
      }
    }
    this.sock = null;
    this.ready = false;
  }
}

// ---------------------------------------------------------------- Handy-Fernbedienung
// Kleiner Webserver im eigenen WLAN. Ohne den geheimen Schlüssel im QR-Code kommt niemand rein.
class Remote {
  constructor({ coverFile, onCommand }) {
    this.coverFile = coverFile;
    this.onCommand = onCommand;
    this.server = null;
    this.port = 0;
    this.token = crypto.randomBytes(9).toString('base64url');
    this.state = { title: '', artist: '', playing: false, time: 0, duration: 0, volume: 1, cover: '', queue: [] };
  }
  addresses() {
    const out = [];
    for (const list of Object.values(os.networkInterfaces())) {
      for (const a of list || []) {
        if (a.family === 'IPv4' && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) out.push(a.address);
      }
    }
    return out;
  }
  url() {
    const ip = this.addresses()[0];
    return ip && this.port ? `http://${ip}:${this.port}/r/${this.token}` : '';
  }
  start(page) {
    if (this.server) return Promise.resolve(this.url());
    this.page = page;
    return new Promise((resolve) => {
      const srv = http.createServer((req, res) => this.handle(req, res));
      const tryPort = (p, left) => {
        srv.once('error', () => (left ? tryPort(p + 1, left - 1) : resolve('')));
        srv.listen(p, '0.0.0.0', () => {
          this.server = srv;
          this.port = p;
          resolve(this.url());
        });
      };
      tryPort(47821, 10);
    });
  }
  stop() {
    if (this.server) this.server.close();
    this.server = null;
    this.port = 0;
  }
  handle(req, res) {
    const u = new URL(req.url, 'http://x');
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts[0] !== 'r' || parts[1] !== this.token) {
      res.writeHead(404);
      return res.end();
    }
    const send = (code, type, body) => {
      res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      res.end(body);
    };
    const what = parts[2] || '';
    if (!what) return send(200, 'text/html; charset=utf-8', this.page);
    if (what === 'state') return send(200, 'application/json', JSON.stringify(this.state));
    if (what === 'cover') {
      const f = this.coverFile(this.state.cover);
      if (!f || !fs.existsSync(f)) return send(404, 'text/plain', '');
      return send(200, 'image/jpeg', fs.readFileSync(f));
    }
    if (what === 'cmd' && req.method === 'POST') {
      let body = '';
      req.on('data', (d) => {
        body += d;
        if (body.length > 2000) req.destroy();
      });
      req.on('end', () => {
        try {
          this.onCommand(JSON.parse(body || '{}'));
        } catch {
          // kaputte Anfrage
        }
        send(200, 'application/json', '{}');
      });
      return undefined;
    }
    return send(404, 'text/plain', '');
  }
}

module.exports = { Lyrics, History, Discord, Remote };
