'use strict';

(function () {
  const { el, connect, now, mmss, secs, post } = Common;
  const app = document.getElementById('app');
  const KEY = 'tragedy.playerId';

  let state = null;
  let loadedVersion = null; // asset version when this page first got state

  function showJoin(message) {
    app.replaceChildren();
    const input = el('input', { type: 'text', placeholder: 'Your name', maxlength: '30', autocomplete: 'off' });
    const err = el('p', { class: 'error', text: message || '' });
    async function join() {
      try {
        const { id } = await post('/api/join', { name: input.value });
        localStorage.setItem(KEY, id);
        start(id);
      } catch (e) { err.textContent = e.message; }
    }
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') join(); });
    app.append(el('div', { class: 'card' }, [
      el('h2', { text: 'Join the troupe' }),
      input,
      el('button', { class: 'primary', text: 'Take the stage', onclick: join }),
      err,
    ]));
  }

  function start(id) {
    connect('/api/events?id=' + encodeURIComponent(id), function (s) {
      // The server's pages/scripts changed since this one loaded (an update or restart): reload.
      if (s.version) {
        if (loadedVersion === null) loadedVersion = s.version;
        else if (s.version !== loadedVersion) { location.reload(); return; }
      }
      state = s;
      render();
    }, function () {
      localStorage.removeItem(KEY);
      state = null;
      showJoin('The theater has been reset. Please join again.');
    });
  }

  // Role editing survives re-renders (other players joining, lines delivered, etc.).
  let editingRole = false;
  let roleDraft = '';

  function roleCard() {
    const you = state.you;
    if (editingRole && you.role) {
      const kids = [el('p', { class: 'muted center', text: you.name + ', your role:' })];
      const input = el('input', { type: 'text', maxlength: '60', value: roleDraft, 'aria-label': 'Your role' });
      input.addEventListener('input', function () { roleDraft = input.value; });
      const err = el('p', { class: 'error' });
      async function save() {
        try {
          await post('/api/role', { id: you.id, role: roleDraft });
          editingRole = false;
          render();
        } catch (e) { err.textContent = e.message; }
      }
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') save();
        if (e.key === 'Escape') { editingRole = false; render(); }
      });
      kids.push(
        input,
        el('button', { class: 'primary', text: 'Save role', onclick: save }),
        el('button', { text: 'Cancel', onclick: function () { editingRole = false; render(); } }),
        err
      );
      // Focus after the node is attached.
      setTimeout(function () { input.focus(); }, 0);
      return el('div', { class: 'card' }, kids);
    }

    // Playbill-style cast listing on one slim row: role (with a pencil), then "as played by".
    // The whole row opens the role editor.
    const roleText = el('span', { class: 'role' }, [document.createTextNode(you.role || 'To be assigned\u2026')]);
    if (you.role) roleText.append(el('span', { class: 'edit-icon', 'aria-hidden': 'true', text: ' \u270E' }));
    const row = el('div', { class: 'cast-row' }, [
      roleText,
      el('span', { class: 'played-by', text: 'as played by ' + you.name }),
    ]);
    if (you.role) {
      function edit() { editingRole = true; roleDraft = you.role; render(); }
      row.classList.add('editable');
      row.setAttribute('role', 'button');
      row.setAttribute('tabindex', '0');
      row.setAttribute('aria-label', 'Change role: ' + you.role);
      row.addEventListener('click', edit);
      row.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); edit(); } });
    }
    const card = el('div', { class: 'card role-card' }, [row]);
    if (state.phase === 'playing' && !you.dead) {
      card.append(el('button', {
        class: 'danger',
        text: 'My character has met a tragic end',
        onclick: function () {
          if (confirm('Is your character exiting the story for good?')) post('/api/dead', { id: you.id });
        },
      }));
    }
    return card;
  }

  // Same thresholds as the DM console: green under a minute, yellow under two, red after that.
  function heat(ms) { return ms < 60000 ? 'heat-green' : ms < 120000 ? 'heat-yellow' : 'heat-red'; }

  function averageMs(delivered) {
    return delivered.length ? delivered.reduce(function (t, d) { return t + d.ms; }, 0) / delivered.length : 0;
  }

  function historyCard() {
    const d = state.you.delivered;
    if (!d.length) return null;
    return el('div', { class: 'card' }, [
      el('h2', { text: 'Lines delivered: ' + d.length + ' (avg ' + secs(averageMs(d)) + ')' }),
      el('ul', { class: 'plain' }, d.slice().reverse().map(function (x) {
        return el('li', { text: x.line + ' \u2014 ' + secs(x.ms) });
      })),
    ]);
  }

  // The troupe. Before the play: "Role | as played by Player". Once it starts, the other players' held
  // lines are added ("Line | Role | as played by Player") so you can ad lib openings for them.
  // Each row stays on one line; the pieces inside it wrap.
  function troupeCard() {
    const playing = state.phase === 'playing';
    const members = playing ? (state.others || []) : state.cast;
    if (!members.length) return null;
    const kids = [el('h2', { text: 'The troupe' })];
    if (playing) kids.push(el('p', { class: 'muted', text: 'Steer the scene so others get an opening for their lines:' }));
    kids.push(el('ul', { class: 'plain' }, members.map(function (m) {
      const cells = [];
      if (playing) cells.push(el('span', { class: 'troupe-line theirs', text: '\u201C' + m.line + '\u201D' }));
      cells.push(
        el('span', { class: 'troupe-role', text: m.role || 'To be assigned\u2026' }),
        el('span', { class: 'troupe-player', text: 'as played by ' + m.name })
      );
      return el('li', { class: m.dead ? 'dead' : '', 'data-drawn': playing ? (m.drawnAt || '') : '' }, [
        el('div', { class: 'troupe-row' + (playing ? ' with-line' : '') }, cells),
      ]);
    })));
    return el('div', { class: 'card' }, kids);
  }

  // A hint for the recording: tap when you start talking, tap again when done (it also times out).
  function speakingCard() {
    const on = Boolean(state.you.speakingSince);
    return el('div', { class: 'card' }, [
      el('button', {
        class: on ? 'speaking-on' : 'primary',
        'aria-pressed': String(on),
        text: on ? 'Speaking\u2026 tap when you\u2019re done' : 'I\u2019m speaking',
        onclick: function () { post('/api/speaking', { id: state.you.id, on: !on }); },
      }),
      el('p', { class: 'muted center', text: 'Tap before you speak so the recording knows it\u2019s you. It switches off by itself after 20 seconds.' }),
    ]);
  }

  function render() {
    if (!state || !state.you) return;
    app.replaceChildren();
    if (state.recording) {
      app.append(el('div', { class: 'banner', text: 'This session is being recorded and transcribed.' }));
    }
    renderPhase();
    if (state.recording && state.phase !== 'playing') app.append(speakingCard());
    // Spike: experimental per-player microphone (only offered where the browser allows it).
    // (A top-level `const` isn't a window property, so test with typeof.)
    if (typeof PhoneMic !== 'undefined' && PhoneMic.supported()) app.append(PhoneMic.card(state.you.id));
  }

  function renderPhase() {
    const you = state.you;

    if (state.phase === 'lobby') {
      app.append(roleCard(), el('div', { class: 'card center' }, [
        el('p', { text: 'Waiting for the Dame of Unhappy Endings’ master of ceremonies to start the play…' }),
      ]));
      const lobbyTroupe = troupeCard();
      if (lobbyTroupe) app.append(lobbyTroupe);
      return;
    }

    if (state.phase === 'verdict') {
      app.append(roleCard());
      app.append(el('div', { class: 'card' }, [
        el('p', { class: 'center', text: 'The play is over. Take your bow!' }),
        el('p', {
          class: 'verdict ' + (state.verdict || ''),
          text: state.verdict === 'success'
            ? 'Endelyn is pleased.'
            : 'Endelyn is not entertained.',
        }),
      ]));
      const h = historyCard();
      if (h) app.append(h);
      return;
    }

    // playing: role, timers, your line, what the others still have to say
    app.append(roleCard());

    const timerRows = [];
    if (state.pausedAt) timerRows.push(el('div', { class: 'paused-note', text: 'The play is paused. Timers are stopped.' }));
    timerRows.push(el('div', { class: 'timer-row eggtimer' }, [
      el('div', { class: 'muted', text: 'Time remaining until someone says a required line' }),
      el('div', { class: 'time heat-green', id: 'egg', text: '' }),
      el('div', { class: 'bar', id: 'bar' }, [el('div', { id: 'barfill' })]),
    ]));
    if (!you.dead && you.line) {
      timerRows.push(el('div', { class: 'timer-row' }, [
        el('div', { class: 'muted', text: 'Time since you said a required line' }),
        el('div', { class: 'time heat-green', id: 'watch', text: '0:00' }),
      ]));
    }
    app.append(el('div', { class: 'card timers' + (state.pausedAt ? ' paused' : '') }, timerRows));

    if (you.dead) {
      app.append(el('div', { class: 'card center' }, [
        el('h2', { text: 'Your character has met a tragic end' }),
        el('p', { text: 'You may leave the stage, but be ready to return for a final bow.' }),
      ]));
    } else if (you.line) {
      app.append(el('div', { class: 'card' }, [
        el('div', { class: 'muted center', text: 'Stagefright hisses from the wings:' }),
        el('p', { class: 'line', text: '\u201C' + you.line + '\u201D' }),
        el('button', { class: 'primary', text: 'I said my line', onclick: function () { post('/api/deliver', { id: you.id }); } }),
      ]));
    } else {
      app.append(el('div', { class: 'card center' }, [
        el('p', { text: 'You\u2019re out of lines. Keep the scene going while the others finish!' }),
      ]));
    }

    if (state.recording) app.append(speakingCard());
    const tc = troupeCard();
    if (tc) app.append(tc);
    const h = historyCard();
    if (h) app.append(h);

    app.append(el('p', { class: 'muted center', text: state.linesLeft + ' line(s) left in the bag' }));
    tick();
  }

  // Live clocks update between server pushes.
  function tick() {
    if (!state || state.phase !== 'playing') return;
    const egg = document.getElementById('egg');
    if (egg && state.deadline) {
      const left = state.deadline - (state.pausedAt || now());
      egg.textContent = mmss(left);
      const frac = Math.max(0, Math.min(1, left / state.timerMs));
      document.getElementById('barfill').style.width = (frac * 100) + '%';
      const bar = document.getElementById('bar');
      bar.className = 'bar' + (frac < 0.2 ? ' danger' : frac < 0.5 ? ' warn' : '');
      // The number follows the bar's own thresholds (separate from the count-up's 1 and 2 minute ones).
      egg.className = 'time ' + (frac < 0.2 ? 'heat-red' : frac < 0.5 ? 'heat-yellow' : 'heat-green');
    }
    const ref = state.pausedAt || now();
    const watch = document.getElementById('watch');
    if (watch && state.you && state.you.drawnAt) {
      const ms = ref - state.you.drawnAt;
      watch.textContent = mmss(ms);
      watch.className = 'time ' + heat(ms);
    }
    document.querySelectorAll('li[data-drawn] .theirs').forEach(function (t) {
      const drawn = Number(t.closest('li').getAttribute('data-drawn'));
      t.className = 'troupe-line theirs' + (drawn ? ' ' + heat(ref - drawn) : '');
    });
  }
  setInterval(tick, 200);

  const saved = localStorage.getItem(KEY);
  if (saved) start(saved); else showJoin();
})();
