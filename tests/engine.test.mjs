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

test('a crashed worker fails the pending analysis and the next one recovers', async () => {
  const out = await page.evaluate(async () => {
    const e = window.engine;
    const b = Array.from({ length: 15 }, () => Array(15).fill(0));
    b[7][7] = 1;
    const p = e.analyze(b, 2, 3000).then(() => 'resolved', (err) => 'rejected: ' + err.message);
    await new Promise((r) => setTimeout(r, 300));
    e.worker.dispatchEvent(new Event('error'));
    const first = await Promise.race([p, new Promise((r) => setTimeout(() => r('hung'), 2000))]);
    const again = await e.analyze(b, 2, 500);
    return { first, again: again.status };
  });
  assert.match(out.first, /^rejected/);
  assert.equal(out.again, 'ok');
});

test('reuses one worker across analyses', async () => {
  const before = await page.evaluate(() => window.Engine.workerCount);
  await analyze(boardOf({ black: [[7, 7]] }), 2, 500);
  await analyze(boardOf({ black: [[7, 7]] }), 2, 500);
  assert.equal(await page.evaluate(() => window.Engine.workerCount), before);
});

// --- Stone order must not change whose move it is or which colour is renju-restricted.
// Rapfi treats the first listed stone as black and the side after the last stone as to move.

test('white to move wins with its four regardless of filler position', async () => {
  // White four on row 7 (left end blocked); black four on row 12 (right end blocked).
  const base = {
    white: [[7, 7], [8, 7], [9, 7], [10, 7], [7, 12]],
    black: [[6, 7], [3, 12], [4, 12], [5, 12], [6, 12]],
  };
  for (const filler of [[0, 0], [14, 14]]) {
    const r = await analyze(boardOf({ ...base, black: [...base.black, filler] }), 2);
    assert.deepEqual(r.move, { x: 11, y: 7 }, `filler ${filler}: ${JSON.stringify(r)}`);
    assert.ok(r.mateIn > 0);
  }
});

const doubleFour = (own, other, fillers) => ({
  [own]: [[5, 7], [6, 7], [7, 7], [8, 4], [8, 5], [8, 6]],
  [other]: [[4, 7], [8, 3], ...fillers],
});

test('white may win with a double four even when a white stone comes first', async () => {
  const s = doubleFour('white', 'black', [[14, 14], [12, 14], [10, 14], [14, 12], [14, 10], [0, 14]]);
  s.white.push([0, 0]);
  const r = await analyze(boardOf(s), 2);
  assert.deepEqual(r.move, { x: 8, y: 7 }, JSON.stringify(r));
  assert.ok(r.mateIn > 0);
});

test('black never plays a forbidden double four even when a white stone comes first', async () => {
  const s = doubleFour('black', 'white', [[0, 0], [14, 14], [0, 14], [14, 0]]);
  const r = await analyze(boardOf(s), 1);
  assert.equal(r.status, 'ok');
  assert.notDeepEqual(r.move, { x: 8, y: 7 }, JSON.stringify(r));
});

test('the turn toggle is honoured when it disagrees with the stone counts', async () => {
  // Only black stones, black to move (user override): black should win.
  const r = await analyze(boardOf({ black: [[7, 7], [8, 7], [9, 7], [10, 7]] }), 1);
  assert.ok(r.mateIn > 0, JSON.stringify(r));
  // Equal counts but white to move (override): white completes its five.
  const r2 = await analyze(boardOf({
    white: [[7, 7], [8, 7], [9, 7], [10, 7], [0, 0]], black: [[6, 7], [3, 12], [4, 12], [5, 12], [6, 12]],
  }), 2);
  assert.deepEqual(r2.move, { x: 11, y: 7 }, JSON.stringify(r2));
});

test('winningLine expands a forced win into a full sequence ending in five', async () => {
  const board = boardOf({ black: [[7, 7], [8, 7], [9, 7]], white: [[3, 3], [3, 9], [12, 3]] });
  const out = await page.evaluate(async (b) => {
    const r = await window.engine.analyze(b, 1, 1000);
    const line = await window.engine.winningLine(b, 1, r);
    return { r, line };
  }, board);
  const { r, line } = out;
  assert.ok(r.mateIn > 0);
  assert.deepEqual({ x: line[0].x, y: line[0].y }, r.move);
  assert.equal(line.length % 2, 1, 'ends on our move');
  const after = board.map((row) => [...row]);
  line.forEach((m, i) => {
    assert.equal(m.color, i % 2 === 0 ? 1 : 2, 'colours alternate starting with us');
    assert.equal(after[m.y][m.x], 0, 'each move is on an empty point');
    after[m.y][m.x] = m.color;
  });
  const { hasFive } = await import('../web/engine.js');
  assert.ok(hasFive(after), 'the line ends with five');
});

test('winningLine is empty when there is no forced win', async () => {
  const board = boardOf({ black: [[7, 7], [6, 8]], white: [[8, 6]] });
  const line = await page.evaluate(async (b) => {
    const r = await window.engine.analyze(b, 2, 500);
    return window.engine.winningLine(b, 2, r);
  }, board);
  assert.deepEqual(line, []);
});
