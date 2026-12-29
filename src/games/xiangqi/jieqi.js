import { wallet } from '../../core/wallet.js';
import { audio } from '../../core/audio.js';
import { fx } from '../../core/fx.js';
import { roomService } from '../../core/roomService.js';
import { fmt, showToast } from '../../core/ui.js';
import { recordGameRound } from '../../core/gameHistory.js';
import { openGameHistoryModal } from '../../ui/historyModal.js';
import {
  shuffleArr,
  rcToIdx,
  getPseudoMoves,
  findKing,
  oppSide,
  pieceChar,
  PIECE_VALUE,
  drawClassic9x10Board,
  hitTestClassic9x10,
  buildQuickChatHtml,
  bindQuickChat,
  showChatBubble
} from './xiangqiCore.js';

const TURN_SEC = 30;

function createJieqiBoard() {
  const b = new Array(90).fill(null);
  const setupSide = (side) => {
    const backRow = side === 'r' ? 9 : 0;
    const cRow = side === 'r' ? 7 : 2;
    const pRow = side === 'r' ? 6 : 3;
    const backTypes = ['R', 'H', 'E', 'A', 'A', 'E', 'H', 'R'];
    const backCols = [0, 1, 2, 3, 5, 6, 7, 8];
    const slots = [];
    backCols.forEach((c, i) => slots.push({ idx: rcToIdx(backRow, c), slotType: backTypes[i] }));
    slots.push({ idx: rcToIdx(cRow, 1), slotType: 'C' });
    slots.push({ idx: rcToIdx(cRow, 7), slotType: 'C' });
    for (const c of [0, 2, 4, 6, 8]) slots.push({ idx: rcToIdx(pRow, c), slotType: 'P' });

    const pool = shuffleArr(slots.map((s) => s.slotType));
    slots.forEach((s, i) => {
      b[s.idx] = { side, type: pool[i], slotType: s.slotType, revealed: false };
    });
    b[rcToIdx(backRow, 4)] = { side, type: 'K', slotType: 'K', revealed: true };
  };
  setupSide('b');
  setupSide('r');
  return b;
}

function getJieqiMoves(board, idx) {
  const p = board[idx];
  if (!p) return [];
  const moveType = p.revealed ? p.type : p.slotType;
  return getPseudoMoves(board, idx, { moveTypeOverride: moveType, jieqiUnrestricted: p.revealed });
}

function packBoard(board) {
  const out = {};
  for (let i = 0; i < 90; i += 1) if (board[i]) out[i] = board[i];
  return out;
}

function unpackBoard(raw) {
  const b = new Array(90).fill(null);
  if (raw && typeof raw === 'object') {
    Object.entries(raw).forEach(([k, v]) => {
      const i = Number(k);
      if (i >= 0 && i < 90 && v) b[i] = v;
    });
  }
  return b;
}

function pickAiJieqiMove(board, side) {
  const all = [];
  for (let i = 0; i < 90; i += 1) {
    const p = board[i];
    if (!p || p.side !== side) continue;
    getJieqiMoves(board, i).forEach((to) => {
      const cap = board[to];
      let score = cap ? (cap.revealed ? PIECE_VALUE[cap.type] : 320) : 0;
      if (!p.revealed) score += 28;
      all.push({ from: i, to, score: score + Math.random() * 15 });
    });
  }
  if (all.length === 0) return null;
  all.sort((a, b) => b.score - a.score);
  return all[0];
}

export function createInitialJieqiPvpState(room) {
  const seats = roomService.getSeatsArray(room).filter(Boolean).slice(0, 2);
  return {
    sides: { r: seats[0]?.uid || '', b: seats[1]?.uid || '' },
    board: packBoard(createJieqiBoard()),
    turn: 'r',
    lastMove: null,
    winner: null,
    turnDeadline: Date.now() + TURN_SEC * 1000,
    log: '揭棋開局！暗子照初始位置規則行走，落子即翻開身分。'
  };
}

export function mountJieqi(container, opts = {}) {
  const mode = opts.mode === 'pvp' ? 'pvp' : 'solo';
  const ante = Math.max(100, Number(opts.ante) || 500);
  const myUid = opts.myUid || roomService.getMyUid();
  let curRoom = opts.room || null;
  const onFinish = opts.onFinish;
  const onBack = opts.onBack || opts.onLeave;

  let alive = true;
  let board = mode === 'pvp' && curRoom?.gameState ? unpackBoard(curRoom.gameState.board) : createJieqiBoard();
  let turn = mode === 'pvp' ? (curRoom?.gameState?.turn || 'r') : 'r';
  let selected = -1;
  let legalMoves = [];
  let lastMove = null;
  let winner = null;
  let aiTimer = 0;
  let tickTimer = 0;
  let layout = null;
  let lastChatTs = 0;
  const chatTimerRef = { id: 0 };

  if (mode === 'solo') {
    if (!wallet.debit(ante, true)) showToast(`籌碼不足 $${fmt(ante)}`, 'error');
  }

  const mySide = () => (mode === 'solo' ? 'r' : (curRoom?.gameState?.sides?.b === myUid ? 'b' : 'r'));
  const isHost = () => mode === 'solo' || curRoom?.hostUid === myUid;

  container.innerHTML = `
    <div class="xq-stage" id="xq-jieqi-stage">
      <div class="xq-top-bar">
        <button type="button" class="xq-btn-sm" id="xq-jq-back">🔙 返回</button>
        <div class="xq-turn-banner" id="xq-jq-banner">揭棋 · 紅先</div>
        <div style="display:flex;align-items:center;gap:4px;flex-shrink:0;">
          <button type="button" class="gh-entry-btn" id="xq-jq-hist-btn" aria-label="遊玩紀錄">📜 紀錄</button>
          <span class="xq-timer-pill" id="xq-jq-timer">${mode === 'pvp' ? `⏱ ${TURN_SEC}s` : `$${fmt(ante)}`}</span>
        </div>
      </div>
      <div class="xq-board-wrap" id="xq-jq-wrap">
        <canvas class="xq-board-canvas" id="xq-jq-canvas"></canvas>
      </div>
      <div class="xq-log" id="xq-jq-log">暗子首步依所在位置規則移動，落子瞬間翻開！</div>
      ${mode === 'pvp' ? buildQuickChatHtml() : ''}
      <div class="xq-dock">
        <button type="button" class="xq-act-btn" id="xq-jq-resign">🏳️ 認輸</button>
        ${mode === 'solo' ? '<button type="button" class="xq-act-btn gold" id="xq-jq-restart">↺ 新局</button>' : ''}
      </div>
    </div>
  `;

  const stageEl = container.querySelector('#xq-jieqi-stage');
  const wrapEl = container.querySelector('#xq-jq-wrap');
  const canvas = container.querySelector('#xq-jq-canvas');
  const ctx = canvas.getContext('2d');
  const bannerEl = container.querySelector('#xq-jq-banner');
  const timerEl = container.querySelector('#xq-jq-timer');
  const logEl = container.querySelector('#xq-jq-log');

  const fitAndDraw = () => {
    if (!alive || !wrapEl || !canvas) return;
    const rect = wrapEl.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    layout = drawClassic9x10Board(ctx, rect.width, rect.height, board, {
      selected,
      legalMoves,
      lastMove,
      flipped: mode === 'pvp' && mySide() === 'b',
      isJieqi: true
    });
  };

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fitAndDraw) : null;
  ro?.observe(wrapEl);
  window.addEventListener('resize', fitAndDraw);

  const updateHud = () => {
    if (bannerEl) {
      if (winner) bannerEl.textContent = winner === 'r' ? '👑 紅方勝出！' : '👑 黑方勝出！';
      else bannerEl.textContent = `揭棋 · ${turn === 'r' ? '紅' : '黑'}方回合${turn === mySide() ? '（你）' : ''}`;
    }
    if (mode === 'pvp' && timerEl && curRoom?.gameState) {
      const rem = Math.max(0, Math.ceil(((curRoom.gameState.turnDeadline || Date.now()) - Date.now()) / 1000));
      timerEl.textContent = winner ? '結束' : `⏱ ${rem}s`;
    }
  };

  let recordedEnd = false;
  const finishMatch = (winSide, reason) => {
    winner = winSide;
    selected = -1;
    legalMoves = [];
    if (logEl) logEl.textContent = reason;
    updateHud();
    fitAndDraw();
    if (!recordedEnd) {
      recordedEnd = true;
      const iWon = winSide === mySide();
      recordGameRound({
        gameId: 'jieqi',
        mode: mode === 'solo' ? '單人' : '多人對戰',
        bet: ante,
        payout: iWon ? ante * 2 : 0,
        net: iWon ? ante : -ante,
        resultBadge: iWon ? '勝・揭棋凱旋' : '敗・惜敗',
        detailText: `${mode === 'solo' ? '對手：揭棋 AI' : '連線對戰'}｜${reason}`,
        isWin: iWon
      });
    }
    if (mode === 'solo') {
      if (winSide === 'r') {
        wallet.credit(ante * 2, true);
        audio.bigWin();
        fx.goldenRain(36);
        showToast(`${reason} 贏得 +$${fmt(ante * 2)}！`, 'gold');
      } else {
        audio.lose();
        showToast(reason, 'error');
      }
      return;
    }
    if (curRoom && isHost()) {
      const seats = roomService.getSeatsArray(curRoom).filter(Boolean).slice(0, 2);
      const gs = curRoom.gameState || {};
      onFinish?.(seats.map((s) => {
        const sSide = gs.sides?.r === s.uid ? 'r' : 'b';
        return { uid: s.uid, nickname: s.nickname, avatar: s.avatar, isAI: Boolean(s.isAI), score: sSide === winSide ? 100 : 0, extra: sSide === winSide ? reason : '惜敗' };
      }));
    }
  };

  const commitMove = async (from, to) => {
    const moving = board[from];
    if (!moving || winner) return;
    const cap = board[to];
    const wasHidden = !moving.revealed;
    board[to] = { ...moving, revealed: true };
    board[from] = null;
    lastMove = { from, to };
    selected = -1;
    legalMoves = [];
    if (cap) audio.chessCapture();
    else audio.chessClack();

    const capturedKing = cap && cap.type === 'K';
    const nextTurn = oppSide(moving.side);
    turn = nextTurn;

    let msg = `${moving.side === 'r' ? '紅' : '黑'}${wasHidden ? `揭開【${pieceChar(moving)}】` : `【${pieceChar(moving)}】`}`;
    if (cap) msg += ` 吃掉${cap.revealed ? '' : '暗子'}【${pieceChar(cap)}】！`;
    if (capturedKing) msg = `👑 ${moving.side === 'r' ? '紅方' : '黑方'}斬殺主將，揭棋獲勝！`;
    if (logEl) logEl.textContent = msg;

    if (mode === 'solo') {
      updateHud();
      fitAndDraw();
      if (capturedKing || findKing(board, 'r') < 0 || findKing(board, 'b') < 0) finishMatch(moving.side, msg);
      else if (turn === 'b') scheduleAi();
      return;
    }

    await roomService.updateGameState(curRoom.code, {
      ...(curRoom.gameState || {}),
      board: packBoard(board),
      turn,
      lastMove,
      winner: capturedKing ? moving.side : null,
      turnDeadline: Date.now() + TURN_SEC * 1000,
      log: msg
    }, true);
    if (capturedKing) finishMatch(moving.side, msg);
  };

  const scheduleAi = () => {
    if (aiTimer) { window.clearTimeout(aiTimer); aiTimer = 0; }
    if (!alive || winner) return;
    if (mode === 'solo') {
      if (turn !== 'b') return;
      aiTimer = window.setTimeout(() => {
        const m = pickAiJieqiMove(board, 'b');
        if (!m) finishMatch('r', '黑方無子可動，紅方勝！');
        else commitMove(m.from, m.to);
      }, 500);
      return;
    }
    if (!isHost() || !curRoom?.gameState) return;
    const gs = curRoom.gameState;
    const activeUid = gs.sides?.[gs.turn];
    const seat = roomService.getSeatsArray(curRoom).find((s) => s?.uid === activeUid);
    if (!seat || seat.isAI || seat.connected === false) {
      aiTimer = window.setTimeout(() => {
        const m = pickAiJieqiMove(board, gs.turn);
        if (m) commitMove(m.from, m.to);
      }, 900);
    } else {
      const rem = Math.max(0, (gs.turnDeadline || Date.now()) - Date.now());
      aiTimer = window.setTimeout(() => {
        if (!alive || winner || curRoom.gameState?.turn !== gs.turn) return;
        const m = pickAiJieqiMove(board, gs.turn);
        if (m) commitMove(m.from, m.to);
      }, rem + 200);
    }
  };

  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (winner || !layout || turn !== mySide()) return;
    const rect = canvas.getBoundingClientRect();
    const idx = hitTestClassic9x10(layout, e.clientX - rect.left, e.clientY - rect.top);
    if (idx < 0) return;
    if (selected >= 0 && legalMoves.includes(idx)) { commitMove(selected, idx); return; }
    const p = board[idx];
    if (p && p.side === turn) {
      selected = idx;
      legalMoves = getJieqiMoves(board, idx);
      audio.btn();
      fitAndDraw();
    } else {
      selected = -1;
      legalMoves = [];
      fitAndDraw();
    }
  });
  canvas.addEventListener('pointercancel', () => {});

  container.querySelector('#xq-jq-hist-btn')?.addEventListener('click', () => {
    audio.btn();
    openGameHistoryModal(document.querySelector('#app-shell') || container, { gameId: 'jieqi' });
  });
  container.querySelector('#xq-jq-back')?.addEventListener('click', () => { audio.btn(); onBack?.(); });
  container.querySelector('#xq-jq-resign')?.addEventListener('click', () => {
    if (!winner) finishMatch(oppSide(mySide()), `${mySide() === 'r' ? '紅方' : '黑方'}認輸`);
  });
  container.querySelector('#xq-jq-restart')?.addEventListener('click', () => {
    if (mode !== 'solo') return;
    if (!wallet.debit(ante, true)) { showToast(`籌碼不足 $${fmt(ante)}`, 'error'); return; }
    audio.chessClack();
    recordedEnd = false;
    board = createJieqiBoard();
    turn = 'r';
    selected = -1;
    legalMoves = [];
    lastMove = null;
    winner = null;
    updateHud();
    fitAndDraw();
  });

  if (mode === 'pvp' && curRoom?.code) bindQuickChat(container, curRoom.code);

  const tick = () => {
    if (!alive) return;
    updateHud();
    tickTimer = window.setTimeout(tick, 500);
  };
  updateHud();
  fitAndDraw();
  tick();
  if (mode === 'pvp') scheduleAi();

  return {
    update(nextRoom) {
      if (!nextRoom || mode !== 'pvp') return;
      curRoom = nextRoom;
      const gs = nextRoom.gameState;
      if (gs) {
        board = unpackBoard(gs.board);
        turn = gs.turn || 'r';
        lastMove = gs.lastMove || null;
        winner = gs.winner || null;
        if (logEl && gs.log) logEl.textContent = gs.log;
        updateHud();
        fitAndDraw();
        scheduleAi();
      }
      const chat = nextRoom.feed?.chat;
      if (chat && chat.ts > lastChatTs) {
        lastChatTs = chat.ts;
        showChatBubble(stageEl, chat, chatTimerRef);
      }
    },
    unmount() {
      alive = false;
      if (aiTimer) window.clearTimeout(aiTimer);
      if (tickTimer) window.clearTimeout(tickTimer);
      if (chatTimerRef.id) window.clearTimeout(chatTimerRef.id);
      ro?.disconnect();
      window.removeEventListener('resize', fitAndDraw);
    }
  };
}
