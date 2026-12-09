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

const { SessionLog } = require('./lib/session-log');
const whisperLib = require('./lib/whisper');
const match = require('./lib/match');
const LOG_DIR = process.env.LOG_DIR || path.join(__dirname, 'logs');
const sessionLog = new SessionLog(LOG_DIR); // every event and transcribed utterance, also appended to a file
sessionLog.start();
const settings = { autoDeliver: false }; // a matched handout line also marks it delivered (DM toggle)
const SPEAK_MAX_MS = 20000; // a "speaking" hint switches itself off after this long (forgotten taps, dead phones)
const SPEAK_PAD_MS = 1000; // players tap a little late and a little early; widen each span by this much
const SPEAK_MIN_OVERLAP_MS = 300;
const RECENT_DELIVERY_MS = 30000; // speech can arrive a few seconds after the player taps "I said my line"
const whisper = whisperLib.create(process.env); // local speech-to-text (optional; untested here)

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
    expiredCount: 0, // times the egg timer has run out (the DM console plays a sound on each)
    pausedAt: null, // set while the DM has paused all timers
    recording: null, // { engine: 'web-speech' | 'whisper' } while the DM is capturing audio
    spans: new Map(), // player id -> [{ start, end | null }] while they said they were speaking
  };
}
state = freshState();

function log(msg) { sessionLog.event(msg); }

// Who was probably speaking? Match the text against each player's held line and any line they delivered
// in the last few seconds. Returns { player, line, score, held } or null (unknown or too close to call).
function attribute(text) {
  if (state.phase !== 'playing') return null;
  const now = Date.now();
  const cands = [];
  for (const p of state.players.values()) {
    if (p.line) cands.push({ key: p.id, player: p, line: p.line, held: true });
    p.delivered
      .filter((d) => now - d.at < RECENT_DELIVERY_MS)
      .forEach((d) => cands.push({ key: p.id, player: p, line: d.line, held: false }));
  }
  const m = match.best(text, cands);
  return m && { player: m.candidate.player, line: m.candidate.line, score: m.score, held: m.candidate.held };
}

// "I'm speaking" button: players tell us when they start and stop talking.
function setSpeaking(p, on) {
  const now = Date.now();
  if (on && !p.speakingSince) {
    p.speakingSince = now;
    const spans = state.spans.get(p.id) || [];
    spans.push({ start: now, end: null });
    if (spans.length > 100) spans.shift();
    state.spans.set(p.id, spans);
    sessionLog.add({ kind: 'speaking', player: p.name, on: true });
  } else if (!on && p.speakingSince) {
    const spans = state.spans.get(p.id) || [];
    const open = spans[spans.length - 1];
    if (open && open.end === null) open.end = now;
    p.speakingSince = null;
    sessionLog.add({ kind: 'speaking', player: p.name, on: false });
  }
}

function stopAllSpeaking() { for (const p of state.players.values()) setSpeaking(p, false); }

// Which single player's speaking span best covers [start, end]? Null if none, or if it's too close to call.
function byHint(start, end) {
  const now = Date.now();
  const scored = [];
  for (const p of state.players.values()) {
    let ms = 0;
    for (const sp of state.spans.get(p.id) || []) {
      const a = Math.max(start, sp.start - SPEAK_PAD_MS);
      const b = Math.min(end, (sp.end === null ? now : sp.end) + SPEAK_PAD_MS);
      if (b > a) ms += b - a;
    }
    if (ms >= SPEAK_MIN_OVERLAP_MS) scored.push({ player: p, ms });
  }
  scored.sort((x, y) => y.ms - x.ms);
  if (!scored.length) return null;
  if (scored[1] && scored[0].ms < scored[1].ms * 1.5) return null;
  return scored[0];
}

// Record something somebody said (from a transcription engine). Returns true if it was kept.
// timing: optional { start, end } (server clock, ms) for when it was spoken; defaults to "just now".
function speak(speaker, text, source, timing) {
  const t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 1000);
  if (!t) return false;
  const m = speaker === 'Room' ? attribute(t) : null;
  const hint = speaker === 'Room' && !m
    ? (() => {
        const end = (timing && timing.end) || Date.now();
        const start = Math.max((timing && timing.start) || end - 6000, end - 30000);
        return byHint(start, end);
      })()
    : null;
  if (hint) {
    sessionLog.speech(hint.player.name, t, source, { attribution: 'speaking-hint' });
  } else if (m) {
    sessionLog.speech(m.player.name, t, source, {
      attribution: 'line-match',
      score: Math.round(m.score * 100) / 100,
      matchedLine: m.line,
    });
    // Optional: a confident match on the line they're holding counts as delivering it.
    if (settings.autoDeliver && m.held && m.score >= 0.85) deliver(m.player);
  } else {
    sessionLog.speech(speaker, t, source);
  }
  return true;
}

// Hint for Whisper so fantasy names and the cast come out right.
function whisperPrompt() {
  const names = [...state.players.values()].map((p) => p.name);
  const roles = [...new Set([...state.players.values()].map((p) => p.role).filter(Boolean))];
  return `Fantasy stage play. Characters: ${roles.join(', ')}. Names: Endelyn Moongrave, Stagefright, ${names.join(', ')}.`.slice(0, 400);
}

function exportMeta() {
  return {
    phase: state.phase,
    successes: state.successes,
    failures: state.failures,
    verdict: verdict(),
    players: [...state.players.values()].map((p) => ({ name: p.name, role: p.role, delivered: p.delivered.length, dead: p.dead })),
  };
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

// Pause freezes every clock (egg timer, line stopwatches, speaking hints); resuming shifts their
// start times forward by the pause length so no time is lost or gained.
function setPaused(on) {
  if (state.phase !== 'playing') return;
  if (on && !state.pausedAt) {
    state.pausedAt = Date.now();
    log('The DM paused all timers.');
  } else if (!on && state.pausedAt) {
    const shift = Date.now() - state.pausedAt;
    state.pausedAt = null;
    if (state.deadline) state.deadline += shift;
    for (const p of state.players.values()) {
      if (p.drawnAt) p.drawnAt += shift;
      if (p.speakingSince) p.speakingSince += shift;
    }
    log(`The DM resumed the timers (paused ${(shift / 1000).toFixed(0)}s).`);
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
    state.pausedAt = null;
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
    delivered: [], // { line, ms, at }
    speakingSince: null, // set while the player's "I'm speaking" button is on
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
  if (state.phase !== 'playing' || state.pausedAt || p.dead || !p.line) return;
  const ms = Date.now() - p.drawnAt;
  p.delivered.push({ line: p.line, ms, at: Date.now() });
  log(`${p.name} delivered "${p.line}" (${(ms / 1000).toFixed(1)}s).`);
  draw(p);
  resetTimer(); // "flip the egg timer"
  checkEnd();
}

function die(p) {
  if (state.phase !== 'playing' || state.pausedAt || p.dead) return;
  p.dead = true;
  p.line = null;
  p.drawnAt = null;
  log(`${p.name} (${p.role || 'no role'}) met a tragic end.`);
  checkEnd();
}

setInterval(() => {
  let expired = false;
  for (const p of state.players.values()) {
    if (!state.pausedAt && p.speakingSince && Date.now() - p.speakingSince > SPEAK_MAX_MS) { setSpeaking(p, false); expired = true; }
  }
  if (expired) broadcast();
  if (state.phase === 'playing' && !state.pausedAt && state.deadline && Date.now() > state.deadline) {
    state.failures += 1;
    state.expiredCount += 1;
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

// Changes whenever a page, script or stylesheet is edited, so open player pages can reload themselves
// instead of running stale code (images and sounds don't count).
let versionCache = { at: 0, value: '' };
function assetVersion() {
  if (Date.now() - versionCache.at < 2000) return versionCache.value;
  let newest = 0;
  try {
    for (const f of fs.readdirSync(PUBLIC_DIR)) {
      if (/\.(js|html|css)$/.test(f)) newest = Math.max(newest, fs.statSync(path.join(PUBLIC_DIR, f)).mtimeMs);
    }
  } catch (e) { /* keep whatever we have */ }
  versionCache = { at: Date.now(), value: String(Math.round(newest)) };
  return versionCache.value;
}

function playerView(id) {
  const me = state.players.get(id);
  return {
    version: assetVersion(),
    serverNow: Date.now(),
    phase: state.phase,
    timerMs: TIMER_MS,
    deadline: state.deadline,
    pausedAt: state.pausedAt,
    linesLeft: state.bag.length,
    you: me && {
      id: me.id,
      name: me.name,
      role: me.role,
      line: me.line,
      drawnAt: me.drawnAt,
      dead: me.dead,
      delivered: me.delivered,
      speakingSince: me.speakingSince,
    },
    cast: [...state.players.values()].map((p) => ({ name: p.name, role: p.role, dead: p.dead })),
    // The other players' held (undelivered) lines, so players can ad lib openings for each other.
    // Only sent while the play is on, and never includes your own (you already have it).
    others: state.phase === 'playing'
      ? [...state.players.values()]
        .filter((p) => p.id !== id && !p.dead && p.line)
        .map((p) => ({ name: p.name, role: p.role, line: p.line, drawnAt: p.drawnAt }))
      : [],
    verdict: verdict(),
    recording: Boolean(state.recording),
  };
}

function dmView() {
  return {
    serverNow: Date.now(),
    phase: state.phase,
    timerMs: TIMER_MS,
    deadline: state.deadline,
    pausedAt: state.pausedAt,
    expiredCount: state.expiredCount,
    linesLeft: state.bag.length,
    totalLines: LINES.length,
    successes: state.successes,
    failures: state.failures,
    verdict: verdict(),
    roles: ROLES,
    players: [...state.players.values()],
    log: sessionLog.recent(60),
    recording: state.recording,
    whisper: { available: whisper.available, reason: whisper.reason },
    settings,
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
  '.mp3': 'audio/mpeg',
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

function readRaw(req, max) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > max) { reject(new Error('too large')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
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
    req.on('close', () => {
      clients.delete(client);
      // If the DM console goes away, nothing is capturing audio any more.
      if (client.dm && state.recording && ![...clients].some((c) => c.dm)) {
        state.recording = null;
        stopAllSpeaking();
        log('Recording stopped (the DM console disconnected).');
        broadcast();
      }
    });
    return send(client);
  }

  if (req.method === 'GET' && route === '/api/export') {
    if (!keyOk(url.searchParams.get('key'))) return json(res, 403, { error: 'bad key' });
    const md = url.searchParams.get('format') !== 'jsonl';
    const stamp = new Date(sessionLog.startedAt).toISOString().slice(0, 19).replace(/[:T]/g, '-');
    res.writeHead(200, {
      'Content-Type': md ? 'text/markdown; charset=utf-8' : 'application/x-ndjson',
      'Content-Disposition': `attachment; filename="tragedy-${stamp}.${md ? 'md' : 'jsonl'}"`,
    });
    return res.end(md ? sessionLog.toMarkdown(exportMeta()) : sessionLog.toJsonl());
  }

  // Raw audio segment from the DM page for local Whisper (binary body, so it bypasses the JSON reader).
  if (req.method === 'POST' && route === '/api/dm/audio') {
    if (!keyOk(req.headers['x-dm-key'])) return json(res, 403, { error: 'bad key' });
    if (!whisper.available) return json(res, 501, { error: whisper.reason });
    const buf = await readRaw(req, 10 * 1024 * 1024);
    const type = String(req.headers['content-type'] || '');
    const ext = /ogg/.test(type) ? 'ogg' : /mp4|m4a|aac/.test(type) ? 'm4a' : /wav/.test(type) ? 'wav' : 'webm';
    // The DM page says when this segment was recorded (server clock), so "I'm speaking" spans can be matched.
    const timing = { start: Number(req.headers['x-segment-start']) || null, end: Number(req.headers['x-segment-end']) || null };
    const { dropped } = whisper.enqueue(buf, ext, whisperPrompt(), (err, text) => {
      if (err) log(`Transcription error: ${err.message}`);
      else speak('Room', text, 'whisper', timing);
      broadcast();
    });
    if (dropped) log('Transcription is falling behind; dropped an audio segment.');
    return json(res, 202, {});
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

  if (route === '/api/speaking') {
    const p = state.players.get(body.id);
    if (!p) return json(res, 404, { error: 'unknown player' });
    // The hint only means something while the DM is recording.
    setSpeaking(p, Boolean(body.on) && Boolean(state.recording));
    broadcast();
    return json(res, 200, {});
  }

  // Spike: a player's own phone sends what it heard them say (see docs/phone-mic-spike.md).
  if (route === '/api/transcript') {
    const p = state.players.get(body.id);
    if (!p) return json(res, 404, { error: 'unknown player' });
    if (speak(p.name, body.text, 'phone')) broadcast();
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
      case 'pause': setPaused(true); break;
      case 'resume': setPaused(false); break;
      case 'end': if (state.phase === 'playing') { state.phase = 'verdict'; state.deadline = null; state.pausedAt = null; log('The DM ended the play.'); } break;
      case 'remove': if (p) { state.players.delete(p.id); state.spans.delete(p.id); log(`${p.name} was removed.`); } break;
      case 'rematch': { // back to the lobby, keep the players but clear roles and progress
        for (const q of state.players.values()) Object.assign(q, { role: null, line: null, drawnAt: null, dead: false, delivered: [] });
        Object.assign(state, { phase: 'lobby', bag: [], successes: 0, failures: 0, deadline: null, pausedAt: null });
        log('New performance: back to the lobby.');
        break;
      }
      case 'new-session': state = freshState(); sessionLog.start(); break;
      case 'recording': {
        const engine = body.engine === 'web-speech' || body.engine === 'whisper' ? body.engine : null;
        if (engine === 'whisper' && !whisper.available) { error = whisper.reason; break; }
        if (engine !== (state.recording ? state.recording.engine : null)) {
          state.recording = engine ? { engine } : null;
          log(engine ? `Recording started (${engine === 'whisper' ? 'local Whisper' : 'browser speech recognition'}).` : 'Recording stopped.');
        }
        if (!state.recording) stopAllSpeaking();
        break;
      }
      case 'relabel': sessionLog.relabel(Number(body.ref), body.speaker, 'dm'); break;
      case 'auto-deliver':
        settings.autoDeliver = Boolean(body.on);
        log(`Matched lines ${settings.autoDeliver ? 'now' : 'no longer'} mark themselves delivered.`);
        break;
      case 'transcript':
        speak(body.speaker || 'Room', body.text, body.source || 'web-speech', {
          start: Number(body.start) || null,
          end: Number(body.end) || null,
        });
        break;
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
  console.log(`  ${'This computer (microphone works here)'.padEnd(Math.max(pad, 37))}  http://localhost:${PORT}/dm?key=${DM_KEY}`);
  nets.forEach((n) => console.log(`  ${label(n).padEnd(Math.max(pad, 37))}  http://${n.address}:${PORT}/dm?key=${DM_KEY}`));
  console.log('  (Browsers only allow the microphone on localhost or HTTPS, so record from the "This computer" URL.)');
  console.log();
  console.log(`Session log: ${sessionLog.file || '(not writing to disk)'}`);
  console.log(`Local Whisper: ${whisper.available ? 'configured' : `off. ${whisper.reason}`}`);
  console.log();
  console.log(`Line timer: ${TIMER_MS / 1000}s | Lines in bag: ${LINES.length}\n`);
});
