export const RELICS = [
  // 保留原本 8 種遺物
  { id: 'dumpling', icon: '🥟', name: '金餃子護符', desc: '最大 HP +25 並立即回復 25 HP', rarity: 'common', price: 180 },
  { id: 'cufflink', icon: '🃏', name: '千王袖扣', desc: '21 點蓄力傷害額外 +8', rarity: 'common', price: 200 },
  { id: 'dice', icon: '🎲', name: '灌鉛骰子', desc: '豪賭一擲每顆骰子保底 +1（最高 6）', rarity: 'rare', price: 320 },
  { id: 'wheel', icon: '🎰', name: '幸運轉輪', desc: '拉霸斬擊出現百搭🃏的機率提高', rarity: 'rare', price: 300 },
  { id: 'vest', icon: '🛡️', name: '籌碼防彈衣', desc: '每回合結束自動獲得 +6 護盾', rarity: 'common', price: 210 },
  { id: 'soul', icon: '🔥', name: '梭哈之魂', desc: '所有攻擊傷害永久 +15%', rarity: 'rare', price: 360 },
  { id: 'god', icon: '💎', name: '財神加持', desc: '戰鬥籌碼獎勵永久 +30%', rarity: 'rare', price: 340 },
  { id: 'gloves', icon: '⚡', name: '連擊手套', desc: '拉霸斬擊基礎傷害每層 +5', rarity: 'common', price: 190 },
  // 新增 4 種爬塔專屬遺物
  { id: 'vip_card', icon: '🎫', name: '黑市 VIP 卡', desc: '黑市商店全部商品與服務享 75 折', rarity: 'rare', price: 380 },
  { id: 'regular', icon: '🍜', name: '夜市常客', desc: '補血攤回復比例從 40% 提升至 65%', rarity: 'common', price: 160 },
  { id: 'magnet', icon: '🧲', name: '籌碼吸鐵', desc: '每場戰鬥額外多賺 50 籌碼', rarity: 'common', price: 170 },
  { id: 'first_strike', icon: '🔰', name: '先手必勝', desc: '每場戰鬥第 1 回合獲得 12 點護盾', rarity: 'common', price: 180 }
];

export const RELIC_MAP = Object.fromEntries(RELICS.map((r) => [r.id, r]));

export const ITEMS = [
  { id: 'heal_dumpling', icon: '🥟', name: '急救金餃子', desc: '立即回復 35 HP（不消耗回合）', price: 120 },
  { id: 'sleeve_ace', icon: '🃏', name: '藏在袖口的 A', desc: '下次 21 點蓄力直接湊成 21 點必殺', price: 180 },
  { id: 'magnet_dice', icon: '🎲', name: '磁鐵灌鉛骰', desc: '下次豪賭一擲必出雙 6 滿點重擊', price: 160 },
  { id: 'blast_shield', icon: '🛡️', name: '籌碼防爆盾', desc: '立即獲得 25 點護盾（不消耗回合）', price: 120 }
];

export const ITEM_MAP = Object.fromEntries(ITEMS.map((i) => [i.id, i]));

export const NODE_META = {
  battle: { icon: '⚔️', label: '戰鬥', color: '#f43f5e' },
  elite: { icon: '💀', label: '精英', color: '#a855f7' },
  event: { icon: '❓', label: '事件', color: '#38bdf8' },
  shop: { icon: '🏪', label: '黑市', color: '#f59e0b' },
  rest: { icon: '🥟', label: '補血攤', color: '#10b981' },
  boss: { icon: '👑', label: '賭神', color: '#eab308' }
};

const NORMAL_ENEMIES = [
  { name: '夜市守門人', icon: '🥟', hp: 72, atk: 11, reward: 220 },
  { name: '麻仔台惡霸', icon: '🍎', hp: 96, atk: 14, reward: 280 },
  { name: '骰盅賭徒', icon: '🎲', hp: 112, atk: 15, reward: 320 },
  { name: '撲克千王', icon: '🃏', hp: 128, atk: 17, reward: 360 },
  { name: '雀聖徒弟', icon: '🀄', hp: 142, atk: 18, reward: 400 }
];

const ELITE_ENEMIES = [
  { name: '黃金骰王', icon: '💎', hp: 185, atk: 21, reward: 720 },
  { name: '暗巷千王', icon: '🎭', hp: 205, atk: 22, reward: 800 },
  { name: '霓虹雀聖', icon: '🀄', hp: 220, atk: 23, reward: 860 }
];

export function rollNextIntent(enemy) {
  if (!enemy) return { type: 'atk', value: 12, label: '⚔️ 12' };
  const phase2 = enemy.kind === 'boss' && enemy.hp <= enemy.maxHp * 0.5;
  const r = Math.random();

  if (enemy.kind === 'boss') {
    if (r < 0.25) {
      const sh = phase2 ? 28 : 22;
      return { type: 'shield', value: sh, label: `🛡️ +${sh}盾` };
    }
    if (r < 0.55) {
      const dmg = Math.round(enemy.atk * (phase2 ? 1.75 : 1.55));
      return { type: 'heavy', value: dmg, label: `🔥 重擊 ${dmg}` };
    }
    if (phase2 && r < 0.78) {
      const dmg = Math.round(enemy.atk * 0.72);
      return { type: 'double', value: dmg, label: `⚡ 連擊 ${dmg}×2` };
    }
    const dmg = phase2 ? Math.round(enemy.atk * 1.15) : enemy.atk;
    return { type: 'atk', value: dmg, label: `⚔️ ${dmg}` };
  }

  if (enemy.kind === 'elite') {
    if (r < 0.28) {
      return { type: 'shield', value: 16, label: '🛡️ +16盾' };
    }
    if (r < 0.58) {
      const dmg = Math.round(enemy.atk * 1.4);
      return { type: 'heavy', value: dmg, label: `🔥 蓄擊 ${dmg}` };
    }
    return { type: 'atk', value: enemy.atk, label: `⚔️ ${enemy.atk}` };
  }

  return { type: 'atk', value: enemy.atk, label: `⚔️ ${enemy.atk}` };
}

export function createEnemy(nodeType, floor = 1, loop = 1) {
  const loopScale = 1 + (loop - 1) * 0.42;
  const rewardMult = Math.pow(1.5, loop - 1);
  const floorScale = 1 + (floor - 1) * 0.1;

  if (nodeType === 'boss') {
    const hp = Math.round(330 * loopScale);
    const atk = Math.round(25 * loopScale);
    const reward = Math.round(3500 * rewardMult);
    const enemy = {
      kind: 'boss',
      name: loop > 1 ? `輪迴 ${loop} · 覺醒地下城賭神` : '地下城賭神',
      icon: '👑',
      hp,
      maxHp: hp,
      shield: 0,
      atk,
      reward,
      stunned: false,
      enraged: false
    };
    enemy.intent = rollNextIntent(enemy);
    return enemy;
  }

  if (nodeType === 'elite') {
    const base = ELITE_ENEMIES[Math.floor(Math.random() * ELITE_ENEMIES.length)];
    const hp = Math.round(base.hp * (0.88 + floor * 0.06) * loopScale);
    const atk = Math.round(base.atk * loopScale);
    const reward = Math.round(base.reward * rewardMult);
    const enemy = {
      kind: 'elite',
      name: `精英 · ${base.name}`,
      icon: base.icon,
      hp,
      maxHp: hp,
      shield: 0,
      atk,
      reward,
      stunned: false,
      enraged: false
    };
    enemy.intent = rollNextIntent(enemy);
    return enemy;
  }

  const idx = Math.min(NORMAL_ENEMIES.length - 1, Math.max(0, Math.floor((floor - 1) * 0.85 + Math.random() * 1.4)));
  const base = NORMAL_ENEMIES[idx];
  const hp = Math.round(base.hp * floorScale * loopScale);
  const atk = Math.round(base.atk * (0.94 + floor * 0.04) * loopScale);
  const reward = Math.round(base.reward * rewardMult);
  const enemy = {
    kind: 'battle',
    name: base.name,
    icon: base.icon,
    hp,
    maxHp: hp,
    shield: 0,
    atk,
    reward,
    stunned: false,
    enraged: false
  };
  enemy.intent = rollNextIntent(enemy);
  return enemy;
}

export function createEnemySquad(nodeType, floor = 1, loop = 1, count = 1) {
  const n = Math.max(1, Math.min(3, Math.floor(Number(count) || 1)));
  if (n === 1) return [createEnemy(nodeType, floor, loop)];
  const primary = createEnemy(nodeType, floor, loop);
  const hpMult = n === 2 ? 0.78 : 0.68;
  primary.hp = Math.max(15, Math.round(primary.hp * hpMult));
  primary.maxHp = primary.hp;
  primary.atk = Math.max(5, Math.round(primary.atk * (n === 2 ? 0.8 : 0.68)));
  primary.intent = rollNextIntent(primary);
  const squad = [primary];
  for (let i = 1; i < n; i += 1) {
    const ally = createEnemy('battle', floor, loop);
    const subMult = n === 2 ? 0.62 : 0.52;
    ally.hp = Math.max(15, Math.round(ally.hp * subMult));
    ally.maxHp = ally.hp;
    ally.atk = Math.max(4, Math.round(ally.atk * (n === 2 ? 0.68 : 0.56)));
    ally.intent = rollNextIntent(ally);
    squad.push(ally);
  }
  const rewardScale = n === 2 ? 1.6 : 2.3;
  squad[0].reward = Math.round(primary.reward * rewardScale);
  return squad;
}

export const EVENTS = [
  {
    id: 'alley_double',
    icon: '🎲',
    title: '地下暗巷雙倍局',
    desc: '暗巷裡的蒙面莊家亮出兩顆象牙骰子：「押注 200 籌碼，點數總和 ≥ 7 立刻贏回 500 籌碼！」',
    choices: [
      { id: 'bet', label: '🎲 押注 200 擲骰對決', sub: '≥7 贏回 +500 籌碼，否則輸掉 200', style: 'btn-gold', needChips: 200 },
      { id: 'leave', label: '🚶 謹慎離開', sub: '不承擔任何風險', style: 'btn-dark' }
    ]
  },
  {
    id: 'glowing_dumpling',
    icon: '🥟',
    title: '神秘老翁的發光餃子',
    desc: '攤位後的老翁端出兩盤餃子，一盤散發金光但燙口冒煙，另一盤溫熱香噴噴。',
    choices: [
      { id: 'rare', label: '✨ 吃下發光餃子（-15 HP）', sub: '獲得 1 件隨機稀有遺物！', style: 'btn-crimson', minHp: 16 },
      { id: 'normal', label: '🍜 免費吃普通餃子', sub: '立即回復 +15 HP', style: 'btn-emerald' }
    ]
  },
  {
    id: 'smoking_slot',
    icon: '🎰',
    title: '冒煙的舊拉霸機',
    desc: '角落有台火花滋滋作響的老拉霸機，出幣口似乎卡了一疊閃閃發光的籌碼。',
    choices: [
      { id: 'kick', label: '🦶 用力踹它一腳', sub: '50% 噴出 +450 籌碼 / 50% 被電傷 -12 HP', style: 'btn-gold' },
      { id: 'leave', label: '🚶 轉身離開', sub: '安全保守前進', style: 'btn-dark' }
    ]
  },
  {
    id: 'cheater_deal',
    icon: '🃏',
    title: '老千的交易',
    desc: '戴墨鏡的老千壓低聲音：「只要 150 籌碼，這張藏在袖口的王牌就是你的。」',
    choices: [
      { id: 'buy', label: '🃏 購買「藏在袖口的 A」（150 籌碼）', sub: '下次 21 點蓄力必成 21 點必殺！', style: 'btn-gold', needChips: 150 },
      { id: 'leave', label: '✋ 拒絕交易', sub: '省下籌碼繼續爬塔', style: 'btn-dark' }
    ]
  },
  {
    id: 'night_smith',
    icon: '🛡️',
    title: '夜市鐵匠攤',
    desc: '熱情的打鐵阿伯敲著鐵砧：「今天心情好，免費幫你升級一樣防具！」',
    choices: [
      { id: 'hp', label: '❤️ 鍛造體魄（永久最大 HP +15）', sub: '同步回復 15 HP', style: 'btn-emerald' },
      { id: 'shield', label: '🛡️ 強化護盾（下場開局 +25 盾）', sub: '輕鬆應對下場精英或戰鬥', style: 'btn-gold' }
    ]
  },
  {
    id: 'god_shrine',
    icon: '💎',
    title: '賭神神龕',
    desc: '神龕前的香爐升起彩虹煙霧，彷彿能以鮮血換取強大的賭運力量。',
    choices: [
      { id: 'sacrifice', label: '🔥 獻祭 30% 目前 HP', sub: '本輪所有攻擊傷害永久 +20%！', style: 'btn-crimson', minHp: 10 },
      { id: 'pray', label: '🙏 虔誠祈禱', sub: '立即回復 +10 HP', style: 'btn-emerald' }
    ]
  }
];

export const EVENT_MAP = Object.fromEntries(EVENTS.map((e) => [e.id, e]));
