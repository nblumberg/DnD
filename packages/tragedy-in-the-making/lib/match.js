'use strict';
// Fuzzy matching of transcribed speech against the handout lines, so an utterance can be attributed to
// the player who was holding (or just delivered) that line. Speech recognizers mangle words, split
// sentences, and drop endings, so this is forgiving about all three.

function tokens(s) {
  return String(s)
    .toLowerCase()
    .replace(/['’]/g, '') // 'twas -> twas, don't -> dont
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

// True if two words are equal, or differ by one edit (for words long enough that this is meaningful).
function close(a, b) {
  if (a === b) return true;
  if (a.length < 5 || b.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1); // one substitution
  const [longer, shorter] = a.length > b.length ? [a, b] : [b, a];
  return longer.slice(i + 1) === shorter.slice(i); // one insertion/deletion
}

// 0..1. How well `utterance` matches `line`: mostly "is what was said part of the line", with a smaller
// bonus for covering the whole line. Utterances under 3 words never match (too ambiguous).
function score(utterance, line) {
  const u = tokens(utterance);
  const l = tokens(line);
  if (u.length < 3 || !l.length) return 0;
  const used = new Set();
  let hits = 0;
  for (const w of u) {
    const i = l.findIndex((x, idx) => !used.has(idx) && close(w, x));
    if (i >= 0) { used.add(i); hits++; }
  }
  const precision = hits / u.length;
  const recall = hits / l.length;
  if (precision < 0.7) return 0;
  return precision * 0.7 + recall * 0.3;
}

// candidates: [{ key, line }]. Returns the best candidate with its score, or null if nothing clears
// `min` or the top two (different keys) are too close to call.
function best(utterance, candidates, min = 0.6, margin = 0.1) {
  const scored = candidates
    .map((c) => ({ c, s: score(utterance, c.line) }))
    .filter((x) => x.s >= min)
    .sort((a, b) => b.s - a.s);
  if (!scored.length) return null;
  const rival = scored.find((x) => x.c.key !== scored[0].c.key);
  if (rival && scored[0].s - rival.s < margin) return null;
  return { candidate: scored[0].c, score: scored[0].s };
}

module.exports = { tokens, score, best, close };
