import { wallet } from './wallet.js';
import { audio } from './audio.js';
import { monopolySync } from './monopolySync.js';
import { recordGameRound } from './gameHistory.js';

const STOCK_SAVE_KEY = 'casino_stock_market_v1';
const MAX_HISTORY = 16;
const MIN_PRICE = 10;

export const STOCK_ECONOMY_CONFIG = {
  redCardPrice: 1200,
  blackCardPrice: 1400,
  exchangePromoDiscount: 0.8,
  maxRedBlackCards: 2,
  cardCooldownDays: 2,
  sameDay5xCardCapPct: 0.06,
  maxContractMargin: 3000,
  maintLiquidationRatio: 0.10,
  interestRate2x: 0.004,
  interestRate5x: 0.009,
  dividendMult: 1.0
};

export const STOCK_DEFS = [
  {
    code: '1010',
    name: '台餃金控',
    sector: '高息金融',
    basePrice: 120,
    vol: 0.035,
    drift: 0.004,
    divInterval: 3,
    dividendRate: 0.06,
    color: '#f59e0b'
  },
  {
    code: '2330',
    name: '護國晶圓',
    sector: '科技成長',
    basePrice: 250,
    vol: 0.068,
    drift: 0.006,
    divInterval: 6,
    dividendRate: 0.025,
    color: '#38bdf8'
  },
  {
    code: '5566',
    name: '夜市地產',
    sector: '收租穩息',
    basePrice: 85,
    vol: 0.048,
    drift: 0.005,
    divInterval: 4,
    dividendRate: 0.05,
    color: '#fb923c'
  },
  {
    code: '6888',
    name: '皇城娛樂',
    sector: '爆獎特別',
    basePrice: 180,
    vol: 0.082,
    drift: 0.004,
    divInterval: 6,
    dividendRate: 0.015,
    color: '#c084fc'
  },
  {
    code: '8888',
    name: '環島高鐵',
    sector: '公用穩息',
    basePrice: 140,
    vol: 0.055,
    drift: 0.004,
    divInterval: 5,
    dividendRate: 0.04,
    color: '#2dd4bf'
  },
  {
    code: '9999',
    name: '地下妖股',
    sector: '無配息・高波動',
    basePrice: 45,
    vol: 0.135,
    drift: 0.002,
    divInterval: 0,
    dividendRate: 0,
    color: '#f43f5e'
  }
];

const DEF_MAP = new Map(STOCK_DEFS.map((d) => [d.code, d]));

function clampPriceLimits(prev) {
  const safePrev = Math.max(MIN_PRICE, Math.round(Number(prev) || MIN_PRICE));
  const maxP = Math.max(safePrev + 1, Math.round(safePrev * 1.1));
  const minP = Math.max(MIN_PRICE, Math.min(safePrev - 1, Math.round(safePrev * 0.9)));
  return { prev: safePrev, maxP, minP };
}

function makeSeedStock(def) {
  const history = [];
  let p = def.basePrice;
  for (let i = 0; i < 12; i += 1) {
    const o = p;
    const rawChg = (Math.random() * 2 - 1) * def.vol * 0.85 + def.drift;
    const { maxP, minP } = clampPriceLimits(o);
    let c = Math.round(o * (1 + rawChg));
    let limit = null;
    if (c >= maxP) { c = maxP; limit = 'up'; }
    else if (c <= minP) { c = minP; limit = 'down'; }
    c = Math.max(MIN_PRICE, c);
    const bodyHi = Math.max(o, c);
    const bodyLo = Math.min(o, c);
    const wick = Math.max(1, Math.round(o * def.vol * 0.25 * Math.random()));
    const h = Math.min(maxP, bodyHi + wick);
    const l = Math.max(MIN_PRICE, Math.max(minP, bodyLo - wick));
    history.push({ o, h, l, c, limit });
    p = c;
  }
  const last = history[history.length - 1];
  const prevBar = history[history.length - 2] || last;
  return {
    code: def.code,
    price: last.c,
    prevPrice: prevBar.c,
    change: last.c - prevBar.c,
    changePct: prevBar.c > 0 ? Math.round(((last.c - prevBar.c) / prevBar.c) * 10000) / 100 : 0,
    limitState: last.limit,
    history
  };
}

function defaultEconomy() {
  return {
    redCardPrice: STOCK_ECONOMY_CONFIG.redCardPrice,
    blackCardPrice: STOCK_ECONOMY_CONFIG.blackCardPrice,
    dividendMult: STOCK_ECONOMY_CONFIG.dividendMult
  };
}

function defaultMarketState() {
  const stocks = {};
  for (const def of STOCK_DEFS) {
    stocks[def.code] = makeSeedStock(def);
  }
  return {
    day: 1,
    stocks,
    playerHoldings: {},  // code -> { shares, avgCost }
    aiHoldings: {},      // code -> { shares, avgCost }
    playerContracts: {}, // code -> { code, side, leverage, margin, entryPrice, accruedInterest, openedDay, freeInterestLeft }
    aiContracts: {},
    cardCooldowns: {},   // code -> remainingDays
    economy: defaultEconomy(),
    feeFreeDay: 0,
    freeInterestQuota: 0,
    risk5xAck: false,
    lastLiquidations: [],
    news: '📢 開盤快訊：台餃金控每 3 盤高息 6%，支援 2x / 5x 多空融資合約！',
    catalysts: {},
    biases: {},
    insiderTip: null
  };
}

function normalizeHoldingMap(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [code, h] of Object.entries(raw)) {
    if (!DEF_MAP.has(code) || !h) continue;
    const shares = Math.max(0, Math.floor(Number(h.shares) || 0));
    const avgCost = Math.max(1, Number(h.avgCost) || DEF_MAP.get(code).basePrice);
    if (shares > 0) {
      out[code] = { shares, avgCost: Math.round(avgCost * 100) / 100 };
    }
  }
  return out;
}

function normalizeContractMap(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [code, c] of Object.entries(raw)) {
    if (!DEF_MAP.has(code) || !c) continue;
    const side = c.side === 'short' ? 'short' : 'long';
    const leverage = Number(c.leverage) === 5 ? 5 : 2;
    const margin = Math.min(STOCK_ECONOMY_CONFIG.maxContractMargin, Math.max(0, Math.round(Number(c.margin) || 0)));
    const entryPrice = Math.max(MIN_PRICE, Number(c.entryPrice) || DEF_MAP.get(code).basePrice);
    const accruedInterest = Math.max(0, Math.round((Number(c.accruedInterest) || 0) * 100) / 100);
    const openedDay = Math.max(1, Math.floor(Number(c.openedDay) || 1));
    const freeInterestLeft = Math.max(0, Math.floor(Number(c.freeInterestLeft) || 0));
    if (margin > 0) {
      out[code] = { code, side, leverage, margin, entryPrice: Math.round(entryPrice * 100) / 100, accruedInterest, openedDay, freeInterestLeft };
    }
  }
  return out;
}

function normalizeEconomy(raw) {
  const d = defaultEconomy();
  if (!raw || typeof raw !== 'object') return d;
  const clampPrice = (v, fb) => {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return fb;
    return Math.max(400, Math.min(3000, n));
  };
  const validMults = [0.5, 1, 1.5, 2];
  const dm = Number(raw.dividendMult);
  return {
    redCardPrice: clampPrice(raw.redCardPrice, d.redCardPrice),
    blackCardPrice: clampPrice(raw.blackCardPrice, d.blackCardPrice),
    dividendMult: validMults.includes(dm) ? dm : d.dividendMult
  };
}

function normalize(raw) {
  const base = defaultMarketState();
  if (!raw || typeof raw !== 'object') return base;
  const stocks = {};
  for (const def of STOCK_DEFS) {
    const s = raw.stocks?.[def.code];
    if (!s || !Array.isArray(s.history) || s.history.length === 0) {
      stocks[def.code] = makeSeedStock(def);
      continue;
    }
    const price = Math.max(MIN_PRICE, Math.round(Number(s.price) || def.basePrice));
    const prevPrice = Math.max(MIN_PRICE, Math.round(Number(s.prevPrice) || price));
    const change = price - prevPrice;
    const changePct = prevPrice > 0 ? Math.round((change / prevPrice) * 10000) / 100 : 0;
    const history = s.history.slice(-MAX_HISTORY).map((b) => {
      const c = Math.max(MIN_PRICE, Math.round(Number(b?.c) || price));
      const o = Math.max(MIN_PRICE, Math.round(Number(b?.o) || c));
      const h = Math.max(o, c, Math.round(Number(b?.h) || c));
      const l = Math.max(MIN_PRICE, Math.min(o, c, Math.round(Number(b?.l) || c)));
      const limit = b?.limit === 'up' || b?.limit === 'down' ? b.limit : null;
      return { o, h, l, c, limit };
    });
    stocks[def.code] = {
      code: def.code,
      price,
      prevPrice,
      change,
      changePct,
      limitState: s.limitState === 'up' || s.limitState === 'down' ? s.limitState : null,
      history
    };
  }
  const cooldowns = {};
  if (raw.cardCooldowns && typeof raw.cardCooldowns === 'object') {
    for (const [k, v] of Object.entries(raw.cardCooldowns)) {
      const days = Math.max(0, Math.floor(Number(v) || 0));
      if (DEF_MAP.has(k) && days > 0) cooldowns[k] = days;
    }
  }
  return {
    day: Math.max(1, Math.floor(Number(raw.day) || 1)),
    stocks,
    playerHoldings: normalizeHoldingMap(raw.playerHoldings),
    aiHoldings: normalizeHoldingMap(raw.aiHoldings),
    playerContracts: normalizeContractMap(raw.playerContracts),
    aiContracts: normalizeContractMap(raw.aiContracts),
    cardCooldowns: cooldowns,
    economy: normalizeEconomy(raw.economy),
    feeFreeDay: Math.max(0, Math.floor(Number(raw.feeFreeDay) || 0)),
    freeInterestQuota: Math.max(0, Math.floor(Number(raw.freeInterestQuota) || 0)),
    risk5xAck: Boolean(raw.risk5xAck),
    lastLiquidations: Array.isArray(raw.lastLiquidations) ? raw.lastLiquidations.slice(-3) : [],
    news: typeof raw.news === 'string' && raw.news.trim() ? raw.news : base.news,
    catalysts: raw.catalysts && typeof raw.catalysts === 'object' ? { ...raw.catalysts } : {},
    biases: raw.biases && typeof raw.biases === 'object' ? { ...raw.biases } : {},
    insiderTip: raw.insiderTip && typeof raw.insiderTip === 'object' && DEF_MAP.has(raw.insiderTip.code)
      ? { ...raw.insiderTip }
      : null
  };
}

function loadMarket() {
  try {
    const raw = localStorage.getItem(STOCK_SAVE_KEY);
    if (!raw) {
      const fresh = defaultMarketState();
      try { localStorage.setItem(STOCK_SAVE_KEY, JSON.stringify(fresh)); } catch {}
      return fresh;
    }
    return normalize(JSON.parse(raw));
  } catch {
    return defaultMarketState();
  }
}

let state = loadMarket();
const listeners = new Set();

function persist() {
  try {
    localStorage.setItem(STOCK_SAVE_KEY, JSON.stringify(state));
  } catch {
    // 忽略儲存錯誤
  }
}

function emit() {
  for (const fn of listeners) {
    try { fn(state); } catch {}
  }
}

function commit() {
  state = normalize(state);
  persist();
  emit();
}

// 監聽跨視窗同步
window.addEventListener('storage', (e) => {
  if (e.key === STOCK_SAVE_KEY) {
    state = loadMarket();
    emit();
  }
});

// 監聽娛樂城其他機台大獎（totalWins 單筆增加 >= 500 觸發 6888 利多與現股特別紅利機率）
let lastTotalWins = wallet.getState().totalWins;
wallet.subscribe((ws) => {
  const delta = ws.totalWins - lastTotalWins;
  lastTotalWins = ws.totalWins;
  if (delta >= 500) {
    let extraNote = '';
    const h6888 = state.playerHoldings['6888'];
    if (h6888 && h6888.shares > 0 && Math.random() < 0.35) {
      const specialDiv = Math.max(10, Math.round(h6888.shares * state.stocks['6888'].price * 0.01 * state.economy.dividendMult));
      wallet.credit(specialDiv, false);
      extraNote = `（特別紅利 +$${specialDiv}！）`;
      audio.stockDividend();
    }
    addCatalyst('6888', 0.06, `💰 利多：娛樂城爆出 +$${delta.toLocaleString()} 大獎，【皇城娛樂】買氣爆棚！${extraNote}`);
  }
});

function getState() {
  return state;
}

function reload() {
  state = loadMarket();
  emit();
  return state;
}

function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function addCatalyst(code, biasDelta, newsText) {
  if (!DEF_MAP.has(code)) return;
  const cur = state.catalysts[code] || { bias: 0, news: '' };
  state.catalysts[code] = {
    bias: Math.max(-0.14, Math.min(0.14, cur.bias + biasDelta)),
    news: newsText || cur.news
  };
  persist();
  emit();
}

function isFeeWaived() {
  return state.feeFreeDay === state.day;
}

function calcBuyBreakdown(code, qty, isLive = false) {
  const s = state.stocks[code];
  const n = Math.max(0, Math.floor(Number(qty) || 0));
  if (!s || n <= 0) return { qty: 0, gross: 0, fee: 0, total: 0 };
  const gross = Math.round(s.price * n);
  const fee = isLive && !isFeeWaived() ? Math.ceil(gross * 0.01) : 0;
  return { qty: n, gross, fee, total: gross + fee };
}

function calcMaxBuyQty(code, budget, isLive = false) {
  const s = state.stocks[code];
  const b = Math.max(0, Math.floor(Number(budget) || 0));
  if (!s || s.price <= 0 || b < s.price) return 0;
  const useFee = isLive && !isFeeWaived();
  const unitEst = useFee ? s.price * 1.01 : s.price;
  let qty = Math.floor(b / unitEst);
  while (qty > 0 && calcBuyBreakdown(code, qty, isLive).total > b) qty -= 1;
  while (calcBuyBreakdown(code, qty + 1, isLive).total <= b) qty += 1;
  return Math.max(0, qty);
}

function buyStock(code, qty, { isLive = false } = {}) {
  const s = state.stocks[code];
  if (!s) return { ok: false, reason: '查無此股票' };
  const brk = calcBuyBreakdown(code, qty, isLive);
  if (brk.qty <= 0) return { ok: false, reason: '購買股數需大於 0' };
  if (!wallet.debit(brk.total, false)) {
    return { ok: false, reason: '共用錢包籌碼不足！' };
  }
  const cur = state.playerHoldings[code] || { shares: 0, avgCost: 0 };
  const totalShares = cur.shares + brk.qty;
  const totalCost = cur.shares * cur.avgCost + brk.gross;
  state.playerHoldings[code] = {
    shares: totalShares,
    avgCost: Math.round((totalCost / totalShares) * 100) / 100
  };

  const pGodId = monopolySync.getState().playerGod?.id;
  let warn = '';
  if ((pGodId === 'poverty' || pGodId === 'badluck') && Math.random() < 0.25) {
    state.biases[code] = (state.biases[code] || 0) - 0.045;
    warn = '（壞神警告：主力疑似逢高倒貨）';
  }

  audio.stockTrade();
  commit();
  return { ok: true, ...brk, warn };
}

function sellStock(code, qty, { isLive = false } = {}) {
  const s = state.stocks[code];
  const cur = state.playerHoldings[code];
  if (!s || !cur || cur.shares <= 0) return { ok: false, reason: '目前沒有此檔持股' };
  const n = Math.min(cur.shares, Math.max(0, Math.floor(Number(qty) || 0)));
  if (n <= 0) return { ok: false, reason: '賣出股數需大於 0' };

  const gross = Math.round(s.price * n);
  const fee = isLive && !isFeeWaived() ? Math.ceil(gross * 0.01) : 0;
  const rawProfit = gross - Math.round(cur.avgCost * n);
  let wealthBonus = 0;
  if (rawProfit > 0 && monopolySync.getState().playerGod?.id === 'wealth') {
    wealthBonus = Math.round(rawProfit * 0.2);
  }
  const payout = Math.max(0, gross - fee + wealthBonus);

  const remain = cur.shares - n;
  if (remain <= 0) delete state.playerHoldings[code];
  else state.playerHoldings[code] = { shares: remain, avgCost: cur.avgCost };

  wallet.credit(payout, false);
  const costBasis = Math.round(cur.avgCost * n);
  const netProfit = payout - costBasis;
  recordGameRound({
    gameId: 'stock_market',
    mode: '單人',
    bet: costBasis,
    payout,
    net: netProfit,
    resultBadge: netProfit >= 0 ? `📈 獲利賣出 ${code}` : `📉 停損賣出 ${code}`,
    detailText: `賣出 ${DEF_MAP.get(code)?.name || code} ${n} 股｜均價 $${cur.avgCost} → 賣價 $${s.price}${wealthBonus > 0 ? `｜財神+$${wealthBonus}` : ''}`,
    isWin: netProfit > 0,
    isBigWin: netProfit >= 1000
  });
  audio.stockTrade();
  commit();
  return { ok: true, qty: n, gross, fee, wealthBonus, payout, profit: netProfit };
}

// ========== ⚡ 融資槓桿合約（2x / 5x，多空雙向） ==========
function getContractMetrics(contract, curPrice) {
  if (!contract || !Number.isFinite(contract.margin) || contract.margin <= 0) {
    return { notional: 0, pnl: 0, equity: 0, maintPct: 0, liqPrice: 0, liquidated: false };
  }
  const p = Math.max(MIN_PRICE, Number(curPrice) || contract.entryPrice);
  const entry = Math.max(MIN_PRICE, Number(contract.entryPrice) || p);
  const notional = contract.margin * contract.leverage;
  const dir = contract.side === 'short' ? -1 : 1;
  const pnl = ((p - entry) / entry) * notional * dir;
  const interest = Math.max(0, Number(contract.accruedInterest) || 0);
  const equity = contract.margin + pnl - interest;
  const maintPct = contract.margin > 0 ? Math.max(0, Math.min(250, (equity / contract.margin) * 100)) : 0;
  const threshold = contract.margin * STOCK_ECONOMY_CONFIG.maintLiquidationRatio;
  const maxLoss = Math.max(0, (contract.margin - threshold) - interest);
  const moveFrac = notional > 0 ? maxLoss / notional : 0;
  const rawLiq = contract.side === 'long' ? entry * (1 - moveFrac) : entry * (1 + moveFrac);
  const liqPrice = Math.max(MIN_PRICE, Math.round(rawLiq * 10) / 10);
  const liquidated = equity <= threshold;
  return {
    notional: Math.round(notional),
    pnl: Math.round(pnl),
    equity: Math.round(equity),
    maintPct: Math.round(maintPct * 10) / 10,
    liqPrice,
    liquidated
  };
}

function openContract(code, { side = 'long', leverage = 2, margin = 300, isLive = false } = {}) {
  const s = state.stocks[code];
  if (!s) return { ok: false, reason: '查無此股票' };
  const lev = Number(leverage) === 5 ? 5 : 2;
  const dir = side === 'short' ? 'short' : 'long';
  const m = Math.round(Number(margin) || 0);
  if (m < 100) return { ok: false, reason: '單筆保證金最低 $100' };
  if (m > STOCK_ECONOMY_CONFIG.maxContractMargin) {
    return { ok: false, reason: `單筆合約保證金上限 $${STOCK_ECONOMY_CONFIG.maxContractMargin.toLocaleString()}` };
  }

  const existing = state.playerContracts[code];
  if (existing && (existing.side !== dir || existing.leverage !== lev)) {
    return { ok: false, reason: '請先平倉目前反向／不同槓桿部位！' };
  }
  const nextMargin = (existing ? existing.margin : 0) + m;
  if (nextMargin > STOCK_ECONOMY_CONFIG.maxContractMargin) {
    return { ok: false, reason: `同檔累積保證金上限 $${STOCK_ECONOMY_CONFIG.maxContractMargin.toLocaleString()}` };
  }

  const fee = isLive && !isFeeWaived() ? Math.ceil(m * lev * 0.005) : 0;
  const totalCost = m + fee;
  if (!wallet.debit(totalCost, false)) {
    return { ok: false, reason: '共用錢包籌碼不足！' };
  }

  let freeTicks = 0;
  if (state.freeInterestQuota > 0) {
    freeTicks = 2;
    state.freeInterestQuota -= 1;
  }

  if (existing) {
    const newEntry = (existing.entryPrice * existing.margin + s.price * m) / nextMargin;
    state.playerContracts[code] = {
      ...existing,
      margin: nextMargin,
      entryPrice: Math.round(newEntry * 100) / 100,
      openedDay: state.day,
      freeInterestLeft: Math.max(existing.freeInterestLeft || 0, freeTicks)
    };
  } else {
    state.playerContracts[code] = {
      code,
      side: dir,
      leverage: lev,
      margin: m,
      entryPrice: s.price,
      accruedInterest: 0,
      openedDay: state.day,
      freeInterestLeft: freeTicks
    };
  }

  audio.contractOpen();
  commit();
  return { ok: true, code, side: dir, leverage: lev, margin: m, fee, freeTicks };
}

function closeContract(code, { isLive = false } = {}) {
  const s = state.stocks[code];
  const c = state.playerContracts[code];
  if (!s || !c) return { ok: false, reason: '無此合約部位' };

  const met = getContractMetrics(c, s.price);
  const fee = isLive && !isFeeWaived() ? Math.ceil(c.margin * 0.01) : 0;
  let wealthBonus = 0;
  if (met.pnl > 0 && monopolySync.getState().playerGod?.id === 'wealth') {
    wealthBonus = Math.round(met.pnl * 0.2);
  }
  const payout = Math.max(0, Math.floor(met.equity - fee + wealthBonus));
  delete state.playerContracts[code];
  if (payout > 0) {
    wallet.credit(payout, false);
  }
  const cNet = payout - c.margin;
  recordGameRound({
    gameId: 'stock_market',
    mode: '單人',
    bet: c.margin,
    payout,
    net: cNet,
    resultBadge: cNet >= 0 ? `⚡ 合約獲利 ${c.leverage}x` : `⚡ 合約虧損 ${c.leverage}x`,
    detailText: `${DEF_MAP.get(code)?.name || code} ${c.leverage}x ${c.side === 'long' ? '做多' : '做空'}｜開倉 $${c.entryPrice} → 平倉 $${s.price}`,
    isWin: cNet > 0,
    isBigWin: cNet >= 1000
  });
  audio.contractClose();
  commit();
  return { ok: true, payout, pnl: met.pnl, wealthBonus, fee };
}

function accrueContractInterest() {
  const applyMap = (map) => {
    for (const c of Object.values(map)) {
      if (!c) continue;
      if (c.freeInterestLeft > 0) {
        c.freeInterestLeft -= 1;
        continue;
      }
      const borrowed = c.margin * (c.leverage - 1);
      const rate = c.leverage === 5 ? STOCK_ECONOMY_CONFIG.interestRate5x : STOCK_ECONOMY_CONFIG.interestRate2x;
      const charge = Math.max(1, Math.round(borrowed * rate));
      c.accruedInterest = Math.round(((c.accruedInterest || 0) + charge) * 100) / 100;
    }
  };
  applyMap(state.playerContracts);
  applyMap(state.aiContracts);
}

function checkContractLiquidations(silent = false) {
  const events = [];
  let warned = false;

  for (const [code, c] of Object.entries({ ...state.playerContracts })) {
    const s = state.stocks[code];
    const def = DEF_MAP.get(code);
    if (!s || !def) continue;
    const met = getContractMetrics(c, s.price);
    if (met.liquidated) {
      const refund = Math.max(0, Math.floor(met.equity));
      if (refund > 0) wallet.credit(refund, false);
      delete state.playerContracts[code];
      const msg = `💥 慘遭爆倉！【${def.name}】${c.leverage}x ${c.side === 'long' ? '做多' : '做空'} 合約已強制平倉！（退回 $${refund}）`;
      recordGameRound({
        gameId: 'stock_market',
        mode: '單人',
        bet: c.margin,
        payout: refund,
        net: refund - c.margin,
        resultBadge: `💥 爆倉強平 ${c.leverage}x`,
        detailText: `${def.name} ${c.leverage}x ${c.side === 'long' ? '做多' : '做空'} 跌破維持率遭強制平倉`,
        isWin: false
      });
      events.push({ owner: 'player', code, name: def.name, leverage: c.leverage, side: c.side, refund, msg, at: Date.now() });
      state.news = msg;
    } else if (met.maintPct <= 25) {
      warned = true;
    }
  }

  for (const [code, c] of Object.entries({ ...state.aiContracts })) {
    const s = state.stocks[code];
    const def = DEF_MAP.get(code);
    if (!s || !def) continue;
    const met = getContractMetrics(c, s.price);
    if (met.liquidated) {
      const refund = Math.max(0, Math.floor(met.equity));
      if (refund > 0) {
        monopolySync.update((d) => { d.aiCash += refund; });
      }
      delete state.aiContracts[code];
      events.push({ owner: 'ai', code, name: def.name, leverage: c.leverage, side: c.side, refund, msg: `💥 小開爆倉！【${def.name}】${c.leverage}x 合約遭強平！`, at: Date.now() });
    }
  }

  if (events.length > 0) {
    state.lastLiquidations = events.slice(-3);
    if (!silent) {
      const pLiq = events.some((e) => e.owner === 'player');
      if (pLiq) audio.contractLiquidate();
    }
  } else if (warned && !silent) {
    audio.contractWarn();
  }
  return events;
}

function clearLiquidations() {
  if (state.lastLiquidations.length > 0) {
    state.lastLiquidations = [];
    persist();
    emit();
  }
}

// ========== 紅卡 / 黑卡操盤（含冷卻 + 5x 同盤防套利） ==========
function getCardCooldown(code) {
  return Math.max(0, Math.floor(Number(state.cardCooldowns[code]) || 0));
}

function isSameDay5xWatch(code) {
  const c = state.playerContracts[code];
  return Boolean(c && c.leverage === 5 && c.openedDay === state.day);
}

function forceLimitPrice(code, direction, actor = 'player') {
  const s = state.stocks[code];
  const def = DEF_MAP.get(code);
  if (!s || !def) return { ok: false, reason: '查無此股票' };

  const cd = getCardCooldown(code);
  if (cd > 0) {
    return { ok: false, reason: `🔒 ${def.name} 操盤冷卻中（剩 ${cd} 盤）` };
  }

  const watchCapped = actor === 'player' && isSameDay5xWatch(code);
  const { prev, maxP, minP } = clampPriceLimits(s.price);
  let nextP;
  let barLimit = null;
  let bailout = false;

  if (watchCapped) {
    const capPct = STOCK_ECONOMY_CONFIG.sameDay5xCardCapPct;
    nextP = Math.round(prev * (1 + (direction === 'up' ? capPct : -capPct)));
    nextP = Math.max(MIN_PRICE, nextP);
  } else {
    nextP = direction === 'up' ? maxP : minP;
    barLimit = direction;
    if (direction === 'down' && nextP <= MIN_PRICE) {
      nextP = Math.max(25, Math.round(def.basePrice * (0.45 + Math.random() * 0.15)));
      bailout = true;
      barLimit = null;
    }
  }

  const bar = {
    o: prev,
    h: Math.max(prev, nextP),
    l: Math.max(MIN_PRICE, Math.min(prev, nextP)),
    c: nextP,
    limit: barLimit
  };
  s.prevPrice = prev;
  s.price = nextP;
  s.change = nextP - prev;
  s.changePct = Math.round(((nextP - prev) / prev) * 10000) / 100;
  s.limitState = bar.limit;
  s.history.push(bar);
  if (s.history.length > MAX_HISTORY) s.history = s.history.slice(-MAX_HISTORY);

  state.biases[code] = direction === 'up' ? 0.04 : -0.04;
  state.cardCooldowns[code] = STOCK_ECONOMY_CONFIG.cardCooldownDays;

  const whoTxt = actor === 'player' ? '玩家' : '澳門小開';
  if (watchCapped) {
    state.news = `⚠️ 監管觀察！${whoTxt}同盤開 5x 後使用${direction === 'up' ? '紅卡' : '黑卡'}，【${def.name}】限幅 ${direction === 'up' ? '+6%' : '-6%'} 至 $${nextP}！`;
    if (direction === 'up') audio.stockLimitUp();
    else audio.stockLimitDown();
  } else if (direction === 'up') {
    state.news = `🟥 ${whoTxt}祭出【紅卡】！【${def.name}】強勢鎖上紅燈漲停 $${nextP}！`;
    audio.stockLimitUp();
  } else if (bailout) {
    state.news = `🚨 ${whoTxt}砸出【黑卡】觸發減資重整！【${def.name}】護盤強彈至 $${nextP}！`;
    audio.stockLimitDown();
  } else {
    state.news = `⬛ ${whoTxt}砸出【黑卡】！【${def.name}】慘遭摜殺綠燈跌停 $${nextP}！`;
    audio.stockLimitDown();
  }

  checkContractLiquidations(false);
  commit();
  return { ok: true, price: nextP, bailout, watchCapped };
}

function applyRedCard(code, actor = 'player') {
  return forceLimitPrice(code, 'up', actor);
}

function applyBlackCard(code, actor = 'player') {
  return forceLimitPrice(code, 'down', actor);
}

// ========== 配息、經濟調參與交易所福利 ==========
function getEffectiveDividendInfo(def, ms = monopolySync.getState()) {
  if (!def || !def.divInterval || def.dividendRate <= 0) {
    return { ratePct: 0, daysUntil: 0, interval: 0 };
  }
  let baseRate = def.dividendRate;
  if (def.code === '5566') {
    const totalBuildings = Object.values(ms.properties || {}).filter(Boolean).length;
    const bonus = Math.floor(totalBuildings / 5) * 0.005;
    baseRate = Math.min(0.075, baseRate + bonus);
  }
  const effective = baseRate * state.economy.dividendMult;
  const rem = def.divInterval - (state.day % def.divInterval);
  return {
    rate: effective,
    ratePct: Math.round(effective * 1000) / 10,
    daysUntil: rem === 0 ? def.divInterval : rem,
    interval: def.divInterval
  };
}

function getCardPrice(cardId, discounted = false) {
  let base = cardId === 'redcard'
    ? state.economy.redCardPrice
    : cardId === 'blackcard'
      ? state.economy.blackCardPrice
      : 500;
  if (discounted) {
    base = Math.round(base * STOCK_ECONOMY_CONFIG.exchangePromoDiscount);
  }
  return base;
}

function updateEconomyConfig(patch = {}) {
  state.economy = normalizeEconomy({ ...state.economy, ...patch });
  commit();
  return state.economy;
}

function resetEconomyConfig() {
  state.economy = defaultEconomy();
  commit();
  return state.economy;
}

function setRisk5xAck(val) {
  state.risk5xAck = Boolean(val);
  persist();
  emit();
}

function rollExchangePerk(tile) {
  const roll = Math.floor(Math.random() * 4);
  const subName = tile?.subName || (tile?.id === 3 ? '竹科證交所' : '南區期貨廳');
  if (roll === 0) {
    const def = tile?.id === 3
      ? STOCK_DEFS.find((d) => d.code === '2330')
      : STOCK_DEFS[Math.floor(Math.random() * STOCK_DEFS.length)];
    const dir = Math.random() < 0.58 ? 'up' : 'down';
    const isTrue = Math.random() < 0.85;
    const text = `🔮 ${subName}內線消息：下盤【${def.name}】大概率${dir === 'up' ? '強勢看漲 📈' : '回檔修正 📉'}（約 85% 準確率）！`;
    state.insiderTip = { code: def.code, dir, isTrue, text };
    commit();
    return { type: 'insider', title: '🔮 準確內線消息', text };
  }
  if (roll === 1) {
    const spotVal = calcPortfolioValue('player');
    const bonus = spotVal > 0 ? Math.max(50, Math.round(spotVal * 0.05)) : 150;
    wallet.credit(bonus, false);
    const text = spotVal > 0
      ? `依現股總市值發放 5% 股東紅利 +$${bonus.toLocaleString()}！`
      : `贈送交易所體驗金 +$${bonus}！`;
    return { type: 'dividend', title: '🎁 股東紅利加碼', text, bonus };
  }
  if (roll === 2) {
    state.feeFreeDay = state.day;
    state.freeInterestQuota = (state.freeInterestQuota || 0) + 1;
    commit();
    return {
      type: 'coupon',
      title: '🎫 免息手續費優惠券',
      text: '本盤即時交易免 1% 手續費，且下 1 筆新開合約前 2 盤免資金利息！'
    };
  }
  const cardId = Math.random() < 0.5 ? 'redcard' : 'blackcard';
  const promoPrice = getCardPrice(cardId, true);
  const label = cardId === 'redcard' ? '🟥 紅卡' : '⬛ 黑卡';
  return {
    type: 'promo',
    title: '🔥 紅／黑卡限時 8 折特賣',
    text: `限定優惠價 $${promoPrice.toLocaleString()} 直接搶購 1 張【${label}】！`,
    cardId,
    promoPrice
  };
}

function maybeBuildInsiderTip(ms) {
  if (ms.playerGod?.id !== 'fortune') {
    state.insiderTip = null;
    return;
  }
  const def = STOCK_DEFS[Math.floor(Math.random() * STOCK_DEFS.length)];
  const dir = Math.random() < 0.55 ? 'up' : 'down';
  const isTrue = Math.random() < 0.8;
  state.insiderTip = {
    code: def.code,
    dir,
    isTrue,
    text: dir === 'up'
      ? `🍀 福神小道消息：聽說下盤【${def.name}】要發動大漲行情喔！`
      : `🍀 福神小道消息：風聲不妙，【${def.name}】下盤恐怕要回檔！`
  };
}

function runAiStockTurn(ms) {
  let cash = ms.aiCash;
  if (!Number.isFinite(cash)) return '';

  // 現股逢高停利／停損
  for (const def of STOCK_DEFS) {
    const h = state.aiHoldings[def.code];
    const s = state.stocks[def.code];
    if (!h || h.shares <= 0 || !s) continue;
    const pnlPct = (s.price - h.avgCost) / h.avgCost;
    if (pnlPct >= 0.12 || pnlPct <= -0.14) {
      const actual = Math.min(h.shares, Math.max(1, Math.round(h.shares * (pnlPct >= 0.12 ? 0.7 : 0.6))));
      cash += Math.round(s.price * actual);
      const rem = h.shares - actual;
      if (rem <= 0) delete state.aiHoldings[def.code];
      else state.aiHoldings[def.code] = { shares: rem, avgCost: h.avgCost };
    }
  }

  // 合約停利／停損
  for (const [code, c] of Object.entries({ ...state.aiContracts })) {
    const s = state.stocks[code];
    if (!s) continue;
    const met = getContractMetrics(c, s.price);
    if (met.pnl >= c.margin * 0.45 || met.maintPct <= 35) {
      cash += Math.max(0, Math.floor(met.equity));
      delete state.aiContracts[code];
    }
  }

  // 現金充裕時逢低買現股
  if (cash >= 3500 && Math.random() < 0.6) {
    const candidates = STOCK_DEFS.filter((d) => state.stocks[d.code]?.limitState !== 'up')
      .sort((a, b) => (state.stocks[a.code].price / a.basePrice) - (state.stocks[b.code].price / b.basePrice));
    const pick = candidates[Math.floor(Math.random() * Math.min(3, candidates.length))];
    if (pick) {
      const s = state.stocks[pick.code];
      const budget = Math.min(cash - 2200, Math.round(cash * 0.18));
      const qty = Math.floor(budget / s.price);
      if (qty >= 2) {
        const spend = Math.round(qty * s.price);
        cash -= spend;
        const cur = state.aiHoldings[pick.code] || { shares: 0, avgCost: 0 };
        const tot = cur.shares + qty;
        state.aiHoldings[pick.code] = {
          shares: tot,
          avgCost: Math.round(((cur.shares * cur.avgCost + spend) / tot) * 100) / 100
        };
      }
    }
  }

  if (cash !== ms.aiCash) {
    monopolySync.update((d) => { d.aiCash = Math.max(0, Math.round(cash)); });
  }

  let cardMsg = '';
  const rcIdx = ms.aiCards.indexOf('redcard');
  const bcIdx = ms.aiCards.indexOf('blackcard');
  if (rcIdx >= 0 && Math.random() < 0.35) {
    const aiCodes = Object.keys(state.aiHoldings).filter((c) => getCardCooldown(c) === 0);
    if (aiCodes.length > 0) {
      monopolySync.update((d) => { d.aiCards.splice(rcIdx, 1); });
      const res = applyRedCard(aiCodes[0], 'ai');
      if (res.ok) cardMsg = state.news;
    }
  } else if (bcIdx >= 0 && Math.random() < 0.35) {
    const pCodes = Object.keys(state.playerHoldings).filter((c) => getCardCooldown(c) === 0);
    if (pCodes.length > 0) {
      monopolySync.update((d) => { d.aiCards.splice(bcIdx, 1); });
      const res = applyBlackCard(pCodes[0], 'ai');
      if (res.ok) cardMsg = state.news;
    }
  }
  return cardMsg;
}

function runAiExchangeVisit(ms) {
  let cash = ms.aiCash;
  if (cash >= 4500 && Object.keys(state.aiContracts).length < 1) {
    const pick = STOCK_DEFS[Math.floor(Math.random() * STOCK_DEFS.length)];
    const s = state.stocks[pick.code];
    const margin = Math.min(1000, Math.max(300, Math.round(cash * 0.08)));
    if (cash >= margin + 1500 && s) {
      const side = Math.random() < 0.6 ? 'long' : 'short';
      cash -= margin;
      state.aiContracts[pick.code] = {
        code: pick.code,
        side,
        leverage: 2,
        margin,
        entryPrice: s.price,
        accruedInterest: 0,
        openedDay: state.day,
        freeInterestLeft: 0
      };
      monopolySync.update((d) => { d.aiCash = Math.max(0, Math.round(cash)); });
      commit();
      return `🤵 澳門小開在交易所開出【${pick.name}】2x ${side === 'long' ? '做多' : '做空'}合約！`;
    }
  }
  runAiStockTurn(ms);
  return '🤵 澳門小開順路進交易所調整了股票部位。';
}

function advanceMarketDay({ runAi = true, silent = false } = {}) {
  const ms = monopolySync.getState();
  state.day += 1;

  // 遞減紅黑卡操盤冷卻
  for (const k of Object.keys(state.cardCooldowns)) {
    state.cardCooldowns[k] -= 1;
    if (state.cardCooldowns[k] <= 0) delete state.cardCooldowns[k];
  }

  const highBuildings = Object.values(ms.properties || {}).filter((p) => p && p.level >= 2).length;
  const tip = state.insiderTip;
  const highlights = [];
  let pickedNews = '';
  let sawLimitUp = false;
  let sawLimitDown = false;

  for (const def of STOCK_DEFS) {
    const s = state.stocks[def.code];
    const { prev, maxP, minP } = clampPriceLimits(s.price);
    const cat = state.catalysts[def.code];
    let bias = (state.biases[def.code] || 0) + (cat?.bias || 0) + def.drift;
    if (def.code === '5566' && highBuildings > 0) {
      bias += Math.min(0.04, highBuildings * 0.008);
    }

    let deltaPct = (Math.random() * 2 - 1) * def.vol + bias;
    if (tip && tip.code === def.code) {
      const wantUp = tip.isTrue ? tip.dir === 'up' : tip.dir !== 'up';
      deltaPct = (wantUp ? 1 : -1) * (0.045 + Math.random() * 0.055);
    }

    let nextP = Math.round(prev * (1 + deltaPct));
    let limit = null;
    let bailout = false;

    if (nextP >= maxP) {
      nextP = maxP;
      limit = 'up';
      sawLimitUp = true;
      highlights.push(`▲ ${def.name} 漲停 $${nextP}`);
    } else if (nextP <= MIN_PRICE) {
      nextP = Math.max(25, Math.round(def.basePrice * (0.45 + Math.random() * 0.2)));
      bailout = true;
      pickedNews = `🚨 護盤重整！【${def.name}】減資護盤，股價拉回 $${nextP}！`;
      highlights.push(`🚨 ${def.name} 護盤 $${nextP}`);
    } else if (nextP <= minP) {
      nextP = minP;
      limit = 'down';
      sawLimitDown = true;
      highlights.push(`▼ ${def.name} 跌停 $${nextP}`);
    }

    nextP = Math.max(MIN_PRICE, nextP);
    const bodyHi = Math.max(prev, nextP);
    const bodyLo = Math.min(prev, nextP);
    const wick = Math.max(1, Math.round(prev * def.vol * 0.24 * Math.random()));
    const h = bailout ? nextP : Math.min(maxP, bodyHi + wick);
    const l = bailout ? MIN_PRICE : Math.max(MIN_PRICE, Math.max(minP, bodyLo - wick));

    s.prevPrice = prev;
    s.price = nextP;
    s.change = nextP - prev;
    s.changePct = Math.round(((nextP - prev) / prev) * 10000) / 100;
    s.limitState = limit;
    s.history.push({ o: prev, h, l, c: nextP, limit });
    if (s.history.length > MAX_HISTORY) s.history = s.history.slice(-MAX_HISTORY);

    if (cat?.news && !pickedNews) pickedNews = cat.news;
    if (limit === 'up' && !pickedNews) {
      pickedNews = def.code === '2330'
        ? `🔥 快訊：新竹科園連夜趕工，【護國晶圓】開盤直鎖紅燈漲停！`
        : `🔥 狂飆：【${def.name}】買氣噴出，亮紅燈漲停 $${nextP}！`;
    } else if (limit === 'down' && !pickedNews) {
      pickedNews = def.code === '5566'
        ? `😱 傳聞：窮神跑去逢甲夜市吃霸王餐，【夜市地產】慘綠跌停！`
        : `📉 重挫：【${def.name}】賣壓湧現，鎖綠燈跌停 $${nextP}！`;
    }
  }

  state.catalysts = {};
  state.biases = {};

  // 計收融資合約資金利息並檢查爆倉
  accrueContractInterest();
  const liqEvents = checkContractLiquidations(silent);
  if (liqEvents.length > 0) {
    liqEvents.forEach((e) => highlights.push(e.msg));
  }

  // 6 檔現股各自獨立配息（僅限現股 1x）
  let dividendPaid = 0;
  const divNotes = [];
  let aiDivTotal = 0;
  for (const def of STOCK_DEFS) {
    if (!def.divInterval || def.dividendRate <= 0) continue;
    if (state.day % def.divInterval !== 0) continue;
    const info = getEffectiveDividendInfo(def, ms);
    const s = state.stocks[def.code];
    const perShare = Math.max(1, Math.round(s.price * info.rate));
    const pShares = state.playerHoldings[def.code]?.shares || 0;
    if (pShares > 0) {
      const baseDiv = pShares * perShare;
      const bonus = ms.playerGod?.id === 'wealth' ? Math.round(baseDiv * 0.2) : 0;
      dividendPaid += baseDiv + bonus;
      divNotes.push(`${def.name}+$${baseDiv + bonus}`);
    }
    const aShares = state.aiHoldings[def.code]?.shares || 0;
    if (aShares > 0) aiDivTotal += aShares * perShare;
  }
  if (dividendPaid > 0) {
    wallet.credit(dividendPaid, false);
    recordGameRound({
      gameId: 'stock_market',
      mode: '單人',
      bet: 0,
      payout: dividendPaid,
      net: dividendPaid,
      resultBadge: '💰 現股配息入帳',
      detailText: `配息明細：${divNotes.join('、')}`,
      isWin: true,
      isBigWin: dividendPaid >= 1000
    });
    highlights.push(`💰 配息 +$${dividendPaid}`);
    pickedNews = `📢 配息公告：${divNotes.join('、')}${ms.playerGod?.id === 'wealth' ? '（含大財神+20%）' : ''}，共入帳 $${dividendPaid}！`;
    if (!silent) audio.stockDividend();
  }
  if (aiDivTotal > 0) {
    monopolySync.update((d) => { d.aiCash += aiDivTotal; });
  }

  if (!pickedNews) {
    const calmNews = [
      '📊 盤勢震盪：外資與夜市大戶多空拉鋸，留意 2x/5x 維持率。',
      '📰 財經焦點：新竹證交所與南區期貨廳交易熱絡，股價穩健波動。',
      '💡 提醒：同盤開 5x 後使用紅／黑卡將觸發監管觀察限幅 ±6%。',
      '📈 觀察：澳門小開悄悄調整現股與合約比例，可點「對手持股」窺探。'
    ];
    pickedNews = calmNews[state.day % calmNews.length];
  }
  if (liqEvents.some((e) => e.owner === 'player')) {
    pickedNews = liqEvents.find((e) => e.owner === 'player').msg;
  }
  state.news = pickedNews;

  maybeBuildInsiderTip(monopolySync.getState());

  if (!silent && dividendPaid === 0 && liqEvents.length === 0) {
    if (sawLimitUp) audio.stockLimitUp();
    else if (sawLimitDown) audio.stockLimitDown();
  }

  commit();

  if (runAi) {
    const aiCardNews = runAiStockTurn(monopolySync.getState());
    if (aiCardNews) highlights.push(aiCardNews);
  }

  return { day: state.day, headline: state.news, highlights, dividendPaid, liqEvents };
}

function calcPortfolioValue(owner = 'player') {
  const map = owner === 'player' ? state.playerHoldings : state.aiHoldings;
  let total = 0;
  for (const [code, h] of Object.entries(map || {})) {
    const s = state.stocks[code];
    if (s && h?.shares > 0) total += s.price * h.shares;
  }
  return Math.round(total);
}

function calcContractEquity(owner = 'player') {
  const map = owner === 'player' ? state.playerContracts : state.aiContracts;
  let total = 0;
  for (const [code, c] of Object.entries(map || {})) {
    const s = state.stocks[code];
    if (s && c) {
      const met = getContractMetrics(c, s.price);
      total += Math.max(0, met.equity);
    }
  }
  return Math.round(total);
}

function calcTotalStockValue(owner = 'player') {
  return calcPortfolioValue(owner) + calcContractEquity(owner);
}

function calcUnrealizedPnL(owner = 'player') {
  const hMap = owner === 'player' ? state.playerHoldings : state.aiHoldings;
  let value = 0;
  let cost = 0;
  for (const [code, h] of Object.entries(hMap || {})) {
    const s = state.stocks[code];
    if (s && h?.shares > 0) {
      value += s.price * h.shares;
      cost += h.avgCost * h.shares;
    }
  }
  const cMap = owner === 'player' ? state.playerContracts : state.aiContracts;
  let cEq = 0;
  let cMargin = 0;
  for (const [code, c] of Object.entries(cMap || {})) {
    const s = state.stocks[code];
    if (s && c) {
      const met = getContractMetrics(c, s.price);
      cEq += Math.max(0, met.equity);
      cMargin += c.margin;
    }
  }
  const totalVal = Math.round(value + cEq);
  const pnl = Math.round((value - cost) + (cEq - cMargin));
  const totalCost = cost + cMargin;
  const pct = totalCost > 0 ? Math.round((pnl / totalCost) * 10000) / 100 : 0;
  return { value: totalVal, spotValue: Math.round(value), contractEquity: Math.round(cEq), cost: Math.round(totalCost), pnl, pct };
}

function resetAiForNewBoard() {
  state.aiHoldings = {};
  state.aiContracts = {};
  state.catalysts = {};
  state.biases = {};
  state.insiderTip = null;
  state.news = '📢 新局開盤！新竹證交所與南區期貨廳已開放，祝投資順利！';
  commit();
}

export const stockMarket = {
  STOCK_DEFS,
  STOCK_ECONOMY_CONFIG,
  getState,
  reload,
  subscribe,
  isFeeWaived,
  calcBuyBreakdown,
  calcMaxBuyQty,
  buyStock,
  sellStock,
  getContractMetrics,
  openContract,
  closeContract,
  clearLiquidations,
  getCardCooldown,
  isSameDay5xWatch,
  applyRedCard,
  applyBlackCard,
  getEffectiveDividendInfo,
  getCardPrice,
  updateEconomyConfig,
  resetEconomyConfig,
  setRisk5xAck,
  rollExchangePerk,
  runAiExchangeVisit,
  addCatalyst,
  advanceMarketDay,
  calcPortfolioValue,
  calcContractEquity,
  calcTotalStockValue,
  calcUnrealizedPnL,
  resetAiForNewBoard
};
