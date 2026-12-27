import {
  ref,
  set,
  get,
  update,
  remove,
  onValue,
  onDisconnect,
  runTransaction
} from 'firebase/database';
import { db, isFirebaseReady } from './firebase.js';
import { onlineService } from './onlineService.js';
import { wallet } from './wallet.js';
import { fmt } from './ui.js';

const LOCAL_ROOMS_KEY = 'gc_pvp_rooms_v1';
const TAB_PID_KEY = 'gc_pvp_player_id_v1';
const STALE_ROOM_MS = 30 * 60 * 1000;

export const PVP_ANTE_OPTIONS = [100, 500, 1000, 3000];

export const AI_BACKFILL_POOL = [
  { id: 'ai_macau', nickname: '🤖 澳門小開', avatar: '😎' },
  { id: 'ai_mj', nickname: '🤖 夜市雀神', avatar: '🀄' },
  { id: 'ai_stock', nickname: '🤖 逢甲股神', avatar: '📈' },
  { id: 'ai_sanxia', nickname: '🤖 三峽賭聖', avatar: '🥟' }
];

export const PVP_CATEGORIES = [
  { id: 'turn', label: '⚔️回合', short: '回合混戰' },
  { id: 'dice', label: '🎲骰子', short: '骰子專區' },
  { id: 'tourney', label: '🏆機台', short: '機台錦標賽' },
  { id: 'strategy', label: '📈策略', short: '策略競速' },
  { id: 'xiangqi', label: '♟️象棋', short: '象棋專區' }
];

export const PVP_GAMES = [
  // 分類 A：回合制多人混戰
  {
    id: 'monopoly_pvp',
    category: 'turn',
    icon: '🏝️',
    title: '2.5D 台灣環島大富翁',
    short: '大富翁',
    desc: '2～4 人同地圖買地蓋樓、相遇對賭與 AI 補位',
    allowedCounts: [2, 4],
    defaultCount: 4,
    modeTag: '8 回合混戰'
  },
  {
    id: 'blackjack_pvp',
    category: 'turn',
    icon: '🃏',
    title: '真人 21 點同桌 PK',
    short: '21點 PK',
    desc: '2～4 人輪流要牌／停牌，同步攤牌比最接近 21 點',
    allowedCounts: [2, 4],
    defaultCount: 4,
    modeTag: '同桌比牌'
  },
  {
    id: 'mahjong_pvp',
    category: 'turn',
    icon: '🀄',
    title: '二人快速麻將 PK',
    short: '二人麻將',
    desc: '64 張精簡牌庫，吃碰槓胡 15 秒快節奏對決',
    allowedCounts: [2],
    defaultCount: 2,
    modeTag: '固定 2 人'
  },
  {
    id: 'mahjong_tw4',
    category: 'turn',
    icon: '🀄',
    title: '四人台灣麻將',
    short: '四人麻將',
    desc: '136 張正宗 16 張規則、算台結算與 AI 自動補位',
    allowedCounts: [4],
    defaultCount: 4,
    directSettle: true,
    modeTag: '4 人 16 張'
  },
  // 分類 D：🎲 骰子專區（取代原極速賭神對決）
  {
    id: 'dice_liar',
    category: 'dice',
    icon: '🤥',
    title: '吹牛（大話骰）',
    short: '吹牛',
    desc: '2～4 人藏盅心理戰、1點萬能(飛/齋)與同步抓吹牛',
    allowedCounts: [2, 4],
    defaultCount: 4,
    modeTag: '2～4 人心理'
  },
  {
    id: 'dice_highlow',
    category: 'dice',
    icon: '🎲',
    title: '骰子比大小',
    short: '比大小',
    desc: '3 顆 2明1暗、加碼 ×2、豹子＞順子＞對子',
    allowedCounts: [2, 4],
    defaultCount: 4,
    modeTag: '2～4 人極速'
  },
  {
    id: 'dice_sibala',
    category: 'dice',
    icon: '🥣',
    title: '台灣十八啦',
    short: '十八啦',
    desc: '香腸攤公雞大瓷碗甩 4 骰，一色豹子 ×2、無面重丟',
    allowedCounts: [2, 4],
    defaultCount: 4,
    modeTag: '2～4 人夜市'
  },
  {
    id: 'dice_sicbo',
    category: 'dice',
    icon: '🏮',
    title: '澳門骰寶',
    short: '澳門骰寶',
    desc: '15 秒同桌押注大小單雙、圍骰 1:24/1:150 與總和',
    allowedCounts: [2, 4],
    defaultCount: 4,
    directSettle: true,
    modeTag: '直接結算'
  },
  {
    id: 'dice_greed',
    category: 'dice',
    icon: '🔥',
    title: '貪心骰子（Farkle）',
    short: '貪心骰子',
    desc: '6 骰見好就收 vs 繼續拚，HOT DICE 爆衝搶 2,000 分',
    allowedCounts: [2, 4],
    defaultCount: 4,
    modeTag: '2～4 人搶分'
  },
  {
    id: 'dice_poker',
    category: 'dice',
    icon: '⛵',
    title: '骰子梭哈（快艇）',
    short: '骰子梭哈',
    desc: '5 骰鎖定重搖 2 次，五條快艇＞四條＞葫蘆',
    allowedCounts: [2, 4],
    defaultCount: 4,
    modeTag: '2～4 人鎖定'
  },
  // 分類 B：機台限時／限轉錦標賽
  {
    id: 'pachinko_tourney',
    category: 'tourney',
    icon: '🎯',
    title: '柏青哥・90 秒爆珠賽',
    short: '柏青哥',
    desc: '免費競賽鋼珠，90 秒比總球數與 777 大發彈幕',
    allowedCounts: [2, 4],
    defaultCount: 4,
    durationSec: 90,
    modeTag: '90 秒限時'
  },
  {
    id: 'pusher_tourney',
    category: 'tourney',
    icon: '🪙',
    title: '推幣機・90 秒狂推賽',
    short: '推幣機',
    desc: '免費競賽代幣，90 秒比落幣與 FEVER 爆幣總分',
    allowedCounts: [2, 4],
    defaultCount: 4,
    durationSec: 90,
    modeTag: '90 秒限時'
  },
  {
    id: 'pinball_tourney',
    category: 'tourney',
    icon: '🎯',
    title: '台灣彈珠台・90 秒積分賽',
    short: '彈珠台',
    desc: '免費競賽彈珠，90 秒比進洞＋小瑪莉＋①②③ 禮品',
    allowedCounts: [2, 4],
    defaultCount: 4,
    durationSec: 90,
    modeTag: '90 秒限時'
  },
  {
    id: 'slot_tourney',
    category: 'tourney',
    icon: '🎰',
    title: '餃子老虎機・10 轉爭霸',
    short: '餃子拉霸',
    desc: '每人公平 10 次免費旋轉，比總贏分排名',
    allowedCounts: [2, 4],
    defaultCount: 4,
    maxTurns: 10,
    modeTag: '10 轉爭霸'
  },
  {
    id: 'mary_tourney',
    category: 'tourney',
    icon: '🍒',
    title: '小瑪莉・10 轉爭霸',
    short: '小瑪莉',
    desc: '每人公平 10 次轉燈機會，比總彩金與射燈連送',
    allowedCounts: [2, 4],
    defaultCount: 4,
    maxTurns: 10,
    modeTag: '10 轉爭霸'
  },
  // 分類 C：特色策略多人對決
  {
    id: 'stock_pvp',
    category: 'strategy',
    icon: '📈',
    title: '紅綠股市・10 盤爭霸賽',
    short: '紅綠股市',
    desc: '全房共享 6 檔股價、2x/5x 槓桿＋紅黑卡漲跌停干擾',
    allowedCounts: [2, 4],
    defaultCount: 4,
    maxTurns: 10,
    modeTag: '10 盤共盤'
  },
  {
    id: 'tower_pvp',
    category: 'strategy',
    icon: '🗺️',
    title: '賭神之塔・3 分鐘競速',
    short: '爬塔競速',
    desc: '限時 3 分鐘搶衝 7 層 Boss，即時同步樓層與積分',
    allowedCounts: [2, 4],
    defaultCount: 4,
    durationSec: 180,
    modeTag: '3 分鐘競速'
  },
  // 分類 D：♟️ 象棋專區連線對戰
  {
    id: 'xiangqi_classic',
    category: 'xiangqi',
    icon: '♟️',
    title: '標準大盤象棋',
    short: '大盤象棋',
    desc: '9×10 完整規則、30 秒倒數、將軍提示與快捷語音',
    allowedCounts: [2],
    defaultCount: 2,
    modeTag: '2 人經典'
  },
  {
    id: 'xiangqi_banqi',
    category: 'xiangqi',
    icon: '🎴',
    title: '台灣暗棋',
    short: '台灣暗棋',
    desc: '4×8 半盤翻棋、兵吃帥、炮飛吃、連吃與 50 步判和',
    allowedCounts: [2],
    defaultCount: 2,
    modeTag: '2 人暗棋'
  },
  {
    id: 'xiangqi_mahjong',
    category: 'xiangqi',
    icon: '🀄',
    title: '象棋麻將',
    short: '象棋麻將',
    desc: '32 顆洗牌摸打，固定 4 人桌不足自動補 AI',
    allowedCounts: [4],
    defaultCount: 4,
    modeTag: '4 人補 AI'
  },
  {
    id: 'xiangqi_jieqi',
    category: 'xiangqi',
    icon: '🎭',
    title: '揭棋・盲棋大盤',
    short: '揭棋盲棋',
    desc: '暗子依原位行走落子翻開，刺激心理戰',
    allowedCounts: [2],
    defaultCount: 2,
    modeTag: '2 人盲棋'
  },
  {
    id: 'xiangqi_showdown',
    category: 'xiangqi',
    icon: '⚡',
    title: '象棋三張比大',
    short: '象棋三張',
    desc: '2～4 人看牌跟注加注，將帥至尊 30 秒開牌',
    allowedCounts: [2, 4],
    defaultCount: 4,
    modeTag: '2～4 人極速'
  }
];

export const PVP_GAME_MAP = Object.fromEntries(PVP_GAMES.map((g) => [g.id, g]));

// ── 本機降級 BroadcastChannel 與 UID（確保同瀏覽器雙分頁也能彼此當成不同真人） ──
let bc = null;
try {
  if (typeof BroadcastChannel !== 'undefined') {
    bc = new BroadcastChannel('gc_pvp_rooms_v1');
  }
} catch {}

const localSubs = new Set();
const localRoomSubs = new Map();

function getTabSessionSuffix() {
  try {
    let tid = sessionStorage.getItem(TAB_PID_KEY);
    if (!tid) {
      tid = Math.random().toString(36).slice(2, 8);
      sessionStorage.setItem(TAB_PID_KEY, tid);
    }
    return tid;
  } catch {
    return Math.random().toString(36).slice(2, 8);
  }
}

const myTabSuffix = getTabSessionSuffix();
let cachedMyUid = null;

function getMyUid() {
  if (cachedMyUid) return cachedMyUid;
  try {
    const saved = sessionStorage.getItem('gc_pvp_stable_uid_v1');
    if (saved) {
      cachedMyUid = saved;
      return cachedMyUid;
    }
  } catch {}
  const onlineUid = onlineService.getState().uid;
  const base = onlineUid ? onlineUid.slice(0, 12) : 'p';
  cachedMyUid = `${base}_${myTabSuffix}`;
  try { sessionStorage.setItem('gc_pvp_stable_uid_v1', cachedMyUid); } catch {}
  return cachedMyUid;
}

function getMyProfile() {
  const p = onlineService.getState().profile;
  return {
    nickname: p?.nickname || '賭神玩家',
    avatar: p?.avatar || '😎'
  };
}

function isUsingFirebase() {
  return Boolean(isFirebaseReady && db && onlineService.getState().status === 'online');
}

function readLocalRooms() {
  try {
    const raw = localStorage.getItem(LOCAL_ROOMS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeLocalRooms(map, changedCode = null) {
  try {
    localStorage.setItem(LOCAL_ROOMS_KEY, JSON.stringify(map));
  } catch {}
  try {
    bc?.postMessage({ code: changedCode, ts: Date.now() });
  } catch {}
  notifyLocalSubs(changedCode);
}

function notifyLocalSubs(changedCode = null) {
  const map = readLocalRooms();
  localSubs.forEach((fn) => {
    try { fn(filterOpenRooms(map)); } catch {}
  });
  if (changedCode) {
    const set = localRoomSubs.get(changedCode);
    if (set) {
      set.forEach((fn) => {
        try { fn(map[changedCode] || null); } catch {}
      });
    }
  } else {
    localRoomSubs.forEach((set, code) => {
      set.forEach((fn) => {
        try { fn(map[code] || null); } catch {}
      });
    });
  }
}

if (bc) {
  bc.addEventListener('message', (e) => {
    notifyLocalSubs(e?.data?.code || null);
  });
}
window.addEventListener('storage', (e) => {
  if (e.key === LOCAL_ROOMS_KEY) notifyLocalSubs();
});

function filterOpenRooms(rawMap) {
  const now = Date.now();
  return Object.values(rawMap || {})
    .filter((r) => r && r.code && !r.isPrivate && r.status === 'waiting' && (now - (r.createdAt || now)) < STALE_ROOM_MS)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

function getSeatsArray(room) {
  const max = Number(room?.maxPlayers) || 2;
  const map = room?.seats || {};
  const arr = [];
  for (let i = 0; i < max; i += 1) {
    arr.push(map[`seat${i}`] || null);
  }
  return arr;
}

function getHumanSeats(room) {
  return getSeatsArray(room).filter((s) => s && !s.isAI);
}

function findMySeatId(room) {
  const myId = getMyUid();
  const seats = room?.seats || {};
  for (const [k, v] of Object.entries(seats)) {
    if (v && v.uid === myId) return k;
  }
  return null;
}

function pickUnusedAi(room) {
  const used = new Set(getSeatsArray(room).filter(Boolean).map((s) => s.uid));
  for (const ai of AI_BACKFILL_POOL) {
    if (!used.has(ai.id)) return ai;
  }
  const idx = Math.floor(Math.random() * AI_BACKFILL_POOL.length);
  return {
    id: `ai_${Math.random().toString(36).slice(2, 6)}`,
    nickname: AI_BACKFILL_POOL[idx].nickname,
    avatar: AI_BACKFILL_POOL[idx].avatar
  };
}

function makeRoomCode() {
  return String(1000 + Math.floor(Math.random() * 9000));
}

export function getPrizeSplitText(maxPlayers, ante) {
  const pot = maxPlayers * ante;
  if (maxPlayers === 2) {
    return `總獎池 $${fmt(pot)} · 冠軍獨得 100% ($${fmt(pot)})`;
  }
  const first = Math.round(pot * 0.7);
  const second = pot - first;
  return `總獎池 $${fmt(pot)} · 冠軍 70% ($${fmt(first)}) / 亞軍 30% ($${fmt(second)})`;
}

// ── 房間 CRUD ──
async function createRoom({ gameId, maxPlayers = 4, ante = 500, autoFillAI = true, twStake = null, isPrivate = false } = {}) {
  const gDef = PVP_GAME_MAP[gameId];
  if (!gDef) return { ok: false, error: '無效的對戰遊戲模式' };
  const safeMax = gDef.allowedCounts.includes(Number(maxPlayers)) ? Number(maxPlayers) : gDef.defaultCount;
  const safeTwStake = gDef.directSettle
    ? {
      id: twStake?.id || 'mid',
      base: Math.max(50, Math.floor(Number(twStake?.base) || 300)),
      tai: Math.max(10, Math.floor(Number(twStake?.tai) || 100))
    }
    : null;
  const safeAnte = safeTwStake ? safeTwStake.base : Math.max(100, Math.floor(Number(ante) || 500));
  const minCheck = safeTwStake ? (safeTwStake.base + safeTwStake.tai * 3) : safeAnte;
  if (!wallet.canAfford(minCheck)) {
    return { ok: false, error: `籌碼不足，至少需要 $${fmt(minCheck)}` };
  }

  const myUid = getMyUid();
  const prof = getMyProfile();
  let code = makeRoomCode();

  if (isUsingFirebase()) {
    try {
      for (let i = 0; i < 4; i += 1) {
        const snap = await get(ref(db, `rooms/${code}`));
        if (!snap.exists()) break;
        code = makeRoomCode();
      }
      const room = {
        code,
        gameId,
        maxPlayers: safeMax,
        ante: safeAnte,
        twStake: safeTwStake,
        isPrivate: Boolean(isPrivate),
        autoFillAI: Boolean(autoFillAI),
        hostUid: myUid,
        status: 'waiting',
        roundSeq: 1,
        potTotal: safeMax * safeAnte,
        createdAt: Date.now(),
        startedAt: 0,
        endedAt: 0,
        seats: {
          seat0: {
            uid: myUid,
            nickname: prof.nickname,
            avatar: prof.avatar,
            isAI: false,
            ready: true,
            connected: true,
            score: 0,
            floor: 1,
            spins: 0,
            done: false
          }
        },
        feed: {},
        gameState: null,
        result: null
      };
      await set(ref(db, `rooms/${code}`), room);
      try { onDisconnect(ref(db, `rooms/${code}/seats/seat0/connected`)).set(false).catch(() => {}); } catch {}
      return { ok: true, code, room };
    } catch {
      // Fallback to local
    }
  }

  const map = readLocalRooms();
  while (map[code]) code = makeRoomCode();
  const room = {
    code,
    gameId,
    maxPlayers: safeMax,
    ante: safeAnte,
    twStake: safeTwStake,
    isPrivate: Boolean(isPrivate),
    autoFillAI: Boolean(autoFillAI),
    hostUid: myUid,
    status: 'waiting',
    roundSeq: 1,
    potTotal: safeMax * safeAnte,
    createdAt: Date.now(),
    startedAt: 0,
    endedAt: 0,
    seats: {
      seat0: {
        uid: myUid,
        nickname: prof.nickname,
        avatar: prof.avatar,
        isAI: false,
        ready: true,
        connected: true,
        score: 0,
        floor: 1,
        spins: 0,
        done: false
      }
    },
    feed: {},
    gameState: null,
    result: null
  };
  map[code] = room;
  writeLocalRooms(map, code);
  return { ok: true, code, room };
}

async function joinRoom(rawCode) {
  const code = String(rawCode || '').trim();
  if (!/^\d{4}$/.test(code)) return { ok: false, error: '請輸入 4 位數字房號' };
  const myUid = getMyUid();
  const prof = getMyProfile();

  const applyJoin = (room) => {
    if (!room) return { ok: false, error: `找不到房號 #${code}` };
    const already = findMySeatId(room);
    if (already) return { ok: true, code, room };
    if (room.status !== 'waiting') return { ok: false, error: '該房間已在對戰中，請加入其他房間' };
    if (!wallet.canAfford(room.ante)) {
      return { ok: false, error: `籌碼不足以支付底注 $${fmt(room.ante)}` };
    }
    const max = Number(room.maxPlayers) || 2;
    const seats = room.seats || {};
    let targetSeat = null;
    for (let i = 0; i < max; i += 1) {
      if (!seats[`seat${i}`]) { targetSeat = `seat${i}`; break; }
    }
    // 若空位已先被 AI 手動填入，允許真人頂替 AI
    if (!targetSeat) {
      for (let i = 0; i < max; i += 1) {
        if (seats[`seat${i}`]?.isAI) { targetSeat = `seat${i}`; break; }
      }
    }
    if (!targetSeat) return { ok: false, error: '房間已客滿' };
    const seatData = {
      uid: myUid,
      nickname: prof.nickname,
      avatar: prof.avatar,
      isAI: false,
      ready: false,
      connected: true,
      score: 0,
      floor: 1,
      spins: 0,
      done: false
    };
    return { ok: true, code, targetSeat, seatData };
  };

  if (isUsingFirebase()) {
    try {
      const snap = await get(ref(db, `rooms/${code}`));
      if (!snap.exists()) return { ok: false, error: `找不到房號 #${code}` };
      const res = applyJoin(snap.val());
      if (!res.ok) return res;
      if (res.targetSeat) {
        await set(ref(db, `rooms/${code}/seats/${res.targetSeat}`), res.seatData);
        try { onDisconnect(ref(db, `rooms/${code}/seats/${res.targetSeat}/connected`)).set(false).catch(() => {}); } catch {}
      }
      return { ok: true, code };
    } catch {
      // Fallback
    }
  }

  const map = readLocalRooms();
  const res = applyJoin(map[code]);
  if (!res.ok) return res;
  if (res.targetSeat) {
    if (!map[code].seats) map[code].seats = {};
    map[code].seats[res.targetSeat] = res.seatData;
    writeLocalRooms(map, code);
  }
  return { ok: true, code };
}

async function leaveRoom(code) {
  if (!code) return;
  const myUid = getMyUid();

  if (isUsingFirebase()) {
    try {
      const snap = await get(ref(db, `rooms/${code}`));
      if (!snap.exists()) return;
      const room = snap.val();
      const seatId = findMySeatId(room);
      if (!seatId) return;
      if (room.status === 'waiting') {
        const remainingHumans = getHumanSeats(room).filter((s) => s.uid !== myUid);
        if (remainingHumans.length === 0) {
          await remove(ref(db, `rooms/${code}`));
        } else {
          await remove(ref(db, `rooms/${code}/seats/${seatId}`));
          if (room.hostUid === myUid) {
            await update(ref(db, `rooms/${code}`), { hostUid: remainingHumans[0].uid });
          }
        }
      } else {
        await update(ref(db, `rooms/${code}/seats/${seatId}`), { connected: false });
      }
      return;
    } catch {}
  }

  const map = readLocalRooms();
  const room = map[code];
  if (!room) return;
  const seatId = findMySeatId(room);
  if (!seatId) return;
  if (room.status === 'waiting') {
    const remainingHumans = getHumanSeats(room).filter((s) => s.uid !== myUid);
    if (remainingHumans.length === 0) {
      delete map[code];
    } else {
      delete room.seats[seatId];
      if (room.hostUid === myUid) room.hostUid = remainingHumans[0].uid;
    }
  } else {
    room.seats[seatId].connected = false;
  }
  writeLocalRooms(map, code);
}

async function toggleReady(code) {
  const myUid = getMyUid();
  if (isUsingFirebase()) {
    try {
      const snap = await get(ref(db, `rooms/${code}`));
      if (!snap.exists()) return;
      const room = snap.val();
      const seatId = findMySeatId(room);
      if (!seatId) return;
      const next = !Boolean(room.seats[seatId]?.ready);
      await update(ref(db, `rooms/${code}/seats/${seatId}`), { ready: next });
      return;
    } catch {}
  }
  const map = readLocalRooms();
  const room = map[code];
  if (!room) return;
  const seatId = findMySeatId(room);
  if (!seatId) return;
  room.seats[seatId].ready = !room.seats[seatId].ready;
  writeLocalRooms(map, code);
}

async function toggleAutoFillAI(code) {
  if (isUsingFirebase()) {
    try {
      const snap = await get(ref(db, `rooms/${code}`));
      if (!snap.exists()) return;
      const room = snap.val();
      await update(ref(db, `rooms/${code}`), { autoFillAI: !room.autoFillAI });
      return;
    } catch {}
  }
  const map = readLocalRooms();
  if (!map[code]) return;
  map[code].autoFillAI = !map[code].autoFillAI;
  writeLocalRooms(map, code);
}

async function addAiToSeat(code, seatIdx) {
  const seatKey = `seat${seatIdx}`;
  if (isUsingFirebase()) {
    try {
      const snap = await get(ref(db, `rooms/${code}`));
      if (!snap.exists()) return;
      const room = snap.val();
      if (room.seats?.[seatKey]) return;
      const ai = pickUnusedAi(room);
      await set(ref(db, `rooms/${code}/seats/${seatKey}`), {
        uid: ai.id,
        nickname: ai.nickname,
        avatar: ai.avatar,
        isAI: true,
        ready: true,
        connected: true,
        score: 0,
        floor: 1,
        spins: 0,
        done: false
      });
      return;
    } catch {}
  }
  const map = readLocalRooms();
  const room = map[code];
  if (!room) return;
  if (!room.seats) room.seats = {};
  if (room.seats[seatKey]) return;
  const ai = pickUnusedAi(room);
  room.seats[seatKey] = {
    uid: ai.id,
    nickname: ai.nickname,
    avatar: ai.avatar,
    isAI: true,
    ready: true,
    connected: true,
    score: 0,
    floor: 1,
    spins: 0,
    done: false
  };
  writeLocalRooms(map, code);
}

async function removeAiFromSeat(code, seatIdx) {
  const seatKey = `seat${seatIdx}`;
  if (isUsingFirebase()) {
    try {
      const snap = await get(ref(db, `rooms/${code}/seats/${seatKey}`));
      if (snap.exists() && snap.val()?.isAI) {
        await remove(ref(db, `rooms/${code}/seats/${seatKey}`));
      }
      return;
    } catch {}
  }
  const map = readLocalRooms();
  if (map[code]?.seats?.[seatKey]?.isAI) {
    delete map[code].seats[seatKey];
    writeLocalRooms(map, code);
  }
}

async function startRoom(code, buildInitialGameState = null) {
  const myUid = getMyUid();
  const prepareStart = (room) => {
    if (!room || room.status !== 'waiting') return { ok: false, error: '房間狀態已變更' };
    if (room.hostUid !== myUid) return { ok: false, error: '僅限房主可以開始對戰' };
    const humans = getHumanSeats(room);
    if (humans.some((s) => !s.ready)) return { ok: false, error: '還有真人玩家尚未按準備！' };
    const max = Number(room.maxPlayers) || 2;
    const seats = { ...(room.seats || {}) };
    if (room.autoFillAI) {
      const used = new Set(Object.values(seats).filter(Boolean).map((s) => s.uid));
      for (let i = 0; i < max; i += 1) {
        const key = `seat${i}`;
        if (!seats[key]) {
          let chosen = AI_BACKFILL_POOL.find((a) => !used.has(a.id));
          if (!chosen) {
            const pick = AI_BACKFILL_POOL[i % AI_BACKFILL_POOL.length];
            chosen = { id: `ai_${i}_${Date.now().toString(36).slice(-3)}`, nickname: pick.nickname, avatar: pick.avatar };
          }
          used.add(chosen.id);
          seats[key] = {
            uid: chosen.id,
            nickname: chosen.nickname,
            avatar: chosen.avatar,
            isAI: true,
            ready: true,
            connected: true,
            score: 0,
            floor: 1,
            spins: 0,
            done: false
          };
        }
      }
    }
    const activeCount = Object.values(seats).filter(Boolean).length;
    if (activeCount < 2) return { ok: false, error: '至少需要 2 位玩家（或開啟 AI 自動補位）' };
    // 重置所有座位本局分數
    Object.keys(seats).forEach((k) => {
      if (seats[k]) {
        seats[k] = { ...seats[k], score: 0, floor: 1, spins: 0, done: false, bossDefeated: false };
      }
    });
    const potTotal = max * room.ante;
    const nextRoom = {
      ...room,
      seats,
      potTotal,
      status: 'playing',
      startedAt: Date.now(),
      endedAt: 0,
      feed: {},
      result: null
    };
    nextRoom.gameState = typeof buildInitialGameState === 'function'
      ? buildInitialGameState(nextRoom)
      : null;
    return { ok: true, nextRoom };
  };

  if (isUsingFirebase()) {
    try {
      const snap = await get(ref(db, `rooms/${code}`));
      if (!snap.exists()) return { ok: false, error: '房間不存在' };
      const res = prepareStart(snap.val());
      if (!res.ok) return res;
      await set(ref(db, `rooms/${code}`), res.nextRoom);
      return { ok: true, room: res.nextRoom };
    } catch {}
  }

  const map = readLocalRooms();
  const res = prepareStart(map[code]);
  if (!res.ok) return res;
  map[code] = res.nextRoom;
  writeLocalRooms(map, code);
  return { ok: true, room: res.nextRoom };
}

async function updateGameState(code, nextOrPatch, replace = false) {
  if (isUsingFirebase()) {
    try {
      const target = ref(db, `rooms/${code}/gameState`);
      if (replace) await set(target, nextOrPatch);
      else await update(target, nextOrPatch);
      return;
    } catch {}
  }
  const map = readLocalRooms();
  if (!map[code]) return;
  map[code].gameState = replace
    ? nextOrPatch
    : { ...(map[code].gameState || {}), ...nextOrPatch };
  writeLocalRooms(map, code);
}

async function updateSeatProgress(code, seatId, patch) {
  if (!code || !seatId) return;
  if (isUsingFirebase()) {
    try {
      await update(ref(db, `rooms/${code}/seats/${seatId}`), patch);
      return;
    } catch {}
  }
  const map = readLocalRooms();
  if (!map[code]?.seats?.[seatId]) return;
  map[code].seats[seatId] = { ...map[code].seats[seatId], ...patch };
  writeLocalRooms(map, code);
}

async function updateHostPrivate(code, data) {
  if (!code) return;
  if (isUsingFirebase()) {
    try {
      await set(ref(db, `rooms/${code}/hostPrivate`), data);
      return;
    } catch {}
  }
  const map = readLocalRooms();
  if (!map[code]) return;
  map[code].hostPrivate = data;
  writeLocalRooms(map, code);
}

async function submitPlayerAction(code, action) {
  if (!code || !action) return;
  const myUid = getMyUid();
  if (isUsingFirebase()) {
    try {
      await set(ref(db, `rooms/${code}/actions/${myUid}`), action);
      return;
    } catch {}
  }
  const map = readLocalRooms();
  if (!map[code]) return;
  map[code].actions = { ...(map[code].actions || {}), [myUid]: action };
  writeLocalRooms(map, code);
}

async function pushFeed(code, text) {
  if (!code || !text) return;
  const item = { text, ts: Date.now() };
  if (isUsingFirebase()) {
    try {
      await set(ref(db, `rooms/${code}/feed/latest`), item);
      return;
    } catch {}
  }
  const map = readLocalRooms();
  if (!map[code]) return;
  map[code].feed = { ...(map[code].feed || {}), latest: item };
  writeLocalRooms(map, code);
}

async function sendQuickChat(code, text) {
  if (!code || !text) return;
  const prof = getMyProfile();
  const item = { text, sender: prof.nickname, avatar: prof.avatar, ts: Date.now() };
  if (isUsingFirebase()) {
    try {
      await set(ref(db, `rooms/${code}/feed/chat`), item);
      return;
    } catch {}
  }
  const map = readLocalRooms();
  if (!map[code]) return;
  map[code].feed = { ...(map[code].feed || {}), chat: item };
  writeLocalRooms(map, code);
}

async function finishRoom(code, rankingsInput = []) {
  const buildResult = (room) => {
    if (!room || room.status === 'finished') return null;
    const pot = Number(room.potTotal) || (Number(room.maxPlayers) || 2) * (Number(room.ante) || 0);
    const maxP = Number(room.maxPlayers) || 2;
    const sorted = [...rankingsInput].sort((a, b) => (b.score || 0) - (a.score || 0));
    const rankings = sorted.map((item, idx) => {
      const rank = idx + 1;
      let prize = 0;
      if (maxP <= 2) {
        prize = rank === 1 ? pot : 0;
      } else {
        const firstPrize = Math.round(pot * 0.7);
        const secondPrize = pot - firstPrize;
        prize = rank === 1 ? firstPrize : rank === 2 ? secondPrize : 0;
      }
      return {
        uid: item.uid,
        seatId: item.seatId || '',
        nickname: item.nickname || '玩家',
        avatar: item.avatar || '😎',
        isAI: Boolean(item.isAI),
        score: Math.round(Number(item.score) || 0),
        extra: item.extra || '',
        rank,
        prize,
        houseRetained: Boolean(item.isAI && prize > 0)
      };
    });
    return {
      roundSeq: room.roundSeq || 1,
      pot,
      rankings,
      finishedAt: Date.now()
    };
  };

  if (isUsingFirebase()) {
    try {
      const snap = await get(ref(db, `rooms/${code}`));
      if (!snap.exists()) return;
      const room = snap.val();
      const result = buildResult(room);
      if (!result) return;
      await update(ref(db, `rooms/${code}`), {
        status: 'finished',
        endedAt: Date.now(),
        result
      });
      return result;
    } catch {}
  }

  const map = readLocalRooms();
  const room = map[code];
  const result = buildResult(room);
  if (!result) return null;
  room.status = 'finished';
  room.endedAt = Date.now();
  room.result = result;
  writeLocalRooms(map, code);
  return result;
}

async function rematchRoom(code) {
  if (isUsingFirebase()) {
    try {
      const snap = await get(ref(db, `rooms/${code}`));
      if (!snap.exists()) return;
      const room = snap.val();
      const nextSeats = {};
      Object.entries(room.seats || {}).forEach(([k, s]) => {
        if (!s) return;
        nextSeats[k] = {
          ...s,
          ready: s.isAI || s.uid === room.hostUid,
          score: 0,
          floor: 1,
          spins: 0,
          done: false,
          bossDefeated: false
        };
      });
      await update(ref(db, `rooms/${code}`), {
        status: 'waiting',
        roundSeq: (room.roundSeq || 1) + 1,
        startedAt: 0,
        endedAt: 0,
        feed: {},
        gameState: null,
        result: null,
        seats: nextSeats
      });
      return;
    } catch {}
  }

  const map = readLocalRooms();
  const room = map[code];
  if (!room) return;
  room.status = 'waiting';
  room.roundSeq = (room.roundSeq || 1) + 1;
  room.startedAt = 0;
  room.endedAt = 0;
  room.feed = {};
  room.gameState = null;
  room.result = null;
  Object.values(room.seats || {}).forEach((s) => {
    if (!s) return;
    s.ready = s.isAI || s.uid === room.hostUid;
    s.score = 0;
    s.floor = 1;
    s.spins = 0;
    s.done = false;
    s.bossDefeated = false;
  });
  writeLocalRooms(map, code);
}

// ── 冪等扣注與派彩（絕對不重複扣款或重複領獎） ──
function ensureEntryFeePaid(room) {
  if (!room || room.status !== 'playing') return { ok: true, already: true };
  if (PVP_GAME_MAP[room.gameId]?.directSettle) {
    return { ok: true, already: true, directSettle: true };
  }
  const mySeatId = findMySeatId(room);
  if (!mySeatId) return { ok: false, error: '你不在此房間座位中' };
  const key = `gc_pvp_paid_${room.code}_${room.roundSeq || 1}`;
  try {
    if (sessionStorage.getItem(key) === '1') return { ok: true, already: true };
  } catch {}
  const ok = wallet.debitReal(room.ante, false);
  if (!ok) return { ok: false, error: `籌碼不足 $${fmt(room.ante)}` };
  try { sessionStorage.setItem(key, '1'); } catch {}
  onlineService.flushWalletSync();
  return { ok: true, already: false, paid: room.ante };
}

function claimPodiumPayout(room) {
  if (!room || room.status !== 'finished' || !room.result) return { claimed: false, prize: 0 };
  const key = `gc_pvp_payout_${room.code}_${room.result.roundSeq || room.roundSeq || 1}`;
  try {
    if (sessionStorage.getItem(key) === '1') return { claimed: true, prize: 0, already: true };
  } catch {}
  const myUid = getMyUid();
  const mine = (room.result.rankings || []).find((r) => r.uid === myUid);
  const prize = mine && !mine.isAI ? Math.max(0, Math.floor(Number(mine.prize) || 0)) : 0;
  try { sessionStorage.setItem(key, '1'); } catch {}
  if (prize > 0) {
    wallet.creditReal(prize, true);
    onlineService.flushWalletSync();
    if (prize >= 1000) {
      const gName = PVP_GAME_MAP[room.gameId]?.short || '對戰房';
      const prof = getMyProfile();
      onlineService.publishAnnouncement({
        game: gName,
        amount: prize,
        text: `🏆 恭喜【${prof.nickname}】在【${gName}】多人對戰奪得第 ${mine.rank} 名，抱走獎池 +$${fmt(prize)}！`
      });
    }
  }
  return { claimed: true, prize, rank: mine?.rank || 0 };
}

// ── 訂閱與房主斷線自動接管 ──
function maybeTakeoverHost(room) {
  if (!room || room.status === 'waiting') return;
  const humans = getHumanSeats(room).filter((s) => s.connected !== false);
  if (humans.length === 0) return;
  const curHostAlive = humans.some((s) => s.uid === room.hostUid);
  if (curHostAlive) return;
  const myUid = getMyUid();
  if (humans[0].uid !== myUid) return;

  if (isUsingFirebase()) {
    runTransaction(ref(db, `rooms/${room.code}/hostUid`), (cur) => {
      if (cur === room.hostUid) return myUid;
      return cur;
    }).catch(() => {});
  } else {
    const map = readLocalRooms();
    if (map[room.code] && map[room.code].hostUid === room.hostUid) {
      map[room.code].hostUid = myUid;
      writeLocalRooms(map, room.code);
    }
  }
}

function subscribeOpenRooms(cb) {
  if (isUsingFirebase()) {
    try {
      const unsub = onValue(ref(db, 'rooms'), (snap) => {
        cb(filterOpenRooms(snap.val() || {}));
      }, () => cb(filterOpenRooms(readLocalRooms())));
      return unsub;
    } catch {}
  }
  localSubs.add(cb);
  cb(filterOpenRooms(readLocalRooms()));
  return () => localSubs.delete(cb);
}

function subscribeRoom(code, cb) {
  const handle = (room) => {
    if (room) maybeTakeoverHost(room);
    cb(room);
  };
  if (isUsingFirebase()) {
    try {
      const unsub = onValue(ref(db, `rooms/${code}`), (snap) => {
        handle(snap.exists() ? snap.val() : null);
      }, () => handle(readLocalRooms()[code] || null));
      return unsub;
    } catch {}
  }
  if (!localRoomSubs.has(code)) localRoomSubs.set(code, new Set());
  localRoomSubs.get(code).add(handle);
  handle(readLocalRooms()[code] || null);
  return () => localRoomSubs.get(code)?.delete(handle);
}

export const roomService = {
  PVP_GAMES,
  PVP_GAME_MAP,
  PVP_CATEGORIES,
  PVP_ANTE_OPTIONS,
  AI_BACKFILL_POOL,
  getMyUid,
  getMyProfile,
  isUsingFirebase,
  getSeatsArray,
  getHumanSeats,
  findMySeatId,
  getPrizeSplitText,
  createRoom,
  joinRoom,
  leaveRoom,
  toggleReady,
  toggleAutoFillAI,
  addAiToSeat,
  removeAiFromSeat,
  startRoom,
  updateGameState,
  updateHostPrivate,
  submitPlayerAction,
  updateSeatProgress,
  pushFeed,
  sendQuickChat,
  finishRoom,
  rematchRoom,
  ensureEntryFeePaid,
  claimPodiumPayout,
  subscribeOpenRooms,
  subscribeRoom
};
