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
    message: 'Your turn.', rival: 'regular', rivalName: 'The Gardener',
    owners: Array(56).fill(0), states: Array(56).fill(0), chips: Array(56).fill(0), stones: Array(56).fill(false),
    legal: Array(7).fill(true), moves: plainMoves(), choices: [], lockedColumn: -1, forcedColumn: -1, seals: 1,
    kitIds: ['chilli', 'gong'], kitCharges: [1, 1], save: '', lastColumn: -1, lastRow: -1, lastOwner: 0, ...over };
  if (!('save' in over) && s.playerTurn && !s.ended) s.save = s.rival + '~v1|7|8|2|1|1|0,0|1,0|0,0|0,0,1,0,0,1,0,0;0,0,0,0,0,0,0,0|-1|-1|' + '000'.repeat(56);
  return s;
}

// The 4×4×4 steamer tower: 16 spots, 4 trays.
const SPOTS = 16, TRAYS = 4;
function towerState(over = {}) {
  const n = SPOTS * TRAYS;
  return state({ columns: SPOTS, rows: TRAYS, width: 4, depth: 4, board: 'tower4', view: 'tower',
    owners: Array(n).fill(0), states: Array(n).fill(0), chips: Array(n).fill(0), stones: Array(n).fill(false),
    legal: Array(SPOTS).fill(true), moves: [...Array(SPOTS).keys()].map(c => 'drop|plain|' + c + '|-1'),
    wins: [], threats: [], gifts: [],
    save: 'regular~v2|4|4|4|2|1|1|0,0|1,0|0,0|0,0,1,0,0,1,0,0;0,0,0,0,0,0,0,0|-1|-1|' + '000'.repeat(n), ...over });
}

// A page with a stand-in Unity that answers like InkGame.cs does.
function page({ search = '', saved = null, chipsSeen = true } = {}) {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const d = new JSDOM(html, { url: 'https://example.test/ink-ember/' + search, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = d.window;
  w.matchMedia = () => ({ matches: false });
  if (saved) w.localStorage.setItem('ink-ember-match', JSON.stringify(saved));
  if (chipsSeen) w.localStorage.setItem('ink-ember-prefs', JSON.stringify({ chipsSeen: true }));   // past the Your two chips card
  for (const f of ['scan-core.js', 'store.js', 'hub.js', 'speech.js', 'ink-words.js', 'ink-access.js']) w.eval(fs.readFileSync(path.join(root, f), 'utf8'));
  const calls = [];
  let current = state();
  const unity = { SendMessage(obj, method, arg) {
    calls.push([method, arg]);
    if (method === 'ResetGame') {
      const [rival, board] = arg.split('|');
      current = board === 'flat' ? state({ rival, message: 'New game. Your turn. Choose a column.' }) : towerState({ rival, message: 'New game. Your turn. Choose a spot.' });
      w.inkGameState(JSON.stringify(current));
    }
    if (method === 'LoadState' && !arg.startsWith('puzzle~')) { current = state({ playerScore: 1, message: 'Game restored. Your turn.' }); w.inkGameState(JSON.stringify(current)); }
    if (method === 'PlayMove') {
      const [, chip, col] = arg.split('|'), c = Number(col);
      const C = current.columns, owners = current.owners.slice(), states = current.states.slice();
      let r = 0; while (states[r * C + c]) r++;
      owners[r * C + c] = 1; states[r * C + c] = 1;
      current = { ...current, owners, states, playerTurn: false, moves: [], save: '', wins: [], threats: [], gifts: [], message: 'You placed a ' + chip + ' counter in column ' + (c + 1) + ', row ' + (r + 1) + '.', legal: Array(C).fill(false) };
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
  const base = { rivalName: 'The Gardener', playerScore: 0, rivalScore: 0 };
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
  assert.ok(choice('Play vs. Tea Room Staff (loading…)').disabled, 'no play before Unity loads');
  w.inkUnityReady(unity);
  assert.ok(calls.some(c => c[0] === 'RequestState'));
  w.inkGameState(JSON.stringify(state()));                    // Unity's own fresh board: not saved
  assert.equal(w.localStorage.getItem('ink-ember-match'), null);
  choice('Play vs. Tea Room Staff').click();
  assert.equal(q('screen-title').textContent, 'Choose your opponent');
  choice('The Monk').click(); choice('The flat board').click(); choice('You start').click();
  assert.deepEqual(calls.at(-2), ['ResetGame', 'chef|flat|you']);
  assert.equal(calls.at(-1)[0], 'HighlightColumn');
  assert.equal(q('screen-title').textContent, 'Your turn');
  assert.equal(JSON.parse(w.localStorage.getItem('ink-ember-match')).save.split('~')[0], 'chef', 'saved at the start of your turn');
  assert.equal(q('columns').hidden, true, 'no grid of buttons: the columns are choices beside the board');
  choice('Column 4, lands in row 1').click();
  assert.deepEqual(calls.at(-2), ['PlayMove', 'drop|plain|3|-1']);
  assert.deepEqual(calls.at(-1), ['HighlightColumn', '-1|#c8402f|']);
  assert.equal(q('screen-title').textContent, 'The Gardener\'s turn');
  assert.ok(![...q('choices').children].some(b => b.textContent.startsWith('Column')), 'no columns during the rival\'s turn');
  assert.ok(JSON.parse(w.localStorage.getItem('ink-ember-match')).save, 'the rival\'s turn doesn\'t overwrite the save');
  d.window.close();
});

// Chips: Chilli and Spark are in play (CHIPS_IN_PLAY in ink-access.js).
test('chips: the hand of tiles readies a chip, shows only its columns, and puts it back', () => {
  const { d, w, q, calls, unity, choice, push } = page();
  w.inkUnityReady(unity);
  choice('Play vs. Tea Room Staff').click(); choice('The Gardener').click(); choice('The flat board').click(); choice('You start').click();
  push(state({ moves: [...plainMoves(), 'drop|gong|2|-1', 'drop|chilli|3|2', 'drop|chilli|3|4'], kitIds: ['chilli', 'gong', 'ember'], kitCharges: [1, 2, 1], seals: 0 }));
  const tile = name => [...q('hand').children].find(b => b.querySelector('.name').textContent === name);
  assert.equal(q('hand').hidden, false, 'your hand shows on your turn');
  assert.deepEqual([...q('hand').children].map(b => b.querySelector('.name').textContent), ['Plain', 'Chilli', 'Gong', 'Ember']);
  assert.equal(tile('Plain').getAttribute('aria-pressed'), 'true');
  assert.ok(tile('Ember').disabled);
  assert.equal(tile('Ember').getAttribute('aria-label'), 'Ember, not this turn');
  assert.equal(tile('Gong').querySelector('.count').textContent, '×2');
  assert.ok(!choice('Use a chip or seal'), 'no separate chips menu');
  tile('Gong').click();
  assert.equal(q('screen-title').textContent, 'Your turn: Gong');
  assert.equal(tile('Gong').getAttribute('aria-pressed'), 'true');
  const cols = [...q('choices').children].slice(0, 7);
  assert.deepEqual(cols.map(b => b.disabled), [true, true, false, true, true, true, true]);
  assert.equal(cols[2].textContent, 'Gong in column 3');
  tile('Gong').click();                                     // choose it again: back to plain
  assert.equal(q('screen-title').textContent, 'Your turn');
  tile('Chilli').click();
  [...q('choices').children][3].click();
  assert.equal(q('screen-title').textContent, 'Chilli in column 4');
  choice('Lock column 5').click();
  assert.deepEqual(calls[calls.length - 1], ['PlayMove', 'drop|chilli|3|4']);
  d.window.close();
});

test('scanning onto a chip tile lights every spot it can go', async () => {
  const { d, w, q, calls, unity, choice, push } = page();
  w.inkUnityReady(unity);
  choice('Play vs. Tea Room Staff').click(); choice('The Gardener').click(); choice('The flat board').click(); choice('You start').click();
  push(state({ moves: [...plainMoves(), 'drop|gong|2|-1', 'drop|gong|5|-1'], kitIds: ['gong'], kitCharges: [1], seals: 0 }));
  const pause = ms => new Promise(r => setTimeout(r, ms));
  const press = async code => {
    w.document.dispatchEvent(new w.KeyboardEvent('keydown', { code, bubbles: true })); await pause(70);
    w.document.dispatchEvent(new w.KeyboardEvent('keyup', { code, bubbles: true })); await pause(70);
  };
  assert.ok(choice('Column 1, lands in row 1').classList.contains('scan-hi'));
  for (let i = 0; i < 8; i++) await press('Space');         // seven columns, Plain, then Gong
  const last = calls.filter(c => c[0] === 'HighlightColumn').pop()[1].split('|');
  assert.deepEqual([last[0], last[2]], ['2,5', 'GONG']);
  await press('Enter');
  assert.equal(q('screen-title').textContent, 'Your turn: Gong');
  d.window.close();
});

test('five in a row: you choose which four turn to stone', () => {
  const { d, w, q, calls, unity, choice, push } = page();
  w.inkUnityReady(unity);
  choice('Play vs. Tea Room Staff').click(); choice('The Gardener').click(); choice('The flat board').click(); choice('You start').click();
  push(state({ save: '', moves: ['choose|0', 'choose|1'], choices: ['across row 1, columns 1 to 4', 'across row 1, columns 2 to 5'], message: 'You have a line of 5. Choose which four turn to stone.' }));
  assert.equal(q('screen-title').textContent, 'Choose your line');
  assert.ok(![...q('choices').children].some(b => b.textContent.startsWith('Column')), 'no drops while choosing');
  choice('Stone across row 1, columns 2 to 5').click();
  assert.deepEqual(calls[calls.length - 1], ['PlayMove', 'choose|1']);
  d.window.close();
});

test('the menu pauses the rival; Continue restores the saved game into Unity', () => {
  const save = 'rider~v1|7|8|2|1|1|1,0|1,0|0,0|0,0,0,0,0,0,0,0;0,0,1,0,0,0,0,0|-1|-1|' + '000'.repeat(56);
  const saved = { v: 2, save, rivalName: 'The Tea Master', playerScore: 1, rivalScore: 0 };
  const { d, w, q, calls, unity, choice } = page({ saved });
  w.inkUnityReady(unity);
  assert.match(q('body').textContent, /against The Tea Master: lines, you 1/);
  choice('Continue game').click();
  assert.deepEqual(calls.find(c => c[0] === 'LoadState'), ['LoadState', save]);
  assert.equal(q('screen-title').textContent, 'Your turn');
  assert.match(q('score').textContent, /You 1/);
  choice('Menu').click();
  assert.deepEqual(calls.at(-2), ['SetPaused', '1']);
  assert.deepEqual(calls.at(-1), ['HighlightColumn', '-1|#c8402f|']);
  choice('Resume').click();
  assert.deepEqual(calls.at(-2), ['SetPaused', '0']);
  assert.equal(calls.at(-1)[0], 'HighlightColumn');
  d.window.close();
});

test('the end of a match clears the save and offers Play again', () => {
  const { d, w, q, calls, unity, choice, push } = page();
  w.inkUnityReady(unity);
  choice('Play vs. Tea Room Staff').click(); choice('The Tea Master').click(); choice('The flat board').click(); choice('You start').click();
  push(state({ ended: true, winner: 1, playerTurn: false, playerScore: 2, moves: [], save: '', message: 'Double line! You scored 2 lines at once. You win the match.', legal: Array(7).fill(false) }));
  assert.equal(q('screen-title').textContent, 'You win!');
  assert.equal(w.localStorage.getItem('ink-ember-match'), null);
  choice('Play again').click();
  assert.deepEqual(calls.at(-2), ['ResetGame', 'rider|flat|you']);
  assert.equal(calls.at(-1)[0], 'HighlightColumn');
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

// ── The steamer tower ──────────────────────────────────────
test('tower states: checked for their own shape', () => {
  assert.ok(W.readState(JSON.stringify(towerState())));
  assert.equal(W.readState(JSON.stringify(towerState({ width: 5 }))), null, 'width × depth must match the spots');
  const floating = towerState(); floating.owners[SPOTS + 5] = 1; floating.states[SPOTS + 5] = 1;   // tray 2, nothing under it
  assert.equal(W.readState(JSON.stringify(floating)), null);
  assert.equal(W.readState(JSON.stringify(towerState({ wins: [16] }))), null, 'hint spots must exist');
});

test('the tower in words: spots named like a map, floor by floor, stacks from the bottom', () => {
  const s = towerState();
  const put = (spot, tray, owner, st = 1, chip = 0) => { const i = tray * SPOTS + spot; s.owners[i] = owner; s.states[i] = st; s.chips[i] = chip; };
  put(0, 0, 1); put(1, 0, 1); put(6, 0, 2); put(6, 1, 1, 2); put(15, 0, 2, 1, 5);
  assert.equal(W.spotName(s, 6), 'B3');
  assert.equal(W.columnWords(s, 6), 'B3: rival, your stone from the bottom. 2 floors left.');
  assert.equal(W.columnLabel(s, 6), 'B3, lands on floor 3');
  assert.equal(W.columnLabel({ ...s, forcedColumn: 15 }, 6), 'B3, not this turn: the Gong says D4');
  assert.equal(W.trayWords(s, 0), 'Floor 1: yours at A1 and A2; rival at B3; rival Gong at D4. 12 spots empty.');
  assert.equal(W.trayWords(s, 2), 'Floor 3: empty.');
  assert.equal(W.boardWords(s), 'Floor 1: yours at A1 and A2; rival at B3; rival Gong at D4. 12 spots empty. Floor 2: your stone at B3. 15 spots empty. Floors 3 to 4 are empty. Lines: you 0, rival 0. First to 2 wins.');
});

test('lines to watch: your lines, the rival\'s, and spots that give one away', () => {
  assert.equal(W.hintWords(towerState()), 'Nobody can make a line in one move, and no spot gives one away.');
  assert.equal(W.hintWords(towerState({ wins: [3], threats: [5], gifts: [9, 10] })),
    'You can make a line now at A4. The Gardener can make a line at B2. Block it by playing there. Careful: a counter at C2 and C3 would let The Gardener make a line on top of it.');
});

test('a tower game: choose the board, then scan row by row and spot by spot', async () => {
  const { d, w, q, calls, unity, choice } = page();
  w.inkUnityReady(unity);
  choice('Play vs. Tea Room Staff').click(); choice('The Gardener').click();
  assert.equal(q('screen-title').textContent, 'Choose a board');
  choice('The garden pagoda').click(); choice('You start').click();
  assert.deepEqual(calls.at(-2), ['ResetGame', 'regular|tower4|you']);
  assert.equal(calls.at(-1)[0], 'HighlightColumn');
  assert.equal(q('screen-title').textContent, 'Your turn');
  // As in the other switch games' grid pickers: rows first, beside the board.
  assert.deepEqual([...q('choices').children].slice(0, 4).map(b => b.textContent), ['Row A', 'Row B', 'Row C', 'Row D']);
  assert.ok(choice('Turn the tower') && choice('Lines to watch'));

  const pause = ms => new Promise(r => setTimeout(r, ms));
  const press = async code => {
    w.document.dispatchEvent(new w.KeyboardEvent('keydown', { code, bubbles: true }));
    await pause(70);
    w.document.dispatchEvent(new w.KeyboardEvent('keyup', { code, bubbles: true }));
    await pause(70);                                        // the scanner ignores presses closer than 50 ms
  };
  const lastHighlight = () => calls.filter(c => c[0] === 'HighlightColumn').pop()[1].split('|');
  // Manual play already highlights Row A; one press advances to Row B.
  assert.ok(choice('Row A').classList.contains('scan-hi'));
  assert.deepEqual([lastHighlight()[0], lastHighlight()[2]], ['0,1,2,3', 'ROW A'], 'Unity lights the whole row and labels it');
  await press('Space');                                     // row B
  assert.equal(lastHighlight()[0], '4,5,6,7');
  await press('Enter');                                     // open row B: its spots
  assert.equal(q('screen-title').textContent, 'Row B');
  assert.deepEqual([lastHighlight()[0], lastHighlight()[2]], ['4', 'B1']);
  assert.ok(choice('B1, lands on floor 1') && choice('Back to rows'));
  await press('Space'); await press('Space');              // B3
  assert.equal(lastHighlight()[0], '6');
  await press('Enter');
  assert.deepEqual(calls.filter(c => c[0] === 'PlayMove').pop(), ['PlayMove', 'drop|plain|6|-1']);
  d.window.close();
});

test('manual flat board: six Next presses and Select reach the last column', async () => {
  const { d, w, q, calls, unity, choice } = page();
  w.inkUnityReady(unity);
  choice('Play vs. Tea Room Staff').click(); choice('The Gardener').click(); choice('The flat board').click(); choice('You start').click();
  const pause = ms => new Promise(r => setTimeout(r, ms));
  const press = async code => {
    w.document.dispatchEvent(new w.KeyboardEvent('keydown', { code, bubbles: true })); await pause(70);
    w.document.dispatchEvent(new w.KeyboardEvent('keyup', { code, bubbles: true })); await pause(70);
  };
  const moves = () => calls.filter(c => c[0] === 'PlayMove');
  await pause(750);
  for (let col = 1; col <= 7; col++) {
    assert.ok(q('choices').querySelector('.scan-hi').textContent.startsWith('Column ' + col + ','));
    if (col < 7) await press('Space');
  }
  await press('Enter');
  assert.deepEqual(moves(), [['PlayMove', 'drop|plain|6|-1']]);
  d.window.close();
});

test('a double press opens a row without placing a counter; a settled press places it', async () => {
  const { d, w, q, calls, unity, choice } = page();
  w.inkUnityReady(unity);
  choice('Play vs. Tea Room Staff').click(); choice('The Gardener').click(); choice('The garden pagoda').click(); choice('You start').click();
  const pause = ms => new Promise(r => setTimeout(r, ms));
  const press = async code => {
    w.document.dispatchEvent(new w.KeyboardEvent('keydown', { code, bubbles: true })); await pause(70);
    w.document.dispatchEvent(new w.KeyboardEvent('keyup', { code, bubbles: true })); await pause(70);
  };
  const moves = () => calls.filter(c => c[0] === 'PlayMove');
  for (let i = 0; i < 4; i++) await press('Enter');
  assert.equal(q('screen-title').textContent, 'Row A');
  assert.ok(choice('A1, lands on floor 1').classList.contains('scan-hi'), 'still on the first spot');
  assert.equal(moves().length, 0, 'rapid presses place nothing');
  await pause(750); await press('Enter');
  assert.deepEqual(moves(), [['PlayMove', 'drop|plain|0|-1']]);
  d.window.close();
});

test('turning the tower, on the board', () => {
  const { d, w, q, calls, unity, choice, push } = page();
  w.inkUnityReady(unity);
  choice('Play vs. Tea Room Staff').click(); choice('The Gardener').click(); choice('The garden pagoda').click(); choice('You start').click();
  choice('Turn the tower').click();
  assert.equal(q('screen-title').textContent, 'Turn the tower');
  choice('Turn left').click();
  assert.deepEqual(calls[calls.length - 1], ['TurnView', 'left']);
  assert.ok(q('app').classList.contains('board'), 'the tower stays in view');
  assert.equal(choice('Floors side by side'), undefined);
  d.window.close();
});

test('floor maps: Lines to watch marks them, and a click on a landing cell plays it', () => {
  const { d, w, q, calls, unity, choice, push } = page();
  w.inkUnityReady(unity);
  choice('Play vs. Tea Room Staff').click(); choice('The Gardener').click(); choice('The garden pagoda').click(); choice('You start').click();
  push(towerState({ wins: [5], threats: [6], gifts: [9] }));
  choice('Lines to watch').click();
  assert.equal(q('readout').hidden, false, 'the words show on the board');
  assert.ok(q('trays').querySelector('.cell.win'), 'your line is marked');
  assert.ok(q('trays').querySelector('.cell.threat'), 'the rival\'s line is marked');
  assert.ok(q('trays').querySelector('.cell.gift'), 'the spot not to play under is marked');
  q('trays').querySelector('[data-spot="6"]').click();
  assert.deepEqual(calls.filter(c => c[0] === 'PlayMove').pop(), ['PlayMove', 'drop|plain|6|-1']);
  assert.equal(q('readout').hidden, true, 'the words go once a move is made');
  d.window.close();
});

test('reviewing a tower: a floor, then the stacks in a row', () => {
  const { d, w, q, unity, choice, push } = page();
  w.inkUnityReady(unity);
  choice('Play vs. Tea Room Staff').click(); choice('The Gardener').click(); choice('The garden pagoda').click(); choice('You start').click();
  const s = towerState(); s.owners[5] = 1; s.states[5] = 1; push(s);
  choice('Menu').click(); choice('Review the tower').click();
  choice('Floor 1').click();
  assert.equal(q('body').firstChild.textContent, 'Floor 1: yours at B2. 15 spots empty.');
  choice('Stacks in row B').click();
  choice('Stack B2').click();
  assert.equal(q('body').firstChild.textContent, 'B2: yours from the bottom. 3 floors left.');
  d.window.close();
});

test('the page\'s puzzle list matches the rules engine\'s', () => {
  const cs = fs.readFileSync(path.join(__dirname, '..', 'Assets', 'Scripts', 'Rules', 'InkPuzzles.cs'), 'utf8');
  const engine = [...cs.matchAll(/Id = "(\w+)", Title = "([^"]+)", Moves = (\d)(?:, Kit = Chip\.(\w+))?/g)]
    .map(m => Object.assign({ id: m[1], title: m[2], moves: Number(m[3]) }, m[4] ? { chip: m[4].toLowerCase() } : {}));
  assert.deepEqual(W.PUZZLES, engine);
});

test('two players, and choosing who starts', () => {
  const { d, w, q, calls, unity, choice } = page();
  w.inkUnityReady(unity);
  choice('Play vs. Tea Room Staff').click(); choice('A friend, on this device').click(); choice('The garden pagoda').click();
  assert.equal(q('screen-title').textContent, 'Who starts?');
  choice('Ember starts').click();
  assert.deepEqual(calls.filter(c => c[0] === 'ResetGame').pop(), ['ResetGame', 'friend|tower4|rival']);
  d.window.close();
});

test('take back returns to the start of your previous turn', () => {
  const { d, w, q, calls, unity, choice, push } = page();
  w.inkUnityReady(unity);
  choice('Play vs. Tea Room Staff').click(); choice('The Gardener').click(); choice('The garden pagoda').click(); choice('You start').click();
  assert.equal(choice('Take back'), undefined, 'nothing to take back yet');
  const first = calls.length;
  const owners = Array(64).fill(0), states = Array(64).fill(0);
  owners[0] = 1; states[0] = 1; owners[1] = 2; states[1] = 1;
  push(towerState({ owners, states, save: 'regular~v2|second' }));
  choice('Take back').click();
  const back = calls.slice(first).filter(c => c[0] === 'LoadState').pop();
  assert.ok(back && back[1].endsWith('~takeback') && !back[1].includes('second'), 'loads the earlier position');
  d.window.close();
});

test('puzzles: listed, started, solved and remembered, with a challenge for all of them', () => {
  const { d, w, q, calls, unity, choice, push } = page();
  w.inkUnityReady(unity);
  choice('Puzzles: learn to play').click();
  assert.equal(q('screen-title').textContent, 'Puzzles');
  choice('1. Corner to corner · 1 move').click();
  assert.deepEqual(calls[calls.length - 1], ['StartPuzzle', 'p1']);
  push(towerState({ puzzle: 'p1', puzzleLeft: 1, puzzleHint: 'Look at floor 1.', target: 1, save: '', message: 'Corner to corner. Your turn: last move.' }));
  assert.ok(choice('Hint'), 'a hint on offer');
  assert.equal(choice('Take back'), undefined, 'no take back in puzzles');
  push(towerState({ puzzle: 'p1', puzzleLeft: 1, target: 1, save: '', ended: true, playerTurn: false, winner: 1, playerScore: 1, message: 'You win the match.' }));
  assert.equal(q('screen-title').textContent, 'Solved!');
  assert.ok(choice('Next puzzle: Up a stack'));
  assert.ok(JSON.parse(w.localStorage.getItem('ink-ember-puzzles')).p1, 'remembered');
  d.window.close();
});

test('puzzle saves are independent, resume, retain safely on cancel, and clear only on result', () => {
  const normal = W.toSave(state());
  const { d, w, q, calls, unity, choice, push } = page({ saved: normal });
  const puzzleState = towerState({ puzzle: 'p4', puzzleLeft: 1, target: 1,
    save: 'puzzle~p4~1~v2|4|4|4|1|1|1|0,0|0,0|0,0|x' });
  w.inkUnityReady(unity);
  choice('Puzzles: learn to play').click();
  choice('4. Two at once · 2 moves').click();
  push(puzzleState);
  const runs = () => JSON.parse(w.localStorage.getItem('ink-ember-puzzle-runs'));
  assert.equal(runs().p4.save, puzzleState.save);
  assert.equal(W.toSave(puzzleState), null);
  assert.ok(!W.validPuzzleSave(runs().p4, 'p6'));
  assert.ok(!W.validPuzzleSave({ ...runs().p4, left: 2 }, 'p4'));
  assert.deepEqual(JSON.parse(w.localStorage.getItem('ink-ember-match')), normal);
  push({ ...puzzleState, playerTurn: false, save: '' });
  assert.equal(runs().p4.save, puzzleState.save, 'rival turn keeps previous stable turn');
  choice('Menu').click(); choice('Main menu').click(); choice('Puzzles: learn to play').click();
  choice('4. Two at once · 1 move left · saved').click();
  choice('Start puzzle again…').click(); choice('Keep saved puzzle').click();
  assert.equal(runs().p4.save, puzzleState.save);
  choice('Resume puzzle').click();
  assert.ok(calls.some(c => c[0] === 'LoadState' && c[1] === puzzleState.save));
  // The real engine's rejection must retain the record and not overwrite any other game.
  push({ ...puzzleState, puzzleRestoreFailed: true });
  assert.ok(q('body').textContent.includes('could not be restored'));
  assert.equal(runs().p4.save, puzzleState.save);
  choice('Back').click(); choice('4. Two at once · 1 move left · saved').click();
  choice('Resume puzzle').click(); push(puzzleState);
  push({ ...puzzleState, ended: true, playerTurn: false, winner: 1, playerScore: 1, save: '' });
  assert.equal(q('screen-title').textContent, 'Solved!');
  assert.equal(runs().p4, undefined);
  assert.ok(JSON.parse(w.localStorage.getItem('ink-ember-puzzles')).p4);
  assert.deepEqual(JSON.parse(w.localStorage.getItem('ink-ember-match')), normal);
  d.window.close();
});

test('challenges: a win against the Chef is recorded and listed', () => {
  const { d, w, q, calls, unity, choice, push } = page();
  w.inkUnityReady(unity);
  choice('Play vs. Tea Room Staff').click(); choice('The Monk').click(); choice('The garden pagoda').click(); choice('You start').click();
  push(towerState({ rival: 'chef', rivalName: 'The Monk', ended: true, playerTurn: false, winner: 1, playerScore: 2, rivalScore: 0, first: 1, save: '', message: 'You win the match.' }));
  assert.match(q('status').textContent, /Achievements earned: .*First win, Clean sweep, Outwait the Monk/);
  choice('Main menu').click(); choice('Achievements').click();
  assert.equal(q('screen-title').textContent, 'Achievements');
  assert.match(q('body').textContent, /✓ First win/);
  d.window.close();
});

test('main menu: puzzles first as the way to learn, then play against the tea room staff', () => {
  const { d, w, q, unity } = page();
  w.inkUnityReady(unity);
  assert.deepEqual([...q('choices').children].map(b => b.textContent), ['Puzzles: learn to play', 'Play vs. Tea Room Staff', 'Achievements', 'How to play', 'Settings', 'Exit game']);
  assert.match(q('body').textContent, /puzzles teach the game, and its two chips/);
  d.window.close();
});

test('chips: a player who skipped the chip puzzles is shown what Spark and Chilli do, once', () => {
  const { d, w, q, calls, unity, choice } = page({ chipsSeen: false });
  w.inkUnityReady(unity);
  choice('Play vs. Tea Room Staff').click(); choice('The Gardener').click(); choice('The garden pagoda').click(); choice('You start').click();
  assert.equal(q('screen-title').textContent, 'Your two chips');
  assert.match(q('body').textContent, /Spark locks its own spot/);
  assert.match(q('body').textContent, /Chilli locks a spot beside it/);
  assert.ok(!calls.some(c => c[0] === 'ResetGame'), 'the match waits for the player');
  choice('Learn them with two puzzles').click();
  assert.deepEqual(calls[calls.length - 1], ['StartPuzzle', 'spark1']);
  assert.equal(JSON.parse(w.localStorage.getItem('ink-ember-prefs')).chipsSeen, true, 'shown once');
  d.window.close();
});

test('puzzles: the chip lessons sit after Two at once and say which chip they teach', () => {
  const { d, w, q, unity, choice } = page();
  w.inkUnityReady(unity);
  choice('Puzzles: learn to play').click();
  const labels = [...q('choices').children].map(b => b.textContent);
  assert.equal(labels[4], '5. Spark: guard the stack · 2 moves');
  assert.equal(labels[5], '6. Chilli: lock the gap · 2 moves');
  d.window.close();
});

test('hub: the manifest declares every achievement the page can award, and puzzle master counts every puzzle', () => {
  const m = JSON.parse(fs.readFileSync(path.join(root, 'hub.config.json'), 'utf8'));
  assert.deepEqual(m.hubs, { switch: true, benny: false }, 'listed on the switch hub only');
  assert.deepEqual(m.achievements.map(a => a.id), W.CHALLENGES.map(c => c.hub));
  for (const a of m.achievements) assert.match(a.id, /^[a-z0-9_-]{1,80}$/);
  const pm = m.achievements.find(a => a.id === 'puzzle-master');
  assert.deepEqual(pm.progress, { event: 'puzzle-solved', target: W.PUZZLES.length });
  assert.equal(W.CHALLENGES.find(c => c.hub === 'puzzle-master').progress, 'puzzle-solved');
});

test('how to play describes only the selected physical switch mode', () => {
  const { d, q, choice } = page();
  try {
    for (const auto of [true, false]) {
      choice('Settings').click();
      const toggle = [...q('choices').children].find(b => b.textContent.startsWith('Auto scan:'));
      assert.ok(toggle);
      if (toggle.textContent.includes('On') !== auto) toggle.click();
      choice('Back').click();
      choice('How to play').click();
      for (let i = 0; i < 12 && !q('screen-title').textContent.includes('Your switches'); i++) {
        [...q('choices').children].find(b => b.textContent.startsWith('Next page:')).click();
      }
      assert.match(q('screen-title').textContent, /Your switches/);
      const text = q('body').textContent;
      assert.doesNotMatch(text, /\b(Space|Enter)\b/);
      if (auto) {
        assert.match(text, /press your switch/i);
        assert.doesNotMatch(text, /Next switch|Select switch/);
      } else {
        assert.match(text, /Next switch/);
        assert.match(text, /Select switch/);
      }
      choice('Back').click();
    }
  } finally { d.window.close(); }
});
