export const HISTORY_STORAGE_KEY = 'grand_casino_history_v1';
export const MAX_RECORDS_PER_GAME = 100;
const LEGACY_SICBO_KEY = 'sicbo_history_v1';

export const HISTORY_CATEGORIES = [
  { id: 'all', label: '全部', icon: '📜' },
  { id: 'mahjong', label: '麻將', icon: '🀄' },
  { id: 'dice', label: '骰子', icon: '🎲' },
  { id: 'xiangqi', label: '象棋', icon: '♟️' },
  { id: 'machines', label: '機台', icon: '🎰' },
  { id: 'monopoly', label: '大富翁', icon: '🏝️' },
  { id: 'stock', label: '股市', icon: '📈' },
  { id: 'adventure', label: '冒險', icon: '⚔️' }
];

export const GAME_HISTORY_META = {
  // 麻將
  taiwan_mahjong: { name: '台灣四人麻將', category: 'mahjong', icon: '🀄' },
  mahjong_quick: { name: '快速麻將', category: 'mahjong', icon: '🀄' },
  mahjong_pvp: { name: '麻將連線對戰', category: 'mahjong', icon: '🀄' },
  // 骰子專區
  sicbo: { name: '澳門骰寶', category: 'dice', icon: '🏮' },
  liars_dice: { name: '吹牛大話骰', category: 'dice', icon: '🗣️' },
  sibala: { name: '台灣十八啦', category: 'dice', icon: '🥣' },
  dice_highlow: { name: '骰子比大小', category: 'dice', icon: '⚖️' },
  greed_dice: { name: '貪心骰子', category: 'dice', icon: '💰' },
  dice_poker: { name: '骰子梭哈', category: 'dice', icon: '🃏' },
  // 象棋專區
  xiangqi_classic: { name: '標準大盤象棋', category: 'xiangqi', icon: '♟️' },
  banqi: { name: '台灣暗棋', category: 'xiangqi', icon: '🀫' },
  jieqi: { name: '翻棋揭棋', category: 'xiangqi', icon: '🎭' },
  xiangqi_mahjong: { name: '象棋麻將', category: 'xiangqi', icon: '🀄' },
  xiangqi_showdown: { name: '象棋三張比大', category: 'xiangqi', icon: '🔥' },
  xiangqi_puzzle: { name: '江湖殘局挑戰', category: 'xiangqi', icon: '🧩' },
  // 博弈館機台與撲克
  slot: { name: '餃子拉霸', category: 'machines', icon: '🥟' },
  mary: { name: '懷舊小瑪莉', category: 'machines', icon: '🍎' },
  blackjack: { name: '經典 21 點', category: 'machines', icon: '🃏' },
  sevens: { name: '排七', category: 'machines', icon: '7️⃣' },
  bigtwo: { name: '大老二', category: 'machines', icon: '✌️' },
  chinesepoker: { name: '十三支', category: 'machines', icon: '🃏' },
  solitaire: { name: '經典接龍', category: 'machines', icon: '🂡' },
  pachinko: { name: '正宗柏青哥', category: 'machines', icon: '🎯' },
  coin_pusher: { name: '日式推幣機', category: 'machines', icon: '🪙' },
  pinball_mary: { name: '台灣彈珠台', category: 'machines', icon: '🎯' },
  // 大富翁
  monopoly25d: { name: '2.5D 台灣大富翁', category: 'monopoly', icon: '🏝️' },
  // 股市
  stock_market: { name: '紅綠模擬股市', category: 'stock', icon: '📈' },
  // 冒險
  adventure_tower: { name: '賭神之塔', category: 'adventure', icon: '⚔️' }
};

function createEmptyStore() {
  return { version: 1, seqByGame: {}, byGame: {} };
}

function safeGetStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

let store = createEmptyStore();
const listeners = new Set();

function normalizeRecord(raw, fallbackGameId = '') {
  if (!raw || typeof raw !== 'object') return null;
  const gameId = String(raw.gameId || fallbackGameId || 'unknown');
  const meta = GAME_HISTORY_META[gameId] || { name: gameId, category: 'machines', icon: '🎮' };
  const bet = Math.max(0, Math.round(Number(raw.bet) || 0));
  const payout = Math.max(0, Math.round(Number(raw.payout) || 0));
  const net = Number.isFinite(Number(raw.net)) ? Math.round(Number(raw.net)) : (payout - bet);
  const ts = Number.isFinite(Number(raw.timestamp)) ? Number(raw.timestamp) : Date.now();
  return {
    id: String(raw.id || `${gameId}_${ts}_${Math.random().toString(36).slice(2, 7)}`),
    gameId,
    gameName: String(raw.gameName || meta.name),
    category: String(raw.category || meta.category),
    icon: String(raw.icon || meta.icon || '🎮'),
    mode: String(raw.mode || '單人'),
    roundSeq: Math.max(1, Math.round(Number(raw.roundSeq) || 1)),
    bet,
    payout,
    net,
    resultBadge: String(raw.resultBadge || ''),
    detailText: String(raw.detailText || ''),
    visualData: raw.visualData && typeof raw.visualData === 'object' ? raw.visualData : null,
    isWin: typeof raw.isWin === 'boolean' ? raw.isWin : net > 0,
    isBigWin: Boolean(raw.isBigWin) || net >= 1000 || (bet > 0 && payout >= bet * 3),
    timestamp: ts
  };
}

function migrateLegacySicBo(ls) {
  if (!ls) return false;
  if (Array.isArray(store.byGame.sicbo) && store.byGame.sicbo.length > 0) return false;
  try {
    const raw = ls.getItem(LEGACY_SICBO_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return false;
    const list = [];
    let seq = 0;
    for (let i = parsed.length - 1; i >= 0; i -= 1) {
      const item = parsed[i];
      if (!item || typeof item !== 'object') continue;
      const dice = Array.isArray(item.dice) ? item.dice.slice(0, 3).map((n) => Number(n) || 1) : null;
      const sum = dice ? dice.reduce((a, b) => a + b, 0) : (Number(item.sum) || 0);
      const isTriple = dice && dice.length === 3 && dice[0] === dice[1] && dice[1] === dice[2];
      seq += 1;
      const rec = normalizeRecord({
        gameId: 'sicbo',
        mode: item.mode || '單人',
        roundSeq: seq,
        bet: Number(item.bet) || 0,
        payout: Number(item.payout) || 0,
        net: Number.isFinite(Number(item.net)) ? Number(item.net) : undefined,
        resultBadge: item.resultBadge || (isTriple ? `圍骰 ${dice.join('')}` : (sum ? `${sum >= 11 ? '大' : '小'} ${sum}點` : '澳門骰寶')),
        detailText: item.detailText || (dice ? `開出 ${dice.join(' + ')} = ${sum} 點` : '舊版紀錄匯入'),
        visualData: dice ? { type: 'dice', values: dice } : null,
        timestamp: Number(item.timestamp || item.ts) || Date.now() - i * 1000
      }, 'sicbo');
      if (rec) list.unshift(rec);
    }
    if (list.length > 0) {
      store.byGame.sicbo = list.slice(0, MAX_RECORDS_PER_GAME);
      store.seqByGame.sicbo = seq;
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function reloadFromStorage() {
  const ls = safeGetStorage();
  if (!ls) {
    store = createEmptyStore();
    return;
  }
  try {
    const raw = ls.getItem(HISTORY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const next = createEmptyStore();
      if (parsed && typeof parsed === 'object') {
        const seqSrc = parsed.seqByGame && typeof parsed.seqByGame === 'object' ? parsed.seqByGame : {};
        const bySrc = parsed.byGame && typeof parsed.byGame === 'object' ? parsed.byGame : {};
        for (const [k, v] of Object.entries(seqSrc)) {
          next.seqByGame[k] = Math.max(0, Math.round(Number(v) || 0));
        }
        for (const [gid, arr] of Object.entries(bySrc)) {
          if (!Array.isArray(arr)) continue;
          const clean = arr.map((r) => normalizeRecord(r, gid)).filter(Boolean).slice(0, MAX_RECORDS_PER_GAME);
          next.byGame[gid] = clean;
          const maxSeq = clean.reduce((m, r) => Math.max(m, r.roundSeq || 0), 0);
          next.seqByGame[gid] = Math.max(next.seqByGame[gid] || 0, maxSeq);
        }
      }
      store = next;
    } else {
      store = createEmptyStore();
    }
  } catch {
    store = createEmptyStore();
  }
  if (migrateLegacySicBo(ls)) {
    saveToStorage();
  }
}

function saveToStorage() {
  const ls = safeGetStorage();
  if (!ls) return;
  try {
    ls.setItem(HISTORY_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // QuotaExceededError fallback: trim every game to 50 newest entries
    for (const gid of Object.keys(store.byGame)) {
      if (Array.isArray(store.byGame[gid]) && store.byGame[gid].length > 50) {
        store.byGame[gid] = store.byGame[gid].slice(0, 50);
      }
    }
    try {
      ls.setItem(HISTORY_STORAGE_KEY, JSON.stringify(store));
    } catch {
      // Ignore if storage is unavailable or completely full
    }
  }
}

function notifyListeners() {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // Isolate listener errors
    }
  }
}

reloadFromStorage();

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (e) => {
    if (e.key === HISTORY_STORAGE_KEY) {
      reloadFromStorage();
      notifyListeners();
    }
  });
}

export function computeStats(records) {
  const list = Array.isArray(records) ? records : [];
  const totalRounds = list.length;
  let wins = 0;
  let losses = 0;
  let draws = 0;
  let totalBet = 0;
  let totalPayout = 0;
  let totalNet = 0;

  for (const r of list) {
    totalBet += Number(r.bet) || 0;
    totalPayout += Number(r.payout) || 0;
    const n = Number(r.net) || 0;
    totalNet += n;
    if (r.isWin || n > 0) wins += 1;
    else if (n < 0) losses += 1;
    else draws += 1;
  }

  const winRate = totalRounds > 0 ? Math.round((wins / totalRounds) * 1000) / 10 : 0;
  return { totalRounds, wins, losses, draws, winRate, totalBet, totalPayout, totalNet };
}

export function recordGameRound({
  gameId,
  gameName,
  category,
  mode = '單人',
  bet = 0,
  payout = 0,
  net,
  resultBadge = '',
  detailText = '',
  visualData = null,
  isBigWin = false,
  isWin = null,
  timestamp = Date.now()
} = {}) {
  const gid = String(gameId || '').trim();
  if (!gid) return null;

  const meta = GAME_HISTORY_META[gid] || { name: gameName || gid, category: category || 'machines', icon: '🎮' };
  const nextSeq = (Number(store.seqByGame[gid]) || 0) + 1;
  store.seqByGame[gid] = nextSeq;

  const rec = normalizeRecord({
    id: `${gid}_${timestamp}_${nextSeq}_${Math.random().toString(36).slice(2, 6)}`,
    gameId: gid,
    gameName: gameName || meta.name,
    category: category || meta.category,
    icon: meta.icon,
    mode,
    roundSeq: nextSeq,
    bet,
    payout,
    net,
    resultBadge,
    detailText,
    visualData,
    isBigWin,
    isWin,
    timestamp
  }, gid);

  if (!rec) return null;
  if (!Array.isArray(store.byGame[gid])) store.byGame[gid] = [];
  store.byGame[gid].unshift(rec);
  if (store.byGame[gid].length > MAX_RECORDS_PER_GAME) {
    store.byGame[gid] = store.byGame[gid].slice(0, MAX_RECORDS_PER_GAME);
  }
  saveToStorage();
  notifyListeners();
  return rec;
}

export function getGameHistory(gameId) {
  const gid = String(gameId || '');
  const meta = GAME_HISTORY_META[gid] || { name: gid, category: 'machines', icon: '🎮' };
  const records = Array.isArray(store.byGame[gid]) ? [...store.byGame[gid]] : [];
  return {
    gameId: gid,
    meta,
    records,
    stats: computeStats(records)
  };
}

export function getAllHistory({ category = 'all' } = {}) {
  const cat = String(category || 'all');
  const merged = [];
  for (const list of Object.values(store.byGame)) {
    if (!Array.isArray(list)) continue;
    for (const r of list) {
      if (cat === 'all' || r.category === cat) {
        merged.push(r);
      }
    }
  }
  merged.sort((a, b) => (b.timestamp - a.timestamp) || (b.roundSeq - a.roundSeq));
  return {
    records: merged,
    stats: computeStats(merged)
  };
}

export function clearHistory(gameId = null) {
  if (gameId) {
    const gid = String(gameId);
    delete store.byGame[gid];
    delete store.seqByGame[gid];
  } else {
    store = createEmptyStore();
  }
  saveToStorage();
  notifyListeners();
}

export function subscribeHistory(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const gameHistory = {
  HISTORY_CATEGORIES,
  GAME_HISTORY_META,
  recordGameRound,
  getGameHistory,
  getAllHistory,
  clearHistory,
  computeStats,
  subscribeHistory,
  reloadFromStorage
};
