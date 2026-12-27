import { audio } from '../../core/audio.js';
import { burstConfig } from '../../core/burstConfig.js';
import { fmt } from '../../core/ui.js';

/**
 * 掌紋存幣機（Medal Bank）：1 秒科技掃描認證動畫 → 存回共用錢包
 */
export function showPalmBankModal(hostEl, credit, onConfirm) {
  return new Promise((resolve) => {
    if (!hostEl) { resolve(false); return; }
    const overlay = document.createElement('div');
    overlay.className = 'cp-modal-overlay';
    overlay.innerHTML = `
      <div class="cp-modal-card cp-palm-card">
        <div class="cp-modal-title">🏦 掌紋存幣機（Medal Bank）</div>
        <div class="cp-palm-scanner" id="cp-palm-scanner">
          <svg viewBox="0 0 120 120" class="cp-palm-svg" aria-hidden="true">
            <path d="M40 98 L40 62 C40 56 46 56 46 62 L46 70 L46 32 C46 25 54 25 54 32 L54 64 L54 22 C54 15 62 15 62 22 L62 64 L62 26 C62 19 70 19 70 26 L70 66 L70 42 C70 35 78 35 78 42 L78 72 L86 58 C90 52 97 56 93 63 L80 89 C77 95 72 99 66 99 L48 99 C43 99 40 96 40 98 Z" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M48 80 Q60 72 72 82 M51 89 Q60 83 69 90" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" opacity="0.7"/>
          </svg>
          <div class="cp-palm-laser"></div>
        </div>
        <div class="cp-palm-status" id="cp-palm-status">準備存回 <b>${fmt(credit)}</b> 枚代幣至共用錢包</div>
        <div class="cp-modal-actions" id="cp-palm-actions">
          <button type="button" class="btn-dark" id="cp-palm-cancel">取消</button>
          <button type="button" class="btn-gold" id="cp-palm-start">🖐️ 按壓掌紋存幣</button>
        </div>
      </div>
    `;
    hostEl.appendChild(overlay);

    let scanning = false;
    let timerId = 0;

    const cleanup = (ok) => {
      if (timerId) window.clearTimeout(timerId);
      overlay.remove();
      resolve(ok);
    };

    overlay.querySelector('#cp-palm-cancel').addEventListener('click', () => {
      if (scanning) return;
      audio.btn();
      cleanup(false);
    });

    overlay.querySelector('#cp-palm-start').addEventListener('click', () => {
      if (scanning) return;
      if (credit <= 0) {
        cleanup(false);
        return;
      }
      scanning = true;
      audio.palmScan();
      const scanner = overlay.querySelector('#cp-palm-scanner');
      const status = overlay.querySelector('#cp-palm-status');
      const actions = overlay.querySelector('#cp-palm-actions');
      scanner.classList.add('scanning');
      actions.style.opacity = '0.35';
      actions.style.pointerEvents = 'none';
      status.innerHTML = '🖐️ 掌紋掃描認證中… 請稍候';

      timerId = window.setTimeout(() => {
        scanner.classList.remove('scanning');
        scanner.classList.add('verified');
        status.innerHTML = `✅ 認證成功！已存入 <b>+${fmt(credit)}</b> 籌碼`;
        onConfirm?.(credit);
        timerId = window.setTimeout(() => cleanup(true), 420);
      }, 950);
    });
  });
}

/**
 * 🎡 JACKPOT CHALLENGE 巨型實體滾球轉盤
 */
export function showJackpotWheelModal(hostEl, jackpotPool = 1500) {
  const SEGMENTS = [
    { label: '100', type: 'coins', value: 100, color: '#334155', text: '#f8fafc' },
    { label: '300', type: 'coins', value: 300, color: '#1d4ed8', text: '#e0f2fe' },
    { label: '100', type: 'coins', value: 100, color: '#334155', text: '#f8fafc' },
    { label: '🔥翻倍', type: 'double', value: 500, color: '#b91c1c', text: '#fef08a' },
    { label: '300', type: 'coins', value: 300, color: '#1d4ed8', text: '#e0f2fe' },
    { label: '500', type: 'coins', value: 500, color: '#7e22ce', text: '#fae8ff' },
    { label: '100', type: 'coins', value: 100, color: '#334155', text: '#f8fafc' },
    { label: '👑JP', type: 'jackpot', value: jackpotPool, color: '#d97706', text: '#fef9c3' }
  ];

  return new Promise((resolve) => {
    if (!hostEl) { resolve(SEGMENTS[0]); return; }
    const overlay = document.createElement('div');
    overlay.className = 'cp-modal-overlay';
    overlay.innerHTML = `
      <div class="cp-modal-card cp-wheel-card">
        <div class="cp-modal-title">🎡 JACKPOT CHALLENGE</div>
        <div class="cp-modal-sub">目前彩金池：<b class="gold-txt">${fmt(jackpotPool)}</b> 枚</div>
        <div class="cp-wheel-wrap">
          <canvas id="cp-wheel-canvas" width="260" height="260"></canvas>
          <div class="cp-wheel-pointer">▼</div>
        </div>
        <div class="cp-wheel-result" id="cp-wheel-result">按下啟動！讓大球轉進最高 JACKPOT！</div>
        <div class="cp-modal-actions">
          <button type="button" class="btn-gold cp-big-btn" id="cp-wheel-spin">🔴 放球旋轉！</button>
        </div>
      </div>
    `;
    hostEl.appendChild(overlay);

    const canvas = overlay.querySelector('#cp-wheel-canvas');
    const ctx = canvas.getContext('2d');
    const resultEl = overlay.querySelector('#cp-wheel-result');
    const spinBtn = overlay.querySelector('#cp-wheel-spin');

    let alive = true;
    let rafId = 0;
    let wheelAngle = 0;
    let ballAngle = -Math.PI / 2;
    let spinning = false;
    let lastIdx = -1;
    let timerId = 0;

    const segArc = (Math.PI * 2) / SEGMENTS.length;

    function drawWheel() {
      const cx = 130;
      const cy = 130;
      const outerR = 120;
      ctx.clearRect(0, 0, 260, 260);

      // 外環霓虹
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, outerR + 6, 0, Math.PI * 2);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 4;
      ctx.stroke();

      // 扇區
      for (let i = 0; i < SEGMENTS.length; i += 1) {
        const seg = SEGMENTS[i];
        const a0 = wheelAngle + i * segArc;
        const a1 = a0 + segArc;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, outerR, a0, a1);
        ctx.closePath();
        ctx.fillStyle = seg.color;
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // 文字
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(a0 + segArc * 0.5);
        ctx.fillStyle = seg.text;
        ctx.font = seg.type === 'jackpot' ? '900 14px sans-serif' : '800 13px sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(seg.label, outerR - 14, 0);
        ctx.restore();
      }

      // 中央金盤
      const cg = ctx.createRadialGradient(cx, cy, 4, cx, cy, 34);
      cg.addColorStop(0, '#fef08a');
      cg.addColorStop(1, '#b45309');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.arc(cx, cy, 32, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1e1033';
      ctx.font = '900 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('JP', cx, cy);

      // 鋼球
      const br = spinning ? 104 : 92;
      const bx = cx + Math.cos(ballAngle) * br;
      const by = cy + Math.sin(ballAngle) * br;
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.beginPath();
      ctx.arc(bx + 2, by + 3, 9, 0, Math.PI * 2);
      ctx.fill();
      const bg = ctx.createRadialGradient(bx - 3, by - 3, 1, bx, by, 9);
      bg.addColorStop(0, '#ffffff');
      bg.addColorStop(0.5, '#e2e8f0');
      bg.addColorStop(1, '#64748b');
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.arc(bx, by, 9, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }

    function pickWinningIndex() {
      // 基礎權重較舊版微幅下調 ~15%，並持續連動 burstConfig 全館爆率
      const rate = burstConfig.getState().globalJackpotRate;
      const s = Math.max(0.6, Math.min(2.0, rate));
      const weights = [23, 19, 16, 13 * s, 13.5, 7.8 * s, 8, 9.5 * s];
      const total = weights.reduce((a, b) => a + b, 0);
      let r = Math.random() * total;
      for (let i = 0; i < weights.length; i += 1) {
        r -= weights[i];
        if (r <= 0) return i;
      }
      return 1;
    }

    drawWheel();

    spinBtn.addEventListener('click', () => {
      if (spinning) return;
      spinning = true;
      spinBtn.disabled = true;
      spinBtn.textContent = '旋轉中…';
      audio.drumRoll();

      const targetIdx = pickWinningIndex();
      // 計算目標停位：讓指針（頂部 -PI/2）落在 targetIdx 扇區正中央
      const pointerAngle = -Math.PI / 2;
      const targetCenter = -(targetIdx + 0.5) * segArc + pointerAngle;
      const fullSpins = 5 * Math.PI * 2;
      const startAngle = wheelAngle;
      const delta = fullSpins + ((targetCenter - startAngle) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
      const startBall = ballAngle;
      const ballDelta = -7 * Math.PI * 2;
      const dur = 3200;
      const t0 = performance.now();

      const animate = (now) => {
        if (!alive) return;
        const p = Math.min(1, (now - t0) / dur);
        const eased = 1 - Math.pow(1 - p, 3.2);
        wheelAngle = startAngle + delta * eased;
        ballAngle = startBall + ballDelta * (1 - Math.pow(1 - p, 2.2)) * (1 - 0.1 * p);
        // 指針當前所指格數 → tick 音效
        const rel = ((pointerAngle - wheelAngle) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
        const curIdx = Math.floor(rel / segArc) % SEGMENTS.length;
        if (curIdx !== lastIdx) {
          lastIdx = curIdx;
          audio.rouletteTick(curIdx);
        }
        drawWheel();
        if (p < 1) {
          rafId = window.requestAnimationFrame(animate);
        } else {
          // 球停到指針下方
          ballAngle = pointerAngle;
          spinning = false;
          drawWheel();
          const won = SEGMENTS[targetIdx];
          if (won.type === 'jackpot') {
            audio.kyuin();
            resultEl.innerHTML = `<span class="gold-txt">👑 JACKPOT 爆發！+${fmt(won.value)} 枚！</span>`;
          } else if (won.type === 'double') {
            audio.pachinkoAlert();
            resultEl.innerHTML = `<span class="neon-txt">🔥 命中「翻倍豪賭挑戰」！（底注 ${fmt(won.value)}）</span>`;
          } else {
            audio.win();
            resultEl.innerHTML = `🎉 停在 <b>${fmt(won.value)}</b> 枚！`;
          }
          timerId = window.setTimeout(() => {
            alive = false;
            if (rafId) window.cancelAnimationFrame(rafId);
            overlay.remove();
            resolve(won);
          }, 950);
        }
      };

      rafId = window.requestAnimationFrame(animate);
    });
  });
}

/**
 * 🔥 見好就收 vs 🎲 翻倍豪賭（5 排釘盤落球，達 3,000 觸發爆機店員補幣彩蛋）
 */
export function showDoubleOrNothingModal(hostEl, initialAmount) {
  const SLOTS = [
    { label: '💀OUT', mult: 0, color: '#450a0a', text: '#fca5a5' },
    { label: '✨×2', mult: 2, color: '#1e3a8a', text: '#93c5fd' },
    { label: '🌟×3', mult: 3, color: '#854d0e', text: '#fef08a' },
    { label: '💀OUT', mult: 0, color: '#450a0a', text: '#fca5a5' },
    { label: '🌟×3', mult: 3, color: '#854d0e', text: '#fef08a' },
    { label: '✨×2', mult: 2, color: '#1e3a8a', text: '#93c5fd' },
    { label: '💀OUT', mult: 0, color: '#450a0a', text: '#fca5a5' }
  ];

  return new Promise((resolve) => {
    if (!hostEl) { resolve({ amount: initialAmount, overflow: false, lost: false }); return; }
    let currentAmt = Math.floor(initialAmount);
    const overlay = document.createElement('div');
    overlay.className = 'cp-modal-overlay';
    hostEl.appendChild(overlay);

    let alive = true;
    let rafId = 0;
    let timerId = 0;

    function finish(res) {
      alive = false;
      if (rafId) window.cancelAnimationFrame(rafId);
      if (timerId) window.clearTimeout(timerId);
      overlay.remove();
      resolve(res);
    }

    function renderChoice() {
      overlay.innerHTML = `
        <div class="cp-modal-card cp-double-card">
          <div class="cp-modal-title">🔥 見好就收 vs 翻倍豪賭</div>
          <div class="cp-double-pot">目前獎金：<span>${fmt(currentAmt)}</span> 枚</div>
          <div class="cp-modal-sub">挑戰釘盤落球拚最高 <b>3,000 枚爆機彩蛋</b>！<br>進 ✨×2 / 🌟×3 直接翻倍，進 💀OUT 歸零</div>
          <div class="cp-modal-actions cp-stack-actions">
            <button type="button" class="btn-gold cp-big-btn" id="cp-dbl-gamble">🎲 賭一把翻倍！（拚 ${fmt(Math.min(3000, currentAmt * 2))}～${fmt(Math.min(3000, currentAmt * 3))}）</button>
            <button type="button" class="btn-emerald cp-big-btn" id="cp-dbl-cashout">💰 Cash Out（見好就收 +${fmt(currentAmt)}）</button>
          </div>
        </div>
      `;
      overlay.querySelector('#cp-dbl-cashout').addEventListener('click', () => {
        audio.win();
        finish({ amount: currentAmt, overflow: false, lost: false });
      });
      overlay.querySelector('#cp-dbl-gamble').addEventListener('click', () => {
        audio.pachinkoAlert();
        renderPegBoard();
      });
    }

    function renderPegBoard() {
      overlay.innerHTML = `
        <div class="cp-modal-card cp-double-card">
          <div class="cp-modal-title">🎲 釘盤落球翻倍挑戰</div>
          <div class="cp-double-pot">本局底注：<span>${fmt(currentAmt)}</span> 枚</div>
          <canvas id="cp-peg-canvas" width="280" height="220" class="cp-peg-canvas"></canvas>
          <div class="cp-wheel-result" id="cp-peg-status">瞄準頂部！按下放球決定命運！</div>
          <div class="cp-modal-actions">
            <button type="button" class="btn-gold cp-big-btn" id="cp-peg-drop">🔴 按下放球！</button>
          </div>
        </div>
      `;

      const canvas = overlay.querySelector('#cp-peg-canvas');
      const ctx = canvas.getContext('2d');
      const statusEl = overlay.querySelector('#cp-peg-status');
      const dropBtn = overlay.querySelector('#cp-peg-drop');

      const W = 280;
      const H = 220;
      const pegs = [];
      for (let row = 0; row < 5; row += 1) {
        const count = 4 + (row % 2);
        const spacing = W / (count + 1);
        const y = 44 + row * 28;
        for (let c = 0; c < count; c += 1) {
          pegs.push({ x: spacing * (c + 1), y });
        }
      }

      let ball = { x: W * 0.5, y: 18, vx: 0, vy: 0, active: false };
      let aimX = W * 0.5;
      let aimDir = 1;
      let lastTs = 0;
      let dropped = false;

      function drawPegs() {
        ctx.clearRect(0, 0, W, H);
        ctx.fillStyle = '#120822';
        ctx.fillRect(0, 0, W, H);

        // 底部洞口
        const sw = W / SLOTS.length;
        for (let i = 0; i < SLOTS.length; i += 1) {
          const sl = SLOTS[i];
          ctx.fillStyle = sl.color;
          ctx.fillRect(i * sw + 1, H - 34, sw - 2, 32);
          ctx.strokeStyle = sl.mult > 0 ? '#facc15' : '#ef4444';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(i * sw + 1, H - 34, sw - 2, 32);
          ctx.fillStyle = sl.text;
          ctx.font = 'bold 9px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(sl.label, i * sw + sw * 0.5, H - 18);
        }

        // 黃銅釘子
        for (let i = 0; i < pegs.length; i += 1) {
          const p = pegs[i];
          ctx.fillStyle = '#fde047';
          ctx.beginPath();
          ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#78350f';
          ctx.beginPath();
          ctx.arc(p.x + 1, p.y + 1, 2, 0, Math.PI * 2);
          ctx.fill();
        }

        // 鋼球
        const bx = dropped ? ball.x : aimX;
        const by = dropped ? ball.y : 18;
        const bg = ctx.createRadialGradient(bx - 3, by - 3, 1, bx, by, 8);
        bg.addColorStop(0, '#fff');
        bg.addColorStop(0.5, '#fde047');
        bg.addColorStop(1, '#b45309');
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.arc(bx, by, 8, 0, Math.PI * 2);
        ctx.fill();
      }

      const tick = (ts) => {
        if (!alive) return;
        if (!lastTs) lastTs = ts;
        const dt = Math.min(0.035, (ts - lastTs) / 1000);
        lastTs = ts;

        if (!dropped) {
          aimX += aimDir * 115 * dt;
          if (aimX > W - 36) { aimX = W - 36; aimDir = -1; }
          if (aimX < 36) { aimX = 36; aimDir = 1; }
          drawPegs();
          rafId = window.requestAnimationFrame(tick);
          return;
        }

        ball.vy += 420 * dt;
        ball.x += ball.vx * dt;
        ball.y += ball.vy * dt;

        if (ball.x < 10) { ball.x = 10; ball.vx = Math.abs(ball.vx) * 0.7; }
        if (ball.x > W - 10) { ball.x = W - 10; ball.vx = -Math.abs(ball.vx) * 0.7; }

        for (let i = 0; i < pegs.length; i += 1) {
          const p = pegs[i];
          const dx = ball.x - p.x;
          const dy = ball.y - p.y;
          const dist = Math.hypot(dx, dy);
          if (dist < 12.5 && dist > 0.01) {
            const nx = dx / dist;
            const ny = dy / dist;
            ball.x = p.x + nx * 13;
            ball.y = p.y + ny * 13;
            const dot = ball.vx * nx + ball.vy * ny;
            ball.vx = (ball.vx - 1.65 * dot * nx) + (Math.random() - 0.5) * 44;
            ball.vy = Math.abs(ball.vy - 1.45 * dot * ny) * 0.7 + 30;
            audio.ballClink();
          }
        }

        drawPegs();

        if (ball.y >= H - 30) {
          const idx = Math.max(0, Math.min(SLOTS.length - 1, Math.floor((ball.x / W) * SLOTS.length)));
          const hit = SLOTS[idx];
          if (hit.mult === 0) {
            audio.comedyFail();
            statusEl.innerHTML = '<span style="color:#fca5a5;">💀 慘遭 OUT！本局獎金歸零！</span>';
            timerId = window.setTimeout(() => finish({ amount: 0, overflow: false, lost: true }), 1150);
          } else {
            currentAmt = currentAmt * hit.mult;
            if (currentAmt >= 3000) {
              currentAmt = 3000;
              audio.kyuin();
              audio.feverMelody();
              overlay.innerHTML = `
                <div class="cp-modal-card cp-overflow-card">
                  <div class="cp-overflow-badge">⚠️ 機台爆機警報 ⚠️</div>
                  <div class="cp-modal-title">機台吐到沒幣了！<br>呼叫店員補幣！</div>
                  <div class="cp-double-pot">直接匯入錢包：<span>+3,000</span> 籌碼</div>
                  <div class="cp-modal-actions">
                    <button type="button" class="btn-gold cp-big-btn" id="cp-ovf-ok">🎉 太爽了！收進錢包</button>
                  </div>
                </div>
              `;
              overlay.querySelector('#cp-ovf-ok').addEventListener('click', () => {
                finish({ amount: 3000, overflow: true, lost: false });
              });
            } else {
              audio.bigWin();
              statusEl.innerHTML = `<span class="gold-txt">${hit.label} 命中！獎金飆升至 ${fmt(currentAmt)} 枚！</span>`;
              timerId = window.setTimeout(() => renderChoice(), 950);
            }
          }
          return;
        }

        rafId = window.requestAnimationFrame(tick);
      };

      dropBtn.addEventListener('click', () => {
        if (dropped) return;
        dropped = true;
        dropBtn.disabled = true;
        ball.x = aimX;
        ball.y = 18;
        ball.vx = (Math.random() - 0.5) * 42;
        ball.vy = 40;
        statusEl.textContent = '下落中… 祈禱進 ✨×2 或 🌟×3！';
        audio.drumRoll();
      });

      rafId = window.requestAnimationFrame(tick);
    }

    renderChoice();
  });
}
