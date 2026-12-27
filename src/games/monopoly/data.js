export const HSR_IDS = [0, 6, 13, 22]; // 台北 / 台中 / 高雄 / 花蓮
export const TUNNEL_PAIR = { 0: 25, 25: 0 }; // 國道 5 號雪山隧道（台北 ⇄ 宜蘭）
export const TUNNEL_TOLL = 180;

export const HIGHWAY_SHIELDS = [
  { label: '國1', kind: 'freeway', nx: 0.562, ny: 0.212 },
  { label: '國1', kind: 'freeway', nx: 0.422, ny: 0.428 },
  { label: '國1', kind: 'freeway', nx: 0.352, ny: 0.612 },
  { label: '國3', kind: 'freeway', nx: 0.402, ny: 0.774 },
  { label: '國5', kind: 'freeway', nx: 0.768, ny: 0.145, alwaysShow: true },
  { label: '台2', kind: 'prov', nx: 0.750, ny: 0.068 },
  { label: '台26', kind: 'prov', nx: 0.478, ny: 0.892 },
  { label: '台9', kind: 'prov', nx: 0.558, ny: 0.785 },
  { label: '台11', kind: 'prov', nx: 0.718, ny: 0.555 },
  { label: '台9', kind: 'prov', nx: 0.798, ny: 0.252 },
  { label: '中橫', kind: 'cross', nx: 0.678, ny: 0.425, alwaysShow: true }
];

export const GODS = {
  wealth: {
    id: 'wealth',
    name: '大財神',
    icon: '💰',
    good: true,
    color: '#facc15',
    quote: '今夜做夢也會笑！',
    desc: '免付過路費，收租與目的地獎金 ×2 倍'
  },
  fortune: {
    id: 'fortune',
    name: '福神',
    icon: '🍀',
    good: true,
    color: '#34d399',
    quote: '福星高照，好運連連！',
    desc: '空地／自家免費蓋屋或升級 1 層，每回合送 1 張卡'
  },
  land: {
    id: 'land',
    name: '土地公',
    icon: '⛰️',
    good: true,
    color: '#38bdf8',
    quote: '這塊地歸你管啦！',
    desc: '踩到對手地產免費徵收（Lv.3 地標改為免單）'
  },
  poverty: {
    id: 'poverty',
    name: '窮神',
    icon: '👻',
    good: false,
    color: '#a855f7',
    quote: '別想甩掉我，分我一點籌碼花花～',
    desc: '每回合偷扣 80～150 籌碼，過路費 ×1.5 倍'
  },
  badluck: {
    id: 'badluck',
    name: '衰神',
    icon: '🌩️',
    good: false,
    color: '#f43f5e',
    quote: '今天出門沒看黃曆喔！',
    desc: '事件／賭場必負面，並隨機降級 1 棟建築'
  }
};

export const GOD_IDS = Object.keys(GODS);

export const CARDS = {
  remote: {
    id: 'remote',
    name: '遙控骰子',
    icon: '🎯',
    price: 450,
    desc: '指定 1～6 點步數並即時預覽落點'
  },
  roadblock: {
    id: 'roadblock',
    name: '路障卡',
    icon: '🚧',
    price: 350,
    desc: '在前後 8 格立起路障強制攔停'
  },
  turtle: {
    id: 'turtle',
    name: '烏龜卡',
    icon: '🐢',
    price: 400,
    desc: '令自己或對手 2 回合只走 1 步'
  },
  free: {
    id: 'free',
    name: '免費卡',
    icon: '🎟️',
    price: 500,
    desc: '踩到對手地產時免付本次過路費'
  },
  buy: {
    id: 'buy',
    name: '購地卡',
    icon: '🏠',
    price: 650,
    desc: '停在對手地產時以原價強制買下'
  },
  equalize: {
    id: 'equalize',
    name: '均富卡',
    icon: '⚖️',
    price: 750,
    desc: '將雙方流動籌碼相加平均分配'
  },
  dismiss: {
    id: 'dismiss',
    name: '送神卡',
    icon: '💨',
    price: 400,
    desc: '驅逐自己壞神或送走對手好神'
  },
  stay: {
    id: 'stay',
    name: '停留卡',
    icon: '🛑',
    price: 300,
    desc: '原地停留 1 回合再觸發該格效果'
  },
  redcard: {
    id: 'redcard',
    name: '紅卡',
    icon: '🟥',
    price: 1200,
    desc: '指定 1 檔股票拉鎖漲停 +10%（上限 2 張）'
  },
  blackcard: {
    id: 'blackcard',
    name: '黑卡',
    icon: '⬛',
    price: 1400,
    desc: '指定 1 檔股票砸鎖跌停 -10%（上限 2 張）'
  }
};

export const CARD_IDS = Object.keys(CARDS);

export function randomCardId() {
  return CARD_IDS[Math.floor(Math.random() * CARD_IDS.length)];
}

export const FATE_GOOD = [
  { text: '台灣觀光局頒發振興紅包！+1,500 籌碼', delta: 1500 },
  { text: '夜市美食評比奪冠！+1,200 籌碼', delta: 1200 },
  { text: '撿到一張神祕道具卡！', giveCard: true },
  { text: '獲得貴賓免單護盾 +1！', shield: 1 },
  { text: '統一發票中大獎！+1,800 籌碼', delta: 1800 }
];

export const FATE_BAD = [
  { text: '違停被拖吊！支出 -600 籌碼', delta: -600 },
  { text: '梅雨季漏水修繕！支出 -450 籌碼', delta: -450 },
  { text: '請全團喝黑糖珍奶！支出 -380 籌碼', delta: -380 },
  { text: '遇到突發塞車，遺失 -500 籌碼', delta: -500 }
];
