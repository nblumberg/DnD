# A Tragedy in the Making

A small Node app (no dependencies) for running the "A Tragedy in the Making" play from the module.
It hands each player a role and handout lines on their phone and times them.

## Run

```sh
cd packages/tragedy-in-the-making
npm start        # or: node server.js
```

The server prints two URLs:

- **Players:** `http://<your-LAN-IP>:3000/`. Share this one. Phones must be on the same network.
- **DM console:** `http://<your-LAN-IP>:3000/dm?key=...`. The key is random per run, so players can't open it.

Options (environment variables): `PORT` (default 3000), `DM_KEY` (fixed DM key),
`LINE_TIMER_SECONDS` (default 60, the "egg timer").

## How it plays

1. Players open the player URL and enter a name.
2. The DM rolls roles (no duplicates until all 8 are used) or picks them, then starts the play.
3. Each player gets a line and a stopwatch. They tap **I said my line** to draw the next one.
4. The shared egg timer resets on each delivered line. If it runs out, a failure is tallied automatically.
   The DM console also plays `public/sounds/freesound_community-rattling-of-cans-94708.mp3` (a rattling-cans sound; it is silent
   if missing). Browsers only allow sound after the page has been clicked once.
5. The DM can **Pause timers** (and resume): the egg timer, every line stopwatch and speaking hints freeze, players see a
   paused banner, and line delivery is blocked until resumed. No time is lost or gained.
6. The DM tallies successes and failures. Players who meet a tragic end stop drawing lines.
7. The play ends when the bag is empty and all lines are delivered, or everyone is dead. A tie is a failure.

## Session log and transcription

Everything that happens (joins, roles, delivered lines, tallies, timer failures) and everything transcribed is
appended to `logs/session-<timestamp>.jsonl` as it happens (the `logs/` folder is git-ignored; set `LOG_DIR`
to move it). In the DM console, **Session log export** downloads it as Markdown (`.md`) or JSONL.

To transcribe speech, use the **Transcription** card in the DM console:

- **Browser speech recognition (Chrome):** works out of the box. Audio goes to the browser vendor's service.
- **Local Whisper:** records 10-second segments and transcribes them with whisper.cpp. **Not yet tested against
  a real Whisper install.** Set `WHISPER_BIN` (e.g. `whisper-cli`), `WHISPER_MODEL` (a ggml model file) and
  have `ffmpeg` installed (`FFMPEG_BIN` to override). `WHISPER_ARGS` adds extra CLI flags.

**Who said it:** transcribed speech starts as "Room". If it closely matches a handout line that a player is
holding, or delivered in the last 30 seconds, it is attributed to that player ("matched line"). The DM can
correct any entry with the dropdown on it (players, or "Speaker A" to "Speaker D" for people you can't name).
While recording, each player's screen has an **I'm speaking** button: tapping it before they talk (and again
when done; it also switches itself off after 20 seconds) tells the server who is speaking. Speech that doesn't
match a handout line is attributed to the one player whose button was on at the time. If nobody's was on, or
two overlapped, it stays "Room". A handout-line match wins over the button.
Corrections are appended to the log, never edited in place. The optional checkbox in the Transcription card
makes a confident match on a held line also mark it delivered (off by default).

Browsers only allow the microphone on `localhost` or HTTPS, so open the DM console on the DM computer via the
"This computer" URL the server prints. Players see a recording banner while recording is on.

Recording keeps working while the DM window is unfocused (another program in front) as long as it stays
visible. Tested with browser speech recognition; keep the window from being minimized or covered by other tabs.

Phone microphones are only a prototype; see `docs/phone-mic-spike.md`.

## Lines

`data/lines.json` holds Stagefright's 80 handout lines (one string per slip; edit and restart to change them).
Roles are in `data/roles.json`.

State lives in memory, so restarting the server clears it.
