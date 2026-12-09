// Page flow: screenshot → recognize → Rapfi → show the move on the screenshot.
import { recognize, countStones, toLabel, N } from './recognize.js';
import { Engine } from './engine.js';

const $ = (id) => document.getElementById(id);
const state = {
  img: null,        // HTMLCanvasElement holding the screenshot
  grid: null,
  board: null,
  turnOverride: null,
  result: null,
  line: [],         // full forced-win sequence when the engine found one
  gen: 0,           // bumped on every change that invalidates a running search
};
const omok = (window.__omok = { analyses: 0, dropped: 0, last: null, ring: null, workers: 0, line: [], lineDrawn: 0 });
const changed = () => { state.gen++; };

// ---------- settings ----------
const timeInput = $('time');
timeInput.value = localStorage.getItem('omok.time.v2') || '10';
const showTime = () => { $('time-value').textContent = `${timeInput.value}초`; };
showTime();
timeInput.addEventListener('input', showTime);
timeInput.addEventListener('change', () => {
  localStorage.setItem('omok.time.v2', timeInput.value);
  changed();
  requestAnalysis();
});

// ---------- engine ----------
const enginePromise = Engine.create().then(
  (e) => { $('engine-status').textContent = '엔진 준비됨'; omok.workers = Engine.workerCount; return e; },
  (err) => { $('engine-status').textContent = '엔진 오류'; throw err; },
);

let running = false, queued = false;
async function requestAnalysis() {
  if (!state.board) return;
  if (running) { queued = true; return; }
  running = true;
  try {
    do { queued = false; await analyzeOnce(); } while (queued);
  } finally { running = false; }
}

async function analyzeOnce() {
  if (!state.board) return;
  const gen = state.gen;
  const board = state.board.map((r) => [...r]);
  const toMove = currentToMove();
  setState('thinking');
  $('move').textContent = '…';
  $('verdict').textContent = '계산 중';
  $('verdict').className = '';
  let result, line = [];
  try {
    const engine = await enginePromise;
    result = await engine.analyze(board, toMove, Number(timeInput.value) * 1000);
    if (result.mateIn > 0 && gen === state.gen) {
      $('verdict').textContent = '필승 수순 정리 중…';
      line = await engine.winningLine(board, toMove, result);
    }
  } catch (e) {
    result = { status: 'error', move: null, error: String(e) };
  }
  if (gen !== state.gen || !state.board) { omok.dropped++; return; } // board changed meanwhile
  state.result = result;
  state.line = line;
  omok.line = line;
  omok.last = { board, toMove, grid: state.grid, ...result };
  omok.workers = Engine.workerCount;
  omok.analyses++;
  render();
  setState('done');
}

function currentToMove() {
  return state.turnOverride ?? countStones(state.board).toMove;
}

// ---------- input ----------
function readHash() {
  const h = location.hash.slice(1);
  if (h === 'paste') {
    $('message').textContent = '단축어가 화면을 복사해 두었어요. 📋 붙여넣기를 눌러 주세요.';
    return;
  }
  if (!h.startsWith('img=')) return;
  let data = h.slice(4);
  try { data = decodeURIComponent(data); } catch { /* keep raw */ }
  data = data.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  const type = data.startsWith('iVBOR') ? 'image/png' : 'image/jpeg';
  loadImage(`data:${type};base64,${data}`);
}

function loadImage(src) {
  setState('loading');
  const im = new Image();
  im.onload = () => {
    URL.revokeObjectURL?.(src);
    // Recognition is faster and as accurate on a ~900px wide copy.
    const scale = Math.min(1, 900 / im.naturalWidth);
    const c = document.createElement('canvas');
    c.width = Math.round(im.naturalWidth * scale);
    c.height = Math.round(im.naturalHeight * scale);
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    handleScreenshot(c);
  };
  im.onerror = () => showError();
  im.src = src;
}

function handleScreenshot(canvas) {
  const px = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  const r = recognize(px);
  if (!r.ok) { showError(); return; }
  state.img = canvas;
  state.grid = r.grid;
  state.board = r.board;
  state.turnOverride = null;
  state.result = null;
  state.line = [];
  changed();
  $('message').textContent = '';
  render();
  requestAnalysis();
}

function showError() {
  changed();
  state.board = null;
  state.result = null;
  $('move').textContent = '–';
  $('verdict').textContent = '';
  $('message').textContent = '판을 찾지 못했어요. 오목의달인 대국 화면 전체를 캡처했는지 확인하고, 붙여넣기나 사진 선택으로 다시 시도해 주세요.';
  $('warning').hidden = true;
  const c = $('shot'); c.width = 10; c.height = 10;
  $('mini').innerHTML = '';
  setState('error');
}

window.addEventListener('hashchange', readHash);

$('pick').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', (e) => {
  const f = e.target.files?.[0];
  if (f) loadImage(URL.createObjectURL(f));
  e.target.value = '';
});

$('paste').addEventListener('click', async () => {
  try {
    const items = await navigator.clipboard.read();
    for (const it of items) {
      const type = it.types.find((t) => t.startsWith('image/'));
      if (type) { loadImage(URL.createObjectURL(await it.getType(type))); return; }
    }
    $('message').textContent = '클립보드에 이미지가 없어요.';
  } catch {
    $('message').textContent = '클립보드를 읽지 못했어요. 사진 선택을 이용해 주세요.';
  }
});
document.addEventListener('paste', (e) => {
  const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/'));
  if (f) loadImage(URL.createObjectURL(f));
});

$('turn-black').addEventListener('click', () => { state.turnOverride = 1; changed(); render(); requestAnalysis(); });
$('turn-white').addEventListener('click', () => { state.turnOverride = 2; changed(); render(); requestAnalysis(); });

$('mini').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-x]');
  if (!b || !state.board) return;
  const x = +b.dataset.x, y = +b.dataset.y;
  state.board[y][x] = (state.board[y][x] + 1) % 3;
  state.result = null;
  changed();
  render();
  requestAnalysis();
});

// ---------- rendering ----------
function setState(s) { document.body.dataset.state = s; }

function render() {
  if (!state.board) return;
  const counts = countStones(state.board);
  const toMove = currentToMove();
  $('turn-black').setAttribute('aria-pressed', String(toMove === 1));
  $('turn-white').setAttribute('aria-pressed', String(toMove === 2));

  const w = $('warning');
  if (!counts.countOk) {
    w.hidden = false;
    w.textContent = `돌 개수가 이상해요 (흑 ${counts.black}, 백 ${counts.white}). 인식이 틀렸으면 아래 판에서 고치고, 차례를 직접 골라 주세요.`;
  } else w.hidden = true;

  const r = state.result;
  const move = r?.move;
  if (r) {
    const v = $('verdict');
    v.className = '';
    if (r.status === 'gameover') { $('move').textContent = '–'; v.textContent = '이미 끝난 판이에요'; }
    else if (r.status !== 'ok') { $('move').textContent = '–'; v.textContent = '계산 실패 — 다시 시도해 주세요'; }
    else {
      $('move').textContent = toLabel(move.x, move.y);
      const side = toMove === 1 ? '흑' : '백';
      if (r.mateIn > 0) {
        const mine = state.line.length ? (state.line.length + 1) / 2 : Math.ceil(r.mateIn / 2);
        v.textContent = `${side} 필승! ${mine}수 안에 승리`;
        v.className = 'win';
      }
      else if (r.mateIn < 0) { v.textContent = `${side} 불리 (상대 필승 수순)`; v.className = 'lose'; }
      else v.textContent = `${side} 승률 ${Math.round(r.winRate * 100)}%`;
    }
  }
  renderSequence(r);
  drawShot(move);
  drawMini(move);
}

function renderSequence(r) {
  const el = $('sequence');
  const line = r && r.status === 'ok' && r.mateIn > 0 ? state.line : [];
  if (!line.length) { el.hidden = true; return; }
  const parts = line.map((m, i) => (i % 2 === 0 ? `<b>${toLabel(m.x, m.y)}</b>` : `(${toLabel(m.x, m.y)})`));
  el.innerHTML = `필승 수순: ${parts.join(' → ')}`
    + '<small>굵은 글자가 내 수, 괄호는 상대의 예상 응수예요. 상대가 예상대로 두면 다시 캡처하지 말고 다음 번호를 두세요. 다르게 두면 다시 캡처하세요.</small>';
  el.hidden = false;
}

function drawShot(move) {
  const src = state.img, g = state.grid;
  if (!src || !g) return;
  const pad = 0.7 * g.dx;
  const sx = Math.max(0, Math.floor(g.x0 - pad)), sy = Math.max(0, Math.floor(g.y0 - pad));
  const ex = Math.min(src.width, Math.ceil(g.x0 + (N - 1) * g.dx + pad));
  const ey = Math.min(src.height, Math.ceil(g.y0 + (N - 1) * g.dy + pad));
  const c = $('shot');
  c.width = ex - sx; c.height = ey - sy;
  const ctx = c.getContext('2d');
  ctx.drawImage(src, sx, sy, c.width, c.height, 0, 0, c.width, c.height);
  omok.ring = null;
  omok.lineDrawn = 0;
  if (!move) return;
  const line = state.result?.mateIn > 0 ? state.line : [];
  line.forEach((m, i) => {
    if (i === 0) return; // move 1 gets the big ring below
    const cx = g.x0 + m.x * g.dx - sx, cy = g.y0 + m.y * g.dy - sy, rr = 0.36 * g.dx;
    const mine = i % 2 === 0;
    ctx.globalAlpha = mine ? 0.92 : 0.8;
    ctx.fillStyle = mine ? '#ff2d1a' : '#ffffff';
    ctx.strokeStyle = mine ? '#ffffff' : '#1f6feb';
    ctx.lineWidth = Math.max(2, g.dx * 0.06);
    ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = mine ? '#ffffff' : '#1f6feb';
    ctx.font = `bold ${Math.round(g.dx * 0.42)}px -apple-system, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1), cx, cy + 1);
    omok.lineDrawn++;
  });
  const x = g.x0 + move.x * g.dx, y = g.y0 + move.y * g.dy;
  const rad = 0.45 * g.dx;
  ctx.lineWidth = Math.max(3, g.dx * 0.09);
  ctx.strokeStyle = '#fff';
  ctx.beginPath(); ctx.arc(x - sx, y - sy, rad + ctx.lineWidth * 0.6, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = '#ff2d1a';
  ctx.beginPath(); ctx.arc(x - sx, y - sy, rad, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = '#ff2d1a';
  ctx.beginPath(); ctx.arc(x - sx, y - sy, g.dx * 0.1, 0, Math.PI * 2); ctx.fill();
  if (line.length) {
    ctx.font = `bold ${Math.round(g.dx * 0.42)}px -apple-system, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 3; ctx.strokeStyle = '#ffffff'; ctx.strokeText('1', x - sx, y - sy - rad - g.dx * 0.18);
    ctx.fillStyle = '#ff2d1a'; ctx.fillText('1', x - sx, y - sy - rad - g.dx * 0.18);
    omok.lineDrawn++;
  }
  omok.ring = { x, y };
}

function drawMini(move) {
  let html = '';
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const v = state.board[y][x];
    const cls = [v === 1 ? 'b' : v === 2 ? 'w' : '', move && move.x === x && move.y === y ? 'best' : '']
      .filter(Boolean).join(' ');
    html += `<button type="button" data-x="${x}" data-y="${y}" class="${cls}" aria-label="${toLabel(x, y)}"><i></i></button>`;
  }
  $('mini').innerHTML = html;
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

readHash();
