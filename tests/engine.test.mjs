// Engine wrapper (Web Worker) running in headless Chromium.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { serve } from './helpers/server.mjs';

let srv, browser, page;
before(async () => {
  srv = await serve();
  browser = await chromium.launch();
  page = await browser.newPage();
  await page.goto(srv.url + '/__blank__');
  await page.evaluate(async () => {
    const { Engine } = await import('/engine.js');
    window.Engine = Engine;
    window.engine = await Engine.create();
  });
});
after(async () => { await browser?.close(); srv?.close(); });

// stones: { black: [[x,y]...], white: [[x,y]...] } → board[y][x]
const boardOf = ({ black = [], white = [] }) => {
  const b = Array.from({ length: 15 }, () => Array(15).fill(0));
  for (const [x, y] of black) b[y][x] = 1;
  for (const [x, y] of white) b[y][x] = 2;
  return b;
};
const analyze = (board, toMove, timeMs = 1500) =>
  page.evaluate(([b, t, ms]) => window.engine.analyze(b, t, ms), [board, toMove, timeMs]);

test('blocks a white four', async () => {
  const r = await analyze(boardOf({
    black: [[6, 7], [3, 3], [3, 11], [11, 11]], white: [[7, 7], [8, 7], [9, 7], [10, 7]],
  }), 1);
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.move, { x: 11, y: 7 });
});

test('reports a forced win', async () => {
  const r = await analyze(boardOf({
    black: [[7, 7], [8, 7], [9, 7]], white: [[3, 3], [3, 9], [12, 3]],
  }), 1);
  assert.equal(r.status, 'ok');
  assert.ok(r.mateIn > 0, JSON.stringify(r));
  assert.equal(r.winRate, 1);
});

test('normal positions give a win rate between 0 and 1', async () => {
  const r = await analyze(boardOf({ black: [[7, 7], [6, 8]], white: [[8, 6]] }), 2, 1000);
  assert.equal(r.status, 'ok');
  assert.ok(r.move);
  assert.ok(r.winRate > 0 && r.winRate < 1, JSON.stringify(r));
  assert.equal(r.mateIn, null);
});

test('finished and full boards are reported without searching', async () => {
  const five = await analyze(boardOf({
    black: [[3, 3], [3, 5], [3, 7], [3, 9], [12, 12]], white: [[7, 7], [8, 7], [9, 7], [10, 7], [11, 7]],
  }), 1);
  assert.equal(five.status, 'gameover');
  assert.equal(five.move, null);
  const full = Array.from({ length: 15 }, (_, y) => Array.from({ length: 15 }, (_, x) => ((x >> 1) + y) % 2 + 1));
  const r = await analyze(full, 1);
  assert.equal(r.status, 'gameover');
});

test('reuses one worker across analyses', async () => {
  await analyze(boardOf({ black: [[7, 7]] }), 2, 500);
  assert.equal(await page.evaluate(() => window.Engine.workerCount), 1);
});
