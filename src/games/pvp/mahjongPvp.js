import { audio } from '../../core/audio.js';
import { roomService } from '../../core/roomService.js';
import { renderMahjongTileImg } from '../mahjongTiles.js';
import { recordGameRound } from '../../core/gameHistory.js';
import { openGameHistoryModal } from '../../ui/historyModal.js';

const WAN = ['1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m'];
const HONORS = ['E', 'S', 'W', 'N', 'Z', 'F', 'B'];
const ALL_TYPES = [...WAN, ...HONORS];
const ORDER = Object.fromEntries(ALL_TYPES.map((t, i) => [t, i]));
const CN = { '1m': '一萬', '2m': '二萬', '3m': '三萬', '4m': '四萬', '5m': '五萬', '6m': '六萬', '7m': '七萬', '8m': '八萬', '9m': '九萬', E: '東', S: '南', W: '西', N: '北', Z: '中', F: '發', B: '白' };
const SHORT = { '1m': '一', '2m': '二', '3m': '三', '4m': '四', '5m': '五', '6m': '六', '7m': '七', '8m': '八', '9m': '九', E: '東', S: '南', W: '西', N: '北', Z: '中', F: '發', B: '白' };
const TURN_SEC = 15;

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function sortTiles(arr) {
  return [...(arr || [])].sort((a, b) => (ORDER[a] ?? 99) - (ORDER[b] ?? 99));
}

function makeWall() {
  const wall = [];
  ALL_TYPES.forEach((t) => { for (let i = 0; i < 4; i += 1) wall.push(t); });
  for (let i = wall.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [wall[i], wall[j]] = [wall[j], wall[i]];
  }
  return wall;
}

function canFormMelds(counts) {
  let first = null;
  for (const t of ALL_TYPES) { if ((counts[t] || 0) > 0) { first = t; break; } }
  if (!first) return true;
  if (counts[first] >= 3) {
    counts[first] -= 3;
    if (canFormMelds(counts)) { counts[first] += 3; return true; }
    counts[first] += 3;
  }
  if (first.endsWith('m')) {
    const n = Number(first[0]);
    if (n <= 7) {
      const t2 = `${n + 1}m`;
      const t3 = `${n + 2}m`;
      if ((counts[t2] || 0) > 0 && (counts[t3] || 0) > 0) {
        counts[first] -= 1; counts[t2] -= 1; counts[t3] -= 1;
        if (canFormMelds(counts)) { counts[first] += 1; counts[t2] += 1; counts[t3] += 1; return true; }
        counts[first] += 1; counts[t2] += 1; counts[t3] += 1;
      }
    }
  }
  return false;
}

function isWinningHand(tiles) {
  const counts = {};
  for (const t of (tiles || [])) counts[t] = (counts[t] || 0) + 1;
  for (const t of ALL_TYPES) {
    if ((counts[t] || 0) >= 2) {
      counts[t] -= 2;
      if (canFormMelds(counts)) { counts[t] += 2; return true; }
      counts[t] += 2;
    }
  }
  return false;
}

function countPairs(tiles) {
  const c = {};
  for (const t of (tiles || [])) c[t] = (c[t] || 0) + 1;
  return Object.values(c).filter((n) => n >= 2).length;
}

function pickAiDiscard(hand) {
  const counts = {};
  hand.forEach((t) => { counts[t] = (counts[t] || 0) + 1; });
  // 優先打單張字牌
  for (const t of hand) {
    if (!t.endsWith('m') && counts[t] === 1) return t;
  }
  for (const t of hand) {
    if (counts[t] === 1) return t;
  }
  return hand[hand.length - 1];
}

export function createInitialMahjongState(room) {
  const seats = roomService.getSeatsArray(room).filter(Boolean).slice(0, 2);
  const wall = makeWall();
  const hands = {};
  const melds = {};
  const discards = {};
  seats.forEach((s, idx) => {
    const cnt = idx === 0 ? 14 : 13;
    hands[s.uid] = sortTiles(wall.splice(0, cnt));
    melds[s.uid] = [];
    discards[s.uid] = [];
  });
  return {
    order: seats.map((s) => s.uid),
    wall,
    hands,
    melds,
    discards,
    turnIdx: 0,
    phase: 'play', // 'play' | 'claim'
    pending: null, // { tile, fromIdx, toIdx, canHu, canPong }
    deadline: Date.now() + TURN_SEC * 1000,
    log: '二人快速麻將開局！點選兩次或按「打出」出牌。'
  };
}

export function mountMahjongPvp(container, { room: initRoom, myUid, onFinish, onLeave }) {
  let alive = true;
  let curRoom = initRoom;
  let selectedIdx = -1;
  let aiTimer = 0;
  let tickTimer = 0;
  let busy = false;

  container.innerHTML = `<div class="pvp-arena-mj" id="pvp-mj-root"></div>`;
  const root = container.querySelector('#pvp-mj-root');
  const isHost = () => curRoom.hostUid === myUid;

  const finishMatch = (winnerUid, reason) => {
    const seats = roomService.getSeatsArray(curRoom).filter(Boolean).slice(0, 2);
    const rankings = seats.map((s) => ({
      uid: s.uid,
      nickname: s.nickname,
      avatar: s.avatar,
      isAI: Boolean(s.isAI),
      score: winnerUid === s.uid ? 100 : (winnerUid ? 0 : countPairs(curRoom.gameState?.hands?.[s.uid])),
      extra: winnerUid === s.uid ? reason : (winnerUid ? '惜敗' : `對子 ${countPairs(curRoom.gameState?.hands?.[s.uid])}`)
    }));
    const ante = Number(curRoom.ante || curRoom.bet || 0);
    const iWon = winnerUid === myUid;
    recordGameRound({
      gameId: 'mahjong_pvp',
      mode: '多人對戰',
      bet: ante,
      payout: iWon ? ante * 2 : (!winnerUid ? ante : 0),
      net: iWon ? ante : (!winnerUid ? 0 : -ante),
      resultBadge: iWon ? `勝・${reason}` : (!winnerUid ? '流局' : '連線惜敗'),
      detailText: `房間 ${curRoom.code || ''}｜${reason}`,
      isWin: iWon
    });
    onFinish(rankings);
  };

  const drawFor = async (gs, nextIdx, logText) => {
    const wall = [...(gs.wall || [])];
    if (wall.length === 0) {
      finishMatch(null, '流局');
      return;
    }
    const uid = gs.order[nextIdx];
    const drawn = wall.pop();
    const nextHands = { ...gs.hands, [uid]: sortTiles([...(gs.hands[uid] || []), drawn]) };
    await roomService.updateGameState(curRoom.code, {
      ...gs,
      wall,
      hands: nextHands,
      turnIdx: nextIdx,
      phase: 'play',
      pending: null,
      deadline: Date.now() + TURN_SEC * 1000,
      log: logText
    }, true);
  };

  const discardTile = async (uid, tile) => {
    if (busy || !curRoom.gameState) return;
    const gs = curRoom.gameState;
    if (gs.phase !== 'play' || gs.order[gs.turnIdx] !== uid) return;
    busy = true;
    const myHand = [...(gs.hands[uid] || [])];
    const pos = myHand.indexOf(tile);
    if (pos < 0) { busy = false; return; }
    myHand.splice(pos, 1);
    const nextHands = { ...gs.hands, [uid]: sortTiles(myHand) };
    const nextDiscards = { ...(gs.discards || {}), [uid]: [...(gs.discards?.[uid] || []), tile] };
    const oppIdx = gs.turnIdx === 0 ? 1 : 0;
    const oppUid = gs.order[oppIdx];
    const oppHand = gs.hands[oppUid] || [];
    const canHu = isWinningHand([...oppHand, tile]);
    const canPong = oppHand.filter((x) => x === tile).length >= 2;
    selectedIdx = -1;
    audio.btn();

    if (canHu || canPong) {
      await roomService.updateGameState(curRoom.code, {
        ...gs,
        hands: nextHands,
        discards: nextDiscards,
        phase: 'claim',
        pending: { tile, fromIdx: gs.turnIdx, toIdx: oppIdx, canHu, canPong },
        deadline: Date.now() + 10000,
        log: `打出了【${CN[tile] || tile}】！等待對手決定…`
      }, true);
    } else {
      await drawFor({ ...gs, hands: nextHands, discards: nextDiscards }, oppIdx, `打出【${CN[tile] || tile}】`);
    }
    busy = false;
  };

  const doSelfHu = async (uid) => {
    const gs = curRoom.gameState;
    if (!gs || gs.phase !== 'play' || gs.order[gs.turnIdx] !== uid) return;
    if (!isWinningHand(gs.hands[uid] || [])) return;
    audio.bigWin();
    finishMatch(uid, '🎉 自摸胡牌！');
  };

  const doPong = async (uid) => {
    if (busy || !curRoom.gameState) return;
    const gs = curRoom.gameState;
    if (gs.phase !== 'claim' || gs.order[gs.pending.toIdx] !== uid || !gs.pending.canPong) return;
    busy = true;
    const tile = gs.pending.tile;
    const hand = [...(gs.hands[uid] || [])];
    let removed = 0;
    for (let i = hand.length - 1; i >= 0 && removed < 2; i -= 1) {
      if (hand[i] === tile) { hand.splice(i, 1); removed += 1; }
    }
    const nextMelds = { ...(gs.melds || {}), [uid]: [...(gs.melds?.[uid] || []), [tile, tile, tile]] };
    const nextHands = { ...gs.hands, [uid]: sortTiles(hand) };
    audio.kyuin();
    await roomService.updateGameState(curRoom.code, {
      ...gs,
      hands: nextHands,
      melds: nextMelds,
      turnIdx: gs.pending.toIdx,
      phase: 'play',
      pending: null,
      deadline: Date.now() + TURN_SEC * 1000,
      log: `💥 碰！【${CN[tile] || tile}】`
    }, true);
    busy = false;
  };

  const doPass = async () => {
    if (busy || !curRoom.gameState?.pending) return;
    busy = true;
    const gs = curRoom.gameState;
    await drawFor(gs, gs.pending.toIdx, '跳過，輪到摸牌');
    busy = false;
  };

  const scheduleAiOrTimeout = () => {
    if (aiTimer) { window.clearTimeout(aiTimer); aiTimer = 0; }
    if (!alive || !curRoom.gameState || curRoom.status !== 'playing' || !isHost()) return;
    const gs = curRoom.gameState;
    const actorIdx = gs.phase === 'claim' ? gs.pending.toIdx : gs.turnIdx;
    const actorUid = gs.order[actorIdx];
    const actorSeat = roomService.getSeatsArray(curRoom).find((s) => s?.uid === actorUid);
    if (!actorSeat) return;

    if (actorSeat.isAI) {
      aiTimer = window.setTimeout(() => {
        if (!alive || curRoom.status !== 'playing') return;
        const g = curRoom.gameState;
        if (!g) return;
        if (g.phase === 'claim') {
          if (g.pending.canHu) finishMatch(actorUid, '🎉 榮胡！');
          else if (g.pending.canPong) doPong(actorUid);
          else doPass();
        } else {
          const hand = g.hands[actorUid] || [];
          if (isWinningHand(hand)) doSelfHu(actorUid);
          else discardTile(actorUid, pickAiDiscard(hand));
        }
      }, 900);
    } else {
      const rem = Math.max(0, (gs.deadline || Date.now()) - Date.now());
      aiTimer = window.setTimeout(() => {
        if (!alive || curRoom.status !== 'playing') return;
        const g = curRoom.gameState;
        if (!g) return;
        if (g.phase === 'claim') doPass();
        else if (g.order[g.turnIdx] === actorUid) {
          const hand = g.hands[actorUid] || [];
          if (hand.length) discardTile(actorUid, hand[hand.length - 1]);
        }
      }, rem + 150);
    }
  };

  const tileHtml = (t, extraCls = '') => {
    const isWan = t.endsWith('m');
    return `<span class="pvp-mj-tile ${isWan ? 'wan' : 'honor'} ${extraCls}" title="${esc(CN[t] || t)}">${renderMahjongTileImg(t, { alt: CN[t] || t })}</span>`;
  };

  const render = () => {
    if (!root || !curRoom.gameState) return;
    const gs = curRoom.gameState;
    const seats = roomService.getSeatsArray(curRoom).filter(Boolean).slice(0, 2);
    const opp = seats.find((s) => s.uid !== myUid) || seats[1];
    const myHand = gs.hands[myUid] || [];
    const oppHand = gs.hands[opp?.uid] || [];
    const myTurn = gs.phase === 'play' && gs.order[gs.turnIdx] === myUid;
    const myClaim = gs.phase === 'claim' && gs.order[gs.pending?.toIdx] === myUid;
    const canSelfHu = myTurn && isWinningHand(myHand);
    const remSec = Math.max(0, Math.ceil(((gs.deadline || Date.now()) - Date.now()) / 1000));

    root.innerHTML = `
      <div class="pvp-bj-top">
        <span class="pvp-bj-title">🀄 二人麻將 · 剩 ${gs.wall?.length || 0} 張</span>
        <div style="display:flex;align-items:center;gap:4px;">
          <button type="button" class="gh-entry-btn" id="pvp-mj-hist-btn" aria-label="遊玩紀錄">📜 紀錄</button>
          <span class="pvp-turn-pill">⏱ ${remSec}s</span>
          <button type="button" class="pvp-th-exit" id="pvp-mj-exit" aria-label="退出對戰">✕</button>
        </div>
      </div>
      <div class="pvp-mj-opp">
        <span>${esc(opp?.avatar || '🀄')} ${esc(opp?.nickname || '對手')}（${oppHand.length}張）</span>
        <div class="pvp-mj-melds">${(gs.melds?.[opp?.uid] || []).map((m) => `<span class="pvp-mj-meld">${m.map((x) => tileHtml(x, 'sm')).join('')}</span>`).join('')}</div>
      </div>
      <div class="pvp-mj-river">
        <div class="pvp-mj-river-lbl">牌河紀錄</div>
        <div class="pvp-mj-river-tiles">
          ${[...(gs.discards?.[opp?.uid] || []), ...(gs.discards?.[myUid] || [])].slice(-18).map((t) => tileHtml(t, 'sm')).join('') || '<small style="color:#94a3b8;">尚未出牌</small>'}
        </div>
      </div>
      <div class="pvp-bj-log">${esc(gs.log || '')}</div>
      ${myClaim ? `
        <div class="pvp-mj-claim">
          ${gs.pending.canHu ? `<button type="button" class="btn-crimson" id="pvp-mj-hu">🔥 榮胡 ${CN[gs.pending.tile]}</button>` : ''}
          ${gs.pending.canPong ? `<button type="button" class="btn-gold" id="pvp-mj-pong">碰 ${SHORT[gs.pending.tile]}</button>` : ''}
          <button type="button" class="btn-dark" id="pvp-mj-pass">過</button>
        </div>
      ` : ''}
      <div class="pvp-mj-my-melds">${(gs.melds?.[myUid] || []).map((m) => `<span class="pvp-mj-meld">${m.map((x) => tileHtml(x, 'sm')).join('')}</span>`).join('')}</div>
      <div class="pvp-mj-hand">
        ${myHand.map((t, idx) => `
          <button type="button" class="pvp-mj-btn ${idx === selectedIdx ? 'sel' : ''}" data-idx="${idx}" ${myTurn ? '' : 'disabled'}>
            ${tileHtml(t)}
          </button>
        `).join('')}
      </div>
      <div class="pvp-bj-actions">
        <button type="button" class="btn-crimson" id="pvp-mj-selfhu" ${canSelfHu ? '' : 'disabled'}>🎉 自摸胡牌</button>
        <button type="button" class="btn-gold" id="pvp-mj-discard" ${myTurn && selectedIdx >= 0 ? '' : 'disabled'}>打出選中牌</button>
      </div>
    `;

    root.querySelector('#pvp-mj-exit')?.addEventListener('click', () => onLeave?.());
    root.querySelectorAll('.pvp-mj-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!myTurn) return;
        const idx = Number(btn.dataset.idx);
        if (idx === selectedIdx) {
          discardTile(myUid, myHand[idx]);
        } else {
          selectedIdx = idx;
          audio.btn();
          render();
        }
      });
    });
    root.querySelector('#pvp-mj-hist-btn')?.addEventListener('click', () => {
      audio.btn();
      openGameHistoryModal(document.querySelector('#app-shell') || root, { gameId: 'mahjong_pvp' });
    });
    root.querySelector('#pvp-mj-discard')?.addEventListener('click', () => {
      if (myTurn && selectedIdx >= 0) discardTile(myUid, myHand[selectedIdx]);
    });
    root.querySelector('#pvp-mj-selfhu')?.addEventListener('click', () => doSelfHu(myUid));
    root.querySelector('#pvp-mj-hu')?.addEventListener('click', () => {
      audio.bigWin();
      finishMatch(myUid, `🎉 榮胡【${CN[gs.pending.tile]}】！`);
    });
    root.querySelector('#pvp-mj-pong')?.addEventListener('click', () => doPong(myUid));
    root.querySelector('#pvp-mj-pass')?.addEventListener('click', () => doPass());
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
    }
  };
}
