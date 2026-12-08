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
5. The DM tallies successes and failures. Players who meet a tragic end stop drawing lines.
6. The play ends when the bag is empty and all lines are delivered, or everyone is dead. A tie is a failure.

## Lines

`data/lines.json` holds Stagefright's 80 handout lines (one string per slip; edit and restart to change them).
Roles are in `data/roles.json`.

State lives in memory, so restarting the server clears it.
