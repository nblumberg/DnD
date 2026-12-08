'use strict';

// SPIKE (experimental, throwaway): each player's phone transcribes its own owner and sends the text to
// the server, which logs it under the player's name. See docs/phone-mic-spike.md for findings.
//
// The card only appears when the browser allows it: a secure context (HTTPS) and speech recognition.
// Over plain http://<LAN-IP> it will not appear, by design of the browser, not of this app.
const PhoneMic = (function () {
  const { el, post } = Common;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

  let playerId = null;
  let on = false;
  let rec = null;
  let wake = null;

  const button = el('button', { text: 'Share my voice (experimental)', onclick: toggle });
  const note = el('p', { class: 'muted' });
  const live = el('p', { class: 'live' });
  const card = el('div', { class: 'card' }, [
    el('h2', { text: 'Voice (experimental)' }),
    el('p', { class: 'muted', text: 'Sends what you say to the DM’s log under your name. Keep the screen on.' }),
    button, note, live,
  ]);

  function supported() { return Boolean(window.isSecureContext && SR); }

  async function keepAwake() {
    try { if (navigator.wakeLock && !wake) wake = await navigator.wakeLock.request('screen'); } catch (e) { wake = null; }
    if (wake) wake.addEventListener('release', function () { wake = null; });
  }

  function start() {
    rec = new SR();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = 'en-US';
    rec.onresult = function (e) {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) post('/api/transcript', { id: playerId, text: r[0].transcript }).catch(function () {});
        else interim += r[0].transcript;
      }
      live.textContent = interim ? '…' + interim : '';
    };
    rec.onerror = function (e) {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        note.textContent = 'Microphone blocked (' + e.error + ').';
        stop();
      }
    };
    rec.onend = function () { live.textContent = ''; if (on) setTimeout(function () { try { rec.start(); } catch (e) { /* running */ } }, 300); };
    rec.start();
    keepAwake();
  }

  function stop() {
    on = false;
    if (rec) { rec.onend = null; try { rec.stop(); } catch (e) { /* idle */ } rec = null; }
    if (wake) { wake.release().catch(function () {}); wake = null; }
    button.textContent = 'Share my voice (experimental)';
    live.textContent = '';
  }

  function toggle() {
    if (on) { stop(); note.textContent = ''; return; }
    on = true;
    button.textContent = 'Stop sharing my voice';
    note.textContent = 'Listening…';
    start();
  }

  // The screen wake lock is dropped when the tab is hidden; take it again when we come back.
  document.addEventListener('visibilitychange', function () { if (on && !document.hidden) keepAwake(); });

  return {
    supported: supported,
    card: function (id) { playerId = id; return card; },
  };
})();
