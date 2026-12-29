import { wallet } from '../../core/wallet.js';
import { audio } from '../../core/audio.js';
import { fx } from '../../core/fx.js';
import { onlineService } from '../../core/onlineService.js';
import { roomService, AI_BACKFILL_POOL } from '../../core/roomService.js';
import { fmt, showToast } from '../../core/ui.js';
import { rollDice, evalDicePoker, compareDicePoker, aiPickPokerLocks } from './diceRules.js';
import { DICE_QUICK_CHATS, renderDieHtml, mountDiceStage, renderQuickChatBar, showDiceBubble } from './diceVisual.js';
import { recordGameRound } from '../../core/gameHistory.js';
import { openGameHistoryModal } from '../../ui/historyModal.js';

const arr = (v) => (Array.isArray(v) ? v : []);
const obj = (v) => (v && typeof v === 'object' ? v : {});
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function makePokerState(order, roundNum = 1, rollSeq = 1) {
  const hands = {};
  const rerolls = {};
  const done = {};
  order.forEach((uid) => {
    hands[uid] = rollDice(5);
    rerolls[uid] = 2;
    done[uid] = false;
  });
  return {
    game: 'dice_poker',
    order,
    roundNum,
    rollSeq,
    hands,
    rerolls,
    done,
    phase: 'roll',
    winnerUid: null,
    log: '點擊 3D 骰子鎖定 🔒，上滑或按重搖最多 2 次！'
  };
}

export function createInitialDicePokerState(room) {
  const seats = roomService.getSeatsArray(room).filter(Boolean).slice(0, 4);
  return makePokerState(seats.map((s) => s.uid), 1, 1);
}

export function mountDicePoker(container, opts = {}) {
  const mode = opts.mode === 'pvp' ? 'pvp' : 'solo';
  const ante = Number(opts.room?.ante || opts.ante || 500);
  const onLeave = opts.onLeave || opts.onBack || (() => {});
  const onFinish = opts.onFinish || null;

  let alive = true;
  let curRoom = opts.room || null;
  let myUid = opts.myUid || 'solo_player';
  let locks = [false, false, false, false, false];
  let soloSeats = [];
  let soloGs = null;
  let busy = false;
  let lastActionIds = {};
  let settledRound = -1;
  let lastChatTs = 0;
  let lastRollSeq = -1;

  container.innerHTML = `
    <div class="dz-arena" id="dp-arena">
      <div id="dp-top-slot" style="flex-shrink:0;display:flex;flex-direction:column;gap:4px;"></div>
      <div class="dz-canvas-slot" id="dp-canvas-slot"></div>
      <div id="dp-bot-slot" style="flex-shrink:0;display:flex;flex-direction:column;gap:4px;"></div>
    </div>
  `;
  const arenaEl = container.querySelector('#dp-arena');
  const topSlot = container.querySelector('#dp-top-slot');
  const canvasSlot = container.querySelector('#dp-canvas-slot');
  const botSlot = container.querySelector('#dp-bot-slot');

  const isHost = () => (mode === 'solo' ? true : curRoom?.hostUid === myUid);
  const getGs = () => (mode === 'solo' ? soloGs : curRoom?.gameState);
  const getSeats = () => (mode === 'solo' ? soloSeats : roomService.getSeatsArray(curRoom).filter(Boolean).slice(0, 4));
  const seatInfo = (uid) => getSeats().find((s) => s.uid === uid) || { uid, nickname: '玩家', avatar: '⛵', isAI: true };

  if (mode === 'solo') {
    const prof = onlineService.getState().profile;
    soloSeats = [
      { uid: 'solo_player', nickname: prof?.nickname || '你', avatar: prof?.avatar || '😎', isAI: false },
      ...AI_BACKFILL_POOL.slice(0, 3).map((a) => ({ uid: a.id, nickname: a.nickname, avatar: a.avatar, isAI: true }))
    ];
    soloGs = makePokerState(soloSeats.map((s) => s.uid), 1, 1);
  }

  const stage = mountDiceStage(canvasSlot, {
    scene: 'felt',
    count: 5,
    dieSize: 19,
    interactiveDice: true,
    allowFlick: true,
    hint: '點骰鎖定 🔒 · 滑動甩出重搖未鎖定骰',
    initialFaces: arr(obj(getGs()?.hands)[myUid] || [1, 2, 3, 4, 5]),
    onDieTap(idx) {
      const gs = getGs();
      if (!gs || gs.phase === 'showdown' || obj(gs.done)[myUid]) return;
      locks[idx] = !locks[idx];
      audio.btn();
      render();
    },
    onFlickThrow() {
      const gs = getGs();
      if (gs && gs.phase === 'roll' && !obj(gs.done)[myUid] && (Number(obj(gs.rerolls)[myUid]) || 0) > 0) {
        dispatchReroll();
      }
    }
  });

  const commit = async (nextGs) => {
    if (mode === 'solo') { soloGs = nextGs; render(); return; }
    await roomService.updateGameState(curRoom.code, nextGs, true);
  };

  const finishIfAllDone = async (gs) => {
    const order = arr(gs.order);
    const hands = { ...obj(gs.hands) };
    const done = { ...obj(gs.done) };
    order.forEach((uid) => {
      if ((mode === 'solo' && uid !== myUid) || seatInfo(uid).isAI) {
        if (!done[uid]) {
          let h = arr(hands[uid]);
          for (let r = 0; r < 2; r += 1) {
            const lk = aiPickPokerLocks(h);
            h = h.map((v, i) => (lk[i] ? v : rollDice(1)[0]));
          }
          hands[uid] = h;
          done[uid] = true;
        }
      }
    });
    if (!order.every((u) => done[u])) {
      await commit({ ...gs, hands, done });
      return;
    }
    let bestUid = order[0];
    let bestEv = evalDicePoker(arr(hands[bestUid]));
    order.slice(1).forEach((u) => {
      const ev = evalDicePoker(arr(hands[u]));
      if (compareDicePoker(ev, bestEv) > 0) { bestEv = ev; bestUid = u; }
    });
    audio.diceCupLift();
    await commit({ ...gs, hands, done, phase: 'showdown', winnerUid: bestUid, log: `🏆 ${seatInfo(bestUid).nickname} 以【${bestEv.label}】奪冠！` });
  };

  const applyReroll = async (uid, lockArr) => {
    const gs = getGs();
    if (!gs || gs.phase !== 'roll' || obj(gs.done)[uid]) return;
    const rem = Number(obj(gs.rerolls)[uid]) || 0;
    if (rem <= 0) return;
    const nextHand = arr(obj(gs.hands)[uid]).map((v, i) => (lockArr[i] ? v : rollDice(1)[0]));
    const nextRem = rem - 1;
    const updated = {
      ...gs,
      rollSeq: (gs.rollSeq || 1) + 1,
      hands: { ...obj(gs.hands), [uid]: nextHand },
      rerolls: { ...obj(gs.rerolls), [uid]: nextRem },
      done: { ...obj(gs.done), [uid]: nextRem === 0 }
    };
    if (uid === myUid) stage.throwDice(nextHand, { lockedMask: lockArr, power: 1.05, dirY: -0.2 });
    if (nextRem === 0) await finishIfAllDone(updated);
    else await commit(updated);
  };

  const applyStand = async (uid) => {
    const gs = getGs();
    if (!gs || gs.phase !== 'roll') return;
    await finishIfAllDone({ ...gs, done: { ...obj(gs.done), [uid]: true } });
  };

  const processActions = async () => {
    if (mode !== 'pvp' || !isHost() || busy || !curRoom?.actions) return;
    for (const [uid, act] of Object.entries(obj(curRoom.actions))) {
      if (!act?.id || lastActionIds[uid] === act.id) continue;
      lastActionIds[uid] = act.id;
      busy = true;
      try {
        if (act.type === 'reroll') await applyReroll(uid, arr(act.payload?.locks));
        else if (act.type === 'stand') await applyStand(uid);
      } finally { busy = false; }
    }
  };

  const dispatchReroll = async () => {
    if (mode === 'solo' || isHost()) await applyReroll(myUid, locks);
    else {
      await roomService.submitPlayerAction(curRoom.code, {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: 'reroll',
        payload: { locks },
        ts: Date.now()
      });
    }
  };

  const dispatchStand = async () => {
    if (mode === 'solo' || isHost()) await applyStand(myUid);
    else {
      await roomService.submitPlayerAction(curRoom.code, {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: 'stand',
        ts: Date.now()
      });
    }
  };

  const render = () => {
    if (!alive) return;
    const gs = getGs();
    if (!gs) return;
    const order = arr(gs.order);
    const myHand = arr(obj(gs.hands)[myUid]);
    const myEv = evalDicePoker(myHand);
    const myRem = Number(obj(gs.rerolls)[myUid]) || 0;
    const myDone = Boolean(obj(gs.done)[myUid]);
    const isShow = gs.phase === 'showdown';

    if (myHand.length) {
      if ((gs.rollSeq || 0) !== lastRollSeq) {
        lastRollSeq = gs.rollSeq || 0;
        stage.throwDice(myHand, { lockedMask: locks, power: 1.0, dirY: -0.2 });
      }
      stage.setFacesInstant(myHand, {
        lockedMask: locks,
        highlightFn: isShow && gs.winnerUid === myUid ? () => true : () => false
      });
    }

    if (isShow && settledRound !== gs.roundNum) {
      settledRound = gs.roundNum;
      const iWon = gs.winnerUid === myUid;
      let payout = 0;
      if (mode === 'solo') {
        if (iWon) {
          const gain = ante * (order.length - 1);
          payout = ante + gain;
          wallet.credit(gain, true);
          audio.bigWin();
          fx.goldenRain(36);
          showToast(`⛵ 骰子梭哈奪冠！+$${fmt(gain)}`, 'gold');
        } else {
          wallet.forceDebit(ante);
          audio.lose();
          showToast(`💸 落敗 -$${fmt(ante)}`, 'error');
        }
      } else if (iWon) {
        payout = ante * order.length;
        audio.bigWin();
        fx.goldenRain(36);
      }
      const winInfo = seatInfo(gs.winnerUid);
      const winEv = evalDicePoker(arr(obj(gs.hands)[gs.winnerUid]));
      recordGameRound({
        gameId: 'dice_poker',
        mode: mode === 'solo' ? '單人' : '多人對戰',
        bet: ante,
        payout,
        net: payout - ante,
        resultBadge: iWon ? `奪冠・${myEv.label}` : `落敗・${myEv.label}`,
        detailText: `我的牌型：${myEv.label}｜贏家 ${winInfo.nickname}：${winEv.label}`,
        visualData: { type: 'dice', values: myHand },
        isWin: iWon
      });
    }

    topSlot.innerHTML = `
      <div class="dz-topbar">
        <div>
          <div class="dz-hub-title" style="font-size:15px;">⛵ 骰子梭哈（3D 鎖定重搖）</div>
          <div class="dz-hub-sub">剩餘重搖 ${myRem} 次 · ${myEv.label}</div>
        </div>
        <div class="dz-top-btns">
          <button type="button" class="gh-entry-btn" id="dp-hist-btn" aria-label="遊玩紀錄">📜 紀錄</button>
          <button type="button" class="dz-icon-btn" id="dp-exit-btn">🚪</button>
        </div>
      </div>
      <div class="dz-seats-row">
        ${order.filter((u) => u !== myUid).map((uid) => {
          const info = seatInfo(uid);
          const h = arr(obj(gs.hands)[uid]);
          const ev = isShow ? evalDicePoker(h) : null;
          const isW = isShow && gs.winnerUid === uid;
          return `
            <div class="dz-seat-pill ${isW ? 'active' : ''}">
              <span class="dz-seat-name">${esc(info.avatar)} ${esc(info.nickname)} ${isW ? '👑' : ''}</span>
              <div style="display:flex;gap:1px;">${h.map((v) => renderDieHtml(v, { size: 'xs', hidden: !isShow, highlight: isW })).join('')}</div>
              <span class="dz-seat-sub">${isShow ? ev.label : (obj(gs.done)[uid] ? '✅ 已定' : '搖骰中')}</span>
            </div>
          `;
        }).join('')}
      </div>
      <div class="dz-status-bar">
        <span>${esc(gs.log || '')}</span>
        <span class="dz-tag-pill">${myEv.label}</span>
      </div>
    `;

    botSlot.innerHTML = `
      ${renderQuickChatBar('dp')}
      <div class="dz-controls-box">
        ${!isShow ? `
          <div class="dz-btn-row">
            <button type="button" class="btn-gold" id="dp-reroll-btn" ${myDone || myRem <= 0 ? 'disabled' : ''}>🎲 重搖未鎖定 (${myRem})</button>
            <button type="button" class="btn-emerald" id="dp-stand-btn" ${myDone ? 'disabled' : ''}>✅ 定牌開獎</button>
          </div>
        ` : `
          <div class="dz-btn-row">
            <button type="button" class="btn-dark" id="dp-leave-btn">🚪 離開</button>
            ${mode === 'pvp' && isHost() && onFinish ? `<button type="button" class="btn-emerald" id="dp-podium-btn">🏆 頒獎台</button>` : ''}
            ${isHost() ? `<button type="button" class="btn-gold" id="dp-next-btn">🔄 再比一局</button>` : '<button type="button" class="btn-gold" disabled>等待房主…</button>'}
          </div>
        `}
      </div>
    `;

    topSlot.querySelector('#dp-hist-btn')?.addEventListener('click', () => {
      audio.btn();
      openGameHistoryModal(arenaEl, { gameId: 'dice_poker' });
    });
    topSlot.querySelector('#dp-exit-btn')?.addEventListener('click', () => { audio.btn(); onLeave(); });
    botSlot.querySelector('#dp-leave-btn')?.addEventListener('click', () => { audio.btn(); onLeave(); });
    botSlot.querySelector('#dp-reroll-btn')?.addEventListener('click', dispatchReroll);
    botSlot.querySelector('#dp-stand-btn')?.addEventListener('click', dispatchStand);
    botSlot.querySelector('#dp-next-btn')?.addEventListener('click', async () => {
      settledRound = -1;
      locks = [false, false, false, false, false];
      await commit(makePokerState(order, (gs.roundNum || 1) + 1, (gs.rollSeq || 1) + 1));
    });
    botSlot.querySelector('#dp-podium-btn')?.addEventListener('click', () => {
      const rankings = order.map((uid) => {
        const info = seatInfo(uid);
        const ev = evalDicePoker(arr(obj(gs.hands)[uid]));
        return { uid, nickname: info.nickname, avatar: info.avatar, isAI: Boolean(info.isAI), score: ev.rank * 1000 + ev.sum, extra: ev.label };
      });
      onFinish?.(rankings);
    });
    botSlot.querySelectorAll('[data-dz-chat]').forEach((b) => {
      b.addEventListener('click', () => {
        const text = DICE_QUICK_CHATS[Number(b.dataset.dzChat)];
        const prof = onlineService.getState().profile;
        audio.btn();
        showDiceBubble(arenaEl, prof?.nickname || '你', text);
        if (mode === 'pvp') roomService.sendQuickChat(curRoom.code, text);
      });
    });
  };

  render();

  return {
    update(nextRoom) {
      if (!alive || !nextRoom) return;
      const prevTs = lastChatTs;
      curRoom = nextRoom;
      const chat = nextRoom.feed?.chat;
      if (chat && chat.ts > prevTs) {
        lastChatTs = chat.ts;
        showDiceBubble(arenaEl, chat.sender, chat.text);
      }
      render();
      processActions();
    },
    unmount() { alive = false; stage.destroy(); }
  };
}
