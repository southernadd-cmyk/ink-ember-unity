const test = require('node:test');
const assert = require('node:assert/strict');
const W = require('../Assets/WebGLTemplates/InkAccessible/ink-words.js');

function board(width = 4, depth = 4, rows = width) {
  const columns = width * depth;
  return { width, depth, rows, columns, owners: Array(columns * rows).fill(0),
    states: Array(columns * rows).fill(W.EMPTY), legal: Array(columns).fill(true),
    playerTurn: true, choices: [], wins: [], threats: [], gifts: [] };
}

function put(s, i, side) {
  for (let j = i - s.columns; j >= 0 && !s.states[j]; j -= s.columns) s.states[j] = W.WALL;
  s.states[i] = W.LIVE;
  s.owners[i] = side;
}

test('tower diagonal, no changes, no stones, steaming counters or walls', () => {
  const s = board();
  for (const i of [0, 21, 42]) put(s, i, 1);
  for (const i of [15, 31, 47]) put(s, i, 2);
  s.wins = [15];
  const before = structuredClone(s);
  assert.deepEqual(W.examineLines(s)[0], ['Your line at D4, floor 4.',
    'A1, floor 1. B2, floor 2. C3, floor 3. D4, floor 4.']);
  assert.deepEqual(s, before);
  for (const state of [W.STONE, W.STEAM, W.WALL]) {
    s.states[21] = state;
    assert.deepEqual(W.examineLines(s), []);
  }
});

test('hotseat, locked spot and both fours in a five', () => {
  const s = board(5, 5);
  s.turnSide = 2;
  s.rival = 'friend';
  for (const i of [0, 1, 3, 4]) put(s, i, 2);
  s.wins = [2];
  s.legal[2] = false;
  const lines = W.examineLines(s);
  assert.equal(lines.length, 2);
  assert.match(lines[0][0], /unavailable/);
  assert.match(lines[0][1], /^A1.*A4/);
  assert.match(lines[1][1], /^A2.*A5/);
  s.choices = ['choose'];
  assert.deepEqual(W.examineLines(s), []);
});

test('flat board distinguishes rival vertical threat and gift one row higher', () => {
  const s = board(7, 1, 8);
  for (const i of [0, 7, 14, 8, 9]) put(s, i, 2);
  s.threats = [0];
  s.gifts = [3];
  const lines = W.examineLines(s);
  assert.equal(lines.length, 2);
  assert.match(lines[0][0], /column 1, row 4/);
  assert.match(lines[1][0], /column 4, row 1.*column 4, row 2/);
  assert.equal(lines[1][1], 'column 1, row 2. column 2, row 2. column 3, row 2. column 4, row 2.');
});

test('no wrapping between tower rows, no hints on inactive turns', () => {
  const s = board();
  for (const i of [1, 2, 3]) put(s, i, 1);
  s.wins = [4];
  assert.deepEqual(W.examineLines(s), []);
  s.wins = [0];
  s.playerTurn = false;
  assert.deepEqual(W.examineLines(s), []);
});
