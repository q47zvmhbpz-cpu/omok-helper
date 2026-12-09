// Promise API over the Rapfi worker. board[y][x]: 0 empty, 1 black, 2 white.
const N = 15;

export function hasFive(board) {
  const dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const c = board[y][x];
    if (!c) continue;
    for (const [dx, dy] of dirs) {
      let k = 1;
      while (k < 5) {
        const nx = x + dx * k, ny = y + dy * k;
        if (nx < 0 || ny < 0 || nx >= N || ny >= N || board[ny][nx] !== c) break;
        k++;
      }
      if (k === 5) return true;
    }
  }
  return false;
}

/** Parses Rapfi's protocol output into a result. */
export function parseOutput(lines) {
  let move = null, evalText = '', mateIn = null, winRate = null;
  for (const l of lines) {
    const m = /^(\d+),(\d+)$/.exec(l);
    if (m) move = { x: +m[1], y: +m[2] };
    const e = /\bEval ([+-]?M?\d+)/.exec(l);
    if (l.startsWith('MESSAGE') && e) evalText = e[1];
  }
  const mate = /^([+-])M(\d+)$/.exec(evalText);
  if (mate) {
    mateIn = (mate[1] === '+' ? 1 : -1) * +mate[2];
    winRate = mateIn > 0 ? 1 : 0;
  } else if (evalText) {
    winRate = 1 / (1 + Math.exp(-Number(evalText) / 200));
  }
  return { move, evalText, winRate, mateIn, status: move ? 'ok' : 'error' };
}

export class Engine {
  static workerCount = 0;

  static async create(workerUrl = new URL('./engine-worker.js', import.meta.url)) {
    const e = new Engine();
    e.worker = new Worker(workerUrl);
    Engine.workerCount++;
    e.nextId = 1;
    e.pending = new Map();
    await new Promise((resolve, reject) => {
      e.worker.onmessage = (ev) => {
        const d = ev.data;
        if (d.ready) { resolve(); return; }
        if (d.error && d.id === undefined) { reject(new Error(d.error)); return; }
        const p = e.pending.get(d.id);
        if (!p) return;
        e.pending.delete(d.id);
        d.error ? p.reject(new Error(d.error)) : p.resolve(d.lines);
      };
      e.worker.onerror = (err) => reject(err);
    });
    return e;
  }

  send(cmds) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, cmds });
    });
  }

  /**
   * @param {number[][]} board
   * @param {1|2} toMove side to move (1 black, 2 white)
   * @param {number} timeMs thinking time
   */
  async analyze(board, toMove, timeMs) {
    const stones = [];
    let empty = 0;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const v = board[y][x];
      if (!v) empty++;
      else stones.push(`${x},${y},${v === toMove ? 1 : 2}`);
    }
    if (empty === 0 || hasFive(board)) {
      return { move: null, evalText: '', winRate: null, mateIn: null, status: 'gameover' };
    }
    const lines = await this.send([
      'START 15', 'INFO rule 4', `INFO timeout_turn ${Math.round(timeMs)}`, 'INFO timeout_match 100000000',
      ['BOARD', ...stones, 'DONE'].join('\n'),
    ]);
    return parseOutput(lines);
  }
}
