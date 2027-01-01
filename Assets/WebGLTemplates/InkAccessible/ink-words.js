// Ink & Ember: reading Unity's published state, saving it, and describing the board in words.
// No DOM in here, so tests can drive it directly.
//
// The board is a tower: width × depth spots, each a stack `rows` high (a tower's layers are trays). The
// flat board is a tower one spot deep (7 × 1 × 8), where a spot is a column. Unity
// (Assets/Scripts/InkGame.cs) publishes, per cell (index = row * columns + spot, columns = width × depth,
// spot = y * width + x, row 0 at the bottom): owners (0 none, 1 you, 2 the rival), states (0 empty,
// 1 live, 2 stone, 3 steaming, 4 wall) and chips (an index into CHIPS). Also: legal (plain drops open to
// you, per spot), moves ("drop|chip|spot|target", "seal|spot" or "choose|i"), choices (a line to choose,
// in words), lockedColumn, forcedColumn, seals, kitIds/kitCharges, save, scores, turn, message, rival,
// board, view, and on your turn wins / threats / gifts (spots: where you can make a line, where the
// rival can, and where your counter would hand the rival a line just above it).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.InkWords = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // The flat board's shape, the default before Unity reports a board.
  const COLS = 7, ROWS = 8, TARGET = 2;
  const EMPTY = 0, LIVE = 1, STONE = 2, STEAM = 3, WALL = 4;

  // In the same order as the Chip enum in Rules/InkRules.cs.
  const CHIPS = [
    { id: 'plain', name: 'Plain', summary: 'No extra effect.' },
    { id: 'sesame', name: 'Sesame', summary: 'Earns a coin if it ends up in a scoring line.' },
    { id: 'chilli', name: 'Chilli', short: 'locks beside', summary: 'Locks a spot beside it: the other side can\'t play there on their next turn.' },
    { id: 'spark', name: 'Spark', short: 'locks its spot', summary: 'Locks its own spot: the other side can\'t play on top of it on their next turn.' },
    { id: 'brush', name: 'Brush', summary: 'Restores a used seal if it ends up in a scoring line.' },
    { id: 'gong', name: 'Gong', summary: 'Order up! The rival\'s next counter must go in the same column or spot.' },
    { id: 'steamer', name: 'Steamer', summary: 'Lands steaming: nobody\'s for a turn, then it turns into yours.' },
    { id: 'ember', name: 'Ember', summary: 'Drop it onto one of your stones: that stone comes back to life and can score again.' },
  ];
  const chipById = id => CHIPS.find(c => c.id === id) || null;

  // Each rival's lines, by moment: start, scored (a line of theirs), stung (a line of yours),
  // blocked (they stopped your line), won, lost, draw. Shown beside their face; never spoken.
  const RIVALS = [
    { id: 'regular', name: 'The Gardener', art: 'gardener.jpg', teaches: 'Learns threats and blocks. Makes the odd mistake.', quips: {
      start: ['Mud on my boots, but I\'ll play.', 'A game before the watering?'],
      scored: ['Ha! That one took root.', 'Planted it three moves ago.'],
      stung: ['Oh, well grown.', 'Hm. I was weeding the other floor.'],
      blocked: ['Pruned that one.', 'Not in my garden.'],
      won: ['Good game. Same bench tomorrow?'], lost: ['You\'ve been practising.'], draw: ['Even rows. Fair enough.'] } },
    { id: 'rider', name: 'The Tea Master', art: 'tea-master.jpg', teaches: 'Precise and quick to strike: watch for two threats at once.', quips: {
      start: ['The water is hot. Shall we?', 'One move, one breath.'],
      scored: ['Whisked.', 'Two cups poured at once. You can only drink one.'],
      stung: ['Ah. The tea was too strong.', 'A clean stroke. I bow to it.'],
      blocked: ['Not that cup.', 'Steady hands.'],
      won: ['A well-served game.'], lost: ['You out-poured me.'], draw: ['The pot is empty. Even.'] } },
    { id: 'chef', name: 'The Monk', art: 'monk.jpg', teaches: 'Patient, and plays for the odd and even floors.', quips: {
      start: ['Sit. There is no hurry.', 'Every floor in its season.'],
      scored: ['The low floors settle first.', 'Patience pays its own way.'],
      stung: ['Mm. A lesson, kindly given.', 'I was thinking of the moon.'],
      blocked: ['A quiet hand closes the gate.', 'I watch every floor.'],
      won: ['Stillness wins.'], lost: ['You waited longer. Well done.'], draw: ['Balance.'] } },
  ];
  const FRIEND = { id: 'friend', name: 'A friend, on this device', teaches: 'Two players take turns. Ink plays black, Ember plays red.' };

  // Puzzles: the same list as Assets/Scripts/Rules/InkPuzzles.cs (a test keeps them in step).
  const PUZZLES = [
    { id: 'p1', title: 'Corner to corner', moves: 1 },
    { id: 'p2', title: 'Up a stack', moves: 1 },
    { id: 'p3', title: 'Through the tower', moves: 1 },
    { id: 'p4', title: 'Two at once', moves: 2 },
    { id: 'spark1', title: 'Spark: guard the stack', moves: 2, chip: 'spark' },
    { id: 'chilli1', title: 'Chilli: lock the gap', moves: 2, chip: 'chilli' },
    { id: 'p5', title: 'Two at once, higher up', moves: 2 },
    { id: 'p6', title: 'Three moves', moves: 3 },
    { id: 'p7', title: 'Three moves, a crowded tower', moves: 3 },
  ];

  // Achievements: goals across matches against the tea room staff, kept with the player's saves.
  // `hub` is the id in hub.config.json for the switch hub; `progress` marks one the hub counts itself
  // (switch/docs/game-achievements.md), which is never sent as a direct unlock. Local ids stay as they
  // were so earlier saves keep their ticks.
  const CHALLENGES = [
    { id: 'win', hub: 'first-win', name: 'First win', how: 'Win a match against any of the tea room staff.' },
    { id: 'through', hub: 'through-the-pagoda', name: 'Through the pagoda', how: 'Score a line that runs from floor 1 to floor 4.' },
    { id: 'double', hub: 'two-with-one', name: 'Two with one', how: 'Score two lines with a single counter.' },
    { id: 'clean', hub: 'clean-sweep', name: 'Clean sweep', how: 'Win without your opponent scoring a line.' },
    { id: 'second', hub: 'from-behind', name: 'From behind', how: 'Win a match your opponent started.' },
    { id: 'rider', hub: 'beat-the-tea-master', name: 'Match the Tea Master', how: 'Beat The Tea Master.' },
    { id: 'chef', hub: 'beat-the-monk', name: 'Outwait the Monk', how: 'Beat The Monk.' },
    { id: 'big', hub: 'the-big-pagoda', name: 'The big pagoda', how: 'Win on the big pagoda.' },
    { id: 'chips', hub: 'chilli-and-spark', name: 'Chilli and Spark', how: 'Use both a Chilli and a Spark in one match, and win it.' },
    { id: 'puzzles', hub: 'puzzle-master', progress: 'puzzle-solved', name: 'Puzzle master', how: 'Solve every puzzle.' },
  ];

  const BOARDS = [
    { id: 'tower4', name: 'The garden pagoda', detail: '4 by 4 spots, 4 floors high. Lines run in every direction, even through the tower. First to 2 lines.' },
    { id: 'tower5', name: 'The big tower', detail: '5 by 5 spots, 5 floors high, for a long game. First to 3 lines.' },
    { id: 'flat', name: 'The flat board', detail: '7 columns, 8 rows, like classic four in a row. First to 2 lines. A gentle start.' },
  ];

  const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  const strings = a => Array.isArray(a) && a.every(v => typeof v === 'string');
  const shape = s => ({ spots: s.columns, rows: s.rows, width: s.width || s.columns, depth: s.depth || 1 });
  const isTower = s => (s.depth || 1) > 1;

  // Gravity: in every stack, counters rest on the floor or on something; empty cells and walls have
  // no owner, everything else does.
  function legalPosition(owners, states, spots = COLS, rows = ROWS) {
    const n = spots * rows;
    const ints = (a, lo, hi) => Array.isArray(a) && a.length === n && a.every(v => isInt(v, lo, hi));
    if (!ints(owners, 0, 2) || !ints(states, 0, 4)) return false;
    for (let c = 0; c < spots; c++) {
      let gap = false;
      for (let r = 0; r < rows; r++) {
        const i = r * spots + c, o = owners[i], st = states[i];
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
    if (!s || !isInt(s.columns, 4, 81) || !isInt(s.rows, 4, 10)) return null;
    if (s.width === undefined) { s.width = s.columns; s.depth = 1; }
    const spots = s.columns, n = spots * s.rows;
    const spotList = a => a === undefined || (Array.isArray(a) && a.every(v => isInt(v, 0, spots - 1)));
    if (!isInt(s.width, 4, 9) || !isInt(s.depth, 1, 9) || s.width * s.depth !== spots ||
      !legalPosition(s.owners, s.states, spots, s.rows) || !Array.isArray(s.chips) || s.chips.length !== n || !s.chips.every(v => isInt(v, 0, CHIPS.length - 1)) ||
      !Array.isArray(s.legal) || s.legal.length !== spots || !s.legal.every(v => typeof v === 'boolean') ||
      !isInt(s.playerScore, 0, 9) || !isInt(s.rivalScore, 0, 9) || !isInt(s.target, 1, 9) ||
      typeof s.playerTurn !== 'boolean' || typeof s.ended !== 'boolean' || typeof s.message !== 'string' ||
      !strings(s.moves) || !strings(s.choices) || !strings(s.kitIds) || !Array.isArray(s.kitCharges) ||
      s.kitIds.length !== s.kitCharges.length || !isInt(s.lockedColumn, -1, spots - 1) || !isInt(s.forcedColumn, -1, spots - 1) ||
      !isInt(s.seals, 0, 9) || typeof s.save !== 'string' || typeof s.rival !== 'string' ||
      !spotList(s.wins) || !spotList(s.threats) || !spotList(s.gifts)) return null;
    s.wins = s.wins || []; s.threats = s.threats || []; s.gifts = s.gifts || [];
    s.board = typeof s.board === 'string' ? s.board : (s.depth > 1 ? 'tower4' : 'flat');
    s.view = typeof s.view === 'string' ? s.view : (s.depth > 1 ? 'tower' : 'flat');
    return s;
  }

  // What the page saves: the engine's own position text (Unity checks it again on LoadState), plus
  // the scores to show on the main menu. Unity only offers a save at the start of your turn.
  function toSave(s) {
    return !s.puzzle && s.save ? { v: 2, save: s.save, rivalName: s.rivalName || 'the rival', playerScore: s.playerScore, rivalScore: s.rivalScore } : null;
  }
  function validSave(m) {
    return !!m && m.v === 2 && typeof m.save === 'string' && /^[a-z]+~v[12]\|/.test(m.save) && m.save.length < 1000 &&
      isInt(m.playerScore, 0, 4) && isInt(m.rivalScore, 0, 4) && typeof m.rivalName === 'string';
  }

  // The engine checks the position again. A puzzle save can never be an ordinary match.
  function validPuzzleSave(m, id) {
    const p = PUZZLES.find(p => p.id === id);
    return !!p && !!m && m.v === 1 && m.id === id && isInt(m.left, 1, p.moves) &&
      typeof m.save === 'string' && m.save.length < 1000 && m.save.startsWith('puzzle~' + id + '~' + m.left + '~v2|4|4|4|1|1|1|');
  }
  function toPuzzleSave(s) {
    if (!s.puzzle || !s.playerTurn || s.ended || s.choices.length) return null;
    const m = { v: 1, id: s.puzzle, left: s.puzzleLeft, save: s.save };
    return validPuzzleSave(m, m.id) ? m : null;
  }

  const height = (s, c) => { let r = 0; while (r < s.rows && s.states[r * s.columns + c] !== EMPTY) r++; return r; };

  // Spots in a tower are named like a map: a letter for the row from the front, a number from the left.
  const spotCode = (s, c) => String.fromCharCode(65 + Math.floor(c / shape(s).width)) + (c % shape(s).width + 1);
  // "Column 4" or "B3", to start a label or sentence; spotWord is for the middle of one.
  const spotName = (s, c) => isTower(s) ? spotCode(s, c) : 'Column ' + (c + 1);
  const spotWord = (s, c) => isTower(s) ? spotCode(s, c) : 'column ' + (c + 1);
  const layerWord = (s, r) => (isTower(s) ? 'floor ' : 'row ') + (r + 1);
  const chooseWord = s => isTower(s) ? 'spot' : 'column';
  const listWords = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];

  function cellWord(s, i) {
    const st = s.states[i], mine = s.owners[i] === 1, chip = CHIPS[s.chips[i]];
    if (st === WALL) return 'wall';
    if (st === STEAM) return mine ? 'your steamer, steaming' : 'rival steamer, steaming';
    const what = mine ? (st === STONE ? 'your stone' : 'yours') : (st === STONE ? 'rival stone' : 'rival');
    return chip && chip.id !== 'plain' ? what + ' ' + chip.name : what;
  }

  // "Column 4: yours, rival stone from the bottom. 6 spaces left." or "B3: … 2 floors left."
  function columnWords(s, c) {
    const h = height(s, c), head = spotName(s, c) + ': ';
    let tail = '';
    if (s.playerTurn && s.forcedColumn === c) tail = ' You must play here this turn.';
    else if (s.playerTurn && s.lockedColumn === c) tail = ' Locked for you this turn.';
    if (!h) return head + 'empty.' + tail;
    const discs = [];
    for (let r = 0; r < h; r++) discs.push(cellWord(s, r * s.columns + c));
    const room = s.rows - h, unit = isTower(s) ? ' floor' : ' space';
    return head + discs.join(', ') + ' from the bottom. ' + (room ? room + unit + (room === 1 ? ' left.' : 's left.') : 'Full.') + tail;
  }

  // "Floor 2: yours at A1 and B2; rival at C3; your stone at D4. 12 spots empty."
  function trayWords(s, z) {
    const groups = new Map(); let empty = 0;
    for (let c = 0; c < s.columns; c++) {
      const i = z * s.columns + c;
      if (s.states[i] === EMPTY) { empty++; continue; }
      const w = cellWord(s, i);
      if (!groups.has(w)) groups.set(w, []);
      groups.get(w).push(spotCode(s, c));
    }
    const head = 'Floor ' + (z + 1) + ': ';
    if (!groups.size) return head + 'empty.';
    const parts = [...groups].map(([w, spots]) => w + ' at ' + listWords(spots));
    return head + parts.join('; ') + '. ' + (empty ? empty + (empty === 1 ? ' spot' : ' spots') + ' empty.' : 'Full.');
  }

  function scoreWords(s) { return 'Lines: you ' + s.playerScore + ', rival ' + s.rivalScore + '. First to ' + (s.target || TARGET) + ' wins.'; }

  function kitWords(s) {
    const parts = s.kitIds.map((id, i) => { const c = chipById(id); return (c ? c.name : id) + (s.kitCharges[i] > 1 ? ' ×' + s.kitCharges[i] : ''); });
    if (s.seals > 0) parts.push(s.seals === 1 ? 'a seal' : s.seals + ' seals');
    return parts.length ? 'In hand: ' + parts.join(', ') + '.' : 'Nothing in hand but plain counters.';
  }

  function boardWords(s) {
    if (isTower(s)) {
      let top = 0;
      for (let z = 0; z < s.rows; z++) for (let c = 0; c < s.columns; c++) if (s.states[z * s.columns + c] !== EMPTY) top = z + 1;
      if (!top) return 'The tower is empty. ' + scoreWords(s);
      const lines = [];
      for (let z = 0; z < top; z++) lines.push(trayWords(s, z));
      if (top === s.rows - 1) lines.push('Floor ' + s.rows + ' is empty.');
      else if (top < s.rows) lines.push('Floors ' + (top + 1) + ' to ' + s.rows + ' are empty.');
      lines.push(scoreWords(s));
      return lines.join(' ');
    }
    const lines = [], empty = [];
    for (let c = 0; c < s.columns; c++) { if (height(s, c)) lines.push(columnWords(s, c)); else empty.push(c + 1); }
    if (!lines.length) return 'The board is empty. ' + scoreWords(s);
    if (empty.length === 1) lines.push('Column ' + empty[0] + ' is empty.');
    else if (empty.length) lines.push('Columns ' + listWords(empty) + ' are empty.');
    lines.push(scoreWords(s));
    return lines.join(' ');
  }

  // Short label for a spot or column: where the counter would land, and why it can't, if it can't.
  function columnLabel(s, c) {
    const h = height(s, c), n = spotName(s, c);
    if (h >= s.rows) return n + ', full';
    if (s.playerTurn && s.forcedColumn >= 0 && s.forcedColumn !== c) return n + ', not this turn: the Gong says ' + spotWord(s, s.forcedColumn);
    if (s.playerTurn && s.lockedColumn === c) return n + ', locked this turn';
    return n + ', lands ' + (isTower(s) ? 'on ' : 'in ') + layerWord(s, h);
  }

  // Expand only the engine's hints. Like InkRules.FindRuns, count live counters
  // in bounds, and include every four containing the proposed landing cell.
  function examineLines(s) {
    if (!s.playerTurn || s.ended || s.choices.length) return [];
    const { width, depth, spots, rows } = shape(s);
    const me = s.turnSide === 2 ? 2 : 1;
    const rival = s.rival === 'friend' ? (me === 2 ? 'Ink' : 'Ember') : s.rivalName || 'The rival';
    const cell = (c, z) => spotWord(s, c) + ', ' + layerWord(s, z);
    const lines = [];
    for (const kind of ['wins', 'threats', 'gifts']) {
      const side = kind === 'wins' ? me : 3 - me;
      for (const c of s[kind]) {
        const h = height(s, c);
        const z = kind === 'gifts' ? h + 1 : h;
        if (z >= rows) continue;
        const title = kind === 'wins' ? 'Your line at ' + cell(c, z)
          : kind === 'threats' ? rival + ' could score at ' + cell(c, z)
          : 'After a plain drop at ' + cell(c, h) + ', ' + rival + ' could score at ' + cell(c, z);
        // The engine deliberately ignores locks when reporting line geometry.
        const note = s.legal[c] ? '' : ' A plain drop here is unavailable this turn.';
        for (let dz = 0; dz <= 1; dz++) {
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (!dz && (dy < 0 || (!dy && dx <= 0))) continue;
              for (let offset = 3; offset >= 0; offset--) {
                const cells = [];
                for (let k = -offset; k < 4 - offset; k++) {
                  const x = c % width + k * dx, y = Math.floor(c / width) + k * dy, r = z + k * dz;
                  if (x < 0 || x >= width || y < 0 || y >= depth || r < 0 || r >= rows) break;
                  const spot = y * width + x, i = r * spots + spot;
                  if (k !== 0 && (s.states[i] !== LIVE || s.owners[i] !== side)) break;
                  cells.push(cell(spot, r));
                }
                if (cells.length === 4) lines.push([title + '.' + note, cells.join('. ') + '.']);
              }
            }
          }
        }
      }
    }
    return lines;
  }

  // Lines to watch: where you can make a line now, where the rival can (so you must block), and where
  // a counter of yours would let the rival make one on top of it.
  function hintWords(s) {
    const names = a => listWords(a.map(c => spotWord(s, c)));
    const words = [];
    if (s.wins.length) words.push('You can make a line now at ' + names(s.wins) + '.');
    if (s.threats.length) words.push(s.rivalName + ' can make a line at ' + names(s.threats) + '. ' + (s.threats.length === 1 ? 'Block it by playing there.' : 'You can only block one.'));
    if (s.gifts.length) words.push('Careful: a counter at ' + names(s.gifts) + ' would let ' + s.rivalName + ' make a line on top of it.');
    if (!words.length) words.push('Nobody can make a line in one move, and no spot gives one away.');
    return words.join(' ');
  }

  // ── Moves ────────────────────────────────────────────────
  // The kinds of move you can make now: 'plain', a chip id, or 'seal'.
  function moveKinds(s) {
    const kinds = new Set();
    for (const m of s.moves) { const p = m.split('|'); kinds.add(p[0] === 'drop' ? p[1] : p[0]); }
    return kinds;
  }
  // For a kind ('plain', a chip id or 'seal'): the spots you may play it in.
  function columnsFor(s, kind) {
    const cols = new Array(s.columns).fill(false);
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
    COLS, ROWS, TARGET, EMPTY, LIVE, STONE, STEAM, WALL, CHIPS, RIVALS, BOARDS, chipById,
    FRIEND, PUZZLES, CHALLENGES,
    legalPosition, readState, toSave, validSave, toPuzzleSave, validPuzzleSave, columnWords, trayWords, boardWords, scoreWords, kitWords, columnLabel, hintWords, examineLines,
    shape, isTower, spotName, spotWord, spotCode, layerWord, chooseWord, listWords,
    moveKinds, columnsFor, movesFor, targetOf,
  };
});
