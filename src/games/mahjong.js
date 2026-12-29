import { wallet } from '../core/wallet.js';
import { audio } from '../core/audio.js';
import { fx } from '../core/fx.js';
import { pachinkoFX } from '../core/pachinkoFX.js';
import { lcdStage } from '../core/lcdStage.js';
import { burstConfig } from '../core/burstConfig.js';
import { recordGameRound } from '../core/gameHistory.js';
import { openGameHistoryModal } from '../ui/historyModal.js';
import {
  AI_BANKROLL_OPTIONS,
  DEFAULT_AI_BANKROLL,
  pickOpponents,
  chargeAi,
  creditAi,
  checkBankrupt,
  clearRoundFlags
} from '../core/aiRoster.js';
import { openUnifiedSetupModal, renderAiStripBar } from '../components/tableSetupModal.js';
import { createTimers, fmt, showToast } from '../core/ui.js';
import { TW_STAKE_PRESETS } from './mahjong/twRules.js';
import { mountTaiwanMahjong } from './mahjong/taiwanMahjong.js';
import { setPendingPvpPreset } from './pvpLobby.js';
import { renderMahjongTileImg } from './mahjongTiles.js';

const WAN_TYPES = ['1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m'];
const PIN_TYPES = ['1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p'];
const SOU_TYPES = ['1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s'];
const HONOR_TYPES = ['E', 'S', 'W', 'N', 'Z', 'F', 'B'];
const ALL_TILE_TYPES = [...WAN_TYPES, ...PIN_TYPES, ...SOU_TYPES, ...HONOR_TYPES];
const TILE_ORDER = Object.fromEntries(ALL_TILE_TYPES.map((t, i) => [t, i]));

const NUM_CN = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const SUIT_CN = { m: '萬', p: '筒', s: '條' };
const HONOR_CN = { E: '東', S: '南', W: '西', N: '北', Z: '中', F: '發', B: '白' };
const BET_UNITS = [100, 500, 1000];
const COUNTS = [
  { n: 2, label: '2人 (64張)' },
  { n: 3, label: '3人 (100張)' },
  { n: 4, label: '4人 (136張)' }
];

function getTileTypesForCount(n) {
  if (n <= 2) return [...WAN_TYPES, ...HONOR_TYPES];
  if (n === 3) return [...WAN_TYPES, ...PIN_TYPES, ...HONOR_TYPES];
  return [...WAN_TYPES, ...PIN_TYPES, ...SOU_TYPES, ...HONOR_TYPES];
}

function tileSuit(t) {
  const last = t[t.length - 1];
  return last === 'm' || last === 'p' || last === 's' ? last : 'h';
}
function isNumTile(t) {
  return tileSuit(t) !== 'h';
}
function isHonor(t) {
  return tileSuit(t) === 'h';
}
function tileNum(t) {
  return isNumTile(t) ? Number(t[0]) : -1;
}
function tileLabel(t) {
  if (isNumTile(t)) return `${NUM_CN[tileNum(t)]}${SUIT_CN[tileSuit(t)]}`;
  return HONOR_CN[t];
}
function tileShortLabel(t) {
  if (isNumTile(t)) return `${tileNum(t)}${SUIT_CN[tileSuit(t)]}`;
  return HONOR_CN[t];
}
function tileClass(t) {
  const s = tileSuit(t);
  if (s === 'm') return 'wan';
  if (s === 'p') return 'pin';
  if (s === 's') return 'sou';
  if (t === 'Z') return 'dragon-z';
  if (t === 'F') return 'dragon-f';
  if (t === 'B') return 'dragon-b';
  return 'wind';
}
function tileHtmlInner(t) {
  if (isNumTile(t)) {
    return `<span>${NUM_CN[tileNum(t)]}</span><span class="mj-sub">${SUIT_CN[tileSuit(t)]}</span>`;
  }
  return `<span>${HONOR_CN[t]}</span>`;
}
function sortTiles(arr) {
  return [...arr].sort((a, b) => TILE_ORDER[a] - TILE_ORDER[b]);
}
function countMap(tiles) {
  const m = Object.create(null);
  for (const t of tiles) m[t] = (m[t] || 0) + 1;
  return m;
}

function canFormMelds(counts, types) {
  let first = null;
  for (const t of types) {
    if ((counts[t] || 0) > 0) {
      first = t;
      break;
    }
  }
  if (!first) return true;

  if (counts[first] >= 3) {
    counts[first] -= 3;
    if (canFormMelds(counts, types)) {
      counts[first] += 3;
      return true;
    }
    counts[first] += 3;
  }

  if (isNumTile(first)) {
    const n = tileNum(first);
    const s = tileSuit(first);
    if (n <= 7) {
      const t2 = `${n + 1}${s}`;
      const t3 = `${n + 2}${s}`;
      if ((counts[t2] || 0) > 0 && (counts[t3] || 0) > 0) {
        counts[first] -= 1; counts[t2] -= 1; counts[t3] -= 1;
        if (canFormMelds(counts, types)) {
          counts[first] += 1; counts[t2] += 1; counts[t3] += 1;
          return true;
        }
        counts[first] += 1; counts[t2] += 1; counts[t3] += 1;
      }
    }
  }
  return false;
}

function isSevenPairs(tiles, melds, types) {
  if (melds.length > 0 || tiles.length !== 14) return false;
  const counts = countMap(tiles);
  let pairs = 0;
  for (const t of types) {
    if ((counts[t] || 0) === 2) pairs += 1;
    else if ((counts[t] || 0) === 4) pairs += 2;
    else if ((counts[t] || 0) > 0) return false;
  }
  return pairs === 7;
}

function isStandardHu(tiles, types) {
  if (tiles.length % 3 !== 2) return false;
  const counts = countMap(tiles);
  for (const t of types) {
    if ((counts[t] || 0) >= 2) {
      counts[t] -= 2;
      const ok = canFormMelds(counts, types);
      counts[t] += 2;
      if (ok) return true;
    }
  }
  return false;
}

function canHu(tiles, melds = [], types = ALL_TILE_TYPES) {
  return isSevenPairs(tiles, melds, types) || isStandardHu(tiles, types);
}

function getAllMeldsBacktrack(counts, types, out = []) {
  let first = null;
  for (const t of types) {
    if ((counts[t] || 0) > 0) {
      first = t;
      break;
    }
  }
  if (!first) return [out];
  const results = [];
  if (counts[first] >= 3) {
    counts[first] -= 3;
    results.push(...getAllMeldsBacktrack(counts, types, [...out, { type: 'pong', tile: first }]));
    counts[first] += 3;
  }
  if (isNumTile(first)) {
    const n = tileNum(first);
    const s = tileSuit(first);
    if (n <= 7) {
      const t2 = `${n + 1}${s}`;
      const t3 = `${n + 2}${s}`;
      if ((counts[t2] || 0) > 0 && (counts[t3] || 0) > 0) {
        counts[first] -= 1; counts[t2] -= 1; counts[t3] -= 1;
        results.push(...getAllMeldsBacktrack(counts, types, [...out, { type: 'chi', tile: first }]));
        counts[first] += 1; counts[t2] += 1; counts[t3] += 1;
      }
    }
  }
  return results;
}

function getTenpaiWaits(hand13, melds, visibleCounts, types) {
  const waits = [];
  for (const t of types) {
    if (canHu([...hand13, t], melds, types)) {
      const left = Math.max(0, 4 - (visibleCounts[t] || 0));
      waits.push({ tile: t, left });
    }
  }
  return waits;
}

function scoreTai(hand14, melds, { isZimo, isRinshan, isHaitei }, types) {
  const items = [{ name: '底台', tai: 1 }];
  const allTiles = [...hand14, ...melds.flatMap((m) => m.tiles)];
  const allHonor = allTiles.every(isHonor);
  const numSuits = new Set(allTiles.filter(isNumTile).map(tileSuit));
  const hasHonor = allTiles.some(isHonor);
  const isMenqing = melds.every((m) => m.type === 'ankan');

  if (isMenqing && isZimo) items.push({ name: '門清自摸', tai: 3 });
  else {
    if (isMenqing) items.push({ name: '門清', tai: 1 });
    if (isZimo) items.push({ name: '自摸', tai: 1 });
  }
  if (isRinshan) items.push({ name: '槓上開花', tai: 1 });
  if (isHaitei) items.push({ name: '海底撈月', tai: 1 });
  if (isSevenPairs(hand14, melds, types)) items.push({ name: '七對子', tai: 4 });

  if (allHonor) items.push({ name: '字一色', tai: 8 });
  else if (numSuits.size === 1 && !hasHonor) items.push({ name: '清一色', tai: 6 });
  else if (numSuits.size === 1 && hasHonor) items.push({ name: '混一色', tai: 3 });

  const counts = countMap(hand14);
  let bestBonus = [];
  let bestScore = -1;
  for (const pair of types) {
    if ((counts[pair] || 0) < 2) continue;
    counts[pair] -= 2;
    const decompositions = getAllMeldsBacktrack(counts, types);
    counts[pair] += 2;
    for (const dec of decompositions) {
      const combined = [...dec, ...melds.map((m) => ({ type: m.type === 'chi' ? 'chi' : 'pong', tile: m.tiles[0] }))];
      const bonus = [];
      if (combined.every((m) => m.type !== 'chi')) bonus.push({ name: '碰碰胡', tai: 4 });
      const dragons = ['Z', 'F', 'B'];
      const dragonPongs = dragons.filter((d) => combined.some((m) => m.type !== 'chi' && m.tile === d)).length;
      if (dragonPongs === 3) bonus.push({ name: '大三元', tai: 8 });
      else if (dragonPongs === 2 && dragons.includes(pair)) bonus.push({ name: '小三元', tai: 4 });
      else {
        for (const d of dragons) {
          if (combined.some((m) => m.type !== 'chi' && m.tile === d)) bonus.push({ name: `${HONOR_CN[d]}刻`, tai: 1 });
        }
      }
      if (combined.some((m) => m.type !== 'chi' && m.tile === 'E')) bonus.push({ name: '東風刻', tai: 1 });
      const s = bonus.reduce((sum, x) => sum + x.tai, 0);
      if (s > bestScore) { bestScore = s; bestBonus = bonus; }
    }
  }
  if (bestBonus.length) items.push(...bestBonus);
  return { items, totalTai: items.reduce((sum, i) => sum + i.tai, 0) };
}

function getChiOptions(hand, tile) {
  if (!isNumTile(tile)) return [];
  const n = tileNum(tile);
  const s = tileSuit(tile);
  const c = countMap(hand);
  const opts = [];
  if (n >= 3 && c[`${n - 2}${s}`] && c[`${n - 1}${s}`]) opts.push([`${n - 2}${s}`, `${n - 1}${s}`, tile]);
  if (n >= 2 && n <= 8 && c[`${n - 1}${s}`] && c[`${n + 1}${s}`]) opts.push([`${n - 1}${s}`, tile, `${n + 1}${s}`]);
  if (n <= 7 && c[`${n + 1}${s}`] && c[`${n + 2}${s}`]) opts.push([tile, `${n + 1}${s}`, `${n + 2}${s}`]);
  return opts;
}

function getAnkanOptions(hand, types) {
  const c = countMap(hand);
  return types.filter((t) => c[t] === 4);
}

let timers = null;
let containerRef = null;
let navigateRef = null;
let mountToken = 0;
let mjMode = 'tw4'; // 'tw4' | 'quick'
let twStake = TW_STAKE_PRESETS[1];
let twCtrl = null;

let state = {
  phase: 'setup', // 'setup' | 'player-turn' | 'player-claim' | 'ai-turn' | 'ended'
  playerCount: 2,
  betPerTai: 500,
  aiInitCash: DEFAULT_AI_BANKROLL,
  rosterOffset: 0,
  tableAis: [],
  activeSeats: [], // [-1, aiIdx1, ...]
  activeCount: 2,
  activeTileTypes: getTileTypesForCount(2),
  wall: [],
  hands: [],
  melds: [],
  rivers: [],
  drawnTileIdx: -1,
  selectedIdx: -1,
  lastDiscard: null,
  lastDiscardBySeat: -1,
  discardSeq: 0,
  lastDiscardSeq: 0,
  winnerSeat: -1,
  peekTable: false,
  claimActions: null,
  playerLastDelta: 0,
  winStreak: 0,
  tableShake: false,
  statusMsg: '選擇人數、底注與 AI 初始資金開始麻將對局！',
  resultModal: null,
  rinshan: false
};

function tileOf(item) {
  return typeof item === 'string' ? item : item.t;
}

function pushDiscard(seat, tile) {
  state.discardSeq += 1;
  state.lastDiscardSeq = state.discardSeq;
  state.rivers[seat].push({ t: tile, seq: state.discardSeq });
  state.lastDiscard = tile;
  state.lastDiscardBySeat = seat;
}

function aiAtSeat(seat) {
  const idx = state.activeSeats[seat];
  return idx >= 0 ? state.tableAis[idx] : null;
}

function whoLabel(seat) {
  if (seat === 0) return '🧑 你';
  const ai = aiAtSeat(seat);
  return ai ? `${ai.icon}${ai.name}` : '對手';
}

function visibleCountMap() {
  const m = Object.create(null);
  const add = (t) => { m[t] = (m[t] || 0) + 1; };
  (state.hands[0] || []).forEach(add);
  state.rivers.forEach((r) => r.forEach((it) => add(tileOf(it))));
  state.melds.forEach((ms) => ms.forEach((g) => g.tiles.forEach(add)));
  return m;
}

function createWall(types) {
  const w = [];
  for (const t of types) {
    for (let i = 0; i < 4; i += 1) w.push(t);
  }
  for (let i = w.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [w[i], w[j]] = [w[j], w[i]];
  }
  return w;
}

function startNewTable() {
  state.tableAis = pickOpponents(state.playerCount - 1, state.aiInitCash, state.rosterOffset);
  startHand();
}

function startHand() {
  const survIdxs = state.tableAis
    .map((a, idx) => (a && !a.bankrupt ? idx : -1))
    .filter((idx) => idx >= 0);

  if (survIdxs.length === 0) {
    state.rosterOffset += Math.max(1, state.playerCount - 1);
    startNewTable();
    return;
  }

  if (!wallet.canAfford(state.betPerTai * 2)) {
    showToast('籌碼不足！請降低台底或領取救濟金。', 'error');
    audio.lose();
    return;
  }

  clearRoundFlags(state.tableAis);
  state.playerLastDelta = 0;
  state.tableShake = false;

  state.activeSeats = [-1, ...survIdxs];
  state.activeCount = state.activeSeats.length;
  state.activeTileTypes = getTileTypesForCount(state.activeCount);
  state.wall = createWall(state.activeTileTypes);
  state.hands = Array.from({ length: state.activeCount }, () => sortTiles(state.wall.splice(0, 13)));
  state.melds = Array.from({ length: state.activeCount }, () => []);
  state.rivers = Array.from({ length: state.activeCount }, () => []);
  state.selectedIdx = -1;
  state.claimActions = null;
  state.resultModal = null;
  state.lastDiscard = null;
  state.lastDiscardBySeat = -1;
  state.discardSeq = 0;
  state.lastDiscardSeq = 0;
  state.winnerSeat = -1;
  state.peekTable = false;
  state.rinshan = false;
  audio.mahjongAction();
  playerDraw(false);
}

function playerDraw(isRinshan = false) {
  if (state.wall.length === 0) {
    endDraw();
    return;
  }
  const tile = state.wall.pop();
  state.hands[0].push(tile);
  state.drawnTileIdx = state.hands[0].length - 1;
  state.selectedIdx = -1;
  state.rinshan = isRinshan;
  state.phase = 'player-turn';
  audio.mahjongTile();
  state.statusMsg = `摸到【${tileLabel(tile)}】· 點兩下打出（牌庫剩 ${state.wall.length} 張）`;
  render();
}

function pickAiDiscardIdx(hand) {
  const c = countMap(hand);
  let pickIdx = 0;
  let worstScore = 999;
  for (let i = 0; i < hand.length; i += 1) {
    const t = hand[i];
    let s = (c[t] - 1) * 10;
    if (isNumTile(t)) {
      const n = tileNum(t);
      const suit = tileSuit(t);
      if (c[`${n - 1}${suit}`]) s += 5;
      if (c[`${n + 1}${suit}`]) s += 5;
      if (c[`${n - 2}${suit}`]) s += 2;
      if (c[`${n + 2}${suit}`]) s += 2;
      if (n >= 3 && n <= 7) s += 1;
    } else {
      s -= 1;
    }
    if (s < worstScore) { worstScore = s; pickIdx = i; }
  }
  return pickIdx;
}

function handleAfterDiscard(fromSeat, tile) {
  const n = state.activeCount;
  // 1. 優先檢查其他 AI 是否榮胡
  for (let step = 1; step < n; step += 1) {
    const s = (fromSeat + step) % n;
    if (s === 0) continue;
    if (canHu([...state.hands[s], tile], state.melds[s], state.activeTileTypes)) {
      const scored = scoreTai([...state.hands[s], tile], state.melds[s], {
        isZimo: false, isRinshan: false, isHaitei: state.wall.length === 0
      }, state.activeTileTypes);
      finishRound(s, scored, `${whoLabel(s)} 榮胡【${tileLabel(tile)}】！`, { isZimo: false, discarderSeat: fromSeat });
      return;
    }
  }

  // 2. 檢查玩家是否可 胡 / 槓 / 碰 / 吃（吃僅限上家，或 2 人桌）
  if (fromSeat !== 0) {
    const pHand = state.hands[0];
    const canWin = canHu([...pHand, tile], state.melds[0], state.activeTileTypes);
    const pCounts = countMap(pHand);
    const canPong = (pCounts[tile] || 0) >= 2;
    const canKong = (pCounts[tile] || 0) >= 3 && state.wall.length > 0;
    const isKamicha = n === 2 || fromSeat === n - 1;
    const chiOpts = isKamicha ? getChiOptions(pHand, tile) : [];
    if (canWin || canPong || canKong || chiOpts.length > 0) {
      state.phase = 'player-claim';
      state.claimActions = { tile, fromSeat, canWin, canPong, canKong, chiOpts };
      state.statusMsg = `${whoLabel(fromSeat)} 打出【${tileLabel(tile)}】，是否叫牌？`;
      render();
      return;
    }
  }

  // 3. 其他 AI 碰牌機會
  for (let step = 1; step < n; step += 1) {
    const s = (fromSeat + step) % n;
    if (s === 0) continue;
    const cnt = countMap(state.hands[s])[tile] || 0;
    if (cnt >= 2 && Math.random() < 0.35) {
      state.rivers[fromSeat].pop();
      removeTiles(state.hands[s], [tile, tile]);
      state.melds[s].push({ type: 'pong', tiles: [tile, tile, tile] });
      audio.mahjongAction();
      state.statusMsg = `${whoLabel(s)} 碰了【${tileLabel(tile)}】！`;
      state.phase = 'ai-turn';
      render();
      timers.setTimeout(() => {
        if (!containerRef || state.phase !== 'ai-turn') return;
        const dropIdx = pickAiDiscardIdx(state.hands[s]);
        const drop = state.hands[s].splice(dropIdx, 1)[0];
        state.hands[s] = sortTiles(state.hands[s]);
        pushDiscard(s, drop);
        audio.mahjongTile();
        handleAfterDiscard(s, drop);
      }, 420);
      return;
    }
  }

  // 4. 逆時針輪到下一家摸牌
  const nextSeat = (fromSeat + 1) % n;
  if (nextSeat === 0) {
    timers.setTimeout(() => playerDraw(false), 300);
  } else {
    state.phase = 'ai-turn';
    state.statusMsg = `${whoLabel(nextSeat)} 思考中…`;
    render();
    timers.setTimeout(() => aiTurn(nextSeat), 420);
  }
}

function aiTurn(seat) {
  if (!containerRef || state.phase !== 'ai-turn') return;
  if (state.wall.length === 0) {
    endDraw();
    return;
  }
  const tile = state.wall.pop();
  state.hands[seat].push(tile);

  if (canHu(state.hands[seat], state.melds[seat], state.activeTileTypes)) {
    const scored = scoreTai(state.hands[seat], state.melds[seat], {
      isZimo: true, isRinshan: false, isHaitei: state.wall.length === 0
    }, state.activeTileTypes);
    finishRound(seat, scored, `${whoLabel(seat)} 自摸胡牌！`, { isZimo: true, discarderSeat: -1 });
    return;
  }

  const pickIdx = pickAiDiscardIdx(state.hands[seat]);
  const discard = state.hands[seat].splice(pickIdx, 1)[0];
  state.hands[seat] = sortTiles(state.hands[seat]);
  pushDiscard(seat, discard);
  audio.mahjongTile();
  handleAfterDiscard(seat, discard);
}

function playerDiscard(idx) {
  if (state.phase !== 'player-turn') return;
  const tile = state.hands[0].splice(idx, 1)[0];
  state.hands[0] = sortTiles(state.hands[0]);
  pushDiscard(0, tile);
  state.selectedIdx = -1;
  state.drawnTileIdx = -1;
  state.rinshan = false;
  audio.mahjongTile();
  handleAfterDiscard(0, tile);
}

function removeTiles(arr, list) {
  for (const t of list) {
    const i = arr.indexOf(t);
    if (i >= 0) arr.splice(i, 1);
  }
}

function endDraw() {
  state.phase = 'ended';
  state.winnerSeat = -1;
  state.peekTable = false;
  state.resultModal = { winnerSeat: -1, title: '🤝 流局', items: [], totalTai: 0, delta: 0, drained: false, allBankrupt: false, clearBonus: 0 };
  state.statusMsg = '牌牆已空，本局流局！';
  render();
}

function finishRound(winnerSeat, scored, headline, { isZimo = false, discarderSeat = -1 } = {}) {
  state.phase = 'ended';
  state.winnerSeat = winnerSeat;
  state.peekTable = false;
  const rawPerPayer = scored.totalTai * state.betPerTai;
  let drainedAny = false;
  const payers = isZimo
    ? Array.from({ length: state.activeCount }, (_, s) => s).filter((s) => s !== winnerSeat)
    : (discarderSeat >= 0 ? [discarderSeat] : []);

  let winnerGain = 0;
  for (const ps of payers) {
    if (ps === 0) {
      const paid = wallet.forceDebit(rawPerPayer);
      state.playerLastDelta -= paid;
      winnerGain += paid;
    } else {
      const ai = aiAtSeat(ps);
      const { paid, drained } = chargeAi(ai, rawPerPayer);
      if (drained) drainedAny = true;
      ai.lastDelta -= paid;
      winnerGain += paid;
    }
  }

  let feverBonus = 0;
  let streakMult = 1;
  if (winnerSeat === 0) {
    state.winStreak += 1;
    streakMult = burstConfig.getStreakMultiplier(state.winStreak);
    const streakBonus = streakMult > 1 ? Math.round(winnerGain * (streakMult - 1)) : 0;
    const highTaiBonus = scored.totalTai >= 4 ? Math.round(winnerGain * 0.5 * burstConfig.getState().globalJackpotRate) : 0;
    feverBonus = streakBonus + highTaiBonus;
    wallet.credit(winnerGain + feverBonus);
    state.playerLastDelta += winnerGain + feverBonus;
    if (feverBonus > 0) audio.burstAlertSlam();
  } else {
    if (state.playerLastDelta < 0) state.winStreak = 0;
    const winAi = aiAtSeat(winnerSeat);
    creditAi(winAi, winnerGain);
    winAi.lastDelta += winnerGain;
  }

  let anyNewBankrupt = false;
  for (let s = 1; s < state.activeCount; s += 1) {
    const ai = aiAtSeat(s);
    if (checkBankrupt(ai, state.betPerTai * 2)) anyNewBankrupt = true;
  }
  if (anyNewBankrupt) {
    state.tableShake = true;
    audio.bankruptStamp();
    timers.setTimeout(() => {
      state.tableShake = false;
      containerRef?.querySelector('.mj-screen')?.classList.remove('table-shake');
    }, 420);
  }

  const allBankrupt = state.tableAis.length > 0 && state.tableAis.every((a) => a.bankrupt);
  let clearBonus = 0;
  if (allBankrupt) {
    clearBonus = state.betPerTai * 5;
    wallet.credit(clearBonus);
    state.playerLastDelta += clearBonus;
    pachinkoFX.setAura('rainbow', 2800);
    audio.tableClearFanfare();
    fx.goldenRain(48);
    lcdStage.showPopup({
      state: 'win',
      title: '🏆 雀壇清桌制霸！',
      subtitle: `全場對手破產・額外獎金 +$${fmt(clearBonus)}`,
      payout: clearBonus,
      duration: 2100
    });
  } else if (winnerSeat === 0) {
    if (isZimo || scored.totalTai >= 4) {
      pachinkoFX.setAura('rainbow', 2400);
      audio.kyuin();
      audio.coinCascade(1300);
      fx.goldenRain(45);
      lcdStage.showPopup({ state: 'win', title: isZimo ? '自摸!' : '胡牌!', subtitle: `${scored.totalTai} 台大勝・+${fmt(winnerGain)}`, duration: 1150 });
    } else {
      audio.win();
      fx.coinBurst(20);
    }
  } else {
    audio.lose();
  }

  const net = Math.round(Number(state.playerLastDelta) || 0);
  const patNames = (scored?.items || []).map((it) => `${it.name}${it.tai}台`).slice(0, 3);
  const base = state.betPerTai;
  recordGameRound({
    gameId: 'mahjong_quick',
    mode: '單人',
    bet: net < 0 ? Math.abs(net) : base,
    payout: net > 0 ? base + net : (net === 0 ? base : 0),
    net,
    resultBadge: winnerSeat === 0 ? `${isZimo ? '自摸' : '胡牌'}・${scored.totalTai}台` : `${whoLabel(winnerSeat)}胡牌・${scored.totalTai}台`,
    detailText: `${headline}${patNames.length ? `｜${patNames.join('、')}` : ''}${feverBonus > 0 ? `｜爆率紅利 +$${fmt(feverBonus)}` : ''}`,
    visualData: patNames.length ? { type: 'tags', items: patNames } : null,
    isWin: winnerSeat === 0,
    isBigWin: winnerSeat === 0 && (scored.totalTai >= 4 || allBankrupt)
  });

  state.statusMsg = headline;
  state.resultModal = {
    winnerSeat,
    title: allBankrupt ? '🏆 雀壇清桌制霸！' : headline,
    items: scored.items,
    totalTai: scored.totalTai,
    delta: state.playerLastDelta,
    feverBonus,
    streakMult,
    drained: drainedAny,
    allBankrupt,
    clearBonus
  };
  render();
}

function buildFloatingActions() {
  if (state.phase === 'player-turn') {
    const btns = [];
    if (canHu(state.hands[0], state.melds[0], state.activeTileTypes)) {
      btns.push(`<button type="button" class="btn-gold" id="mj-zimo-btn">🎉 自摸胡牌</button>`);
    }
    const ankans = getAnkanOptions(state.hands[0], state.activeTileTypes);
    if (ankans.length > 0 && state.wall.length > 0) {
      btns.push(`<button type="button" class="btn-emerald" id="mj-ankan-btn" data-tile="${ankans[0]}">暗槓 ${tileLabel(ankans[0])}</button>`);
    }
    return btns.join('');
  }
  if (state.phase === 'player-claim' && state.claimActions) {
    const ca = state.claimActions;
    const btns = [];
    if (ca.canWin) btns.push(`<button type="button" class="btn-gold" id="mj-ron-btn">🎉 胡！</button>`);
    if (ca.canKong && state.wall.length > 0) btns.push(`<button type="button" class="btn-emerald" id="mj-kong-btn">槓</button>`);
    if (ca.canPong) btns.push(`<button type="button" class="btn-emerald" id="mj-pong-btn">碰</button>`);
    ca.chiOpts.forEach((opt, i) => {
      btns.push(`<button type="button" class="btn-dark" data-chi="${i}">吃 ${opt.map(tileShortLabel).join('')}</button>`);
    });
    btns.push(`<button type="button" class="btn-crimson" id="mj-pass-btn">過</button>`);
    return btns.join('');
  }
  return '';
}

function renderHandRows() {
  const hand = state.hands[0] || [];
  if (hand.length === 0) return '';
  const split = Math.ceil(hand.length / 2);
  const rows = [hand.slice(0, split), hand.slice(split)];
  let globalIdx = 0;
  return rows.map((row) => `
    <div class="mj-hand-row">
      ${row.map((t) => {
        const idx = globalIdx;
        globalIdx += 1;
        const cls = ['mj-hand-btn', tileClass(t), state.selectedIdx === idx ? 'selected' : '', state.drawnTileIdx === idx ? 'drawn' : ''].filter(Boolean).join(' ');
        return `<button type="button" class="${cls}" data-hidx="${idx}" aria-label="${tileLabel(t)}" title="${tileLabel(t)}">${renderMahjongTileImg(t, { alt: tileLabel(t) })}</button>`;
      }).join('')}
    </div>
  `).join('');
}

function renderTenpaiHint() {
  if (state.phase !== 'player-turn') return '';
  if (state.selectedIdx < 0 || state.selectedIdx >= state.hands[0].length) {
    return '<span>💡 點一下手牌預覽聽牌，再點一次打出</span>';
  }
  const copy = [...state.hands[0]];
  const removed = copy.splice(state.selectedIdx, 1)[0];
  const waits = getTenpaiWaits(copy, state.melds[0], visibleCountMap(), state.activeTileTypes);
  if (waits.length === 0) return `<span>再點一次打出【${tileLabel(removed)}】（尚未聽牌）</span>`;
  return `<span>🔥 打出【${tileLabel(removed)}】聽：${waits.map((w) => `${tileLabel(w.tile)}(${w.left})`).join('、')}</span>`;
}

function renderMelds(melds) {
  if (!melds || !melds.length) return '';
  return `<div class="mj-melds">${melds.map((m) => `<div class="mj-meld-group">${m.tiles.map((t) => `<span class="mj-tile sm ${m.type === 'ankan' ? 'back' : tileClass(t)}" title="${m.type === 'ankan' ? '暗槓' : tileLabel(t)}">${renderMahjongTileImg(m.type === 'ankan' ? 'back' : t, { alt: m.type === 'ankan' ? '暗槓' : tileLabel(t) })}</span>`).join('')}</div>`).join('')}</div>`;
}

function openSettings() {
  audio.btn();
  openUnifiedSetupModal(containerRef, {
    title: '🀄 快速麻將・換桌設定',
    subtitle: '2人(64張萬+字) / 3人(100張+筒) / 4人(136張全牌)',
    playerCount: state.playerCount,
    aiInitCash: state.aiInitCash,
    bet: state.betPerTai,
    betOptions: BET_UNITS,
    betLabel: '每台底注'
  }, ({ playerCount, aiInitCash, bet }) => {
    state.playerCount = playerCount;
    state.aiInitCash = aiInitCash;
    state.betPerTai = bet;
    state.rosterOffset += 1;
    startNewTable();
  });
}

function render() {
  if (!containerRef) return;

  if (state.phase === 'setup') {
    if (mjMode === 'tw4') {
      containerRef.innerHTML = `
        <div class="game-screen mj-screen">
          <div class="sev-ante-panel">
            <div class="sev-hero-card">
              <div style="font-size:22px;font-weight:900;color:#fef08a;">🀄 台灣麻將（雙模式）</div>
              <div class="mj-mode-tabs">
                <button type="button" class="mj-mode-tab active" data-mj-mode="tw4">🀄 四人正宗(16張)</button>
                <button type="button" class="mj-mode-tab" data-mj-mode="quick">⚡ 二人快速(64張)</button>
              </div>
              <div style="font-size:11.5px;color:#cbd5e1;line-height:1.45;">
                標準 <b>136 張</b>・東南西北四家同桌・<b>一炮多響／搶槓胡／槓上開花</b><br/>
                正宗台灣算台明細（莊家、連莊、門清一摸三、清一色、大三元）！
              </div>
              <div style="font-size:11.5px;color:#fde68a;font-weight:800;">底／台設定</div>
              <div class="sev-ante-row">
                ${TW_STAKE_PRESETS.map((sp) => `
                  <button type="button" class="sev-ante-btn ${twStake.id === sp.id ? 'active' : ''}" data-tw-sp="${sp.id}">${sp.label}</button>
                `).join('')}
              </div>
              <div class="twm-setup-btns">
                <button type="button" class="btn-emerald sev-cta-btn" id="mj-tw-solo-btn">🤖 單機開桌</button>
                <button type="button" class="btn-gold sev-cta-btn" id="mj-tw-pvp-btn">⚔️ 4人連線</button>
              </div>
            </div>
          </div>
        </div>
      `;
      containerRef.querySelectorAll('[data-mj-mode]').forEach((b) => {
        b.addEventListener('click', () => { audio.btn(); mjMode = b.dataset.mjMode; render(); });
      });
      containerRef.querySelectorAll('[data-tw-sp]').forEach((b) => {
        b.addEventListener('click', () => {
          audio.chip();
          const found = TW_STAKE_PRESETS.find((p) => p.id === b.dataset.twSp);
          if (found) twStake = found;
          render();
        });
      });
      containerRef.querySelector('#mj-tw-solo-btn')?.addEventListener('click', () => {
        if (!wallet.canAfford(twStake.minCash)) {
          showToast(`籌碼不足，至少需要 $${fmt(twStake.minCash)}`, 'error');
          audio.lose();
          return;
        }
        audio.mahjongAction();
        twCtrl = mountTaiwanMahjong(containerRef, {
          mode: 'solo',
          stake: twStake,
          onLeave: () => {
            twCtrl?.unmount?.();
            twCtrl = null;
            render();
          }
        });
      });
      containerRef.querySelector('#mj-tw-pvp-btn')?.addEventListener('click', () => {
        audio.btn();
        setPendingPvpPreset({ category: 'turn', gameId: 'mahjong_tw4', twStake });
        navigateRef?.('pvp');
      });
      return;
    }

    containerRef.innerHTML = `
      <div class="game-screen mj-screen">
        <div class="sev-ante-panel">
          <div class="sev-hero-card">
            <div style="font-size:22px;font-weight:900;color:#fef08a;">⚡ 快速麻將（2～4 人）</div>
            <div class="mj-mode-tabs">
              <button type="button" class="mj-mode-tab" data-mj-mode="tw4">🀄 四人正宗(16張)</button>
              <button type="button" class="mj-mode-tab active" data-mj-mode="quick">⚡ 二人快速(64張)</button>
            </div>
            <div style="font-size:11.5px;color:#cbd5e1;line-height:1.4;">
              2人精簡 64 張 ｜ <b>3人擴充 100 張(+筒)</b> ｜ <b>4人完整 136 張(+條)</b><br/>
              逆時針吃碰槓胡、放槍／自摸獨立扣款與破產清桌！
            </div>
            <div style="font-size:11.5px;color:#7dd3fc;font-weight:800;">對戰總人數</div>
            <div class="pk-count-row">
              ${COUNTS.map((c) => `
                <button type="button" class="pk-count-btn ${state.playerCount === c.n ? 'active' : ''}" data-mj-cnt="${c.n}">${c.label}</button>
              `).join('')}
            </div>
            <div style="font-size:11.5px;color:#fde68a;font-weight:800;">每台底注</div>
            <div class="sev-ante-row">
              ${BET_UNITS.map((u) => `
                <button type="button" class="sev-ante-btn ${state.betPerTai === u ? 'active' : ''}" data-tai="${u}">$${fmt(u)}/台</button>
              `).join('')}
            </div>
            <div style="font-size:11.5px;color:#6ee7b7;font-weight:800;">💰 AI 初始籌碼</div>
            <div class="pk-bank-row">
              ${AI_BANKROLL_OPTIONS.map((amt) => `
                <button type="button" class="pk-bank-btn ${state.aiInitCash === amt ? 'active' : ''}" data-mjbank="${amt}">$${fmt(amt)}</button>
              `).join('')}
            </div>
            <button type="button" class="btn-gold sev-cta-btn" id="mj-setup-start">🀄 開局摸牌（${state.playerCount}人桌）</button>
          </div>
        </div>
      </div>
    `;
    containerRef.querySelectorAll('[data-mj-mode]').forEach((b) => {
      b.addEventListener('click', () => { audio.btn(); mjMode = b.dataset.mjMode; render(); });
    });
    containerRef.querySelectorAll('[data-mj-cnt]').forEach((b) => {
      b.addEventListener('click', () => { audio.btn(); state.playerCount = Number(b.dataset.mjCnt); render(); });
    });
    containerRef.querySelectorAll('[data-tai]').forEach((b) => {
      b.addEventListener('click', () => { audio.chip(); state.betPerTai = Number(b.dataset.tai); render(); });
    });
    containerRef.querySelectorAll('[data-mjbank]').forEach((b) => {
      b.addEventListener('click', () => { audio.btn(); state.aiInitCash = Number(b.dataset.mjbank); render(); });
    });
    containerRef.querySelector('#mj-setup-start')?.addEventListener('click', startNewTable);
    return;
  }

  const actionsHtml = buildFloatingActions();
  const stripHtml = renderAiStripBar(state.tableAis, {
    settingsBtnId: 'mj-cfg-btn',
    historyBtnId: 'mj-history-btn',
    showDeltas: state.phase === 'ended',
    metaFn: (ai, idx) => {
      if (ai.bankrupt) return '已淘汰';
      const s = state.activeSeats.indexOf(idx);
      return s > 0 ? `${state.hands[s]?.length ?? 0}張 · 牌山${state.wall.length}` : ai.title;
    }
  });
  const aiRiversMerged = [];
  for (let s = 1; s < state.activeCount; s += 1) {
    (state.rivers[s] || []).forEach((it) => {
      const t = tileOf(it);
      const seq = typeof it === 'object' ? it.seq : -1;
      aiRiversMerged.push({ t, seq, latest: seq === state.lastDiscardSeq && state.lastDiscardSeq > 0 });
    });
  }
  aiRiversMerged.sort((a, b) => a.seq - b.seq);
  const survivingCount = state.tableAis.filter((a) => !a.bankrupt).length;
  const allBankrupt = state.tableAis.length > 0 && survivingCount === 0;
  const revealHtml = state.phase === 'ended' ? `
    <div class="mj-reveal-box">
      ${Array.from({ length: Math.max(0, state.activeCount - 1) }, (_, i) => i + 1).map((s) => {
        const isWin = s === state.winnerSeat;
        const waits = !isWin ? getTenpaiWaits(state.hands[s] || [], state.melds[s] || [], visibleCountMap(), state.activeTileTypes) : [];
        const badge = isWin
          ? '<span style="color:#6ee7b7;">🎉 胡牌</span>'
          : (waits.length > 0
            ? `<span style="color:#fbbf24;">🔥 聽 ${waits.slice(0, 3).map((w) => tileShortLabel(w.tile)).join('')}</span>`
            : '<span style="color:#94a3b8;">未聽</span>');
        const meldTiles = (state.melds[s] || []).map((m) =>
          `<div class="mj-meld-group">${m.tiles.map((t) => `<span class="mj-tile xs ${m.type === 'ankan' ? 'back' : tileClass(t)}">${renderMahjongTileImg(m.type === 'ankan' ? 'back' : t, { alt: m.type === 'ankan' ? '暗槓' : tileLabel(t) })}</span>`).join('')}</div>`
        ).join('');
        const handTiles = sortTiles(state.hands[s] || []).map((t) =>
          `<span class="mj-tile xs ${tileClass(t)}" title="${tileLabel(t)}">${renderMahjongTileImg(t, { alt: tileLabel(t) })}</span>`
        ).join('');
        return `
          <div class="mj-rev-row">
            <div class="mj-rev-head"><span>${whoLabel(s)}</span>${badge}</div>
            <div class="mj-rev-tiles">${meldTiles}${handTiles}</div>
          </div>
        `;
      }).join('')}
    </div>
  ` : '';

  const mjStreakMult = burstConfig.getStreakMultiplier(state.winStreak);
  const mjStreakHtml = state.winStreak >= 1
    ? `<div class="streak-badge ${state.winStreak >= 2 ? 'hot' : ''}">${state.winStreak >= 2 ? `🔥 ${state.winStreak} 連勝 · 爆倍率 ×${mjStreakMult.toFixed(1)}` : '🔥 1 連勝（2連勝啟動 ×1.5）'}</div>`
    : '';

  containerRef.innerHTML = `
    <div class="game-screen mj-screen ${state.tableShake ? 'table-shake' : ''}">
      ${stripHtml}
      <div class="mj-table">
        ${mjStreakHtml}
        <div class="mj-river-wrap">
          <div class="mj-river">
            ${aiRiversMerged.length
              ? aiRiversMerged.map((it) => `<span class="mj-tile sm ${tileClass(it.t)} ${it.latest ? 'latest' : ''}" title="${tileLabel(it.t)}">${renderMahjongTileImg(it.t, { alt: tileLabel(it.t) })}</span>`).join('')
              : `<span style="font-size:11px;color:rgba(255,255,255,0.45);">對手河牌區（牌山 ${state.wall.length} 張）</span>`}
          </div>
          ${revealHtml}
          <div class="mj-status">${state.statusMsg}</div>
          <div class="mj-river">
            ${(state.rivers[0] || []).length
              ? state.rivers[0].map((it) => {
                  const t = tileOf(it);
                  const isLatest = typeof it === 'object' && it.seq === state.lastDiscardSeq && state.lastDiscardSeq > 0;
                  return `<span class="mj-tile sm ${tileClass(t)} ${isLatest ? 'latest' : ''}" title="${tileLabel(t)}">${renderMahjongTileImg(t, { alt: tileLabel(t) })}</span>`;
                }).join('')
              : '<span style="font-size:11px;color:rgba(255,255,255,0.45);">你的河牌區</span>'}
          </div>
          ${renderMelds(state.melds[0])}
        </div>
      </div>

      ${actionsHtml ? `<div class="mj-action-bar">${actionsHtml}</div>` : ''}

      <div class="mj-hand-box">
        ${state.phase === 'ended' ? `
          <div class="table-peek-bar">
            ${state.resultModal && state.peekTable ? '<button type="button" class="btn-dark" id="mj-show-res-btn">📊 顯示結算</button>' : ''}
            ${allBankrupt ? `
              <button type="button" class="btn-gold" id="mj-next-ai-btn">🔄 邀請新一批 AI</button>
            ` : `
              <button type="button" class="btn-gold" id="mj-start-btn">▶️ 下一局（${1 + survivingCount}人・$${fmt(state.betPerTai)}）</button>
            `}
          </div>
          <div class="mj-hand-rows">${renderHandRows()}</div>
        ` : `
          <div class="mj-tenpai-hint">${renderTenpaiHint()}</div>
          <div class="mj-hand-rows">${renderHandRows()}</div>
        `}
      </div>
    </div>

    ${state.resultModal && !state.peekTable ? `
      <div class="modal-backdrop soft">
        <div class="modal-card">
          <div class="modal-title">${state.resultModal.title}</div>
          ${state.resultModal.allBankrupt ? `<div class="pk-clear-banner" style="margin-bottom:8px;">🏆 清桌大獲全勝！獎金 +$${fmt(state.resultModal.clearBonus)}</div>` : ''}
          ${state.resultModal.items.length ? `
            <div style="display:flex;flex-direction:column;gap:5px;margin-bottom:10px;">
              ${state.resultModal.items.map((it) => `
                <div style="display:flex;justify-content:space-between;font-size:13.5px;padding:5px 10px;background:rgba(0,0,0,0.28);border-radius:8px;">
                  <span>${it.name}</span>
                  <span class="text-gold" style="font-weight:800;">${it.tai} 台</span>
                </div>
              `).join('')}
            </div>
            <div style="text-align:center;font-size:16.5px;font-weight:900;color:${state.resultModal.delta >= 0 ? '#6ee7b7' : '#fda4af'};">
              合計 ${state.resultModal.totalTai} 台 · 你本局 ${state.resultModal.delta >= 0 ? '+' : ''}${fmt(state.resultModal.delta)} 籌碼${state.resultModal.drained ? ' <span class="seat-tag-drained">已榨乾</span>' : ''}
            </div>
            ${state.resultModal.feverBonus > 0 ? `<div style="text-align:center;font-size:12px;font-weight:900;color:#fef08a;margin-top:3px;">🔥 連勝/大牌爆率紅利 +${fmt(state.resultModal.feverBonus)}${state.resultModal.streakMult > 1 ? ` (×${state.resultModal.streakMult.toFixed(1)})` : ''}</div>` : ''}
          ` : `<p style="text-align:center;color:#b6add4;">雙方無輸贏，不計籌碼。</p>`}
          <div class="modal-actions">
            <button type="button" class="btn-dark" id="mj-modal-close">👁️ 查看牌桌</button>
            ${state.resultModal.allBankrupt
              ? '<button type="button" class="btn-gold" id="mj-modal-next-ai">🔄 邀請新 AI</button>'
              : `<button type="button" class="btn-gold" id="mj-modal-next">▶️ 下一局(${1 + survivingCount}人)</button>`}
          </div>
        </div>
      </div>
    ` : ''}
  `;

  bindEvents();
}

function bindEvents() {
  if (!containerRef) return;
  containerRef.querySelector('#mj-cfg-btn')?.addEventListener('click', openSettings);
  containerRef.querySelector('#mj-history-btn')?.addEventListener('click', () => {
    audio.btn();
    openGameHistoryModal(document.querySelector('#app-shell') || containerRef, { gameId: 'mahjong_quick' });
  });
  containerRef.querySelector('#mj-start-btn')?.addEventListener('click', startHand);
  containerRef.querySelector('#mj-next-ai-btn')?.addEventListener('click', () => {
    state.rosterOffset += Math.max(1, state.playerCount - 1);
    startNewTable();
  });
  containerRef.querySelector('#mj-modal-next')?.addEventListener('click', startHand);
  containerRef.querySelector('#mj-modal-next-ai')?.addEventListener('click', () => {
    state.rosterOffset += Math.max(1, state.playerCount - 1);
    startNewTable();
  });
  containerRef.querySelector('#mj-modal-close')?.addEventListener('click', () => {
    state.peekTable = true;
    render();
  });
  containerRef.querySelector('#mj-show-res-btn')?.addEventListener('click', () => {
    state.peekTable = false;
    render();
  });

  containerRef.querySelectorAll('.mj-hand-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.phase !== 'player-turn') return;
      const idx = Number(btn.dataset.hidx);
      if (state.selectedIdx === idx) playerDiscard(idx);
      else {
        state.selectedIdx = idx;
        audio.mahjongTile();
        render();
      }
    });
  });

  containerRef.querySelector('#mj-zimo-btn')?.addEventListener('click', () => {
    const scored = scoreTai(state.hands[0], state.melds[0], { isZimo: true, isRinshan: state.rinshan, isHaitei: state.wall.length === 0 }, state.activeTileTypes);
    finishRound(0, scored, '🎉 自摸胡牌！', { isZimo: true, discarderSeat: -1 });
  });

  containerRef.querySelector('#mj-ankan-btn')?.addEventListener('click', (e) => {
    const tile = e.currentTarget.dataset.tile;
    removeTiles(state.hands[0], [tile, tile, tile, tile]);
    state.melds[0].push({ type: 'ankan', tiles: [tile, tile, tile, tile] });
    audio.mahjongAction();
    showToast(`暗槓【${tileLabel(tile)}】補摸一牌！`, 'gold');
    playerDraw(true);
  });

  containerRef.querySelector('#mj-ron-btn')?.addEventListener('click', () => {
    const ca = state.claimActions;
    const scored = scoreTai([...state.hands[0], ca.tile], state.melds[0], { isZimo: false, isRinshan: false, isHaitei: state.wall.length === 0 }, state.activeTileTypes);
    finishRound(0, scored, `🎉 榮胡【${tileLabel(ca.tile)}】！`, { isZimo: false, discarderSeat: ca.fromSeat });
  });

  containerRef.querySelector('#mj-pong-btn')?.addEventListener('click', () => {
    const ca = state.claimActions;
    state.rivers[ca.fromSeat].pop();
    removeTiles(state.hands[0], [ca.tile, ca.tile]);
    state.melds[0].push({ type: 'pong', tiles: [ca.tile, ca.tile, ca.tile] });
    state.claimActions = null;
    state.phase = 'player-turn';
    state.drawnTileIdx = -1;
    state.selectedIdx = -1;
    audio.mahjongAction();
    state.statusMsg = `碰了【${tileLabel(ca.tile)}】！請選擇一張牌打出`;
    render();
  });

  containerRef.querySelector('#mj-kong-btn')?.addEventListener('click', () => {
    const ca = state.claimActions;
    state.rivers[ca.fromSeat].pop();
    removeTiles(state.hands[0], [ca.tile, ca.tile, ca.tile]);
    state.melds[0].push({ type: 'kong', tiles: [ca.tile, ca.tile, ca.tile, ca.tile] });
    state.claimActions = null;
    audio.mahjongAction();
    showToast(`明槓【${tileLabel(ca.tile)}】補摸一牌！`, 'gold');
    playerDraw(true);
  });

  containerRef.querySelectorAll('button[data-chi]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ca = state.claimActions;
      const combo = ca.chiOpts[Number(btn.dataset.chi)];
      state.rivers[ca.fromSeat].pop();
      const needed = [...combo];
      const remIdx = needed.indexOf(ca.tile);
      if (remIdx >= 0) needed.splice(remIdx, 1);
      removeTiles(state.hands[0], needed);
      state.melds[0].push({ type: 'chi', tiles: combo });
      state.claimActions = null;
      state.phase = 'player-turn';
      state.drawnTileIdx = -1;
      state.selectedIdx = -1;
      audio.mahjongAction();
      state.statusMsg = `吃了 ${combo.map(tileShortLabel).join('')}！請打出一張牌`;
      render();
    });
  });

  containerRef.querySelector('#mj-pass-btn')?.addEventListener('click', () => {
    const ca = state.claimActions;
    state.claimActions = null;
    audio.btn();
    const nextSeat = (ca.fromSeat + 1) % state.activeCount;
    if (nextSeat === 0) playerDraw(false);
    else {
      state.phase = 'ai-turn';
      render();
      timers.setTimeout(() => aiTurn(nextSeat), 360);
    }
  });
}

export function mount(container, { navigate } = {}) {
  containerRef = container;
  navigateRef = navigate;
  mountToken += 1;
  timers = createTimers();
  render();
}

export function unmount() {
  mountToken += 1;
  if (twCtrl) {
    twCtrl.unmount?.();
    twCtrl = null;
  }
  pachinkoFX.clearAll();
  timers?.clearAll();
  timers = null;
  containerRef = null;
  navigateRef = null;
}
