// Runs the Rapfi WASM build in Node through the Gomocup protocol.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ENGINE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web', 'engine');

async function startEngine(file) {
  const factory = require(path.join(ENGINE_DIR, file));
  const lines = [];
  const mod = await factory({
    locateFile: (p) => path.join(ENGINE_DIR, p),
    onReceiveStdout: (l) => lines.push(l),
    onReceiveStderr: () => {},
    onExit: () => {},
  });
  const ask = (cmds) => {
    lines.length = 0;
    for (const c of cmds) mod.sendCommand(c);
    return [...lines];
  };
  return { ask };
}

// stones: [[x, y, field]] with field 1 = side to move, 2 = opponent.
// The single-thread build runs one protocol command per sendCommand call, so the
// whole BOARD block must arrive in one call.
function boardCmds(stones, timeMs = 1500) {
  return ['START 15', 'INFO rule 4', `INFO timeout_turn ${timeMs}`, 'INFO timeout_match 100000000',
    ['BOARD', ...stones.map(([x, y, f]) => `${x},${y},${f}`), 'DONE'].join('\n')];
}
const moveOf = (out) => out.find((l) => /^\d+,\d+$/.test(l));

for (const file of ['rapfi-single-simd128.js']) {
  test(`${file}: blocks a white four`, async () => {
    const e = await startEngine(file);
    // White 7..10 on row 7, left end blocked by black at 6,7. Black to move.
    const out = e.ask(boardCmds([
      [6, 7, 1], [3, 3, 1], [3, 11, 1], [11, 11, 1],
      [7, 7, 2], [8, 7, 2], [9, 7, 2], [10, 7, 2],
    ]));
    assert.equal(moveOf(out), '11,7', out.join('\n'));
  });

  test(`${file}: never plays a renju 3-3 forbidden point`, async () => {
    const e = await startEngine(file);
    // (8,7) is a double open three for black and also white's five point.
    const out = e.ask(boardCmds([
      [6, 7, 1], [7, 7, 1], [8, 5, 1], [8, 6, 1], [3, 2, 1],
      [4, 3, 2], [5, 4, 2], [6, 5, 2], [7, 6, 2], [12, 12, 2],
    ]));
    const mv = moveOf(out);
    assert.ok(mv, out.join('\n'));
    assert.notEqual(mv, '8,7');
  });

  test(`${file}: answers on a board that already has five`, async () => {
    const e = await startEngine(file);
    const t0 = Date.now();
    const out = e.ask(boardCmds([
      [3, 3, 1], [3, 5, 1], [3, 7, 1], [3, 9, 1], [12, 12, 1],
      [7, 7, 2], [8, 7, 2], [9, 7, 2], [10, 7, 2], [11, 7, 2],
    ]));
    assert.ok(Date.now() - t0 < 10000);
    assert.ok(out.some((l) => /^\d+,\d+$/.test(l) || /^ERROR/.test(l)), out.join('\n'));
  });
}
