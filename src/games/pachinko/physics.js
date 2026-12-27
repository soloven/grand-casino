// 虛擬座標空間：340 × 360（高 DPI 自動縮放）
const VW = 340;
const VH = 360;
const BALL_R = 5.8;
const MAX_BALLS = 44;
const MAX_FEVER_BALLS = 140;
const GRAVITY = 520;
const MAX_SPEED = 560;
const SUBSTEPS = 5;

// 中央內嵌 16:9 液晶區（x:52..288, y:44..176 -> 236×132）
const LCD_BOX = { x: 52, y: 44, w: 236, h: 132 };

// 螢幕頂部「人字形斜頂」導流（中心尖頂 30，左右順暢滑落至 46）
const LCD_ROOF_SEGS = [
  { x1: 170, y1: 30, x2: 52, y2: 46, dir: -1 }, // 左斜頂（往左滑）
  { x1: 170, y1: 30, x2: 288, y2: 46, dir: 1 }  // 右斜頂（往右滑）
];

// 始動口（中央下方）與大獎入賞口（右側）
const START_POCKET = { x: 170, y: 318, w: 50, h: 16 };
const ATTACKER = { x: 294, y: 242, w: 30, h: 16 };
const RIGHT_GATE = { x: 306, y: 122, r: 13 };
const DEFLECTOR_DEFS = [
  { x1: 20, y1: 272, x2: 138, y2: 318 }, // 左側引導斜軌（ハカマ：暢通滑入始動口）
  { x1: 320, y1: 282, x2: 202, y2: 318 } // 右側引導斜軌（位於 Attacker 下方）
];

// 外圍發射導軌：s ∈ [0,1] 左下→左上垂直加速；s ∈ [1,2] 頂端拱門（y 峰值 22，距人字頂淨空充足）
const RAIL_P0 = { x: 12, y: 66 };
const RAIL_P1 = { x: 170, y: -22 };
const RAIL_P2 = { x: 328, y: 66 };

function evalRail(s) {
  const c = Math.max(0, Math.min(2, s));
  if (c <= 1) {
    const y = 342 + (RAIL_P0.y - 342) * c;
    return { x: RAIL_P0.x, y, tx: 0, ty: -1 };
  }
  const t = c - 1;
  const mt = 1 - t;
  const x = mt * mt * RAIL_P0.x + 2 * mt * t * RAIL_P1.x + t * t * RAIL_P2.x;
  const y = mt * mt * RAIL_P0.y + 2 * mt * t * RAIL_P1.y + t * t * RAIL_P2.y;
  const dx = 2 * mt * (RAIL_P1.x - RAIL_P0.x) + 2 * t * (RAIL_P2.x - RAIL_P1.x);
  const dy = 2 * mt * (RAIL_P1.y - RAIL_P0.y) + 2 * t * (RAIL_P2.y - RAIL_P1.y);
  const len = Math.hypot(dx, dy) || 1;
  return { x, y, tx: dx / len, ty: dy / len };
}

function buildPegs() {
  const pegs = [];
  const add = (x, y) => pegs.push({ x, y, r: 3.2, flash: 0 });

  // 左側通道（x=4..52，寬 48px）：單欄交錯置中，兩側淨空皆 > 18.8px (> 3.2 × BALL_R)
  const leftChannel = [
    [26, 92], [30, 126], [26, 160], [32, 194], [26, 230]
  ];
  for (const [x, y] of leftChannel) add(x, y);

  // 中央 LCD 下方漏斗釘陣（皆嚴格保留 > 15.08px = 2.6 × BALL_R 淨空）
  const funnelRows = [
    { y: 198, xs: [104, 138, 170, 202, 236] },
    { y: 226, xs: [118, 152, 188, 222] },
    { y: 252, xs: [74, 106, 138, 170, 202, 234, 266] },
    { y: 272, xs: [122, 156, 184, 218] },
    { y: 294, xs: [146, 194] }
  ];
  for (const row of funnelRows) {
    for (const x of row.xs) add(x, row.y);
  }

  // 右側高速通道（x=288..336，寬 48px）：置中於 x=312（兩側淨空皆 20.8px）
  add(312, 92);
  add(312, 164);
  add(312, 206);

  return pegs;
}

export function createPachinkoBoard(canvas, callbacks = {}) {
  const ctx = canvas.getContext('2d');
  const pegs = buildPegs();
  const windmills = [
    { x: 64, y: 212, angle: 0, speed: 1.8, r: 14, flash: 0 },
    { x: 276, y: 212, angle: 0, speed: -1.8, r: 14, flash: 0 }
  ];
  const deflectors = DEFLECTOR_DEFS.map((d) => ({ ...d, flash: 0 }));

  let balls = [];
  let bonusParticles = [];
  let sparks = [];
  let floatingTexts = [];
  let counterSparks = [];
  let feverFountain = {
    active: false,
    timeLeft: 0,
    spawnAcc: 0,
    mult: 2,
    onGoldCredit: null,
    onSilverCredit: null,
    onDone: null
  };
  let rafId = 0;
  let lastTs = performance.now();
  let lastClinkTs = 0;
  let alive = true;
  let attackerOpen = false;
  let rushMode = false;
  let pocketFlash = 0;
  let attackerFlash = 0;
  let gateFlash = 0;
  let launchFlash = 0;
  let roofFlash = 0;
  let width = 340;
  let height = 360;
  const stats = {
    totalFired: 0,
    stuckRescues: 0,
    ghostRescues: 0,
    pocketHits: 0,
    gateHits: 0,
    attackerHits: 0
  };

  const resize = () => {
    if (!alive) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = Math.max(1, Math.floor(rect.width));
    height = Math.max(1, Math.floor(rect.height));
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  let ro = null;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(resize);
    ro.observe(canvas);
  }
  const onWinResize = () => resize();
  window.addEventListener('resize', onWinResize, { passive: true });
  resize();

  function spawnSparks(x, y, count = 4, color = '#fef08a', speed = 95) {
    for (let i = 0; i < count; i += 1) {
      const ang = Math.random() * Math.PI * 2;
      const spd = speed * (0.4 + Math.random() * 0.75);
      sparks.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 20,
        color,
        life: 0.22 + Math.random() * 0.16,
        maxLife: 0.38
      });
    }
    if (sparks.length > 90) sparks.splice(0, sparks.length - 90);
  }

  function spawnFloat(x, y, text, color = '#fef08a') {
    floatingTexts.push({ x, y, text, color, life: 0.95, maxLife: 0.95 });
    if (floatingTexts.length > 14) floatingTexts.shift();
  }

  function clampSpeed(b) {
    const spd = Math.hypot(b.vx, b.vy);
    if (spd > MAX_SPEED && spd > 0.001) {
      const k = MAX_SPEED / spd;
      b.vx *= k;
      b.vy *= k;
    }
  }

  function antiApexKick(b, nx, ny, minPush = 32) {
    if (Math.abs(nx) < 0.16 && ny < -0.5 && Math.abs(b.vx) < 20) {
      b.vx = (Math.random() < 0.5 ? -1 : 1) * (minPush + Math.random() * 20);
    }
  }

  function collideSegment(b, x1, y1, x2, y2, radiusPad, rest, slideBoost, dirBias = 0) {
    const sx = x2 - x1;
    const sy = y2 - y1;
    const lenSq = sx * sx + sy * sy || 1;
    const t = Math.max(0, Math.min(1, ((b.x - x1) * sx + (b.y - y1) * sy) / lenSq));
    const cx = x1 + sx * t;
    const cy = y1 + sy * t;
    const dx = b.x - cx;
    const dy = b.y - cy;
    const dist = Math.hypot(dx, dy);
    const minD = BALL_R + radiusPad;
    if (dist < minD && dist > 0.0001) {
      const nx = dx / dist;
      const ny = dy / dist;
      b.x = cx + nx * minD;
      b.y = cy + ny * minD;
      const dot = b.vx * nx + b.vy * ny;
      if (dot < 0) {
        b.vx -= (1 + rest) * dot * nx;
        b.vy -= (1 + rest) * dot * ny;
        const segLen = Math.sqrt(lenSq) || 1;
        b.vx += (sx / segLen) * slideBoost + dirBias + (Math.random() - 0.5) * 14;
        b.vy += (sy / segLen) * slideBoost;
      }
      antiApexKick(b, nx, ny);
      return { hit: true, cx, cy };
    }
    return { hit: false, cx, cy };
  }

  function fireBall(power01 = 0.64) {
    if (!alive || balls.length >= MAX_BALLS) return false;
    const p = Math.max(0.2, Math.min(1, power01));
    launchFlash = 1;
    stats.totalFired += 1;
    // 左下角發射沿外圈軌道衝上頂端拱門，依左打／右打力道於對應區間脫離
    if (p >= 0.68) {
      const releaseS = 1.66 + ((p - 0.68) / 0.32) * 0.22 + (Math.random() - 0.5) * 0.05;
      balls.push({
        x: 12,
        y: 342,
        vx: 0,
        vy: 0,
        onRail: true,
        railS: 0,
        releaseS: Math.min(1.94, releaseS),
        railSpeed: 5.4 + p * 1.5,
        exitSpeed: 155 + (p - 0.68) * 140,
        isRight: true,
        gated: false,
        snapX: 12,
        snapY: 342,
        stuckTime: 0,
        ghostTimer: 0,
        unstickTries: 0,
        trail: [{ x: 12, y: 342 }],
        life: 14
      });
    } else {
      const releaseS = 1.14 + ((p - 0.2) / 0.48) * 0.24 + (Math.random() - 0.5) * 0.06;
      balls.push({
        x: 12,
        y: 342,
        vx: 0,
        vy: 0,
        onRail: true,
        railS: 0,
        releaseS: Math.max(1.06, Math.min(1.46, releaseS)),
        railSpeed: 4.6 + p * 1.4,
        exitSpeed: 135 + p * 75,
        isRight: false,
        gated: false,
        snapX: 12,
        snapY: 342,
        stuckTime: 0,
        ghostTimer: 0,
        unstickTries: 0,
        trail: [{ x: 12, y: 342 }],
        life: 14
      });
    }
    spawnSparks(12, 336, 4, '#bae6fd', 65);
    return true;
  }

  function startFeverFountain({
    durationMs = 6000,
    mult = 2,
    onGoldCredit = null,
    onSilverCredit = null,
    onDone = null
  } = {}) {
    feverFountain = {
      active: true,
      timeLeft: Math.max(2, durationMs / 1000),
      spawnAcc: 0,
      mult: Math.max(1, Math.min(10, Math.round(mult))),
      onGoldCredit,
      onSilverCredit,
      onDone
    };
  }

  function stopFeverFountain() {
    feverFountain.active = false;
    feverFountain.timeLeft = 0;
    feverFountain.onDone = null;
  }

  function emitCounterSpark(x, y, val, isGold) {
    counterSparks.push({
      x,
      y,
      tx: 34,
      ty: 10,
      life: 0.42,
      maxLife: 0.42,
      color: isGold ? '#fde047' : '#bae6fd'
    });
    if (counterSparks.length > 30) counterSparks.shift();
    if (isGold) feverFountain.onGoldCredit?.(val);
    else feverFountain.onSilverCredit?.(val);
  }

  function spawnBonusWaterfall(count = 22) {
    for (let i = 0; i < count; i += 1) {
      bonusParticles.push({
        x: 90 + Math.random() * 160,
        y: 325 + Math.random() * 18,
        vx: (Math.random() - 0.5) * 140,
        vy: -(80 + Math.random() * 120),
        life: 0.75 + Math.random() * 0.45,
        maxLife: 1.2
      });
    }
  }

  function stepPhysics(dt) {
    // FEVER 中央爆量出珠噴口（不扣玩家球數；超過 140 顆上限自動轉化為光點折算入帳）
    if (feverFountain.active) {
      feverFountain.timeLeft -= dt;
      feverFountain.spawnAcc += dt * 24;
      while (feverFountain.spawnAcc >= 1) {
        feverFountain.spawnAcc -= 1;
        const isGold = Math.random() < 0.34;
        const sx = 170 + (Math.random() - 0.5) * 44;
        if (balls.length >= MAX_FEVER_BALLS) {
          const val = isGold ? 5 * feverFountain.mult : Math.max(1, Math.round(feverFountain.mult * 0.5));
          emitCounterSpark(sx, 20, val, isGold);
        } else {
          balls.push({
            x: sx,
            y: 18,
            vx: (Math.random() - 0.5) * 210,
            vy: 30 + Math.random() * 65,
            onRail: false,
            railS: 2,
            releaseS: 2,
            railSpeed: 0,
            exitSpeed: 0,
            isRight: sx > 170,
            isFree: true,
            gold: isGold,
            goldMult: feverFountain.mult,
            gated: false,
            snapX: sx,
            snapY: 18,
            stuckTime: 0,
            ghostTimer: 0,
            unstickTries: 0,
            trail: [{ x: sx, y: 18 }],
            life: 10
          });
        }
      }
      if (feverFountain.timeLeft <= 0) {
        const doneCb = feverFountain.onDone;
        feverFountain.active = false;
        feverFountain.timeLeft = 0;
        feverFountain.onDone = null;
        doneCb?.();
      }
    }

    const sdt = dt / SUBSTEPS;

    for (let s = 0; s < SUBSTEPS; s += 1) {
      for (const wm of windmills) wm.angle += wm.speed * sdt;

      const aliveBalls = [];
      for (let i = 0; i < balls.length; i += 1) {
        const b = balls[i];
        b.life -= sdt;
        if (b.life <= 0) continue;

        if (b.onRail) {
          b.railS += b.railSpeed * sdt;
          const pt = evalRail(b.railS);
          b.x = pt.x;
          b.y = pt.y;
          if (b.railS >= b.releaseS) {
            b.onRail = false;
            b.vx = pt.tx * b.exitSpeed + (Math.random() - 0.5) * 16;
            b.vy = pt.ty * b.exitSpeed + (b.isRight ? 10 : 32);
            b.snapX = b.x;
            b.snapY = b.y;
            b.stuckTime = 0;
            clampSpeed(b);
          }
          aliveBalls.push(b);
          continue;
        }

        b.vy += GRAVITY * sdt;
        clampSpeed(b);
        b.x += b.vx * sdt;
        b.y += b.vy * sdt;

        // 外框拱門與左右邊界反彈
        if (b.x < BALL_R + 4) {
          b.x = BALL_R + 4;
          b.vx = Math.abs(b.vx) * 0.62;
        } else if (b.x > VW - BALL_R - 4) {
          b.x = VW - BALL_R - 4;
          b.vx = -Math.abs(b.vx) * 0.55;
        }

        // 圓弧外頂蓋（提高拱頂避免夾死於 LCD 人字頂上方）
        if (b.y < 44) {
          const cx = VW * 0.5;
          const dx = b.x - cx;
          const roofY = 10 + (dx * dx) / 1700;
          if (b.y < roofY + BALL_R) {
            b.y = roofY + BALL_R;
            b.vy = Math.abs(b.vy) * 0.45;
            if (b.isRight && b.vx < 160) b.vx += 45;
          }
        }

        // 脫困穿透模式：暫時忽略內部障礙物碰撞並引導向下滑落
        if (b.ghostTimer > 0) {
          b.vy = Math.max(b.vy, 165);
          if (b.x > LCD_BOX.x - BALL_R && b.x < LCD_BOX.x + LCD_BOX.w + BALL_R && b.y < LCD_BOX.y + LCD_BOX.h) {
            b.vx += b.x < VW * 0.5 ? -35 * sdt : 35 * sdt;
          }
        } else {
          // 中央 LIVE STAGE 人字形斜頂碰撞（自動向左/右側通道順暢滑落）
          for (const seg of LCD_ROOF_SEGS) {
            const bias = b.isRight ? 42 : seg.dir * 20;
            const res = collideSegment(b, seg.x1, seg.y1, seg.x2, seg.y2, 2.2, 0.35, 34, bias);
            if (res.hit) {
              roofFlash = 1;
              if (s === 0) spawnSparks(res.cx, res.cy, 2, '#fef08a', 62);
            }
          }

          // 中央 LIVE STAGE 本體側邊／底部碰撞（防止任何鋼珠進入液晶框內）
          if (
            b.x + BALL_R > LCD_BOX.x &&
            b.x - BALL_R < LCD_BOX.x + LCD_BOX.w &&
            b.y + BALL_R > LCD_BOX.y &&
            b.y - BALL_R < LCD_BOX.y + LCD_BOX.h
          ) {
            if (b.y < 46) {
              const goRight = b.isRight || b.x >= VW * 0.5;
              b.y = Math.min(b.y, 44 - BALL_R);
              b.vx = (goRight ? 1 : -1) * Math.max(55, Math.abs(b.vx));
              b.vy = Math.min(b.vy, -28);
            } else {
              const overlapLeft = b.x + BALL_R - LCD_BOX.x;
              const overlapRight = LCD_BOX.x + LCD_BOX.w - (b.x - BALL_R);
              const overlapBottom = LCD_BOX.y + LCD_BOX.h - (b.y - BALL_R);
              if (overlapBottom < Math.min(overlapLeft, overlapRight)) {
                b.y = LCD_BOX.y + LCD_BOX.h + BALL_R;
                b.vy = Math.abs(b.vy) * 0.4 + 25;
              } else if (overlapLeft < overlapRight) {
                b.x = LCD_BOX.x - BALL_R;
                b.vx = -Math.abs(b.vx) * 0.55 - 16;
              } else {
                b.x = LCD_BOX.x + LCD_BOX.w + BALL_R;
                b.vx = Math.abs(b.vx) * 0.55 + 16;
              }
            }
          }

          // 金屬釘子彈性碰撞（含防頂點平衡隨機推力）
          for (let p = 0; p < pegs.length; p += 1) {
            const peg = pegs[p];
            const dx = b.x - peg.x;
            const dy = b.y - peg.y;
            const minD = BALL_R + peg.r;
            const distSq = dx * dx + dy * dy;
            if (distSq < minD * minD && distSq > 0.0001) {
              const dist = Math.sqrt(distSq);
              const nx = dx / dist;
              const ny = dy / dist;
              b.x = peg.x + nx * minD;
              b.y = peg.y + ny * minD;
              const dot = b.vx * nx + b.vy * ny;
              if (dot < 0) {
                const rest = 0.52;
                b.vx -= (1 + rest) * dot * nx;
                b.vy -= (1 + rest) * dot * ny;
                b.vx += (Math.random() - 0.5) * 18;
                peg.flash = 1;
                if (s === 0) {
                  spawnSparks(peg.x + nx * peg.r, peg.y + ny * peg.r, 4, '#fff7cc', 85);
                  const nowMs = performance.now();
                  if (nowMs - lastClinkTs > 35) {
                    lastClinkTs = nowMs;
                    callbacks.onPegHit?.();
                  }
                }
              }
              antiApexKick(b, nx, ny);
            }
          }

          // 風車撥動
          for (const wm of windmills) {
            const dx = b.x - wm.x;
            const dy = b.y - wm.y;
            const d = Math.hypot(dx, dy);
            if (d < wm.r + BALL_R && d > 0.01) {
              const nx = dx / d;
              const ny = dy / d;
              b.x = wm.x + nx * (wm.r + BALL_R);
              b.y = wm.y + ny * (wm.r + BALL_R);
              b.vx += (wm.speed > 0 ? 62 : -62) + nx * 24;
              b.vy -= 18;
              antiApexKick(b, nx, ny);
              wm.flash = 1;
              if (s === 0) spawnSparks(b.x, b.y, 4, '#fde047', 80);
            }
          }

          // 左右金色引導斜軌（ハカマ）：引導兩側鋼珠滑向中央始動口
          for (const def of deflectors) {
            const res = collideSegment(b, def.x1, def.y1, def.x2, def.y2, 2.4, 0.28, 18, 0);
            if (res.hit) {
              def.flash = 1;
              if (s === 0) spawnSparks(res.cx, res.cy, 2, '#fef08a', 60);
            }
          }
        }

        clampSpeed(b);

        // 右打高速通道感應門
        if (!b.gated && Math.hypot(b.x - RIGHT_GATE.x, b.y - RIGHT_GATE.y) < RIGHT_GATE.r + BALL_R) {
          b.gated = true;
          stats.gateHits += 1;
          if (rushMode) {
            gateFlash = 1;
            spawnSparks(RIGHT_GATE.x, RIGHT_GATE.y, 8, '#7dd3fc', 110);
            spawnFloat(RIGHT_GATE.x - 10, RIGHT_GATE.y - 10, 'RUSH +1', '#7dd3fc');
          }
          callbacks.onRightGate?.();
        }

        // 始動口命中判定
        if (
          Math.abs(b.x - START_POCKET.x) <= START_POCKET.w * 0.5 &&
          Math.abs(b.y - START_POCKET.y) <= START_POCKET.h * 0.68
        ) {
          pocketFlash = 1;
          stats.pocketHits += 1;
          if (b.isFree && b.gold) {
            const gVal = 5 * (b.goldMult || 1);
            spawnSparks(START_POCKET.x, START_POCKET.y, 14, '#fde047', 135);
            spawnFloat(START_POCKET.x, START_POCKET.y - 12, `+${gVal} 金珠!`, '#fde047');
            feverFountain.onGoldCredit?.(gVal);
          } else {
            spawnSparks(START_POCKET.x, START_POCKET.y, 12, '#fda4af', 120);
            const res = callbacks.onStartPocket?.();
            spawnFloat(
              START_POCKET.x,
              START_POCKET.y - 10,
              res?.addedHold ? '+1 保留' : '+3 球',
              res?.addedHold ? '#fef08a' : '#7dd3fc'
            );
          }
          continue;
        }

        // 大獎入賞口（Attacker）開啟時吸入
        if (
          attackerOpen &&
          Math.abs(b.x - ATTACKER.x) <= ATTACKER.w * 0.62 &&
          Math.abs(b.y - ATTACKER.y) <= ATTACKER.h * 0.85
        ) {
          attackerFlash = 1;
          stats.attackerHits += 1;
          spawnSparks(ATTACKER.x, ATTACKER.y, 14, '#fde047', 130);
          if (b.isFree && b.gold) {
            const gVal = 5 * (b.goldMult || 1);
            spawnFloat(ATTACKER.x - 6, ATTACKER.y - 12, `+${gVal} 金珠!`, '#fde047');
            feverFountain.onGoldCredit?.(gVal);
          } else {
            spawnFloat(ATTACKER.x - 6, ATTACKER.y - 12, '+15 球', '#fde047');
            callbacks.onAttackerHit?.();
          }
          continue;
        }

        // 落底回收（免費黃金／亮銀鋼珠直接折算入帳）
        if (b.y > VH + 12) {
          if (b.isFree) {
            if (b.gold) feverFountain.onGoldCredit?.(5 * (b.goldMult || 1));
            else feverFountain.onSilverCredit?.(Math.max(1, Math.round((b.goldMult || 1) * 0.5)));
          }
          continue;
        }

        aliveBalls.push(b);
      }
      balls = aliveBalls;
    }

    // 每個顯示幀：更新殘影軌跡＋執行多段式「位移量防卡球 Watchdog」
    const survivors = [];
    for (let i = 0; i < balls.length; i += 1) {
      const b = balls[i];
      b.trail.push({ x: b.x, y: b.y });
      if (b.trail.length > 5) b.trail.shift();

      if (!b.onRail) {
        b.ghostTimer = Math.max(0, b.ghostTimer - dt);
        const moved = Math.hypot(b.x - b.snapX, b.y - b.snapY);
        if (moved > BALL_R * 1.4) {
          b.snapX = b.x;
          b.snapY = b.y;
          b.stuckTime = 0;
          b.unstickTries = 0;
        } else {
          b.stuckTime += dt;
          if (b.stuckTime >= 0.8 && b.unstickTries === 0) {
            // 第一段脫困（0.8s）：斜向微彈起推開
            const dir = b.x < 40 ? 1 : (b.x > VW - 40 ? -1 : (Math.random() < 0.5 ? -1 : 1));
            b.vx = dir * (95 + Math.random() * 55);
            b.vy = -(75 + Math.random() * 45);
            b.unstickTries = 1;
            stats.stuckRescues += 1;
          } else if (b.stuckTime >= 2.0) {
            // 第二段脫困（2.0s）：忽略內部障礙碰撞 0.25s 向下滑落或安全回收
            b.ghostTimer = 0.25;
            b.stuckTime = 0;
            b.snapX = b.x;
            b.snapY = b.y;
            b.unstickTries += 1;
            stats.ghostRescues += 1;
            b.vy = Math.max(b.vy, 170);
            if (b.unstickTries >= 3) {
              continue;
            }
          }
        }
      }
      survivors.push(b);
    }
    balls = survivors;

    for (const peg of pegs) peg.flash = Math.max(0, peg.flash - dt * 5.2);
    for (const wm of windmills) wm.flash = Math.max(0, wm.flash - dt * 4.2);
    for (const def of deflectors) def.flash = Math.max(0, def.flash - dt * 4.5);

    pocketFlash = Math.max(0, pocketFlash - dt * 2.8);
    attackerFlash = Math.max(0, attackerFlash - dt * 3.0);
    gateFlash = Math.max(0, gateFlash - dt * 3.2);
    launchFlash = Math.max(0, launchFlash - dt * 4.5);
    roofFlash = Math.max(0, roofFlash - dt * 4.2);

    const nextS = [];
    for (const sp of sparks) {
      sp.life -= dt;
      if (sp.life <= 0) continue;
      sp.vy += 260 * dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      nextS.push(sp);
    }
    sparks = nextS;

    const nextF = [];
    for (const ft of floatingTexts) {
      ft.life -= dt;
      if (ft.life <= 0) continue;
      ft.y -= 34 * dt;
      nextF.push(ft);
    }
    floatingTexts = nextF;

    const nextC = [];
    for (const cs of counterSparks) {
      cs.life -= dt;
      if (cs.life <= 0) continue;
      const t = 1 - cs.life / cs.maxLife;
      cs.x += (cs.tx - cs.x) * Math.min(1, dt * (5 + t * 10));
      cs.y += (cs.ty - cs.y) * Math.min(1, dt * (5 + t * 10));
      nextC.push(cs);
    }
    counterSparks = nextC;

    const nextP = [];
    for (const p of bonusParticles) {
      p.life -= dt;
      if (p.life <= 0) continue;
      p.vy += 420 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      nextP.push(p);
    }
    bonusParticles = nextP;
  }

  function renderBoard() {
    ctx.clearRect(0, 0, width, height);
    const sx = width / VW;
    const sy = height / VH;
    ctx.save();
    ctx.scale(sx, sy);

    // 盤面背景（一般紫金 vs 確變赤紅霓虹）
    const bg = ctx.createLinearGradient(0, 0, 0, VH);
    if (rushMode) {
      bg.addColorStop(0, '#450a1a');
      bg.addColorStop(0.55, '#2b0b30');
      bg.addColorStop(1, '#160618');
    } else {
      bg.addColorStop(0, '#1e1640');
      bg.addColorStop(0.6, '#120d29');
      bg.addColorStop(1, '#090614');
    }
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, VW, VH);

    // 裝飾性同心光環紋路
    ctx.strokeStyle = rushMode ? 'rgba(253, 224, 71, 0.14)' : 'rgba(245, 197, 66, 0.09)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(VW * 0.5, 220, 145, 0, Math.PI * 2);
    ctx.stroke();

    // 半透明金屬發射導軌（左下垂直軌道 → 頂部弧線）
    ctx.save();
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(RAIL_P0.x, 344);
    ctx.lineTo(RAIL_P0.x, RAIL_P0.y);
    ctx.quadraticCurveTo(RAIL_P1.x, RAIL_P1.y, RAIL_P2.x, RAIL_P2.y);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.58)';
    ctx.lineWidth = 12;
    ctx.stroke();
    ctx.strokeStyle = launchFlash > 0 ? 'rgba(186, 230, 253, 0.82)' : 'rgba(186, 230, 253, 0.42)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // 頂部拱門金色飾框
    ctx.strokeStyle = '#d4af37';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(6, 62);
    ctx.quadraticCurveTo(VW * 0.5, -18, VW - 6, 62);
    ctx.stroke();

    // 左下發射口光環
    if (launchFlash > 0) {
      const lg = ctx.createRadialGradient(12, 342, 1, 12, 342, 18);
      lg.addColorStop(0, `rgba(255, 255, 255, ${0.85 * launchFlash})`);
      lg.addColorStop(1, 'rgba(125, 211, 252, 0)');
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.arc(12, 342, 18, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = launchFlash > 0 ? '#e0f2fe' : '#94a3b8';
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(5, 336, 14, 14, 4);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // LIVE STAGE 頂部金色人字形斜頂導流蓋（視覺＋碰撞完全一致）
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(LCD_ROOF_SEGS[0].x2, LCD_ROOF_SEGS[0].y2);
    ctx.lineTo(LCD_ROOF_SEGS[0].x1, LCD_ROOF_SEGS[0].y1);
    ctx.lineTo(LCD_ROOF_SEGS[1].x2, LCD_ROOF_SEGS[1].y2);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.lineWidth = 6.5;
    ctx.stroke();
    ctx.strokeStyle = roofFlash > 0 ? '#ffffff' : '#d4af37';
    ctx.lineWidth = 3.8;
    ctx.stroke();
    ctx.strokeStyle = '#fef08a';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.restore();

    // 右打通道發光指引線
    if (rushMode) {
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.55)';
      ctx.lineWidth = 3;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(294, 58);
      ctx.lineTo(306, 232);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 風車轉輪
    for (const wm of windmills) {
      ctx.save();
      ctx.translate(wm.x, wm.y);
      if (wm.flash > 0) {
        ctx.fillStyle = `rgba(254, 240, 138, ${wm.flash * 0.45})`;
        ctx.beginPath();
        ctx.arc(0, 0, wm.r + 5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.rotate(wm.angle);
      ctx.strokeStyle = wm.flash > 0 ? '#fff7cc' : '#f59e0b';
      ctx.lineWidth = 3;
      for (let i = 0; i < 4; i += 1) {
        ctx.rotate(Math.PI / 2);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(wm.r, 0);
        ctx.stroke();
      }
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.arc(0, 0, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 黃銅釘子陣列（撞擊瞬間閃光）
    for (const peg of pegs) {
      if (peg.flash > 0) {
        ctx.fillStyle = `rgba(254, 240, 138, ${peg.flash * 0.72})`;
        ctx.beginPath();
        ctx.arc(peg.x, peg.y, peg.r + 4.2 * peg.flash, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = peg.flash > 0.2 ? '#ffffff' : '#e5b93b';
      ctx.beginPath();
      ctx.arc(peg.x, peg.y, peg.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff9d6';
      ctx.beginPath();
      ctx.arc(peg.x - 1, peg.y - 1, 1.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // 右側通道閘門
    if (gateFlash > 0) {
      ctx.fillStyle = `rgba(125, 211, 252, ${gateFlash * 0.5})`;
      ctx.beginPath();
      ctx.arc(RIGHT_GATE.x, RIGHT_GATE.y, RIGHT_GATE.r + 7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = gateFlash > 0 ? '#ffffff' : (rushMode ? '#fde047' : 'rgba(56, 189, 248, 0.7)');
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(RIGHT_GATE.x, RIGHT_GATE.y, RIGHT_GATE.r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = rushMode ? '#fde047' : '#7dd3fc';
    ctx.font = 'bold 8px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('右打', RIGHT_GATE.x, RIGHT_GATE.y);

    // 左右金色引導斜軌（ハカマ）
    for (const def of deflectors) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.75)';
      ctx.lineWidth = 6.5;
      ctx.beginPath();
      ctx.moveTo(def.x1, def.y1);
      ctx.lineTo(def.x2, def.y2);
      ctx.stroke();

      ctx.strokeStyle = def.flash > 0 ? '#ffffff' : '#d4af37';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(def.x1, def.y1);
      ctx.lineTo(def.x2, def.y2);
      ctx.stroke();

      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(def.x1, def.y1);
      ctx.lineTo(def.x2, def.y2);
      ctx.stroke();

      for (const [rx, ry] of [[def.x1, def.y1], [def.x2, def.y2]]) {
        ctx.fillStyle = '#fde047';
        ctx.strokeStyle = '#78350f';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(rx, ry, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    // 始動口（Start Pocket）
    if (pocketFlash > 0) {
      ctx.save();
      ctx.strokeStyle = `rgba(254, 240, 138, ${pocketFlash})`;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.roundRect(
        START_POCKET.x - START_POCKET.w * 0.5 - 5 * (1 - pocketFlash * 0.3),
        START_POCKET.y - START_POCKET.h * 0.5 - 5 * (1 - pocketFlash * 0.3),
        START_POCKET.w + 10 * (1 - pocketFlash * 0.3),
        START_POCKET.h + 10 * (1 - pocketFlash * 0.3),
        8
      );
      ctx.stroke();
      ctx.restore();
    }
    const spG = ctx.createLinearGradient(START_POCKET.x, START_POCKET.y - 8, START_POCKET.x, START_POCKET.y + 8);
    spG.addColorStop(0, pocketFlash > 0 ? '#ffffff' : '#e11d48');
    spG.addColorStop(1, pocketFlash > 0 ? '#fb7185' : '#7f1d1d');
    ctx.fillStyle = spG;
    ctx.strokeStyle = pocketFlash > 0 ? '#ffffff' : '#fde047';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(
      START_POCKET.x - START_POCKET.w * 0.5,
      START_POCKET.y - START_POCKET.h * 0.5,
      START_POCKET.w,
      START_POCKET.h,
      5
    );
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = pocketFlash > 0 ? '#1f0404' : '#fff';
    ctx.font = 'bold 9.5px sans-serif';
    ctx.fillText('始動口', START_POCKET.x, START_POCKET.y + 0.5);

    // 大獎入賞口（Attacker）
    if (attackerFlash > 0) {
      ctx.save();
      ctx.strokeStyle = `rgba(253, 224, 71, ${attackerFlash})`;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.roundRect(
        ATTACKER.x - ATTACKER.w * 0.5 - 5,
        ATTACKER.y - ATTACKER.h * 0.5 - 5,
        ATTACKER.w + 10,
        ATTACKER.h + 10,
        7
      );
      ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = attackerOpen ? (attackerFlash > 0 ? '#fff' : '#f59e0b') : '#334155';
    ctx.strokeStyle = attackerOpen ? '#fef08a' : '#64748b';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(
      ATTACKER.x - ATTACKER.w * 0.5,
      ATTACKER.y - ATTACKER.h * 0.5,
      ATTACKER.w,
      ATTACKER.h,
      4
    );
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = attackerOpen ? '#1f1400' : '#94a3b8';
    ctx.font = 'bold 8px sans-serif';
    ctx.fillText(attackerOpen ? 'OPEN' : '閉鎖', ATTACKER.x, ATTACKER.y + 0.5);

    // 底部鋼珠出珠托盤指示
    ctx.fillStyle = 'rgba(245, 197, 66, 0.14)';
    ctx.fillRect(0, VH - 16, VW, 16);

    // 中央 FEVER 爆量噴口光束
    if (feverFountain.active) {
      ctx.save();
      const fg = ctx.createRadialGradient(170, 18, 2, 170, 18, 34);
      fg.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
      fg.addColorStop(0.45, 'rgba(253, 224, 71, 0.65)');
      fg.addColorStop(1, 'rgba(245, 158, 11, 0)');
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.arc(170, 18, 34, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 鋼珠動態光束拖尾（Trail）
    for (const b of balls) {
      if (b.trail.length >= 2) {
        for (let t = 1; t < b.trail.length; t += 1) {
          const p0 = b.trail[t - 1];
          const p1 = b.trail[t];
          const ratio = t / b.trail.length;
          ctx.strokeStyle = b.gold
            ? `rgba(253, 224, 71, ${ratio * 0.72})`
            : b.isRight
              ? `rgba(253, 224, 71, ${ratio * 0.55})`
              : `rgba(186, 230, 253, ${ratio * 0.58})`;
          ctx.lineWidth = BALL_R * (0.45 + ratio * 0.95);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();
        }
      }
    }

    // 高對比立體銀色／黃金鋼珠（帶外發光與純白高光）
    for (const b of balls) {
      const aura = ctx.createRadialGradient(b.x, b.y, BALL_R * 0.5, b.x, b.y, BALL_R * (b.gold ? 2.1 : 1.85));
      aura.addColorStop(0, b.gold ? 'rgba(253, 224, 71, 0.72)' : (b.isRight ? 'rgba(254, 240, 138, 0.52)' : 'rgba(186, 230, 253, 0.52)'));
      aura.addColorStop(1, 'rgba(186, 230, 253, 0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(b.x, b.y, BALL_R * (b.gold ? 2.1 : 1.85), 0, Math.PI * 2);
      ctx.fill();

      const bgBall = ctx.createRadialGradient(b.x - 2, b.y - 2, 0.6, b.x, b.y, BALL_R);
      if (b.gold) {
        bgBall.addColorStop(0, '#fffbeb');
        bgBall.addColorStop(0.35, '#fde047');
        bgBall.addColorStop(0.75, '#f59e0b');
        bgBall.addColorStop(1, '#b45309');
      } else {
        bgBall.addColorStop(0, '#ffffff');
        bgBall.addColorStop(0.35, '#f1f5f9');
        bgBall.addColorStop(0.75, '#cbd5e1');
        bgBall.addColorStop(1, '#64748b');
      }
      ctx.fillStyle = bgBall;
      ctx.strokeStyle = b.gold ? '#fef08a' : 'rgba(255, 255, 255, 0.92)';
      ctx.lineWidth = 0.95;
      ctx.beginPath();
      ctx.arc(b.x, b.y, BALL_R, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(b.x - 1.9, b.y - 1.9, 2.1, 0, Math.PI * 2);
      ctx.fill();
    }

    // 超量鋼珠折算飛向計數器的高速光點
    for (const cs of counterSparks) {
      ctx.globalAlpha = Math.max(0, cs.life / cs.maxLife);
      ctx.fillStyle = cs.color;
      ctx.beginPath();
      ctx.arc(cs.x, cs.y, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 撞釘金白火花
    for (const sp of sparks) {
      ctx.globalAlpha = Math.max(0, Math.min(1, sp.life / sp.maxLife));
      ctx.fillStyle = sp.color;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 1.9, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 獎金瀑布噴出鋼珠粒子
    for (const p of bonusParticles) {
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life / p.maxLife));
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(p.x - 1, p.y - 1, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 進洞浮動文字（+1 保留 / +15 球）
    for (const ft of floatingTexts) {
      const a = Math.max(0, Math.min(1, ft.life / ft.maxLife));
      ctx.save();
      ctx.globalAlpha = a;
      ctx.font = '900 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.strokeStyle = '#090614';
      ctx.lineWidth = 3.2;
      ctx.strokeText(ft.text, ft.x, ft.y);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
      ctx.restore();
    }

    // 玻璃斜向高光
    const glass = ctx.createLinearGradient(0, 0, VW * 0.7, VH * 0.5);
    glass.addColorStop(0, 'rgba(255,255,255,0.06)');
    glass.addColorStop(0.45, 'rgba(255,255,255,0.015)');
    glass.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glass;
    ctx.fillRect(0, 0, VW, VH);

    ctx.restore();
  }

  const loop = (now) => {
    if (!alive) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
    lastTs = now;
    stepPhysics(dt);
    renderBoard();
    canvas.__pkoStats = { activeBalls: balls.length, ...stats };
    rafId = window.requestAnimationFrame(loop);
  };
  rafId = window.requestAnimationFrame(loop);

  return {
    fireBall,
    setAttackerOpen(open) { attackerOpen = Boolean(open); },
    setRushMode(rush) { rushMode = Boolean(rush); },
    startFeverFountain,
    stopFeverFountain,
    spawnBonusWaterfall,
    getStats() { return { activeBalls: balls.length, ...stats }; },
    resize,
    destroy() {
      alive = false;
      stopFeverFountain();
      if (rafId) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener('resize', onWinResize);
    }
  };
}
