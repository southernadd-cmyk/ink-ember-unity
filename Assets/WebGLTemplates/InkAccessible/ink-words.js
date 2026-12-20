// Ink & Ember: reading Unity's published state, saving it, and describing the board in words.
// No DOM in here, so tests can drive it directly.
//
// Unity (Assets/Scripts/InkGame.cs) publishes, per cell (index = row * 7 + col, row 0 at the bottom):
// owners (0 none, 1 you, 2 the rival), states (0 empty, 1 live, 2 stone, 3 steaming, 4 wall) and
// chips (an index into CHIPS). Also: legal[7] (plain drops open to you), moves (every legal move for
// you, as "drop|chip|col|target", "seal|col" or "choose|i"), choices (a line to choose, in words),
// lockedColumn, forcedColumn, seals, kitIds/kitCharges, save, scores, turn, message, rival.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.InkWords = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const COLS = 7, ROWS = 8, TARGET = 2;
  const EMPTY = 0, LIVE = 1, STONE = 2, STEAM = 3, WALL = 4;

  // In the same order as the Chip enum in Rules/InkRules.cs.
  const CHIPS = [
    { id: 'plain', name: 'Plain', summary: 'No extra effect.' },
    { id: 'sesame', name: 'Sesame', summary: 'Earns a coin if it ends up in a scoring line.' },
    { id: 'chilli', name: 'Chilli', summary: 'Locks a column next to it for the rival\'s next turn.' },
    { id: 'spark', name: 'Spark', summary: 'Locks its own column for the rival\'s next turn.' },
    { id: 'brush', name: 'Brush', summary: 'Restores a used seal if it ends up in a scoring line.' },
    { id: 'gong', name: 'Gong', summary: 'Order up! The rival\'s next counter must go in the same column.' },
    { id: 'steamer', name: 'Steamer', summary: 'Lands steaming: nobody\'s for a turn, then it turns into yours.' },
    { id: 'ember', name: 'Ember', summary: 'Drop it onto one of your stones: that stone comes back to life and can score again.' },
  ];
  const chipById = id => CHIPS.find(c => c.id === id) || null;

  const RIVALS = [
    { id: 'regular', name: 'The Regular', teaches: 'Learns threats and blocks. Makes the odd mistake.' },
    { id: 'rider', name: 'The Delivery Rider', teaches: 'Plays fast and attacks: watch for two threats at once. Carries a Chilli.' },
    { id: 'chef', name: 'The Neighbouring Chef', teaches: 'Patient, and plays for the odd and even rows. Carries a Spark and a seal.' },
  ];

  const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  const ints = (a, lo, hi) => Array.isArray(a) && a.length === COLS * ROWS && a.every(v => isInt(v, lo, hi));
  const strings = a => Array.isArray(a) && a.every(v => typeof v === 'string');

  // Gravity: in every column, counters rest on the floor or on something; empty cells and walls
  // have no owner, everything else does.
  function legalPosition(owners, states) {
    if (!ints(owners, 0, 2) || !ints(states, 0, 4)) return false;
    for (let c = 0; c < COLS; c++) {
      let gap = false;
      for (let r = 0; r < ROWS; r++) {
        const i = r * COLS + c, o = owners[i], st = states[i];
        if ((st === EMPTY || st === WALL) !== (o === 0)) return false;
        if (st === EMPTY) gap = true; else if (gap) return false;
      }
    }
    return true;
  }

  // A state message from Unity, checked before the page trusts it. Returns the state or null.
  function readState(json) {
    let s;
    try { s = typeof json === 'string' ? JSON.parse(json) : json; } catch (_) { return null; }
    if (!s || s.columns !== COLS || s.rows !== ROWS || !legalPosition(s.owners, s.states) || !ints(s.chips, 0, CHIPS.length - 1) ||
      !Array.isArray(s.legal) || s.legal.length !== COLS || !s.legal.every(v => typeof v === 'boolean') ||
      !isInt(s.playerScore, 0, 9) || !isInt(s.rivalScore, 0, 9) || !isInt(s.target, 1, 9) ||
      typeof s.playerTurn !== 'boolean' || typeof s.ended !== 'boolean' || typeof s.message !== 'string' ||
      !strings(s.moves) || !strings(s.choices) || !strings(s.kitIds) || !Array.isArray(s.kitCharges) ||
      s.kitIds.length !== s.kitCharges.length || !isInt(s.lockedColumn, -1, COLS - 1) || !isInt(s.forcedColumn, -1, COLS - 1) ||
      !isInt(s.seals, 0, 9) || typeof s.save !== 'string' || typeof s.rival !== 'string') return null;
    return s;
  }

  // What the page saves: the engine's own position text (Unity checks it again on LoadState), plus
  // the scores to show on the main menu. Unity only offers a save at the start of your turn.
  function toSave(s) {
    return s.save ? { v: 2, save: s.save, rivalName: s.rivalName || 'the rival', playerScore: s.playerScore, rivalScore: s.rivalScore } : null;
  }
  function validSave(m) {
    return !!m && m.v === 2 && typeof m.save === 'string' && /^[a-z]+~v[12]\|/.test(m.save) && m.save.length < 1000 &&
      isInt(m.playerScore, 0, TARGET - 1) && isInt(m.rivalScore, 0, TARGET - 1) && typeof m.rivalName === 'string';
  }

  const height = (s, c) => { let r = 0; while (r < ROWS && s.states[r * COLS + c] !== EMPTY) r++; return r; };

  function cellWord(s, i) {
    const st = s.states[i], mine = s.owners[i] === 1, chip = CHIPS[s.chips[i]];
    if (st === WALL) return 'wall';
    if (st === STEAM) return mine ? 'your steamer, steaming' : 'rival steamer, steaming';
    const what = mine ? (st === STONE ? 'your stone' : 'yours') : (st === STONE ? 'rival stone' : 'rival');
    return chip && chip.id !== 'plain' ? what + ' ' + chip.name : what;
  }

  // "Column 4: yours, rival stone from the bottom. 6 spaces left."
  function columnWords(s, c) {
    const h = height(s, c), head = 'Column ' + (c + 1) + ': ';
    let tail = '';
    if (s.playerTurn && s.forcedColumn === c) tail = ' You must play here this turn.';
    else if (s.playerTurn && s.lockedColumn === c) tail = ' Locked for you this turn.';
    if (!h) return head + 'empty.' + tail;
    const discs = [];
    for (let r = 0; r < h; r++) discs.push(cellWord(s, r * COLS + c));
    const room = ROWS - h;
    return head + discs.join(', ') + ' from the bottom. ' + (room ? room + (room === 1 ? ' space left.' : ' spaces left.') : 'Full.') + tail;
  }

  function scoreWords(s) { return 'Lines: you ' + s.playerScore + ', rival ' + s.rivalScore + '. First to ' + (s.target || TARGET) + ' wins.'; }

  function kitWords(s) {
    const parts = s.kitIds.map((id, i) => { const c = chipById(id); return (c ? c.name : id) + (s.kitCharges[i] > 1 ? ' ×' + s.kitCharges[i] : ''); });
    if (s.seals > 0) parts.push(s.seals === 1 ? 'a seal' : s.seals + ' seals');
    return parts.length ? 'In hand: ' + parts.join(', ') + '.' : 'Nothing in hand but plain counters.';
  }

  function boardWords(s) {
    const lines = [], empty = [];
    for (let c = 0; c < COLS; c++) { if (height(s, c)) lines.push(columnWords(s, c)); else empty.push(c + 1); }
    if (!lines.length) return 'The board is empty. ' + scoreWords(s);
    if (empty.length === 1) lines.push('Column ' + empty[0] + ' is empty.');
    else if (empty.length) lines.push('Columns ' + empty.slice(0, -1).join(', ') + ' and ' + empty[empty.length - 1] + ' are empty.');
    lines.push(scoreWords(s));
    return lines.join(' ');
  }

  // Short label for a column choice: where the counter would land, and why it can't, if it can't.
  function columnLabel(s, c) {
    const h = height(s, c), n = 'Column ' + (c + 1);
    if (h >= ROWS) return n + ', full';
    if (s.playerTurn && s.forcedColumn >= 0 && s.forcedColumn !== c) return n + ', not this turn: the Gong says column ' + (s.forcedColumn + 1);
    if (s.playerTurn && s.lockedColumn === c) return n + ', locked this turn';
    return n + ', lands in row ' + (h + 1);
  }

  // ── Moves ────────────────────────────────────────────────
  // The kinds of move you can make now: 'plain', a chip id, or 'seal'.
  function moveKinds(s) {
    const kinds = new Set();
    for (const m of s.moves) { const p = m.split('|'); kinds.add(p[0] === 'drop' ? p[1] : p[0]); }
    return kinds;
  }
  // For a kind ('plain', a chip id or 'seal'): the columns you may play it in.
  function columnsFor(s, kind) {
    const cols = new Array(COLS).fill(false);
    for (const m of s.moves) {
      const p = m.split('|');
      if (kind === 'seal' ? p[0] === 'seal' : p[0] === 'drop' && p[1] === kind) cols[+(kind === 'seal' ? p[1] : p[2])] = true;
    }
    return cols;
  }
  // The exact moves for a kind in a column (a Chilli has one per column it can lock).
  function movesFor(s, kind, c) {
    return s.moves.filter(m => {
      const p = m.split('|');
      return kind === 'seal' ? p[0] === 'seal' && +p[1] === c : p[0] === 'drop' && p[1] === kind && +p[2] === c;
    });
  }
  const targetOf = move => +move.split('|')[3];

  return {
    COLS, ROWS, TARGET, EMPTY, LIVE, STONE, STEAM, WALL, CHIPS, RIVALS, chipById,
    legalPosition, readState, toSave, validSave, columnWords, boardWords, scoreWords, kitWords, columnLabel,
    moveKinds, columnsFor, movesFor, targetOf,
  };
});
