import { wallet } from '../../core/wallet.js';
import { audio } from '../../core/audio.js';
import { fx } from '../../core/fx.js';
import { onlineService } from '../../core/onlineService.js';
import { roomService, AI_BACKFILL_POOL } from '../../core/roomService.js';
import { fmt, showToast } from '../../core/ui.js';
import {
  rollDice,
  isValidLiarBid,
  nextMinLiarBid,
  countLiarMatches,
  aiDecideLiar
} from './diceRules.js';
import {
  DICE_QUICK_CHATS,
  renderDieHtml,
  renderCupHtml,
  renderQuickChatBar,
  showDiceBubble
} from './diceVisual.js';

const TURN_MS = 20000;
const arr = (v) => (Array.isArray(v) ? v : []);
const obj = (v) => (v && typeof v === 'object' ? v : {});

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function makeLiarDeal({ order, livesMap, onesWildInit, turnSeat, roundNum }) {
  const hands = {};
  const views = {};
  const diceCounts = {};
  let totalDice = 0;
  order.forEach((uid) => {
    const cnt = Math.max(0, Number(livesMap[uid] ?? 5));
    const d = rollDice(cnt);
    hands[uid] = d;
    views[uid] = d;
    diceCounts[uid] = cnt;
    totalDice += cnt;
  });
  return {
    gameState: {
      game: 'dice_liar',
      order,
      roundNum,
      turnSeat,
      onesWildInit: Boolean(onesWildInit),
      onesWildActive: Boolean(onesWildInit),
      prevBid: null, // { qty, face, seat, uid }
      phase: 'shaking', // 'shaking' | 'bid' | 'reveal' | 'ended'
      diceCounts,
      totalDice,
      lives: { ...livesMap },
      views,
      revealedHands: null,
      revealResult: null,
      deadline: Date.now() + TURN_MS,
      log: '搖骰完畢！輪流喊點或按「🚨 抓！開盅！」'
    },
    hostPrivate: {
      hands,
      processedActionIds: {}
    }
  };
}

export function createInitialLiarState(room) {
  const seats = roomService.getSeatsArray(room).filter(Boolean).slice(0, 4);
  const order = seats.map((s) => s.uid);
  const livesMap = {};
  order.forEach((uid) => { livesMap[uid] = 5; });
  const { gameState, hostPrivate } = makeLiarDeal({
    order,
    livesMap,
    onesWildInit: true,
    turnSeat: 0,
    roundNum: 1
  });
  gameState._initPrivate = hostPrivate;
  gameState.phase = 'bid';
  return gameState;
}

export function mountLiarsDice(container, opts = {}) {
  const mode = opts.mode === 'pvp' ? 'pvp' : 'solo';
  const ante = Number(opts.room?.ante || opts.ante || 500);
  const onLeave = opts.onLeave || opts.onBack || (() => {});
  const onFinish = opts.onFinish || null;

  let alive = true;
  let curRoom = opts.room || null;
  let myUid = opts.myUid || 'solo_player';
  let holdPeek = false;
  let keepPeek = true;
  let elimMode = false; // 單局 / 扣命淘汰
  let bidQty = 2;
  let bidFace = 3;
  let aiTimer = 0;
  let tickTimer = 0;
  let shakeTimer = 0;
  let busy = false;
  let lastChatTs = 0;
  let settledRound = -1;

  // 單機狀態
  let soloSeats = [];
  let soloGs = null;
  let soloPriv = null;
  let pvpPriv = null;
  let lastActionIds = {};

  const isHost = () => (mode === 'solo' ? true : curRoom?.hostUid === myUid);
  const getGs = () => (mode === 'solo' ? soloGs : curRoom?.gameState);
  const getPriv = () => (mode === 'solo' ? soloPriv : pvpPriv);
  const getSeats = () => (mode === 'solo' ? soloSeats : roomService.getSeatsArray(curRoom).filter(Boolean).slice(0, 4));
  const seatInfo = (seat) => {
    const uid = arr(getGs()?.order)[seat];
    return getSeats().find((s) => s.uid === uid) || { uid, nickname: `玩家${seat + 1}`, avatar: '🎲', isAI: true, connected: true };
  };
  const isAiSeat = (seat) => {
    if (mode === 'solo') return seat !== 0;
    const s = seatInfo(seat);
    return Boolean(s.isAI || s.connected === false);
  };

  if (mode === 'solo') {
    const prof = onlineService.getState().profile;
    soloSeats = [
      { uid: 'solo_player', nickname: prof?.nickname || '你', avatar: prof?.avatar || '😎', isAI: false, connected: true },
      ...AI_BACKFILL_POOL.slice(0, 3).map((a) => ({ uid: a.id, nickname: a.nickname, avatar: a.avatar, isAI: true, connected: true }))
    ];
    const livesMap = {};
    soloSeats.forEach((s) => { livesMap[s.uid] = 5; });
    const deal = makeLiarDeal({ order: soloSeats.map((s) => s.uid), livesMap, onesWildInit: true, turnSeat: 0, roundNum: 1 });
    soloGs = deal.gameState;
    soloPriv = deal.hostPrivate;
    audio.diceCupShake();
    shakeTimer = window.setTimeout(() => {
      if (!alive || !soloGs) return;
      soloGs.phase = 'bid';
      render();
      scheduleHostLoop();
    }, 560);
  } else if (curRoom?.gameState) {
    if (curRoom.gameState._initPrivate && isHost()) {
      pvpPriv = curRoom.gameState._initPrivate;
      const cleanGs = { ...curRoom.gameState };
      delete cleanGs._initPrivate;
      roomService.updateHostPrivate(curRoom.code, pvpPriv);
      roomService.updateGameState(curRoom.code, cleanGs, true);
      curRoom = { ...curRoom, gameState: cleanGs, hostPrivate: pvpPriv };
    } else if (curRoom.hostPrivate && isHost()) {
      pvpPriv = curRoom.hostPrivate;
    }
    audio.diceCupShake();
  }

  const commit = async (nextGs, nextPriv) => {
    if (mode === 'solo') {
      soloGs = nextGs;
      soloPriv = nextPriv;
      render();
      scheduleHostLoop();
      return;
    }
    pvpPriv = nextPriv;
    await roomService.updateHostPrivate(curRoom.code, nextPriv);
    await roomService.updateGameState(curRoom.code, nextGs, true);
  };

  const nextAliveSeat = (gs, fromSeat) => {
    const order = arr(gs.order);
    for (let step = 1; step <= order.length; step += 1) {
      const s = (fromSeat + step) % order.length;
      if ((Number(obj(gs.lives)[order[s]]) || 0) > 0) return s;
    }
    return fromSeat;
  };

  const hostApplyBid = async (gs, priv, seat, qty, face, quote = '') => {
    if (!isValidLiarBid(gs.prevBid, qty, face, gs.totalDice)) return;
    const uid = arr(gs.order)[seat];
    const becomesPure = gs.onesWildActive && face === 1;
    const nextGs = {
      ...gs,
      onesWildActive: becomesPure ? false : gs.onesWildActive,
      prevBid: { qty, face, seat, uid },
      turnSeat: nextAliveSeat(gs, seat),
      deadline: Date.now() + TURN_MS,
      log: `${seatInfo(seat).nickname} 喊：${qty} 個 ${face}${becomesPure ? '（⚠️ 齋局！）' : ''}`
    };
    audio.btn();
    if (quote) {
      showDiceBubble(container, seatInfo(seat).nickname, quote);
      if (mode === 'pvp') roomService.sendQuickChat(curRoom.code, quote);
    }
    await commit(nextGs, priv);
  };

  const hostApplyCall = async (gs, priv, callerSeat, quote = '') => {
    if (!gs.prevBid) return;
    const order = arr(gs.order);
    const hands = obj(priv.hands);
    const targetFace = gs.prevBid.face;
    const actual = countLiarMatches(order.map((u) => arr(hands[u])), targetFace, gs.onesWildActive);
    const bidQtyVal = gs.prevBid.qty;
    const bidderSeat = gs.prevBid.seat;
    const callSuccess = actual < bidQtyVal;
    const loserSeat = callSuccess ? bidderSeat : callerSeat;
    const winnerSeat = callSuccess ? callerSeat : bidderSeat;
    const loserUid = order[loserSeat];
    const nextLives = { ...obj(gs.lives) };
    if (elimMode || (mode === 'pvp' && curRoom?.gameId === 'dice_liar' && false)) {
      nextLives[loserUid] = Math.max(0, (Number(nextLives[loserUid]) || 1) - 1);
    }

    const revealedHands = {};
    order.forEach((u) => { revealedHands[u] = arr(hands[u]); });

    const revealResult = {
      callerSeat,
      bidderSeat,
      winnerSeat,
      loserSeat,
      targetFace,
      bidQty: bidQtyVal,
      actual,
      onesWild: gs.onesWildActive,
      callSuccess
    };

    audio.diceCupLift();
    if (quote) showDiceBubble(container, seatInfo(callerSeat).nickname, quote);

    const aliveSeats = order.filter((u) => (Number(nextLives[u]) || 0) > 0);
    const isGameOver = !elimMode || aliveSeats.length <= 1;

    await commit({
      ...gs,
      phase: isGameOver ? 'ended' : 'reveal',
      lives: nextLives,
      revealedHands,
      revealResult,
      log: `開盅！共有 ${actual} 個 ${targetFace}${gs.onesWildActive && targetFace !== 1 ? '（含萬能1）' : ''} → ${callSuccess ? '抓吹牛成功！' : '抓失敗！'}`
    }, priv);
  };

  const hostNextRound = async (keepRule = null) => {
    const gs = getGs();
    if (!gs) return;
    const order = arr(gs.order);
    const livesMap = { ...obj(gs.lives) };
    if (!elimMode) {
      order.forEach((u) => { livesMap[u] = 5; });
    }
    const nextTurn = gs.revealResult ? nextAliveSeat({ order, lives: livesMap }, gs.revealResult.loserSeat) : 0;
    const nextWild = keepRule !== null ? keepRule : Boolean(gs.onesWildInit);
    const deal = makeLiarDeal({
      order,
      livesMap,
      onesWildInit: nextWild,
      turnSeat: nextTurn,
      roundNum: (gs.roundNum || 1) + 1
    });
    deal.gameState.phase = 'bid';
    audio.diceCupShake();
    await commit(deal.gameState, deal.hostPrivate);
  };

  const processActions = async () => {
    if (mode !== 'pvp' || !isHost() || busy || !curRoom?.actions) return;
    const gs = getGs();
    const priv = getPriv();
    if (!gs || !priv) return;
    const actions = obj(curRoom.actions);
    const processed = obj(priv.processedActionIds);
    for (const [uid, act] of Object.entries(actions)) {
      if (!act?.id || processed[uid] === act.id || lastActionIds[uid] === act.id) continue;
      lastActionIds[uid] = act.id;
      const seat = arr(gs.order).indexOf(uid);
      if (seat < 0) continue;
      busy = true;
      try {
        priv.processedActionIds = { ...processed, [uid]: act.id };
        if (act.type === 'bid' && gs.phase === 'bid' && gs.turnSeat === seat) {
          await hostApplyBid(gs, priv, seat, act.payload?.qty, act.payload?.face);
        } else if (act.type === 'call' && gs.phase === 'bid' && gs.turnSeat === seat) {
          await hostApplyCall(gs, priv, seat);
        } else if (act.type === 'toggleWild' && !gs.prevBid && gs.phase === 'bid') {
          await commit({ ...gs, onesWildInit: !gs.onesWildInit, onesWildActive: !gs.onesWildInit }, priv);
        }
      } finally { busy = false; }
      break;
    }
  };

  const dispatch = async (type, payload = {}) => {
    const gs = getGs();
    if (!gs) return;
    const mySeat = arr(gs.order).indexOf(myUid);
    if (mySeat < 0) return;

    if (mode === 'solo' || isHost()) {
      const priv = getPriv();
      if (!priv || busy) return;
      busy = true;
      try {
        if (type === 'bid' && gs.phase === 'bid' && gs.turnSeat === mySeat) {
          await hostApplyBid(gs, priv, mySeat, payload.qty, payload.face);
        } else if (type === 'call' && gs.phase === 'bid' && gs.turnSeat === mySeat) {
          await hostApplyCall(gs, priv, mySeat);
        } else if (type === 'toggleWild' && !gs.prevBid && gs.phase === 'bid') {
          await commit({ ...gs, onesWildInit: !gs.onesWildInit, onesWildActive: !gs.onesWildInit }, priv);
        } else if (type === 'nextRound') {
          await hostNextRound();
        }
      } finally { busy = false; }
      return;
    }

    await roomService.submitPlayerAction(curRoom.code, {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type,
      payload,
      ts: Date.now()
    });
  };

  const scheduleHostLoop = () => {
    if (aiTimer) { window.clearTimeout(aiTimer); aiTimer = 0; }
    if (!alive || !isHost()) return;
    const gs = getGs();
    const priv = getPriv();
    if (!gs || !priv || gs.phase !== 'bid') return;
    const seat = gs.turnSeat;
    const uid = arr(gs.order)[seat];
    if (isAiSeat(seat)) {
      aiTimer = window.setTimeout(async () => {
        if (!alive || busy) return;
        const g = getGs();
        const p = getPriv();
        if (!g || !p || g.phase !== 'bid' || g.turnSeat !== seat) return;
        busy = true;
        try {
          const dec = aiDecideLiar(arr(obj(p.hands)[uid]), g.prevBid, g.totalDice, g.onesWildActive);
          if (dec.action === 'call' && g.prevBid) {
            await hostApplyCall(g, p, seat, dec.quote);
          } else {
            await hostApplyBid(g, p, seat, dec.qty, dec.face, dec.quote);
          }
        } finally { busy = false; }
      }, 950);
    } else {
      const rem = Math.max(0, (gs.deadline || Date.now()) - Date.now());
      aiTimer = window.setTimeout(async () => {
        if (!alive || busy) return;
        const g = getGs();
        const p = getPriv();
        if (!g || !p || g.phase !== 'bid' || g.turnSeat !== seat) return;
        busy = true;
        try {
          const min = nextMinLiarBid(g.prevBid, g.totalDice);
          if (g.prevBid && !isValidLiarBid(g.prevBid, min.qty, min.face, g.totalDice)) {
            await hostApplyCall(g, p, seat, '⏰ 超時自動開盅！');
          } else {
            await hostApplyBid(g, p, seat, min.qty, min.face, '⏰ 超時自動喊點');
          }
        } finally { busy = false; }
      }, rem + 150);
    }
  };

  const render = () => {
    if (!alive || !container) return;
    const gs = getGs();
    if (!gs) return;
    const order = arr(gs.order);
    const mySeat = Math.max(0, order.indexOf(myUid));
    const myDice = arr(obj(gs.views)[myUid]);
    const myTurn = gs.phase === 'bid' && gs.turnSeat === mySeat;
    const revealed = gs.phase === 'reveal' || gs.phase === 'ended';
    const remSec = Math.max(0, Math.ceil(((gs.deadline || Date.now()) - Date.now()) / 1000));

    // 自動調整最小合法喊點
    if (!isValidLiarBid(gs.prevBid, bidQty, bidFace, gs.totalDice)) {
      const min = nextMinLiarBid(gs.prevBid, gs.totalDice);
      bidQty = min.qty;
      bidFace = min.face;
    }

    // 結算
    if (gs.phase === 'ended' && gs.revealResult && settledRound !== gs.roundNum) {
      settledRound = gs.roundNum;
      const rr = gs.revealResult;
      const iWon = rr.winnerSeat === mySeat;
      if (mode === 'solo') {
        const pot = ante * (order.length - 1);
        if (iWon) {
          wallet.credit(pot, true);
          audio.bigWin();
          fx.goldenRain(36);
          showToast(`🏆 吹牛勝利！獲得 +$${fmt(pot)}`, 'gold');
          if (pot >= 1000) {
            onlineService.publishAnnouncement({
              game: '吹牛大話骰',
              amount: pot,
              text: `🤥 恭喜【${onlineService.getState().profile.nickname}】在【吹牛】贏得 +$${fmt(pot)} 籌碼！`
            });
          }
        } else {
          wallet.forceDebit(ante);
          audio.lose();
          showToast(`💸 吹牛落敗 -$${fmt(ante)}`, 'error');
        }
      } else if (iWon) {
        audio.bigWin();
        fx.goldenRain(36);
      }
    }

    const res = gs.revealResult;
    const wildActiveNow = gs.onesWildActive && (!res || res.targetFace !== 1);

    const oppSeats = order.map((_, s) => s).filter((s) => s !== mySeat);
    const canSubmitBid = myTurn && isValidLiarBid(gs.prevBid, bidQty, bidFace, gs.totalDice);

    container.innerHTML = `
      <div class="dz-arena" id="dz-liar-root">
        <div class="dz-topbar">
          <div>
            <div class="dz-hub-title" style="font-size:15px;">🤥 吹牛（大話骰）</div>
            <div class="dz-hub-sub">共 ${gs.totalDice} 顆骰 · ${gs.onesWildActive ? '⭐ 1點萬能(飛)' : '⚠️ 齋局(1不萬能)'} · ⏱ ${remSec}s</div>
          </div>
          <div class="dz-top-tools">
            ${!gs.prevBid && isHost() && gs.phase === 'bid' ? `<button type="button" class="dz-icon-btn" id="liar-wild-btn" title="切換1點萬能">${gs.onesWildInit ? '飛' : '齋'}</button>` : ''}
            <button type="button" class="dz-icon-btn" id="liar-exit-btn" aria-label="離開">🚪</button>
          </div>
        </div>

        <div class="dz-seats-row">
          ${oppSeats.map((s) => {
            const info = seatInfo(s);
            const cnt = obj(gs.diceCounts)[info.uid] ?? 5;
            const oppDice = revealed ? arr(obj(gs.revealedHands)[info.uid]) : [];
            const diceHtml = revealed
              ? oppDice.map((d) => renderDieHtml(d, {
                size: 'xs',
                highlight: d === res?.targetFace || (wildActiveNow && d === 1),
                dim: res && d !== res.targetFace && !(wildActiveNow && d === 1)
              })).join('')
              : renderCupHtml({ shaking: gs.phase === 'shaking', lifted: false, label: `${cnt}顆` });
            return `
              <div class="dz-seat-pill ${gs.phase === 'bid' && gs.turnSeat === s ? 'active' : ''}">
                <span class="dz-seat-name">${esc(info.avatar)} ${esc(info.nickname)}</span>
                <div style="display:flex;gap:2px;flex-wrap:wrap;justify-content:center;">${diceHtml}</div>
                <span class="dz-seat-sub">${info.isAI ? '🤖AI' : info.connected === false ? '⚡代打' : '真人'} · ${cnt}骰</span>
              </div>
            `;
          }).join('')}
        </div>

        <div class="dz-status-bar">
          <span>${esc(gs.log || '')}</span>
          <span class="dz-tag-pill">底注 $${fmt(ante)}</span>
        </div>

        <div class="dz-stage-body">
          <div class="dz-liar-bid-banner">
            ${gs.prevBid
              ? `目前最大喊點：<b>${esc(seatInfo(gs.prevBid.seat).nickname)}</b> → <span>${gs.prevBid.qty} 個 ${gs.prevBid.face}</span>`
              : '尚未有人喊點 · 請起手喊點'}
          </div>

          ${res ? `
            <div style="text-align:center;padding:8px;border-radius:12px;background:rgba(0,0,0,0.48);border:1.5px solid ${res.callSuccess ? '#34d399' : '#fb7185'};">
              <div style="font-size:15px;font-weight:900;color:#fef08a;">全場共有 ${res.actual} 個 ${res.targetFace}（喊 ${res.bidQty} 個）</div>
              <div style="font-size:12.5px;font-weight:800;color:${res.callSuccess ? '#6ee7b7' : '#fda4af'};margin-top:3px;">
                ${res.callSuccess ? `✅ ${esc(seatInfo(res.callerSeat).nickname)} 抓吹牛成功！` : `❌ 抓失敗！${esc(seatInfo(res.bidderSeat).nickname)} 沒吹牛！`}
              </div>
            </div>
          ` : ''}

          <div style="text-align:center;">
            <div style="font-size:11px;color:#fde68a;font-weight:800;margin-bottom:4px;">
              我的骰盅（${myDice.length} 顆）
              <button type="button" id="liar-peek-mode" style="margin-left:6px;padding:2px 8px;min-height:30px;border-radius:999px;background:rgba(255,255,255,0.12);color:#fff;font-size:10px;font-weight:800;">
                ${keepPeek ? '👁️ 常駐顯示' : '🙈 按住偷看'}
              </button>
            </div>
            ${renderCupHtml({
              shaking: gs.phase === 'shaking',
              lifted: revealed || keepPeek || holdPeek,
              label: '按住偷看',
              innerHtml: myDice.map((d) => renderDieHtml(d, {
                size: 'md',
                highlight: revealed && (d === res?.targetFace || (wildActiveNow && d === 1)),
                dim: revealed && res && d !== res.targetFace && !(wildActiveNow && d === 1)
              })).join('')
            })}
          </div>
        </div>

        ${renderQuickChatBar('liar')}

        ${gs.phase === 'bid' ? `
          <div class="dz-controls-box">
            <div class="dz-stepper-row">
              <div class="dz-stepper">
                <button type="button" id="liar-q-dec">−</button>
                <span><b>${bidQty}</b> 個</span>
                <button type="button" id="liar-q-inc">＋</button>
              </div>
              <div class="dz-stepper">
                <button type="button" id="liar-f-dec">−</button>
                <span>${bidFace} 點</span>
                <button type="button" id="liar-f-inc">＋</button>
              </div>
            </div>
            <div class="dz-btn-row">
              <button type="button" class="btn-gold" id="liar-bid-btn" ${canSubmitBid ? '' : 'disabled'}>📣 喊 ${bidQty}個${bidFace}</button>
              <button type="button" class="btn-crimson dz-call-btn" id="liar-call-btn" ${myTurn && gs.prevBid ? '' : 'disabled'}>🚨 抓！開盅！</button>
            </div>
          </div>
        ` : `
          <div class="dz-controls-box">
            <div class="dz-btn-row">
              <button type="button" class="btn-dark" id="liar-leave-end">🚪 離開</button>
              ${mode === 'pvp' && gs.phase === 'ended' && isHost() ? `<button type="button" class="btn-gold" id="liar-podium-btn">🏆 頒獎台結算</button>` : ''}
              ${(mode === 'solo' || isHost()) ? `<button type="button" class="btn-gold" id="liar-next-btn">🔄 再來一局</button>` : '<button type="button" class="btn-gold" disabled>等待房主…</button>'}
            </div>
          </div>
        `}
      </div>
    `;

    container.querySelector('#liar-exit-btn')?.addEventListener('click', () => { audio.btn(); onLeave(); });
    container.querySelector('#liar-leave-end')?.addEventListener('click', () => { audio.btn(); onLeave(); });
    container.querySelector('#liar-wild-btn')?.addEventListener('click', () => dispatch('toggleWild'));
    container.querySelector('#liar-peek-mode')?.addEventListener('click', () => {
      audio.btn();
      keepPeek = !keepPeek;
      render();
    });
    const cup = container.querySelector('.dz-cup-stage');
    if (!keepPeek && !revealed && cup) {
      cup.addEventListener('pointerdown', () => { holdPeek = true; cup.classList.add('lifted'); });
      const off = () => { holdPeek = false; cup.classList.remove('lifted'); };
      cup.addEventListener('pointerup', off);
      cup.addEventListener('pointercancel', off);
    }

    container.querySelector('#liar-q-dec')?.addEventListener('click', () => { bidQty = Math.max(1, bidQty - 1); audio.btn(); render(); });
    container.querySelector('#liar-q-inc')?.addEventListener('click', () => { bidQty = Math.min(gs.totalDice, bidQty + 1); audio.btn(); render(); });
    container.querySelector('#liar-f-dec')?.addEventListener('click', () => { bidFace = Math.max(1, bidFace - 1); audio.btn(); render(); });
    container.querySelector('#liar-f-inc')?.addEventListener('click', () => { bidFace = Math.min(6, bidFace + 1); audio.btn(); render(); });
    container.querySelector('#liar-bid-btn')?.addEventListener('click', () => dispatch('bid', { qty: bidQty, face: bidFace }));
    container.querySelector('#liar-call-btn')?.addEventListener('click', () => dispatch('call'));
    container.querySelector('#liar-next-btn')?.addEventListener('click', () => {
      settledRound = -1;
      dispatch('nextRound');
    });
    container.querySelector('#liar-podium-btn')?.addEventListener('click', () => {
      if (!onFinish) return;
      const wSeat = gs.revealResult?.winnerSeat ?? 0;
      const rankings = order.map((uid, s) => {
        const info = seatInfo(s);
        return {
          uid,
          nickname: info.nickname,
          avatar: info.avatar,
          isAI: Boolean(info.isAI),
          score: s === wSeat ? 100 : (Number(obj(gs.lives)[uid]) || 0),
          extra: s === wSeat ? '抓吹牛大勝！' : '惜敗'
        };
      });
      onFinish(rankings);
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

  const tick = () => {
    if (!alive) return;
    const gs = getGs();
    if (gs?.phase === 'bid') {
      const sub = container.querySelector('.dz-hub-sub');
      const remSec = Math.max(0, Math.ceil(((gs.deadline || Date.now()) - Date.now()) / 1000));
      if (sub) sub.textContent = `共 ${gs.totalDice} 顆骰 · ${gs.onesWildActive ? '⭐ 1點萬能(飛)' : '⚠️ 齋局(1不萬能)'} · ⏱ ${remSec}s`;
    }
    tickTimer = window.setTimeout(tick, 500);
  };

  render();
  tick();
  scheduleHostLoop();

  return {
    update(nextRoom) {
      if (!alive || !nextRoom) return;
      const prevTs = lastChatTs;
      curRoom = nextRoom;
      if (isHost() && nextRoom.hostPrivate && !pvpPriv) pvpPriv = nextRoom.hostPrivate;
      const chat = nextRoom.feed?.chat;
      if (chat && chat.ts > prevTs) {
        lastChatTs = chat.ts;
        showDiceBubble(container, chat.sender, chat.text);
      }
      render();
      processActions();
      scheduleHostLoop();
    },
    unmount() {
      alive = false;
      if (aiTimer) window.clearTimeout(aiTimer);
      if (tickTimer) window.clearTimeout(tickTimer);
      if (shakeTimer) window.clearTimeout(shakeTimer);
    }
  };
}
