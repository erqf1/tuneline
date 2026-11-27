'use strict';

// Die Seite fürs Handy (Fernbedienung). Absichtlich eine Datei ohne fremde Server.
module.exports = `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, user-scalable=no">
<meta name="theme-color" content="#111311">
<title>Tuneline</title>
<style>
  :root { color-scheme: dark; --a: #84cc16; }
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  html, body { margin: 0; height: 100%; background: #111311; color: #f2f4ef; font: 15px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; overflow: hidden; }
  .bg { position: fixed; inset: -40px; background: #111311 center / cover no-repeat; filter: blur(30px) brightness(.45) saturate(1.2); transform: scale(1.1); }
  main { position: relative; height: 100%; display: flex; flex-direction: column; align-items: center; padding: max(18px, env(safe-area-inset-top)) 22px max(18px, env(safe-area-inset-bottom)); gap: 14px; }
  .brand { align-self: stretch; display: flex; align-items: center; gap: 8px; font-weight: 700; opacity: .8; }
  .brand i { width: 10px; height: 10px; border-radius: 50%; background: var(--a); }
  .cover { width: min(78vw, 360px); aspect-ratio: 1; border-radius: 16px; background: #222 center / cover no-repeat; box-shadow: 0 24px 60px -20px #000; margin-top: 6px; }
  h1 { margin: 6px 0 0; font-size: 22px; text-align: center; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .artist { color: #b8bdb2; margin-top: -8px; text-align: center; }
  .seek { width: 100%; display: flex; align-items: center; gap: 10px; font-size: 12px; color: #b8bdb2; font-variant-numeric: tabular-nums; }
  input[type=range] { flex: 1; accent-color: var(--a); }
  .ctl { display: flex; align-items: center; gap: 22px; }
  button { border: 0; background: rgba(255,255,255,.08); color: #fff; width: 58px; height: 58px; border-radius: 50%; display: grid; place-items: center; }
  button.big { width: 76px; height: 76px; background: #f2f4ef; color: #111; }
  button svg { width: 26px; height: 26px; fill: currentColor; }
  .vol { width: 100%; display: flex; align-items: center; gap: 10px; color: #b8bdb2; }
  .next { width: 100%; flex: 1; min-height: 0; overflow-y: auto; border-top: 1px solid rgba(255,255,255,.1); padding-top: 8px; }
  .next h2 { font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: #9aa094; margin: 4px 0 6px; }
  .row { display: flex; gap: 10px; padding: 9px 6px; border-radius: 10px; }
  .row:active { background: rgba(255,255,255,.08); }
  .row b { display: block; font-weight: 600; }
  .row span { color: #9aa094; font-size: 13px; }
  .app { margin-left: auto; padding: 6px 12px; border-radius: 99px; background: rgba(255,255,255,.1); color: #fff; text-decoration: none; font-size: 13px; font-weight: 600; }
  .off { position: fixed; inset: 0; display: none; place-items: center; background: rgba(0,0,0,.7); text-align: center; padding: 30px; }
</style>
</head>
<body>
<div class="bg" id="bg"></div>
<main>
  <div class="brand"><i></i>Tuneline<a class="app" id="app" href="#">In der Tuneline-App öffnen</a></div>
  <div class="cover" id="cover"></div>
  <h1 id="title">–</h1>
  <div class="artist" id="artist"></div>
  <div class="seek"><span id="cur">0:00</span><input id="seek" type="range" min="0" max="1000" value="0"><span id="dur">0:00</span></div>
  <div class="ctl">
    <button id="prev" aria-label="Zurück"><svg viewBox="0 0 24 24"><path d="M18 6.2v11.6a.8.8 0 0 1-1.2.7L9 13a1.2 1.2 0 0 1 0-2l7.8-5.5a.8.8 0 0 1 1.2.7zM5.5 5.5h2.6v13H5.5z"/></svg></button>
    <button id="play" class="big" aria-label="Abspielen"></button>
    <button id="next" aria-label="Weiter"><svg viewBox="0 0 24 24"><path d="M6 6.2v11.6a.8.8 0 0 0 1.2.7L15 13a1.2 1.2 0 0 0 0-2L7.2 5.5a.8.8 0 0 0-1.2.7zM15.9 5.5h2.6v13h-2.6z"/></svg></button>
  </div>
  <div class="vol"><svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/></svg><input id="vol" type="range" min="0" max="100" value="80"></div>
  <div class="next"><h2 id="nextT">Als Nächstes</h2><div id="list"></div></div>
</main>
<div class="off" id="off">Tuneline ist nicht erreichbar.<br>Läuft es noch auf dem Computer?</div>
<script>
  var base = location.pathname.replace(/\\/$/, '');
  var PLAY = '<svg viewBox="0 0 24 24"><path d="M8 5.2v13.6a.8.8 0 0 0 1.2.7l10.6-6.8a.8.8 0 0 0 0-1.4L9.2 4.5A.8.8 0 0 0 8 5.2z"/></svg>';
  var PAUSE = '<svg viewBox="0 0 24 24"><path d="M6.5 5h4v14h-4zM13.5 5h4v14h-4z"/></svg>';
  var $ = function (id) { return document.getElementById(id); };
  var lastCover = null, dragging = false, st = {};
  // Handy-App: Musik von hier aufs Handy holen
  $('app').href = 'tuneline://connect?u=' + encodeURIComponent(location.origin + base);
  function fmt(s) { s = Math.max(0, Math.floor(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
  function cmd(c) { return fetch(base + '/cmd', { method: 'POST', body: JSON.stringify(c) }).then(poll); }
  function poll() {
    return fetch(base + '/state').then(function (r) { return r.json(); }).then(function (s) {
      st = s; $('off').style.display = 'none';
      $('title').textContent = s.title || '–';
      $('artist').textContent = s.artist || '';
      $('play').innerHTML = s.playing ? PAUSE : PLAY;
      $('cur').textContent = fmt(s.time); $('dur').textContent = fmt(s.duration);
      if (!dragging) $('seek').value = s.duration ? Math.round(s.time / s.duration * 1000) : 0;
      if (document.activeElement !== $('vol')) $('vol').value = Math.round((s.volume || 0) * 100);
      if (s.cover !== lastCover) { lastCover = s.cover; var u = s.cover ? 'url(' + base + '/cover?c=' + encodeURIComponent(s.cover) + ')' : 'none'; $('cover').style.backgroundImage = u; $('bg').style.backgroundImage = u; }
      $('nextT').textContent = s.nextLabel || 'Als Nächstes';
      $('list').innerHTML = '';
      (s.queue || []).forEach(function (q) {
        var d = document.createElement('div'); d.className = 'row';
        d.innerHTML = '<div><b></b><span></span></div>';
        d.querySelector('b').textContent = q.title; d.querySelector('span').textContent = q.artist || '';
        d.onclick = function () { cmd({ c: 'upcoming', i: q.i }); };
        $('list').appendChild(d);
      });
    }).catch(function () { $('off').style.display = 'grid'; });
  }
  $('play').onclick = function () { cmd({ c: 'toggle' }); };
  $('prev').onclick = function () { cmd({ c: 'prev' }); };
  $('next').onclick = function () { cmd({ c: 'next' }); };
  $('seek').oninput = function () { dragging = true; $('cur').textContent = fmt($('seek').value / 1000 * (st.duration || 0)); };
  $('seek').onchange = function () { dragging = false; cmd({ c: 'seek', t: $('seek').value / 1000 * (st.duration || 0) }); };
  $('vol').onchange = function () { cmd({ c: 'volume', v: $('vol').value / 100 }); };
  poll(); setInterval(poll, 1000);
</script>
</body>
</html>`;
