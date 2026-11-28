// Discord-Bot-Dashboard: einrichten, starten, Server und Sprachkanal wählen, Läuft-gerade, Warteschlange, Sync mit Tuneline.
import { h, $, toast, showMenu } from './ui.js';
import { icon, svg } from './icons.js';
import { S, api, t, songOf, titleOf, fmtTime } from './state.js';

let A = null;
let guildId = null;
let hasToken = null;
let tickTimer = 0;
let syncTimer = 0;

// Texte: Deutsch und Englisch (andere Sprachen nehmen Englisch – Discord selbst ist meist Englisch)
const TX = {
  title: ['Discord-Bot', 'Discord bot'],
  sub: ['Tuneline als Musik-Bot in deinem Discord-Server – spielt deine Bibliothek, YouTube und Spotify-Links oder genau das, was hier gerade läuft.', 'Tuneline as a music bot in your Discord server – plays your library, YouTube and Spotify links, or exactly what is playing here.'],
  off: ['Aus', 'Off'], connecting: ['Verbindet …', 'Connecting …'], online: ['Online', 'Online'], error: ['Fehler', 'Error'],
  start: ['Bot starten', 'Start bot'], stop: ['Bot stoppen', 'Stop bot'], invite: ['Zu einem Server einladen', 'Invite to a server'],
  token: ['Token ändern', 'Change token'], autostart: ['Beim Start von Tuneline mitstarten', 'Start together with Tuneline'],
  setupTitle: ['In vier Schritten zum eigenen Musik-Bot', 'Your own music bot in four steps'],
  step1: ['Öffne das Discord Developer Portal und erstelle eine neue Application, z. B. „Tuneline“.', 'Open the Discord Developer Portal and create a new application, e.g. “Tuneline”.'],
  step2: ['Links auf „Bot“ → „Reset Token“ und das Token kopieren.', 'Go to “Bot” → “Reset Token” and copy the token.'],
  step3: ['Token hier einfügen und starten. Es bleibt verschlüsselt auf diesem PC.', 'Paste the token here and start. It stays encrypted on this PC.'],
  step4: ['Mit „Zu einem Server einladen“ den Bot in deinen Server holen – fertig.', 'Use “Invite to a server” to add the bot to your server – done.'],
  portal: ['Developer Portal öffnen', 'Open Developer Portal'], tokenPh: ['Bot-Token', 'Bot token'], saveStart: ['Speichern und starten', 'Save and start'],
  badToken: ['Das Token stimmt nicht. Hol dir im Developer Portal ein neues (Bot → Reset Token).', 'The token is wrong. Get a new one in the Developer Portal (Bot → Reset Token).'],
  noToken: ['Noch kein Token eingetragen.', 'No token yet.'],
  noGuilds: ['Der Bot ist online, aber noch in keinem Server. Lade ihn ein:', 'The bot is online but not in a server yet. Invite it:'],
  voice: ['Sprachkanäle', 'Voice channels'], join: ['Beitreten', 'Join'], leave: ['Verlassen', 'Leave'], here: ['Hier', 'Here'],
  nothing: ['Gerade läuft nichts im Discord.', 'Nothing is playing in Discord.'],
  nothingHint: ['Tritt einem Sprachkanal bei und such einen Song, schick deine Warteschlange – oder schalte Sync ein.', 'Join a voice channel and search a song, send your queue – or turn on sync.'],
  modeQueue: ['Eigene Warteschlange', 'Own queue'], modeSync: ['Mit Tuneline syncen', 'Sync with Tuneline'],
  syncInfo: ['Der Bot spielt genau mit, was hier läuft – Song, Stelle, Pause und Skip.', 'The bot plays along with whatever plays here – song, position, pause and skip.'],
  addPh: ['Song suchen oder Link einfügen (YouTube, Spotify, SoundCloud)', 'Search a song or paste a link (YouTube, Spotify, SoundCloud)'],
  play: ['Abspielen', 'Play'], sendQueue: ['Meine Warteschlange schicken', 'Send my queue'], sendPlaylist: ['Playlist schicken', 'Send playlist'],
  queue: ['Warteschlange', 'Queue'], queueEmpty: ['Leer – füg etwas hinzu.', 'Empty – add something.'], more: ['weitere', 'more'],
  activity: ['Verlauf', 'Activity'], by: ['von', 'by'], listeners: ['Zuhörer', 'Listeners'],
  needChannel: ['Wähl zuerst rechts einen Sprachkanal.', 'Pick a voice channel on the right first.'],
  sent: ['An den Bot geschickt', 'Sent to the bot'], notFound: ['Nichts gefunden', 'Nothing found'],
  commands: ['Befehle im Discord', 'Commands in Discord'],
  cmdHint: ['/play · /playnext · /library · /playlist · /sync · /skip · /seek · /queue · /lyrics · /filter · /volume · /loop · /autoplay · /247 · /leave', '/play · /playnext · /library · /playlist · /sync · /skip · /seek · /queue · /lyrics · /filter · /volume · /loop · /autoplay · /247 · /leave'],
  tokenSaved: ['Token gespeichert', 'Token saved'],
};
const tx = (k) => (TX[k] ? TX[k][S.settings.language === 'de' ? 0 : 1] : k);

/** Für die Website-Bilder: Dashboard mit Beispieldaten */
export function demo(state) {
  hasToken = true;
  S.bot = state;
}
export function setActions(a) {
  A = a;
}
let lastFx = '';
const botPlaying = new Map(); // Server -> lief im Bot schon etwas (eigene Warteschlange)?
/** Klang von Tuneline für den Bot: Equalizer, Effekt, Tempo, Lautstärke angleichen, Lautstärke */
function fxState() {
  const P = S.player;
  const eq = S.settings.eq || {};
  return { eq: eq.on ? (eq.gains || []).slice() : null, rate: P.rate, effect: P.effect, normalize: !!P.normalize, volume: P.volume, muted: !!P.muted };
}
/** Spielt der Bot mit Tuneline mit? Dann ist es hier still (Einstellung, standardmäßig an) */
export function applyRemote(st) {
  const P = S.player;
  const online = st && st.status === 'online';
  const synced = online && (st.guilds || []).some((g) => g.session && g.session.mode === 'sync' && g.session.channelId);
  const mute = synced && S.settings.discordMute !== false;
  P.setRemote(mute);
  document.body.classList.toggle('on-discord', !!mute);
  // Bot startet eine eigene Warteschlange, während hier Musik läuft: hier pausieren
  for (const g of (online && st.guilds) || []) {
    const ss = g.session;
    const now = !!(ss && ss.mode === 'queue' && ss.channelId && ss.current && !ss.paused);
    if (now && !botPlaying.get(g.id) && P.playing && S.settings.discordMute !== false) {
      P.pause();
      toast(t('discordTookOver'));
    }
    botPlaying.set(g.id, now);
  }
}
export function init() {
  api.onBotState((st) => {
    const wasOnline = S.bot && S.bot.status === 'online';
    S.bot = st;
    applyRemote(st);
    if (st.status === 'online' && !wasOnline) sendSync();
    if (S.view.kind === 'discord') refresh();
    A.updateBotDot && A.updateBotDot();
  });
  api.onSettingsPatch((p) => Object.assign(S.settings, p));
  api.botState().then((st) => {
    S.bot = st;
  });
  // Tuneline -> Bot: was gerade läuft (für den Sync-Modus)
  const P = S.player;
  for (const ev of ['track', 'state']) P.addEventListener(ev, () => {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(sendSync, 120);
  });
  setInterval(() => S.bot && S.bot.status === 'online' && sendSync(), 15000);
  // Equalizer, Effekt oder Lautstärke geändert: gleich an den Bot
  setInterval(() => {
    if (!S.bot || S.bot.status !== 'online') return;
    if (JSON.stringify(fxState()) !== lastFx) sendSync();
  }, 600);
}
function sendSync() {
  if (!S.bot || S.bot.status !== 'online') return;
  const P = S.player;
  const s = songOf(P.path);
  const fx = fxState();
  lastFx = JSON.stringify(fx);
  api.botSync(P.path ? { path: P.path, time: P.time, playing: P.playing, title: titleOf(s, P.path), artist: (s && s.artist) || '', duration: P.duration || (s && s.duration) || 0, fx } : { path: null, fx });
}

const st = () => S.bot || { status: 'off', guilds: [], log: [] };
const guild = () => {
  const gs = st().guilds || [];
  return gs.find((g) => g.id === guildId) || gs.find((g) => g.session && g.session.channelId) || gs[0] || null;
};
async function cmd(a, arg) {
  const g = guild();
  if (!g) return null;
  const r = await api.botCmd({ guildId: g.id, a, arg });
  if (!r.ok) toast(r.error === 'notFound' ? tx('notFound') : r.error === 'noChannel' ? tx('needChannel') : r.error, { kind: 'error' });
  return r;
}

// ---------------------------------------------------------------- Ansicht
export function view() {
  const root = h('div', { class: 'page dc' });
  if (hasToken === null) api.botHasToken().then((v) => {
    hasToken = v;
    refresh();
  });
  root.append(hero());
  const s = st();
  if (hasToken === false || (s.status === 'error' && (s.error === 'badToken' || s.error === 'noToken'))) root.append(setupCard());
  else if (s.status === 'online') root.append(...dashboard());
  else if (s.status === 'connecting') root.append(h('div', { class: 'dc-empty' }, h('div', { class: 'dc-spinner' }), h('p', { text: tx('connecting') })));
  else if (s.status === 'error') root.append(h('div', { class: 'dc-card dc-error' }, icon('alert', 18), h('span', { text: s.error })));
  clearInterval(tickTimer);
  tickTimer = setInterval(tickProgress, 500);
  return root;
}
function refresh() {
  if (S.view.kind !== 'discord') return;
  const page = $('#content .page.dc');
  if (!page) return;
  // Fokus und Eingabe im Suchfeld behalten
  const input = page.querySelector('.dc-add input');
  const val = input ? input.value : '';
  const focused = input && document.activeElement === input;
  const next = view();
  page.replaceWith(next);
  const ni = next.querySelector('.dc-add input');
  if (ni) {
    ni.value = val;
    if (focused) ni.focus();
  }
}
function statusPill() {
  const s = st().status;
  return h('span', { class: `dc-pill ${s}` }, h('i'), tx(s));
}
function hero() {
  const s = st();
  const u = s.user;
  const running = s.status === 'online' || s.status === 'connecting';
  return h('div', { class: 'dc-hero' },
    h('div', { class: 'dc-avatar' }, u && u.avatar ? h('img', { src: u.avatar, alt: '' }) : h('span', { html: svg('discord', 30) })),
    h('div', { class: 'dc-hero-text' },
      h('div', { class: 'dc-hero-top' }, h('h1', { text: u ? u.name : tx('title') }), statusPill()),
      h('p', { text: tx('sub') })),
    h('div', { class: 'dc-hero-actions' },
      hasToken ? h('button', { class: `btn ${running ? '' : 'primary'}`, onclick: async () => {
        if (running) await api.botStop();
        else await api.botStart();
      } }, icon(running ? 'close' : 'play', 15), tx(running ? 'stop' : 'start')) : null,
      s.invite ? h('button', { class: 'btn', onclick: () => api.openExternal(s.invite) }, icon('plus', 15), tx('invite')) : null,
      hasToken ? h('button', { class: 'icon-btn', title: tx('token'), html: svg('more', 18), onclick: (e) => {
        const r = e.currentTarget.getBoundingClientRect();
        showMenu([
          { label: tx('token'), run: () => {
            hasToken = false;
            refresh();
          } },
          { label: tx('autostart'), checked: !!S.settings.botAuto, run: () => {
            S.settings.botAuto = !S.settings.botAuto;
            A.saveSettings();
          } },
          { label: t('setDiscordMute'), checked: S.settings.discordMute !== false, run: () => {
            S.settings.discordMute = S.settings.discordMute === false;
            A.saveSettings();
            applyRemote(S.bot);
          } },
        ], r.right, r.bottom + 4, { alignRight: true });
      } }) : null));
}
function setupCard() {
  const s = st();
  const input = h('input', { class: 'input', type: 'password', placeholder: tx('tokenPh'), spellcheck: 'false', autocomplete: 'off' });
  const auto = h('input', { type: 'checkbox', checked: S.settings.botAuto !== false });
  const steps = ['step1', 'step2', 'step3', 'step4'].map((k, i) => h('li', {}, h('b', { text: String(i + 1) }), h('span', { text: tx(k) })));
  return h('div', { class: 'dc-card dc-setup' },
    h('h2', { text: tx('setupTitle') }),
    s.error === 'badToken' ? h('p', { class: 'dc-warn', text: tx('badToken') }) : null,
    h('ol', { class: 'dc-steps' }, steps),
    h('button', { class: 'btn', onclick: () => api.openExternal('https://discord.com/developers/applications') }, icon('open', 15), tx('portal')),
    h('div', { class: 'dc-token' }, input, h('button', { class: 'btn primary', onclick: async () => {
      const v = input.value.trim();
      if (!v) return input.focus();
      await api.botSetToken(v);
      S.settings.botAuto = auto.checked;
      A.saveSettings();
      hasToken = true;
      toast(tx('tokenSaved'));
      refresh();
      await api.botStart();
    } }, icon('play', 15), tx('saveStart'))),
    h('label', { class: 'check' }, auto, tx('autostart')));
}
function dashboard() {
  const s = st();
  const gs = s.guilds || [];
  if (!gs.length) return [h('div', { class: 'dc-card dc-empty' }, h('p', { text: tx('noGuilds') }), s.invite ? h('button', { class: 'btn primary', onclick: () => api.openExternal(s.invite) }, icon('plus', 15), tx('invite')) : null)];
  const g = guild();
  guildId = g.id;
  const out = [];
  if (gs.length > 1) out.push(h('div', { class: 'chips dc-guilds' }, gs.map((x) => h('button', { class: `chip ${x.id === g.id ? 'on' : ''}`, onclick: () => {
    guildId = x.id;
    refresh();
  } }, x.icon ? h('img', { src: x.icon, alt: '' }) : null, x.name))));
  out.push(h('div', { class: 'dc-grid' },
    h('div', { class: 'dc-main' }, nowCard(g), addCard(g), queueCard(g)),
    h('div', { class: 'dc-side' }, voiceCard(g), activityCard(), h('div', { class: 'dc-card dc-cmds' }, h('h3', { text: tx('commands') }), h('p', { class: 'hint', text: tx('cmdHint') })))));
  return out;
}
function nowCard(g) {
  const ss = g.session;
  const cur = ss && ss.current;
  const mode = ss ? ss.mode : 'queue';
  const seg = h('div', { class: 'seg dc-mode' },
    h('button', { class: mode === 'queue' ? 'on' : '', text: tx('modeQueue'), onclick: () => mode !== 'queue' && cmd('stop') }),
    h('button', { class: mode === 'sync' ? 'on' : '', text: tx('modeSync'), onclick: () => {
      if (!ss || !ss.channelId) return toast(tx('needChannel'), { kind: 'error' });
      cmd('sync');
    } }));
  if (!cur) {
    return h('div', { class: 'dc-card dc-now empty' },
      h('div', { class: 'dc-now-art ph', html: svg('discord', 46) }),
      h('div', { class: 'dc-now-body' }, h('h2', { text: tx('nothing') }), h('p', { class: 'hint', text: mode === 'sync' ? tx('syncInfo') : tx('nothingHint') }), seg));
  }
  const vol = h('input', { type: 'range', class: 'dc-vol', min: 0, max: 300, step: 5, value: Math.round(ss.volume * 100) });
  vol.addEventListener('change', () => cmd('volume', Number(vol.value) / 100));
  vol.addEventListener('input', () => (vol.nextSibling.textContent = `${vol.value} %`));
  return h('div', { class: `dc-card dc-now ${ss.paused ? 'paused' : 'playing'}` },
    h('div', { class: 'dc-now-bg', style: { backgroundImage: cur.cover ? `url("${cur.cover}")` : 'none' } }),
    h('div', { class: 'dc-now-art' }, cur.cover ? h('img', { src: cur.cover, alt: '', referrerpolicy: 'no-referrer' }) : h('div', { class: 'ph', html: svg('note', 48) }),
      h('div', { class: 'dc-eq' }, h('i'), h('i'), h('i'), h('i'))),
    h('div', { class: 'dc-now-body' },
      h('div', { class: 'dc-now-kicker', text: mode === 'sync' ? tx('modeSync') : cur.requester ? `${tx('by')} ${cur.requester}` : '' }),
      h('h2', { text: cur.title || '–' }),
      h('div', { class: 'dc-now-artist', text: cur.artist || '' }),
      h('div', { class: 'dc-prog', 'data-el': ss.elapsed, 'data-at': ss.at, 'data-dur': cur.duration || 0, 'data-paused': ss.paused ? '1' : '' },
        h('span', { class: 'cur', text: fmtTime(ss.elapsed) }), h('div', { class: 'track' }, h('i')), h('span', { text: cur.duration ? fmtTime(cur.duration) : '' })),
      h('div', { class: 'dc-ctl' },
        h('button', { class: 'icon-btn', title: 'Shuffle', html: svg('shuffle', 18), onclick: () => cmd('shuffle') }),
        h('button', { class: 'icon-btn', html: svg('prev', 20), onclick: () => cmd('prev') }),
        h('button', { class: 'play-btn', html: svg(ss.paused ? 'play' : 'pause', 22), onclick: () => cmd(mode === 'sync' ? 'toggle' : ss.paused ? 'resume' : 'pause') }),
        h('button', { class: 'icon-btn', html: svg('next', 20), onclick: () => cmd('next') }),
        h('button', { class: `icon-btn ${ss.loop !== 'off' ? 'on' : ''}`, html: svg(ss.loop === 'one' ? 'repeat1' : 'repeat', 18), onclick: () => cmd('loop') }),
        h('div', { class: 'spacer' }),
        icon('volume', 16), vol, h('span', { class: 'dc-vol-v', text: `${Math.round(ss.volume * 100)} %` })),
      seg));
}
function tickProgress() {
  const el = $('#content .dc-prog');
  if (!el) return;
  const dur = Number(el.dataset.dur);
  const t = Number(el.dataset.el) + (el.dataset.paused ? 0 : (Date.now() - Number(el.dataset.at)) / 1000);
  el.querySelector('.cur').textContent = fmtTime(Math.min(t, dur || t));
  if (dur) el.querySelector('.track i').style.width = `${Math.min(100, (t / dur) * 100)}%`;
}
function addCard(g) {
  const input = h('input', { class: 'input', placeholder: tx('addPh'), spellcheck: 'false' });
  const go = async () => {
    const q = input.value.trim();
    if (!q) return;
    if (!g.session || !g.session.channelId) return toast(tx('needChannel'), { kind: 'error' });
    input.disabled = true;
    const r = await cmd('play', q);
    input.disabled = false;
    if (r && r.ok) {
      input.value = '';
      toast(tx('sent'));
    }
  };
  input.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  const P = S.player;
  return h('div', { class: 'dc-card dc-add' },
    h('div', { class: 'get-search' }, input, h('button', { class: 'btn primary', onclick: go }, icon('play', 14), tx('play'))),
    h('div', { class: 'dc-add-row' },
      h('button', { class: 'btn small', onclick: () => {
        if (!g.session || !g.session.channelId) return toast(tx('needChannel'), { kind: 'error' });
        const paths = P.queue.slice(Math.max(0, P.pos));
        if (paths.length) cmd('local', { paths, replace: true }).then((r) => r && r.ok && toast(tx('sent')));
      } }, icon('queue', 14), tx('sendQueue')),
      h('button', { class: 'btn small', onclick: (e) => {
        if (!g.session || !g.session.channelId) return toast(tx('needChannel'), { kind: 'error' });
        const r = e.currentTarget.getBoundingClientRect();
        showMenu((S.playlists || []).filter((p) => p.paths.length).map((p) => ({ label: `${p.name} (${p.paths.length})`, run: () => cmd('local', { paths: p.paths.slice(), replace: true }).then((x) => x && x.ok && toast(tx('sent'))) })), r.left, r.bottom + 4);
      } }, icon('list', 14), tx('sendPlaylist'))));
}
function queueCard(g) {
  const ss = g.session;
  const q = ss ? ss.queue : [];
  return h('div', { class: 'dc-card dc-queue' },
    h('h3', {}, tx('queue'), q.length ? h('span', { class: 'sub', text: ` · ${q.length + (ss.more || 0)}` }) : null),
    q.length ? h('div', { class: 'dc-q' }, q.map((x, i) => h('div', { class: 'dc-q-item', onclick: () => cmd('jump', ss.index + 1 + i) },
      h('span', { class: 'n', text: i + 1 }),
      x.cover ? h('img', { src: x.cover, alt: '', referrerpolicy: 'no-referrer' }) : h('div', { class: 'ph', html: svg('note', 14) }),
      h('span', { class: 'tt' }, h('span', { class: 'name', text: x.title || '–' }), h('span', { class: 'sub', text: [x.artist, x.requester ? `${tx('by')} ${x.requester}` : ''].filter(Boolean).join(' · ') })),
      h('span', { class: 'time', text: x.duration ? fmtTime(x.duration) : '' }),
      h('button', { class: 'icon-btn small', html: svg('close', 14), onclick: (e) => {
        e.stopPropagation();
        cmd('remove', ss.index + 1 + i);
      } }))), ss.more ? h('p', { class: 'hint', text: `+${ss.more} ${tx('more')}` }) : null) : h('p', { class: 'hint', text: tx('queueEmpty') }));
}
function voiceCard(g) {
  const ss = g.session;
  return h('div', { class: 'dc-card dc-voice' },
    h('h3', { text: tx('voice') }),
    g.voice.map((ch) => {
      const here = ss && ss.channelId === ch.id;
      return h('div', { class: `dc-ch ${here ? 'here' : ''}` },
        h('div', { class: 'dc-ch-head' }, h('span', { class: 'dc-ch-ico', html: svg('volume', 15) }), h('span', { class: 'name', text: ch.name }),
          here ? h('button', { class: 'btn small', onclick: () => cmd('leave') }, tx('leave')) : h('button', { class: 'btn small', onclick: () => api.botCmd({ guildId: g.id, a: 'join', arg: ch.id }).then((r) => !r.ok && toast(r.error, { kind: 'error' })) }, tx('join'))),
        ch.members.length ? h('div', { class: 'dc-members' }, ch.members.map((m) => h('span', { class: 'dc-member', title: m.name }, h('img', { src: m.avatar, alt: '' }), h('span', { text: m.name })))) : null);
    }));
}
function activityCard() {
  const log = (st().log || []).filter((l) => l.kind !== 'error').slice(0, 8);
  if (!log.length) return null;
  const ico = { play: 'note', sync: 'link', join: 'volume', ready: 'check' };
  return h('div', { class: 'dc-card dc-log' }, h('h3', { text: tx('activity') }),
    log.map((l) => h('div', { class: 'dc-log-item' }, h('span', { class: 'dc-log-ico', html: svg(ico[l.kind] || 'note', 14) }), h('span', { class: 'tt', text: l.text }), h('span', { class: 'sub', text: new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }))));
}
