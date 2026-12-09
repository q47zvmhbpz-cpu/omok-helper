// End-to-end page tests in headless Chromium with iPhone emulation.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { serve } from './helpers/server.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const b64 = (f) => fs.readFileSync(path.join(FIX, f)).toString('base64');
const DEVICE = devices['iPhone 15'] || devices['iPhone 14'];

let srv, browser, ctx;
before(async () => {
  srv = await serve();
  browser = await chromium.launch();
  ctx = await browser.newContext({ ...DEVICE, deviceScaleFactor: 1 });
});
after(async () => { await browser?.close(); srv?.close(); });

const done = (page, n = 1) =>
  page.waitForFunction((k) => (window.__omok?.analyses ?? 0) >= k && document.body.dataset.state === 'done', n, { timeout: 30000 });

test('analyzes a screenshot passed in the URL hash and rings the move', async () => {
  const page = await ctx.newPage();
  await page.goto(`${srv.url}/#img=${b64('real/4-720.jpg')}`);
  await done(page);
  const s = await page.evaluate(() => window.__omok.last);
  assert.equal(s.toMove, 1);
  assert.ok(s.move, JSON.stringify(s));
  assert.equal(s.board[s.move.y][s.move.x], 0, 'recommended point is empty');
  // The ring is drawn at the move's intersection in screenshot pixels.
  const ring = await page.evaluate(() => window.__omok.ring);
  const ex = s.grid.x0 + s.move.x * s.grid.dx, ey = s.grid.y0 + s.move.y * s.grid.dy;
  assert.ok(Math.hypot(ring.x - ex, ring.y - ey) <= 0.3 * s.grid.dx, JSON.stringify({ ring, ex, ey }));
  const label = await page.textContent('#move');
  assert.match(label, /^[A-O](1[0-5]|[1-9])$/);
  await page.close();
});

test('shows a friendly error for a broken image and offers paste and photo buttons', async () => {
  const page = await ctx.newPage();
  await page.goto(`${srv.url}/#img=not-an-image`);
  await page.waitForFunction(() => document.body.dataset.state === 'error', null, { timeout: 30000 });
  assert.match(await page.textContent('#message'), /판을 찾지 못했어요/);
  assert.ok(await page.isVisible('#paste'));
  assert.ok(await page.isVisible('#pick'));
  await page.close();
});

test('warns about impossible stone counts and uses the turn toggle', async () => {
  const page = await ctx.newPage();
  await page.goto(`${srv.url}/#img=${b64('three-black-720.jpg')}`);
  await done(page);
  assert.ok(await page.isVisible('#warning'));
  assert.match(await page.textContent('#warning'), /돌 개수/);
  const before = await page.evaluate(() => window.__omok.analyses);
  await page.click('#turn-black');
  await done(page, before + 1);
  assert.equal(await page.evaluate(() => window.__omok.last.toMove), 1);
  await page.close();
});

test('a new hash in the same tab re-analyzes with the same worker', async () => {
  const page = await ctx.newPage();
  await page.goto(`${srv.url}/#img=${b64('real/2-720.jpg')}`);
  await done(page);
  assert.equal(await page.evaluate(() => window.__omok.last.toMove), 2);
  await page.evaluate((h) => { location.hash = h; }, `img=${b64('real/3-720.jpg')}`);
  await done(page, 2);
  const s = await page.evaluate(() => ({ toMove: window.__omok.last.toMove, workers: window.__omok.workers }));
  assert.equal(s.toMove, 1);
  assert.equal(s.workers, 1);
  await page.close();
});

test('tapping the mini board edits a point and re-analyzes', async () => {
  const page = await ctx.newPage();
  await page.goto(`${srv.url}/#img=${b64('real/2-720.jpg')}`);
  await done(page);
  await page.click('#mini [data-x="0"][data-y="0"]');
  await done(page, 2);
  assert.equal(await page.evaluate(() => window.__omok.last.board[0][0]), 1);
  await page.close();
});

test('a result for an old board is never shown on a newer board', async () => {
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem('omok.time.v2', '3'));
  await page.goto(`${srv.url}/#img=${b64('real/2-720.jpg')}`);
  await page.waitForFunction(() => document.body.dataset.state === 'thinking', null, { timeout: 30000 });
  await page.evaluate((h) => { location.hash = h; }, `img=${b64('real/3-720.jpg')}`);
  // The search for screenshot 2 finishes while screenshot 3 is on screen: it must be dropped.
  await page.waitForFunction(() => (window.__omok.dropped ?? 0) >= 1, null, { timeout: 30000 });
  assert.equal(await page.evaluate(() => document.body.dataset.state), 'thinking');
  assert.equal(await page.textContent('#move'), '…');
  await done(page);
  assert.equal(await page.evaluate(() => window.__omok.last.toMove), 1);
  await page.close();
});

test('thinks for 10 seconds by default', async () => {
  const page = await (await browser.newContext({ ...DEVICE, deviceScaleFactor: 1 })).newPage();
  await page.goto(srv.url + '/');
  assert.equal(await page.inputValue('#time'), '10');
  assert.equal(await page.textContent('#time-value'), '10초');
  await page.close();
});

test('a forced win shows the whole winning sequence on the screenshot', async () => {
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem('omok.time.v2', '1'));
  await page.goto(`${srv.url}/#img=${b64('real/1-720.jpg')}`);
  await done(page);
  const tap = (x, y) => page.click(`#mini [data-x="${x}"][data-y="${y}"]`);
  for (const [x, y] of [[7, 7], [8, 7], [9, 7]]) await tap(x, y);          // black
  for (const [x, y] of [[3, 3], [3, 9]]) { await tap(x, y); await tap(x, y); } // white
  await page.click('#turn-black');
  await page.waitForFunction(() => document.body.dataset.state === 'done'
    && window.__omok.last?.toMove === 1 && (window.__omok.line?.length ?? 0) > 0, null, { timeout: 60000 });
  assert.match(await page.textContent('#verdict'), /필승/);
  const s = await page.evaluate(() => ({ line: window.__omok.line, drawn: window.__omok.lineDrawn }));
  assert.ok(s.line.length >= 3, JSON.stringify(s.line));
  assert.equal(s.drawn, s.line.length);
  assert.ok(await page.isVisible('#sequence'));
  const seq = await page.textContent('#sequence');
  assert.match(seq, /→/);
  await page.close();
});
