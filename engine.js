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

/**
 * BOARD lines for Rapfi. Rapfi ignores colour in the 1/2 fields: the first stone
 * listed is black, and it inserts passes so each stone matches its field; the side
 * after the last stone is to move. So: black first, alternate colours, and end on
 * an opponent stone (or a pass when the opponent has none).
 */
export function boardEntries(board, toMove) {
  const stones = { 1: [], 2: [] };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const v = board[y][x];
    if (v) stones[v].push([x, y, v]);
  }
  const seq = [];
  for (let i = 0; i < Math.max(stones[1].length, stones[2].length); i++) {
    if (stones[1][i]) seq.push(stones[1][i]);
    if (stones[2][i]) seq.push(stones[2][i]);
  }
  const opp = 3 - toMove;
  let trailingPass = false;
  if (seq.length && seq[seq.length - 1][2] !== opp) {
    let idx = -1;
    for (let i = seq.length - 1; i > 0; i--) if (seq[i][2] === opp) { idx = i; break; }
    if (idx > 0) seq.push(seq.splice(idx, 1)[0]);
    else trailingPass = true;
  }
  const lines = seq.map(([x, y, v]) => `${x},${y},${v === toMove ? 1 : 2}`);
  if (trailingPass) lines.push('-1,-1,2');
  return lines;
}

export class Engine {
  static workerCount = 0;

  static async create(workerUrl = new URL('./engine-worker.js', import.meta.url)) {
    const e = new Engine();
    e.workerUrl = workerUrl;
    e.nextId = 1;
    e.pending = new Map();
    await e.spawn();
    return e;
  }

  /** Starts a worker and resolves once the WASM engine is loaded. */
  spawn() {
    const w = new Worker(this.workerUrl);
    this.worker = w;
    Engine.workerCount++;
    this.ready = new Promise((resolve, reject) => {
      w.onmessage = (ev) => {
        const d = ev.data;
        if (d.ready) { resolve(); return; }
        if (d.error && d.id === undefined) { reject(new Error(d.error)); return; }
        const p = this.pending.get(d.id);
        if (!p) return;
        this.pending.delete(d.id);
        clearTimeout(p.timer);
        d.error ? p.reject(new Error(d.error)) : p.resolve(d.lines);
      };
      const die = (ev) => {
        const err = new Error(`engine worker failed: ${ev?.message || ev?.type || 'error'}`);
        reject(err);
        this.fail(w, err);
      };
      w.onerror = die;
      w.onmessageerror = die;
    });
    return this.ready;
  }

  /** Rejects everything pending on worker w and drops it; the next request respawns. */
  fail(w, err) {
    if (this.worker !== w) return;
    this.worker = null;
    w.terminate();
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(err); }
    this.pending.clear();
  }

  async send(cmds, timeoutMs) {
    if (!this.worker) await this.spawn();
    await this.ready;
    const w = this.worker;
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.fail(w, new Error('engine timeout')), timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      w.postMessage({ id, cmds });
    });
  }

  /**
   * Expands a forced win into the full expected sequence by asking the engine
   * for each reply in turn (Rapfi prints only the first move of a mate line).
   * @returns {{x:number,y:number,color:1|2}[]} empty unless it ends in our five
   */
  async winningLine(board, toMove, first, stepMs = 400) {
    if (!first || first.status !== 'ok' || !first.move || !(first.mateIn > 0)) return [];
    const b = board.map((r) => [...r]);
    const line = [];
    let side = toMove, move = first.move;
    const maxPlies = Math.min(60, first.mateIn + 6);
    for (let ply = 0; ply < maxPlies; ply++) {
      if (b[move.y][move.x]) return [];
      b[move.y][move.x] = side;
      line.push({ x: move.x, y: move.y, color: side });
      if (hasFive(b)) return side === toMove ? line : [];
      side = 3 - side;
      const r = await this.analyze(b, side, stepMs);
      if (r.status !== 'ok' || !r.move) return [];
      if (side === toMove && !(r.mateIn > 0)) return [];
      move = r.move;
    }
    return [];
  }

  /**
   * @param {number[][]} board
   * @param {1|2} toMove side to move (1 black, 2 white)
   * @param {number} timeMs thinking time
   */
  async analyze(board, toMove, timeMs) {
    const empty = board.flat().filter((v) => !v).length;
    if (empty === 0 || hasFive(board)) {
      return { move: null, evalText: '', winRate: null, mateIn: null, status: 'gameover' };
    }
    const lines = await this.send([
      'START 15', 'INFO rule 4', `INFO timeout_turn ${Math.round(timeMs)}`, 'INFO timeout_match 100000000',
      ['BOARD', ...boardEntries(board, toMove), 'DONE'].join('\n'),
    ], timeMs + 20000);
    const result = parseOutput(lines);
    // Rapfi answers an immediate five without search output; report it as a win.
    if (result.move && board[result.move.y][result.move.x] === 0) {
      const after = board.map((r) => [...r]);
      after[result.move.y][result.move.x] = toMove;
      if (hasFive(after)) Object.assign(result, { mateIn: 1, winRate: 1 });
    }
    return result;
  }
}
