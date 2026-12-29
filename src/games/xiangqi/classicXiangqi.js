import { wallet } from '../../core/wallet.js';
import { audio } from '../../core/audio.js';
import { fx } from '../../core/fx.js';
import { roomService } from '../../core/roomService.js';
import { fmt, showToast } from '../../core/ui.js';
import { recordGameRound } from '../../core/gameHistory.js';
import { openGameHistoryModal } from '../../ui/historyModal.js';
import {
  createInitialClassicBoard,
  getLegalMoves,
  getAllLegalMoves,
  applyBoardMove,
  isInCheck,
  isCheckmate,
  oppSide,
  pieceChar,
  findBestClassicMove,
  drawClassic9x10Board,
  hitTestClassic9x10,
  buildQuickChatHtml,
  bindQuickChat,
  showChatBubble,
  esc
} from './xiangqiCore.js';

const TURN_SEC = 30;

function packBoard(board) {
  const out = {};
  for (let i = 0; i < 90; i += 1) {
    if (board[i]) out[i] = board[i];
  }
  return out;
}

function unpackBoard(raw) {
  const b = new Array(90).fill(null);
  if (Array.isArray(raw)) {
    for (let i = 0; i < 90; i += 1) b[i] = raw[i] || null;
  } else if (raw && typeof raw === 'object') {
    Object.entries(raw).forEach(([k, v]) => {
      const idx = Number(k);
      if (idx >= 0 && idx < 90 && v) b[idx] = v;
    });
  }
  return b;
}

export function createInitialClassicPvpState(room) {
  const seats = roomService.getSeatsArray(room).filter(Boolean).slice(0, 2);
  return {
    sides: { r: seats[0]?.uid || '', b: seats[1]?.uid || '' },
    board: packBoard(createInitialClassicBoard()),
    turn: 'r',
    inCheck: false,
    lastMove: null,
    winner: null, // 'r' | 'b' | 'draw' | null
    drawOfferBy: null,
    turnDeadline: Date.now() + TURN_SEC * 1000,
    log: '紅先開局！點選棋子顯示合法落點。'
  };
}

export function mountClassicXiangqi(container, opts = {}) {
  const mode = opts.mode === 'pvp' ? 'pvp' : 'solo';
  const ante = Math.max(100, Number(opts.ante) || 500);
  const myUid = opts.myUid || roomService.getMyUid();
  let curRoom = opts.room || null;
  const onFinish = opts.onFinish;
  const onBack = opts.onBack || opts.onLeave;

  let alive = true;
  let difficulty = opts.difficulty || 'saint'; // 'novice' | 'saint' | 'master'
  let board = createInitialClassicBoard();
  let turn = 'r';
  let history = [];
  let selected = -1;
  let legalMoves = [];
  let lastMove = null;
  let winner = null;
  let checkFlash = false;
  let aiTimer = 0;
  let tickTimer = 0;
  let checkTimer = 0;
  let layout = null;
  let lastChatTs = 0;
  const chatTimerRef = { id: 0 };

  if (mode === 'solo') {
    if (!wallet.debit(ante, true)) {
      showToast(`籌碼不足以支付底注 $${fmt(ante)}`, 'error');
    }
  } else if (curRoom?.gameState) {
    board = unpackBoard(curRoom.gameState.board);
    turn = curRoom.gameState.turn || 'r';
    lastMove = curRoom.gameState.lastMove || null;
    winner = curRoom.gameState.winner || null;
  }

  const mySide = () => {
    if (mode === 'solo') return 'r';
    const gs = curRoom?.gameState;
    if (gs?.sides?.r === myUid) return 'r';
    if (gs?.sides?.b === myUid) return 'b';
    return 'r';
  };
  const isHost = () => mode === 'solo' || curRoom?.hostUid === myUid;

  container.innerHTML = `
    <div class="xq-stage" id="xq-classic-stage">
      <div class="xq-top-bar">
        <button type="button" class="xq-btn-sm" id="xq-back-btn">🔙 返回</button>
        <div class="xq-turn-banner" id="xq-turn-banner">紅方走棋</div>
        <div style="display:flex;align-items:center;gap:4px;flex-shrink:0;">
          <button type="button" class="gh-entry-btn" id="xq-hist-btn" aria-label="遊玩紀錄">📜 紀錄</button>
          <span class="xq-timer-pill" id="xq-timer-pill">${mode === 'pvp' ? `⏱ ${TURN_SEC}s` : `$${fmt(ante)}`}</span>
        </div>
      </div>
      ${mode === 'solo' ? `
        <div class="xq-diff-row">
          ${[['novice', '新手'], ['saint', '棋聖'], ['master', '大師']].map(([id, lbl]) => `
            <button type="button" class="xq-diff-btn ${difficulty === id ? 'active' : ''}" data-diff="${id}">🤖 ${lbl}</button>
          `).join('')}
        </div>
      ` : ''}
      <div class="xq-board-wrap" id="xq-board-wrap">
        <canvas class="xq-board-canvas" id="xq-canvas"></canvas>
        <div class="xq-check-banner" id="xq-check-banner" style="display:none;">🚨 將軍！</div>
      </div>
      <div class="xq-log" id="xq-log">點選己方棋子開始對弈！</div>
      ${mode === 'pvp' ? buildQuickChatHtml() : ''}
      <div class="xq-dock">
        ${mode === 'solo' ? '<button type="button" class="xq-act-btn" id="xq-undo-btn">↩️ 悔棋</button>' : '<button type="button" class="xq-act-btn" id="xq-draw-btn">🤝 求和</button>'}
        <button type="button" class="xq-act-btn" id="xq-resign-btn">🏳️ 認輸</button>
        ${mode === 'solo' ? '<button type="button" class="xq-act-btn gold" id="xq-restart-btn">↺ 重來</button>' : ''}
      </div>
    </div>
  `;

  const stageEl = container.querySelector('#xq-classic-stage');
  const wrapEl = container.querySelector('#xq-board-wrap');
  const canvas = container.querySelector('#xq-canvas');
  const ctx = canvas.getContext('2d');
  const bannerEl = container.querySelector('#xq-turn-banner');
  const timerEl = container.querySelector('#xq-timer-pill');
  const logEl = container.querySelector('#xq-log');
  const checkEl = container.querySelector('#xq-check-banner');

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
      flipped: mode === 'pvp' && mySide() === 'b'
    });
  };

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fitAndDraw) : null;
  ro?.observe(wrapEl);
  window.addEventListener('resize', fitAndDraw);

  const showCheckAlert = () => {
    if (!checkEl) return;
    audio.chessCheck();
    checkEl.style.display = 'flex';
    checkFlash = true;
    if (checkTimer) window.clearTimeout(checkTimer);
    checkTimer = window.setTimeout(() => {
      checkFlash = false;
      if (checkEl) checkEl.style.display = 'none';
    }, 1450);
  };

  const updateHud = () => {
    if (!alive) return;
    const myS = mySide();
    if (bannerEl) {
      if (winner === 'draw') bannerEl.textContent = '🤝 雙方和棋！';
      else if (winner) bannerEl.textContent = winner === 'r' ? '👑 紅方勝出！' : '👑 黑方勝出！';
      else bannerEl.textContent = turn === 'r' ? `紅方走棋${myS === 'r' ? '（你）' : ''}` : `黑方走棋${myS === 'b' ? '（你）' : ''}`;
      bannerEl.classList.toggle('is-red', turn === 'r');
    }
    if (mode === 'pvp' && timerEl && curRoom?.gameState) {
      const rem = Math.max(0, Math.ceil(((curRoom.gameState.turnDeadline || Date.now()) - Date.now()) / 1000));
      timerEl.textContent = winner ? '已結束' : `⏱ ${rem}s`;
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
      const side = mySide();
      const iWon = winSide === side;
      const isDraw = winSide === 'draw';
      const oppLabel = mode === 'solo' ? `AI(${difficulty === 'novice' ? '新手' : difficulty === 'master' ? '大師' : '棋聖'})` : '連線對手';
      recordGameRound({
        gameId: 'xiangqi_classic',
        mode: mode === 'solo' ? '單人' : '多人對戰',
        bet: ante,
        payout: isDraw ? ante : (iWon ? ante * 2 : 0),
        net: isDraw ? 0 : (iWon ? ante : -ante),
        resultBadge: isDraw ? '和棋' : (iWon ? '勝・將軍絕殺' : '敗・惜敗'),
        detailText: `對手：${oppLabel}｜${reason}${history.length ? `｜共 ${history.length} 步` : ''}`,
        isWin: iWon
      });
    }
    if (mode === 'solo') {
      if (winSide === 'r') {
        wallet.credit(ante * 2, true);
        audio.bigWin();
        fx.goldenRain(36);
        showToast(`${reason} 贏得 +$${fmt(ante * 2)} 籌碼！`, 'gold');
      } else if (winSide === 'draw') {
        wallet.credit(ante, false);
        showToast(`${reason} 退回底注 $${fmt(ante)}`, 'info');
      } else {
        audio.lose();
        showToast(reason, 'error');
      }
      return;
    }
    if (curRoom && isHost()) {
      const seats = roomService.getSeatsArray(curRoom).filter(Boolean).slice(0, 2);
      const gs = curRoom.gameState || {};
      const rankings = seats.map((s) => {
        const sSide = gs.sides?.r === s.uid ? 'r' : 'b';
        const score = winSide === 'draw' ? 50 : (sSide === winSide ? 100 : 0);
        return {
          uid: s.uid,
          nickname: s.nickname,
          avatar: s.avatar,
          isAI: Boolean(s.isAI),
          score,
          extra: winSide === 'draw' ? '和棋' : (sSide === winSide ? reason : '惜敗')
        };
      });
      onFinish?.(rankings);
    }
  };

  const commitMove = async (from, to) => {
    if (winner) return;
    const moving = board[from];
    if (!moving) return;
    const captured = board[to];
    if (mode === 'solo') history.push({ board: board.slice(), turn, lastMove });
    board = applyBoardMove(board, from, to);
    lastMove = { from, to };
    selected = -1;
    legalMoves = [];
    turn = oppSide(moving.side);
    const inChk = isInCheck(board, turn);
    const mated = isCheckmate(board, turn);
    if (captured) audio.chessCapture();
    else audio.chessClack();

    const msg = mated
      ? `🎉 ${moving.side === 'r' ? '紅方' : '黑方'}【${pieceChar(moving)}】${inChk ? '絕殺' : '困斃'}獲勝！`
      : `${moving.side === 'r' ? '紅' : '黑'}「${pieceChar(moving)}」${captured ? `吃掉【${pieceChar(captured)}】` : '落子'}${inChk ? ' 🚨將軍！' : ''}`;
    if (logEl) logEl.textContent = msg;
    if (inChk && !mated) showCheckAlert();

    if (mode === 'solo') {
      updateHud();
      fitAndDraw();
      if (mated) {
        finishMatch(moving.side, msg);
      } else if (turn === 'b') {
        scheduleAi();
      }
      return;
    }

    const gs = {
      ...(curRoom.gameState || {}),
      board: packBoard(board),
      turn,
      inCheck: inChk,
      lastMove,
      winner: mated ? moving.side : null,
      drawOfferBy: null,
      turnDeadline: Date.now() + TURN_SEC * 1000,
      log: msg
    };
    await roomService.updateGameState(curRoom.code, gs, true);
    if (mated) finishMatch(moving.side, msg);
  };

  const scheduleAi = () => {
    if (aiTimer) { window.clearTimeout(aiTimer); aiTimer = 0; }
    if (!alive || winner) return;

    if (mode === 'solo') {
      if (turn !== 'b') return;
      aiTimer = window.setTimeout(() => {
        if (!alive || winner || turn !== 'b') return;
        const m = findBestClassicMove(board, 'b', difficulty);
        if (!m) finishMatch('r', '🎉 黑方無子可動，紅方勝出！');
        else commitMove(m.from, m.to);
      }, 360);
      return;
    }

    if (!isHost() || !curRoom?.gameState) return;
    const gs = curRoom.gameState;
    const activeUid = gs.sides?.[gs.turn];
    const seat = roomService.getSeatsArray(curRoom).find((s) => s?.uid === activeUid);
    const shouldAiPlay = !seat || seat.isAI || seat.connected === false;
    if (shouldAiPlay) {
      aiTimer = window.setTimeout(() => {
        if (!alive || winner || curRoom.status !== 'playing') return;
        const m = findBestClassicMove(board, gs.turn, 'saint');
        if (!m) finishMatch(oppSide(gs.turn), '對手無子可動！');
        else commitMove(m.from, m.to);
      }, 950);
    } else {
      const rem = Math.max(0, (gs.turnDeadline || Date.now()) - Date.now());
      aiTimer = window.setTimeout(() => {
        if (!alive || winner || curRoom.status !== 'playing') return;
        if (curRoom.gameState?.turn === gs.turn) {
          const all = getAllLegalMoves(board, gs.turn);
          if (all.length === 0) finishMatch(oppSide(gs.turn), '超時無子可動！');
          else commitMove(all[0].from, all[0].to);
        }
      }, rem + 200);
    }
  };

  // Pointer Events（防誤觸）
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (winner || !layout) return;
    if (mode === 'solo' && turn !== 'r') return;
    if (mode === 'pvp' && turn !== mySide()) return;
    const rect = canvas.getBoundingClientRect();
    const idx = hitTestClassic9x10(layout, e.clientX - rect.left, e.clientY - rect.top);
    if (idx < 0) return;

    if (selected >= 0 && legalMoves.includes(idx)) {
      commitMove(selected, idx);
      return;
    }
    const p = board[idx];
    if (p && p.side === turn) {
      selected = idx;
      legalMoves = getLegalMoves(board, idx);
      audio.btn();
      fitAndDraw();
    } else {
      selected = -1;
      legalMoves = [];
      fitAndDraw();
    }
  });
  canvas.addEventListener('pointercancel', () => {});

  // 按鈕綁定
  container.querySelector('#xq-back-btn')?.addEventListener('click', () => { audio.btn(); onBack?.(); });
  container.querySelectorAll('[data-diff]').forEach((b) => {
    b.addEventListener('click', () => {
      audio.btn();
      difficulty = b.dataset.diff;
      container.querySelectorAll('[data-diff]').forEach((x) => x.classList.toggle('active', x === b));
      showToast(`已切換 AI 難度：${b.textContent.trim()}`, 'info');
    });
  });
  container.querySelector('#xq-hist-btn')?.addEventListener('click', () => {
    audio.btn();
    openGameHistoryModal(document.querySelector('#app-shell') || container, { gameId: 'xiangqi_classic' });
  });
  container.querySelector('#xq-undo-btn')?.addEventListener('click', () => {
    if (mode !== 'solo' || history.length === 0 || winner) return;
    audio.btn();
    const prev = history.pop();
    board = prev.board;
    turn = prev.turn;
    lastMove = prev.lastMove;
    selected = -1;
    legalMoves = [];
    if (logEl) logEl.textContent = '已悔棋一步';
    updateHud();
    fitAndDraw();
  });
  container.querySelector('#xq-draw-btn')?.addEventListener('click', () => {
    if (winner || mode !== 'pvp') return;
    audio.btn();
    finishMatch('draw', '🤝 雙方同意和棋');
  });
  container.querySelector('#xq-resign-btn')?.addEventListener('click', () => {
    if (winner) return;
    audio.btn();
    finishMatch(oppSide(mySide()), `${mySide() === 'r' ? '紅方' : '黑方'}認輸`);
  });
  container.querySelector('#xq-restart-btn')?.addEventListener('click', () => {
    if (mode !== 'solo') return;
    if (!wallet.debit(ante, true)) {
      showToast(`籌碼不足 $${fmt(ante)}`, 'error');
      return;
    }
    audio.chessClack();
    recordedEnd = false;
    board = createInitialClassicBoard();
    turn = 'r';
    history = [];
    selected = -1;
    legalMoves = [];
    lastMove = null;
    winner = null;
    if (logEl) logEl.textContent = '新局開始！紅先走棋。';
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
        const prevChk = checkFlash;
        board = unpackBoard(gs.board);
        turn = gs.turn || 'r';
        lastMove = gs.lastMove || null;
        winner = gs.winner || null;
        if (logEl && gs.log) logEl.textContent = gs.log;
        if (gs.inCheck && !prevChk && !winner) showCheckAlert();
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
      if (checkTimer) window.clearTimeout(checkTimer);
      if (chatTimerRef.id) window.clearTimeout(chatTimerRef.id);
      ro?.disconnect();
      window.removeEventListener('resize', fitAndDraw);
    }
  };
}
