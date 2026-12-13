(function () {
  'use strict';

  // Each head, its one-word utterance, and speech settings so the voices differ.
  // `image` is a square crop of just the head.
  const HEADS = [
    { id: 'bugbear',   name: 'Bugbear',   word: 'Yah', pitch: 0.4, rate: 0.8, image: 'images/bugbear.webp' },
    { id: 'harpy',     name: 'Harpy',     word: 'Bah', pitch: 1.9, rate: 1.1, image: 'images/harpy.webp' },
    { id: 'hobgoblin', name: 'Hobgoblin', word: 'Gah', pitch: 0.9, rate: 1.0, image: 'images/hobgoblin.webp' },
    { id: 'ogre',      name: 'Ogre',      word: 'Bah', pitch: 0.2, rate: 0.7, image: 'images/ogre.webp' },
  ];

  // Valid openings, in order. (Baba Yaga = Bah Bah Yah Gah)
  const SEQUENCES = [
    ['harpy', 'ogre', 'bugbear', 'hobgoblin'],
    ['ogre', 'harpy', 'bugbear', 'hobgoblin'],
  ];

  const wall = document.getElementById('wall');
  const messageEl = document.getElementById('message');
  const resetBtn = document.getElementById('reset');
  const overlay = document.getElementById('teleport');
  const overlayClose = document.getElementById('teleport-close');
  const proofCodeEl = document.getElementById('proof-code');

  // ---- Proof codes -------------------------------------------------------
  // A code is a random 4-character nonce plus a 4-character check derived from
  // the nonce and SALT, e.g. K7QM-3FX9. Anyone running this page with
  // ?verify=true can confirm a code is genuine. The salt is readable in this
  // file, so this deters guessing and copying, not a determined cheater.
  const SALT = 'hall-of-hatches/baba-yaga/7f3a91';
  const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // no 0/O/1/I/L

  // cyrb53: small, fast, deterministic string hash.
  function hash53(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 4294967296 * (2097151 & h2) + (h1 >>> 0);
  }

  function checkFor(nonce) {
    let n = hash53(nonce + SALT), out = '';
    for (let i = 0; i < 4; i++) { out += ALPHABET[n % ALPHABET.length]; n = Math.floor(n / ALPHABET.length); }
    return out;
  }

  function randomNonce() {
    const bytes = new Uint8Array(4);
    (window.crypto || window.msCrypto).getRandomValues(bytes);
    return Array.prototype.map.call(bytes, function (b) { return ALPHABET[b % ALPHABET.length]; }).join('');
  }

  function makeCode() {
    const nonce = randomNonce();
    return nonce + '-' + checkFor(nonce);
  }

  function isValidCode(raw) {
    const c = String(raw).toUpperCase().replace(/[^A-Z0-9]/g, '');
    return c.length === 8 && checkFor(c.slice(0, 4)) === c.slice(4);
  }

  // ---- Verify mode (?verify=true) -----------------------------------------
  if (new URLSearchParams(window.location.search).get('verify') === 'true') {
    document.body.classList.add('verify-mode');
    document.getElementById('verify').hidden = false;
    const input = document.getElementById('verify-input');
    const result = document.getElementById('verify-result');
    document.getElementById('verify-form').addEventListener('submit', function (e) {
      e.preventDefault();
      const ok = isValidCode(input.value);
      result.textContent = ok ? 'Valid code. This player reached the Baba Yaga ending.' : 'Not a valid code.';
      result.className = 'verify-result ' + (ok ? 'ok' : 'bad');
    });
    input.focus();
    return;
  }

  // The panels along the wall, in a fixed order.
  const PANEL_ORDER = ['bugbear', 'harpy', 'hobgoblin', 'ogre'];

  const panels = {};   // id -> { el, hatch, bark, open }
  let openLog = [];    // ids in the order they were opened since all were last closed
  let solved = false;

  function headImage(head) {
    return '<img class="head-img" src="' + head.image + '" alt="' + head.name + ' head" draggable="false">';
  }

  function build() {
    PANEL_ORDER.forEach(function (id) {
      const head = HEADS.find(function (h) { return h.id === id; });
      const panel = document.createElement('div');
      panel.className = 'panel';
      panel.innerHTML =
        '<div class="frame">' +
          '<div class="cavity">' +
            '<div class="head">' + headImage(head) + '</div>' +
            '<div class="bark" aria-hidden="true"></div>' +
          '</div>' +
          '<button type="button" class="hatch" aria-expanded="false" ' +
            'aria-label="Hatch ' + (PANEL_ORDER.indexOf(id) + 1) + ', closed">' +
            '<span class="handle"></span>' +
          '</button>' +
        '</div>';
      wall.appendChild(panel);

      const state = {
        head: head,
        el: panel,
        hatch: panel.querySelector('.hatch'),
        bark: panel.querySelector('.bark'),
        open: false,
        barkTimer: null,
      };
      panels[id] = state;
      // The open hatch swings out of view, so the whole frame is the click
      // target (the hatch button's clicks bubble up to it).
      panel.querySelector('.frame').addEventListener('click', function () { toggle(id); });
    });
  }

  // ---- Audio -------------------------------------------------------------

  let audioCtx = null;

  function beepFallback(head) {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.value = 400 * head.pitch + 80;
      gain.gain.setValueAtTime(0.2, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.35);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.35);
    } catch (e) { /* no audio available */ }
  }

  // iPhones and iPads silence web audio and speech while the ringer switch is on silent, unless the page
  // asks for the "playback" audio session (Safari 17+). That has to happen in a user gesture and is
  // untested for speech, so the page also tells iOS visitors to turn the ringer on.
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIOS) document.getElementById('ios-note').hidden = false;
  document.addEventListener('pointerdown', function () {
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* unsupported */ }
  }, { once: true });

  function speak(head) {
    if ('speechSynthesis' in window && window.SpeechSynthesisUtterance) {
      const u = new SpeechSynthesisUtterance(head.word + '!');
      u.pitch = head.pitch;
      u.rate = head.rate;
      u.volume = 1;
      window.speechSynthesis.speak(u);
    } else {
      beepFallback(head);
    }
  }

  // ---- Behaviour ---------------------------------------------------------

  function showBark(state) {
    state.bark.textContent = state.head.word + '!';
    state.bark.classList.add('show');
    clearTimeout(state.barkTimer);
    state.barkTimer = setTimeout(function () {
      state.bark.classList.remove('show');
    }, 1200);
  }

  function setOpen(state, open) {
    state.open = open;
    state.el.classList.toggle('open', open);
    const idx = PANEL_ORDER.indexOf(state.head.id) + 1;
    state.hatch.setAttribute('aria-expanded', String(open));
    state.hatch.setAttribute('aria-label', 'Hatch ' + idx + (open ? ', open (click to close)' : ', closed'));
  }

  function toggle(id) {
    const state = panels[id];
    if (state.open) {
      setOpen(state, false);
      state.bark.classList.remove('show');
      if (Object.keys(panels).every(function (k) { return !panels[k].open; })) {
        resetSequence();
      }
      return;
    }

    setOpen(state, true);
    // Wait for the hatch to swing open, then the head speaks (once per opening).
    setTimeout(function () {
      if (!state.open) return;
      showBark(state);
      speak(state.head);
    }, 350);

    openLog.push(id);
    checkSequence();
  }

  function checkSequence() {
    if (solved || openLog.length < 4) return;
    const matched = SEQUENCES.some(function (seq) {
      return seq.every(function (id, i) { return openLog[i] === id; });
    });
    if (matched) {
      solved = true;
      messageEl.textContent = 'Baba Yaga! The heads have spoken the proper syllables.';
      messageEl.classList.add('success');
      // Let the last head finish barking before the teleport.
      proofCodeEl.textContent = makeCode();
      setTimeout(function () { overlay.hidden = false; }, 1500);
    }
  }

  function resetSequence() {
    openLog = [];
    solved = false;
    messageEl.textContent = 'All hatches closed. The sequence has been reset.';
    messageEl.classList.remove('success');
    window.speechSynthesis && window.speechSynthesis.cancel();
  }

  resetBtn.addEventListener('click', function () {
    Object.keys(panels).forEach(function (k) {
      setOpen(panels[k], false);
      panels[k].bark.classList.remove('show');
    });
    resetSequence();
  });

  overlayClose.addEventListener('click', function () {
    overlay.hidden = true;
    resetBtn.click();
  });

  build();
})();
