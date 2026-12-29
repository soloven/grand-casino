import { audio } from '../../core/audio.js';
import { roomService } from '../../core/roomService.js';
import { recordGameRound } from '../../core/gameHistory.js';
import { openGameHistoryModal } from '../../ui/historyModal.js';

const SUITS = [
  { sym: '♠', red: false },
  { sym: '♥', red: true },
  { sym: '♦', red: true },
  { sym: '♣', red: false }
];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const TURN_SEC = 15;

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function makeDeck() {
  const deck = [];
  for (let d = 0; d < 2; d += 1) {
    for (const s of SUITS) {
      for (const r of RANKS) deck.push({ r, s: s.sym, red: s.red });
    }
  }
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function handVal(cards) {
  let sum = 0;
  let aces = 0;
  for (const c of (cards || [])) {
    if (c.r === 'A') { sum += 11; aces += 1; }
    else if (c.r === 'J' || c.r === 'Q' || c.r === 'K') sum += 10;
    else sum += Number(c.r);
  }
  while (sum > 21 && aces > 0) { sum -= 10; aces -= 1; }
  return sum;
}

export function createInitialBlackjackState(room) {
  const seats = roomService.getSeatsArray(room).filter(Boolean);
  const deck = makeDeck();
  const hands = {};
  const status = {};
  seats.forEach((s) => {
    hands[s.uid] = [deck.pop(), deck.pop()];
    status[s.uid] = handVal(hands[s.uid]) === 21 ? 'bj' : 'playing';
  });
  let turnIdx = 0;
  while (turnIdx < seats.length && status[seats[turnIdx].uid] !== 'playing') turnIdx += 1;
  return {
    deck,
    order: seats.map((s) => s.uid),
    hands,
    status,
    turnIdx,
    phase: turnIdx >= seats.length ? 'reveal' : 'playing',
    turnDeadline: Date.now() + TURN_SEC * 1000,
    log: '發牌完成！輪流要牌或停牌，最接近 21 點者獲勝。'
  };
}

export function mountBlackjackPvp(container, { room: initRoom, myUid, onFinish, onLeave }) {
  let alive = true;
  let curRoom = initRoom;
  let aiTimer = 0;
  let tickTimer = 0;
  let finishTimer = 0;
  let busy = false;

  container.innerHTML = `<div class="pvp-arena-bj" id="pvp-bj-root"></div>`;
  const root = container.querySelector('#pvp-bj-root');

  const isHost = () => curRoom.hostUid === myUid;

  const advanceTurn = async (gs, nextHands, nextStatus, logText) => {
    let idx = gs.turnIdx;
    while (idx < gs.order.length && nextStatus[gs.order[idx]] !== 'playing') idx += 1;
    if (idx >= gs.order.length) {
      await roomService.updateGameState(curRoom.code, {
        ...gs,
        hands: nextHands,
        status: nextStatus,
        turnIdx: idx,
        phase: 'reveal',
        turnDeadline: Date.now() + 2500,
        log: logText || '全員結束行動！攤牌結算中…'
      }, true);
    } else {
      await roomService.updateGameState(curRoom.code, {
        ...gs,
        hands: nextHands,
        status: nextStatus,
        turnIdx: idx,
        phase: 'playing',
        turnDeadline: Date.now() + TURN_SEC * 1000,
        log: logText || gs.log
      }, true);
    }
  };

  const doHit = async (uid) => {
    if (busy || !curRoom.gameState) return;
    const gs = curRoom.gameState;
    if (gs.phase !== 'playing' || gs.order[gs.turnIdx] !== uid) return;
    busy = true;
    const deck = [...(gs.deck || [])];
    if (deck.length === 0) deck.push(...makeDeck());
    const card = deck.pop();
    const h = [...(gs.hands[uid] || []), card];
    const nextHands = { ...gs.hands, [uid]: h };
    const nextStatus = { ...gs.status };
    const v = handVal(h);
    const seat = roomService.getSeatsArray(curRoom).find((s) => s?.uid === uid);
    let msg = `${seat?.nickname || '玩家'} 要牌 (${v} 點)`;
    if (v > 21) { nextStatus[uid] = 'bust'; msg = `💥 ${seat?.nickname || '玩家'} 爆牌 (${v} 點)！`; }
    else if (v === 21) { nextStatus[uid] = 'stand'; msg = `👑 ${seat?.nickname || '玩家'} 剛好 21 點！`; }
    audio.cardDeal();
    await advanceTurn({ ...gs, deck }, nextHands, nextStatus, msg);
    busy = false;
  };

  const doStand = async (uid, auto = false) => {
    if (busy || !curRoom.gameState) return;
    const gs = curRoom.gameState;
    if (gs.phase !== 'playing' || gs.order[gs.turnIdx] !== uid) return;
    busy = true;
    const nextStatus = { ...gs.status, [uid]: 'stand' };
    const seat = roomService.getSeatsArray(curRoom).find((s) => s?.uid === uid);
    const v = handVal(gs.hands[uid]);
    audio.btn();
    await advanceTurn(gs, gs.hands, nextStatus, `${auto ? '⏰ ' : '✋ '}${seat?.nickname || '玩家'} 停牌 (${v} 點)`);
    busy = false;
  };

  const scheduleAiOrTimeout = () => {
    if (aiTimer) { window.clearTimeout(aiTimer); aiTimer = 0; }
    if (!alive || !curRoom.gameState || curRoom.status !== 'playing') return;
    const gs = curRoom.gameState;
    if (gs.phase === 'reveal') {
      if (isHost() && !finishTimer) {
        finishTimer = window.setTimeout(() => {
          if (!alive || curRoom.status !== 'playing') return;
          const seats = roomService.getSeatsArray(curRoom).filter(Boolean);
          const rankings = seats.map((s) => {
            const cards = gs.hands[s.uid] || [];
            const val = handVal(cards);
            const isBj = val === 21 && cards.length === 2;
            const score = val > 21 ? -100 + (30 - val) : (isBj ? 2100 : val * 100);
            return {
              uid: s.uid,
              nickname: s.nickname,
              avatar: s.avatar,
              isAI: Boolean(s.isAI),
              score,
              extra: val > 21 ? `爆牌 (${val})` : isBj ? 'Blackjack 21!' : `${val} 點`
            };
          });
          const sortedRank = [...rankings].sort((a, b) => b.score - a.score);
          const myRank = sortedRank.find((r) => r.uid === myUid);
          const ante = Number(curRoom.ante || curRoom.bet || 0);
          const iWon = sortedRank[0]?.uid === myUid;
          recordGameRound({
            gameId: 'blackjack',
            mode: '多人對戰',
            bet: ante,
            payout: iWon ? ante * seats.length : 0,
            net: iWon ? ante * (seats.length - 1) : -ante,
            resultBadge: iWon ? `連線勝・${myRank?.extra || ''}` : `連線敗・${myRank?.extra || ''}`,
            detailText: `房間 ${curRoom.code || ''}｜冠軍 ${sortedRank[0]?.nickname || ''} (${sortedRank[0]?.extra || ''})`,
            isWin: iWon
          });
          onFinish(rankings);
        }, 2000);
      }
      return;
    }

    const activeUid = gs.order?.[gs.turnIdx];
    const activeSeat = roomService.getSeatsArray(curRoom).find((s) => s?.uid === activeUid);
    if (!activeSeat || !isHost()) return;

    if (activeSeat.isAI) {
      aiTimer = window.setTimeout(() => {
        if (!alive || curRoom.status !== 'playing') return;
        const val = handVal(curRoom.gameState?.hands?.[activeUid]);
        if (val < 16) doHit(activeUid);
        else doStand(activeUid, false);
      }, 900);
    } else {
      const rem = Math.max(0, (gs.turnDeadline || Date.now()) - Date.now());
      aiTimer = window.setTimeout(() => {
        if (!alive || curRoom.status !== 'playing') return;
        if (curRoom.gameState?.order?.[curRoom.gameState.turnIdx] === activeUid) {
          doStand(activeUid, true);
        }
      }, rem + 150);
    }
  };

  const renderCard = (c, hide = false) => {
    if (hide) return '<span class="pvp-card back">?</span>';
    return `<span class="pvp-card ${c.red ? 'red' : ''}">${c.r}${c.s}</span>`;
  };

  const render = () => {
    if (!root || !curRoom.gameState) return;
    const gs = curRoom.gameState;
    const seats = roomService.getSeatsArray(curRoom).filter(Boolean);
    const activeUid = gs.phase === 'playing' ? gs.order[gs.turnIdx] : null;
    const isMyTurn = activeUid === myUid && gs.phase === 'playing';
    const remSec = Math.max(0, Math.ceil(((gs.turnDeadline || Date.now()) - Date.now()) / 1000));

    root.innerHTML = `
      <div class="pvp-bj-top">
        <span class="pvp-bj-title">🃏 真人 21 點同桌 PK</span>
        <div style="display:flex;align-items:center;gap:4px;">
          <button type="button" class="gh-entry-btn" id="pvp-bj-hist-btn" aria-label="遊玩紀錄">📜 紀錄</button>
          <span class="pvp-turn-pill">${gs.phase === 'reveal' ? '攤牌結算中！' : `⏱ ${remSec}s`}</span>
          <button type="button" class="pvp-th-exit" id="pvp-bj-exit" aria-label="退出對戰">✕</button>
        </div>
      </div>
      <div class="pvp-bj-log">${esc(gs.log || '')}</div>
      <div class="pvp-bj-grid">
        ${seats.map((s) => {
          const h = gs.hands[s.uid] || [];
          const st = gs.status[s.uid];
          const val = handVal(h);
          const isMe = s.uid === myUid;
          const showAll = isMe || gs.phase === 'reveal' || st === 'bust';
          const tag = st === 'bj' ? '👑 BJ!' : st === 'bust' ? '💥 爆牌' : st === 'stand' ? '✋ 停牌' : s.uid === activeUid ? '⚡ 行動中' : '等待';
          return `
            <div class="pvp-bj-seat ${s.uid === activeUid ? 'active' : ''} ${isMe ? 'me' : ''}">
              <div class="pvp-bj-head">
                <span>${esc(s.avatar)} ${esc(s.nickname)}</span>
                <span class="pvp-bj-tag">${tag}</span>
              </div>
              <div class="pvp-bj-cards">${h.map((c, idx) => renderCard(c, !showAll && idx === 0)).join('')}</div>
              <div class="pvp-bj-pts">${showAll ? `${val} 點` : '暗牌 + ?'}</div>
            </div>
          `;
        }).join('')}
      </div>
      <div class="pvp-bj-actions">
        <button type="button" class="btn-emerald" id="pvp-bj-hit" ${isMyTurn ? '' : 'disabled'}>🃏 要牌 (Hit)</button>
        <button type="button" class="btn-gold" id="pvp-bj-stand" ${isMyTurn ? '' : 'disabled'}>✋ 停牌 (Stand)</button>
      </div>
    `;

    root.querySelector('#pvp-bj-hist-btn')?.addEventListener('click', () => {
      audio.btn();
      openGameHistoryModal(document.querySelector('#app-shell') || root, { gameId: 'blackjack' });
    });
    root.querySelector('#pvp-bj-exit')?.addEventListener('click', () => onLeave?.());
    root.querySelector('#pvp-bj-hit')?.addEventListener('click', () => doHit(myUid));
    root.querySelector('#pvp-bj-stand')?.addEventListener('click', () => doStand(myUid, false));
  };

  const scheduleTick = () => {
    if (!alive) return;
    render();
    tickTimer = window.setTimeout(scheduleTick, 500);
  };

  render();
  scheduleTick();
  scheduleAiOrTimeout();

  return {
    update(nextRoom) {
      if (!nextRoom) return;
      curRoom = nextRoom;
      render();
      scheduleAiOrTimeout();
    },
    unmount() {
      alive = false;
      if (aiTimer) window.clearTimeout(aiTimer);
      if (tickTimer) window.clearTimeout(tickTimer);
      if (finishTimer) window.clearTimeout(finishTimer);
    }
  };
}
