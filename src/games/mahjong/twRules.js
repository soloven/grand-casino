// 正宗台灣 16 張麻將核心規則引擎（純函式、零 DOM 依賴）

export const WAN_TYPES = ['1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m'];
export const PIN_TYPES = ['1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p'];
export const SOU_TYPES = ['1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s'];
export const WIND_ORDER = ['E', 'S', 'W', 'N'];
export const DRAGON_TYPES = ['Z', 'F', 'B'];
export const HONOR_TYPES = [...WIND_ORDER, ...DRAGON_TYPES];
export const ALL_TILE_TYPES = [...WAN_TYPES, ...PIN_TYPES, ...SOU_TYPES, ...HONOR_TYPES];
export const TILE_ORDER = Object.fromEntries(ALL_TILE_TYPES.map((t, i) => [t, i]));

export const NUM_CN = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
export const SUIT_CN = { m: '萬', p: '筒', s: '條' };
export const WIND_CN = { E: '東', S: '南', W: '西', N: '北' };
export const HONOR_CN = { E: '東', S: '南', W: '西', N: '北', Z: '中', F: '發', B: '白' };
export const DRAGON_NAME = { Z: '紅中', F: '青發', B: '白板' };

export const TW_STAKE_PRESETS = [
  { id: 'low', base: 100, tai: 50, label: '100底 / 50台', minCash: 250 },
  { id: 'mid', base: 300, tai: 100, label: '300底 / 100台', minCash: 600 },
  { id: 'high', base: 1000, tai: 300, label: '1,000底 / 300台', minCash: 1900 }
];

export function getStakePreset(idOrObj) {
  if (idOrObj && typeof idOrObj === 'object' && Number.isFinite(Number(idOrObj.base))) {
    const base = Math.max(50, Math.floor(Number(idOrObj.base)));
    const tai = Math.max(10, Math.floor(Number(idOrObj.tai) || 50));
    return {
      id: idOrObj.id || `${base}_${tai}`,
      base,
      tai,
      label: `${base.toLocaleString()}底 / ${tai.toLocaleString()}台`,
      minCash: base + tai * 3
    };
  }
  return TW_STAKE_PRESETS.find((p) => p.id === idOrObj) || TW_STAKE_PRESETS[1];
}

export function tileSuit(t) {
  const last = t?.[t.length - 1];
  return last === 'm' || last === 'p' || last === 's' ? last : 'h';
}

export function isNumTile(t) {
  return tileSuit(t) !== 'h';
}

export function isHonor(t) {
  return tileSuit(t) === 'h';
}

export function tileNum(t) {
  return isNumTile(t) ? Number(t[0]) : -1;
}

export function tileLabel(t) {
  if (!t) return '';
  if (isNumTile(t)) return `${NUM_CN[tileNum(t)]}${SUIT_CN[tileSuit(t)]}`;
  return HONOR_CN[t] || t;
}

export function tileShortLabel(t) {
  if (!t) return '';
  if (isNumTile(t)) return `${tileNum(t)}${SUIT_CN[tileSuit(t)]}`;
  return HONOR_CN[t] || t;
}

export function tileClass(t) {
  const s = tileSuit(t);
  if (s === 'm') return 'wan';
  if (s === 'p') return 'pin';
  if (s === 's') return 'sou';
  if (t === 'Z') return 'dragon-z';
  if (t === 'F') return 'dragon-f';
  if (t === 'B') return 'dragon-b';
  return 'wind';
}

export function tileHtmlInner(t) {
  if (isNumTile(t)) {
    return `<span class="twm-num">${NUM_CN[tileNum(t)]}</span><span class="twm-suit">${SUIT_CN[tileSuit(t)]}</span>`;
  }
  return `<span class="twm-honor">${HONOR_CN[t] || t}</span>`;
}

export function sortTiles(arr) {
  return [...(Array.isArray(arr) ? arr : [])].sort((a, b) => (TILE_ORDER[a] ?? 99) - (TILE_ORDER[b] ?? 99));
}

export function countMap(tiles) {
  const m = Object.create(null);
  for (const t of (Array.isArray(tiles) ? tiles : [])) {
    if (t) m[t] = (m[t] || 0) + 1;
  }
  return m;
}

export function removeTilesOnce(hand, list) {
  const copy = [...(Array.isArray(hand) ? hand : [])];
  for (const t of list) {
    const idx = copy.indexOf(t);
    if (idx >= 0) copy.splice(idx, 1);
  }
  return copy;
}

export function createFullWall() {
  const wall = [];
  for (const t of ALL_TILE_TYPES) {
    for (let i = 0; i < 4; i += 1) wall.push(t);
  }
  for (let i = wall.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [wall[i], wall[j]] = [wall[j], wall[i]];
  }
  return wall;
}

function canFormMelds(counts) {
  let first = null;
  for (let i = 0; i < ALL_TILE_TYPES.length; i += 1) {
    const t = ALL_TILE_TYPES[i];
    if ((counts[t] || 0) > 0) {
      first = t;
      break;
    }
  }
  if (!first) return true;

  if (counts[first] >= 3) {
    counts[first] -= 3;
    if (canFormMelds(counts)) {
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
        counts[first] -= 1;
        counts[t2] -= 1;
        counts[t3] -= 1;
        if (canFormMelds(counts)) {
          counts[first] += 1;
          counts[t2] += 1;
          counts[t3] += 1;
          return true;
        }
        counts[first] += 1;
        counts[t2] += 1;
        counts[t3] += 1;
      }
    }
  }
  return false;
}

export function canHu16(hand) {
  if (!Array.isArray(hand) || hand.length < 2 || hand.length % 3 !== 2) return false;
  const counts = countMap(hand);
  for (let i = 0; i < ALL_TILE_TYPES.length; i += 1) {
    const t = ALL_TILE_TYPES[i];
    if ((counts[t] || 0) >= 2) {
      counts[t] -= 2;
      const ok = canFormMelds(counts);
      counts[t] += 2;
      if (ok) return true;
    }
  }
  return false;
}

function getAllMeldsBacktrack(counts, out = []) {
  let first = null;
  for (let i = 0; i < ALL_TILE_TYPES.length; i += 1) {
    const t = ALL_TILE_TYPES[i];
    if ((counts[t] || 0) > 0) {
      first = t;
      break;
    }
  }
  if (!first) return [out];

  const results = [];
  if (counts[first] >= 3) {
    counts[first] -= 3;
    results.push(...getAllMeldsBacktrack(counts, [...out, { type: 'pong', tile: first }]));
    counts[first] += 3;
  }
  if (isNumTile(first)) {
    const n = tileNum(first);
    const s = tileSuit(first);
    if (n <= 7) {
      const t2 = `${n + 1}${s}`;
      const t3 = `${n + 2}${s}`;
      if ((counts[t2] || 0) > 0 && (counts[t3] || 0) > 0) {
        counts[first] -= 1;
        counts[t2] -= 1;
        counts[t3] -= 1;
        results.push(...getAllMeldsBacktrack(counts, [...out, { type: 'chi', tile: first }]));
        counts[first] += 1;
        counts[t2] += 1;
        counts[t3] += 1;
      }
    }
  }
  return results;
}

export function getTenpaiWaits16(hand16, visibleCounts = {}) {
  if (!Array.isArray(hand16) || hand16.length % 3 !== 1) return [];
  const waits = [];
  for (let i = 0; i < ALL_TILE_TYPES.length; i += 1) {
    const t = ALL_TILE_TYPES[i];
    if (canHu16([...hand16, t])) {
      const left = Math.max(0, 4 - (visibleCounts[t] || 0));
      waits.push({ tile: t, left });
    }
  }
  return waits;
}

export function getChiOptions(hand, tile) {
  if (!isNumTile(tile)) return [];
  const n = tileNum(tile);
  const s = tileSuit(tile);
  const c = countMap(hand);
  const opts = [];
  if (n >= 3 && c[`${n - 2}${s}`] && c[`${n - 1}${s}`]) {
    opts.push([`${n - 2}${s}`, `${n - 1}${s}`, tile]);
  }
  if (n >= 2 && n <= 8 && c[`${n - 1}${s}`] && c[`${n + 1}${s}`]) {
    opts.push([`${n - 1}${s}`, tile, `${n + 1}${s}`]);
  }
  if (n <= 7 && c[`${n + 1}${s}`] && c[`${n + 2}${s}`]) {
    opts.push([tile, `${n + 1}${s}`, `${n + 2}${s}`]);
  }
  return opts;
}

export function getPongOption(hand, tile) {
  return (countMap(hand)[tile] || 0) >= 2;
}

export function getMingKongOption(hand, tile) {
  return (countMap(hand)[tile] || 0) >= 3;
}

export function getAnkanOptions(hand) {
  const c = countMap(hand);
  return ALL_TILE_TYPES.filter((t) => c[t] === 4);
}

export function getAddKongOptions(hand, melds = []) {
  const c = countMap(hand);
  const out = [];
  for (const m of (Array.isArray(melds) ? melds : [])) {
    if (m?.type === 'pong' && m.tiles?.[0] && (c[m.tiles[0]] || 0) >= 1) {
      out.push(m.tiles[0]);
    }
  }
  return out;
}

export function evaluateClaimOptions({ hand, melds = [], tile, fromSeat, seat, wallCount = 0, isRobKong = false }) {
  const canHu = canHu16([...(Array.isArray(hand) ? hand : []), tile]);
  if (isRobKong) {
    return { canHu, canKong: false, canPong: false, chiOpts: [] };
  }
  const cnt = countMap(hand)[tile] || 0;
  const isShimocha = ((fromSeat + 1) % 4) === seat;
  return {
    canHu,
    canKong: wallCount > 0 && cnt >= 3,
    canPong: cnt >= 2,
    chiOpts: isShimocha ? getChiOptions(hand, tile) : []
  };
}

export function hasAnyClaim(opts) {
  if (!opts) return false;
  return Boolean(opts.canHu || opts.canKong || opts.canPong || (opts.chiOpts && opts.chiOpts.length > 0));
}

// 嚴格優先權：胡（支援一炮多響） > 槓／碰 > 吃（僅限下家）
export function arbitrateClaims(eligibleMap, responses, fromSeat) {
  const order = [1, 2, 3].map((step) => (fromSeat + step) % 4);
  const huSeats = [];
  for (const s of order) {
    const elig = eligibleMap[s];
    const resp = responses[s];
    if (elig?.canHu && resp?.action === 'hu') {
      huSeats.push(s);
    }
  }
  if (huSeats.length > 0) {
    return { action: 'hu', seats: huSeats };
  }

  for (const s of order) {
    const elig = eligibleMap[s];
    const resp = responses[s];
    if (!elig || !resp) continue;
    if (resp.action === 'kong' && elig.canKong) {
      return { action: 'kong', seat: s };
    }
    if (resp.action === 'pong' && elig.canPong) {
      return { action: 'pong', seat: s };
    }
  }

  const nextSeat = (fromSeat + 1) % 4;
  const nextElig = eligibleMap[nextSeat];
  const nextResp = responses[nextSeat];
  if (nextElig?.chiOpts?.length && nextResp?.action === 'chi') {
    const combo = nextElig.chiOpts[nextResp.chiIdx ?? 0] || nextElig.chiOpts[0];
    return { action: 'chi', seat: nextSeat, combo };
  }

  return { action: 'pass' };
}

export function scoreTaiwanTai({
  hand,
  melds = [],
  isZimo = false,
  isWinnerDealer = false,
  isPayerDealer = false,
  dealerStreak = 0,
  seatWind = 'E',
  roundWind = 'E',
  isRinshan = false,
  isHaitei = false,
  isRobKong = false,
  waitsCount = 2
}) {
  const items = [];
  const safeMelds = Array.isArray(melds) ? melds : [];
  const allTiles = [...hand, ...safeMelds.flatMap((m) => m?.tiles || [])];
  const isMenqing = safeMelds.every((m) => m?.type === 'ankan');

  if (isWinnerDealer || isPayerDealer) {
    items.push({ name: '莊家', tai: 1 });
    if (dealerStreak > 0) {
      items.push({ name: `連${dealerStreak}拉${dealerStreak}`, tai: dealerStreak * 2 });
    }
  }

  if (isMenqing && isZimo) {
    items.push({ name: '門清一摸三', tai: 3 });
  } else {
    if (isMenqing) items.push({ name: '門清', tai: 1 });
    if (isZimo) items.push({ name: '自摸', tai: 1 });
  }

  if (isRinshan) items.push({ name: '槓上開花', tai: 1 });
  if (isHaitei) items.push({ name: '海底撈月', tai: 1 });
  if (isRobKong) items.push({ name: '搶槓胡', tai: 1 });
  if (waitsCount === 1) items.push({ name: '獨聽', tai: 1 });

  const allHonor = allTiles.every(isHonor);
  const numSuits = new Set(allTiles.filter(isNumTile).map(tileSuit));
  const hasHonor = allTiles.some(isHonor);
  if (allHonor) items.push({ name: '字一色', tai: 8 });
  else if (numSuits.size === 1 && !hasHonor) items.push({ name: '清一色', tai: 8 });
  else if (numSuits.size === 1 && hasHonor) items.push({ name: '混一色', tai: 4 });

  const counts = countMap(hand);
  const exposedMelds = safeMelds.map((m) => ({
    type: m.type === 'chi' ? 'chi' : 'pong',
    tile: m.tiles?.[0]
  }));

  let bestBonus = [];
  let bestScore = -1;
  for (const pair of ALL_TILE_TYPES) {
    if ((counts[pair] || 0) < 2) continue;
    counts[pair] -= 2;
    const decs = getAllMeldsBacktrack(counts);
    counts[pair] += 2;
    for (const dec of decs) {
      const combined = [...dec, ...exposedMelds];
      const bonus = [];
      const allChi = combined.every((m) => m.type === 'chi');
      const allTriplet = combined.every((m) => m.type !== 'chi');
      const exposedAllChi = safeMelds.every((m) => m.type === 'chi');

      if (allChi && exposedAllChi && !hasHonor && !isHonor(pair) && !isZimo && waitsCount >= 2) {
        bonus.push({ name: '平胡', tai: 2 });
      }
      if (allTriplet) {
        bonus.push({ name: '碰碰胡', tai: 4 });
      }

      const dragonPongs = DRAGON_TYPES.filter((d) => combined.some((m) => m.type !== 'chi' && m.tile === d));
      if (dragonPongs.length === 3) {
        bonus.push({ name: '大三元', tai: 8 });
      } else if (dragonPongs.length === 2 && DRAGON_TYPES.includes(pair)) {
        bonus.push({ name: '小三元', tai: 4 });
      } else {
        for (const d of dragonPongs) {
          bonus.push({ name: DRAGON_NAME[d], tai: 1 });
        }
      }

      if (combined.some((m) => m.type !== 'chi' && m.tile === roundWind)) {
        bonus.push({ name: `圈風(${WIND_CN[roundWind]}風)`, tai: 1 });
      }
      if (combined.some((m) => m.type !== 'chi' && m.tile === seatWind)) {
        bonus.push({ name: `門風(${WIND_CN[seatWind]}風)`, tai: 1 });
      }

      const s = bonus.reduce((sum, x) => sum + x.tai, 0);
      if (s > bestScore) {
        bestScore = s;
        bestBonus = bonus;
      }
    }
  }
  if (bestBonus.length > 0) items.push(...bestBonus);

  const totalTai = items.reduce((sum, i) => sum + i.tai, 0);
  return { items, totalTai };
}

export function calcTaiwanPayout(base, tai, totalTai) {
  return Math.max(0, Math.round(base + Math.max(0, totalTai) * tai));
}

// ── AI 決策 ──
export function aiPickDiscard(hand, melds = [], rivers = []) {
  if (!Array.isArray(hand) || hand.length === 0) return null;
  const c = countMap(hand);
  const riverCounts = Object.create(null);
  (Array.isArray(rivers) ? rivers : []).forEach((r) => {
    (Array.isArray(r) ? r : []).forEach((item) => {
      const t = typeof item === 'string' ? item : item?.t;
      if (t) riverCounts[t] = (riverCounts[t] || 0) + 1;
    });
  });

  let bestTile = hand[hand.length - 1];
  let worstScore = 9999;
  for (let i = 0; i < hand.length; i += 1) {
    const t = hand[i];
    let s = (c[t] - 1) * 14;
    if (isNumTile(t)) {
      const n = tileNum(t);
      const suit = tileSuit(t);
      if (c[`${n - 1}${suit}`]) s += 7;
      if (c[`${n + 1}${suit}`]) s += 7;
      if (c[`${n - 2}${suit}`]) s += 3;
      if (c[`${n + 2}${suit}`]) s += 3;
      if (n >= 3 && n <= 7) s += 1.5;
      else if (n === 1 || n === 9) s -= 1.2;
    } else {
      // 孤立字牌優先打出，除非已有對子/刻子
      if (c[t] === 1) s -= 4;
      else if (c[t] === 2) s += 1;
      if ((riverCounts[t] || 0) >= 2 && c[t] === 1) s -= 3;
    }
    // 稍微安全加權：牌河出現越多越安全
    s -= (riverCounts[t] || 0) * 0.4;
    // 極輕微隨機擾動避免死板
    s += Math.random() * 0.35;
    if (s < worstScore) {
      worstScore = s;
      bestTile = t;
    }
  }
  return bestTile;
}

export function aiChooseSelfAction(hand, melds = [], wallCount = 0) {
  if (canHu16(hand)) return { action: 'zimo' };
  if (wallCount > 0) {
    const ankans = getAnkanOptions(hand);
    if (ankans.length > 0) return { action: 'ankan', tile: ankans[0] };
    const addKongs = getAddKongOptions(hand, melds);
    if (addKongs.length > 0 && Math.random() < 0.72) return { action: 'addkong', tile: addKongs[0] };
  }
  return null;
}

export function aiChooseClaim(opts, hand, melds = []) {
  if (!opts) return { action: 'pass' };
  if (opts.canHu) return { action: 'hu' };
  if (opts.canKong && Math.random() < 0.78) return { action: 'kong' };
  if (opts.canPong && Math.random() < 0.58) return { action: 'pong' };
  if (opts.chiOpts?.length > 0 && Math.random() < 0.40) {
    return { action: 'chi', chiIdx: 0 };
  }
  return { action: 'pass' };
}
