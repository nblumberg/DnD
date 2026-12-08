'use strict';
// Local speech-to-text using whisper.cpp (https://github.com/ggml-org/whisper.cpp) and ffmpeg.
//
// NOT YET TESTED against a real Whisper install (the development laptop can't run it). The plumbing
// (queueing, temp files, ffmpeg -> whisper-cli, output cleanup) is covered with stub executables only.
//
// Configure with environment variables:
//   WHISPER_BIN    whisper.cpp CLI executable, e.g. /usr/local/bin/whisper-cli
//   WHISPER_MODEL  path to a ggml model, e.g. ~/models/ggml-base.en.bin
//   FFMPEG_BIN     ffmpeg executable (default: ffmpeg), used to turn browser audio into 16 kHz mono WAV
//   WHISPER_ARGS   extra whisper-cli arguments, space separated (optional), e.g. "-t 4"

const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const MAX_QUEUE = 6; // if the machine can't keep up, drop the oldest segments rather than lag forever

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 10 * 1024 * 1024, timeout: 120000 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${path.basename(cmd)} failed: ${(stderr || err.message).toString().trim().slice(0, 300)}`));
      else resolve(stdout.toString());
    });
  });
}

// Whisper emits things like "[BLANK_AUDIO]" or "(silence)" for quiet segments. Drop those.
function clean(text) {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t) return '';
  if (/^[[(].*[\])]$/.test(t)) return '';
  return t;
}

function create(env) {
  const bin = env.WHISPER_BIN;
  const model = env.WHISPER_MODEL && env.WHISPER_MODEL.replace(/^~(?=$|\/)/, os.homedir());
  const ffmpeg = env.FFMPEG_BIN || 'ffmpeg';
  const extra = (env.WHISPER_ARGS || '').split(/\s+/).filter(Boolean);

  const available = Boolean(bin && model && fs.existsSync(model));
  const reason = available ? null
    : !bin || !model ? 'Set WHISPER_BIN and WHISPER_MODEL to enable local Whisper.'
    : `Whisper model not found at ${model}.`;

  const queue = [];
  let busy = false;

  async function transcribe(job) {
    const base = path.join(os.tmpdir(), `tragedy-${crypto.randomBytes(6).toString('hex')}`);
    const input = `${base}.${job.ext}`;
    const wav = `${base}.wav`;
    try {
      fs.writeFileSync(input, job.buffer);
      await run(ffmpeg, ['-y', '-loglevel', 'error', '-i', input, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav]);
      const args = ['-m', model, '-f', wav, '-nt', '-np', '-l', 'en'];
      if (job.prompt) args.push('--prompt', job.prompt);
      const out = await run(bin, args.concat(extra));
      return clean(out);
    } finally {
      fs.rm(input, { force: true }, () => {});
      fs.rm(wav, { force: true }, () => {});
    }
  }

  async function pump() {
    if (busy) return;
    busy = true;
    while (queue.length) {
      const job = queue.shift();
      try {
        const text = await transcribe(job);
        job.onResult(null, text);
      } catch (e) {
        job.onResult(e, '');
      }
    }
    busy = false;
  }

  // onResult(err, text) is called once per segment, in order.
  function enqueue(buffer, ext, prompt, onResult) {
    let dropped = false;
    while (queue.length >= MAX_QUEUE) { queue.shift(); dropped = true; }
    queue.push({ buffer, ext, prompt, onResult });
    pump();
    return { dropped };
  }

  return { available, reason, enqueue };
}

module.exports = { create, clean };
