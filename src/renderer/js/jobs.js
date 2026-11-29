// Aufträge im Hintergrund: Downloads (Suche, Links, Playlists, direkte Dateien) und Exporte laufen nacheinander,
// egal ob das Fenster „Musik holen“ offen ist. Dazu das Vorhören von Treffern vor dem Laden.
import { toast } from './ui.js';
import { S, api, t } from './state.js';

const jobs = [];
const listeners = new Set();
let running = null;
let seq = 0;

/** Zustand der einzelnen Treffer (für die Zeilen im Fenster): Schlüssel -> running | done | error */
export const itemState = new Map();
export const itemKey = (it) => `${it.source || ''}|${it.url || ''}|${it.artist || ''}|${it.title || ''}`;

export function list() {
  return jobs;
}
export function active() {
  return jobs.filter((j) => j.state === 'queued' || j.state === 'running');
}
export function onChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emit() {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // Ansicht weg
    }
  }
}

/**
 * Auftrag anlegen. kind: items | url | direct | export
 * payload: was an den Hauptprozess geht; label: Anzeige
 */
export function add(kind, payload, label) {
  const job = { id: ++seq, kind, payload, label, state: 'queued', ratio: 0, status: '', error: '', result: null, at: Date.now() };
  if (kind === 'items') for (const it of payload.items) itemState.set(itemKey(it), 'queued');
  jobs.unshift(job);
  // nur die letzten 30 fertigen behalten
  const done = jobs.filter((j) => j.state !== 'queued' && j.state !== 'running');
  for (const j of done.slice(30)) jobs.splice(jobs.indexOf(j), 1);
  emit();
  next();
  return job;
}
export function cancel(job) {
  if (job.state === 'queued') {
    job.state = 'cancelled';
    if (job.kind === 'items') for (const it of job.payload.items) if (itemState.get(itemKey(it)) === 'queued') itemState.delete(itemKey(it));
    emit();
  } else if (job.state === 'running') {
    job.cancelling = true;
    if (job.kind === 'export') api.exportCancel();
    else api.cancelDownload();
    emit();
  }
}
export function clearDone() {
  for (let i = jobs.length - 1; i >= 0; i--) if (!['queued', 'running'].includes(jobs[i].state)) jobs.splice(i, 1);
  emit();
}

async function next() {
  if (running) return;
  const job = jobs.slice().reverse().find((j) => j.state === 'queued');
  if (!job) return;
  running = job;
  job.state = 'running';
  job.status = t('dlStarting');
  emit();
  let r;
  try {
    if (job.kind === 'items') r = await api.fetchItems(job.payload);
    else if (job.kind === 'url') r = await api.download(job.payload);
    else if (job.kind === 'direct') r = await api.downloadDirect(job.payload);
    else if (job.kind === 'export') r = await api.exportRun(job.payload);
  } catch (e) {
    r = { ok: false, error: String((e && e.message) || e) };
  }
  job.result = r;
  job.ratio = 1;
  const n = r && r.files ? r.files.length : 0;
  if (r && r.cancelled) {
    job.state = 'cancelled';
    job.status = t('dlCancelled');
  } else if (r && r.ok) {
    job.state = 'done';
    job.status = job.kind === 'export' ? t(n === 1 ? 'exportDone1' : 'exportDone', { n }) : r.failed && r.failed.length ? t('getSomeFailed', { n, f: r.failed.length }) : t('dlDone', { n });
    toast(`${job.label}: ${job.status}`);
  } else {
    job.state = 'error';
    job.status = r && r.error === 'notAudio' ? t('getNotAudio') : job.kind === 'export' ? t('exportFailed') : t('dlFailed');
    job.error = [r && r.error, r && r.log, ...((r && r.failed) || [])].filter(Boolean).join('\n').slice(-4000);
    toast(`${job.label}: ${job.status}`, { kind: 'error' });
  }
  if (job.kind === 'items') for (const it of job.payload.items) if (['queued', 'running'].includes(itemState.get(itemKey(it)))) itemState.set(itemKey(it), r && r.cancelled ? 'cancelled' : 'error');
  running = null;
  emit();
  next();
}

export function init() {
  api.onDownload((st) => {
    if (!running || running.kind === 'export') return;
    if (st.phase === 'setup') running.status = t('dlSetup');
    else if (st.phase === 'update') running.status = t('dlUpdate');
    else if (st.phase === 'download') {
      const count = st.count || 1;
      const index = st.index || 1;
      running.ratio = Math.min(1, (index - 1 + (st.ratio || 0)) / count);
      running.status = count > 1 ? t('dlProgressN', { i: index, n: count, title: st.title || '' }) : t('dlProgress', { title: st.title || '' });
    }
    emit();
  });
  api.onFetchItem((e) => {
    if (!running || running.kind !== 'items') return;
    const it = running.payload.items[e.index];
    if (it) itemState.set(itemKey(it), e.state);
    emit();
  });
  api.onExport((st) => {
    if (!running || running.kind !== 'export') return;
    running.ratio = Math.min(1, (st.index - 1 + (st.ratio || 0)) / (st.count || 1));
    running.status = st.count > 1 ? t('dlProgressN', { i: st.index, n: st.count, title: st.title }) : t('exportProgress', { title: st.title });
    emit();
  });
}

// ---------------------------------------------------------------- Vorhören
const preview = { audio: null, key: null, state: '', resume: false };
const previewListeners = new Set();
export function onPreview(fn) {
  previewListeners.add(fn);
  return () => previewListeners.delete(fn);
}
function previewEmit() {
  for (const fn of previewListeners) fn(preview.key, preview.state);
}
export const previewState = (it) => (preview.key === itemKey(it) ? preview.state : '');
export async function togglePreview(it) {
  const key = itemKey(it);
  if (preview.key === key && preview.state) return stopPreview();
  stopPreview();
  preview.key = key;
  preview.state = 'loading';
  // laufende Musik anhalten und danach weiterspielen
  preview.resume = S.player.playing;
  if (S.player.playing) S.player.pause();
  previewEmit();
  const r = await api.preview({ source: it.source, url: it.url, title: it.title, artist: it.artist, duration: it.duration });
  if (preview.key !== key) return;
  if (!r.ok) {
    preview.state = '';
    preview.key = null;
    previewEmit();
    toast(t('previewFailed'), { kind: 'error' });
    return;
  }
  const a = new Audio(r.url);
  a.volume = Math.min(1, S.player.volume || 0.8);
  a.addEventListener('ended', stopPreview);
  a.addEventListener('error', () => {
    if (preview.audio === a) {
      stopPreview();
      toast(t('previewFailed'), { kind: 'error' });
    }
  });
  preview.audio = a;
  try {
    await a.play();
    // bei langen Songs ab einer spannenderen Stelle anfangen
    if (it.duration > 90 && a.currentTime < 1) a.currentTime = Math.min(45, it.duration * 0.3);
    preview.state = 'playing';
  } catch {
    stopPreview();
    return;
  }
  previewEmit();
}
export function stopPreview() {
  if (preview.audio) {
    preview.audio.pause();
    preview.audio.removeAttribute('src');
    preview.audio = null;
  }
  const wasActive = !!preview.key;
  preview.key = null;
  preview.state = '';
  if (wasActive) {
    if (preview.resume && S.player.path) S.player.resume();
    preview.resume = false;
    previewEmit();
  }
}
