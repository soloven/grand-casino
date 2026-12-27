// 台灣標準大老二牌型判斷與合法組合搜尋
// 點數: 3(0)..10(7), J(8), Q(9), K(10), A(11), 2(12)
// 花色: ♣(0) < ♦(1) < ♥(2) < ♠(3)

export const BT_SUITS = [
  { id: 'C', sym: '♣', val: 0, red: false },
  { id: 'D', sym: '♦', val: 1, red: true },
  { id: 'H', sym: '♥', val: 2, red: true },
  { id: 'S', sym: '♠', val: 3, red: false }
];
export const BT_RANKS = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];

// 5 張順子的標準點數序列（含台灣常見 A-2-3-4-5 與 2-3-4-5-6）
const STRAIGHT_SEQS = [
  { seq: [0, 1, 2, 3, 4], key: 4, highSuitIdx: 4 },      // 3-4-5-6-7
  { seq: [1, 2, 3, 4, 5], key: 5, highSuitIdx: 4 },      // 4-5-6-7-8
  { seq: [2, 3, 4, 5, 6], key: 6, highSuitIdx: 4 },      // 5-6-7-8-9
  { seq: [3, 4, 5, 6, 7], key: 7, highSuitIdx: 4 },      // 6-7-8-9-10
  { seq: [4, 5, 6, 7, 8], key: 8, highSuitIdx: 4 },      // 7-8-9-10-J
  { seq: [5, 6, 7, 8, 9], key: 9, highSuitIdx: 4 },      // 8-9-10-J-Q
  { seq: [6, 7, 8, 9, 10], key: 10, highSuitIdx: 4 },    // 9-10-J-Q-K
  { seq: [7, 8, 9, 10, 11], key: 11, highSuitIdx: 4 },   // 10-J-Q-K-A
  { seq: [0, 1, 2, 11, 12], key: 12, highSuitIdx: 4 },   // A-2-3-4-5 (2 最大)
  { seq: [0, 1, 2, 3, 12], key: 13, highSuitIdx: 4 }     // 2-3-4-5-6 (2 最大)
];

export function cardPower(c) {
  return c.rankVal * 4 + c.suitVal;
}

export function makeShuffledDeck() {
  const deck = [];
  for (const s of BT_SUITS) {
    for (let r = 0; r < BT_RANKS.length; r += 1) {
      deck.push({
        id: `${s.id}${BT_RANKS[r]}`,
        suit: s.id,
        sym: s.sym,
        suitVal: s.val,
        red: s.red,
        rank: BT_RANKS[r],
        rankVal: r
      });
    }
  }
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

export function sortCards(cards) {
  return cards.sort((a, b) => cardPower(a) - cardPower(b));
}

function detectStraight(sorted5) {
  const rv = sorted5.map((c) => c.rankVal).sort((a, b) => a - b);
  for (const st of STRAIGHT_SEQS) {
    let ok = true;
    for (let i = 0; i < 5; i += 1) {
      if (rv[i] !== st.seq[i]) { ok = false; break; }
    }
    if (ok) {
      const highCard = sorted5[sorted5.length - 1];
      return { key: st.key * 4 + highCard.suitVal };
    }
  }
  return null;
}

export function evaluateCombo(rawCards) {
  const n = rawCards.length;
  if (n === 0) return null;
  const cards = sortCards([...rawCards]);

  if (n === 1) {
    return { type: 'single', monster: 0, label: `單張 ${cards[0].sym}${cards[0].rank}`, power: cardPower(cards[0]), len: 1, cards };
  }
  if (n === 2) {
    if (cards[0].rankVal !== cards[1].rankVal) return null;
    return { type: 'pair', monster: 0, label: `對子 ${cards[0].rank}`, power: cardPower(cards[1]), len: 2, cards };
  }
  if (n === 5) {
    const sameSuit = cards.every((c) => c.suitVal === cards[0].suitVal);
    const straightInfo = detectStraight(cards);
    const counts = new Map();
    for (const c of cards) counts.set(c.rankVal, (counts.get(c.rankVal) || 0) + 1);
    const groups = Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || b[0] - a[0]);

    if (straightInfo && sameSuit) {
      return { type: 'sf', monster: 2, label: '🌟 同花順！', power: straightInfo.key, len: 5, cards };
    }
    if (groups[0][1] === 4) {
      return { type: 'quad', monster: 1, label: `💥 鐵支 ${BT_RANKS[groups[0][0]]}`, power: groups[0][0] * 4, len: 5, cards };
    }
    if (groups[0][1] === 3 && groups[1][1] === 2) {
      return { type: 'fh', monster: 0, label: `葫蘆 ${BT_RANKS[groups[0][0]]}`, power: groups[0][0] * 4, len: 5, cards };
    }
    if (straightInfo) {
      return { type: 'straight', monster: 0, label: '順子', power: straightInfo.key, len: 5, cards };
    }
  }
  return null;
}

export function canBeat(combo, lastPlay) {
  if (!combo) return false;
  if (!lastPlay) return true;
  if (combo.monster > lastPlay.monster) return true;
  if (combo.monster < lastPlay.monster) return false;
  if (combo.type !== lastPlay.type) return false;
  return combo.power > lastPlay.power;
}

export function findBeatingCombos(hand, lastPlay, mustIncludeId = null) {
  const sorted = sortCards([...hand]);
  const out = [];
  const pushIfValid = (combo) => {
    if (!combo) return;
    if (mustIncludeId && !combo.cards.some((c) => c.id === mustIncludeId)) return;
    if (canBeat(combo, lastPlay)) out.push(combo);
  };

  // 單張
  if (!lastPlay || lastPlay.type === 'single') {
    for (const c of sorted) pushIfValid(evaluateCombo([c]));
  }

  // 對子
  const byRank = new Map();
  for (const c of sorted) {
    if (!byRank.has(c.rankVal)) byRank.set(c.rankVal, []);
    byRank.get(c.rankVal).push(c);
  }
  if (!lastPlay || lastPlay.type === 'pair') {
    for (const grp of byRank.values()) {
      for (let i = 0; i < grp.length; i += 1) {
        for (let j = i + 1; j < grp.length; j += 1) {
          pushIfValid(evaluateCombo([grp[i], grp[j]]));
        }
      }
    }
  }

  // 5 張牌型（順子 / 同花順 / 葫蘆 / 鐵支）
  if (sorted.length >= 5) {
    const triples = [];
    const pairs = [];
    const quads = [];
    for (const grp of byRank.values()) {
      if (grp.length >= 4) quads.push(grp);
      if (grp.length >= 3) triples.push(grp);
      if (grp.length >= 2) pairs.push(grp);
    }

    // 葫蘆（只取代表組合防止爆量）
    if (!lastPlay || lastPlay.type === 'fh') {
      for (const t of triples) {
        for (const p of pairs) {
          if (p[0].rankVal === t[0].rankVal) continue;
          pushIfValid(evaluateCombo([t[0], t[1], t[2], p[0], p[1]]));
        }
      }
    }

    // 鐵支（怪物牌隨時可壓一般牌型）
    for (const q of quads) {
      const kicker = sorted.find((c) => c.rankVal !== q[0].rankVal);
      if (kicker) pushIfValid(evaluateCombo([q[0], q[1], q[2], q[3], kicker]));
    }

    // 順子與同花順
    for (const st of STRAIGHT_SEQS) {
      const buckets = st.seq.map((rv) => byRank.get(rv) || []);
      if (buckets.some((b) => b.length === 0)) continue;
      // 一般順子（取每檔最小張）
      if (!lastPlay || lastPlay.type === 'straight') {
        const combo = evaluateCombo([buckets[0][0], buckets[1][0], buckets[2][0], buckets[3][0], buckets[4][0]]);
        pushIfValid(combo);
        // 再試一組最大高牌花色（為了能壓同點數順子）
        const highB = buckets[4];
        if (highB.length > 1) {
          pushIfValid(evaluateCombo([buckets[0][0], buckets[1][0], buckets[2][0], buckets[3][0], highB[highB.length - 1]]));
        }
      }
      // 同花順（怪物牌隨時可壓）
      for (let sv = 0; sv < 4; sv += 1) {
        const sfCards = buckets.map((b) => b.find((c) => c.suitVal === sv));
        if (sfCards.every(Boolean)) {
          pushIfValid(evaluateCombo(sfCards));
        }
      }
    }
  }

  out.sort((a, b) => (a.monster - b.monster) || (b.len - a.len) || (a.power - b.power));
  return out;
}
