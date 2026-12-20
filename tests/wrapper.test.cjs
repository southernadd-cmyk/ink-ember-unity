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
function state(over = {}) {
  return { columns: COLS, rows: ROWS, playerScore: 0, rivalScore: 0, playerTurn: true, ended: false, message: 'Your turn.',
    owners: Array(56).fill(0), stones: Array(56).fill(false), legal: Array(7).fill(true), lastColumn: -1, lastRow: -1, lastOwner: 0, ...over };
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
    if (method === 'ResetGame') { current = state({ message: 'New game. Your turn. Choose a column.' }); w.inkGameState(JSON.stringify(current)); }
    if (method === 'LoadState') { const m = JSON.parse(arg); current = state({ ...m, message: 'Game restored. Your turn.' }); delete current.v; w.inkGameState(JSON.stringify(current)); }
    if (method === 'PlayColumn') {
      const c = Number(arg), owners = current.owners.slice();
      let r = 0; while (owners[r * COLS + c]) r++;
      owners[r * COLS + c] = 1;
      current = state({ owners, playerTurn: false, message: 'You placed a counter in column ' + (c + 1) + ', row ' + (r + 1) + '.', legal: Array(7).fill(false) });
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
  const floating = state(); floating.owners[7] = 1;          // row 2 with nothing under it
  assert.equal(W.readState(JSON.stringify(floating)), null);
  const emptyStone = state(); emptyStone.stones[0] = true;   // a stone with no counter
  assert.equal(W.readState(JSON.stringify(emptyStone)), null);
});

test('the board in words: owners, stone and space left, from the bottom', () => {
  const s = state(); s.owners[3] = 1; s.stones[3] = true; s.owners[10] = 2;
  assert.equal(W.columnWords(s, 3), 'Column 4: your stone, rival from the bottom. 6 spaces left.');
  assert.equal(W.columnLabel(s, 3), 'Column 4, lands in row 3');
  assert.match(W.boardWords(s), /^Column 4: .* Columns 1, 2, 3, 5, 6 and 7 are empty\. Lines: you 0, rival 0\. First to 2 wins\.$/);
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

test('new game, a column, and the save that follows', () => {
  const { d, w, q, calls, unity, choice } = page();
  assert.equal(q('screen-title').textContent, 'Ink & Ember');
  assert.ok(choice('New game (loading…)').disabled, 'no play before Unity loads');
  w.inkUnityReady(unity);
  assert.ok(calls.some(c => c[0] === 'RequestState'));
  w.inkGameState(JSON.stringify(state()));                    // Unity's own fresh board: not saved
  assert.equal(w.localStorage.getItem('ink-ember-match'), null);
  choice('New game').click();
  assert.equal(q('screen-title').textContent, 'Your turn');
  assert.equal(q('columns').hidden, false);
  assert.equal(q('columns').children[3].getAttribute('aria-label'), 'Column 4, lands in row 1');
  q('columns').children[3].click();
  assert.ok(calls.some(c => c[0] === 'PlayColumn' && c[1] === '3'));
  assert.equal(q('screen-title').textContent, 'The rival\'s turn');
  assert.ok(q('columns').children[0].disabled, 'columns are off during the rival\'s turn');
  const saved = JSON.parse(w.localStorage.getItem('ink-ember-match'));
  assert.equal(saved.owners[3], 1);
  assert.equal(saved.playerTurn, false);
  d.window.close();
});

test('the menu pauses the rival; Continue restores the saved game into Unity', () => {
  const owners = Array(56).fill(0); owners[0] = 1; owners[1] = 2;
  const saved = { v: 1, owners, stones: Array(56).fill(false), playerScore: 1, rivalScore: 0, playerTurn: true };
  const { d, w, q, calls, unity, choice } = page({ saved });
  w.inkUnityReady(unity);
  choice('Continue game').click();
  const load = calls.find(c => c[0] === 'LoadState');
  assert.deepEqual(JSON.parse(load[1]).owners, owners);
  assert.equal(q('screen-title').textContent, 'Your turn');
  assert.match(q('score').textContent, /you 1/);
  choice('Menu').click();
  assert.deepEqual(calls[calls.length - 1], ['SetPaused', '1']);
  choice('Resume').click();
  assert.deepEqual(calls[calls.length - 1], ['SetPaused', '0']);
  d.window.close();
});

test('the end of a match clears the save and offers Play again', () => {
  const { d, w, q, unity, choice, push } = page();
  w.inkUnityReady(unity);
  choice('New game').click();
  push(state({ ended: true, playerTurn: false, playerScore: 2, message: 'Your four became stone. You scored a line. You win the match.', legal: Array(7).fill(false) }));
  assert.equal(q('screen-title').textContent, 'You win!');
  assert.equal(w.localStorage.getItem('ink-ember-match'), null);
  assert.ok(choice('Play again'));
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
