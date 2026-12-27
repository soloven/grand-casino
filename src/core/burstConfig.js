const STORAGE_KEY = 'casino_burst_config_v1';

export const BURST_PRESETS = {
  balanced: {
    id: 'balanced',
    label: '標準平衡',
    desc: '爆率 1.0x · 爆倍率 ×2～×5',
    globalJackpotRate: 1.0,
    pachinkoBallMultiplier: 1,
    coinPusherBurstMultiplier: 1,
    minMult: 2,
    maxMult: 5,
    pool: [2, 2, 3, 4, 5]
  },
  hot: {
    id: 'hot',
    label: '🔥 爽感爆率',
    desc: '爆率 1.5x · 爆倍率 ×2～×8',
    globalJackpotRate: 1.5,
    pachinkoBallMultiplier: 2,
    coinPusherBurstMultiplier: 2,
    minMult: 2,
    maxMult: 8,
    pool: [2, 3, 3, 4, 5, 6, 8]
  },
  mega: {
    id: 'mega',
    label: '💥 超級狂噴',
    desc: '爆率 2.5x · 爆倍率 ×3～×10',
    globalJackpotRate: 2.5,
    pachinkoBallMultiplier: 4,
    coinPusherBurstMultiplier: 4,
    minMult: 3,
    maxMult: 10,
    pool: [3, 4, 5, 6, 8, 10]
  }
};

export const DEFAULT_BURST_STATE = {
  burstPreset: 'hot',
  pachinkoBallMultiplier: 2,
  coinPusherBurstMultiplier: 2,
  globalJackpotRate: 1.5
};

function clampInt(val, min, max, fallback) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function clampFloat(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.max(min, Math.min(max, n)) * 10) / 10;
}

function normalize(raw = {}) {
  const preset = BURST_PRESETS[raw.burstPreset] ? raw.burstPreset : DEFAULT_BURST_STATE.burstPreset;
  return {
    burstPreset: preset,
    pachinkoBallMultiplier: clampInt(raw.pachinkoBallMultiplier, 1, 10, DEFAULT_BURST_STATE.pachinkoBallMultiplier),
    coinPusherBurstMultiplier: clampInt(raw.coinPusherBurstMultiplier, 1, 10, DEFAULT_BURST_STATE.coinPusherBurstMultiplier),
    globalJackpotRate: clampFloat(raw.globalJackpotRate, 0.5, 3.0, DEFAULT_BURST_STATE.globalJackpotRate)
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_BURST_STATE };
    return normalize(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_BURST_STATE };
  }
}

let state = loadState();
const listeners = new Set();

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 忽略儲存限制
  }
}

function emit() {
  const snap = { ...state };
  listeners.forEach((fn) => {
    try { fn(snap); } catch {}
  });
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) {
      state = loadState();
      emit();
    }
  });
}

export const burstConfig = {
  getState() {
    return { ...state };
  },
  getPreset() {
    return BURST_PRESETS[state.burstPreset] || BURST_PRESETS.hot;
  },
  setPreset(id) {
    const p = BURST_PRESETS[id];
    if (!p) return;
    state = {
      burstPreset: p.id,
      pachinkoBallMultiplier: p.pachinkoBallMultiplier,
      coinPusherBurstMultiplier: p.coinPusherBurstMultiplier,
      globalJackpotRate: p.globalJackpotRate
    };
    persist();
    emit();
  },
  update(patch = {}) {
    state = normalize({ ...state, ...patch });
    persist();
    emit();
  },
  reset() {
    state = { ...DEFAULT_BURST_STATE };
    persist();
    emit();
  },
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  rollBurstMultiplier(cap = 10) {
    const preset = BURST_PRESETS[state.burstPreset] || BURST_PRESETS.hot;
    const pool = preset.pool.filter((m) => m <= cap);
    const chosen = pool.length ? pool[Math.floor(Math.random() * pool.length)] : Math.min(cap, preset.minMult);
    // globalJackpotRate 越高，越有機會額外升一檔
    const upgradeChance = Math.max(0, Math.min(0.45, (state.globalJackpotRate - 1.0) * 0.22));
    if (Math.random() < upgradeChance && chosen < cap) {
      const idx = pool.indexOf(chosen);
      if (idx >= 0 && idx < pool.length - 1) return pool[idx + 1];
      return Math.min(cap, chosen + 1);
    }
    return chosen;
  },
  scaleProbability(baseProb, maxProb = 0.92) {
    const p = Math.max(0, baseProb * state.globalJackpotRate);
    return Math.min(maxProb, p);
  },
  getStreakMultiplier(streak) {
    if (streak >= 4) return 3.0;
    if (streak === 3) return 2.0;
    if (streak === 2) return 1.5;
    return 1.0;
  }
};
