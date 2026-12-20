// The switch scanner, with no DOM in it, so tests can drive it with a fake clock.
//
// It follows the choice-scan contract in Benny's hub guide (bennyshub/ACCESSIBILITY.md §4) and the
// switch hub's input contract (switch/accessibility.md §2):
// - Every list has a blank stop (-1) between the last choice and the first, in both directions.
//   Enter does nothing there.
// - Choices act when the switch is released, never on the press.
// - Two switches: a Space release steps forward; holding Space steps backwards once per scan interval.
// - One switch (Auto Scan): the highlight moves by itself and Enter chooses. Space is the brake: it
//   freezes the scan the moment it goes down. A short release stays paused; a second tap, or releasing
//   a long hold, resumes after a full interval.
// - Parking: Off, Park when chosen (Enter on the blank parks), or Auto park after 1, 2 or 3 full
//   loops. While parked, Enter starts the scan at the first choice without choosing it. With Auto Scan
//   and parking on, every new screen opens parked, silently.
// - Wait for Speech: the next step waits until the choice's own label has been spoken, then a full
//   interval.
// - Input sensitivity is a cooldown between accepted presses, not a minimum press length. A press it
//   rejects has its release ignored too.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ScanCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const HOLD_MS = 800;
  const INTERVALS = [1000, 2000, 3000, 4000, 5000];

  function defaultPrefs() {
    return { mode: 'manual', interval: 2000, brake: true, parking: 'off', parkLoops: 2, filter: 50, wait: false };
  }

  // opts:
  //   prefs       the live scan preferences object (read on every use, so changes apply at once)
  //   now()       current time in ms
  //   setTimer(fn, ms) / clearTimer(id)
  //   speak(text, done)   speak a choice label (or "Park"); call done() when it has finished, failed
  //                       or been skipped. Must call done even when speech is off.
  //   say(text)   speak something that the scan does not wait for ("Parked")
  //   render(state)  draw the highlight: {items, index, parked, braked, atBackStop}
  //   isHidden()  true while the page is hidden
  function createScanner(opts) {
    const P = opts.prefs;
    const st = { items: [], index: -1, parked: false, braked: false, loops: 0, waiting: false, hold: false };
    let timer = null, ticket = 0, reverseTimer = null;
    let space = null, enter = null;            // the press each key is in, or null
    const lastAccepted = { Space: -Infinity, Enter: -Infinity }; // each key has its own cooldown

    const interval = () => (INTERVALS.includes(P.interval) ? P.interval : 2000);
    const auto = () => P.mode === 'auto';
    const hidden = () => (opts.isHidden ? opts.isHidden() : false);

    function stop() { if (timer !== null) { opts.clearTimer(timer); timer = null; } }
    function schedule() {
      stop();
      if (!auto() || st.parked || st.braked || st.hold || st.waiting || !st.items.length || hidden()) return;
      timer = opts.setTimer(() => { timer = null; advance(); }, interval());
    }
    function render() {
      opts.render({ items: st.items, index: st.index, parked: st.parked, braked: st.braked });
    }
    // Draw the highlight, then speak the choice's label (or `text`). With Wait for Speech on, the
    // next automatic step waits for the label to finish, then a full interval.
    function show(text) {
      const t = ++ticket;
      render();
      const item = st.items[st.index];
      const words = text !== undefined ? text : item ? (item.speak || item.label) : null;
      if (words) {
        st.waiting = !!P.wait;
        stop();
        opts.speak(words, () => { if (t !== ticket) return; st.waiting = false; schedule(); });
        if (!P.wait) schedule();
      } else {
        st.waiting = false;
        schedule();
      }
    }
    function park(announce) {
      st.parked = true; st.index = -1; st.braked = false; st.waiting = false; ticket++;
      stop(); render();
      if (announce && opts.say) opts.say('Parked');
    }

    function usable(items) { return items.filter(it => it && !it.disabled); }

    // A new screen. It opens at the blank stop, or on `keepId` when given (Back returns to the choice
    // that opened the screen it goes back to). With Auto Scan and parking on, it opens parked, silently.
    function open(items, { keepId = null, say = null } = {}) {
      st.items = usable(items);
      st.loops = 0; st.braked = false; st.waiting = false;
      const kept = keepId === null ? -1 : st.items.findIndex(it => it.id === keepId);
      st.index = kept;
      st.parked = kept < 0 && st.items.length > 0 && auto() && P.parking !== 'off';
      // Parked menus open silently apart from the screen's own announcement.
      if (st.parked) { ticket++; stop(); render(); if (say && opts.say) opts.say(say); return; }
      // The screen's announcement takes part in Wait for Speech, like a choice's label.
      if (kept >= 0) show(say === null ? undefined : say);
      else show(say || null);
    }

    // A redraw of the same screen. The highlight stays on the same choice (by id, never by position);
    // if that choice has gone, it clears to the blank stop. A parked scan stays parked.
    function update(items, { focusId = null, say = null } = {}) {
      const current = st.items[st.index];
      st.items = usable(items);
      const id = focusId !== null ? focusId : current ? current.id : null;
      st.index = id === null ? -1 : st.items.findIndex(it => it.id === id);
      if (st.parked) { render(); return; }
      if (say !== null && st.index >= 0) show(say);
      else { render(); if (say && opts.say) opts.say(say); schedule(); }
    }

    function advance() {
      if (!st.items.length || st.parked || st.braked) return;
      st.index++;
      if (st.index >= st.items.length) {
        st.index = -1; st.loops++;
        if (auto() && P.parking === 'auto' && st.loops >= P.parkLoops) { park(true); return; }
        // Passing the blank: silent with parking off; "Park" with parking on.
        show(auto() && P.parking !== 'off' ? 'Park' : null);
        return;
      }
      show();
    }
    function back() {
      if (!st.items.length || st.parked || st.braked) return;
      st.index = st.index < 0 ? st.items.length - 1 : st.index - 1;
      show();
    }
    function select() {
      if (st.parked) { st.parked = false; st.loops = 0; st.index = 0; show(); return; }
      const item = st.items[st.index];
      if (!item) {
        if (auto() && P.parking === 'chosen' && st.items.length) park(true);
        return;
      }
      ticket++; stop(); st.braked = false; st.waiting = false;
      item.activate();
    }
    function resume() { st.braked = false; render(); schedule(); }

    function clearKeys() {
      space = null; enter = null;
      if (reverseTimer !== null) { opts.clearTimer(reverseTimer); reverseTimer = null; }
    }

    // code: 'Space' or 'Enter' ('NumpadEnter' counts as Enter). Returns true when the key was ours.
    function keyDown(code, repeat = false) {
      if (code === 'NumpadEnter') code = 'Enter';
      if (code !== 'Space' && code !== 'Enter') return false;
      if (repeat) return true;
      const now = opts.now();
      const accepted = now - lastAccepted[code] >= (Number(P.filter) || 0);
      const press = { at: now, rejected: !accepted };
      if (code === 'Enter') { enter = press; if (accepted) lastAccepted.Enter = now; return true; }
      space = press;
      if (!accepted) return true;
      lastAccepted.Space = now;
      if (auto()) {
        if (!P.brake || st.index < 0 || st.parked || !st.items.length) { press.consume = true; return true; }
        if (st.braked) { press.resume = true; return true; }
        st.braked = true; stop(); render();
        return true;
      }
      press.reversed = false;
      if (reverseTimer !== null) opts.clearTimer(reverseTimer);
      const step = () => {
        if (space !== press) return;
        press.reversed = true; back();
        reverseTimer = opts.setTimer(step, interval());
      };
      reverseTimer = opts.setTimer(step, interval());
      return true;
    }
    function keyUp(code) {
      if (code === 'NumpadEnter') code = 'Enter';
      if (code !== 'Space' && code !== 'Enter') return false;
      const now = opts.now();
      if (code === 'Enter') {
        const press = enter; enter = null;
        if (!press || press.rejected) return true;
        lastAccepted.Enter = now;
        select();
        return true;
      }
      const press = space; space = null;
      if (reverseTimer !== null) { opts.clearTimer(reverseTimer); reverseTimer = null; }
      if (!press || press.rejected) return true;
      lastAccepted.Space = now;
      if (auto()) {
        if (!press.consume && (press.resume || now - press.at >= HOLD_MS)) resume();
        return true;
      }
      if (!press.reversed) advance();
      return true;
    }

    // Pointer or keyboard focus landed on a choice: the scan moves there.
    function focusItem(id) {
      const i = st.items.findIndex(it => it.id === id);
      if (i < 0 || i === st.index) return;
      st.parked = false; st.braked = false; st.index = i; show();
    }

    // I Need Help: Auto Scan stays on the current choice until `release` is called.
    function hold() { st.hold = true; stop(); }
    function release() { st.hold = false; schedule(); }

    // Preferences changed (in this game's Settings or from the hub). A screen that opened before the
    // hub's settings arrived, and hasn't been scanned yet, parks as if it had opened with them.
    function prefsChanged({ fromHub = false } = {}) {
      if (!auto() || !P.brake) st.braked = false;
      if (!auto() || P.parking === 'off') st.parked = false;
      else if (fromHub && st.index < 0 && st.loops === 0 && st.items.length) { st.parked = true; ticket++; stop(); }
      render(); schedule();
    }
    // The page was hidden or shown again.
    function visibility() { if (hidden()) { stop(); clearKeys(); } else schedule(); }

    return {
      open, update, advance, back, select, keyDown, keyUp, clearKeys, focusItem, hold, release,
      prefsChanged, visibility, stop,
      get state() { return { index: st.index, parked: st.parked, braked: st.braked, loops: st.loops, items: st.items, waiting: st.waiting }; },
    };
  }

  return { createScanner, defaultPrefs, INTERVALS, HOLD_MS };
});
