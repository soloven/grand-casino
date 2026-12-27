import { pachinkoFX } from './pachinkoFX.js';
import { fmt } from './ui.js';

const MASCOT_PREF_KEY = 'grand_casino_lcd_mascot';
const EXT_ORDER = ['png', 'jpg', 'jpeg', 'webp'];

const STATE_BADGES = {
  idle: 'LIVE STAGE',
  spin: 'SPINNING!',
  reach: '🔥 激熱 REACH',
  win: '★ BIG WIN ★',
  fever: '🌈 FEVER RUSH'
};

const STATE_DEFAULT_SUBS = {
  idle: '金元寶看板娘待機中 · 拉下紅球拉桿啟動！',
  spin: '高速衝刺中！抓住時機按下 STOP 目押！',
  reach: '🔥 激熱!! 聽牌中!!',
  win: '恭喜中獎！霓虹煙火慶祝中！',
  fever: 'FEVER RUSH 連莊狂熱模式！'
};

// ---------- Shared Preload Cache ----------
let manifestData = { states: {}, spriteSheet: null };
let preloadStarted = false;
let imageCache = {
  idle: null,
  reach: null,
  win: null
};
let spriteSheetCache = null; // { canvas, cols, rows, frames, fps, cellW, cellH }
let readyListeners = new Set();

function loadMascotPref() {
  try {
    const raw = localStorage.getItem(MASCOT_PREF_KEY);
    if (raw === '0') return false;
    return true;
  } catch {
    return true;
  }
}

let showMascot = loadMascotPref();

function saveMascotPref(val) {
  showMascot = Boolean(val);
  try {
    localStorage.setItem(MASCOT_PREF_KEY, showMascot ? '1' : '0');
  } catch {
    // 忽略儲存錯誤
  }
  for (const fn of readyListeners) {
    try { fn({ type: 'mascot-toggle', showMascot }); } catch {}
  }
}

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function toAssetUrl(p) {
  if (!p) return null;
  const s = String(p);
  if (/^(https?:|data:|blob:)/.test(s)) return s;
  return `${import.meta.env.BASE_URL}${s.replace(/^(\.\/|\/)+/, '')}`;
}

async function loadWithAutoExt(baseName, explicitSrc = null) {
  if (explicitSrc) {
    const img = await loadImage(toAssetUrl(explicitSrc));
    if (img) return img;
  }
  for (const ext of EXT_ORDER) {
    const url = toAssetUrl(`animations/${baseName}.${ext}`);
    if (url === toAssetUrl(explicitSrc)) continue;
    const img = await loadImage(url);
    if (img) return img;
  }
  return null;
}

/**
 * 離屏 Canvas 6x6 智慧純白去背引擎：
 * 逐格從四邊執行 BFS 洪水填色 (Flood Fill)，僅移除與邊框相連的近白色背景，
 * 完美保留角色的白襯衫、白蕾絲、白襪與眼白，並於邊緣柔化抗鋸齒。
 */
function processSpriteSheet(img, cols = 6, rows = 6, fps = 11) {
  const cellSize = 192; // 6x192 = 1152px，兼顧手機 2x 清晰度與快速處理
  const totalW = cols * cellSize;
  const totalH = rows * cellSize;

  const off = document.createElement('canvas');
  off.width = totalW;
  off.height = totalH;
  const ctx = off.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, totalW, totalH);

  const imgData = ctx.getImageData(0, 0, totalW, totalH);
  const data = imgData.data;

  // 逐格處理避免邊界外漏互相干擾
  const visited = new Uint8Array(cellSize * cellSize);
  const queueX = new Int16Array(cellSize * cellSize);
  const queueY = new Int16Array(cellSize * cellSize);

  const isBgWhite = (r, g, b) => {
    const max = r > g ? (r > b ? r : b) : (g > b ? g : b);
    const min = r < g ? (r < b ? r : b) : (g < b ? g : b);
    const chroma = max - min;
    return r > 228 && g > 228 && b > 228 && chroma < 30;
  };

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const ox = col * cellSize;
      const oy = row * cellSize;
      visited.fill(0);
      let head = 0;
      let tail = 0;

      const tryPush = (lx, ly) => {
        if (lx < 0 || ly < 0 || lx >= cellSize || ly >= cellSize) return;
        const li = ly * cellSize + lx;
        if (visited[li]) return;
        const p = ((oy + ly) * totalW + (ox + lx)) * 4;
        if (isBgWhite(data[p], data[p + 1], data[p + 2])) {
          visited[li] = 1;
          queueX[tail] = lx;
          queueY[tail] = ly;
          tail += 1;
        }
      };

      // 從該格四個邊緣啟動 BFS
      for (let x = 0; x < cellSize; x += 1) {
        tryPush(x, 0);
        tryPush(x, cellSize - 1);
      }
      for (let y = 1; y < cellSize - 1; y += 1) {
        tryPush(0, y);
        tryPush(cellSize - 1, y);
      }

      while (head < tail) {
        const lx = queueX[head];
        const ly = queueY[head];
        head += 1;
        const p = ((oy + ly) * totalW + (ox + lx)) * 4;
        data[p + 3] = 0;
        tryPush(lx - 1, ly);
        tryPush(lx + 1, ly);
        tryPush(lx, ly - 1);
        tryPush(lx, ly + 1);
      }

      // 1px 邊緣柔化抗鋸齒（消除 JPEG 白邊毛邊）
      for (let ly = 1; ly < cellSize - 1; ly += 1) {
        for (let lx = 1; lx < cellSize - 1; lx += 1) {
          const li = ly * cellSize + lx;
          if (visited[li]) continue;
          const touchesBg =
            visited[li - 1] || visited[li + 1] ||
            visited[li - cellSize] || visited[li + cellSize];
          if (!touchesBg) continue;
          const p = ((oy + ly) * totalW + (ox + lx)) * 4;
          const r = data[p];
          const g = data[p + 1];
          const b = data[p + 2];
          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const lum = (r + g + b) / 3;
          if (lum > 195 && (max - min) < 36) {
            // 越接近純白透明度越低
            const alphaFactor = Math.max(0.15, Math.min(1, (245 - lum) / 55));
            data[p + 3] = Math.round(data[p + 3] * alphaFactor);
          }
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);

  return {
    canvas: off,
    cols,
    rows,
    frames: cols * rows,
    fps,
    cellW: cellSize,
    cellH: cellSize
  };
}

function notifyReady() {
  for (const fn of readyListeners) {
    try { fn({ type: 'assets-ready' }); } catch {}
  }
}

async function preloadAssets() {
  if (preloadStarted) return;
  preloadStarted = true;

  try {
    const res = await fetch(toAssetUrl('animations/manifest.json'), { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (data && typeof data === 'object') {
        manifestData = {
          states: data.states && typeof data.states === 'object' ? data.states : {},
          spriteSheet: data.spriteSheet && typeof data.spriteSheet === 'object' ? data.spriteSheet : null
        };
      }
    }
  } catch {
    // 沒有 manifest 仍可自動偵測或降級
  }

  const idleSrc = toAssetUrl(manifestData.states?.idle?.src);
  const reachSrc = toAssetUrl(manifestData.states?.reach?.src);
  const winSrc = toAssetUrl(manifestData.states?.win?.src);
  const sheetSrc = toAssetUrl(manifestData.spriteSheet?.src);

  // 若 manifest 內沒有對應項目，仍支援自動嘗試副檔名（若全部缺失會降級至內建 Canvas）
  const [idleImg, reachImg, winImg, sheetImg] = await Promise.all([
    idleSrc ? loadImage(idleSrc) : loadWithAutoExt('idle'),
    reachSrc ? loadImage(reachSrc) : loadWithAutoExt('reach'),
    winSrc ? loadImage(winSrc) : loadWithAutoExt('win'),
    sheetSrc ? loadImage(sheetSrc) : loadWithAutoExt('idle_sheet')
  ]);

  imageCache.idle = idleImg;
  imageCache.reach = reachImg;
  imageCache.win = winImg;
  notifyReady();

  if (sheetImg) {
    const cols = Number(manifestData.spriteSheet?.cols) || 6;
    const rows = Number(manifestData.spriteSheet?.rows) || 6;
    const fps = Number(manifestData.spriteSheet?.fps) || 11;
    // 於微任務空檔執行一次離屏去背，避免阻塞首屏互動
    window.setTimeout(() => {
      try {
        spriteSheetCache = processSpriteSheet(sheetImg, cols, rows, fps);
        notifyReady();
      } catch {
        spriteSheetCache = null;
      }
    }, 30);
  }
}

// ---------- Built-in Fallback Canvas Renderer ----------

function drawFallbackScene(ctx, w, h, state, t, customTitle) {
  ctx.clearRect(0, 0, w, h);
  if (state === 'reach') {
    const bg = ctx.createRadialGradient(w * 0.5, h * 0.5, 10, w * 0.5, h * 0.5, w * 0.7);
    bg.addColorStop(0, '#fde047');
    bg.addColorStop(0.35, '#dc2626');
    bg.addColorStop(1, '#2a050b');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
  } else if (state === 'win' || state === 'fever') {
    const hue = (t * 120) % 360;
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, `hsl(${hue}, 80%, 28%)`);
    bg.addColorStop(1, `hsl(${(hue + 140) % 360}, 82%, 25%)`);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
  } else {
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#1b1138');
    bg.addColorStop(1, '#14081d');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
  }

  ctx.fillStyle = '#fde047';
  ctx.font = `900 ${Math.round(Math.min(22, h * 0.16))}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(customTitle || (state === 'reach' ? '🔥 激熱!!' : '金元寶夜市館'), w * 0.5, h * 0.48);
}

// ---------- LCD Controller ----------

function createLcdController(hostEl, { initialState = 'idle', title = '', subtitle = '', payout = 0, extraClass = '' } = {}) {
  const frame = document.createElement('div');
  frame.className = `lcd-frame ${extraClass} state-${initialState}`.trim();
  frame.innerHTML = `
    <div class="lcd-viewport">
      <canvas class="lcd-canvas"></canvas>
      <div class="lcd-bg-slot"></div>
      <canvas class="lcd-sprite-canvas"></canvas>
      <canvas class="lcd-fx-canvas"></canvas>
      <div class="lcd-holo-sweep"></div>
      <div class="lcd-scanlines"></div>
      <div class="lcd-glass-glare"></div>
      <div class="lcd-badge">${STATE_BADGES[initialState] || 'LIVE STAGE'}</div>
      <button type="button" class="lcd-sprite-toggle ${showMascot ? '' : 'off'}" aria-label="切換看板娘動作層">
        <span class="lcd-sprite-toggle-pill">${showMascot ? '💃 看板娘' : '🖼️ 純背景'}</span>
      </button>
      <div class="lcd-payout-slot"></div>
      <div class="lcd-subtitle">${subtitle || STATE_DEFAULT_SUBS[initialState] || ''}</div>
    </div>
  `;
  hostEl.appendChild(frame);

  const viewport = frame.querySelector('.lcd-viewport');
  const bgCanvas = frame.querySelector('.lcd-canvas');
  const bgSlot = frame.querySelector('.lcd-bg-slot');
  const spCanvas = frame.querySelector('.lcd-sprite-canvas');
  const fxCanvas = frame.querySelector('.lcd-fx-canvas');
  const badgeEl = frame.querySelector('.lcd-badge');
  const subEl = frame.querySelector('.lcd-subtitle');
  const payoutSlot = frame.querySelector('.lcd-payout-slot');
  const toggleBtn = frame.querySelector('.lcd-sprite-toggle');

  const bgCtx = bgCanvas.getContext('2d');
  const spCtx = spCanvas.getContext('2d');
  const fxCtx = fxCanvas.getContext('2d');

  let state = initialState;
  let customTitle = title;
  let alive = true;
  let rafId = 0;
  let lastTs = performance.now();
  let elapsed = 0;
  let spriteTime = 0;
  let width = 300;
  let height = 168;
  let lcdParticles = [];

  const triggerFlash = () => {
    const f = document.createElement('div');
    f.className = 'lcd-flash-cut';
    viewport.appendChild(f);
    window.setTimeout(() => f.remove(), 360);
  };

  const spawnLcdWinParticles = () => {
    const colors = ['#f5c542', '#ffe99c', '#fff', '#f472b6'];
    for (let i = 0; i < 24; i += 1) {
      lcdParticles.push({
        x: Math.random() * width,
        y: height + 6 + Math.random() * 14,
        vx: (Math.random() - 0.5) * 90,
        vy: -(110 + Math.random() * 150),
        size: 3 + Math.random() * 3.5,
        color: colors[i % colors.length],
        life: 0.9 + Math.random() * 0.8,
        maxLife: 1.7,
        coin: i % 2 === 0
      });
    }
  };

  const updateToggleUI = () => {
    toggleBtn.classList.toggle('off', !showMascot);
    const pill = toggleBtn.querySelector('.lcd-sprite-toggle-pill');
    if (pill) pill.textContent = showMascot ? '💃 看板娘' : '🖼️ 純背景';
  };

  toggleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    saveMascotPref(!showMascot);
    updateToggleUI();
  });

  const resize = () => {
    if (!alive) return;
    const rect = viewport.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = Math.max(1, Math.floor(rect.width));
    height = Math.max(1, Math.floor(rect.height));

    for (const c of [bgCanvas, spCanvas, fxCanvas]) {
      c.width = Math.floor(width * dpr);
      c.height = Math.floor(height * dpr);
    }
    bgCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    spCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  let ro = null;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(resize);
    ro.observe(viewport);
  }
  const onResize = () => resize();
  window.addEventListener('resize', onResize, { passive: true });
  resize();

  const applyBgForState = (st) => {
    const key = st === 'reach' ? 'reach' : (st === 'win' || st === 'fever') ? 'win' : 'idle';
    const img = imageCache[key];
    bgSlot.innerHTML = '';

    if (img) {
      bgCanvas.style.display = 'none';
      const el = document.createElement('img');
      el.className = 'lcd-bg-img';
      el.src = img.src;
      el.alt = '';
      bgSlot.appendChild(el);
    } else {
      bgCanvas.style.display = 'block';
    }
  };

  const renderPayout = (amt) => {
    if (amt > 0 && (state === 'win' || state === 'fever')) {
      payoutSlot.innerHTML = `<div class="lcd-payout-pop">+${fmt(amt)}</div>`;
    } else {
      payoutSlot.innerHTML = '';
    }
  };

  const setState = (nextState, opts = {}) => {
    const prev = state;
    state = nextState || 'idle';
    if (typeof opts.title === 'string') customTitle = opts.title;
    frame.className = `lcd-frame ${extraClass} state-${state}`.trim();
    if (badgeEl) badgeEl.textContent = opts.badge || STATE_BADGES[state] || 'LIVE STAGE';
    if (subEl) subEl.textContent = opts.subtitle || STATE_DEFAULT_SUBS[state] || '';

    applyBgForState(state);
    renderPayout(Number(opts.payout) || 0);

    // 切入激熱或大獎時觸發白光閃屏與金幣火花
    if (state !== prev && (state === 'reach' || state === 'win' || state === 'fever')) {
      triggerFlash();
    }
    if (state === 'win' || state === 'fever') {
      spawnLcdWinParticles();
    }
  };

  const onReady = (ev) => {
    if (!alive) return;
    if (ev?.type === 'mascot-toggle') {
      updateToggleUI();
      return;
    }
    applyBgForState(state);
  };
  readyListeners.add(onReady);

  const tick = (now) => {
    if (!alive) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
    lastTs = now;
    elapsed += dt;

    // 1. 降級背景 Canvas（無外部圖片時）
    if (bgCanvas.style.display !== 'none') {
      drawFallbackScene(bgCtx, width, height, state, elapsed, customTitle);
    }

    // 2. 前景 6x6 去背動態看板娘
    spCtx.clearRect(0, 0, width, height);
    const shouldShowSprite = showMascot && spriteSheetCache && state !== 'reach';
    if (shouldShowSprite) {
      const fps = state === 'spin' ? 20 : (state === 'win' || state === 'fever') ? 15 : spriteSheetCache.fps;
      spriteTime += dt;
      const frameIdx = Math.floor(spriteTime * fps) % spriteSheetCache.frames;
      const col = frameIdx % spriteSheetCache.cols;
      const row = Math.floor(frameIdx / spriteSheetCache.cols);
      const sx = col * spriteSheetCache.cellW;
      const sy = row * spriteSheetCache.cellH;
      const drawSize = Math.min(height * 0.96, width * 0.54);
      const dx = width - drawSize * 0.92;
      const dy = height - drawSize - 10 + (state === 'win' || state === 'fever' ? -Math.abs(Math.sin(elapsed * 9)) * 6 : Math.sin(elapsed * 4) * 2);
      spCtx.drawImage(
        spriteSheetCache.canvas,
        sx, sy, spriteSheetCache.cellW, spriteSheetCache.cellH,
        dx, dy, drawSize, drawSize
      );
    }

    // 3. LCD 內部金幣／火花粒子層（win / fever）
    fxCtx.clearRect(0, 0, width, height);
    if (lcdParticles.length > 0) {
      const next = [];
      for (let i = 0; i < lcdParticles.length; i += 1) {
        const p = lcdParticles[i];
        p.life -= dt;
        if (p.life <= 0) continue;
        p.vy += 260 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const a = Math.max(0, Math.min(1, p.life / p.maxLife));
        fxCtx.globalAlpha = a;
        fxCtx.fillStyle = p.color;
        fxCtx.beginPath();
        fxCtx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        fxCtx.fill();
        if (p.coin) {
          fxCtx.strokeStyle = '#92400e';
          fxCtx.lineWidth = 1;
          fxCtx.stroke();
        }
        next.push(p);
      }
      fxCtx.globalAlpha = 1;
      lcdParticles = next;
    }

    rafId = window.requestAnimationFrame(tick);
  };

  applyBgForState(state);
  renderPayout(payout);
  if (state === 'win' || state === 'fever') spawnLcdWinParticles();
  rafId = window.requestAnimationFrame(tick);

  return {
    setState,
    resize,
    unmount() {
      alive = false;
      readyListeners.delete(onReady);
      if (rafId) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener('resize', onResize);
      frame.remove();
    }
  };
}

// ---------- Public Singleton ----------

let popupLayerEl = null;
let popupController = null;
let popupTimer = 0;
let popupResolver = null;

function init(shellEl) {
  if (!shellEl) return;
  preloadAssets();
  if (!popupLayerEl) {
    popupLayerEl = document.createElement('div');
    popupLayerEl.id = 'lcd-popup-layer';
    popupLayerEl.innerHTML = `
      <div class="lcd-popup-card" id="lcd-popup-card">
        <div id="lcd-popup-host"></div>
        <div class="lcd-popup-hint">點擊螢幕可立即略過 ⏭</div>
      </div>
    `;
    shellEl.appendChild(popupLayerEl);
    popupLayerEl.addEventListener('click', () => {
      closePopup(false);
    });
  }
}

function mountDocked(hostEl, opts = {}) {
  return createLcdController(hostEl, { ...opts, extraClass: 'lcd-docked' });
}

function closePopup(aborted = true) {
  if (popupTimer) {
    window.clearTimeout(popupTimer);
    popupTimer = 0;
  }
  if (popupLayerEl) popupLayerEl.classList.remove('active');
  if (popupController) {
    popupController.unmount();
    popupController = null;
  }
  if (popupResolver) {
    const r = popupResolver;
    popupResolver = null;
    r({ aborted });
  }
}

function showPopup({ state = 'reach', title = '', subtitle = '', payout = 0, duration = 1450 } = {}) {
  if (!popupLayerEl) return Promise.resolve({ aborted: false });
  closePopup(true);

  const host = popupLayerEl.querySelector('#lcd-popup-host');
  if (!host) return Promise.resolve({ aborted: false });

  popupController = createLcdController(host, {
    initialState: state,
    title,
    subtitle,
    payout,
    extraClass: 'lcd-popup-screen'
  });
  popupLayerEl.classList.add('active');

  return new Promise((resolve) => {
    popupResolver = resolve;
    const realMs = Math.max(550, Math.round(duration * pachinkoFX.getSpeedFactor()));
    popupTimer = window.setTimeout(() => {
      closePopup(false);
    }, realMs);
  });
}

export const lcdStage = {
  init,
  preloadAssets,
  mountDocked,
  showPopup,
  closePopup,
  setShowMascot: saveMascotPref,
  getShowMascot: () => showMascot,
  getAssets: () => ({ images: imageCache, spriteSheet: spriteSheetCache }),
  onReady: (fn) => {
    readyListeners.add(fn);
    return () => readyListeners.delete(fn);
  }
};
