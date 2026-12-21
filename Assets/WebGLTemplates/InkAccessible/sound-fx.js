// Ink & Ember's sounds, made on the spot with WebAudio: nothing to download. A wooden tok when a
// counter lands (higher for higher trays), a stone stamp when a four sets, and a short phrase when a
// match or puzzle ends. The page turns them on and off (Settings: Sound).
(function (root) {
  'use strict';
  let ctx = null, master = null;
  let enabled = true;

  // Browsers only start audio after a press: the page calls wake() from its key and click handlers.
  function wake() {
    if (!enabled) return;
    try {
      if (!ctx) {
        const AC = root.AudioContext || root.webkitAudioContext;
        if (!AC) return;
        ctx = new AC();
        master = ctx.createGain(); master.gain.value = 0.55; master.connect(ctx.destination);
      }
      if (ctx.state === 'suspended') ctx.resume();
    } catch (_) { ctx = null; }
  }
  const ready = () => enabled && ctx && ctx.state === 'running';

  // A short burst of filtered noise: the knock of wood or stone.
  function knock(at, freq, q, length, level) {
    const n = Math.floor(ctx.sampleRate * length), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3);
    const src = ctx.createBufferSource(); src.buffer = buf;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain(); g.gain.value = level;
    src.connect(f); f.connect(g); g.connect(master); src.start(at);
  }
  function tone(at, freq, length, level, type = 'sine', slide = 0) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, at);
    if (slide) o.frequency.exponentialRampToValueAtTime(freq * slide, at + length);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(level, at + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, at + length);
    o.connect(g); g.connect(master); o.start(at); o.stop(at + length + 0.02);
  }

  const PENTA = [0, 2, 4, 7, 9, 12, 14, 16];
  const note = (base, step) => base * Math.pow(2, PENTA[step % PENTA.length] / 12) * (step >= PENTA.length ? 2 : 1);

  const sounds = {
    // tray: 0 for the lowest. rival: the other side's counter, a little duller.
    drop({ tray = 0, rival = false } = {}) {
      const t = ctx.currentTime;
      const pitch = 520 * Math.pow(2, tray * 3 / 12) * (rival ? 0.84 : 1);
      knock(t, pitch * 2.2, 6, 0.07, 1.1);
      tone(t, pitch, 0.12, 0.28, 'triangle', 0.92);
    },
    stone() {
      const t = ctx.currentTime;
      knock(t, 180, 1.4, 0.22, 1.6);
      tone(t, 110, 0.35, 0.35, 'sine', 0.7);
      tone(t + 0.04, 660, 0.9, 0.08, 'sine');
    },
    lock() {
      const t = ctx.currentTime;
      knock(t, 900, 9, 0.05, 0.9); knock(t + 0.07, 700, 9, 0.05, 0.7);
    },
    win() {
      const t = ctx.currentTime;
      [0, 2, 3, 4, 5].forEach((s, i) => tone(t + i * 0.11, note(392, s), 0.5, 0.16, 'triangle'));
    },
    lose() {
      const t = ctx.currentTime;
      [4, 3, 1, 0].forEach((s, i) => tone(t + i * 0.16, note(262, s), 0.6, 0.12, 'sine'));
    },
    draw() {
      const t = ctx.currentTime;
      tone(t, note(330, 0), 0.6, 0.12); tone(t + 0.2, note(330, 2), 0.6, 0.12);
    },
  };

  function play(kind, opts, delay = 0) {
    if (!ready() || !sounds[kind]) return;
    const go = () => { if (ready()) try { sounds[kind](opts); } catch (_) {} };
    if (delay > 0) setTimeout(go, delay); else go();
  }

  root.InkSound = {
    wake, play,
    get enabled() { return enabled; },
    set enabled(v) { enabled = !!v; if (!enabled && ctx) ctx.suspend(); else wake(); },
  };
})(typeof window !== 'undefined' ? window : globalThis);
