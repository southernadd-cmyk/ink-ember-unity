// Select a renderer before starting the match, not after a game has been played.
(function () {
  'use strict';
  window.addEventListener('DOMContentLoaded', () => {
    let mode = 'loading-3d', timer;
    function supported() {
      try {
        const canvas = document.createElement('canvas');
        const gl = canvas.getContext('webgl2');
        if (!gl) return false;
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return true;
      } catch (_) { return false; }
    }
    async function use2D() {
      if (mode !== 'loading-3d') return;
      mode = 'loading-2d'; clearTimeout(timer);
      window.inkFallbackLoading();
      try {
        const rules = await Promise.race([
          import('./fallback/main.js').then(module => module.startRules()),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('2D startup timeout')), 90000); })
        ]);
        clearTimeout(timer);
        const first = rules.Start();
        const originalState = window.inkGameState;
        // Ignore belated Unity state callbacks after abandoning its startup. Only the chosen
        // portable controller publishes states now.
        window.inkGameState = () => {};
        const send = json => { if (json) originalState(json); };
        const instance = { SendMessage(_object, method, arg) { try { send(rules.Command(method, arg)); } catch (_) { mode = "failed"; window.inkUnityFailed("The 2D game stopped. Reload the page to resume a saved match."); } } };
        mode = 'ready-2d';
        window.inkFallbackReady(instance);
        send(first);
        function tick() { if (mode === 'ready-2d') { try { send(rules.Tick()); } catch (_) { mode = 'failed'; window.inkUnityFailed('The 2D game stopped. Reload the page to resume a saved match.'); return; } requestAnimationFrame(tick); } }
        requestAnimationFrame(tick);
      } catch (_) {
        clearTimeout(timer); mode = 'failed';
        window.inkUnityFailed('Neither the 3D board nor the 2D game engine could start. Please reload the page to try again.');
      }
    }
    if (!supported()) { use2D(); return; }
    const config = { ...window.inkBuildConfig, showBanner: (_message, type) => { if (type === 'error') use2D(); } };
    const loader = document.createElement('script');
    loader.src = window.inkLoaderSrc;
    loader.onload = () => {
      if (mode !== 'loading-3d') return;
      try {
        createUnityInstance(document.querySelector('#unity-canvas'), config, progress => {
          if (mode === 'loading-3d') window.inkUnityProgress(progress);
        }).then(instance => {
          if (mode !== 'loading-3d') { instance.Quit?.().catch(() => {}); return; }
          mode = 'ready-3d'; clearTimeout(timer); window.inkUnityReady(instance);
        }).catch(use2D);
      } catch (_) { use2D(); }
    };
    loader.onerror = use2D;
    // A missing or interrupted download cannot leave the controls "loading" forever.
    timer = setTimeout(use2D, 90000);
    document.body.appendChild(loader);
  });
})();
