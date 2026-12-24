'use strict';

// Schmale Brücke zwischen Oberfläche und Hauptprozess (keine Node-APIs im Renderer).
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);
const on = (channel, cb) => {
  const f = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, f);
  return () => ipcRenderer.removeListener(channel, f);
};

contextBridge.exposeInMainWorld('api', {
  updates: {
    get: () => invoke('updates:get'),
    check: () => invoke('updates:check'),
    install: () => invoke('updates:install'),
    setAuto: (on) => invoke('updates:auto', on),
    onState: (cb) => on('updates:state', cb),
  },
  info: () => invoke('app:info'),
  getSettings: () => invoke('settings:get'),
  setSettings: (s) => invoke('settings:set', s),
  initialFiles: () => invoke('app:initial-files'),
  onOpenFiles: (cb) => on('app:open-files', cb),
  onClosing: (cb) => on('app:closing', cb),
  onSystemTheme: (cb) => on('app:system-theme', cb),
  onCommand: (cb) => on('player:command', cb),
  nowPlaying: (info) => invoke('app:now-playing', info),
  thumbIcons: (icons) => invoke('app:thumb-icons', icons),
  quit: () => invoke('app:quit'),
  relaunch: () => invoke('app:relaunch'),

  library: () => invoke('lib:get'),
  onLibrary: (cb) => on('lib:changed', cb),
  onProgress: (cb) => on('lib:progress', cb),
  importPaths: (paths, playlist) => invoke('lib:import', paths, playlist),
  removeSongs: (paths) => invoke('lib:remove', paths),
  refreshSong: (p) => invoke('lib:refresh', p),
  played: (p) => invoke('lib:played', p),
  like: (paths, on2) => invoke('lib:like', paths, on2),
  checkMissing: () => invoke('lib:check-missing'),
  importVidline: () => invoke('lib:vidline'),
  trash: (paths) => invoke('lib:trash', paths),
  history: () => invoke('stats:history'),
  lyrics: (info) => invoke('lyrics:get', info),
  discord: (opts) => invoke('discord:set', opts),
  remoteStart: () => invoke('remote:start'),
  remoteStop: () => invoke('remote:stop'),
  remoteState: (st) => invoke('remote:state', st),
  onRemote: (cb) => on('remote:command', cb),
  preview: (it) => invoke('get:preview', it),
  exportRun: (o) => invoke('export:run', o),
  exportCancel: () => invoke('export:cancel'),
  exportShow: (f) => invoke('export:show', f),
  onExport: (cb) => on('export:status', cb),
  sharePending: () => invoke('share:pending'),
  onShare: (cb) => on('share:open', cb),
  botHasToken: () => invoke('bot:has-token'),
  botSetToken: (t) => invoke('bot:set-token', t),
  botStart: () => invoke('bot:start'),
  botStop: () => invoke('bot:stop'),
  botState: () => invoke('bot:state'),
  botSync: (st) => invoke('bot:sync', st),
  botCmd: (c) => invoke('bot:cmd', c),
  onBotState: (cb) => on('bot:state', cb),
  onSettingsPatch: (cb) => on('settings:patch', cb),

  createPlaylist: (name, paths) => invoke('pl:create', name, paths),
  renamePlaylist: (id, name) => invoke('pl:rename', id, name),
  deletePlaylist: (id) => invoke('pl:delete', id),
  addToPlaylist: (id, paths) => invoke('pl:add', id, paths),
  removeFromPlaylist: (id, idx) => invoke('pl:remove', id, idx),
  movePlaylistItems: (id, idx, to) => invoke('pl:move', id, idx, to),
  importM3u: () => invoke('pl:import-m3u'),
  exportM3u: (id) => invoke('pl:export-m3u', id),

  addFolder: () => invoke('folders:add'),
  removeFolder: (dir) => invoke('folders:remove', dir),

  openDialog: (opts) => invoke('file:open-dialog', opts),
  pickFolder: (opts) => invoke('file:pick-folder', opts),
  pickImage: (opts) => invoke('file:pick-image', opts),
  pathForFile: (file) => webUtils.getPathForFile(file),

  canEmbedCover: (file) => invoke('tags:can-cover', file),
  writeTags: (file, tags, cover) => invoke('tags:write', file, tags, cover),

  download: (opts) => invoke('dl:start', opts),
  cancelDownload: () => invoke('dl:cancel'),
  defaultDownloadDir: () => invoke('dl:default-dir'),
  onDownload: (cb) => on('dl:status', cb),
  search: (q, source) => invoke('get:search', { q, source }),
  resolveLink: (url) => invoke('get:resolve', url),
  fetchItems: (opts) => invoke('get:fetch', opts),
  downloadDirect: (opts) => invoke('get:direct', opts),
  onFetchItem: (cb) => on('get:item', cb),

  coverSearch: (info) => invoke('cover:search', info),
  coverApply: (opts) => invoke('cover:apply', opts),
  coverFindMissing: () => invoke('cover:find-missing'),
  onCoverProgress: (cb) => on('cover:progress', cb),
  shortcutsGet: () => invoke('shortcuts:get'),
  shortcutsApply: () => invoke('shortcuts:apply'),
  onShortcut: (cb) => on('shortcut', cb),

  openExternal: (url) => invoke('shell:open-external', url),
  reveal: (p) => invoke('shell:reveal', p),
});
