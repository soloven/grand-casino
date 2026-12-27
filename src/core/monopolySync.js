import { wallet } from './wallet.js';
import { getProfileByIndex } from './aiRoster.js';

export const AI_PAWN_COLORS = ['#e11d48', '#9333ea', '#d97706'];

const SAVE_KEY = 'casino_monopoly_state';
export const MAP_VERSION = 'taiwan_highway_v3';
const PREV_REFUND_PRICES = { 3: 1400, 10: 1200 };
export const MAP_W = 1200;
export const MAP_H = 1600;
export const SUN_MOON_LAKE = { nx: 0.580, ny: 0.485, x: Math.round(0.580 * MAP_W), y: Math.round(0.485 * MAP_H), name: '日月潭' };

const VALID_CARD_IDS = new Set(['remote', 'roadblock', 'turtle', 'free', 'buy', 'equalize', 'dismiss', 'stay', 'redcard', 'blackcard']);

export const DICE_FACES = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
export const PASS_START_BONUS = 2000;
export const BUILDING_TIERS = ['', '夜市攤', '豪華賭場', '黃金地標'];

function mkTile(def) {
  const x = Math.round(def.nx * MAP_W);
  const y = Math.round(def.ny * MAP_H);
  // 建築偏內陸放置且避開 labelOffset 文字方向
  let bx = x;
  let by = y;
  if (def.labelOffset === 'left' || def.labelOffset === 'left-top') {
    bx = x + 32;
    by = y;
  } else if (def.labelOffset === 'right' || def.labelOffset === 'right-top') {
    bx = x - 32;
    by = y;
  } else if (def.labelOffset === 'bottom') {
    bx = x;
    by = y - 28;
  }
  const regionColor = def.region === '北區'
    ? '#a855f7'
    : def.region === '中區'
      ? '#f59e0b'
      : def.region === '南區'
        ? '#ef4444'
        : '#10b981';
  return {
    ...def,
    color: regionColor,
    x,
    y,
    bx,
    by
  };
}

// 28 格台灣真實公路環島路線（對齊 public/assets/taiwan_map_bg.jpg 3:4 比例）
export const TILES = [
  mkTile({ id: 0, type: 'start', name: '台北', icon: '🏙️', region: '北區', route: '國1/國5', hsr: true, tunnel: true, hub: true, nx: 0.745, ny: 0.110, labelOffset: 'left-top' }),
  mkTile({ id: 1, type: 'prop', name: '淡水', icon: '🌅', region: '北區', route: '台2', price: 1150, rent: 330, nx: 0.680, ny: 0.068, labelOffset: 'left' }),
  mkTile({ id: 2, type: 'card', name: '桃園', icon: '✈️', region: '北區', route: '國1', nx: 0.648, ny: 0.128, labelOffset: 'left' }),
  mkTile({ id: 3, type: 'stock', stockRole: 'tech', name: '新竹', subName: '竹科證交所', icon: '📈', region: '北區', route: '國1', hub: true, nx: 0.585, ny: 0.175, labelOffset: 'left' }),
  mkTile({ id: 4, type: 'prop', name: '頭份', icon: '🏘️', region: '北區', route: '國1', price: 1050, rent: 300, nx: 0.525, ny: 0.235, labelOffset: 'left' }),
  mkTile({ id: 5, type: 'casino', name: '苗栗', icon: '🎰', region: '北區', route: '台1', nx: 0.495, ny: 0.285, labelOffset: 'left' }),
  mkTile({ id: 6, type: 'prop', name: '台中', icon: '🍢', region: '中區', route: '國1', hsr: true, hub: true, price: 1750, rent: 520, nx: 0.470, ny: 0.340, labelOffset: 'left' }),
  mkTile({ id: 7, type: 'prop', name: '彰化', icon: '🏮', region: '中區', route: '國1', price: 1250, rent: 360, nx: 0.435, ny: 0.390, labelOffset: 'left' }),
  mkTile({ id: 8, type: 'prop', name: '雲林', icon: '⛩️', region: '中區', route: '國1', price: 1150, rent: 330, nx: 0.408, ny: 0.458, labelOffset: 'left' }),
  mkTile({ id: 9, type: 'cardshop', name: '嘉義', icon: '🏪', region: '中區', route: '國1', nx: 0.388, ny: 0.530, labelOffset: 'left' }),
  mkTile({ id: 10, type: 'stock', stockRole: 'futures', name: '新營', subName: '南區期貨廳', icon: '📈', region: '南區', route: '台1', hub: true, nx: 0.365, ny: 0.585, labelOffset: 'left' }),
  mkTile({ id: 11, type: 'prop', name: '台南', icon: '🥟', region: '南區', route: '國1', price: 1550, rent: 460, nx: 0.338, ny: 0.640, labelOffset: 'left' }),
  mkTile({ id: 12, type: 'prop', name: '岡山', icon: '🍲', region: '南區', route: '台1', price: 1250, rent: 360, nx: 0.352, ny: 0.695, labelOffset: 'left' }),
  mkTile({ id: 13, type: 'prop', name: '高雄', icon: '🗼', region: '南區', route: '國1', hsr: true, hub: true, price: 2100, rent: 640, nx: 0.368, ny: 0.748, labelOffset: 'left' }),
  mkTile({ id: 14, type: 'prop', name: '屏東', icon: '🐟', region: '南區', route: '國3', price: 1300, rent: 380, nx: 0.422, ny: 0.790, labelOffset: 'left' }),
  mkTile({ id: 15, type: 'prop', name: '枋寮', icon: '🌊', region: '南區', route: '台1', price: 1100, rent: 320, nx: 0.445, ny: 0.840, labelOffset: 'left' }),
  mkTile({ id: 16, type: 'card', name: '墾丁', icon: '🏖️', region: '南區', route: '台26', hub: true, nx: 0.502, ny: 0.922, labelOffset: 'bottom' }),
  mkTile({ id: 17, type: 'prop', name: '大武', icon: '🌅', region: '東區', route: '台9', price: 1150, rent: 330, nx: 0.535, ny: 0.805, labelOffset: 'right' }),
  mkTile({ id: 18, type: 'prop', name: '知本', icon: '♨️', region: '東區', route: '台9', price: 1450, rent: 430, nx: 0.578, ny: 0.755, labelOffset: 'right' }),
  mkTile({ id: 19, type: 'bonus', name: '台東', icon: '🎈', region: '東區', route: '台9/台11', hub: true, nx: 0.618, ny: 0.710, labelOffset: 'right' }),
  mkTile({ id: 20, type: 'prop', name: '成功', icon: '🐬', region: '東區', route: '台11', price: 1300, rent: 380, nx: 0.698, ny: 0.600, labelOffset: 'right' }),
  mkTile({ id: 21, type: 'prop', name: '長濱', icon: '🌾', region: '東區', route: '台11', price: 1350, rent: 390, nx: 0.735, ny: 0.505, labelOffset: 'right' }),
  mkTile({ id: 22, type: 'prop', name: '花蓮', icon: '🌽', region: '東區', route: '台9/台11', hsr: true, hub: true, price: 1800, rent: 540, nx: 0.782, ny: 0.372, labelOffset: 'right' }),
  mkTile({ id: 23, type: 'prop', name: '太魯閣', icon: '⛰️', region: '東區', route: '台9', price: 1850, rent: 550, nx: 0.798, ny: 0.285, labelOffset: 'right' }),
  mkTile({ id: 24, type: 'prop', name: '蘇澳', icon: '⚓', region: '東區', route: '台9', price: 1400, rent: 410, nx: 0.800, ny: 0.220, labelOffset: 'right' }),
  mkTile({ id: 25, type: 'casino', name: '宜蘭', icon: '🎰', region: '東區', route: '國5/台9', tunnel: true, hub: true, nx: 0.782, ny: 0.175, labelOffset: 'right' }),
  mkTile({ id: 26, type: 'prop', name: '頭城', icon: '🏄', region: '北區', route: '台2', price: 1450, rent: 420, nx: 0.838, ny: 0.125, labelOffset: 'right' }),
  mkTile({ id: 27, type: 'prop', name: '基隆', icon: '🦀', region: '北區', route: '國1', hub: true, price: 1550, rent: 460, nx: 0.805, ny: 0.088, labelOffset: 'right-top' })
];

// 保留相容舊匯出（不再用於新地圖繪製）
export const BOARD_COORDS = TILES.map((t) => [t.x, t.y]);

export function propRent(tile, prop) {
  if (!tile || !tile.rent) return 0;
  const mult = prop.level === 1 ? 1 : prop.level === 2 ? 1.85 : 2.9;
  return Math.round(tile.rent * mult);
}

export function upgradeCost(tile) {
  return Math.round((tile?.price || 1000) * 0.65);
}

export function ownerMatches(propOwner, targetOwner) {
  if (!propOwner) return false;
  if (targetOwner === 'ai') return propOwner === 'ai' || propOwner === 'ai0';
  if (targetOwner === 'ai0') return propOwner === 'ai0' || propOwner === 'ai';
  return propOwner === targetOwner;
}

export function countProps(state, owner = 'player') {
  return Object.values(state.properties || {}).filter((p) => p && ownerMatches(p.owner, owner)).length;
}

export function calcPropertyAssets(state, owner = 'player') {
  let total = 0;
  const props = state.properties || {};
  for (const tile of TILES) {
    if (tile.type !== 'prop') continue;
    const p = props[tile.id];
    if (p && ownerMatches(p.owner, owner)) {
      total += tile.price + (Math.max(1, p.level) - 1) * upgradeCost(tile);
    }
  }
  return total;
}

export function stepsToDestination(pos, destId) {
  const len = TILES.length;
  const cur = ((Number(pos) || 0) % len + len) % len;
  const dst = ((Number(destId) || 0) % len + len) % len;
  return (dst - cur + len) % len;
}

export function pickNextDestination(currentPos = 0) {
  const len = TILES.length;
  const cur = ((Number(currentPos) || 0) % len + len) % len;
  const offset = 5 + Math.floor(Math.random() * 16); // 5..20 步
  return (cur + offset) % len;
}

export function calcDestinationReward(state) {
  const props = state.properties || {};
  let owned = 0;
  let levels = 0;
  for (const p of Object.values(props)) {
    if (p && p.owner === 'player') {
      owned += 1;
      levels += Math.max(1, Number(p.level) || 1);
    }
  }
  const streak = Math.max(0, Number(state.destinationStreak) || 0);
  return Math.min(2400, 380 + owned * 100 + levels * 60 + streak * 90);
}

function makeAiSlots(aiCount, initCash = 5000, profileOffset = 0) {
  const count = Math.max(1, Math.min(3, Math.floor(Number(aiCount) || 1)));
  const cash = Math.max(0, Math.floor(Number(initCash) || 5000));
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const pIdx = (profileOffset + i) % 5;
    const prof = getProfileByIndex(pIdx);
    out.push({
      slotId: `ai${i}`,
      profileIdx: pIdx,
      name: prof.name,
      icon: prof.icon,
      title: prof.title,
      color: AI_PAWN_COLORS[i % AI_PAWN_COLORS.length],
      pos: 0,
      cash,
      initCash: cash,
      bankrupt: false,
      god: null,
      cards: ['remote', 'dismiss'],
      turtle: 0,
      stay: 0,
      duelStreak: 0
    });
  }
  return out;
}

function mirrorPrimaryAi(s) {
  const a0 = Array.isArray(s.ais) && s.ais[0] ? s.ais[0] : null;
  if (!a0) return;
  s.aiPos = a0.pos;
  s.aiCash = a0.cash;
  s.aiBankrupt = Boolean(a0.bankrupt);
  s.aiProfileIdx = a0.profileIdx;
  s.aiGod = a0.god || null;
  s.aiCards = Array.isArray(a0.cards) ? a0.cards : [];
  s.aiTurtle = a0.turtle || 0;
  s.aiStay = a0.stay || 0;
  s.aiDuelStreak = a0.duelStreak || 0;
}

function defaultState() {
  const ais = makeAiSlots(1, 5000, 0);
  const s = {
    mapVersion: MAP_VERSION,
    playerCount: 2, // 2 | 3 | 4
    ais,
    playerPos: 0,
    aiPos: 0,
    aiProfileIdx: 0,
    aiInitCash: 5000,
    aiCash: 5000,
    aiBankrupt: false,
    playerShields: 1,
    turn: 'player',
    lastDice: 1,
    round: 1,
    properties: {},
    log: '歡迎來到 2.5D 台灣環島大富翁！點擊「🎲 擲骰子」出發。',
    // 雙向連動欄位
    destinationId: pickNextDestination(0),
    destinationStreak: 0,
    povertyGod: false,
    povertyStealTotal: 0,
    freeDiceTickets: 0,
    doubleIncomeTurns: 0,
    autoBuy: false,
    stashDice: false,
    // 《大富翁 4》神明與道具卡系統
    playerGod: null,   // { id, turns } | null
    aiGod: null,       // { id, turns } | null
    mapGods: [],       // [{ tileId, id }]
    playerCards: ['remote', 'roadblock'],
    aiCards: ['remote', 'dismiss'],
    roadblocks: {},    // tileId -> true
    playerTurtle: 0,
    aiTurtle: 0,
    playerStay: 0,
    aiStay: 0,
    shopBoughtRound: 0,
    lakeBonusClaimed: false,
    // 相遇對賭系統
    duelShield: 0,
    passByDuel: false,
    playerDuelStreak: 0,
    aiDuelStreak: 0
  };
  mirrorPrimaryAi(s);
  return s;
}

function normalize(raw) {
  const base = defaultState();
  const len = TILES.length;

  // 若偵測到舊版存檔，安全升級：v2 → v3 完整保留所有進度並退回新竹/新營原購地金
  if (raw && raw.mapVersion !== MAP_VERSION && raw.mapVersion !== 'taiwan_highway_v2') {
    const keptCards = Array.isArray(raw.playerCards)
      ? raw.playerCards.filter((id) => VALID_CARD_IDS.has(id)).slice(0, 5)
      : base.playerCards;
    return {
      ...base,
      freeDiceTickets: Math.max(0, Math.floor(Number(raw.freeDiceTickets) || 0)),
      destinationStreak: Math.max(0, Math.floor(Number(raw.destinationStreak) || 0)),
      autoBuy: Boolean(raw.autoBuy),
      stashDice: Boolean(raw.stashDice),
      playerCards: keptCards.length > 0 ? keptCards : base.playerCards,
      log: '已升級至真實台灣公路環島地圖！（保留錢包籌碼、免費骰券與道具卡）'
    };
  }

  let refundPlayer = 0;
  let refundAi = 0;
  const rawProps = raw?.properties && typeof raw.properties === 'object' ? { ...raw.properties } : {};
  if (raw && raw.mapVersion === 'taiwan_highway_v2') {
    for (const [k, price] of Object.entries(PREV_REFUND_PRICES)) {
      const p = rawProps[k];
      if (p) {
        if (p.owner === 'player') refundPlayer += price;
        else if (p.owner === 'ai') refundAi += price;
        delete rawProps[k];
      }
    }
  }

  const merged = {
    ...base,
    ...(raw && typeof raw === 'object' ? raw : {}),
    mapVersion: MAP_VERSION,
    properties: rawProps,
    roadblocks: raw?.roadblocks && typeof raw.roadblocks === 'object' ? { ...raw.roadblocks } : {},
    mapGods: Array.isArray(raw?.mapGods) ? raw.mapGods.filter((g) => g && g.id && Number.isInteger(g.tileId) && g.tileId >= 0 && g.tileId < len) : [],
    playerCards: Array.isArray(raw?.playerCards) ? raw.playerCards.slice(0, 5) : base.playerCards,
    aiCards: Array.isArray(raw?.aiCards) ? raw.aiCards.slice(0, 5) : base.aiCards
  };
  if (refundAi > 0) merged.aiCash = (Number(merged.aiCash) || 0) + refundAi;
  if (refundPlayer > 0) merged._pendingPlayerRefund = refundPlayer;

  merged.playerCount = Math.max(2, Math.min(4, Math.floor(Number(merged.playerCount) || 2)));
  merged.aiInitCash = Number.isFinite(Number(merged.aiInitCash)) && Number(merged.aiInitCash) >= 1000
    ? Math.floor(Number(merged.aiInitCash))
    : 5000;
  merged.aiProfileIdx = Math.max(0, Math.floor(Number(merged.aiProfileIdx) || 0)) % 5;

  // 確保 ais 陣列長度與 playerCount-1 一致，並相容舊存檔
  const needAiCount = merged.playerCount - 1;
  if (!Array.isArray(raw?.ais) || raw.ais.length === 0) {
    const built = makeAiSlots(needAiCount, merged.aiInitCash, merged.aiProfileIdx);
    built[0].pos = ((Math.floor(Number(merged.aiPos) || 0) % len) + len) % len;
    built[0].cash = Number.isFinite(Number(merged.aiCash)) ? Math.max(0, Math.floor(Number(merged.aiCash))) : merged.aiInitCash;
    built[0].bankrupt = Boolean(merged.aiBankrupt);
    built[0].god = merged.aiGod || null;
    built[0].turtle = Math.max(0, Math.floor(Number(merged.aiTurtle) || 0));
    built[0].stay = Math.max(0, Math.floor(Number(merged.aiStay) || 0));
    built[0].duelStreak = Math.max(0, Math.floor(Number(merged.aiDuelStreak) || 0));
    merged.ais = built;
  } else {
    merged.ais = raw.ais.slice(0, needAiCount).map((a, i) => {
      const pIdx = Math.max(0, Math.floor(Number(a?.profileIdx ?? (merged.aiProfileIdx + i)) || 0)) % 5;
      const prof = getProfileByIndex(pIdx);
      return {
        slotId: `ai${i}`,
        profileIdx: pIdx,
        name: prof.name,
        icon: prof.icon,
        title: prof.title,
        color: AI_PAWN_COLORS[i % AI_PAWN_COLORS.length],
        pos: ((Math.floor(Number(a?.pos) || 0) % len) + len) % len,
        cash: Number.isFinite(Number(a?.cash)) ? Math.max(0, Math.floor(Number(a.cash))) : merged.aiInitCash,
        initCash: Number.isFinite(Number(a?.initCash)) ? Math.max(0, Math.floor(Number(a.initCash))) : merged.aiInitCash,
        bankrupt: Boolean(a?.bankrupt),
        god: a?.god || null,
        cards: Array.isArray(a?.cards) ? a.cards.slice(0, 5) : ['remote', 'dismiss'],
        turtle: Math.max(0, Math.floor(Number(a?.turtle) || 0)),
        stay: Math.max(0, Math.floor(Number(a?.stay) || 0)),
        duelStreak: Math.max(0, Math.floor(Number(a?.duelStreak) || 0))
      };
    });
    while (merged.ais.length < needAiCount) {
      const idx = merged.ais.length;
      const extra = makeAiSlots(1, merged.aiInitCash, (merged.aiProfileIdx + idx) % 5)[0];
      extra.slotId = `ai${idx}`;
      extra.color = AI_PAWN_COLORS[idx % AI_PAWN_COLORS.length];
      merged.ais.push(extra);
    }
  }
  // 相容舊版 owner: 'ai' → 'ai0'
  for (const k of Object.keys(merged.properties)) {
    const p = merged.properties[k];
    if (p && p.owner === 'ai') p.owner = 'ai0';
  }
  if (merged.turn === 'ai') merged.turn = 'ai0';
  mirrorPrimaryAi(merged);

  merged.playerPos = ((Math.floor(Number(merged.playerPos) || 0) % len) + len) % len;
  merged.aiCash = Number.isFinite(Number(merged.aiCash)) ? Math.max(0, Math.floor(Number(merged.aiCash))) : merged.aiInitCash;
  merged.aiBankrupt = Boolean(merged.aiBankrupt);
  merged.playerShields = Number.isFinite(Number(merged.playerShields)) ? Math.max(0, Math.floor(Number(merged.playerShields))) : 0;
  merged.lastDice = Math.max(1, Math.min(6, Math.floor(Number(merged.lastDice) || 1)));
  merged.round = Math.max(1, Math.floor(Number(merged.round) || 1));
  merged.destinationStreak = Math.max(0, Math.floor(Number(merged.destinationStreak) || 0));
  merged.povertyStealTotal = Math.max(0, Math.floor(Number(merged.povertyStealTotal) || 0));
  merged.freeDiceTickets = Math.max(0, Math.floor(Number(merged.freeDiceTickets) || 0));
  merged.doubleIncomeTurns = Math.max(0, Math.floor(Number(merged.doubleIncomeTurns) || 0));
  merged.autoBuy = Boolean(merged.autoBuy);
  merged.stashDice = Boolean(merged.stashDice);
  merged.playerTurtle = Math.max(0, Math.floor(Number(merged.playerTurtle) || 0));
  merged.aiTurtle = Math.max(0, Math.floor(Number(merged.aiTurtle) || 0));
  merged.playerStay = Math.max(0, Math.floor(Number(merged.playerStay) || 0));
  merged.aiStay = Math.max(0, Math.floor(Number(merged.aiStay) || 0));
  merged.shopBoughtRound = Math.max(0, Math.floor(Number(merged.shopBoughtRound) || 0));
  merged.duelShield = Math.max(0, Math.floor(Number(merged.duelShield) || 0));
  merged.passByDuel = Boolean(merged.passByDuel);
  merged.playerDuelStreak = Math.max(0, Math.floor(Number(merged.playerDuelStreak) || 0));
  merged.aiDuelStreak = Math.max(0, Math.floor(Number(merged.aiDuelStreak) || 0));

  // 移除非法索引地產
  for (const k of Object.keys(merged.properties)) {
    const id = Number(k);
    if (!Number.isInteger(id) || id < 0 || id >= len || TILES[id].type !== 'prop') {
      delete merged.properties[k];
    }
  }

  // 雙向同步推幣機舊欄位 povertyGod ↔ 新欄位 playerGod
  const hasPovFlag = Boolean(merged.povertyGod);
  if (hasPovFlag && (!merged.playerGod || merged.playerGod.id !== 'poverty')) {
    merged.playerGod = { id: 'poverty', turns: 3 };
  } else if (!hasPovFlag && merged.playerGod?.id === 'poverty') {
    merged.playerGod = null;
  }
  merged.povertyGod = merged.playerGod?.id === 'poverty';

  const dId = Number(merged.destinationId);
  if (!Number.isInteger(dId) || dId < 0 || dId >= len || dId === merged.playerPos) {
    merged.destinationId = pickNextDestination(merged.playerPos);
  } else {
    merged.destinationId = dId;
  }
  return merged;
}

function loadFromStorage() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) {
      const fresh = defaultState();
      try { localStorage.setItem(SAVE_KEY, JSON.stringify(fresh)); } catch {}
      return fresh;
    }
    const parsed = JSON.parse(raw);
    const norm = normalize(parsed);
    // 遷移舊版存檔後立即寫回一次，並一次性退回原新竹/新營購地金
    if (!parsed || parsed.mapVersion !== MAP_VERSION) {
      const ref = Number(norm._pendingPlayerRefund) || 0;
      delete norm._pendingPlayerRefund;
      if (ref > 0) {
        wallet.credit(ref, false);
        norm.log = `📈 新竹／新營升級為交易所！已自動退回原購地金 +$${ref.toLocaleString()}`;
      }
      try { localStorage.setItem(SAVE_KEY, JSON.stringify(norm)); } catch {}
    } else {
      delete norm._pendingPlayerRefund;
    }
    return norm;
  } catch {
    return defaultState();
  }
}

let state = loadFromStorage();
const listeners = new Set();

function persist() {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(state));
  } catch {
    // 忽略儲存錯誤
  }
}

function emit() {
  for (const fn of listeners) {
    try {
      fn(state);
    } catch {
      // 忽略單一訂閱者錯誤
    }
  }
}

function getState() {
  return state;
}

function reload() {
  state = loadFromStorage();
  emit();
  return state;
}

function update(mutator) {
  const prevPov = state.povertyGod;
  const prevGodId = state.playerGod?.id || null;
  const prevAiCash = state.aiCash;
  const prevAiPos = state.aiPos;
  const prevAiBankrupt = state.aiBankrupt;
  const prevAiGod = state.aiGod;
  if (typeof mutator === 'function') {
    mutator(state);
  } else if (mutator && typeof mutator === 'object') {
    Object.assign(state, mutator);
  }
  // 確保外部只修改舊欄位（例如推幣機／舊呼叫點）或直接改 ais[0] 皆雙向同步
  if (Array.isArray(state.ais) && state.ais[0]) {
    if (state.aiCash !== prevAiCash && state.ais[0].cash === prevAiCash) state.ais[0].cash = state.aiCash;
    if (state.aiPos !== prevAiPos && state.ais[0].pos === prevAiPos) state.ais[0].pos = state.aiPos;
    if (state.aiBankrupt !== prevAiBankrupt && state.ais[0].bankrupt === prevAiBankrupt) state.ais[0].bankrupt = state.aiBankrupt;
    if (state.aiGod !== prevAiGod && state.ais[0].god === prevAiGod) state.ais[0].god = state.aiGod;
    mirrorPrimaryAi(state);
  }
  // 確保從大富翁端設定 playerGod 時也能自動更新 povertyGod（反之亦然）
  if (state.playerGod?.id !== prevGodId) {
    state.povertyGod = state.playerGod?.id === 'poverty';
  } else if (state.povertyGod !== prevPov) {
    state.playerGod = state.povertyGod ? { id: 'poverty', turns: 3 } : (state.playerGod?.id === 'poverty' ? null : state.playerGod);
  }
  state = normalize(state);
  persist();
  emit();
  return state;
}

function resetBoard({ playerCount = null, aiInitCash = null, nextAi = false } = {}) {
  const keepTickets = state.freeDiceTickets;
  const keepAutoBuy = state.autoBuy;
  const keepStash = state.stashDice;
  const keepPassBy = state.passByDuel;
  const chosenCount = [2, 3, 4].includes(Number(playerCount))
    ? Number(playerCount)
    : (state.playerCount || 2);
  const chosenCash = Number.isFinite(Number(aiInitCash)) && Number(aiInitCash) >= 1000
    ? Math.floor(Number(aiInitCash))
    : (state.aiInitCash || 5000);
  const nextIdx = nextAi ? (state.aiProfileIdx + 1) % 5 : state.aiProfileIdx;
  state = defaultState();
  state.playerCount = chosenCount;
  state.freeDiceTickets = keepTickets;
  state.autoBuy = keepAutoBuy;
  state.stashDice = keepStash;
  state.passByDuel = keepPassBy;
  state.aiInitCash = chosenCash;
  state.aiProfileIdx = nextIdx;
  state.ais = makeAiSlots(chosenCount - 1, chosenCash, nextIdx);
  mirrorPrimaryAi(state);
  state.destinationId = pickNextDestination(0);
  persist();
  emit();
  return state;
}

function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// 跨視窗即時同步
window.addEventListener('storage', (e) => {
  if (e.key === SAVE_KEY) {
    state = loadFromStorage();
    emit();
  }
});

export const monopolySync = {
  SAVE_KEY,
  MAP_VERSION,
  getState,
  reload,
  update,
  resetBoard,
  subscribe,
  stepsToDestination,
  pickNextDestination,
  calcDestinationReward
};
