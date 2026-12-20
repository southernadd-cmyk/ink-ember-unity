// The hub bridge: shared scan and voice settings, the switch hub's display settings, and Exit.
// Message shapes are from switch/docs/PROTOCOL.md and Benny's hub guide §6. Messages are accepted
// only from the parent window at the expected origin.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HubBridge = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SCAN = 'narbe-scan-settings-changed';
  const VOICE = 'narbe-voice-settings-changed';
  const DISPLAY = 'switch-hub-display-settings-changed';
  const HIGHLIGHTS = ['yellow', 'cyan', 'white', 'pink'];

  // Apply one hub settings message to the game's scan and voice preferences. Only valid values are
  // taken; anything else is ignored without touching other settings. Returns true if anything changed.
  function applySettings(type, p, scan, voice) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) return false;
    const before = JSON.stringify([scan, voice]);
    if (type === SCAN) {
      if (typeof p.autoScan === 'boolean') scan.mode = p.autoScan ? 'auto' : 'manual';
      if ([1000, 2000, 3000, 4000, 5000].includes(p.scanInterval)) scan.interval = p.scanInterval;
      else if ([0, 1, 2, 3, 4].includes(p.scanSpeedIndex)) scan.interval = (p.scanSpeedIndex + 1) * 1000;
      if ([50, 100, 200, 300].includes(p.inputSensitivity)) scan.filter = p.inputSensitivity;
      else if ([0, 1, 2, 3].includes(p.inputSensitivityIndex)) scan.filter = [50, 100, 200, 300][p.inputSensitivityIndex];
      if (typeof p.spaceBrake === 'boolean') scan.brake = p.spaceBrake;
      if (typeof p.waitForSpeech === 'boolean') scan.wait = p.waitForSpeech;
      if (['off', 'chosen', 'auto'].includes(p.parking)) scan.parking = p.parking;
      if ([1, 2, 3].includes(p.loopsBeforeParking)) scan.parkLoops = p.loopsBeforeParking;
    } else if (type === VOICE) {
      if (typeof p.ttsEnabled === 'boolean') voice.enabled = p.ttsEnabled;
      if (p.voiceName === null || typeof p.voiceName === 'string') voice.voiceName = p.voiceName;
      if (Number.isInteger(p.voiceIndex) && p.voiceIndex >= 0) voice.voiceIndex = p.voiceIndex;
      for (const [k, min, max] of [['rate', 0.5, 2], ['pitch', 0.5, 1.5], ['volume', 0, 1]]) {
        if (typeof p[k] === 'number' && p[k] >= min && p[k] <= max) voice[k] = p[k];
      }
    } else return false;
    return before !== JSON.stringify([scan, voice]);
  }

  // The switch hub's display settings, from a message or from its saved preferences.
  function readDisplay(p) {
    if (!p || typeof p !== 'object') return null;
    const out = {};
    if (typeof p.highContrast === 'boolean') out.highContrast = p.highContrast;
    if (typeof p.largeText === 'boolean') out.largeText = p.largeText;
    if (typeof p.reducedMotion === 'boolean') out.reducedMotion = p.reducedMotion;
    if (HIGHLIGHTS.includes(p.highlight)) out.highlight = p.highlight;
    return out;
  }

  // win: the window. handlers: {onSettings(), onDisplay(display)}. Returns the bridge.
  function createBridge(win, scan, voice, handlers) {
    const embedded = !!win.parent && win.parent !== win;
    let origin = null;
    if (embedded) { try { origin = new URL(win.document.referrer).origin; } catch (_) { origin = null; } }
    let display = {};

    function post(msg) { if (embedded) win.parent.postMessage(msg, origin || win.location.origin); }
    function request() {
      if (!embedded) return;
      post({ type: 'narbe-scan-settings-request' });
      post({ type: 'narbe-voice-settings-request' });
      post({ type: 'switch-hub-display-settings-request' });
    }
    function receive(e) {
      if (!embedded || e.source !== win.parent) return;
      if (origin ? e.origin !== origin : e.origin !== win.location.origin) return;
      const type = e.data && e.data.type;
      if (type === SCAN || type === VOICE) {
        if (applySettings(type, e.data.settings, scan, voice)) handlers.onSettings();
      } else if (type === DISPLAY) {
        const d = readDisplay(e.data.settings);
        if (d) { display = d; handlers.onDisplay(display); }
      }
    }

    function start() {
      // Shared settings saved by the hubs on this origin are the starting point, standalone too.
      try {
        applySettings(SCAN, JSON.parse(win.localStorage.getItem('narbe-scan-settings') || 'null'), scan, voice);
        applySettings(VOICE, JSON.parse(win.localStorage.getItem('narbe-voice-settings') || 'null'), scan, voice);
      } catch (_) {}
      if (embedded) {
        try { display = readDisplay(JSON.parse(win.localStorage.getItem('switch-hub-v1') || 'null')) || {}; } catch (_) {}
        win.addEventListener('message', receive);
        win.addEventListener('focus', request);
        request();
      }
    }

    return {
      embedded,
      start,
      request,
      get display() { return display; },
      // A change made in this game's Settings goes back to the hub, which shares it with every game.
      tellScan(settings) { post({ type: SCAN, settings }); },
      tellVoice(settings) { post({ type: VOICE, settings }); },
      // Exit Game inside a hub: the hub closes the game and returns to its menu.
      exit() { post({ action: 'focusBackButton' }); },
      _receive: receive,
    };
  }

  return { applySettings, readDisplay, createBridge, SCAN, VOICE, DISPLAY };
});
