import { wallet } from '../../core/wallet.js';
import { audio } from '../../core/audio.js';
import { fx } from '../../core/fx.js';
import { fmt, showToast } from '../../core/ui.js';
import { recordGameRound } from '../../core/gameHistory.js';
import { openGameHistoryModal } from '../../ui/historyModal.js';
import {
  createEmptyClassicBoard,
  rcToIdx,
  getLegalMoves,
  applyBoardMove,
  isInCheck,
  isCheckmate,
  pieceChar,
  drawClassic9x10Board,
  hitTestClassic9x10
} from './xiangqiCore.js';

const SAVE_KEY = 'gc_xiangqi_puzzles_v1';

// 10 關經典江湖殘局（全數由Node驗證：照提示步數可合法絕殺黑將）
export const PUZZLES = [
  {
    id: 'p1',
    name: '一步馬後炮',
    maxMoves: 1,
    reward: 200,
    desc: '炮藉馬力直擊黑宮，1 步絕殺！',
    pieces: [
      { r: 0, c: 4, s: 'b', t: 'K' },
      { r: 0, c: 3, s: 'b', t: 'R' },
      { r: 0, c: 5, s: 'b', t: 'R' },
      { r: 2, c: 4, s: 'r', t: 'H' },
      { r: 4, c: 1, s: 'r', t: 'C' },
      { r: 1, c: 8, s: 'r', t: 'R' },
      { r: 9, c: 4, s: 'r', t: 'K' }
    ],
    hint: { from: rcToIdx(4, 1), to: rcToIdx(4, 4) }
  },
  {
    id: 'p2',
    name: '重炮絕殺',
    maxMoves: 1,
    reward: 250,
    desc: '雙炮同線疊加，將軍無解！',
    pieces: [
      { r: 0, c: 4, s: 'b', t: 'K' },
      { r: 0, c: 3, s: 'b', t: 'R' },
      { r: 0, c: 5, s: 'b', t: 'R' },
      { r: 2, c: 4, s: 'r', t: 'C' },
      { r: 5, c: 2, s: 'r', t: 'C' },
      { r: 1, c: 8, s: 'r', t: 'R' },
      { r: 9, c: 4, s: 'r', t: 'K' }
    ],
    hint: { from: rcToIdx(5, 2), to: rcToIdx(5, 4) }
  },
  {
    id: 'p3',
    name: '大膽穿心',
    maxMoves: 1,
    reward: 300,
    desc: '紅車中路直衝，一刀封喉！',
    pieces: [
      { r: 0, c: 4, s: 'b', t: 'K' },
      { r: 0, c: 3, s: 'b', t: 'R' },
      { r: 0, c: 5, s: 'b', t: 'R' },
      { r: 5, c: 4, s: 'r', t: 'R' },
      { r: 7, c: 4, s: 'r', t: 'R' },
      { r: 9, c: 4, s: 'r', t: 'K' }
    ],
    hint: { from: rcToIdx(5, 4), to: rcToIdx(1, 4) }
  },
  {
    id: 'p4',
    name: '白臉將殺',
    maxMoves: 1,
    reward: 350,
    desc: '雙將照面鎖中線，紅車底線絕殺！',
    pieces: [
      { r: 0, c: 3, s: 'b', t: 'K' },
      { r: 1, c: 3, s: 'b', t: 'R' },
      { r: 3, c: 7, s: 'r', t: 'R' },
      { r: 1, c: 0, s: 'r', t: 'R' },
      { r: 9, c: 4, s: 'r', t: 'K' }
    ],
    hint: { from: rcToIdx(3, 7), to: rcToIdx(0, 7) }
  },
  {
    id: 'p5',
    name: '臥槽馬殺',
    maxMoves: 1,
    reward: 450,
    desc: '紅馬躍入臥槽位，一腳踹翻黑將！',
    pieces: [
      { r: 0, c: 4, s: 'b', t: 'K' },
      { r: 0, c: 3, s: 'b', t: 'A' },
      { r: 1, c: 4, s: 'b', t: 'R' },
      { r: 4, c: 1, s: 'r', t: 'H' },
      { r: 0, c: 8, s: 'r', t: 'R' },
      { r: 9, c: 5, s: 'r', t: 'K' }
    ],
    hint: { from: rcToIdx(4, 1), to: rcToIdx(2, 2) }
  },
  {
    id: 'p6',
    name: '掛角馬絕殺',
    maxMoves: 1,
    reward: 550,
    desc: '掛角躍馬鎖九宮，黑將無路可逃！',
    pieces: [
      { r: 0, c: 4, s: 'b', t: 'K' },
      { r: 0, c: 3, s: 'b', t: 'A' },
      { r: 0, c: 5, s: 'b', t: 'R' },
      { r: 3, c: 1, s: 'r', t: 'H' },
      { r: 1, c: 8, s: 'r', t: 'R' },
      { r: 6, c: 4, s: 'r', t: 'P' },
      { r: 9, c: 4, s: 'r', t: 'K' }
    ],
    hint: { from: rcToIdx(3, 1), to: rcToIdx(2, 3) }
  },
  {
    id: 'p7',
    name: '鐵門栓',
    maxMoves: 1,
    reward: 700,
    desc: '中炮鎮中路，紅車底線釘死黑宮！',
    pieces: [
      { r: 0, c: 4, s: 'b', t: 'K' },
      { r: 1, c: 4, s: 'b', t: 'R' },
      { r: 0, c: 3, s: 'b', t: 'A' },
      { r: 4, c: 4, s: 'r', t: 'C' },
      { r: 3, c: 5, s: 'r', t: 'R' },
      { r: 9, c: 5, s: 'r', t: 'K' }
    ],
    hint: { from: rcToIdx(3, 5), to: rcToIdx(0, 5) }
  },
  {
    id: 'p8',
    name: '雙車錯殺',
    maxMoves: 1,
    reward: 900,
    desc: '雙車左右交替壓宮，一擊必殺！',
    pieces: [
      { r: 0, c: 4, s: 'b', t: 'K' },
      { r: 1, c: 3, s: 'r', t: 'R' },
      { r: 2, c: 8, s: 'r', t: 'R' },
      { r: 9, c: 5, s: 'r', t: 'K' }
    ],
    hint: { from: rcToIdx(2, 8), to: rcToIdx(0, 8) }
  },
  {
    id: 'p9',
    name: '雙兵悶宮殺',
    maxMoves: 1,
    reward: 1200,
    desc: '雙兵鎖死九宮腰眼，紅車底線一劍封喉！',
    pieces: [
      { r: 0, c: 4, s: 'b', t: 'K' },
      { r: 1, c: 3, s: 'r', t: 'P' },
      { r: 1, c: 5, s: 'r', t: 'P' },
      { r: 2, c: 0, s: 'r', t: 'R' },
      { r: 9, c: 3, s: 'r', t: 'K' }
    ],
    hint: { from: rcToIdx(2, 0), to: rcToIdx(0, 0) }
  },
  {
    id: 'p10',
    name: '天地雙殺',
    maxMoves: 1,
    reward: 2000,
    desc: '宗師最終關！車兵聯手絕殺黑將！',
    pieces: [
      { r: 0, c: 4, s: 'b', t: 'K' },
      { r: 0, c: 5, s: 'b', t: 'R' },
      { r: 1, c: 3, s: 'r', t: 'P' },
      { r: 1, c: 5, s: 'r', t: 'P' },
      { r: 3, c: 4, s: 'r', t: 'C' },
      { r: 2, c: 0, s: 'r', t: 'R' },
      { r: 9, c: 4, s: 'r', t: 'K' }
    ],
    hint: { from: rcToIdx(2, 0), to: rcToIdx(0, 0) }
  }
];

function buildPuzzleBoard(pz) {
  const b = createEmptyClassicBoard();
  pz.pieces.forEach((p) => {
    b[rcToIdx(p.r, p.c)] = { side: p.s, type: p.t };
  });
  return b;
}

export function loadClearedPuzzles() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveCleared(map) {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(map)); } catch {}
}

export function mountEndgamePuzzle(container, { onBack } = {}) {
  let alive = true;
  let cleared = loadClearedPuzzles();
  let curIdx = 0;
  let board = buildPuzzleBoard(PUZZLES[0]);
  let movesLeft = PUZZLES[0].maxMoves;
  let selected = -1;
  let legalMoves = [];
  let hintMove = null;
  let lastMove = null;
  let solved = false;
  let failed = false;
  let layout = null;

  container.innerHTML = `<div class="xq-stage" id="xq-pz-root"></div>`;
  const root = container.querySelector('#xq-pz-root');
  let ro = null;

  const loadLevel = (idx) => {
    curIdx = Math.max(0, Math.min(PUZZLES.length - 1, idx));
    const pz = PUZZLES[curIdx];
    board = buildPuzzleBoard(pz);
    movesLeft = pz.maxMoves;
    selected = -1;
    legalMoves = [];
    hintMove = null;
    lastMove = null;
    solved = false;
    failed = false;
    render();
  };

  const render = () => {
    if (!root) return;
    const pz = PUZZLES[curIdx];
    const doneCnt = Object.keys(cleared).filter((k) => cleared[k]).length;

    root.innerHTML = `
      <div class="xq-top-bar">
        <button type="button" class="xq-btn-sm" id="xq-pz-back">🔙 返回</button>
        <div class="xq-turn-banner">🧩 第 ${curIdx + 1}/10 關：${pz.name}</div>
        <button type="button" class="gh-entry-btn" id="xq-pz-hist-btn" aria-label="遊玩紀錄">📜 紀錄</button>
      </div>
      <div class="xq-pz-meta">
        <span>限 <b>${pz.maxMoves}</b> 步絕殺 ｜ 剩 <b>${movesLeft}</b> 步</span>
        <span class="xq-pz-prize">獎金 +$${fmt(pz.reward)} ${cleared[pz.id] ? '✅已領' : ''}</span>
      </div>
      <div class="xq-board-wrap" id="xq-pz-wrap">
        <canvas class="xq-board-canvas" id="xq-pz-canvas"></canvas>
        ${solved ? '<div class="xq-check-banner win">🏆 絕殺破關！</div>' : ''}
        ${failed ? '<div class="xq-check-banner fail">❌ 步數已盡，重試吧！</div>' : ''}
      </div>
      <div class="xq-log" id="xq-pz-log">${pz.desc}</div>
      <div class="xq-pz-levels">
        ${PUZZLES.map((p, i) => `<button type="button" class="xq-pz-lv ${i === curIdx ? 'cur' : ''} ${cleared[p.id] ? 'done' : ''}" data-lv="${i}">${i + 1}</button>`).join('')}
      </div>
      <div class="xq-dock">
        <button type="button" class="xq-act-btn" id="xq-pz-hint">💡 提示 1 步</button>
        <button type="button" class="xq-act-btn" id="xq-pz-reset">↺ 重置本關</button>
        ${solved && curIdx < PUZZLES.length - 1 ? '<button type="button" class="xq-act-btn gold" id="xq-pz-next">➡️ 下一關</button>' : ''}
      </div>
    `;

    const wrapEl = root.querySelector('#xq-pz-wrap');
    const canvas = root.querySelector('#xq-pz-canvas');
    const ctx = canvas.getContext('2d');

    const draw = () => {
      if (!alive || !wrapEl) return;
      const r = wrapEl.getBoundingClientRect();
      if (r.width < 10 || r.height < 10) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(r.width * dpr);
      canvas.height = Math.round(r.height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      layout = drawClassic9x10Board(ctx, r.width, r.height, board, { selected, legalMoves, lastMove, hintMove });
    };

    ro?.disconnect();
    ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(draw) : null;
    ro?.observe(wrapEl);
    draw();

    canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (solved || failed || !layout) return;
      const r = canvas.getBoundingClientRect();
      const idx = hitTestClassic9x10(layout, e.clientX - r.left, e.clientY - r.top);
      if (idx < 0) return;

      if (selected >= 0 && legalMoves.includes(idx)) {
        const cap = board[idx];
        const mv = board[selected];
        board = applyBoardMove(board, selected, idx);
        lastMove = { from: selected, to: idx };
        selected = -1;
        legalMoves = [];
        hintMove = null;
        movesLeft -= 1;
        if (cap) audio.chessCapture();
        else audio.chessClack();

        if (isInCheck(board, 'b') && isCheckmate(board, 'b')) {
          solved = true;
          audio.bigWin();
          fx.goldenRain(36);
          const firstClear = !cleared[pz.id];
          const payout = firstClear ? pz.reward : 0;
          if (firstClear) {
            cleared[pz.id] = true;
            saveCleared(cleared);
            wallet.credit(pz.reward, true);
            showToast(`🏆 破解【${pz.name}】！首次獎金 +$${fmt(pz.reward)}！`, 'gold');
          } else {
            showToast(`✅ 再次破解【${pz.name}】！`, 'info');
          }
          recordGameRound({
            gameId: 'xiangqi_puzzle',
            mode: '單人',
            bet: 0,
            payout,
            net: payout,
            resultBadge: firstClear ? '🏆 首次破關' : '✅ 再次破關',
            detailText: `第 ${curIdx + 1} 關【${pz.name}】｜使用 ${pz.maxMoves - movesLeft}/${pz.maxMoves} 步完成絕殺`,
            isWin: true,
            isBigWin: firstClear
          });
          render();
          return;
        }
        if (movesLeft <= 0) {
          failed = true;
          audio.lose();
          showToast(`「${pieceChar(mv)}」未能絕殺，請點擊重置再試！`, 'error');
          recordGameRound({
            gameId: 'xiangqi_puzzle',
            mode: '單人',
            bet: 0,
            payout: 0,
            net: 0,
            resultBadge: '❌ 挑戰失敗',
            detailText: `第 ${curIdx + 1} 關【${pz.name}】｜${pz.maxMoves} 步內未能絕殺`,
            isWin: false
          });
        }
        render();
        return;
      }

      const p = board[idx];
      if (p && p.side === 'r') {
        selected = idx;
        legalMoves = getLegalMoves(board, idx);
        audio.btn();
        draw();
      } else {
        selected = -1;
        legalMoves = [];
        draw();
      }
    });
    canvas.addEventListener('pointercancel', () => {});

    root.querySelector('#xq-pz-hist-btn')?.addEventListener('click', () => {
      audio.btn();
      openGameHistoryModal(document.querySelector('#app-shell') || root, { gameId: 'xiangqi_puzzle' });
    });
    root.querySelector('#xq-pz-back')?.addEventListener('click', () => { audio.btn(); onBack?.(); });
    root.querySelector('#xq-pz-hint')?.addEventListener('click', () => {
      audio.btn();
      hintMove = pz.hint;
      draw();
      showToast('已標出推薦著法（綠色發光）！', 'info');
    });
    root.querySelector('#xq-pz-reset')?.addEventListener('click', () => {
      audio.chessClack();
      loadLevel(curIdx);
    });
    root.querySelector('#xq-pz-next')?.addEventListener('click', () => {
      audio.btn();
      loadLevel(curIdx + 1);
    });
    root.querySelectorAll('.xq-pz-lv').forEach((b) => {
      b.addEventListener('click', () => { audio.btn(); loadLevel(Number(b.dataset.lv)); });
    });
  };

  render();
  return {
    unmount() {
      alive = false;
      ro?.disconnect();
    }
  };
}
