export const SAVE_KEY = 'casino_pachinko_ic_v1';

export const RATES = [
  { id: '1yen', rate: 1, label: '1 圓區', desc: '1 球 = 1 籌碼 · 輕鬆體驗', lendCost: 125 },
  { id: '4yen', rate: 4, label: '4 圓區', desc: '1 球 = 4 籌碼 · 高風險高報酬', lendCost: 500 }
];

export const SPECS = {
  sweet: {
    id: 'sweet',
    icon: '🥟',
    name: '甘デジ（甜機版）',
    denom: 35,
    denomLabel: '1/35',
    rushEntry: 0.6,
    rushContinue: 0.75,
    rushDenom: 7,
    rushSpins: 10,
    bonusBalls: [360, 560],
    desc: '高機率好中獎，輕鬆體驗 RUSH 連莊快感'
  },
  burst: {
    id: 'burst',
    icon: '🔥',
    name: '爆裂機（王道 319）',
    denom: 99,
    altDenom: 319,
    denomLabel: '1/99（可切 1/319）',
    rushEntry: 0.55,
    rushContinue: 0.85,
    rushDenom: 8,
    rushSpins: 12,
    bonusBalls: [1000, 1500],
    desc: '超高繼續率 85%，單次大獎狂噴 1,000~1,500 球！'
  }
};

export const SNACKS = [
  { id: 'keda', icon: '🍫', name: '小枝巧克力' },
  { id: 'senbei', icon: '🍘', name: '醬油仙貝' },
  { id: 'ramune', icon: '🍬', name: '彈珠汽水糖' },
  { id: 'matcha', icon: '🍵', name: '抹茶大福' },
  { id: 'dango', icon: '🍡', name: '三色糰子' },
  { id: 'pocky', icon: '🥨', name: '固力果百力滋' }
];

export const HOLD_TIERS = [
  { id: 'white', color: '#f8fafc', label: '白', chance: 0.02 },
  { id: 'blue', color: '#38bdf8', label: '藍', chance: 0.06 },
  { id: 'green', color: '#34d399', label: '綠', chance: 0.16 },
  { id: 'red', color: '#ff3b5c', label: '紅', chance: 0.42 },
  { id: 'gold', color: '#f5c542', label: '金', chance: 0.72 },
  { id: 'rainbow', color: 'rainbow', label: '彩虹確定', chance: 1.0 }
];

export function loadIcState() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) {
      return {
        balls: 0,
        rate: 1,
        specId: 'sweet',
        burstDenom: 99,
        snacks: []
      };
    }
    const p = JSON.parse(raw);
    return {
      balls: Number.isFinite(p.balls) ? Math.max(0, Math.floor(p.balls)) : 0,
      rate: p.rate === 4 ? 4 : 1,
      specId: p.specId === 'burst' ? 'burst' : 'sweet',
      burstDenom: p.burstDenom === 319 ? 319 : 99,
      snacks: Array.isArray(p.snacks) ? p.snacks.slice(0, 12) : []
    };
  } catch {
    return { balls: 0, rate: 1, specId: 'sweet', burstDenom: 99, snacks: [] };
  }
}

export function saveIcState(ic) {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(ic));
  } catch {
    // 忽略儲存錯誤
  }
}

/**
 * 景品櫃台換算：
 * 全額鋼珠價值 = balls * rate 籌碼，以大/中/小金塊景品展示（100% 無損換回籌碼）
 */
export function computePrizes(balls, rate) {
  const totalChips = Math.max(0, Math.floor(balls) * rate);
  let rem = balls;
  const big = Math.floor(rem / 500);
  rem -= big * 500;
  const mid = Math.floor(rem / 125);
  rem -= mid * 125;
  const small = Math.floor(rem / 25);
  rem -= small * 25;
  const snack = rem > 0 || balls > 0 ? SNACKS[Math.floor(Math.random() * SNACKS.length)] : null;
  return { balls, rate, totalChips, big, mid, small, loose: rem, snack };
}
