// Real browser, actual shared C# rules controller compiled to browser-WASM, no Unity or WebGL mocks.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
const template = resolve('Assets/WebGLTemplates/InkAccessible');
const streaming = resolve('Assets/StreamingAssets');
const bundle = resolve(process.env.INK_FALLBACK_BUNDLE || 'Browser2D/bin/Release/net10.0/browser-wasm/AppBundle');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.ttf': 'font/ttf' };
const server = createServer(async (req, res) => {
  try {
    let path = new URL(req.url, 'http://localhost').pathname;
    const fallback = path.startsWith('/fallback/');
    const streamingAsset = path.startsWith('/StreamingAssets/');
    const base = fallback ? bundle : streamingAsset ? streaming : template;
    path = fallback ? path.slice('/fallback/'.length) : streamingAsset ? path.slice('/StreamingAssets/'.length) : path === '/' ? 'index.html' : path.slice(1);
    const file = resolve(base, path);
    if (!file.startsWith(base + sep)) throw new Error('outside test files');
    const bytes = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' }).end(bytes);
  } catch (_) { res.writeHead(404).end('Not found'); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = 'http://127.0.0.1:' + server.address().port + '/';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--disable-webgl'] });
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  page.setDefaultTimeout(45000);
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', msg => { if (msg.type() === 'error') console.log('Browser:', msg.text()); });
  await page.addInitScript(() => {
    localStorage.setItem('ink-ember-prefs', JSON.stringify({ scan: { mode: 'manual', filter: 50 }, voice: { enabled: false }, chipsSeen: true }));
    localStorage.setItem('ink-ember-display', JSON.stringify({ sound: false }));
  });
  await page.goto(url);
  assert.equal(await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2')), false);
  const button = name => page.getByRole('button', { name });
  const title = () => page.locator('#screen-title').textContent();
  await button(/^Play vs\. Tea Room Staff$/).waitFor();
  assert.equal(await button(/^Play vs\. Tea Room Staff$/).isEnabled(), true);
  assert.match(await page.locator('#body').textContent(), /Using the 2D board/);
  assert.equal(await page.locator('#unity-canvas').isVisible(), false);
  const choose = async pattern => { await button(pattern).click(); };
  const next = async () => { await page.keyboard.press('Space'); await page.waitForTimeout(85); };
  const select = async () => { await page.keyboard.press('Enter'); await page.waitForTimeout(85); };
  async function switchChoose(pattern) {
    for (let i = 0; i < 30; i++) {
      const active = page.locator('#choices .scan-hi, #hand .scan-hi');
      if (await active.count() && pattern.test(await active.first().textContent())) { await select(); return; }
      await next();
    }
    assert.fail('Could not reach switch choice ' + pattern);
  }
  await choose(/^Puzzles/);
  assert.equal(await page.locator('#choices button:not(:disabled)').count(), 10); // nine puzzles + Back
  await switchChoose(/^1\. Corner to corner/);
  assert.equal(await page.locator('#board-2d .flat-cell').count(), 64);
  assert.equal(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1), true, 'desktop puzzle board and status fit vertically');
  await switchChoose(/^Row B/);
  await switchChoose(/^B3/);
  assert.equal(await title(), 'Solved!');
  assert.equal(await page.locator('#board-2d .flat-cell.solid.ink').count(), 4);
  await choose('All puzzles');
  assert.match(await page.locator('#choices button').first().textContent(), /solved/);
  // The chip puzzles use the same charge/lock mechanics and actual set positions, not a mock.
  await choose(/5\. Spark:/);
  assert.equal(await page.getByRole('button', { name: /^Spark/ }).isEnabled(), true);
  await choose('Menu'); await choose('Main menu');
  await choose(/^Play vs\. Tea Room Staff$/);
  await choose('The Gardener'); await choose('The flat board'); await choose('You start');
  await page.locator('#board-2d .flat-cell').first().waitFor();
  assert.equal(await page.locator('#board-2d .flat-cell').count(), 56);
  assert.equal(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1), true, 'desktop flat board and status fit vertically');
  // The board opens on Column 1: a press straight away is taken for a double press and places nothing.
  await select();
  assert.equal(await title(), 'Your turn');
  assert.equal(await page.locator('#board-2d .flat-cell.ink').count(), 0);
  await page.waitForTimeout(800);
  await switchChoose(/^Column 1/);
  await page.getByRole('heading', { name: 'Your turn', exact: true }).waitFor({ timeout: 45000 });
  assert.equal(await page.locator('#board-2d .flat-cell.ink').count(), 1);
  assert.equal(await page.locator('#board-2d .flat-cell.ember').count(), 1);
  await choose('Describe board');
  assert.match(await page.locator('#readout').textContent(), /Column 1/);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('ink-ember-match')));
  assert.ok(saved.save.startsWith('regular~v'));
  await choose('Menu'); await choose('Main menu');
  await page.reload();
  await choose('Continue game');
  assert.equal(await page.locator('#board-2d .flat-cell.ink').count(), 1);
  assert.equal(await page.locator('#board-2d .flat-cell.ember').count(), 1);
  // An unfinished puzzle keeps its last stable turn separately from a normal match.
  await choose('Menu'); await choose('Main menu'); await choose(/^Puzzles/);
  await switchChoose(/^4\. Two at once/);
  await page.locator('#board-2d .flat-cell').first().waitFor();
  await page.waitForTimeout(800);
  await switchChoose(/^Row B/);
  await switchChoose(/^B2/);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('ink-ember-puzzle-runs') || '{}').p4?.left === 1);
  const puzzleRuns = () => page.evaluate(() => JSON.parse(localStorage.getItem('ink-ember-puzzle-runs') || '{}'));
  const beforePuzzle = await puzzleRuns();
  const counters = await page.locator('#board-2d .flat-cell.ink, #board-2d .flat-cell.ember').count();
  assert.ok(beforePuzzle.p4.save.startsWith('puzzle~p4~1~v2|'));
  assert.ok(beforePuzzle.spark1, 'another unfinished puzzle is kept');
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('ink-ember-match'))), saved);
  await choose('Menu'); await choose('Main menu');
  await page.reload();
  await choose(/^Puzzles/); await switchChoose(/^4\. Two at once.*saved/);
  await switchChoose(/^Start puzzle again/);
  await switchChoose(/^Keep saved puzzle/);
  assert.deepEqual(await puzzleRuns(), beforePuzzle, 'cancelling a restart retains both positions');
  await switchChoose(/^Resume puzzle/);
  assert.equal(await title(), 'Your turn');
  assert.match(await page.locator('#status').textContent(), /Puzzle restored.*last move/);
  assert.equal(await page.locator('#board-2d .flat-cell.ink, #board-2d .flat-cell.ember').count(), counters);
  assert.deepEqual(await puzzleRuns(), beforePuzzle, 'restored exact stable engine position');
  await choose('Lines to watch');
  const win = (await page.locator('#readout').textContent()).match(/You can make a line now at ([A-D][1-4])/);
  assert.ok(win, 'the restored forced win is still available');
  await switchChoose(new RegExp('^Row ' + win[1][0]));
  await switchChoose(new RegExp('^' + win[1]));
  await page.getByRole('heading', { name: 'Solved!', exact: true }).waitFor();
  assert.equal((await puzzleRuns()).p4, undefined);
  assert.deepEqual((await puzzleRuns()).spark1, beforePuzzle.spark1);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('ink-ember-match'))), saved);
  await choose('Main menu'); await choose('Continue game');
  // Reflow without clipping the board or the currently highlighted switch target.
  for (const viewport of [{width:844,height:390},{width:390,height:844},{width:320,height:568}]) {
    await page.setViewportSize(viewport);
    await next();
    const result = await page.evaluate(() => {
      const scan = document.querySelector('.scan-hi');
      const r = scan?.getBoundingClientRect();
      return { width: document.documentElement.scrollWidth, viewport: innerWidth,
        visible: !r || (r.left >= -1 && r.right <= innerWidth+1 && r.top >= -1 && r.bottom <= innerHeight+1) };
    });
    assert.ok(result.width <= result.viewport + 1, JSON.stringify(result));
    assert.equal(result.visible, true, JSON.stringify(result));
    // A phone held sideways shows every choice at once, beside the board.
    if (viewport.width === 844) assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#choices button, #hand button')]
      .filter(b => b.checkVisibility() && b.getBoundingClientRect().bottom > innerHeight + 1).map(b => b.textContent)), []);
  }
  assert.deepEqual(errors, []);
  const auto = await browser.newPage();
  await auto.addInitScript(() => localStorage.setItem('ink-ember-prefs', JSON.stringify({ scan: { mode: 'auto', interval: 1000, wait: false }, voice: { enabled: false } })));
  await auto.goto(url);
  await auto.getByRole('button', { name: /^Play vs\. Tea Room Staff$/ }).waitFor();
  await auto.locator('#choices .scan-hi').filter({ hasText: /^Puzzles/ }).waitFor();
  await auto.keyboard.press('Enter');
  await auto.getByRole('heading', { name: 'Puzzles', exact: true }).waitFor();
  await auto.locator('#choices .scan-hi').filter({ hasText: /^1\. Corner to corner/ }).waitFor();
  await auto.keyboard.press('Enter');
  await auto.locator('#board-2d .flat-cell').first().waitFor();
  assert.equal(await auto.locator('#board-2d .flat-cell').count(), 64);
  await auto.close();

  const failed = await browser.newPage();
  await failed.route('**/fallback/main.js', route => route.abort());
  await failed.goto(url);
  const unavailable = failed.getByRole('button', { name: /Play vs.*unavailable/ });
  await unavailable.waitFor();
  assert.equal(await unavailable.isDisabled(), true);
  assert.match(await failed.locator('#body').textContent(), /Neither the 3D board nor the 2D game engine could start/);
  await failed.close();
  console.log('2D browser: 9 puzzle choices, switch-only solved puzzle, real rival turn, flat board, match and independent puzzle save/resume, compact reflow, one-switch scanning, and failure recovery passed.');
} finally { await browser.close(); server.close(); }
