'use strict';

// Tuneline - Hauptprozess: Fenster, Bibliothek, Dateien für den Player, Tags, Downloads und Updates.
// Abspielen, Warteschlange, Equalizer und alle Ansichten leben im Renderer.
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, Tray, nativeTheme, nativeImage, net, protocol, safeStorage, globalShortcut } = require('electron');
const createAutostart = require('./autostart');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Readable } = require('stream');
const { Library, isAudio, extOf } = require('./library');
const { writeTags, canEmbedCover, Downloader, run } = require('./tools');
const spotify = require('./spotify');
const { Lyrics, History, Discord, Remote } = require('./extras');
const { CoverFinder, norm: coverNorm } = require('./covers');
const { t: tr } = require('./shared/i18n');

const APP_ID = 'win.mert.Tuneline';
const REPO = 'erqf1/tuneline';
// --selftest <ordner>: Selbsttest; --siteshots <ordner>: Bilder für die Website (beides unsichtbar)
const testArg = ['--selftest', '--siteshots', '--record'].find((a) => process.argv.includes(a));
const selfTest = testArg ? process.argv[process.argv.indexOf(testArg) + 1] : null;

if (process.platform === 'win32') app.setAppUserModelId(APP_ID);
if (selfTest) {
  app.setPath('userData', path.join(selfTest, 'userdata'));
  app.commandLine.appendSwitch('mute-audio');
  // Selbsttest läuft unsichtbar: Fehler nur ausgeben, nie als Fehlerfenster zeigen
  process.on('uncaughtException', (e) => {
    console.log('Fehler im Selbsttest:', e && e.stack ? e.stack : e);
    app.exit(1);
  });
}
// Eigenes Schema: Oberfläche, Musik und Cover kommen vom selben Ursprung - sonst liefert Web Audio
// (Equalizer, Visualizer) bei file://-Dateien nur Stille.
protocol.registerSchemesAsPrivileged([{ scheme: 'tune', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }]);
// Medientasten gehen über die Media Session; der Player soll auch im Hintergrund nicht gedrosselt werden
app.commandLine.appendSwitch('disable-renderer-backgrounding');

let win = null;
let lib = null;
let dl = null;
let lyrics = null;
let history = null;
let covers = null;
const discord = new Discord();
let remote = null;
let settings = {};
const pendingFiles = [];

const userFile = (name) => path.join(app.getPath('userData'), name);
const t = (key, vars) => tr(settings.language || 'en', key, vars);
const send = (ch, payload) => {
  if (win && !win.isDestroyed()) win.webContents.send(ch, payload);
};

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

/** Musikdateien aus der Befehlszeile ("Öffnen mit Tuneline") */
function filesFromArgs(argv, cwd) {
  const out = [];
  const args = argv.slice(app.isPackaged ? 1 : 2);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--selftest' || a === '--siteshots') {
      i++;
      continue;
    }
    if (!a || a.startsWith('-')) continue;
    const p = path.resolve(cwd || process.cwd(), a);
    if (p === path.resolve(app.getAppPath())) continue;
    try {
      if (fs.statSync(p).isDirectory() || isAudio(p)) out.push(p);
    } catch {
      // gibt es nicht
    }
  }
  return out;
}

// tuneline://song?t=…&a=… von der Teilen-Seite (mert.win/tune/s/): nur Angaben, keine Datei
let pendingShare = null;
function shareFromArgs(argv) {
  const link = (argv || []).find((a) => /^tuneline:\/\//i.test(String(a)));
  if (!link) return null;
  try {
    const u = new URL(link);
    if (u.hostname !== 'song' && u.pathname.replace(/^\/+/, '') !== 'song') return null;
    const g = (k) => (u.searchParams.get(k) || '').slice(0, 300);
    const out = { kind: g('k') === 'album' ? 'album' : 'song', title: g('t'), artist: g('a'), album: g('al'), year: g('y'), duration: Number(g('d')) || 0 };
    return out.title || out.album ? out : null;
  } catch {
    return null;
  }
}
function openShare(sh) {
  if (!sh) return;
  if (win && !win.webContents.isLoading()) send('share:open', sh);
  else pendingShare = sh;
}
// ---------------------------------------------------------------- Mit dem System starten (1.7)
// An: Start beim Anmelden unsichtbar (--hidden), Symbol im Infobereich, Schließen versteckt nur.
// Dann ist alles schon geladen und Dateien gehen per Doppelklick sofort auf.
let auto = null;
let tray = null;
let trayTemplate = null;
let quitting = false;
let revealed = false;
let hiddenNow = false;
function reveal() {
  if (!win) return;
  hiddenNow = false;
  revealed = true;
  // im Selbsttest nie ein Fenster zeigen
  if (selfTest) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
function quitForReal() {
  quitting = true;
  app.quit();
}
function updateTray() {
  const want = !!settings.autostart || hiddenNow;
  if (!want) {
    if (tray && tray.destroy) tray.destroy();
    tray = null;
    trayTemplate = null;
    return;
  }
  trayTemplate = [
    { label: t('trayOpen'), click: reveal },
    { label: t('playPause'), click: () => send('player:command', 'toggle') },
    { type: 'separator' },
    { label: t('trayQuit'), click: quitForReal },
  ];
  // im Selbsttest kein echtes Symbol in der Taskleiste
  if (selfTest) {
    tray = tray || { test: true };
    return;
  }
  if (!tray) {
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'icon.png')).resize({ width: 16, height: 16 }));
    tray.setToolTip('Tuneline');
    tray.on('click', reveal);
  }
  tray.setContextMenu(Menu.buildFromTemplate(trayTemplate));
}

if (!selfTest && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv, cwd) => {
    const list = filesFromArgs(argv, cwd);
    if (win) {
      reveal();
      if (list.length) send('app:open-files', list);
      openShare(shareFromArgs(argv));
    }
  });
}
app.on('open-url', (e, url) => {
  e.preventDefault();
  openShare(shareFromArgs([url]));
});
pendingShare = shareFromArgs(process.argv);
app.on('open-file', (e, file) => {
  e.preventDefault();
  if (win && !win.webContents.isLoading()) send('app:open-files', [file]);
  else pendingFiles.push(file);
});

// ---------------------------------------------------------------- tune:// - Oberfläche, Musik, Cover
const MIME = {
  html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg+xml',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg',
  opus: 'audio/ogg', weba: 'audio/webm', webm: 'audio/webm', mka: 'audio/x-matroska', aiff: 'audio/aiff', aif: 'audio/aiff', wma: 'audio/x-ms-wma',
};

function fileResponse(file, req) {
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return new Response('not found', { status: 404 });
  }
  const type = MIME[extOf(file)] || 'application/octet-stream';
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') || '');
  if (range && st.size) {
    let start = range[1] === '' ? Math.max(0, st.size - Number(range[2])) : Number(range[1]);
    let end = range[1] !== '' && range[2] !== '' ? Number(range[2]) : st.size - 1;
    end = Math.min(end, st.size - 1);
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${st.size}` } });
    return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), {
      status: 206,
      headers: { 'Content-Type': type, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Accept-Ranges': 'bytes' },
    });
  }
  return new Response(Readable.toWeb(fs.createReadStream(file)), {
    headers: { 'Content-Type': type, 'Content-Length': String(st.size), 'Accept-Ranges': 'bytes' },
  });
}

function setupProtocol() {
  const uiRoot = path.join(__dirname, 'renderer');
  protocol.handle('tune', (req) => {
    // alles unter tune://app/ - ein Ursprung, damit Web Audio die Musik lesen darf
    const u = new URL(req.url);
    if (u.host !== 'app') return new Response('not found', { status: 404 });
    const rel = decodeURIComponent(u.pathname);
    if (rel === '/media') {
      // Pfad steht als ?p= dabei; nur Musikdateien, nichts anderes von der Platte
      const file = u.searchParams.get('p') || '';
      if (!path.isAbsolute(file) || !isAudio(file)) return new Response('forbidden', { status: 403 });
      return fileResponse(file, req);
    }
    if (rel.startsWith('/cover/')) return fileResponse(path.join(lib.coverDir, path.basename(rel)), req);
    if (rel.startsWith('/test/') && selfTest) return fileResponse(path.join(selfTest, path.basename(rel)), req);
    const file = path.normalize(path.join(uiRoot, rel));
    if (!file.startsWith(uiRoot)) return new Response('forbidden', { status: 403 });
    return fileResponse(file, req);
  });
}

// ---------------------------------------------------------------- Fenster
// Aussehen der Programme: Windows 11 (Fluent) unter Windows, GNOME (libadwaita) unter Linux
function skinOf(look) {
  if (look === 'fluent' || look === 'adwaita' || look === 'standard' || look === 'acryl') return look;
  return process.platform === 'win32' ? 'fluent' : process.platform === 'linux' ? 'adwaita' : 'standard';
}
const isWin11 = process.platform === 'win32' && Number((os.release().split('.')[2]) || 0) >= 22000;
let chrome = { overlay: false, mica: false };
function overlayColors(dark) {
  const skin = skinOf(settings.look);
  if (skin === 'adwaita') return { color: dark ? '#1e1e1e' : '#ffffff', symbolColor: dark ? '#ffffff' : '#2e3436', height: 47 };
  // unter Windows durchsichtig über Mica, sonst in der Fensterfarbe
  const color = process.platform === 'win32' ? '#00000000' : dark ? '#202020' : '#f3f3f3';
  return { color, symbolColor: dark ? '#ffffff' : '#1b1b1b', height: 48 };
}
function themeDark() {
  return settings.mode === 'dark' || (settings.mode !== 'light' && nativeTheme.shouldUseDarkColors);
}

function createWindow() {
  const state = settings.window || {};
  const light = settings.mode === 'light' || (settings.mode !== 'dark' && !nativeTheme.shouldUseDarkColors);
  nativeTheme.themeSource = settings.mode === 'light' || settings.mode === 'dark' ? settings.mode : 'system';
  const skin = skinOf(settings.look);
  // Eigene Titelleiste mit den Fensterknöpfen des Systems (Window Controls Overlay) für Windows 11 und GNOME
  const overlay = (skin === 'fluent' || skin === 'adwaita') && process.platform !== 'darwin';
  // Tests/Bilder: ohne Mica (ein unsichtbares Fenster sieht den Desktop nicht)
  const mica = overlay && skin === 'fluent' && isWin11 && !selfTest;
  chrome = { overlay, mica };
  win = new BrowserWindow({
    ...(overlay ? { titleBarStyle: 'hidden', titleBarOverlay: overlayColors(!light) } : {}),
    ...(mica ? { backgroundMaterial: 'mica' } : {}),
    width: state.width || 1180,
    height: state.height || 760,
    x: state.x,
    y: state.y,
    minWidth: 720,
    minHeight: 500,
    show: false,
    title: 'Tuneline',
    backgroundColor: mica ? '#00000000' : light ? '#f3f4f2' : '#141614',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  if (state.maximized) win.maximize();
  win.loadURL('tune://app/index.html');
  win.once('ready-to-show', () => {
    // unsichtbar gestartet (beim Anmelden): Fenster bleibt versteckt, bis man es braucht
    if (!selfTest && !hiddenNow) win.show();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win.webContents.getURL()) e.preventDefault();
  });
  const remember = () => {
    if (!win || win.isDestroyed() || win.isMinimized()) return;
    const maximized = win.isMaximized();
    const b = maximized ? settings.window || {} : win.getBounds();
    settings.window = { x: b.x, y: b.y, width: b.width, height: b.height, maximized };
  };
  win.on('resize', remember);
  win.on('move', remember);
  win.on('maximize', remember);
  win.on('unmaximize', remember);
  win.on('close', (e) => {
    send('app:closing');
    // mit „Mit dem System starten“ nur verstecken, damit Dateien weiter sofort aufgehen
    if (!quitting && settings.autostart) {
      e.preventDefault();
      win.hide();
    }
  });
  win.on('closed', () => {
    win = null;
  });
}

function buildMenu() {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
    return;
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]));
}

// Knöpfe in der Taskleiste (Windows): zurück, Wiedergabe, weiter. Die Bilder zeichnet der Renderer.
let thumbIcons = null;
function setThumbar(playing) {
  if (process.platform !== 'win32' || !win || !thumbIcons) return;
  const img = (k) => nativeImage.createFromDataURL(thumbIcons[k]);
  win.setThumbarButtons([
    { tooltip: t('prev'), icon: img('prev'), click: () => send('player:command', 'prev') },
    { tooltip: playing ? t('pause') : t('play'), icon: img(playing ? 'pause' : 'play'), click: () => send('player:command', 'toggle') },
    { tooltip: t('next'), icon: img('next'), click: () => send('player:command', 'next') },
  ]);
}

// ---------------------------------------------------------------- IPC: Einstellungen und App
ipcMain.handle('settings:get', () => settings);
ipcMain.handle('settings:set', (_e, next) => {
  const wasAuto = !!settings.autostart;
  settings = { ...next, window: settings.window };
  if (auto && !!settings.autostart !== wasAuto) auto.set(!!settings.autostart);
  if (!!settings.autostart !== wasAuto || tray) updateTray();
  nativeTheme.themeSource = settings.mode === 'light' || settings.mode === 'dark' ? settings.mode : 'system';
  if (win && chrome.overlay) {
    try {
      win.setTitleBarOverlay(overlayColors(themeDark()));
    } catch {
      // ältere Systeme
    }
  }
  writeJson(userFile('settings.json'), settings);
  return true;
});
ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  platform: process.platform,
  dark: nativeTheme.shouldUseDarkColors,
  chrome,
  win11: isWin11,
  selfTest: !!selfTest,
  musicDir: app.getPath('music'),
  // im Selbsttest nie die echte Vidline-Bibliothek anfassen
  vidline: !selfTest && !lib.migratedVidline && fs.existsSync(path.join(Library.vidlineDir(os.homedir(), app.getPath('appData')), 'music', 'library.json')),
}));
ipcMain.handle('app:initial-files', () => {
  const list = [...filesFromArgs(process.argv, process.cwd()), ...pendingFiles];
  pendingFiles.length = 0;
  return list;
});
ipcMain.handle('app:now-playing', (_e, { title, playing }) => {
  if (!win) return;
  win.setTitle(title || 'Tuneline');
  setThumbar(!!playing);
});
ipcMain.handle('app:thumb-icons', (_e, icons) => {
  thumbIcons = icons;
  setThumbar(false);
});
ipcMain.handle('app:quit', () => app.quit());
// Neustart, z. B. damit ein anderer Stil (mit/ohne eigene Titelleiste) gleich ganz gilt
ipcMain.handle('app:relaunch', () => {
  if (selfTest) return false;
  app.relaunch();
  app.quit();
  return true;
});
nativeTheme.on('updated', () => {
  send('app:system-theme', nativeTheme.shouldUseDarkColors);
  if (win && chrome.overlay) {
    try {
      win.setTitleBarOverlay(overlayColors(themeDark()));
    } catch {
      // ältere Systeme
    }
  }
});

// ---------------------------------------------------------------- IPC: Bibliothek
ipcMain.handle('lib:get', () => lib.snapshot());
ipcMain.handle('lib:import', (_e, paths, playlist) => lib.import(paths, playlist || null));
ipcMain.handle('lib:remove', (_e, paths) => lib.remove(paths));
ipcMain.handle('lib:refresh', (_e, p) => lib.refresh(p));
ipcMain.handle('lib:played', (_e, p) => {
  lib.played(p);
  const s = lib.find(p);
  if (s) history.add({ p: s.path, t: Date.now(), d: Math.round(s.duration || 0) });
});
ipcMain.handle('stats:history', () => history.items);
// In den Papierkorb (nicht endgültig) und aus der Bibliothek nehmen
ipcMain.handle('lib:trash', async (_e, paths) => {
  const done = [];
  const failed = [];
  for (const p of paths) {
    try {
      // Selbsttest: nicht in den echten Papierkorb
      if (selfTest) fs.unlinkSync(p);
      else await shell.trashItem(p);
      done.push(p);
    } catch {
      if (!fs.existsSync(p)) done.push(p);
      else failed.push(p);
    }
  }
  if (done.length) lib.remove(done);
  return { done: done.length, failed };
});
ipcMain.handle('lyrics:get', (_e, info) => lyrics.get(info));
ipcMain.handle('discord:set', (_e, { on, appId, activity }) => {
  if (!on || !appId) return discord.close();
  discord.connect(appId);
  discord.set(activity);
});
ipcMain.handle('remote:start', async () => {
  if (!remote) {
    remote = new Remote({
      coverFile: (name) => (name ? path.join(lib.coverDir, path.basename(name)) : null),
      onCommand: (c) => send('remote:command', c),
      library: () => ({ songs: lib.songs, playlists: lib.playlists }),
    });
  }
  return { url: await remote.start(require('./remote-page')), ips: remote.addresses() };
});
ipcMain.handle('remote:stop', () => {
  if (remote) remote.stop();
});
ipcMain.handle('remote:state', (_e, st) => {
  if (remote) remote.state = st;
});
ipcMain.handle('lib:like', (_e, paths, on) => lib.setLiked(paths, on));
ipcMain.handle('lib:check-missing', () => lib.checkMissing());
ipcMain.handle('pl:create', (_e, name, paths) => lib.createPlaylist(name, paths || []));
ipcMain.handle('pl:rename', (_e, id, name) => lib.renamePlaylist(id, name));
ipcMain.handle('pl:delete', (_e, id) => lib.deletePlaylist(id));
ipcMain.handle('pl:add', (_e, id, paths) => lib.addToPlaylist(id, paths));
ipcMain.handle('pl:remove', (_e, id, idx) => lib.removeFromPlaylist(id, idx));
ipcMain.handle('pl:move', (_e, id, idx, to) => lib.movePlaylistItems(id, idx, to));
ipcMain.handle('pl:import-m3u', async () => {
  const r = await dialog.showOpenDialog(win, { title: t('importM3u'), properties: ['openFile'], filters: [{ name: 'M3U', extensions: ['m3u', 'm3u8'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  return lib.importM3u(r.filePaths[0]);
});
ipcMain.handle('pl:export-m3u', async (_e, id) => {
  const p = lib.playlist(id);
  if (!p) return false;
  const r = await dialog.showSaveDialog(win, { title: t('exportM3u'), defaultPath: path.join(app.getPath('music'), `${p.name.replace(/[\\/:*?"<>|]/g, '_')}.m3u8`), filters: [{ name: 'M3U', extensions: ['m3u8', 'm3u'] }] });
  if (r.canceled || !r.filePath) return false;
  return lib.exportM3u(id, r.filePath);
});
ipcMain.handle('folders:add', async () => {
  const r = await dialog.showOpenDialog(win, { title: t('watchFolder'), properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return false;
  lib.addFolder(r.filePaths[0]);
  return true;
});
ipcMain.handle('folders:add-path', (_e, dir) => lib.addFolder(dir));
ipcMain.handle('folders:remove', (_e, dir) => lib.removeFolder(dir));
ipcMain.handle('lib:vidline', () => lib.importVidline(selfTest ? path.join(selfTest, 'vidline') : Library.vidlineDir(os.homedir(), app.getPath('appData'))));

// ---------------------------------------------------------------- IPC: Dateien
ipcMain.handle('file:open-dialog', async (_e, { title, folders = false } = {}) => {
  const r = await dialog.showOpenDialog(win, {
    title,
    properties: folders ? ['openDirectory', 'multiSelections'] : ['openFile', 'multiSelections'],
    filters: folders ? undefined : [{ name: t('music'), extensions: require('./library').AUDIO }],
  });
  return r.canceled ? [] : r.filePaths;
});
ipcMain.handle('file:pick-folder', async (_e, { title, current } = {}) => {
  const r = await dialog.showOpenDialog(win, { title, defaultPath: current, properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('file:pick-image', async (_e, { title } = {}) => {
  const r = await dialog.showOpenDialog(win, { title, properties: ['openFile'], filters: [{ name: 'Bild', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  const img = nativeImage.createFromPath(r.filePaths[0]);
  if (img.isEmpty()) return null;
  return img.toDataURL();
});
ipcMain.handle('shell:open-external', (_e, url) => {
  if (/^https?:\/\//i.test(url)) shell.openExternal(url);
});
ipcMain.handle('shell:reveal', (_e, p) => shell.showItemInFolder(p));

// ---------------------------------------------------------------- IPC: Tags
ipcMain.handle('tags:can-cover', (_e, file) => canEmbedCover(file));
ipcMain.handle('tags:write', async (_e, file, tags, coverDataUrl) => {
  let cover = null;
  let tmp = null;
  if (coverDataUrl === 'remove') cover = 'remove';
  else if (coverDataUrl) {
    // als JPEG: geht in mp3, m4a und flac; größer als 1400 px bringt nichts
    let img = nativeImage.createFromDataURL(coverDataUrl);
    const { width, height } = img.getSize();
    if (Math.max(width, height) > 1400) img = img.resize(width >= height ? { width: 1400, quality: 'best' } : { height: 1400, quality: 'best' });
    tmp = path.join(os.tmpdir(), `tuneline-cover-${process.pid}-${Date.now()}.jpg`);
    fs.writeFileSync(tmp, img.toJPEG(92));
    cover = tmp;
  }
  const r = await writeTags(file, tags, cover);
  if (tmp) fs.promises.unlink(tmp).catch(() => {});
  if (r.ok) lib.refresh(file);
  return r;
});

// ---------------------------------------------------------------- Globale Tastenkürzel (gehen auch im Hintergrund)
const SHORTCUT_DEFAULTS = {
  toggle: 'CommandOrControl+Alt+Space', next: 'CommandOrControl+Alt+Right', prev: 'CommandOrControl+Alt+Left',
  volUp: 'CommandOrControl+Alt+Up', volDown: 'CommandOrControl+Alt+Down', mute: 'CommandOrControl+Alt+M',
  like: 'CommandOrControl+Alt+L', shuffle: 'CommandOrControl+Alt+S', repeat: 'CommandOrControl+Alt+R',
  now: 'CommandOrControl+Alt+N', window: 'CommandOrControl+Alt+T',
};
let shortcutState = {}; // Aktion -> { accel, ok, error: '' | 'taken' | 'duplicate', other }
function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
function runShortcut(action) {
  if (action === 'window') {
    if (!win) return;
    if (win.isVisible() && !win.isMinimized() && win.isFocused()) win.minimize();
    else showWindow();
    return;
  }
  if (action === 'now') showWindow();
  send('shortcut', action);
}
/** Alle Kürzel neu anmelden. register() liefert false, wenn ein anderes Programm die Kombination schon hat. */
function applyShortcuts() {
  globalShortcut.unregisterAll();
  shortcutState = {};
  const map = { ...SHORTCUT_DEFAULTS, ...(settings.shortcuts || {}) };
  const used = new Map();
  for (const [action, accel] of Object.entries(map)) {
    if (!SHORTCUT_DEFAULTS[action]) continue;
    if (!accel || settings.globalKeys === false) {
      shortcutState[action] = { accel: accel || '', ok: !accel, error: '' };
      continue;
    }
    if (used.has(accel)) {
      shortcutState[action] = { accel, ok: false, error: 'duplicate', other: used.get(accel) };
      continue;
    }
    used.set(accel, action);
    let ok = false;
    try {
      ok = globalShortcut.register(accel, () => runShortcut(action));
    } catch {
      ok = false;
    }
    shortcutState[action] = { accel, ok, error: ok ? '' : 'taken' };
  }
  return shortcutState;
}
ipcMain.handle('shortcuts:get', () => ({ defaults: SHORTCUT_DEFAULTS, state: shortcutState }));
ipcMain.handle('shortcuts:apply', () => applyShortcuts());

// ---------------------------------------------------------------- IPC: Cover suchen (iTunes, Deezer, MusicBrainz)
const tagsOf = (x) => ({ title: x.title, artist: x.artist, album: x.album, albumArtist: x.albumArtist, year: x.year || '', track: x.track || '', genre: x.genre });
/** Cover übernehmen: in die Bibliothek und auf Wunsch in die Dateien (Ton wird nur kopiert) */
async function applyCover(paths, src, writeFile) {
  const buf = Buffer.isBuffer(src) ? src : await covers.download(src);
  let img = nativeImage.createFromBuffer(buf);
  if (img.isEmpty()) return { ok: false, error: 'image' };
  const name = lib.setCover(paths, buf);
  let written = 0;
  let failed = 0;
  if (writeFile) {
    const { width, height } = img.getSize();
    if (Math.max(width, height) > 1400) img = img.resize(width >= height ? { width: 1400, quality: 'best' } : { height: 1400, quality: 'best' });
    const tmp = path.join(os.tmpdir(), `tuneline-cover-${process.pid}-${Date.now()}.jpg`);
    fs.writeFileSync(tmp, img.toJPEG(92));
    for (const p of paths) {
      const x = lib.find(p);
      if (!x || !canEmbedCover(p)) continue;
      const r = await writeTags(p, tagsOf(x), tmp);
      if (r.ok) {
        written++;
        lib.refresh(p);
      } else failed++;
    }
    fs.promises.unlink(tmp).catch(() => {});
  }
  return { ok: true, cover: name, written, failed };
}
let coverBusy = false;
/** Fehlende Cover suchen; nimmt nur sichere Treffer (Interpret und Album passen genau) */
async function findMissingCovers(onlyPaths = null, opts = {}) {
  if (coverBusy) return { ok: false, error: 'busy' };
  coverBusy = true;
  try {
    const only = onlyPaths ? new Set(onlyPaths) : null;
    const groups = new Map();
    for (const x of lib.songs) {
      if (x.cover || x.missing || !x.album || (only && !only.has(x.path))) continue;
      const artist = x.albumArtist || x.artist || '';
      const key = `${coverNorm(artist)}|${coverNorm(x.album)}`;
      if (!groups.has(key)) groups.set(key, { artist, album: x.album, paths: [] });
      groups.get(key).paths.push(x.path);
    }
    const list = [...groups.values()];
    let done = 0;
    let found = 0;
    send('cover:progress', { done, total: list.length, found });
    for (const g of list) {
      try {
        const r = await covers.search({ artist: g.artist, album: g.album }, opts);
        const pick = r.items.find((x) => x.sure);
        if (pick && (await applyCover(g.paths, pick.url, !!settings.coverWrite)).ok) found++;
      } catch {
        // offline oder Quelle kaputt – nächstes Album
      }
      done++;
      send('cover:progress', { done, total: list.length, found });
    }
    return { ok: true, total: list.length, found };
  } finally {
    coverBusy = false;
  }
}
ipcMain.handle('cover:search', async (_e, info) => {
  try {
    return { ok: true, ...(await covers.search(info || {})) };
  } catch (e) {
    return { ok: false, error: String(e.message || e), items: [] };
  }
});
ipcMain.handle('cover:apply', async (_e, { paths, url, writeFile }) => {
  try {
    return await applyCover(paths || [], url, !!writeFile);
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
});
ipcMain.handle('cover:find-missing', () => findMissingCovers());

// ---------------------------------------------------------------- IPC: Downloads
ipcMain.handle('dl:start', async (_e, opts) => {
  if (dl.running()) return { ok: false, error: 'busy' };
  const dir = opts.dir || path.join(app.getPath('music'), 'Tuneline');
  try {
    const r = await dl.download({ ...opts, dir }, (s) => send('dl:status', s));
    if (r.ok) {
      let list = null;
      if (opts.wholeList && r.files.length > 1 && r.listTitle) {
        const old = lib.playlists.find((p) => p.name === r.listTitle);
        list = old ? old.id : lib.createPlaylist(r.listTitle);
      }
      lib.import(r.files, list);
    }
    return r;
  } catch (e) {
    return { ok: false, files: [], error: String(e.message || e) };
  }
});
ipcMain.handle('dl:cancel', () => {
  dlCancelled = true;
  dl.cancel();
});

// ---------------------------------------------------------------- Discord-Bot (läuft in Tuneline, Token verschlüsselt in bot.json)
let bot = null;
const botFile = () => userFile('bot.json');
function botToken() {
  const j = readJson(botFile(), {});
  if (!j.token) return '';
  try {
    if (j.enc) return safeStorage.decryptString(Buffer.from(j.token, 'base64'));
    return Buffer.from(j.token, 'base64').toString('utf8');
  } catch {
    return '';
  }
}
function getBot() {
  if (bot) return bot;
  const { TuneBot } = require('./dist/bot.js');
  bot = new TuneBot({
    ffmpeg: () => require('./tools').ffmpegPath(),
    ytdlp: async () => {
      await dl.setup(() => {});
      return dl.bin;
    },
    spotify: { parseLink: spotify.parseLink, resolve: (u) => spotify.resolve(net, u, settings.spotifyId, settings.spotifySecret) },
    library: () => ({ songs: lib.songs, playlists: lib.playlists }),
    coverFile: (name) => path.join(lib.coverDir, path.basename(name)),
    onState: (st) => {
      // Gleiche Discord-App für den Status „Hört gerade“: Application-ID übernehmen, wenn noch keine eingetragen ist
      if (st.user && !settings.discordId) {
        settings.discordId = st.user.id;
        send('settings:patch', { discordId: st.user.id });
      }
      send('bot:state', st);
    },
    lang: () => settings.language,
    tuneline: (c) => send('remote:command', { c }),
    fetch: (u, o) => net.fetch(u, o),
    lyrics: (info) => lyrics.get(info),
    // optional: cookies.txt im Datenordner, falls YouTube „Bist du ein Bot?“ fragt
    cookies: () => userFile('cookies.txt'),
  });
  return bot;
}
ipcMain.handle('bot:has-token', () => !!botToken());
ipcMain.handle('bot:set-token', (_e, token) => {
  const tk = String(token || '').trim();
  if (!tk) {
    writeJson(botFile(), {});
    return true;
  }
  const enc = safeStorage.isEncryptionAvailable();
  writeJson(botFile(), { enc, token: (enc ? safeStorage.encryptString(tk) : Buffer.from(tk, 'utf8')).toString('base64') });
  return true;
});
ipcMain.handle('bot:start', async () => {
  await getBot().start(botToken());
  return getBot().state();
});
ipcMain.handle('bot:stop', async () => {
  if (bot) await bot.stop();
  return bot ? bot.state() : null;
});
ipcMain.handle('bot:state', () => (bot ? bot.state() : { status: 'off', guilds: [], log: [] }));
ipcMain.handle('bot:sync', (_e, st) => {
  if (bot) bot.sync(st);
});
ipcMain.handle('bot:cmd', async (_e, { guildId, a, arg }) => {
  if (!bot || bot.status !== 'online') return { ok: false, error: 'offline' };
  try {
    if (a === 'join') await bot.join(guildId, arg);
    else if (a === 'leave') bot.leave(guildId);
    else {
      const s = bot.session(guildId);
      if (a === 'play') {
        const r = await bot.resolve(arg, 'Tuneline');
        if (!r.tracks || !r.tracks.length) return { ok: false, error: 'notFound' };
        await bot.enqueue(s, r.tracks);
      } else if (a === 'local') {
        const byPath = new Map(lib.songs.map((x) => [x.path, x]));
        const tracks = arg.paths.map((p) => byPath.get(p)).filter(Boolean).map((x) => bot.localTrack(x, 'Tuneline'));
        if (arg.replace) s.queue = s.queue.slice(0, s.index + 1);
        await bot.enqueue(s, tracks, { now: !!arg.replace });
      } else if (a === 'sync') bot.startSync(s);
      else if (a === 'volume') bot.setVolume(s, Number(arg));
      else if (a === 'pause') bot.pause(s);
      else if (a === 'resume') bot.resume(s);
      else await bot.control(s, a, arg);
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
});

// ---------------------------------------------------------------- IPC: Musik holen (Suche, Spotify, direkte Links)
let dlCancelled = false;
const dlDir = (dir) => dir || path.join(app.getPath('music'), 'Tuneline');
ipcMain.handle('get:search', async (_e, { q, source }) => {
  try {
    if (source === 'spotify') {
      if (!settings.spotifyId || !settings.spotifySecret) return { ok: false, error: 'spotifyKey' };
      return { ok: true, items: await spotify.search(net, q, settings.spotifyId, settings.spotifySecret) };
    }
    return { ok: true, items: await dl.search(q) };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
});
/** Link prüfen: Spotify wird zu einer Trefferliste, direkte Musikdateien und alles andere lädt man gleich */
ipcMain.handle('get:resolve', async (_e, url) => {
  try {
    if (spotify.parseLink(url)) {
      const r = await spotify.resolve(net, url, settings.spotifyId, settings.spotifySecret);
      return { ok: true, kind: 'spotify', title: r.title, items: r.items };
    }
    return { ok: true, kind: Downloader.isDirect(url) ? 'direct' : 'ytdlp' };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
});
/** Treffer nacheinander laden; fertige Songs landen gleich in der Bibliothek */
ipcMain.handle('get:fetch', async (_e, { items, format, dir, playlist }) => {
  if (dl.running()) return { ok: false, error: 'busy' };
  dlCancelled = false;
  const files = [];
  const failed = [];
  let list = null;
  if (playlist && items.length > 1) {
    const old = lib.playlists.find((p) => p.name === playlist);
    list = old ? old.id : lib.createPlaylist(playlist);
  }
  for (let i = 0; i < items.length && !dlCancelled; i++) {
    const it = items[i];
    send('get:item', { index: i, state: 'running' });
    try {
      const r = await dl.downloadOne(it, { format, dir: dlDir(dir) }, (st) => send('dl:status', { ...st, index: i + 1, count: items.length, title: it.title }));
      if (r.ok && r.files.length) {
        files.push(...r.files);
        lib.import(r.files, list);
        send('get:item', { index: i, state: 'done' });
      } else {
        failed.push(it.title);
        send('get:item', { index: i, state: 'error', error: r.error });
      }
    } catch (e) {
      failed.push(it.title);
      send('get:item', { index: i, state: 'error', error: String(e.message || e) });
    }
  }
  return { ok: files.length > 0, files, failed, cancelled: dlCancelled };
});
ipcMain.handle('get:direct', async (_e, { url, dir }) => {
  try {
    const r = await dl.downloadDirect(url, dlDir(dir), (st) => send('dl:status', st));
    if (r.ok) lib.import(r.files);
    return r;
  } catch (e) {
    return { ok: false, files: [], error: String(e.message || e) };
  }
});
ipcMain.handle('dl:default-dir', () => path.join(app.getPath('music'), 'Tuneline'));
ipcMain.handle('share:pending', () => {
  const sh = pendingShare;
  pendingShare = null;
  return sh;
});

// Vorhören: nur die Stream-Adresse holen (nichts wird gespeichert); Spotify-Treffer suchen den passenden Ton auf YouTube
const previewCache = new Map();
ipcMain.handle('get:preview', async (_e, it) => {
  const key = it.url || `${it.artist}|${it.title}`;
  const hit = previewCache.get(key);
  if (hit && Date.now() - hit.at < 3 * 3600e3) return { ok: true, url: hit.url };
  try {
    let target = it.url && it.source !== 'spotify' ? it.url : '';
    if (!target) {
      const q = `${it.artist || ''} - ${it.title || ''}`.trim();
      try {
        const v = await require('./ytsearch.js').best(q, { fetchImpl: (u, o) => net.fetch(u, o), expect: { duration: it.duration, artist: it.artist } });
        if (v) target = v.url;
      } catch {
        // dann eben über yt-dlp
      }
      if (!target) target = `ytsearch1:${q} audio`;
    }
    await dl.setup(() => {});
    const lines = [];
    const r = await run(dl.bin, ['--no-warnings', '--no-playlist', '-f', 'bestaudio[ext=m4a]/bestaudio/best', '-g', target], { onLine: (l) => lines.push(l) }).done;
    const url = lines.find((l) => /^https?:\/\//.test(l));
    if (!url) return { ok: false, error: r.err || 'kein Ton gefunden' };
    previewCache.set(key, { url, at: Date.now() });
    return { ok: true, url };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
});

// Export mit anderem Tempo, Slowed + Reverb oder Nightcore (FFmpeg); läuft wie Downloads im Hintergrund
let exportProc = null;
let exportCancelled = false;
const EXPORT_CODEC = {
  mp3: ['-c:a', 'libmp3lame', '-q:a', '2'], m4a: ['-c:a', 'aac', '-b:a', '256k'], opus: ['-c:a', 'libopus', '-b:a', '160k'],
  flac: ['-c:a', 'flac'], wav: ['-c:a', 'pcm_s16le'],
};
function exportFilter({ effect, rate, keepPitch }) {
  const SR = 48000;
  const pitch = (r) => `aresample=${SR},asetrate=${Math.round(SR * r)},aresample=${SR}`;
  const tempo = (r) => {
    const parts = [];
    let x = r;
    while (x > 2) {
      parts.push('atempo=2');
      x /= 2;
    }
    while (x < 0.5) {
      parts.push('atempo=0.5');
      x /= 0.5;
    }
    parts.push(`atempo=${x.toFixed(4)}`);
    return parts.join(',');
  };
  if (effect === 'slowed') return { filter: `${pitch(0.85)},aecho=0.8:0.88:60|120|180:0.35|0.25|0.15`, factor: 0.85, suffix: 'Slowed + Reverb' };
  if (effect === 'nightcore') return { filter: pitch(1.25), factor: 1.25, suffix: 'Nightcore' };
  const r = Math.max(0.5, Math.min(2, Number(rate) || 1));
  const label = `${String(Math.round(r * 100) / 100).replace('.', ',')}×`;
  return { filter: keepPitch ? tempo(r) : pitch(r), factor: r, suffix: label };
}
ipcMain.handle('export:run', async (_e, opts) => {
  exportCancelled = false;
  const { paths = [], format = 'mp3', addToLibrary = false } = opts;
  const dir = opts.dir || path.join(app.getPath('music'), 'Tuneline', 'Export');
  fs.mkdirSync(dir, { recursive: true });
  const { filter, factor, suffix } = exportFilter(opts);
  const files = [];
  const failed = [];
  for (let i = 0; i < paths.length && !exportCancelled; i++) {
    const src = paths[i];
    const song = lib.find(src) || {};
    const base = (song.title || path.basename(src, path.extname(src))).replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Song';
    const ext = EXPORT_CODEC[format] ? format : 'mp3';
    let out = path.join(dir, `${base} (${suffix}).${ext}`);
    for (let k = 2; fs.existsSync(out); k++) out = path.join(dir, `${base} (${suffix}) (${k}).${ext}`);
    const withCover = ['mp3', 'm4a', 'flac'].includes(ext) && song.cover;
    const title = `${song.title || base} (${suffix})`;
    const args = ['-hide_banner', '-nostdin', '-y', '-i', src, '-map', '0:a:0', ...(withCover ? ['-map', '0:v?', '-c:v', 'copy', '-disposition:v', 'attached_pic'] : ['-vn']),
      '-map_metadata', '0', '-metadata', `title=${title}`, '-af', filter, ...EXPORT_CODEC[ext],
      ...(ext === 'mp3' ? ['-id3v2_version', '3'] : []), '-progress', 'pipe:1', '-nostats', out];
    const total = (song.duration || 0) / factor;
    send('export:status', { index: i + 1, count: paths.length, title: song.title || base, ratio: 0 });
    const job = run(require('./tools').ffmpegPath(), args, {
      onLine: (l) => {
        const m = /^out_time_(?:us|ms)=(\d+)/.exec(l);
        if (m && total) send('export:status', { index: i + 1, count: paths.length, title: song.title || base, ratio: Math.min(1, Number(m[1]) / 1e6 / total) });
      },
    });
    exportProc = job.child;
    const r = await job.done;
    exportProc = null;
    if (r.code === 0 && fs.existsSync(out)) files.push(out);
    else {
      failed.push(song.title || base);
      try {
        fs.unlinkSync(out);
      } catch {
        // gibt es nicht
      }
    }
  }
  if (addToLibrary && files.length) lib.import(files);
  return { ok: files.length > 0, files, failed, cancelled: exportCancelled, dir };
});
ipcMain.handle('export:cancel', () => {
  exportCancelled = true;
  if (exportProc) exportProc.kill();
});
ipcMain.handle('export:show', (_e, file) => shell.showItemInFolder(file));

// ---------------------------------------------------------------- Updates (wie bei Picline und Convertline)
function isTarGz() {
  if (process.platform !== 'linux') return false;
  const exe = app.getPath('exe');
  return !exe.startsWith('/usr/') && !exe.startsWith('/opt/');
}

function setupAutoUpdate() {
  if (!app.isPackaged || selfTest) return;
  if (process.env.PORTABLE_EXECUTABLE_DIR || process.platform === 'darwin' || isTarGz()) return setupUpdateNotice();
  let autoUpdater;
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch {
    return;
  }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  let retry = null;
  autoUpdater.on('error', () => {
    clearTimeout(retry);
    retry = setTimeout(check, 10 * 60 * 1000);
  });
  const laterFile = userFile('update.json');
  let asking = false;
  autoUpdater.on('update-downloaded', async (info) => {
    const later = readJson(laterFile, {});
    if (asking || (later.version === info.version && Date.now() < later.until)) return;
    asking = true;
    const { response } = await dialog.showMessageBox(win, {
      type: 'info',
      buttons: [t('restartNow'), t('later')],
      defaultId: 0,
      cancelId: 1,
      title: t('updateTitle'),
      message: t('updateReady', { version: info.version }),
      detail: t('updateDetail'),
    });
    asking = false;
    if (response === 0) {
      quitting = true;
      autoUpdater.quitAndInstall(true, true);  // still installieren (kein Installationsfenster), danach wieder starten
    }
    else writeJson(laterFile, { version: info.version, until: Date.now() + 14 * 24 * 3600 * 1000 });
  });
  setTimeout(check, 5000);
  setInterval(check, 60 * 60 * 1000);
}

function setupUpdateNotice() {
  const laterFile = userFile('update.json');
  const newer = (a, b) => {
    const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
    return false;
  };
  let asked = false;
  const check = async () => {
    if (asked) return;
    try {
      const res = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Tuneline' },
      });
      if (!res.ok) return;
      const rel = await res.json();
      const version = String(rel.tag_name || '').replace(/^v/, '');
      if (!version || !newer(version, app.getVersion())) return;
      const later = readJson(laterFile, {});
      if (later.version === version && Date.now() < later.until) return;
      asked = true;
      const { response } = await dialog.showMessageBox(win, {
        type: 'info',
        buttons: [t('openDownloadPage'), t('later')],
        defaultId: 0,
        cancelId: 1,
        title: t('updateTitle'),
        message: t('updateAvailable', { version }),
        detail: t('updateManualDetail'),
      });
      if (response === 0) shell.openExternal(rel.html_url || `https://github.com/${REPO}/releases/latest`);
      else writeJson(laterFile, { version, until: Date.now() + 14 * 24 * 3600 * 1000 });
    } catch {
      // offline - später nochmal
    }
  };
  setTimeout(check, 8000);
  setInterval(check, 6 * 60 * 60 * 1000);
}

// ---------------------------------------------------------------- Start
app.whenReady().then(() => {
  if (!selfTest) {
    try {
      if (process.defaultApp && process.argv.length >= 2) app.setAsDefaultProtocolClient('tuneline', process.execPath, [path.resolve(process.argv[1])]);
      else app.setAsDefaultProtocolClient('tuneline');
    } catch {
      // egal
    }
  }
  settings = readJson(userFile('settings.json'), {});
  // 1.6: wer den alten Standard hatte, bekommt das zum System passende Aussehen
  if (!settings.look16) {
    if (!settings.look || settings.look === 'standard') settings.look = 'auto';
    settings.look16 = true;
  }
  // Tests/Bilder: Aussehen und hell/dunkel vorgeben
  if (selfTest && process.env.TUNELINE_LOOK) settings.look = process.env.TUNELINE_LOOK;
  if (selfTest && process.env.TUNELINE_MODE) settings.mode = process.env.TUNELINE_MODE;
  lib = new Library(app.getPath('userData'), { nativeImage });
  lib.on('changed', () => send('lib:changed', lib.snapshot()));
  lib.on('progress', (p) => send('lib:progress', p));
  dl = new Downloader(path.join(app.getPath('userData'), 'tools'), net);
  lyrics = new Lyrics(path.join(app.getPath('userData'), 'lyrics'), (u, o) => net.fetch(u, o));
  history = new History(path.join(app.getPath('userData'), 'history.json'));
  covers = new CoverFinder((u, o) => net.fetch(u, o));
  // Neue Songs ohne Cover: kurz sammeln, dann sicher passende Cover suchen (Einstellung, standardmäßig an)
  let autoCover = [];
  let autoTimer = null;
  lib.on('added-nocover', (x) => {
    if (selfTest || settings.coverAuto === false || !x.album) return;
    autoCover.push(x.path);
    clearTimeout(autoTimer);
    const flush = () => {
      // Einlesen läuft noch: später nochmal
      if (lib.total || coverBusy) {
        autoTimer = setTimeout(flush, 4000);
        return;
      }
      const paths = autoCover;
      autoCover = [];
      findMissingCovers(paths).catch(() => {});
    };
    autoTimer = setTimeout(flush, 4000);
  });
  auto = createAutostart(app, { id: 'win.mert.Tuneline', name: 'Tuneline', testHome: selfTest ? path.join(selfTest, 'autostart') : null });
  hiddenNow = auto.hiddenStart && !selfTest;
  // Eintrag fehlt (z. B. nach Umzug des Programms): neu setzen
  if (settings.autostart && !auto.get()) auto.set(true);
  setupProtocol();
  buildMenu();
  createWindow();
  updateTray();
  applyShortcuts();
  setupAutoUpdate();
  if (!selfTest) {
    // neue Dateien in beobachteten Ordnern, fehlende markieren - erst, wenn das Fenster steht
    setTimeout(() => {
      lib.checkMissing();
      lib.rescanFolders();
      lib.watch();
    }, 1500);
  }
  if (!selfTest && settings.botAuto && botToken()) setTimeout(() => getBot().start(botToken()), 2500);
  if (selfTest) require(path.join(__dirname, '..', 'tools', { '--siteshots': 'siteshots.js', '--record': 'record.js' }[testArg] || 'selftest.js'))(win, selfTest, { lib, dl, app, getBot, covers, applyCover, findMissingCovers, shortcuts: () => shortcutState,
    autostart: { auto: () => auto, tray: () => tray, menu: () => trayTemplate, revealed: () => revealed, resetRevealed: () => (revealed = false) } });
});

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('before-quit', () => {
  quitting = true;
  if (dl) dl.cancel();
  try {
    if (lib) lib.close();
    if (history) history.save();
    discord.close();
    if (remote) remote.stop();
    if (bot) bot.stop();
    writeJson(userFile('settings.json'), settings);
  } catch {
    // egal
  }
});
app.on('window-all-closed', () => app.quit());
app.on('activate', () => {
  if (!win) createWindow();
  else reveal();
});
