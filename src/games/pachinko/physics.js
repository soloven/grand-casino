// 虛擬座標空間：340 × 360（高 DPI 自動縮放）
const VW = 340;
const VH = 360;
const BALL_R = 5.4;
const MAX_BALLS = 42;
const GRAVITY = 520;

// 中央內嵌 16:9 液晶區（x:52..288, y:44..176 -> 236×132）
const LCD_BOX = { x: 52, y: 44, w: 236, h: 132 };

// 始動口（中央下方）與大獎入賞口（右側）
const START_POCKET = { x: 170, y: 318, w: 46, h: 16 };
const ATTACKER = { x: 294, y: 242, w: 30, h: 16 };
const RIGHT_GATE = { x: 306, y: 122, r: 13 };

function buildPegs() {
  const pegs = [];
  const add = (x, y) => pegs.push({ x, y, r: 3.1 });

  // 頂部導向釘群
  for (let i = 0; i < 6; i += 1) {
    add(74 + i * 38, 28 + Math.sin(i * 0.7) * 4);
  }

  // 左側對稱釘陣（左打區）
  const leftCols = [
    { x: 24, ys: [90, 126, 162, 198, 234, 270] },
    { x: 40, ys: [108, 144, 180, 216, 252, 288] }
  ];
  for (const col of leftCols) {
    for (const y of col.ys) add(col.x, y);
  }

  // 中央 LCD 下方漏斗釘陣（引導鋼珠流向中央始動口）
  const funnelRows = [
    { y: 196, xs: [66, 98, 130, 170, 210, 242, 274] },
    { y: 222, xs: [82, 114, 146, 194, 226, 258] },
    { y: 248, xs: [70, 102, 134, 170, 206, 238, 270] },
    { y: 274, xs: [96, 128, 152, 188, 212, 244] },
    { y: 296, xs: [118, 142, 198, 222] }
  ];
  for (const row of funnelRows) {
    for (const x of row.xs) add(x, row.y);
  }

  // 右側高速通道導引釘（右打區）
  add(300, 92);
  add(318, 154);
  add(302, 186);
  add(318, 212);
  add(282, 274);
  add(318, 282);

  return pegs;
}

export function createPachinkoBoard(canvas, callbacks = {}) {
  const ctx = canvas.getContext('2d');
  const pegs = buildPegs();
  const windmills = [
    { x: 64, y: 212, angle: 0, speed: 1.8, r: 14 },
    { x: 276, y: 212, angle: 0, speed: -1.8, r: 14 }
  ];

  let balls = [];
  let bonusParticles = [];
  let rafId = 0;
  let lastTs = performance.now();
  let alive = true;
  let attackerOpen = false;
  let rushMode = false;
  let pocketFlash = 0;
  let attackerFlash = 0;
  let width = 340;
  let height = 360;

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

  function fireBall(power01 = 0.45) {
    if (!alive || balls.length >= MAX_BALLS) return false;
    const p = Math.max(0.2, Math.min(1, power01));
    // 右打 (>0.68)：強勁拋射越過頂端直衝右側通道
    if (p >= 0.68) {
      balls.push({
        x: 24 + Math.random() * 8,
        y: 34,
        vx: 255 + (p - 0.68) * 210 + (Math.random() - 0.5) * 22,
        vy: -25 + (Math.random() - 0.5) * 14,
        isRight: true,
        gated: false,
        life: 9
      });
    } else {
      // 左打 (0.20~0.67)：輕柔落入左側釘陣並滾向中央始動口
      const tx = 86 + (p - 0.2) * 200 + (Math.random() - 0.5) * 24;
      balls.push({
        x: 20 + Math.random() * 8,
        y: 44,
        vx: Math.max(92, (tx - 20) * 1.48),
        vy: -88 - Math.random() * 28,
        isRight: false,
        gated: false,
        life: 9
      });
    }
    return true;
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
    const sub = 2;
    const sdt = dt / sub;

    for (let s = 0; s < sub; s += 1) {
      for (const wm of windmills) wm.angle += wm.speed * sdt;

      const aliveBalls = [];
      for (let i = 0; i < balls.length; i += 1) {
        const b = balls[i];
        b.life -= sdt;
        if (b.life <= 0) continue;

        b.vy += GRAVITY * sdt;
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

        // 圓弧頂蓋
        if (b.y < 36) {
          const cx = VW * 0.5;
          const dx = b.x - cx;
          const roofY = 14 + (dx * dx) / 1400;
          if (b.y < roofY + BALL_R) {
            b.y = roofY + BALL_R;
            b.vy = Math.abs(b.vy) * 0.45;
            if (b.isRight && b.vx < 160) b.vx += 45;
          }
        }

        // 中央 LCD 外框簡易反彈（讓鋼珠沿外圍滑落，不遮擋畫面）
        if (
          b.x + BALL_R > LCD_BOX.x &&
          b.x - BALL_R < LCD_BOX.x + LCD_BOX.w &&
          b.y + BALL_R > LCD_BOX.y &&
          b.y - BALL_R < LCD_BOX.y + LCD_BOX.h
        ) {
          const overlapTop = b.y + BALL_R - LCD_BOX.y;
          const overlapLeft = b.x + BALL_R - LCD_BOX.x;
          const overlapRight = LCD_BOX.x + LCD_BOX.w - (b.x - BALL_R);
          if (overlapTop < Math.min(overlapLeft, overlapRight)) {
            b.y = LCD_BOX.y - BALL_R;
            b.vy = -Math.abs(b.vy) * 0.35;
            b.vx += b.isRight ? 65 : (b.x < VW * 0.5 ? -35 : 35);
          } else if (overlapLeft < overlapRight) {
            b.x = LCD_BOX.x - BALL_R;
            b.vx = -Math.abs(b.vx) * 0.58 - 12;
          } else {
            b.x = LCD_BOX.x + LCD_BOX.w + BALL_R;
            b.vx = Math.abs(b.vx) * 0.52 + 12;
          }
        }

        // 金屬釘子彈性碰撞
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
              if (s === 0) callbacks.onPegHit?.();
            }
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
            b.vx += (wm.speed > 0 ? 45 : -45) + nx * 24;
            b.vy -= 18;
          }
        }

        // 右打高速通道感應門
        if (!b.gated && Math.hypot(b.x - RIGHT_GATE.x, b.y - RIGHT_GATE.y) < RIGHT_GATE.r + BALL_R) {
          b.gated = true;
          callbacks.onRightGate?.();
        }

        // 始動口命中判定
        if (
          Math.abs(b.x - START_POCKET.x) <= START_POCKET.w * 0.5 &&
          Math.abs(b.y - START_POCKET.y) <= START_POCKET.h * 0.65
        ) {
          pocketFlash = 1;
          callbacks.onStartPocket?.();
          continue;
        }

        // 大獎入賞口（Attacker）開啟時吸入
        if (
          attackerOpen &&
          Math.abs(b.x - ATTACKER.x) <= ATTACKER.w * 0.62 &&
          Math.abs(b.y - ATTACKER.y) <= ATTACKER.h * 0.85
        ) {
          attackerFlash = 1;
          callbacks.onAttackerHit?.();
          continue;
        }

        // 落底回收（一般鋼珠離開畫面）
        if (b.y > VH + 12) {
          continue;
        }

        aliveBalls.push(b);
      }
      balls = aliveBalls;
    }

    pocketFlash = Math.max(0, pocketFlash - dt * 3.2);
    attackerFlash = Math.max(0, attackerFlash - dt * 3.6);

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

    // 頂部拱門金屬軌
    ctx.strokeStyle = '#d4af37';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(6, 62);
    ctx.quadraticCurveTo(VW * 0.5, -10, VW - 6, 62);
    ctx.stroke();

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
      ctx.rotate(wm.angle);
      ctx.strokeStyle = '#f59e0b';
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

    // 黃銅釘子陣列
    for (const peg of pegs) {
      ctx.fillStyle = '#d4af37';
      ctx.beginPath();
      ctx.arc(peg.x, peg.y, peg.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff9d6';
      ctx.beginPath();
      ctx.arc(peg.x - 1, peg.y - 1, 1.1, 0, Math.PI * 2);
      ctx.fill();
    }

    // 右側通道閘門
    ctx.strokeStyle = rushMode ? '#fde047' : 'rgba(56, 189, 248, 0.7)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(RIGHT_GATE.x, RIGHT_GATE.y, RIGHT_GATE.r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = rushMode ? '#fde047' : '#7dd3fc';
    ctx.font = 'bold 8px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('右打', RIGHT_GATE.x, RIGHT_GATE.y);

    // 始動口（Start Pocket）
    const spG = ctx.createLinearGradient(START_POCKET.x, START_POCKET.y - 8, START_POCKET.x, START_POCKET.y + 8);
    spG.addColorStop(0, pocketFlash > 0 ? '#fff5b8' : '#e11d48');
    spG.addColorStop(1, '#7f1d1d');
    ctx.fillStyle = spG;
    ctx.strokeStyle = '#fde047';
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
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 9px sans-serif';
    ctx.fillText('始動口', START_POCKET.x, START_POCKET.y + 0.5);

    // 大獎入賞口（Attacker）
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

    // 鍍鉻銀色鋼珠
    for (const b of balls) {
      const bgBall = ctx.createRadialGradient(b.x - 1.8, b.y - 1.8, 0.8, b.x, b.y, BALL_R);
      bgBall.addColorStop(0, '#ffffff');
      bgBall.addColorStop(0.45, '#d1d5db');
      bgBall.addColorStop(0.85, '#6b7280');
      bgBall.addColorStop(1, '#374151');
      ctx.fillStyle = bgBall;
      ctx.beginPath();
      ctx.arc(b.x, b.y, BALL_R, 0, Math.PI * 2);
      ctx.fill();
    }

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
    rafId = window.requestAnimationFrame(loop);
  };
  rafId = window.requestAnimationFrame(loop);

  return {
    fireBall,
    setAttackerOpen(open) { attackerOpen = Boolean(open); },
    setRushMode(rush) { rushMode = Boolean(rush); },
    spawnBonusWaterfall,
    resize,
    destroy() {
      alive = false;
      if (rafId) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener('resize', onWinResize);
    }
  };
}
