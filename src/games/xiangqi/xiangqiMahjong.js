import { wallet } from '../../core/wallet.js';
import { audio } from '../../core/audio.js';
import { fx } from '../../core/fx.js';
import { roomService } from '../../core/roomService.js';
import { fmt, showToast } from '../../core/ui.js';
import { recordGameRound } from '../../core/gameHistory.js';
import { openGameHistoryModal } from '../../ui/historyModal.js';
import {
  createFullDeck32,
  pieceChar,
  pieceHtml,
  BANQI_RANK,
  buildQuickChatHtml,
  bindQuickChat,
  showChatBubble,
  esc
} from './xiangqiCore.js';

const TURN_SEC = 30;
const SEAT_WINDS = ['東', '南', '西', '北'];
const GROUP_A = new Set(['K', 'A', 'E']);
const GROUP_B = new Set(['R', 'H', 'C']);

function sortHand(arr) {
  return [...(arr || [])].sort((a, b) => {
    if (a.side !== b.side) return a.side === 'r' ? -1 : 1;
    return (BANQI_RANK[b.type] || 0) - (BANQI_RANK[a.type] || 0);
  });
}

function isSamePiece(a, b) {
  return Boolean(a && b && a.side === b.side && a.type === b.type);
}

function isSeq3(a, b, c) {
  if (!a || !b || !c) return false;
  if (a.side !== b.side || b.side !== c.side) return false;
  const types = new Set([a.type, b.type, c.type]);
  if (types.size !== 3) return false;
  return (types.has('K') && types.has('A') && types.has('E'))
    || (types.has('R') && types.has('H') && types.has('C'));
}

function isMeld3(a, b, c) {
  if (isSamePiece(a, b) && isSamePiece(b, c)) return true;
  return isSeq3(a, b, c);
}

function isPair2(a, b) {
  if (!a || !b) return false;
  if (isSamePiece(a, b)) return true;
  // 將帥領軍（紅帥 + 黑將做眼）
  return a.type === 'K' && b.type === 'K' && a.side !== b.side;
}

export function evaluateXiangqiHu(handPieces, melds = [], isSelfDraw = false) {
  const hand = handPieces || [];
  const all = [...hand, ...melds.flatMap((m) => m.tiles || [])];
  if (hand.length + melds.length * 3 !== 5) return null;

  const sameSide = all.every((p) => p.side === all[0].side);
  const allPawns = all.every((p) => p.type === 'P');
  if (allPawns && sameSide) {
    return { tai: 8, name: '五兵合縱' };
  }

  let best = null;
  const checkSplit = (meldLabel, eyeA, eyeB) => {
    const isKingEye = eyeA.type === 'K' && eyeB.type === 'K' && eyeA.side !== eyeB.side;
    const isPong = meldLabel === 'tri' && melds.every((m) => m.kind === 'pong');
    let tai = 1;
    const tags = [];
    if (isKingEye) { tai += 4; tags.push('將帥領軍'); }
    if (sameSide) { tai += 4; tags.push('清一色'); }
    if (isPong) { tai += 3; tags.push('碰碰胡'); }
    if (isSelfDraw && melds.length === 0) { tai += 2; tags.push('門清自摸'); }
    else if (isSelfDraw) { tai += 1; tags.push('自摸'); }
    const name = tags.length > 0 ? tags.join('・') : '平胡';
    if (!best || tai > best.tai) best = { tai, name };
  };

  if (melds.length === 1 && hand.length === 2) {
    if (isPair2(hand[0], hand[1])) {
      checkSplit(melds[0].kind === 'pong' ? 'tri' : 'seq', hand[0], hand[1]);
    }
    return best;
  }

  if (melds.length === 0 && hand.length === 5) {
    // 試所有 C(5,2) 做將眼
    for (let i = 0; i < 5; i += 1) {
      for (let j = i + 1; j < 5; j += 1) {
        if (!isPair2(hand[i], hand[j])) continue;
        const rest = hand.filter((_, k) => k !== i && k !== j);
        if (isMeld3(rest[0], rest[1], rest[2])) {
          const isTri = isSamePiece(rest[0], rest[1]) && isSamePiece(rest[1], rest[2]);
          checkSplit(isTri ? 'tri' : 'seq', hand[i], hand[j]);
        }
      }
    }
  }
  return best;
}

function findChiCombos(hand, tile) {
  const grp = GROUP_A.has(tile.type) ? GROUP_A : GROUP_B.has(tile.type) ? GROUP_B : null;
  if (!grp) return [];
  const need = [...grp].filter((t) => t !== tile.type);
  const i1 = hand.findIndex((p) => p.side === tile.side && p.type === need[0]);
  const i2 = hand.findIndex((p) => p.side === tile.side && p.type === need[1]);
  if (i1 >= 0 && i2 >= 0) return [[i1, i2]];
  return [];
}

function makeSeatsList(room) {
  if (room) return roomService.getSeatsArray(room).filter(Boolean).slice(0, 4);
  return [
    { uid: 'solo_me', nickname: '你', avatar: '😎', isAI: false },
    { uid: 'ai_1', nickname: '🤖 澳門小開', avatar: '😎', isAI: true },
    { uid: 'ai_2', nickname: '🤖 夜市雀神', avatar: '🀄', isAI: true },
    { uid: 'ai_3', nickname: '🤖 三峽賭聖', avatar: '🥟', isAI: true }
  ];
}

function makeInitialState(seats) {
  const deck = createFullDeck32(true);
  const hands = {};
  const melds = {};
  const discards = {};
  seats.forEach((s, idx) => {
    const cnt = idx === 0 ? 5 : 4;
    hands[s.uid] = sortHand(deck.splice(0, cnt));
    melds[s.uid] = [];
    discards[s.uid] = [];
  });
  return {
    order: seats.map((s) => s.uid),
    deck,
    hands,
    melds,
    discards,
    turnIdx: 0,
    phase: 'play', // 'play' | 'claim' | 'ended'
    pending: null, // { tile, fromIdx, toIdx, canHu, canPong, canChi }
    winnerUid: null,
    huInfo: null,
    turnDeadline: Date.now() + TURN_SEC * 1000,
    log: '象棋麻將開局！每人 4 張（東家 5 張），組出 1 順/刻＋1 對將眼即可胡牌！'
  };
}

export function createInitialXiangqiMahjongState(room) {
  return makeInitialState(makeSeatsList(room));
}

export function mountXiangqiMahjong(container, opts = {}) {
  const mode = opts.mode === 'pvp' ? 'pvp' : 'solo';
  const ante = Math.max(100, Number(opts.ante) || 500);
  const myUid = mode === 'pvp' ? (opts.myUid || roomService.getMyUid()) : 'solo_me';
  let curRoom = opts.room || null;
  const onFinish = opts.onFinish;
  const onBack = opts.onBack || opts.onLeave;

  let alive = true;
  let seats = makeSeatsList(mode === 'pvp' ? curRoom : null);
  let gs = mode === 'pvp' && curRoom?.gameState ? curRoom.gameState : makeInitialState(seats);
  let selectedIdx = -1;
  let aiTimer = 0;
  let tickTimer = 0;
  let busy = false;
  let lastChatTs = 0;
  const chatTimerRef = { id: 0 };

  if (mode === 'solo') {
    if (!wallet.debit(ante, true)) showToast(`籌碼不足 $${fmt(ante)}`, 'error');
  }

  const isHost = () => mode === 'solo' || curRoom?.hostUid === myUid;

  container.innerHTML = `<div class="xq-stage xq-mj-stage" id="xq-mj-root"></div>`;
  const root = container.querySelector('#xq-mj-root');

  const safeHands = (uid) => gs.hands?.[uid] || [];
  const safeMelds = (uid) => gs.melds?.[uid] || [];
  const safeDiscards = (uid) => gs.discards?.[uid] || [];

  const pushState = async (next) => {
    gs = next;
    if (mode === 'solo') {
      render();
      scheduleAi();
    } else {
      await roomService.updateGameState(curRoom.code, next, true);
    }
  };

  const finishMatch = async (winUid, huInfo) => {
    const winSeat = seats.find((s) => s.uid === winUid);
    const reason = winUid
      ? `🎉 ${winSeat?.nickname || '玩家'} 胡牌！【${huInfo?.name || '平胡'}】${huInfo?.tai || 1} 台！`
      : '牌牆已空，流局和棋！';
    gs = { ...gs, phase: 'ended', winnerUid: winUid, huInfo, log: reason };
    const iWon = winUid === myUid;
    const prize = winUid ? Math.round(ante * (1 + (huInfo?.tai || 1) * 0.5)) : ante;
    recordGameRound({
      gameId: 'xiangqi_mahjong',
      mode: mode === 'solo' ? '單人' : '多人對戰',
      bet: ante,
      payout: !winUid ? ante : (iWon ? prize : 0),
      net: !winUid ? 0 : (iWon ? prize - ante : -ante),
      resultBadge: !winUid ? '流局' : (iWon ? `胡牌・${huInfo?.name || '平胡'}` : `${winSeat?.nickname || '對手'}胡牌`),
      detailText: reason,
      isWin: iWon
    });
    if (mode === 'solo') {
      if (winUid === 'solo_me') {
        const prize = Math.round(ante * (1 + (huInfo?.tai || 1) * 0.5));
        wallet.credit(prize, true);
        audio.bigWin();
        fx.goldenRain(42);
        showToast(`${reason} 獎金 +$${fmt(prize)}！`, 'gold');
      } else if (!winUid) {
        wallet.credit(ante, false);
        showToast('流局退回底注', 'info');
      } else {
        audio.lose();
        showToast(reason, 'error');
      }
      render();
      return;
    }

    await roomService.updateGameState(curRoom.code, gs, true);
    if (isHost()) {
      const rankings = seats.map((s) => ({
        uid: s.uid,
        nickname: s.nickname,
        avatar: s.avatar,
        isAI: Boolean(s.isAI),
        score: s.uid === winUid ? (100 + (huInfo?.tai || 1) * 10) : (winUid ? 0 : 10),
        extra: s.uid === winUid ? `${huInfo?.name || '平胡'} (${huInfo?.tai || 1}台)` : (winUid ? '惜敗' : '流局')
      }));
      onFinish?.(rankings);
    }
  };

  const drawFor = async (nextIdx, logText) => {
    const deck = [...(gs.deck || [])];
    if (deck.length === 0) {
      await finishMatch(null, null);
      return;
    }
    const uid = gs.order[nextIdx];
    const drawn = deck.pop();
    const nextHands = { ...(gs.hands || {}), [uid]: sortHand([...safeHands(uid), drawn]) };
    audio.chessClack();
    await pushState({
      ...gs,
      deck,
      hands: nextHands,
      turnIdx: nextIdx,
      phase: 'play',
      pending: null,
      turnDeadline: Date.now() + TURN_SEC * 1000,
      log: logText
    });
  };

  const discardTile = async (uid, idx) => {
    if (busy || gs.phase !== 'play' || gs.order[gs.turnIdx] !== uid) return;
    const hand = [...safeHands(uid)];
    if (idx < 0 || idx >= hand.length) return;
    busy = true;
    const [tile] = hand.splice(idx, 1);
    const nextHands = { ...(gs.hands || {}), [uid]: sortHand(hand) };
    const nextDiscards = { ...(gs.discards || {}), [uid]: [...safeDiscards(uid), tile] };
    selectedIdx = -1;
    audio.chessClack();

    // 偵測其他 3 家誰可 胡 > 碰 > 吃（下家）
    let claim = null;
    for (let step = 1; step < gs.order.length; step += 1) {
      const candIdx = (gs.turnIdx + step) % gs.order.length;
      const candUid = gs.order[candIdx];
      const ch = safeHands(candUid);
      const cm = safeMelds(candUid);
      const hu = cm.length <= 1 ? evaluateXiangqiHu([...ch, tile], cm, false) : null;
      const canPong = cm.length === 0 && ch.filter((x) => isSamePiece(x, tile)).length >= 2;
      const canChi = step === 1 && cm.length === 0 && findChiCombos(ch, tile).length > 0;
      if (hu) { claim = { tile, fromIdx: gs.turnIdx, toIdx: candIdx, canHu: true, huInfo: hu, canPong, canChi }; break; }
      if (!claim && (canPong || canChi)) {
        claim = { tile, fromIdx: gs.turnIdx, toIdx: candIdx, canHu: false, canPong, canChi };
      }
    }

    const fromSeat = seats[gs.turnIdx];
    if (claim) {
      await pushState({
        ...gs,
        hands: nextHands,
        discards: nextDiscards,
        phase: 'claim',
        pending: claim,
        turnDeadline: Date.now() + 14000,
        log: `${fromSeat?.nickname || '玩家'} 打出【${pieceChar(tile)}】！`
      });
    } else {
      gs = { ...gs, hands: nextHands, discards: nextDiscards };
      const nextIdx = (gs.turnIdx + 1) % gs.order.length;
      await drawFor(nextIdx, `${fromSeat?.nickname || '玩家'} 打出【${pieceChar(tile)}】`);
    }
    busy = false;
  };

  const doPong = async (uid) => {
    const p = gs.pending;
    if (!p || !p.canPong || gs.order[p.toIdx] !== uid) return;
    const hand = [...safeHands(uid)];
    const taken = [];
    for (let i = hand.length - 1; i >= 0 && taken.length < 2; i -= 1) {
      if (isSamePiece(hand[i], p.tile)) taken.push(hand.splice(i, 1)[0]);
    }
    const nextMelds = { ...(gs.melds || {}), [uid]: [...safeMelds(uid), { kind: 'pong', tiles: [p.tile, ...taken] }] };
    const nextHands = { ...(gs.hands || {}), [uid]: sortHand(hand) };
    audio.chessCapture();
    await pushState({
      ...gs,
      hands: nextHands,
      melds: nextMelds,
      turnIdx: p.toIdx,
      phase: 'play',
      pending: null,
      turnDeadline: Date.now() + TURN_SEC * 1000,
      log: `💥 碰！【${pieceChar(p.tile)}】`
    });
  };

  const doChi = async (uid) => {
    const p = gs.pending;
    if (!p || !p.canChi || gs.order[p.toIdx] !== uid) return;
    const hand = [...safeHands(uid)];
    const combos = findChiCombos(hand, p.tile);
    if (!combos.length) return;
    const [i1, i2] = combos[0].sort((a, b) => b - a);
    const t2 = hand.splice(i1, 1)[0];
    const t1 = hand.splice(i2, 1)[0];
    const nextMelds = { ...(gs.melds || {}), [uid]: [...safeMelds(uid), { kind: 'chi', tiles: [p.tile, t1, t2] }] };
    const nextHands = { ...(gs.hands || {}), [uid]: sortHand(hand) };
    audio.chessCapture();
    await pushState({
      ...gs,
      hands: nextHands,
      melds: nextMelds,
      turnIdx: p.toIdx,
      phase: 'play',
      pending: null,
      turnDeadline: Date.now() + TURN_SEC * 1000,
      log: `✨ 吃！【${pieceChar(p.tile)}${pieceChar(t1)}${pieceChar(t2)}】`
    });
  };

  const doPass = async () => {
    const p = gs.pending;
    if (!p) return;
    const nextIdx = (p.fromIdx + 1) % gs.order.length;
    await drawFor(nextIdx, '過牌，輪到下家摸牌');
  };

  const scheduleAi = () => {
    if (aiTimer) { window.clearTimeout(aiTimer); aiTimer = 0; }
    if (!alive || gs.phase === 'ended' || !isHost()) return;
    const actorIdx = gs.phase === 'claim' ? gs.pending?.toIdx : gs.turnIdx;
    const actorUid = gs.order[actorIdx];
    const actorSeat = seats.find((s) => s.uid === actorUid);
    const isAi = !actorSeat || actorSeat.isAI || actorSeat.connected === false;

    if (isAi) {
      aiTimer = window.setTimeout(() => {
        if (!alive || gs.phase === 'ended') return;
        if (gs.phase === 'claim' && gs.pending) {
          if (gs.pending.canHu) finishMatch(actorUid, gs.pending.huInfo);
          else if (gs.pending.canPong) doPong(actorUid);
          else if (gs.pending.canChi) doChi(actorUid);
          else doPass();
        } else {
          const h = safeHands(actorUid);
          const m = safeMelds(actorUid);
          const hu = evaluateXiangqiHu(h, m, true);
          if (hu) finishMatch(actorUid, hu);
          else discardTile(actorUid, Math.max(0, h.length - 1));
        }
      }, 750);
    } else if (mode === 'pvp') {
      const rem = Math.max(0, (gs.turnDeadline || Date.now()) - Date.now());
      aiTimer = window.setTimeout(() => {
        if (!alive || gs.phase === 'ended') return;
        if (gs.phase === 'claim' && gs.pending?.toIdx === actorIdx) doPass();
        else if (gs.phase === 'play' && gs.turnIdx === actorIdx) {
          const h = safeHands(actorUid);
          if (h.length) discardTile(actorUid, h.length - 1);
        }
      }, rem + 200);
    }
  };

  const render = () => {
    if (!root) return;
    const myHand = safeHands(myUid);
    const myMelds = safeMelds(myUid);
    const myTurn = gs.phase === 'play' && gs.order[gs.turnIdx] === myUid;
    const myClaim = gs.phase === 'claim' && gs.order[gs.pending?.toIdx] === myUid;
    const selfHu = myTurn ? evaluateXiangqiHu(myHand, myMelds, true) : null;
    const remSec = Math.max(0, Math.ceil(((gs.turnDeadline || Date.now()) - Date.now()) / 1000));

    root.innerHTML = `
      <div class="xq-top-bar">
        <button type="button" class="xq-btn-sm" id="xq-mj-back">🔙 返回</button>
        <div class="xq-turn-banner">🀄 象棋麻將 · 剩 ${gs.deck?.length || 0} 顆</div>
        <button type="button" class="gh-entry-btn" id="xq-mj-hist-btn" aria-label="遊玩紀錄">📜 紀錄</button>
      </div>
      <div class="xq-mj-seats">
        ${seats.map((s, idx) => `
          <div class="xq-mj-seat ${gs.turnIdx === idx && gs.phase === 'play' ? 'active' : ''} ${s.uid === myUid ? 'me' : ''}">
            <div class="xq-ms-head"><span>${SEAT_WINDS[idx]} ${esc(s.avatar)} ${esc(Array.from(s.nickname).slice(0, 5).join(''))}</span><small>${safeHands(s.uid).length}張</small></div>
            <div class="xq-ms-melds">${safeMelds(s.uid).map((m) => `<span class="xq-meld-grp">${m.tiles.map((t) => pieceHtml(t, 'xs')).join('')}</span>`).join('')}</div>
          </div>
        `).join('')}
      </div>
      <div class="xq-mj-river">
        <div class="xq-river-lbl">出牌池（已打 ${seats.reduce((a, s) => a + safeDiscards(s.uid).length, 0)} 顆）</div>
        <div class="xq-river-list">
          ${seats.flatMap((s) => safeDiscards(s.uid)).slice(-18).map((t) => pieceHtml(t, 'sm')).join('') || '<small style="color:#d6b88e;">尚未出牌</small>'}
        </div>
      </div>
      <div class="xq-log">${esc(gs.log || '')}</div>
      ${myClaim ? `
        <div class="xq-claim-bar">
          ${gs.pending.canHu ? `<button type="button" class="btn-crimson xq-claim-btn" id="xq-mj-hu">🔥 胡！${esc(gs.pending.huInfo?.name || '')}</button>` : ''}
          ${gs.pending.canPong ? `<button type="button" class="btn-gold xq-claim-btn" id="xq-mj-pong">💥 碰 ${pieceChar(gs.pending.tile)}</button>` : ''}
          ${gs.pending.canChi ? `<button type="button" class="btn-emerald xq-claim-btn" id="xq-mj-chi">✨ 吃 ${pieceChar(gs.pending.tile)}</button>` : ''}
          <button type="button" class="btn-dark xq-claim-btn" id="xq-mj-pass">過</button>
        </div>
      ` : ''}
      ${mode === 'pvp' ? buildQuickChatHtml() : ''}
      <div class="xq-mj-my-area">
        <div class="xq-mj-hand">
          ${myHand.map((p, idx) => `
            <button type="button" class="xq-mj-pick ${idx === selectedIdx ? 'sel' : ''}" data-midx="${idx}" ${myTurn ? '' : 'disabled'}>
              ${pieceHtml(p, 'lg')}
            </button>
          `).join('')}
        </div>
        <div class="xq-dock">
          ${selfHu ? `<button type="button" class="xq-act-btn danger" id="xq-mj-selfhu">🎉 自摸（${selfHu.tai}台）</button>` : ''}
          <button type="button" class="xq-act-btn gold" id="xq-mj-throw" ${myTurn && selectedIdx >= 0 ? '' : 'disabled'}>打出選中棋</button>
          ${mode === 'solo' && gs.phase === 'ended' ? '<button type="button" class="xq-act-btn gold" id="xq-mj-new">↺ 再戰一局</button>' : ''}
        </div>
      </div>
    `;

    root.querySelector('#xq-mj-hist-btn')?.addEventListener('click', () => {
      audio.btn();
      openGameHistoryModal(document.querySelector('#app-shell') || root, { gameId: 'xiangqi_mahjong' });
    });
    root.querySelector('#xq-mj-back')?.addEventListener('click', () => { audio.btn(); onBack?.(); });
    root.querySelectorAll('.xq-mj-pick').forEach((b) => {
      b.addEventListener('click', () => {
        if (!myTurn) return;
        const idx = Number(b.dataset.midx);
        if (idx === selectedIdx) discardTile(myUid, idx);
        else { selectedIdx = idx; audio.btn(); render(); }
      });
    });
    root.querySelector('#xq-mj-throw')?.addEventListener('click', () => {
      if (myTurn && selectedIdx >= 0) discardTile(myUid, selectedIdx);
    });
    root.querySelector('#xq-mj-selfhu')?.addEventListener('click', () => {
      if (selfHu) finishMatch(myUid, selfHu);
    });
    root.querySelector('#xq-mj-hu')?.addEventListener('click', () => {
      if (gs.pending?.canHu) finishMatch(myUid, gs.pending.huInfo);
    });
    root.querySelector('#xq-mj-pong')?.addEventListener('click', () => doPong(myUid));
    root.querySelector('#xq-mj-chi')?.addEventListener('click', () => doChi(myUid));
    root.querySelector('#xq-mj-pass')?.addEventListener('click', () => doPass());
    root.querySelector('#xq-mj-new')?.addEventListener('click', () => {
      if (!wallet.debit(ante, true)) { showToast(`籌碼不足 $${fmt(ante)}`, 'error'); return; }
      gs = makeInitialState(seats);
      selectedIdx = -1;
      render();
      scheduleAi();
    });
    if (mode === 'pvp' && curRoom?.code) bindQuickChat(root, curRoom.code);
  };

  const tick = () => {
    if (!alive) return;
    if (mode === 'pvp' && gs.phase !== 'ended') {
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
