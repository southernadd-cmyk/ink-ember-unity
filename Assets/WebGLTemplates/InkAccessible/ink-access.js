/* Standalone accessible prototype wrapper. This is not a complete hub bridge. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var unity = null, state = null, mode = 'auto', interval = 2000, speech = false, contrast = false;
  var scan = -1, paused = false, timer = null, held = new Set(), last = { Enter: 0, ' ': 0 }, prior = null;
  var dialog = $('dialog');
  function speak(text) {
    if (!speech || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  }
  function say(text) { $('status').textContent = text; speak(text); }
  function send(method, argument) { if (unity) unity.SendMessage('GameController', method, argument || ''); }
  function scanButtons() {
    var root = dialog.open ? dialog : document;
    return Array.from(root.querySelectorAll('button[data-scan]:not(:disabled)')).filter(function (b) { return b.getClientRects().length; });
  }
  function resetScan() { document.querySelectorAll('.scan').forEach(function (x) { x.classList.remove('scan'); }); scan = -1; schedule(); }
  function step() {
    var buttons = scanButtons();
    document.querySelectorAll('.scan').forEach(function (x) { x.classList.remove('scan'); });
    if (!buttons.length) return;
    scan++;
    if (scan >= buttons.length) { scan = -1; return; }
    var target = buttons[scan]; target.classList.add('scan'); target.scrollIntoView({ block: 'nearest' });
    speak(target.getAttribute('aria-label') || target.textContent);
  }
  function schedule() {
    clearTimeout(timer);
    if (mode === 'auto' && !paused && !document.hidden) timer = setTimeout(function () { step(); schedule(); }, interval);
  }
  function setMode(value) {
    mode = value; paused = false;
    ['auto', 'manual', 'keyboard'].forEach(function (id) { $(id).setAttribute('aria-pressed', String(id === mode)); });
    $('scan-status').textContent = mode === 'auto' ? 'Automatic scanning: Enter selects; Space pauses or resumes scanning.' : mode === 'manual' ? 'Manual scanning: Space advances; Enter selects.' : 'Keyboard navigation: use Tab and Enter or Space.';
    resetScan();
  }
  document.addEventListener('keydown', function (event) {
    if (mode === 'keyboard' || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    if (event.repeat || held.has(event.key)) return;
    held.add(event.key);
    var now = Date.now(); if (now - last[event.key] < 100) return; last[event.key] = now;
    if (event.key === ' ') {
      if (mode === 'manual') step(); else { paused = !paused; $('scan-status').textContent = paused ? 'Scanning paused. Space resumes.' : 'Scanning resumed.'; schedule(); }
    } else { var buttons = scanButtons(); if (scan >= 0 && buttons[scan]) buttons[scan].click(); }
  }, true);
  document.addEventListener('keyup', function (event) { held.delete(event.key); }, true);
  window.addEventListener('blur', function () { held.clear(); });
  document.addEventListener('visibilitychange', function () { if (document.hidden) { clearTimeout(timer); document.querySelectorAll('.scan').forEach(function (x) { x.classList.remove('scan'); }); scan = -1; } else schedule(); });
  function showDialog(title, body, actions) {
    prior = document.activeElement; $('dialog-title').textContent = title; $('dialog-body').textContent = body;
    var box = $('dialog-actions'); box.replaceChildren();
    actions.forEach(function (a) { var button = document.createElement('button'); button.type = 'button'; button.dataset.scan = '1'; button.textContent = a.label; button.addEventListener('click', a.action); box.appendChild(button); });
    if (!dialog.open) dialog.showModal(); resetScan(); var first = box.querySelector('button'); if (first) first.focus();
  }
  function closeDialog() { if (dialog.open) dialog.close(); resetScan(); if (prior && prior.isConnected) prior.focus(); }
  dialog.addEventListener('cancel', function (event) { event.preventDefault(); closeDialog(); });
  function reviewColumns() {
    if (!state) return;
    var actions = Array.from({ length: state.columns }, function (_, col) { return { label: 'Review column ' + (col + 1), action: function () {
      var rows = []; for (var row = 0; row < state.rows; row++) rows.push('Row ' + (row + 1) + ': ' + state.cells[row * state.columns + col] + '.');
      var text = rows.join(' '); showDialog('Column ' + (col + 1), text, [{ label: 'Back to columns', action: reviewColumns }, { label: 'Done', action: closeDialog }]); speak(text);
    }}; });
    actions.push({ label: 'Done', action: closeDialog }); showDialog('Review board', 'Choose a column. Rows are numbered from the bottom.', actions);
  }
  function render() {
    var box = $('columns'); box.replaceChildren();
    for (var col = 0; col < 7; col++) (function (index) {
      var button = document.createElement('button'); button.type = 'button'; button.dataset.scan = '1'; button.textContent = String(index + 1);
      var row = -1; if (state) for (var r = 0; r < state.rows; r++) if (state.cells[r * state.columns + index] === 'empty') { row = r; break; }
      button.setAttribute('aria-label', 'Column ' + (index + 1) + (row < 0 ? ', full or unavailable' : ', landing row ' + (row + 1)));
      button.disabled = !unity || !state || !state.legal[index];
      button.addEventListener('click', function () { send('PlayColumn', String(index)); resetScan(); }); box.appendChild(button);
    })(col);
    ['review', 'repeat', 'restart'].forEach(function (id) { $(id).disabled = !unity || !state; });
    if (state) $('status').textContent = state.message + ' Lines: you ' + state.playerScore + ', rival ' + state.rivalScore + '.';
    resetScan();
  }
  window.inkGameState = function (json) {
    try {
      var next = JSON.parse(json);
      if (!next || next.columns !== 7 || next.rows !== 8 || !Array.isArray(next.cells) || next.cells.length !== 56 || !Array.isArray(next.legal) || next.legal.length !== 7) return;
      state = next; render(); speak($('status').textContent);
    } catch (error) { console.error('Invalid game state', error); }
  };
  window.inkUnityReady = function (instance) { unity = instance; $('load').textContent = 'Game ready.'; render(); send('RequestState', ''); };
  $('review').addEventListener('click', reviewColumns);
  $('repeat').addEventListener('click', function () { speak($('status').textContent); });
  $('restart').addEventListener('click', function () { showDialog('Start a new game?', 'This replaces the current match.', [{ label: 'Cancel', action: closeDialog }, { label: 'Start new game', action: function () { closeDialog(); send('ResetGame', ''); } }]); });
  $('help').addEventListener('click', function () { showDialog('How to play', 'Place a counter in a column. Four adjacent unscored counters become stone and score one line. Solid stones cannot score again. First to two lines wins. The rival plays automatically. A full board is decided by the higher score; equal scores draw. The Unity vertical slice has no special chips or run progression yet.', [{ label: 'Done', action: closeDialog }]); });
  $('leave').addEventListener('click', function () { showDialog('Leave the game?', 'Progress is not saved in this vertical slice.', [{ label: 'Cancel', action: closeDialog }, { label: 'Return to hub', action: function () {
    var origin = null; try { origin = new URL(document.referrer).origin; } catch (e) {}
    if (window.parent !== window && origin) { window.parent.postMessage({ action: 'closeApp' }, origin); closeDialog(); }
    else { closeDialog(); say('This is a standalone game. You can close this page.'); }
  }}]); });
  ['auto', 'manual', 'keyboard'].forEach(function (id) { $(id).addEventListener('click', function () { setMode(id); }); });
  $('speed').addEventListener('click', function () { interval = interval >= 5000 ? 1000 : interval + 1000; this.textContent = 'Scan speed: ' + (interval / 1000) + ' seconds'; schedule(); });
  $('speech').addEventListener('click', function () { speech = !speech; this.textContent = 'Speech: ' + (speech ? 'on' : 'off'); if (!speech && 'speechSynthesis' in window) window.speechSynthesis.cancel(); });
  $('contrast').addEventListener('click', function () { contrast = !contrast; document.body.classList.toggle('high-contrast', contrast); this.textContent = 'High contrast: ' + (contrast ? 'on' : 'off'); });
  render(); setMode('auto');
})();
