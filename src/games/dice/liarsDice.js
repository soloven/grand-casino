import { wallet } from '../../core/wallet.js';
import { audio } from '../../core/audio.js';
import { fx } from '../../core/fx.js';
import { onlineService } from '../../core/onlineService.js';
import { roomService, AI_BACKFILL_POOL } from '../../core/roomService.js';
import { fmt, showToast } from '../../core/ui.js';
import { recordGameRound } from '../../core/gameHistory.js';
import { openGameHistoryModal } from '../../ui/historyModal.js';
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
  mountDiceStage,
  renderQuickChatBar,
  showDiceBubble
} from './diceVisual.js';

const TURN_MS = 20000;
const arr = (v) => (Array.isArray(v) ? v : []);
const obj = (v) => (v && typeof v === 'object' ? v : {});
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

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
      prevBid: null,
      phase: 'shaking',
      diceCounts,
      totalDice,
      lives: { ...livesMap },
      views,
      revealedHands: null,
      revealResult: null,
      deadline: Date.now() + TURN_MS,
      log: '搖骰完畢！壓住骰盅左右搖 / 上滑掀一角偷看！'
    },
    hostPrivate: { hands, processedActionIds: {} }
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
  let keepPeek = false; // 預設支援手指按住上滑掀盅偷看，亦可一鍵切換常駐顯示
  let elimMode = false;
  let bidQty = 2;
  let bidFace = 3;
  let aiTimer = 0;
  let tickTimer = 0;
  let shakeTimer = 0;
  let busy = false;
  let lastChatTs = 0;
  let settledRound = -1;
  let lastRoundShown = -1;

  let soloSeats = [];
  let soloGs = null;
  let soloPriv = null;
  let pvpPriv = null;
  let lastActionIds = {};

  // 持久化 3 區外殼（確保 3D 搖盅與手指掀盅手勢流暢不中斷）
  container.innerHTML = `
    <div class="dz-arena" id="dz-liar-root">
      <div id="liar-top-slot" style="display:flex;flex-direction:column;gap:5px;flex-shrink:0;"></div>
      <div class="dz-canvas-slot" id="liar-canvas-slot"></div>
      <div id="liar-bot-slot" style="display:flex;flex-direction:column;gap:5px;flex-shrink:0;"></div>
    </div>
  `;
  const arenaEl = container.querySelector('#dz-liar-root');
  const topSlot = container.querySelector('#liar-top-slot');
  const canvasSlot = container.querySelector('#liar-canvas-slot');
  const botSlot = container.querySelector('#liar-bot-slot');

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
    }, 600);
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

  const stage = mountDiceStage(canvasSlot, {
    scene: 'cup',
    count: 5,
    dieSize: 19,
    keepPeek,
    cupRevealed: false,
    initialFaces: arr(obj(getGs()?.views)[myUid]).length ? arr(obj(getGs()?.views)[myUid]) : [1, 2, 3, 4, 5],
    hint: '🖐️ 壓住左右搖盅 · 上滑掀一角偷看'
  });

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
      showDiceBubble(arenaEl, seatInfo(seat).nickname, quote);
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
    const nextLives = { ...obj(gs.lives) };
    if (elimMode) {
      const loserUid = order[loserSeat];
      nextLives[loserUid] = Math.max(0, (Number(nextLives[loserUid]) || 1) - 1);
    }
    const revealedHands = {};
    order.forEach((u) => { revealedHands[u] = arr(hands[u]); });

    audio.diceCupLift();
    if (quote) showDiceBubble(arenaEl, seatInfo(callerSeat).nickname, quote);
    const aliveSeats = order.filter((u) => (Number(nextLives[u]) || 0) > 0);
    const isGameOver = !elimMode || aliveSeats.length <= 1;

    await commit({
      ...gs,
      phase: isGameOver ? 'ended' : 'reveal',
      lives: nextLives,
      revealedHands,
      revealResult: {
        callerSeat,
        bidderSeat,
        winnerSeat,
        loserSeat,
        targetFace,
        bidQty: bidQtyVal,
        actual,
        onesWild: gs.onesWildActive,
        callSuccess
      },
      log: `開盅！共有 ${actual} 個 ${targetFace}${gs.onesWildActive && targetFace !== 1 ? '（含萬能1）' : ''} → ${callSuccess ? '抓吹牛成功！' : '抓失敗！'}`
    }, priv);
  };

  const hostNextRound = async (keepRule = null) => {
    const gs = getGs();
    if (!gs) return;
    const order = arr(gs.order);
    const livesMap = { ...obj(gs.lives) };
    if (!elimMode) order.forEach((u) => { livesMap[u] = 5; });
    const nextTurn = gs.revealResult ? nextAliveSeat({ order, lives: livesMap }, gs.revealResult.loserSeat) : 0;
    const deal = makeLiarDeal({
      order,
      livesMap,
      onesWildInit: keepRule !== null ? keepRule : Boolean(gs.onesWildInit),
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
    const processed = obj(priv.processedActionIds);
    for (const [uid, act] of Object.entries(obj(curRoom.actions))) {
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
          if (dec.action === 'call' && g.prevBid) await hostApplyCall(g, p, seat, dec.quote);
          else await hostApplyBid(g, p, seat, dec.qty, dec.face, dec.quote);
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
    if (!alive) return;
    const gs = getGs();
    if (!gs) return;
    const order = arr(gs.order);
    const mySeat = Math.max(0, order.indexOf(myUid));
    const myDice = arr(obj(gs.views)[myUid]);
    const myTurn = gs.phase === 'bid' && gs.turnSeat === mySeat;
    const revealed = gs.phase === 'reveal' || gs.phase === 'ended';
    const remSec = Math.max(0, Math.ceil(((gs.deadline || Date.now()) - Date.now()) / 1000));
    const res = gs.revealResult;
    const wildActiveNow = gs.onesWildActive && (!res || res.targetFace !== 1);

    // 同步 3D 骰盅內的 5 顆象牙白骰子與狀態
    stage.setCupState({
      revealed,
      keepPeek,
      shaking: gs.phase === 'shaking'
    });
    if (myDice.length) {
      stage.setFacesInstant(myDice, {
        highlightFn: revealed && res ? (v) => v === res.targetFace || (wildActiveNow && v === 1) : () => false,
        dimFn: revealed && res ? (v) => v !== res.targetFace && !(wildActiveNow && v === 1) : () => false
      });
      if (gs.roundNum !== lastRoundShown) {
        lastRoundShown = gs.roundNum;
        if (gs.phase === 'shaking') stage.throwDice(myDice, { power: 1.0 });
      }
    }

    if (!isValidLiarBid(gs.prevBid, bidQty, bidFace, gs.totalDice)) {
      const min = nextMinLiarBid(gs.prevBid, gs.totalDice);
      bidQty = min.qty;
      bidFace = min.face;
    }

    if (gs.phase === 'ended' && gs.revealResult && settledRound !== gs.roundNum) {
      settledRound = gs.roundNum;
      const rr = gs.revealResult;
      const iWon = rr.winnerSeat === mySeat;
      let payout = 0;
      if (mode === 'solo') {
        const pot = ante * (order.length - 1);
        if (iWon) {
          payout = ante + pot;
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
        payout = ante * order.length;
        audio.bigWin();
        fx.goldenRain(36);
      }
      const caller = rr.callerSeat != null ? seatInfo(rr.callerSeat).nickname : '對手';
      recordGameRound({
        gameId: 'liars_dice',
        mode: mode === 'solo' ? '單人' : '多人對戰',
        bet: ante,
        payout,
        net: payout - ante,
        resultBadge: iWon ? '勝・抓吹牛成功' : '敗・吹牛失手',
        detailText: `最後喊點：${rr.bidQty || rr.qty || '?'}個${rr.targetFace || '?'}｜實際開出 ${rr.actualCount ?? rr.actual ?? '?'} 個｜${caller} 抓牌`,
        isWin: iWon
      });
    }

    const oppSeats = order.map((_, s) => s).filter((s) => s !== mySeat);
    const canSubmitBid = myTurn && isValidLiarBid(gs.prevBid, bidQty, bidFace, gs.totalDice);

    topSlot.innerHTML = `
      <div class="dz-topbar">
        <div>
          <div class="dz-hub-title" style="font-size:15px;">🤥 吹牛（3D 搖盅掀看）</div>
          <div class="dz-hub-sub" id="liar-sub-txt">共 ${gs.totalDice} 顆骰 · ${gs.onesWildActive ? '⭐ 1點萬能(飛)' : '⚠️ 齋局(1不萬能)'} · ⏱ ${remSec}s</div>
        </div>
        <div class="dz-top-tools">
          <button type="button" class="gh-entry-btn" id="liar-hist-btn" aria-label="遊玩紀錄">📜 紀錄</button>
          <button type="button" class="dz-icon-btn" id="liar-peek-mode" title="切換常駐顯示/滑動偷看">${keepPeek ? '👁️' : '🙈'}</button>
          ${!gs.prevBid && isHost() && gs.phase === 'bid' ? `<button type="button" class="dz-icon-btn" id="liar-wild-btn">${gs.onesWildInit ? '飛' : '齋'}</button>` : ''}
          <button type="button" class="dz-icon-btn" id="liar-exit-btn">🚪</button>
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
      <div class="dz-liar-bid-banner">
        ${gs.prevBid
          ? `最大喊點：<b>${esc(seatInfo(gs.prevBid.seat).nickname)}</b> → <span>${gs.prevBid.qty} 個 ${gs.prevBid.face}</span>`
          : '尚未有人喊點 · 請起手喊點'}
      </div>
      ${res ? `
        <div style="text-align:center;padding:5px 8px;border-radius:10px;background:rgba(0,0,0,0.52);border:1.5px solid ${res.callSuccess ? '#34d399' : '#fb7185'};">
          <div style="font-size:13px;font-weight:900;color:#fef08a;">全場共有 ${res.actual} 個 ${res.targetFace}（喊 ${res.bidQty} 個）</div>
          <div style="font-size:11px;font-weight:800;color:${res.callSuccess ? '#6ee7b7' : '#fda4af'};">
            ${res.callSuccess ? `✅ ${esc(seatInfo(res.callerSeat).nickname)} 抓吹牛成功！` : `❌ 抓失敗！${esc(seatInfo(res.bidderSeat).nickname)} 沒吹牛！`}
          </div>
        </div>
      ` : ''}
    `;

    botSlot.innerHTML = `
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
            ${mode === 'pvp' && gs.phase === 'ended' && isHost() ? `<button type="button" class="btn-gold" id="liar-podium-btn">🏆 頒獎台</button>` : ''}
            ${(mode === 'solo' || isHost()) ? `<button type="button" class="btn-gold" id="liar-next-btn">🔄 再來一局</button>` : '<button type="button" class="btn-gold" disabled>等待房主…</button>'}
          </div>
        </div>
      `}
    `;

    topSlot.querySelector('#liar-hist-btn')?.addEventListener('click', () => {
      audio.btn();
      openGameHistoryModal(arenaEl, { gameId: 'liars_dice' });
    });
    topSlot.querySelector('#liar-exit-btn')?.addEventListener('click', () => { audio.btn(); onLeave(); });
    topSlot.querySelector('#liar-wild-btn')?.addEventListener('click', () => dispatch('toggleWild'));
    topSlot.querySelector('#liar-peek-mode')?.addEventListener('click', () => {
      audio.btn();
      keepPeek = !keepPeek;
      stage.setCupState({ keepPeek });
      stage.setHint(keepPeek ? '👁️ 已固定顯示 · 可隨時切回偷看' : '🖐️ 壓住左右搖盅 · 上滑掀一角偷看');
      render();
    });

    botSlot.querySelector('#liar-leave-end')?.addEventListener('click', () => { audio.btn(); onLeave(); });
    botSlot.querySelector('#liar-q-dec')?.addEventListener('click', () => { bidQty = Math.max(1, bidQty - 1); audio.btn(); render(); });
    botSlot.querySelector('#liar-q-inc')?.addEventListener('click', () => { bidQty = Math.min(gs.totalDice, bidQty + 1); audio.btn(); render(); });
    botSlot.querySelector('#liar-f-dec')?.addEventListener('click', () => { bidFace = Math.max(1, bidFace - 1); audio.btn(); render(); });
    botSlot.querySelector('#liar-f-inc')?.addEventListener('click', () => { bidFace = Math.min(6, bidFace + 1); audio.btn(); render(); });
    botSlot.querySelector('#liar-bid-btn')?.addEventListener('click', () => dispatch('bid', { qty: bidQty, face: bidFace }));
    botSlot.querySelector('#liar-call-btn')?.addEventListener('click', () => dispatch('call'));
    botSlot.querySelector('#liar-next-btn')?.addEventListener('click', () => { settledRound = -1; dispatch('nextRound'); });
    botSlot.querySelector('#liar-podium-btn')?.addEventListener('click', () => {
      if (!onFinish) return;
      const wSeat = gs.revealResult?.winnerSeat ?? 0;
      const rankings = order.map((uid, s) => {
        const info = seatInfo(s);
        return { uid, nickname: info.nickname, avatar: info.avatar, isAI: Boolean(info.isAI), score: s === wSeat ? 100 : (Number(obj(gs.lives)[uid]) || 0), extra: s === wSeat ? '抓吹牛大勝！' : '惜敗' };
      });
      onFinish(rankings);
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

  const tick = () => {
    if (!alive) return;
    const gs = getGs();
    if (gs?.phase === 'bid') {
      const sub = topSlot.querySelector('#liar-sub-txt');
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
        showDiceBubble(arenaEl, chat.sender, chat.text);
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
      stage.destroy();
    }
  };
}
