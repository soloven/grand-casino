import { audio } from '../../core/audio.js';
import { createCoinPusherSprites } from './sprites.js';

const VW = 360;
const VH = 380; // 高挑直式黃金比例（內嵌 360×324 機台底圖＋頂部發射槽＋底部落幣閃光槽）

// 背景圖繪製區（對齊 1024×768 底圖，縱向比例 1.2× 更自然立體不扁平）
const BG_Y = 22;
const BG_H = 324;

// 物理盤面座標（嚴格 1:1 視覺 == 物理半徑）
const BOARD_W = 260;
const BOARD_H = 228;
const COIN_R = 8.6;       // 前緣可容納 11~12 枚以上密集並排
const ORB_R = 12.9;       // 1.5× 硬幣直徑
const DICE_R = 14.6;      // 1.7× 硬幣直徑
const EXPRESS_R = 15.5;   // 1.8× 硬幣直徑
const MEGA_R = 20.6;      // 2.4× 硬幣直徑
const GOD_R = 21.9;       // 2.55× 硬幣直徑
const MAX_COINS = 280;

const CELL_SIZE = 22;
const GRID_COLS = Math.ceil(BOARD_W / CELL_SIZE) + 1;
const GRID_ROWS = Math.ceil(BOARD_H / CELL_SIZE) + 1;

const CHECKER_MIN_X = 101;
const CHECKER_MAX_X = 159;
const CHECKER_Y = 128;

const PUSHER_MIN_Y = 48;
const PUSHER_MAX_Y = 98;
const PUSHER_HALF_CYCLE = 1.36;

// 難度微調常數（強化前緣懸崖張力、稍寬兩側漏幣溝槽）
const OUT_GUTTER_START_Y = 158;
const OUT_GUTTER_WIDTH = 11.0;
const CLIFF_ZONE_Y = BOARD_H - 18;
const FRONT_DROP_Y = BOARD_H + 2.5;

function project(bx, by) {
  const tRaw = by / BOARD_H;
  const t = Math.max(0, Math.min(1.28, tRaw));
  const tClamped = Math.min(1, t);
  const topY = 84;
  const botY = 302;
  const y = topY + (botY - topY) * t;
  const halfW = 106 + 49 * t;
  const nx = (bx / BOARD_W) * 2 - 1;
  const x = VW * 0.5 + nx * halfW;
  // 近大遠小：t=0 (0.68x) → t=1 (1.10x)；橢圓壓扁度：t=0 (0.42) → t=1 (0.54)
  const scale = 0.68 + 0.42 * Math.min(1.15, t);
  const aspectY = 0.42 + 0.12 * tClamped;
  const pxPerBoard = (halfW * 2) / BOARD_W;
  return { x, y, scale, aspectY, pxPerBoard, t };
}

function unprojectX(canvasX, canvasY) {
  const topY = 84;
  const botY = 302;
  const t = Math.max(0, Math.min(1, (canvasY - topY) / (botY - topY)));
  const halfW = 106 + 49 * t;
  const nx = (canvasX - VW * 0.5) / halfW;
  return Math.max(20, Math.min(BOARD_W - 20, (nx * 0.5 + 0.5) * BOARD_W));
}

function loadBgImage(onLoaded) {
  const base = import.meta.env.BASE_URL;
  const candidates = [
    `${base}assets/coin_pusher_bg.jpg`,
    `${base}assets/coin_pusher_bg.png`,
    `${base}assets/coin_pusher_bg.webp`
  ];
  let idx = 0;
  let cancelled = false;

  const tryNext = () => {
    if (cancelled || idx >= candidates.length) return;
    const url = candidates[idx++];
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (!cancelled) onLoaded(img);
    };
    img.onerror = () => tryNext();
    img.src = url;
  };
  tryNext();
  return () => { cancelled = true; };
}

export function createCoinPusherEngine(canvas, callbacks = {}) {
  const {
    onCoinScored = () => {},
    onBallDropped = () => {},
    onCheckerPass = () => {},
    onWaterfallDone = () => {}
  } = callbacks;

  const ctx = canvas.getContext('2d');
  const sprites = createCoinPusherSprites();

  let bgImg = null;
  const cancelBgLoad = loadBgImage((img) => { bgImg = img; });

  let width = VW;
  let height = VH;
  let dpr = 1;

  let alive = true;
  let rafId = 0;
  let lastTs = 0;
  let time = 0;

  let pusherPhase = 0;
  let pusherY = 74;
  let prevPusherY = 74;

  let aimX = BOARD_W * 0.5;
  let aimDir = 1;
  let aimPauseTimer = 0;
  let aimRecoil = 0;

  let checkerGlow = 0;
  let lipFlash = 0;
  let celebrateTimer = 0;
  let edgeFlash = 0;

  // 瀑布模式狀態
  let wfRemaining = 0;
  let wfTotal = 0;
  let wfSpawnAcc = 0;
  let wfNozzleGlow = 0;
  let wfFever = false;
  let wfMult = 1;
  let wfPulseAcc = 0;

  // 狂撒 / 倒整桶多枚放幣演出狀態
  let pendingDrops = []; // { timeLeft, kind, val, x, y, vx, vy, z, vz, onUpper, fromWf, impulse }
  let bucketAnim = { active: false, t: 0, duration: 0.92, pourEnd: 0.68 };
  let railSweep = { active: false, t: 0, duration: 0.30, fromX: 30, toX: BOARD_W - 30 };
  let shakeTime = 0;
  let shakeAmp = 0;
  let checkerStock = 0;
  let chainScoreAcc = 0;
  let chainScoreTimer = 0;

  let items = [];
  let particles = [];
  let shockwaves = []; // { x, y, r, maxR, life, maxLife, color }
  let floatingPopups = [];
  let nextId = 1;

  const buckets = Array.from({ length: GRID_COLS * GRID_ROWS }, () => []);

  function radiusForKind(kind) {
    if (kind === 'mega') return MEGA_R;
    if (kind === 'god') return GOD_R;
    if (kind === 'express') return EXPRESS_R;
    if (kind === 'dice') return DICE_R;
    if (kind === 'orb') return ORB_R;
    return COIN_R;
  }

  function isCoinKind(kind) {
    return kind === 'coin' || kind === 'gold' || kind === 'bigGold';
  }

  function massForKind(kind) {
    if (kind === 'god') return 1.35;
    if (kind === 'mega') return 1.32;
    if (kind === 'express') return 1.25;
    if (kind === 'dice') return 1.22;
    if (kind === 'orb') return 1.18;
    return 1.0;
  }

  function spawnItem(kind, x, y, opts = {}) {
    const r = radiusForKind(kind);
    const val = opts.val ?? (kind === 'bigGold' ? 10 : kind === 'gold' ? 5 : 1);
    items.push({
      id: nextId++,
      kind,
      x: Math.max(r + 6, Math.min(BOARD_W - r - 6, x)),
      y,
      vx: opts.vx ?? 0,
      vy: opts.vy ?? 0,
      r,
      mass: massForKind(kind),
      z: opts.z ?? 0,
      vz: opts.vz ?? 0,
      val,
      onUpper: opts.onUpper ?? (y < pusherY),
      occluded: 0,
      flipPitch: 0,
      passedChecker: Boolean(opts.passedChecker),
      fallingOut: null,
      fallLife: 0,
      rot: Math.random() * Math.PI * 2,
      shimmer: Math.random() * Math.PI * 2,
      fromWf: Boolean(opts.fromWf)
    });
  }

  function addSpark(px, py, color = '#fde047', count = 6) {
    for (let i = 0; i < count; i += 1) {
      if (particles.length > 110) particles.shift();
      const ang = Math.random() * Math.PI * 2;
      const spd = 28 + Math.random() * 84;
      particles.push({
        x: px,
        y: py,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 26,
        life: 0,
        maxLife: 0.34 + Math.random() * 0.28,
        color,
        size: 1.6 + Math.random() * 2.3
      });
    }
  }

  function addShockwave(px, py, color = '#34d399', maxR = 46) {
    if (shockwaves.length > 8) shockwaves.shift();
    shockwaves.push({ x: px, y: py, r: 8, maxR, life: 0, maxLife: 0.45, color });
  }

  function addPopup(bx, by, text, color = '#fef08a', big = false) {
    const p = project(bx, Math.min(BOARD_H, by));
    if (floatingPopups.length > 14) floatingPopups.shift();
    floatingPopups.push({
      x: p.x,
      y: p.y - (big ? 16 : 8),
      vy: big ? -26 : -34,
      text,
      color,
      big,
      life: 0,
      maxLife: big ? 1.25 : 0.78
    });
  }

  function countActiveCoins() {
    let c = 0;
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      if (!it.fallingOut && isCoinKind(it.kind)) c += 1;
    }
    return c;
  }

  function countActiveOrbs() {
    let c = 0;
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      if (!it.fallingOut && it.kind === 'orb') c += 1;
    }
    return c;
  }

  function countMonopolyBalls() {
    let c = 0;
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      if (!it.fallingOut && (it.kind === 'dice' || it.kind === 'express')) c += 1;
    }
    return c;
  }

  function enforceCoinCap() {
    let coinCount = countActiveCoins();
    if (coinCount <= MAX_COINS) return;
    let excess = coinCount - MAX_COINS;

    // 保護 1：優先讓最靠近前緣邊界的硬幣受衝擊波推動、滑落得分口計分（營造「倒整桶推爆前排！」）
    const frontCoins = [];
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      if (!it.fallingOut && isCoinKind(it.kind) && it.z <= 1.2 && it.y >= BOARD_H - 36) {
        frontCoins.push(it);
      }
    }
    frontCoins.sort((a, b) => b.y - a.y);
    const waveLimit = Math.min(7, excess, frontCoins.length);
    for (let i = 0; i < waveLimit; i += 1) {
      const it = frontCoins[i];
      it.y = FRONT_DROP_Y + 1;
      it.vy = Math.max(it.vy, 95);
    }

    // 保護 2：若仍超標，將後排銀幣 (val === 1) 合併為閃亮厚實的高面額金幣（3 或 5），絕不吃幣！
    coinCount = countActiveCoins();
    let mergeGuard = 0;
    while (coinCount > MAX_COINS && mergeGuard < 40) {
      mergeGuard += 1;
      const silvers = [];
      for (let i = 0; i < items.length; i += 1) {
        const it = items[i];
        if (!it.fallingOut && it.kind === 'coin' && it.val === 1 && it.z <= 0.8 && it.y < BOARD_H - 40) {
          silvers.push(i);
          if (silvers.length >= 5) break;
        }
      }
      const batchSize = silvers.length >= 5 ? 5 : (silvers.length >= 3 ? 3 : 0);
      if (batchSize === 0) break;
      const lead = items[silvers[0]];
      lead.kind = 'gold';
      lead.val = batchSize;
      lead.z = Math.max(lead.z, 6);
      lead.vz = 18;
      const p = project(lead.x, lead.y);
      addSpark(p.x, p.y, '#fde047', 5);
      // 由大索引往小移除剩餘被合併的銀幣
      for (let k = batchSize - 1; k >= 1; k -= 1) {
        items.splice(silvers[k], 1);
      }
      coinCount -= (batchSize - 1);
    }

    // 安全保底：極端狀況仍遠超上限時，先等值計入持幣再移除
    if (coinCount > MAX_COINS + 18) {
      for (let i = 0; i < items.length && coinCount > MAX_COINS + 18; i += 1) {
        const it = items[i];
        if (!it.fallingOut && isCoinKind(it.kind) && it.z <= 0.5 && it.y > 32 && it.y < 115) {
          onCoinScored(it.val, { overflow: true });
          items.splice(i, 1);
          i -= 1;
          coinCount -= 1;
        }
      }
    }
  }

  function applyPushImpulse(strength = 1.0) {
    const s = Math.max(0.2, Math.min(1.5, strength));
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      if (it.fallingOut) continue;
      if (isCoinKind(it.kind)) {
        if (it.z <= 4) {
          const zoneBoost = it.y < 120 ? 1.2 : (it.y < 185 ? 0.95 : 0.78);
          it.vy += (16 + Math.random() * 14) * s * zoneBoost;
        }
      } else {
        // 任務球／骰子球／特急球／財神大球給予較具份量感的連鎖推進衝量
        it.vy += ((11.5 + Math.random() * 4.5) * s) / it.mass;
        it.vx += ((Math.random() - 0.5) * 5.2 * s) / it.mass;
      }
    }
    const swP = project(BOARD_W * 0.5, pusherY + 12);
    addShockwave(swP.x, swP.y, '#fde047', 44 + s * 32);
  }

  function pickCoinTier(bigChance = 0.05, goldChance = 0.22) {
    const r = Math.random();
    if (r < bigChance) return { kind: 'bigGold', val: 10 };
    if (r < bigChance + goldChance) return { kind: 'gold', val: 5 };
    return { kind: 'coin', val: 1 };
  }

  function seedInitialBoard() {
    items = [];
    // 上層推進台（密集鋪滿 4 排 × 13 列）
    for (let row = 0; row < 4; row += 1) {
      const by = 14 + row * 16.5;
      for (let col = 0; col < 13; col += 1) {
        const bx = 18 + col * 18.6 + (row % 2) * 8 + (Math.random() - 0.5) * 2.6;
        const { kind, val } = pickCoinTier(0.05, 0.2);
        spawnItem(kind, bx, by, { val, onUpper: true });
      }
    }
    // 下層朱紅漆器盤面（密集厚實 7 排 × 13 列，鋪到前緣快滿出來）
    for (let row = 0; row < 7; row += 1) {
      const by = 110 + row * 17.5;
      for (let col = 0; col < 13; col += 1) {
        if (Math.random() < 0.04) continue;
        const bx = 17 + col * 18.8 + (row % 2) * 8.5 + (Math.random() - 0.5) * 3;
        const { kind, val } = pickCoinTier(0.06, 0.22);
        spawnItem(kind, bx, by, {
          val,
          onUpper: false,
          passedChecker: by > CHECKER_Y + 4
        });
      }
    }
    // 開局預置 2 顆紫晶任務球 (1.5×) + 1 顆藍白骰子球 (1.7×)
    spawnItem('orb', 74, 174, { onUpper: false, passedChecker: true });
    spawnItem('dice', 132, 188, { onUpper: false, passedChecker: true });
    spawnItem('orb', 190, 194, { onUpper: false, passedChecker: true });
  }

  function ensureMissionBalls(minCount = 2) {
    let have = countActiveOrbs();
    while (have < minCount) {
      const bx = 46 + Math.random() * (BOARD_W - 92);
      spawnItem('orb', bx, 26 + Math.random() * 12, { z: 36, vz: 0, vy: 28 });
      have += 1;
    }
  }

  function ensureMonopolyBalls(minCount = 1) {
    let have = countMonopolyBalls();
    while (have < minCount) {
      const kind = Math.random() < 0.72 ? 'dice' : 'express';
      const bx = 48 + Math.random() * (BOARD_W - 96);
      spawnItem(kind, bx, 26 + Math.random() * 12, { z: 38, vz: 0, vy: 30 });
      have += 1;
    }
  }

  function spawnMonopolyBall(kind = 'dice') {
    const valid = kind === 'express' || kind === 'god' ? kind : 'dice';
    if (valid === 'god') {
      const hasGod = items.some((it) => !it.fallingOut && it.kind === 'god');
      if (hasGod) return false;
      celebrateTimer = Math.max(celebrateTimer, 2.2);
    }
    const bx = BOARD_W * 0.5 + (Math.random() - 0.5) * 86;
    spawnItem(valid, bx, 26 + Math.random() * 10, { z: 42, vz: 0, vy: 34 });
    if (valid === 'god') {
      addPopup(bx, 56, '✨ 金元寶財神大球！', '#fde047', true);
      audio.godBanish();
    } else if (valid === 'express') {
      addPopup(bx, 54, '🚄 黃金特急球！', '#fb923c');
      audio.chip();
    } else {
      addPopup(bx, 54, '🎲 骰子球投放！', '#7dd3fc');
      audio.chip();
    }
    return true;
  }

  function spawnMegaBall() {
    const hasMega = items.some((it) => !it.fallingOut && it.kind === 'mega');
    if (hasMega) return false;
    celebrateTimer = Math.max(celebrateTimer, 2.0);
    spawnItem('mega', BOARD_W * 0.5 + (Math.random() - 0.5) * 60, 26, { z: 44, vz: 0, vy: 34 });
    addPopup(BOARD_W * 0.5, 56, '🌈 七彩大球降臨！', '#f472b6', true);
    audio.kyuin();
    return true;
  }

  function fireCoin(isGold = false) {
    aimRecoil = 1;
    const bx = Math.max(22, Math.min(BOARD_W - 22, aimX + (Math.random() - 0.5) * 8));
    const { kind, val } = isGold ? { kind: 'gold', val: 5 } : pickCoinTier(0.03, 0.12);
    spawnItem(kind, bx, 20, {
      z: 36,
      vz: 22,
      vx: (Math.random() - 0.5) * 14,
      vy: 42 + Math.random() * 18,
      val,
      onUpper: true
    });
    const p = project(bx, 20);
    addSpark(p.x, p.y - 16, kind === 'coin' ? '#e2e8f0' : '#fef08a', 5);
    audio.coinDrop();
    enforceCoinCap();
  }

  function fireBurst(mode = 1, actualCount = mode) {
    const count = Math.max(1, Math.floor(actualCount));
    if (mode <= 1 || count === 1) {
      fireCoin(false);
      return;
    }

    if (mode === 5) {
      // ×5 扇形五連撒
      const span = 68;
      for (let i = 0; i < count; i += 1) {
        const u = count === 1 ? 0 : (i / (count - 1)) * 2 - 1;
        const bx = Math.max(20, Math.min(BOARD_W - 20, aimX + u * (span * 0.5) + (Math.random() - 0.5) * 4));
        const by = 18 + (1 - Math.abs(u)) * 6;
        const { kind, val } = pickCoinTier(0.03, 0.15);
        pendingDrops.push({
          timeLeft: i * 0.032,
          kind,
          val,
          x: bx,
          y: by,
          vx: u * 16,
          vy: 46 + (1 - Math.abs(u)) * 12,
          z: 36 + Math.abs(u) * 6,
          vz: 18,
          onUpper: true,
          fromWf: false
        });
      }
      pendingDrops.push({ timeLeft: 0.12, impulse: 0.29 });
      aimRecoil = 1;
      audio.coinFanDrop(5);
      return;
    }

    if (mode === 10) {
      // ×10 橫排十連牆 + 發射軌道掃射
      const leftX = 32;
      const rightX = BOARD_W - 32;
      railSweep = { active: true, t: 0, duration: Math.max(0.24, count * 0.03), fromX: leftX, toX: rightX };
      aimPauseTimer = 0.9;
      for (let i = 0; i < count; i += 1) {
        const u = count === 1 ? 0.5 : i / (count - 1);
        const bx = leftX + (rightX - leftX) * u;
        const { kind, val } = pickCoinTier(0.04, 0.18);
        pendingDrops.push({
          timeLeft: i * 0.028,
          kind,
          val,
          x: bx,
          y: 19 + (i % 2) * 5,
          vx: (u - 0.5) * 8,
          vy: 54 + Math.random() * 10,
          z: 38,
          vz: 16,
          onUpper: true,
          fromWf: false
        });
      }
      pendingDrops.push({ timeLeft: 0.24, impulse: 0.54 });
      celebrateTimer = Math.max(celebrateTimer, 0.65);
      audio.coinFanDrop(10);
      return;
    }

    // 🪣 ×30 豪撒倒整桶演出
    bucketAnim = { active: true, t: 0, duration: 0.92, pourEnd: 0.68 };
    shakeTime = 0.45;
    shakeAmp = 2.4;
    celebrateTimer = Math.max(celebrateTimer, 1.15);
    edgeFlash = Math.max(edgeFlash, 0.58);
    audio.bucketPour();
    addPopup(BOARD_W * 0.5, 62, `🪣 豪撒 ${count} 枚!!`, '#fef08a', true);

    // 若盤面已逼近上限，把多餘傾倒價值自動壓縮為面額 3/5 璀璨大金幣，100% 不吃幣不卡頓
    const activeNow = countActiveCoins();
    const budgetSlots = Math.max(8, MAX_COINS - 12 - activeNow);
    const dropSpecs = [];
    let remainVal = count;
    if (remainVal > budgetSlots) {
      while (remainVal > 0 && dropSpecs.length + remainVal > budgetSlots && remainVal >= 5) {
        dropSpecs.push({ kind: 'gold', val: 5 });
        remainVal -= 5;
      }
      while (remainVal > 0 && dropSpecs.length + remainVal > budgetSlots && remainVal >= 3) {
        dropSpecs.push({ kind: 'gold', val: 3 });
        remainVal -= 3;
      }
    }
    while (remainVal > 0) {
      dropSpecs.push({ kind: 'coin', val: 1 });
      remainVal -= 1;
    }

    const totalDrops = dropSpecs.length;
    const perWave = totalDrops >= 18 ? 3 : 2;
    const waves = Math.ceil(totalDrops / perWave);
    const waveGap = Math.min(0.058, 0.62 / Math.max(1, waves));
    for (let w = 0; w < waves; w += 1) {
      const start = w * perWave;
      const end = Math.min(totalDrops, start + perWave);
      const waveCount = end - start;
      const usedXs = [];
      for (let k = 0; k < waveCount; k += 1) {
        const spec = dropSpecs[start + k];
        // 同波橫向保持 >= COIN_R * 2.1 避免重疊彈飛
        let bx = BOARD_W * 0.5 + (Math.random() - 0.5) * 140;
        for (let tries = 0; tries < 8; tries += 1) {
          const cand = 30 + Math.random() * (BOARD_W - 60);
          if (usedXs.every((ux) => Math.abs(ux - cand) >= COIN_R * 2.15)) {
            bx = cand;
            break;
          }
        }
        usedXs.push(bx);
        pendingDrops.push({
          timeLeft: 0.06 + w * waveGap,
          kind: spec.kind,
          val: spec.val,
          x: bx,
          y: 14 + Math.random() * 20,
          vx: (Math.random() - 0.5) * 52,
          vy: 50 + Math.random() * 36,
          z: 38 + Math.random() * 18,
          vz: 14 + Math.random() * 10,
          onUpper: true,
          fromWf: true
        });
      }
    }
    pendingDrops.push({ timeLeft: 0.25, impulse: 0.70 });
    pendingDrops.push({ timeLeft: 0.58, impulse: 0.82 });
  }

  function nudgeAim(deltaPx) {
    aimX = Math.max(24, Math.min(BOARD_W - 24, aimX + deltaPx));
    aimPauseTimer = 1.8;
  }

  function setAimFromClient(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const cx = ((clientX - rect.left) / rect.width) * VW;
    const cy = ((clientY - rect.top) / rect.height) * VH;
    aimX = unprojectX(cx, cy);
    aimPauseTimer = 2.0;
  }

  function startWaterfall(amount, opts = {}) {
    const amt = Math.max(0, Math.floor(Number(amount) || 0));
    if (amt <= 0) return;
    const isFever = Boolean(opts.fever);
    const mult = Math.max(1, Math.min(10, Math.round(Number(opts.mult) || 1)));
    const dur = Number(opts.durationSec) || (isFever ? 5.8 : 3.2);
    wfRemaining += amt;
    wfTotal = Math.max(wfTotal, wfRemaining);
    wfNozzleGlow = 1;
    wfFever = wfFever || isFever;
    wfMult = isFever ? Math.max(wfMult, mult) : wfMult;
    wfPulseAcc = 0;
    celebrateTimer = Math.max(celebrateTimer, dur);
    if (isFever) {
      shakeTime = 0.52;
      shakeAmp = 3.2;
      applyPushImpulse(0.85);
      addPopup(BOARD_W * 0.5, 86, `+${amt.toLocaleString()} MEDALS!! ×${mult}`, '#fef08a', true);
    } else {
      addPopup(BOARD_W * 0.5, 92, `+${amt.toLocaleString()} MEDALS!!`, '#fef08a', true);
    }
    audio.coinSpill();
  }

  function fastForwardWaterfall() {
    if (wfRemaining <= 0) return 0;
    const left = wfRemaining;
    wfRemaining = 0;
    wfTotal = 0;
    wfFever = false;
    wfMult = 1;
    const visualBurst = Math.min(20, Math.ceil(left / 20));
    for (let i = 0; i < visualBurst; i += 1) {
      const side = i % 2 === 0 ? 52 : BOARD_W - 52;
      spawnItem('gold', side + (Math.random() - 0.5) * 60, 22 + Math.random() * 14, {
        z: 40 + Math.random() * 20,
        vx: (Math.random() - 0.5) * 38,
        vy: 60 + Math.random() * 34,
        val: 5,
        fromWf: true
      });
    }
    enforceCoinCap();
    onCoinScored(left, { waterfall: true, fastForward: true });
    addPopup(BOARD_W * 0.5, 96, `⚡ +${left} MEDALS!!`, '#ffe99c', true);
    addSpark(VW * 0.5, 110, '#fde047', 26);
    edgeFlash = 0.9;
    audio.bigWin();
    onWaterfallDone();
    return left;
  }

  function spawnBonusBurst(count = 14) {
    const bursts = Math.min(28, count);
    celebrateTimer = Math.max(celebrateTimer, 1.3);
    for (let i = 0; i < bursts; i += 1) {
      const bx = 56 + Math.random() * (BOARD_W - 112);
      const { kind, val } = i % 9 === 0 ? { kind: 'bigGold', val: 10 } : (i % 3 === 0 ? { kind: 'gold', val: 5 } : { kind: 'coin', val: 1 });
      spawnItem(kind, bx, 22 + Math.random() * 14, {
        z: 36 + Math.random() * 14,
        vx: (Math.random() - 0.5) * 30,
        vy: 50 + Math.random() * 34,
        val,
        onUpper: true,
        fromWf: true
      });
    }
    enforceCoinCap();
    audio.coinSpill();
  }

  function resize() {
    const parent = canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
    const nextW = Math.round(rect.width * nextDpr);
    const nextH = Math.round(rect.height * nextDpr);
    dpr = nextDpr;
    width = rect.width;
    height = rect.height;
    if (canvas.width !== nextW || canvas.height !== nextH) {
      canvas.width = nextW;
      canvas.height = nextH;
      if (alive) drawBoard();
    }
  }

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
  if (ro && canvas.parentElement) ro.observe(canvas.parentElement);
  window.addEventListener('resize', resize, { passive: true });

  function stepPhysics(dt) {
    time += dt;
    checkerGlow = Math.max(0, checkerGlow - dt * 2.1);
    lipFlash = Math.max(0, lipFlash - dt * 2.5);
    aimRecoil = Math.max(0, aimRecoil - dt * 6.5);
    celebrateTimer = Math.max(0, celebrateTimer - dt);
    edgeFlash = Math.max(0, edgeFlash - dt * 1.9);

    if (aimPauseTimer > 0) {
      aimPauseTimer = Math.max(0, aimPauseTimer - dt);
    } else {
      aimX += aimDir * 72 * dt;
      if (aimX >= BOARD_W - 26) { aimX = BOARD_W - 26; aimDir = -1; }
      else if (aimX <= 26) { aimX = 26; aimDir = 1; }
    }

    // 處理多枚狂撒 / 倒整桶排程
    if (pendingDrops.length > 0) {
      let spawned = false;
      for (let i = pendingDrops.length - 1; i >= 0; i -= 1) {
        const pd = pendingDrops[i];
        pd.timeLeft -= dt;
        if (pd.timeLeft <= 0) {
          pendingDrops.splice(i, 1);
          if (pd.impulse) {
            applyPushImpulse(pd.impulse);
          } else {
            spawnItem(pd.kind, pd.x, pd.y, {
              vx: pd.vx,
              vy: pd.vy,
              z: pd.z,
              vz: pd.vz,
              val: pd.val,
              onUpper: pd.onUpper,
              fromWf: pd.fromWf
            });
            const pp = project(pd.x, pd.y);
            addSpark(pp.x, pp.y - 14, pd.kind === 'coin' ? '#e2e8f0' : '#fef08a', 3);
            spawned = true;
          }
        }
      }
      if (spawned) enforceCoinCap();
    }

    if (bucketAnim.active) {
      bucketAnim.t += dt;
      if (bucketAnim.t >= bucketAnim.duration) {
        bucketAnim.active = false;
        bucketAnim.t = 0;
      }
    }

    if (railSweep.active) {
      railSweep.t += dt;
      const u = Math.min(1, railSweep.t / railSweep.duration);
      aimX = railSweep.fromX + (railSweep.toX - railSweep.fromX) * u;
      aimRecoil = Math.max(aimRecoil, 0.55);
      if (railSweep.t >= railSweep.duration) {
        railSweep.active = false;
      }
    }

    if (shakeTime > 0) shakeTime = Math.max(0, shakeTime - dt);

    if (chainScoreTimer > 0) {
      chainScoreTimer -= dt;
      if (chainScoreTimer <= 0 && chainScoreAcc > 0) {
        if (chainScoreAcc >= 3) {
          addPopup(BOARD_W * 0.5, BOARD_H - 18, `+${chainScoreAcc}`, '#fef08a', chainScoreAcc >= 15);
        }
        chainScoreAcc = 0;
      }
    }

    prevPusherY = pusherY;
    pusherPhase += (Math.PI * dt) / PUSHER_HALF_CYCLE;
    const s = (Math.sin(pusherPhase) + 1) * 0.5;
    pusherY = PUSHER_MIN_Y + (PUSHER_MAX_Y - PUSHER_MIN_Y) * s;
    const pusherDy = pusherY - prevPusherY;

    if (wfRemaining > 0) {
      wfNozzleGlow = Math.min(1, wfNozzleGlow + dt * 4);
      const rate = wfFever ? 24 : 18;
      wfSpawnAcc += dt * rate;
      if (wfFever) {
        wfPulseAcc += dt;
        if (wfPulseAcc >= 0.95) {
          wfPulseAcc = 0;
          applyPushImpulse(0.80);
          shakeTime = Math.max(shakeTime, 0.16);
          shakeAmp = Math.max(shakeAmp, 2.0);
        }
      }
      while (wfSpawnAcc >= 1 && wfRemaining > 0) {
        wfSpawnAcc -= 1;
        const unit = wfFever ? (wfRemaining >= 20 ? 10 : 5) : (wfRemaining >= 10 ? 5 : 1);
        const pay = Math.min(wfRemaining, unit);
        wfRemaining -= pay;
        const fromLeft = Math.random() < 0.5;
        const spawnX = fromLeft ? 46 + Math.random() * 44 : BOARD_W - 46 - Math.random() * 44;
        const kind = pay >= 10 ? 'bigGold' : (pay >= 5 ? 'gold' : 'coin');
        spawnItem(kind, spawnX, 16 + Math.random() * 12, {
          z: 42 + Math.random() * 16,
          vx: (fromLeft ? 1 : -1) * (14 + Math.random() * 28),
          vy: (wfFever ? 78 : 64) + Math.random() * 34,
          val: pay,
          fromWf: true
        });
        if (Math.random() < 0.35) audio.coinDrop();
        enforceCoinCap();
      }
      if (wfRemaining <= 0) {
        wfTotal = 0;
        wfFever = false;
        wfMult = 1;
        onWaterfallDone();
      }
    } else {
      wfNozzleGlow = Math.max(0, wfNozzleGlow - dt * 2.2);
    }

    for (let i = 0; i < buckets.length; i += 1) buckets[i].length = 0;

    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      it.occluded = 0;
      if (it.fallingOut) {
        it.fallLife += dt;
        it.y += it.vy * dt;
        it.x += it.vx * dt;
        it.z -= 130 * dt;
        it.vy += 125 * dt;
        it.rot += 7.5 * dt;
        it.flipPitch += 11.5 * dt;
        continue;
      }

      if (it.z > 0) {
        it.vz -= 275 * dt;
        it.z += it.vz * dt;
        if (it.z <= 0) {
          it.z = 0;
          if (Math.abs(it.vz) > 45) {
            it.vz = -it.vz * 0.25;
            it.vx *= 0.85;
            it.vy *= 0.85;
          } else {
            it.vz = 0;
            it.fromWf = false;
          }
        }
      }

      const isCoin = isCoinKind(it.kind);
      const damp = it.z > 0.2
        ? 0.96
        : (it.y >= CLIFF_ZONE_Y ? (isCoin ? 0.72 : 0.68) : (isCoin ? 0.82 : 0.77));
      it.vx *= Math.pow(damp, dt * 60);
      it.vy *= Math.pow(damp, dt * 60);
      // 前緣金色檔條阻力：讓低速靠近懸崖的代幣／彩球搖搖欲墜（絕不反向彈回）
      if (it.z <= 0.2 && it.y >= BOARD_H - 12 && it.y <= FRONT_DROP_Y && it.vy > 0 && it.vy < 42) {
        it.vy *= Math.pow(0.86, dt * 60);
      }
      // 邊緣橫向微滑移：偏離中央軌道的硬幣較容易滑向兩側 OUT 漏幣溝槽
      if (isCoin && it.z < 2 && it.y >= OUT_GUTTER_START_Y) {
        if (it.x < 30) it.vx -= (1 - it.x / 30) * 18 * dt;
        else if (it.x > BOARD_W - 30) it.vx += (1 - (BOARD_W - it.x) / 30) * 18 * dt;
      }
      it.x += it.vx * dt;
      it.y += it.vy * dt;

      if (!isCoin) {
        it.rot += (it.vx * 0.015 + it.vy * 0.025) * dt;
      }

      // 推進台上下階梯落差：從上層滑落下層時彈跳＋陰影拉開
      if (it.onUpper && it.y >= pusherY - 1 && !it.fallingOut) {
        it.onUpper = false;
        it.z = Math.max(it.z, 10.5);
        it.vz = Math.max(it.vz, 16);
        it.vy += 15;
      }

      // 推進台攜帶與推擠（固定後牆形成真實推力，球體依質量減緩被推速度）
      if (it.z < 6) {
        if (it.y < pusherY - 2) {
          it.onUpper = true;
          if (pusherDy > 0) it.y += pusherDy * 0.86;
          else it.y += pusherDy * 0.84;
          if (it.y < it.r + 4) {
            it.y = it.r + 4;
            it.vy = Math.max(it.vy, 14);
          }
        } else if (pusherDy > 0 && it.y < pusherY + it.r + 5) {
          it.y = pusherY + it.r + 2;
          const pushFactor = isCoin ? 0.90 : (0.90 / Math.sqrt(it.mass));
          it.vy = Math.max(it.vy, (pusherDy / dt) * pushFactor);
        }
      }

      const gx = Math.max(0, Math.min(GRID_COLS - 1, Math.floor(it.x / CELL_SIZE)));
      const gy = Math.max(0, Math.min(GRID_ROWS - 1, Math.floor(it.y / CELL_SIZE)));
      buckets[gy * GRID_COLS + gx].push(it);
    }

    // O(N) Spatial Hash 碰撞推擠 ＋ AO 堆疊遮蔽陰影計算
    for (let gy = 0; gy < GRID_ROWS; gy += 1) {
      for (let gx = 0; gx < GRID_COLS; gx += 1) {
        const cell = buckets[gy * GRID_COLS + gx];
        if (!cell.length) continue;
        for (let aIdx = 0; aIdx < cell.length; aIdx += 1) {
          const a = cell[aIdx];
          if (a.z > 8 || a.fallingOut) continue;
          for (let oy = -1; oy <= 1; oy += 1) {
            const ny = gy + oy;
            if (ny < 0 || ny >= GRID_ROWS) continue;
            for (let ox = -1; ox <= 1; ox += 1) {
              const nx = gx + ox;
              if (nx < 0 || nx >= GRID_COLS) continue;
              const neigh = buckets[ny * GRID_COLS + nx];
              for (let bIdx = 0; bIdx < neigh.length; bIdx += 1) {
                const b = neigh[bIdx];
                if (b.id <= a.id || b.z > 8 || b.fallingOut) continue;
                const dx = b.x - a.x;
                const dy = b.y - a.y;
                const minDist = a.r + b.r;
                const distSq = dx * dx + dy * dy;
                // AO：前排緊鄰幣給後排幣邊角壓暗層次
                if (dy > 0 && dy < minDist * 1.18 && Math.abs(dx) < minDist * 0.96) {
                  a.occluded += 0.55;
                } else if (dy < 0 && -dy < minDist * 1.18 && Math.abs(dx) < minDist * 0.96) {
                  b.occluded += 0.55;
                }
                if (distSq < minDist * minDist) {
                  const dist = Math.sqrt(distSq) || 0.001;
                  const overlap = (minDist - dist) * 0.56;
                  const ux = dx / dist;
                  const uy = dy / dist;
                  const dirA = a.y < b.y ? 0.38 : 0.62;
                  const dirB = 1 - dirA;
                  const wA = dirA / a.mass;
                  const wB = dirB / b.mass;
                  const wSum = wA + wB || 1;
                  const biasA = wA / wSum;
                  const biasB = wB / wSum;
                  a.x -= ux * overlap * biasA;
                  a.y -= uy * overlap * biasA;
                  b.x += ux * overlap * biasB;
                  b.y += uy * overlap * biasB;
                  if (a.y < b.y && pusherDy > 0) b.vy += 10.2 / b.mass;
                }
              }
            }
          }
        }
      }
    }

    // 過關閘門、側溝與前緣得分
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const it = items[i];
      if (it.fallingOut) {
        if (it.fallLife > 0.42) items.splice(i, 1);
        continue;
      }

      if (!it.passedChecker && it.y >= CHECKER_Y && it.x >= CHECKER_MIN_X && it.x <= CHECKER_MAX_X) {
        it.passedChecker = true;
        checkerGlow = 1;
        const p = project(it.x, CHECKER_Y);
        addSpark(p.x, p.y, '#34d399', 10);
        addShockwave(p.x, p.y, '#34d399', 48);
        onCheckerPass(it.kind);
      }

      // 對齊底圖兩側 OUT 漏幣溝槽（稍微拓寬兩側 OUT 區）
      if (it.y < OUT_GUTTER_START_Y) {
        if (it.x < it.r + 5) { it.x = it.r + 5; it.vx = Math.abs(it.vx) * 0.3; }
        else if (it.x > BOARD_W - it.r - 5) { it.x = BOARD_W - it.r - 5; it.vx = -Math.abs(it.vx) * 0.3; }
      } else {
        const isSpecial = it.kind === 'orb' || it.kind === 'mega' || it.kind === 'dice' || it.kind === 'express' || it.kind === 'god';
        if (isSpecial) {
          if (it.x < it.r + 6) it.x = it.r + 6;
          if (it.x > BOARD_W - it.r - 6) it.x = BOARD_W - it.r - 6;
        } else if (it.x < OUT_GUTTER_WIDTH) {
          it.fallingOut = 'left';
          it.vx = -46;
          it.vy = 26;
          continue;
        } else if (it.x > BOARD_W - OUT_GUTTER_WIDTH) {
          it.fallingOut = 'right';
          it.vx = 46;
          it.vy = 26;
          continue;
        }
      }

      if (it.y > FRONT_DROP_Y) {
        it.fallingOut = 'front';
        it.vy = 84;
        lipFlash = 1;
        const p = project(it.x, BOARD_H);
        if (isCoinKind(it.kind)) {
          const isBig = it.kind === 'bigGold';
          const isGold = it.kind === 'gold' || isBig;
          addSpark(p.x, p.y, isBig ? '#fde047' : isGold ? '#fef08a' : '#e2e8f0', isBig ? 14 : isGold ? 9 : 4);
          if (isGold) {
            addPopup(it.x, BOARD_H - 12, `+${it.val}`, isBig ? '#fffbeb' : '#fde047', isBig);
          } else {
            chainScoreAcc += it.val;
            chainScoreTimer = 0.45;
          }
          onCoinScored(it.val, { overflow: false, isGold });
          audio.coinDrop();
        } else if (it.kind === 'orb') {
          celebrateTimer = Math.max(celebrateTimer, 1.4);
          addSpark(p.x, p.y, '#e879f9', 18);
          addShockwave(p.x, p.y, '#c084fc', 54);
          addPopup(it.x, BOARD_H - 18, '🔮 +1 任務球！', '#f5d0fe');
          onBallDropped('orb');
          ensureMissionBalls(2);
        } else if (it.kind === 'mega') {
          celebrateTimer = Math.max(celebrateTimer, 2.5);
          addSpark(p.x, p.y, '#f472b6', 26);
          addShockwave(p.x, p.y, '#f472b6', 70);
          addPopup(it.x, BOARD_H - 22, '🌈 七彩大球！', '#ffe99c', true);
          onBallDropped('mega');
        } else if (it.kind === 'dice') {
          celebrateTimer = Math.max(celebrateTimer, 1.4);
          addSpark(p.x, p.y, '#38bdf8', 20);
          addShockwave(p.x, p.y, '#38bdf8', 58);
          addPopup(it.x, BOARD_H - 20, '🎲 骰子球！前進！', '#bae6fd');
          onBallDropped('dice');
          ensureMonopolyBalls(1);
        } else if (it.kind === 'express') {
          celebrateTimer = Math.max(celebrateTimer, 2.0);
          addSpark(p.x, p.y, '#fb923c', 24);
          addShockwave(p.x, p.y, '#f59e0b', 64);
          addPopup(it.x, BOARD_H - 22, '🚄 特急暴衝！', '#fed7aa', true);
          onBallDropped('express');
          ensureMonopolyBalls(1);
        } else if (it.kind === 'god') {
          celebrateTimer = Math.max(celebrateTimer, 3.0);
          edgeFlash = 0.9;
          addSpark(p.x, p.y, '#fde047', 30);
          addShockwave(p.x, p.y, '#fde047', 78);
          addPopup(it.x, BOARD_H - 24, '✨ 財神大球！', '#fef9c3', true);
          onBallDropped('god');
        }
      }
    }

    if (countActiveOrbs() < 2) ensureMissionBalls(2);
    if (countMonopolyBalls() < 1) ensureMonopolyBalls(1);

    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const pt = particles[i];
      pt.life += dt;
      if (pt.life >= pt.maxLife) { particles.splice(i, 1); continue; }
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vy += 125 * dt;
    }

    for (let i = shockwaves.length - 1; i >= 0; i -= 1) {
      const sw = shockwaves[i];
      sw.life += dt;
      if (sw.life >= sw.maxLife) { shockwaves.splice(i, 1); continue; }
      const p = sw.life / sw.maxLife;
      sw.r = 8 + (sw.maxR - 8) * (1 - Math.pow(1 - p, 2.2));
    }

    for (let i = floatingPopups.length - 1; i >= 0; i -= 1) {
      const fp = floatingPopups[i];
      fp.life += dt;
      if (fp.life >= fp.maxLife) { floatingPopups.splice(i, 1); continue; }
      fp.y += fp.vy * dt;
      fp.vy *= Math.pow(0.92, dt * 60);
    }
  }

  function drawProceduralBg() {
    const bgGrad = ctx.createLinearGradient(0, 0, 0, VH);
    bgGrad.addColorStop(0, '#2a123f');
    bgGrad.addColorStop(0.45, '#591632');
    bgGrad.addColorStop(1, '#1e0a1a');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, VW, VH);

    const tl = project(0, 0);
    const tr = project(BOARD_W, 0);
    const br = project(BOARD_W, BOARD_H);
    const bl = project(0, BOARD_H);

    const floorGrad = ctx.createLinearGradient(0, tl.y, 0, bl.y);
    floorGrad.addColorStop(0, '#461844');
    floorGrad.addColorStop(0.5, '#6e1d36');
    floorGrad.addColorStop(1, '#3b1024');
    ctx.fillStyle = floorGrad;
    ctx.beginPath();
    ctx.moveTo(tl.x, tl.y);
    ctx.lineTo(tr.x, tr.y);
    ctx.lineTo(br.x, br.y);
    ctx.lineTo(bl.x, bl.y);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(245, 197, 66, 0.25)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 6; i += 1) {
      const a = project((BOARD_W / 6) * i, 0);
      const b = project((BOARD_W / 6) * i, BOARD_H);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
  }

  function drawPusher3D() {
    const pFL = project(2, pusherY);
    const pFR = project(BOARD_W - 2, pusherY);
    const pBL = project(2, 0);
    const pBR = project(BOARD_W - 2, 0);
    const ext = (pusherY - PUSHER_MIN_Y) / (PUSHER_MAX_Y - PUSHER_MIN_Y);

    // 動態投射陰影（隨推進台前移變長加深）
    const shLen = 9 + ext * 15;
    const shGrad = ctx.createLinearGradient(0, pFL.y + 4, 0, pFL.y + 4 + shLen);
    shGrad.addColorStop(0, `rgba(10, 2, 16, ${0.58 + ext * 0.2})`);
    shGrad.addColorStop(1, 'rgba(10, 2, 16, 0)');
    ctx.fillStyle = shGrad;
    ctx.beginPath();
    ctx.moveTo(pFL.x - 1, pFL.y + 3);
    ctx.lineTo(pFR.x + 1, pFR.y + 3);
    ctx.lineTo(pFR.x + 5, pFR.y + 4 + shLen);
    ctx.lineTo(pFL.x - 5, pFL.y + 4 + shLen);
    ctx.closePath();
    ctx.fill();

    // 上表面金屬反光板
    const deckGrad = ctx.createLinearGradient(0, pBL.y, 0, pFL.y);
    deckGrad.addColorStop(0, 'rgba(56, 30, 82, 0.88)');
    deckGrad.addColorStop(0.55, 'rgba(91, 52, 122, 0.92)');
    deckGrad.addColorStop(1, 'rgba(130, 78, 152, 0.95)');
    ctx.fillStyle = deckGrad;
    ctx.beginPath();
    ctx.moveTo(pBL.x, pBL.y - 5);
    ctx.lineTo(pBR.x, pBR.y - 5);
    ctx.lineTo(pFR.x, pFR.y - 6);
    ctx.lineTo(pFL.x, pFL.y - 6);
    ctx.closePath();
    ctx.fill();

    // 動態高光掃描光帶
    const sheenY = pBL.y + (pFL.y - pBL.y) * (0.28 + ext * 0.55);
    const sheenGrad = ctx.createLinearGradient(pFL.x, sheenY - 6, pFR.x, sheenY + 6);
    sheenGrad.addColorStop(0, 'rgba(255,255,255,0)');
    sheenGrad.addColorStop(0.35, 'rgba(253, 224, 71, 0.22)');
    sheenGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.3)');
    sheenGrad.addColorStop(0.65, 'rgba(253, 224, 71, 0.22)');
    sheenGrad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheenGrad;
    ctx.beginPath();
    ctx.moveTo(pBL.x, sheenY - 6);
    ctx.lineTo(pBR.x, sheenY - 6);
    ctx.lineTo(pFR.x, sheenY + 5);
    ctx.lineTo(pFL.x, sheenY + 5);
    ctx.closePath();
    ctx.fill();

    // 前緣金線裝飾框
    ctx.strokeStyle = 'rgba(254, 240, 138, 0.65)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(pFL.x + 8, pFL.y - 10);
    ctx.lineTo(pFR.x - 8, pFR.y - 10);
    ctx.stroke();

    // 厚實拉絲金 3D 立面（Bevel Edge）
    const bevelH = 10.5;
    const bevelGrad = ctx.createLinearGradient(pFL.x, pFL.y - 6, pFR.x, pFR.y + bevelH);
    bevelGrad.addColorStop(0, '#78350f');
    bevelGrad.addColorStop(0.18, '#f59e0b');
    bevelGrad.addColorStop(0.42, '#fef9c3');
    bevelGrad.addColorStop(0.58, '#eab308');
    bevelGrad.addColorStop(0.84, '#92400e');
    bevelGrad.addColorStop(1, '#451a03');
    ctx.fillStyle = bevelGrad;
    ctx.beginPath();
    ctx.moveTo(pFL.x, pFL.y - 6);
    ctx.lineTo(pFR.x, pFR.y - 6);
    ctx.lineTo(pFR.x, pFR.y + bevelH - 6);
    ctx.lineTo(pFL.x, pFL.y + bevelH - 6);
    ctx.closePath();
    ctx.fill();

    // 頂部金屬亮邊倒角
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(pFL.x, pFL.y - 5.5);
    ctx.lineTo(pFR.x, pFR.y - 5.5);
    ctx.stroke();
  }

  function drawLedRails() {
    const fever = wfRemaining > 0 || celebrateTimer > 0;
    const count = 14;
    const leftTop = { x: 65, y: 82 };
    const leftBot = { x: 25, y: 267 };
    const rightTop = { x: 295, y: 82 };
    const rightBot = { x: 335, y: 267 };

    const drawSide = (a, b, mirror) => {
      for (let i = 0; i < count; i += 1) {
        const u = i / (count - 1);
        const x = a.x + (b.x - a.x) * u;
        const y = a.y + (b.y - a.y) * u;
        const wave = Math.sin(time * (fever ? 18 : 6.5) - i * 0.72 + (mirror ? 0.8 : 0));
        const bright = 0.45 + Math.max(0, wave) * 0.55;
        let color;
        if (fever) {
          const hue = (time * 320 + i * 28 + (mirror ? 120 : 0)) % 360;
          color = `hsl(${hue}, 100%, 66%)`;
        } else {
          color = i % 2 === 0 ? `rgba(254, 215, 102, ${bright})` : `rgba(244, 114, 182, ${bright})`;
        }
        ctx.save();
        ctx.shadowColor = fever ? color : (i % 2 === 0 ? '#facc15' : '#ec4899');
        ctx.shadowBlur = fever ? 12 : 7;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.ellipse(x, y, 2.2 + bright * 0.8, 4.2 + bright * 1.1, mirror ? -0.25 : 0.25, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    };

    drawSide(leftTop, leftBot, false);
    drawSide(rightTop, rightBot, true);
  }

  function drawCheckerArch() {
    // 頂部翡翠金拱門光輝（對齊背景圖中央寶石拱門）
    const ax = VW * 0.5;
    const ay = 63;
    if (checkerGlow > 0.05 || Math.sin(time * 3) > 0.2) {
      const alpha = Math.min(1, 0.25 + checkerGlow * 0.75 + Math.max(0, Math.sin(time * 4)) * 0.18);
      ctx.save();
      const archG = ctx.createRadialGradient(ax, ay, 4, ax, ay, 34);
      archG.addColorStop(0, `rgba(110, 231, 183, ${alpha * 0.85})`);
      archG.addColorStop(0.55, `rgba(250, 204, 21, ${alpha * 0.35})`);
      archG.addColorStop(1, 'rgba(16, 185, 129, 0)');
      ctx.fillStyle = archG;
      ctx.beginPath();
      ctx.arc(ax, ay, 34, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 盤面中央翠綠感應門條（Checker Sensor Bar）
    const cL = project(CHECKER_MIN_X, CHECKER_Y);
    const cR = project(CHECKER_MAX_X, CHECKER_Y);
    const pulse = 0.5 + Math.sin(time * 6.5) * 0.25 + checkerGlow * 0.45;
    ctx.save();
    ctx.strokeStyle = `rgba(52, 211, 153, ${Math.min(1, pulse)})`;
    ctx.lineWidth = 4.5 + checkerGlow * 4;
    ctx.shadowColor = '#10b981';
    ctx.shadowBlur = 10 + checkerGlow * 14;
    ctx.beginPath();
    ctx.moveTo(cL.x, cL.y);
    ctx.lineTo(cR.x, cR.y);
    ctx.stroke();

    // 寶石小端帽
    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    ctx.arc(cL.x, cL.y, 3.4, 0, Math.PI * 2);
    ctx.arc(cR.x, cR.y, 3.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = 'rgba(209, 250, 229, 0.92)';
    ctx.font = '900 7.5px sans-serif';
    ctx.textAlign = 'center';
    ctx.strokeStyle = 'rgba(6, 78, 59, 0.9)';
    ctx.lineWidth = 2;
    ctx.strokeText('▼ CHECKER ▼', (cL.x + cR.x) * 0.5, cL.y - 6);
    ctx.fillText('▼ CHECKER ▼', (cL.x + cR.x) * 0.5, cL.y - 6);

    // 過關保留燈角標 (Stock Queue 1..8)
    if (checkerStock > 0) {
      const bx = cR.x + 12;
      const by = cL.y - 2;
      ctx.save();
      ctx.fillStyle = 'rgba(6, 78, 59, 0.94)';
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(bx - 13, by - 9, 28, 16, 8);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fef08a';
      ctx.font = '900 9.5px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`×${checkerStock}`, bx + 1, by - 0.5);
      ctx.restore();
    }
  }

  function drawGoldBucket() {
    if (!bucketAnim.active) return;
    const t = bucketAnim.t;
    const dur = bucketAnim.duration;
    let tilt = 0;
    let alpha = 1;
    let pouring = false;

    if (t < 0.16) {
      const u = t / 0.16;
      tilt = -0.92 * u;
      alpha = u;
    } else if (t < bucketAnim.pourEnd) {
      tilt = -0.92 + Math.sin(t * 26) * 0.06;
      pouring = true;
    } else {
      const u = (t - bucketAnim.pourEnd) / Math.max(0.01, dur - bucketAnim.pourEnd);
      tilt = -0.92 * (1 - u);
      alpha = Math.max(0, 1 - u);
    }

    const bx = VW * 0.5 + 18;
    const by = 32;

    ctx.save();
    ctx.globalAlpha = alpha;

    // 傾倒金光錐形光束
    if (pouring) {
      const coneG = ctx.createLinearGradient(VW * 0.5, 34, VW * 0.5, 118);
      coneG.addColorStop(0, 'rgba(254, 249, 195, 0.78)');
      coneG.addColorStop(0.55, 'rgba(250, 204, 21, 0.32)');
      coneG.addColorStop(1, 'rgba(250, 204, 21, 0)');
      ctx.fillStyle = coneG;
      ctx.beginPath();
      ctx.moveTo(VW * 0.5 - 12, 34);
      ctx.lineTo(VW * 0.5 + 12, 34);
      ctx.lineTo(VW * 0.5 + 68, 118);
      ctx.lineTo(VW * 0.5 - 68, 118);
      ctx.closePath();
      ctx.fill();
    }

    // 2.5D 傾斜黃金小幣桶
    ctx.translate(bx, by);
    ctx.rotate(tilt);

    const bodyG = ctx.createLinearGradient(-18, -16, 18, 16);
    bodyG.addColorStop(0, '#78350f');
    bodyG.addColorStop(0.28, '#f59e0b');
    bodyG.addColorStop(0.52, '#fef9c3');
    bodyG.addColorStop(0.78, '#eab308');
    bodyG.addColorStop(1, '#451a03');
    ctx.fillStyle = bodyG;
    ctx.strokeStyle = '#fffbeb';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-18, -14);
    ctx.lineTo(18, -14);
    ctx.lineTo(14, 16);
    ctx.lineTo(-14, 16);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 金桶口內緣與滿溢金幣高光
    ctx.fillStyle = '#451a03';
    ctx.beginPath();
    ctx.ellipse(0, -14, 18, 6.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    ctx.ellipse(0, -14, 14, 4.4, 0, 0, Math.PI * 2);
    ctx.fill();

    // 金箍條紋
    ctx.strokeStyle = 'rgba(255, 251, 235, 0.72)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-16, -2);
    ctx.lineTo(16, -2);
    ctx.stroke();

    ctx.restore();
  }

  function drawTopRailAndNozzles() {
    const drawNozzle = (nx) => {
      ctx.save();
      const glowing = wfNozzleGlow > 0.08;
      if (glowing) {
        const beam = ctx.createLinearGradient(nx, 14, nx, 128);
        beam.addColorStop(0, `rgba(254, 249, 195, ${0.88 * wfNozzleGlow})`);
        beam.addColorStop(0.5, `rgba(250, 204, 21, ${0.42 * wfNozzleGlow})`);
        beam.addColorStop(1, 'rgba(250, 204, 21, 0)');
        ctx.fillStyle = beam;
        ctx.beginPath();
        ctx.moveTo(nx - 11, 14);
        ctx.lineTo(nx + 11, 14);
        ctx.lineTo(nx + 28, 128);
        ctx.lineTo(nx - 28, 128);
        ctx.closePath();
        ctx.fill();
      }
      const ng = ctx.createLinearGradient(nx - 18, 3, nx + 18, 18);
      ng.addColorStop(0, glowing ? '#fef9c3' : '#64748b');
      ng.addColorStop(0.5, glowing ? '#f59e0b' : '#334155');
      ng.addColorStop(1, glowing ? '#b45309' : '#0f172a');
      ctx.fillStyle = ng;
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(nx - 18, 3, 36, 14, 6);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    };
    drawNozzle(76);
    drawNozzle(VW - 76);

    // 金屬滑軌
    const railG = ctx.createLinearGradient(0, 14, 0, 22);
    railG.addColorStop(0, '#fef08a');
    railG.addColorStop(0.5, '#b45309');
    railG.addColorStop(1, '#451a03');
    ctx.fillStyle = railG;
    ctx.fillRect(62, 16, VW - 124, 4);

    // 左右擺動雙管金屬發射頭 + 光束瞄準線
    const aimP = project(aimX, 16);
    const shooterY = 13 - aimRecoil * 4.5;

    ctx.save();
    const beamG = ctx.createLinearGradient(aimP.x, shooterY + 12, aimP.x, aimP.y + 42);
    beamG.addColorStop(0, 'rgba(56, 189, 248, 0.42)');
    beamG.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.strokeStyle = beamG;
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(aimP.x, shooterY + 12);
    ctx.lineTo(aimP.x, aimP.y + 42);
    ctx.stroke();
    ctx.restore();

    const sg = ctx.createLinearGradient(aimP.x - 16, shooterY, aimP.x + 16, shooterY + 18);
    sg.addColorStop(0, '#fef9c3');
    sg.addColorStop(0.42, '#f59e0b');
    sg.addColorStop(0.85, '#92400e');
    sg.addColorStop(1, '#451a03');
    ctx.fillStyle = sg;
    ctx.strokeStyle = '#fffbeb';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(aimP.x - 16, shooterY - 2, 32, 16, 6);
    ctx.fill();
    ctx.stroke();

    // 雙管出幣孔
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(aimP.x, shooterY + 10, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    ctx.arc(aimP.x, shooterY + 10, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawBoard() {
    if (!canvas.width || !canvas.height) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.save();
    const sx = canvas.width / VW;
    const sy = canvas.height / VH;
    ctx.scale(sx, sy);
    if (shakeTime > 0) {
      const k = shakeTime / 0.45;
      ctx.translate((Math.random() - 0.5) * 2 * shakeAmp * k, (Math.random() - 0.5) * 2 * shakeAmp * k);
    }

    // 1. 頂部金屬發射艙外殼 (y = 0..24) ＋ 機台底圖 (y = 22..346) ＋ 底部落幣閃光槽 (y = 346..380)
    const topBayG = ctx.createLinearGradient(0, 0, 0, 26);
    topBayG.addColorStop(0, '#14091d');
    topBayG.addColorStop(0.75, '#2b133d');
    topBayG.addColorStop(1, '#4a234f');
    ctx.fillStyle = topBayG;
    ctx.fillRect(0, 0, VW, 26);

    if (bgImg) {
      ctx.drawImage(bgImg, 0, BG_Y, VW, BG_H);
    } else {
      drawProceduralBg();
    }

    const chuteG = ctx.createLinearGradient(0, BG_Y + BG_H - 4, 0, VH);
    chuteG.addColorStop(0, '#5a3a14');
    chuteG.addColorStop(0.28, '#1a0c1f');
    chuteG.addColorStop(1, '#08030c');
    ctx.fillStyle = chuteG;
    ctx.fillRect(0, BG_Y + BG_H - 2, VW, VH - (BG_Y + BG_H) + 2);
    if (lipFlash > 0.05) {
      const glowG = ctx.createRadialGradient(VW * 0.5, BG_Y + BG_H + 8, 10, VW * 0.5, BG_Y + BG_H + 8, 150);
      glowG.addColorStop(0, `rgba(253, 224, 71, ${lipFlash * 0.42})`);
      glowG.addColorStop(1, 'rgba(253, 224, 71, 0)');
      ctx.fillStyle = glowG;
      ctx.fillRect(0, BG_Y + BG_H - 2, VW, 38);
    }
    ctx.fillStyle = 'rgba(253, 224, 71, 0.25)';
    ctx.fillRect(28, BG_Y + BG_H + 10, VW - 56, 2);
    ctx.fillStyle = 'rgba(254, 240, 138, 0.52)';
    ctx.font = '800 8px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('▼  MEDAL OUT  ▼', VW * 0.5, VH - 10);

    // 2. 兩側霓虹 LED 跑馬燈護欄
    drawLedRails();

    // 3. 翡翠金 Checker 拱門與感應條
    drawCheckerArch();

    // 4. 前緣得分金色檔條閃光
    if (lipFlash > 0.04) {
      const bl = project(0, BOARD_H);
      const br = project(BOARD_W, BOARD_H);
      ctx.save();
      ctx.strokeStyle = `rgba(254, 240, 138, ${lipFlash * 0.9})`;
      ctx.lineWidth = 5 + lipFlash * 4;
      ctx.shadowColor = '#facc15';
      ctx.shadowBlur = 16;
      ctx.beginPath();
      ctx.moveTo(bl.x, bl.y);
      ctx.lineTo(br.x, br.y);
      ctx.stroke();
      ctx.restore();
    }

    // 5. 3D 往復推進台（含動態陰影與拉絲金立面）
    drawPusher3D();

    // 6. 離屏精靈 Y 軸深度排序繪製（嚴格 1:1 物理半徑 + 近大遠小透視 + AO 遮蔽陰影 + 多層玻璃球）
    const aspectFix = Math.min(1.06, Math.max(0.64, sx / sy));
    const drawList = items.slice().sort((a, b) => a.y - b.y || a.z - b.z);
    for (let i = 0; i < drawList.length; i += 1) {
      const it = drawList[i];
      const p = project(it.x, it.y);
      const upperLift = it.onUpper && !it.fallingOut ? 8.0 : 0;
      const airLift = it.z * 0.78;
      const dx = p.x;
      const dy = p.y - upperLift - airLift;

      if (isCoinKind(it.kind)) {
        const sp = it.kind === 'bigGold' ? sprites.coinBigGold : (it.kind === 'gold' ? sprites.coinGold : sprites.coinSilver);
        // 幣面金屬直徑嚴格對齊物理直徑 (2 * r * pxPerBoard)，精靈內金屬寬佔 52/72
        const metalDiam = 2 * it.r * p.pxPerBoard;
        const w = metalDiam * (72 / 52);
        const h = w * (58 / 72) * (p.aspectY / 0.50) * aspectFix;

        // 上層彈落到下層時繪製拉開的投影
        if (it.z > 2 && !it.fallingOut) {
          ctx.fillStyle = `rgba(6, 2, 12, ${Math.max(0.14, 0.36 - it.z * 0.008)})`;
          ctx.beginPath();
          ctx.ellipse(dx, p.y - upperLift + 2, metalDiam * 0.44, metalDiam * p.aspectY * 0.4 * aspectFix, 0, 0, Math.PI * 2);
          ctx.fill();
        }

        // 瀑布高速金幣殘影
        if (it.fromWf && it.z > 4) {
          ctx.save();
          ctx.strokeStyle = 'rgba(254, 240, 138, 0.52)';
          ctx.lineWidth = 2.6 * p.scale;
          ctx.beginPath();
          ctx.moveTo(dx, dy);
          ctx.lineTo(dx - it.vx * 0.08, dy - 13 * p.scale);
          ctx.stroke();
          ctx.restore();
        }

        if (it.fallingOut === 'front') {
          // 前緣俯仰翻滾掉落動畫（翻出側邊厚齒＋閃爍反光）
          const f = Math.min(1, it.fallLife / 0.42);
          const pitchCos = Math.cos(it.flipPitch);
          const edgeOn = Math.abs(pitchCos) < 0.34;
          ctx.save();
          ctx.globalAlpha = Math.max(0, 1 - f * 0.85);
          ctx.translate(dx, dy);
          ctx.rotate(Math.sin(it.rot) * 0.42);
          ctx.scale(1, Math.max(0.22, Math.abs(pitchCos)));
          ctx.drawImage(sp, -w * 0.5, -h * 0.42, w, h);
          if (edgeOn) {
            ctx.fillStyle = 'rgba(255, 251, 235, 0.72)';
            ctx.fillRect(-metalDiam * 0.46, -2.2, metalDiam * 0.92, 4.4);
          }
          ctx.restore();
        } else {
          ctx.drawImage(sp, dx - w * 0.5, dy - h * 0.42, w, h);

          // AO 堆疊壓暗邊角陰影
          if (it.occluded > 0.2) {
            ctx.fillStyle = `rgba(10, 2, 16, ${Math.min(0.32, it.occluded * 0.14)})`;
            ctx.beginPath();
            ctx.ellipse(dx, dy + h * 0.1, metalDiam * 0.46, h * 0.28, 0, 0, Math.PI);
            ctx.fill();
          }

          // 隨位置掃動的微斜金屬鏡面高光閃爍
          const sweep = Math.sin(it.x * 0.045 + it.y * 0.032 - time * 2.4 + it.shimmer * 0.4);
          if (sweep > 0.955) {
            ctx.fillStyle = `rgba(255, 255, 255, ${(sweep - 0.955) * 18})`;
            ctx.beginPath();
            ctx.arc(dx - w * 0.14, dy - h * 0.12, 1.9 * p.scale, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      } else {
        // 多層次透明玻璃球：shadow → 微微旋轉的 base → 固定光源 gloss
        const bundle = sprites.balls[it.kind] || sprites.balls.orb;
        const ballDiam = 2 * it.r * p.pxPerBoard;
        const sw = ballDiam * (96 / 62);
        const sh = sw * aspectFix;
        const ballY = dy - it.r * 0.42 * p.pxPerBoard * aspectFix;

        ctx.save();
        if (it.fallingOut === 'front') {
          ctx.globalAlpha = Math.max(0, 1 - it.fallLife / 0.42);
        }
        // 1) 接地投影
        ctx.drawImage(bundle.shadow, dx - sw * 0.5, p.y - upperLift - sh * 0.46, sw, sh);
        // 2) 內部折射體（隨速度微幅滾動）
        ctx.save();
        ctx.translate(dx, ballY);
        ctx.rotate(Math.sin(it.rot) * 0.24);
        ctx.drawImage(bundle.base, -sw * 0.5, -sh * 0.5, sw, sh);
        ctx.restore();
        // 3) 固定光源彎月高光與環境反光邊
        ctx.drawImage(bundle.gloss, dx - sw * 0.5, ballY - sh * 0.5, sw, sh);
        ctx.restore();
      }
    }

    // 7. 頂部金屬滑軌、雙瀑布噴口與 2.5D 黃金小幣桶傾倒演出
    drawTopRailAndNozzles();
    drawGoldBucket();

    // 8. 過關衝擊波環
    for (let i = 0; i < shockwaves.length; i += 1) {
      const sw = shockwaves[i];
      const alpha = Math.max(0, 1 - sw.life / sw.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = sw.color;
      ctx.lineWidth = 3.2 * alpha + 1;
      ctx.beginPath();
      ctx.ellipse(sw.x, sw.y, sw.r, sw.r * 0.58, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 9. 火花粒子
    for (let i = 0; i < particles.length; i += 1) {
      const pt = particles[i];
      const alpha = Math.max(0, 1 - pt.life / pt.maxLife);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 10. 瀑布剩餘橫條
    if (wfRemaining > 0) {
      ctx.fillStyle = wfFever ? 'rgba(127, 29, 29, 0.88)' : 'rgba(15, 7, 26, 0.78)';
      ctx.strokeStyle = wfFever ? '#fff' : '#fde047';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(VW * 0.5 - 96, 26, 192, 20, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fef08a';
      ctx.font = '900 10.5px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(wfFever ? `🔥 FEVER ×${wfMult}・剩 ${wfRemaining} 枚` : `💰 瀑布狂噴：剩 ${wfRemaining} 枚`, VW * 0.5, 36);
    }

    // 11. 跳字（含 3D 金屬大字）
    for (let i = 0; i < floatingPopups.length; i += 1) {
      const fp = floatingPopups[i];
      const alpha = Math.max(0, 1 - fp.life / fp.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.textAlign = 'center';
      if (fp.big) {
        const bounce = fp.life < 0.16 ? 1 + (0.16 - fp.life) * 2.2 : 1;
        ctx.translate(fp.x, fp.y);
        ctx.scale(bounce, bounce);
        ctx.font = '900 18px sans-serif';
        ctx.lineWidth = 4.5;
        ctx.strokeStyle = '#451a03';
        ctx.strokeText(fp.text, 0, 0);
        const tg = ctx.createLinearGradient(0, -10, 0, 8);
        tg.addColorStop(0, '#fffbeb');
        tg.addColorStop(0.5, fp.color);
        tg.addColorStop(1, '#f59e0b');
        ctx.fillStyle = tg;
        ctx.fillText(fp.text, 0, 0);
      } else {
        ctx.font = '900 12.5px sans-serif';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(0,0,0,0.82)';
        ctx.strokeText(fp.text, fp.x, fp.y);
        ctx.fillStyle = fp.color;
        ctx.fillText(fp.text, fp.x, fp.y);
      }
      ctx.restore();
    }

    // 12. 大獎金光閃邊
    if (edgeFlash > 0.02) {
      ctx.save();
      ctx.strokeStyle = `rgba(254, 240, 138, ${edgeFlash * 0.7})`;
      ctx.lineWidth = 10;
      ctx.strokeRect(2, 2, VW - 4, VH - 4);
      ctx.restore();
    }

    ctx.restore();
  }

  function loop(ts) {
    if (!alive) return;
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
    lastTs = ts;
    stepPhysics(dt);
    drawBoard();
    rafId = window.requestAnimationFrame(loop);
  }

  let dragging = false;
  const onPointerDown = (e) => {
    dragging = true;
    try { canvas.setPointerCapture(e.pointerId); } catch {}
    setAimFromClient(e.clientX, e.clientY);
  };
  const onPointerMove = (e) => {
    if (!dragging) return;
    setAimFromClient(e.clientX, e.clientY);
  };
  const onPointerUp = (e) => {
    dragging = false;
    try { canvas.releasePointerCapture(e.pointerId); } catch {}
  };
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);

  seedInitialBoard();
  resize();
  rafId = window.requestAnimationFrame(loop);

  return {
    fireCoin,
    fireBurst,
    nudgeAim,
    spawnMegaBall,
    spawnMonopolyBall,
    spawnBonusBurst,
    startWaterfall,
    fastForwardWaterfall,
    setCheckerStock(n) {
      checkerStock = Math.max(0, Math.min(8, Math.floor(Number(n) || 0)));
    },
    getActiveCoinCount: countActiveCoins,
    isWaterfallActive: () => wfRemaining > 0,
    getWaterfallRemaining: () => wfRemaining,
    destroy() {
      alive = false;
      pendingDrops = [];
      cancelBgLoad();
      if (rafId) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener('resize', resize);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
    }
  };
}
