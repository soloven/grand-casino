import { wallet } from '../../core/wallet.js';
import { audio } from '../../core/audio.js';
import { fx } from '../../core/fx.js';
import { onlineService } from '../../core/onlineService.js';
import { roomService, AI_BACKFILL_POOL } from '../../core/roomService.js';
import { fmt, showToast } from '../../core/ui.js';
import { rollDice, scoreFarkleSelection, hasAnyFarkleScore, aiPickFarkleStep } from './diceRules.js';
import { DICE_QUICK_CHATS, mountDiceStage, renderQuickChatBar, showDiceBubble } from './diceVisual.js';
import { recordGameRound } from '../../core/gameHistory.js';
import { openGameHistoryModal } from '../../ui/historyModal.js';

const TARGET = 2000;
const arr = (v) => (Array.isArray(v) ? v : []);
const obj = (v) => (v && typeof v === 'object' ? v : {});
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function makeGreedState(order) {
  const scores = {};
  order.forEach((uid) => { scores[uid] = 0; });
  const firstRoll = rollDice(6);
  return {
    game: 'dice_greed',
    order,
    scores,
    turnIdx: 0,
    roundNum: 1,
    rollSeq: 1,
    dice: firstRoll,
    turnScore: 0,
    phase: hasAnyFarkleScore(firstRoll) ? 'pick' : 'bust',
    winnerUid: null,
    log: hasAnyFarkleScore(firstRoll) ? '點選 3D 得分骰，見好就收或上滑繼續拚！' : '💥 開局爆掉！換下一家'
  };
}

export function createInitialGreedState(room) {
  const seats = roomService.getSeatsArray(room).filter(Boolean).slice(0, 4);
  return makeGreedState(seats.map((s) => s.uid));
}

export function mountGreedDice(container, opts = {}) {
  const mode = opts.mode === 'pvp' ? 'pvp' : 'solo';
  const ante = Number(opts.room?.ante || opts.ante || 500);
  const onLeave = opts.onLeave || opts.onBack || (() => {});
  const onFinish = opts.onFinish || null;

  let alive = true;
  let curRoom = opts.room || null;
  let myUid = opts.myUid || 'solo_player';
  let selSet = new Set();
  let soloSeats = [];
  let soloGs = null;
  let aiTimer = 0;
  let busy = false;
  let lastActionIds = {};
  let settled = false;
  let lastChatTs = 0;
  let lastRollSeq = -1;

  container.innerHTML = `
    <div class="dz-arena" id="gd-arena">
      <div id="gd-top-slot" style="flex-shrink:0;display:flex;flex-direction:column;gap:4px;"></div>
      <div class="dz-canvas-slot" id="gd-canvas-slot"></div>
      <div id="gd-bot-slot" style="flex-shrink:0;display:flex;flex-direction:column;gap:4px;"></div>
    </div>
  `;
  const arenaEl = container.querySelector('#gd-arena');
  const topSlot = container.querySelector('#gd-top-slot');
  const canvasSlot = container.querySelector('#gd-canvas-slot');
  const botSlot = container.querySelector('#gd-bot-slot');

  const isHost = () => (mode === 'solo' ? true : curRoom?.hostUid === myUid);
  const getGs = () => (mode === 'solo' ? soloGs : curRoom?.gameState);
  const getSeats = () => (mode === 'solo' ? soloSeats : roomService.getSeatsArray(curRoom).filter(Boolean).slice(0, 4));
  const seatInfo = (uid) => getSeats().find((s) => s.uid === uid) || { uid, nickname: '玩家', avatar: '🔥', isAI: true };
  const isAiUid = (uid) => (mode === 'solo' ? uid !== myUid : Boolean(seatInfo(uid).isAI || seatInfo(uid).connected === false));

  if (mode === 'solo') {
    const prof = onlineService.getState().profile;
    soloSeats = [
      { uid: 'solo_player', nickname: prof?.nickname || '你', avatar: prof?.avatar || '😎', isAI: false },
      ...AI_BACKFILL_POOL.slice(0, 3).map((a) => ({ uid: a.id, nickname: a.nickname, avatar: a.avatar, isAI: true }))
    ];
    soloGs = makeGreedState(soloSeats.map((s) => s.uid));
  }

  const stage = mountDiceStage(canvasSlot, {
    scene: 'felt',
    count: 6,
    dieSize: 17.5,
    interactiveDice: true,
    allowFlick: true,
    hint: '點擊 3D 骰子選分 · 滑動甩出繼續拚！',
    initialFaces: arr(getGs()?.dice || [1, 2, 3, 4, 5, 6]),
    onDieTap(idx) {
      const gs = getGs();
      if (!gs || gs.phase !== 'pick' || arr(gs.order)[gs.turnIdx] !== myUid) return;
      if (selSet.has(idx)) selSet.delete(idx);
      else selSet.add(idx);
      audio.btn();
      render();
    },
    onFlickThrow() {
      const gs = getGs();
      if (gs?.phase === 'pick' && arr(gs.order)[gs.turnIdx] === myUid && selSet.size > 0) {
        dispatchStep(false);
      }
    }
  });

  const commit = async (nextGs) => {
    selSet.clear();
    if (mode === 'solo') { soloGs = nextGs; render(); scheduleAi(); return; }
    await roomService.updateGameState(curRoom.code, nextGs, true);
  };

  const passNextTurn = async (gs, logText) => {
    const order = arr(gs.order);
    const nextIdx = (gs.turnIdx + 1) % order.length;
    const nextRound = nextIdx === 0 ? (gs.roundNum || 1) + 1 : (gs.roundNum || 1);
    const scores = obj(gs.scores);
    const reached = order.some((u) => (Number(scores[u]) || 0) >= TARGET);
    if (reached || nextRound > 5) {
      let bestUid = order[0];
      let bestScore = Number(scores[bestUid]) || 0;
      order.forEach((u) => {
        const sc = Number(scores[u]) || 0;
        if (sc > bestScore) { bestScore = sc; bestUid = u; }
      });
      await commit({ ...gs, phase: 'ended', winnerUid: bestUid, log: `🏆 ${seatInfo(bestUid).nickname} 以 ${fmt(bestScore)} 分奪冠！` });
      return;
    }
    const fresh = rollDice(6);
    const ok = hasAnyFarkleScore(fresh);
    await commit({
      ...gs,
      turnIdx: nextIdx,
      roundNum: nextRound,
      rollSeq: (gs.rollSeq || 1) + 1,
      dice: fresh,
      turnScore: 0,
      phase: ok ? 'pick' : 'bust',
      log: ok ? logText : `💥 ${seatInfo(order[nextIdx]).nickname} 貪心爆掉！`
    });
  };

  const applyStep = async (uid, indices, bank) => {
    const gs = getGs();
    if (!gs || gs.phase !== 'pick' || arr(gs.order)[gs.turnIdx] !== uid) return;
    const dice = arr(gs.dice);
    const vals = arr(indices).map((i) => dice[i]).filter((v) => v >= 1 && v <= 6);
    const sc = scoreFarkleSelection(vals);
    if (!sc.valid) return;
    const newTurn = (gs.turnScore || 0) + sc.score;
    const scores = { ...obj(gs.scores) };
    if (bank) {
      scores[uid] = (Number(scores[uid]) || 0) + newTurn;
      audio.win();
      await passNextTurn({ ...gs, scores }, `💰 ${seatInfo(uid).nickname} 見好就收 +${newTurn} 分！`);
      return;
    }
    const remainCount = dice.length - indices.length;
    const hotDice = remainCount === 0;
    const nextDice = rollDice(hotDice ? 6 : remainCount);
    if (hotDice) showDiceBubble(arenaEl, seatInfo(uid).nickname, '✨ HOT DICE！6 顆全重擲！');
    if (!hasAnyFarkleScore(nextDice)) {
      audio.lose();
      showDiceBubble(arenaEl, seatInfo(uid).nickname, '😱 爆掉啦！本回合歸零');
      await commit({ ...gs, rollSeq: (gs.rollSeq || 1) + 1, dice: nextDice, turnScore: 0, phase: 'bust', log: `💥 ${seatInfo(uid).nickname} 貪心爆掉！失去 ${newTurn} 分` });
      return;
    }
    await commit({
      ...gs,
      rollSeq: (gs.rollSeq || 1) + 1,
      dice: nextDice,
      turnScore: newTurn,
      phase: 'pick',
      log: `${hotDice ? '✨ HOT DICE！' : ''}已暫存 ${newTurn} 分，繼續選骰！`
    });
  };

  const scheduleAi = () => {
    if (aiTimer) { window.clearTimeout(aiTimer); aiTimer = 0; }
    if (!alive || !isHost()) return;
    const gs = getGs();
    if (!gs || gs.phase === 'ended') return;
    const uid = arr(gs.order)[gs.turnIdx];
    if (gs.phase === 'bust') {
      aiTimer = window.setTimeout(() => { if (alive && getGs()?.phase === 'bust') passNextTurn(getGs(), '輪到下一位擲骰'); }, 1000);
      return;
    }
    if (uid && isAiUid(uid) && gs.phase === 'pick') {
      aiTimer = window.setTimeout(async () => {
        if (!alive || busy) return;
        const g = getGs();
        if (!g || g.phase !== 'pick' || arr(g.order)[g.turnIdx] !== uid) return;
        busy = true;
        try {
          const dec = aiPickFarkleStep(arr(g.dice), g.turnScore || 0, Number(obj(g.scores)[uid]) || 0, TARGET);
          await applyStep(uid, dec.indices, dec.bank);
        } finally { busy = false; }
      }, 950);
    }
  };

  const processActions = async () => {
    if (mode !== 'pvp' || !isHost() || busy || !curRoom?.actions) return;
    for (const [uid, act] of Object.entries(obj(curRoom.actions))) {
      if (!act?.id || lastActionIds[uid] === act.id) continue;
      lastActionIds[uid] = act.id;
      if (act.type === 'step') await applyStep(uid, act.payload?.indices, Boolean(act.payload?.bank));
    }
  };

  const dispatchStep = async (bank) => {
    const gs = getGs();
    if (!gs) return;
    const indices = [...selSet];
    const dice = arr(gs.dice);
    const sc = scoreFarkleSelection(indices.map((i) => dice[i]));
    if (!sc.valid) { showToast(sc.label, 'error'); return; }
    if (mode === 'solo' || isHost()) await applyStep(myUid, indices, bank);
    else {
      await roomService.submitPlayerAction(curRoom.code, {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: 'step',
        payload: { indices, bank },
        ts: Date.now()
      });
    }
  };

  const render = () => {
    if (!alive) return;
    const gs = getGs();
    if (!gs) return;
    const order = arr(gs.order);
    const curUid = order[gs.turnIdx];
    const myTurn = gs.phase === 'pick' && curUid === myUid;
    const dice = arr(gs.dice);
    const selVals = [...selSet].map((i) => dice[i]);
    const preview = selVals.length ? scoreFarkleSelection(selVals) : { valid: false, score: 0, label: '點選 3D 得分骰（1/5/三條/順子/三對）' };

    if ((gs.rollSeq || 0) !== lastRollSeq) {
      lastRollSeq = gs.rollSeq || 0;
      stage.throwDice(dice, { power: 1.1, dirY: -0.25 });
    }
    stage.setFacesInstant(dice, { selectedSet: selSet });

    if (gs.phase === 'ended' && !settled) {
      settled = true;
      const iWon = gs.winnerUid === myUid;
      let payout = 0;
      if (mode === 'solo') {
        if (iWon) {
          const gain = ante * (order.length - 1);
          payout = ante + gain;
          wallet.credit(gain, true);
          audio.bigWin();
          fx.goldenRain(36);
          showToast(`🔥 貪心骰子奪冠！+$${fmt(gain)}`, 'gold');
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
      const myScore = Number(obj(gs.scores)[myUid]) || 0;
      const topOpp = Math.max(0, ...order.filter((u) => u !== myUid).map((u) => Number(obj(gs.scores)[u]) || 0));
      recordGameRound({
        gameId: 'greed_dice',
        mode: mode === 'solo' ? '單人' : '多人對戰',
        bet: ante,
        payout,
        net: payout - ante,
        resultBadge: iWon ? `奪冠・${fmt(myScore)}分` : `落敗・${fmt(myScore)}分`,
        detailText: `我的總分 ${fmt(myScore)} 分｜對手最高 ${fmt(topOpp)} 分（共 ${gs.roundNum} 輪）`,
        isWin: iWon
      });
    }

    topSlot.innerHTML = `
      <div class="dz-topbar">
        <div>
          <div class="dz-hub-title" style="font-size:15px;">🔥 貪心骰子（6 顆 3D 物理）</div>
          <div class="dz-hub-sub">先達 ${fmt(TARGET)} 分或 5 輪 · 第 ${gs.roundNum}/5 輪</div>
        </div>
        <div class="dz-top-btns">
          <button type="button" class="gh-entry-btn" id="gd-hist-btn" aria-label="遊玩紀錄">📜 紀錄</button>
          <button type="button" class="dz-icon-btn" id="gd-exit-btn">🚪</button>
        </div>
      </div>
      <div class="dz-seats-row">
        ${order.map((uid) => {
          const info = seatInfo(uid);
          return `
            <div class="dz-seat-pill ${curUid === uid && gs.phase !== 'ended' ? 'active' : ''} ${uid === myUid ? 'me' : ''}">
              <span class="dz-seat-name">${esc(info.avatar)} ${esc(info.nickname)} ${gs.winnerUid === uid ? '👑' : ''}</span>
              <span class="dz-seat-sub">${fmt(obj(gs.scores)[uid] || 0)} 分</span>
            </div>
          `;
        }).join('')}
      </div>
      <div class="dz-status-bar">
        <span>${esc(gs.log || '')}</span>
        <span class="dz-tag-pill">暫存 ${fmt(gs.turnScore || 0)}</span>
      </div>
      <div style="text-align:center;font-size:11.5px;font-weight:900;color:${preview.valid ? '#6ee7b7' : '#fde68a'};">${esc(preview.label)}</div>
    `;

    botSlot.innerHTML = `
      <div style="text-align:center;font-size:10px;color:#fecdd3;font-weight:700;">1=100 · 5=50 · 三條=點×100（111=1000）· 1~6順=1500 · 三對=750</div>
      ${renderQuickChatBar('gd')}
      <div class="dz-controls-box">
        ${gs.phase !== 'ended' ? `
          <div class="dz-btn-row">
            <button type="button" class="btn-emerald" id="gd-bank-btn" ${myTurn && preview.valid ? '' : 'disabled'}>💰 見好就收 (+${(gs.turnScore || 0) + preview.score})</button>
            <button type="button" class="btn-crimson" id="gd-push-btn" ${myTurn && preview.valid ? '' : 'disabled'}>🔥 繼續拚 (${dice.length - selSet.size === 0 ? 'HOT 6' : `${dice.length - selSet.size}骰`})</button>
          </div>
        ` : `
          <div class="dz-btn-row">
            <button type="button" class="btn-dark" id="gd-leave-btn">🚪 離開</button>
            ${mode === 'pvp' && isHost() && onFinish ? `<button type="button" class="btn-emerald" id="gd-podium-btn">🏆 頒獎台</button>` : ''}
            ${isHost() ? `<button type="button" class="btn-gold" id="gd-next-btn">🔄 再戰一場</button>` : '<button type="button" class="btn-gold" disabled>等待房主…</button>'}
          </div>
        `}
      </div>
    `;

    topSlot.querySelector('#gd-hist-btn')?.addEventListener('click', () => {
      audio.btn();
      openGameHistoryModal(arenaEl, { gameId: 'greed_dice' });
    });
    topSlot.querySelector('#gd-exit-btn')?.addEventListener('click', () => { audio.btn(); onLeave(); });
    botSlot.querySelector('#gd-leave-btn')?.addEventListener('click', () => { audio.btn(); onLeave(); });
    botSlot.querySelector('#gd-bank-btn')?.addEventListener('click', () => dispatchStep(true));
    botSlot.querySelector('#gd-push-btn')?.addEventListener('click', () => dispatchStep(false));
    botSlot.querySelector('#gd-next-btn')?.addEventListener('click', async () => { settled = false; await commit(makeGreedState(order)); });
    botSlot.querySelector('#gd-podium-btn')?.addEventListener('click', () => {
      const rankings = order.map((uid) => {
        const info = seatInfo(uid);
        return { uid, nickname: info.nickname, avatar: info.avatar, isAI: Boolean(info.isAI), score: Number(obj(gs.scores)[uid]) || 0, extra: `${fmt(obj(gs.scores)[uid] || 0)} 分` };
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
  scheduleAi();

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
      scheduleAi();
    },
    unmount() {
      alive = false;
      if (aiTimer) window.clearTimeout(aiTimer);
      stage.destroy();
    }
  };
}
