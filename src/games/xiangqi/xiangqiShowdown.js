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
  pieceHtml,
  buildQuickChatHtml,
  bindQuickChat,
  showChatBubble,
  esc
} from './xiangqiCore.js';

const TURN_SEC = 30;

export function evaluateShowdownHand(cards) {
  const arr = [...(cards || [])];
  if (arr.length < 3) return { rank: 0, score: 0, label: '空牌' };
  const ranks = arr.map((p) => BANQI_RANK[p.type] || 1).sort((a, b) => b - a);
  const rankSum = ranks[0] * 100 + ranks[1] * 10 + ranks[2];
  const hasRedK = arr.some((p) => p.side === 'r' && p.type === 'K');
  const hasBlkK = arr.some((p) => p.side === 'b' && p.type === 'K');

  if (hasRedK && hasBlkK) {
    return { rank: 5, score: 50000 + rankSum, label: '👑 將帥至尊' };
  }
  const sameSide = arr.every((p) => p.side === arr[0].side);
  const types = new Set(arr.map((p) => p.type));
  if (sameSide && types.size === 3 && ((types.has('K') && types.has('A') && types.has('E')) || (types.has('R') && types.has('H') && types.has('C')))) {
    return { rank: 4, score: 40000 + rankSum, label: '🔥 同色順子' };
  }
  if (arr.every((p) => p.type === 'P')) {
    return { rank: 3, score: 30000 + rankSum, label: '💎 兵卒三條' };
  }
  if (types.size === 2 || (arr[0].type === arr[1].type && arr[0].side === arr[1].side) || (arr[1].type === arr[2].type && arr[1].side === arr[2].side) || (arr[0].type === arr[2].type && arr[0].side === arr[2].side)) {
    const pairBonus = (arr.some((a, i) => arr.some((b, j) => i !== j && a.type === b.type && a.side === b.side))) ? 2000 : 0;
    return { rank: 2, score: 20000 + pairBonus + rankSum, label: '✨ 對子' };
  }
  return { rank: 1, score: 10000 + rankSum, label: `品級 ${ranks[0] + ranks[1] + ranks[2]}` };
}

function makeSeatsList(room, soloCount = 4) {
  if (room) return roomService.getSeatsArray(room).filter(Boolean).slice(0, 4);
  const all = [
    { uid: 'solo_me', nickname: '你', avatar: '😎', isAI: false },
    { uid: 'ai_1', nickname: '🤖 澳門小開', avatar: '😎', isAI: true },
    { uid: 'ai_2', nickname: '🤖 夜市雀神', avatar: '🀄', isAI: true },
    { uid: 'ai_3', nickname: '🤖 三峽賭聖', avatar: '🥟', isAI: true }
  ];
  return all.slice(0, soloCount);
}

function makeState(seats, ante) {
  const deck = createFullDeck32(true);
  const hands = {};
  const status = {}; // 'wait' | 'seen' | 'call' | 'raise' | 'fold'
  const contrib = {};
  seats.forEach((s) => {
    hands[s.uid] = deck.splice(0, 3);
    status[s.uid] = 'wait';
    contrib[s.uid] = ante;
  });
  return {
    order: seats.map((s) => s.uid),
    hands,
    status,
    contrib,
    pot: seats.length * ante,
    ante,
    turnIdx: 0,
    phase: 'bet', // 'bet' | 'reveal'
    winnerUid: null,
    turnDeadline: Date.now() + TURN_SEC * 1000,
    log: '三張暗棋發牌完成！可先看牌再決定跟注、加注或棄牌。'
  };
}

export function createInitialShowdownState(room) {
  return makeState(makeSeatsList(room), room.ante || 500);
}

export function mountXiangqiShowdown(container, opts = {}) {
  const mode = opts.mode === 'pvp' ? 'pvp' : 'solo';
  const ante = Math.max(100, Number(opts.ante) || 500);
  const myUid = mode === 'pvp' ? (opts.myUid || roomService.getMyUid()) : 'solo_me';
  let curRoom = opts.room || null;
  const onFinish = opts.onFinish;
  const onBack = opts.onBack || opts.onLeave;

  let alive = true;
  let seats = makeSeatsList(mode === 'pvp' ? curRoom : null, 4);
  let gs = mode === 'pvp' && curRoom?.gameState ? curRoom.gameState : makeState(seats, ante);
  let aiTimer = 0;
  let tickTimer = 0;
  let lastChatTs = 0;
  const chatTimerRef = { id: 0 };

  if (mode === 'solo') {
    if (!wallet.debit(ante, true)) showToast(`籌碼不足 $${fmt(ante)}`, 'error');
  }
  const isHost = () => mode === 'solo' || curRoom?.hostUid === myUid;

  container.innerHTML = `<div class="xq-stage" id="xq-sd-root"></div>`;
  const root = container.querySelector('#xq-sd-root');

  const pushState = async (next) => {
    gs = next;
    if (mode === 'solo') { render(); scheduleAi(); }
    else await roomService.updateGameState(curRoom.code, next, true);
  };

  const revealAndFinish = async () => {
    const aliveSeats = seats.filter((s) => gs.status?.[s.uid] !== 'fold');
    const pool = aliveSeats.length > 0 ? aliveSeats : seats;
    const scored = pool.map((s) => ({ seat: s, ev: evaluateShowdownHand(gs.hands?.[s.uid]) }))
      .sort((a, b) => b.ev.score - a.ev.score);
    const win = scored[0];
    const msg = `👑 ${win.seat.nickname} 以【${win.ev.label}】獨得獎池 $${fmt(gs.pot)}！`;
    gs = { ...gs, phase: 'reveal', winnerUid: win.seat.uid, log: msg };
    const iWon = win.seat.uid === myUid;
    const myEv = evaluateShowdownHand(gs.hands?.[myUid]);
    recordGameRound({
      gameId: 'xiangqi_showdown',
      mode: mode === 'solo' ? '單人' : '多人對戰',
      bet: ante,
      payout: iWon ? gs.pot : 0,
      net: iWon ? gs.pot - ante : -ante,
      resultBadge: iWon ? `勝・${myEv.label}` : `敗・${myEv.label}`,
      detailText: `我的牌型：${myEv.label}｜${msg}`,
      isWin: iWon
    });

    if (mode === 'solo') {
      if (win.seat.uid === 'solo_me') {
        wallet.credit(gs.pot, true);
        audio.bigWin();
        fx.goldenRain(38);
        showToast(`${msg}`, 'gold');
      } else {
        audio.lose();
        showToast(msg, 'error');
      }
      render();
      return;
    }

    await roomService.updateGameState(curRoom.code, gs, true);
    if (isHost()) {
      onFinish?.(seats.map((s) => {
        const ev = evaluateShowdownHand(gs.hands?.[s.uid]);
        const folded = gs.status?.[s.uid] === 'fold';
        return {
          uid: s.uid,
          nickname: s.nickname,
          avatar: s.avatar,
          isAI: Boolean(s.isAI),
          score: folded ? -1 : ev.score,
          extra: folded ? '已棄牌' : ev.label
        };
      }));
    }
  };

  const advanceAction = async (uid, action) => {
    if (gs.phase !== 'bet' || gs.order[gs.turnIdx] !== uid) return;
    const nextStatus = { ...(gs.status || {}) };
    const nextContrib = { ...(gs.contrib || {}) };
    let nextPot = gs.pot || 0;
    const seat = seats.find((s) => s.uid === uid);
    let msg = '';

    if (action === 'fold') {
      nextStatus[uid] = 'fold';
      msg = `🏳️ ${seat?.nickname || '玩家'} 棄牌`;
    } else if (action === 'raise') {
      const add = Math.round(ante * 0.5);
      if (mode === 'solo' && uid === 'solo_me' && !wallet.debit(add, false)) {
        showToast('籌碼不足以加注', 'error');
        return;
      }
      nextContrib[uid] = (nextContrib[uid] || 0) + add;
      nextPot += add;
      nextStatus[uid] = 'raise';
      audio.chip();
      msg = `🔥 ${seat?.nickname || '玩家'} 加注 +$${fmt(add)}！`;
    } else {
      nextStatus[uid] = 'call';
      audio.chessClack();
      msg = `✅ ${seat?.nickname || '玩家'} 跟注`;
    }

    const activeLeft = gs.order.filter((id) => nextStatus[id] !== 'fold');
    const nextTurnIdx = gs.turnIdx + 1;
    gs = { ...gs, status: nextStatus, contrib: nextContrib, pot: nextPot, turnIdx: nextTurnIdx, log: msg, turnDeadline: Date.now() + TURN_SEC * 1000 };

    if (activeLeft.length <= 1 || nextTurnIdx >= gs.order.length) {
      await revealAndFinish();
    } else {
      await pushState(gs);
    }
  };

  const scheduleAi = () => {
    if (aiTimer) { window.clearTimeout(aiTimer); aiTimer = 0; }
    if (!alive || gs.phase !== 'bet' || !isHost()) return;
    const activeUid = gs.order[gs.turnIdx];
    const seat = seats.find((s) => s.uid === activeUid);
    const isAi = !seat || seat.isAI || seat.connected === false;
    if (isAi) {
      aiTimer = window.setTimeout(() => {
        if (!alive || gs.phase !== 'bet') return;
        const ev = evaluateShowdownHand(gs.hands?.[activeUid]);
        const act = ev.rank >= 3 ? 'raise' : (ev.rank >= 2 || Math.random() < 0.72) ? 'call' : 'fold';
        advanceAction(activeUid, act);
      }, 800);
    } else if (mode === 'pvp') {
      const rem = Math.max(0, (gs.turnDeadline || Date.now()) - Date.now());
      aiTimer = window.setTimeout(() => {
        if (!alive || gs.phase !== 'bet' || gs.order[gs.turnIdx] !== activeUid) return;
        advanceAction(activeUid, 'call');
      }, rem + 200);
    }
  };

  const render = () => {
    if (!root) return;
    const activeUid = gs.phase === 'bet' ? gs.order[gs.turnIdx] : null;
    const myTurn = activeUid === myUid;
    const mySeen = gs.status?.[myUid] === 'seen' || gs.phase === 'reveal';
    const remSec = Math.max(0, Math.ceil(((gs.turnDeadline || Date.now()) - Date.now()) / 1000));

    root.innerHTML = `
      <div class="xq-top-bar">
        <button type="button" class="xq-btn-sm" id="xq-sd-back">🔙 返回</button>
        <div class="xq-turn-banner">⚡ 象棋三張 · 獎池 $${fmt(gs.pot)}</div>
        <button type="button" class="gh-entry-btn" id="xq-sd-hist-btn" aria-label="遊玩紀錄">📜 紀錄</button>
      </div>
      <div class="xq-sd-legend">至尊(帥+將) ＞ 同色順 ＞ 兵卒三條 ＞ 對子 ＞ 品級總和</div>
      <div class="xq-sd-grid">
        ${seats.map((s) => {
          const cards = gs.hands?.[s.uid] || [];
          const isMe = s.uid === myUid;
          const st = gs.status?.[s.uid];
          const showFace = gs.phase === 'reveal' || (isMe && mySeen);
          const ev = showFace ? evaluateShowdownHand(cards) : null;
          return `
            <div class="xq-sd-seat ${s.uid === activeUid ? 'active' : ''} ${gs.winnerUid === s.uid ? 'winner' : ''} ${st === 'fold' ? 'fold' : ''}">
              <div class="xq-ms-head"><span>${esc(s.avatar)} ${esc(s.nickname)}</span><small>${st === 'fold' ? '棄牌' : st === 'raise' ? '🔥加注' : st === 'call' ? '跟注' : s.uid === activeUid ? '行動中' : '暗牌'}</small></div>
              <div class="xq-sd-cards">${cards.map((p) => pieceHtml(showFace ? p : { hidden: true }, 'md')).join('')}</div>
              <div class="xq-sd-ev">${ev ? ev.label : '未開牌'}</div>
            </div>
          `;
        }).join('')}
      </div>
      <div class="xq-log">${esc(gs.log || '')}</div>
      ${mode === 'pvp' ? buildQuickChatHtml() : ''}
      <div class="xq-dock">
        <button type="button" class="xq-act-btn" id="xq-sd-peek" ${gs.phase === 'bet' && !mySeen ? '' : 'disabled'}>👁️ 看牌</button>
        <button type="button" class="xq-act-btn" id="xq-sd-fold" ${myTurn ? '' : 'disabled'}>🏳️ 棄牌</button>
        <button type="button" class="xq-act-btn" id="xq-sd-call" ${myTurn ? '' : 'disabled'}>✅ 跟注</button>
        <button type="button" class="xq-act-btn gold" id="xq-sd-raise" ${myTurn ? '' : 'disabled'}>🔥 加注</button>
        ${mode === 'solo' && gs.phase === 'reveal' ? '<button type="button" class="xq-act-btn gold" id="xq-sd-new">↺ 新局</button>' : ''}
      </div>
    `;

    root.querySelector('#xq-sd-hist-btn')?.addEventListener('click', () => {
      audio.btn();
      openGameHistoryModal(document.querySelector('#app-shell') || root, { gameId: 'xiangqi_showdown' });
    });
    root.querySelector('#xq-sd-back')?.addEventListener('click', () => { audio.btn(); onBack?.(); });
    root.querySelector('#xq-sd-peek')?.addEventListener('click', () => {
      audio.chessClack();
      gs = { ...gs, status: { ...(gs.status || {}), [myUid]: 'seen' } };
      render();
    });
    root.querySelector('#xq-sd-fold')?.addEventListener('click', () => advanceAction(myUid, 'fold'));
    root.querySelector('#xq-sd-call')?.addEventListener('click', () => advanceAction(myUid, 'call'));
    root.querySelector('#xq-sd-raise')?.addEventListener('click', () => advanceAction(myUid, 'raise'));
    root.querySelector('#xq-sd-new')?.addEventListener('click', () => {
      if (!wallet.debit(ante, true)) { showToast(`籌碼不足 $${fmt(ante)}`, 'error'); return; }
      gs = makeState(seats, ante);
      render();
      scheduleAi();
    });
    if (mode === 'pvp' && curRoom?.code) bindQuickChat(root, curRoom.code);
  };

  const tick = () => {
    if (!alive) return;
    if (mode === 'pvp' && gs.phase === 'bet') {
      const t = root?.querySelector('.xq-timer-pill');
      if (t) t.textContent = `⏱ ${Math.max(0, Math.ceil(((gs.turnDeadline || Date.now()) - Date.now()) / 1000))}s`;
    }
    tickTimer = window.setTimeout(tick, 500);
  };

  render();
  tick();
  scheduleAi();

  return {
    update(nextRoom) {
      if (!nextRoom || mode !== 'pvp') return;
      curRoom = nextRoom;
      seats = makeSeatsList(nextRoom);
      if (nextRoom.gameState) {
        gs = nextRoom.gameState;
        render();
        scheduleAi();
      }
      const chat = nextRoom.feed?.chat;
      if (chat && chat.ts > lastChatTs) {
        lastChatTs = chat.ts;
        showChatBubble(root, chat, chatTimerRef);
      }
    },
    unmount() {
      alive = false;
      if (aiTimer) window.clearTimeout(aiTimer);
      if (tickTimer) window.clearTimeout(tickTimer);
      if (chatTimerRef.id) window.clearTimeout(chatTimerRef.id);
    }
  };
}
