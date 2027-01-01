// Speech through the browser's speechSynthesis, or through the Switch Game Hub's enhanced voice when
// the player has that on. One utterance at a time: new speech cancels old.
// Every speak() reports when it is finished (end, error, cancelled, speech off, or a timeout worked
// out from the text length: at most 10 seconds for the browser, longer for the hub, which reports its own end), so the scanner's Wait for Speech never hangs.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GameSpeech = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const HELP_CALL = 'I need help, please! I need help, please!';

  function englishVoices(synth) {
    const all = synth ? synth.getVoices() : [];
    const en = all.filter(v => /^en(?:[-_]|$)/i.test(v.lang));
    return en.length ? en : all;
  }

  // The Switch Game Hub lends its games an enhanced voice: SwitchHubSpeech on the page around the game.
  // It is looked up afresh for each line, and only on a page from this same site. Null anywhere else.
  function hubVoice(win) {
    try {
      const host = win.parent;
      if (!host || host === win || host.location.origin !== win.location.origin) return null;
      const lender = host.SwitchHubSpeech;
      return lender && lender.version === 1 && typeof lender.speak === 'function' ? lender : null;
    } catch (_) { return null; }
  }
  // The hub always reports the end of a line. If its enhanced voice stalls it starts again with the
  // device's voice, so it can take two of its own time limits. This is only for a hub that never answers.
  const hubLimit = (text, rate) => 5000 + 2 * Math.min(90000, Math.max(6000, 3000 + text.length * 100 / Math.max(0.5, rate || 1)));

  // prefs: {enabled, voiceName, voiceIndex, rate, pitch, volume} (live object).
  // env: {synth, Utterance, setTimer, clearTimer, announce(text), win (the page's own window if left out)}
  function createSpeech(prefs, env) {
    const win = env.win || (typeof window !== 'undefined' ? window : null);
    const offline = () => !!win && (new URLSearchParams(win.location?.search || '').get('hubOffline') === '1' || win.navigator?.onLine === false);
    const deviceVoice = () => {
      let local;
      try { local = (env.synth ? env.synth.getVoices() : []).filter(v => v.localService === true); } catch (_) { return null; }
      return local.find(v => v.name === prefs.voiceName) || local.find(v => /^en(?:[-_]|$)/i.test(v.lang || '')) || local[0] || null;
    };
    let token = 0, timer = null, pending = null;
    let lent = null; // the hub's voice, while it is reading this game's line

    function settle() {
      if (timer !== null) { env.clearTimer(timer); timer = null; }
      lent = null;
      const done = pending; pending = null;
      if (done) done();
    }
    function cancel() {
      token++;
      if (lent) { try { lent.cancel(win); } catch (_) {} }
      settle();
      if (env.synth) { try { env.synth.cancel(); } catch (_) {} }
    }
    function voice() {
      const list = englishVoices(env.synth);
      return list.find(v => v.name === prefs.voiceName) || list[prefs.voiceIndex] || list[0] || null;
    }
    // True when the hub's enhanced voice took the line. False when it is off, missing or broken.
    function askHub(text, t) {
      const lender = hubVoice(win);
      if (!lender) return false;
      const reading = () => t === token && lent === lender;
      lent = lender;
      timer = env.setTimer(() => { if (reading()) cancel(); }, hubLimit(text, prefs.rate));
      try {
        if (lender.speak(win, text, () => { if (reading()) settle(); }) === true) return true;
      } catch (_) { try { lender.cancel(win); } catch (_) {} }
      if (t !== token) return true; // a newer line has already replaced this one
      if (timer !== null) { env.clearTimer(timer); timer = null; }
      lent = null;
      return false;
    }
    function utter(text, { cap, force = false, done } = {}) {
      const disconnected = offline();
      const available = disconnected ? deviceVoice() : null;
      const readerFallback = disconnected && (!available || !env.synth || !env.Utterance);
      env.announce(text, { readerFallback });
      if (!prefs.enabled && !force) { cancel(); if (done) done(); return; }
      cancel();
      const t = ++token;
      pending = done || null;
      if (!disconnected && !force && askHub(text, t)) return;
      if (readerFallback || !env.synth || !env.Utterance) { settle(); return; }
      const u = new env.Utterance(text);
      const v = disconnected ? available : voice(); if (v) u.voice = v;
      u.rate = prefs.rate || 1; u.pitch = prefs.pitch || 1;
      u.volume = force ? Math.max(prefs.volume ?? 1, 0.8) : (prefs.volume ?? 1);
      let started = false;
      u.onstart = () => { started = true; };
      const finish = () => { if (t === token) settle(); };
      const fail = () => { if (t === token && disconnected && !started) env.announce(text, { readerFallback: true }); finish(); };
      u.onend = finish; u.onerror = fail;
      timer = env.setTimer(disconnected ? fail : finish, cap || Math.min(10000, Math.max(1500, text.length * 85 / (prefs.rate || 1))));
      try { env.synth.speak(u); } catch (_) { fail(); }
    }

    // Leaving the game stops a line the hub is reading for it.
    if (win && win.addEventListener) win.addEventListener('pagehide', () => { if (lent) cancel(); });

    return {
      speak(text, done) { utter(text, { done }); },
      // I Need Help: spoken even with Text to Speech off, so always in the browser's voice.
      // Released after 12 s if the voice never reports its end.
      help(done) { utter(HELP_CALL, { force: true, cap: 12000, done }); },
      cancel,
      voices() { return englishVoices(env.synth); },
      currentVoice: voice,
      isOffline: offline, deviceVoice,
    };
  }

  return { createSpeech, englishVoices, HELP_CALL };
});
