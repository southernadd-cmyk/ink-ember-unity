// Ink & Ember: the page around the Unity board. Screens, the switch scanner, speech, settings, saves
// and the hub connection all live here, in plain HTML, so they work with switches and screen readers.
// Unity draws the board and runs the rules; it reports every change through window.inkGameState.
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const W = InkWords;

  // ── Saves and preferences ─────────────────────────────────
  // A switch hub launch with a player profile saves under that player's prefix; standalone uses
  // ink-ember-* keys; a malformed hub launch saves nothing (js/store.js).
  const store = GameStore.createStore(GameStore.profileFrom(location.search, window), localStorage);
  const scan = ScanCore.defaultPrefs();
  const voice = { enabled: true, voiceName: null, voiceIndex: 0, rate: 1, pitch: 1, volume: 1 };
  const display = { contrast: null, text: null, print: false };
  (function loadPrefs() {
    const p = store.read('prefs') || {};
    if (p.scan) Object.assign(scan, pick(p.scan, ['mode', 'interval', 'brake', 'parking', 'parkLoops', 'filter', 'wait']));
    if (p.voice) Object.assign(voice, pick(p.voice, ['enabled', 'voiceName', 'voiceIndex', 'rate', 'pitch', 'volume']));
    const d = store.read('display') || {};
    if ([true, false, null].includes(d.contrast)) display.contrast = d.contrast;
    if (['standard', 'large', null].includes(d.text)) display.text = d.text;
    if (typeof d.print === 'boolean') display.print = d.print;
  })();
  function pick(obj, keys) { const o = {}; for (const k of keys) if (obj[k] !== undefined) o[k] = obj[k]; return o; }
  function savePrefs() { store.write('prefs', { scan, voice }); }
  const savedMatch = () => { const m = store.read('match'); return W.validSave(m) ? m : null; };

  // ── Display: the hub's settings are the starting point; a choice made here wins ──
  const HIGHLIGHTS = { yellow: '#ffd23f', cyan: '#3fe0ff', white: '#ffffff', pink: '#ff7ad9' };
  const media = q => window.matchMedia && window.matchMedia(q).matches;
  const highContrast = () => display.contrast !== null ? display.contrast : hub.display.highContrast !== undefined ? hub.display.highContrast : media('(prefers-contrast: more)');
  const largeText = () => display.text !== null ? display.text === 'large' : !!hub.display.largeText;
  const reducedMotion = () => !!hub.display.reducedMotion || media('(prefers-reduced-motion: reduce)');
  function applyDisplay() {
    const root = document.documentElement;
    root.classList.toggle('hc', highContrast());
    root.classList.toggle('large-text', largeText());
    root.classList.toggle('reduced-motion', reducedMotion());
    root.classList.toggle('clear-print', display.print);
    const c = HIGHLIGHTS[hub.display.highlight];
    if (c) root.style.setProperty('--highlight', c); else root.style.removeProperty('--highlight');
    lastSentHighlight = null; sendHighlight();
  }
  function saveDisplay() { store.write('display', display); applyDisplay(); }

  // ── Speech, the hub and the scanner ───────────────────────
  const speech = GameSpeech.createSpeech(voice, {
    synth: window.speechSynthesis || null,
    Utterance: window.SpeechSynthesisUtterance || null,
    setTimer: (f, ms) => setTimeout(f, ms), clearTimer: id => clearTimeout(id),
    // Screen readers hear game messages through the live region when the game's own speech is off.
    announce: text => { if (!voice.enabled) { const a = $('announcer'); a.textContent = ''; a.textContent = text; } },
  });
  const hub = HubBridge.createBridge(window, scan, voice, {
    onSettings() { if (!voice.enabled) speech.cancel(); scanner.prefsChanged({ fromHub: true }); },
    onDisplay() { applyDisplay(); },
  });
  const scanner = ScanCore.createScanner({
    prefs: scan,
    now: () => performance.now(),
    setTimer: (f, ms) => setTimeout(f, ms), clearTimer: id => clearTimeout(id),
    speak: (text, done) => speech.speak(text, done),
    say: text => speech.speak(text),
    render: drawHighlight,
    isHidden: () => document.hidden,
  });

  let scanCol = -1;
  function drawHighlight(s) {
    for (const el of document.querySelectorAll('.scan-hi, .scan-paused')) el.classList.remove('scan-hi', 'scan-paused');
    const item = s.items[s.index];
    if (item) { item.el.classList.add('scan-hi'); if (s.braked) item.el.classList.add('scan-paused'); }
    scanCol = item && item.col !== undefined ? item.col : -1;
    sendHighlight();
    $('scan-status').textContent = item ? item.label
      : s.parked ? 'Parked. Press Enter to start scanning.'
      : scan.mode === 'auto' ? 'Scanning' : 'Space to scan';
  }

  // ── Unity ─────────────────────────────────────────────────
  let unity = null, game = null, failed = null;
  let active = false;      // a match is being played this visit: only then are Unity's states saved
  let paused = false;
  function send(method, arg) { if (unity) { try { unity.SendMessage('GameController', method, arg === undefined ? '' : String(arg)); } catch (_) {} } }
  // The scan highlight, drawn on the board by Unity too, so the column is marked where the discs are.
  let lastSentHighlight = null;
  function sendHighlight() {
    const colour = getComputedStyle(document.documentElement).getPropertyValue('--highlight').trim() || '#c8402f';
    const msg = scanCol + '|' + colour;
    if (msg !== lastSentHighlight) { lastSentHighlight = msg; send('HighlightColumn', msg); }
  }

  window.inkUnityProgress = p => { $('load').textContent = 'Loading the board: ' + Math.round(p * 100) + '%'; };
  window.inkUnityFailed = error => {
    failed = error; $('load').textContent = 'The board could not be loaded.';
    if (current && current.id === 'main') showMain(null, true);
  };
  window.inkUnityReady = instance => {
    unity = instance; $('load').hidden = true;
    lastSentHighlight = null; sendHighlight();
    send('RequestState');
    if (current && current.id === 'main') showMain(null, true);
  };

  // Every change Unity makes arrives here.
  window.inkGameState = json => {
    const s = W.readState(json);
    if (!s) return;
    const before = game;
    game = s;
    if (!active) return;                 // Unity's fresh board on load, before the player starts
    if (s.ended) { active = false; store.remove('match'); send('SetPaused', '0'); showOver(); return; }
    const save = W.toSave(s);                        // offered only at the start of your turn
    if (save) store.write('match', save);
    if (!s.playerTurn) armed = 'plain';
    $('status').textContent = s.message;
    if (waiting) { waiting = false; armed = 'plain'; showPlay({ say: s.message }); return; }   // a new or restored game opens the board
    if (!current || !['play', 'chips', 'target', 'line'].includes(current.id)) return;   // in the menu: the status line keeps up quietly
    const firstOfTurn = s.playerTurn && (!before || !before.playerTurn || (s.choices.length > 0) !== (before.choices.length > 0));
    if (firstOfTurn) showPlay({ say: s.message });
    else showPlay({ redraw: true, say: s.message });
  };
  let waiting = false;     // a new or restored game was asked for; its first state opens the board

  // ── The column choices: seven buttons under the board, made once ──
  const columns = [];
  (function buildColumns() {
    for (let c = 0; c < W.COLS; c++) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'col'; b.textContent = c + 1;
      b.addEventListener('click', () => { if (!b.disabled) { scanner.stop(); play(c); } });
      $('columns').appendChild(b);
      columns.push({ el: b, item: { id: 'c' + c, col: c, label: 'Column ' + (c + 1), el: b, activate: () => play(c) } });
    }
  })();
  const yourTurn = () => active && !paused && !!game && game.playerTurn && !game.ended;
  // What the column buttons play: 'plain', a chip id, or 'seal'.
  let armed = 'plain';
  const kindName = k => k === 'seal' ? 'Seal' : (W.chipById(k) || { name: k }).name;
  function drawColumns() {
    const open = game ? W.columnsFor(game, armed) : [];
    for (let c = 0; c < W.COLS; c++) {
      const col = columns[c];
      col.el.disabled = !yourTurn() || game.choices.length > 0 || !open[c];
      let label = game ? W.columnLabel(game, c) : 'Column ' + (c + 1);
      if (armed !== 'plain' && game) label = open[c] ? (armed === 'seal' ? 'Seal column ' + (c + 1) : kindName(armed) + ' in column ' + (c + 1)) : 'Column ' + (c + 1) + ', not for ' + kindName(armed);
      col.el.setAttribute('aria-label', label);
      col.item.label = label;
    }
  }
  function play(c) {
    if (!yourTurn() || game.choices.length) return;
    const moves = W.movesFor(game, armed, c);
    if (!moves.length) return;
    if (moves.length > 1) { showTarget(c, moves); return; }     // a Chilli that can lock either side
    armed = 'plain';
    send('PlayMove', moves[0]);
  }

  // ── Screens ───────────────────────────────────────────────
  // show({id, title, paragraphs, choices: [{id, label, speak?, act, disabled?}], board, keepId, say, redraw, focusId, status})
  let current = null;
  function show(spec) {
    const fresh = !spec.redraw;
    current = spec;
    $('columns').hidden = !spec.board;
    $('score').hidden = !spec.board;
    if (spec.board && game) $('score').textContent = 'Lines: you ' + game.playerScore + ' · rival ' + game.rivalScore + ' · first to ' + W.TARGET;
    $('screen-title').textContent = spec.title;
    document.title = spec.title === 'Ink & Ember' ? spec.title : spec.title + ' · Ink & Ember';
    $('body').replaceChildren(...(spec.paragraphs || []).map(t => {
      const p = document.createElement('p');
      if (typeof t === 'string') p.textContent = t; else { p.textContent = t.text; p.className = t.className || ''; }
      return p;
    }));
    const box = $('choices');
    const side = spec.choices.map(c => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'btn'; b.textContent = c.label; b.disabled = !!c.disabled;
      b.addEventListener('click', () => { scanner.stop(); c.act(); });
      return { id: c.id, label: c.label, speak: c.speak, el: b, disabled: !!c.disabled, activate: () => c.act() };
    });
    box.replaceChildren(...side.map(i => i.el));
    box.classList.toggle('many', side.length > 7);
    box.style.gridTemplateRows = side.length > 7 ? 'repeat(' + Math.ceil(side.length / 2) + ', auto)' : '';
    if (spec.board) drawColumns();
    const items = (spec.board ? columns.map(col => ({ ...col.item, disabled: col.el.disabled })) : []).concat(side);
    if (spec.status !== undefined) $('status').textContent = spec.status;
    if (fresh) {
      if (document.activeElement !== $('screen-title')) $('screen-title').focus({ preventScroll: true });
      scanner.open(items, { keepId: spec.keepId ?? null, say: spec.say ?? null });
    } else {
      scanner.update(items, { focusId: spec.focusId ?? null, say: spec.say ?? null });
    }
  }

  let newArmed = false;
  function showMain(keepId = null, redraw = false, say = 'Ink and Ember. Main menu.') {
    if (!redraw) newArmed = false;
    const saved = savedMatch(), ready = !!unity;
    const choices = [];
    if (saved) choices.push({ id: 'continue', label: ready ? 'Continue game' : 'Continue game (loading…)', disabled: !ready, act: continueGame });
    choices.push({ id: 'new', label: !ready ? 'New game (loading…)' : newArmed ? 'New game: choose again to replace your saved game' : 'New game', disabled: !ready, act: () => {
      if (saved && !newArmed) { newArmed = true; showMain('new', true, 'New game replaces your saved game. Choose New game again to start, or anything else to keep it.'); return; }
      newGame();
    } });
    choices.push(
      { id: 'how', label: 'How to play', act: () => showHowTo(0, () => showMain('how')) },
      { id: 'settings', label: 'Settings', act: () => showSettings(() => showMain('settings')) },
      { id: 'exit', label: 'Exit game', act: exitGame },
    );
    const paras = ['A four-in-a-row duel at a neighbourhood food shop. Each four you make turns to stone and scores a line. First to two lines wins.'];
    if (failed) paras.push({ text: 'The board could not be loaded on this device. ' + failed, className: 'note' });
    else if (!ready) paras.push({ text: 'The board is loading. You can look at How to play and Settings meanwhile.', className: 'note' });
    if (saved) paras.push({ text: 'You have a game in progress against ' + saved.rivalName + ': lines, you ' + saved.playerScore + ', rival ' + saved.rivalScore + '.', className: 'note' });
    show({ id: 'main', title: 'Ink & Ember', paragraphs: paras, choices, keepId, redraw, focusId: redraw ? keepId : null, say: redraw && say === 'Ink and Ember. Main menu.' ? null : say });
  }

  // New game: choose who sits down opposite.
  function newGame(keepId = null) {
    const choices = W.RIVALS.map(r => ({ id: r.id, label: r.name, speak: r.name + '. ' + r.teaches, act: () => startGame(r.id) }));
    choices.push({ id: 'back', label: 'Back', act: () => showMain('new') });
    show({
      id: 'rivals', title: 'Choose a rival', keepId, say: 'Choose a rival.',
      paragraphs: W.RIVALS.map(r => r.name + ': ' + r.teaches),
      choices,
    });
  }
  let lastRival = 'regular';
  function startGame(id) { lastRival = id; active = true; paused = false; waiting = true; armed = 'plain'; send('ResetGame', id); }
  function continueGame() {
    const saved = savedMatch();
    if (!saved) { showMain(); return; }
    active = true; paused = false; waiting = true; armed = 'plain';
    lastRival = saved.save.split('~')[0];
    send('LoadState', saved.save);
  }

  function showPlay({ say = null, redraw = false } = {}) {
    const mine = yourTurn();
    if (mine && game.choices.length) { showLine(say); return; }
    const rival = game ? game.rivalName : 'The rival';
    const choices = [];
    const kinds = mine ? W.moveKinds(game) : new Set();
    if (mine && armed !== 'plain') choices.push({ id: 'cancel', label: 'Cancel ' + kindName(armed), act: () => { armed = 'plain'; showPlay({ redraw: true, say: 'Plain counter.' }); } });
    else if (mine && [...kinds].some(k => k !== 'plain')) choices.push({ id: 'chips', label: 'Use a chip or seal', act: () => showChips() });
    choices.push(
      { id: 'describe', label: 'Describe board', act: describeBoard },
      { id: 'repeat', label: 'Repeat last message', act: () => speech.speak(game ? game.message : '') },
      { id: 'menu', label: 'Menu', act: () => showPause() },
    );
    const paras = [];
    if (!mine) paras.push(rival + ' is thinking…');
    else if (armed === 'seal') paras.push('Choose a column holding one of your stones. It is locked for ' + rival + '\'s next turn.');
    else if (armed !== 'plain') paras.push('Choose a column for your ' + kindName(armed) + '. ' + W.chipById(armed).summary);
    else {
      paras.push('Choose a column to drop your counter. A four of your counters turns to stone and scores a line.');
      if (game.forcedColumn >= 0) paras.push({ text: 'Order up! You must play in column ' + (game.forcedColumn + 1) + ' this turn.', className: 'note' });
      else if (game.lockedColumn >= 0) paras.push({ text: 'Column ' + (game.lockedColumn + 1) + ' is locked for you this turn.', className: 'note' });
    }
    if (game) paras.push({ text: W.kitWords(game), className: 'note' });
    show({
      id: 'play', board: true, redraw, say, focusId: null,
      title: game && game.ended ? 'Match over' : !mine ? rival + '\'s turn' : armed === 'plain' ? 'Your turn' : 'Your turn: ' + kindName(armed),
      paragraphs: paras, choices,
    });
  }

  // Chips and the seal you can use now; ones you hold but can't use this turn are shown, off.
  function showChips() {
    const kinds = W.moveKinds(game);
    const choices = [];
    game.kitIds.forEach((id, i) => {
      const chip = W.chipById(id); if (!chip) return;
      const n = game.kitCharges[i] > 1 ? ' ×' + game.kitCharges[i] : '';
      choices.push({ id, label: chip.name + n + (kinds.has(id) ? '' : ' (not this turn)'), speak: chip.name + '. ' + chip.summary, disabled: !kinds.has(id), act: () => arm(id) });
    });
    if (game.seals > 0) choices.push({ id: 'seal', label: 'Seal a stone' + (kinds.has('seal') ? '' : ' (not this turn)'), speak: 'Seal a stone. Lock a column that holds one of your stones, for the rival\'s next turn. It uses your turn.', disabled: !kinds.has('seal'), act: () => arm('seal') });
    choices.push({ id: 'back', label: 'Back', act: () => showPlay() });
    show({ id: 'chips', title: 'Chips and seals', board: false, say: 'Chips and seals.', paragraphs: [W.kitWords(game)].concat(game.kitIds.map(id => W.chipById(id)).filter(Boolean).map(c => c.name + ': ' + c.summary)), choices });
  }
  function arm(kind) { armed = kind; showPlay({ say: 'Choose a column for ' + (kind === 'seal' ? 'the seal' : 'your ' + kindName(kind)) + '.' }); }

  // A Chilli next to two open columns: which one to lock.
  function showTarget(c, moves) {
    const choices = moves.map(m => ({ id: 't' + W.targetOf(m), label: 'Lock column ' + (W.targetOf(m) + 1), act: () => { armed = 'plain'; send('PlayMove', m); } }));
    choices.push({ id: 'back', label: 'Back', act: () => showPlay() });
    show({ id: 'target', title: 'Chilli in column ' + (c + 1), board: true, say: 'Which column should the Chilli lock?', paragraphs: ['Which column should the Chilli lock for ' + game.rivalName + '\'s next turn?'], choices });
  }

  // Five or more in a row: you choose which four turn to stone. The others stay live.
  function showLine(say) {
    const choices = game.choices.map((words, i) => ({ id: 'l' + i, label: 'Stone ' + words, act: () => send('PlayMove', 'choose|' + i) }));
    choices.push({ id: 'describe', label: 'Describe board', act: describeBoard });
    show({
      id: 'line', title: 'Choose your line', board: true, say: say || 'Choose which four turn to stone.',
      paragraphs: ['You have more than four in a row. Choose which four turn to stone and score. The rest stay live, and can still make another line.'],
      choices,
    });
  }

  // The whole board in words. The scan holds until it has been read.
  function describeBoard() {
    if (!game) return;
    const words = W.boardWords(game) + (game.ended ? '' : yourTurn() ? ' Your turn.' : ' The rival\'s turn.');
    $('status').textContent = words;
    scanner.hold();
    speech.speak(words, () => scanner.release());
  }

  function showOver() {
    const said = game.message;
    const title = game.winner === 1 ? 'You win!' : game.winner === 2 ? game.rivalName + ' wins' : 'A draw';
    show({
      id: 'over', board: true, title, say: said, status: said,
      paragraphs: [said, 'Lines: you ' + game.playerScore + ', rival ' + game.rivalScore + '.'],
      choices: [
        { id: 'again', label: 'Play again', act: () => startGame(lastRival) },
        { id: 'other', label: 'Choose another rival', act: () => newGame() },
        { id: 'describe', label: 'Describe board', act: describeBoard },
        { id: 'main', label: 'Main menu', act: () => showMain() },
      ],
    });
  }

  function showPause(keepId = null) {
    paused = true; send('SetPaused', '1');
    const resume = () => { paused = false; send('SetPaused', '0'); showPlay({ say: 'Back to the game. ' + (game && game.playerTurn ? 'Your turn.' : 'The rival\'s turn.') }); };
    show({
      id: 'pause', title: 'Paused', keepId, say: keepId ? null : 'Paused.',
      paragraphs: ['The game is paused, and the rival waits. It is saved after every move.'],
      choices: [
        { id: 'resume', label: 'Resume', act: resume },
        { id: 'review', label: 'Review a column', act: () => showReview(null) },
        { id: 'how', label: 'How to play', act: () => showHowTo(0, () => showPause('how')) },
        { id: 'settings', label: 'Settings', act: () => showSettings(() => showPause('settings')) },
        { id: 'main', label: 'Main menu', act: () => showMain('continue') },
        { id: 'exit', label: 'Exit game', act: exitGame },
      ],
    });
  }

  // One column at a time, read from the bottom up. Back returns to the pause menu.
  function showReview(keepId, said = null) {
    const choices = [];
    for (let c = 0; c < W.COLS; c++) choices.push({ id: 'r' + c, label: 'Column ' + (c + 1), act: () => {
      const words = W.columnWords(game, c);
      showReview('r' + c, words);
    } });
    choices.push({ id: 'back', label: 'Back', act: () => showPause('review') });
    show({
      id: 'review', title: 'Review a column', redraw: !!keepId, keepId, focusId: keepId, say: said || (keepId ? null : 'Review a column.'),
      paragraphs: [said || 'Choose a column to hear it from the bottom up.', W.scoreWords(game)],
      choices,
    });
  }

  // ── Settings ──────────────────────────────────────────────
  let settingsBack = null;
  function showSettings(back = null, keepId = null, say = null) {
    const redraw = !back;
    if (back) settingsBack = back;
    const again = (id, said) => showSettings(null, id, said);
    const voices = speech.voices(), cv = speech.currentVoice();
    const secs = Math.min(5, Math.max(1, Math.round(scan.interval / 1000)));
    const choices = [
      { id: 'auto', label: 'Auto scan: ' + (scan.mode === 'auto' ? 'On — one switch' : 'Off — two switches'), act: () => {
        scan.mode = scan.mode === 'auto' ? 'manual' : 'auto'; savePrefs(); hub.tellScan({ autoScan: scan.mode === 'auto' }); scanner.prefsChanged();
        again('auto', scan.mode === 'auto' ? 'Auto scan on. One switch. The highlight moves by itself; Enter chooses.' : 'Auto scan off. Two switches. Space moves the highlight; Enter chooses.');
      } },
      { id: 'speed', label: 'Scan speed: ' + secs + (secs === 1 ? ' second' : ' seconds'), act: () => {
        const next = secs % 5 + 1; scan.interval = next * 1000; savePrefs(); hub.tellScan({ scanInterval: scan.interval });
        again('speed', 'Scan speed ' + next + (next === 1 ? ' second' : ' seconds'));
      } },
      { id: 'tts', label: 'Speech: ' + (voice.enabled ? 'On' : 'Off'), act: () => {
        voice.enabled = !voice.enabled; if (!voice.enabled) speech.cancel(); savePrefs(); hub.tellVoice({ ttsEnabled: voice.enabled });
        again('tts', voice.enabled ? 'Speech on' : 'Speech off');
      } },
      { id: 'voice', label: 'Voice: ' + (cv ? cv.name : 'system default'), act: () => {
        if (voices.length < 2) { again('voice', 'No other voices on this device'); return; }
        const i = (Math.max(0, voices.indexOf(cv)) + 1) % voices.length;
        voice.voiceName = voices[i].name; voice.voiceIndex = i; savePrefs();
        hub.tellVoice({ voiceName: voice.voiceName, voiceIndex: i });
        again('voice', 'Voice: ' + voice.voiceName);
      } },
      { id: 'contrast', label: 'Contrast: ' + (highContrast() ? 'High' : 'Standard'), act: () => {
        display.contrast = !highContrast(); saveDisplay(); again('contrast', highContrast() ? 'High contrast on' : 'Standard contrast');
      } },
      { id: 'text', label: 'Text size: ' + (largeText() ? 'Large' : 'Standard'), act: () => {
        display.text = largeText() ? 'standard' : 'large'; saveDisplay(); again('text', largeText() ? 'Large text on' : 'Standard text size');
      } },
      { id: 'print', label: 'Headings: ' + (display.print ? 'Clear print' : 'Handwritten'), act: () => {
        display.print = !display.print; saveDisplay(); again('print', display.print ? 'Clear print headings' : 'Handwritten headings');
      } },
      { id: 'back', label: 'Back', act: () => settingsBack() },
    ];
    const notes = [];
    if (hub.embedded) notes.push({ text: 'Auto scan, scan speed, speech and voice are shared with the hub. Parking, the brake and Wait for Speech are in the hub\'s own settings.', className: 'note' });
    show({ id: 'settings', title: 'Settings', paragraphs: notes, choices, redraw, keepId, focusId: keepId, say: say ?? (redraw ? null : 'Settings') });
  }

  // ── How to play ───────────────────────────────────────────
  const HOW = [
    ['The aim', ['Drop counters into the seven columns. They fall to the lowest empty space.', 'Make four of your counters in a row, across, up or diagonally, to score a line. First to two lines wins.']],
    ['Stone', ['A scoring four turns to stone. Stones stay on the board, but they can\'t be part of another line.', 'If the board fills up, whoever has more lines wins. Equal lines is a draw.']],
    ['Chips and seals', ['Some counters are chips with a one-off effect: Chilli and Spark lock a column, Gong forces the next move, Steamer turns into yours a turn later, and Ember brings one of your stones back to life.', 'Choose Use a chip or seal, pick one, then pick its column. A seal locks a column that holds one of your stones, and uses your turn.']],
    ['Your switches', ['One switch: the highlight moves by itself. Press Enter to choose. Space pauses the highlight, if the brake is on.', 'Two switches: Space moves the highlight and Enter chooses.']],
    ['Reading the board', ['Your counters are dark ink circles; the rival\'s are red. Stones are square.', 'Describe board reads every column from the bottom up. Menu, then Review a column, reads one column at a time.']],
  ];
  function showHowTo(page, back, turned = false) {
    const [title, paras] = HOW[page], next = (page + 1) % HOW.length;
    const read = title + '. ' + paras.join(' ');
    show({
      id: 'how', title: 'How to play: ' + title, paragraphs: paras, keepId: turned ? 'next' : null, say: read,
      status: 'Page ' + (page + 1) + ' of ' + HOW.length,
      choices: [
        { id: 'next', label: 'Next page: ' + HOW[next][0], act: () => showHowTo(next, back, true) },
        { id: 'read', label: 'Read this page', act: () => speech.speak(read) },
        { id: 'back', label: 'Back', act: back },
      ],
    });
  }

  // ── Exit ──────────────────────────────────────────────────
  function exitGame() {
    scanner.stop(); speech.cancel(); send('SetPaused', '1');
    if (hub.embedded) { hub.exit(); return; }
    const said = savedMatch() ? 'Game closed. Your game is saved. You can close this tab now.' : 'Game closed. You can close this tab now.';
    show({ id: 'closed', title: 'Game closed', paragraphs: [said], say: said, choices: [{ id: 'menu', label: 'Back to main menu', act: () => showMain() }] });
  }

  // ── Input ─────────────────────────────────────────────────
  // Capture phase, so the keys reach the scanner even when the Unity canvas has focus.
  document.addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (scanner.keyDown(e.code, e.repeat)) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  document.addEventListener('keyup', e => { if (scanner.keyUp(e.code)) { e.preventDefault(); e.stopPropagation(); } }, true);
  window.addEventListener('blur', () => scanner.clearKeys());
  document.addEventListener('visibilitychange', () => { if (document.hidden) speech.cancel(); else hub.request(); scanner.visibility(); });
  // Tab users: the scan highlight follows keyboard focus, so Enter chooses the button they're on.
  document.addEventListener('focusin', e => {
    if (!current || !e.target.matches || !e.target.matches('.btn:focus-visible, .col:focus-visible')) return;
    const col = columns.findIndex(c => c.el === e.target);
    if (col >= 0) { scanner.focusItem('c' + col); return; }
    const i = [...$('choices').children].indexOf(e.target);
    if (i >= 0) scanner.focusItem(current.choices[i].id);
  });

  hub.start();
  applyDisplay();
  showMain();
})();
