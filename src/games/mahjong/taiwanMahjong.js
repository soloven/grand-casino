import { wallet } from '../../core/wallet.js';
import { audio } from '../../core/audio.js';
import { fx } from '../../core/fx.js';
import { pachinkoFX } from '../../core/pachinkoFX.js';
import { lcdStage } from '../../core/lcdStage.js';
import { burstConfig } from '../../core/burstConfig.js';
import { onlineService } from '../../core/onlineService.js';
import { roomService, AI_BACKFILL_POOL } from '../../core/roomService.js';
import { fmt, showToast } from '../../core/ui.js';
import { recordGameRound } from '../../core/gameHistory.js';
import { openGameHistoryModal } from '../../ui/historyModal.js';
import {
  WIND_ORDER,
  WIND_CN,
  getStakePreset,
  createFullWall,
  sortTiles,
  countMap,
  removeTilesOnce,
  tileLabel,
  tileShortLabel,
  tileClass,
  canHu16,
  getTenpaiWaits16,
  getAnkanOptions,
  getAddKongOptions,
  evaluateClaimOptions,
  hasAnyClaim,
  arbitrateClaims,
  scoreTaiwanTai,
  calcTaiwanPayout,
  aiPickDiscard,
  aiChooseSelfAction,
  aiChooseClaim
} from './twRules.js';
import {
  renderMahjongTileImg,
  getCornerIndexEnabled,
  toggleCornerIndex
} from '../mahjongTiles.js';

const TURN_MS = 15000;
const CLAIM_MS = 8000;
const HU_GRACE_MS = 1000;

const arr = (v) => (Array.isArray(v) ? v : []);
const obj = (v) => (v && typeof v === 'object' ? v : {});

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function makeRoundDeal({ order, dealerSeat, roundNum, roundWind, dealerStreak, stake }) {
  const wall = createFullWall();
  const hands = {};
  const drawnTileByUid = {};
  const melds = {};
  const handCounts = {};
  const views = {};

  order.forEach((uid, seat) => {
    const cnt = seat === dealerSeat ? 17 : 16;
    const raw = wall.splice(0, cnt);
    const drawn = seat === dealerSeat ? raw[raw.length - 1] : null;
    const sorted = sortTiles(raw);
    hands[uid] = sorted;
    drawnTileByUid[uid] = drawn;
    melds[uid] = [];
    handCounts[uid] = sorted.length;
    views[uid] = { hand: sorted, drawnTile: drawn };
  });

  const gameState = {
    mode: 'tw4',
    roundNum,
    roundWind,
    dealerSeat,
    dealerStreak,
    stake: { base: stake.base, tai: stake.tai, label: stake.label },
    order,
    wallCount: wall.length,
    turnSeat: dealerSeat,
    phase: 'play', // 'play' | 'claim' | 'ended'
    deadline: Date.now() + TURN_MS,
    lastDiscard: null, // { tile, fromSeat, seq }
    rivers: [], // [{ t, s, seq }]
    melds,
    handCounts,
    views,
    claimWindow: null,
    settlement: null,
    revealedHands: null,
    aiTakeover: {},
    log: `第 ${roundNum} 局・${WIND_CN[roundWind]}風圈開局！莊家先打`
  };

  const hostPrivate = {
    wall,
    hands,
    drawnTileByUid,
    rinshanSeat: -1,
    lastDiscardSeq: 0,
    processedActionIds: {},
    responses: {},
    pendingAddKong: null
  };

  return { gameState, hostPrivate };
}

export function createInitialTwMahjongState(room) {
  const seats = roomService.getSeatsArray(room).filter(Boolean).slice(0, 4);
  const order = seats.map((s) => s.uid);
  const stake = getStakePreset(room?.twStake || { base: 300, tai: 100 });
  const { gameState, hostPrivate } = makeRoundDeal({
    order,
    dealerSeat: 0,
    roundNum: 1,
    roundWind: 'E',
    dealerStreak: 0,
    stake
  });
  // 將 hostPrivate 暫存進房間初始化物件，開局後房主寫入 rooms/{code}/hostPrivate
  gameState._initPrivate = hostPrivate;
  return gameState;
}

function buildVisibleCounts(gs, myHand) {
  const c = countMap(myHand);
  arr(gs.rivers).forEach((r) => {
    const t = typeof r === 'string' ? r : r?.t;
    if (t) c[t] = (c[t] || 0) + 1;
  });
  const meldsObj = obj(gs.melds);
  Object.values(meldsObj).forEach((ms) => {
    arr(ms).forEach((m) => {
      arr(m?.tiles).forEach((t) => {
        if (t) c[t] = (c[t] || 0) + 1;
      });
    });
  });
  return c;
}

function normalizeMelds(rawMelds, order) {
  const src = obj(rawMelds);
  const out = {};
  order.forEach((uid) => {
    out[uid] = arr(src[uid]).map((m) => ({
      type: m?.type || 'pong',
      tiles: arr(m?.tiles)
    }));
  });
  return out;
}

function cloneHandsMap(rawHands, order) {
  const src = obj(rawHands);
  const out = {};
  order.forEach((uid) => {
    out[uid] = arr(src[uid]);
  });
  return out;
}

function buildPublicViews(order, hands, drawnTileByUid) {
  const views = {};
  const handCounts = {};
  order.forEach((uid) => {
    const h = arr(hands[uid]);
    views[uid] = { hand: h, drawnTile: drawnTileByUid[uid] || null };
    handCounts[uid] = h.length;
  });
  return { views, handCounts };
}

function seatWindOf(seat, dealerSeat) {
  return WIND_ORDER[(seat - dealerSeat + 4) % 4];
}

function applySettleToLocalWallet(settlement, myUid, roomCode, isSolo) {
  if (!settlement) return { delta: 0, already: true };
  if (!isSolo) {
    const key = `gc_twmj_settle_${roomCode}_r${settlement.roundNum}`;
    try {
      if (sessionStorage.getItem(key) === '1') return { delta: 0, already: true };
      sessionStorage.setItem(key, '1');
    } catch {}
  }
  const delta = Math.round(Number(obj(settlement.deltas)[myUid]) || 0);
  const bonus = Math.round(Number(obj(settlement.bonuses)[myUid]) || 0);
  if (delta > 0) {
    if (isSolo) wallet.credit(delta + bonus, true);
    else wallet.creditReal(delta + bonus, true);
  } else if (delta < 0) {
    wallet.forceDebit(Math.abs(delta));
  }
  if (!isSolo) onlineService.flushWalletSync();

  const totalGain = delta + bonus;
  if (totalGain >= 1000) {
    const prof = onlineService.getState().profile;
    onlineService.publishAnnouncement({
      game: '四人台灣麻將',
      amount: totalGain,
      text: `🀄 恭喜【${prof?.nickname || '賭神'}】在【四人台灣麻將】胡牌大贏 +$${fmt(totalGain)} 籌碼！`
    });
  }
  return { delta: totalGain, already: false };
}

export function mountTaiwanMahjong(container, opts = {}) {
  const mode = opts.mode === 'pvp' ? 'pvp' : 'solo';
  const stake = getStakePreset(opts.room?.twStake || opts.stake || { base: 300, tai: 100 });
  const onLeave = opts.onLeave || (() => {});

  let alive = true;
  let curRoom = opts.room || null;
  let myUid = opts.myUid || 'solo_player';
  let selectedIdx = -1;
  let tenpaiOpen = false;
  let peekTable = false;
  let tableShake = false;
  let winStreak = 0;
  let tickTimer = 0;
  let aiTimer = 0;
  let huGraceTimer = 0;
  let hostBusy = false;
  let swipeStartY = null;
  let swipeIdx = -1;

  // 單機狀態
  let soloSeats = [];
  let soloGs = null;
  let soloPriv = null;
  let soloSeq = 0;

  // PVP 房主記憶體私有狀態
  let pvpPriv = null;
  let lastActionPollId = {};
  let appliedSettlementRound = -1;

  const isHost = () => (mode === 'solo' ? true : curRoom?.hostUid === myUid);

  const getSeats = () => {
    if (mode === 'solo') return soloSeats;
    return roomService.getSeatsArray(curRoom).filter(Boolean).slice(0, 4);
  };

  const getGs = () => (mode === 'solo' ? soloGs : curRoom?.gameState);
  const getPriv = () => (mode === 'solo' ? soloPriv : pvpPriv);

  const getSeatByUid = (uid) => {
    const order = arr(getGs()?.order);
    return order.indexOf(uid);
  };

  const seatInfoAt = (seat) => {
    const order = arr(getGs()?.order);
    const uid = order[seat];
    const s = getSeats().find((x) => x.uid === uid);
    return s || { uid, nickname: `座位${seat + 1}`, avatar: '🀄', isAI: true, connected: true };
  };

  const nameAt = (seat) => {
    const info = seatInfoAt(seat);
    return info.nickname || `座位${seat + 1}`;
  };

  const isAiControlled = (seat) => {
    if (mode === 'solo') return seat !== 0;
    const info = seatInfoAt(seat);
    return Boolean(info.isAI || info.connected === false);
  };

  const triggerCelebration = (isMyWin, totalTai, amount) => {
    if (isMyWin) {
      if (totalTai >= 4 || amount >= 1000) {
        pachinkoFX.setAura('rainbow', 2300);
        audio.kyuin();
        audio.coinCascade(1200);
        fx.goldenRain(38);
        lcdStage.showPopup({
          state: 'win',
          title: '🀄 台灣麻將大勝！',
          subtitle: `${totalTai} 台 · +$${fmt(amount)}`,
          duration: 1200
        });
      } else {
        audio.win();
        fx.coinBurst(20);
      }
    } else if (amount < 0) {
      audio.lose();
    }
  };

  // 初始化單機
  if (mode === 'solo') {
    const prof = onlineService.getState().profile;
    soloSeats = [
      { uid: 'solo_player', nickname: prof?.nickname || '你', avatar: prof?.avatar || '😎', isAI: false, connected: true },
      ...AI_BACKFILL_POOL.slice(0, 3).map((a) => ({
        uid: a.id,
        nickname: a.nickname,
        avatar: a.avatar,
        isAI: true,
        connected: true
      }))
    ];
    const initDeal = makeRoundDeal({
      order: soloSeats.map((s) => s.uid),
      dealerSeat: 0,
      roundNum: 1,
      roundWind: 'E',
      dealerStreak: 0,
      stake
    });
    soloGs = initDeal.gameState;
    soloPriv = initDeal.hostPrivate;
  } else if (curRoom?.gameState) {
    // 若開局剛由房主寫入 _initPrivate，立刻拉入並搬至 hostPrivate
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
  }

  // ── 房主端狀態寫入（Solo 直接更新記憶體，PVP 同步 Firebase / BroadcastChannel）──
  const commitState = async (nextGs, nextPriv) => {
    const order = arr(nextGs.order);
    const { views, handCounts } = buildPublicViews(order, nextPriv.hands, nextPriv.drawnTileByUid);
    nextGs.views = views;
    nextGs.handCounts = handCounts;
    nextGs.wallCount = arr(nextPriv.wall).length;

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

  // ── 核心動作（房主權威執行）──
  const hostFinishDraw = async (gs, priv, reasonText = '牌牆已空，本局流局！') => {
    const order = arr(gs.order);
    const dealerUid = order[gs.dealerSeat];
    const vis = buildVisibleCounts(gs, []);
    const dealerHand = arr(priv.hands[dealerUid]);
    const dealerTenpai = getTenpaiWaits16(dealerHand, vis).length > 0;
    const deltas = {};
    const bonuses = {};
    order.forEach((uid) => { deltas[uid] = 0; bonuses[uid] = 0; });

    const settlement = {
      roundNum: gs.roundNum,
      isDraw: true,
      isZimo: false,
      winners: [],
      discarderSeat: -1,
      dealerKeep: dealerTenpai,
      deltas,
      bonuses,
      headline: dealerTenpai ? `🤝 流局！（莊家聽牌・連莊）` : `🤝 流局！（下局輪莊）`,
      log: reasonText
    };

    const nextGs = {
      ...gs,
      phase: 'ended',
      claimWindow: null,
      revealedHands: cloneHandsMap(priv.hands, order),
      settlement,
      log: settlement.headline
    };
    priv.responses = {};
    priv.pendingAddKong = null;
    await commitState(nextGs, priv);
  };

  const hostFinishHu = async (gs, priv, { winnerSeats, isZimo, discarderSeat, winTile, isRobKong = false }) => {
    const order = arr(gs.order);
    const melds = normalizeMelds(gs.melds, order);
    const vis = buildVisibleCounts(gs, []);
    const deltas = {};
    const bonuses = {};
    order.forEach((uid) => { deltas[uid] = 0; bonuses[uid] = 0; });

    const isHaitei = arr(priv.wall).length === 0 && !isRobKong;
    const winners = [];
    let dealerWon = false;

    for (const ws of winnerSeats) {
      const wUid = order[ws];
      const baseHand = arr(priv.hands[wUid]);
      const fullHand = isZimo ? baseHand : [...baseHand, winTile];
      const drawnForWin = priv.drawnTileByUid?.[wUid];
      const handBefore = isZimo
        ? (drawnForWin && baseHand.includes(drawnForWin) ? removeTilesOnce(baseHand, [drawnForWin]) : baseHand.slice(0, -1))
        : baseHand;
      const waits = getTenpaiWaits16(handBefore, vis);
      const isWinnerDealer = ws === gs.dealerSeat;
      if (isWinnerDealer) dealerWon = true;

      const payerSeats = isZimo
        ? [0, 1, 2, 3].filter((s) => s !== ws)
        : [discarderSeat];

      let winnerGain = 0;
      let displayTai = null;

      for (const ps of payerSeats) {
        const pUid = order[ps];
        const isPayerDealer = ps === gs.dealerSeat;
        const scored = scoreTaiwanTai({
          hand: fullHand,
          melds: melds[wUid],
          isZimo,
          isWinnerDealer,
          isPayerDealer,
          dealerStreak: gs.dealerStreak || 0,
          seatWind: seatWindOf(ws, gs.dealerSeat),
          roundWind: gs.roundWind || 'E',
          isRinshan: isZimo && priv.rinshanSeat === ws,
          isHaitei,
          isRobKong,
          waitsCount: waits.length || 2
        });
        const payAmt = calcTaiwanPayout(gs.stake.base, gs.stake.tai, scored.totalTai);
        deltas[pUid] -= payAmt;
        deltas[wUid] += payAmt;
        winnerGain += payAmt;
        if (!displayTai || scored.totalTai > displayTai.totalTai) {
          displayTai = scored;
        }
      }

      if (wUid === myUid && mode === 'solo') {
        winStreak += 1;
        const sMult = burstConfig.getStreakMultiplier(winStreak);
        if (sMult > 1) {
          bonuses[wUid] += Math.round(winnerGain * (sMult - 1));
        }
      } else if (mode === 'solo' && deltas[myUid] < 0) {
        winStreak = 0;
      }

      winners.push({
        seat: ws,
        uid: wUid,
        nickname: nameAt(ws),
        items: displayTai?.items || [],
        totalTai: displayTai?.totalTai || 0,
        gain: winnerGain
      });
    }

    const revealedHands = cloneHandsMap(priv.hands, order);
    if (!isZimo) {
      winnerSeats.forEach((ws) => {
        const wUid = order[ws];
        revealedHands[wUid] = sortTiles([...revealedHands[wUid], winTile]);
      });
    }

    const headline = winnerSeats.length >= 2
      ? `💥 一炮${winnerSeats.length}響！${winners.map((w) => w.nickname).join('、')} 榮胡【${tileLabel(winTile)}】！`
      : isZimo
        ? `🎉 ${winners[0].nickname} 自摸胡牌！（${winners[0].totalTai} 台）`
        : `${isRobKong ? '⚡ 搶槓胡！' : '🎉 '}${winners[0].nickname} 榮胡【${tileLabel(winTile)}】！（${winners[0].totalTai} 台）`;

    const settlement = {
      roundNum: gs.roundNum,
      isDraw: false,
      isZimo,
      isRobKong,
      winTile: winTile || null,
      winners,
      discarderSeat,
      dealerKeep: dealerWon,
      deltas,
      bonuses,
      headline
    };

    const nextGs = {
      ...gs,
      phase: 'ended',
      claimWindow: null,
      revealedHands,
      settlement,
      log: headline
    };
    priv.responses = {};
    priv.pendingAddKong = null;
    await commitState(nextGs, priv);
  };

  const hostDrawForSeat = async (gs, priv, seat, { isRinshan = false, logText = '' } = {}) => {
    const wall = arr(priv.wall);
    if (wall.length === 0) {
      await hostFinishDraw(gs, priv);
      return;
    }
    const order = arr(gs.order);
    const uid = order[seat];
    const drawn = wall.pop();
    const hands = cloneHandsMap(priv.hands, order);
    hands[uid] = [...hands[uid], drawn];
    const nextPriv = {
      ...priv,
      wall,
      hands,
      drawnTileByUid: { ...obj(priv.drawnTileByUid), [uid]: drawn },
      rinshanSeat: isRinshan ? seat : -1,
      responses: {},
      pendingAddKong: null
    };
    const nextGs = {
      ...gs,
      turnSeat: seat,
      phase: 'play',
      claimWindow: null,
      deadline: Date.now() + TURN_MS,
      log: logText || `${nameAt(seat)} 摸牌中…`
    };
    await commitState(nextGs, nextPriv);
  };

  const hostApplyDiscard = async (gs, priv, fromSeat, tile) => {
    const order = arr(gs.order);
    const uid = order[fromSeat];
    const hands = cloneHandsMap(priv.hands, order);
    const pos = hands[uid].indexOf(tile);
    if (pos < 0) return;
    hands[uid] = sortTiles(removeTilesOnce(hands[uid], [tile]));

    const seq = (priv.lastDiscardSeq || 0) + 1;
    const rivers = [...arr(gs.rivers), { t: tile, s: fromSeat, seq }];
    const melds = normalizeMelds(gs.melds, order);

    // 偵測其餘三家可叫牌動作
    const eligible = {};
    let anyEligible = false;
    let anyHu = false;
    for (let step = 1; step < 4; step += 1) {
      const s = (fromSeat + step) % 4;
      const opts = evaluateClaimOptions({
        hand: hands[order[s]],
        melds: melds[order[s]],
        tile,
        fromSeat,
        seat: s,
        wallCount: arr(priv.wall).length,
        isRobKong: false
      });
      if (hasAnyClaim(opts)) {
        eligible[s] = opts;
        anyEligible = true;
        if (opts.canHu) anyHu = true;
      }
    }

    const nextPriv = {
      ...priv,
      hands,
      drawnTileByUid: { ...obj(priv.drawnTileByUid), [uid]: null },
      rinshanSeat: -1,
      lastDiscardSeq: seq,
      responses: {},
      pendingAddKong: null
    };

    const baseGs = {
      ...gs,
      rivers,
      melds,
      lastDiscard: { tile, fromSeat, seq }
    };

    if (anyEligible) {
      const nextGs = {
        ...baseGs,
        phase: 'claim',
        deadline: Date.now() + CLAIM_MS + (anyHu ? HU_GRACE_MS : 0),
        claimWindow: {
          tile,
          fromSeat,
          isRobKong: false,
          hasHu: anyHu,
          eligible,
          responded: {}
        },
        log: `${nameAt(fromSeat)} 打出【${tileLabel(tile)}】！等待叫牌…`
      };
      await commitState(nextGs, nextPriv);
      return;
    }

    const nextSeat = (fromSeat + 1) % 4;
    await hostDrawForSeat(baseGs, nextPriv, nextSeat, {
      logText: `${nameAt(fromSeat)} 打出【${tileLabel(tile)}】`
    });
  };

  const hostResolveClaimsIfReady = async (gs, priv) => {
    const cw = gs.claimWindow;
    if (!cw || gs.phase !== 'claim') return;
    const eligSeats = Object.keys(obj(cw.eligible)).map(Number);
    const responses = obj(priv.responses);
    const allDone = eligSeats.every((s) => Boolean(responses[s]));
    if (!allDone) return;

    const decision = arbitrateClaims(cw.eligible, responses, cw.fromSeat);
    const order = arr(gs.order);
    const melds = normalizeMelds(gs.melds, order);
    const hands = cloneHandsMap(priv.hands, order);

    if (decision.action === 'hu') {
      await hostFinishHu(gs, priv, {
        winnerSeats: decision.seats,
        isZimo: false,
        discarderSeat: cw.fromSeat,
        winTile: cw.tile,
        isRobKong: Boolean(cw.isRobKong)
      });
      return;
    }

    if (cw.isRobKong && priv.pendingAddKong) {
      // 沒人搶槓胡 → 加槓成立，補摸一張
      const { seat, tile } = priv.pendingAddKong;
      const kUid = order[seat];
      hands[kUid] = sortTiles(removeTilesOnce(hands[kUid], [tile]));
      const mList = melds[kUid];
      const idx = mList.findIndex((m) => m.type === 'pong' && m.tiles[0] === tile);
      if (idx >= 0) mList[idx] = { type: 'kong', tiles: [tile, tile, tile, tile] };
      await hostDrawForSeat(
        { ...gs, melds },
        { ...priv, hands, melds, pendingAddKong: null, responses: {} },
        seat,
        { isRinshan: true, logText: `${nameAt(seat)} 加槓【${tileLabel(tile)}】補摸！` }
      );
      return;
    }

    if (decision.action === 'pong' || decision.action === 'kong' || decision.action === 'chi') {
      const s = decision.seat;
      const sUid = order[s];
      const rivers = [...arr(gs.rivers)];
      if (rivers.length && rivers[rivers.length - 1]?.seq === gs.lastDiscard?.seq) {
        rivers.pop();
      }
      if (decision.action === 'pong') {
        hands[sUid] = sortTiles(removeTilesOnce(hands[sUid], [cw.tile, cw.tile]));
        melds[sUid].push({ type: 'pong', tiles: [cw.tile, cw.tile, cw.tile] });
        audio.mahjongAction();
        await commitState({
          ...gs,
          rivers,
          melds,
          turnSeat: s,
          phase: 'play',
          claimWindow: null,
          deadline: Date.now() + TURN_MS,
          log: `💥 ${nameAt(s)} 碰【${tileLabel(cw.tile)}】！請打牌`
        }, {
          ...priv,
          hands,
          drawnTileByUid: { ...obj(priv.drawnTileByUid), [sUid]: null },
          responses: {}
        });
      } else if (decision.action === 'kong') {
        hands[sUid] = sortTiles(removeTilesOnce(hands[sUid], [cw.tile, cw.tile, cw.tile]));
        melds[sUid].push({ type: 'kong', tiles: [cw.tile, cw.tile, cw.tile, cw.tile] });
        audio.mahjongAction();
        await hostDrawForSeat(
          { ...gs, rivers, melds },
          { ...priv, hands, responses: {} },
          s,
          { isRinshan: true, logText: `⚡ ${nameAt(s)} 明槓【${tileLabel(cw.tile)}】補摸！` }
        );
      } else {
        const combo = decision.combo;
        const needed = removeTilesOnce(combo, [cw.tile]);
        hands[sUid] = sortTiles(removeTilesOnce(hands[sUid], needed));
        melds[sUid].push({ type: 'chi', tiles: combo });
        audio.mahjongAction();
        await commitState({
          ...gs,
          rivers,
          melds,
          turnSeat: s,
          phase: 'play',
          claimWindow: null,
          deadline: Date.now() + TURN_MS,
          log: `🥢 ${nameAt(s)} 吃 ${combo.map(tileShortLabel).join('')}！請打牌`
        }, {
          ...priv,
          hands,
          drawnTileByUid: { ...obj(priv.drawnTileByUid), [sUid]: null },
          responses: {}
        });
      }
      return;
    }

    // 全部過 → 下家摸牌
    const nextSeat = (cw.fromSeat + 1) % 4;
    await hostDrawForSeat(gs, { ...priv, responses: {} }, nextSeat, { logText: '過牌，輪到下家摸牌' });
  };

  const hostApplyAnkan = async (gs, priv, seat, tile) => {
    const order = arr(gs.order);
    const uid = order[seat];
    const hands = cloneHandsMap(priv.hands, order);
    const melds = normalizeMelds(gs.melds, order);
    if (hands[uid].filter((t) => t === tile).length < 4) return;
    hands[uid] = sortTiles(removeTilesOnce(hands[uid], [tile, tile, tile, tile]));
    melds[uid].push({ type: 'ankan', tiles: [tile, tile, tile, tile] });
    audio.mahjongAction();
    await hostDrawForSeat(
      { ...gs, melds },
      { ...priv, hands },
      seat,
      { isRinshan: true, logText: `🀫 ${nameAt(seat)} 暗槓【${tileLabel(tile)}】補摸！` }
    );
  };

  const hostApplyAddKong = async (gs, priv, seat, tile) => {
    const order = arr(gs.order);
    const uid = order[seat];
    const hands = cloneHandsMap(priv.hands, order);
    const melds = normalizeMelds(gs.melds, order);
    if (!hands[uid].includes(tile)) return;
    if (!melds[uid].some((m) => m.type === 'pong' && m.tiles[0] === tile)) return;

    // 檢查是否有人搶槓胡
    const eligible = {};
    let anyHu = false;
    for (let step = 1; step < 4; step += 1) {
      const s = (seat + step) % 4;
      const opts = evaluateClaimOptions({
        hand: hands[order[s]],
        melds: melds[order[s]],
        tile,
        fromSeat: seat,
        seat: s,
        wallCount: arr(priv.wall).length,
        isRobKong: true
      });
      if (opts.canHu) {
        eligible[s] = opts;
        anyHu = true;
      }
    }

    if (anyHu) {
      await commitState({
        ...gs,
        phase: 'claim',
        deadline: Date.now() + CLAIM_MS + HU_GRACE_MS,
        claimWindow: { tile, fromSeat: seat, isRobKong: true, hasHu: true, eligible, responded: {} },
        log: `⚡ ${nameAt(seat)} 加槓【${tileLabel(tile)}】！有人可搶槓胡！`
      }, {
        ...priv,
        pendingAddKong: { seat, tile },
        responses: {}
      });
      return;
    }

    hands[uid] = sortTiles(removeTilesOnce(hands[uid], [tile]));
    const idx = melds[uid].findIndex((m) => m.type === 'pong' && m.tiles[0] === tile);
    if (idx >= 0) melds[uid][idx] = { type: 'kong', tiles: [tile, tile, tile, tile] };
    audio.mahjongAction();
    await hostDrawForSeat(
      { ...gs, melds },
      { ...priv, hands },
      seat,
      { isRinshan: true, logText: `⚡ ${nameAt(seat)} 加槓【${tileLabel(tile)}】補摸！` }
    );
  };

  const hostSubmitClaim = async (gs, priv, seat, resp) => {
    if (gs.phase !== 'claim' || !gs.claimWindow) return;
    const cw = gs.claimWindow;
    if (!obj(cw.eligible)[seat]) return;
    const responses = { ...obj(priv.responses), [seat]: resp };
    const responded = { ...obj(cw.responded), [seat]: true };
    const nextPriv = { ...priv, responses };
    const nextGs = { ...gs, claimWindow: { ...cw, responded } };
    const allDone = Object.keys(obj(cw.eligible)).map(Number).every((s) => Boolean(responses[s]));
    if (allDone) {
      await hostResolveClaimsIfReady(nextGs, nextPriv);
    } else {
      await commitState(nextGs, nextPriv);
    }
  };

  const hostStartNextRound = async () => {
    const gs = getGs();
    if (!gs) return;
    const keepDealer = Boolean(gs.settlement?.dealerKeep);
    const nextDealer = keepDealer ? gs.dealerSeat : (gs.dealerSeat + 1) % 4;
    const nextStreak = keepDealer ? (gs.dealerStreak || 0) + 1 : 0;
    const nextRoundNum = (gs.roundNum || 1) + 1;
    let nextWind = gs.roundWind || 'E';
    if (!keepDealer && nextDealer === 0) {
      const wi = WIND_ORDER.indexOf(nextWind);
      nextWind = WIND_ORDER[(wi + 1) % WIND_ORDER.length];
    }
    const deal = makeRoundDeal({
      order: arr(gs.order),
      dealerSeat: nextDealer,
      roundNum: nextRoundNum,
      roundWind: nextWind,
      dealerStreak: nextStreak,
      stake: getStakePreset(gs.stake || stake)
    });
    selectedIdx = -1;
    tenpaiOpen = false;
    peekTable = false;
    audio.mahjongAction();
    await commitState(deal.gameState, deal.hostPrivate);
  };

  // ── 房主處理非房主動作佇列 ──
  const processIncomingActions = async () => {
    if (mode !== 'pvp' || !isHost() || hostBusy || !curRoom?.actions) return;
    const gs = getGs();
    const priv = getPriv();
    if (!gs || !priv) return;

    const actionsMap = obj(curRoom.actions);
    const processed = obj(priv.processedActionIds);

    for (const [uid, act] of Object.entries(actionsMap)) {
      if (!act || !act.id || processed[uid] === act.id || lastActionPollId[uid] === act.id) continue;
      lastActionPollId[uid] = act.id;
      const seat = getSeatByUid(uid);
      if (seat < 0) continue;

      hostBusy = true;
      try {
        priv.processedActionIds = { ...processed, [uid]: act.id };
        if (act.type === 'discard' && gs.phase === 'play' && gs.turnSeat === seat) {
          await hostApplyDiscard(gs, priv, seat, act.payload?.tile);
        } else if (act.type === 'zimo' && gs.phase === 'play' && gs.turnSeat === seat) {
          if (canHu16(priv.hands[uid])) {
            await hostFinishHu(gs, priv, { winnerSeats: [seat], isZimo: true, discarderSeat: -1 });
          }
        } else if (act.type === 'ankan' && gs.phase === 'play' && gs.turnSeat === seat) {
          await hostApplyAnkan(gs, priv, seat, act.payload?.tile);
        } else if (act.type === 'addkong' && gs.phase === 'play' && gs.turnSeat === seat) {
          await hostApplyAddKong(gs, priv, seat, act.payload?.tile);
        } else if (act.type === 'claim' && gs.phase === 'claim') {
          await hostSubmitClaim(gs, priv, seat, act.payload);
        }
      } finally {
        hostBusy = false;
      }
      break;
    }
  };

  // ── 玩家操作入口（Solo 直接呼叫、PVP 由房主執行或透過 submitPlayerAction 送出）──
  const dispatchAction = async (type, payload = {}) => {
    const gs = getGs();
    if (!gs) return;
    const mySeat = getSeatByUid(myUid);
    if (mySeat < 0) return;

    if (mode === 'solo' || isHost()) {
      const priv = getPriv();
      if (!priv || hostBusy) return;
      hostBusy = true;
      try {
        if (type === 'discard' && gs.phase === 'play' && gs.turnSeat === mySeat) {
          selectedIdx = -1;
          audio.mahjongTile();
          await hostApplyDiscard(gs, priv, mySeat, payload.tile);
        } else if (type === 'zimo' && gs.phase === 'play' && gs.turnSeat === mySeat) {
          if (canHu16(priv.hands[myUid])) {
            await hostFinishHu(gs, priv, { winnerSeats: [mySeat], isZimo: true, discarderSeat: -1 });
          }
        } else if (type === 'ankan' && gs.phase === 'play' && gs.turnSeat === mySeat) {
          await hostApplyAnkan(gs, priv, mySeat, payload.tile);
        } else if (type === 'addkong' && gs.phase === 'play' && gs.turnSeat === mySeat) {
          await hostApplyAddKong(gs, priv, mySeat, payload.tile);
        } else if (type === 'claim' && gs.phase === 'claim') {
          await hostSubmitClaim(gs, priv, mySeat, payload);
        } else if (type === 'nextRound' && gs.phase === 'ended') {
          await hostStartNextRound();
        }
      } finally {
        hostBusy = false;
      }
      return;
    }

    selectedIdx = -1;
    audio.btn();
    await roomService.submitPlayerAction(curRoom.code, {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type,
      payload,
      ts: Date.now()
    });
  };

  // ── AI 驅動與 15s / 8s 防掛機倒數（僅房主執行）──
  const scheduleHostLoop = () => {
    if (aiTimer) { window.clearTimeout(aiTimer); aiTimer = 0; }
    if (!alive || !isHost()) return;
    const gs = getGs();
    const priv = getPriv();
    if (!gs || !priv || gs.phase === 'ended') return;

    if (gs.phase === 'claim' && gs.claimWindow) {
      const cw = gs.claimWindow;
      const eligSeats = Object.keys(obj(cw.eligible)).map(Number);
      const pendingAi = eligSeats.filter((s) => !obj(priv.responses)[s] && isAiControlled(s));
      if (pendingAi.length > 0) {
        aiTimer = window.setTimeout(async () => {
          if (!alive || hostBusy) return;
          const g = getGs();
          const p = getPriv();
          if (!g || !p || g.phase !== 'claim' || !g.claimWindow) return;
          hostBusy = true;
          try {
            let latestGs = g;
            let latestPriv = p;
            const respMap = { ...obj(p.responses) };
            const respondedMap = { ...obj(g.claimWindow.responded) };
            for (const s of pendingAi) {
              const sUid = arr(g.order)[s];
              const choice = aiChooseClaim(g.claimWindow.eligible[s], p.hands[sUid], obj(g.melds)[sUid]);
              respMap[s] = choice;
              respondedMap[s] = true;
            }
            latestPriv = { ...p, responses: respMap };
            latestGs = { ...g, claimWindow: { ...g.claimWindow, responded: respondedMap } };
            const allDone = Object.keys(obj(latestGs.claimWindow.eligible)).map(Number).every((s) => Boolean(respMap[s]));
            if (allDone) await hostResolveClaimsIfReady(latestGs, latestPriv);
            else await commitState(latestGs, latestPriv);
          } finally {
            hostBusy = false;
          }
        }, 620);
        return;
      }

      // 真人未回應 → 到期自動過
      const rem = Math.max(0, (gs.deadline || Date.now()) - Date.now());
      aiTimer = window.setTimeout(async () => {
        if (!alive || hostBusy) return;
        const g = getGs();
        const p = getPriv();
        if (!g || !p || g.phase !== 'claim' || !g.claimWindow) return;
        hostBusy = true;
        try {
          const respMap = { ...obj(p.responses) };
          Object.keys(obj(g.claimWindow.eligible)).map(Number).forEach((s) => {
            if (!respMap[s]) respMap[s] = { action: 'pass' };
          });
          await hostResolveClaimsIfReady(g, { ...p, responses: respMap });
        } finally {
          hostBusy = false;
        }
      }, rem + 120);
      return;
    }

    if (gs.phase === 'play') {
      const seat = gs.turnSeat;
      const uid = arr(gs.order)[seat];
      if (isAiControlled(seat)) {
        aiTimer = window.setTimeout(async () => {
          if (!alive || hostBusy) return;
          const g = getGs();
          const p = getPriv();
          if (!g || !p || g.phase !== 'play' || g.turnSeat !== seat) return;
          hostBusy = true;
          try {
            const hand = arr(p.hands[uid]);
            const melds = arr(obj(g.melds)[uid]);
            const selfAct = aiChooseSelfAction(hand, melds, arr(p.wall).length);
            if (selfAct?.action === 'zimo') {
              await hostFinishHu(g, p, { winnerSeats: [seat], isZimo: true, discarderSeat: -1 });
            } else if (selfAct?.action === 'ankan') {
              await hostApplyAnkan(g, p, seat, selfAct.tile);
            } else if (selfAct?.action === 'addkong') {
              await hostApplyAddKong(g, p, seat, selfAct.tile);
            } else {
              const drop = aiPickDiscard(hand, melds, [arr(g.rivers)]);
              audio.mahjongTile();
              await hostApplyDiscard(g, p, seat, drop);
            }
          } finally {
            hostBusy = false;
          }
        }, 680);
      } else {
        const rem = Math.max(0, (gs.deadline || Date.now()) - Date.now());
        aiTimer = window.setTimeout(async () => {
          if (!alive || hostBusy) return;
          const g = getGs();
          const p = getPriv();
          if (!g || !p || g.phase !== 'play' || g.turnSeat !== seat) return;
          const hand = arr(p.hands[uid]);
          if (!hand.length) return;
          const autoTile = p.drawnTileByUid?.[uid] || hand[hand.length - 1];
          hostBusy = true;
          try {
            await hostApplyDiscard(g, p, seat, autoTile);
          } finally {
            hostBusy = false;
          }
        }, rem + 150);
      }
    }
  };

  // ── 渲染翡翠綠絨布四人牌桌（390×844 零水平溢出）──
  const renderMeldsHtml = (melds, compact = false) => {
    const list = arr(melds);
    if (!list.length) return '';
    return `<div class="twm-melds-row">${list.map((m) => `
      <div class="twm-meld-grp ${m.type === 'ankan' ? 'ankan' : ''}">
        ${arr(m.tiles).map((t) => {
          const isBack = m.type === 'ankan';
          return `<span class="twm-tile-sm xs ${isBack ? 'back' : tileClass(t)}" title="${isBack ? '暗槓' : esc(tileLabel(t))}">${renderMahjongTileImg(isBack ? 'back' : t, { alt: isBack ? '暗槓' : tileLabel(t) })}</span>`;
        }).join('')}
      </div>
    `).join('')}</div>`;
  };

  const render = () => {
    if (!alive || !container) return;
    const gs = getGs();
    if (!gs) {
      container.innerHTML = `<div class="twm-table" style="align-items:center;justify-content:center;color:#fef08a;font-weight:900;">🀄 牌桌初始化中…</div>`;
      return;
    }

    const order = arr(gs.order);
    const mySeat = Math.max(0, order.indexOf(myUid));
    const rightSeat = (mySeat + 1) % 4;
    const topSeat = (mySeat + 2) % 4;
    const leftSeat = (mySeat + 3) % 4;

    const myView = obj(obj(gs.views)[myUid]);
    const myHand = arr(myView.hand);
    const myDrawn = myView.drawnTile || null;
    const myMelds = arr(obj(gs.melds)[myUid]);
    const myTurn = gs.phase === 'play' && gs.turnSeat === mySeat;
    const myClaim = gs.phase === 'claim' && gs.claimWindow && obj(gs.claimWindow.eligible)[mySeat] && !obj(gs.claimWindow.responded)[mySeat];
    const myClaimOpts = myClaim ? gs.claimWindow.eligible[mySeat] : null;
    const canSelfHu = myTurn && canHu16(myHand);
    const myAnkans = myTurn && gs.wallCount > 0 ? getAnkanOptions(myHand) : [];
    const myAddKongs = myTurn && gs.wallCount > 0 ? getAddKongOptions(myHand, myMelds) : [];

    // 計算選中牌的相同牌河高亮與聽牌提示
    const selTile = (myTurn && selectedIdx >= 0 && selectedIdx < myHand.length) ? myHand[selectedIdx] : null;
    const visCounts = buildVisibleCounts(gs, myHand);
    let myWaits = [];
    if (myHand.length % 3 === 1) {
      myWaits = getTenpaiWaits16(myHand, visCounts);
    } else if (selTile) {
      const after = [...myHand];
      after.splice(selectedIdx, 1);
      myWaits = getTenpaiWaits16(after, visCounts);
    }

    // 倒數計時百分比
    const maxMs = gs.phase === 'claim' ? CLAIM_MS : TURN_MS;
    const remMs = Math.max(0, (gs.deadline || Date.now()) - Date.now());
    const remSec = Math.ceil(remMs / 1000);
    const pct = Math.min(100, Math.round((remMs / maxMs) * 100));

    // 方位箭頭
    const relDir = (gs.turnSeat - mySeat + 4) % 4;
    const arrowChar = relDir === 0 ? '⬇️' : relDir === 1 ? '➡️' : relDir === 2 ? '⬆️' : '⬅️';

    // 繪製 16 張雙排手牌（將最新摸進的牌微間隔置於最右側）
    let drawnMarked = false;
    const displayIndices = myHand.map((_, i) => i);
    if (myTurn && myDrawn) {
      const dIdx = myHand.lastIndexOf(myDrawn);
      if (dIdx >= 0) {
        displayIndices.splice(dIdx, 1);
        displayIndices.push(dIdx);
      }
    }
    const split = Math.min(8, Math.ceil(displayIndices.length / 2));
    const handRows = [displayIndices.slice(0, split), displayIndices.slice(split)];

    // 牌局結算觸發一次結算
    if (gs.phase === 'ended' && gs.settlement && appliedSettlementRound !== gs.settlement.roundNum) {
      appliedSettlementRound = gs.settlement.roundNum;
      const res = applySettleToLocalWallet(gs.settlement, myUid, curRoom?.code || 'solo', mode === 'solo');
      if (!res.already) {
        const sObj = gs.settlement;
        const winners = arr(sObj.winners);
        const myWin = winners.find((w) => w.uid === myUid);
        const net = Math.round(Number(res.delta) || 0);
        const windLabel = `${WIND_CN[gs.roundWind || 'E']}風${gs.roundNum}局`;
        const baseAmt = Math.round(Number(gs.stake?.base || stake.base || 100));
        const maxTai = winners.length ? Math.max(...winners.map((w) => w.totalTai || 0)) : 0;
        let badge = '流局';
        let patterns = [];
        let detail = `${windLabel}・${sObj.headline || '本局結束'}`;
        if (winners.length > 0) {
          const wNames = winners.map((w) => nameAt(w.seat)).join('、');
          const patList = arr(myWin ? myWin.patterns : winners[0]?.patterns);
          patterns = patList.map((p) => (typeof p === 'string' ? p : `${p.name}${p.tai ? `(${p.tai}台)` : ''}`)).slice(0, 4);
          if (myWin) {
            badge = `${sObj.isZimo ? '自摸胡牌' : '榮胡'}・${myWin.totalTai || 0}台`;
          } else if (net < 0 && !sObj.isZimo) {
            badge = `放槍・${maxTai}台`;
          } else {
            badge = `他家胡牌・${wNames}`;
          }
          detail = `${windLabel}｜贏家：${wNames}${patterns.length ? `｜${patterns.join('、')}` : ''}`;
          triggerCelebration(Boolean(myWin), maxTai, res.delta);
        }
        const betVal = net < 0 ? Math.abs(net) : baseAmt;
        const payVal = net > 0 ? baseAmt + net : (net === 0 ? baseAmt : 0);
        recordGameRound({
          gameId: 'taiwan_mahjong',
          mode: mode === 'solo' ? '單人' : '多人對戰',
          bet: betVal,
          payout: payVal,
          net,
          resultBadge: badge,
          detailText: detail,
          visualData: { type: 'tags', items: [windLabel, ...patterns.slice(0, 3)] },
          isWin: Boolean(myWin) || net > 0,
          isBigWin: Boolean(myWin) && maxTai >= 4
        });
      }
    }

    const renderOppCard = (seat, isTop) => {
      const info = seatInfoAt(seat);
      const wind = WIND_CN[seatWindOf(seat, gs.dealerSeat)];
      const isDealer = seat === gs.dealerSeat;
      const cnt = obj(gs.handCounts)[info.uid] ?? 16;
      const melds = arr(obj(gs.melds)[info.uid]);
      const aiTag = info.isAI ? '🤖AI' : (info.connected === false ? '⚡代打' : '');
      const activeCls = (gs.phase === 'play' && gs.turnSeat === seat) ? 'active-turn' : '';
      if (isTop) {
        return `
          <div class="twm-opp-top ${activeCls}">
            <div class="twm-seat-info">
              <span class="twm-av">${esc(info.avatar)}</span>
              <div class="twm-seat-meta">
                <div class="twm-name-row">
                  <span class="twm-name">${esc(info.nickname)}</span>
                  <span class="twm-wind-tag">${wind}</span>
                  ${isDealer ? `<span class="twm-dealer-tag">莊${gs.dealerStreak > 0 ? `連${gs.dealerStreak}` : ''}</span>` : ''}
                  ${aiTag ? `<span class="twm-ai-tag">${aiTag}</span>` : ''}
                </div>
                <span class="twm-cnt-sub">手牌 ${cnt} 張</span>
              </div>
            </div>
            ${renderMeldsHtml(melds, true)}
          </div>
        `;
      }
      return `
        <div class="twm-opp-side ${activeCls}">
          <span class="twm-av">${esc(info.avatar)}</span>
          <span class="twm-side-name">${esc(info.nickname)}</span>
          <div class="twm-side-badges">
            <span class="twm-wind-tag">${wind}</span>
            ${isDealer ? `<span class="twm-dealer-tag">莊</span>` : ''}
          </div>
          ${aiTag ? `<span class="twm-ai-tag">${aiTag}</span>` : ''}
          <span class="twm-cnt-sub">${cnt}張</span>
          <div class="twm-side-melds">${renderMeldsHtml(melds, true)}</div>
        </div>
      `;
    };

    const actionBtns = [];
    if (canSelfHu) actionBtns.push(`<button type="button" class="btn-gold twm-act-btn" id="twm-zimo-btn">🎉 自摸!</button>`);
    if (myAnkans.length) {
      actionBtns.push(`<button type="button" class="btn-emerald twm-act-btn" id="twm-ankan-btn" data-tile="${myAnkans[0]}">🀫 暗槓${tileShortLabel(myAnkans[0])}</button>`);
    }
    if (myAddKongs.length) {
      actionBtns.push(`<button type="button" class="btn-emerald twm-act-btn" id="twm-addkong-btn" data-tile="${myAddKongs[0]}">⚡ 加槓${tileShortLabel(myAddKongs[0])}</button>`);
    }
    if (myClaimOpts) {
      if (myClaimOpts.canHu) actionBtns.push(`<button type="button" class="btn-crimson twm-act-btn" id="twm-hu-btn">🔥 胡 ${tileShortLabel(gs.claimWindow.tile)}</button>`);
      if (myClaimOpts.canKong) actionBtns.push(`<button type="button" class="btn-emerald twm-act-btn" id="twm-kong-btn">⚡ 槓</button>`);
      if (myClaimOpts.canPong) actionBtns.push(`<button type="button" class="btn-gold twm-act-btn" id="twm-pong-btn">💥 碰</button>`);
      arr(myClaimOpts.chiOpts).forEach((combo, idx) => {
        actionBtns.push(`<button type="button" class="btn-dark twm-act-btn" data-chi-idx="${idx}">吃 ${combo.map(tileShortLabel).join('')}</button>`);
      });
      actionBtns.push(`<button type="button" class="btn-dark twm-act-btn" id="twm-pass-btn">⏭️ 過</button>`);
    }

    const riverHtml = gs.phase === 'ended' && gs.revealedHands ? `
      <div class="twm-reveal-box">
        ${order.map((uid, s) => {
          const h = sortTiles(arr(gs.revealedHands[uid]));
          const m = arr(obj(gs.melds)[uid]);
          const isW = arr(gs.settlement?.winners).some((w) => w.seat === s);
          return `
            <div class="twm-rev-row">
              <div class="twm-rev-head">
                <span>${esc(nameAt(s))} (${WIND_CN[seatWindOf(s, gs.dealerSeat)]})</span>
                <span style="color:${isW ? '#fde047' : '#94a3b8'};">${isW ? '🎉 胡牌' : '亮牌'}</span>
              </div>
              <div class="twm-rev-tiles">
                ${m.map((mg) => `<span class="twm-meld-grp">${arr(mg.tiles).map((t) => {
                  const isBack = mg.type === 'ankan';
                  return `<span class="twm-tile-sm xs ${isBack ? 'back' : tileClass(t)}" title="${isBack ? '暗槓' : esc(tileLabel(t))}">${renderMahjongTileImg(isBack ? 'back' : t, { alt: isBack ? '暗槓' : tileLabel(t) })}</span>`;
                }).join('')}</span>`).join('')}
                ${h.map((t) => `<span class="twm-tile-sm xs ${tileClass(t)}" title="${esc(tileLabel(t))}">${renderMahjongTileImg(t, { alt: tileLabel(t) })}</span>`).join('')}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    ` : `
      <div class="twm-river-grid">
        ${arr(gs.rivers).length
          ? arr(gs.rivers).map((it) => {
            const t = typeof it === 'string' ? it : it.t;
            const isLatest = it.seq === gs.lastDiscard?.seq && gs.lastDiscard?.seq > 0;
            const sameHl = Boolean(selTile && t === selTile && !isLatest);
            return `<span class="twm-tile-sm ${tileClass(t)} ${isLatest ? 'latest' : ''} ${sameHl ? 'same-hl' : ''}" title="${esc(tileLabel(t))}">${renderMahjongTileImg(t, { alt: tileLabel(t) })}</span>`;
          }).join('')
          : '<span style="font-size:10.5px;color:rgba(255,255,255,0.45);padding-top:16px;">尚未出牌</span>'}
      </div>
    `;

    const streakMult = burstConfig.getStreakMultiplier(winStreak);
    const myInfo = seatInfoAt(mySeat);
    const myWind = WIND_CN[seatWindOf(mySeat, gs.dealerSeat)];
    const isMyDealer = mySeat === gs.dealerSeat;
    const setObj = gs.settlement;
    const cornerIdxOn = getCornerIndexEnabled();
    const lastDiscTile = gs.phase !== 'ended' ? gs.lastDiscard?.tile : null;

    container.innerHTML = `
      <div class="twm-table ${tableShake ? 'shake' : ''}" id="twm-table">
        <div class="twm-topbar">
          <div class="twm-top-left">
            <span class="twm-wind-pill">${WIND_CN[gs.roundWind || 'E']}風${gs.roundNum}局</span>
            <span class="twm-stake-txt">${gs.stake?.label || stake.label}</span>
            ${mode === 'solo' && winStreak >= 2 ? `<span class="twm-streak-pill">🔥${winStreak}連×${streakMult.toFixed(1)}</span>` : ''}
          </div>
          <div class="twm-top-right">
            <button type="button" class="gh-entry-btn" id="twm-history-btn" aria-label="遊玩紀錄">📜 紀錄</button>
            <button type="button" class="twm-face-btn ${cornerIdxOn ? 'on' : ''}" id="twm-face-toggle" aria-label="切換經典牌面與數字角標" title="切換經典牌面 / 附小字角標">${cornerIdxOn ? '🔢角標' : '🀄經典'}</button>
            ${myWaits.length > 0 ? `<button type="button" class="twm-tenpai-btn" id="twm-tenpai-btn">👀 聽牌(${myWaits.length})</button>` : ''}
            <button type="button" class="twm-exit-btn" id="twm-exit-btn" aria-label="離開牌桌">🚪</button>
          </div>
        </div>

        ${tenpaiOpen && myWaits.length > 0 ? `
          <div class="twm-tenpai-pop" id="twm-tenpai-pop">
            <div class="twm-tp-head">
              <span>👀 目前聽牌（剩餘張數）</span>
              <button type="button" class="twm-exit-btn" id="twm-tp-close" style="min-width:44px;min-height:44px;">✕</button>
            </div>
            <div class="twm-tp-grid">
              ${myWaits.map((w) => `
                <div class="twm-tp-item">
                  <span class="twm-tile-sm ${tileClass(w.tile)}" title="${esc(tileLabel(w.tile))}">${renderMahjongTileImg(w.tile, { alt: tileLabel(w.tile) })}</span>
                  <span>剩${w.left}</span>
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}

        ${renderOppCard(topSeat, true)}

        <div class="twm-mid-grid">
          ${renderOppCard(leftSeat, false)}
          <div class="twm-center-hub">
            <div class="twm-compass-bar">
              <span class="twm-compass-arrow">${arrowChar} ${esc(nameAt(gs.turnSeat))}</span>
              <span>牆 ${gs.wallCount} · ${remSec}s</span>
            </div>
            <div class="twm-timer-wrap">
              <div class="twm-timer-fill ${remSec <= 4 ? 'urgent' : ''}" style="width:${gs.phase === 'ended' ? 0 : pct}%;"></div>
            </div>
            <div class="twm-status-line">
              <span>${esc(gs.log || '')}</span>
              ${lastDiscTile ? `<span class="twm-tile-sm inline-mini ${tileClass(lastDiscTile)}" title="${esc(tileLabel(lastDiscTile))}">${renderMahjongTileImg(lastDiscTile, { alt: tileLabel(lastDiscTile) })}</span>` : ''}
            </div>
            ${riverHtml}
          </div>
          ${renderOppCard(rightSeat, false)}
        </div>

        ${actionBtns.length > 0 ? `
          <div class="twm-action-bar">
            ${actionBtns.join('')}
            ${myClaim ? `<span class="twm-act-timer">⏱ ${remSec}s</span>` : ''}
          </div>
        ` : ''}

        <div class="twm-my-bar ${myTurn ? 'active-turn' : ''}">
          <div class="twm-seat-info">
            <span class="twm-av">${esc(myInfo.avatar)}</span>
            <span class="twm-name">${esc(myInfo.nickname)}</span>
            <span class="twm-wind-tag">${myWind}</span>
            ${isMyDealer ? `<span class="twm-dealer-tag">莊${gs.dealerStreak > 0 ? `連${gs.dealerStreak}` : ''}</span>` : ''}
          </div>
          ${renderMeldsHtml(myMelds, true)}
        </div>

        ${gs.phase === 'ended' && peekTable ? `
          <div class="twm-peek-bar">
            <button type="button" class="btn-dark" id="twm-show-settle">📊 顯示結算</button>
            ${isHost() ? `<button type="button" class="btn-gold" id="twm-next-peek">🔄 下一局</button>` : ''}
            <button type="button" class="btn-crimson" id="twm-leave-peek">🚪 離開</button>
          </div>
        ` : `
          <div class="twm-tenpai-hint">
            ${selTile
              ? (myWaits.length > 0
                ? `🔥 打【${tileLabel(selTile)}】聽：${myWaits.slice(0, 5).map((w) => `${tileShortLabel(w.tile)}(${w.left})`).join(' ')}`
                : `再點一次或上滑打出【${tileLabel(selTile)}】`)
              : (myTurn ? '💡 點 1 下預選（高亮相同牌 river），點 2 下或上滑打出' : (myClaim ? '⚡ 請選擇叫牌動作！' : '等待其他玩家出牌…'))}
          </div>
        `}

        <div class="twm-hand-wrap" id="twm-hand-wrap">
          ${handRows.map((row) => `
            <div class="twm-hand-row">
              ${row.map((idx) => {
                const t = myHand[idx];
                const isDrawn = !drawnMarked && myTurn && myDrawn && idx === displayIndices[displayIndices.length - 1];
                if (isDrawn) drawnMarked = true;
                const cls = ['twm-hand-btn', tileClass(t), selectedIdx === idx ? 'selected' : '', isDrawn ? 'drawn' : ''].filter(Boolean).join(' ');
                return `<button type="button" class="${cls}" data-idx="${idx}" aria-label="${esc(tileLabel(t))}" title="${esc(tileLabel(t))}">${renderMahjongTileImg(t, { alt: tileLabel(t) })}</button>`;
              }).join('')}
            </div>
          `).join('')}
        </div>

        ${gs.phase === 'ended' && setObj && !peekTable ? `
          <div class="modal-backdrop soft">
            <div class="modal-card">
              <div class="modal-title">${esc(setObj.headline)}</div>
              ${arr(setObj.winners).length ? `
                <div class="twm-settle-list">
                  ${arr(setObj.winners).map((w) => {
                    const wh = sortTiles(arr(obj(gs.revealedHands)[w.uid]));
                    const wm = arr(obj(gs.melds)[w.uid]);
                    const winTilesHtml = (wh.length || wm.length) ? `
                      <div class="twm-settle-tiles">
                        ${wm.map((mg) => `<span class="twm-meld-grp">${arr(mg.tiles).map((t) => `<span class="twm-tile-sm xs ${mg.type === 'ankan' ? 'back' : tileClass(t)}">${renderMahjongTileImg(mg.type === 'ankan' ? 'back' : t, { alt: tileLabel(t) })}</span>`).join('')}</span>`).join('')}
                        ${wh.map((t) => `<span class="twm-tile-sm xs ${tileClass(t)}">${renderMahjongTileImg(t, { alt: tileLabel(t) })}</span>`).join('')}
                      </div>
                    ` : '';
                    return `
                    <div style="font-size:12px;font-weight:900;color:#fde047;margin-top:2px;">🏆 ${esc(w.nickname)}（${w.totalTai} 台・+${fmt(w.gain)}）</div>
                    ${winTilesHtml}
                    ${arr(w.items).map((it) => `
                      <div class="twm-settle-row">
                        <span>${esc(it.name)}</span>
                        <span class="text-gold" style="font-weight:900;">+${it.tai} 台</span>
                      </div>
                    `).join('')}
                  `;
                  }).join('')}
                </div>
              ` : '<p style="text-align:center;color:#cbd5e1;font-size:12.5px;margin:6px 0;">四家無輸贏</p>'}
              <div class="twm-delta-grid">
                ${order.map((uid, s) => {
                  const d = Math.round((Number(obj(setObj.deltas)[uid]) || 0) + (Number(obj(setObj.bonuses)[uid]) || 0));
                  return `
                    <div class="twm-delta-chip">
                      <span>${esc(nameAt(s))}</span>
                      <b style="color:${d > 0 ? '#6ee7b7' : d < 0 ? '#fda4af' : '#cbd5e1'};">${d > 0 ? '+' : ''}${fmt(d)}</b>
                    </div>
                  `;
                }).join('')}
              </div>
              <div class="modal-actions" style="flex-wrap:wrap;">
                <button type="button" class="btn-dark" id="twm-peek-btn">👁️ 查看牌桌</button>
                <button type="button" class="btn-crimson" id="twm-modal-leave">🚪 離開</button>
                ${isHost()
                  ? `<button type="button" class="btn-gold" id="twm-modal-next">🔄 下一局（${setObj.dealerKeep ? '連莊' : '輪莊'}）</button>`
                  : `<button type="button" class="btn-gold" disabled>等房主開局…</button>`}
              </div>
            </div>
          </div>
        ` : ''}
      </div>
    `;

    bindEvents(gs, myHand, myTurn, myClaimOpts);
  };

  const bindEvents = (gs, myHand, myTurn, myClaimOpts) => {
    container.querySelector('#twm-exit-btn')?.addEventListener('click', () => { audio.btn(); onLeave(); });
    container.querySelector('#twm-face-toggle')?.addEventListener('click', () => {
      audio.btn();
      const next = toggleCornerIndex();
      showToast(next ? '已開啟牌面數字角標（新手好認）' : '已切換為經典純傳統牌面', 'info');
      render();
    });
    container.querySelector('#twm-leave-peek')?.addEventListener('click', () => { audio.btn(); onLeave(); });
    container.querySelector('#twm-modal-leave')?.addEventListener('click', () => { audio.btn(); onLeave(); });
    container.querySelector('#twm-tenpai-btn')?.addEventListener('click', () => {
      audio.btn();
      tenpaiOpen = !tenpaiOpen;
      render();
    });
    container.querySelector('#twm-history-btn')?.addEventListener('click', () => {
      audio.btn();
      openGameHistoryModal(container.querySelector('#twm-table') || container, { gameId: 'taiwan_mahjong' });
    });
    container.querySelector('#twm-tp-close')?.addEventListener('click', () => {
      audio.btn();
      tenpaiOpen = false;
      render();
    });
    container.querySelector('#twm-peek-btn')?.addEventListener('click', () => {
      audio.btn();
      peekTable = true;
      render();
    });
    container.querySelector('#twm-show-settle')?.addEventListener('click', () => {
      audio.btn();
      peekTable = false;
      render();
    });
    container.querySelector('#twm-modal-next')?.addEventListener('click', () => dispatchAction('nextRound'));
    container.querySelector('#twm-next-peek')?.addEventListener('click', () => dispatchAction('nextRound'));

    // 兩段式點擊 + 上滑出牌
    container.querySelectorAll('.twm-hand-btn').forEach((btn) => {
      const idx = Number(btn.dataset.idx);
      btn.addEventListener('pointerdown', (e) => {
        if (!myTurn) return;
        swipeStartY = e.clientY;
        swipeIdx = idx;
      });
      btn.addEventListener('pointerup', (e) => {
        if (!myTurn || swipeIdx !== idx || swipeStartY === null) return;
        const dy = e.clientY - swipeStartY;
        swipeStartY = null;
        swipeIdx = -1;
        if (dy < -28) {
          dispatchAction('discard', { tile: myHand[idx] });
          return;
        }
        if (selectedIdx === idx) {
          dispatchAction('discard', { tile: myHand[idx] });
        } else {
          selectedIdx = idx;
          audio.mahjongTile();
          render();
        }
      });
      btn.addEventListener('pointercancel', () => {
        swipeStartY = null;
        swipeIdx = -1;
      });
    });

    container.querySelector('#twm-zimo-btn')?.addEventListener('click', () => dispatchAction('zimo'));
    container.querySelector('#twm-ankan-btn')?.addEventListener('click', (e) => dispatchAction('ankan', { tile: e.currentTarget.dataset.tile }));
    container.querySelector('#twm-addkong-btn')?.addEventListener('click', (e) => dispatchAction('addkong', { tile: e.currentTarget.dataset.tile }));
    container.querySelector('#twm-hu-btn')?.addEventListener('click', () => dispatchAction('claim', { action: 'hu' }));
    container.querySelector('#twm-kong-btn')?.addEventListener('click', () => dispatchAction('claim', { action: 'kong' }));
    container.querySelector('#twm-pong-btn')?.addEventListener('click', () => dispatchAction('claim', { action: 'pong' }));
    container.querySelector('#twm-pass-btn')?.addEventListener('click', () => dispatchAction('claim', { action: 'pass' }));
    container.querySelectorAll('[data-chi-idx]').forEach((b) => {
      b.addEventListener('click', () => dispatchAction('claim', { action: 'chi', chiIdx: Number(b.dataset.chiIdx) }));
    });
  };

  const startTick = () => {
    if (!alive) return;
    const gs = getGs();
    if (gs && gs.phase !== 'ended') {
      const remEl = container.querySelector('.twm-compass-bar span:last-child');
      const fillEl = container.querySelector('.twm-timer-fill');
      const actTimer = container.querySelector('.twm-act-timer');
      const maxMs = gs.phase === 'claim' ? CLAIM_MS : TURN_MS;
      const remMs = Math.max(0, (gs.deadline || Date.now()) - Date.now());
      const remSec = Math.ceil(remMs / 1000);
      if (remEl) remEl.textContent = `牆 ${gs.wallCount} · ${remSec}s`;
      if (fillEl) {
        fillEl.style.width = `${Math.min(100, Math.round((remMs / maxMs) * 100))}%`;
        fillEl.classList.toggle('urgent', remSec <= 4);
      }
      if (actTimer) actTimer.textContent = `⏱ ${remSec}s`;
    }
    tickTimer = window.setTimeout(startTick, 400);
  };

  render();
  startTick();
  scheduleHostLoop();

  return {
    update(nextRoom) {
      if (!alive || !nextRoom) return;
      const prevRound = curRoom?.gameState?.roundNum;
      curRoom = nextRoom;
      if (isHost() && nextRoom.hostPrivate && !pvpPriv) {
        pvpPriv = nextRoom.hostPrivate;
      }
      if (nextRoom.gameState?.roundNum !== prevRound) {
        selectedIdx = -1;
        tenpaiOpen = false;
        peekTable = false;
      }
      render();
      processIncomingActions();
      scheduleHostLoop();
    },
    unmount() {
      alive = false;
      if (aiTimer) window.clearTimeout(aiTimer);
      if (tickTimer) window.clearTimeout(tickTimer);
      if (huGraceTimer) window.clearTimeout(huGraceTimer);
      pachinkoFX.clearAll();
    }
  };
}
