const STORAGE_KEY = 'grand_casino_wallet_v1';

const DEFAULT_STATE = {
  balance: 10000,
  maxBalance: 10000,
  totalWins: 0,
  totalSpins: 0,
  reliefCount: 0,
  muted: false,
  fxSpeed: 'normal',
  updatedAt: 0
};

export const VIP_TIERS = [
  { level: 1, name: 'VIP 1 新手遊客', short: 'VIP 1', icon: '🎟️', min: 0, color: '#9ca3af' },
  { level: 2, name: 'VIP 2 夜市貴賓', short: 'VIP 2', icon: '🥟', min: 20000, color: '#60a5fa' },
  { level: 3, name: 'VIP 3 黃金會員', short: 'VIP 3', icon: '🥇', min: 50000, color: '#fbbf24' },
  { level: 4, name: 'VIP 4 澳門豪客', short: 'VIP 4', icon: '💎', min: 120000, color: '#a78bfa' },
  { level: 5, name: 'VIP 5 皇家賭聖', short: 'VIP 5', icon: '👑', min: 300000, color: '#f472b6' },
  { level: 6, name: 'VIP 6 至尊賭神', short: 'VIP 6', icon: '🌟', min: 1000000, color: '#f5c542' }
];

const listeners = new Set();
const debitListeners = new Set();

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STATE };
    const parsed = JSON.parse(raw);
    const merged = { ...DEFAULT_STATE, ...parsed };
    merged.balance = Number.isFinite(merged.balance) ? Math.max(0, Math.floor(merged.balance)) : DEFAULT_STATE.balance;
    merged.maxBalance = Number.isFinite(merged.maxBalance)
      ? Math.max(merged.balance, Math.floor(merged.maxBalance))
      : merged.balance;
    merged.totalWins = Number.isFinite(merged.totalWins) ? Math.max(0, Math.floor(merged.totalWins)) : 0;
    merged.totalSpins = Number.isFinite(merged.totalSpins) ? Math.max(0, Math.floor(merged.totalSpins)) : 0;
    merged.reliefCount = Number.isFinite(merged.reliefCount) ? Math.max(0, Math.floor(merged.reliefCount)) : 0;
    merged.muted = Boolean(merged.muted);
    merged.fxSpeed = parsed.fxSpeed === 'turbo' ? 'turbo' : 'normal';
    merged.updatedAt = Number.isFinite(parsed.updatedAt) ? Math.max(0, Math.floor(parsed.updatedAt)) : 0;
    return merged;
  } catch {
    return { ...DEFAULT_STATE };
  }
}

let state = loadState();

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 忽略儲存空間配額或隱私模式錯誤
  }
}

function emit(meta = {}) {
  const snapshot = getState();
  for (const fn of listeners) {
    try {
      fn(snapshot, meta);
    } catch {
      // 忽略個別監聽器例外
    }
  }
}

function emitDebit(amount) {
  if (amount <= 0) return;
  for (const fn of debitListeners) {
    try {
      fn(amount);
    } catch {
      // 忽略個別監聽器例外
    }
  }
}

export function getState() {
  return { ...state };
}

export function getBalance() {
  return state.balance;
}

export function getVipInfo(maxBal = state.maxBalance) {
  let current = VIP_TIERS[0];
  let next = null;
  for (let i = 0; i < VIP_TIERS.length; i += 1) {
    if (maxBal >= VIP_TIERS[i].min) {
      current = VIP_TIERS[i];
      next = VIP_TIERS[i + 1] || null;
    }
  }
  const progress = next
    ? Math.min(100, Math.max(0, Math.round(((maxBal - current.min) / (next.min - current.min)) * 100)))
    : 100;
  return { current, next, progress };
}

export function canAfford(amount) {
  const amt = Math.floor(Number(amount) || 0);
  return amt >= 0 && state.balance >= amt;
}

export function debit(amount, recordPlay = true) {
  const amt = Math.floor(Number(amount) || 0);
  if (amt < 0 || state.balance < amt) return false;
  state.balance -= amt;
  state.updatedAt = Date.now();
  if (recordPlay && amt > 0) state.totalSpins += 1;
  persist();
  emit();
  if (amt > 0) emitDebit(amt);
  return true;
}

export function credit(amount, countAsWin = true) {
  const amt = Math.floor(Number(amount) || 0);
  if (amt <= 0) return state.balance;
  state.balance += amt;
  state.updatedAt = Date.now();
  if (countAsWin) state.totalWins += amt;
  if (state.balance > state.maxBalance) state.maxBalance = state.balance;
  persist();
  emit();
  return state.balance;
}

export function forceDebit(amount) {
  const amt = Math.floor(Number(amount) || 0);
  if (amt <= 0) return 0;
  const paid = Math.min(state.balance, amt);
  state.balance -= paid;
  state.updatedAt = Date.now();
  persist();
  emit();
  if (paid > 0) emitDebit(paid);
  return paid;
}

export function canClaimRelief() {
  return state.balance < 500;
}

export function claimRelief() {
  if (!canClaimRelief()) return false;
  state.balance += 3000;
  state.reliefCount += 1;
  state.updatedAt = Date.now();
  if (state.balance > state.maxBalance) state.maxBalance = state.balance;
  persist();
  emit();
  return true;
}

export function applyCloudSnapshot({ balance, maxBalance, updatedAt } = {}) {
  if (!Number.isFinite(balance)) return;
  const nextBal = Math.max(0, Math.floor(balance));
  const nextMax = Number.isFinite(maxBalance) ? Math.max(nextBal, Math.floor(maxBalance)) : Math.max(state.maxBalance, nextBal);
  const nextUpd = Number.isFinite(updatedAt) ? Math.floor(updatedAt) : Date.now();
  state.balance = nextBal;
  state.maxBalance = nextMax;
  state.updatedAt = nextUpd;
  persist();
  emit({ fromCloud: true });
}

export function onDebit(fn) {
  debitListeners.add(fn);
  return () => debitListeners.delete(fn);
}

export function setMuted(muted) {
  state.muted = Boolean(muted);
  persist();
  emit();
  return state.muted;
}

export function toggleMuted() {
  return setMuted(!state.muted);
}

export function getFxSpeed() {
  return state.fxSpeed === 'turbo' ? 'turbo' : 'normal';
}

export function setFxSpeed(mode) {
  state.fxSpeed = mode === 'turbo' ? 'turbo' : 'normal';
  persist();
  emit();
  return state.fxSpeed;
}

export function toggleFxSpeed() {
  return setFxSpeed(state.fxSpeed === 'turbo' ? 'normal' : 'turbo');
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// 跨視窗即時同步（獨立大富翁視窗 ↔ 主娛樂城／推幣機視窗）
window.addEventListener('storage', (e) => {
  if (e.key === STORAGE_KEY) {
    state = loadState();
    emit();
  }
});

export const wallet = {
  getState,
  getBalance,
  getVipInfo,
  canAfford,
  debit,
  credit,
  forceDebit,
  canClaimRelief,
  claimRelief,
  setMuted,
  toggleMuted,
  getFxSpeed,
  setFxSpeed,
  toggleFxSpeed,
  applyCloudSnapshot,
  onDebit,
  subscribe
};
