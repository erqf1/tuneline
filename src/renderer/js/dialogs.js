// Dialoge: Einstellungen, Equalizer, Musik per Link, Angaben bearbeiten.
import { h, $, dialog, toast } from './ui.js';
import { icon, svg } from './icons.js';
import { ACCENTS } from './theme.js';
import { EQ_FREQS, EQ_PRESETS } from './player.js';
import { S, api, t, LANGS, saveSettings, songOf, titleOf, coverUrl } from './state.js';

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
    h('button', { class: 'btn', onclick: () => {
      if (close) close(1);
      openEq();
    } }, icon('eq', 16), t('equalizer')));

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

// ---------------------------------------------------------------- Musik per Link (yt-dlp)
let dlOpen = false;
export async function openDownload(prefill = '') {
  if (dlOpen) return;
  dlOpen = true;
  if (!S.settings.dlDir) S.settings.dlDir = await api.defaultDownloadDir();
  const url = h('input', { class: 'input', placeholder: t('dlLinkPh'), value: prefill, spellcheck: 'false' });
  let fmt = S.settings.dlFormat || 'mp3';
  const fmtSeg = h('div', { class: 'seg' }, [['mp3', 'MP3'], ['m4a', 'M4A'], ['opus', 'Opus']].map(([v, l]) => h('button', { class: v === fmt ? 'on' : '', text: l, onclick: (e) => {
    fmt = v;
    S.settings.dlFormat = v;
    saveSettings();
    e.currentTarget.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === e.currentTarget));
  } })));
  const whole = h('input', { type: 'checkbox', checked: S.settings.dlWhole !== false, onchange: (e) => {
    S.settings.dlWhole = e.target.checked;
    saveSettings();
  } });
  const dirLabel = h('span', { class: 'path', text: S.settings.dlDir });
  const bar = h('div', { class: 'progress hidden' }, h('i'));
  const status = h('div', { class: 'dl-status' });
  const log = h('pre', { class: 'error-text hidden' });
  const start = h('button', { class: 'btn primary', text: t('dlStart') });
  const closeBtn = h('button', { class: 'btn', text: t('close') });
  let running = false;
  const off = api.onDownload((s) => {
    bar.classList.remove('hidden');
    if (s.phase === 'setup') status.textContent = t('dlSetup');
    else if (s.phase === 'update') status.textContent = t('dlUpdate');
    else if (s.phase === 'download') {
      bar.firstChild.style.width = `${Math.round(s.ratio * 1000) / 10}%`;
      status.textContent = s.count > 1 ? t('dlProgressN', { i: s.index, n: s.count, title: s.title }) : t('dlProgress', { title: s.title });
    }
  });
  const go = async () => {
    const link = url.value.trim();
    if (!/^https?:\/\//i.test(link)) {
      url.focus();
      status.textContent = t('dlNeedLink');
      return;
    }
    running = true;
    start.disabled = true;
    closeBtn.textContent = t('cancel');
    log.classList.add('hidden');
    bar.classList.remove('hidden');
    bar.firstChild.style.width = '0%';
    status.textContent = t('dlStarting');
    const r = await api.download({ url: link, format: fmt, wholeList: whole.checked, dir: S.settings.dlDir });
    running = false;
    start.disabled = false;
    closeBtn.textContent = t('close');
    if (r.ok) {
      bar.firstChild.style.width = '100%';
      status.textContent = t('dlDone', { n: r.files.length });
      url.value = '';
    } else {
      bar.classList.add('hidden');
      status.textContent = t('dlFailed');
      log.textContent = [r.error, r.log].filter(Boolean).join('\n\n').slice(-4000);
      log.classList.remove('hidden');
    }
  };
  start.onclick = go;
  url.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!running) go();
    }
  });
  const body = h('div', { class: 'dl no-enter' },
    h('label', { class: 'field' }, h('span', { text: t('dlLink') }), url),
    h('div', { class: 'dl-row' }, h('span', { class: 'lbl', text: t('format') }), fmtSeg, h('div', { class: 'spacer' }), h('label', { class: 'check' }, whole, t('dlWhole'))),
    h('div', { class: 'folder-row' }, icon('folder', 16), dirLabel, h('button', { class: 'btn small', text: t('browse'), onclick: async () => {
      const d = await api.pickFolder({ title: t('downloadFolder'), current: S.settings.dlDir });
      if (!d) return;
      S.settings.dlDir = d;
      dirLabel.textContent = d;
      saveSettings();
    } })),
    h('p', { class: 'hint', text: t('dlNote') }),
    bar, status, log);
  await dialog({ title: t('downloadLink'), body, wide: true, onOpen: (card, close) => {
    const row = h('div', { class: 'dialog-buttons' }, closeBtn, start);
    closeBtn.onclick = () => {
      if (running) api.cancelDownload();
      else close(null);
    };
    card.append(row);
    setTimeout(() => url.focus(), 0);
  } });
  off();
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
