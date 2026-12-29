import { wallet } from '../../core/wallet.js';
import { audio } from '../../core/audio.js';
import { fx } from '../../core/fx.js';
import { roomService } from '../../core/roomService.js';
import { fmt, showToast } from '../../core/ui.js';
import { recordGameRound } from '../../core/gameHistory.js';
import { openGameHistoryModal } from '../../ui/historyModal.js';
import {
  createFullDeck32,
  BANQI_RANK,
  oppSide,
  pieceChar,
  drawBanqi4x8Board,
  hitTestBanqi4x8,
  buildQuickChatHtml,
  bindQuickChat,
  showChatBubble
} from './xiangqiCore.js';

const TURN_SEC = 30;
const DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];

function makeCells() {
  return createFullDeck32(true).map((p) => ({ ...p, faceUp: false }));
}

function packCells(cells) {
  const out = {};
  for (let i = 0; i < 32; i += 1) {
    if (cells[i]) out[i] = cells[i];
  }
  return out;
}

function unpackCells(raw) {
  const out = new Array(32).fill(null);
  if (Array.isArray(raw)) {
    for (let i = 0; i < 32; i += 1) out[i] = raw[i] || null;
  } else if (raw && typeof raw === 'object') {
    Object.entries(raw).forEach(([k, v]) => {
      const i = Number(k);
      if (i >= 0 && i < 32 && v) out[i] = v;
    });
  }
  return out;
}

export function canBanqiCapture(attacker, target) {
  if (!attacker || !target || !attacker.faceUp || !target.faceUp) return false;
  if (attacker.side === target.side) return false;
  if (attacker.type === 'C') return true; // 炮隔子吃任意敵子（由移動邏輯驗證隔 1 子）
  if (attacker.type === 'P' && target.type === 'K') return true; // 兵/卒吃將/帥
  if (attacker.type === 'K' && target.type === 'P') return false;
  return BANQI_RANK[attacker.type] >= BANQI_RANK[target.type];
}

export function getBanqiMoves(cells, idx, captureOnly = false) {
  const p = cells[idx];
  if (!p || !p.faceUp) return [];
  const r = Math.floor(idx / 4);
  const c = idx % 4;
  const out = [];

  if (p.type === 'C') {
    for (const [dr, dc] of DIRS) {
      let nr = r + dr;
      let nc = c + dc;
      let jumped = false;
      while (nr >= 0 && nr < 8 && nc >= 0 && nc < 4) {
        const ti = nr * 4 + nc;
        const t = cells[ti];
        if (!jumped) {
          if (!t && !captureOnly) out.push(ti);
          else if (t) jumped = true;
        } else if (t) {
          if (t.faceUp && t.side !== p.side) out.push(ti);
          break;
        }
        nr += dr;
        nc += dc;
      }
    }
    return out;
  }

  for (const [dr, dc] of DIRS) {
    const nr = r + dr;
    const nc = c + dc;
    if (nr < 0 || nr >= 8 || nc < 0 || nc >= 4) continue;
    const ti = nr * 4 + nc;
    const t = cells[ti];
    if (!t) {
      if (!captureOnly) out.push(ti);
    } else if (canBanqiCapture(p, t)) {
      out.push(ti);
    }
  }
  return out;
}

function countSide(cells, side) {
  return cells.filter((p) => p && p.side === side).length;
}

function hasAnyAction(cells, side) {
  for (let i = 0; i < 32; i += 1) {
    const p = cells[i];
    if (!p) continue;
    if (!p.faceUp) return true;
    if (p.side === side && getBanqiMoves(cells, i).length > 0) return true;
  }
  return false;
}

function pickAiBanqiAction(cells, side, chainIdx) {
  if (chainIdx >= 0) {
    const caps = getBanqiMoves(cells, chainIdx, true);
    if (caps.length > 0) return { type: 'move', from: chainIdx, to: caps[0] };
    return { type: 'endChain' };
  }
  const captures = [];
  const moves = [];
  const flips = [];
  for (let i = 0; i < 32; i += 1) {
    const p = cells[i];
    if (!p) continue;
    if (!p.faceUp) { flips.push(i); continue; }
    if (p.side === side) {
      getBanqiMoves(cells, i).forEach((to) => {
        if (cells[to]) captures.push({ from: i, to, val: BANQI_RANK[cells[to].type] || 1 });
        else moves.push({ from: i, to });
      });
    }
  }
  if (captures.length > 0) {
    captures.sort((a, b) => b.val - a.val);
    return { type: 'move', from: captures[0].from, to: captures[0].to };
  }
  if (flips.length > 0) {
    return { type: 'flip', idx: flips[Math.floor(Math.random() * flips.length)] };
  }
  if (moves.length > 0) {
    const m = moves[Math.floor(Math.random() * moves.length)];
    return { type: 'move', from: m.from, to: m.to };
  }
  return null;
}

export function createInitialBanqiPvpState(room) {
  const seats = roomService.getSeatsArray(room).filter(Boolean).slice(0, 2);
  return {
    order: [seats[0]?.uid || '', seats[1]?.uid || ''],
    sides: {}, // uid -> 'r' | 'b'（首翻決定）
    turnIdx: 0,
    cells: packCells(makeCells()),
    allowChain: true,
    useFiftyRule: true,
    noCaptureSteps: 0,
    chainIdx: -1,
    lastIdx: -1,
    winnerUid: null,
    draw: false,
    turnDeadline: Date.now() + TURN_SEC * 1000,
    log: '翻開第一顆暗棋決定紅／黑陣營！'
  };
}

export function mountBanqi(container, opts = {}) {
  const mode = opts.mode === 'pvp' ? 'pvp' : 'solo';
  const ante = Math.max(100, Number(opts.ante) || 500);
  const myUid = opts.myUid || roomService.getMyUid();
  let curRoom = opts.room || null;
  const onFinish = opts.onFinish;
  const onBack = opts.onBack || opts.onLeave;

  let alive = true;
  let cells = mode === 'pvp' && curRoom?.gameState ? unpackCells(curRoom.gameState.cells) : makeCells();
  let sides = mode === 'pvp' ? { ...(curRoom?.gameState?.sides || {}) } : {};
  let turnIdx = mode === 'pvp' ? (curRoom?.gameState?.turnIdx || 0) : 0; // 0 = player/seat0, 1 = AI/seat1
  let allowChain = true;
  let useFiftyRule = true;
  let noCaptureSteps = 0;
  let chainIdx = -1;
  let selected = -1;
  let legalMoves = [];
  let lastIdx = -1;
  let ended = false;
  let aiTimer = 0;
  let tickTimer = 0;
  let layout = null;
  let lastChatTs = 0;
  const chatTimerRef = { id: 0 };

  if (mode === 'solo') {
    if (!wallet.debit(ante, true)) showToast(`籌碼不足 $${fmt(ante)}`, 'error');
  }

  const orderUids = () => (mode === 'pvp' ? (curRoom?.gameState?.order || []) : ['solo_me', 'solo_ai']);
  const currentUid = () => orderUids()[turnIdx] || '';
  const myId = () => (mode === 'pvp' ? myUid : 'solo_me');
  const isHost = () => mode === 'solo' || curRoom?.hostUid === myUid;

  container.innerHTML = `
    <div class="xq-stage" id="xq-banqi-stage">
      <div class="xq-top-bar">
        <button type="button" class="xq-btn-sm" id="xq-bq-back">🔙 返回</button>
        <div class="xq-turn-banner" id="xq-bq-banner">翻開第一顆定陣營</div>
        <div style="display:flex;align-items:center;gap:4px;flex-shrink:0;">
          <button type="button" class="gh-entry-btn" id="xq-bq-hist-btn" aria-label="遊玩紀錄">📜 紀錄</button>
          <span class="xq-timer-pill" id="xq-bq-timer">${mode === 'pvp' ? `⏱ ${TURN_SEC}s` : `0/50`}</span>
        </div>
      </div>
      <div class="xq-bq-opts">
        <button type="button" class="xq-opt-pill ${allowChain ? 'on' : ''}" id="xq-bq-chain">🔥 允許連吃</button>
        <button type="button" class="xq-opt-pill ${useFiftyRule ? 'on' : ''}" id="xq-bq-fifty">⏱️ 50步判和</button>
        <span class="xq-bq-cnt" id="xq-bq-cnt">紅16 : 黑16</span>
      </div>
      <div class="xq-board-wrap xq-banqi-wrap" id="xq-bq-wrap">
        <canvas class="xq-board-canvas" id="xq-bq-canvas"></canvas>
      </div>
      <div class="xq-log" id="xq-bq-log">點選暗棋翻開，或點選己方明棋走子／吃子！</div>
      ${mode === 'pvp' ? buildQuickChatHtml() : ''}
      <div class="xq-dock">
        <button type="button" class="xq-act-btn gold" id="xq-bq-endchain" style="display:none;">⏭️ 結束連吃</button>
        <button type="button" class="xq-act-btn" id="xq-bq-resign">🏳️ 認輸</button>
        ${mode === 'solo' ? '<button type="button" class="xq-act-btn gold" id="xq-bq-restart">↺ 新局</button>' : ''}
      </div>
    </div>
  `;

  const stageEl = container.querySelector('#xq-banqi-stage');
  const wrapEl = container.querySelector('#xq-bq-wrap');
  const canvas = container.querySelector('#xq-bq-canvas');
  const ctx = canvas.getContext('2d');
  const bannerEl = container.querySelector('#xq-bq-banner');
  const timerEl = container.querySelector('#xq-bq-timer');
  const cntEl = container.querySelector('#xq-bq-cnt');
  const logEl = container.querySelector('#xq-bq-log');
  const endChainBtn = container.querySelector('#xq-bq-endchain');

  const fitAndDraw = () => {
    if (!alive || !wrapEl || !canvas) return;
    const rect = wrapEl.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    layout = drawBanqi4x8Board(ctx, rect.width, rect.height, cells, { selected, legalMoves, lastIdx });
  };

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fitAndDraw) : null;
  ro?.observe(wrapEl);
  window.addEventListener('resize', fitAndDraw);

  const updateHud = () => {
    const rCnt = countSide(cells, 'r');
    const bCnt = countSide(cells, 'b');
    if (cntEl) cntEl.textContent = `紅${rCnt} : 黑${bCnt}`;
    if (endChainBtn) {
      endChainBtn.style.display = (chainIdx >= 0 && currentUid() === myId() && !ended) ? 'inline-flex' : 'none';
    }
    if (bannerEl) {
      if (ended) bannerEl.textContent = '對局結束';
      else {
        const mySide = sides[myId()];
        const curSide = sides[currentUid()];
        const sideLabel = curSide === 'r' ? '紅方' : curSide === 'b' ? '黑方' : '首翻';
        bannerEl.textContent = `${sideLabel}回合${currentUid() === myId() ? '（你）' : ''}${mySide ? ` · 你=${mySide === 'r' ? '紅' : '黑'}` : ''}`;
      }
    }
    if (timerEl) {
      if (mode === 'pvp' && curRoom?.gameState) {
        const rem = Math.max(0, Math.ceil(((curRoom.gameState.turnDeadline || Date.now()) - Date.now()) / 1000));
        timerEl.textContent = ended ? '結束' : `⏱ ${rem}s｜${noCaptureSteps}/50`;
      } else {
        timerEl.textContent = `無吃 ${noCaptureSteps}/50`;
      }
    }
  };

  let recordedEnd = false;
  const finishMatch = (winUid, isDraw, reason) => {
    ended = true;
    selected = -1;
    legalMoves = [];
    chainIdx = -1;
    if (logEl) logEl.textContent = reason;
    updateHud();
    fitAndDraw();

    if (!recordedEnd) {
      recordedEnd = true;
      const iWon = !isDraw && winUid === myId();
      recordGameRound({
        gameId: 'banqi',
        mode: mode === 'solo' ? '單人' : '多人對戰',
        bet: ante,
        payout: isDraw ? ante : (iWon ? ante * 2 : 0),
        net: isDraw ? 0 : (iWon ? ante : -ante),
        resultBadge: isDraw ? '和棋' : (iWon ? '勝・吃光絕殺' : '敗・惜敗'),
        detailText: `${mode === 'solo' ? '對手：暗棋 AI' : '連線對戰'}｜${reason}｜無吃步 ${noCaptureSteps}/50`,
        isWin: iWon
      });
    }

    if (mode === 'solo') {
      if (isDraw) {
        wallet.credit(ante, false);
        showToast(`${reason} 退還底注 $${fmt(ante)}`, 'info');
      } else if (winUid === 'solo_me') {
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
      const rankings = seats.map((s) => ({
        uid: s.uid,
        nickname: s.nickname,
        avatar: s.avatar,
        isAI: Boolean(s.isAI),
        score: isDraw ? 50 : (s.uid === winUid ? 100 : 0),
        extra: isDraw ? '和棋' : (s.uid === winUid ? reason : '惜敗')
      }));
      onFinish?.(rankings);
    }
  };

  const syncOrCheckEnd = async (logText, nextTurnIdx, nextNoCap, nextChainIdx, winUid = null, isDraw = false) => {
    turnIdx = nextTurnIdx;
    noCaptureSteps = nextNoCap;
    chainIdx = nextChainIdx;
    if (logEl) logEl.textContent = logText;

    if (mode === 'solo') {
      updateHud();
      fitAndDraw();
      if (winUid || isDraw) finishMatch(winUid, isDraw, logText);
      else if (turnIdx === 1) scheduleAi();
      return;
    }

    await roomService.updateGameState(curRoom.code, {
      ...(curRoom.gameState || {}),
      sides,
      turnIdx,
      cells: packCells(cells),
      allowChain,
      useFiftyRule,
      noCaptureSteps,
      chainIdx,
      lastIdx,
      winnerUid: winUid,
      draw: isDraw,
      turnDeadline: Date.now() + TURN_SEC * 1000,
      log: logText
    }, true);
    if (winUid || isDraw) finishMatch(winUid, isDraw, logText);
  };

  const checkOutcomeAfter = (actorUid, nextIdx, nextNoCap) => {
    const oppUid = orderUids()[nextIdx];
    const oppS = sides[oppUid];
    if (oppS && countSide(cells, oppS) === 0) return { winUid: actorUid, isDraw: false, msg: '🎉 吃光敵棋，獲得完勝！' };
    if (oppS && !hasAnyAction(cells, oppS)) return { winUid: actorUid, isDraw: false, msg: '🎉 對手無子可動，勝出！' };
    if (useFiftyRule && nextNoCap >= 50) return { winUid: null, isDraw: true, msg: '⏱️ 連續 50 步無吃子，判和！' };
    return null;
  };

  const doFlip = async (idx) => {
    const p = cells[idx];
    if (!p || p.faceUp || ended) return;
    p.faceUp = true;
    lastIdx = idx;
    const actor = currentUid();
    if (!sides[actor]) {
      const opp = orderUids()[turnIdx === 0 ? 1 : 0];
      sides = { [actor]: p.side, [opp]: oppSide(p.side) };
    }
    audio.chessClack();
    const nextIdx = turnIdx === 0 ? 1 : 0;
    const nextNoCap = noCaptureSteps + 1;
    selected = -1;
    legalMoves = [];
    const end = checkOutcomeAfter(actor, nextIdx, nextNoCap);
    const msg = end ? end.msg : `翻開【${pieceChar(p)}】（${p.side === 'r' ? '紅' : '黑'}）`;
    await syncOrCheckEnd(msg, nextIdx, nextNoCap, -1, end?.winUid || null, end?.isDraw || false);
  };

  const doMove = async (from, to) => {
    const p = cells[from];
    if (!p || ended) return;
    const captured = cells[to];
    cells[to] = p;
    cells[from] = null;
    lastIdx = to;
    selected = -1;
    legalMoves = [];
    const actor = currentUid();
    const nextNoCap = captured ? 0 : noCaptureSteps + 1;
    if (captured) audio.chessCapture();
    else audio.chessClack();

    if (captured && allowChain && getBanqiMoves(cells, to, true).length > 0) {
      const endNow = checkOutcomeAfter(actor, turnIdx === 0 ? 1 : 0, 0);
      if (!endNow) {
        selected = to;
        legalMoves = getBanqiMoves(cells, to, true);
        await syncOrCheckEnd(`🔥 【${pieceChar(p)}】吃【${pieceChar(captured)}】，可連吃！`, turnIdx, 0, to);
        return;
      }
    }

    const nextIdx = turnIdx === 0 ? 1 : 0;
    const end = checkOutcomeAfter(actor, nextIdx, nextNoCap);
    const msg = end ? end.msg : `【${pieceChar(p)}】${captured ? `吃掉【${pieceChar(captured)}】！` : '移動'}`;
    await syncOrCheckEnd(msg, nextIdx, nextNoCap, -1, end?.winUid || null, end?.isDraw || false);
  };

  const scheduleAi = () => {
    if (aiTimer) { window.clearTimeout(aiTimer); aiTimer = 0; }
    if (!alive || ended) return;
    const curU = currentUid();
    const isAiTurn = mode === 'solo'
      ? turnIdx === 1
      : (() => {
        if (!isHost()) return false;
        const seat = roomService.getSeatsArray(curRoom).find((s) => s?.uid === curU);
        return !seat || seat.isAI || seat.connected === false;
      })();

    if (isAiTurn) {
      aiTimer = window.setTimeout(() => {
        if (!alive || ended) return;
        const act = pickAiBanqiAction(cells, sides[curU], chainIdx);
        if (!act) { finishMatch(orderUids()[turnIdx === 0 ? 1 : 0], false, '無子可動！'); return; }
        if (act.type === 'flip') doFlip(act.idx);
        else if (act.type === 'move') doMove(act.from, act.to);
        else syncOrCheckEnd('結束連吃，換手', turnIdx === 0 ? 1 : 0, noCaptureSteps, -1);
      }, 650);
    } else if (mode === 'pvp' && isHost() && curRoom?.gameState) {
      const rem = Math.max(0, (curRoom.gameState.turnDeadline || Date.now()) - Date.now());
      aiTimer = window.setTimeout(() => {
        if (!alive || ended || currentUid() !== curU) return;
        const act = pickAiBanqiAction(cells, sides[curU], chainIdx);
        if (act?.type === 'flip') doFlip(act.idx);
        else if (act?.type === 'move') doMove(act.from, act.to);
        else syncOrCheckEnd('超時換手', turnIdx === 0 ? 1 : 0, noCaptureSteps, -1);
      }, rem + 200);
    }
  };

  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (ended || !layout || currentUid() !== myId()) return;
    const rect = canvas.getBoundingClientRect();
    const idx = hitTestBanqi4x8(layout, e.clientX - rect.left, e.clientY - rect.top);
    if (idx < 0) return;

    if (chainIdx >= 0) {
      if (legalMoves.includes(idx)) doMove(chainIdx, idx);
      return;
    }

    const p = cells[idx];
    if (selected >= 0 && legalMoves.includes(idx)) {
      doMove(selected, idx);
      return;
    }
    if (p && !p.faceUp) {
      doFlip(idx);
      return;
    }
    if (p && p.faceUp && p.side === sides[myId()]) {
      selected = idx;
      legalMoves = getBanqiMoves(cells, idx);
      audio.btn();
      fitAndDraw();
    } else {
      selected = -1;
      legalMoves = [];
      fitAndDraw();
    }
  });
  canvas.addEventListener('pointercancel', () => {});

  container.querySelector('#xq-bq-back')?.addEventListener('click', () => { audio.btn(); onBack?.(); });
  container.querySelector('#xq-bq-hist-btn')?.addEventListener('click', () => {
    audio.btn();
    openGameHistoryModal(document.querySelector('#app-shell') || container, { gameId: 'banqi' });
  });
  container.querySelector('#xq-bq-chain')?.addEventListener('click', (e) => {
    if (mode === 'pvp' && !isHost()) return;
    allowChain = !allowChain;
    e.currentTarget.classList.toggle('on', allowChain);
    audio.btn();
  });
  container.querySelector('#xq-bq-fifty')?.addEventListener('click', (e) => {
    if (mode === 'pvp' && !isHost()) return;
    useFiftyRule = !useFiftyRule;
    e.currentTarget.classList.toggle('on', useFiftyRule);
    audio.btn();
  });
  endChainBtn?.addEventListener('click', () => {
    if (chainIdx < 0 || currentUid() !== myId()) return;
    audio.btn();
    syncOrCheckEnd('結束連吃，換手', turnIdx === 0 ? 1 : 0, noCaptureSteps, -1);
  });
  container.querySelector('#xq-bq-resign')?.addEventListener('click', () => {
    if (ended) return;
    audio.btn();
    const oppUid = orderUids()[orderUids()[0] === myId() ? 1 : 0];
    finishMatch(oppUid, false, '認輸結算');
  });
  container.querySelector('#xq-bq-restart')?.addEventListener('click', () => {
    if (mode !== 'solo') return;
    if (!wallet.debit(ante, true)) { showToast(`籌碼不足 $${fmt(ante)}`, 'error'); return; }
    audio.chessClack();
    recordedEnd = false;
    cells = makeCells();
    sides = {};
    turnIdx = 0;
    noCaptureSteps = 0;
    chainIdx = -1;
    selected = -1;
    legalMoves = [];
    lastIdx = -1;
    ended = false;
    if (logEl) logEl.textContent = '新局開始！翻開第一顆定陣營。';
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
        cells = unpackCells(gs.cells);
        sides = gs.sides || {};
        turnIdx = gs.turnIdx || 0;
        allowChain = gs.allowChain !== false;
        useFiftyRule = gs.useFiftyRule !== false;
        noCaptureSteps = gs.noCaptureSteps || 0;
        chainIdx = gs.chainIdx != null ? gs.chainIdx : -1;
        lastIdx = gs.lastIdx != null ? gs.lastIdx : -1;
        ended = Boolean(gs.winnerUid || gs.draw);
        if (chainIdx >= 0 && currentUid() === myId()) {
          selected = chainIdx;
          legalMoves = getBanqiMoves(cells, chainIdx, true);
        }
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
