export const AI_PROFILES = [
  { id: 'macau', name: '澳門小開', icon: '🤵', title: '濠江大少' },
  { id: 'night', name: '夜市雀神', icon: '🀄', title: '逢甲扛霸子' },
  { id: 'jiufen', name: '九份千金', icon: '💎', title: '山城名媛' },
  { id: 'street', name: '街頭賭聖', icon: '🃏', title: '暗巷牌王' },
  { id: 'granny', name: '阿嬤牌咖', icon: '👵', title: '摸牌如神' }
];

export const AI_BANKROLL_OPTIONS = [3000, 5000, 10000, 20000];
export const DEFAULT_AI_BANKROLL = 5000;

export function getProfileByIndex(idx = 0) {
  const len = AI_PROFILES.length;
  const safe = ((Math.floor(Number(idx) || 0) % len) + len) % len;
  return AI_PROFILES[safe];
}

export function pickOpponents(count, initialCash = DEFAULT_AI_BANKROLL, startOffset = 0) {
  const cash = Math.max(0, Math.round(Number(initialCash) || DEFAULT_AI_BANKROLL));
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const prof = getProfileByIndex(startOffset + i);
    out.push({
      id: prof.id,
      name: prof.name,
      icon: prof.icon,
      title: prof.title,
      chips: cash,
      initialChips: cash,
      bankrupt: false,
      justBankrupted: false,
      lastDelta: 0
    });
  }
  return out;
}

export function chargeAi(ai, amount) {
  if (!ai) return { paid: 0, drained: true };
  const target = Math.max(0, Math.round(Number(amount) || 0));
  const cur = Math.max(0, Math.round(Number(ai.chips) || 0));
  const paid = Math.min(cur, target);
  ai.chips = Math.max(0, cur - paid);
  return { paid, drained: paid < target || ai.chips <= 0 };
}

export function creditAi(ai, amount) {
  if (!ai) return 0;
  const add = Math.max(0, Math.round(Number(amount) || 0));
  ai.chips = Math.max(0, Math.round(Number(ai.chips) || 0) + add);
  return add;
}

export function checkBankrupt(ai, minAnte = 1) {
  if (!ai || ai.bankrupt) return false;
  const threshold = Math.max(1, Math.round(Number(minAnte) || 1));
  if (ai.chips <= 0 || ai.chips < threshold) {
    ai.bankrupt = true;
    ai.justBankrupted = true;
    return true;
  }
  return false;
}

export function clearRoundFlags(ais = []) {
  for (const ai of ais) {
    if (!ai) continue;
    ai.justBankrupted = false;
    ai.lastDelta = 0;
  }
}

export function simulateTournamentRound(tableAis = [], betUnit = 100, minKeep = 1) {
  const newlyBankrupt = [];
  clearRoundFlags(tableAis);
  for (const ai of tableAis) {
    if (!ai || ai.bankrupt) continue;
    const { paid } = chargeAi(ai, betUnit);
    if (paid <= 0) {
      if (checkBankrupt(ai, minKeep)) newlyBankrupt.push(ai);
      continue;
    }
    const r = Math.random();
    let mult = 0;
    if (r < 0.56) mult = 0;
    else if (r < 0.80) mult = 1.2 + Math.random() * 0.8;
    else if (r < 0.94) mult = 2.5 + Math.random() * 1.5;
    else mult = 6 + Math.random() * 4;
    const won = Math.round(paid * mult);
    creditAi(ai, won);
    ai.lastDelta = won - paid;
    if (checkBankrupt(ai, minKeep)) {
      newlyBankrupt.push(ai);
    }
  }
  const allBankrupt = tableAis.length > 0 && tableAis.every((a) => a.bankrupt);
  return { newlyBankrupt, allBankrupt };
}
