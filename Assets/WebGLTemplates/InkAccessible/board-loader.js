// Select a renderer before starting the match, not after a game has been played.
(function () {
  'use strict';
// Only use this for the immutable URL of the current public WebAssembly build.
// The browser's HTTP cache may decline large responses; keep one version in CacheStorage.
// Keep the original streaming Response, and let ordinary fetch work if storage is denied.
function cacheUnityWasm(codeUrl, cacheName, isVersioned) {
  if (!codeUrl || !window.isSecureContext) return () => {};
  const url = new URL(codeUrl, document.baseURI);
  if (!isVersioned(url) || url.origin !== location.origin) return () => {};
  try { if (!window.caches) return () => {}; } catch (_) { return () => {}; }
  const key = url.href;
  const original = window.fetch;
  let write = Promise.resolve(), failed = false;
  const eligible = response => response && response.status === 200 &&
    /^application\/wasm(?:;|$)/i.test(response.headers.get('content-type') || '');
  const wrapped = async function (input, options) {
    // Emscripten calls fetch(wasmUrl, {credentials:'same-origin'}).
    // Do not intercept other methods, request headers, credentials or resources.
    if (typeof input !== 'string' || new URL(input, document.baseURI).href !== key ||
        (options && Object.keys(options).some(name => name !== 'credentials')) ||
        (options?.credentials && options.credentials !== 'same-origin')) {
      return original.call(window, input, options);
    }
    let cache;
    try {
      cache = await caches.open(cacheName);
      const hit = await cache.match(key);
      if (eligible(hit)) return hit;
    } catch (_) { /* Private browsing or quota: normal network behaviour. */ }
    const response = await original.call(window, input, options);
    if (cache && !failed && eligible(response) && response.url === key) {
      write = cache.put(key, response.clone()).then(async () => {
        // Only this game's previous public WASM URLs, never saves or other games.
        for (const request of await cache.keys()) {
          if (request.url !== key) await cache.delete(request);
        }
      }).catch(() => {});
    }
    return response;
  };
  window.fetch = wrapped;
  return success => {
    if (window.fetch === wrapped) window.fetch = original;
    if (!success) {
      failed = true;
      // A failed startup must not leave possibly invalid executable bytes behind.
      write.then(() => caches.open(cacheName)).then(cache => cache.delete(key)).catch(() => {});
    }
  };
}

  window.addEventListener('DOMContentLoaded', () => {
    let mode = 'loading-3d', timer, restoreFetch = () => {};
    const pinnedOffline = new URLSearchParams(location.search).get('hubOffline') === '1';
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
      mode = 'loading-2d'; clearTimeout(timer); restoreFetch(false);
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
    const config = { ...window.inkBuildConfig, ...(pinnedOffline ? { cacheControl: () => 'no-store' } : {}), showBanner: (_message, type) => { if (type === 'error') use2D(); } };
    const loader = document.createElement('script');
    loader.src = window.inkLoaderSrc;
    loader.onload = () => {
      if (mode !== 'loading-3d') return;
      try {
        // A verified snapshot is the only source of runtime assets during a pinned launch.
        if (!pinnedOffline) restoreFetch = cacheUnityWasm(config.codeUrl, 'ink-ember-versioned-wasm-v1', url=>/\/Build\/[0-9a-f]{32}\.wasm$/.test(url.pathname)&&!url.search);
        createUnityInstance(document.querySelector('#unity-canvas'), config, progress => {
          if (mode === 'loading-3d') window.inkUnityProgress(progress);
        }).then(instance => {
          if (mode !== 'loading-3d') { instance.Quit?.().catch(() => {}); return; }
          mode = 'ready-3d'; clearTimeout(timer); restoreFetch(true); window.inkUnityReady(instance);
        }).catch(use2D);
      } catch (_) { use2D(); }
    };
    loader.onerror = use2D;
    // A missing or interrupted download cannot leave the controls "loading" forever.
    timer = setTimeout(use2D, 90000);
    document.body.appendChild(loader);
  });
})();
