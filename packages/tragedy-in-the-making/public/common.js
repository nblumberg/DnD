'use strict';

// Shared helpers for the player and DM pages.
const Common = (function () {
  let offset = 0; // server clock minus local clock

  // Server-sent events with automatic reconnect. `onGone` fires if the server rejects us (404/403).
  function connect(url, onState, onGone) {
    let es = null;
    let lastMsg = 0;
    let retry = null;
    let gone = false;

    function open() {
      if (gone) return;
      clearTimeout(retry);
      if (es) es.close();
      es = new EventSource(url);
      lastMsg = Date.now();
      es.onmessage = function (e) {
        lastMsg = Date.now();
        const s = JSON.parse(e.data);
        offset = s.serverNow - Date.now();
        onState(s);
      };
      es.onerror = function () {
        es.close();
        // Probe once: a 4xx means we should stop retrying.
        fetch(url, { headers: { Accept: 'application/json' } })
          .then(function (r) {
            if (r.status === 403 || r.status === 404) { gone = true; if (onGone) onGone(r.status); } else { retry = setTimeout(open, 1500); }
            if (r.body && r.body.cancel) r.body.cancel();
          })
          .catch(function () { retry = setTimeout(open, 1500); });
      };
    }

    // Phones often freeze or silently drop the stream (screen sleep, app switch, Wi-Fi blip) without an
    // error event. The server heartbeats every 10s, so silence means the stream is dead: reconnect.
    setInterval(function () { if (!gone && Date.now() - lastMsg > 25000) open(); }, 5000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) open(); });
    window.addEventListener('online', open);
    window.addEventListener('pageshow', function (e) { if (e.persisted) open(); });

    open();
  }

  function now() { return Date.now() + offset; }

  function mmss(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
  }

  function secs(ms) { return (ms / 1000).toFixed(1) + 's'; }

  async function post(url, body, headers) {
    const r = await fetch(url, {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {}),
      body: JSON.stringify(body || {}),
    });
    const data = await r.json().catch(function () { return {}; });
    if (!r.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  function el(tag, props, children) {
    const e = document.createElement(tag);
    Object.entries(props || {}).forEach(function ([k, v]) {
      if (k === 'text') e.textContent = v;
      else if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    });
    (children || []).forEach(function (c) { e.append(c); });
    return e;
  }

  return { connect, now, mmss, secs, post, el };
})();
