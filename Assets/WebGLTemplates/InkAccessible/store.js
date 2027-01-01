// Saves. A switch hub launch with a player profile keeps every record under that player's prefix
// (switch/docs/PROTOCOL.md, profile save contract v1) and never reads the shared save. Standalone
// and other-host launches use the game's own keys. A malformed hub launch saves nothing, so it can't
// overwrite anyone's progress. This is logical separation between trusted games, not security.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GameStore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const GAME_ID = 'ink-ember';
  const RECORDS = { match: 'match', prefs: 'prefs', display: 'display', puzzles: 'puzzles', puzzleRuns: 'puzzle-runs', challenges: 'challenges' };

  // search: location.search. win: the window (its parent is checked for the same origin and a
  // /switch/ path).
  function profileFrom(search, win) {
    const id = new URLSearchParams(search).get('hubProfile');
    if (id === null) return { mode: 'standalone' };
    let hosted = false;
    try {
      hosted = win.parent !== win && win.parent.location.origin === win.location.origin &&
        /\/switch\/(index\.html)?$/.test(win.parent.location.pathname);
    } catch (_) { hosted = false; }
    return hosted && /^[0-9a-f]{32}$/.test(id) ? { mode: 'profile', id } : { mode: 'invalid' };
  }

  function keyFor(profile, record) {
    if (!Object.prototype.hasOwnProperty.call(RECORDS, record)) throw new Error('Unknown game record: ' + record);
    return profile.mode === 'profile'
      ? 'switch-hub-save-v1:' + profile.id + ':' + GAME_ID + ':' + RECORDS[record]
      : GAME_ID + '-' + RECORDS[record];
  }

  function createStore(profile, storage) {
    return {
      profile,
      canSave: profile.mode !== 'invalid',
      read(record) {
        if (profile.mode === 'invalid') return null;
        try { const raw = storage.getItem(keyFor(profile, record)); return raw === null ? null : JSON.parse(raw); }
        catch (_) { return null; }
      },
      write(record, value) {
        if (profile.mode === 'invalid') return false;
        try { storage.setItem(keyFor(profile, record), JSON.stringify(value)); return true; }
        catch (_) { return false; }
      },
      remove(record) {
        if (profile.mode === 'invalid') return;
        try { storage.removeItem(keyFor(profile, record)); } catch (_) {}
      },
    };
  }

  return { GAME_ID, profileFrom, keyFor, createStore };
});
