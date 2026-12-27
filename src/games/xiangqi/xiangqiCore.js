import { audio } from '../../core/audio.js';
import { roomService } from '../../core/roomService.js';

export const PIECE_LABEL = {
  r: { K: '帥', A: '仕', E: '相', R: '俥', H: '傌', C: '炮', P: '兵' },
  b: { K: '將', A: '士', E: '象', R: '車', H: '馬', C: '包', P: '卒' }
};

export const BANQI_RANK = { K: 7, A: 6, E: 5, R: 4, H: 3, C: 2, P: 1 };
export const PIECE_VALUE = { K: 10000, R: 900, C: 450, H: 400, E: 200, A: 200, P: 100 };

export const QUICK_CHATS = [
  '🤔 讓我算一下',
  '🔥 將軍！',
  '😱 慘了被炮打',
  '🀄 自摸啦！',
  '👏 好棋！'
];

export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function pieceChar(p) {
  if (!p) return '';
  return PIECE_LABEL[p.side]?.[p.type] || '?';
}

export function shuffleArr(arr) {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function createFullDeck32(shuffled = false) {
  const spec = [
    ['K', 1], ['A', 2], ['E', 2], ['R', 2], ['H', 2], ['C', 2], ['P', 5]
  ];
  const deck = [];
  let seq = 0;
  for (const side of ['r', 'b']) {
    for (const [type, cnt] of spec) {
      for (let i = 0; i < cnt; i += 1) {
        deck.push({ id: `${side}${type}${seq}`, side, type });
        seq += 1;
      }
    }
  }
  return shuffled ? shuffleArr(deck) : deck;
}

export function rcToIdx(r, c) {
  return r * 9 + c;
}

export function idxToRc(idx) {
  return [Math.floor(idx / 9), idx % 9];
}

export function oppSide(side) {
  return side === 'r' ? 'b' : 'r';
}

export function createEmptyClassicBoard() {
  return new Array(90).fill(null);
}

export function createInitialClassicBoard() {
  const b = createEmptyClassicBoard();
  const back = ['R', 'H', 'E', 'A', 'K', 'A', 'E', 'H', 'R'];
  for (let c = 0; c < 9; c += 1) {
    b[rcToIdx(0, c)] = { side: 'b', type: back[c] };
    b[rcToIdx(9, c)] = { side: 'r', type: back[c] };
  }
  b[rcToIdx(2, 1)] = { side: 'b', type: 'C' };
  b[rcToIdx(2, 7)] = { side: 'b', type: 'C' };
  b[rcToIdx(7, 1)] = { side: 'r', type: 'C' };
  b[rcToIdx(7, 7)] = { side: 'r', type: 'C' };
  for (const c of [0, 2, 4, 6, 8]) {
    b[rcToIdx(3, c)] = { side: 'b', type: 'P' };
    b[rcToIdx(6, c)] = { side: 'r', type: 'P' };
  }
  return b;
}

export function inBoard(r, c) {
  return r >= 0 && r <= 9 && c >= 0 && c <= 8;
}

export function inPalace(r, c, side) {
  if (c < 3 || c > 5) return false;
  return side === 'r' ? (r >= 7 && r <= 9) : (r >= 0 && r <= 2);
}

export function findKing(board, side) {
  for (let i = 0; i < 90; i += 1) {
    const p = board[i];
    if (p && p.side === side && p.type === 'K') return i;
  }
  return -1;
}

export function isFacingKings(board) {
  const rk = findKing(board, 'r');
  const bk = findKing(board, 'b');
  if (rk < 0 || bk < 0) return false;
  const [rr, rc] = idxToRc(rk);
  const [br, bc] = idxToRc(bk);
  if (rc !== bc) return false;
  for (let r = br + 1; r < rr; r += 1) {
    if (board[rcToIdx(r, rc)]) return false;
  }
  return true;
}

export function getPseudoMoves(board, idx, { moveTypeOverride = null, jieqiUnrestricted = false } = {}) {
  const p = board[idx];
  if (!p) return [];
  const type = moveTypeOverride || p.type;
  const side = p.side;
  const [r, c] = idxToRc(idx);
  const out = [];

  const pushIfOk = (nr, nc) => {
    if (!inBoard(nr, nc)) return;
    const ti = rcToIdx(nr, nc);
    const target = board[ti];
    if (!target || target.side !== side) out.push(ti);
  };

  if (type === 'K') {
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nr = r + dr;
      const nc = c + dc;
      if (inPalace(nr, nc, side)) pushIfOk(nr, nc);
    }
    return out;
  }

  if (type === 'A') {
    for (const [dr, dc] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const nr = r + dr;
      const nc = c + dc;
      if (jieqiUnrestricted ? inBoard(nr, nc) : inPalace(nr, nc, side)) pushIfOk(nr, nc);
    }
    return out;
  }

  if (type === 'E') {
    for (const [dr, dc] of [[2, 2], [2, -2], [-2, 2], [-2, -2]]) {
      const nr = r + dr;
      const nc = c + dc;
      if (!inBoard(nr, nc)) continue;
      if (!jieqiUnrestricted) {
        if (side === 'r' && nr < 5) continue;
        if (side === 'b' && nr > 4) continue;
      }
      const er = r + dr / 2;
      const ec = c + dc / 2;
      if (board[rcToIdx(er, ec)]) continue; // 塞象眼
      pushIfOk(nr, nc);
    }
    return out;
  }

  if (type === 'H') {
    const steps = [
      [-2, -1, -1, 0], [-2, 1, -1, 0],
      [2, -1, 1, 0], [2, 1, 1, 0],
      [-1, -2, 0, -1], [1, -2, 0, -1],
      [-1, 2, 0, 1], [1, 2, 0, 1]
    ];
    for (const [dr, dc, lr, lc] of steps) {
      const nr = r + dr;
      const nc = c + dc;
      if (!inBoard(nr, nc)) continue;
      if (board[rcToIdx(r + lr, c + lc)]) continue; // 蹩馬腿
      pushIfOk(nr, nc);
    }
    return out;
  }

  if (type === 'R') {
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      let nr = r + dr;
      let nc = c + dc;
      while (inBoard(nr, nc)) {
        const ti = rcToIdx(nr, nc);
        const t = board[ti];
        if (!t) {
          out.push(ti);
        } else {
          if (t.side !== side) out.push(ti);
          break;
        }
        nr += dr;
        nc += dc;
      }
    }
    return out;
  }

  if (type === 'C') {
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      let nr = r + dr;
      let nc = c + dc;
      let jumped = false;
      while (inBoard(nr, nc)) {
        const ti = rcToIdx(nr, nc);
        const t = board[ti];
        if (!jumped) {
          if (!t) out.push(ti);
          else jumped = true;
        } else if (t) {
          if (t.side !== side) out.push(ti);
          break;
        }
        nr += dr;
        nc += dc;
      }
    }
    return out;
  }

  if (type === 'P') {
    const fwd = side === 'r' ? -1 : 1;
    pushIfOk(r + fwd, c);
    const crossed = side === 'r' ? r <= 4 : r >= 5;
    if (crossed) {
      pushIfOk(r, c - 1);
      pushIfOk(r, c + 1);
    }
    return out;
  }

  return out;
}

export function isInCheck(board, side) {
  const kIdx = findKing(board, side);
  if (kIdx < 0) return true;
  if (isFacingKings(board)) return true;
  const enemy = oppSide(side);
  for (let i = 0; i < 90; i += 1) {
    const p = board[i];
    if (!p || p.side !== enemy) continue;
    const moves = getPseudoMoves(board, i);
    if (moves.includes(kIdx)) return true;
  }
  return false;
}

export function applyBoardMove(board, from, to) {
  const next = board.slice();
  next[to] = next[from];
  next[from] = null;
  return next;
}

export function getLegalMoves(board, idx) {
  const p = board[idx];
  if (!p) return [];
  return getPseudoMoves(board, idx).filter((to) => {
    const nb = applyBoardMove(board, idx, to);
    return !isInCheck(nb, p.side);
  });
}

export function getAllLegalMoves(board, side) {
  const all = [];
  for (let i = 0; i < 90; i += 1) {
    const p = board[i];
    if (!p || p.side !== side) continue;
    const ms = getLegalMoves(board, i);
    for (const to of ms) all.push({ from: i, to, cap: board[to] });
  }
  return all;
}

export function isCheckmate(board, side) {
  return getAllLegalMoves(board, side).length === 0;
}

// ── AI 評估與 Minimax Alpha-Beta ──
function evaluateBoard(board, side) {
  let score = 0;
  for (let i = 0; i < 90; i += 1) {
    const p = board[i];
    if (!p) continue;
    const [r, c] = idxToRc(i);
    let val = PIECE_VALUE[p.type] || 100;
    const centerBonus = (4 - Math.abs(c - 4)) * 4;
    if (p.type === 'P') {
      const crossed = p.side === 'r' ? r <= 4 : r >= 5;
      const adv = p.side === 'r' ? (9 - r) : r;
      val += adv * 8 + (crossed ? 55 + centerBonus * 2 : 0);
    } else if (p.type === 'H' || p.type === 'C') {
      val += centerBonus * 2;
    } else if (p.type === 'R') {
      const adv = p.side === 'r' ? (9 - r) : r;
      val += centerBonus + adv * 3;
    }
    score += p.side === side ? val : -val;
  }
  return score;
}

export function findBestClassicMove(board, side, difficulty = 'saint') {
  const moves = getAllLegalMoves(board, side);
  if (moves.length === 0) return null;
  if (difficulty === 'novice') {
    const captures = moves.filter((m) => m.cap);
    if (captures.length && Math.random() < 0.55) {
      return captures.sort((a, b) => (PIECE_VALUE[b.cap.type] || 0) - (PIECE_VALUE[a.cap.type] || 0))[0];
    }
    return moves[Math.floor(Math.random() * moves.length)];
  }

  const maxDepth = difficulty === 'master' ? 3 : 2;
  let nodes = 0;
  const maxNodes = difficulty === 'master' ? 2400 : 1200;

  const orderMoves = (list) => list.sort((a, b) => (b.cap ? PIECE_VALUE[b.cap.type] : 0) - (a.cap ? PIECE_VALUE[a.cap.type] : 0));

  const alphaBeta = (b, depth, alpha, beta, curSide) => {
    nodes += 1;
    if (depth === 0 || nodes >= maxNodes) {
      return evaluateBoard(b, side);
    }
    const list = getAllLegalMoves(b, curSide);
    if (list.length === 0) {
      return curSide === side ? -90000 - depth : 90000 + depth;
    }
    orderMoves(list);
    if (curSide === side) {
      let best = -Infinity;
      for (const m of list) {
        const val = alphaBeta(applyBoardMove(b, m.from, m.to), depth - 1, alpha, beta, oppSide(curSide));
        if (val > best) best = val;
        if (val > alpha) alpha = val;
        if (beta <= alpha) break;
      }
      return best;
    }
    let best = Infinity;
    for (const m of list) {
      const val = alphaBeta(applyBoardMove(b, m.from, m.to), depth - 1, alpha, beta, oppSide(curSide));
      if (val < best) best = val;
      if (val < beta) beta = val;
      if (beta <= alpha) break;
    }
    return best;
  };

  orderMoves(moves);
  let bestMove = moves[0];
  let bestVal = -Infinity;
  for (const m of moves) {
    const val = alphaBeta(applyBoardMove(board, m.from, m.to), maxDepth - 1, -Infinity, Infinity, oppSide(side));
    const jitter = Math.random() * (difficulty === 'master' ? 3 : 12);
    if (val + jitter > bestVal) {
      bestVal = val + jitter;
      bestMove = m;
    }
  }
  return bestMove;
}

// ── 共用 3D 木質立體棋子 Canvas 繪製 ──
export function drawWoodPiece(ctx, x, y, r, piece, { faceDown = false, selected = false, isLast = false, hint = false } = {}) {
  ctx.save();

  // 柔和落子陰影
  ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
  ctx.beginPath();
  ctx.ellipse(x + r * 0.08, y + r * 0.14, r * 0.96, r * 0.9, 0, 0, Math.PI * 2);
  ctx.fill();

  // 外圈選中 / 提示光暈
  if (selected || hint || isLast) {
    ctx.strokeStyle = selected ? '#fde047' : hint ? '#34d399' : '#38bdf8';
    ctx.lineWidth = Math.max(2.2, r * 0.16);
    ctx.beginPath();
    ctx.arc(x, y, r * 1.07, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 木頭側邊厚度
  const rimGrad = ctx.createLinearGradient(x - r, y - r, x + r, y + r);
  if (faceDown) {
    rimGrad.addColorStop(0, '#5a3820');
    rimGrad.addColorStop(0.5, '#3b210f');
    rimGrad.addColorStop(1, '#1e0e05');
  } else {
    rimGrad.addColorStop(0, '#d8b27b');
    rimGrad.addColorStop(0.5, '#a67641');
    rimGrad.addColorStop(1, '#68401b');
  }
  ctx.fillStyle = rimGrad;
  ctx.beginPath();
  ctx.arc(x, y + r * 0.07, r * 0.98, 0, Math.PI * 2);
  ctx.fill();

  // 棋面徑向木紋漸層
  const faceGrad = ctx.createRadialGradient(x - r * 0.28, y - r * 0.32, r * 0.08, x, y, r);
  if (faceDown) {
    faceGrad.addColorStop(0, '#925d32');
    faceGrad.addColorStop(0.6, '#5c3317');
    faceGrad.addColorStop(1, '#341a08');
  } else {
    faceGrad.addColorStop(0, '#fff7e0');
    faceGrad.addColorStop(0.58, '#efd39d');
    faceGrad.addColorStop(1, '#c89b5d');
  }
  ctx.fillStyle = faceGrad;
  ctx.beginPath();
  ctx.arc(x, y, r * 0.93, 0, Math.PI * 2);
  ctx.fill();

  if (faceDown) {
    // 暗棋背面金邊雕紋
    ctx.strokeStyle = 'rgba(245, 197, 66, 0.55)';
    ctx.lineWidth = Math.max(1.2, r * 0.07);
    ctx.beginPath();
    ctx.arc(x, y, r * 0.7, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(245, 197, 66, 0.65)';
    ctx.font = `bold ${Math.round(r * 0.78)}px "KaiTi", "STKaiti", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('帥', x, y + r * 0.03);
    ctx.restore();
    return;
  }

  const isRed = piece.side === 'r';
  const ink = isRed ? '#b91c1c' : '#111827';
  const innerStroke = isRed ? 'rgba(185, 28, 28, 0.85)' : 'rgba(17, 24, 39, 0.82)';

  // 雙層陰刻圓圈
  ctx.strokeStyle = innerStroke;
  const fs = typeof document !== 'undefined' ? document.documentElement?.dataset?.fontScale : 'normal';
  const isBig = fs === 'large' || fs === 'xlarge';
  const ringOuter = isBig ? r * 0.84 : r * 0.77;
  const ringInner = isBig ? r * 0.77 : r * 0.68;
  const fontScale = fs === 'xlarge' ? 1.24 : fs === 'large' ? 1.16 : 1.08;
  const drawInk = isBig ? (piece.side === 'r' ? '#b91c1c' : '#090d16') : ink;

  ctx.lineWidth = Math.max(1.2, r * 0.075);
  ctx.beginPath();
  ctx.arc(x, y, ringOuter, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = Math.max(0.7, r * 0.035);
  ctx.beginPath();
  ctx.arc(x, y, ringInner, 0, Math.PI * 2);
  ctx.stroke();

  // 立體陰刻文字
  ctx.font = `900 ${Math.round(r * fontScale)}px "KaiTi", "DFKai-SB", "BiauKai", "Noto Serif TC", serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(255, 250, 235, 0.72)';
  ctx.fillText(pieceChar(piece), x + 0.8, y + r * 0.06 + 0.8);
  ctx.fillStyle = drawInk;
  ctx.fillText(pieceChar(piece), x, y + r * 0.05);

  // 高光反光點
  ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.beginPath();
  ctx.ellipse(x - r * 0.26, y - r * 0.34, r * 0.28, r * 0.14, -0.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

export function drawClassic9x10Board(ctx, w, h, board, {
  selected = -1,
  legalMoves = [],
  lastMove = null,
  hintMove = null,
  flipped = false,
  isJieqi = false
} = {}) {
  const padX = Math.max(18, w * 0.062);
  const padY = Math.max(18, h * 0.055);
  const cellW = (w - padX * 2) / 8;
  const cellH = (h - padY * 2) / 9;
  const cell = Math.min(cellW, cellH);
  const boardW = cell * 8;
  const boardH = cell * 9;
  const ox = (w - boardW) / 2;
  const oy = (h - boardH) / 2;

  const toScreen = (r, c) => {
    const dr = flipped ? (9 - r) : r;
    const dc = flipped ? (8 - c) : c;
    return [ox + dc * cell, oy + dr * cell];
  };

  // 胡桃木底板
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#c89b63');
  bg.addColorStop(0.5, '#b68348');
  bg.addColorStop(1, '#92602b');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // 淡木紋條
  ctx.fillStyle = 'rgba(72, 38, 12, 0.06)';
  for (let i = 0; i < h; i += 10) {
    ctx.fillRect(0, i, w, 3);
  }

  // 外框雙線
  ctx.strokeStyle = '#3f2209';
  ctx.lineWidth = 3;
  ctx.strokeRect(ox - 5, oy - 5, boardW + 10, boardH + 10);
  ctx.lineWidth = 1.4;
  ctx.strokeRect(ox, oy, boardW, boardH);

  // 橫線
  for (let r = 0; r < 10; r += 1) {
    ctx.beginPath();
    ctx.moveTo(ox, oy + r * cell);
    ctx.lineTo(ox + boardW, oy + r * cell);
    ctx.stroke();
  }
  // 直線（楚河漢界中斷）
  for (let c = 0; c < 9; c += 1) {
    if (c === 0 || c === 8) {
      ctx.beginPath();
      ctx.moveTo(ox + c * cell, oy);
      ctx.lineTo(ox + c * cell, oy + boardH);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(ox + c * cell, oy);
      ctx.lineTo(ox + c * cell, oy + cell * 4);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(ox + c * cell, oy + cell * 5);
      ctx.lineTo(ox + c * cell, oy + boardH);
      ctx.stroke();
    }
  }

  // 九宮斜線
  const drawPalace = (r0) => {
    ctx.beginPath();
    ctx.moveTo(ox + cell * 3, oy + cell * r0);
    ctx.lineTo(ox + cell * 5, oy + cell * (r0 + 2));
    ctx.moveTo(ox + cell * 5, oy + cell * r0);
    ctx.lineTo(ox + cell * 3, oy + cell * (r0 + 2));
    ctx.stroke();
  };
  drawPalace(0);
  drawPalace(7);

  // 楚河漢界
  ctx.save();
  ctx.fillStyle = '#3b1d07';
  ctx.font = `900 ${Math.max(14, Math.round(cell * 0.44))}px "KaiTi", "STKaiti", serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('楚 河', ox + cell * 2, oy + cell * 4.5);
  ctx.fillText('漢 界', ox + cell * 6, oy + cell * 4.5);
  ctx.restore();

  // 上一步提示
  if (lastMove) {
    for (const idx of [lastMove.from, lastMove.to]) {
      if (idx == null || idx < 0) continue;
      const [r, c] = idxToRc(idx);
      const [sx, sy] = toScreen(r, c);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(sx - cell * 0.46, sy - cell * 0.46, cell * 0.92, cell * 0.92);
    }
  }

  // 免費提示高亮
  if (hintMove) {
    for (const idx of [hintMove.from, hintMove.to]) {
      const [r, c] = idxToRc(idx);
      const [sx, sy] = toScreen(r, c);
      ctx.fillStyle = 'rgba(16, 185, 129, 0.35)';
      ctx.beginPath();
      ctx.arc(sx, sy, cell * 0.48, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 繪製棋子
  const pieceR = cell * 0.45;
  for (let i = 0; i < 90; i += 1) {
    const p = board[i];
    if (!p) continue;
    const [r, c] = idxToRc(i);
    const [sx, sy] = toScreen(r, c);
    drawWoodPiece(ctx, sx, sy, pieceR, p, {
      faceDown: isJieqi && !p.revealed,
      selected: i === selected,
      isLast: lastMove && lastMove.to === i,
      hint: hintMove && hintMove.from === i
    });
  }

  // 繪製合法落點（綠點）與可吃紅圈
  for (const ti of legalMoves) {
    const [r, c] = idxToRc(ti);
    const [sx, sy] = toScreen(r, c);
    if (board[ti]) {
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.92)';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.arc(sx, sy, cell * 0.48, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.fillStyle = 'rgba(16, 185, 129, 0.85)';
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(5, cell * 0.16), 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ecfdf5';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
  }

  return { ox, oy, cell, flipped };
}

export function hitTestClassic9x10(layout, sx, sy) {
  if (!layout) return -1;
  const { ox, oy, cell, flipped } = layout;
  const dc = Math.round((sx - ox) / cell);
  const dr = Math.round((sy - oy) / cell);
  if (dr < 0 || dr > 9 || dc < 0 || dc > 8) return -1;
  const px = ox + dc * cell;
  const py = oy + dr * cell;
  if (Math.hypot(sx - px, sy - py) > cell * 0.56) return -1;
  const r = flipped ? (9 - dr) : dr;
  const c = flipped ? (8 - dc) : dc;
  return rcToIdx(r, c);
}

export function drawBanqi4x8Board(ctx, w, h, cells, {
  selected = -1,
  legalMoves = [],
  lastIdx = -1
} = {}) {
  const pad = Math.max(10, Math.min(w, h) * 0.045);
  const cellW = (w - pad * 2) / 4;
  const cellH = (h - pad * 2) / 8;
  const cell = Math.min(cellW, cellH);
  const boardW = cell * 4;
  const boardH = cell * 8;
  const ox = (w - boardW) / 2;
  const oy = (h - boardH) / 2;

  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#c29055');
  bg.addColorStop(1, '#845224');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = '#3b1d07';
  ctx.lineWidth = 2.6;
  ctx.strokeRect(ox - 3, oy - 3, boardW + 6, boardH + 6);
  ctx.lineWidth = 1.4;
  for (let r = 0; r <= 8; r += 1) {
    ctx.beginPath();
    ctx.moveTo(ox, oy + r * cell);
    ctx.lineTo(ox + boardW, oy + r * cell);
    ctx.stroke();
  }
  for (let c = 0; c <= 4; c += 1) {
    ctx.beginPath();
    ctx.moveTo(ox + c * cell, oy);
    ctx.lineTo(ox + c * cell, oy + boardH);
    ctx.stroke();
  }

  const pieceR = cell * 0.42;
  for (let i = 0; i < 32; i += 1) {
    const p = cells[i];
    if (!p) continue;
    const r = Math.floor(i / 4);
    const c = i % 4;
    const cx = ox + c * cell + cell / 2;
    const cy = oy + r * cell + cell / 2;
    drawWoodPiece(ctx, cx, cy, pieceR, p, {
      faceDown: !p.faceUp,
      selected: i === selected,
      isLast: i === lastIdx
    });
  }

  for (const ti of legalMoves) {
    const r = Math.floor(ti / 4);
    const c = ti % 4;
    const cx = ox + c * cell + cell / 2;
    const cy = oy + r * cell + cell / 2;
    if (cells[ti]) {
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.92)';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.arc(cx, cy, cell * 0.45, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.fillStyle = 'rgba(16, 185, 129, 0.85)';
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(5, cell * 0.14), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  return { ox, oy, cell };
}

export function hitTestBanqi4x8(layout, sx, sy) {
  if (!layout) return -1;
  const { ox, oy, cell } = layout;
  const c = Math.floor((sx - ox) / cell);
  const r = Math.floor((sy - oy) / cell);
  if (r < 0 || r > 7 || c < 0 || c > 3) return -1;
  return r * 4 + c;
}

export function pieceHtml(p, extraCls = '') {
  if (!p) return '';
  if (p.hidden) return `<span class="xq-piece-chip back ${extraCls}">帥</span>`;
  return `<span class="xq-piece-chip ${p.side === 'r' ? 'red' : 'blk'} ${extraCls}">${pieceChar(p)}</span>`;
}

export function buildQuickChatHtml() {
  return `
    <div class="xq-chat-bar">
      ${QUICK_CHATS.map((msg) => `<button type="button" class="xq-chat-btn" data-xq-chat="${esc(msg)}">${esc(msg)}</button>`).join('')}
    </div>
  `;
}

export function bindQuickChat(root, roomCode) {
  if (!root || !roomCode) return;
  root.querySelectorAll('[data-xq-chat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.btn();
      roomService.sendQuickChat?.(roomCode, btn.dataset.xqChat);
    });
  });
}

export function showChatBubble(hostEl, chatObj, timerRef) {
  if (!hostEl || !chatObj?.text) return;
  let el = hostEl.querySelector('.xq-chat-bubble');
  if (!el) {
    el = document.createElement('div');
    el.className = 'xq-chat-bubble';
    hostEl.appendChild(el);
  }
  el.textContent = `${chatObj.avatar || '😎'} ${chatObj.sender || '棋友'}：${chatObj.text}`;
  el.classList.add('show');
  if (timerRef.id) window.clearTimeout(timerRef.id);
  timerRef.id = window.setTimeout(() => {
    el?.classList.remove('show');
  }, 3800);
}
