'use strict';
// The page around the Unity board, driven with a stand-in for Unity. It doesn't run Unity: the
// real round trip is checked by loading a CI build in a browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '..', 'Assets', 'WebGLTemplates', 'InkAccessible');
const W = require(path.join(root, 'ink-words.js'));
const { profileFrom, keyFor, createStore } = require(path.join(root, 'store.js'));

const COLS = 7, ROWS = 8;
const plainMoves = () => [...Array(COLS).keys()].map(c => 'drop|plain|' + c + '|-1');
function state(over = {}) {
  const s = { columns: COLS, rows: ROWS, target: 2, playerScore: 0, rivalScore: 0, playerTurn: true, ended: false, winner: 0,
    message: 'Your turn.', rival: 'regular', rivalName: 'The Regular',
    owners: Array(56).fill(0), states: Array(56).fill(0), chips: Array(56).fill(0), stones: Array(56).fill(false),
    legal: Array(7).fill(true), moves: plainMoves(), choices: [], lockedColumn: -1, forcedColumn: -1, seals: 1,
    kitIds: ['chilli', 'gong'], kitCharges: [1, 1], save: '', lastColumn: -1, lastRow: -1, lastOwner: 0, ...over };
  if (!('save' in over) && s.playerTurn && !s.ended) s.save = s.rival + '~v1|7|8|2|1|1|0,0|1,0|0,0|0,0,1,0,0,1,0,0;0,0,0,0,0,0,0,0|-1|-1|' + '000'.repeat(56);
  return s;
}

// A page with a stand-in Unity that answers like InkGame.cs does.
function page({ search = '', saved = null } = {}) {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const d = new JSDOM(html, { url: 'https://example.test/ink-ember/' + search, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = d.window;
  w.matchMedia = () => ({ matches: false });
  if (saved) w.localStorage.setItem('ink-ember-match', JSON.stringify(saved));
  for (const f of ['scan-core.js', 'store.js', 'hub.js', 'speech.js', 'ink-words.js', 'ink-access.js']) w.eval(fs.readFileSync(path.join(root, f), 'utf8'));
  const calls = [];
  let current = state();
  const unity = { SendMessage(obj, method, arg) {
    calls.push([method, arg]);
    if (method === 'ResetGame') { current = state({ rival: arg, message: 'New game. Your turn. Choose a column.' }); w.inkGameState(JSON.stringify(current)); }
    if (method === 'LoadState') { current = state({ playerScore: 1, message: 'Game restored. Your turn.' }); w.inkGameState(JSON.stringify(current)); }
    if (method === 'PlayMove') {
      const [, chip, col] = arg.split('|'), c = Number(col);
      const owners = current.owners.slice(), states = current.states.slice();
      let r = 0; while (states[r * COLS + c]) r++;
      owners[r * COLS + c] = 1; states[r * COLS + c] = 1;
      current = state({ owners, states, playerTurn: false, moves: [], save: '', message: 'You placed a ' + chip + ' counter in column ' + (c + 1) + ', row ' + (r + 1) + '.', legal: Array(7).fill(false) });
      w.inkGameState(JSON.stringify(current));
    }
  } };
  const q = id => w.document.getElementById(id);
  const choice = label => [...q('choices').children].find(b => b.textContent === label);
  return { d, w, q, calls, unity, choice, push: s => { current = s; w.inkGameState(JSON.stringify(s)); } };
}

test('Unity states are checked before they are trusted', () => {
  assert.ok(W.readState(JSON.stringify(state())));
  assert.equal(W.readState('not json'), null);
  const floating = state(); floating.owners[7] = 1; floating.states[7] = 1;   // row 2 with nothing under it
  assert.equal(W.readState(JSON.stringify(floating)), null);
  const ownerless = state(); ownerless.states[0] = 2;                          // a stone with no owner
  assert.equal(W.readState(JSON.stringify(ownerless)), null);
  assert.equal(W.readState(JSON.stringify(state({ moves: 'drop' }))), null);
});

test('saves from both engine formats are accepted, others are not', () => {
  const base = { rivalName: 'The Regular', playerScore: 0, rivalScore: 0 };
  assert.ok(W.validSave({ v: 2, save: 'regular~v1|7|8|2|1|1|0,0|1,0|0,0|x', ...base }), 'flat v1');
  assert.ok(W.validSave({ v: 2, save: 'regular~v2|4|4|4|2|1|1|0,0|1,0|0,0|x', ...base }), 'tower v2');
  assert.ok(!W.validSave({ v: 2, save: 'regular~v3|x', ...base }), 'unknown format');
});

test('the board in words: owners, stone, chips, steam, space left and locks', () => {
  const s = state();
  s.owners[3] = 1; s.states[3] = 2;                       // your stone
  s.owners[10] = 2; s.states[10] = 1; s.chips[10] = 5;    // rival Gong
  s.owners[0] = 1; s.states[0] = 3; s.chips[0] = 6;       // your steamer
  assert.equal(W.columnWords(s, 3), 'Column 4: your stone, rival Gong from the bottom. 6 spaces left.');
  assert.equal(W.columnWords(s, 0), 'Column 1: your steamer, steaming from the bottom. 7 spaces left.');
  assert.equal(W.columnLabel(s, 3), 'Column 4, lands in row 3');
  assert.equal(W.columnLabel({ ...s, forcedColumn: 2 }, 3), 'Column 4, not this turn: the Gong says column 3');
  assert.equal(W.columnLabel({ ...s, lockedColumn: 3 }, 3), 'Column 4, locked this turn');
  assert.match(W.boardWords(s), /^Column 1: .* Columns 2, 3, 5, 6 and 7 are empty\. Lines: you 0, rival 0\. First to 2 wins\.$/);
  assert.equal(W.kitWords(s), 'In hand: Chilli, Gong, a seal.');
});

test('moves: columns and exact moves for each kind', () => {
  const s = state({ moves: [...plainMoves(), 'drop|gong|2|-1', 'drop|chilli|3|2', 'drop|chilli|3|4', 'seal|5'] });
  assert.deepEqual([...W.moveKinds(s)].sort(), ['chilli', 'gong', 'plain', 'seal']);
  assert.deepEqual(W.columnsFor(s, 'gong'), [false, false, true, false, false, false, false]);
  assert.deepEqual(W.columnsFor(s, 'seal'), [false, false, false, false, false, true, false]);
  assert.deepEqual(W.movesFor(s, 'chilli', 3), ['drop|chilli|3|2', 'drop|chilli|3|4']);
});

test('saves: hub profile prefix, standalone keys, nothing on a malformed launch', () => {
  const ID = '0123456789abcdef0123456789abcdef';
  const win = p => ({ location: { origin: 'https://o.github.io' }, parent: { location: { origin: 'https://o.github.io', pathname: p } } });
  assert.equal(keyFor(profileFrom('?hubProfile=' + ID, win('/switch/')), 'match'), 'switch-hub-save-v1:' + ID + ':ink-ember:match');
  assert.equal(keyFor(profileFrom('', { location: {}, parent: null }), 'match'), 'ink-ember-match');
  const mem = new Map();
  const s = createStore(profileFrom('?hubProfile=' + ID, win('/elsewhere/')), { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) });
  assert.equal(s.write('match', {}), false);
  assert.equal(mem.size, 0);
});

test('new game: choose a rival, play a column, and the save that follows', () => {
  const { d, w, q, calls, unity, choice } = page();
  assert.equal(q('screen-title').textContent, 'Ink & Ember');
  assert.ok(choice('New game (loading…)').disabled, 'no play before Unity loads');
  w.inkUnityReady(unity);
  assert.ok(calls.some(c => c[0] === 'RequestState'));
  w.inkGameState(JSON.stringify(state()));                    // Unity's own fresh board: not saved
  assert.equal(w.localStorage.getItem('ink-ember-match'), null);
  choice('New game').click();
  assert.equal(q('screen-title').textContent, 'Choose a rival');
  choice('The Neighbouring Chef').click();
  assert.deepEqual(calls[calls.length - 1], ['ResetGame', 'chef']);
  assert.equal(q('screen-title').textContent, 'Your turn');
  assert.equal(JSON.parse(w.localStorage.getItem('ink-ember-match')).save.split('~')[0], 'chef', 'saved at the start of your turn');
  assert.equal(q('columns').hidden, false);
  assert.equal(q('columns').children[3].getAttribute('aria-label'), 'Column 4, lands in row 1');
  q('columns').children[3].click();
  assert.deepEqual(calls[calls.length - 1], ['PlayMove', 'drop|plain|3|-1']);
  assert.equal(q('screen-title').textContent, 'The Regular\'s turn');
  assert.ok(q('columns').children[0].disabled, 'columns are off during the rival\'s turn');
  assert.ok(JSON.parse(w.localStorage.getItem('ink-ember-match')).save, 'the rival\'s turn doesn\'t overwrite the save');
  d.window.close();
});

test('chips: choose one, see only its columns, cancel or play it', () => {
  const { d, w, q, calls, unity, choice, push } = page();
  w.inkUnityReady(unity);
  choice('New game').click(); choice('The Regular').click();
  push(state({ moves: [...plainMoves(), 'drop|gong|2|-1', 'drop|chilli|3|2', 'drop|chilli|3|4'], kitIds: ['chilli', 'gong', 'ember'], kitCharges: [1, 1, 1], seals: 0 }));
  choice('Use a chip or seal').click();
  assert.equal(q('screen-title').textContent, 'Chips and seals');
  assert.ok(choice('Ember (not this turn)').disabled);
  choice('Gong').click();
  assert.equal(q('screen-title').textContent, 'Your turn: Gong');
  const cols = [...q('columns').children];
  assert.deepEqual(cols.map(b => b.disabled), [true, true, false, true, true, true, true]);
  assert.equal(cols[2].getAttribute('aria-label'), 'Gong in column 3');
  choice('Cancel Gong').click();
  assert.equal(q('screen-title').textContent, 'Your turn');
  choice('Use a chip or seal').click(); choice('Chilli').click();
  q('columns').children[3].click();
  assert.equal(q('screen-title').textContent, 'Chilli in column 4');
  choice('Lock column 5').click();
  assert.deepEqual(calls[calls.length - 1], ['PlayMove', 'drop|chilli|3|4']);
  d.window.close();
});

test('five in a row: you choose which four turn to stone', () => {
  const { d, w, q, calls, unity, choice, push } = page();
  w.inkUnityReady(unity);
  choice('New game').click(); choice('The Regular').click();
  push(state({ save: '', moves: ['choose|0', 'choose|1'], choices: ['across row 1, columns 1 to 4', 'across row 1, columns 2 to 5'], message: 'You have a line of 5. Choose which four turn to stone.' }));
  assert.equal(q('screen-title').textContent, 'Choose your line');
  assert.ok([...q('columns').children].every(b => b.disabled), 'no drops while choosing');
  choice('Stone across row 1, columns 2 to 5').click();
  assert.deepEqual(calls[calls.length - 1], ['PlayMove', 'choose|1']);
  d.window.close();
});

test('the menu pauses the rival; Continue restores the saved game into Unity', () => {
  const save = 'rider~v1|7|8|2|1|1|1,0|1,0|0,0|0,0,0,0,0,0,0,0;0,0,1,0,0,0,0,0|-1|-1|' + '000'.repeat(56);
  const saved = { v: 2, save, rivalName: 'The Delivery Rider', playerScore: 1, rivalScore: 0 };
  const { d, w, q, calls, unity, choice } = page({ saved });
  w.inkUnityReady(unity);
  assert.match(q('body').textContent, /against The Delivery Rider: lines, you 1/);
  choice('Continue game').click();
  assert.deepEqual(calls.find(c => c[0] === 'LoadState'), ['LoadState', save]);
  assert.equal(q('screen-title').textContent, 'Your turn');
  assert.match(q('score').textContent, /you 1/);
  choice('Menu').click();
  assert.deepEqual(calls[calls.length - 1], ['SetPaused', '1']);
  choice('Resume').click();
  assert.deepEqual(calls[calls.length - 1], ['SetPaused', '0']);
  d.window.close();
});

test('the end of a match clears the save and offers Play again', () => {
  const { d, w, q, calls, unity, choice, push } = page();
  w.inkUnityReady(unity);
  choice('New game').click(); choice('The Delivery Rider').click();
  push(state({ ended: true, winner: 1, playerTurn: false, playerScore: 2, moves: [], save: '', message: 'Double line! You scored 2 lines at once. You win the match.', legal: Array(7).fill(false) }));
  assert.equal(q('screen-title').textContent, 'You win!');
  assert.equal(w.localStorage.getItem('ink-ember-match'), null);
  choice('Play again').click();
  assert.deepEqual(calls[calls.length - 1], ['ResetGame', 'rider']);
  d.window.close();
});

test('the manifest is one the switch hub accepts', () => {
  const m = JSON.parse(fs.readFileSync(path.join(root, 'hub.config.json'), 'utf8'));
  assert.equal(m.schemaVersion, 1);
  assert.equal(m.id, require(path.join(root, 'store.js')).GAME_ID);
  assert.ok(m.title.length <= 80 && m.description.length <= 200);
  assert.equal(typeof m.hubs.switch, 'boolean');
  assert.equal(typeof m.hubs.benny, 'boolean');
  assert.ok(fs.existsSync(path.join(root, m.image)));
});
