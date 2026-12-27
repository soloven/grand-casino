import { wallet } from '../../core/wallet.js';
import { audio } from '../../core/audio.js';
import { fx } from '../../core/fx.js';
import { onlineService } from '../../core/onlineService.js';
import { roomService, AI_BACKFILL_POOL } from '../../core/roomService.js';
import { fmt, showToast } from '../../core/ui.js';
import { rollDice, evalDicePoker, compareDicePoker, aiPickPokerLocks } from './diceRules.js';
import { DICE_QUICK_CHATS, renderDieHtml, renderQuickChatBar, showDiceBubble } from './diceVisual.js';

const arr = (v) => (Array.isArray(v) ? v : []);
const obj = (v) => (v && typeof v === 'object' ? v : {});
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function makePokerState(order, roundNum = 1) {
  const hands = {};
  const rerolls = {};
  const lockedDone = {};
  order.forEach((uid) => {
    hands[uid] = rollDice(5);
    rerolls[uid] = 2;
    lockedDone[uid] = false;
  });
  return {
    game: 'dice_poker',
    order,
    roundNum,
    hands,
    rerolls,
    done: lockedDone,
    phase: 'roll', // 'roll' | 'showdown'
    winnerUid: null,
    log: '點擊骰子鎖定 🔒，最多可免費重搖 2 次！'
  };
}

export function createInitialDicePokerState(room) {
  const seats = roomService.getSeatsArray(room).filter(Boolean).slice(0, 4);
  return makePokerState(seats.map((s) => s.uid), 1);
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
    soloGs = makePokerState(soloSeats.map((s) => s.uid), 1);
    audio.diceCupShake();
  }

  const commit = async (nextGs) => {
    if (mode === 'solo') {
      soloGs = nextGs;
      render();
      return;
    }
    await roomService.updateGameState(curRoom.code, nextGs, true);
  };

  const finishIfAllDone = async (gs) => {
    const order = arr(gs.order);
    const hands = { ...obj(gs.hands) };
    const done = { ...obj(gs.done) };
    // 幫 AI 完成兩次重搖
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
    await commit({
      ...gs,
      hands,
      done,
      phase: 'showdown',
      winnerUid: bestUid,
      log: `🏆 ${seatInfo(bestUid).nickname} 以【${bestEv.label}】奪冠！`
    });
  };

  const applyReroll = async (uid, lockArr) => {
    const gs = getGs();
    if (!gs || gs.phase !== 'roll' || obj(gs.done)[uid]) return;
    const rem = Number(obj(gs.rerolls)[uid]) || 0;
    if (rem <= 0) return;
    const nextHand = arr(obj(gs.hands)[uid]).map((v, i) => (lockArr[i] ? v : rollDice(1)[0]));
    const nextRem = rem - 1;
    audio.diceCupShake();
    const updated = {
      ...gs,
      hands: { ...obj(gs.hands), [uid]: nextHand },
      rerolls: { ...obj(gs.rerolls), [uid]: nextRem },
      done: { ...obj(gs.done), [uid]: nextRem === 0 }
    };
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
    if (!alive || !container) return;
    const gs = getGs();
    if (!gs) return;
    const order = arr(gs.order);
    const myHand = arr(obj(gs.hands)[myUid]);
    const myEv = evalDicePoker(myHand);
    const myRem = Number(obj(gs.rerolls)[myUid]) || 0;
    const myDone = Boolean(obj(gs.done)[myUid]);
    const isShow = gs.phase === 'showdown';

    if (isShow && settledRound !== gs.roundNum) {
      settledRound = gs.roundNum;
      if (mode === 'solo') {
        if (gs.winnerUid === myUid) {
          const gain = ante * (order.length - 1);
          wallet.credit(gain, true);
          audio.bigWin();
          fx.goldenRain(36);
          showToast(`⛵ 骰子梭哈奪冠！+$${fmt(gain)}`, 'gold');
        } else {
          wallet.forceDebit(ante);
          audio.lose();
          showToast(`💸 落敗 -$${fmt(ante)}`, 'error');
        }
      } else if (gs.winnerUid === myUid) {
        audio.bigWin();
        fx.goldenRain(36);
      }
    }

    container.innerHTML = `
      <div class="dz-arena">
        <div class="dz-topbar">
          <div>
            <div class="dz-hub-title" style="font-size:15px;">⛵ 骰子梭哈（快艇對決）</div>
            <div class="dz-hub-sub">剩餘重搖 ${myRem} 次 · 五條快艇最大</div>
          </div>
          <button type="button" class="dz-icon-btn" id="dp-exit-btn">🚪</button>
        </div>

        <div class="dz-status-bar">
          <span>${esc(gs.log || '')}</span>
          <span class="dz-tag-pill">${myEv.label}</span>
        </div>

        <div class="dz-stage-body">
          ${order.filter((u) => u !== myUid).map((uid) => {
            const info = seatInfo(uid);
            const h = arr(obj(gs.hands)[uid]);
            const ev = isShow ? evalDicePoker(h) : null;
            const isW = isShow && gs.winnerUid === uid;
            return `
              <div style="padding:7px;border-radius:11px;background:rgba(12,4,8,0.7);border:1.5px solid ${isW ? '#fde047' : 'rgba(255,255,255,0.14)'};display:flex;align-items:center;justify-content:space-between;gap:5px;">
                <div style="min-width:0;">
                  <div style="font-size:11.5px;font-weight:900;color:#fff;">${esc(info.avatar)} ${esc(info.nickname)} ${isW ? '👑' : ''}</div>
                  <div style="font-size:9.5px;color:#fde68a;font-weight:800;">${isShow ? ev.label : (obj(gs.done)[uid] ? '✅ 已定牌' : '搖骰中…')}</div>
                </div>
                <div style="display:flex;gap:3px;">
                  ${h.map((v) => renderDieHtml(v, { size: 'xs', hidden: !isShow, highlight: isW })).join('')}
                </div>
              </div>
            `;
          }).join('')}

          <div style="text-align:center;margin-top:4px;">
            <div style="font-size:11.5px;color:#fef08a;font-weight:900;margin-bottom:4px;">我的手骰（點擊 🔒 鎖定）· ${myEv.label}</div>
            <div class="dz-dice-tray">
              ${myHand.map((v, i) => `
                <button type="button" class="dz-dice-btn" data-dp-idx="${i}" ${isShow || myDone ? 'disabled' : ''}>
                  ${renderDieHtml(v, { size: 'lg', locked: locks[i], highlight: isShow && gs.winnerUid === myUid })}
                </button>
              `).join('')}
            </div>
          </div>
        </div>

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
      </div>
    `;

    container.querySelector('#dp-exit-btn')?.addEventListener('click', () => { audio.btn(); onLeave(); });
    container.querySelector('#dp-leave-btn')?.addEventListener('click', () => { audio.btn(); onLeave(); });
    container.querySelectorAll('[data-dp-idx]').forEach((b) => {
      b.addEventListener('click', () => {
        if (isShow || myDone) return;
        const i = Number(b.dataset.dpIdx);
        locks[i] = !locks[i];
        audio.btn();
        render();
      });
    });
    container.querySelector('#dp-reroll-btn')?.addEventListener('click', dispatchReroll);
    container.querySelector('#dp-stand-btn')?.addEventListener('click', dispatchStand);
    container.querySelector('#dp-next-btn')?.addEventListener('click', async () => {
      settledRound = -1;
      locks = [false, false, false, false, false];
      audio.diceCupShake();
      await commit(makePokerState(order, (gs.roundNum || 1) + 1));
    });
    container.querySelector('#dp-podium-btn')?.addEventListener('click', () => {
      const rankings = order.map((uid) => {
        const info = seatInfo(uid);
        const ev = evalDicePoker(arr(obj(gs.hands)[uid]));
        return { uid, nickname: info.nickname, avatar: info.avatar, isAI: Boolean(info.isAI), score: ev.rank * 1000 + ev.sum, extra: ev.label };
      });
      onFinish?.(rankings);
    });
    container.querySelectorAll('[data-dz-chat]').forEach((b) => {
      b.addEventListener('click', () => {
        const text = DICE_QUICK_CHATS[Number(b.dataset.dzChat)];
        const prof = onlineService.getState().profile;
        audio.btn();
        showDiceBubble(container, prof?.nickname || '你', text);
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
        showDiceBubble(container, chat.sender, chat.text);
      }
      render();
      processActions();
    },
    unmount() {
      alive = false;
    }
  };
}
