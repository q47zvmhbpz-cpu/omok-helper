import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';
import { recognize, toLabel, countStones } from '../web/recognize.js';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'real');
const answers = JSON.parse(fs.readFileSync(path.join(DIR, 'answers.json'), 'utf8'));
const load = (f) => jpeg.decode(fs.readFileSync(path.join(DIR, f)), { useTArray: true, formatAsRGBA: true });

function stonesOf(board) {
  const out = { black: [], white: [] };
  for (let y = 0; y < 15; y++) for (let x = 0; x < 15; x++) {
    if (board[y][x] === 1) out.black.push(toLabel(x, y));
    if (board[y][x] === 2) out.white.push(toLabel(x, y));
  }
  out.black.sort(); out.white.sort();
  return out;
}

for (const name of ['1.jpg', '2.jpg', '3.jpg', '4.jpg']) {
  for (const variant of [name, name.replace('.jpg', '-720.jpg')]) {
    test(`recognizes ${variant}`, () => {
      const img = load(variant);
      const r = recognize(img);
      assert.equal(r.ok, true, r.warnings.join(','));
      const want = { black: [...answers[name].black].sort(), white: [...answers[name].white].sort() };
      assert.deepEqual(stonesOf(r.board), want);
      const s = img.width / answers.grid.width;
      assert.ok(Math.abs(r.grid.x0 - answers.grid.x0 * s) <= 2, `x0 ${r.grid.x0}`);
      assert.ok(Math.abs(r.grid.y0 - answers.grid.y0 * s) <= 2, `y0 ${r.grid.y0}`);
      assert.ok(Math.abs(r.grid.dx - answers.grid.d * s) <= 0.5, `dx ${r.grid.dx}`);
      assert.ok(Math.abs(r.grid.dy - answers.grid.d * s) <= 0.5, `dy ${r.grid.dy}`);
      assert.deepEqual(r.warnings, []);
    });
  }
}

test('rejects an image without a board', () => {
  const w = 400, h = 700, data = new Uint8ClampedArray(w * h * 4);
  let seed = 7;
  for (let i = 0; i < data.length; i += 4) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    data[i] = data[i + 1] = data[i + 2] = seed % 256; data[i + 3] = 255;
  }
  assert.equal(recognize({ width: w, height: h, data }).ok, false);
  const flat = new Uint8ClampedArray(w * h * 4).fill(200);
  assert.equal(recognize({ width: w, height: h, data: flat }).ok, false);
});

test('countStones derives side to move and flags impossible counts', () => {
  const b = Array.from({ length: 15 }, () => Array(15).fill(0));
  assert.deepEqual(countStones(b), { black: 0, white: 0, toMove: 1, countOk: true });
  b[7][7] = 1;
  assert.deepEqual(countStones(b), { black: 1, white: 0, toMove: 2, countOk: true });
  b[0][0] = 1; b[0][1] = 1;
  assert.equal(countStones(b).countOk, false);
  b[1][1] = 2; b[1][2] = 2; b[1][3] = 2; b[1][4] = 2;
  assert.equal(countStones(b).countOk, false); // white ahead of black
});

test('toLabel maps board coords to on-screen labels', () => {
  assert.equal(toLabel(0, 0), 'A15');
  assert.equal(toLabel(7, 7), 'H8');
  assert.equal(toLabel(14, 14), 'O1');
});
