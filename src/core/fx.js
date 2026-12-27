let canvas = null;
let ctx = null;
let width = 0;
let height = 0;
let particles = [];
let rafId = 0;
let lastTime = 0;
let bannerHost = null;
let bannerTimer = 0;

function resizeCanvas() {
  if (!canvas || !ctx) return;
  const rect = canvas.parentElement ? canvas.parentElement.getBoundingClientRect() : { width: window.innerWidth, height: window.innerHeight };
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  width = Math.max(1, Math.floor(rect.width));
  height = Math.max(1, Math.floor(rect.height));
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function tick(now) {
  if (!ctx) {
    rafId = 0;
    return;
  }
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;

  ctx.clearRect(0, 0, width, height);

  const next = [];
  for (let i = 0; i < particles.length; i += 1) {
    const p = particles[i];
    p.life -= dt;
    if (p.life <= 0) continue;

    p.vy += p.gravity * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.rot += p.vrot * dt;

    const alpha = Math.min(1, Math.max(0, p.life / p.maxLife));
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);

    if (p.shape === 'coin') {
      ctx.scale(Math.cos(p.spin + p.life * 10), 1);
      ctx.beginPath();
      ctx.arc(0, 0, p.size, 0, Math.PI * 2);
      ctx.fillStyle = p.color;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#fff5b8';
      ctx.stroke();
    } else if (p.shape === 'confetti') {
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size, -p.size * 0.45, p.size * 2, p.size * 0.9);
    } else {
      ctx.beginPath();
      ctx.arc(0, 0, p.size, 0, Math.PI * 2);
      ctx.fillStyle = p.color;
      ctx.fill();
    }
    ctx.restore();
    next.push(p);
  }
  particles = next;

  if (particles.length > 0) {
    rafId = window.requestAnimationFrame(tick);
  } else {
    rafId = 0;
  }
}

function ensureLoop() {
  if (!rafId && canvas) {
    lastTime = performance.now();
    rafId = window.requestAnimationFrame(tick);
  }
}

export function initFX(hostEl) {
  if (!hostEl) return () => {};
  bannerHost = hostEl;
  canvas = document.createElement('canvas');
  canvas.className = 'fx-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  hostEl.appendChild(canvas);
  ctx = canvas.getContext('2d');
  resizeCanvas();

  const onResize = () => resizeCanvas();
  window.addEventListener('resize', onResize, { passive: true });

  return () => {
    window.removeEventListener('resize', onResize);
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    particles = [];
    canvas?.remove();
    canvas = null;
    ctx = null;
  };
}

export function coinBurst(count = 28) {
  if (!canvas) return;
  const colors = ['#f5c542', '#ffdf6b', '#e0a319', '#ffe899'];
  for (let i = 0; i < count; i += 1) {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.4;
    const speed = 260 + Math.random() * 340;
    const maxLife = 1.1 + Math.random() * 0.7;
    particles.push({
      shape: 'coin',
      x: width * (0.25 + Math.random() * 0.5),
      y: height * (0.45 + Math.random() * 0.15),
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 80,
      gravity: 780,
      size: 6 + Math.random() * 5,
      color: colors[i % colors.length],
      rot: 0,
      vrot: (Math.random() - 0.5) * 4,
      spin: Math.random() * Math.PI * 2,
      life: maxLife,
      maxLife
    });
  }
  ensureLoop();
}

export function confettiBurst(count = 40) {
  if (!canvas) return;
  const colors = ['#f5c542', '#ef4444', '#22c55e', '#38bdf8', '#f472b6', '#ffffff'];
  for (let i = 0; i < count; i += 1) {
    const maxLife = 1.3 + Math.random() * 0.9;
    particles.push({
      shape: 'confetti',
      x: width * (0.1 + Math.random() * 0.8),
      y: -12 - Math.random() * 40,
      vx: (Math.random() - 0.5) * 140,
      vy: 140 + Math.random() * 200,
      gravity: 260,
      size: 5 + Math.random() * 4,
      color: colors[i % colors.length],
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 9,
      spin: 0,
      life: maxLife,
      maxLife
    });
  }
  ensureLoop();
}

export function sparkBurst(xRatio = 0.5, yRatio = 0.45, color = '#f5c542', count = 18) {
  if (!canvas) return;
  for (let i = 0; i < count; i += 1) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.3;
    const speed = 120 + Math.random() * 220;
    const maxLife = 0.45 + Math.random() * 0.35;
    particles.push({
      shape: 'spark',
      x: width * xRatio,
      y: height * yRatio,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      gravity: 340,
      size: 2.5 + Math.random() * 3.5,
      color,
      rot: 0,
      vrot: 0,
      spin: 0,
      life: maxLife,
      maxLife
    });
  }
  ensureLoop();
}

export function showBigWin(title = 'BIG WIN!', amount = 0) {
  if (!bannerHost) return;
  const old = bannerHost.querySelector('.big-win-overlay');
  if (old) old.remove();
  if (bannerTimer) window.clearTimeout(bannerTimer);

  const el = document.createElement('div');
  el.className = 'big-win-overlay';
  el.innerHTML = `
    <div class="big-win-card">
      <div class="big-win-title">${title}</div>
      <div class="big-win-amount">+${Math.floor(amount).toLocaleString('en-US')}</div>
    </div>
  `;
  bannerHost.appendChild(el);
  coinBurst(36);
  confettiBurst(44);

  bannerTimer = window.setTimeout(() => {
    el.classList.add('fade-out');
    window.setTimeout(() => el.remove(), 350);
  }, 1900);
}

export function auraRise(color = '#f5c542', count = 18) {
  if (!canvas) return;
  const palette = color === 'rainbow'
    ? ['#ff4d6d', '#f5c542', '#34d399', '#38bdf8', '#c084fc']
    : [color, '#fff5b8'];
  for (let i = 0; i < count; i += 1) {
    const maxLife = 0.75 + Math.random() * 0.65;
    const fromEdge = i % 3 !== 0;
    const x = fromEdge
      ? (i % 2 === 0 ? Math.random() * width * 0.14 : width * (0.86 + Math.random() * 0.14))
      : width * Math.random();
    const y = height * (0.7 + Math.random() * 0.3);
    particles.push({
      shape: 'spark',
      x,
      y,
      vx: (Math.random() - 0.5) * 40,
      vy: -(160 + Math.random() * 200),
      gravity: -35,
      size: 2.5 + Math.random() * 3.5,
      color: palette[i % palette.length],
      rot: 0,
      vrot: 0,
      spin: 0,
      life: maxLife,
      maxLife
    });
  }
  ensureLoop();
}

export function goldenRain(count = 56) {
  if (!canvas) return;
  const colors = ['#f5c542', '#ffdf6b', '#ffe899', '#eab308'];
  for (let i = 0; i < count; i += 1) {
    const maxLife = 1.4 + Math.random() * 1.1;
    particles.push({
      shape: i % 5 === 0 ? 'spark' : 'coin',
      x: width * (0.04 + Math.random() * 0.92),
      y: -16 - Math.random() * height * 0.35,
      vx: (Math.random() - 0.5) * 90,
      vy: 160 + Math.random() * 260,
      gravity: 420,
      size: i % 5 === 0 ? 3.5 : 5 + Math.random() * 5,
      color: colors[i % colors.length],
      rot: 0,
      vrot: (Math.random() - 0.5) * 5,
      spin: Math.random() * Math.PI * 2,
      life: maxLife,
      maxLife
    });
  }
  ensureLoop();
}

export const fx = {
  init: initFX,
  resize: resizeCanvas,
  coinBurst,
  confettiBurst,
  sparkBurst,
  auraRise,
  goldenRain,
  showBigWin
};
