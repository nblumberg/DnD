(function () {
  'use strict';

  // The sky is a fixed 1700 x 2200 space (the size of the artwork); positions below are in those units.
  const W = 1700;
  const H = 2200;

  // Eight constellations. `x`,`y` is the centre of each one in the artwork.
  const CONSTELLATIONS = [
    { id: 'crown',   name: 'Crown',   x: 860,  y: 1637 },
    { id: 'chalice', name: 'Chalice', x: 1231, y: 349 },
    { id: 'harp',    name: 'Harp',    x: 629,  y: 644 },
    { id: 'hand',    name: 'Hand',    x: 399,  y: 239 },
    { id: 'heart',   name: 'Heart',   x: 1056, y: 1195 },
    { id: 'hunter',  name: 'Hunter',  x: 1367, y: 1041 },
    { id: 'serpent', name: 'Serpent', x: 1234, y: 1687 },
    { id: 'bear',    name: 'Bear',    x: 383,  y: 1190 },
  ];

  // The riddle: Crown, Heart, Chalice, Hunter, Harp, Bear, Heart.
  const SEQUENCE = ['crown', 'heart', 'chalice', 'hunter', 'harp', 'bear', 'heart'];

  const SCOPE_R = 310;   // telescope view radius
  const AIM_R = 190;     // the telescope is "aimed at" a constellation when its centre is this close
  const DWELL_MS = 600;  // ...and stays there this long (so sweeping past one doesn't count)
  const STEP = 30;       // arrow-key movement

  const VARIANTS = {
    stars: 'images/starfield-stars.svg',
    lines: 'images/starfield-lines.svg',
    art: 'images/starfield-art.svg',
  };

  const stage = document.getElementById('stage');
  const sky = document.getElementById('sky');
  const clouds = document.getElementById('clouds');
  const ring = document.getElementById('ring');
  const pipsEl = document.getElementById('pips');
  const messageEl = document.getElementById('message');
  const resetBtn = document.getElementById('reset');
  const throne = document.getElementById('throne');
  const runesEl = document.getElementById('runes');
  const segmentsEl = document.getElementById('segments');
  const nodesEl = document.getElementById('nodes');
  const portalEl = document.getElementById('portal');

  const start = CONSTELLATIONS.find(function (c) { return c.id === SEQUENCE[0]; });

  let pos = { x: start.x, y: start.y };
  let progress = 1;          // the telescope starts on the Crown, whose rune glows
  let lastLocked = start.id; // the last constellation that was aimed at
  let pending = start.id;    // the constellation under the centre right now
  let dwellTimer = null;
  let solved = false;
  const proofEl = document.getElementById('proof');
  const proofCodeEl = document.getElementById('proof-code');
  let drag = null;           // { dx, dy } while dragging

  function setMessage(text) { messageEl.textContent = text; }

  function buildPips() {
    SEQUENCE.forEach(function () {
      const p = document.createElement('span');
      p.className = 'pip';
      pipsEl.appendChild(p);
    });
  }

  function renderPips() {
    Array.prototype.forEach.call(pipsEl.children, function (p, i) {
      p.classList.toggle('lit', i < progress);
    });
    if (typeof renderThrone === 'function') renderThrone();
  }

  function render() {
    const scale = stage.clientWidth / W;
    clouds.style.setProperty('--sx', (pos.x / W * 100) + '%');
    clouds.style.setProperty('--sy', (pos.y / H * 100) + '%');
    clouds.style.setProperty('--sr', (SCOPE_R * scale) + 'px');
    ring.style.width = (SCOPE_R * 2 / W * 100) + '%';
    ring.style.left = ((pos.x - SCOPE_R) / W * 100) + '%';
    ring.style.top = ((pos.y - SCOPE_R) / H * 100) + '%';
  }

  function nearest() {
    let best = null;
    let bestD = AIM_R;
    CONSTELLATIONS.forEach(function (c) {
      const d = Math.hypot(c.x - pos.x, c.y - pos.y);
      if (d <= bestD) { best = c.id; bestD = d; }
    });
    return best;
  }

  // Called whenever the telescope moves.
  function aim() {
    const id = nearest();
    if (id === pending) return;
    pending = id;
    clearTimeout(dwellTimer);
    if (id && !solved) dwellTimer = setTimeout(function () { lock(id); }, DWELL_MS);
  }

  // The telescope has rested on a constellation long enough to count as aimed at it.
  function lock(id) {
    if (solved || id === lastLocked) return;
    lastLocked = id;
    if (id === SEQUENCE[progress]) {
      progress += 1;
      renderPips();
      if (progress === SEQUENCE.length) { solve(); } else { setMessage('A rune on the throne glows.'); }
    } else {
      const hadGlow = progress > 0;
      progress = id === SEQUENCE[0] ? 1 : 0;
      renderPips();
      setMessage(hadGlow ? 'The glow on the throne fades. The sequence begins again.' : '');
    }
  }

  // ---- The throne display: carvings light up and glowing lines join them as the runes check off ----

  // The bright star of each constellation that the lines run between (from the "puzzle complete" artwork).
  const NODES = {"crown": [856, 1633], "heart": [1128, 1113], "chalice": [1144, 413], "hunter": [1527, 1076], "harp": [732, 554], "bear": [342, 1267]};
  // Where each carving's glowing copy (images/rune-<id>.webp) sits on the artwork: x, y, width, height.
  const RUNE_BOXES = {"hand": [97, 0, 568, 441], "chalice": [965, 56, 634, 619], "harp": [492, 448, 325, 405], "hunter": [1230, 798, 370, 438], "bear": [130, 999, 549, 401], "heart": [890, 1003, 334, 349], "crown": [642, 1425, 395, 386], "serpent": [1130, 1403, 569, 486]};
  const SVGNS = 'http://www.w3.org/2000/svg';

  function svgEl(name, attrs) {
    const e = document.createElementNS(SVGNS, name);
    Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    return e;
  }

  function buildThrone() {
    Object.keys(RUNE_BOXES).forEach(function (id) {
      const b = RUNE_BOXES[id];
      const img = document.createElement('img');
      img.className = 'rune';
      img.dataset.id = id;
      img.alt = '';
      img.draggable = false;
      img.src = 'images/rune-' + id + '.webp';
      img.style.left = (b[0] / W * 100) + '%';
      img.style.top = (b[1] / H * 100) + '%';
      img.style.width = (b[2] / W * 100) + '%';
      img.style.height = (b[3] / H * 100) + '%';
      runesEl.appendChild(img);
    });
    // One line per step of the riddle: from the previous constellation's star to this one's.
    for (let i = 1; i < SEQUENCE.length; i++) {
      const a = NODES[SEQUENCE[i - 1]];
      const b = NODES[SEQUENCE[i]];
      const seg = svgEl('path', { class: 'seg', d: 'M' + a[0] + ' ' + a[1] + ' L' + b[0] + ' ' + b[1], pathLength: '1' });
      seg.dataset.step = i;
      segmentsEl.appendChild(seg);
    }
    Object.keys(NODES).forEach(function (id) {
      const p = NODES[id];
      const g = svgEl('g', { class: 'node', transform: 'translate(' + p[0] + ' ' + p[1] + ')' });
      g.dataset.id = id;
      g.appendChild(svgEl('ellipse', { rx: 190, ry: 14, class: 'streak' }));
      g.appendChild(svgEl('circle', { r: 85, fill: 'url(#flare)' }));
      g.appendChild(svgEl('circle', { r: 15, fill: '#fff' }));
      nodesEl.appendChild(g);
    });
  }

  // Which carvings, stars and lines are lit for the current progress.
  function renderThrone() {
    const litIds = SEQUENCE.slice(0, progress);
    Array.prototype.forEach.call(runesEl.children, function (img) {
      img.classList.toggle('lit', litIds.indexOf(img.dataset.id) !== -1);
    });
    Array.prototype.forEach.call(nodesEl.children, function (g) {
      g.classList.toggle('lit', litIds.indexOf(g.dataset.id) !== -1);
    });
    Array.prototype.forEach.call(segmentsEl.children, function (seg) {
      seg.classList.toggle('lit', progress > Number(seg.dataset.step));
    });
    throne.classList.toggle('complete', solved);
    portalEl.hidden = !solved;
    proofEl.hidden = !solved;
  }

  // ---- Proof codes -------------------------------------------------------
  // A code is a random 4-character nonce plus a 4-character check derived from the nonce and SALT,
  // e.g. K7QM-3FX9. Opening this page with ?verify=true lets the DM confirm a code is genuine.
  // The salt is readable in this file: this deters guessing and copying, not a determined cheater.
  const SALT = 'astronomers-throne/dream-star-sanctum/c41e8d';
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

  function makeCode() {
    const bytes = new Uint8Array(4);
    window.crypto.getRandomValues(bytes);
    const nonce = Array.prototype.map.call(bytes, function (b) { return ALPHABET[b % ALPHABET.length]; }).join('');
    return nonce + '-' + checkFor(nonce);
  }

  function isValidCode(raw) {
    const c = String(raw).toUpperCase().replace(/[^A-Z0-9]/g, '');
    return c.length === 8 && checkFor(c.slice(0, 4)) === c.slice(4);
  }

  function solve() {
    solved = true;
    proofCodeEl.textContent = makeCode();
    setMessage('The runes blaze with light. A portal to the Dream Star Sanctum opens!');
    renderThrone();
  }

  function reset() {
    clearTimeout(dwellTimer);
    solved = false;
    progress = 1;
    lastLocked = start.id;
    pending = start.id;
    pos = { x: start.x, y: start.y };
    renderPips();
    renderThrone();
    setMessage('Drag the telescope across the sky.');
    render();
  }

  function clamp(v, max) { return Math.max(0, Math.min(max, v)); }

  function moveTo(x, y) {
    pos = { x: clamp(x, W), y: clamp(y, H) };
    render();
    aim();
  }

  function toSky(e) {
    const r = stage.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width * W, y: (e.clientY - r.top) / r.height * H };
  }

  stage.addEventListener('pointerdown', function (e) {
    const p = toSky(e);
    // Grab the scope where you touch it; touching elsewhere pulls it to that spot.
    const inside = Math.hypot(p.x - pos.x, p.y - pos.y) <= SCOPE_R;
    drag = inside ? { dx: pos.x - p.x, dy: pos.y - p.y } : { dx: 0, dy: 0 };
    try { stage.setPointerCapture(e.pointerId); } catch (err) { /* not capturable */ }
    moveTo(p.x + drag.dx, p.y + drag.dy);
    e.preventDefault();
  });
  stage.addEventListener('pointermove', function (e) {
    if (!drag) return;
    const p = toSky(e);
    moveTo(p.x + drag.dx, p.y + drag.dy);
  });
  function endDrag() { drag = null; }
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);

  stage.addEventListener('keydown', function (e) {
    const moves = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] };
    const m = moves[e.key];
    if (!m) return;
    e.preventDefault();
    moveTo(pos.x + m[0], pos.y + m[1]);
  });

  resetBtn.addEventListener('click', reset);
  // The stage changes width when the window is resized.
  if (window.ResizeObserver) new ResizeObserver(render).observe(stage); else window.addEventListener('resize', render);

  // How well the stargazers know the sky is chosen by the link the DM hands out: ?sky=<code>.
  // The codes themselves aren't in this file, only their SHA-256 hashes, so reading the source doesn't
  // reveal them. (This is a client-side page: it keeps casual peeking out, not a determined cheater.)
  // "Just stars" has no code: no code, or any unrecognised one, gets the plainest sky.
  const LEVEL_HASHES = {
    lines: '1315bdac786d3364672dcccca7aa971acd892ad9adbae62436788dd7c78b9c00',
    art: '2469f3706fd0659ded7c7d3e8a4ce1273211f603d540364456f4164d82209280',
  };

  // Compact SHA-256 (hex) of a string.
  function sha256(text) {
    const K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    const bytes = Array.from(new TextEncoder().encode(text));
    const bitLen = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    for (let i = 7; i >= 0; i--) bytes.push(i >= 4 ? 0 : (bitLen >>> (i * 8)) & 0xff);
    const hh = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const rotr = function (x, n) { return (x >>> n) | (x << (32 - n)); };
    for (let off = 0; off < bytes.length; off += 64) {
      const w = new Array(64);
      for (let i = 0; i < 16; i++) {
        w[i] = (bytes[off + i * 4] << 24) | (bytes[off + i * 4 + 1] << 16) | (bytes[off + i * 4 + 2] << 8) | bytes[off + i * 4 + 3];
      }
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      let [a, b, c, d, e, f, g, h] = hh;
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
        const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      [a, b, c, d, e, f, g, h].forEach(function (v, i) { hh[i] = (hh[i] + v) | 0; });
    }
    return hh.map(function (v) { return ('00000000' + (v >>> 0).toString(16)).slice(-8); }).join('');
  }

  function levelFromUrl() {
    const code = new URLSearchParams(location.search).get('sky');
    if (!code) return 'stars';
    const hash = sha256(code);
    const level = Object.keys(LEVEL_HASHES).find(function (k) { return LEVEL_HASHES[k] === hash; });
    return level || 'stars';
  }

  // ?verify=true turns the page into the DM's code-checking screen.
  if (new URLSearchParams(location.search).get('verify') === 'true') {
    document.body.classList.add('verify-mode');
    document.getElementById('verify').hidden = false;
    const input = document.getElementById('verify-input');
    const result = document.getElementById('verify-result');
    document.getElementById('verify-form').addEventListener('submit', function (e) {
      e.preventDefault();
      const ok = isValidCode(input.value);
      result.textContent = ok ? 'Valid code. This player opened the portal.' : 'Not a valid code.';
      result.className = 'verify-result ' + (ok ? 'ok' : 'bad');
    });
    input.focus();
    return;
  }

  const variant = levelFromUrl();
  stage.dataset.variant = variant;
  sky.src = VARIANTS[variant];

  buildPips();
  buildThrone();
  renderPips();
  render();
})();
