'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { createSpeech } = require('../Assets/WebGLTemplates/InkAccessible/speech.js'), { createScanner, defaultPrefs } = require('../Assets/WebGLTemplates/InkAccessible/scan-core.js');
// The Switch Game Hub's enhanced voice (SwitchHubSpeech in the hub's app.js): used when the player has it
// on, and the browser's own speech in every other case.
const ORIGIN = 'https://example.github.io';

// A hub page that behaves like the real one: speak() is refused while enhanced speech is off, a new line or
// cancel() ends the old one as 'cancelled', and only the open game may use it.
function hubPage() {
  const hub = { on: true, lines: [], cancels: 0, current: null };
  const drop = () => { const c = hub.current; hub.current = null; if (c) c.done('cancelled'); };
  hub.finish = (reason = 'ended') => { const c = hub.current; hub.current = null; c.done(reason); };
  hub.api = {
    version: 1,
    speak(caller, text, done) { if (!hub.on || caller !== hub.game) return false; drop(); hub.lines.push(text); hub.current = { done }; return true; },
    cancel(caller) { if (caller !== hub.game || !hub.current) return false; hub.cancels++; drop(); return true; },
  };
  return hub;
}
function rig({ hub = hubPage(), enabled = true, wait = true, parentOrigin = ORIGIN, synth = true } = {}) {
  let now = 0, id = 0; const timers = new Map(), browser = [], leaving = [];
  const setTimer = (f, ms) => { timers.set(++id, { at: now + ms, f }); return id; }, clearTimer = i => timers.delete(i);
  const tick = ms => { const end = now + ms; for (;;) { const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break; timers.delete(next[0]); now = next[1].at; next[1].f(); } now = end; };
  const win = { location: { origin: ORIGIN }, addEventListener: (type, f) => { if (type === 'pagehide') leaving.push(f); } };
  win.parent = hub ? { location: { origin: parentOrigin }, SwitchHubSpeech: hub.api } : win; // a page on its own is its own parent
  if (hub) hub.game = win;
  const voice = { enabled, voiceName: null, voiceIndex: 0, rate: 1, pitch: 1, volume: 1 };
  const speech = createSpeech(voice, {
    win, setTimer, clearTimer, announce() {}, Utterance: synth ? function (text) { this.text = text; } : null,
    synth: synth ? { getVoices: () => [], cancel() {}, speak: u => browser.push(u) } : null,
  });
  const scanner = createScanner({
    prefs: { ...defaultPrefs(), mode: 'auto', interval: 1000, wait }, now: () => now, setTimer, clearTimer,
    speak: (t, done) => speech.speak(t, done), say: t => speech.speak(t), render() {}, isHidden: () => false,
  });
  return { hub, win, voice, speech, scanner, tick, browser, said: () => browser.map(u => u.text), leave: () => leaving.forEach(f => f()) };
}

test('hub voice: used when the player has it on, and scanning waits for it to end', () => {
  const r = rig();
  r.scanner.open([{ id: 'a', label: 'One' }, { id: 'b', label: 'Two' }], { keepId: 'a' });
  assert.deepEqual(r.hub.lines, ['One']);
  r.tick(15000); assert.equal(r.scanner.state.index, 0, 'still being read: longer than browser speech is ever given');
  r.hub.finish(); r.tick(900); assert.equal(r.scanner.state.index, 0, 'a full interval follows');
  r.tick(200); assert.equal(r.scanner.state.index, 1); assert.deepEqual(r.hub.lines, ['One', 'Two']); assert.deepEqual(r.said(), []);
});
test('hub voice: a new line replaces the old one, whose ending then changes nothing', () => {
  const r = rig(), ends = [];
  r.speech.speak('first', () => ends.push('first')); const old = r.hub.current;
  r.speech.speak('second', () => ends.push('second'));
  assert.equal(r.hub.cancels, 1); assert.deepEqual(ends, ['first']);
  old.done('ended'); assert.deepEqual(ends, ['first']);
  r.hub.finish(); assert.deepEqual(ends, ['first', 'second']);
});
test('hub voice: cancelling or leaving the game stops it, and leaves the hub\'s own speech alone', () => {
  const r = rig(); r.speech.speak('one'); r.speech.cancel(); assert.equal(r.hub.cancels, 1); assert.equal(r.hub.current, null);
  r.speech.speak('two'); r.leave(); assert.equal(r.hub.cancels, 2); assert.equal(r.hub.current, null);
  r.leave(); assert.equal(r.hub.cancels, 2, 'nothing of ours was being read');
});
test('hub voice: muted speech stays muted, and I Need Help is still called out by the browser', () => {
  const r = rig({ enabled: false }); let ends = 0;
  r.speech.speak('quiet', () => ends++); assert.equal(ends, 1); assert.deepEqual(r.hub.lines, []); assert.deepEqual(r.said(), []);
  r.speech.help(); assert.deepEqual(r.hub.lines, []); assert.equal(r.browser.length, 1); assert.ok(r.browser[0].volume >= 0.8);
});
test('hub voice: the browser speaks when it is off, missing, broken or on another site, or the game is alone', () => {
  const off = hubPage(); off.on = false;
  const missing = hubPage(); missing.api = undefined;
  const newer = hubPage(); newer.api.version = 2;
  const broken = hubPage(); broken.api.speak = () => { throw new Error('broken'); };
  const guarded = rig(); Object.defineProperty(guarded.win.parent, 'location', { get() { throw new Error('blocked by the browser'); } });
  const cases = { off: rig({ hub: off }), missing: rig({ hub: missing }), newer: rig({ hub: newer }), broken: rig({ hub: broken }), elsewhere: rig({ parentOrigin: 'https://elsewhere.io' }), guarded, alone: rig({ hub: null }) };
  for (const [name, r] of Object.entries(cases)) {
    let ends = 0; r.speech.speak('hello', () => ends++);
    assert.deepEqual(r.said(), ['hello'], name); assert.equal(ends, 0, name);
    if (r.hub) assert.deepEqual(r.hub.lines, [], name);
    r.browser[0].onend(); assert.equal(ends, 1, name);
  }
});
test('hub voice: turning it off between lines goes back to the browser', () => {
  const r = rig(); r.speech.speak('one'); r.hub.on = false; r.speech.speak('two');
  assert.deepEqual(r.hub.lines, ['one']); assert.equal(r.hub.current, null); assert.deepEqual(r.said(), ['two']);
});
test('hub voice: works without browser speech, and a hub that never answers cannot stop the scan for good', () => {
  const r = rig({ synth: false }); r.scanner.open([{ id: 'a', label: 'One' }, { id: 'b', label: 'Two' }], { keepId: 'a' });
  assert.deepEqual(r.hub.lines, ['One']); r.tick(16000); assert.equal(r.scanner.state.index, 0);
  r.tick(2500); assert.equal(r.scanner.state.index, 1); assert.equal(r.hub.cancels, 1);
});
test('hub voice: a line refused as finished straight away does not hold the scan', () => {
  const hub = hubPage(); hub.api.speak = (caller, text, done) => { done('disabled'); return true; };
  const r = rig({ hub }); let ends = 0; r.speech.speak('x', () => ends++); assert.equal(ends, 1); assert.deepEqual(r.said(), []);
});
