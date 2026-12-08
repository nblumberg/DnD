'use strict';
// A Tragedy in the Making: a tiny, dependency-free Node server.
// Players open the root URL on their phones; the DM opens the /dm URL printed at startup.

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const DM_KEY = process.env.DM_KEY || crypto.randomBytes(3).toString('hex');
const TIMER_MS = (Number(process.env.LINE_TIMER_SECONDS) || 60) * 1000; // the "egg timer"
const PUBLIC_DIR = path.join(__dirname, 'public');
const ROLES = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'roles.json'), 'utf8'));
const LINES = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'lines.json'), 'utf8'));

// ---- State ---------------------------------------------------------------

let state;
function freshState() {
  return {
    phase: 'lobby', // lobby -> playing -> verdict
    players: new Map(),
    bag: [],
    successes: 0,
    failures: 0,
    deadline: null,
    log: [],
  };
}
state = freshState();

function log(msg) {
  state.log.push({ t: Date.now(), msg });
  if (state.log.length > 100) state.log.shift();
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function draw(p) {
  if (state.bag.length) {
    p.line = state.bag.pop();
    p.drawnAt = Date.now();
  } else {
    p.line = null;
    p.drawnAt = null;
  }
}

function resetTimer() { state.deadline = Date.now() + TIMER_MS; }

function checkEnd() {
  if (state.phase !== 'playing') return;
  const live = [...state.players.values()].filter((p) => !p.dead);
  const done = live.length === 0 || (state.bag.length === 0 && live.every((p) => !p.line));
  if (done) {
    state.phase = 'verdict';
    state.deadline = null;
    log('The play is over. Time for Endelyn’s verdict.');
  }
}

function newPlayer(name) {
  const p = {
    id: crypto.randomBytes(8).toString('hex'),
    name,
    role: null,
    line: null,
    drawnAt: null,
    dead: false,
    delivered: [], // { line, ms }
  };
  state.players.set(p.id, p);
  log(`${name} joined.`);
  return p;
}

// ---- Actions -------------------------------------------------------------

function rollRoles() {
  const used = new Set([...state.players.values()].map((p) => p.role).filter(Boolean));
  for (const p of state.players.values()) {
    if (p.role) continue;
    let pool = ROLES.filter((r) => !used.has(r));
    if (!pool.length) pool = ROLES; // more players than roles: allow repeats
    p.role = pool[crypto.randomInt(pool.length)];
    used.add(p.role);
    log(`${p.name} was cast as: ${p.role}.`);
  }
}

function startPlay() {
  if (state.phase !== 'lobby' || !state.players.size) return 'Need at least one player in the lobby.';
  rollRoles(); // anyone still without a role gets one
  state.bag = shuffle(LINES);
  state.successes = 0;
  state.failures = 0;
  for (const p of state.players.values()) {
    p.dead = false;
    p.delivered = [];
    draw(p);
  }
  state.phase = 'playing';
  resetTimer();
  log('The play begins!');
  return null;
}

function deliver(p) {
  if (state.phase !== 'playing' || p.dead || !p.line) return;
  const ms = Date.now() - p.drawnAt;
  p.delivered.push({ line: p.line, ms });
  log(`${p.name} delivered "${p.line}" (${(ms / 1000).toFixed(1)}s).`);
  draw(p);
  resetTimer(); // "flip the egg timer"
  checkEnd();
}

function die(p) {
  if (state.phase !== 'playing' || p.dead) return;
  p.dead = true;
  p.line = null;
  p.drawnAt = null;
  log(`${p.name} (${p.role || 'no role'}) met a tragic end.`);
  checkEnd();
}

setInterval(() => {
  if (state.phase === 'playing' && state.deadline && Date.now() > state.deadline) {
    state.failures += 1;
    log('Too long without a line: Stagefright rattles his scepter. (+1 failure)');
    resetTimer();
    broadcast();
  }
}, 500);

// ---- Views ---------------------------------------------------------------

function verdict() {
  if (state.phase !== 'verdict') return null;
  return state.successes > state.failures ? 'success' : 'failure'; // a tie is a failure
}

function playerView(id) {
  const me = state.players.get(id);
  return {
    serverNow: Date.now(),
    phase: state.phase,
    timerMs: TIMER_MS,
    deadline: state.deadline,
    linesLeft: state.bag.length,
    you: me && {
      id: me.id,
      name: me.name,
      role: me.role,
      line: me.line,
      drawnAt: me.drawnAt,
      dead: me.dead,
      delivered: me.delivered,
    },
    cast: [...state.players.values()].map((p) => ({ name: p.name, role: p.role, dead: p.dead })),
    verdict: verdict(),
  };
}

function dmView() {
  return {
    serverNow: Date.now(),
    phase: state.phase,
    timerMs: TIMER_MS,
    deadline: state.deadline,
    linesLeft: state.bag.length,
    totalLines: LINES.length,
    successes: state.successes,
    failures: state.failures,
    verdict: verdict(),
    roles: ROLES,
    players: [...state.players.values()],
    log: state.log.slice(-40).reverse(),
  };
}

// ---- Server-sent events --------------------------------------------------

const clients = new Set(); // { res, dm, id }

function send(c) {
  const data = c.dm ? dmView() : playerView(c.id);
  c.res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function broadcast() { for (const c of clients) send(c); }

// Heartbeat: re-send the full state every 10s. Unlike an SSE comment, a data event is visible to the
// page, so clients can detect a silently dead connection (common on phones) and reconnect.
setInterval(() => { for (const c of clients) send(c); }, 10000);

// ---- HTTP ----------------------------------------------------------------

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
};

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 10000) { reject(new Error('too large')); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(body ? JSON.parse(body) : {}); } catch (e) { reject(e); }
    });
  });
}

function keyOk(provided) {
  const a = Buffer.from(String(provided || ''));
  const b = Buffer.from(DM_KEY);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function serveStatic(req, res, pathname) {
  const file = pathname === '/' ? '/index.html' : pathname === '/dm' ? '/dm.html' : pathname;
  const full = path.normalize(path.join(PUBLIC_DIR, file));
  if (!full.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(full, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
    res.end(buf);
  });
}

async function handleApi(req, res, url) {
  const route = url.pathname;

  if (req.method === 'GET' && route === '/api/events') {
    const dm = url.searchParams.has('key');
    if (dm && !keyOk(url.searchParams.get('key'))) return json(res, 403, { error: 'bad key' });
    const id = url.searchParams.get('id');
    if (!dm && !state.players.has(id)) return json(res, 404, { error: 'unknown player' });
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    const client = { res, dm, id };
    clients.add(client);
    req.on('close', () => clients.delete(client));
    return send(client);
  }

  if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' });
  const body = await readBody(req);

  if (route === '/api/join') {
    const name = String(body.name || '').trim().slice(0, 30);
    if (!name) return json(res, 400, { error: 'Name required.' });
    const existing = body.id && state.players.get(body.id);
    const p = existing || newPlayer(name);
    broadcast();
    return json(res, 200, { id: p.id });
  }

  if (route === '/api/deliver' || route === '/api/dead') {
    const p = state.players.get(body.id);
    if (!p) return json(res, 404, { error: 'unknown player' });
    (route === '/api/deliver' ? deliver : die)(p);
    broadcast();
    return json(res, 200, {});
  }

  if (route === '/api/role') {
    // A player may rewrite their own role, but only once one has been assigned.
    const p = state.players.get(body.id);
    if (!p) return json(res, 404, { error: 'unknown player' });
    if (!p.role) return json(res, 400, { error: 'You have not been assigned a role yet.' });
    const role = String(body.role || '').trim().slice(0, 60);
    if (!role) return json(res, 400, { error: 'Role cannot be empty.' });
    if (role !== p.role) {
      log(`${p.name} changed their role from "${p.role}" to "${role}".`);
      p.role = role;
    }
    broadcast();
    return json(res, 200, {});
  }

  if (route.startsWith('/api/dm/')) {
    if (!keyOk(req.headers['x-dm-key'])) return json(res, 403, { error: 'bad key' });
    const action = route.slice('/api/dm/'.length);
    const p = state.players.get(body.id);
    let error = null;
    switch (action) {
      case 'roll-roles': rollRoles(); break;
      case 'set-role':
        if (p) { p.role = String(body.role || '').trim().slice(0, 60) || null; log(`${p.name} is now: ${p.role || 'unassigned'}.`); }
        break;
      case 'start': error = startPlay(); break;
      case 'tally':
        if (body.kind === 'success') { state.successes += 1; log('+1 success'); }
        else if (body.kind === 'failure') { state.failures += 1; log('+1 failure'); }
        else if (body.kind === 'undo-success') state.successes = Math.max(0, state.successes - 1);
        else if (body.kind === 'undo-failure') state.failures = Math.max(0, state.failures - 1);
        break;
      case 'deliver': if (p) deliver(p); break;
      case 'dead': if (p) die(p); break;
      case 'end': if (state.phase === 'playing') { state.phase = 'verdict'; state.deadline = null; log('The DM ended the play.'); } break;
      case 'remove': if (p) { state.players.delete(p.id); log(`${p.name} was removed.`); } break;
      case 'rematch': { // back to the lobby, keep the players but clear roles and progress
        for (const q of state.players.values()) Object.assign(q, { role: null, line: null, drawnAt: null, dead: false, delivered: [] });
        Object.assign(state, { phase: 'lobby', bag: [], successes: 0, failures: 0, deadline: null });
        log('New performance: back to the lobby.');
        break;
      }
      case 'new-session': state = freshState(); break;
      default: return json(res, 404, { error: 'unknown action' });
    }
    broadcast();
    return error ? json(res, 400, { error }) : json(res, 200, {});
  }

  return json(res, 404, { error: 'not found' });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    handleApi(req, res, url).catch(() => json(res, 400, { error: 'bad request' }));
  } else {
    serveStatic(req, res, url.pathname);
  }
});

server.listen(PORT, '0.0.0.0', () => {
  // One entry per network interface, labeled (e.g. en0 is usually Wi-Fi on a Mac).
  const nets = Object.entries(os.networkInterfaces()).flatMap(([name, list]) =>
    (list || []).filter((i) => i.family === 'IPv4' && !i.internal).map((i) => ({ name, address: i.address }))
  );
  if (!nets.length) nets.push({ name: 'loopback', address: 'localhost' });
  // Friendly names for common macOS interfaces; anything else shows its raw name.
  const friendly = (name) => {
    if (/^en\d+$/.test(name)) return 'Wi-Fi (or Ethernet)';
    if (/^utun\d+$/.test(name)) return 'VPN or tunnel adapter';
    return name;
  };
  const pad = Math.max(...nets.map((n) => friendly(n.name).length));
  const label = (n) => friendly(n.name).padEnd(pad);
  console.log('\nA Tragedy in the Making\n');
  console.log('Players (share the URL on the network your phones use):');
  nets.forEach((n) => console.log(`  ${label(n)}  http://${n.address}:${PORT}/`));
  console.log('\nDM console (keep this to yourself):');
  nets.forEach((n) => console.log(`  ${label(n)}  http://${n.address}:${PORT}/dm?key=${DM_KEY}`));
  console.log();
  console.log(`Line timer: ${TIMER_MS / 1000}s | Lines in bag: ${LINES.length}\n`);
});
