import { wallet } from '../../core/wallet.js';
import { audio } from '../../core/audio.js';
import { fx } from '../../core/fx.js';
import { onlineService } from '../../core/onlineService.js';
import { roomService, AI_BACKFILL_POOL } from '../../core/roomService.js';
import { fmt, showToast } from '../../core/ui.js';
import { rollDice, evalHighLow, compareHighLow } from './diceRules.js';
import { DICE_QUICK_CHATS, renderDieHtml, mountDiceStage, renderQuickChatBar, showDiceBubble } from './diceVisual.js';
import { recordGameRound } from '../../core/gameHistory.js';
import { openGameHistoryModal } from '../../ui/historyModal.js';

const arr = (v) => (Array.isArray(v) ? v : []);
const obj = (v) => (v && typeof v === 'object' ? v : {});
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function makeDeal(order, roundNum = 1, mult = 1, rollSeq = 1) {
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
    rollSeq,
    mult,
    phase: 'peek',
    hands,
    decided,
    deadline: Date.now() + 20000,
    winnerUid: null,
    log: '已搖出 3 顆骰！2 明 1 暗（滑動可重甩視效 / 開骰揭曉）'
  };
}

export function createInitialHighLowState(room) {
  const seats = roomService.getSeatsArray(room).filter(Boolean).slice(0, 4);
  return makeDeal(seats.map((s) => s.uid), 1, 1, 1);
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
  let lastActionIds = {};
  let settledRound = -1;
  let lastChatTs = 0;
  let lastRollSeq = -1;

  container.innerHTML = `
    <div class="dz-arena" id="hl-arena">
      <div id="hl-top-slot" style="flex-shrink:0;display:flex;flex-direction:column;gap:4px;"></div>
      <div class="dz-canvas-slot" id="hl-canvas-slot"></div>
      <div id="hl-bot-slot" style="flex-shrink:0;display:flex;flex-direction:column;gap:4px;"></div>
    </div>
  `;
  const arenaEl = container.querySelector('#hl-arena');
  const topSlot = container.querySelector('#hl-top-slot');
  const canvasSlot = container.querySelector('#hl-canvas-slot');
  const botSlot = container.querySelector('#hl-bot-slot');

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
    soloGs = makeDeal(soloSeats.map((s) => s.uid), 1, 1, 1);
  }

  const stage = mountDiceStage(canvasSlot, {
    scene: 'felt',
    count: 3,
    dieSize: 23,
    allowFlick: true,
    hint: '🖐️ 我的 3 顆骰（2 明 1 暗）',
    initialFaces: arr(obj(getGs()?.hands)[myUid] || [1, 2, 3]),
    onFlickThrow(gesture) {
      const gs = getGs();
      if (gs && !obj(gs.decided)[myUid] && gs.phase === 'peek') {
        stage.throwDice(arr(obj(gs.hands)[myUid]), { power: gesture.power, dirX: gesture.dirX, dirY: gesture.dirY });
      }
    }
  });

  const commit = async (nextGs) => {
    if (mode === 'solo') { soloGs = nextGs; render(); return; }
    await roomService.updateGameState(curRoom.code, nextGs, true);
  };

  const revealAll = async (gs) => {
    const order = arr(gs.order);
    let bestUid = order[0];
    let bestEv = evalHighLow(arr(obj(gs.hands)[bestUid]));
    for (const uid of order.slice(1)) {
      const ev = evalHighLow(arr(obj(gs.hands)[uid]));
      if (compareHighLow(ev, bestEv) > 0) { bestEv = ev; bestUid = uid; }
    }
    audio.diceCupLift();
    await commit({ ...gs, phase: 'reveal', winnerUid: bestUid, log: `🏆 ${seatInfo(bestUid).nickname} 以【${bestEv.label}】通吃！` });
  };

  const applyDecision = async (uid, raise) => {
    const gs = getGs();
    if (!gs || gs.phase !== 'peek') return;
    const nextMult = raise ? Math.min(2, (gs.mult || 1) * 2) : (gs.mult || 1);
    const nextDec = { ...obj(gs.decided), [uid]: true };
    const updated = { ...gs, mult: nextMult, decided: nextDec };
    if (raise) showDiceBubble(arenaEl, seatInfo(uid).nickname, '🔥 加碼 ×2！');
    if (mode === 'solo' || arr(gs.order).every((u) => nextDec[u] || seatInfo(u).isAI)) {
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
      try { if (act.type === 'decide') await applyDecision(uid, Boolean(act.payload?.raise)); }
      finally { busy = false; }
    }
  };

  const dispatch = async (raise) => {
    if (mode === 'solo' || isHost()) await applyDecision(myUid, raise);
    else {
      await roomService.submitPlayerAction(curRoom.code, {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: 'decide',
        payload: { raise },
        ts: Date.now()
      });
    }
  };

  const render = () => {
    if (!alive) return;
    const gs = getGs();
    if (!gs) return;
    const order = arr(gs.order);
    const isRev = gs.phase === 'reveal';
    const myDice = arr(obj(gs.hands)[myUid]);

    if (myDice.length) {
      if ((gs.rollSeq || 0) !== lastRollSeq) {
        lastRollSeq = gs.rollSeq || 0;
        stage.throwDice(myDice, { power: 1.05, dirY: -0.25 });
      }
      stage.setFacesInstant(myDice, {
        hiddenMask: isRev ? [false, false, false] : [false, false, true],
        highlightFn: isRev && gs.winnerUid === myUid ? () => true : () => false
      });
    }

    if (isRev && settledRound !== gs.roundNum) {
      settledRound = gs.roundNum;
      const stake = ante * (gs.mult || 1);
      const iWon = gs.winnerUid === myUid;
      let payout = 0;
      if (mode === 'solo') {
        if (iWon) {
          const gain = stake * (order.length - 1);
          payout = stake + gain;
          wallet.credit(gain, true);
          audio.bigWin();
          fx.goldenRain(30);
          showToast(`🎉 比大小勝利！+$${fmt(gain)}`, 'gold');
        } else {
          wallet.forceDebit(stake);
          audio.lose();
          showToast(`💸 落敗 -$${fmt(stake)}`, 'error');
        }
      } else if (iWon) {
        payout = stake * order.length;
        audio.bigWin();
        fx.goldenRain(30);
      }
      const myEv = evalHighLow(myDice);
      const winInfo = seatInfo(gs.winnerUid);
      const winEv = evalHighLow(arr(obj(gs.hands)[gs.winnerUid]));
      recordGameRound({
        gameId: 'dice_highlow',
        mode: mode === 'solo' ? '單人' : '多人對戰',
        bet: stake,
        payout,
        net: payout - stake,
        resultBadge: iWon ? `勝・${myEv.label}` : `敗・${winInfo.nickname}勝`,
        detailText: `我的骰面：${myEv.label} (${myDice.join('-')})｜贏家 ${winInfo.nickname}：${winEv.label}`,
        visualData: { type: 'dice', values: myDice },
        isWin: iWon
      });
    }

    topSlot.innerHTML = `
      <div class="dz-topbar">
        <div>
          <div class="dz-hub-title" style="font-size:15px;">🎲 骰子比大小（3D 絨布桌）</div>
          <div class="dz-hub-sub">豹子 &gt; 順子 &gt; 對子 &gt; 點數 · 倍率 ×${gs.mult || 1}</div>
        </div>
        <div class="dz-top-btns">
          <button type="button" class="gh-entry-btn" id="hl-hist-btn" aria-label="遊玩紀錄">📜 紀錄</button>
          <button type="button" class="dz-icon-btn" id="hl-exit-btn">🚪</button>
        </div>
      </div>
      <div class="dz-seats-row">
        ${order.filter((u) => u !== myUid).map((uid) => {
          const info = seatInfo(uid);
          const d = arr(obj(gs.hands)[uid]);
          const ev = isRev ? evalHighLow(d) : null;
          const isW = isRev && gs.winnerUid === uid;
          return `
            <div class="dz-seat-pill ${isW ? 'active' : ''}">
              <span class="dz-seat-name">${esc(info.avatar)} ${esc(info.nickname)} ${isW ? '👑' : ''}</span>
              <div style="display:flex;gap:2px;">${d.map((val) => renderDieHtml(val, { size: 'xs', hidden: !isRev, highlight: isW })).join('')}</div>
              <span class="dz-seat-sub">${isRev ? ev.label : '待開骰'}</span>
            </div>
          `;
        }).join('')}
      </div>
      <div class="dz-status-bar">
        <span>${esc(gs.log || '')}</span>
        <span class="dz-tag-pill">$${fmt(ante * (gs.mult || 1))}</span>
      </div>
    `;

    botSlot.innerHTML = `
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
    `;

    topSlot.querySelector('#hl-hist-btn')?.addEventListener('click', () => {
      audio.btn();
      openGameHistoryModal(arenaEl, { gameId: 'dice_highlow' });
    });
    topSlot.querySelector('#hl-exit-btn')?.addEventListener('click', () => { audio.btn(); onLeave(); });
    botSlot.querySelector('#hl-leave-btn')?.addEventListener('click', () => { audio.btn(); onLeave(); });
    botSlot.querySelector('#hl-raise-btn')?.addEventListener('click', () => dispatch(true));
    botSlot.querySelector('#hl-open-btn')?.addEventListener('click', () => dispatch(false));
    botSlot.querySelector('#hl-next-btn')?.addEventListener('click', async () => {
      settledRound = -1;
      await commit(makeDeal(order, (gs.roundNum || 1) + 1, 1, (gs.rollSeq || 1) + 1));
    });
    botSlot.querySelector('#hl-podium-btn')?.addEventListener('click', () => {
      const rankings = order.map((uid) => {
        const info = seatInfo(uid);
        const ev = evalHighLow(arr(obj(gs.hands)[uid]));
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
