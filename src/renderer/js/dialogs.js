// Dialoge: Einstellungen, Equalizer, Musik per Link, Angaben bearbeiten.
import { h, $, dialog, toast } from './ui.js';
import { icon, svg } from './icons.js';
import { ACCENTS } from './theme.js';
import { EQ_FREQS, EQ_PRESETS } from './player.js';
import { S, api, t, LANGS, saveSettings, songOf, titleOf, coverUrl, fmtTime } from './state.js';

let A = null;
export function setActions(a) {
  A = a;
}

function select(label, value, options, onChange) {
  const el = h('select', { onchange: (e) => onChange(e.target.value) });
  for (const [v, text] of options) el.append(h('option', { value: v, text, selected: String(v) === String(value) }));
  return h('div', { class: 'opt' }, h('label', { text: label }), el);
}
function check(label, value, onChange, hint) {
  return h('div', {}, h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!value, onchange: (e) => onChange(e.target.checked) }), label),
    hint ? h('p', { class: 'hint', text: hint }) : null);
}
function slider(label, value, min, max, step, fmt, onInput) {
  const out = h('b', { text: fmt(value) });
  return h('div', { class: 'opt' }, h('div', { class: 'lbl row' }, h('span', { text: label }), out),
    h('input', { type: 'range', min, max, step, value, oninput: (e) => {
      out.textContent = fmt(Number(e.target.value));
      onInput(Number(e.target.value));
    } }));
}

// ---------------------------------------------------------------- Einstellungen
export async function openSettings(tab = 'general') {
  let close = null;
  const set = (key, value) => {
    S.settings[key] = value;
    saveSettings();
    A.theme();
  };
  const tabs = [['general', t('tabGeneral')], ['playback', t('tabPlayback')], ['library', t('tabLibrary')]];
  const panes = h('div', { class: 'set-pane' });
  const tabBar = h('div', { class: 'seg set-tabs' });
  const show = (id) => {
    tab = id;
    tabBar.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.id === id));
    panes.replaceChildren(id === 'general' ? general() : id === 'playback' ? playback() : library());
  };
  for (const [id, label] of tabs) tabBar.append(h('button', { text: label, 'data-id': id, onclick: () => show(id) }));

  const general = () => h('div', { class: 'settings' },
    select(t('setLanguage'), S.settings.language, LANGS, (x) => {
      set('language', x);
      A.rebuild();
      if (close) close(1);
      openSettings('general');
    }),
    select(t('setMode'), S.settings.mode, [['system', t('modeSystem')], ['light', t('modeLight')], ['dark', t('modeDark')]], (x) => set('mode', x)),
    select(t('setLook'), S.settings.look, [['standard', t('lookStandard')], ['acryl', t('lookAcryl')]], (x) => set('look', x)),
    h('div', { class: 'opt' }, h('div', { class: 'lbl', text: t('setAccent') }), h('div', { class: 'swatches' }, ACCENTS.map((c) => h('button', { class: `swatch${c === S.settings.accent ? ' on' : ''}`, style: { background: c }, onclick: (e) => {
      set('accent', c);
      e.currentTarget.parentElement.querySelectorAll('.swatch').forEach((s) => s.classList.remove('on'));
      e.currentTarget.classList.add('on');
    } })))),
    check(t('setMotion'), S.settings.motion !== false, (v) => {
      S.settings.motion = v;
      saveSettings();
      A.theme();
    }),
    h('div', { class: 'opt' }, h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!S.settings.discord, onchange: (e) => {
      S.settings.discord = e.target.checked;
      saveSettings();
      A.discord && A.discord();
    } }), t('setDiscord')),
      h('input', { class: 'input', placeholder: t('discordId'), value: S.settings.discordId || '', spellcheck: 'false', onchange: (e) => {
        S.settings.discordId = e.target.value.trim();
        saveSettings();
      } }),
      h('p', { class: 'hint', text: t('discordHint') })),
    h('div', { class: 'about' },
      h('div', { class: 'about-head', html: `${A.logo(36)}<div><b>Tuneline</b><br>${t('version', { v: S.info.version })}</div>` }),
      h('div', { text: t('licenseNote') }),
      h('a', { text: t('website'), onclick: () => api.openExternal('https://mert.win/tune/') }), ' · ',
      h('a', { text: 'GitHub', onclick: () => api.openExternal('https://github.com/erqf1/tuneline') }), ' · ',
      h('a', { text: t('shortcuts'), onclick: () => shortcuts() })));

  const playback = () => h('div', { class: 'settings' },
    slider(t('setCrossfade'), S.settings.crossfade, 0, 12, 1, (v) => (v ? t('seconds', { n: v }) : t('off')), (v) => {
      S.settings.crossfade = v;
      S.player.crossfade = v;
      saveSettings();
    }),
    h('p', { class: 'hint', text: t('crossfadeHint') }),
    check(t('setNormalize'), S.settings.normalize, (v) => {
      S.settings.normalize = v;
      S.player.setNormalize(v);
      saveSettings();
    }, t('normalizeHint')),
    check(t('setResume'), S.settings.resume, (v) => {
      S.settings.resume = v;
      saveSettings();
    }),
    check(t('setAutoplay'), S.settings.autoplay !== false, (v) => {
      S.settings.autoplay = v;
      saveSettings();
    }, t('autoplayHint')),
    h('div', { class: 'row-btns' },
      h('button', { class: 'btn', onclick: () => {
        if (close) close(1);
        openEq();
      } }, icon('eq', 16), t('equalizer')),
      h('button', { class: 'btn', onclick: () => {
        if (close) close(1);
        A.remoteDialog();
      } }, icon('phone', 16), t('phoneRemote'))));

  const library = () => {
    const folders = h('div', { class: 'folders' });
    const fill = () => {
      folders.replaceChildren(...S.folders.map((f) => h('div', { class: 'folder-row' }, icon('folder', 16), h('span', { class: 'path', text: f, title: f }),
        h('button', { class: 'icon-btn small', title: t('remove'), html: svg('close', 14), onclick: async () => {
          await api.removeFolder(f);
          setTimeout(fill, 300);
        } }))));
      if (!S.folders.length) folders.append(h('p', { class: 'hint', text: t('noFolders') }));
    };
    fill();
    const dlDir = h('span', { class: 'path', text: S.settings.dlDir || '' });
    return h('div', { class: 'settings' },
      h('div', { class: 'opt' }, h('div', { class: 'lbl', text: t('watchedFolders') }), folders,
        h('button', { class: 'btn', onclick: async () => {
          if (await api.addFolder()) setTimeout(fill, 300);
        } }, icon('plus', 16), t('addMusicFolder')),
        h('p', { class: 'hint', text: t('watchedHint') })),
      h('div', { class: 'opt' }, h('div', { class: 'lbl', text: t('downloadFolder') }),
        h('div', { class: 'folder-row' }, icon('download', 16), dlDir, h('button', { class: 'btn small', text: t('browse'), onclick: async () => {
          const d = await api.pickFolder({ title: t('downloadFolder'), current: S.settings.dlDir });
          if (!d) return;
          S.settings.dlDir = d;
          dlDir.textContent = d;
          saveSettings();
        } }))),
      h('div', { class: 'opt' }, h('div', { class: 'lbl', text: t('dupsTitle') }),
        h('button', { class: 'btn', onclick: () => {
          if (close) close(1);
          A.duplicates();
        } }, icon('search', 16), t('findDups'))),
      h('div', { class: 'opt' }, h('div', { class: 'lbl', text: t('takeVidline') }),
        h('button', { class: 'btn', onclick: () => A.importVidline() }, icon('download', 16), t('takeVidlineBtn')),
        h('p', { class: 'hint', text: t('vidlineHint') })));
  };

  show(tab);
  await dialog({ title: t('settings'), body: h('div', {}, tabBar, panes), wide: true, className: 'settings-dialog', buttons: [{ label: t('close'), value: 1, primary: true }], onOpen: (_c, c) => {
    close = c;
  } });
}

function shortcuts() {
  const mac = S.info.platform === 'darwin';
  const mod = mac ? '⌘' : 'Ctrl';
  const rows = [
    [t('playPause'), 'Space'], [t('next'), `${mod}+→`], [t('prev'), `${mod}+←`], [t('seekKeys'), '← →'],
    [t('volumeKeys'), `${mod}+↑ ↓`], [t('mute'), 'M'], [t('shuffle'), 'S'], [t('repeat'), 'R'], [t('like'), 'L'],
    [t('search'), `${mod}+F`], [t('queue'), 'Q'], [t('nowPlaying'), 'N'], [t('importFiles'), `${mod}+O`],
  ];
  dialog({ title: t('shortcuts'), body: h('div', { class: 'keys' }, rows.map(([a, b]) => h('div', { class: 'key-row' }, h('span', { text: a }), h('kbd', { text: b })))), buttons: [{ label: t('close'), value: 1, primary: true }] });
}

// ---------------------------------------------------------------- Equalizer
export async function openEq() {
  const eq = S.settings.eq;
  const sliders = [];
  const presetSel = h('select', { class: 'mini-select', onchange: (e) => {
    const v = e.target.value;
    if (!EQ_PRESETS[v]) return;
    eq.preset = v;
    eq.gains = EQ_PRESETS[v].slice();
    sliders.forEach((s, i) => {
      s.value = eq.gains[i];
      s._out.textContent = fmtDb(eq.gains[i]);
    });
    apply();
  } }, [...Object.keys(EQ_PRESETS).map((k) => [k, t(`eq_${k}`)]), ['custom', t('eq_custom')]].map(([v, l]) => h('option', { value: v, text: l, selected: v === eq.preset })));
  const onOff = h('input', { type: 'checkbox', checked: eq.on, onchange: (e) => {
    eq.on = e.target.checked;
    apply();
  } });
  const fmtDb = (v) => `${v > 0 ? '+' : ''}${v}`;
  const apply = () => {
    S.player.setEq(eq.gains, eq.on);
    saveSettings();
    A.updateBar();
    bands.classList.toggle('off', !eq.on);
  };
  const bands = h('div', { class: `eq-bands ${eq.on ? '' : 'off'}` }, EQ_FREQS.map((f, i) => {
    const out = h('span', { class: 'db', text: fmtDb(eq.gains[i]) });
    const s = h('input', { type: 'range', min: -12, max: 12, step: 1, value: eq.gains[i], oninput: (e) => {
      eq.gains[i] = Number(e.target.value);
      out.textContent = fmtDb(eq.gains[i]);
      eq.preset = 'custom';
      presetSel.value = 'custom';
      if (!eq.on) {
        eq.on = true;
        onOff.checked = true;
      }
      apply();
    } });
    s._out = out;
    sliders.push(s);
    return h('div', { class: 'eq-band' }, out, s, h('span', { class: 'hz', text: f >= 1000 ? `${f / 1000}k` : String(f) }));
  }));
  const body = h('div', { class: 'eq' },
    h('div', { class: 'eq-top' }, h('label', { class: 'check' }, onOff, t('eqOn')), h('div', { class: 'spacer' }), presetSel,
      h('button', { class: 'btn small', text: t('reset'), onclick: () => {
        presetSel.value = 'flat';
        presetSel.dispatchEvent(new Event('change'));
      } })),
    bands,
    check(t('setNormalize'), S.settings.normalize, (v) => {
      S.settings.normalize = v;
      S.player.setNormalize(v);
      saveSettings();
    }));
  await dialog({ title: t('equalizer'), body, wide: true, buttons: [{ label: t('close'), value: 1, primary: true }] });
}

// ---------------------------------------------------------------- Musik holen: Suche (YouTube, Spotify), Link, Dateien
let dlOpen = false;
export async function openDownload(prefill = '', startTab = null) {
  if (dlOpen) return;
  dlOpen = true;
  if (!S.settings.dlDir) S.settings.dlDir = await api.defaultDownloadDir();
  let tab = startTab || (prefill ? 'link' : S.settings.getTab || 'search');
  let fmt = S.settings.dlFormat || 'mp3';
  let running = false;
  let results = [];      // aktuelle Trefferliste
  let listTitle = '';    // Name, falls die Liste eine Spotify-Playlist ist
  const rowEls = [];

  const tabs = h('div', { class: 'seg get-tabs' });
  const pane = h('div', { class: 'get-pane' });
  const bar = h('div', { class: 'progress hidden' }, h('i'));
  const status = h('div', { class: 'dl-status' });
  const log = h('pre', { class: 'error-text hidden' });
  const closeBtn = h('button', { class: 'btn', text: t('close') });

  const setBusy = (on) => {
    running = on;
    closeBtn.textContent = on ? t('cancel') : t('close');
    pane.querySelectorAll('.need-idle').forEach((b) => {
      b.disabled = on;
    });
  };
  const fail = (msg, details) => {
    bar.classList.add('hidden');
    status.textContent = msg;
    if (details) {
      log.textContent = String(details).slice(-4000);
      log.classList.remove('hidden');
    }
  };
  const off = api.onDownload((st) => {
    bar.classList.remove('hidden');
    if (st.phase === 'setup') status.textContent = t('dlSetup');
    else if (st.phase === 'update') status.textContent = t('dlUpdate');
    else if (st.phase === 'download') {
      bar.firstChild.style.width = `${Math.round((st.ratio || 0) * 1000) / 10}%`;
      status.textContent = st.count > 1 ? t('dlProgressN', { i: st.index, n: st.count, title: st.title }) : t('dlProgress', { title: st.title });
    }
  });
  const offItem = api.onFetchItem((e) => {
    const row = rowEls[e.index];
    if (!row) return;
    row.classList.remove('running', 'done', 'error');
    row.classList.add(e.state);
    const b = row.querySelector('.get-dl');
    if (b) b.innerHTML = svg(e.state === 'done' ? 'check' : e.state === 'error' ? 'alert' : 'download', 16);
  });

  const fmtSeg = () => h('div', { class: 'seg' }, [['mp3', 'MP3'], ['m4a', 'M4A'], ['opus', 'Opus']].map(([v, l]) => h('button', { class: v === fmt ? 'on' : '', text: l, onclick: (e) => {
    fmt = v;
    S.settings.dlFormat = v;
    saveSettings();
    e.currentTarget.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === e.currentTarget));
  } })));
  const folderRow = () => {
    const label = h('span', { class: 'path', text: S.settings.dlDir });
    return h('div', { class: 'folder-row' }, icon('folder', 16), label, h('button', { class: 'btn small', text: t('browse'), onclick: async () => {
      const d = await api.pickFolder({ title: t('downloadFolder'), current: S.settings.dlDir });
      if (!d) return;
      S.settings.dlDir = d;
      label.textContent = d;
      saveSettings();
    } }));
  };

  // ---- Trefferliste (Suche und Spotify-Links)
  const fetchItems = async (items, playlist = '') => {
    if (!items.length || running) return;
    setBusy(true);
    log.classList.add('hidden');
    bar.classList.remove('hidden');
    bar.firstChild.style.width = '0%';
    status.textContent = t('dlStarting');
    const r = await api.fetchItems({ items, format: fmt, dir: S.settings.dlDir, playlist });
    setBusy(false);
    if (r.ok) {
      bar.firstChild.style.width = '100%';
      status.textContent = r.failed && r.failed.length ? t('getSomeFailed', { n: r.files.length, f: r.failed.length }) : t('dlDone', { n: r.files.length });
    } else if (r.cancelled) fail(t('dlCancelled'));
    else fail(t('dlFailed'), r.error || (r.failed || []).join('\n'));
  };
  const resultList = (items, { playlist = '' } = {}) => {
    rowEls.length = 0;
    const list = h('div', { class: 'get-results' }, items.map((it, i) => {
      const row = h('div', { class: 'get-row' },
        h('div', { class: 'get-cover' }, it.cover ? h('img', { src: it.cover, alt: '', referrerpolicy: 'no-referrer' }) : h('div', { class: 'ph', html: svg('note', 18) })),
        h('div', { class: 'tt' }, h('span', { class: 'name', text: it.title }), h('span', { class: 'sub', text: [it.artist, it.album].filter(Boolean).join(' · ') })),
        h('span', { class: 'time', text: it.duration ? fmtTime(it.duration) : '' }),
        h('button', { class: 'icon-btn get-dl need-idle', title: t('dlStart'), html: svg('download', 16), onclick: () => fetchItems([it]) }));
      rowEls[i] = row;
      return row;
    }));
    const all = items.length > 1 ? h('button', { class: 'btn small need-idle', onclick: () => fetchItems(items, playlist) }, icon('download', 14), t('getAll', { n: items.length })) : null;
    return h('div', {}, all ? h('div', { class: 'get-all' }, h('span', { class: 'sub', text: playlist || t('getResults', { n: items.length }) }), all) : null, list);
  };

  // ---- Reiter: Suchen
  const searchPane = () => {
    const input = h('input', { class: 'input', placeholder: t('getSearchPh'), spellcheck: 'false', type: 'search' });
    const out = h('div', { class: 'get-out' });
    const go = async () => {
      const q = input.value.trim();
      if (!q || running) return;
      out.replaceChildren(h('p', { class: 'hint', text: t('getSearching') }));
      log.classList.add('hidden');
      const r = await api.search(q, 'youtube');
      if (!r.ok) {
        out.replaceChildren(h('p', { class: 'hint', text: t('getSearchFailed') }));
        if (r.error) log.textContent = r.error, log.classList.remove('hidden');
        return;
      }
      results = r.items;
      out.replaceChildren(results.length ? resultList(results) : h('p', { class: 'hint', text: t('noResults') }));
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        go();
      }
    });
    setTimeout(() => input.focus(), 0);
    return h('div', {},
      h('div', { class: 'get-search' }, input, h('button', { class: 'btn primary need-idle', text: t('search'), onclick: go })),
      h('div', { class: 'dl-row' }, h('span', { class: 'lbl', text: t('getSourceYt') }), h('div', { class: 'spacer' }), h('span', { class: 'lbl', text: t('format') }), fmtSeg()),
      out);
  };

  // ---- Reiter: Link (YouTube, SoundCloud …, Spotify, direkte MP3)
  const linkPane = () => {
    const url = h('input', { class: 'input', placeholder: t('dlLinkPh'), value: prefill, spellcheck: 'false' });
    const whole = h('input', { type: 'checkbox', checked: S.settings.dlWhole !== false, onchange: (e) => {
      S.settings.dlWhole = e.target.checked;
      saveSettings();
    } });
    const out = h('div', { class: 'get-out' });
    const go = async () => {
      const link = url.value.trim();
      if (!/^https?:\/\//i.test(link)) {
        url.focus();
        status.textContent = t('dlNeedLink');
        return;
      }
      if (running) return;
      log.classList.add('hidden');
      status.textContent = t('getChecking');
      const kind = await api.resolveLink(link);
      if (!kind.ok) return fail(t('dlFailed'), kind.error);
      if (kind.kind === 'spotify') {
        status.textContent = '';
        listTitle = kind.title || '';
        results = kind.items;
        out.replaceChildren(h('p', { class: 'hint', text: t('spotifyNote') }), resultList(results, { playlist: whole.checked ? listTitle : '' }));
        return;
      }
      setBusy(true);
      bar.classList.remove('hidden');
      bar.firstChild.style.width = '0%';
      status.textContent = t('dlStarting');
      const r = kind.kind === 'direct'
        ? await api.downloadDirect({ url: link, dir: S.settings.dlDir })
        : await api.download({ url: link, format: fmt, wholeList: whole.checked, dir: S.settings.dlDir });
      setBusy(false);
      if (r.ok) {
        bar.firstChild.style.width = '100%';
        status.textContent = t('dlDone', { n: r.files.length });
        url.value = '';
      } else fail(r.error === 'notAudio' ? t('getNotAudio') : t('dlFailed'), [r.error, r.log].filter(Boolean).join('\n\n'));
    };
    url.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        go();
      }
    });
    setTimeout(() => url.focus(), 0);
    return h('div', {},
      h('label', { class: 'field' }, h('span', { text: t('getLinkLabel') }), h('div', { class: 'get-search' }, url, h('button', { class: 'btn primary need-idle', text: t('dlStart'), onclick: go }))),
      h('div', { class: 'dl-row' }, h('span', { class: 'lbl', text: t('format') }), fmtSeg(), h('div', { class: 'spacer' }), h('label', { class: 'check' }, whole, t('dlWhole'))),
      out);
  };

  // ---- Reiter: Playlist importieren (Spotify, YouTube, SoundCloud oder M3U-Datei)
  const playlistPane = () => {
    const url = h('input', { class: 'input', placeholder: t('getPlaylistPh'), spellcheck: 'false' });
    const out = h('div', { class: 'get-out' });
    const go = async () => {
      const link = url.value.trim();
      if (!/^https?:\/\//i.test(link)) {
        url.focus();
        status.textContent = t('dlNeedLink');
        return;
      }
      if (running) return;
      log.classList.add('hidden');
      status.textContent = t('getChecking');
      const kind = await api.resolveLink(link);
      if (!kind.ok) return fail(t('dlFailed'), kind.error);
      if (kind.kind === 'spotify') {
        status.textContent = '';
        listTitle = kind.title || 'Spotify';
        results = kind.items;
        out.replaceChildren(h('div', { class: 'pl-head' }, h('b', { text: listTitle }), h('span', { class: 'sub', text: t('songsN', { n: results.length }) })),
          h('div', { class: 'w-actions' }, h('button', { class: 'btn primary need-idle', onclick: () => fetchItems(results, listTitle) }, icon('download', 15), t('getPlaylistAll', { n: results.length }))),
          resultList(results, { playlist: listTitle }));
        return;
      }
      setBusy(true);
      bar.classList.remove('hidden');
      bar.firstChild.style.width = '0%';
      status.textContent = t('dlStarting');
      const r = await api.download({ url: link, format: fmt, wholeList: true, dir: S.settings.dlDir });
      setBusy(false);
      if (r.ok) {
        bar.firstChild.style.width = '100%';
        status.textContent = t('dlDone', { n: r.files.length });
        url.value = '';
      } else fail(t('dlFailed'), [r.error, r.log].filter(Boolean).join('\n\n'));
    };
    url.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        go();
      }
    });
    setTimeout(() => url.focus(), 0);
    return h('div', {},
      h('label', { class: 'field' }, h('span', { text: t('getPlaylistLabel') }), h('div', { class: 'get-search' }, url, h('button', { class: 'btn primary need-idle', text: t('getPlaylistGo'), onclick: go }))),
      h('div', { class: 'dl-row' }, h('span', { class: 'lbl', text: t('format') }), fmtSeg(), h('div', { class: 'spacer' }),
        h('button', { class: 'btn small', onclick: async () => {
          const r = await api.importM3u();
          if (r) status.textContent = t('getM3uDone', { name: r.name || '' });
        } }, icon('file', 14), t('importM3u'))),
      h('p', { class: 'hint', text: t('getPlaylistHint') }),
      out);
  };

  // ---- Reiter: Dateien
  const filesPane = () => h('div', { class: 'get-files' },
    h('div', { class: 'get-drop', html: svg('file', 34) }, h('b', { text: t('getFilesTitle') }), h('span', { text: t('getFilesText') })),
    h('div', { class: 'w-actions' },
      h('button', { class: 'btn primary', onclick: async () => {
        const files = await api.openDialog({ title: t('importFiles') });
        if (files.length) {
          api.importPaths(files);
          status.textContent = t('getImported', { n: files.length });
        }
      } }, icon('file', 16), t('importFiles')),
      h('button', { class: 'btn', onclick: async () => {
        const dirs = await api.openDialog({ title: t('importFolder'), folders: true });
        if (dirs.length) {
          api.importPaths(dirs);
          status.textContent = t('getImportedFolder');
        }
      } }, icon('folder', 16), t('importFolder')),
      h('button', { class: 'btn', onclick: () => api.addFolder() }, icon('plus', 16), t('addMusicFolder'))));

  const show = (id) => {
    tab = id;
    S.settings.getTab = id;
    saveSettings();
    tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.id === id));
    status.textContent = '';
    log.classList.add('hidden');
    pane.replaceChildren(id === 'search' ? searchPane() : id === 'link' ? linkPane() : id === 'playlist' ? playlistPane() : filesPane());
  };
  for (const [id, label, ic] of [['search', t('getSearch'), 'search'], ['link', t('getLink'), 'link'], ['playlist', t('getPlaylist'), 'list'], ['files', t('getFiles'), 'file']]) {
    tabs.append(h('button', { 'data-id': id, onclick: () => show(id) }, icon(ic, 14), label));
  }
  show(tab);
  const body = h('div', { class: 'dl no-enter' }, tabs, pane, folderRow(), h('p', { class: 'hint', text: t('dlNote') }), bar, status, log);
  await dialog({ title: t('getTitle'), body, wide: true, className: 'get-dialog', onOpen: (card, close) => {
    closeBtn.onclick = () => {
      if (running) api.cancelDownload();
      else close(null);
    };
    card.append(h('div', { class: 'dialog-buttons' }, closeBtn));
  } });
  off();
  offItem();
  if (running) api.cancelDownload();
  dlOpen = false;
}

// ---------------------------------------------------------------- Angaben bearbeiten
export async function editTags(path) {
  const s = songOf(path);
  if (!s) return;
  const canCover = await api.canEmbedCover(path);
  let cover = null; // null = bleibt, 'remove' oder data-URL
  const img = h('div', { class: 'tag-cover' });
  const showCover = (url) => img.replaceChildren(url ? h('img', { src: url, alt: '' }) : h('div', { class: 'ph', html: svg('note', 48) }));
  showCover(coverUrl(s));
  const field = (key, label, value, attrs = {}) => {
    const input = h('input', { class: 'input', value: value || '', spellcheck: 'false', ...attrs });
    input.dataset.key = key;
    return h('label', { class: 'field' }, h('span', { text: label }), input);
  };
  const form = h('div', { class: 'tag-fields' },
    field('title', t('colTitle'), s.title),
    field('artist', t('artist'), s.artist),
    field('album', t('album'), s.album),
    field('albumArtist', t('albumArtist'), s.albumArtist),
    h('div', { class: 'two' }, field('year', t('year'), s.year || '', { inputmode: 'numeric' }), field('track', t('track'), s.track || '', { inputmode: 'numeric' })),
    field('genre', t('genre'), s.genre));
  const coverBtns = h('div', { class: 'tag-cover-btns' },
    h('button', { class: 'btn small', disabled: !canCover, text: t('changeCover'), onclick: async () => {
      const url = await api.pickImage({ title: t('changeCover') });
      if (!url) return;
      cover = url;
      showCover(url);
    } }),
    h('button', { class: 'btn small', disabled: !canCover || (!s.cover && !cover), text: t('removeCover'), onclick: () => {
      cover = 'remove';
      showCover(null);
    } }));
  const body = h('div', { class: 'tags' }, h('div', { class: 'tag-left' }, img, coverBtns, canCover ? null : h('p', { class: 'hint', text: t('noCoverFormat') })), form,
    h('p', { class: 'hint path-hint', text: path }));
  const res = await dialog({ title: t('editTags'), body, wide: true, buttons: [{ label: t('cancel'), value: null }, { label: t('save'), value: 'ok', primary: true }] });
  if (res !== 'ok') return;
  const tags = {};
  form.querySelectorAll('input').forEach((i) => {
    tags[i.dataset.key] = i.value.trim();
  });
  const resume = S.player.release(path);
  const r = await api.writeTags(path, tags, cover);
  resume();
  if (r.ok) toast(t('tagsSaved'));
  else toast(r.busy ? t('tagsBusy') : `${t('tagsFailed')} ${r.error || ''}`, { kind: 'error', ms: 6000 });
}

export { titleOf, $ };
