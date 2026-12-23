'use strict';
// Append-only record of the whole session: game events plus transcribed speech.
// Everything is kept in memory (for the DM console and export) and appended to a JSONL file as it
// happens, so a crash or restart doesn't lose the play.
//
// Entries are never edited. Correcting who said something appends a `relabel` entry; the current
// speaker of an utterance is its original speaker unless a later relabel says otherwise.

const fs = require('fs');
const path = require('path');

// Bookkeeping entries kept in the file but hidden from the DM log and the Markdown export.
const HIDDEN = new Set(['relabel', 'speaking']);

class SessionLog {
  constructor(dir) {
    this.dir = dir;
    this.history = []; // { id, t, kind: 'event' | 'speech' | 'relabel', ... }
    this.labels = new Map(); // speech id -> { speaker, by }
    this.seq = 0;
    this.file = null;
    this.warned = false;
    this.startedAt = null;
  }

  // Begin a fresh session (and a fresh file).
  start() {
    this.history = [];
    this.labels = new Map();
    this.seq = 0;
    this.startedAt = Date.now();
    const stamp = new Date(this.startedAt).toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      this.file = path.join(this.dir, `session-${stamp}.jsonl`);
    } catch (e) {
      this.file = null;
      this.warn(e);
    }
    this.event('Session started.');
  }

  warn(e) {
    if (this.warned) return;
    this.warned = true;
    console.warn(`Could not write the session log file (continuing in memory only): ${e.message}`);
  }

  add(entry) {
    const e = Object.assign({ id: ++this.seq, t: Date.now() }, entry);
    this.history.push(e);
    if (this.file) {
      try { fs.appendFileSync(this.file, JSON.stringify(e) + '\n'); } catch (err) { this.warn(err); }
    }
    return e;
  }

  event(msg) { return this.add({ kind: 'event', msg }); }

  // extra: optional { attribution: 'line-match' | 'speaking-hint', score, matchedLine }
  speech(speaker, text, source, extra) {
    return this.add(Object.assign({ kind: 'speech', speaker: speaker || 'Room', text, source }, extra || {}));
  }

  // Change who said an utterance. Returns false if there is no such utterance or nothing changes.
  relabel(ref, speaker, by) {
    const e = this.history.find((x) => x.id === ref && x.kind === 'speech');
    const who = String(speaker || '').trim().slice(0, 30);
    if (!e || !who || this.speakerOf(e) === who) return false;
    this.labels.set(ref, { speaker: who, by });
    this.add({ kind: 'relabel', ref, speaker: who, by });
    return true;
  }

  speakerOf(e) {
    const l = this.labels.get(e.id);
    return l ? l.speaker : e.speaker;
  }

  // Speech entry with its current speaker; `attribution` is 'line-match' only while that is still who it is.
  resolve(e) {
    if (e.kind !== 'speech') return e;
    const l = this.labels.get(e.id);
    return Object.assign({}, e, {
      speaker: l ? l.speaker : e.speaker,
      attribution: l ? 'dm' : e.attribution || null,
    });
  }

  // Newest first, relabel bookkeeping hidden, for the DM console.
  recent(n) {
    return this.history.filter((e) => !HIDDEN.has(e.kind)).slice(-n).reverse().map((e) => this.resolve(e));
  }

  // The raw record, including relabels.
  toJsonl() { return this.history.map((e) => JSON.stringify(e)).join('\n') + '\n'; }

  // meta: { players: [{name, role, delivered, dead}], successes, failures, verdict, phase }
  toMarkdown(meta) {
    const time = (t) => new Date(t).toLocaleTimeString();
    const out = [];
    out.push('# A Tragedy in the Making: session log', '');
    out.push(`Started: ${new Date(this.startedAt).toLocaleString()}`);
    out.push(`Exported: ${new Date().toLocaleString()}`, '');
    out.push('## Cast', '');
    if (meta.players.length) {
      meta.players.forEach((p) => {
        out.push(`- **${p.name}**: ${p.role || 'no role'}, ${p.delivered} handout line(s) delivered${p.dead ? ', met a tragic end' : ''}`);
      });
    } else {
      out.push('_No players._');
    }
    out.push('', '## Result', '');
    out.push(`- Phase: ${meta.phase}`);
    out.push(`- Successes: ${meta.successes}, failures: ${meta.failures}`);
    if (meta.verdict) out.push(`- Verdict: ${meta.verdict === 'success' ? 'Endelyn is pleased' : 'Endelyn is not entertained'}`);
    out.push('', '## Log', '');
    this.history.filter((e) => !HIDDEN.has(e.kind)).forEach((raw) => {
      const e = this.resolve(raw);
      if (e.kind === 'speech') {
        const note = e.attribution === 'line-match' ? ' _(matched a handout line)_'
          : e.attribution === 'speaking-hint' ? ' _(speaking button)_' : '';
        out.push('', `> \`${time(e.t)}\` **${e.speaker}**${note}: ${e.text}`, '');
      } else {
        out.push(`- \`${time(e.t)}\` ${e.msg}`);
      }
    });
    return out.join('\n').replace(/\n{3,}/g, '\n\n') + '\n';
  }
}

module.exports = { SessionLog };
