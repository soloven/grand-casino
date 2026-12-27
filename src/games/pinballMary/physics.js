import { audio } from '../../core/audio.js';

const SUBSTEPS = 6;
const GRAVITY = 1.48;
const MAX_SPEED = 3.15;
const AIR_DAMP = 0.9992;
const NAIL_BOUNCE = 0.68;
const RUBBER_BOUNCE = 0.92;
const WALL_BOUNCE = 0.64;
const RAIL_BOUNCE = 0.80;

const LEFT_X = 0.042;
const LANE_DIV_X = 0.900;
const RIGHT_X = 0.960; // 與穹頂右側 0.501+0.459=0.960 精準切線銜接
const LANE_TOP_Y = 0.275; // 略低於 DOME_CY=0.270，確保出口順暢無阻
const LANE_CAP_R = 0.008;
const TOP_Y = 0.050;
const BOTTOM_Y = 0.958;

const DOME_CX = 0.501;
const DOME_CY = 0.270;
const DOME_RX = 0.459;
const DOME_RY = 0.220;

const BALL_R = 0.019;
const NAIL_R = 0.0102;
const MIN_GAP = 2.75 * BALL_R; // > 2.7 × ballRadius 淨距硬性規範

// 縮小且無隱藏吸力的真實球洞（移除底部中央無腦 +2球，改為高難度側邊 +1球）
const HOLE_DEFS = [
  { id: 's1', x: 0.165, y: 0.365, r: 0.032, kind: 'score', label: '10', color: '#facc15', glow: '#fef08a', pts: 10 },
  { id: 's2', x: 0.770, y: 0.365, r: 0.032, kind: 'score', label: '10', color: '#facc15', glow: '#fef08a', pts: 10 },
  { id: 'rb', x: 0.465, y: 0.420, r: 0.036, kind: 'rainbow', label: '★', color: '#ec4899', glow: '#67e8f9', pts: 25 },
  { id: 'm1', x: 0.300, y: 0.530, r: 0.032, kind: 'mult', label: '×倍', color: '#ef4444', glow: '#fca5a5', pts: 12 },
  { id: 'm2', x: 0.630, y: 0.530, r: 0.032, kind: 'mult', label: '×倍', color: '#ef4444', glow: '#fca5a5', pts: 12 },
  { id: 'g1', x: 0.215, y: 0.680, r: 0.032, kind: 'gift', label: '禮', color: '#a855f7', glow: '#e9d5ff', pts: 15 },
  { id: 'g2', x: 0.715, y: 0.680, r: 0.032, kind: 'gift', label: '禮', color: '#a855f7', glow: '#e9d5ff', pts: 15 },
  { id: 's3', x: 0.145, y: 0.805, r: 0.031, kind: 'score', label: '15', color: '#f59e0b', glow: '#fde68a', pts: 15 },
  { id: 's4', x: 0.785, y: 0.805, r: 0.031, kind: 'score', label: '15', color: '#f59e0b', glow: '#fde68a', pts: 15 },
  { id: 'bn', x: 0.790, y: 0.610, r: 0.030, kind: 'bonus', label: '+1球', color: '#10b981', glow: '#6ee7b7', pts: 15 }
];

// 4 顆不對稱錯落的頂部高彈力橡膠分流釘
const TOP_DIVERTER_DEFS = [
  { id: 'd1', x: 0.800, y: 0.152, r: 0.0125, color: '#22d3ee' },
  { id: 'd2', x: 0.665, y: 0.122, r: 0.0125, color: '#facc15' },
  { id: 'd3', x: 0.525, y: 0.148, r: 0.0125, color: '#22d3ee' },
  { id: 'd4', x: 0.355, y: 0.125, r: 0.0125, color: '#facc15' }
];

// 左上角滿力過衝懲罰緩衝塊（85%~100% 滿力會猛撞彈向邊緣兩側／落空槽）
const SLAM_BUMPER = { id: 'slam_l', x: 0.135, y: 0.185, r: 0.024, color: '#ef4444', glow: '#fca5a5' };

// 3 顆發光彈力碰碰菇（三角交錯）
const BUMPER_DEFS = [
  { id: 'b1', x: 0.270, y: 0.295, r: 0.027, color: '#ec4899', glow: '#f9a8d4', pts: 3 },
  { id: 'b2', x: 0.660, y: 0.295, r: 0.027, color: '#06b6d4', glow: '#a5f3fc', pts: 3 },
  { id: 'b3', x: 0.465, y: 0.595, r: 0.026, color: '#f59e0b', glow: '#fde68a', pts: 3 }
];

// 2 個緩慢旋轉小風車撥片
const SPINNER_DEFS = [
  { id: 'sp1', x: 0.145, y: 0.555, len: 0.034, baseOmega: 1.9, color: '#a78bfa' },
  { id: 'sp2', x: 0.785, y: 0.468, len: 0.032, baseOmega: -1.9, color: '#38bdf8' }
];

// 守衛中央 ★ 彩虹洞的 3 顆銅釘（嚴守淨距 >= 2.75 × BALL_R）
const GUARD_NAILS = [
  { id: 'gn1', x: 0.465, y: 0.312, r: 0.011 },
  { id: 'gn2', x: 0.362, y: 0.390, r: 0.011 },
  { id: 'gn3', x: 0.568, y: 0.390, r: 0.011 }
];

// 縮短並拉開缺口的斜向導軌，配合底部左中右 3 條清楚的 0分 落空回收通道
const DEFLECTORS = [
  { x1: 0.042, y1: 0.435, x2: 0.105, y2: 0.482, color: '#38bdf8' },
  { x1: 0.900, y1: 0.435, x2: 0.840, y2: 0.482, color: '#38bdf8' },
  { x1: 0.042, y1: 0.855, x2: 0.135, y2: 0.920, color: '#f43f5e' },
  { x1: 0.900, y1: 0.855, x2: 0.805, y2: 0.920, color: '#f43f5e' }
];

// 底部 3 條「0分 落空」通道短分隔柱
const DRAIN_POSTS = [
  { id: 'dp1', x: 0.315, y: 0.918, r: 0.011 },
  { id: 'dp2', x: 0.615, y: 0.918, r: 0.011 }
];

const RAW_NAILS = [
  [0.21, 0.22], [0.36, 0.24], [0.57, 0.24], [0.74, 0.23],
  [0.10, 0.30], [0.83, 0.30],
  [0.37, 0.48], [0.56, 0.48],
  [0.37, 0.65], [0.56, 0.65],
  [0.11, 0.74], [0.83, 0.74],
  [0.33, 0.73], [0.60, 0.73],
  [0.465, 0.73],
  [0.26, 0.82], [0.40, 0.83], [0.53, 0.83], [0.67, 0.82]
];

function closestPointOnSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-8) return { x: x1, y: y1 };
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return { x: x1 + t * dx, y: y1 + t * dy };
}

function distPointToSegment(px, py, x1, y1, x2, y2) {
  const cp = closestPointOnSegment(px, py, x1, y1, x2, y2);
  return Math.hypot(px - cp.x, py - cp.y);
}

function buildSafeNails(holes, diverters, bumpers, spinners) {
  const safe = GUARD_NAILS.map((g) => ({ ...g, flash: 0, guard: true }));
  let idx = 0;
  for (const [x, y] of RAW_NAILS) {
    if (x - NAIL_R - LEFT_X < MIN_GAP) continue;
    if (LANE_DIV_X - (x + NAIL_R) < MIN_GAP) continue;
    if (y - NAIL_R - TOP_Y < MIN_GAP) continue;
    if (BOTTOM_Y - (y + NAIL_R) < MIN_GAP) continue;
    // 避開頂部移動擋板掃描區 (y ∈ [0.16..0.245], x ∈ [0.27..0.66])
    if (y > 0.16 && y < 0.245 && x > 0.26 && x < 0.67) continue;

    let ok = true;
    for (const h of holes) {
      if (Math.hypot(x - h.x, y - h.y) - (NAIL_R + h.r) < MIN_GAP * 0.85) { ok = false; break; }
    }
    if (!ok) continue;
    for (const d of diverters) {
      if (Math.hypot(x - d.x, y - d.y) - (NAIL_R + d.r) < MIN_GAP) { ok = false; break; }
    }
    if (!ok) continue;
    if (Math.hypot(x - SLAM_BUMPER.x, y - SLAM_BUMPER.y) - (NAIL_R + SLAM_BUMPER.r) < MIN_GAP) continue;
    for (const bp of bumpers) {
      if (Math.hypot(x - bp.x, y - bp.y) - (NAIL_R + bp.r) < MIN_GAP) { ok = false; break; }
    }
    if (!ok) continue;
    for (const sp of spinners) {
      if (Math.hypot(x - sp.x, y - sp.y) - (NAIL_R + sp.len) < MIN_GAP) { ok = false; break; }
    }
    if (!ok) continue;
    for (const seg of DEFLECTORS) {
      if (distPointToSegment(x, y, seg.x1, seg.y1, seg.x2, seg.y2) - (NAIL_R + 0.008) < MIN_GAP) { ok = false; break; }
    }
    if (!ok) continue;
    for (const dp of DRAIN_POSTS) {
      if (Math.hypot(x - dp.x, y - dp.y) - (NAIL_R + dp.r) < MIN_GAP) { ok = false; break; }
    }
    if (!ok) continue;
    for (const prev of safe) {
      if (Math.hypot(x - prev.x, y - prev.y) - (NAIL_R + prev.r) < MIN_GAP) { ok = false; break; }
    }
    if (ok) safe.push({ id: `n${idx++}`, x, y, r: NAIL_R, flash: 0, guard: false });
  }
  return safe;
}

export function createPinballPhysics(canvas, callbacks = {}) {
  const ctx = canvas.getContext('2d');
  const onHoleHit = callbacks.onHoleHit || (() => {});
  const onBumperHit = callbacks.onBumperHit || (() => {});
  const onBallRefund = callbacks.onBallRefund || (() => {});
  const onDrain = callbacks.onDrain || (() => {});
  const onClink = callbacks.onClink || (() => {});

  const holes = HOLE_DEFS.map((h) => ({ ...h, hot: false, flash: 0 }));
  const diverters = TOP_DIVERTER_DEFS.map((d) => ({ ...d, flash: 0 }));
  const bumpers = BUMPER_DEFS.map((bp) => ({ ...bp, flash: 0, pop: 0 }));
  const spinners = SPINNER_DEFS.map((sp, i) => ({ ...sp, angle: i * 0.9, omega: sp.baseOmega, flash: 0 }));
  const nails = buildSafeNails(holes, diverters, bumpers, spinners);
  let slamFlash = 0;

  // 頂部緩慢左右移動擋板（打破固定力道公式）
  const movingDeflector = { x: 0.465, y: 0.205, halfW: 0.056, vx: 0, flash: 0 };

  let balls = [];
  let sparks = [];
  let ripples = [];
  let pullPreview = 0;
  let shakeTime = 0;
  let shakeAmp = 0;
  let hotSet = new Set();
  let time = 0;
  let lastTs = 0;
  let rafId = 0;
  let alive = true;

  let stats = { refunded: 0, bumperHits: 0, watchdogTriggers: 0, maxStuckTime: 0, drains: 0, hits: 0 };

  let width = 376;
  let height = 370;
  let dpr = 1;
  let viewOx = 0;
  let viewOy = 0;
  let viewW = 370;
  let viewH = 364;

  function pickHotHoles() {
    hotSet.clear();
    const pool = holes.filter((h) => h.kind !== 'rainbow' && h.kind !== 'bonus');
    const count = Math.random() < 0.45 ? 2 : 1;
    const shuffled = [...pool].sort(() => Math.random() - 0.5);
    for (let i = 0; i < Math.min(count, shuffled.length); i += 1) hotSet.add(shuffled[i].id);
    for (const h of holes) h.hot = hotSet.has(h.id);
  }
  pickHotHoles();

  function updateViewportMetrics() {
    // 近乎滿寬撐滿機台內框（徹底消除左右大藍邊），保留正圓繪製比例
    const padX = 3;
    const padY = 3;
    const availW = Math.max(120, width - padX * 2);
    const availH = Math.max(120, height - padY * 2);
    viewW = Math.min(availW, availH * 1.18);
    viewH = Math.min(availH, viewW * 1.28);
    if (viewH < availH * 0.90) {
      viewH = availH;
    }
    viewOx = (width - viewW) * 0.5;
    viewOy = (height - viewH) * 0.5;
  }

  const px = (x) => viewOx + x * viewW;
  const py = (y) => viewOy + y * viewH;
  const pr = (r) => r * Math.min(viewW, viewH);

  function resize(forceDraw = false) {
    if (!alive) return;
    const parent = canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    const nextW = Math.max(120, Math.floor(rect.width));
    const nextH = Math.max(120, Math.floor(rect.height));
    const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.floor(nextW * nextDpr);
    const targetH = Math.floor(nextH * nextDpr);

    if (canvas.width !== targetW || canvas.height !== targetH || dpr !== nextDpr) {
      width = nextW;
      height = nextH;
      dpr = nextDpr;
      canvas.width = targetW;
      canvas.height = targetH;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      updateViewportMetrics();
      if (forceDraw) render();
    } else if (forceDraw) {
      updateViewportMetrics();
      render();
    }
  }

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => resize(true)) : null;
  if (ro && canvas.parentElement) ro.observe(canvas.parentElement);
  const onWinResize = () => resize(true);
  window.addEventListener('resize', onWinResize, { passive: true });
  resize(false);

  function addSpark(x, y, color = '#fde68a', count = 4) {
    for (let i = 0; i < count; i += 1) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 0.25 + Math.random() * 0.55;
      sparks.push({ x, y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd, life: 0.2 + Math.random() * 0.16, maxLife: 0.36, color, r: 1.5 + Math.random() * 1.8 });
    }
    if (sparks.length > 72) sparks.splice(0, sparks.length - 72);
  }

  function addRipple(x, y, color = '#fde047', maxR = 0.095) {
    ripples.push({ x, y, r: 0.018, maxR, life: 0.36, maxLife: 0.36, color });
  }

  function launchBall(power = 0.62) {
    const p = Math.max(0.08, Math.min(1, power));
    // 低力道 (<0.22) 自動退球；中力道 (0.45~0.78) 控球區；滿力 (0.85~1.0) 過衝猛撞左上反彈
    let baseSpeed;
    if (p < 0.22) {
      baseSpeed = 0.90 + p * 2.1;
    } else if (p >= 0.85) {
      baseSpeed = 2.68 + (p - 0.85) * 2.2; // 過衝高速
    } else {
      baseSpeed = 1.66 + (p - 0.22) * 1.38;
    }
    const speedJitter = 0.92 + Math.random() * 0.16;
    balls.push({
      x: (LANE_DIV_X + RIGHT_X) * 0.5,
      y: 0.855,
      vx: -0.01 + (Math.random() - 0.5) * 0.02,
      vy: -baseSpeed * speedJitter,
      spin: (Math.random() - 0.5) * 1.6,
      launchPower: p,
      r: BALL_R,
      inLane: true,
      everExitedLane: false,
      trail: [],
      age: 0,
      snapX: (LANE_DIV_X + RIGHT_X) * 0.5,
      snapY: 0.855,
      stuckTime: 0,
      watchdogStage: 0,
      ignoreObsId: null,
      ignoreTimer: 0,
      captured: false,
      captureHole: null,
      captureTimer: 0
    });
    addSpark((LANE_DIV_X + RIGHT_X) * 0.5, 0.88, p >= 0.85 ? '#f87171' : '#fde047', 5);
    if (balls.length > 10) {
      const old = balls.findIndex((b) => !b.captured);
      if (old >= 0) balls.splice(old, 1);
    }
    return true;
  }

  function nudge() {
    shakeTime = 0.22;
    shakeAmp = 4.2;
    for (const b of balls) {
      if (b.captured) continue;
      b.vx += (Math.random() - 0.5) * 0.52;
      b.vy -= 0.18 + Math.random() * 0.16;
      b.stuckTime = 0;
      b.watchdogStage = 0;
    }
    audio.btn();
    audio.vibrate([18, 12, 18]);
  }

  function collideCircleObstacle(b, obsId, ox, oy, or, bounce, opts = {}) {
    if (b.ignoreObsId === obsId && b.ignoreTimer > 0) return false;
    const dx = b.x - ox;
    const dy = b.y - oy;
    const dist = Math.hypot(dx, dy);
    const minD = b.r + or;
    if (dist >= minD) return false;

    const nx = dist > 1e-6 ? dx / dist : (Math.random() < 0.5 ? -1 : 1);
    const ny = dist > 1e-6 ? dy / dist : -1;
    b.x = ox + nx * (minD + 0.0006);
    b.y = oy + ny * (minD + 0.0006);

    const vn = b.vx * nx + b.vy * ny;
    if (vn < 0) {
      b.vx -= (1 + bounce) * vn * nx;
      b.vy -= (1 + bounce) * vn * ny;

      if (opts.isBumper) {
        const boost = 1.25 + Math.random() * 0.10;
        b.vx *= boost;
        b.vy *= boost;
        const spd = Math.hypot(b.vx, b.vy);
        if (spd < 1.12) {
          b.vx = nx * 1.14 + (Math.random() - 0.5) * 0.24;
          b.vy = ny * 1.14 - 0.12;
        }
      }

      if (opts.isSlam) {
        // 滿力過衝撞擊左上緩衝塊：強力彈向邊緣兩側與落空槽
        b.vx = Math.abs(b.vx) * (Math.random() < 0.55 ? 0.55 : -0.65) + (Math.random() < 0.55 ? 0.95 : -0.45);
        b.vy = Math.max(0.45, Math.abs(b.vy) * 0.85);
      }

      b.vx += (Math.random() - 0.5) * 0.048;
      b.spin = Math.max(-3.2, Math.min(3.2, b.spin + (Math.random() - 0.5) * 0.85));

      if (dy < 0 && Math.abs(dx) < 0.15 * minD && Math.abs(b.vx) < 0.12) {
        b.vx = (Math.random() < 0.5 ? -1 : 1) * (0.14 + Math.random() * 0.08);
      }
      return true;
    }
    return false;
  }

  function findNearestObstacleId(b) {
    let bestId = null;
    let bestDist = 99;
    const check = (id, x, y, r) => {
      const d = Math.hypot(b.x - x, b.y - y) - r;
      if (d < bestDist) { bestDist = d; bestId = id; }
    };
    for (const n of nails) check(n.id, n.x, n.y, n.r);
    for (const d of diverters) check(d.id, d.x, d.y, d.r);
    for (const bp of bumpers) check(bp.id, bp.x, bp.y, bp.r);
    for (const dp of DRAIN_POSTS) check(dp.id, dp.x, dp.y, dp.r);
    check(SLAM_BUMPER.id, SLAM_BUMPER.x, SLAM_BUMPER.y, SLAM_BUMPER.r);
    check('lane_cap', LANE_DIV_X, LANE_TOP_Y, LANE_CAP_R);
    return bestId;
  }

  function stepPhysics(dt) {
    const subDt = dt / SUBSTEPS;

    // 頂部移動擋板往返擺動
    const prevMx = movingDeflector.x;
    movingDeflector.x = 0.465 + Math.sin(time * 1.45) * 0.14;
    movingDeflector.vx = (movingDeflector.x - prevMx) / Math.max(0.001, dt);
    if (movingDeflector.flash > 0) movingDeflector.flash = Math.max(0, movingDeflector.flash - dt * 4);
    if (slamFlash > 0) slamFlash = Math.max(0, slamFlash - dt * 4);

    for (const sp of spinners) {
      sp.angle += sp.omega * dt;
      sp.omega += (sp.baseOmega - sp.omega) * Math.min(1, dt * 1.8);
      if (sp.flash > 0) sp.flash = Math.max(0, sp.flash - dt * 4);
    }

    for (let s = 0; s < SUBSTEPS; s += 1) {
      for (const b of balls) {
        if (b.captured) continue;

        if (b.ignoreTimer > 0) {
          b.ignoreTimer -= subDt;
          if (b.ignoreTimer <= 0) b.ignoreObsId = null;
        }

        b.vy += GRAVITY * subDt;
        if (!b.inLane) b.vx += b.spin * 0.085 * subDt;
        b.vx *= Math.pow(AIR_DAMP, subDt * 60);
        b.vy *= Math.pow(AIR_DAMP, subDt * 60);

        const spd = Math.hypot(b.vx, b.vy);
        if (spd > MAX_SPEED) {
          const k = MAX_SPEED / spd;
          b.vx *= k;
          b.vy *= k;
        }

        b.x += b.vx * subDt;
        b.y += b.vy * subDt;

        // 頂部弧形穹頂（真實內縮 rxEff/ryEff，絕不壓縮發射道）
        if (b.y < DOME_CY) {
          const rxEff = Math.max(0.05, DOME_RX - b.r);
          const ryEff = Math.max(0.05, DOME_RY - b.r);
          const nx = (b.x - DOME_CX) / rxEff;
          const ny = (b.y - DOME_CY) / ryEff;
          const d = Math.hypot(nx, ny);
          if (d > 1.0) {
            b.x = DOME_CX + (nx / d) * rxEff;
            b.y = DOME_CY + (ny / d) * ryEff;
            let gx = (b.x - DOME_CX) / (rxEff * rxEff);
            let gy = (b.y - DOME_CY) / (ryEff * ryEff);
            const glen = Math.hypot(gx, gy) || 1;
            gx /= glen;
            gy /= glen;
            const vn = b.vx * gx + b.vy * gy;
            if (vn > 0) {
              const restit = b.inLane ? 0.14 : WALL_BOUNCE * 0.55;
              b.vx -= (1 + restit) * vn * gx;
              b.vy -= (1 + restit) * vn * gy;
              if (b.inLane && b.vy < 0.3) b.vx -= 0.04;
            }
          }
        }

        // 左牆（滿力過衝撞左牆反彈更強，防止順滑進中間）
        if (b.x - b.r < LEFT_X) {
          b.x = LEFT_X + b.r;
          const leftBounce = b.launchPower >= 0.85 ? 0.90 : WALL_BOUNCE;
          if (b.vx < 0) b.vx = -b.vx * leftBounce;
        }
        if (b.x + b.r > RIGHT_X) {
          b.x = RIGHT_X - b.r;
          if (b.vx > 0) b.vx = -b.vx * WALL_BOUNCE;
        }
        if (b.y - b.r < TOP_Y) {
          b.y = TOP_Y + b.r;
          if (b.vy < 0) b.vy = Math.abs(b.vy) * 0.35;
        }

        collideCircleObstacle(b, 'lane_cap', LANE_DIV_X, LANE_TOP_Y, LANE_CAP_R, WALL_BOUNCE);

        if (b.y > LANE_TOP_Y) {
          if (b.inLane) {
            if (b.x - b.r < LANE_DIV_X && b.x > LANE_DIV_X - 0.035) {
              b.x = LANE_DIV_X + b.r;
              if (b.vx < 0) b.vx = -b.vx * 0.35;
            }
          } else if (b.x + b.r > LANE_DIV_X) {
            b.x = LANE_DIV_X - b.r;
            if (b.vx > 0) b.vx = -b.vx * WALL_BOUNCE;
          }
        } else if (b.inLane && b.x < LANE_DIV_X - b.r * 0.4) {
          b.inLane = false;
          b.everExitedLane = true;
          const vMag = Math.max(0.75, Math.hypot(b.vx, b.vy) * (0.90 + Math.random() * 0.20));
          const ang = Math.atan2(b.vy, b.vx) + (Math.random() - 0.5) * 0.28;
          b.vx = Math.cos(ang) * vMag;
          b.vy = Math.sin(ang) * vMag;
          b.spin = (Math.random() - 0.5) * 2.4;
        }

        if (!b.inLane) {
          // 1. 高彈性斜向導軌
          for (const seg of DEFLECTORS) {
            const cp = closestPointOnSegment(b.x, b.y, seg.x1, seg.y1, seg.x2, seg.y2);
            const dx = b.x - cp.x;
            const dy = b.y - cp.y;
            const dist = Math.hypot(dx, dy);
            const minD = b.r + 0.008;
            if (dist < minD && dist > 1e-6) {
              const nx = dx / dist;
              const ny = dy / dist;
              b.x = cp.x + nx * minD;
              b.y = cp.y + ny * minD;
              const vn = b.vx * nx + b.vy * ny;
              if (vn < 0) {
                b.vx -= (1 + RAIL_BOUNCE) * vn * nx;
                b.vy -= (1 + RAIL_BOUNCE) * vn * ny;
                if (s === 0 && Math.abs(vn) > 0.30) {
                  addSpark(cp.x, cp.y, seg.color, 3);
                  onClink();
                }
              }
            }
          }

          // 2. 底部 3 條落空通道短分隔柱
          for (const dp of DRAIN_POSTS) {
            if (collideCircleObstacle(b, dp.id, dp.x, dp.y, dp.r, WALL_BOUNCE)) {
              if (s === 0) onClink();
            }
          }

          // 3. 頂部移動擋板（打破固定力道公式）
          {
            const mx1 = movingDeflector.x - movingDeflector.halfW;
            const mx2 = movingDeflector.x + movingDeflector.halfW;
            const my = movingDeflector.y;
            const cp = closestPointOnSegment(b.x, b.y, mx1, my, mx2, my);
            const dx = b.x - cp.x;
            const dy = b.y - cp.y;
            const dist = Math.hypot(dx, dy);
            const minD = b.r + 0.008;
            if (dist < minD && dist > 1e-6) {
              const nx = dx / dist;
              const ny = dy / dist;
              b.x = cp.x + nx * minD;
              b.y = cp.y + ny * minD;
              const vn = b.vx * nx + b.vy * ny;
              if (vn < 0) {
                b.vx -= (1 + 0.88) * vn * nx;
                b.vy -= (1 + 0.88) * vn * ny;
                b.vx += movingDeflector.vx * 0.45 + (Math.random() - 0.5) * 0.14;
                if (dy < 0 && Math.abs(b.vx) < 0.14) b.vx = (Math.random() < 0.5 ? -1 : 1) * 0.22;
                movingDeflector.flash = 1;
                if (s === 0) {
                  addSpark(cp.x, cp.y, '#38bdf8', 4);
                  onClink();
                }
              }
            }
          }

          // 4. 左上滿力過衝緩衝塊
          if (collideCircleObstacle(b, SLAM_BUMPER.id, SLAM_BUMPER.x, SLAM_BUMPER.y, SLAM_BUMPER.r, 0.96, { isSlam: true })) {
            slamFlash = 1;
            if (s === 0) {
              addRipple(SLAM_BUMPER.x, SLAM_BUMPER.y, SLAM_BUMPER.glow, 0.08);
              addSpark(SLAM_BUMPER.x, SLAM_BUMPER.y, SLAM_BUMPER.glow, 6);
              onClink();
            }
          }

          // 5. 4 顆不對稱頂部橡膠分流釘
          for (const d of diverters) {
            if (collideCircleObstacle(b, d.id, d.x, d.y, d.r, RUBBER_BOUNCE)) {
              d.flash = 1;
              if (s === 0) {
                addSpark(d.x, d.y, d.color, 4);
                onClink();
              }
            }
          }

          // 6. 3 顆彈力碰碰菇
          for (const bp of bumpers) {
            if (collideCircleObstacle(b, bp.id, bp.x, bp.y, bp.r, 1.0, { isBumper: true })) {
              bp.flash = 1;
              bp.pop = 1;
              stats.bumperHits += 1;
              addRipple(bp.x, bp.y, bp.glow, 0.08);
              addSpark(bp.x, bp.y, bp.glow, 6);
              onBumperHit(bp.pts);
            }
          }

          // 7. 2 個緩慢旋轉小風車
          for (const sp of spinners) {
            const cx = Math.cos(sp.angle);
            const sy = Math.sin(sp.angle);
            const cp = closestPointOnSegment(b.x, b.y, sp.x - cx * sp.len, sp.y - sy * sp.len, sp.x + cx * sp.len, sp.y + sy * sp.len);
            const dx = b.x - cp.x;
            const dy = b.y - cp.y;
            const dist = Math.hypot(dx, dy);
            const minD = b.r + 0.007;
            if (dist < minD && dist > 1e-6) {
              const nx = dx / dist;
              const ny = dy / dist;
              b.x = cp.x + nx * minD;
              b.y = cp.y + ny * minD;
              const vn = b.vx * nx + b.vy * ny;
              if (vn < 0) {
                b.vx -= (1 + 0.72) * vn * nx;
                b.vy -= (1 + 0.72) * vn * ny;
              }
              b.vx += nx * 0.28 + (Math.random() - 0.5) * 0.16;
              b.vy += ny * 0.22 - 0.08;
              sp.omega = (sp.omega >= 0 ? 1 : -1) * Math.min(11, Math.abs(sp.omega) + 4.8);
              sp.flash = 1;
              if (s === 0) {
                addSpark(cp.x, cp.y, sp.color, 5);
                onClink();
              }
            }
          }

          // 8. 銅釘（含守門釘）
          for (const n of nails) {
            if (collideCircleObstacle(b, n.id, n.x, n.y, n.r, NAIL_BOUNCE)) {
              n.flash = 1;
              if (s === 0) {
                addSpark(n.x, n.y, n.guard ? '#fca5a5' : '#fff7ed', 2);
                onClink();
              }
            }
          }

          // 9. 真實緊湊球洞（0 隱藏吸力！擦邊直接彈開）
          for (const h of holes) {
            const dx = b.x - h.x;
            const dy = b.y - h.y;
            const dist = Math.hypot(dx, dy);
            const captureR = BALL_R * 1.02;
            if (dist < captureR) {
              b.captured = true;
              b.captureHole = h;
              b.captureTimer = 0.22;
              b.vx = 0;
              b.vy = 0;
              b.x = h.x;
              b.y = h.y;
              h.flash = 1;
              stats.hits += 1;
              addRipple(h.x, h.y, h.hot ? '#fde047' : h.glow);
              addSpark(h.x, h.y, h.hot ? '#fef08a' : h.glow, h.kind === 'rainbow' ? 12 : 6);
              onHoleHit({ id: h.id, kind: h.kind, pts: h.pts, hot: h.hot, label: h.label });
              break;
            } else if (dist < h.r * 1.02 && dist > 1e-6) {
              // 擦到洞口外環邊緣時給予真實微弱切向彈偏
              const nx = dx / dist;
              const ny = dy / dist;
              b.vx += nx * 0.035;
              b.vy += ny * 0.015;
            }
          }
        }
      }

      // 鋼珠互撞
      for (let i = 0; i < balls.length; i += 1) {
        const a = balls[i];
        if (a.captured) continue;
        for (let j = i + 1; j < balls.length; j += 1) {
          const b = balls[j];
          if (b.captured) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.hypot(dx, dy);
          const minD = a.r + b.r;
          if (dist < minD && dist > 1e-6) {
            const nx = dx / dist;
            const ny = dy / dist;
            const overlap = (minD - dist) * 0.5;
            a.x -= nx * overlap;
            a.y -= ny * overlap;
            b.x += nx * overlap;
            b.y += ny * overlap;
            const dvx = b.vx - a.vx;
            const dvy = b.vy - a.vy;
            const vn = dvx * nx + dvy * ny;
            if (vn < 0) {
              const imp = -(1 + 0.72) * vn * 0.5;
              a.vx -= imp * nx;
              a.vy -= imp * ny;
              b.vx += imp * nx;
              b.vy += imp * ny;
              if (s === 0 && Math.abs(vn) > 0.35) onClink();
            }
          }
        }
      }
    }

    const nextBalls = [];
    for (const b of balls) {
      b.age += dt;
      if (b.captured) {
        b.captureTimer -= dt;
        if (b.captureTimer > 0) nextBalls.push(b);
        continue;
      }

      if (b.inLane && !b.everExitedLane && b.y > 0.875 && b.vy > 0 && b.age > 0.26) {
        stats.refunded += 1;
        addSpark(b.x, 0.88, '#38bdf8', 5);
        onBallRefund();
        continue;
      }

      b.trail.push({ x: b.x, y: b.y });
      if (b.trail.length > 5) b.trail.shift();

      const moved = Math.hypot(b.x - b.snapX, b.y - b.snapY);
      if (moved >= 0.025) {
        b.snapX = b.x;
        b.snapY = b.y;
        b.stuckTime = 0;
        b.watchdogStage = 0;
      } else {
        b.stuckTime += dt;
        if (b.stuckTime > stats.maxStuckTime) stats.maxStuckTime = b.stuckTime;

        if (b.stuckTime >= 3.5) {
          stats.watchdogTriggers += 1;
          b.x = 0.34 + Math.random() * 0.25;
          b.y = 0.10;
          b.vx = (Math.random() - 0.5) * 0.45;
          b.vy = 0.25;
          b.inLane = false;
          b.everExitedLane = true;
          b.snapX = b.x;
          b.snapY = b.y;
          b.stuckTime = 0;
          b.watchdogStage = 0;
          addSpark(b.x, b.y, '#fef08a', 7);
        } else if (b.stuckTime >= 2.2 && b.watchdogStage < 2) {
          stats.watchdogTriggers += 1;
          b.watchdogStage = 2;
          b.ignoreObsId = findNearestObstacleId(b);
          b.ignoreTimer = 0.25;
          b.vx = (0.465 - b.x) * 1.4;
          b.vy = -0.58;
          addSpark(b.x, b.y, '#f472b6', 6);
        } else if (b.stuckTime >= 1.0 && b.watchdogStage < 1) {
          stats.watchdogTriggers += 1;
          b.watchdogStage = 1;
          b.vx = (Math.random() < 0.5 ? -1 : 1) * (0.30 + Math.random() * 0.15);
          b.vy = -0.34;
          addSpark(b.x, b.y, '#67e8f9', 5);
        }
      }

      if (b.y > BOTTOM_Y + 0.04) {
        stats.drains += 1;
        onDrain();
        continue;
      }
      nextBalls.push(b);
    }
    balls = nextBalls;

    for (const n of nails) { if (n.flash > 0) n.flash = Math.max(0, n.flash - dt * 5); }
    for (const d of diverters) { if (d.flash > 0) d.flash = Math.max(0, d.flash - dt * 4.5); }
    for (const bp of bumpers) {
      if (bp.flash > 0) bp.flash = Math.max(0, bp.flash - dt * 4.2);
      if (bp.pop > 0) bp.pop = Math.max(0, bp.pop - dt * 6);
    }
    for (const h of holes) { if (h.flash > 0) h.flash = Math.max(0, h.flash - dt * 2.8); }
    sparks = sparks.filter((p) => { p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 0.9 * dt; return p.life > 0; });
    ripples = ripples.filter((rp) => { rp.life -= dt; const t = 1 - rp.life / rp.maxLife; rp.r = 0.018 + t * (rp.maxR - 0.018); return rp.life > 0; });
    if (shakeTime > 0) shakeTime = Math.max(0, shakeTime - dt);
  }

  function render() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.scale(dpr, dpr);

    const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
    bgGrad.addColorStop(0, '#072238');
    bgGrad.addColorStop(0.5, '#0b1830');
    bgGrad.addColorStop(1, '#120a1f');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    if (shakeTime > 0) {
      ctx.translate((Math.random() - 0.5) * 2 * shakeAmp, (Math.random() - 0.5) * 2 * shakeAmp);
    }

    const bx = px(0.016);
    const by = py(0.016);
    const bw = viewW * 0.968;
    const bh = viewH * 0.968;

    const boardGrad = ctx.createLinearGradient(bx, by, bx, by + bh);
    boardGrad.addColorStop(0, '#0e3c5a');
    boardGrad.addColorStop(0.45, '#13274a');
    boardGrad.addColorStop(1, '#1d102a');
    ctx.fillStyle = boardGrad;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 16);
    ctx.fill();

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 16);
    ctx.clip();

    ctx.fillStyle = 'rgba(125, 211, 252, 0.05)';
    for (let gx = bx + 14; gx < bx + bw; gx += 22) {
      for (let gy = by + 14; gy < by + bh; gy += 22) {
        ctx.beginPath();
        ctx.arc(gx, gy, 1.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 頂部霓虹弧光
    const neonGrad = ctx.createLinearGradient(bx, by, bx + bw, by);
    neonGrad.addColorStop(0, '#10b981');
    neonGrad.addColorStop(0.35, '#22d3ee');
    neonGrad.addColorStop(0.65, '#3b82f6');
    neonGrad.addColorStop(1, '#10b981');
    ctx.strokeStyle = neonGrad;
    ctx.lineWidth = 4.5;
    ctx.shadowColor = '#22d3ee';
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.ellipse(px(DOME_CX), py(DOME_CY), viewW * DOME_RX, viewH * DOME_RY, 0, Math.PI, Math.PI * 2);
    ctx.stroke();
    ctx.shadowBlur = 0;

    // 左護邊與右側發射道
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.45)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(px(LEFT_X), py(DOME_CY));
    ctx.lineTo(px(LEFT_X), py(BOTTOM_Y));
    ctx.stroke();

    ctx.fillStyle = 'rgba(5, 10, 22, 0.48)';
    ctx.fillRect(px(LANE_DIV_X), py(LANE_TOP_Y), px(RIGHT_X) - px(LANE_DIV_X), py(BOTTOM_Y) - py(LANE_TOP_Y));

    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(px(LANE_DIV_X), py(LANE_TOP_Y));
    ctx.lineTo(px(LANE_DIV_X), py(BOTTOM_Y));
    ctx.stroke();
    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    ctx.arc(px(LANE_DIV_X), py(LANE_TOP_Y), pr(LANE_CAP_R), 0, Math.PI * 2);
    ctx.fill();

    // 彈簧拉桿預覽
    const springTop = py(0.865 + pullPreview * 0.07);
    const springBot = py(0.955);
    ctx.strokeStyle = '#e5e7eb';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i <= 5; i += 1) {
      const cy = springTop + ((springBot - springTop) * i) / 5;
      const cx = px((LANE_DIV_X + RIGHT_X) * 0.5) + (i % 2 === 0 ? -4 : 4);
      if (i === 0) ctx.moveTo(px((LANE_DIV_X + RIGHT_X) * 0.5), cy);
      else ctx.lineTo(cx, cy);
    }
    ctx.stroke();
    ctx.fillStyle = pullPreview > 0.8 ? '#ef4444' : pullPreview > 0.34 ? '#f59e0b' : '#22c55e';
    ctx.beginPath();
    ctx.roundRect(px(LANE_DIV_X + 0.006), springTop - 5, px(RIGHT_X - 0.005) - px(LANE_DIV_X + 0.006), 7, 3);
    ctx.fill();

    // 底部 3 條「0分 落空」回收通道
    const drains = [
      { x1: 0.14, x2: 0.31, label: '0分 落空' },
      { x1: 0.32, x2: 0.61, label: '0分 落空' },
      { x1: 0.62, x2: 0.80, label: '0分 落空' }
    ];
    for (const dr of drains) {
      const dg = ctx.createLinearGradient(0, py(0.915), 0, py(0.968));
      dg.addColorStop(0, 'rgba(244, 63, 94, 0.05)');
      dg.addColorStop(1, 'rgba(244, 63, 94, 0.38)');
      ctx.fillStyle = dg;
      ctx.fillRect(px(dr.x1), py(0.915), px(dr.x2) - px(dr.x1), py(0.968) - py(0.915));
      ctx.fillStyle = 'rgba(255, 205, 210, 0.66)';
      ctx.font = 'bold 8.5px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(dr.label, px((dr.x1 + dr.x2) * 0.5), py(0.949));
    }
    for (const dp of DRAIN_POSTS) {
      ctx.fillStyle = '#fca5a5';
      ctx.strokeStyle = '#991b1b';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(px(dp.x), py(dp.y), pr(dp.r), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // 斜向導軌
    for (const seg of DEFLECTORS) {
      ctx.strokeStyle = seg.color;
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.shadowColor = seg.color;
      ctx.shadowBlur = 7;
      ctx.beginPath();
      ctx.moveTo(px(seg.x1), py(seg.y1));
      ctx.lineTo(px(seg.x2), py(seg.y2));
      ctx.stroke();
    }
    ctx.shadowBlur = 0;

    // 10 個緊湊球洞
    for (const h of holes) {
      const hx = px(h.x);
      const hy = py(h.y);
      const hr = pr(h.r);
      const pulse = 0.5 + 0.5 * Math.sin(time * (h.kind === 'rainbow' ? 8 : 4.2));
      const ringColor = h.kind === 'rainbow' ? `hsl(${(time * 180) % 360}, 95%, 62%)` : h.hot ? '#fde047' : h.color;

      ctx.save();
      if (h.hot || h.kind === 'rainbow' || h.flash > 0) {
        ctx.shadowColor = ringColor;
        ctx.shadowBlur = 6 + pulse * 7 + h.flash * 10;
      }
      ctx.fillStyle = ringColor;
      ctx.beginPath();
      ctx.arc(hx, hy, hr * 1.12, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;

      const inner = ctx.createRadialGradient(hx, hy + hr * 0.14, hr * 0.12, hx, hy, hr);
      inner.addColorStop(0, '#02040a');
      inner.addColorStop(0.68, '#0b1022');
      inner.addColorStop(1, '#1e293b');
      ctx.fillStyle = inner;
      ctx.beginPath();
      ctx.arc(hx, hy, hr * 0.84, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = h.hot ? '#fef08a' : '#f8fafc';
      ctx.font = `900 ${Math.max(8, Math.round(hr * 0.68))}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(h.label, hx, hy + 0.5);

      if (h.hot) {
        ctx.fillStyle = '#dc2626';
        ctx.beginPath();
        ctx.roundRect(hx - 13, hy - hr - 8, 26, 11, 5);
        ctx.fill();
        ctx.fillStyle = '#fef08a';
        ctx.font = '900 7.5px system-ui, sans-serif';
        ctx.fillText('2×金', hx, hy - hr - 2.5);
      }
      ctx.restore();
    }

    for (const rp of ripples) {
      ctx.strokeStyle = rp.color;
      ctx.globalAlpha = Math.max(0, rp.life / rp.maxLife) * 0.85;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(px(rp.x), py(rp.y), pr(rp.r), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // 頂部移動擋板（左右擺動護欄）
    {
      const x1 = px(movingDeflector.x - movingDeflector.halfW);
      const x2 = px(movingDeflector.x + movingDeflector.halfW);
      const my = py(movingDeflector.y);
      ctx.save();
      ctx.strokeStyle = movingDeflector.flash > 0.2 ? '#ffffff' : '#38bdf8';
      ctx.lineWidth = 6.5;
      ctx.lineCap = 'round';
      ctx.shadowColor = '#38bdf8';
      ctx.shadowBlur = 9 + movingDeflector.flash * 8;
      ctx.beginPath();
      ctx.moveTo(x1, my);
      ctx.lineTo(x2, my);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.arc(x1, my, 3.5, 0, Math.PI * 2);
      ctx.arc(x2, my, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 左上滿力過衝緩衝塊
    {
      const sx = px(SLAM_BUMPER.x);
      const sy = py(SLAM_BUMPER.y);
      const sr = pr(SLAM_BUMPER.r) * (1 + slamFlash * 0.22);
      ctx.save();
      ctx.shadowColor = SLAM_BUMPER.color;
      ctx.shadowBlur = 8 + slamFlash * 12;
      ctx.fillStyle = slamFlash > 0.2 ? '#ffffff' : '#991b1b';
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = SLAM_BUMPER.glow;
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#fef08a';
      ctx.font = `900 ${Math.max(8, Math.round(sr * 0.62))}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('彈', sx, sy + 0.5);
      ctx.restore();
    }

    // 4 顆頂部橡膠分流釘
    for (const d of diverters) {
      const dx = px(d.x);
      const dy = py(d.y);
      const dr = pr(d.r);
      ctx.save();
      ctx.fillStyle = d.flash > 0.1 ? '#ffffff' : d.color;
      ctx.shadowColor = d.color;
      ctx.shadowBlur = 5 + d.flash * 8;
      ctx.beginPath();
      ctx.arc(dx, dy, dr, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(dx, dy, dr * 0.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 3 顆發光彈力碰碰菇
    for (const bp of bumpers) {
      const bxp = px(bp.x);
      const byp = py(bp.y);
      const br = pr(bp.r) * (1 + bp.pop * 0.24);
      ctx.save();
      ctx.shadowColor = bp.color;
      ctx.shadowBlur = 9 + bp.flash * 14;
      ctx.fillStyle = bp.flash > 0.2 ? '#ffffff' : bp.color;
      ctx.beginPath();
      ctx.arc(bxp, byp, br, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = bp.glow;
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.shadowBlur = 0;

      ctx.fillStyle = '#111827';
      ctx.beginPath();
      ctx.arc(bxp, byp, br * 0.56, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fef08a';
      ctx.font = `900 ${Math.max(8, Math.round(br * 0.65))}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('★', bxp, byp + 0.5);
      ctx.restore();
    }

    // 2 個旋轉小風車撥片
    for (const sp of spinners) {
      const cx = Math.cos(sp.angle);
      const sy = Math.sin(sp.angle);
      ctx.save();
      ctx.strokeStyle = sp.flash > 0.2 ? '#fef08a' : sp.color;
      ctx.lineWidth = 4.5;
      ctx.lineCap = 'round';
      ctx.shadowColor = sp.color;
      ctx.shadowBlur = 7 + sp.flash * 8;
      ctx.beginPath();
      ctx.moveTo(px(sp.x - cx * sp.len), py(sp.y - sy * sp.len));
      ctx.lineTo(px(sp.x + cx * sp.len), py(sp.y + sy * sp.len));
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.arc(px(sp.x), py(sp.y), 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 銅釘（守門釘帶橘紅光邊）
    for (const n of nails) {
      const nx = px(n.x);
      const ny = py(n.y);
      const nr = pr(n.r);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.beginPath();
      ctx.arc(nx + 1, ny + 1.8, nr, 0, Math.PI * 2);
      ctx.fill();
      const ng = ctx.createRadialGradient(nx - nr * 0.35, ny - nr * 0.35, nr * 0.1, nx, ny, nr);
      if (n.flash > 0.15) {
        ng.addColorStop(0, '#ffffff');
        ng.addColorStop(0.55, '#fde047');
        ng.addColorStop(1, '#d97706');
      } else if (n.guard) {
        ng.addColorStop(0, '#fef08a');
        ng.addColorStop(0.55, '#f97316');
        ng.addColorStop(1, '#7c2d12');
      } else {
        ng.addColorStop(0, '#fef9c3');
        ng.addColorStop(0.5, '#eab308');
        ng.addColorStop(1, '#713f12');
      }
      ctx.fillStyle = ng;
      ctx.beginPath();
      ctx.arc(nx, ny, nr, 0, Math.PI * 2);
      ctx.fill();
    }

    // 鋼珠
    for (const b of balls) {
      const scale = b.captured ? Math.max(0.25, b.captureTimer / 0.22) : 1;
      const br = pr(b.r) * scale;
      if (!b.captured && b.trail.length > 1) {
        for (let i = 0; i < b.trail.length; i += 1) {
          const tp = b.trail[i];
          ctx.fillStyle = `rgba(186, 230, 253, ${((i + 1) / b.trail.length) * 0.28})`;
          ctx.beginPath();
          ctx.arc(px(tp.x), py(tp.y), br * (0.45 + 0.45 * (i / b.trail.length)), 0, Math.PI * 2);
          ctx.fill();
        }
      }
      const bxPos = px(b.x);
      const byPos = py(b.y);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.beginPath();
      ctx.ellipse(bxPos + 1.4, byPos + 2.2, br * 0.96, br * 0.78, 0, 0, Math.PI * 2);
      ctx.fill();

      const sg = ctx.createRadialGradient(bxPos - br * 0.35, byPos - br * 0.35, br * 0.08, bxPos, byPos, br);
      sg.addColorStop(0, '#ffffff');
      sg.addColorStop(0.35, '#e2e8f0');
      sg.addColorStop(0.72, '#64748b');
      sg.addColorStop(1, '#1e293b');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.arc(bxPos, byPos, br, 0, Math.PI * 2);
      ctx.fill();
    }

    for (const p of sparks) {
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(px(p.x), py(p.y), p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    const sheen = ctx.createLinearGradient(bx, by, bx + bw * 0.65, by + bh * 0.85);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.13)');
    sheen.addColorStop(0.22, 'rgba(255, 255, 255, 0.025)');
    sheen.addColorStop(0.55, 'rgba(255, 255, 255, 0)');
    sheen.addColorStop(1, 'rgba(255, 255, 255, 0.06)');
    ctx.fillStyle = sheen;
    ctx.fillRect(bx, by, bw, bh);

    ctx.restore();

    ctx.strokeStyle = 'rgba(245, 197, 66, 0.58)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 16);
    ctx.stroke();

    ctx.restore();
  }

  function loop(ts) {
    if (!alive) return;
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.033, Math.max(0.001, (ts - lastTs) / 1000));
    lastTs = ts;
    time += dt;

    stepPhysics(dt);
    render();
    rafId = window.requestAnimationFrame(loop);
  }

  rafId = window.requestAnimationFrame(loop);

  return {
    launchBall,
    setPullPreview(ratio) { pullPreview = Math.max(0, Math.min(1, ratio)); },
    nudge,
    rotateHotHoles: pickHotHoles,
    getActiveBallCount: () => balls.filter((b) => !b.captured).length,
    getDebugStats: () => ({ active: balls.filter((b) => !b.captured).length, ...stats }),
    resize,
    destroy() {
      alive = false;
      if (rafId) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener('resize', onWinResize);
    }
  };
}
