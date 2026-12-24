// Dialoge: Einstellungen, Equalizer, Musik per Link, Angaben bearbeiten.
import { h, $, dialog, toast, confirm } from './ui.js';
import { icon, svg } from './icons.js';
import { ACCENTS } from './theme.js';
import { EQ_FREQS, EQ_PRESETS } from './player.js';
import { S, api, t, LANGS, saveSettings, songOf, titleOf, coverUrl, fmtTime } from './state.js';
import * as J from './jobs.js';
import { updatesBox, updatesTitle } from '../../shared/updates-ui.js';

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
  const tabs = [['general', t('tabGeneral')], ['playback', t('tabPlayback')], ['library', t('tabLibrary')], ['keys', t('tabShortcuts')]];
  const panes = h('div', { class: 'set-pane' });
  const tabBar = h('div', { class: 'seg set-tabs' });
  const show = (id) => {
    tab = id;
    tabBar.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.id === id));
    panes.replaceChildren(id === 'general' ? general() : id === 'playback' ? playback() : id === 'keys' ? keysPane() : library());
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
    select(t('setLook'), S.settings.look, [['auto', t('lookAuto')], ['fluent', t('lookFluent')], ['adwaita', t('lookAdwaita')], ['standard', t('lookStandard')], ['acryl', t('lookAcryl')]], (x) => {
      const before = A.skinChrome();
      set('look', x);
      // Fensterrahmen (eigene Titelleiste oder nicht) wechselt erst beim nächsten Start
      // Farben, Schrift und Symbole wechseln sofort; der Fensterrahmen nach einem Neustart (auf Wunsch gleich)
      if (A.skinChrome() !== before && A.skinChrome() !== !!(S.info.chrome && S.info.chrome.overlay)) {
        confirm(t('setLook'), t('lookRestart'), [{ label: t('later'), value: 'cancel' }, { label: t('restartNow'), value: 'ok', primary: true }]).then(async (r) => {
          if (r !== 'ok') return;
          await saveSettings(true);
          api.relaunch();
        });
      }
    }),
    h('div', { class: 'opt' }, h('div', { class: 'lbl', text: t('setAccent') }), h('div', { class: 'swatches' }, ACCENTS.map((c) => h('button', { class: `swatch${c === S.settings.accent ? ' on' : ''}`, style: { background: c }, onclick: (e) => {
      set('accent', c);
      e.currentTarget.parentElement.querySelectorAll('.swatch').forEach((s) => s.classList.remove('on'));
      e.currentTarget.classList.add('on');
    } })))),
    check(t('setAutostart'), !!S.settings.autostart, (v) => {
      S.settings.autostart = v;
      saveSettings(true);
    }, t('setAutostartHint')),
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
    h('div', { class: 'opt' }, h('div', { class: 'lbl', text: updatesTitle(S.settings.language) }), updatesBox(api.updates, S.settings.language)),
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
      coverOpt(),
      h('div', { class: 'opt' }, h('div', { class: 'lbl', text: t('dupsTitle') }),
        h('button', { class: 'btn', onclick: () => {
          if (close) close(1);
          A.duplicates();
        } }, icon('search', 16), t('findDups'))),
      h('div', { class: 'opt' }, h('div', { class: 'lbl', text: t('takeVidline') }),
        h('button', { class: 'btn', onclick: () => A.importVidline() }, icon('download', 16), t('takeVidlineBtn')),
        h('p', { class: 'hint', text: t('vidlineHint') })));
  };

  const coverOpt = () => {
    const status = h('p', { class: 'hint cover-status' });
    const btn = h('button', { class: 'btn', onclick: async () => {
      btn.disabled = true;
      const off = api.onCoverProgress((p) => {
        status.textContent = t('coverAllProgress', p);
      });
      const r = await api.coverFindMissing();
      off();
      btn.disabled = false;
      if (r.ok) status.textContent = r.total ? t('coverAllDone', { found: r.found }) : t('coverAllNone');
    } }, icon('search', 16), t('coverAllBtn'));
    return h('div', { class: 'opt' }, h('div', { class: 'lbl', text: t('covers') }),
      check(t('coverAuto'), S.settings.coverAuto !== false, (v) => {
        S.settings.coverAuto = v;
        saveSettings();
      }, t('coverAutoHint')),
      check(t('coverWriteFile'), !!S.settings.coverWrite, (v) => {
        S.settings.coverWrite = v;
        saveSettings();
      }),
      h('div', {}, btn), status);
  };

  const keysPane = () => {
    const list = h('div', { class: 'keys-list' });
    let info = { defaults: {}, state: {} };
    let recording = null;
    const fill = () => {
      list.replaceChildren(...globalActions().map(([id, label]) => {
        const st = info.state[id] || {};
        const accel = (S.settings.shortcuts && id in S.settings.shortcuts) ? S.settings.shortcuts[id] : info.defaults[id] || '';
        const problem = S.settings.globalKeys === false || !accel ? '' : st.error === 'taken' ? t('keyTaken') : st.error === 'duplicate' ? t('keyDuplicate', { name: actionName(st.other) }) : '';
        const key = h('button', { class: `key-btn ${recording === id ? 'rec' : ''}`, 'data-id': id, text: recording === id ? t('keyPress') : accel ? accelLabel(accel) : t('keyNone'), onclick: () => {
          recording = recording === id ? null : id;
          fill();
          if (recording) list.querySelector(`.key-btn[data-id="${id}"]`).focus();
        } });
        key.addEventListener('keydown', (e) => {
          if (recording !== id) return;
          e.preventDefault();
          e.stopPropagation();
          if (e.key === 'Escape') {
            recording = null;
            return fill();
          }
          const a = accelFromEvent(e);
          if (a === null) return; // nur eine Umschalttaste
          if (!a) {
            toast(t('keyNeedMod'));
            return undefined;
          }
          recording = null;
          setKey(id, a);
          return undefined;
        });
        return h('div', { class: `key-row edit ${problem ? 'bad' : ''}` }, h('span', { class: 'key-name', text: label }), key,
          h('button', { class: 'icon-btn small', title: t('remove'), html: svg('close', 14), disabled: !accel, onclick: () => setKey(id, '') }),
          problem ? h('span', { class: 'key-problem', text: problem }) : null);
      }));
    };
    const apply = async () => {
      await saveSettings(true);
      info.state = await api.shortcutsApply();
      fill();
    };
    const setKey = (id, accel) => {
      S.settings.shortcuts = { ...(S.settings.shortcuts || {}), [id]: accel };
      apply();
    };
    api.shortcutsGet().then((r) => {
      info = r;
      fill();
    });
    return h('div', { class: 'settings' },
      check(t('globalKeysOn'), S.settings.globalKeys !== false, (v) => {
        S.settings.globalKeys = v;
        apply();
      }),
      h('p', { class: 'hint', text: t('globalKeysHint') }),
      list,
      h('div', { class: 'row-btns' }, h('button', { class: 'btn small', text: t('resetDefaults'), onclick: () => {
        S.settings.shortcuts = {};
        apply();
      } }), h('button', { class: 'btn small', text: t('shortcuts'), onclick: () => shortcuts() })));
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
  const body = h('div', { class: 'keys' }, h('div', { class: 'keys-head', text: t('inApp') }), rows.map(([a, b]) => h('div', { class: 'key-row' }, h('span', { text: a }), h('kbd', { text: b }))));
  api.shortcutsGet().then((r) => {
    if (S.settings.globalKeys === false) return;
    const acts = globalActions().map(([id, label]) => [label, r.state[id]]).filter(([, st]) => st && st.accel);
    if (!acts.length) return;
    body.append(h('div', { class: 'keys-head', text: t('globalKeys') }),
      ...acts.map(([label, st]) => h('div', { class: `key-row ${st.ok ? '' : 'bad'}` }, h('span', { text: label }), h('kbd', { text: accelLabel(st.accel), title: st.ok ? '' : t('keyTaken') }))));
  });
  dialog({ title: t('shortcuts'), body, buttons: [{ label: t('close'), value: 1, primary: true }] });
}

// ---------------------------------------------------------------- Globale Kürzel: Namen und Anzeige
const GLOBAL_KEYS = [['toggle', 'playPause'], ['next', 'next'], ['prev', 'prev'], ['volUp', 'volUp'], ['volDown', 'volDown'], ['mute', 'mute'],
  ['like', 'like'], ['shuffle', 'shuffle'], ['repeat', 'repeat'], ['now', 'nowPlaying'], ['window', 'toggleWindow']];
const globalActions = () => GLOBAL_KEYS.map(([id, k]) => [id, t(k)]);
const actionName = (id) => {
  const hit = GLOBAL_KEYS.find(([x]) => x === id);
  return hit ? t(hit[1]) : id;
};
/** „CommandOrControl+Alt+Right“ -> „Strg+Alt+→“ (Mac: ⌘⌥→) */
export function accelLabel(a) {
  const mac = S.info.platform === 'darwin';
  const ctrl = S.settings.language === 'de' ? 'Strg' : 'Ctrl';
  const map = { CommandOrControl: mac ? '⌘' : ctrl, Control: mac ? '⌃' : ctrl, Alt: mac ? '⌥' : 'Alt', Shift: mac ? '⇧' : (S.settings.language === 'de' ? 'Umschalt' : 'Shift'), Super: mac ? '⌘' : 'Win',
    Right: '→', Left: '←', Up: '↑', Down: '↓', Space: S.settings.language === 'de' ? 'Leertaste' : 'Space' };
  return String(a || '').split('+').map((p) => map[p] || p).join(mac ? '' : '+');
}
/** Tastendruck -> Electron-Accelerator. null = nur Umschalttaste gedrückt, '' = ungültig */
function accelFromEvent(e) {
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(e.key)) return null;
  const mac = S.info.platform === 'darwin';
  const mods = [];
  if (mac ? e.metaKey : e.ctrlKey) mods.push('CommandOrControl');
  if (mac && e.ctrlKey) mods.push('Control');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (!mac && e.metaKey) mods.push('Super');
  const c = e.code;
  let key = '';
  if (/^Key[A-Z]$/.test(c)) key = c.slice(3);
  else if (/^Digit\d$/.test(c)) key = c.slice(5);
  else if (/^Numpad\d$/.test(c)) key = `num${c.slice(6)}`;
  else if (/^F([1-9]|1\d|2[0-4])$/.test(c)) key = c;
  else key = { ArrowRight: 'Right', ArrowLeft: 'Left', ArrowUp: 'Up', ArrowDown: 'Down', Space: 'Space', Enter: 'Enter', Backspace: 'Backspace', Delete: 'Delete', Insert: 'Insert',
    Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Minus: '-', Equal: '=', Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Backslash: '\\', Backquote: '`',
    NumpadAdd: 'numadd', NumpadSubtract: 'numsub', NumpadMultiply: 'nummult', NumpadDivide: 'numdiv', NumpadDecimal: 'numdec' }[c] || '';
  if (!key) return '';
  // Ohne Ctrl/Alt/Cmd würde man normale Tasten in allen Programmen wegnehmen (F-Tasten gehen auch so)
  if (!mods.some((m) => m !== 'Shift') && !/^F\d+$/.test(key)) return '';
  return [...mods, key].join('+');
}

// ---------------------------------------------------------------- Cover suchen (iTunes, Deezer, MusicBrainz)
export async function findCover({ paths, artist = '', album = '', title = '' }) {
  if (!paths || !paths.length) return;
  const input = h('input', { class: 'input', value: [artist, album || title].filter(Boolean).join(' – '), spellcheck: 'false', placeholder: t('coverQuery') });
  const grid = h('div', { class: 'cover-grid' });
  const status = h('p', { class: 'hint' });
  const write = h('input', { type: 'checkbox', checked: !!S.settings.coverWrite, onchange: (e) => {
    S.settings.coverWrite = e.target.checked;
    saveSettings();
  } });
  let close = null;
  let busy = false;
  const go = async () => {
    const raw = input.value.trim();
    if (!raw) return;
    // „Interpret – Album“ wieder trennen; sonst alles als Suchbegriff
    const m = /^(.+?)\s+[-–]\s+(.+)$/.exec(raw);
    const info = m ? { artist: m[1], album: album ? m[2] : '', title: album ? '' : m[2] } : { artist: '', album: album ? raw : '', title: album ? '' : raw };
    status.textContent = t('coverSearching');
    grid.replaceChildren();
    const r = await api.coverSearch(info);
    if (!r.ok || r.offline) {
      status.textContent = t('coverOffline');
      return;
    }
    status.textContent = r.items.length ? '' : t('coverNone');
    grid.replaceChildren(...r.items.map((it) => h('button', { class: `cover-hit ${it.sure ? 'sure' : ''}`, title: [it.artist, it.album].filter(Boolean).join(' – '), onclick: async () => {
      if (busy) return;
      busy = true;
      status.textContent = '…';
      // läuft ein betroffener Song, Datei kurz freigeben, damit FFmpeg sie ersetzen darf
      const playing = write.checked && paths.includes(S.player.path) ? S.player.release(S.player.path) : null;
      const res = await api.coverApply({ paths, url: it.url, writeFile: write.checked });
      if (playing) playing();
      busy = false;
      if (res.ok) {
        toast(t('coverSaved'));
        if (close) close(1);
      } else status.textContent = `${t('coverOffline')} ${res.error || ''}`;
    } },
      h('img', { src: it.thumb, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }),
      h('span', { class: 'cover-meta' }, h('b', { text: it.source }), h('span', { text: `${it.width}×${it.height}` })))));
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      go();
    }
  });
  const body = h('div', { class: 'cover-find no-enter' },
    h('div', { class: 'get-search' }, input, h('button', { class: 'btn primary', text: t('search'), onclick: go })),
    paths.length > 1 ? h('p', { class: 'hint', text: t('coverForSongs', { n: paths.length }) }) : null,
    status, grid,
    h('label', { class: 'check' }, write, t('coverWriteFile')));
  go();
  await dialog({ title: t('coverSearchTitle'), body, wide: true, className: 'cover-dialog', buttons: [{ label: t('close'), value: 1 }], onOpen: (_c, c) => {
    close = c;
  } });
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
export async function openDownload(prefill = '', startTab = null, opts = {}) {
  if (dlOpen) {
    if (dlOpen.focus) dlOpen.focus(startTab, opts);
    return;
  }
  dlOpen = true;
  if (!S.settings.dlDir) S.settings.dlDir = await api.defaultDownloadDir();
  let tab = startTab || (prefill ? 'link' : S.settings.getTab || 'search');
  let fmt = S.settings.dlFormat || 'mp3';
  let results = [];      // aktuelle Trefferliste
  let listTitle = '';    // Name, falls die Liste eine Spotify-Playlist ist
  const rowEls = new Map(); // Schlüssel -> Zeile

  const tabs = h('div', { class: 'seg get-tabs' });
  const pane = h('div', { class: 'get-pane' });
  const status = h('div', { class: 'dl-status' });
  const log = h('pre', { class: 'error-text hidden' });
  const jobsBox = h('div', { class: 'get-jobs' });

  const fail = (msg, details) => {
    status.textContent = msg;
    if (details) {
      log.textContent = String(details).slice(-4000);
      log.classList.remove('hidden');
    }
  };

  // ---- Zeilen und Auftragsliste aktuell halten (laufen im Hintergrund weiter)
  const paintRow = (it) => {
    const row = rowEls.get(J.itemKey(it));
    if (!row) return;
    const st = J.itemState.get(J.itemKey(it)) || '';
    row.classList.remove('running', 'done', 'error', 'queued');
    if (st) row.classList.add(st);
    const b = row.querySelector('.get-dl');
    if (b) b.innerHTML = svg(st === 'done' ? 'check' : st === 'error' ? 'alert' : st === 'running' || st === 'queued' ? 'clock' : 'download', 16);
    const p = row.querySelector('.get-prev');
    if (p) {
      const ps = J.previewState(it);
      p.innerHTML = svg(ps === 'playing' ? 'pause' : 'play', 15);
      p.classList.toggle('loading', ps === 'loading');
      row.classList.toggle('previewing', !!ps);
    }
  };
  const paintRows = () => results.forEach(paintRow);
  const paintJobs = () => {
    const all = J.list();
    if (!all.length) {
      jobsBox.replaceChildren();
      return;
    }
    const hasDone = all.some((j) => !['queued', 'running'].includes(j.state));
    jobsBox.replaceChildren(
      h('div', { class: 'get-jobs-head' }, h('b', { text: t('dlJobs') }), h('span', { class: 'sub', text: J.active().length ? t('dlJobsBg') : '' }),
        h('div', { class: 'spacer' }), hasDone ? h('button', { class: 'link', text: t('dlJobsClear'), onclick: () => J.clearDone() }) : null),
      ...all.slice(0, 12).map((j) => {
        const act = j.state === 'queued' || j.state === 'running';
        const err = j.error ? h('pre', { class: 'error-text hidden', text: j.error }) : null;
        return h('div', { class: `get-job ${j.state}` },
          h('div', { class: 'get-job-top' },
            h('span', { class: 'get-job-ico', html: svg(j.state === 'done' ? 'check' : j.state === 'error' ? 'alert' : j.kind === 'export' ? 'wave' : 'download', 15) }),
            h('span', { class: 'tt' }, h('span', { class: 'name', text: j.label }), h('span', { class: 'sub', text: j.state === 'queued' ? t('dlQueued') : j.status })),
            j.state === 'done' && j.kind === 'export' && j.result && j.result.files && j.result.files[0] ? h('button', { class: 'btn small', text: t('showInFolder'), onclick: () => api.exportShow(j.result.files[0]) }) : null,
            err ? h('button', { class: 'btn small', text: t('details'), onclick: () => err.classList.toggle('hidden') }) : null,
            act ? h('button', { class: 'icon-btn small', title: t('cancel'), html: svg('close', 14), disabled: !!j.cancelling, onclick: () => J.cancel(j) }) : null),
          act ? h('div', { class: 'progress' }, h('i', { style: { width: `${Math.round(j.ratio * 1000) / 10}%` } })) : null,
          err);
      }));
  };
  const offJobs = J.onChange(() => {
    paintJobs();
    paintRows();
  });
  const offPrev = J.onPreview(() => paintRows());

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

  // ---- Trefferliste (Suche und Spotify-Links): Vorhören und Laden
  const fetchItems = (items, playlist = '') => {
    const todo = items.filter((it) => !['queued', 'running', 'done'].includes(J.itemState.get(J.itemKey(it))));
    if (!todo.length) return;
    const label = playlist || (todo.length === 1 ? [todo[0].artist, todo[0].title].filter(Boolean).join(' – ') : t('songsN', { n: todo.length }));
    J.add('items', { items: todo, format: fmt, dir: S.settings.dlDir, playlist }, label);
  };
  const resultList = (items, { playlist = '' } = {}) => {
    rowEls.clear();
    results = items;
    const list = h('div', { class: 'get-results' }, items.map((it) => {
      const row = h('div', { class: 'get-row' },
        h('button', { class: 'icon-btn get-prev', title: t('preview'), html: svg('play', 15), onclick: () => J.togglePreview(it) }),
        h('div', { class: 'get-cover' }, it.cover ? h('img', { src: it.cover, alt: '', referrerpolicy: 'no-referrer' }) : h('div', { class: 'ph', html: svg('note', 18) })),
        h('div', { class: 'tt' }, h('span', { class: 'name', text: it.title }), h('span', { class: 'sub', text: [it.artist, it.album].filter(Boolean).join(' · ') })),
        h('span', { class: 'time', text: it.duration ? fmtTime(it.duration) : '' }),
        h('button', { class: 'icon-btn get-dl', title: t('dlStart'), html: svg('download', 16), onclick: () => fetchItems([it]) }));
      rowEls.set(J.itemKey(it), row);
      return row;
    }));
    const all = items.length > 1 ? h('button', { class: 'btn small', onclick: () => fetchItems(items, playlist) }, icon('download', 14), t('getAll', { n: items.length })) : null;
    setTimeout(paintRows, 0);
    return h('div', {}, all ? h('div', { class: 'get-all' }, h('span', { class: 'sub', text: playlist || t('getResults', { n: items.length }) }), all) : null, list);
  };

  // ---- Reiter: Suchen
  const searchPane = (q0 = '') => {
    const input = h('input', { class: 'input', placeholder: t('getSearchPh'), spellcheck: 'false', type: 'search', value: q0 });
    const out = h('div', { class: 'get-out' });
    let busy = false;
    const go = async () => {
      const q = input.value.trim();
      if (!q || busy) return;
      busy = true;
      out.replaceChildren(h('p', { class: 'hint', text: t('getSearching') }));
      log.classList.add('hidden');
      const r = await api.search(q, 'youtube');
      busy = false;
      if (!r.ok) {
        out.replaceChildren(h('p', { class: 'hint', text: t('getSearchFailed') }));
        if (r.error) log.textContent = r.error, log.classList.remove('hidden');
        return;
      }
      out.replaceChildren(r.items.length ? resultList(r.items) : h('p', { class: 'hint', text: t('noResults') }));
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        go();
      }
    });
    setTimeout(() => {
      input.focus();
      if (q0) go();
    }, 0);
    return h('div', {},
      h('div', { class: 'get-search' }, input, h('button', { class: 'btn primary', text: t('search'), onclick: go })),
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
      log.classList.add('hidden');
      status.textContent = t('getChecking');
      const kind = await api.resolveLink(link);
      if (!kind.ok) return fail(t('dlFailed'), kind.error);
      status.textContent = '';
      if (kind.kind === 'spotify') {
        listTitle = kind.title || '';
        out.replaceChildren(h('p', { class: 'hint', text: t('spotifyNote') }), resultList(kind.items, { playlist: whole.checked ? listTitle : '' }));
        return;
      }
      const label = link.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60);
      if (kind.kind === 'direct') J.add('direct', { url: link, dir: S.settings.dlDir }, label);
      else J.add('url', { url: link, format: fmt, wholeList: whole.checked, dir: S.settings.dlDir }, label);
      url.value = '';
    };
    url.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        go();
      }
    });
    setTimeout(() => url.focus(), 0);
    return h('div', {},
      h('label', { class: 'field' }, h('span', { text: t('getLinkLabel') }), h('div', { class: 'get-search' }, url, h('button', { class: 'btn primary', text: t('dlStart'), onclick: go }))),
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
      log.classList.add('hidden');
      status.textContent = t('getChecking');
      const kind = await api.resolveLink(link);
      if (!kind.ok) return fail(t('dlFailed'), kind.error);
      status.textContent = '';
      if (kind.kind === 'spotify') {
        listTitle = kind.title || 'Spotify';
        const items = kind.items;
        out.replaceChildren(h('div', { class: 'pl-head' }, h('b', { text: listTitle }), h('span', { class: 'sub', text: t('songsN', { n: items.length }) })),
          h('div', { class: 'w-actions' }, h('button', { class: 'btn primary', onclick: () => fetchItems(items, listTitle) }, icon('download', 15), t('getPlaylistAll', { n: items.length }))),
          resultList(items, { playlist: listTitle }));
        return;
      }
      J.add('url', { url: link, format: fmt, wholeList: true, dir: S.settings.dlDir }, link.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60));
      url.value = '';
    };
    url.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        go();
      }
    });
    setTimeout(() => url.focus(), 0);
    return h('div', {},
      h('label', { class: 'field' }, h('span', { text: t('getPlaylistLabel') }), h('div', { class: 'get-search' }, url, h('button', { class: 'btn primary', text: t('getPlaylistGo'), onclick: go }))),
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

  const show = (id, o = {}) => {
    tab = id;
    S.settings.getTab = id;
    saveSettings();
    tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.id === id));
    status.textContent = '';
    log.classList.add('hidden');
    J.stopPreview();
    pane.replaceChildren(id === 'search' ? searchPane(o.search || '') : id === 'link' ? linkPane() : id === 'playlist' ? playlistPane() : filesPane());
  };
  for (const [id, label, ic] of [['search', t('getSearch'), 'search'], ['link', t('getLink'), 'link'], ['playlist', t('getPlaylist'), 'list'], ['files', t('getFiles'), 'file']]) {
    tabs.append(h('button', { 'data-id': id, onclick: () => show(id) }, icon(ic, 14), label));
  }
  show(opts.search ? 'search' : tab, opts);
  paintJobs();
  const body = h('div', { class: 'dl no-enter' }, tabs, pane, folderRow(), h('p', { class: 'hint', text: t('dlNote') }), status, log, jobsBox);
  dlOpen = { focus: (st, o = {}) => show(o.search ? 'search' : st || tab, o) };
  await dialog({ title: t('getTitle'), body, wide: true, className: 'get-dialog', buttons: [{ label: t('close'), value: null }] });
  // Fenster zu: Downloads laufen weiter, nur das Vorhören hört auf
  J.stopPreview();
  offJobs();
  offPrev();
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

// ---------------------------------------------------------------- Exportieren (Tempo, Slowed + Reverb, Nightcore)
export async function openExport(paths) {
  if (!paths || !paths.length) return;
  let effect = S.settings.exportEffect || 'slowed';
  let format = S.settings.exportFormat || 'mp3';
  let rate = S.settings.exportRate || 1.25;
  let keepPitch = !!S.settings.exportKeepPitch;
  let dir = S.settings.exportDir || '';
  let addToLibrary = !!S.settings.exportAddLib;
  const custom = h('div', { class: 'export-custom' });
  const seg = (items, cur, set) => h('div', { class: 'seg' }, items.map(([v, l]) => h('button', { class: v === cur ? 'on' : '', text: l, onclick: (e) => {
    set(v);
    e.currentTarget.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === e.currentTarget));
  } })));
  const paintCustom = () => {
    if (effect !== 'tempo') return custom.replaceChildren();
    const val = h('span', { class: 'val', text: `${rate.toFixed(2).replace('.', ',')}×` });
    const r = h('input', { type: 'range', min: 0.5, max: 2, step: 0.05, value: rate, oninput: (e) => {
      rate = Number(e.target.value);
      val.textContent = `${rate.toFixed(2).replace('.', ',')}×`;
    } });
    custom.replaceChildren(h('div', { class: 'export-rate' }, h('span', { class: 'lbl', text: t('exportSpeed') }), r, val),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: keepPitch, onchange: (e) => (keepPitch = e.target.checked) }), t('exportKeepPitch')));
  };
  const dirLabel = h('span', { class: 'path', text: dir || t('exportDefaultDir') });
  const first = songOf(paths[0]);
  const body = h('div', { class: 'export' },
    h('p', { class: 'dialog-text', text: paths.length === 1 ? titleOf(first, paths[0]) : t('songsN', { n: paths.length }) }),
    h('div', { class: 'field' }, h('span', { text: t('exportEffect') }), seg([['slowed', t('fxSlowed')], ['nightcore', 'Nightcore'], ['tempo', t('exportTempo')]], effect, (v) => {
      effect = v;
      paintCustom();
    })),
    custom,
    h('div', { class: 'field' }, h('span', { text: t('format') }), seg([['mp3', 'MP3'], ['m4a', 'M4A'], ['opus', 'Opus'], ['flac', 'FLAC'], ['wav', 'WAV']], format, (v) => (format = v))),
    h('div', { class: 'folder-row' }, icon('folder', 16), dirLabel, h('button', { class: 'btn small', text: t('browse'), onclick: async () => {
      const d = await api.pickFolder({ title: t('exportDir'), current: dir });
      if (d) {
        dir = d;
        dirLabel.textContent = d;
      }
    } })),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: addToLibrary, onchange: (e) => (addToLibrary = e.target.checked) }), t('exportAddLib')),
    h('p', { class: 'hint', text: t('exportHint') }));
  paintCustom();
  const ok = await dialog({ title: t('exportTitle'), body, buttons: [{ label: t('cancel'), value: null }, { label: t('exportStart'), value: 'ok', primary: true }] });
  if (ok !== 'ok') return;
  Object.assign(S.settings, { exportEffect: effect, exportFormat: format, exportRate: rate, exportKeepPitch: keepPitch, exportDir: dir, exportAddLib: addToLibrary });
  saveSettings();
  const name = effect === 'slowed' ? t('fxSlowed') : effect === 'nightcore' ? 'Nightcore' : `${rate.toFixed(2).replace('.', ',')}×`;
  const what = paths.length === 1 ? titleOf(first, paths[0]) : t('songsN', { n: paths.length });
  J.add('export', { paths, effect: effect === 'tempo' ? 'tempo' : effect, rate, keepPitch, format, dir, addToLibrary }, `${what} · ${name}`);
  toast(t('exportQueued'));
}

// ---------------------------------------------------------------- Teilen: Link mit den Angaben (keine Datei)
export const SHARE_BASE = 'https://mert.win/tune/s/';
export function shareLink(s) {
  const q = new URLSearchParams();
  if (s.kind === 'album') q.set('k', 'album');
  else q.set('t', s.title || '');
  if (s.artist) q.set('a', s.artist);
  if (s.album) q.set('al', s.album);
  if (s.year) q.set('y', String(s.year));
  if (s.duration) q.set('d', String(Math.round(s.duration)));
  if (s.tracks) q.set('n', String(s.tracks));
  // hinter dem # : landet in keinem Server-Protokoll
  return `${SHARE_BASE}#${q.toString()}`;
}
export async function openShare(path) {
  const s = songOf(path);
  if (!s) return;
  const info = { title: titleOf(s, path), artist: s.artist || '', album: s.album || '', year: s.year || 0, duration: s.duration || 0 };
  return shareDialog(info, coverUrl(s));
}
/** Album teilen: nur Albumname, Interpret, Jahr und Länge im Link */
export async function openShareAlbum(a) {
  const songs = a.songs || [];
  const duration = songs.reduce((n, x) => n + (x.duration || 0), 0);
  const first = songs.find((x) => x.cover) || songs[0];
  const info = { kind: 'album', title: a.name, album: a.name, artist: a.artist || '', year: a.year || 0, duration, tracks: songs.length };
  return shareDialog(info, first ? coverUrl(first) : '');
}
async function shareDialog(info, url) {
  const link = shareLink(info);
  const input = h('input', { class: 'input share-link', value: link, readonly: true, onfocus: (e) => e.target.select() });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      input.select();
      document.execCommand('copy');
    }
    toast(t('linkCopied'));
  };
  const body = h('div', { class: 'share' },
    h('div', { class: 'share-card' },
      url ? h('img', { src: url, alt: '' }) : h('div', { class: 'ph', html: svg('note', 32) }),
      h('div', { class: 'tt' }, h('b', { text: info.title }), h('span', { class: 'sub', text: info.kind === 'album' ? [info.artist, t('songsN', { n: info.tracks })].filter(Boolean).join(' · ') : [info.artist, info.album].filter(Boolean).join(' · ') }))),
    h('div', { class: 'get-search' }, input, h('button', { class: 'btn primary', onclick: copy }, icon('copy', 15), t('copyLink'))),
    h('p', { class: 'hint', text: t('shareHint') }));
  await dialog({ title: t('share'), body, buttons: [{ label: t('openInBrowser'), value: 'open' }, { label: t('close'), value: null }] }).then((v) => {
    if (v === 'open') api.openExternal(link);
  });
}
