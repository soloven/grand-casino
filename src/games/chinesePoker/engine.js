// 十三支（Chinese Poker）牌型評估、特殊牌型、快速智慧理牌與逐墩比水引擎
// 點數: 2(2)..10(10), J(11), Q(12), K(13), A(14)

export const CP_SUITS = [
  { id: 'S', sym: '♠', val: 3, red: false },
  { id: 'H', sym: '♥', val: 2, red: true },
  { id: 'D', sym: '♦', val: 1, red: true },
  { id: 'C', sym: '♣', val: 0, red: false }
];
export const CP_RANK_LABEL = { 2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9', 10: '10', 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
const CAT_NAME = ['烏龍', '一對', '兩對', '三條', '順子', '同花', '葫蘆', '鐵支', '同花順'];

export function makeShuffledDeck() {
  const deck = [];
  for (const s of CP_SUITS) {
    for (let r = 2; r <= 14; r += 1) {
      deck.push({ id: `${s.id}${r}`, suit: s.id, sym: s.sym, suitVal: s.val, red: s.red, rankVal: r, rank: CP_RANK_LABEL[r] });
    }
  }
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

export function sortDesc(cards) {
  return [...cards].sort((a, b) => (b.rankVal - a.rankVal) || (b.suitVal - a.suitVal));
}

function isStraight5(rvDesc) {
  if (rvDesc[0] - rvDesc[4] === 4 && new Set(rvDesc).size === 5) return rvDesc[0];
  // A-2-3-4-5
  if (rvDesc[0] === 14 && rvDesc[1] === 5 && rvDesc[2] === 4 && rvDesc[3] === 3 && rvDesc[4] === 2) return 5;
  return 0;
}

export function eval5(cards) {
  if (!cards || cards.length !== 5) return null;
  const sorted = sortDesc(cards);
  const rvs = sorted.map((c) => c.rankVal);
  const sameSuit = sorted.every((c) => c.suitVal === sorted[0].suitVal);
  const stHigh = isStraight5(rvs);
  const counts = new Map();
  for (const r of rvs) counts.set(r, (counts.get(r) || 0) + 1);
  const grp = Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || b[0] - a[0]);

  if (sameSuit && stHigh) return { cat: 8, label: CAT_NAME[8], vec: [8, stHigh] };
  if (grp[0][1] === 4) return { cat: 7, label: CAT_NAME[7], vec: [7, grp[0][0], grp[1][0]] };
  if (grp[0][1] === 3 && grp[1][1] === 2) return { cat: 6, label: CAT_NAME[6], vec: [6, grp[0][0], grp[1][0]] };
  if (sameSuit) return { cat: 5, label: CAT_NAME[5], vec: [5, ...rvs] };
  if (stHigh) return { cat: 4, label: CAT_NAME[4], vec: [4, stHigh] };
  if (grp[0][1] === 3) return { cat: 3, label: CAT_NAME[3], vec: [3, grp[0][0], grp[1][0], grp[2][0]] };
  if (grp[0][1] === 2 && grp[1][1] === 2) return { cat: 2, label: CAT_NAME[2], vec: [2, grp[0][0], grp[1][0], grp[2][0]] };
  if (grp[0][1] === 2) return { cat: 1, label: CAT_NAME[1], vec: [1, grp[0][0], grp[1][0], grp[2][0], grp[3][0]] };
  return { cat: 0, label: CAT_NAME[0], vec: [0, ...rvs] };
}

export function eval3(cards) {
  if (!cards || cards.length !== 3) return null;
  const sorted = sortDesc(cards);
  const rvs = sorted.map((c) => c.rankVal);
  const counts = new Map();
  for (const r of rvs) counts.set(r, (counts.get(r) || 0) + 1);
  const grp = Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || b[0] - a[0]);

  if (grp[0][1] === 3) return { cat: 3, label: CAT_NAME[3], vec: [3, grp[0][0]] };
  if (grp[0][1] === 2) return { cat: 1, label: CAT_NAME[1], vec: [1, grp[0][0], grp[1][0]] };
  return { cat: 0, label: CAT_NAME[0], vec: [0, ...rvs] };
}

export function compareEval(a, b) {
  const len = Math.max(a.vec.length, b.vec.length);
  for (let i = 0; i < len; i += 1) {
    const va = a.vec[i] || 0;
    const vb = b.vec[i] || 0;
    if (va !== vb) return va > vb ? 1 : -1;
  }
  return 0;
}

export function isValidArrangement(front, mid, back) {
  if (front.length !== 3 || mid.length !== 5 || back.length !== 5) return false;
  const ef = eval3(front);
  const em = eval5(mid);
  const eb = eval5(back);
  return compareEval(eb, em) >= 0 && compareEval(em, ef) >= 0;
}

export function checkSpecialHand(cards13) {
  if (cards13.length !== 13) return null;
  const rvSet = new Set(cards13.map((c) => c.rankVal));
  if (rvSet.size === 13) return { id: 'dragon', label: '🐉 一條龍', waters: 13 };
  const counts = new Map();
  const suitCounts = new Map();
  for (const c of cards13) {
    counts.set(c.rankVal, (counts.get(c.rankVal) || 0) + 1);
    suitCounts.set(c.suitVal, (suitCounts.get(c.suitVal) || 0) + 1);
  }
  let pairCount = 0;
  for (const cnt of counts.values()) pairCount += Math.floor(cnt / 2);
  if (pairCount === 6) return { id: 'sixpairs', label: '👯 六對半', waters: 4 };
  // 簡易三同花檢測（各花色數量為 0, 3, 5, 8, 10, 13 且能湊成 3+5+5）
  const sc = Array.from(suitCounts.values()).sort((a, b) => b - a);
  if ((sc.length === 3 && sc[0] === 5 && sc[1] === 5 && sc[2] === 3) || (sc.length === 2 && ((sc[0] === 8 && sc[1] === 5) || (sc[0] === 10 && sc[1] === 3)))) {
    return { id: 'threeflush', label: '🌈 三同花', waters: 4 };
  }
  return null;
}

function arrHeuristic(ef, em, eb) {
  let s = eb.cat * 18 + em.cat * 16 + ef.cat * 14;
  if (ef.cat === 3) s += 16;
  if (em.cat === 6) s += 10;
  if (eb.cat >= 7) s += 14;
  s += (eb.vec[1] || 0) * 0.35 + (em.vec[1] || 0) * 0.45 + (ef.vec[1] || 0) * 0.55;
  return s;
}

function pickRandom5Candidates(cards) {
  // 採集常見強 5 張候選（鐵支、葫蘆、同花、順子、兩對、三條、一對）
  const out = [];
  const seen = new Set();
  const add = (five) => {
    const key = five.map((c) => c.id).sort().join(',');
    if (seen.has(key)) return;
    seen.add(key);
    out.push(five);
  };
  const sorted = sortDesc(cards);
  const byRank = new Map();
  const bySuit = new Map();
  for (const c of sorted) {
    if (!byRank.has(c.rankVal)) byRank.set(c.rankVal, []);
    byRank.get(c.rankVal).push(c);
    if (!bySuit.has(c.suitVal)) bySuit.set(c.suitVal, []);
    bySuit.get(c.suitVal).push(c);
  }
  const rest = (excl) => {
    const s = new Set(excl.map((c) => c.id));
    return sorted.filter((c) => !s.has(c.id));
  };

  // 同花
  for (const sg of bySuit.values()) {
    if (sg.length >= 5) {
      add(sg.slice(0, 5));
      if (sg.length >= 6) add(sg.slice(sg.length - 5));
    }
  }
  // 鐵支
  for (const rg of byRank.values()) {
    if (rg.length === 4) {
      const r = rest(rg);
      add([...rg, r[r.length - 1]]);
      add([...rg, r[0]]);
    }
  }
  // 葫蘆
  const trips = Array.from(byRank.values()).filter((g) => g.length >= 3);
  const pairs = Array.from(byRank.values()).filter((g) => g.length >= 2);
  for (const t of trips) {
    for (const p of pairs) {
      if (p[0].rankVal === t[0].rankVal) continue;
      add([t[0], t[1], t[2], p[0], p[1]]);
    }
  }
  // 兩對
  for (let i = 0; i < pairs.length; i += 1) {
    for (let j = i + 1; j < pairs.length; j += 1) {
      const four = [pairs[i][0], pairs[i][1], pairs[j][0], pairs[j][1]];
      const r = rest(four);
      if (r.length > 0) add([...four, r[r.length - 1]]);
    }
  }
  // 順子
  const uniq = [];
  const uSet = new Set();
  for (const c of sorted) {
    if (!uSet.has(c.rankVal)) { uSet.add(c.rankVal); uniq.push(c); }
  }
  for (let i = 0; i <= uniq.length - 5; i += 1) {
    const slice = uniq.slice(i, i + 5);
    if (isStraight5(slice.map((c) => c.rankVal))) add(slice);
  }
  // 三條 / 一對
  for (const t of trips) {
    const r = rest(t.slice(0, 3));
    if (r.length >= 2) add([...t.slice(0, 3), r[r.length - 2], r[r.length - 1]]);
  }
  for (const p of pairs) {
    const r = rest(p.slice(0, 2));
    if (r.length >= 3) add([...p.slice(0, 2), r[r.length - 3], r[r.length - 2], r[r.length - 1]]);
  }
  // 預設最強高牌
  add(sorted.slice(0, 5));
  return out.slice(0, 24);
}

export function generateTopArrangements(cards13) {
  const results = [];
  const seenKeys = new Set();

  const tryCommit = (front, mid, back) => {
    if (!isValidArrangement(front, mid, back)) return;
    const ef = eval3(front);
    const em = eval5(mid);
    const eb = eval5(back);
    const key = `${ef.vec.join('.')}|${em.vec.join('.')}|${eb.vec.join('.')}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    results.push({ front: sortDesc(front), mid: sortDesc(mid), back: sortDesc(back), ef, em, eb, score: arrHeuristic(ef, em, eb) });
  };

  // 1. 啟發式窮舉（候選尾墩 × 候選中墩 → 剩餘 3 張頭墩）
  const backCands = pickRandom5Candidates(cards13);
  for (const back of backCands) {
    const bIds = new Set(back.map((c) => c.id));
    const rem8 = cards13.filter((c) => !bIds.has(c.id));
    const midCands = pickRandom5Candidates(rem8);
    for (const mid of midCands) {
      const mIds = new Set(mid.map((c) => c.id));
      const front = rem8.filter((c) => !mIds.has(c.id));
      if (front.length === 3) tryCommit(front, mid, back);
    }
  }

  // 2. 保底排序（絕不倒水）：最大 5 → 尾、次 5 → 中、最小 3 → 頭
  if (results.length === 0) {
    const s = sortDesc(cards13);
    const back = [s[0], s[1], s[2], s[3], s[4]];
    const mid = [s[5], s[6], s[7], s[8], s[9]];
    const front = [s[10], s[11], s[12]];
    if (isValidArrangement(front, mid, back)) {
      tryCommit(front, mid, back);
    }
  }

  results.sort((a, b) => b.score - a.score);
  return results.slice(0, 4);
}

function laneBonus(lane, ev) {
  if (lane === 'front' && ev.cat === 3) return 3; // 沖三 +3
  if (lane === 'mid' && ev.cat === 6) return 2;   // 中葫蘆 +2
  if (lane === 'mid' && ev.cat === 7) return 8;
  if (lane === 'mid' && ev.cat === 8) return 10;
  if (lane === 'back' && ev.cat === 7) return 4;
  if (lane === 'back' && ev.cat === 8) return 5;
  return 1;
}

export function scorePairwise(a, b) {
  // 特殊牌型直接勝出
  if (a.special && !b.special) return { net: a.special.waters, lanes: [1, 1, 1], scoop: 1 };
  if (b.special && !a.special) return { net: -b.special.waters, lanes: [-1, -1, -1], scoop: -1 };
  if (a.special && b.special) return { net: 0, lanes: [0, 0, 0], scoop: 0 };

  const efA = a.ef || eval3(a.front);
  const emA = a.em || eval5(a.mid);
  const ebA = a.eb || eval5(a.back);
  const efB = b.ef || eval3(b.front);
  const emB = b.em || eval5(b.mid);
  const ebB = b.eb || eval5(b.back);

  const cmpF = compareEval(efA, efB);
  const cmpM = compareEval(emA, emB);
  const cmpB = compareEval(ebA, ebB);

  const wF = cmpF > 0 ? laneBonus('front', efA) : cmpF < 0 ? -laneBonus('front', efB) : 0;
  const wM = cmpM > 0 ? laneBonus('mid', emA) : cmpM < 0 ? -laneBonus('mid', emB) : 0;
  const wB = cmpB > 0 ? laneBonus('back', ebA) : cmpB < 0 ? -laneBonus('back', ebB) : 0;

  let net = wF + wM + wB;
  let scoop = 0;
  if (cmpF > 0 && cmpM > 0 && cmpB > 0) { scoop = 1; net *= 2; }
  else if (cmpF < 0 && cmpM < 0 && cmpB < 0) { scoop = -1; net *= 2; }

  return { net, lanes: [wF, wM, wB], scoop };
}
