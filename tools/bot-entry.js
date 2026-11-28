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

const COMMANDS = [
  { name: 'play', ...de('Play a song: search YouTube, or paste a YouTube, Spotify or SoundCloud link', 'Song abspielen: YouTube durchsuchen oder einen YouTube-, Spotify- oder SoundCloud-Link einfügen'),
    options: [{ name: 'query', type: ApplicationCommandOptionType.String, required: true, ...de('Song, artist or link', 'Song, Interpret oder Link') }] },
  { name: 'library', ...de('Play a song from the Tuneline library', 'Song aus der Tuneline-Bibliothek abspielen'),
    options: [{ name: 'song', type: ApplicationCommandOptionType.String, required: true, autocomplete: true, ...de('Title or artist', 'Titel oder Interpret') }] },
  { name: 'playlist', ...de('Play a Tuneline playlist', 'Tuneline-Playlist abspielen'),
    options: [{ name: 'name', type: ApplicationCommandOptionType.String, required: true, autocomplete: true, ...de('Playlist', 'Playlist') },
      { name: 'shuffle', type: ApplicationCommandOptionType.Boolean, required: false, ...de('Shuffle', 'Gemischt') }] },
  { name: 'sync', ...de('Play along with whatever Tuneline is playing right now', 'Genau das mitspielen, was gerade in Tuneline läuft') },
  { name: 'skip', ...de('Next song', 'Nächster Song') },
  { name: 'previous', ...de('Previous song', 'Vorheriger Song') },
  { name: 'pause', ...de('Pause', 'Pause') },
  { name: 'resume', ...de('Resume', 'Weiter abspielen') },
  { name: 'stop', ...de('Stop and clear the queue', 'Anhalten und Warteschlange leeren') },
  { name: 'queue', ...de('Show the queue', 'Warteschlange zeigen') },
  { name: 'nowplaying', ...de('Show the current song', 'Aktuellen Song zeigen') },
  { name: 'volume', ...de('Set the volume', 'Lautstärke setzen'),
    options: [{ name: 'percent', type: ApplicationCommandOptionType.Integer, required: true, min_value: 0, max_value: 200, ...de('0 to 200', '0 bis 200') }] },
  { name: 'shuffle', ...de('Shuffle the queue', 'Warteschlange mischen') },
  { name: 'loop', ...de('Repeat', 'Wiederholen'),
    options: [{ name: 'mode', type: ApplicationCommandOptionType.String, required: true, ...de('Mode', 'Modus'),
      choices: [{ name: 'off', name_localizations: { de: 'aus' }, value: 'off' }, { name: 'song', value: 'one' }, { name: 'queue', name_localizations: { de: 'Warteschlange' }, value: 'all' }] }] },
  { name: 'remove', ...de('Remove a song from the queue', 'Song aus der Warteschlange entfernen'),
    options: [{ name: 'position', type: ApplicationCommandOptionType.Integer, required: true, min_value: 1, ...de('Position in /queue', 'Nummer aus /queue') }] },
  { name: 'join', ...de('Join your voice channel', 'Deinem Sprachkanal beitreten') },
  { name: 'leave', ...de('Leave the voice channel', 'Sprachkanal verlassen') },
];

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
    this.pushTimer = null;
    this.tick = null;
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
        player: null, ff: null, startedAt: 0, offset: 0, current: null, npMsg: null, npAt: 0, history: [] };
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
    // Allein im Kanal? Nach zwei Minuten raus.
    const s = this.session((b || a).guild.id, false);
    if (s && s.channelId) {
      const ch = (b || a).guild.channels.cache.get(s.channelId);
      const humans = ch ? ch.members.filter((m) => !m.user.bot).size : 0;
      clearTimeout(s.aloneTimer);
      if (!humans) s.aloneTimer = setTimeout(() => this.leave(s.guildId), 120000);
    }
    if (b && this.client && b.id === this.client.user.id && !b.channelId && s) {
      s.channelId = null;
    }
    this.push();
  }

  // ---------------------------------------------------------------- Songs finden
  async resolve(query, requester) {
    const q = String(query || '').trim();
    if (!q) return [];
    if (this.d.spotify.parseLink(q)) {
      const r = await this.d.spotify.resolve(q);
      return { title: r.title, tracks: r.items.map((it) => ({ id: uid(), kind: 'search', query: `${it.artist} - ${it.title} audio`, title: it.title, artist: it.artist, duration: it.duration || 0, cover: it.cover || '', requester })) };
    }
    const bin = await this.d.ytdlp();
    if (/^https?:\/\//i.test(q) && /[?&]list=|\/sets\/|\/playlist/i.test(q)) {
      const j = await this.ytJson(bin, ['--flat-playlist', '-J', q]);
      const entries = (j.entries || []).filter((e) => e && (e.url || e.id));
      return { title: j.title || '', tracks: entries.map((e) => ({ id: uid(), kind: 'url', url: e.url && /^https?:/.test(e.url) ? e.url : `https://www.youtube.com/watch?v=${e.id}`, title: e.title || '', artist: e.uploader || e.channel || '', duration: e.duration || 0, cover: (e.thumbnails && e.thumbnails.length ? e.thumbnails[e.thumbnails.length - 1].url : ''), requester })) };
    }
    const t = await this.ytTrack(/^https?:\/\//i.test(q) ? q : `ytsearch1:${q}`);
    return { title: '', tracks: [{ ...t, requester }] };
  }
  ytJson(bin, args) {
    return new Promise((resolve, reject) => {
      const p = spawn(bin, ['--no-warnings', '--ignore-config', ...args], { windowsHide: true });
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
  /** Ein Video/Track mit Stream-Adresse (läuft nach Stunden ab, deshalb erst kurz vor dem Abspielen) */
  async ytTrack(target) {
    const bin = await this.d.ytdlp();
    const j = await this.ytJson(bin, ['-f', 'bestaudio/best', '--no-playlist', '-j', target]);
    const info = j.entries ? j.entries[0] : j;
    if (!info) throw new Error('notFound');
    return { id: uid(), kind: 'url', url: info.webpage_url || info.original_url || target, stream: info.url, streamAt: Date.now(), headers: info.http_headers || null,
      title: info.track || info.title || '', artist: info.artist || info.uploader || info.channel || '', duration: info.duration || 0, cover: info.thumbnail || '' };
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
    let tr = s.queue[i];
    try {
      if (tr.kind === 'search' || (tr.kind === 'url' && (!tr.stream || Date.now() - (tr.streamAt || 0) > 3 * 3600e3))) {
        const r = await this.ytTrack(tr.kind === 'search' ? `ytsearch1:${tr.query}` : tr.url);
        tr = s.queue[i] = { ...r, id: tr.id, title: tr.kind === 'search' ? tr.title : r.title, artist: tr.kind === 'search' ? tr.artist : r.artist, cover: tr.cover || r.cover, duration: tr.duration || r.duration, requester: tr.requester };
      }
    } catch (e) {
      this.note('error', `${tr.title || tr.query}: ${e.message}`);
      return this.playIndex(s, i + 1);
    }
    if (s.index !== i) return; // inzwischen übersprungen
    this.startStream(s, tr, offset);
    s.current = tr;
    s.paused = false;
    s.history.unshift({ title: tr.title, artist: tr.artist, requester: tr.requester || '', at: Date.now() });
    s.history.length = Math.min(s.history.length, 30);
    this.updateNp(s, true);
    this.push();
  }
  startStream(s, tr, offset = 0) {
    this.killFf(s);
    const input = tr.kind === 'local' ? ['-i', tr.path] : ['-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5',
      ...(tr.headers && tr.headers['User-Agent'] ? ['-user_agent', tr.headers['User-Agent']] : []), '-i', tr.stream];
    const args = ['-hide_banner', '-loglevel', 'error', ...(offset > 0.5 ? ['-ss', String(offset)] : []), ...input,
      '-vn', '-af', `volume=${s.volume.toFixed(2)}`, '-c:a', 'libopus', '-b:a', '160k', '-ar', '48000', '-ac', '2', '-f', 'ogg', 'pipe:1'];
    const ff = spawn(this.d.ffmpeg(), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    ff.stderr.on('data', (d) => {
      const m = String(d).trim();
      if (m && !/Broken pipe|Conversion failed|Error muxing|EOF/i.test(m)) this.note('error', m.split('\n').pop().slice(0, 200));
    });
    ff.on('error', (e) => this.note('error', e.message));
    s.ff = ff;
    const res = createAudioResource(ff.stdout, { inputType: StreamType.OggOpus, metadata: tr.id });
    s.player.play(res);
    s.startedAt = Date.now();
    s.offset = offset;
  }
  elapsed(s) {
    if (!s.current) return 0;
    return s.paused ? s.offset : s.offset + (Date.now() - s.startedAt) / 1000;
  }
  onIdle(s) {
    if (s.mode === 'sync') return; // Tuneline sagt, was als Nächstes kommt
    if (!s.current) return;
    if (s.loop === 'one') return this.playIndex(s, s.index);
    if (s.index + 1 < s.queue.length) return this.playIndex(s, s.index + 1);
    if (s.loop === 'all' && s.queue.length) return this.playIndex(s, 0);
    s.current = null;
    this.updateNp(s, true);
    this.push();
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
    s.player.unpause();
    s.startedAt = Date.now();
    s.paused = false;
    this.updateNp(s);
    this.push();
  }
  setVolume(s, v) {
    s.volume = Math.max(0, Math.min(2, v));
    // Lautstärke steckt im FFmpeg-Filter: an der aktuellen Stelle neu starten
    if (s.current && !s.paused) this.startStream(s, s.current, this.elapsed(s));
    this.push();
  }
  async enqueue(s, tracks, { now = false, next = false } = {}) {
    if (s.mode === 'sync') s.mode = 'queue';
    if (now) {
      s.queue.splice(s.index + 1, 0, ...tracks);
      await this.playIndex(s, s.index + 1);
    } else if (next) s.queue.splice(s.index + 1, 0, ...tracks);
    else {
      s.queue.push(...tracks);
      if (!s.current) await this.playIndex(s, s.queue.length - tracks.length);
    }
    this.push();
  }

  // ---------------------------------------------------------------- Sync mit Tuneline
  /** Tuneline meldet, was es spielt: { path, time, playing, title, artist, duration, cover } */
  sync(st) {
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
    const pos = st.time + (st.playing ? (Date.now() - st.at) / 1000 : 0);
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
    if (i.isButton() && i.customId.startsWith('tl:')) return this.onButton(i);
    if (!i.isChatInputCommand() || !i.guildId) return;
    const s = this.session(i.guildId);
    s.textId = i.channelId;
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
    const ok = (text) => (i.deferred || i.replied ? i.editReply({ content: text }) : i.reply({ content: text, flags: 64 }));
    switch (i.commandName) {
      case 'play': {
        await i.deferReply();
        if (!(s.channelId || userVoice)) return i.editReply(this.tr('needVoice'));
        if (!s.channelId) await this.join(i.guildId, userVoice);
        const r = await this.resolve(i.options.getString('query'), who).catch((e) => ({ error: e.message }));
        if (r.error || !r.tracks || !r.tracks.length) return i.editReply(`❌ ${this.tr('notFound')}${r.error ? ` (${r.error.slice(0, 150)})` : ''}`);
        const wasEmpty = !s.current;
        await this.enqueue(s, r.tracks);
        this.note('play', `${who}: ${r.title || r.tracks[0].title}`);
        return i.editReply(r.tracks.length > 1 ? `📃 **${r.title || 'Playlist'}** – ${this.tr('addedN', r.tracks.length)}` : wasEmpty ? `▶️ **${r.tracks[0].title}**` : `➕ **${r.tracks[0].title}** – ${this.tr('queuedAt', s.queue.length - s.index - 1)}`);
      }
      case 'library': {
        if (!(await ensureVoice())) return undefined;
        const v = i.options.getString('song');
        const song = (this.d.library().songs || []).find((x) => x.path === v) || this.searchLibrary(v)[0];
        if (!song) return ok(`❌ ${this.tr('notFound')}`);
        await this.enqueue(s, [this.localTrack(song, who)]);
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
        await this.enqueue(s, tracks, { now: true });
        this.note('play', `${who}: ${pl.name}`);
        return ok(`📃 **${pl.name}** – ${this.tr('addedN', tracks.length)}`);
      }
      case 'sync': {
        if (!(await ensureVoice())) return undefined;
        this.startSync(s);
        this.note('sync', who);
        return ok(this.lastSync ? `🔗 ${this.tr('syncOn')}` : `🔗 ${this.tr('syncWaiting')}`);
      }
      case 'skip':
        await this.control(s, 'next');
        return ok('⏭️');
      case 'previous':
        await this.control(s, 'prev');
        return ok('⏮️');
      case 'pause':
        this.pause(s);
        return ok('⏸️');
      case 'resume':
        this.resume(s);
        return ok('▶️');
      case 'stop':
        await this.control(s, 'stop');
        return ok('⏹️');
      case 'shuffle':
        await this.control(s, 'shuffle');
        return ok('🔀');
      case 'loop':
        s.loop = i.options.getString('mode');
        this.push();
        return ok(s.loop === 'off' ? '➡️' : s.loop === 'one' ? '🔂' : '🔁');
      case 'volume':
        this.setVolume(s, i.options.getInteger('percent') / 100);
        return ok(`🔊 ${Math.round(s.volume * 100)} %`);
      case 'remove': {
        const k = s.index + i.options.getInteger('position');
        if (k <= s.index || k >= s.queue.length) return ok(`❌ ${this.tr('notFound')}`);
        const [gone] = s.queue.splice(k, 1);
        this.push();
        return ok(`🗑️ ${gone.title}`);
      }
      case 'queue':
        return i.reply({ embeds: [this.queueEmbed(s)], flags: 64 });
      case 'nowplaying':
        if (!s.current) return ok(this.tr('nothing'));
        return i.reply(this.npPayload(s));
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
    if (i.commandName === 'library') {
      return i.respond(this.searchLibrary(f.value).map((x) => ({ name: `${x.title || path.basename(x.path)}${x.artist ? ` – ${x.artist}` : ''}`.slice(0, 100), value: x.path.length <= 100 ? x.path : (x.title || '').slice(0, 100) })));
    }
    if (i.commandName === 'playlist') {
      const q = String(f.value || '').toLowerCase();
      return i.respond((this.d.library().playlists || []).filter((p) => p.name.toLowerCase().includes(q)).slice(0, 25).map((p) => ({ name: `${p.name} (${p.paths.length})`.slice(0, 100), value: p.id })));
    }
    return i.respond([]);
  }
  async onButton(i) {
    const s = this.session(i.guildId, false);
    if (!s) return i.deferUpdate();
    const a = i.customId.slice(3);
    await i.deferUpdate();
    if (a === 'toggle') (s.paused ? this.resume(s) : this.pause(s));
    else await this.control(s, a);
    this.updateNp(s);
    return undefined;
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

  // ---------------------------------------------------------------- Nachricht „Läuft gerade“
  npPayload(s) {
    const tr = s.current;
    const pos = this.elapsed(s);
    const e = new EmbedBuilder().setColor(GREEN)
      .setAuthor({ name: s.mode === 'sync' ? `Tuneline · ${this.tr('synced')}` : 'Tuneline' })
      .setTitle((tr.title || '–').slice(0, 250))
      .setDescription([tr.artist ? `**${tr.artist}**` : '', tr.duration ? `\`${fmt(pos)}\` ${bar(pos, tr.duration)} \`${fmt(tr.duration)}\`` : '', s.paused ? `⏸️ ${this.tr('paused')}` : ''].filter(Boolean).join('\n'));
    if (tr.kind === 'url' && /^https?:/.test(tr.url || '')) e.setURL(tr.url);
    const next = s.queue[s.index + 1];
    const foot = [tr.requester ? `${this.tr('requestedBy')} ${tr.requester}` : '', next ? `${this.tr('upNext')}: ${next.title}` : '', s.loop !== 'off' ? (s.loop === 'one' ? '🔂' : '🔁') : '', `🔊 ${Math.round(s.volume * 100)} %`].filter(Boolean).join('  ·  ');
    e.setFooter({ text: foot.slice(0, 2000) });
    const files = [];
    if (tr.coverFile && fs.existsSync(tr.coverFile)) {
      files.push(new AttachmentBuilder(tr.coverFile, { name: 'cover.jpg' }));
      e.setThumbnail('attachment://cover.jpg');
    } else if (/^https?:/.test(tr.cover || '')) e.setThumbnail(tr.cover);
    const btn = (id, emoji, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(`tl:${id}`).setEmoji(emoji).setStyle(style);
    const row = new ActionRowBuilder().addComponents(btn('prev', '⏮️'), btn('toggle', s.paused ? '▶️' : '⏸️', ButtonStyle.Primary), btn('next', '⏭️'), btn('shuffle', '🔀'), btn('loop', s.loop === 'one' ? '🔂' : '🔁'));
    return { embeds: [e], components: [row], files };
  }
  async updateNp(s, fresh = false) {
    if (!this.client || !s.textId) return;
    const ch = this.client.channels.cache.get(s.textId);
    if (!ch || !ch.isTextBased()) return;
    try {
      if (!s.current) {
        if (s.npMsg) await s.npMsg.edit({ components: [] }).catch(() => {});
        s.npMsg = null;
        return;
      }
      const payload = this.npPayload(s);
      // Neuer Song: alte Nachricht ohne Knöpfe lassen und eine neue schicken (bleibt unten im Kanal)
      if (fresh || !s.npMsg) {
        if (s.npMsg) await s.npMsg.edit({ components: [] }).catch(() => {});
        s.npMsg = await ch.send(payload);
      } else await s.npMsg.edit({ embeds: payload.embeds, components: payload.components });
      s.npAt = Date.now();
    } catch (e) {
      this.note('error', e.message);
    }
  }
  queueEmbed(s) {
    const up = s.queue.slice(s.index + 1, s.index + 16);
    const lines = up.map((x, k) => `\`${k + 1}.\` ${x.title}${x.artist ? ` – ${x.artist}` : ''}${x.duration ? ` \`${fmt(x.duration)}\`` : ''}`);
    const more = s.queue.length - s.index - 1 - up.length;
    return new EmbedBuilder().setColor(GREEN).setTitle(this.tr('queue'))
      .setDescription([s.current ? `▶️ **${s.current.title}**` : this.tr('nothing'), '', ...(lines.length ? lines : [this.tr('queueEmpty')]), more > 0 ? `… +${more}` : ''].join('\n').slice(0, 4000));
  }
  everySecond() {
    for (const s of this.sessions.values()) {
      // Fortschritt in der Nachricht alle 15 Sekunden (Discord mag nicht öfter)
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
  tr(k, n) {
    const DE = this.d.lang && this.d.lang() === 'de';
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
    };
    const v = T[k];
    return v ? v[DE ? 0 : 1] : k;
  }
}

module.exports = { TuneBot, COMMANDS, PERMS: String(PERMS) };
