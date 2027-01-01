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
  const display = { contrast: null, text: null, print: false, sound: true };
  let chipsSeen = false;          // the Your two chips card, shown once before a first match with chips
  (function loadPrefs() {
    const p = store.read('prefs') || {};
    chipsSeen = p.chipsSeen === true;
    if (p.scan) Object.assign(scan, pick(p.scan, ['mode', 'interval', 'brake', 'parking', 'parkLoops', 'filter', 'wait']));
    if (p.voice) Object.assign(voice, pick(p.voice, ['enabled', 'voiceName', 'voiceIndex', 'rate', 'pitch', 'volume']));
    const d = store.read('display') || {};
    if ([true, false, null].includes(d.contrast)) display.contrast = d.contrast;
    if (['standard', 'large', null].includes(d.text)) display.text = d.text;
    if (typeof d.print === 'boolean') display.print = d.print;
    if (typeof d.sound === 'boolean') display.sound = d.sound;
  })();
  const Sound = window.InkSound || { wake() {}, play() {}, enabled: false };
  Sound.enabled = display.sound;
  const sfx = (kind, opts, delay) => { if (display.sound) Sound.play(kind, opts, delay); };
  // Browsers start sound only after a press.
  document.addEventListener('keydown', () => Sound.wake(), true);
  document.addEventListener('pointerdown', () => Sound.wake(), true);
  const record = (key, id) => { const set = store.read(key) || {}; if (set[id]) return false; set[id] = Date.now(); store.write(key, set); return true; };
  const has = (key, id) => !!(store.read(key) || {})[id];
  function pick(obj, keys) { const o = {}; for (const k of keys) if (obj[k] !== undefined) o[k] = obj[k]; return o; }
  function savePrefs() { store.write('prefs', { scan, voice, chipsSeen }); }
  const savedMatch = () => { const m = store.read('match'); return W.validSave(m) ? m : null; };
  const puzzleRuns = () => {
    const raw = store.read('puzzleRuns');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  };
  const savedPuzzle = id => {
    const m = puzzleRuns()[id]; return W.validPuzzleSave(m, id) ? m : null;
  };
  function keepPuzzle(id, value) {
    const runs = puzzleRuns();
    if (value) runs[id] = value; else delete runs[id];
    store.write('puzzleRuns', runs);
  }
  const movesLeft = n => n + (n === 1 ? ' move left' : ' moves left');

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
    announce: (text, { readerFallback } = {}) => { if (!voice.enabled || readerFallback) { const a = $('announcer'); a.textContent = ''; a.textContent = text; } },
  });
  function offlineSpeechNote() {
    if (!speech.isOffline()) return null;
    if (!voice.enabled) return 'Offline: speech is off; board descriptions remain available.';
    return speech.deviceVoice() ? 'Offline: using a device voice. Your saved voice is unchanged.' : 'Offline device speech unavailable. The text and screen-reader announcements remain available.';
  }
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

  let scanSpots = [], scanMark = '';
  // Choice layout can settle after the scanner opens (fonts, board and
  // phone rotation). Never replay a press or steal native keyboard focus.
  function revealChoice(el) {
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  }
  function revealCurrent() {
    revealChoice(document.querySelector('.scan-hi'));
  }
  window.addEventListener('resize', revealCurrent);
  if (document.fonts) document.fonts.ready.then(revealCurrent);
  function drawHighlight(s) {
    for (const el of document.querySelectorAll('.scan-hi, .scan-paused')) el.classList.remove('scan-hi', 'scan-paused');
    const item = s.items[s.index];
    if (item) { item.el.classList.add('scan-hi'); if (s.braked) item.el.classList.add('scan-paused'); revealChoice(item.el); }
    scanSpots = item && item.spots ? item.spots : [];
    scanMark = item && item.mark ? item.mark : '';
    sendHighlight();
    drawTrays();
    $('scan-status').textContent = item ? item.label
      : s.parked ? 'Parked. Press your switch to start scanning.'
      : scan.mode === 'auto' ? 'Waiting for highlight' : 'Press Next switch to scan';
  }

  // ── Unity ─────────────────────────────────────────────────
  let unity = null, game = null, failed = null, fallback = false;
  let active = false;      // a match is being played this visit: only then are Unity's states saved
  let paused = false, restoringPuzzle = null;
  function send(method, arg) { if (unity) { try { unity.SendMessage('GameController', method, arg === undefined ? '' : String(arg)); } catch (_) {} } }
  // The scan highlight, drawn on the board by Unity too, so the spots are marked where the counters are.
  let lastSentHighlight = null;
  function sendHighlight() {
    const colour = getComputedStyle(document.documentElement).getPropertyValue('--highlight').trim() || '#c8402f';
    // "spots|colour|label": Unity lights the spots and floats the label over them ("ROW B", "B3").
    const msg = (scanSpots.length ? scanSpots.join(',') : '-1') + '|' + colour + '|' + scanMark;
    if (msg !== lastSentHighlight) { lastSentHighlight = msg; send('HighlightColumn', msg); }
  }

  window.inkUnityProgress = p => { $('load').textContent = 'Loading the board: ' + Math.round(p * 100) + '%'; };
  window.inkUnityFailed = error => {
    failed = error; restoringPuzzle = null; $('load').textContent = 'The board could not be loaded.';
    const interrupted = !!unity; unity = null; active = false; waiting = false;
    if (interrupted) { showMain(); return; }
    if (current && current.id === 'main') showMain(null, true);
    if (current && current.id === 'puzzles') showPuzzles();
  };
  window.inkFallbackLoading = () => {
    $('load').textContent = 'Loading the 2D board…';
  };
  window.inkFallbackReady = instance => {
    fallback = true;
    $('app').classList.add('fallback');
    $('unity-canvas').hidden = true;
    window.inkUnityReady(instance);
  };
  window.inkUnityReady = instance => {
    unity = instance; failed = null; $('load').hidden = true;
    lastSentHighlight = null; sendHighlight();
    send('SetReducedMotion', reducedMotion() ? '1' : '0');
    send('RequestState');
    if (current && current.id === 'main') showMain(null, true);
    if (current && current.id === 'puzzles') showPuzzles();   // its list was greyed while the board loaded
  };

  // Every change Unity makes arrives here.
  window.inkGameState = json => {
    const s = W.readState(json);
    if (!s) return;
    if (restoringPuzzle && s.puzzleRestoreFailed) {
      const p = W.PUZZLES.find(p => p.id === restoringPuzzle);
      restoringPuzzle = null; active = false; waiting = false;
      showPuzzleSave(p, true); return;
    }
    if (restoringPuzzle && s.puzzle !== restoringPuzzle) return; // stale state from the previous game
    restoringPuzzle = null;
    const before = game;
    game = s;
    if (!active) return;                 // Unity's fresh board on load, before the player starts
    if (s.ended) {
      noticeChange(before, s); active = false;
      if (s.puzzle) keepPuzzle(s.puzzle, null); else store.remove('match');
      send('SetPaused', '0'); showOver(); return;
    }
    const puzzleSave = W.toPuzzleSave(s);           // stable puzzle turn only, separate from matches
    if (puzzleSave) keepPuzzle(s.puzzle, puzzleSave);
    const save = W.toSave(s);                       // offered only at the start of your turn
    if (save) store.write('match', save);
    if (!s.puzzle && s.save && s.playerTurn && history[history.length - 1] !== s.save) history.push(s.save);
    noticeChange(before, s);
    if (!s.playerTurn) armed = 'plain';
    $('status').textContent = s.message;
    if (before && before.owners.join() !== s.owners.join()) clearReadCard();   // a move was made: old words are stale
    if (current && current.board) { drawHud(); drawTrays(); }   // the seals and tray maps keep up on any board screen
    if (waiting) { waiting = false; armed = 'plain'; showPlay({ say: s.message }); return; }   // a new or restored game opens the board
    if (!current || !['play', 'row', 'target', 'line'].includes(current.id)) return;   // in the menu: the status line keeps up quietly
    const firstOfTurn = s.playerTurn && (!before || !before.playerTurn || (s.choices.length > 0) !== (before.choices.length > 0));
    if (firstOfTurn) showPlay({ say: s.message });
    else showPlay({ redraw: true, say: s.message });
  };
  let waiting = false;     // a new or restored game was asked for; its first state opens the board

  // ── Choosing where to play ──────────────────────────────
  // As in the other switch games' grid pickers: the choices list offers rows, a row offers its spots,
  // and each choice lights its place on the board with a floating label. The flat board offers its
  // seven columns directly.
  const letter = y => String.fromCharCode(65 + y);
  const tower = () => !!game && W.isTower(game);
  const twoPlayer = () => !!game && game.rival === 'friend';
  const inPuzzle = () => !!game && !!game.puzzle;
  // Who is to play, in words: "You", or Ink / Ember in a two-player game.
  const mover = () => twoPlayer() ? (game.turnSide === 2 ? 'Ember' : 'Ink') : 'You';
  const sideNames = () => twoPlayer() ? ['Ink', 'Ember'] : ['You', game ? game.rivalName : 'The rival'];
  const yourTurn = () => active && !paused && !!game && game.playerTurn && !game.ended;
  // What a spot choice plays: 'plain', a chip id, or 'seal'.
  let armed = 'plain';
  const kindName = k => k === 'seal' ? 'Seal' : (W.chipById(k) || { name: k }).name;
  const openSpots = () => game && yourTurn() && !game.choices.length ? W.columnsFor(game, armed) : [];
  function spotLabel(c) {
    if (armed === 'plain') return W.columnLabel(game, c);
    const open = openSpots();
    return open[c] ? (armed === 'seal' ? 'Seal ' : kindName(armed) + ' in ') + W.spotWord(game, c) : W.spotName(game, c) + ', not for ' + kindName(armed);
  }
  // The tray (or flat row) a counter dropped in spot c lands on, or -1 when the stack is full.
  function landingOf(c) {
    for (let z = 0; z < game.rows; z++) if (game.states[z * game.columns + c] === W.EMPTY) return z;
    return -1;
  }
  function spotChoice(c) {
    const open = openSpots()[c], z = landingOf(c);
    // big and sub: what the command bar paints (B3 over "floor 2"); the label is what's read and spoken.
    return { id: 'c' + c, label: spotLabel(c), spots: [c], places: true, mark: tower() ? W.spotCode(game, c) : 'COLUMN ' + (c + 1), disabled: !open, act: () => play(c),
      big: tower() ? W.spotCode(game, c) : String(c + 1), sub: !open ? (z < 0 ? 'full' : 'not now') : (tower() ? 'floor ' : 'row ') + (z + 1) };
  }
  // ── Your hand ─────────────────────────────────────────────
  // A tile for the plain counter, each chip and the seal. Choosing one readies it (choose it again, or
  // Plain, to put it back); the rows then count only the spots it can go. Scanning onto a tile lights
  // every spot it can go on the board.
  const GLYPHS = {
    plain: '<circle cx="24" cy="26" r="15" fill="currentColor"/>',
    sesame: '<circle cx="24" cy="26" r="15" fill="none" stroke="currentColor" stroke-width="3"/><g fill="currentColor"><ellipse cx="18" cy="22" rx="2" ry="3.4" transform="rotate(-30 18 22)"/><ellipse cx="28" cy="20" rx="2" ry="3.4" transform="rotate(25 28 20)"/><ellipse cx="24" cy="30" rx="2" ry="3.4"/><ellipse cx="31" cy="30" rx="2" ry="3.4" transform="rotate(40 31 30)"/><ellipse cx="17" cy="31" rx="2" ry="3.4" transform="rotate(-50 17 31)"/></g>',
    chilli: '<path d="M14 15c5-1 8 2 9 6 2 9 7 15 13 18-9 2-19-4-22-13-1-4-1-8 0-11z" fill="#c8432a" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><path d="M14 15c-1-4 1-7 4-8M18 13c2-3 6-3 8-1" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
    spark: '<path d="M24 6l4 13 13 2-11 7 4 14-10-9-10 9 4-14-11-7 13-2z" fill="#e0a22b" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/>',
    brush: '<path d="M33 7l6 6-14 16-6-6z" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><path d="M19 23c-6 1-9 6-9 15 7 0 12-3 15-9z" fill="currentColor"/>',
    gong: '<path d="M10 9h28" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><path d="M17 9v5M31 9v5" stroke="currentColor" stroke-width="2"/><circle cx="24" cy="28" r="13" fill="#d9a441" stroke="currentColor" stroke-width="2.4"/><circle cx="24" cy="28" r="5" fill="none" stroke="currentColor" stroke-width="2"/>',
    steamer: '<path d="M18 13c-3-3 3-5 0-8M24 14c-3-3 3-5 0-8M30 13c-3-3 3-5 0-8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M8 20h32v6H8zM10 26h28l-2 12H12z" fill="#c9a66b" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><path d="M15 29v6M21 29v6M27 29v6M33 29v6" stroke="currentColor" stroke-width="1.6"/>',
    ember: '<path d="M24 6c3 7 12 11 12 22a12 12 0 0 1-24 0c0-6 3-9 5-12 1 4 3 6 5 6-2-6 0-11 2-16z" fill="#d4502c" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><path d="M24 40c-4 0-6-3-5-7 1 2 3 3 4 2-1-3 1-6 3-8 1 4 4 6 3 9-1 2-3 4-5 4z" fill="#f2c14e"/>',
    seal: '<rect x="10" y="12" width="28" height="28" rx="3" fill="#b83a24" stroke="currentColor" stroke-width="2.2"/><path d="M17 20h14M24 20v13M17 33h14M18 26h12" stroke="#f3ead8" stroke-width="2.4" stroke-linecap="round"/>',
  };
  // Two chips each, Chilli and Spark (Unity deals them); no seals.
  const CHIPS_IN_PLAY = true;
  function handTiles() {
    if (!CHIPS_IN_PLAY || !game || !yourTurn() || game.choices.length) return [];
    const kinds = W.moveKinds(game), tiles = [];
    const tile = (kind, name, count, summary) => {
      const usable = kinds.has(kind), on = armed === kind;
      const open = W.columnsFor(game, kind), spots = open.map((o, c) => o ? c : -1).filter(c => c >= 0);
      const why = !usable ? 'not now' : on ? 'ready' : (W.chipById(kind) || {}).short || '';
      return { id: 'hand-' + kind, kind, name, count, why, glyph: GLYPHS[kind] || GLYPHS.plain, pressed: on, disabled: !usable,
        spots, mark: name.toUpperCase(),
        label: name + (count > 1 ? ' ×' + count : '') + (on ? ', ready' : !usable ? ', not this turn' : ''),
        speak: name + (count > 1 ? ', ' + count + ' left' : '') + (on ? ', ready. Choose it again to put it back.' : !usable ? ', not this turn.' : '. ' + summary + (kind === 'plain' ? '' : ' ' + spots.length + ' ' + W.chooseWord(game) + (spots.length === 1 ? '' : 's') + ' it can go.')),
        act: () => on && kind !== 'plain' ? ready('plain') : ready(kind) };
    };
    tiles.push(tile('plain', 'Plain', 0, 'An ordinary counter.'));
    game.kitIds.forEach((id, i) => { const c = W.chipById(id); if (c && game.kitCharges[i] > 0) tiles.push(tile(id, c.name, game.kitCharges[i], c.summary)); });
    if (game.seals > 0) tiles.push(tile('seal', 'Seal', game.seals, 'Locks a ' + W.chooseWord(game) + ' holding one of your stones for the rival\'s next turn. It uses your turn.'));
    return tiles.length > 1 ? tiles : [];                  // nothing but plain counters: no hand to show
  }
  // Ready a kind of counter, then go straight to where it can go.
  function ready(kind) {
    armed = kind;
    const where = placeChoices().find(c => !c.disabled);
    showPlay({ redraw: true, focusId: where ? where.id : null,
      say: kind === 'plain' ? 'Plain counter.' : kindName(kind) + ' ready. ' + ((W.chipById(kind) || {}).summary || '') + ' Choose a ' + (tower() ? 'row' : 'column') + '.' });
  }

  // The first level: rows of a tower, or the flat board's columns.
  function placeChoices() {
    if (!game) return [];
    if (!tower()) return [...Array(game.columns).keys()].map(spotChoice);
    const open = openSpots(), rows = [];
    for (let y = 0; y < game.depth; y++) {
      const inRow = [...Array(game.width).keys()].map(x => y * game.width + x);
      const n = inRow.filter(c => open[c]).length;
      rows.push({ id: 'row' + y, label: 'Row ' + letter(y) + (n === game.width ? '' : n ? ' (' + n + ' open)' : ' (none open)'),
        spots: inRow, mark: 'ROW ' + letter(y), disabled: !n, act: () => showRow(y), big: letter(y), sub: n ? n + ' open' : 'full' });
    }
    return rows;
  }
  // The second level: the spots in one row, front row A.
  function showRow(y, keepId = null) {
    const choices = [...Array(game.width).keys()].map(x => spotChoice(y * game.width + x));
    choices.push({ id: 'rows', label: 'Back to rows', act: () => showPlay({ keepId: 'row' + y, say: 'Rows.' }) });
    const first = choices.find(c => !c.disabled);
    show({
      id: 'row', board: true, title: 'Row ' + letter(y), say: 'Row ' + letter(y) + '.', keepId: keepId || (first ? first.id : null),
      paragraphs: ['Row ' + letter(y) + ', counting from the front. Choose a spot: your ' + (armed === 'plain' ? 'counter' : kindName(armed)) + ' falls to the lowest empty floor.'].concat(CHIPS_IN_PLAY ? [{ text: W.kitWords(game), className: 'note' }] : []),
      choices,
    });
  }

  function play(c) {
    if (!yourTurn() || game.choices.length) return;
    const moves = W.movesFor(game, armed, c);
    if (!moves.length) return;
    if (moves.length > 1) { showTarget(c, moves); return; }     // a Chilli that can lock more than one neighbour
    armed = 'plain';
    send('PlayMove', moves[0]);
  }

  // ── The painted HUD ───────────────────────────────────────
  // Seals for the score, top left. Decoration for sighted players: the score is also in #score.
  function drawHud() {
    $('seal-you').textContent = game.playerScore;
    $('seal-rival').textContent = game.rivalScore;
    $('seal-you-name').textContent = twoPlayer() ? 'INK' : 'YOU';
    $('seal-rival-name').textContent = twoPlayer() ? 'EMBER' : game.puzzle ? 'MONK' : 'RIVAL';
    $('hud-note').textContent = game.puzzle ? 'puzzle · ' + game.puzzleLeft + (game.puzzleLeft === 1 ? ' move left' : ' moves left')
      : 'first to ' + game.target + ' line' + (game.target === 1 ? '' : 's') + ' · ' + (twoPlayer() ? 'two players' : 'vs ' + game.rivalName);
  }
  // Tray by tray: each tray of the tower as a small ink map, lowest at the bottom left, row A at the
  // front. The spots the scan is on are ringed in every tray, and filled where a counter would land.
  // Hidden from screen readers: Describe board says the same in words.
  const KANJI = ['一', '二', '三', '四', '五', '六', '七', '八'];
  function drawTrays() {
    if (fallback) { $('trays').hidden = true; drawFallbackBoard(); return; }
    const box = $('trays');
    const on = !!current && current.board && tower() && !!game;
    box.hidden = !on;
    if (!on) return;
    const w = game.width, d = game.depth, n = game.rows, spots = game.columns;
    const cols = n <= 4 ? 2 : 3, rowsN = Math.ceil(n / cols);
    box.style.setProperty('--cols', cols);
    box.style.setProperty('--w', w);
    const lit = new Set(scanSpots), lands = new Map();
    for (const c of lit) lands.set(c, landingOf(c));
    const rowBand = scanSpots.length === w && scanSpots.every(c => Math.floor(c / w) === Math.floor(scanSpots[0] / w)) ? Math.floor(scanSpots[0] / w) : -1;
    const lastCell = game.lastColumn >= 0 && game.lastRow >= 0 ? game.lastRow * spots + game.lastColumn : -1;
    // Lines to watch, on the trays: the cell a counter would land in for each listed spot.
    const marks = new Map();
    if (hintsShown) for (const [list, cls] of [[game.gifts, 'gift'], [game.threats, 'threat'], [game.wins, 'win']])
      for (const c of list || []) { const z = landingOf(c); if (z >= 0) marks.set(z * spots + c, cls); }
    const canPlay = yourTurn() && !game.choices.length && ['play', 'row'].includes(current.id);
    box.classList.toggle('playable', canPlay);
    const open = openSpots();
    const maps = [];
    for (let r = rowsN - 1; r >= 0; r--) for (let k = 0; k < cols; k++) {
      const z = r * cols + k;
      if (z >= n) { maps.push('<div></div>'); continue; }
      let cells = '';
      for (let y = d - 1; y >= 0; y--) for (let x = 0; x < w; x++) {
        const c = y * w + x, i = z * spots + c, st = game.states[i], own = game.owners[i];
        const cls = ['cell'];
        if (st === W.EMPTY) cls.push('empty');
        else if (st === W.STONE || st === W.WALL) cls.push('stone', own === 1 ? 'you' : 'rival');
        else cls.push(st === W.STEAM ? 'steam' : own === 1 ? 'you' : 'rival');
        if (lit.has(c)) cls.push(lands.get(c) === z ? 'lands' : 'lit');
        if (i === lastCell) cls.push('last');
        if (marks.has(i)) cls.push(marks.get(i));
        // Where a click plays: the cell a counter in this spot would land in.
        const here = canPlay && open[c] && st === W.EMPTY && landingOf(c) === z;
        if (here) cls.push('here');
        cells += '<i class="' + cls.join(' ') + '"' + (here ? ' data-spot="' + c + '"' : '') + '></i>';
      }
      const band = rowBand >= 0 ? '<b class="band" style="--row:' + (d - 1 - rowBand) + '"></b>' : '';
      const letters = k === 0 ? '<span class="letters">' + [...Array(d).keys()].reverse().map(letter).map(t => '<em>' + t + '</em>').join('') + '</span>' : '';
      const numbers = r === 0 ? '<span class="numbers">' + [...Array(w).keys()].map(x => '<em>' + (x + 1) + '</em>').join('') + '</span>' : '';
      maps.push('<div class="tray"><p>Floor ' + (z + 1) + '</p><div class="map" style="--d:' + d + '"><span class="kanji">' + (KANJI[z] || '') + '</span>' + band + cells + letters + numbers + '</div></div>');
    }
    box.innerHTML = maps.join('');
  }

  // The 2D view is just another rendering of the engine's PublicState, never a second rules
  // engine. Keep the existing switch choices, move validation, hints, saves and speech.
  function drawFallbackBoard() {
    const box = $('board-2d');
    const visible = !!game && !!current && !!current.board;
    box.hidden = !visible;
    if (!visible) return;
    const isTower = tower(), floors = isTower ? game.rows : 1;
    const rows = isTower ? game.depth : game.rows;
    const lit = new Set(scanSpots), maps = [];
    const hint = new Map();
    if (hintsShown) for (const [spots, symbol] of [[game.gifts, '×'], [game.threats, '!'], [game.wins, '+']])
      for (const c of spots || []) hint.set(c, symbol);
    box.classList.toggle('flat', !isTower);
    box.style.setProperty('--floor-count', floors > 4 ? 3 : 2);
    for (let z = floors - 1; z >= 0; z--) {
      const floor = document.createElement('section');
      floor.className = 'flat-floor';
      const title = document.createElement('h2');
      title.textContent = isTower ? 'Floor ' + (z + 1) : 'Flat board';
      const grid = document.createElement('div');
      grid.className = 'flat-grid';
      grid.style.setProperty('--width', game.width);
      const add = (text, className, label) => {
        const d = document.createElement('span');
        d.className = className; d.textContent = text;
        if (label) d.title = label;
        grid.append(d); return d;
      };
      add('', 'flat-axis');
      for (let x = 0; x < game.width; x++) add(x + 1, 'flat-axis');
      for (let y = rows - 1; y >= 0; y--) {
        add(isTower ? letter(y) : y + 1, 'flat-axis');
        for (let x = 0; x < game.width; x++) {
          const c = isTower ? y * game.width + x : x;
          const level = isTower ? z : y, i = level * game.columns + c;
          const st = game.states[i], own = game.owners[i], chip = W.CHIPS[game.chips[i]];
          const landing = landingOf(c) === level;
          let symbol = st === W.EMPTY ? '·' : own === 1 ? 'I' : 'E';
          if (st === W.STEAM) symbol += '~';
          else if (st !== W.EMPTY && chip && chip.id !== 'plain') symbol += chip.name.slice(0, 1);
          if (landing && hint.has(c)) symbol = hint.get(c);
          const cls = ['flat-cell', st === W.EMPTY ? 'empty' : own === 1 ? 'ink' : 'ember'];
          if (st === W.STONE || st === W.WALL) cls.push('solid');
          if (lit.has(c)) cls.push(landing ? 'landing' : 'lit');
          if (landing && game.lockedColumn === c) cls.push('locked');
          if (i === game.lastRow * game.columns + game.lastColumn && game.lastColumn >= 0) cls.push('last');
          add(symbol, cls.join(' '), W.spotCode(game, c) + ', ' + (st === W.EMPTY ? 'empty' : (own === 1 ? 'Ink' : 'Ember') + (st === W.STONE ? ' stone' : ' counter') + (chip && chip.id !== 'plain' ? ', ' + chip.name : '')));
        }
      }
      floor.append(title, grid); maps.push(floor);
    }
    const legend = document.createElement('p');
    legend.className = 'flat-key';
    legend.textContent = (twoPlayer() ? 'I = Ink · E = Ember' : 'I = You (Ink) · E = Rival (Ember)') + ' · square = scored stone · C = Chilli · S = Spark · outlined cell = scan choice';
    box.replaceChildren(...maps, legend);
  }

  // A mouse or touch on a tray map: hovering a landing cell lights its spot in the tower, and a
  // click plays it. Switch and keyboard players choose through the command bar as before.
  $('trays').addEventListener('click', e => {
    const cell = e.target.closest('[data-spot]');
    if (cell) play(Number(cell.dataset.spot));
  });
  $('trays').addEventListener('pointerover', e => {
    const cell = e.target.closest('[data-spot]');
    if (!cell) return;
    const c = Number(cell.dataset.spot);
    send('HighlightColumn', c + '|' + (getComputedStyle(document.documentElement).getPropertyValue('--highlight').trim() || '#c8402f') + '|' + W.spotCode(game, c));
    lastSentHighlight = null;
  });
  $('trays').addEventListener('pointerleave', () => { lastSentHighlight = null; sendHighlight(); });

  // ── Screens ───────────────────────────────────────────────
  // show({id, title, paragraphs, choices: [{id, label, speak?, act, disabled?}], board, keepId, say, redraw, focusId, status})
  let current = null;
  // A move can't be undone in a puzzle, so a second press of the press that opened a screen must not
  // place a counter on the spot it opened on. Moving the highlight first shows the choice is meant.
  const SETTLE_MS = 700;
  let openedOn = null, openedAt = 0;
  function tooSoon(c) {
    if (!c.places || c.id !== openedOn || performance.now() - openedAt >= SETTLE_MS) return false;
    openedAt = performance.now();
    scanner.update(current.items, { focusId: c.id, say: c.speak || c.label });
    return true;
  }
  function show(spec) {
    const fresh = !spec.redraw;
    openedOn = (fresh ? spec.keepId : spec.focusId) ?? null; openedAt = performance.now();
    if (fresh) clearReadCard();
    current = spec;
    $('columns').hidden = true;
    $('score').hidden = !spec.board;
    if (spec.board && game) $('score').textContent = 'You ' + game.playerScore + ' · Rival ' + game.rivalScore + ' · first to ' + game.target;
    $('screen-title').textContent = spec.title;
    document.title = spec.title === 'Ink & Ember' ? spec.title : spec.title + ' · Ink & Ember';
    $('body').replaceChildren(...(spec.paragraphs || []).map(t => {
      const p = document.createElement('p');
      if (typeof t === 'string') p.textContent = t; else { p.textContent = t.text; p.className = t.className || ''; }
      return p;
    }));
    // On the board the screen is a painting with a HUD over it; anything else is a panel in the middle.
    $('app').classList.toggle('board', !!spec.board && !!game);
    $('app').classList.toggle('tower-board', !!spec.board && tower());
    if (spec.board && game) drawHud();
    drawFace(W.RIVALS.find(x => x.id === (game && game.puzzle ? 'chef' : lastRival)) || W.RIVALS[0]);
    const box = $('choices');
    const side = spec.choices.map(c => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = c.big ? 'btn pri' : 'btn'; b.textContent = c.label; b.disabled = !!c.disabled;
      if (c.big) { b.dataset.big = c.big; b.dataset.sub = c.sub || ''; }
      b.addEventListener('click', () => { scanner.stop(); c.act(); });
      return { id: c.id, label: c.label, speak: c.speak, spots: c.spots, mark: c.mark, el: b, disabled: !!c.disabled, activate: () => { if (!tooSoon(c)) c.act(); } };
    });
    box.replaceChildren(...side.map(i => i.el));
    box.classList.toggle('many', side.length > 10);
    box.style.gridTemplateRows = side.length > 10 ? 'repeat(' + Math.ceil(side.length / 2) + ', auto)' : '';
    const hand = (spec.hand || []).map(t => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'tile'; b.disabled = t.disabled;
      b.setAttribute('aria-pressed', t.pressed ? 'true' : 'false');
      b.setAttribute('aria-label', t.label);
      b.innerHTML = '<svg viewBox="0 0 48 48" aria-hidden="true">' + t.glyph + '</svg>';
      const name = document.createElement('span'); name.className = 'name'; name.textContent = t.name; b.append(name);
      if (t.count > 1) { const n = document.createElement('span'); n.className = 'count'; n.textContent = '×' + t.count; b.append(n); }
      if (t.why) { const w = document.createElement('span'); w.className = 'why'; w.textContent = t.why; b.append(w); }
      b.addEventListener('click', () => { scanner.stop(); t.act(); });
      return { id: t.id, label: t.label, speak: t.speak, spots: t.spots, mark: t.mark, el: b, disabled: t.disabled, activate: () => t.act() };
    });
    $('hand').replaceChildren(...hand.map(i => i.el));
    $('hand').hidden = !hand.length;
    $('app').classList.toggle('has-hand', !!spec.board && hand.length > 0);
    // Scan order: the places first (rows or columns), then your hand, then everything else.
    const lead = spec.lead || 0;
    const items = side.slice(0, lead).concat(hand, side.slice(lead));
    spec.items = items;
    drawTrays();
    if (spec.status !== undefined) $('status').textContent = spec.status;
    if (fresh) {
      if (document.activeElement !== $('screen-title')) $('screen-title').focus({ preventScroll: true });
      scanner.open(items, { keepId: spec.keepId ?? null, say: spec.say ?? null });
      // Opening a board can resize the controls during the same paint.
      if (window.requestAnimationFrame) window.requestAnimationFrame(revealCurrent);
    } else {
      scanner.update(items, { focusId: spec.focusId ?? null, say: spec.say ?? null });
    }
  }

  let newArmed = false;
  function showMain(keepId = null, redraw = false, say = 'Ink and Ember. Main menu.') {
    if (!redraw) newArmed = false;
    const saved = savedMatch(), ready = !!unity;
    const choices = [];
    const solved = W.PUZZLES.filter(p => has('puzzles', p.id)).length;
    choices.push({ id: 'puzzles', label: solved === 0 ? 'Puzzles: learn to play' : 'Puzzles · ' + solved + ' of ' + W.PUZZLES.length + ' solved', act: () => showPuzzles() });
    if (saved) choices.push({ id: 'continue', label: ready ? 'Continue game' : failed ? 'Continue game (unavailable)' : 'Continue game (loading…)', disabled: !ready, act: continueGame });
    const play = 'Play vs. Tea Room Staff';
    choices.push({ id: 'new', label: !ready ? play + (failed ? ' (unavailable)' : ' (loading…)') : newArmed ? play + ': choose again to replace your saved game' : play, disabled: !ready, act: () => {
      if (saved && !newArmed) { newArmed = true; showMain('new', true, 'A new game replaces your saved game. Choose ' + play + ' again to start, or anything else to keep it.'); return; }
      newGame();
    } });
    choices.push(
      { id: 'challenges', label: 'Achievements', act: () => showChallenges() },
      { id: 'how', label: 'How to play', act: () => showHowTo(0, () => showMain('how')) },
      { id: 'settings', label: 'Settings', act: () => showSettings(() => showMain('settings')) },
      { id: 'exit', label: 'Exit game', act: exitGame },
    );
    const paras = ['Four in a row, in three dimensions. Drop counters into a garden pagoda, floor by floor: every four you make turns to stone and scores a line.'];
    if (solved === 0) paras.push({ text: 'New here? The puzzles teach the game, and its two chips, one move at a time.', className: 'note' });
    if (failed) paras.push({ text: 'The board could not be loaded on this device. ' + failed, className: 'note' });
    else if (!ready) paras.push({ text: 'The board is loading. You can look at How to play and Settings meanwhile.', className: 'note' });
    else if (fallback) paras.push({ text: 'Using the 2D board. The same game and puzzles are available without 3D graphics.', className: 'note' });
    if (offlineSpeechNote()) paras.push({ text: offlineSpeechNote(), className: 'note' });
    if (saved) paras.push({ text: 'You have a game in progress against ' + saved.rivalName + ': lines, you ' + saved.playerScore + ', rival ' + saved.rivalScore + '.', className: 'note' });
    show({ id: 'main', title: 'Ink & Ember', paragraphs: paras, choices, keepId, redraw, focusId: redraw ? keepId : null, say: redraw && say === 'Ink and Ember. Main menu.' ? null : say });
  }

  // New game: choose who sits down opposite, then the board.
  function newGame(keepId = null) {
    const all = W.RIVALS.concat([W.FRIEND]);
    const choices = all.map(r => ({ id: r.id, label: r.name, speak: r.name + '. ' + r.teaches, act: () => chooseBoard(r.id) }));
    choices.push({ id: 'back', label: 'Back', act: () => showMain('new') });
    show({
      id: 'rivals', title: 'Choose your opponent', keepId, say: 'Choose your opponent from the tea room staff, or play a friend.',
      paragraphs: all.map(r => r.name + ': ' + r.teaches),
      choices,
    });
  }
  // Who starts: going first is an advantage, and changes which trays each side can claim.
  function chooseFirst(rivalId, board) {
    const friend = rivalId === 'friend', r = W.RIVALS.find(x => x.id === rivalId);
    const other = friend ? 'Ember' : r ? r.name : 'The rival';
    show({
      id: 'first', title: 'Who starts?', keepId: 'you', say: 'Who starts?',
      paragraphs: ['Going first is an advantage. Going second, you get to answer every move.'],
      choices: [
        { id: 'you', label: (friend ? 'Ink' : 'You') + ' start' + (friend ? 's' : ''), act: () => startGame(rivalId, board, 'you') },
        { id: 'rival', label: other + ' starts', act: () => startGame(rivalId, board, 'rival') },
        { id: 'back', label: 'Back', act: () => chooseBoard(rivalId) },
      ],
    });
  }
  let lastRival = 'regular', lastBoard = 'tower4';
  function chooseBoard(rivalId) {
    const choices = W.BOARDS.map(b => ({ id: b.id, label: b.name, speak: b.name + '. ' + b.detail, act: () => chooseFirst(rivalId, b.id) }));
    choices.push({ id: 'back', label: 'Back', act: () => newGame(rivalId) });
    show({
      id: 'boards', title: 'Choose a board', keepId: lastBoard, say: 'Choose a board.',
      paragraphs: W.BOARDS.map(b => b.name + ': ' + b.detail),
      choices,
    });
  }
  let lastFirst = 'you';
  // Before a first match with chips, for players who haven't done the chip puzzles: what the two chips do.
  function startGame(id, board = lastBoard, first = lastFirst) {
    const learnt = W.PUZZLES.filter(p => p.chip).every(p => has('puzzles', p.id));
    if (CHIPS_IN_PLAY && !learnt && !chipsSeen) { showChipIntro(id, board, first); return; }
    beginGame(id, board, first);
  }
  function showChipIntro(id, board, first) {
    const go = () => { chipsSeen = true; savePrefs(); beginGame(id, board, first); };
    show({
      id: 'chips', title: 'Your two chips', keepId: 'play', say: 'Your two chips.',
      paragraphs: ['Each side gets one Chilli and one Spark per match, alongside plain counters. Each locks a spot for the other side\'s next turn.',
        'Spark locks its own spot: drop it on your stack and nobody can cap it. Use it when the spot above your Spark would make your line.',
        'Chilli locks a spot beside it. Use it on the gap your line needs, so it is still free on your next turn.',
        'On your turn, choose a chip in the bar to ready it, then its spot.'],
      choices: [
        { id: 'play', label: 'Play', act: go },
        { id: 'learn', label: 'Learn them with two puzzles', act: () => { chipsSeen = true; savePrefs(); choosePuzzle('spark1'); } },
        { id: 'back', label: 'Back', act: () => showMain('new') },
      ],
    });
  }
  function beginGame(id, board, first) {
    lastRival = id; lastBoard = board; lastFirst = first; active = true; paused = false; waiting = true; armed = 'plain';
    history = []; used = new Set(); face('start');
    send('ResetGame', id + '|' + board + '|' + first);
  }
  function startPuzzle(id) {
    active = true; paused = false; waiting = true; armed = 'plain'; history = []; used = new Set();
    send('StartPuzzle', id);
  }
  function choosePuzzle(id) {
    const p = W.PUZZLES.find(p => p.id === id);
    if (savedPuzzle(id)) showPuzzleSave(p);
    else startPuzzle(id);
  }
  function continuePuzzle(id) {
    const saved = savedPuzzle(id);
    if (!saved) { showPuzzles(id); return; }
    restoringPuzzle = id;
    active = true; paused = false; waiting = true; armed = 'plain'; history = []; used = new Set();
    send('LoadState', saved.save);
  }
  function showPuzzleSave(p, unavailable = false) {
    const saved = savedPuzzle(p.id);
    if (!saved) { showPuzzles(p.id); return; }
    const words = unavailable ? 'This saved position could not be restored. Keep it for now or start the puzzle again.'
      : 'You have ' + movesLeft(saved.left) + '. Resume the saved position, or start again.';
    show({ id: 'puzzle-save', title: p.title, paragraphs: [words], say: p.title + '. ' + words,
      choices: [
        { id: 'back', label: 'Back', act: () => showPuzzles(p.id) },
        ...(!unavailable ? [{ id: 'resume', label: 'Resume puzzle', act: () => continuePuzzle(p.id) }] : []),
        { id: 'restart', label: 'Start puzzle again…', act: () => show({ id: 'puzzle-restart',
          title: 'Start again?', paragraphs: ['This replaces only your saved position for ' + p.title + '. Your solved puzzles and ordinary match are kept.'],
          say: 'Start again? This replaces only this saved puzzle.', choices: [
            { id: 'back', label: 'Keep saved puzzle', act: () => showPuzzleSave(p, unavailable) },
            { id: 'restart', label: 'Start again', act: () => startPuzzle(p.id) },
          ] }) },
      ] });
  }
  // The positions at the start of your recent turns: Take back returns to the one before this turn.
  let history = [], used = new Set();
  function takeBack() {
    if (history.length < 2) return;
    history.pop();
    armed = 'plain';
    send('LoadState', history[history.length - 1] + '~takeback');
  }
  function continueGame() {
    const saved = savedMatch();
    if (!saved) { showMain(); return; }
    active = true; paused = false; waiting = true; armed = 'plain'; history = []; used = new Set();
    lastRival = saved.save.split('~')[0];
    send('LoadState', saved.save);
  }

  function showPlay({ say = null, redraw = false, focusId = null, keepId = null } = {}) {
    const mine = yourTurn();
    if (mine && game.choices.length) { showLine(say); return; }
    const rival = game ? game.rivalName : 'The rival';
    const choices = mine ? placeChoices() : [];
    const lead = choices.length;
    // Start manual turns on a playable row/column, never an unavailable
    // space or a hand/menu item. Keep parking and explicit returns intact.
    if (mine && !redraw && keepId == null && scan.mode === 'manual') {
      const first = choices.find(choice => !choice.disabled);
      if (first) {
        keepId = first.id;
        say = [say, first.speak || first.label].filter(Boolean).join(' ');
      }
    }
    if (mine) choices.push({ id: 'hints', label: 'Lines to watch', act: readHints });
    if (mine && inPuzzle()) choices.push({ id: 'hint', label: 'Hint', act: () => readOut(game.puzzleHint) });
    if (mine && !inPuzzle() && history.length >= 2) choices.push({ id: 'undo', label: 'Take back', speak: twoPlayer() ? 'Take back the last move.' : 'Take back your last move, and ' + rival + '\'s reply.', act: takeBack });
    if (tower() && !fallback) choices.push({ id: 'view', label: 'Turn the tower', act: () => showView() });
    choices.push(
      { id: 'describe', label: 'Describe board', act: describeBoard },
      { id: 'repeat', label: 'Repeat last message', act: () => speech.speak(game ? game.message : '') },
      { id: 'menu', label: 'Menu', act: () => showPause() },
    );
    const paras = [];
    if (!mine) paras.push(rival + ' is thinking…');
    else if (inPuzzle() && armed === 'plain') paras.push('Make a line ' + (game.puzzleLeft === 1 ? 'with this move.' : 'within ' + game.puzzleLeft + ' moves, whatever The Monk plays.'));
    else if (armed === 'seal') paras.push('Choose a ' + W.chooseWord(game) + ' holding one of your stones. It is locked for ' + rival + '\'s next turn.');
    else if (armed !== 'plain') paras.push('Choose a ' + W.chooseWord(game) + ' for your ' + kindName(armed) + '. ' + W.chipById(armed).summary);
    else {
      paras.push(tower()
        ? 'Choose a spot to drop your counter: it falls to the lowest empty floor. Fours count in any direction: across a floor, up a stack, or through the tower.'
        : 'Choose a column to drop your counter. A four of your counters turns to stone and scores a line.');
      if (game.forcedColumn >= 0) paras.push({ text: 'Order up! You must play in ' + W.spotWord(game, game.forcedColumn) + ' this turn.', className: 'note' });
      else if (game.lockedColumn >= 0) paras.push({ text: W.spotName(game, game.lockedColumn) + ' is locked for you this turn.', className: 'note' });
    }
    show({
      id: 'play', board: true, redraw, say, focusId, keepId, lead, hand: handTiles(),
      // A readied chip says what it does under the banner, where it can be seen; Plain brings the game's line back.
      status: mine && armed !== 'plain' && W.chipById(armed) ? W.chipById(armed).name + ': ' + W.chipById(armed).summary : game ? game.message : undefined,
      title: game && game.ended ? 'Match over' : !mine ? rival + '\'s turn' : (twoPlayer() ? mover() + '\'s turn' : 'Your turn') + (armed === 'plain' ? '' : ': ' + kindName(armed)),
      paragraphs: paras, choices,
    });
  }

  // A Chilli next to more than one open spot: which one to lock.
  function showTarget(c, moves) {
    const choices = moves.map(m => ({ id: 't' + W.targetOf(m), label: 'Lock ' + W.spotWord(game, W.targetOf(m)), act: () => { armed = 'plain'; send('PlayMove', m); } }));
    choices.push({ id: 'back', label: 'Back', act: () => showPlay() });
    const what = W.chooseWord(game);
    for (const ch of choices) if (ch.id !== 'back') { const t = Number(ch.id.slice(1)); ch.big = W.spotCode(game, t); ch.sub = 'lock'; ch.spots = [t]; ch.mark = 'LOCK ' + W.spotCode(game, t); }
    show({ id: 'target', title: 'Chilli in ' + W.spotWord(game, c), board: true, say: 'Which ' + what + ' should the Chilli lock?', paragraphs: ['Which ' + what + ' should the Chilli lock for ' + game.rivalName + '\'s next turn?'], choices });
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
  // On the board the words also open on a paper card over the tower, so sighted players see them;
  // Lines to watch also marks the spots on the tray maps. Both go at the next screen or move.
  let readCard = '', hintsShown = false;
  function readOut(words, hints = false) {
    $('status').textContent = words;
    readCard = current && current.board ? words : '';
    hintsShown = hints && !!readCard;
    showReadCard(); drawTrays();
    scanner.hold();
    speech.speak(words, () => scanner.release());
  }
  // The whole board in words.
  function describeBoard() {
    if (!game) return;
    readOut(W.boardWords(game) + (game.ended ? '' : yourTurn() ? ' Your turn.' : ' The rival\'s turn.'));
  }
  function readHints() { if (game) readOut(W.hintWords(game), true); }
  function showReadCard() {
    const box = $('readout');
    box.hidden = !readCard;
    box.textContent = readCard;
    $('app').classList.toggle('reading', !!readCard);
    if (hintsShown) {
      const key = document.createElement('p');
      key.className = 'key';
      key.innerHTML = '<i class="cell win"></i> your line &nbsp; <i class="cell threat"></i> block the rival &nbsp; <i class="cell gift"></i> don\'t play under';
      box.append(key);
    }
  }
  function clearReadCard() { if (readCard || hintsShown) { readCard = ''; hintsShown = false; showReadCard(); } }

  // Turning the tower, on the board: the tower stays in view and the tray maps stay beside it.
  // (Unity can still lay the trays out side by side, but the tray maps now show that all the time.)
  function showView(keepId = null, said = null) {
    if (game && game.view === 'trays') send('SetView', 'tower');
    const again = (id, msg) => setTimeout(() => showView(id, msg), 60);   // after Unity reports the turn
    show({
      id: 'view', board: true, title: 'Turn the tower', keepId, redraw: !!keepId, focusId: keepId, say: said || (keepId ? null : 'Turn the tower.'),
      paragraphs: ['Turn the tower a quarter at a time to see behind it. The floor maps always keep row A at the front.'],
      choices: [
        { id: 'left', label: 'Turn left', big: '←', sub: 'turn left', act: () => { send('TurnView', 'left'); again('left', 'Turned left.'); } },
        { id: 'right', label: 'Turn right', big: '→', sub: 'turn right', act: () => { send('TurnView', 'right'); again('right', 'Turned right.'); } },
        { id: 'back', label: 'Back to the game', act: () => showPlay({ say: 'Back to the game.' }) },
      ],
    });
  }

  function showOver() {
    const said = game.message + (newly.length ? (newly.length === 1 ? ' Achievement earned: ' : ' Achievements earned: ') + newly.join(', ') + '.' : '');
    newly = [];
    if (inPuzzle()) { showPuzzleOver(said); return; }
    const [a, b] = sideNames();
    const title = game.winner === 1 ? (twoPlayer() ? 'Ink wins!' : 'You win!') : game.winner === 2 ? b + ' wins' : 'A draw';
    show({
      id: 'over', board: true, title, say: said, status: said,
      paragraphs: [said, 'Lines: ' + a.toLowerCase().replace('ink', 'Ink') + ' ' + game.playerScore + ', ' + (twoPlayer() ? 'Ember' : 'rival') + ' ' + game.rivalScore + '.'],
      choices: [
        { id: 'again', label: 'Play again', act: () => startGame(lastRival, lastBoard, lastFirst) },
        { id: 'swap', label: 'Play again, other side starts', act: () => startGame(lastRival, lastBoard, lastFirst === 'you' ? 'rival' : 'you') },
        { id: 'other', label: 'Choose another rival', act: () => newGame() },
        { id: 'describe', label: 'Describe board', act: describeBoard },
        { id: 'main', label: 'Main menu', act: () => showMain() },
      ],
    });
  }
  function showPuzzleOver(said) {
    const id = game.puzzle, i = W.PUZZLES.findIndex(p => p.id === id), next = W.PUZZLES[i + 1];
    const solved = game.winner === 1;
    const choices = solved
      ? [next ? { id: 'next', label: 'Next puzzle: ' + next.title, act: () => choosePuzzle(next.id) } : null,
         { id: 'list', label: 'All puzzles', act: () => showPuzzles(id) }]
      : [{ id: 'retry', label: 'Try again', act: () => startPuzzle(id) },
         { id: 'hint', label: 'Hint', act: () => readOut(game.puzzleHint) },
         { id: 'list', label: 'All puzzles', act: () => showPuzzles(id) }];
    choices.push({ id: 'main', label: 'Main menu', act: () => showMain() });
    show({ id: 'over', board: true, title: solved ? 'Solved!' : 'Not this time', say: said, status: said, paragraphs: [said], choices: choices.filter(Boolean) });
  }

  // ── Puzzles and challenges ────────────────────────────────
  function showPuzzles(keepId = null) {
    const choices = W.PUZZLES.map((p, i) => {
      const saved = savedPuzzle(p.id);
      const progress = saved ? ' · ' + movesLeft(saved.left) : ' · ' + p.moves + (p.moves === 1 ? ' move' : ' moves');
      return { id: p.id, label: (i + 1) + '. ' + p.title + progress + (saved ? ' · saved' : '') + (has('puzzles', p.id) ? ' · solved' : ''),
        speak: (i + 1) + '. ' + p.title + ', ' + (saved ? 'saved, ' + movesLeft(saved.left) : p.moves + (p.moves === 1 ? ' move' : ' moves')) +
          (p.chip ? ', with a ' + W.chipById(p.chip).name + '. ' + W.chipById(p.chip).summary : '') + (has('puzzles', p.id) ? ' Solved.' : ''),
        disabled: !unity, act: () => choosePuzzle(p.id) };
    });
    choices.push({ id: 'back', label: 'Back', act: () => showMain('puzzles') });
    const done = W.PUZZLES.filter(p => has('puzzles', p.id)).length;
    show({ id: 'puzzles', title: 'Puzzles', keepId, say: 'Puzzles. ' + done + ' of ' + W.PUZZLES.length + ' solved.',
      paragraphs: ['Learn the game one idea at a time, in order. Each is a set position on the garden pagoda: make a line within the moves given, whatever The Monk plays. Each has one answer, and Hint helps.', 'Puzzles 5 and 6 teach the two chips, Spark and Chilli.', done + ' of ' + W.PUZZLES.length + ' solved.', failed ? 'The board is unavailable on this device.' : !unity ? 'The board is loading.' : fallback ? 'Using the 2D board.' : ''],
      choices });
  }
  const earned = c => has('challenges', c.id) || hubUnlocked.has(c.hub);
  function showChallenges() {
    const done = W.CHALLENGES.filter(earned).length;
    show({ id: 'challenges', title: 'Achievements', say: 'Achievements. ' + done + ' of ' + W.CHALLENGES.length + ' earned.',
      paragraphs: W.CHALLENGES.map(c => (earned(c) ? '✓ ' : '○ ') + c.name + ': ' + c.how),
      choices: [{ id: 'back', label: 'Back', act: () => showMain('challenges') }] });
  }

  // ── What just happened: sounds, the rival's face, challenges ──
  let newly = [], chances = [];     // chances: where you could make a line at the start of your last turn
  function noticeChange(before, s) {
    if (s.playerTurn) chances = (s.wins || []).slice();
    if (!before) return;
    const filled = x => x.states.filter(v => v !== W.EMPTY).length, stones = x => x.states.filter(v => v === W.STONE).length;
    const placed = filled(s) > filled(before), stoned = stones(s) > stones(before);
    if (placed) sfx('drop', { tray: Math.max(0, s.lastRow), rival: s.lastOwner === 2 }, reducedMotion() ? 0 : 260);
    if (s.lockedColumn >= 0 && before.lockedColumn < 0) sfx('lock', null, 300);
    if (stoned) sfx('stone', null, reducedMotion() ? 120 : 900);
    if (s.ended && !before.ended) sfx(s.winner === 1 ? 'win' : s.winner === 2 ? (s.rival === 'friend' ? 'win' : 'lose') : 'draw', null, 1400);
    // Chips used this match, for the challenge.
    for (const id of before.kitIds || []) if (!(s.kitIds || []).includes(id) && s.lastOwner === 1) used.add(id);
    if (s.rival === 'friend') return;
    // The rival's face.
    if (s.ended && !before.ended) face(s.winner === 2 ? 'won' : s.winner === 1 ? 'lost' : 'draw');
    else if (s.rivalScore > before.rivalScore) face('scored');
    else if (s.playerScore > before.playerScore) face('stung');
    else if (placed && s.lastOwner === 2 && chances.includes(s.lastColumn)) face('blocked');
    else if (!s.playerTurn && !s.ended) face('think', true);
    else if (s.playerTurn) face('calm', true);
    if (s.puzzle) {
      if (s.ended && !before.ended && s.winner === 1) {
        hubProgress('puzzle-solved', s.puzzle);          // the hub counts distinct puzzles for this player
        record('puzzles', s.puzzle);
        if (W.PUZZLES.every(p => has('puzzles', p.id))) award('puzzles');
      }
      return;
    }
    // Challenges.
    const gained = s.playerScore - before.playerScore;
    if (gained > 0 && s.lastOwner === 1 && /through the tower/.test(s.message)) award('through');
    if (gained >= 2) award('double');
    if (s.ended && !before.ended && s.winner === 1) {
      award('win');
      if (s.rivalScore === 0) award('clean');
      if (s.first === 2) award('second');
      if (s.rival === 'rider' || s.rival === 'chef') award(s.rival);
      if (s.board === 'tower5') award('big');
      if (used.has('chilli') && used.has('spark')) award('chips');
    }
  }
  // At the milestone itself the switch hub is told every time (it ignores repeats and keeps one list per
  // player); the local tick and the "Achievement" note come only the first time on this save.
  function award(id) {
    const c = W.CHALLENGES.find(x => x.id === id);
    if (c && c.hub && !c.progress) hubPost({ type: 'hub-achievement-unlocked', achievementId: c.hub });
    if (!record('challenges', id)) return;
    if (c) newly.push(c.name);
  }

  // ── The switch hub (switch/docs/game-achievements.md) ──────
  // Only when framed by a page of this origin; standalone, nothing is sent and nothing waits for a reply.
  let hubUnlocked = new Set();
  const framed = () => { try { return window.parent !== window; } catch (_) { return false; } };
  function hubPost(msg) {
    if (!framed()) return;
    try { window.parent.postMessage(msg, location.origin); } catch (_) {}
  }
  function hubProgress(eventId, occurrenceId) { hubPost({ type: 'hub-achievement-progress', eventId, occurrenceId: String(occurrenceId) }); }
  window.addEventListener('message', e => {
    if (!framed() || e.source !== window.parent || e.origin !== location.origin) return;
    const d = e.data;
    if (d && d.type === 'hub-achievements-state' && Array.isArray(d.unlocked))
      hubUnlocked = new Set(d.unlocked.filter(x => typeof x === 'string'));
  });
  hubPost({ type: 'hub-achievements-request' });

  // The rival's face, top right: an old Noh mask (public domain, The Met; see art/CREDITS.txt). A mask keeps
  // one expression, so the mood shows in its line and a small movement of the disc.
  let mood = 'calm', quip = '';
  function face(m, keepLine = false) {
    mood = m === 'start' ? 'calm' : m;
    const r = W.RIVALS.find(x => x.id === (game && game.puzzle ? 'chef' : lastRival)) || W.RIVALS[0];
    const lines = r.quips[m];
    if (lines && !keepLine) quip = lines[Math.floor(Math.random() * lines.length)];
    if (m === 'start') quip = r.quips.start[Math.floor(Math.random() * r.quips.start.length)];
    drawFace(r);
  }
  function drawFace(r) {
    const box = $('rival');
    if (!box) return;
    const show = !!game && !twoPlayer() && !!current && current.board;
    box.hidden = !show;
    if (!show) return;
    box.dataset.mood = mood;
    box.innerHTML = '<img class="mask" src="art/' + r.art + '" alt=""><p><b>' + r.name + '</b>' + (quip ? '<span>' + quip + '</span>' : '') + '</p>';
  }
  function showPause(keepId = null) {
    paused = true; send('SetPaused', '1');
    const lines = game ? W.examineLines(game) : [];
    const resume = () => { paused = false; send('SetPaused', '0'); showPlay({ say: 'Back to the game. ' + (game && game.playerTurn ? 'Your turn.' : 'The rival\'s turn.') }); };
    show({
      id: 'pause', title: 'Paused', keepId, say: keepId ? null : 'Paused.',
      paragraphs: [inPuzzle() ? 'The puzzle is paused. Your position is saved at the start of your turn, after the rival has replied.' : 'The game is paused, and the rival waits. It is saved after every move.'],
      choices: [
        { id: 'resume', label: 'Resume', act: resume },
        ...(lines.length ? [{ id: 'examine', label: 'Examine move', act: () => showExamine(lines, 0) }] : []),
        { id: 'review', label: tower() ? 'Review the tower' : 'Review a column', act: () => showReview(null) },
        { id: 'how', label: 'How to play', act: () => showHowTo(0, () => showPause('how')) },
        { id: 'settings', label: 'Settings', act: () => showSettings(() => showPause('settings')) },
        { id: 'main', label: 'Main menu', act: () => showMain('continue') },
        { id: 'exit', label: 'Exit game', act: exitGame },
      ],
    });
  }

  // Keep the match paused throughout. No preview action sends a move.
  function showExamine(lines, index) {
    const title = 'Line ' + (index + 1) + ' of ' + lines.length;
    const paragraphs = lines[index];
    const say = [title, ...paragraphs].join(' ');
    const choices = [];
    if (lines.length > 1) {
      choices.push({ id: 'next', label: 'Next line', act: () => showExamine(lines, (index + 1) % lines.length) });
    }
    choices.push(
      { id: 'repeat', label: 'Read again', act: () => readOut(say) },
      { id: 'back', label: 'Back', act: () => showPause('examine') },
    );
    show({ id: 'examine', title, paragraphs, say, choices });
  }

  // One column (or a tower's tray or stack) at a time. Back returns to the pause menu.
  function showReview(keepId, said = null, row = -1) {
    const choices = [];
    const again = (id, words, r = row) => showReview(id, words, r);
    if (!tower()) {
      for (let c = 0; c < game.columns; c++) choices.push({ id: 'r' + c, label: 'Column ' + (c + 1), act: () => again('r' + c, W.columnWords(game, c)) });
    } else if (row < 0) {
      for (let z = 0; z < game.rows; z++) choices.push({ id: 't' + z, label: 'Floor ' + (z + 1), act: () => again('t' + z, W.trayWords(game, z)) });
      for (let y = 0; y < game.depth; y++) choices.push({ id: 's' + y, label: 'Stacks in row ' + letter(y), act: () => showReview('k' + y * game.width, 'Stacks in row ' + letter(y) + '.', y) });
    } else {
      for (let x = 0; x < game.width; x++) {
        const c = row * game.width + x;
        choices.push({ id: 'k' + c, label: 'Stack ' + W.spotCode(game, c), act: () => again('k' + c, W.columnWords(game, c)) });
      }
      choices.push({ id: 'up', label: 'Other floors and rows', act: () => showReview('s' + row, null, -1) });
    }
    choices.push({ id: 'back', label: 'Back', act: () => showPause('review') });
    const what = tower() ? 'Choose a floor to hear it, or a row to hear its stacks from the bottom up.' : 'Choose a column to hear it from the bottom up.';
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
        again('auto', scan.mode === 'auto' ? 'Auto scan on. One switch. Wait for the highlight and press your switch to choose.' : 'Auto scan off. Two switches. The Next switch moves the highlight; the Select switch chooses.');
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
      { id: 'sound', label: 'Sound: ' + (display.sound ? 'On' : 'Off'), act: () => {
        display.sound = !display.sound; Sound.enabled = display.sound; saveDisplay(); again('sound', display.sound ? 'Sound on' : 'Sound off');
      } },
      { id: 'print', label: 'Lettering: ' + (display.print ? 'Clear print' : 'Brushed'), act: () => {
        display.print = !display.print; saveDisplay(); again('print', display.print ? 'Clear print lettering' : 'Brushed lettering');
      } },
      { id: 'back', label: 'Back', act: () => settingsBack() },
    ];
    const notes = [];
    if (offlineSpeechNote()) notes.push({ text: offlineSpeechNote(), className: 'note' });
    if (hub.embedded) notes.push({ text: 'Auto scan, scan speed, speech and voice are shared with the hub. Parking, the brake and Wait for Speech are in the hub\'s own settings.', className: 'note' });
    show({ id: 'settings', title: 'Settings', paragraphs: notes, choices, redraw, keepId, focusId: keepId, say: say ?? (redraw ? null : 'Settings') });
  }

  // ── How to play ───────────────────────────────────────────
  const HOW = [
    ['The aim', ['Drop counters into the garden pagoda. Each spot is a shaft through every floor: your counter falls to the lowest empty floor.', 'Make four of your counters in a line to score. Lines run across a floor, up a stack, or diagonally through the tower from floor to floor. First to the target wins: two lines, or three on the big tower.']],
    ['Stone', ['A scoring four turns to stone. Stones stay in the tower, but they can\'t be part of another line, so they block lines through them.', 'If the tower fills up, whoever has more lines wins. Equal lines is a draw.']],
    ['Naming spots', ['Spots are named like a map: a letter for the row, A at the front, and a number from the left. So B3 is the second row back, third from the left.', 'To play, choose a row, then a spot in that row. Each choice lights up on the tower. Back to rows takes you back.']],
    ['Seeing the tower', ['Beside the tower, Floor by floor shows each floor as a map, lowest at the bottom left, always with row A at the front: the spot you are choosing is ringed in every floor, with a solid ring on the floor it lands on. Turn the tower turns the tower a quarter at a time.', 'Describe board reads the tower floor by floor. Lines to watch says where you can make a line, where the rival can, and where a counter would give one away. Open Menu and choose Examine move to hear the four cells of each possible line.']],
    ...(CHIPS_IN_PLAY ? [['Chips', ['Each side has two chips, used once each. A Chilli locks a spot next to it, and a Spark locks its own spot, for the other side\'s next turn. Use them to stop a block, or to keep a spot for yourself.', 'Your hand sits at the left of the bar on your turn: Plain, Chilli and Spark. Choose one to ready it; the board lights where it can go. Then choose its spot. Choose it again, or Plain, to put it back.']]] : []),
    ['Puzzles and achievements', ['Puzzles teach the game in order: make a line within one, two or three moves, whatever the Monk plays. Puzzles 5 and 6 teach Spark and Chilli. Hint helps; each puzzle has one answer.', 'Achievements are goals across your matches, like scoring a line through the pagoda or winning when your opponent started. Take back undoes your last move and your opponent\'s reply, except in puzzles.']],
    ['Pictures', ['The rivals are old Noh masks, and the hills behind the tower are a painting by Kano Motonobu. All are public domain, from The Metropolitan Museum of Art, New York.']],
    ['Two players', ['Choose A friend, on this device, to play each other. Ink plays black and Ember plays red; you take turns with the same switches. Choose who starts at the start of each game.']],
    ['Your switches', []],
    ['The flat board', ['The flat board is classic four in a row with seven columns: a gentle start. Lines run across, up or diagonally.', 'Your counters are dark ink; the rival\'s are red. Stones are square and paler.']],
  ];
  function showHowTo(page, back, turned = false) {
    const [title, body] = HOW[page], next = (page + 1) % HOW.length;
    const paras = title === 'Your switches' ? [scan.mode === 'auto' ? 'Wait for the highlight, then press your switch to choose.' : 'The Next switch moves the highlight and the Select switch chooses. Hold Next to go back.'] : body;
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
    const said = savedMatch() || W.PUZZLES.some(p => savedPuzzle(p.id)) ? 'Game closed. Your last saved positions are kept. You can close this tab now.' : 'Game closed. You can close this tab now.';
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
    if (!current || !e.target.matches || !e.target.matches('.btn:focus-visible, .tile:focus-visible')) return;
    const item = (current.items || []).find(i => i.el === e.target);
    if (item) scanner.focusItem(item.id);
  });

  hub.start();
  applyDisplay();
  showMain();
})();
