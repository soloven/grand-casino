import { wallet } from '../../core/wallet.js';
import { audio } from '../../core/audio.js';
import { fx } from '../../core/fx.js';
import { onlineService } from '../../core/onlineService.js';
import { roomService, AI_BACKFILL_POOL } from '../../core/roomService.js';
import { fmt, showToast } from '../../core/ui.js';
import { rollDice, evalHighLow, compareHighLow } from './diceRules.js';
import { DICE_QUICK_CHATS, renderDieHtml, renderQuickChatBar, showDiceBubble } from './diceVisual.js';

const arr = (v) => (Array.isArray(v) ? v : []);
const obj = (v) => (v && typeof v === 'object' ? v : {});
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function makeDeal(order, roundNum = 1, mult = 1) {
  const hands = {};
  const decided = {};
  order.forEach((uid) => {
    hands[uid] = rollDice(3);
    decided[uid] = false;
  });
  return {
    game: 'dice_highlow',
    order,
    roundNum,
    mult,
    phase: 'peek', // 'peek' | 'reveal'
    hands,
    decided,
    deadline: Date.now() + 20000,
    winnerUid: null,
    log: '已搖出 3 顆骰！查看 2 明 1 暗決定加碼或開骰'
  };
}

export function createInitialHighLowState(room) {
  const seats = roomService.getSeatsArray(room).filter(Boolean).slice(0, 4);
  return makeDeal(seats.map((s) => s.uid), 1, 1);
}

export function mountDiceHighLow(container, opts = {}) {
  const mode = opts.mode === 'pvp' ? 'pvp' : 'solo';
  const ante = Number(opts.room?.ante || opts.ante || 500);
  const onLeave = opts.onLeave || opts.onBack || (() => {});
  const onFinish = opts.onFinish || null;

  let alive = true;
  let curRoom = opts.room || null;
  let myUid = opts.myUid || 'solo_player';
  let soloSeats = [];
  let soloGs = null;
  let busy = false;
  let aiTimer = 0;
  let lastActionIds = {};
  let settledRound = -1;
  let lastChatTs = 0;

  const isHost = () => (mode === 'solo' ? true : curRoom?.hostUid === myUid);
  const getGs = () => (mode === 'solo' ? soloGs : curRoom?.gameState);
  const getSeats = () => (mode === 'solo' ? soloSeats : roomService.getSeatsArray(curRoom).filter(Boolean).slice(0, 4));
  const seatInfo = (uid) => getSeats().find((s) => s.uid === uid) || { uid, nickname: '玩家', avatar: '🎲', isAI: true };

  if (mode === 'solo') {
    const prof = onlineService.getState().profile;
    soloSeats = [
      { uid: 'solo_player', nickname: prof?.nickname || '你', avatar: prof?.avatar || '😎', isAI: false },
      ...AI_BACKFILL_POOL.slice(0, 3).map((a) => ({ uid: a.id, nickname: a.nickname, avatar: a.avatar, isAI: true }))
    ];
    soloGs = makeDeal(soloSeats.map((s) => s.uid), 1, 1);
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

  const revealAll = async (gs) => {
    const order = arr(gs.order);
    let bestUid = order[0];
    let bestEv = evalHighLow(arr(obj(gs.hands)[bestUid]));
    for (const uid of order.slice(1)) {
      const ev = evalHighLow(arr(obj(gs.hands)[uid]));
      if (compareHighLow(ev, bestEv) > 0) {
        bestEv = ev;
        bestUid = uid;
      }
    }
    audio.diceCupLift();
    await commit({
      ...gs,
      phase: 'reveal',
      winnerUid: bestUid,
      log: `🏆 ${seatInfo(bestUid).nickname} 以【${bestEv.label}】通吃！`
    });
  };

  const applyDecision = async (uid, raise) => {
    const gs = getGs();
    if (!gs || gs.phase !== 'peek') return;
    const nextMult = raise ? Math.min(2, (gs.mult || 1) * 2) : (gs.mult || 1);
    const nextDec = { ...obj(gs.decided), [uid]: true };
    const updated = { ...gs, mult: nextMult, decided: nextDec };
    if (raise) showDiceBubble(container, seatInfo(uid).nickname, '🔥 加碼 ×2！');
    if (mode === 'solo' || uid === myUid && arr(gs.order).every((u) => nextDec[u] || seatInfo(u).isAI)) {
      await revealAll(updated);
    } else if (arr(gs.order).every((u) => nextDec[u])) {
      await revealAll(updated);
    } else {
      await commit(updated);
    }
  };

  const processActions = async () => {
    if (mode !== 'pvp' || !isHost() || busy || !curRoom?.actions) return;
    for (const [uid, act] of Object.entries(obj(curRoom.actions))) {
      if (!act?.id || lastActionIds[uid] === act.id) continue;
      lastActionIds[uid] = act.id;
      busy = true;
      try {
        if (act.type === 'decide') await applyDecision(uid, Boolean(act.payload?.raise));
      } finally { busy = false; }
    }
  };

  const dispatch = async (raise) => {
    if (mode === 'solo' || isHost()) {
      await applyDecision(myUid, raise);
    } else {
      await roomService.submitPlayerAction(curRoom.code, {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: 'decide',
        payload: { raise },
        ts: Date.now()
      });
    }
  };

  const render = () => {
    if (!alive || !container) return;
    const gs = getGs();
    if (!gs) return;
    const order = arr(gs.order);
    const isRev = gs.phase === 'reveal';
    const myDice = arr(obj(gs.hands)[myUid]);
    const myEval = evalHighLow(myDice);

    if (isRev && settledRound !== gs.roundNum) {
      settledRound = gs.roundNum;
      const stake = ante * (gs.mult || 1);
      if (mode === 'solo') {
        if (gs.winnerUid === myUid) {
          const gain = stake * (order.length - 1);
          wallet.credit(gain, true);
          audio.bigWin();
          fx.goldenRain(30);
          showToast(`🎉 比大小勝利！+$${fmt(gain)}`, 'gold');
        } else {
          wallet.forceDebit(stake);
          audio.lose();
          showToast(`💸 落敗 -$${fmt(stake)}`, 'error');
        }
      } else if (gs.winnerUid === myUid) {
        audio.bigWin();
        fx.goldenRain(30);
      }
    }

    container.innerHTML = `
      <div class="dz-arena">
        <div class="dz-topbar">
          <div>
            <div class="dz-hub-title" style="font-size:15px;">🎲 骰子比大小（3骰極速 PK）</div>
            <div class="dz-hub-sub">豹子 &gt; 順子 &gt; 對子 &gt; 點數 · 倍率 ×${gs.mult || 1}</div>
          </div>
          <button type="button" class="dz-icon-btn" id="hl-exit-btn">🚪</button>
        </div>

        <div class="dz-status-bar">
          <span>${esc(gs.log || '')}</span>
          <span class="dz-tag-pill">底注 $${fmt(ante * (gs.mult || 1))}</span>
        </div>

        <div class="dz-stage-body">
          ${order.map((uid) => {
            const info = seatInfo(uid);
            const d = arr(obj(gs.hands)[uid]);
            const isMe = uid === myUid;
            const showFull = isRev;
            const ev = showFull ? evalHighLow(d) : null;
            const isWin = isRev && gs.winnerUid === uid;
            return `
              <div style="padding:8px;border-radius:12px;background:rgba(12,4,8,0.72);border:1.5px solid ${isWin ? '#fde047' : isMe ? '#38bdf8' : 'rgba(255,255,255,0.14)'};display:flex;align-items:center;justify-content:space-between;gap:6px;">
                <div style="min-width:0;">
                  <div style="font-size:12px;font-weight:900;color:#fff;">${esc(info.avatar)} ${esc(info.nickname)} ${isWin ? '👑' : ''}</div>
                  <div style="font-size:10px;color:${isWin ? '#fde047' : '#cbd5e1'};font-weight:800;">${showFull ? ev.label : (isMe ? '2 明 1 暗（開牌揭曉）' : '等待開骰…')}</div>
                </div>
                <div style="display:flex;gap:4px;">
                  ${d.map((val, i) => renderDieHtml(val, { size: 'sm', hidden: !showFull && !(isMe && i < 2), highlight: isWin })).join('')}
                </div>
              </div>
            `;
          }).join('')}
        </div>

        ${renderQuickChatBar('hl')}

        <div class="dz-controls-box">
          ${!isRev ? `
            <div class="dz-btn-row">
              <button type="button" class="btn-crimson" id="hl-raise-btn" ${obj(gs.decided)[myUid] ? 'disabled' : ''}>🔥 加碼 ×2</button>
              <button type="button" class="btn-gold" id="hl-open-btn" ${obj(gs.decided)[myUid] ? 'disabled' : ''}>👐 全體開骰</button>
            </div>
          ` : `
            <div class="dz-btn-row">
              <button type="button" class="btn-dark" id="hl-leave-btn">🚪 離開</button>
              ${mode === 'pvp' && isHost() && onFinish ? `<button type="button" class="btn-emerald" id="hl-podium-btn">🏆 頒獎台</button>` : ''}
              ${isHost() ? `<button type="button" class="btn-gold" id="hl-next-btn">🔄 再比一局</button>` : '<button type="button" class="btn-gold" disabled>等待房主…</button>'}
            </div>
          `}
        </div>
      </div>
    `;

    container.querySelector('#hl-exit-btn')?.addEventListener('click', () => { audio.btn(); onLeave(); });
    container.querySelector('#hl-leave-btn')?.addEventListener('click', () => { audio.btn(); onLeave(); });
    container.querySelector('#hl-raise-btn')?.addEventListener('click', () => dispatch(true));
    container.querySelector('#hl-open-btn')?.addEventListener('click', () => dispatch(false));
    container.querySelector('#hl-next-btn')?.addEventListener('click', async () => {
      settledRound = -1;
      audio.diceCupShake();
      await commit(makeDeal(order, (gs.roundNum || 1) + 1, 1));
    });
    container.querySelector('#hl-podium-btn')?.addEventListener('click', () => {
      const rankings = order.map((uid) => {
        const info = seatInfo(uid);
        const ev = evalHighLow(arr(obj(gs.hands)[uid]));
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
      if (aiTimer) window.clearTimeout(aiTimer);
    }
  };
}
