'use strict';

// Tuneline-Bot für Discord: spielt Songs aus der Tuneline-Bibliothek, von YouTube, Spotify-Links (Ton von YouTube)
// und SoundCloud im Sprachkanal – oder hört genau mit, was Tuneline gerade spielt (Sync).
// Wird mit esbuild nach src/dist/bot.js gebündelt; nur @snazzah/davey (Ende-zu-Ende-Verschlüsselung) bleibt außen.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const {
  Client, GatewayIntentBits, Events, ActivityType, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  AttachmentBuilder, ApplicationCommandOptionType, ChannelType, PermissionFlagsBits,
} = require('discord.js');
const {
  joinVoiceChannel, createAudioPlayer, createAudioResource, AudioPlayerStatus, StreamType, VoiceConnectionStatus,
  entersState, getVoiceConnection, NoSubscriberBehavior,
} = require('@discordjs/voice');

const PERMS = PermissionFlagsBits.ViewChannel | PermissionFlagsBits.Connect | PermissionFlagsBits.Speak | PermissionFlagsBits.SendMessages | PermissionFlagsBits.EmbedLinks | PermissionFlagsBits.AttachFiles;
const GREEN = 0x84cc16;
const de = (en, d) => ({ description: en, description_localizations: { de: d } });

const PLAY_HINT = de('Type a song name, artist or link (YouTube, Spotify, SoundCloud, playlist or media link)', 'Songname, Interpret oder Link (YouTube, Spotify, SoundCloud, Playlist oder Medien-Link)');
const FILTERS = [['off', 'aus', 'none'], ['bass boost', 'Bassboost', 'bassboost'], ['nightcore', 'Nightcore', 'nightcore'], ['slowed + reverb', 'Slowed + Reverb', 'slowed'],
  ['vaporwave', 'Vaporwave', 'vaporwave'], ['8D', '8D', '8d'], ['like Tuneline', 'wie in Tuneline', 'auto']];
const COMMANDS = [
  { name: 'play', ...de('Play a song, playlist or link', 'Song, Playlist oder Link abspielen'),
    options: [{ name: 'query', type: ApplicationCommandOptionType.String, required: true, autocomplete: true, ...PLAY_HINT }] },
  { name: 'playnext', ...de('Play a song right after the current one', 'Song direkt nach dem aktuellen spielen'),
    options: [{ name: 'query', type: ApplicationCommandOptionType.String, required: true, autocomplete: true, ...PLAY_HINT }] },
  { name: 'library', ...de('Play a song from the Tuneline library', 'Song aus der Tuneline-Bibliothek abspielen'),
    options: [{ name: 'song', type: ApplicationCommandOptionType.String, required: true, autocomplete: true, ...de('Title or artist', 'Titel oder Interpret') }] },
  { name: 'playlist', ...de('Play a Tuneline playlist', 'Tuneline-Playlist abspielen'),
    options: [{ name: 'name', type: ApplicationCommandOptionType.String, required: true, autocomplete: true, ...de('Playlist', 'Playlist') },
      { name: 'shuffle', type: ApplicationCommandOptionType.Boolean, required: false, ...de('Shuffle', 'Gemischt') }] },
  { name: 'sync', ...de('Play along with whatever Tuneline is playing right now', 'Genau das mitspielen, was gerade in Tuneline läuft') },
  { name: 'skip', ...de('Next song', 'Nächster Song') },
  { name: 'skipto', ...de('Jump to a song in the queue', 'Zu einem Song in der Warteschlange springen'),
    options: [{ name: 'position', type: ApplicationCommandOptionType.Integer, required: true, min_value: 1, ...de('Position in /queue', 'Nummer aus /queue') }] },
  { name: 'previous', ...de('Previous song', 'Vorheriger Song') },
  { name: 'pause', ...de('Pause', 'Pause') },
  { name: 'resume', ...de('Resume', 'Weiter abspielen') },
  { name: 'stop', ...de('Stop and clear the queue', 'Anhalten und Warteschlange leeren') },
  { name: 'seek', ...de('Jump to a position, e.g. 1:30', 'An eine Stelle springen, z. B. 1:30'),
    options: [{ name: 'time', type: ApplicationCommandOptionType.String, required: true, ...de('Time like 1:30 or 90', 'Zeit wie 1:30 oder 90') }] },
  { name: 'queue', ...de('Show the queue', 'Warteschlange zeigen') },
  { name: 'clear', ...de('Clear the upcoming songs', 'Kommende Songs löschen') },
  { name: 'nowplaying', ...de('Show the current song', 'Aktuellen Song zeigen') },
  { name: 'lyrics', ...de('Lyrics of the current song', 'Songtext zum aktuellen Song') },
  { name: 'volume', ...de('Set the volume', 'Lautstärke setzen'),
    options: [{ name: 'percent', type: ApplicationCommandOptionType.Integer, required: true, min_value: 0, max_value: 300, ...de('0 to 300', '0 bis 300') }] },
  { name: 'filter', ...de('Audio filter: bass boost, nightcore, slowed + reverb …', 'Klangfilter: Bassboost, Nightcore, Slowed + Reverb …'),
    options: [{ name: 'filter', type: ApplicationCommandOptionType.String, required: true, ...de('Filter', 'Filter'),
      choices: FILTERS.map(([en, d, value]) => ({ name: en, name_localizations: { de: d }, value })) }] },
  { name: 'shuffle', ...de('Shuffle the queue', 'Warteschlange mischen') },
  { name: 'loop', ...de('Repeat', 'Wiederholen'),
    options: [{ name: 'mode', type: ApplicationCommandOptionType.String, required: true, ...de('Mode', 'Modus'),
      choices: [{ name: 'off', name_localizations: { de: 'aus' }, value: 'off' }, { name: 'song', value: 'one' }, { name: 'queue', name_localizations: { de: 'Warteschlange' }, value: 'all' }] }] },
  { name: 'autoplay', ...de('Keep playing similar songs when the queue ends', 'Passende Songs weiterspielen, wenn die Warteschlange leer ist') },
  { name: '247', ...de('Stay in the voice channel, even when it is empty', 'Im Sprachkanal bleiben, auch wenn er leer ist') },
  { name: 'remove', ...de('Remove a song from the queue', 'Song aus der Warteschlange entfernen'),
    options: [{ name: 'position', type: ApplicationCommandOptionType.Integer, required: true, min_value: 1, ...de('Position in /queue', 'Nummer aus /queue') }] },
  { name: 'join', ...de('Join your voice channel', 'Deinem Sprachkanal beitreten') },
  { name: 'leave', ...de('Leave the voice channel', 'Sprachkanal verlassen') },
];
const EQ_FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const PITCH = { nightcore: 1.25, slowed: 0.82, vaporwave: 0.8 };
const FILTER_NAME = Object.fromEntries(FILTERS.map(([en, d, v]) => [v, [d, en]]));

const fmt = (sec) => {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
};
const bar = (pos, dur, n = 16) => {
  if (!dur) return '';
  const k = Math.max(0, Math.min(n - 1, Math.round((pos / dur) * (n - 1))));
  return `${'▬'.repeat(k)}🔘${'▬'.repeat(n - 1 - k)}`;
};
const shuffled = (a) => {
  const b = a.slice();
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
};
const uid = () => Math.random().toString(36).slice(2, 10);
const ys = require('../src/ytsearch.js');
const parseSeek = (v) => {
  const t = String(v || '').trim();
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
  const p = t.split(':').map(Number);
  return p.some((x) => !Number.isFinite(x)) ? NaN : p.reduce((n, x) => n * 60 + x, 0);
};
const ytId = (u) => (/(?:v=|youtu\.be\/|shorts\/)([\w-]{11})/.exec(String(u || '')) || [])[1] || '';

class TuneBot {
  /**
   * deps: { ffmpeg(), ytdlp() -> Promise<bin>, spotify: { parseLink, resolve(url) }, library() -> { songs, playlists },
   *         coverFile(name), onState(state), lang }
   */
  constructor(deps) {
    this.d = deps;
    this.client = null;
    this.status = 'off';
    this.error = '';
    this.sessions = new Map();
    this.log = [];
    this.lastSync = null;
    this.fx = null; // Equalizer, Effekt, Tempo, Lautstärke aus Tuneline
    this.pushTimer = null;
    this.tick = null;
    this.streams = new Map(); // Video-Adresse -> { stream, headers, at, ... } (Stream-Links halten Stunden)
    this.pending = new Map();
    this.picks = new Map(); // Treffer aus den Vorschlägen (Video-ID -> Angaben)
  }
  fetch(u, o) {
    return this.d.fetch ? this.d.fetch(u, o) : globalThis.fetch(u, o);
  }

  // ---------------------------------------------------------------- Start und Stopp
  async start(token) {
    await this.stop();
    if (!token) return this.setStatus('error', 'noToken');
    this.setStatus('connecting');
    const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
    this.client = client;
    client.once(Events.ClientReady, async () => {
      this.setStatus('online');
      this.note('ready', client.user.username);
      client.user.setPresence({ activities: [{ name: '/play', type: ActivityType.Listening }], status: 'online' });
      for (const g of client.guilds.cache.values()) await this.register(g);
      this.push();
    });
    client.on(Events.GuildCreate, (g) => {
      this.register(g);
      this.push();
    });
    client.on(Events.GuildDelete, () => this.push());
    client.on(Events.VoiceStateUpdate, (a, b) => this.onVoice(a, b));
    client.on(Events.InteractionCreate, (i) => this.onInteraction(i).catch((e) => this.note('error', String(e.message || e))));
    client.on(Events.Error, (e) => this.note('error', String(e.message || e)));
    try {
      await client.login(token);
    } catch (e) {
      this.client = null;
      const msg = String(e.code || e.message || e);
      this.setStatus('error', /TokenInvalid|401/i.test(msg) ? 'badToken' : /intent/i.test(msg) ? 'intents' : msg);
      return;
    }
    clearInterval(this.tick);
    this.tick = setInterval(() => this.everySecond(), 1000);
  }
  async stop() {
    clearInterval(this.tick);
    this.tick = null;
    for (const s of this.sessions.values()) this.destroySession(s);
    this.sessions.clear();
    if (this.client) {
      const c = this.client;
      this.client = null;
      try {
        await c.destroy();
      } catch {
        // egal
      }
    }
    this.setStatus('off');
  }
  setStatus(st, err = '') {
    this.status = st;
    this.error = err;
    this.push();
  }
  async register(guild) {
    try {
      await guild.commands.set(COMMANDS);
    } catch (e) {
      this.note('error', `${guild.name}: ${e.message}`);
    }
  }
  inviteUrl() {
    const id = this.client && this.client.user ? this.client.user.id : '';
    return id ? `https://discord.com/oauth2/authorize?client_id=${id}&permissions=${PERMS}&scope=bot%20applications.commands` : '';
  }

  // ---------------------------------------------------------------- Sitzungen (eine pro Server)
  session(guildId, create = true) {
    let s = this.sessions.get(guildId);
    if (!s && create) {
      s = { guildId, channelId: null, textId: null, queue: [], index: -1, loop: 'off', mode: 'queue', volume: 1, paused: false,
        player: null, ff: null, startedAt: 0, offset: 0, rate: 1, current: null, npMsg: null, npAt: 0, history: [], filter: null,
        autoplay: false, stay: !!this.d.stay, loading: false, fxKey: '' };
      const player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Pause } });
      player.on(AudioPlayerStatus.Idle, () => this.onIdle(s));
      player.on('error', (e) => {
        this.note('error', `${s.current ? s.current.title : ''}: ${e.message}`);
      });
      s.player = player;
      this.sessions.set(guildId, s);
    }
    return s;
  }
  destroySession(s) {
    this.killFf(s);
    try {
      s.player.stop(true);
    } catch {
      // egal
    }
    const c = getVoiceConnection(s.guildId);
    if (c) c.destroy();
    s.channelId = null;
  }
  async join(guildId, channelId) {
    const guild = this.client.guilds.cache.get(guildId);
    const ch = guild && guild.channels.cache.get(channelId);
    if (!ch || (ch.type !== ChannelType.GuildVoice && ch.type !== ChannelType.GuildStageVoice)) throw new Error('noChannel');
    const s = this.session(guildId);
    let c = getVoiceConnection(guildId);
    if (!c || s.channelId !== channelId) {
      c = joinVoiceChannel({ channelId, guildId, adapterCreator: guild.voiceAdapterCreator, selfDeaf: true });
      c.on(VoiceConnectionStatus.Disconnected, async () => {
        try {
          await Promise.race([entersState(c, VoiceConnectionStatus.Signalling, 5000), entersState(c, VoiceConnectionStatus.Connecting, 5000)]);
        } catch {
          c.destroy();
          s.channelId = null;
          this.push();
        }
      });
      await entersState(c, VoiceConnectionStatus.Ready, 20000);
      c.subscribe(s.player);
      s.channelId = channelId;
      this.note('join', ch.name);
    }
    this.push();
    return s;
  }
  leave(guildId) {
    const s = this.session(guildId, false);
    if (!s) return;
    this.destroySession(s);
    s.current = null;
    this.push();
  }
  onVoice(a, b) {
    // Allein im Kanal? Nach zwei Minuten raus – außer 24/7 ist an.
    const s = this.session((b || a).guild.id, false);
    if (s && s.channelId) {
      const ch = (b || a).guild.channels.cache.get(s.channelId);
      const humans = ch ? ch.members.filter((m) => !m.user.bot).size : 0;
      clearTimeout(s.aloneTimer);
      if (!humans && !s.stay) s.aloneTimer = setTimeout(() => this.leave(s.guildId), 120000);
    }
    if (b && this.client && b.id === this.client.user.id && !b.channelId && s) {
      s.channelId = null;
    }
    this.push();
  }

  // ---------------------------------------------------------------- Songs finden
  /** Track aus einem Suchtreffer (Angaben sofort, Stream erst kurz vor dem Abspielen) */
  videoTrack(v, requester) {
    const { artist, title } = ys.split(v);
    return { id: uid(), kind: 'url', url: v.url, vid: v.id, title, artist, duration: v.duration || 0, cover: v.cover || '', requester };
  }
  async resolve(query, requester) {
    const q = String(query || '').trim();
    if (!q) return { tracks: [] };
    // aus den Vorschlägen gewählt
    if (/^yt:[\w-]{11}$/.test(q)) {
      const v = this.picks.get(q.slice(3));
      if (v) return { title: '', tracks: [this.videoTrack(v, requester)] };
      const t = await this.ytTrack(`https://www.youtube.com/watch?v=${q.slice(3)}`);
      return { title: '', tracks: [{ ...t, requester }] };
    }
    const list = /^ytpl:([\w-]+)$/.exec(q);
    const url = list ? `https://www.youtube.com/playlist?list=${list[1]}` : q;
    if (this.d.spotify && this.d.spotify.parseLink(url)) {
      const r = await this.d.spotify.resolve(url);
      return { title: r.title, tracks: r.items.map((it) => ({ id: uid(), kind: 'search', query: `${it.artist} - ${it.title}`, title: it.title, artist: it.artist, duration: it.duration || 0, cover: it.cover || '', requester })) };
    }
    const bin = await this.d.ytdlp();
    if (/^https?:\/\//i.test(url) && /[?&]list=|\/sets\/|\/playlist/i.test(url) && !/[?&]list=RD/.test(url)) {
      const j = await this.ytJson(bin, ['--flat-playlist', '-J', url]);
      const entries = (j.entries || []).filter((e) => e && (e.url || e.id));
      return { title: j.title || '', tracks: entries.map((e) => ({ id: uid(), kind: 'url', url: e.url && /^https?:/.test(e.url) ? e.url : `https://www.youtube.com/watch?v=${e.id}`, vid: e.id || '', title: e.title || '', artist: e.uploader || e.channel || '', duration: e.duration || 0, cover: (e.thumbnails && e.thumbnails.length ? e.thumbnails[e.thumbnails.length - 1].url : ''), requester })) };
    }
    if (/^https?:\/\//i.test(url)) {
      const t = await this.ytTrack(url);
      return { title: '', tracks: [{ ...t, requester }] };
    }
    // Text: eigene Suche bevorzugt die normale Song-Version; Let's Plays usw. nur im Notfall
    const v = await ys.best(q, { fetchImpl: (u, o) => this.fetch(u, o) }).catch(() => null);
    if (v) return { title: '', tracks: [this.videoTrack(v, requester)] };
    const t = await this.ytTrack(`ytsearch1:${q}`);
    return { title: '', tracks: [{ ...t, requester }] };
  }
  ytJson(bin, args) {
    const cookies = this.d.cookies ? this.d.cookies() : '';
    const extra = cookies && fs.existsSync(cookies) ? ['--cookies', cookies] : [];
    return new Promise((resolve, reject) => {
      const p = spawn(bin, ['--no-warnings', '--ignore-config', ...extra, ...args], { windowsHide: true });
      let out = '', err = '';
      p.stdout.on('data', (d) => (out += d));
      p.stderr.on('data', (d) => (err = (err + d).slice(-2000)));
      p.on('error', reject);
      p.on('close', (code) => {
        if (code !== 0) return reject(new Error(err.trim().split('\n').pop() || `yt-dlp ${code}`));
        try {
          const lines = out.trim().split('\n');
          resolve(JSON.parse(lines[lines.length - 1]));
        } catch (e) {
          reject(e);
        }
      });
    });
  }
  /** Stream-Adresse für ein Video – zwischengespeichert, gleichzeitige Anfragen teilen sich einen yt-dlp-Lauf */
  stream(url) {
    const c = this.streams.get(url);
    if (c && Date.now() - c.at < 3 * 3600e3) return Promise.resolve(c);
    if (this.pending.has(url)) return this.pending.get(url);
    const p = (async () => {
      const bin = await this.d.ytdlp();
      // Opus zuerst: passt direkt zu Discord und ist meist die kleinste Datei
      const j = await this.ytJson(bin, ['-f', 'bestaudio[acodec=opus]/bestaudio/best', '--no-playlist', '-j', url]);
      const info = j.entries ? j.entries[0] : j;
      if (!info || !info.url) throw new Error('notFound');
      const out = { stream: info.url, headers: info.http_headers || null, at: Date.now(), url: info.webpage_url || url, vid: info.id || '',
        title: info.track || info.title || '', artist: info.artist || info.uploader || info.channel || '', duration: info.duration || 0, cover: info.thumbnail || '' };
      this.streams.set(url, out);
      if (out.url !== url) this.streams.set(out.url, out);
      if (this.streams.size > 400) this.streams.delete(this.streams.keys().next().value);
      return out;
    })();
    this.pending.set(url, p);
    p.finally(() => this.pending.delete(url)).catch(() => {});
    return p;
  }
  /** Ein Video/Track mit Stream-Adresse */
  async ytTrack(target) {
    let info;
    if (/^ytsearch/.test(target)) {
      const bin = await this.d.ytdlp();
      const j = await this.ytJson(bin, ['-f', 'bestaudio[acodec=opus]/bestaudio/best', '--no-playlist', '-j', target]);
      const x = j.entries ? j.entries[0] : j;
      if (!x) throw new Error('notFound');
      info = { stream: x.url, headers: x.http_headers || null, at: Date.now(), url: x.webpage_url || target, vid: x.id || '', title: x.track || x.title || '', artist: x.artist || x.uploader || x.channel || '', duration: x.duration || 0, cover: x.thumbnail || '' };
      this.streams.set(info.url, info);
    } else info = await this.stream(target);
    return { id: uid(), kind: 'url', url: info.url, vid: info.vid, stream: info.stream, streamAt: info.at, headers: info.headers, title: info.title, artist: info.artist, duration: info.duration, cover: info.cover };
  }
  /** Track spielbereit machen: Suche auflösen und Stream holen (auch fürs Vorladen des nächsten Songs) */
  async ready(tr) {
    if (tr.kind === 'local') return tr;
    let t = tr;
    if (t.kind === 'search') {
      const v = await ys.best(t.query, { fetchImpl: (u, o) => this.fetch(u, o), expect: { duration: t.duration, artist: t.artist } }).catch(() => null);
      if (v) t = { ...t, kind: 'url', url: v.url, vid: v.id, cover: t.cover || v.cover, duration: t.duration || v.duration };
      else {
        const r = await this.ytTrack(`ytsearch1:${t.query}`);
        t = { ...t, kind: 'url', url: r.url, vid: r.vid, stream: r.stream, streamAt: r.streamAt, headers: r.headers, cover: t.cover || r.cover, duration: t.duration || r.duration };
      }
    }
    if (!t.stream || Date.now() - (t.streamAt || 0) > 3 * 3600e3) {
      const st = await this.stream(t.url);
      t = { ...t, stream: st.stream, headers: st.headers, streamAt: st.at, vid: t.vid || st.vid, title: t.title || st.title, artist: t.artist || st.artist, duration: t.duration || st.duration, cover: t.cover || st.cover };
    }
    return t;
  }
  /** Nächsten Song schon im Hintergrund vorbereiten – dann geht es ohne Pause weiter */
  prefetch(s) {
    const n = s.index + 1 < s.queue.length ? s.index + 1 : s.loop === 'all' ? 0 : -1;
    const tr = s.queue[n];
    if (!tr || tr.kind === 'local' || (tr.stream && Date.now() - (tr.streamAt || 0) < 3 * 3600e3)) return;
    this.ready(tr).then((r) => {
      const k = s.queue.findIndex((x) => x.id === tr.id);
      if (k >= 0) s.queue[k] = r;
    }).catch(() => {});
  }
  localTrack(song, requester) {
    return { id: uid(), kind: 'local', path: song.path, title: song.title || path.basename(song.path, path.extname(song.path)), artist: song.artist || '', duration: song.duration || 0, coverFile: song.cover ? this.d.coverFile(song.cover) : '', cover: song.cover ? `tune://app/cover/${path.basename(song.cover)}` : '', requester };
  }

  // ---------------------------------------------------------------- Abspielen
  killFf(s) {
    if (s.ff) {
      try {
        s.ff.kill('SIGKILL');
      } catch {
        // egal
      }
      s.ff = null;
    }
  }
  async playIndex(s, i, offset = 0) {
    if (i < 0 || i >= s.queue.length) {
      s.current = null;
      s.index = s.queue.length ? s.queue.length - 1 : -1;
      this.killFf(s);
      s.player.stop(true);
      this.updateNp(s, true);
      this.push();
      return;
    }
    s.index = i;
    const tr0 = s.queue[i];
    let tr = tr0;
    s.loading = true;
    this.push();
    try {
      tr = await this.ready(tr0);
      const k = s.queue.findIndex((x) => x.id === tr0.id);
      if (k >= 0) s.queue[k] = tr;
    } catch (e) {
      s.loading = false;
      this.note('error', `${tr0.title || tr0.query}: ${e.message}`);
      if (s.index !== i) return;
      return this.playIndex(s, i + 1);
    }
    s.loading = false;
    if (s.index !== i) return; // inzwischen übersprungen
    this.startStream(s, tr, offset);
    s.current = tr;
    s.paused = false;
    s.history.unshift({ title: tr.title, artist: tr.artist, requester: tr.requester || '', at: Date.now(), vid: tr.vid || ytId(tr.url) });
    s.history.length = Math.min(s.history.length, 30);
    this.updateNp(s, true);
    this.push();
    this.prefetch(s);
  }
  /** Equalizer, Effekt, Tempo und Lautstärke für diese Sitzung (Filter aus /filter gehen vor Tuneline) */
  fxFor(s) {
    const t = this.fx || {};
    // Im Sync bestimmt Tuneline Tempo und Tonhöhe (sonst laufen beide auseinander); Bassboost und 8D gehen immer
    const own = s.filter && s.filter !== 'auto' && !(s.mode === 'sync' && (PITCH[s.filter] || s.filter === 'none'));
    const effect = own ? s.filter : (t.effect || 'none');
    const pitch = PITCH[effect] || 1;
    const tempo = pitch === 1 ? Math.max(0.5, Math.min(2, Number(t.rate) || 1)) : 1;
    // Lautstärke von Tuneline nur im Sync (eigene Warteschlange: /volume)
    const v = s.mode === 'sync' && t.volume != null ? (t.muted ? 0 : t.volume <= 1 ? t.volume * t.volume : 1 + (t.volume - 1) * 2.5) : 1;
    return { eq: Array.isArray(t.eq) && t.eq.some((g) => g) ? t.eq.slice(0, 10) : null, effect, pitch, tempo, normalize: !!t.normalize, gain: v * s.volume };
  }
  audioFilter(s) {
    const f = this.fxFor(s);
    const a = ['aresample=48000'];
    if (f.eq) {
      const peak = Math.max(0, ...f.eq);
      if (peak) a.push(`volume=${(-peak * 0.75).toFixed(1)}dB`);
      f.eq.forEach((g, i) => {
        if (!g) return;
        const fr = EQ_FREQS[i];
        a.push(i === 0 ? `lowshelf=f=${fr}:g=${g}` : i === EQ_FREQS.length - 1 ? `highshelf=f=${fr}:g=${g}` : `equalizer=f=${fr}:t=q:w=1.1:g=${g}`);
      });
    }
    if (f.effect === 'bassboost') a.push('bass=g=8:f=110:w=0.6');
    if (f.pitch !== 1) a.push(`asetrate=${Math.round(48000 * f.pitch)}`, 'aresample=48000');
    else if (Math.abs(f.tempo - 1) > 0.001) a.push(`atempo=${f.tempo.toFixed(3)}`);
    if (f.effect === 'slowed') a.push('aecho=0.8:0.88:60|110|170|240:0.35|0.27|0.2|0.13');
    if (f.effect === '8d') a.push('apulsator=hz=0.08');
    if (f.normalize) a.push('acompressor=threshold=0.08:ratio=4:attack=10:release=300:knee=4', 'volume=1.5');
    if (f.gain > 1) {
      const over = Math.min(2, f.gain - 1);
      a.push(`acompressor=threshold=${Math.pow(10, (-6 - over * 9) / 20).toFixed(3)}:ratio=${(1 + over * 1.5).toFixed(2)}:attack=5:release=250:knee=3`);
    }
    a.push(`volume=${f.gain.toFixed(3)}`);
    if (f.gain > 1 || f.eq || f.normalize || f.effect === 'bassboost') a.push('alimiter=limit=0.95:level=false');
    return { af: a.join(','), rate: f.pitch !== 1 ? f.pitch : f.tempo, key: JSON.stringify(f) };
  }
  startStream(s, tr, offset = 0) {
    this.killFf(s);
    const local = tr.kind === 'local';
    // Streams: kurz prüfen und sofort los (spart beim Start spürbar Zeit)
    const input = local ? ['-i', tr.path] : ['-probesize', '128k', '-analyzeduration', '0', '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5',
      ...(tr.headers && tr.headers['User-Agent'] ? ['-user_agent', tr.headers['User-Agent']] : []), '-i', tr.stream];
    const { af, rate, key } = this.audioFilter(s);
    const args = ['-hide_banner', '-loglevel', 'error', ...(offset > 0.5 ? ['-ss', String(offset)] : []), ...input,
      '-vn', '-af', af, '-c:a', 'libopus', '-b:a', '160k', '-ar', '48000', '-ac', '2', '-f', 'ogg', 'pipe:1'];
    const ff = spawn(this.d.ffmpeg(), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    ff.stderr.on('data', (d) => {
      const m = String(d).trim();
      if (m && !/Broken pipe|Conversion failed|Error muxing|EOF|Error writing trailer|Invalid argument/i.test(m)) this.note('error', m.split('\n').pop().slice(0, 200));
    });
    ff.on('error', (e) => this.note('error', e.message));
    s.ff = ff;
    const res = createAudioResource(ff.stdout, { inputType: StreamType.OggOpus, metadata: tr.id });
    s.player.play(res);
    s.startedAt = Date.now();
    s.offset = offset;
    s.rate = rate;
    s.fxKey = key;
  }
  /** Stelle im Song (Quelle) – mit Tempo/Nightcore läuft die Zeit schneller oder langsamer */
  elapsed(s) {
    if (!s.current) return 0;
    return s.paused ? s.offset : s.offset + ((Date.now() - s.startedAt) / 1000) * (s.rate || 1);
  }
  /** Klang geändert: an der aktuellen Stelle mit den neuen Filtern weiter */
  refreshFx(s) {
    if (!s.current) return;
    const { key } = this.audioFilter(s);
    if (key === s.fxKey) return;
    if (s.paused) {
      s.fxKey = '';
      return;
    }
    this.startStream(s, s.current, this.elapsed(s));
    this.push();
  }
  setFx(fx) {
    this.fx = fx || null;
    clearTimeout(this.fxTimer);
    // Regler werden gezogen: kurz warten, sonst startet FFmpeg ständig neu
    this.fxTimer = setTimeout(() => {
      for (const s of this.sessions.values()) this.refreshFx(s);
    }, 350);
  }
  async onIdle(s) {
    if (s.mode === 'sync') return; // Tuneline sagt, was als Nächstes kommt
    if (!s.current) return;
    if (s.loop === 'one') return this.playIndex(s, s.index);
    if (s.index + 1 < s.queue.length) return this.playIndex(s, s.index + 1);
    if (s.loop === 'all' && s.queue.length) return this.playIndex(s, 0);
    if (s.autoplay && (await this.addAutoplay(s))) return this.playIndex(s, s.index + 1);
    s.current = null;
    this.updateNp(s, true);
    this.push();
    return undefined;
  }
  /** Autoplay: passende Songs zum letzten (YouTube-Mix), ohne die gerade gehörten */
  async addAutoplay(s) {
    const last = s.current || s.queue[s.index];
    if (!last) return false;
    try {
      let vid = last.vid || ytId(last.url);
      if (!vid) {
        const v = await ys.best(`${last.artist || ''} ${last.title || ''}`.trim(), { fetchImpl: (u, o) => this.fetch(u, o), expect: { duration: last.duration } });
        vid = v ? v.id : '';
      }
      if (!vid) return false;
      const recent = s.history.map((x) => x.vid).filter(Boolean);
      const list = await ys.related(vid, { fetchImpl: (u, o) => this.fetch(u, o), exclude: recent });
      if (!list.length) return false;
      const pick = list.slice(0, 3).map((v) => this.videoTrack(v, 'Autoplay'));
      s.queue.push(...pick);
      this.note('play', `Autoplay: ${pick[0].title}`);
      return true;
    } catch (e) {
      this.note('error', `Autoplay: ${e.message}`);
      return false;
    }
  }
  pause(s) {
    if (!s.current || s.paused) return;
    s.offset = this.elapsed(s);
    s.player.pause();
    s.paused = true;
    this.updateNp(s);
    this.push();
  }
  resume(s) {
    if (!s.current || !s.paused) return;
    // Klang wurde in der Pause geändert: neu starten statt fortsetzen
    if (!s.fxKey || this.audioFilter(s).key !== s.fxKey) this.startStream(s, s.current, s.offset);
    else {
      s.player.unpause();
      s.startedAt = Date.now();
    }
    s.paused = false;
    this.updateNp(s);
    this.push();
  }
  setVolume(s, v) {
    s.volume = Math.max(0, Math.min(3, v));
    // Lautstärke steckt im FFmpeg-Filter: an der aktuellen Stelle neu starten
    if (s.current && !s.paused) this.startStream(s, s.current, this.elapsed(s));
    this.push();
  }
  setFilter(s, f) {
    s.filter = f === 'auto' ? null : f;
    this.refreshFx(s);
    this.updateNp(s);
    this.push();
  }
  async enqueue(s, tracks, { now = false, next = false } = {}) {
    if (s.mode === 'sync') {
      s.mode = 'queue';
      s.current = null;
    }
    if (now) {
      s.queue.splice(s.index + 1, 0, ...tracks);
      await this.playIndex(s, s.index + 1);
    } else if (next) {
      s.queue.splice(s.index + 1, 0, ...tracks);
      if (!s.current) await this.playIndex(s, s.index + 1);
      else this.prefetch(s);
    } else {
      s.queue.push(...tracks);
      if (!s.current && !s.loading) await this.playIndex(s, s.queue.length - tracks.length);
      else this.prefetch(s);
    }
    this.push();
  }

  // ---------------------------------------------------------------- Sync mit Tuneline
  /** Tuneline meldet, was es spielt: { path, time, playing, title, artist, duration, cover } */
  sync(st) {
    if (st && st.fx) this.setFx(st.fx);
    this.lastSync = st && st.path ? { ...st, at: Date.now() } : null;
    for (const s of this.sessions.values()) if (s.mode === 'sync' && s.channelId) this.applySync(s);
  }
  applySync(s) {
    const st = this.lastSync;
    if (!st) {
      if (s.current) {
        this.killFf(s);
        s.player.stop(true);
        s.current = null;
        this.push();
      }
      return;
    }
    const r = st.fx ? PITCH[st.fx.effect] || Number(st.fx.rate) || 1 : 1;
    const pos = st.time + (st.playing ? ((Date.now() - st.at) / 1000) * r : 0);
    const same = s.current && s.current.kind === 'local' && s.current.path === st.path;
    if (!same) {
      const song = (this.d.library().songs || []).find((x) => x.path === st.path) || { path: st.path, title: st.title, artist: st.artist, duration: st.duration };
      const tr = this.localTrack(song, 'Tuneline');
      s.queue = [tr];
      s.index = 0;
      s.current = tr;
      this.startStream(s, tr, pos);
      s.paused = false;
      if (!st.playing) this.pause(s);
      this.updateNp(s, true);
    } else if (Math.abs(this.elapsed(s) - pos) > 1.5) {
      this.startStream(s, s.current, pos);
      s.paused = false;
      if (!st.playing) this.pause(s);
    } else if (st.playing && s.paused) this.resume(s);
    else if (!st.playing && !s.paused) this.pause(s);
    this.push();
  }
  startSync(s) {
    s.mode = 'sync';
    s.current = null;
    this.killFf(s);
    s.player.stop(true);
    this.applySync(s);
    this.push();
  }

  // ---------------------------------------------------------------- Discord: Befehle und Knöpfe
  async onInteraction(i) {
    if (i.isAutocomplete()) return this.autocomplete(i);
    if (i.isButton() && i.customId.startsWith('tlq:')) return this.onQueuePage(i);
    if (i.isButton() && i.customId.startsWith('tl:')) return this.onButton(i);
    if (!i.isChatInputCommand() || !i.guildId) return;
    const s = this.session(i.guildId);
    this.moveText(s, i.channelId);
    const who = i.member && i.member.displayName ? i.member.displayName : i.user.username;
    const userVoice = i.member && i.member.voice ? i.member.voice.channelId : null;
    const ensureVoice = async () => {
      if (s.channelId) return true;
      if (!userVoice) {
        await i.reply({ content: this.tr('needVoice'), flags: 64 });
        return false;
      }
      await this.join(i.guildId, userVoice);
      return true;
    };
    // Antworten sieht nur, wer gefragt hat – im Kanal bleibt nur das eine Player-Panel, das sich selbst aktualisiert
    const ok = (text) => (i.deferred || i.replied ? i.editReply({ content: text }) : i.reply({ content: text, flags: 64 }));
    const need = () => {
      if (s.current) return true;
      ok(this.tr('nothing'));
      return false;
    };
    switch (i.commandName) {
      case 'play':
      case 'playnext': {
        await i.deferReply({ flags: 64 });
        if (!(s.channelId || userVoice)) return i.editReply(this.tr('needVoice'));
        const joining = s.channelId ? null : this.join(i.guildId, userVoice);
        const r = await this.resolve(i.options.getString('query'), who).catch((e) => ({ error: e.message }));
        if (joining) await joining;
        if (r.error || !r.tracks || !r.tracks.length) return i.editReply(`❌ ${this.tr('notFound')}${r.error ? ` (${r.error.slice(0, 150)})` : ''}`);
        const wasEmpty = !s.current;
        const next = i.commandName === 'playnext';
        // nicht auf den Stream warten: sofort antworten, der Song startet gleich
        this.enqueue(s, r.tracks, { next }).catch((e) => this.note('error', e.message));
        this.note('play', `${who}: ${r.title || r.tracks[0].title}`);
        const first = r.tracks[0];
        const name = `**${first.title}**${first.artist ? ` – ${first.artist}` : ''}`;
        return i.editReply(r.tracks.length > 1 ? `📃 **${r.title || 'Playlist'}** – ${this.tr('addedN', r.tracks.length)}`
          : wasEmpty ? `▶️ ${name}` : next ? `⏭️ ${name} – ${this.tr('playsNext')}` : `➕ ${name} – ${this.tr('queuedAt', s.queue.length - s.index - 1)}`);
      }
      case 'library': {
        if (!(await ensureVoice())) return undefined;
        const v = i.options.getString('song');
        const song = (this.d.library().songs || []).find((x) => x.path === v) || this.searchLibrary(v)[0];
        if (!song) return ok(`❌ ${this.tr('notFound')}`);
        this.enqueue(s, [this.localTrack(song, who)]).catch(() => {});
        this.note('play', `${who}: ${song.title}`);
        return ok(`🎵 **${song.title || path.basename(song.path)}**`);
      }
      case 'playlist': {
        if (!(await ensureVoice())) return undefined;
        const v = i.options.getString('name');
        const lib = this.d.library();
        const pl = (lib.playlists || []).find((p) => p.id === v) || (lib.playlists || []).find((p) => p.name.toLowerCase() === String(v).toLowerCase());
        if (!pl) return ok(`❌ ${this.tr('notFound')}`);
        const byPath = new Map((lib.songs || []).map((x) => [x.path, x]));
        let tracks = pl.paths.map((p) => byPath.get(p)).filter(Boolean).map((x) => this.localTrack(x, who));
        if (i.options.getBoolean('shuffle')) tracks = shuffled(tracks);
        s.queue = s.queue.slice(0, s.index + 1);
        this.enqueue(s, tracks, { now: true }).catch(() => {});
        this.note('play', `${who}: ${pl.name}`);
        return ok(`📃 **${pl.name}** – ${this.tr('addedN', tracks.length)}`);
      }
      case 'sync': {
        if (!this.d.tuneline) return ok(`❌ ${this.tr('noSync')}`);
        if (!(await ensureVoice())) return undefined;
        this.startSync(s);
        this.note('sync', who);
        return ok(this.lastSync ? `🔗 ${this.tr('syncOn')}` : `🔗 ${this.tr('syncWaiting')}`);
      }
      case 'skip':
        if (!need()) return undefined;
        await this.control(s, 'next');
        return ok('⏭️');
      case 'skipto': {
        const k = s.index + i.options.getInteger('position');
        if (k <= s.index || k >= s.queue.length) return ok(`❌ ${this.tr('notFound')}`);
        this.control(s, 'jump', k);
        return ok(`⏭️ **${s.queue[k].title}**`);
      }
      case 'previous':
        await this.control(s, 'prev');
        return ok('⏮️');
      case 'pause':
        if (!need()) return undefined;
        if (s.mode === 'sync') await this.control(s, 'toggle');
        else this.pause(s);
        return ok('⏸️');
      case 'resume':
        if (!need()) return undefined;
        if (s.mode === 'sync') await this.control(s, 'toggle');
        else this.resume(s);
        return ok('▶️');
      case 'stop':
        await this.control(s, 'stop');
        return ok('⏹️');
      case 'seek': {
        if (!need()) return undefined;
        const t = parseSeek(i.options.getString('time'));
        if (!Number.isFinite(t) || s.mode === 'sync') return ok(`❌ ${this.tr('badTime')}`);
        await this.control(s, 'seek', t);
        return ok(`⏩ \`${fmt(t)}\``);
      }
      case 'shuffle':
        await this.control(s, 'shuffle');
        return ok('🔀');
      case 'loop':
        s.loop = i.options.getString('mode');
        this.updateNp(s);
        this.push();
        return ok(s.loop === 'off' ? '➡️' : s.loop === 'one' ? '🔂' : '🔁');
      case 'autoplay':
        s.autoplay = !s.autoplay;
        this.updateNp(s);
        this.push();
        return ok(`✨ Autoplay ${s.autoplay ? this.tr('on') : this.tr('off')}`);
      case '247':
        s.stay = !s.stay;
        if (s.stay) clearTimeout(s.aloneTimer);
        this.push();
        return ok(`🌙 24/7 ${s.stay ? this.tr('on') : this.tr('off')}`);
      case 'filter': {
        const f = i.options.getString('filter');
        this.setFilter(s, f);
        const n = FILTER_NAME[f];
        return ok(`🎛️ ${n ? n[this.isDe() ? 0 : 1] : f}`);
      }
      case 'volume':
        this.setVolume(s, i.options.getInteger('percent') / 100);
        this.updateNp(s);
        return ok(`🔊 ${Math.round(s.volume * 100)} %`);
      case 'remove': {
        const k = s.index + i.options.getInteger('position');
        if (k <= s.index || k >= s.queue.length) return ok(`❌ ${this.tr('notFound')}`);
        const [gone] = s.queue.splice(k, 1);
        this.push();
        return ok(`🗑️ ${gone.title}`);
      }
      case 'clear':
        s.queue = s.queue.slice(0, s.index + 1);
        this.updateNp(s);
        this.push();
        return ok(`🧹 ${this.tr('cleared')}`);
      case 'queue':
        return i.reply({ ...this.queuePayload(s, 0), flags: 64 });
      case 'lyrics':
        if (!need()) return undefined;
        await i.deferReply({ flags: 64 });
        return i.editReply({ embeds: [await this.lyricsEmbed(s)] });
      case 'nowplaying':
        if (!need()) return undefined;
        // Panel nach unten holen: altes weg, neues schicken (so bleibt es trotzdem nur eins)
        if (s.npMsg) await s.npMsg.delete().catch(() => {});
        s.npMsg = null;
        await this.updateNp(s, true);
        return ok('🎶');
      case 'join':
        if (!userVoice) return ok(this.tr('needVoice'));
        await this.join(i.guildId, userVoice);
        return ok('👋');
      case 'leave':
        this.leave(i.guildId);
        return ok('👋');
      default:
        return undefined;
    }
  }
  /** Befehl kam aus einem anderen Textkanal: Panel zieht mit um */
  moveText(s, channelId) {
    if (s.textId === channelId) return;
    if (s.npMsg) s.npMsg.delete().catch(() => {});
    s.npMsg = null;
    s.textId = channelId;
  }
  searchLibrary(q) {
    const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
    const songs = this.d.library().songs || [];
    if (!words.length) return songs.slice().sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0)).slice(0, 25);
    return songs.filter((x) => {
      const hay = `${x.title} ${x.artist} ${x.album} ${path.basename(x.path)}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    }).slice(0, 25);
  }
  async autocomplete(i) {
    const f = i.options.getFocused(true);
    const respond = (list) => i.respond(list.slice(0, 25)).catch(() => {});
    if (i.commandName === 'library') {
      return respond(this.searchLibrary(f.value).map((x) => ({ name: `${x.title || path.basename(x.path)}${x.artist ? ` – ${x.artist}` : ''}`.slice(0, 100), value: x.path.length <= 100 ? x.path : (x.title || '').slice(0, 100) })));
    }
    if (i.commandName === 'playlist') {
      const q = String(f.value || '').toLowerCase();
      return respond((this.d.library().playlists || []).filter((p) => p.name.toLowerCase().includes(q)).map((p) => ({ name: `${p.name} (${p.paths.length})`.slice(0, 100), value: p.id })));
    }
    if (i.commandName === 'play' || i.commandName === 'playnext') {
      // Vorschläge wie bei FlaviBot: Songs und Playlists von YouTube, live beim Tippen (Discord wartet max. 3 s)
      const q = String(f.value || '').trim();
      if (q.length < 2 || /^https?:\/\//i.test(q) || /^yt(pl)?:/.test(q)) return respond([]);
      const r = await Promise.race([ys.search(q, { fetchImpl: (u, o) => this.fetch(u, o), timeout: 2300 }).catch(() => null), new Promise((ok) => setTimeout(() => ok(null), 2400))]);
      if (!r) return respond([]);
      for (const v of r.videos.slice(0, 20)) this.picks.set(v.id, v);
      while (this.picks.size > 500) this.picks.delete(this.picks.keys().next().value);
      const songs = r.videos.filter((v) => v.score > 0).slice(0, 20).map((v) => ({ name: ys.label(v), value: `yt:${v.id}` }));
      const lists = r.playlists.slice(0, 5).map((p) => ({ name: ys.label(p), value: `ytpl:${p.id}`.slice(0, 100) }));
      return respond([...songs.slice(0, 25 - Math.min(lists.length, 5)), ...lists]);
    }
    return respond([]);
  }
  async onButton(i) {
    const s = this.session(i.guildId, false);
    if (!s) return i.deferUpdate();
    const a = i.customId.slice(3);
    if (a === 'lyrics') {
      if (!s.current) return i.reply({ content: this.tr('nothing'), flags: 64 });
      await i.deferReply({ flags: 64 });
      return i.editReply({ embeds: [await this.lyricsEmbed(s)] });
    }
    if (a === 'queue') return i.reply({ ...this.queuePayload(s, 0), flags: 64 });
    await i.deferUpdate();
    if (a === 'toggle' && s.mode !== 'sync') (s.paused ? this.resume(s) : this.pause(s));
    else if (a === 'voldown' || a === 'volup') this.setVolume(s, Math.round((s.volume + (a === 'volup' ? 0.1 : -0.1)) * 10) / 10);
    else if (a === 'autoplay') s.autoplay = !s.autoplay;
    else await this.control(s, a);
    this.updateNp(s);
    this.push();
    return undefined;
  }
  async onQueuePage(i) {
    const s = this.session(i.guildId, false);
    if (!s) return i.deferUpdate();
    return i.update(this.queuePayload(s, Number(i.customId.slice(4)) || 0));
  }
  async lyricsEmbed(s) {
    const tr = s.current;
    const e = new EmbedBuilder().setColor(GREEN).setTitle(`📜 ${tr.title}`.slice(0, 250));
    if (tr.artist) e.setAuthor({ name: tr.artist.slice(0, 250) });
    let text = '';
    try {
      const r = this.d.lyrics ? await this.d.lyrics({ path: tr.path || tr.url || '', title: tr.title, artist: tr.artist, album: '', duration: tr.duration }) : null;
      text = r ? r.plain || String(r.synced || '').replace(/^\[[\d:.]+\]\s?/gm, '') : '';
    } catch {
      text = '';
    }
    e.setDescription(text ? (text.length > 4000 ? `${text.slice(0, 3990)}\n…` : text) : this.tr('noLyrics'));
    e.setFooter({ text: 'LRCLIB' });
    return e;
  }
  /** Gemeinsame Steuerung für Befehle, Knöpfe und das Dashboard */
  async control(s, a, arg) {
    if (a === 'next') {
      if (s.mode === 'sync') return this.d.tuneline && this.d.tuneline('next');
      return this.playIndex(s, s.index + 1 < s.queue.length ? s.index + 1 : s.loop === 'all' ? 0 : s.queue.length);
    }
    if (a === 'prev') {
      if (s.mode === 'sync') return this.d.tuneline && this.d.tuneline('prev');
      if (this.elapsed(s) > 4 || s.index <= 0) return this.playIndex(s, Math.max(0, s.index));
      return this.playIndex(s, s.index - 1);
    }
    if (a === 'toggle') {
      if (s.mode === 'sync') return this.d.tuneline && this.d.tuneline('toggle');
      return s.paused ? this.resume(s) : this.pause(s);
    }
    if (a === 'stop') {
      s.mode = 'queue';
      s.queue = [];
      s.index = -1;
      s.current = null;
      this.killFf(s);
      s.player.stop(true);
      this.updateNp(s, true);
      this.push();
      return undefined;
    }
    if (a === 'shuffle') {
      const rest = shuffled(s.queue.slice(s.index + 1));
      s.queue = [...s.queue.slice(0, s.index + 1), ...rest];
      this.push();
      return undefined;
    }
    if (a === 'loop') {
      s.loop = s.loop === 'off' ? 'all' : s.loop === 'all' ? 'one' : 'off';
      this.push();
      return undefined;
    }
    if (a === 'jump') return this.playIndex(s, arg);
    if (a === 'filter') return this.setFilter(s, arg);
    if (a === 'autoplay') {
      s.autoplay = arg == null ? !s.autoplay : !!arg;
      this.updateNp(s);
      this.push();
      return undefined;
    }
    if (a === 'stay') {
      s.stay = arg == null ? !s.stay : !!arg;
      if (s.stay) clearTimeout(s.aloneTimer);
      this.push();
      return undefined;
    }
    if (a === 'remove') {
      if (arg > s.index && arg < s.queue.length) s.queue.splice(arg, 1);
      this.push();
      return undefined;
    }
    if (a === 'move') {
      const [from, to] = arg;
      if (from > s.index && to > s.index && from < s.queue.length && to < s.queue.length) {
        const [x] = s.queue.splice(from, 1);
        s.queue.splice(to, 0, x);
      }
      this.push();
      return undefined;
    }
    if (a === 'seek') {
      if (s.current && s.mode !== 'sync') {
        this.startStream(s, s.current, Math.max(0, Math.min(arg, (s.current.duration || arg) - 1)));
        s.paused = false;
        this.push();
      }
      return undefined;
    }
    return undefined;
  }

  // ---------------------------------------------------------------- Player-Panel: EINE Nachricht pro Server, die sich selbst aktualisiert
  npPayload(s) {
    const tr = s.current;
    const btn = (id, emoji, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(`tl:${id}`).setEmoji(emoji).setStyle(style).setDisabled(disabled);
    if (!tr) {
      const e = new EmbedBuilder().setColor(0x2b2d31).setAuthor({ name: 'Tuneline' }).setTitle(this.tr('nothing'))
        .setDescription(this.tr('idleHint'));
      return { embeds: [e], components: [], files: [], attachments: [] };
    }
    const pos = this.elapsed(s);
    const sync = s.mode === 'sync';
    const f = this.fxFor(s);
    const e = new EmbedBuilder().setColor(s.paused ? 0x71717a : GREEN)
      .setAuthor({ name: sync ? `Tuneline · ${this.tr('synced')}` : s.paused ? `⏸️ ${this.tr('paused')}` : `🎶 ${this.tr('nowPlaying')}` })
      .setTitle((tr.title || '–').slice(0, 250))
      .setDescription([tr.artist ? `**${tr.artist}**` : '', tr.duration ? `\`${fmt(pos)}\` ${bar(pos, tr.duration)} \`${fmt(tr.duration)}\`` : ''].filter(Boolean).join('\n'));
    if (tr.kind === 'url' && /^https?:/.test(tr.url || '')) e.setURL(tr.url);
    const next = s.queue[s.index + 1];
    const name = FILTER_NAME[f.effect];
    e.addFields(
      { name: this.tr('requester'), value: tr.requester || '–', inline: true },
      { name: this.tr('volume'), value: `${Math.round(f.gain * 100)} %`, inline: true },
      { name: this.tr('queue'), value: `${Math.max(0, s.queue.length - s.index - 1)}`, inline: true },
    );
    const extras = [s.loop === 'one' ? '🔂 Song' : s.loop === 'all' ? `🔁 ${this.tr('queue')}` : '', s.autoplay ? '✨ Autoplay' : '', f.effect !== 'none' && name ? `🎛️ ${name[this.isDe() ? 0 : 1]}` : '',
      f.eq ? '🎚️ EQ' : '', f.tempo !== 1 ? `⏱️ ${f.tempo}×` : '', s.stay ? '🌙 24/7' : ''].filter(Boolean);
    if (extras.length) e.addFields({ name: this.tr('settings'), value: extras.join('  ·  '), inline: false });
    if (next) e.setFooter({ text: `${this.tr('upNext')}: ${next.title}${next.artist ? ` – ${next.artist}` : ''}`.slice(0, 2000) });
    const files = [];
    if (tr.coverFile && fs.existsSync(tr.coverFile)) {
      files.push(new AttachmentBuilder(tr.coverFile, { name: 'cover.jpg' }));
      e.setThumbnail('attachment://cover.jpg');
    } else if (/^https?:/.test(tr.cover || '')) e.setThumbnail(tr.cover);
    const row1 = new ActionRowBuilder().addComponents(btn('prev', '⏮️'), btn('toggle', s.paused ? '▶️' : '⏸️', ButtonStyle.Primary), btn('next', '⏭️'), btn('stop', '⏹️', ButtonStyle.Danger, sync), btn('shuffle', '🔀', ButtonStyle.Secondary, sync));
    const row2 = new ActionRowBuilder().addComponents(btn('loop', s.loop === 'one' ? '🔂' : '🔁', s.loop !== 'off' ? ButtonStyle.Success : ButtonStyle.Secondary, sync),
      btn('voldown', '🔉'), btn('volup', '🔊'), btn('autoplay', '✨', s.autoplay ? ButtonStyle.Success : ButtonStyle.Secondary, sync), btn('lyrics', '📜'));
    return { embeds: [e], components: [row1, row2], files };
  }
  /** fresh = neuer Song (Cover neu anhängen). Es wird immer dieselbe Nachricht bearbeitet, nie eine neue geschickt. */
  async updateNp(s, fresh = false) {
    if (!this.client || !s.textId) return;
    if (s.npBusy) {
      s.npAgain = s.npAgain || fresh || 'yes';
      return;
    }
    s.npBusy = true;
    try {
      const ch = this.client.channels.cache.get(s.textId);
      if (!ch || !ch.isTextBased()) return;
      const payload = this.npPayload(s);
      if (!s.current && !s.npMsg) return; // nichts zu zeigen und noch kein Panel
      if (s.npMsg) {
        const edit = { embeds: payload.embeds, components: payload.components };
        if (fresh || !s.current) {
          edit.files = payload.files;
          edit.attachments = [];
        }
        try {
          await s.npMsg.edit(edit);
        } catch (e) {
          // Nachricht gelöscht? Dann eine neue
          if (e && (e.code === 10008 || e.status === 404)) s.npMsg = null;
          else throw e;
        }
      }
      if (!s.npMsg && s.current) s.npMsg = await ch.send(payload);
      s.npAt = Date.now();
    } catch (e) {
      this.note('error', e.message);
    } finally {
      s.npBusy = false;
      if (s.npAgain) {
        const again = s.npAgain;
        s.npAgain = false;
        this.updateNp(s, again === true);
      }
    }
  }
  queuePayload(s, page = 0) {
    const per = 10;
    const up = s.queue.slice(s.index + 1);
    const pages = Math.max(1, Math.ceil(up.length / per));
    const p = Math.max(0, Math.min(pages - 1, page));
    const lines = up.slice(p * per, p * per + per).map((x, k) => `\`${p * per + k + 1}.\` ${x.title}${x.artist ? ` – ${x.artist}` : ''}${x.duration ? ` \`${fmt(x.duration)}\`` : ''}`);
    const total = up.reduce((n, x) => n + (x.duration || 0), 0);
    const e = new EmbedBuilder().setColor(GREEN).setTitle(this.tr('queue'))
      .setDescription([s.current ? `▶️ **${s.current.title}**${s.current.artist ? ` – ${s.current.artist}` : ''}` : this.tr('nothing'), '', ...(lines.length ? lines : [this.tr('queueEmpty')])].join('\n').slice(0, 4000))
      .setFooter({ text: `${up.length} Songs · ${fmt(total)} · ${p + 1}/${pages}` });
    const components = pages > 1 ? [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`tlq:${p - 1}`).setEmoji('◀️').setStyle(ButtonStyle.Secondary).setDisabled(p === 0),
      new ButtonBuilder().setCustomId(`tlq:${p + 1}`).setEmoji('▶️').setStyle(ButtonStyle.Secondary).setDisabled(p >= pages - 1))] : [];
    return { embeds: [e], components };
  }
  everySecond() {
    for (const s of this.sessions.values()) {
      // Fortschritt im Panel alle 15 Sekunden (Discord mag nicht öfter)
      if (s.current && s.npMsg && !s.paused && Date.now() - s.npAt > 15000) this.updateNp(s);
    }
    if ([...this.sessions.values()].some((s) => s.current && !s.paused)) this.push();
  }

  // ---------------------------------------------------------------- Zustand fürs Dashboard
  note(kind, text) {
    this.log.unshift({ kind, text: String(text || ''), at: Date.now() });
    this.log.length = Math.min(this.log.length, 60);
    this.push();
  }
  push() {
    if (this.pushTimer) return;
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      try {
        this.d.onState(this.state());
      } catch {
        // Fenster zu
      }
    }, 120);
  }
  state() {
    const c = this.client;
    const guilds = c && c.isReady() ? [...c.guilds.cache.values()].map((g) => {
      const s = this.sessions.get(g.id);
      const voice = [...g.channels.cache.values()].filter((ch) => ch.type === ChannelType.GuildVoice || ch.type === ChannelType.GuildStageVoice)
        .sort((a, b) => a.rawPosition - b.rawPosition)
        .map((ch) => ({ id: ch.id, name: ch.name, members: [...ch.members.values()].filter((m) => !m.user.bot).map((m) => ({ name: m.displayName, avatar: m.displayAvatarURL({ size: 64, extension: 'png' }) })) }));
      return {
        id: g.id, name: g.name, icon: g.iconURL({ size: 64, extension: 'png' }) || '', voice,
        session: s ? {
          channelId: s.channelId, mode: s.mode, paused: s.paused, volume: s.volume, loop: s.loop, index: s.index,
          filter: s.filter || 'auto', autoplay: s.autoplay, stay: s.stay, loading: s.loading, rate: s.rate || 1,
          elapsed: this.elapsed(s), at: Date.now(),
          current: s.current ? { title: s.current.title, artist: s.current.artist, duration: s.current.duration, cover: s.current.cover, requester: s.current.requester || '', kind: s.current.kind } : null,
          queue: s.queue.slice(s.index + 1, s.index + 101).map((x) => ({ id: x.id, title: x.title, artist: x.artist, duration: x.duration, cover: x.cover, requester: x.requester || '' })),
          more: Math.max(0, s.queue.length - s.index - 101),
          history: s.history.slice(0, 15),
        } : null,
      };
    }) : [];
    return {
      status: this.status, error: this.error, log: this.log.slice(0, 30), invite: this.inviteUrl(),
      user: c && c.user ? { id: c.user.id, name: c.user.username, avatar: c.user.displayAvatarURL({ size: 128, extension: 'png' }) } : null,
      guilds, syncing: !!this.lastSync,
    };
  }
  isDe() {
    return !!(this.d.lang && this.d.lang() === 'de');
  }
  tr(k, n) {
    const DE = this.isDe();
    const T = {
      needVoice: ['Geh zuerst in einen Sprachkanal.', 'Join a voice channel first.'],
      notFound: ['Nichts gefunden.', 'Nothing found.'],
      addedN: [`${n} Songs hinzugefügt`, `${n} songs added`],
      queuedAt: [`Platz ${n} in der Warteschlange`, `#${n} in the queue`],
      syncOn: ['Ich spiele jetzt mit, was in Tuneline läuft.', 'Now playing along with Tuneline.'],
      syncWaiting: ['Sync an – sobald in Tuneline etwas läuft, spiele ich mit.', 'Sync on – as soon as Tuneline plays something, I play along.'],
      nothing: ['Gerade läuft nichts.', 'Nothing is playing.'],
      synced: ['synchron mit dem PC', 'synced with the PC'],
      paused: ['Pausiert', 'Paused'],
      requestedBy: ['von', 'by'],
      upNext: ['Als Nächstes', 'Up next'],
      queue: ['Warteschlange', 'Queue'],
      queueEmpty: ['Die Warteschlange ist leer.', 'The queue is empty.'],
      requester: ['Angefragt von', 'Requested by'],
      playsNext: ['kommt als Nächstes', 'plays next'],
      noSync: ['Sync geht nur, wenn der Bot in Tuneline auf dem PC läuft.', 'Sync only works when the bot runs inside Tuneline on the PC.'],
      badTime: ['Die Zeit verstehe ich nicht (z. B. 1:30).', 'I do not understand that time (e.g. 1:30).'],
      on: ['an', 'on'], off: ['aus', 'off'],
      cleared: ['Kommende Songs gelöscht', 'Upcoming songs cleared'],
      noLyrics: ['Keinen Songtext gefunden.', 'No lyrics found.'],
      idleHint: ['Mit `/play` geht es weiter.', 'Use `/play` to start again.'],
      nowPlaying: ['Läuft gerade', 'Now playing'],
      volume: ['Lautstärke', 'Volume'],
      settings: ['Einstellungen', 'Settings'],
    };
    const v = T[k];
    return v ? v[DE ? 0 : 1] : k;
  }
}

module.exports = { TuneBot, COMMANDS, PERMS: String(PERMS) };
