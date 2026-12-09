// Screenshot → 15×15 board. Pure JS, runs in browsers and Node.
// board[y][x]: 0 empty, 1 black, 2 white. y = 0 is the top row (15 on screen).

export const N = 15;
const LETTERS = 'ABCDEFGHIJKLMNO';

/** Board coords → label shown on the 오목의달인 board, e.g. (7,7) → "H8". */
export function toLabel(x, y) {
  return LETTERS[x] + (N - y);
}

/** Counts stones and infers whose turn it is (black moves first). */
export function countStones(board) {
  let black = 0, white = 0;
  for (const row of board) for (const v of row) {
    if (v === 1) black++;
    else if (v === 2) white++;
  }
  const diff = black - white;
  return { black, white, toMove: diff >= 1 ? 2 : 1, countOk: diff === 0 || diff === 1 };
}

/**
 * @param {{width:number,height:number,data:Uint8ClampedArray|Uint8Array}} img RGBA pixels
 * @returns {{ok:boolean, board:number[][], grid:{x0:number,y0:number,dx:number,dy:number}|null, warnings:string[]}}
 */
export function recognize(img) {
  const { width: W, height: H, data } = img;
  const empty = () => Array.from({ length: N }, () => Array(N).fill(0));
  const fail = (why) => ({ ok: false, board: empty(), grid: null, warnings: [why] });
  if (!W || !H || W < 100 || H < 100) return fail('small');

  const lum = new Float32Array(W * H);
  const chroma = new Uint8Array(W * H);
  for (let i = 0, p = 0; i < W * H; i++, p += 4) {
    const r = data[p], g = data[p + 1], b = data[p + 2];
    lum[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    chroma[i] = Math.max(r, g, b) - Math.min(r, g, b);
  }

  const { rows, cols } = lineProfiles(lum, W, H);
  const dMin = W / 40, dMax = W / 14.2;
  const gx = fitAxis(cols, dMin, dMax);
  const gy = fitAxis(rows, dMin, dMax);
  if (!gx || !gy) return fail('nogrid');
  if (Math.abs(gx.d / gy.d - 1) > 0.03) return fail('nogrid');
  // Each of the 15 lines should be visible over a good part of its 14·d length.
  const minStrength = 0.3 * 14 * ((gx.d + gy.d) / 2);
  if (gx.strength < minStrength || gy.strength < minStrength) return fail('nogrid');

  const grid = { x0: gx.o, y0: gy.o, dx: gx.d, dy: gy.d };
  const board = empty();
  const d = (gx.d + gy.d) / 2;
  const R = 0.33 * d;
  const step = Math.max(1, Math.round(d / 40));
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const cx = grid.x0 + i * grid.dx, cy = grid.y0 + j * grid.dy;
      board[j][i] = classify(lum, chroma, W, H, cx, cy, R, step);
    }
  }
  const warnings = countStones(board).countOk ? [] : ['count'];
  return { ok: true, board, grid, warnings };
}

// Per-row and per-column totals of pixels that belong to long, thin dark lines.
function lineProfiles(lum, W, H) {
  const r = Math.max(2, Math.round(W / 500));
  const T = 25;
  const minRun = W / 25;
  const maxGap = 2;
  const rows = new Float32Array(H);
  const cols = new Float32Array(W);

  // Horizontal lines: a pixel darker than the pixels r above and below.
  for (let y = r; y < H - r; y++) {
    let run = 0, gap = 0;
    const base = y * W;
    for (let x = 0; x <= W; x++) {
      let on = false;
      if (x < W) {
        const v = lum[base + x];
        on = lum[base + x - r * W] - v > T && lum[base + x + r * W] - v > T;
      }
      if (on) { run += gap + 1; gap = 0; }
      else if (run > 0 && gap < maxGap && x < W) gap++;
      else { if (run >= minRun) rows[y] += run; run = 0; gap = 0; }
    }
  }
  // Vertical lines: a pixel darker than the pixels r left and right.
  const run = new Float32Array(W), gap = new Uint8Array(W);
  for (let y = 0; y <= H; y++) {
    for (let x = r; x < W - r; x++) {
      let on = false;
      if (y < H) {
        const i = y * W + x, v = lum[i];
        on = lum[i - r] - v > T && lum[i + r] - v > T;
      }
      if (on) { run[x] += gap[x] + 1; gap[x] = 0; }
      else if (run[x] > 0 && gap[x] < maxGap && y < H) gap[x]++;
      else { if (run[x] >= minRun) cols[x] += run[x]; run[x] = 0; gap[x] = 0; }
    }
  }
  return { rows, cols };
}

// Finds offset o and spacing d maximizing the profile at o + k·d, k = 0..14.
function fitAxis(profile, dMin, dMax) {
  const len = profile.length;
  const pm = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    pm[i] = Math.max(profile[i], i > 0 ? profile[i - 1] : 0, i < len - 1 ? profile[i + 1] : 0);
  }
  let best = null;
  for (let d = dMin; d <= dMax; d += 0.25) {
    const span = (N - 1) * d;
    for (let o = 0; o + span < len - 1; o++) {
      let s = 0;
      for (let k = 0; k < N; k++) s += pm[Math.round(o + k * d)];
      if (!best || s > best.score) best = { o, d, score: s };
    }
  }
  if (!best || best.score <= 0) return null;

  // Sub-pixel refinement: centroid of each line peak, then least squares.
  const pts = [];
  for (let k = 0; k < N; k++) {
    const c = Math.round(best.o + k * best.d);
    let w = 0, m = 0;
    for (let i = Math.max(0, c - 2); i <= Math.min(len - 1, c + 2); i++) { w += profile[i]; m += profile[i] * i; }
    if (w > 0) pts.push([k, m / w, w]);
  }
  let o = best.o, d = best.d;
  if (pts.length >= 5) {
    let sw = 0, sk = 0, sp = 0, skk = 0, skp = 0;
    for (const [k, p, w] of pts) { sw += w; sk += w * k; sp += w * p; skk += w * k * k; skp += w * k * p; }
    const den = sw * skk - sk * sk;
    if (den > 0) { d = (sw * skp - sk * sp) / den; o = (sp - d * sk) / sw; }
  }
  return { o, d, strength: best.score / N };
}

// Stones are grey (low chroma); the wooden board and UI marks are coloured.
function classify(lum, chroma, W, H, cx, cy, R, step) {
  const vals = [];
  let total = 0;
  const R2 = R * R;
  for (let dy = -R; dy <= R; dy += step) {
    for (let dx = -R; dx <= R; dx += step) {
      if (dx * dx + dy * dy > R2) continue;
      const x = Math.round(cx + dx), y = Math.round(cy + dy);
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      total++;
      const i = y * W + x;
      if (chroma[i] < 40) vals.push(lum[i]);
    }
  }
  if (total === 0 || vals.length / total < 0.55) return 0;
  vals.sort((a, b) => a - b);
  return vals[vals.length >> 1] < 128 ? 1 : 2;
}
