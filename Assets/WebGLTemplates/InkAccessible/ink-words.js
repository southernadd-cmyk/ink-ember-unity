// Ink & Ember: reading Unity's published state, saving it, and describing the board in words.
// No DOM in here, so tests can drive it directly.
//
// Unity publishes {columns: 7, rows: 8, owners[56], stones[56], legal[7], playerScore, rivalScore,
// playerTurn, ended, message, lastColumn, lastRow, lastOwner}. Cells are index = row * 7 + col,
// row 0 at the bottom. An owner is 0 (empty), 1 (you) or 2 (the rival).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.InkWords = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const COLS = 7, ROWS = 8, TARGET = 2;

  // Gravity: in every column, counters rest on the floor or on another counter, and only a
  // counter can be stone.
  function legalPosition(owners, stones) {
    if (!Array.isArray(owners) || !Array.isArray(stones) || owners.length !== COLS * ROWS || stones.length !== COLS * ROWS) return false;
    for (let c = 0; c < COLS; c++) {
      let gap = false;
      for (let r = 0; r < ROWS; r++) {
        const o = owners[r * COLS + c], s = stones[r * COLS + c];
        if (![0, 1, 2].includes(o) || typeof s !== 'boolean' || (o === 0 && s)) return false;
        if (o === 0) gap = true; else if (gap) return false;
      }
    }
    return true;
  }

  // A state message from Unity, checked before the page trusts it. Returns the state or null.
  function readState(json) {
    let s;
    try { s = typeof json === 'string' ? JSON.parse(json) : json; } catch (_) { return null; }
    if (!s || s.columns !== COLS || s.rows !== ROWS || !legalPosition(s.owners, s.stones) ||
      !Array.isArray(s.legal) || s.legal.length !== COLS || !s.legal.every(v => typeof v === 'boolean') ||
      !Number.isInteger(s.playerScore) || !Number.isInteger(s.rivalScore) ||
      typeof s.playerTurn !== 'boolean' || typeof s.ended !== 'boolean' || typeof s.message !== 'string') return null;
    return s;
  }

  // What the page saves: just enough for Unity's LoadState.
  function toSave(s) {
    return { v: 1, owners: s.owners.slice(), stones: s.stones.slice(), playerScore: s.playerScore, rivalScore: s.rivalScore, playerTurn: s.playerTurn };
  }
  function validSave(m) {
    return !!m && m.v === 1 && legalPosition(m.owners, m.stones) && Number.isInteger(m.playerScore) && Number.isInteger(m.rivalScore) &&
      m.playerScore >= 0 && m.rivalScore >= 0 && m.playerScore < TARGET && m.rivalScore < TARGET && typeof m.playerTurn === 'boolean' &&
      m.owners.some(o => o !== 0);
  }

  const height = (owners, c) => { let r = 0; while (r < ROWS && owners[r * COLS + c]) r++; return r; };
  function cellWord(owners, stones, i) {
    if (owners[i] === 1) return stones[i] ? 'your stone' : 'yours';
    return stones[i] ? 'rival stone' : 'rival';
  }

  // "Column 4: yours, rival stone from the bottom. 6 spaces left."
  function columnWords(s, c) {
    const h = height(s.owners, c), head = 'Column ' + (c + 1) + ': ';
    if (!h) return head + 'empty.';
    const discs = [];
    for (let r = 0; r < h; r++) discs.push(cellWord(s.owners, s.stones, r * COLS + c));
    const room = ROWS - h;
    return head + discs.join(', ') + ' from the bottom. ' + (room ? room + (room === 1 ? ' space left.' : ' spaces left.') : 'Full.');
  }

  function scoreWords(s) { return 'Lines: you ' + s.playerScore + ', rival ' + s.rivalScore + '. First to ' + TARGET + ' wins.'; }

  function boardWords(s) {
    const lines = [], empty = [];
    for (let c = 0; c < COLS; c++) { if (height(s.owners, c)) lines.push(columnWords(s, c)); else empty.push(c + 1); }
    if (!lines.length) return 'The board is empty. ' + scoreWords(s);
    if (empty.length === 1) lines.push('Column ' + empty[0] + ' is empty.');
    else if (empty.length) lines.push('Columns ' + empty.slice(0, -1).join(', ') + ' and ' + empty[empty.length - 1] + ' are empty.');
    lines.push(scoreWords(s));
    return lines.join(' ');
  }

  // Short label for a column choice: where the counter would land.
  function columnLabel(s, c) {
    const h = height(s.owners, c);
    return h >= ROWS ? 'Column ' + (c + 1) + ', full' : 'Column ' + (c + 1) + ', lands in row ' + (h + 1);
  }

  return { COLS, ROWS, TARGET, legalPosition, readState, toSave, validSave, columnWords, boardWords, scoreWords, columnLabel };
});
