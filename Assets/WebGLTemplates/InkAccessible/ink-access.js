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
    send('SetReducedMotion', reducedMotion() ? '1' : '0');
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

  let scanSpots = [];
  function drawHighlight(s) {
    for (const el of document.querySelectorAll('.scan-hi, .scan-paused')) el.classList.remove('scan-hi', 'scan-paused');
    const item = s.items[s.index];
    if (item) { item.el.classList.add('scan-hi'); if (s.braked) item.el.classList.add('scan-paused'); }
    scanSpots = item && item.spots ? item.spots : [];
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
  // The scan highlight, drawn on the board by Unity too, so the spots are marked where the counters are.
  let lastSentHighlight = null;
  function sendHighlight() {
    const colour = getComputedStyle(document.documentElement).getPropertyValue('--highlight').trim() || '#c8402f';
    const msg = (scanSpots.length ? scanSpots.join(',') : '-1') + '|' + colour;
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
    send('SetReducedMotion', reducedMotion() ? '1' : '0');
    send('RequestState');
    if (current && current.id === 'main') showMain(null, true);
  };

  // Every change Unity makes arrives here.
  window.inkGameState = json => {
    const s = W.readState(json);
    if (!s) return;
    const before = game;
    game = s;
    buildSpots();
    if (!active) return;                 // Unity's fresh board on load, before the player starts
    if (s.ended) { active = false; store.remove('match'); send('SetPaused', '0'); showOver(); return; }
    const save = W.toSave(s);                        // offered only at the start of your turn
    if (save) store.write('match', save);
    if (!s.playerTurn) { armed = 'plain'; pickRow = -1; }
    $('status').textContent = s.message;
    if (waiting) { waiting = false; armed = 'plain'; showPlay({ say: s.message }); return; }   // a new or restored game opens the board
    if (!current || !['play', 'chips', 'target', 'line'].includes(current.id)) return;   // in the menu: the status line keeps up quietly
    const firstOfTurn = s.playerTurn && (!before || !before.playerTurn || (s.choices.length > 0) !== (before.choices.length > 0));
    if (firstOfTurn) showPlay({ say: s.message });
    else showPlay({ redraw: true, say: s.message });
  };
  let waiting = false;     // a new or restored game was asked for; its first state opens the board

  // ── The spot choices under the board ──────────────────────
  // The flat board: one button per column. A tower: a grid of spots, row A (the front) at the bottom.
  // Switch scanning on a tower goes row then spot: first the rows, then the spots in the chosen row.
  let spots = [], rowItems = [], spotShape = '', pickRow = -1;
  const letter = y => String.fromCharCode(65 + y);
  const tower = () => !!game && W.isTower(game);
  function buildSpots() {
    const sh = game ? W.shape(game) : { spots: W.COLS, rows: W.ROWS, width: W.COLS, depth: 1 };
    const key = sh.width + 'x' + sh.depth;
    if (key === spotShape) return;
    spotShape = key; pickRow = -1; spots = []; rowItems = [];
    const box = $('columns'), rows = [];
    box.classList.toggle('tower', sh.depth > 1);
    box.style.setProperty('--width', sh.width);
    $('stage').style.setProperty('--controls', (sh.depth > 1 ? sh.depth * 50 + 8 : 74) + 'px');
    box.setAttribute('aria-label', sh.depth > 1 ? 'Choose a spot' : 'Choose a column');
    for (let y = 0; y < sh.depth; y++) {
      const row = document.createElement('div');
      row.className = 'spot-row';
      if (sh.depth > 1) { row.setAttribute('role', 'group'); row.setAttribute('aria-label', 'Row ' + letter(y)); }
      const inRow = [];
      for (let x = 0; x < sh.width; x++) {
        const c = y * sh.width + x;
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'col'; b.textContent = sh.depth > 1 ? letter(y) + (x + 1) : c + 1;
        b.addEventListener('click', () => { if (!b.disabled) { scanner.stop(); play(c); } });
        row.appendChild(b);
        spots[c] = { el: b, item: { id: 'c' + c, col: c, spots: [c], label: sh.depth > 1 ? letter(y) + (x + 1) : 'Column ' + (c + 1), el: b, activate: () => play(c) } };
        inRow.push(c);
      }
      rows.push(row);
      rowItems[y] = { id: 'row' + y, spots: inRow, label: 'Row ' + letter(y), el: row, activate: () => openRow(y) };
    }
    box.replaceChildren(...rows.reverse());
  }
  function openRow(y) {
    pickRow = y;
    const first = rowItems[y].spots.find(c => !spots[c].el.disabled);
    showPlay({ redraw: true, focusId: first !== undefined ? 'c' + first : null, say: 'Row ' + letter(y) });
  }
  // What the scanner steps through on the board, before the choices beside it.
  function boardItems() {
    const item = sp => ({ ...sp.item, disabled: sp.el.disabled });
    if (!tower()) return spots.map(item);
    if (pickRow >= 0) return rowItems[pickRow].spots.map(c => item(spots[c]));
    return rowItems.map(r => ({ ...r, disabled: r.spots.every(c => spots[c].el.disabled) }));
  }
  const yourTurn = () => active && !paused && !!game && game.playerTurn && !game.ended;
  // What the spot buttons play: 'plain', a chip id, or 'seal'.
  let armed = 'plain';
  const kindName = k => k === 'seal' ? 'Seal' : (W.chipById(k) || { name: k }).name;
  function drawColumns() {
    const open = game ? W.columnsFor(game, armed) : [];
    spots.forEach((sp, c) => {
      sp.el.disabled = !yourTurn() || game.choices.length > 0 || !open[c];
      let label = game ? W.columnLabel(game, c) : 'Column ' + (c + 1);
      if (armed !== 'plain' && game) {
        const where = W.spotWord(game, c);
        label = open[c] ? (armed === 'seal' ? 'Seal ' + where : kindName(armed) + ' in ' + where) : W.spotName(game, c) + ', not for ' + kindName(armed);
      }
      sp.el.setAttribute('aria-label', label);
      sp.item.label = label;
    });
  }
  function play(c) {
    if (!yourTurn() || game.choices.length) return;
    const moves = W.movesFor(game, armed, c);
    if (!moves.length) return;
    if (moves.length > 1) { showTarget(c, moves); return; }     // a Chilli that can lock more than one neighbour
    armed = 'plain'; pickRow = -1;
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
    if (spec.board && game) $('score').textContent = 'Lines: you ' + game.playerScore + ' · rival ' + game.rivalScore + ' · first to ' + game.target;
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
    const items = (spec.board ? boardItems() : []).concat(side);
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
    const paras = ['A four-in-a-row duel at a neighbourhood food shop, played on a tower of bamboo steamers. Each four you make turns to stone and scores a line.'];
    if (failed) paras.push({ text: 'The board could not be loaded on this device. ' + failed, className: 'note' });
    else if (!ready) paras.push({ text: 'The board is loading. You can look at How to play and Settings meanwhile.', className: 'note' });
    if (saved) paras.push({ text: 'You have a game in progress against ' + saved.rivalName + ': lines, you ' + saved.playerScore + ', rival ' + saved.rivalScore + '.', className: 'note' });
    show({ id: 'main', title: 'Ink & Ember', paragraphs: paras, choices, keepId, redraw, focusId: redraw ? keepId : null, say: redraw && say === 'Ink and Ember. Main menu.' ? null : say });
  }

  // New game: choose who sits down opposite, then the board.
  function newGame(keepId = null) {
    const choices = W.RIVALS.map(r => ({ id: r.id, label: r.name, speak: r.name + '. ' + r.teaches, act: () => chooseBoard(r.id) }));
    choices.push({ id: 'back', label: 'Back', act: () => showMain('new') });
    show({
      id: 'rivals', title: 'Choose a rival', keepId, say: 'Choose a rival.',
      paragraphs: W.RIVALS.map(r => r.name + ': ' + r.teaches),
      choices,
    });
  }
  let lastRival = 'regular', lastBoard = 'tower4';
  function chooseBoard(rivalId) {
    const choices = W.BOARDS.map(b => ({ id: b.id, label: b.name, speak: b.name + '. ' + b.detail, act: () => startGame(rivalId, b.id) }));
    choices.push({ id: 'back', label: 'Back', act: () => newGame(rivalId) });
    show({
      id: 'boards', title: 'Choose a board', keepId: lastBoard, say: 'Choose a board.',
      paragraphs: W.BOARDS.map(b => b.name + ': ' + b.detail),
      choices,
    });
  }
  function startGame(id, board = lastBoard) {
    lastRival = id; lastBoard = board; active = true; paused = false; waiting = true; armed = 'plain'; pickRow = -1;
    send('ResetGame', id + '|' + board);
  }
  function continueGame() {
    const saved = savedMatch();
    if (!saved) { showMain(); return; }
    active = true; paused = false; waiting = true; armed = 'plain'; pickRow = -1;
    lastRival = saved.save.split('~')[0];
    send('LoadState', saved.save);
  }

  function showPlay({ say = null, redraw = false, focusId = null } = {}) {
    const mine = yourTurn();
    if (mine && game.choices.length) { showLine(say); return; }
    const rival = game ? game.rivalName : 'The rival';
    const choices = [];
    const kinds = mine ? W.moveKinds(game) : new Set();
    if (mine && tower() && pickRow >= 0) choices.push({ id: 'rows', label: 'Other rows', act: () => { const y = pickRow; pickRow = -1; showPlay({ redraw: true, focusId: 'row' + y, say: 'Rows.' }); } });
    if (mine && armed !== 'plain') choices.push({ id: 'cancel', label: 'Cancel ' + kindName(armed), act: () => { armed = 'plain'; pickRow = -1; showPlay({ redraw: true, say: 'Plain counter.' }); } });
    else if (mine && [...kinds].some(k => k !== 'plain')) choices.push({ id: 'chips', label: 'Use a chip or seal', act: () => showChips() });
    if (mine) choices.push({ id: 'hints', label: 'Lines to watch', act: readHints });
    if (tower()) choices.push({ id: 'view', label: 'Turn the tower', act: () => showView() });
    choices.push(
      { id: 'describe', label: 'Describe board', act: describeBoard },
      { id: 'repeat', label: 'Repeat last message', act: () => speech.speak(game ? game.message : '') },
      { id: 'menu', label: 'Menu', act: () => showPause() },
    );
    const paras = [];
    if (!mine) paras.push(rival + ' is thinking…');
    else if (armed === 'seal') paras.push('Choose a ' + W.chooseWord(game) + ' holding one of your stones. It is locked for ' + rival + '\'s next turn.');
    else if (armed !== 'plain') paras.push('Choose a ' + W.chooseWord(game) + ' for your ' + kindName(armed) + '. ' + W.chipById(armed).summary);
    else {
      paras.push(tower()
        ? 'Choose a spot to drop your counter: it falls to the lowest empty tray. Fours count in any direction: across a tray, up a stack, or through the tower.'
        : 'Choose a column to drop your counter. A four of your counters turns to stone and scores a line.');
      if (game.forcedColumn >= 0) paras.push({ text: 'Order up! You must play in ' + W.spotWord(game, game.forcedColumn) + ' this turn.', className: 'note' });
      else if (game.lockedColumn >= 0) paras.push({ text: W.spotName(game, game.lockedColumn) + ' is locked for you this turn.', className: 'note' });
    }
    if (game) paras.push({ text: W.kitWords(game), className: 'note' });
    show({
      id: 'play', board: true, redraw, say, focusId,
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
  function arm(kind) { armed = kind; pickRow = -1; showPlay({ say: 'Choose a ' + W.chooseWord(game) + ' for ' + (kind === 'seal' ? 'the seal' : 'your ' + kindName(kind)) + '.' }); }

  // A Chilli next to more than one open spot: which one to lock.
  function showTarget(c, moves) {
    const choices = moves.map(m => ({ id: 't' + W.targetOf(m), label: 'Lock ' + W.spotWord(game, W.targetOf(m)), act: () => { armed = 'plain'; pickRow = -1; send('PlayMove', m); } }));
    choices.push({ id: 'back', label: 'Back', act: () => showPlay() });
    const what = W.chooseWord(game);
    show({ id: 'target', title: 'Chilli in ' + W.spotWord(game, c), board: false, say: 'Which ' + what + ' should the Chilli lock?', paragraphs: ['Which ' + what + ' should the Chilli lock for ' + game.rivalName + '\'s next turn?'], choices });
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

  // Words read out while the scan holds until they have been read.
  function readOut(words) {
    $('status').textContent = words;
    scanner.hold();
    speech.speak(words, () => scanner.release());
  }
  // The whole board in words.
  function describeBoard() {
    if (!game) return;
    readOut(W.boardWords(game) + (game.ended ? '' : yourTurn() ? ' Your turn.' : ' The rival\'s turn.'));
  }
  function readHints() { if (game) readOut(W.hintWords(game)); }

  // Turning the tower, or laying its trays out side by side.
  function showView(keepId = null, said = null) {
    const trays = game && game.view === 'trays';
    const again = (id, msg) => setTimeout(() => showView(id, msg), 60);   // after Unity reports the new view
    show({
      id: 'view', title: 'Turn the tower', keepId, redraw: !!keepId, focusId: keepId, say: said || (keepId ? null : 'Turn the tower.'),
      paragraphs: [trays ? 'The trays are laid out side by side, seen from above: tray 1 first, row A at the bottom of each.' : 'Turn the tower a quarter at a time to see behind it, or lay the trays out side by side.'],
      choices: [
        { id: 'left', label: 'Turn left', disabled: trays, act: () => { send('TurnView', 'left'); again('left', 'Turned left.'); } },
        { id: 'right', label: 'Turn right', disabled: trays, act: () => { send('TurnView', 'right'); again('right', 'Turned right.'); } },
        { id: 'layout', label: trays ? 'Show the tower' : 'Trays side by side', act: () => { send('SetView', trays ? 'tower' : 'trays'); again('layout', trays ? 'The tower.' : 'Trays side by side.'); } },
        { id: 'back', label: 'Back to the game', act: () => showPlay({ say: 'Back to the game.' }) },
      ],
    });
  }

  function showOver() {
    const said = game.message;
    const title = game.winner === 1 ? 'You win!' : game.winner === 2 ? game.rivalName + ' wins' : 'A draw';
    show({
      id: 'over', board: true, title, say: said, status: said,
      paragraphs: [said, 'Lines: you ' + game.playerScore + ', rival ' + game.rivalScore + '.'],
      choices: [
        { id: 'again', label: 'Play again', act: () => startGame(lastRival, lastBoard) },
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
        { id: 'review', label: tower() ? 'Review the tower' : 'Review a column', act: () => showReview(null) },
        { id: 'how', label: 'How to play', act: () => showHowTo(0, () => showPause('how')) },
        { id: 'settings', label: 'Settings', act: () => showSettings(() => showPause('settings')) },
        { id: 'main', label: 'Main menu', act: () => showMain('continue') },
        { id: 'exit', label: 'Exit game', act: exitGame },
      ],
    });
  }

  // One column (or a tower's tray or stack) at a time. Back returns to the pause menu.
  function showReview(keepId, said = null, row = -1) {
    const choices = [];
    const again = (id, words, r = row) => showReview(id, words, r);
    if (!tower()) {
      for (let c = 0; c < game.columns; c++) choices.push({ id: 'r' + c, label: 'Column ' + (c + 1), act: () => again('r' + c, W.columnWords(game, c)) });
    } else if (row < 0) {
      for (let z = 0; z < game.rows; z++) choices.push({ id: 't' + z, label: 'Tray ' + (z + 1), act: () => again('t' + z, W.trayWords(game, z)) });
      for (let y = 0; y < game.depth; y++) choices.push({ id: 's' + y, label: 'Stacks in row ' + letter(y), act: () => showReview('k' + y * game.width, 'Stacks in row ' + letter(y) + '.', y) });
    } else {
      for (let x = 0; x < game.width; x++) {
        const c = row * game.width + x;
        choices.push({ id: 'k' + c, label: 'Stack ' + W.spotCode(game, c), act: () => again('k' + c, W.columnWords(game, c)) });
      }
      choices.push({ id: 'up', label: 'Other trays and rows', act: () => showReview('s' + row, null, -1) });
    }
    choices.push({ id: 'back', label: 'Back', act: () => showPause('review') });
    const what = tower() ? 'Choose a tray to hear it, or a row to hear its stacks from the bottom up.' : 'Choose a column to hear it from the bottom up.';
    show({
      id: 'review', title: tower() ? 'Review the tower' : 'Review a column', redraw: !!keepId, keepId, focusId: keepId, say: said || (keepId ? null : tower() ? 'Review the tower.' : 'Review a column.'),
      paragraphs: [said || what, W.scoreWords(game)],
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
    ['The aim', ['Drop counters into the steamer tower. Each spot is a stack of trays: your counter falls to the lowest empty tray.', 'Make four of your counters in a line to score. Lines run across a tray, up a stack, or diagonally through the tower from tray to tray. First to the target wins: two lines, or three on the big tower.']],
    ['Stone', ['A scoring four turns to stone. Stones stay in the tower, but they can\'t be part of another line, so they block lines through them.', 'If the tower fills up, whoever has more lines wins. Equal lines is a draw.']],
    ['Naming spots', ['Spots are named like a map: a letter for the row, A at the front, and a number from the left. So B3 is the second row back, third from the left.', 'To choose a spot with switches, first choose its row, then the spot. Other rows takes you back to the rows.']],
    ['Seeing the tower', ['Turn the tower turns it a quarter at a time, or lays the trays out side by side.', 'Describe board reads the tower tray by tray. Lines to watch says where you can make a line, where the rival can, and where a counter would give one away.']],
    ['Chips and seals', ['Some counters are chips with a one-off effect: Chilli and Spark lock a spot, Gong forces the next move, Steamer turns into yours a turn later, and Ember brings one of your stones back to life.', 'Choose Use a chip or seal, pick one, then pick its spot. A seal locks a spot that holds one of your stones, and uses your turn.']],
    ['Your switches', ['One switch: the highlight moves by itself. Press Enter to choose. Space pauses the highlight, if the brake is on.', 'Two switches: Space moves the highlight and Enter chooses.']],
    ['The flat board', ['The flat board is classic four in a row with seven columns: a gentle start. Lines run across, up or diagonally.', 'Your counters are dark ink; the rival\'s are red. Stones are square and paler.']],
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
    const col = spots.findIndex(sp => sp && sp.el === e.target);
    if (col >= 0) { scanner.focusItem('c' + col); return; }
    const i = [...$('choices').children].indexOf(e.target);
    if (i >= 0) scanner.focusItem(current.choices[i].id);
  });

  hub.start();
  buildSpots();
  applyDisplay();
  showMain();
})();
