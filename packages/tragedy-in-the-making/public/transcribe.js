'use strict';

// DM-side capture of the room microphone. Two engines:
//   web-speech  The browser's built-in speech recognition (Chrome). Works now; audio goes to the
//               browser vendor's cloud service.
//   whisper     Records short audio segments and uploads them; the server transcribes them with a local
//               whisper.cpp install. NOT YET TESTED against real Whisper (needs the server configured).
// Both need a secure context for the microphone: the DM page must be opened via localhost (or HTTPS).
const Transcriber = (function () {
  const { el, post, now } = Common;
  const SEG_MS = 10000; // Whisper audio segment length

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

  let key = null;
  let running = false;
  let rec = null; // SpeechRecognition
  let stream = null; // MediaStream
  let recorder = null; // MediaRecorder
  let segTimer = null;

  const select = el('select', { 'aria-label': 'Transcription engine' }, [
    el('option', { value: 'web-speech', text: 'Browser speech recognition (Chrome)' }),
    el('option', { value: 'whisper', text: 'Local Whisper' }),
  ]);
  const button = el('button', { class: 'primary', text: 'Start recording', onclick: function () { (running ? stop() : start()); } });
  const status = el('p', { class: 'muted' });
  const live = el('p', { class: 'live' });
  const autoBox = el('input', { type: 'checkbox', id: 'auto-deliver' });
  autoBox.addEventListener('change', function () { act('auto-deliver', { on: autoBox.checked }).catch(function () {}); });
  const autoRow = el('label', { class: 'check' }, [
    autoBox,
    document.createTextNode(' A confidently matched handout line also marks it delivered (resets the egg timer)'),
  ]);
  const exportRow = el('div', { class: 'row' });
  const card = el('div', { class: 'card' }, [
    el('h2', { text: 'Transcription' }),
    el('p', { class: 'muted', text: 'Records the room and adds what is said to the log. Players see a recording banner while this is on.' }),
    select, button, status, live, autoRow,
    el('p', { class: 'muted', text: 'Speech that matches a player\u2019s held or just-delivered line is attributed to them automatically. If a player had their \u201CI\u2019m speaking\u201D button on at the time, speech is attributed to them. Use the dropdown on any log entry to correct it.' }),
  ]);

  function act(action, body) {
    return post('/api/dm/' + action, body || {}, { 'x-dm-key': key });
  }

  function setStatus(text, isError) {
    status.textContent = text || '';
    status.className = isError ? 'error' : 'muted';
  }

  function render() {
    button.textContent = running ? 'Stop recording' : 'Start recording';
    button.className = running ? 'danger' : 'primary';
    select.disabled = running;
  }

  // ---- Web Speech ----------------------------------------------------------

  function startWebSpeech() {
    rec = new SR();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = 'en-US';
    let utterStart = null; // when the current utterance first produced any text (server-synced clock)
    rec.onresult = function (e) {
      let interim = '';
      const t = now();
      if (utterStart === null) utterStart = t;
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) {
          const text = r[0].transcript.trim();
          // start/end let the server match this against players' "I'm speaking" buttons.
          if (text) post('/api/dm/transcript', { text: text, source: 'web-speech', start: utterStart, end: t }, { 'x-dm-key': key }).catch(function () {});
          utterStart = null;
        } else {
          interim += r[0].transcript;
        }
      }
      live.textContent = interim ? '…' + interim : '';
    };
    rec.onerror = function (e) {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        setStatus('Microphone or speech service blocked (' + e.error + '). Allow the microphone and try again.', true);
        stop();
      } else if (e.error !== 'no-speech' && e.error !== 'aborted') {
        setStatus('Speech recognition error: ' + e.error, true);
      }
    };
    // Chrome ends the session after silence or a while; keep it going while we're recording.
    rec.onend = function () {
      live.textContent = '';
      if (running) setTimeout(function () { try { rec.start(); } catch (e) { /* already started */ } }, 300);
    };
    rec.start();
  }

  function stopWebSpeech() {
    if (rec) { rec.onend = null; try { rec.stop(); } catch (e) { /* not running */ } rec = null; }
  }

  // ---- Local Whisper (untested against real Whisper) -------------------------

  function extFor(type) { return type || 'audio/webm'; }

  async function startWhisper() {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    function segment() {
      if (!stream) return;
      const chunks = [];
      const startedAt = now();
      recorder = new MediaRecorder(stream);
      recorder.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
      recorder.onstop = function () {
        // Each segment is a complete, separately decodable file.
        const blob = new Blob(chunks, { type: recorder && recorder.mimeType });
        if (blob.size > 1500) {
          fetch('/api/dm/audio', {
            method: 'POST',
            headers: {
              'x-dm-key': key,
              'Content-Type': extFor(blob.type),
              'x-segment-start': String(startedAt),
              'x-segment-end': String(now()),
            },
            body: blob,
          }).then(function (r) { if (!r.ok) r.json().then(function (j) { setStatus(j.error || 'Upload failed', true); }); })
            .catch(function () { setStatus('Could not upload audio to the server.', true); });
        }
        if (running) segment();
      };
      recorder.start();
      segTimer = setTimeout(function () { if (recorder && recorder.state !== 'inactive') recorder.stop(); }, SEG_MS);
    }
    segment();
  }

  function stopWhisper() {
    clearTimeout(segTimer);
    if (recorder && recorder.state !== 'inactive') recorder.stop(); // uploads the final partial segment
    recorder = null;
    if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; }
  }

  // ---- Start / stop --------------------------------------------------------

  async function start() {
    setStatus('');
    const engine = select.value;
    if (!window.isSecureContext) {
      setStatus('The microphone needs a secure page. Open this console on the DM computer via http://localhost:<port>/dm?key=… (not the network address).', true);
      return;
    }
    try {
      if (engine === 'web-speech') {
        if (!SR) { setStatus('This browser has no speech recognition. Use Chrome (or Edge), or Local Whisper.', true); return; }
        running = true;
        startWebSpeech();
      } else {
        if (!window.MediaRecorder) { setStatus('This browser cannot record audio.', true); return; }
        running = true;
        await startWhisper();
      }
      await act('recording', { engine: engine });
      setStatus('Recording with ' + (engine === 'whisper' ? 'local Whisper' : 'browser speech recognition') + '. Keep this window visible (it can be unfocused, but not minimized or hidden behind other tabs).');
    } catch (e) {
      stop(true);
      setStatus(e.name === 'NotAllowedError' ? 'Microphone permission was denied.' : (e.message || 'Could not start recording.'), true);
    }
    render();
  }

  function stop(silent) {
    running = false;
    stopWebSpeech();
    stopWhisper();
    live.textContent = '';
    act('recording', { engine: null }).catch(function () {});
    if (!silent) setStatus('Stopped.');
    render();
  }

  // ---- Public --------------------------------------------------------------

  function init(dmKey) {
    key = dmKey;
    ['md', 'jsonl'].forEach(function (fmt) {
      exportRow.append(el('a', {
        class: 'btn',
        href: '/api/export?format=' + fmt + '&key=' + encodeURIComponent(key),
        download: '',
        text: fmt === 'md' ? 'Download log (.md)' : 'Download log (.jsonl)',
      }));
    });
    card.append(el('h2', { text: 'Session log export' }), exportRow);
    render();
    return card;
  }

  // Called with every state update from the server.
  function update(state) {
    autoBox.checked = Boolean(state.settings && state.settings.autoDeliver);
    const w = select.querySelector('option[value="whisper"]');
    w.disabled = !state.whisper.available;
    w.textContent = state.whisper.available ? 'Local Whisper' : 'Local Whisper (not configured)';
    if (!state.whisper.available && select.value === 'whisper' && !running) select.value = 'web-speech';
    if (!running && state.recording && !status.textContent) {
      setStatus('Another DM page is currently recording.');
    }
    if (!running && !state.recording && status.textContent === 'Another DM page is currently recording.') setStatus('');
    if (!window.isSecureContext && !running && !status.textContent) {
      setStatus('Microphone unavailable here: open this console via http://localhost:<port>/dm?key=… on the DM computer.', true);
    }
  }

  return { init, update };
})();
