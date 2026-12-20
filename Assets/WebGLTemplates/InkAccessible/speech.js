// Speech through the browser's speechSynthesis. One utterance at a time: new speech cancels old.
// Every speak() reports when it is finished (end, error, cancelled, speech off, or a timeout worked
// out from the text length and capped at 10 seconds), so the scanner's Wait for Speech never hangs.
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

  // prefs: {enabled, voiceName, voiceIndex, rate, pitch, volume} (live object).
  // env: {synth, Utterance, setTimer, clearTimer, announce(text)}
  function createSpeech(prefs, env) {
    let token = 0, timer = null, pending = null;

    function settle() {
      if (timer !== null) { env.clearTimer(timer); timer = null; }
      const done = pending; pending = null;
      if (done) done();
    }
    function cancel() {
      token++;
      settle();
      if (env.synth) { try { env.synth.cancel(); } catch (_) {} }
    }
    function voice() {
      const list = englishVoices(env.synth);
      return list.find(v => v.name === prefs.voiceName) || list[prefs.voiceIndex] || list[0] || null;
    }
    function utter(text, { cap, force = false, done } = {}) {
      env.announce(text);
      if ((!prefs.enabled && !force) || !env.synth || !env.Utterance) { cancel(); if (done) done(); return; }
      cancel();
      const t = ++token;
      pending = done || null;
      const u = new env.Utterance(text);
      const v = voice(); if (v) u.voice = v;
      u.rate = prefs.rate || 1; u.pitch = prefs.pitch || 1;
      u.volume = force ? Math.max(prefs.volume ?? 1, 0.8) : (prefs.volume ?? 1);
      const finish = () => { if (t === token) settle(); };
      u.onend = finish; u.onerror = finish;
      timer = env.setTimer(finish, cap || Math.min(10000, Math.max(1500, text.length * 85 / (prefs.rate || 1))));
      try { env.synth.speak(u); } catch (_) { finish(); }
    }

    return {
      speak(text, done) { utter(text, { done }); },
      // I Need Help: spoken even with Text to Speech off. Released after 12 s if the voice never
      // reports its end.
      help(done) { utter(HELP_CALL, { force: true, cap: 12000, done }); },
      cancel,
      voices() { return englishVoices(env.synth); },
      currentVoice: voice,
    };
  }

  return { createSpeech, englishVoices, HELP_CALL };
});
