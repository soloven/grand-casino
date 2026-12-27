// 🎲 骰子專區共用純規則引擎（零 DOM 依賴）

export function rollDice(count = 1) {
  const n = Math.max(0, Math.floor(count));
  const out = [];
  for (let i = 0; i < n; i += 1) {
    out.push(1 + Math.floor(Math.random() * 6));
  }
  return out;
}

export function countsOf(dice = []) {
  const c = [0, 0, 0, 0, 0, 0, 0];
  for (const d of (Array.isArray(dice) ? dice : [])) {
    if (d >= 1 && d <= 6) c[d] += 1;
  }
  return c;
}

// ════════════ 1. 吹牛（大話骰 Liar's Dice） ════════════
export function isValidLiarBid(prevBid, qty, face, totalDice) {
  const q = Math.floor(Number(qty) || 0);
  const f = Math.floor(Number(face) || 0);
  if (f < 1 || f > 6 || q < 1 || q > Math.max(1, totalDice)) return false;
  if (!prevBid || !prevBid.qty) return true;
  if (q > prevBid.qty) return true;
  if (q === prevBid.qty && f > prevBid.face) return true;
  return false;
}

export function nextMinLiarBid(prevBid, totalDice) {
  if (!prevBid || !prevBid.qty) return { qty: 1, face: 2 };
  if (prevBid.face < 6) return { qty: prevBid.qty, face: prevBid.face + 1 };
  return { qty: Math.min(totalDice, prevBid.qty + 1), face: 1 };
}

export function countLiarMatches(allHands, targetFace, onesWild) {
  let total = 0;
  const effectiveWild = Boolean(onesWild) && targetFace !== 1;
  for (const hand of allHands) {
    for (const d of (Array.isArray(hand) ? hand : [])) {
      if (d === targetFace || (effectiveWild && d === 1)) total += 1;
    }
  }
  return total;
}

export function aiDecideLiar(myDice, prevBid, totalDice, onesWild) {
  const c = countsOf(myDice);
  const myCount = myDice.length;
  const unknownDice = Math.max(0, totalDice - myCount);

  if (!prevBid || !prevBid.qty) {
    // 起手喊自己最多的非 1 點數
    let bestFace = 2;
    let bestN = -1;
    for (let f = 2; f <= 6; f += 1) {
      const n = c[f] + (onesWild ? c[1] : 0);
      if (n > bestN) { bestN = n; bestFace = f; }
    }
    const q = Math.max(1, Math.min(totalDice, Math.max(2, bestN)));
    return {
      action: 'bid',
      qty: q,
      face: bestFace,
      quote: `😏 我先喊 ${q} 個 ${bestFace}！`
    };
  }

  const prevFace = prevBid.face;
  const prevWild = Boolean(onesWild) && prevFace !== 1;
  const myMatchPrev = c[prevFace] + (prevWild ? c[1] : 0);
  const probSingle = prevWild ? (2 / 6) : (1 / 6);
  const expectedPrev = myMatchPrev + unknownDice * probSingle;

  // 若明顯超標，果斷抓吹牛
  if (prevBid.qty >= expectedPrev + 1.35 || (prevBid.qty >= totalDice)) {
    return { action: 'call', quote: '🤨 你一定在吹牛，開盅！' };
  }
  if (prevBid.qty >= expectedPrev + 0.5 && Math.random() < 0.42) {
    return { action: 'call', quote: '🚨 我不信！開！' };
  }

  // 嘗試選一個合理加碼
  const minNext = nextMinLiarBid(prevBid, totalDice);
  const bluff = Math.random() < 0.18;
  if (bluff) {
    const face = minNext.face;
    const qty = minNext.qty;
    if (isValidLiarBid(prevBid, qty, face, totalDice)) {
      return { action: 'bid', qty, face, quote: `😎 敢不敢跟？${qty} 個 ${face}！` };
    }
  }

  // 評估最有把握的點數
  let best = null;
  let bestDiff = -999;
  for (let f = 1; f <= 6; f += 1) {
    const q = f > prevBid.face ? prevBid.qty : prevBid.qty + 1;
    if (q > totalDice) continue;
    const w = Boolean(onesWild) && f !== 1;
    const exp = c[f] + (w ? c[1] : 0) + unknownDice * (w ? 2 / 6 : 1 / 6);
    const diff = exp - q;
    if (diff > bestDiff) {
      bestDiff = diff;
      best = { qty: q, face: f };
    }
  }
  if (best && bestDiff > -1.8) {
    return {
      action: 'bid',
      qty: best.qty,
      face: best.face,
      quote: best.face === 1 && onesWild ? `⚠️ 齋局！${best.qty} 個 1！` : `😏 至少 ${best.qty} 個 ${best.face}！`
    };
  }
  return { action: 'call', quote: '🤥 喊太大啦，開！' };
}

// ════════════ 2. 骰子比大小（三骰極速 PK） ════════════
// 豹子(4) > 順子(3) > 對子(2) > 總點數(1)
export function evalHighLow(dice3) {
  const s = [...(Array.isArray(dice3) ? dice3 : [1, 1, 1])].sort((a, b) => a - b);
  const sum = s[0] + s[1] + s[2];
  if (s[0] === s[1] && s[1] === s[2]) {
    return { rank: 4, sub: [s[0], 0, 0], label: `豹子 ${s[0]}${s[1]}${s[2]}`, sum };
  }
  if (s[0] + 1 === s[1] && s[1] + 1 === s[2]) {
    return { rank: 3, sub: [s[2], 0, 0], label: `順子 ${s.join('')}`, sum };
  }
  if (s[0] === s[1] || s[1] === s[2]) {
    const pair = s[1];
    const kicker = s[0] === s[1] ? s[2] : s[0];
    return { rank: 2, sub: [pair, kicker, 0], label: `對子 ${pair}${pair}+${kicker}`, sum };
  }
  return { rank: 1, sub: [sum, s[2], s[1]], label: `${sum} 點`, sum };
}

export function compareHighLow(a, b) {
  if (a.rank !== b.rank) return a.rank - b.rank;
  for (let i = 0; i < 3; i += 1) {
    if ((a.sub[i] || 0) !== (b.sub[i] || 0)) return (a.sub[i] || 0) - (b.sub[i] || 0);
  }
  return 0;
}

// ════════════ 3. 台灣十八啦（香腸攤大碗公 4 骰） ════════════
export function evalSibala(dice4) {
  const d = [...(Array.isArray(dice4) ? dice4 : [])].sort((a, b) => a - b);
  if (d.length !== 4) return { valid: false, rank: 0, points: 0, label: '無面', leopard: false };
  const c = countsOf(d);
  const quad = [1, 2, 3, 4, 5, 6].find((f) => c[f] === 4);
  if (quad) {
    return { valid: true, rank: 2, points: 12 + quad, label: `一色豹子 (${quad}${quad}${quad}${quad})`, leopard: true };
  }
  const triple = [1, 2, 3, 4, 5, 6].find((f) => c[f] === 3);
  if (triple) {
    // 3 相同 + 1 不同：傳統香腸攤視為無面重擲
    return { valid: false, rank: 0, points: 0, label: '無面（重丟）', leopard: false };
  }
  const pairs = [1, 2, 3, 4, 5, 6].filter((f) => c[f] === 2);
  if (pairs.length === 2) {
    const high = Math.max(...pairs);
    const pts = high * 2;
    return {
      valid: true,
      rank: 1,
      points: pts,
      label: pts === 12 ? '十八啦！ (12點)' : `${pts} 點（雙對）`,
      leopard: false
    };
  }
  if (pairs.length === 1) {
    const p = pairs[0];
    const singles = d.filter((x) => x !== p);
    const pts = singles[0] + singles[1];
    return {
      valid: true,
      rank: 1,
      points: pts,
      label: pts === 12 ? '十八啦！ (12點)' : (pts === 3 ? 'BG (3點)' : `${pts} 點`),
      leopard: false
    };
  }
  return { valid: false, rank: 0, points: 0, label: '無面（重丟）', leopard: false };
}

export function compareSibala(a, b) {
  if (a.rank !== b.rank) return a.rank - b.rank;
  return a.points - b.points;
}

// ════════════ 4. 澳門骰寶（Sic Bo） ════════════
export const SICBO_SUM_ODDS = {
  4: 50, 5: 18, 6: 14, 7: 12, 8: 8, 9: 6, 10: 6,
  11: 6, 12: 6, 13: 8, 14: 12, 15: 14, 16: 18, 17: 50
};

export const SICBO_BETS = [
  { id: 'big', label: '大 11~17', odds: 1, group: 'main' },
  { id: 'small', label: '小 4~10', odds: 1, group: 'main' },
  { id: 'odd', label: '單', odds: 1, group: 'main' },
  { id: 'even', label: '雙', odds: 1, group: 'main' },
  { id: 'anyTriple', label: '任意圍骰', odds: 24, group: 'triple' },
  ...[1, 2, 3, 4, 5, 6].map((n) => ({ id: `triple_${n}`, label: `${n}${n}${n}`, odds: 150, group: 'specTriple' })),
  ...Object.keys(SICBO_SUM_ODDS).map((k) => ({ id: `sum_${k}`, label: `${k}點`, odds: SICBO_SUM_ODDS[k], group: 'sum' }))
];

export const SICBO_BET_MAP = Object.fromEntries(SICBO_BETS.map((b) => [b.id, b]));

export function evalSicBoBet(betId, dice3) {
  const def = SICBO_BET_MAP[betId];
  if (!def) return { win: false, odds: 0 };
  const s = dice3[0] + dice3[1] + dice3[2];
  const isTriple = dice3[0] === dice3[1] && dice3[1] === dice3[2];
  if (betId === 'anyTriple') return { win: isTriple, odds: def.odds };
  if (betId.startsWith('triple_')) {
    const n = Number(betId.split('_')[1]);
    return { win: isTriple && dice3[0] === n, odds: def.odds };
  }
  if (betId.startsWith('sum_')) {
    const n = Number(betId.split('_')[1]);
    return { win: s === n, odds: def.odds };
  }
  if (isTriple) return { win: false, odds: 0 }; // 圍骰通吃大小單雙
  if (betId === 'big') return { win: s >= 11 && s <= 17, odds: def.odds };
  if (betId === 'small') return { win: s >= 4 && s <= 10, odds: def.odds };
  if (betId === 'odd') return { win: s % 2 === 1, odds: def.odds };
  if (betId === 'even') return { win: s % 2 === 0, odds: def.odds };
  return { win: false, odds: 0 };
}

// ════════════ 5. 貪心骰子（Farkle） ════════════
export function scoreFarkleSelection(selectedDice) {
  const d = Array.isArray(selectedDice) ? selectedDice : [];
  if (d.length === 0) return { valid: false, score: 0, label: '請至少選 1 顆' };
  const c = countsOf(d);

  // 1~6 順子 = 1,500
  if (d.length === 6 && c[1] === 1 && c[2] === 1 && c[3] === 1 && c[4] === 1 && c[5] === 1 && c[6] === 1) {
    return { valid: true, score: 1500, label: '順子 1~6 (+1,500)' };
  }
  // 三對 = 750（含四條+對子）
  if (d.length === 6) {
    let pairUnits = 0;
    for (let f = 1; f <= 6; f += 1) {
      if (c[f] === 2) pairUnits += 1;
      else if (c[f] === 4) pairUnits += 2;
      else if (c[f] === 6) pairUnits += 3;
      else if (c[f] !== 0) { pairUnits = -1; break; }
    }
    if (pairUnits === 3) {
      return { valid: true, score: 750, label: '三對 (+750)' };
    }
  }

  let score = 0;
  const parts = [];
  for (let f = 1; f <= 6; f += 1) {
    let cnt = c[f];
    if (cnt === 0) continue;
    if (cnt >= 3) {
      const base = f === 1 ? 1000 : f * 100;
      const mult = cnt === 3 ? 1 : cnt === 4 ? 2 : cnt === 5 ? 3 : 4;
      score += base * mult;
      parts.push(`${cnt}個${f}`);
      cnt = 0;
    }
    if (cnt > 0) {
      if (f === 1) { score += cnt * 100; parts.push(`${cnt}個1`); }
      else if (f === 5) { score += cnt * 50; parts.push(`${cnt}個5`); }
      else {
        return { valid: false, score: 0, label: `無效：含非得分骰 ${f}` };
      }
    }
  }
  return { valid: score > 0, score, label: `${parts.join('+')} (+${score})` };
}

export function hasAnyFarkleScore(dice) {
  const c = countsOf(dice);
  if (c[1] > 0 || c[5] > 0) return true;
  for (let f = 1; f <= 6; f += 1) {
    if (c[f] >= 3) return true;
  }
  if (dice.length === 6) {
    if (c[1] === 1 && c[2] === 1 && c[3] === 1 && c[4] === 1 && c[5] === 1 && c[6] === 1) return true;
    let p = 0;
    for (let f = 1; f <= 6; f += 1) {
      if (c[f] === 2) p += 1;
      else if (c[f] === 4) p += 2;
    }
    if (p === 3) return true;
  }
  return false;
}

export function aiPickFarkleStep(dice, turnScore, myTotal, target = 2000) {
  const c = countsOf(dice);
  // 選取所有得分骰索引
  const full = scoreFarkleSelection(dice);
  if (full.valid) {
    return { indices: dice.map((_, i) => i), bank: myTotal + turnScore + full.score >= target };
  }
  const picks = [];
  const used = new Set();
  for (let f = 1; f <= 6; f += 1) {
    if (c[f] >= 3) {
      dice.forEach((v, i) => { if (v === f) { picks.push(i); used.add(i); } });
    }
  }
  dice.forEach((v, i) => {
    if (!used.has(i) && (v === 1 || v === 5)) picks.push(i);
  });
  const pickedVals = picks.map((i) => dice[i]);
  const res = scoreFarkleSelection(pickedVals);
  const newTurn = turnScore + res.score;
  const remain = dice.length - picks.length;
  const shouldBank = (myTotal + newTurn >= target) || remain <= 2 || newTurn >= 450;
  return { indices: picks, bank: shouldBank };
}

// ════════════ 6. 骰子梭哈（快艇對決 Dice Poker / Yacht） ════════════
export function evalDicePoker(dice5) {
  const d = [...(Array.isArray(dice5) ? dice5 : [1, 2, 3, 4, 5])].sort((a, b) => a - b);
  const c = countsOf(d);
  const sum = d.reduce((a, b) => a + b, 0);
  const groups = [1, 2, 3, 4, 5, 6]
    .filter((f) => c[f] > 0)
    .map((f) => ({ f, n: c[f] }))
    .sort((a, b) => b.n - a.n || b.f - a.f);

  const uniq = [...new Set(d)].join('');
  if (groups[0].n === 5) return { rank: 9, sub: [groups[0].f, 0, 0, 0, 0], label: '🚀 五條快艇', sum };
  if (groups[0].n === 4) return { rank: 8, sub: [groups[0].f, groups[1].f, 0, 0, 0], label: `🔥 四條 ${groups[0].f}`, sum };
  if (groups[0].n === 3 && groups[1]?.n === 2) return { rank: 7, sub: [groups[0].f, groups[1].f, 0, 0, 0], label: `🏠 葫蘆 ${groups[0].f}/${groups[1].f}`, sum };
  if (uniq === '12345' || uniq === '23456') return { rank: 6, sub: [d[4], 0, 0, 0, 0], label: `🌈 大順 ${uniq}`, sum };
  if (uniq.includes('1234') || uniq.includes('2345') || uniq.includes('3456')) {
    const hi = uniq.includes('3456') ? 6 : uniq.includes('2345') ? 5 : 4;
    return { rank: 5, sub: [hi, 0, 0, 0, 0], label: '✨ 小順', sum };
  }
  if (groups[0].n === 3) return { rank: 4, sub: [groups[0].f, groups[1].f, groups[2]?.f || 0, 0, 0], label: `三條 ${groups[0].f}`, sum };
  if (groups[0].n === 2 && groups[1]?.n === 2) {
    return { rank: 3, sub: [groups[0].f, groups[1].f, groups[2]?.f || 0, 0, 0], label: `兩對 ${groups[0].f}/${groups[1].f}`, sum };
  }
  if (groups[0].n === 2) {
    return { rank: 2, sub: [groups[0].f, groups[1]?.f || 0, groups[2]?.f || 0, groups[3]?.f || 0, 0], label: `一對 ${groups[0].f}`, sum };
  }
  return { rank: 1, sub: [sum, d[4], d[3], d[2], d[1]], label: `散牌 (${sum}點)`, sum };
}

export function compareDicePoker(a, b) {
  if (a.rank !== b.rank) return a.rank - b.rank;
  for (let i = 0; i < 5; i += 1) {
    if ((a.sub[i] || 0) !== (b.sub[i] || 0)) return (a.sub[i] || 0) - (b.sub[i] || 0);
  }
  return a.sum - b.sum;
}

export function aiPickPokerLocks(dice5) {
  const ev = evalDicePoker(dice5);
  if (ev.rank >= 6) return [true, true, true, true, true];
  const c = countsOf(dice5);
  const locks = dice5.map((v) => c[v] >= 2);
  if (!locks.some(Boolean)) {
    const maxV = Math.max(...dice5);
    const idx = dice5.indexOf(maxV);
    if (idx >= 0) locks[idx] = true;
  }
  return locks;
}
