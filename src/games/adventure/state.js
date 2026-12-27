import { RELICS, RELIC_MAP, ITEMS, ITEM_MAP } from './data.js';
import { generateTowerMap } from './mapGen.js';

export const SAVE_KEY = 'casino_adventure_state';
const SAVE_VERSION = 2;

export function defaultTowerState(loop = 1, carry = null) {
  const baseHp = carry ? carry.playerMaxHp : 100;
  const curHp = carry ? Math.min(baseHp, Math.max(Math.round(baseHp * 0.6), carry.playerHp)) : 100;
  return {
    version: SAVE_VERSION,
    loop,
    map: generateTowerMap(loop),
    currentNodeId: null,
    visitedIds: [],
    usedEventIds: carry ? [...(carry.usedEventIds || [])] : [],
    view: 'map', // 'map' | 'battle' | 'relic-pick' | 'event' | 'shop' | 'rest' | 'victory' | 'defeat'
    playerHp: curHp,
    playerMaxHp: baseHp,
    shield: 0,
    nextBattleShield: 0,
    bonusDmgMult: carry ? carry.bonusDmgMult || 0 : 0, // e.g. +0.2 from shrine, +0.15 from rest
    relics: carry ? { ...(carry.relics || {}) } : {},
    items: carry ? { ...(carry.items || {}) } : {}, // consumable id -> count
    buffs: {
      force21: false,
      forceDouble6: false
    },
    enemy: null,
    enemies: [],
    enemyCount: 1, // 1 | 2 | 3
    targetIdx: 0,
    activeNodeType: null,
    activeEventId: null,
    eventResult: null,
    shopStock: null,
    relicChoices: [],
    lastBattleReward: 0,
    kills: carry ? carry.kills || 0 : 0,
    totalReward: carry ? carry.totalReward || 0 : 0,
    log: '選擇第 1 層的發光起點，開始攀登賭神之塔！'
  };
}

export function loadTowerSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return defaultTowerState(1);
    const parsed = JSON.parse(raw);
    // 向下相容：若是舊版直線存檔 (無 version: 2 或無 map)，平滑初始化為新版爬塔
    if (!parsed || parsed.version !== SAVE_VERSION || !parsed.map || !Array.isArray(parsed.map.floors)) {
      return defaultTowerState(1);
    }
    const base = defaultTowerState(parsed.loop || 1);
    return {
      ...base,
      ...parsed,
      relics: parsed.relics && typeof parsed.relics === 'object' ? parsed.relics : {},
      items: parsed.items && typeof parsed.items === 'object' ? parsed.items : {},
      buffs: {
        force21: Boolean(parsed.buffs?.force21),
        forceDouble6: Boolean(parsed.buffs?.forceDouble6)
      },
      visitedIds: Array.isArray(parsed.visitedIds) ? parsed.visitedIds : [],
      usedEventIds: Array.isArray(parsed.usedEventIds) ? parsed.usedEventIds : [],
      relicChoices: Array.isArray(parsed.relicChoices) ? parsed.relicChoices : [],
      enemyCount: [1, 2, 3].includes(Number(parsed.enemyCount)) ? Number(parsed.enemyCount) : 1,
      enemies: Array.isArray(parsed.enemies) && parsed.enemies.length > 0
        ? parsed.enemies
        : (parsed.enemy ? [parsed.enemy] : []),
      targetIdx: Math.max(0, Math.floor(Number(parsed.targetIdx) || 0))
    };
  } catch {
    return defaultTowerState(1);
  }
}

export function persistTowerSave(save) {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(save));
  } catch {
    // 忽略儲存空間或隱私模式錯誤
  }
}

export function getRelicCount(save, id) {
  return save.relics?.[id] || 0;
}

export function getItemCount(save, id) {
  return save.items?.[id] || 0;
}

export function getTotalItemCount(save) {
  return Object.values(save.items || {}).reduce((s, n) => s + (n || 0), 0);
}

export function getTotalRelicCount(save) {
  return Object.values(save.relics || {}).reduce((s, n) => s + (n || 0), 0);
}

export function addRelic(save, id) {
  if (!RELIC_MAP[id]) return;
  save.relics[id] = (save.relics[id] || 0) + 1;
  if (id === 'dumpling') {
    save.playerMaxHp += 25;
    save.playerHp = Math.min(save.playerMaxHp, save.playerHp + 25);
  }
}

export function addItem(save, id) {
  if (!ITEM_MAP[id]) return;
  save.items[id] = (save.items[id] || 0) + 1;
}

export function consumeItem(save, id) {
  if ((save.items?.[id] || 0) <= 0) return false;
  save.items[id] -= 1;
  if (save.items[id] <= 0) delete save.items[id];
  return true;
}

export function applyVipDiscount(save, basePrice) {
  const hasVip = getRelicCount(save, 'vip_card') > 0;
  return hasVip ? Math.round(basePrice * 0.75) : basePrice;
}

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function pickRelicChoices(save, count = 3, rareOnly = false) {
  let pool = RELICS.filter((r) => (rareOnly ? r.rarity === 'rare' : true));
  const unowned = pool.filter((r) => getRelicCount(save, r.id) === 0);
  const src = unowned.length >= count ? unowned : pool;
  return shuffle(src).slice(0, count).map((r) => r.id);
}

export function createShopStock(save) {
  const unowned = RELICS.filter((r) => getRelicCount(save, r.id) === 0);
  const relicPool = unowned.length >= 3 ? unowned : RELICS;
  const relics = shuffle(relicPool).slice(0, 3).map((r) => ({
    id: r.id,
    basePrice: r.price,
    sold: false
  }));

  const items = shuffle(ITEMS).slice(0, 2).map((it) => ({
    id: it.id,
    basePrice: it.price,
    sold: false
  }));

  return {
    relics,
    items,
    forgeSold: false,
    forgeBasePrice: 140,
    refreshBasePrice: 80
  };
}
