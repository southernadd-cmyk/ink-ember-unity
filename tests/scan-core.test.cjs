'use strict';
// The switch contract (Benny's hub guide §4, switch hub accessibility.md §2), driven with a fake clock.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createScanner, defaultPrefs } = require('../Assets/WebGLTemplates/InkAccessible/scan-core.js');

function rig(prefs = {}, { speechMs = 0 } = {}) {
  let now = 0, nextId = 1;
  const timers = new Map();
  const P = Object.assign(defaultPrefs(), prefs);
  const spoken = [], said = [], chosen = [];
  let pendingSpeech = [];
  const env = {
    prefs: P,
    now: () => now,
    setTimer(fn, ms) { const id = nextId++; timers.set(id, { at: now + ms, fn }); return id; },
    clearTimer(id) { timers.delete(id); },
    speak(text, done) {
      spoken.push(text);
      if (speechMs === 0) done(); else pendingSpeech.push({ at: now + speechMs, done });
    },
    say(text) { said.push(text); },
    render() {},
  };
  const s = createScanner(env);
  function tick(ms) {
    const end = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      const sp = pendingSpeech.filter(p => p.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due && !sp) break;
      if (sp && (!due || sp.at <= due[1].at)) { now = sp.at; pendingSpeech = pendingSpeech.filter(p => p !== sp); sp.done(); continue; }
      now = due[1].at; timers.delete(due[0]); due[1].fn();
    }
    now = end;
  }
  const items = n => Array.from({ length: n }, (_, i) => ({ id: 'c' + i, label: 'Choice ' + i, activate: () => chosen.push('c' + i) }));
  // A press, then a pause longer than the default input filter before the next one.
  const press = (code, holdMs = 50) => { s.keyDown(code); tick(holdMs); s.keyUp(code); tick(60); };
  return { s, P, tick, items, press, spoken, said, chosen, get now() { return now; } };
}

test('a new screen opens at the blank stop; Enter there does nothing', () => {
  const r = rig();
  r.s.open(r.items(3));
  assert.equal(r.s.state.index, -1);
  r.press('Enter');
  assert.deepEqual(r.chosen, []);
});

test('two switches: Space steps forward through the blank stop in both directions', () => {
  const r = rig({}, {});
  r.s.open(r.items(2));
  r.press('Space'); assert.equal(r.s.state.index, 0);
  r.press('Space'); assert.equal(r.s.state.index, 1);
  r.press('Space'); assert.equal(r.s.state.index, -1);
  r.press('Space'); assert.equal(r.s.state.index, 0);
  r.s.back(); assert.equal(r.s.state.index, -1);
  r.s.back(); assert.equal(r.s.state.index, 1);
});

test('a choice acts when Enter is released, not when it is pressed', () => {
  const r = rig();
  r.s.open(r.items(2));
  r.press('Space');
  r.s.keyDown('Enter'); r.tick(2000);
  assert.deepEqual(r.chosen, []);
  r.s.keyUp('Enter');
  assert.deepEqual(r.chosen, ['c0']);
});

test('holding Space steps backwards once per scan interval, and the release does not step forward', () => {
  const r = rig({ interval: 1000 });
  r.s.open(r.items(3));
  r.s.keyDown('Space'); r.tick(2500); r.s.keyUp('Space');
  assert.equal(r.s.state.index, 1); // -1 -> 2 -> 1
});

test('auto-repeat is ignored', () => {
  const r = rig();
  r.s.open(r.items(3));
  r.s.keyDown('Space'); r.s.keyDown('Space', true); r.s.keyDown('Space', true); r.tick(50); r.s.keyUp('Space');
  assert.equal(r.s.state.index, 0);
});

test('input sensitivity rejects a press too soon after the last, and ignores its release', () => {
  const r = rig({ filter: 300 });
  r.s.open(r.items(3));
  r.press('Space', 20);           // accepted
  r.press('Space', 20);           // too soon: rejected with its release
  assert.equal(r.s.state.index, 0);
  r.tick(400);
  r.press('Space', 20);
  assert.equal(r.s.state.index, 1);
});

test('a valid short press counts: no minimum press length', () => {
  const r = rig({ filter: 300 });
  r.s.open(r.items(2));
  r.s.keyDown('Space'); r.s.keyUp('Space');
  assert.equal(r.s.state.index, 0);
});

test('auto scan moves by itself and Enter chooses', () => {
  const r = rig({ mode: 'auto', interval: 1000 });
  r.s.open(r.items(3));
  r.tick(1000); assert.equal(r.s.state.index, 0);
  r.tick(1000); assert.equal(r.s.state.index, 1);
  r.press('Enter');
  assert.deepEqual(r.chosen, ['c1']);
});

test('parking off: passing the blank is silent', () => {
  const r = rig({ mode: 'auto', interval: 1000 });
  r.s.open(r.items(1));
  r.tick(2000);
  assert.equal(r.s.state.index, -1);
  assert.ok(!r.spoken.includes('Park'));
});

test('park when chosen: passing the blank says "Park", Enter there parks, Enter again resumes at the first choice without choosing', () => {
  const r = rig({ mode: 'auto', interval: 1000, parking: 'chosen' });
  r.s.open(r.items(2));
  assert.equal(r.s.state.parked, true, 'a new menu opens parked');
  r.press('Enter');
  assert.equal(r.s.state.parked, false);
  assert.equal(r.s.state.index, 0);
  assert.deepEqual(r.chosen, []);
  r.tick(2000);
  assert.equal(r.s.state.index, -1);
  assert.ok(r.spoken.includes('Park'));
  r.press('Enter');
  assert.equal(r.s.state.parked, true);
  assert.ok(r.said.includes('Parked'));
  r.tick(5000);
  assert.equal(r.s.state.index, -1, 'nothing moves while parked');
});

test('auto park parks after the chosen number of full loops', () => {
  const r = rig({ mode: 'auto', interval: 1000, parking: 'auto', parkLoops: 2 });
  r.s.open(r.items(1));
  r.press('Enter'); // start scanning
  r.tick(1000); // blank, loop 1
  assert.equal(r.s.state.parked, false);
  r.tick(2000); // c0, then blank, loop 2
  assert.equal(r.s.state.parked, true);
});

test('the brake freezes on press, a short release stays paused, a second tap resumes after a full interval', () => {
  const r = rig({ mode: 'auto', interval: 1000, brake: true });
  r.s.open(r.items(3));
  r.tick(1000); assert.equal(r.s.state.index, 0);
  r.s.keyDown('Space');
  assert.equal(r.s.state.braked, true, 'frozen on keydown');
  r.tick(100); r.s.keyUp('Space');
  r.tick(3000);
  assert.equal(r.s.state.index, 0, 'a short release stays paused');
  r.press('Enter');
  assert.deepEqual(r.chosen, ['c0'], 'Enter still chooses while paused');
});

test('brake: a second tap resumes, after a full interval', () => {
  const r = rig({ mode: 'auto', interval: 1000, brake: true });
  r.s.open(r.items(3));
  r.tick(1000);
  r.press('Space', 100);
  r.press('Space', 100);
  assert.equal(r.s.state.braked, false);
  r.tick(900); assert.equal(r.s.state.index, 0);
  r.tick(200); assert.equal(r.s.state.index, 1);
});

test('brake: releasing a long hold resumes', () => {
  const r = rig({ mode: 'auto', interval: 1000, brake: true });
  r.s.open(r.items(3));
  r.tick(1000);
  r.press('Space', 1000);
  assert.equal(r.s.state.braked, false);
});

test('brake: Space on the blank stop or while parked does nothing', () => {
  const r = rig({ mode: 'auto', interval: 1000, brake: true });
  r.s.open(r.items(2));
  r.press('Space');
  assert.equal(r.s.state.braked, false);
  assert.equal(r.s.state.index, -1);
});

test('brake off: Space does nothing in auto scan', () => {
  const r = rig({ mode: 'auto', interval: 1000, brake: false });
  r.s.open(r.items(2));
  r.tick(1000);
  r.press('Space');
  assert.equal(r.s.state.braked, false);
  assert.equal(r.s.state.index, 0);
});

test('wait for speech: the next step waits for the label, then a full interval', () => {
  const r = rig({ mode: 'auto', interval: 1000, wait: true }, { speechMs: 2500 });
  r.s.open(r.items(3));
  r.tick(1000); assert.equal(r.s.state.index, 0);
  r.tick(2400); assert.equal(r.s.state.index, 0, 'still speaking');
  r.tick(900); assert.equal(r.s.state.index, 0, 'speech ended 100 ms ago: a full interval follows');
  r.tick(200); assert.equal(r.s.state.index, 1);
});

test('a redraw keeps the same choice by id, and clears to the blank if it has gone', () => {
  const r = rig();
  const list = r.items(3);
  r.s.open(list);
  r.press('Space'); r.press('Space');
  assert.equal(r.s.state.items[r.s.state.index].id, 'c1');
  r.s.update([list[2], list[1], list[0]]);
  assert.equal(r.s.state.items[r.s.state.index].id, 'c1');
  r.s.update([list[0], list[2]]);
  assert.equal(r.s.state.index, -1);
});

test('Back opens the parent screen on the choice that led away from it', () => {
  const r = rig();
  r.s.open(r.items(4), { keepId: 'c2' });
  assert.equal(r.s.state.index, 2);
});

test('I Need Help holds auto scan until released, then moves on after a full interval', () => {
  const r = rig({ mode: 'auto', interval: 1000 });
  r.s.open(r.items(3));
  r.tick(1000);
  r.s.hold();
  r.tick(5000);
  assert.equal(r.s.state.index, 0);
  r.s.release();
  r.tick(999); assert.equal(r.s.state.index, 0);
  r.tick(2); assert.equal(r.s.state.index, 1);
});

test('blur clears a half-held Space, so it can not reverse-scan forever', () => {
  const r = rig({ interval: 1000 });
  r.s.open(r.items(3));
  r.s.keyDown('Space');
  r.s.clearKeys();
  r.tick(5000);
  assert.equal(r.s.state.index, -1);
  r.s.keyUp('Space');
  assert.equal(r.s.state.index, -1, 'the orphaned release does nothing');
});

test('NumpadEnter counts as Enter', () => {
  const r = rig();
  r.s.open(r.items(1));
  r.press('Space');
  r.press('NumpadEnter');
  assert.deepEqual(r.chosen, ['c0']);
});

test('a screen opened before the hub settings arrived parks when they turn on parking', () => {
  const r = rig({ mode: 'manual' });
  r.s.open(r.items(3));
  Object.assign(r.P, { mode: 'auto', parking: 'chosen' });
  r.s.prefsChanged({ fromHub: true });
  assert.equal(r.s.state.parked, true);
  r.tick(5000);
  assert.equal(r.s.state.index, -1);
});
