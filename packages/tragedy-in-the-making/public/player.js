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

  function castList() {
    return el('div', { class: 'card' }, [
      el('h2', { text: 'The troupe' }),
      el('ul', { class: 'plain' }, state.cast.map(function (p) {
        return el('li', { class: p.dead ? 'dead' : '', text: p.name + (p.role ? ' — ' + p.role : '') });
      })),
    ]);
  }

  // Role editing survives re-renders (other players joining, lines delivered, etc.).
  let editingRole = false;
  let roleDraft = '';

  function roleCard() {
    const you = state.you;
    const kids = [el('p', { class: 'muted center', text: you.name + ', your role:' })];

    if (editingRole && you.role) {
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
    } else {
      kids.push(el('p', { class: 'role', text: you.role || 'To be assigned…' }));
      if (you.role) {
        kids.push(el('button', {
          class: 'small',
          text: 'Change role',
          onclick: function () { editingRole = true; roleDraft = you.role; render(); },
        }));
      }
    }
    return el('div', { class: 'card' + (editingRole ? '' : ' center') }, kids);
  }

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

  // What the others still have to say, so you can ad lib an opening for them.
  function othersCard() {
    const o = state.others || [];
    if (!o.length) return null;
    return el('div', { class: 'card' }, [
      el('h2', { text: 'Their lines to come' }),
      el('p', { class: 'muted', text: 'Steer the scene so they get an opening for these.' }),
      el('ul', { class: 'plain' }, o.map(function (x) {
        return el('li', {}, [
          el('strong', { text: x.name + (x.role ? ' (' + x.role + ')' : '') }),
          document.createTextNode(': \u201C' + x.line + '\u201D'),
        ]);
      })),
    ]);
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
    if (state.recording) app.append(speakingCard());
    if (state.pausedAt && state.phase === 'playing') {
      app.append(el('div', { class: 'banner', text: 'The play is paused. Timers are stopped.' }));
    }
    renderPhase();
    // Spike: experimental per-player microphone (only offered where the browser allows it).
    // (A top-level `const` isn't a window property, so test with typeof.)
    if (typeof PhoneMic !== 'undefined' && PhoneMic.supported()) app.append(PhoneMic.card(state.you.id));
  }

  function renderPhase() {
    const you = state.you;

    if (state.phase === 'lobby') {
      app.append(roleCard(), el('div', { class: 'card center' }, [
        el('p', { text: 'Waiting for the Dame of Unhappy Endings’ master of ceremonies to start the play…' }),
      ]), castList());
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

    // playing
    app.append(roleCard());

    app.append(el('div', { class: 'card eggtimer' }, [
      el('div', { class: 'muted', text: 'Time until Stagefright rattles his scepter' }),
      el('div', { class: 'time', id: 'egg', text: '' }),
      el('div', { class: 'bar', id: 'bar' }, [el('div', { id: 'barfill' })]),
    ]));

    if (you.dead) {
      app.append(el('div', { class: 'card center' }, [
        el('h2', { text: 'Your character has met a tragic end' }),
        el('p', { text: 'You may leave the stage, but be ready to return for a final bow.' }),
      ]));
    } else if (you.line) {
      app.append(el('div', { class: 'card' }, [
        el('div', { class: 'muted center', text: 'Stagefright hisses from the wings:' }),
        el('p', { class: 'line', text: '“' + you.line + '”' }),
        el('div', { class: 'stopwatch' }, [el('span', { id: 'watch', text: '0.0s' }), el('small', { text: 'since you were given this line' })]),
        el('button', { class: 'primary', text: 'I said my line', onclick: function () { post('/api/deliver', { id: you.id }); } }),
      ]));
    } else {
      app.append(el('div', { class: 'card center' }, [
        el('p', { text: 'You’re out of lines. Keep the scene going while the others finish!' }),
      ]));
    }

    const h = historyCard();
    if (h) app.append(h);
    const oc = othersCard();
    if (oc) app.append(oc);

    if (!you.dead) {
      app.append(el('button', {
        class: 'danger',
        text: 'My character has met a tragic end',
        onclick: function () {
          if (confirm('Is your character exiting the story for good?')) post('/api/dead', { id: you.id });
        },
      }));
    }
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
    }
    const watch = document.getElementById('watch');
    if (watch && state.you && state.you.drawnAt) watch.textContent = secs((state.pausedAt || now()) - state.you.drawnAt);
  }
  setInterval(tick, 200);

  const saved = localStorage.getItem(KEY);
  if (saved) start(saved); else showJoin();
})();
