'use strict';

(function () {
  const { el, connect, now, mmss, secs, post } = Common;
  const app = document.getElementById('app');
  const key = new URLSearchParams(location.search).get('key');
  let state = null;

  if (!key) {
    app.append(el('div', { class: 'card center' }, [
      el('p', { text: 'Missing DM key. Use the DM URL printed in the server console (it ends in ?key=…).' }),
    ]));
    return;
  }

  function act(action, body) {
    return post('/api/dm/' + action, body || {}, { 'x-dm-key': key }).catch(function (e) { alert(e.message); });
  }

  function avgMs(d) { return d.length ? d.reduce(function (t, x) { return t + x.ms; }, 0) / d.length : 0; }

  function button(text, handler, cls) {
    return el('button', { class: cls || '', text: text, onclick: handler });
  }

  function controls() {
    const kids = [];
    if (state.phase === 'lobby') {
      kids.push(
        button('Roll roles for unassigned players', function () { act('roll-roles'); }),
        button('Start the play', function () { act('start'); }, 'primary')
      );
    } else if (state.phase === 'playing') {
      kids.push(state.pausedAt
        ? button('Resume timers', function () { act('resume'); }, 'primary')
        : button('Pause timers', function () { act('pause'); }));
      kids.push(button('End the play (wrap it up)', function () { act('end'); }, 'danger'));
    } else {
      kids.push(button('New performance (keep players)', function () { act('rematch'); }, 'primary'));
    }
    kids.push(button('Clear everything (new session)', function () {
      if (confirm('Remove all players and start over?')) act('new-session');
    }, 'danger'));
    return el('div', { class: 'card' }, [el('h2', { text: 'Phase: ' + state.phase + (state.pausedAt ? ' (timers paused)' : '') }), el('div', { class: 'row' }, kids)]);
  }

  function storyTracker() {
    const lead = state.successes - state.failures;
    const status = lead > 0 ? 'Endelyn is leaning toward pleased' : lead < 0 ? 'Endelyn is leaning toward unimpressed' : 'Endelyn is undecided';
    const card = el('div', { class: 'card' }, [
      el('h2', { text: 'Story Tracker' }),
      el('div', { class: 'tally' }, [
        el('div', {}, [el('div', { text: 'Successes' }), el('strong', { text: String(state.successes) })]),
        el('div', {}, [el('div', { text: 'Failures' }), el('strong', { text: String(state.failures) })]),
      ]),
      el('p', { class: 'muted center', text: status + ' (a tie counts as a failure)' }),
      el('div', { class: 'row' }, [
        button('+ Success', function () { act('tally', { kind: 'success' }); }),
        button('+ Failure', function () { act('tally', { kind: 'failure' }); }, 'danger'),
      ]),
      el('div', { class: 'row' }, [
        button('Undo success', function () { act('tally', { kind: 'undo-success' }); }, 'small'),
        button('Undo failure', function () { act('tally', { kind: 'undo-failure' }); }, 'small'),
      ]),
      el('p', { class: 'muted', text: 'Success: a line delivered well, or a gruesome/tragic/darkly funny scene. Failure: loitering or too long without speaking (the timer adds this automatically).' }),
    ]);
    if (state.verdict) {
      card.append(el('p', {
        class: 'verdict ' + state.verdict,
        text: state.verdict === 'success' ? 'Verdict: Endelyn will bargain, and invites them to stay.' : 'Verdict: Endelyn is not entertained.',
      }));
    }
    return card;
  }

  function timerCard() {
    return el('div', { class: 'card eggtimer' }, [
      el('h2', { text: 'Egg timer' }),
      el('div', { class: 'time', id: 'egg', text: state.phase === 'playing' ? '' : '—' }),
      el('div', { class: 'bar', id: 'bar' }, [el('div', { id: 'barfill' })]),
      el('p', { class: 'muted', text: 'Resets whenever a line is delivered. If it runs out, a failure is tallied. Lines left: ' + state.linesLeft + ' of ' + state.totalLines }),
    ]);
  }

  function playersTable() {
    const rows = state.players.map(function (p) {
      const roleSelect = el('select', { onchange: function (e) { act('set-role', { id: p.id, role: e.target.value }); } },
        [el('option', { value: '', text: '(unassigned)' })]
          .concat(state.roles.map(function (r) { const o = el('option', { value: r, text: r }); if (r === p.role) o.selected = true; return o; })));
      if (p.role && state.roles.indexOf(p.role) < 0) {
        const custom = el('option', { value: p.role, text: p.role }); custom.selected = true; roleSelect.append(custom);
      }
      const customBtn = button('Custom…', function () {
        const r = prompt('Custom role for ' + p.name + ':', p.role || '');
        if (r !== null) act('set-role', { id: p.id, role: r });
      }, 'small');

      const status = p.dead ? 'Tragic end' : p.line ? '“' + p.line + '”' : state.phase === 'playing' ? 'No line' : '';
      const actions = [];
      if (state.phase === 'playing' && !p.dead) {
        actions.push(
          button('Delivered', function () { act('deliver', { id: p.id }); }, 'small'),
          button('Dead', function () { act('dead', { id: p.id }); }, 'small')
        );
      }
      actions.push(button('Remove', function () { if (confirm('Remove ' + p.name + '?')) act('remove', { id: p.id }); }, 'small'));

      return el('tr', { class: p.dead ? 'dead' : '' }, [
        el('td', {}, [document.createTextNode(p.name), p.speakingSince ? el('span', { class: 'badge speaking', text: 'speaking' }) : '']),
        el('td', {}, state.phase === 'lobby' ? [roleSelect, customBtn] : [document.createTextNode(p.role || '')]),
        el('td', { text: status }),
        el('td', {}, [el('span', { class: 'watch', 'data-drawn': p.drawnAt || '' })]),
        el('td', { text: p.delivered.length + (p.delivered.length ? ' (avg ' + secs(avgMs(p.delivered)) + ')' : '') }),
        el('td', {}, actions),
      ]);
    });
    const head = el('tr', {}, ['Player', 'Role', 'Current line', 'On this line', 'Delivered', ''].map(function (t) { return el('th', { text: t }); }));
    return el('div', { class: 'card' }, [
      el('h2', { text: 'Players (' + state.players.length + ')' }),
      state.players.length ? el('table', {}, [head].concat(rows)) : el('p', { class: 'muted', text: 'Nobody has joined yet. Share the player URL.' }),
    ]);
  }

  // Who can an utterance be attributed to? Players, plus generic labels for people we can't name.
  const GENERIC_SPEAKERS = ['Speaker A', 'Speaker B', 'Speaker C', 'Speaker D'];

  function speakerSelect(l) {
    const names = state.players.map(function (p) { return p.name; });
    const options = ['Room'].concat(names, GENERIC_SPEAKERS);
    if (options.indexOf(l.speaker) < 0) options.push(l.speaker); // e.g. a player who was removed
    const sel = el('select', {
      class: 'who',
      'aria-label': 'Who said this',
      onchange: function (e) { act('relabel', { ref: l.id, speaker: e.target.value }); },
    }, options.map(function (o) {
      const opt = el('option', { value: o, text: o === 'Room' ? 'Room (unknown)' : o });
      if (o === l.speaker) opt.selected = true;
      return opt;
    }));
    return sel;
  }

  function logCard() {
    return el('div', { class: 'card' }, [
      el('h2', { text: 'Log' }),
      el('ul', { class: 'plain log' }, state.log.map(function (l) {
        const when = new Date(l.t).toLocaleTimeString() + '  ';
        if (l.kind !== 'speech') return el('li', { text: when + l.msg });
        const kids = [document.createTextNode(when + '\u{1F399} '), speakerSelect(l), document.createTextNode(': ' + l.text)];
        if (l.attribution === 'line-match') kids.push(el('span', { class: 'badge', title: 'Matched: ' + l.matchedLine, text: 'matched line' }));
        else if (l.attribution === 'speaking-hint') kids.push(el('span', { class: 'badge', title: 'Their speaking button was on', text: 'speaking button' }));
        return el('li', { class: 'speech' }, kids);
      })),
    ]);
  }

  // Built once so its controls (and any live text) survive the re-renders below.
  const micCard = Transcriber.init(key);

  function render() {
    if (!state) return;
    // Preserve scroll and avoid fighting an open <select>.
    if (document.activeElement && document.activeElement.tagName === 'SELECT') return;
    const y = window.scrollY;
    app.replaceChildren(
      el('div', { class: 'grid' }, [
        el('div', {}, [controls(), timerCard(), storyTracker(), micCard]),
        el('div', {}, [playersTable(), logCard()]),
      ])
    );
    window.scrollTo(0, y);
    tick();
  }

  // Rattle when the egg timer runs out (the server counts expiries). Not on first load, and silently
  // skipped if the sound file is missing or the browser hasn't allowed audio yet.
  let lastExpired = null;
  const rattle = new Audio('/sounds/freesound_community-rattling-of-cans-94708.mp3');
  function checkExpired() {
    if (lastExpired !== null && state.expiredCount > lastExpired) {
      rattle.currentTime = 0;
      rattle.play().catch(function () {});
    }
    lastExpired = state.expiredCount;
  }

  function tick() {
    if (!state) return;
    const egg = document.getElementById('egg');
    if (egg && state.phase === 'playing' && state.deadline) {
      const left = state.deadline - (state.pausedAt || now());
      egg.textContent = mmss(left);
      const frac = Math.max(0, Math.min(1, left / state.timerMs));
      document.getElementById('barfill').style.width = (frac * 100) + '%';
      document.getElementById('bar').className = 'bar' + (frac < 0.2 ? ' danger' : frac < 0.5 ? ' warn' : '');
    }
    document.querySelectorAll('.watch').forEach(function (w) {
      const t = Number(w.getAttribute('data-drawn'));
      if (t && state.phase === 'playing') {
        const ms = (state.pausedAt || now()) - t;
        w.textContent = secs(ms);
        // Highlight only (no automatic penalty): green < 1 min, yellow < 2 min, red from 2 min.
        w.className = 'watch ' + (ms < 60000 ? 't-green' : ms < 120000 ? 't-yellow' : 't-red');
      } else {
        w.textContent = '';
        w.className = 'watch';
      }
    });
  }
  setInterval(tick, 200);

  connect('/api/events?key=' + encodeURIComponent(key), function (s) { state = s; Transcriber.update(s); checkExpired(); render(); }, function () {
    app.replaceChildren(el('div', { class: 'card center' }, [el('p', { text: 'The DM key was rejected. Check the URL printed by the server.' })]));
  });
})();
