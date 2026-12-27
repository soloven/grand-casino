import { wallet } from './wallet.js';
import { audio } from './audio.js';
import { fx } from './fx.js';
import { fmt } from './ui.js';

const AURA_COLORS = {
  blue: '#38bdf8',
  green: '#10b981',
  red: '#f43f5e',
  gold: '#f5c542',
  rainbow: 'rainbow'
};

let shellEl = null;
let stageHostEl = null;
let auraEl = null;
let feverBgEl = null;
let feverBarEl = null;
let overlayEl = null;
let lcdStageRef = null;

function setLcdStage(ref) {
  lcdStageRef = ref;
}

let cutinMap = {};
let cutinLoaded = false;

let auraTimer = 0;
let feverActive = false;
let feverDisplayWin = 0;
let feverTargetWin = 0;
let feverRollRaf = 0;
let feverLabelText = 'FEVER RUSH';
let feverComboVal = 0;

let activeCleanups = new Set();
let activeTimers = new Set();
let activeRafs = new Set();
let activeAudioStops = new Set();
let sequenceToken = 0;

function trackTimeout(fn, ms) {
  const id = window.setTimeout(() => {
    activeTimers.delete(id);
    fn();
  }, ms);
  activeTimers.add(id);
  return id;
}

function trackRaf(fn) {
  const id = window.requestAnimationFrame((ts) => {
    activeRafs.delete(id);
    fn(ts);
  });
  activeRafs.add(id);
  return id;
}

function trackAudio(handle) {
  if (handle && typeof handle.stop === 'function') {
    activeAudioStops.add(handle);
  }
  return handle;
}

function getSpeedFactor() {
  return wallet.getFxSpeed() === 'turbo' ? 0.45 : 1;
}

function scaleMs(ms, minMs = 180) {
  return Math.max(minMs, Math.round(ms * getSpeedFactor()));
}

async function loadCutinManifest() {
  if (cutinLoaded) return;
  cutinLoaded = true;
  try {
    const base = import.meta.env.BASE_URL;
    const res = await fetch(`${base}cutins/manifest.json`, { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    if (data && typeof data.cutins === 'object' && data.cutins !== null) {
      const normalized = {};
      for (const [k, v] of Object.entries(data.cutins)) {
        if (typeof v === 'string' && !/^(https?:|data:|blob:)/.test(v)) {
          normalized[k] = `${base}${v.replace(/^(\.\/|\/)+/, '')}`;
        } else {
          normalized[k] = v;
        }
      }
      cutinMap = { ...cutinMap, ...normalized };
    }
  } catch {
    // 若無設定檔則自動使用內建 SVG 霓虹圖騰
  }
}

export function registerCutin(key, imagePath) {
  if (key && imagePath) cutinMap[key] = imagePath;
}

function init(shell, stageHost) {
  if (!shell) return;
  shellEl = shell;
  stageHostEl = stageHost || shell;

  if (!auraEl) {
    auraEl = document.createElement('div');
    auraEl.id = 'pachinko-aura';
    shellEl.appendChild(auraEl);
  }

  if (!feverBgEl) {
    feverBgEl = document.createElement('div');
    feverBgEl.id = 'pachinko-fever-bg';
    feverBgEl.innerHTML = `
      <div class="pk-fever-tunnel"></div>
      <div class="pk-fever-vignette"></div>
    `;
    if (stageHostEl && stageHostEl.parentElement === shellEl) {
      shellEl.insertBefore(feverBgEl, stageHostEl);
    } else {
      shellEl.appendChild(feverBgEl);
    }
  }

  if (!feverBarEl) {
    feverBarEl = document.createElement('div');
    feverBarEl.id = 'pachinko-fever-bar';
    feverBarEl.innerHTML = `
      <span class="pk-fever-label" id="pk-fever-label">🔥 FEVER RUSH</span>
      <span class="pk-fever-total" id="pk-fever-total">+0</span>
    `;
    shellEl.appendChild(feverBarEl);
  }

  if (!overlayEl) {
    overlayEl = document.createElement('div');
    overlayEl.id = 'pachinko-overlay';
    shellEl.appendChild(overlayEl);
  }

  loadCutinManifest();
}

function clearOverlay() {
  if (!overlayEl) return;
  overlayEl.classList.remove('interactive');
  overlayEl.innerHTML = '';
}

function triggerFlash() {
  if (!overlayEl) return;
  const flash = document.createElement('div');
  flash.className = 'pk-flash';
  overlayEl.appendChild(flash);
  trackTimeout(() => flash.remove(), 380);
}

function triggerShake() {
  if (!shellEl) return;
  shellEl.classList.remove('pk-shake');
  // 強制 reflow 讓連續震動也能重播
  void shellEl.offsetWidth;
  shellEl.classList.add('pk-shake');
  trackTimeout(() => shellEl?.classList.remove('pk-shake'), 440);
}

function spawnShatterSvg() {
  if (!overlayEl) return;
  const div = document.createElement('div');
  div.className = 'pk-shatter';
  div.innerHTML = `
    <svg viewBox="0 0 400 700" width="100%" height="100%" preserveAspectRatio="none">
      <g stroke="#fff8c4" stroke-width="3" fill="none" stroke-linecap="round">
        <path d="M200 350 L150 260 L120 120 M150 260 L60 220" />
        <path d="M200 350 L255 245 L310 90 M255 245 L360 210" />
        <path d="M200 350 L115 390 L20 440 M115 390 L80 560" />
        <path d="M200 350 L285 405 L385 460 M285 405 L310 610" />
        <path d="M200 350 L195 190 L220 30" />
        <path d="M200 350 L205 510 L175 670" />
      </g>
      <circle cx="200" cy="350" r="64" fill="rgba(255,255,255,0.45)" />
    </svg>
  `;
  overlayEl.appendChild(div);
  trackTimeout(() => div.remove(), 440);
}

function setAura(tier = 'gold', durationMs = 0) {
  if (!auraEl) return;
  if (auraTimer) {
    window.clearTimeout(auraTimer);
    activeTimers.delete(auraTimer);
    auraTimer = 0;
  }
  auraEl.className = `active tier-${tier}`;
  const particleColor = AURA_COLORS[tier] || '#f5c542';
  fx.auraRise(particleColor, tier === 'rainbow' ? 28 : 18);

  if (durationMs > 0) {
    auraTimer = trackTimeout(() => {
      clearAura();
    }, scaleMs(durationMs, 450));
  }
}

function clearAura() {
  if (auraTimer) {
    window.clearTimeout(auraTimer);
    activeTimers.delete(auraTimer);
    auraTimer = 0;
  }
  if (auraEl) {
    auraEl.className = '';
  }
}

function defaultCutinCrestSvg(tier = 'red') {
  const accent = tier === 'rainbow' ? '#fef08a' : tier === 'gold' ? '#ffe99c' : '#ffdf6b';
  return `
    <svg viewBox="0 0 96 96" width="76" height="76" aria-hidden="true">
      <defs>
        <linearGradient id="pkCrestG" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#fff8d6"/>
          <stop offset="55%" stop-color="#f5c542"/>
          <stop offset="100%" stop-color="#b45309"/>
        </linearGradient>
      </defs>
      <polygon points="48,6 60,34 90,34 66,52 75,82 48,64 21,82 30,52 6,34 36,34"
        fill="url(#pkCrestG)" stroke="#fff" stroke-width="3" stroke-linejoin="round"/>
      <text x="48" y="57" text-anchor="middle" font-size="28" font-weight="900" fill="#7c0a0a" stroke="${accent}" stroke-width="1">7</text>
    </svg>
  `;
}

function yakumonoEmblemSvg() {
  return `
    <svg class="pk-yakumono-svg" viewBox="0 0 320 200" aria-hidden="true">
      <defs>
        <linearGradient id="ykGold" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#fff9d6"/>
          <stop offset="45%" stop-color="#f5c542"/>
          <stop offset="100%" stop-color="#a16207"/>
        </linearGradient>
        <linearGradient id="ykWing" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#ffe99c"/>
          <stop offset="50%" stop-color="#f59e0b"/>
          <stop offset="100%" stop-color="#b91c1c"/>
        </linearGradient>
      </defs>
      <!-- Left & Right Golden Wings -->
      <path d="M126 104 L28 62 L52 94 L18 106 L58 122 L38 144 L126 126 Z" fill="url(#ykWing)" stroke="#fff3c0" stroke-width="3" stroke-linejoin="round"/>
      <path d="M194 104 L292 62 L268 94 L302 106 L262 122 L282 144 L194 126 Z" fill="url(#ykWing)" stroke="#fff3c0" stroke-width="3" stroke-linejoin="round"/>
      <!-- Center Halo -->
      <circle cx="160" cy="104" r="62" fill="#2b0f35" stroke="url(#ykGold)" stroke-width="7"/>
      <circle cx="160" cy="104" r="50" fill="none" stroke="#fde047" stroke-width="2" stroke-dasharray="6 5"/>
      <!-- Golden Dumpling Ingot -->
      <path d="M108 124 C108 82, 134 62, 160 62 C186 62, 212 82, 212 124 C194 138, 126 138, 108 124 Z" fill="url(#ykGold)" stroke="#fff" stroke-width="3.5"/>
      <path d="M118 96 Q132 76 146 92 Q160 72 174 92 Q188 76 202 96" fill="none" stroke="#92400e" stroke-width="3" stroke-linecap="round"/>
      <!-- Seven Stars Crown -->
      <text x="160" y="123" text-anchor="middle" font-size="30" font-weight="900" fill="#dc2626" stroke="#fff9d6" stroke-width="2">★777★</text>
      <text x="160" y="34" text-anchor="middle" font-size="22" font-weight="900" fill="#fde047">✦ ✦ ✦</text>
    </svg>
  `;
}

function playCutin({
  text = '🔥 激熱 GEKIATSU!!',
  sub = '',
  tier = 'red',
  imageKey = 'gekiatsu',
  pato = false,
  duration = 1450
} = {}) {
  if (!overlayEl) return Promise.resolve({ aborted: false });
  clearOverlay();

  return new Promise((resolve) => {
    let settled = false;
    let siren = null;
    const token = sequenceToken;

    const finish = (aborted = false) => {
      if (settled) return;
      settled = true;
      activeCleanups.delete(abortHandler);
      if (siren) {
        siren.stop();
        activeAudioStops.delete(siren);
      }
      if (token === sequenceToken) clearOverlay();
      resolve({ aborted });
    };

    const abortHandler = () => finish(true);
    activeCleanups.add(abortHandler);

    overlayEl.classList.add('interactive');
    const customImg = imageKey && cutinMap[imageKey] ? cutinMap[imageKey] : null;
    const artHtml = customImg
      ? `<img src="${customImg}" alt="" />`
      : defaultCutinCrestSvg(tier);

    overlayEl.innerHTML = `
      <div class="pk-stage">
        <div class="pk-dim-bg"></div>
        <div class="pk-speedlines"></div>
        ${pato ? `
          <div class="pk-pato-lamps">
            <div class="pk-pato-lamp left"></div>
            <div class="pk-pato-lamp right"></div>
          </div>
        ` : ''}
        <div class="pk-cutin-wrap" id="pk-cutin-wrap">
          <div class="pk-cutin-banner tier-${tier}">
            <div class="pk-cutin-sheen"></div>
            <div class="pk-cutin-art">${artHtml}</div>
            <div class="pk-cutin-texts">
              <div class="pk-cutin-main">${text}</div>
              ${sub ? `<div class="pk-cutin-sub">${sub}</div>` : ''}
            </div>
          </div>
        </div>
        <button type="button" class="pk-skip-pill" id="pk-skip-btn">點擊螢幕略過 ⏭</button>
      </div>
    `;

    audio.cutinSlash();
    if (pato) {
      siren = trackAudio(audio.patoSiren(2));
    }
    fx.auraRise(AURA_COLORS[tier] || '#f5c542', 20);

    const onTap = () => finish(false);
    overlayEl.querySelector('#pk-skip-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      onTap();
    });
    overlayEl.querySelector('.pk-stage')?.addEventListener('click', onTap);

    const total = scaleMs(duration, 520);
    trackTimeout(() => {
      const wrap = overlayEl?.querySelector('#pk-cutin-wrap');
      if (wrap) wrap.classList.add('out');
      trackTimeout(() => finish(false), 210);
    }, Math.max(280, total - 210));
  });
}

function playYakumono({
  title = '大當り!!',
  subtitle = '黃金元寶合體降臨',
  tier = 'gold',
  duration = 1650
} = {}) {
  if (!overlayEl) return Promise.resolve({ aborted: false });
  clearOverlay();

  return new Promise((resolve) => {
    let settled = false;
    const token = sequenceToken;

    const finish = (aborted = false) => {
      if (settled) return;
      settled = true;
      activeCleanups.delete(abortHandler);
      if (token === sequenceToken) clearOverlay();
      resolve({ aborted });
    };

    const abortHandler = () => finish(true);
    activeCleanups.add(abortHandler);

    overlayEl.classList.add('interactive');
    overlayEl.innerHTML = `
      <div class="pk-stage">
        <div class="pk-dim-bg"></div>
        <div class="pk-speedlines"></div>
        <div class="pk-yakumono">
          ${yakumonoEmblemSvg()}
          <div class="pk-yakumono-title">${title}</div>
          ${subtitle ? `<div class="pk-yakumono-sub">${subtitle}</div>` : ''}
        </div>
        <button type="button" class="pk-skip-pill" id="pk-skip-btn">點擊螢幕略過 ⏭</button>
      </div>
    `;

    setAura(tier === 'rainbow' ? 'rainbow' : 'gold', duration + 250);
    trackTimeout(() => {
      if (settled) return;
      triggerFlash();
      triggerShake();
      audio.yakumonoSlam();
      fx.sparkBurst(0.5, 0.45, '#ffe99c', 30);
      fx.coinBurst(32);
    }, 180);

    const onTap = () => finish(false);
    overlayEl.querySelector('#pk-skip-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      onTap();
    });
    overlayEl.querySelector('.pk-stage')?.addEventListener('click', onTap);

    trackTimeout(() => finish(false), scaleMs(duration, 620));
  });
}

function promptPush({
  label = '一擊必殺',
  sub = '點擊 PUSH 揭曉命運！',
  tier = 'red',
  timeoutMs = 3000
} = {}) {
  if (!overlayEl) return Promise.resolve({ pressedByUser: false, aborted: false });
  clearOverlay();

  return new Promise((resolve) => {
    let settled = false;
    const token = sequenceToken;
    const radius = 80;
    const circum = 2 * Math.PI * radius;
    const realTimeout = Math.max(1200, Math.round(timeoutMs * (wallet.getFxSpeed() === 'turbo' ? 0.65 : 1)));
    const startTs = performance.now();

    const finish = (pressedByUser, aborted = false) => {
      if (settled) return;
      settled = true;
      activeCleanups.delete(abortHandler);
      if (aborted) {
        if (token === sequenceToken) clearOverlay();
        resolve({ pressedByUser: false, aborted: true });
        return;
      }

      audio.glassShatter();
      triggerFlash();
      triggerShake();
      spawnShatterSvg();
      fx.sparkBurst(0.5, 0.5, '#fde047', 26);

      trackTimeout(() => {
        if (token === sequenceToken) clearOverlay();
        resolve({ pressedByUser, aborted: false });
      }, 280);
    };

    const abortHandler = () => finish(false, true);
    activeCleanups.add(abortHandler);

    overlayEl.classList.add('interactive');
    overlayEl.innerHTML = `
      <div class="pk-stage">
        <div class="pk-dim-bg"></div>
        <div class="pk-speedlines"></div>
        <div class="pk-push-wrap">
          <div class="pk-push-sub">${sub}</div>
          <div class="pk-push-ring-host">
            <svg class="pk-push-ring" viewBox="0 0 176 176" aria-hidden="true">
              <circle cx="88" cy="88" r="${radius}" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="8" />
              <circle id="pk-push-arc" cx="88" cy="88" r="${radius}" fill="none" stroke="#fde047" stroke-width="8"
                stroke-linecap="round" stroke-dasharray="${circum}" stroke-dashoffset="0" />
            </svg>
            <button type="button" class="pk-push-btn tier-${tier}" id="pk-push-btn">
              <span>PUSH!!</span>
              <small>${label}</small>
            </button>
          </div>
          <div class="pk-push-timer-txt" id="pk-push-timer">倒數 3.0s（時間到自動擊發）</div>
        </div>
      </div>
    `;

    const arcEl = overlayEl.querySelector('#pk-push-arc');
    const timerTxtEl = overlayEl.querySelector('#pk-push-timer');
    const btnEl = overlayEl.querySelector('#pk-push-btn');

    btnEl?.addEventListener('click', (e) => {
      e.stopPropagation();
      finish(true, false);
    });

    const tick = (now) => {
      if (settled) return;
      const elapsed = now - startTs;
      const left = Math.max(0, realTimeout - elapsed);
      const frac = left / realTimeout;
      if (arcEl) arcEl.setAttribute('stroke-dashoffset', String(circum * (1 - frac)));
      if (timerTxtEl) timerTxtEl.textContent = `倒數 ${(left / 1000).toFixed(1)}s（時間到自動擊發）`;
      if (left <= 0) {
        finish(false, false);
        return;
      }
      trackRaf(tick);
    };
    trackRaf(tick);
  });
}

function playBlackoutFreeze({
  title = '⚡ SUPER FEVER!!',
  subtitle = '冷凍逆轉・強制進入大獎！'
} = {}) {
  if (!overlayEl) return Promise.resolve({ aborted: false });
  clearOverlay();

  return new Promise((resolve) => {
    let settled = false;
    let shockHandle = null;
    const token = sequenceToken;

    const finish = (aborted = false) => {
      if (settled) return;
      settled = true;
      activeCleanups.delete(abortHandler);
      if (shockHandle) {
        shockHandle.stop();
        activeAudioStops.delete(shockHandle);
      }
      if (token === sequenceToken) clearOverlay();
      resolve({ aborted });
    };

    const abortHandler = () => finish(true);
    activeCleanups.add(abortHandler);

    overlayEl.classList.add('interactive');
    overlayEl.innerHTML = `<div class="pk-blackout" id="pk-blackout"></div>`;

    const freezeMs = scaleMs(800, 420);
    trackTimeout(() => {
      if (settled) return;
      const box = overlayEl?.querySelector('#pk-blackout');
      if (!box) return;
      shockHandle = trackAudio(audio.blackoutShock());
      triggerFlash();
      triggerShake();
      box.innerHTML = `
        <svg class="pk-lightning" viewBox="0 0 380 760" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="pkBoltG" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stop-color="#fff"/>
              <stop offset="40%" stop-color="#fde047"/>
              <stop offset="75%" stop-color="#38bdf8"/>
              <stop offset="100%" stop-color="#f472b6"/>
            </linearGradient>
          </defs>
          <polygon points="200,0 165,240 220,255 150,490 212,505 170,760 238,470 182,455 258,220 196,205 225,0"
            fill="url(#pkBoltG)"/>
        </svg>
        <div class="pk-blackout-text">
          <div class="pk-blackout-main">${title}</div>
          <div class="pk-cutin-sub" style="margin-top:8px;">${subtitle}</div>
        </div>
      `;
      setAura('rainbow', 1800);
      fx.goldenRain(48);

      trackTimeout(() => finish(false), scaleMs(1350, 560));
    }, freezeMs);
  });
}

function updateFeverRollingDisplay() {
  if (!feverBarEl) return;
  const totalEl = feverBarEl.querySelector('#pk-fever-total');
  const labelEl = feverBarEl.querySelector('#pk-fever-label');
  if (labelEl) {
    labelEl.textContent = feverComboVal > 0
      ? `🔥 ${feverLabelText} ×${feverComboVal} 連莊中！`
      : `🔥 ${feverLabelText}`;
  }
  if (!totalEl) return;

  if (feverRollRaf) {
    window.cancelAnimationFrame(feverRollRaf);
    activeRafs.delete(feverRollRaf);
    feverRollRaf = 0;
  }

  const startVal = feverDisplayWin;
  const endVal = feverTargetWin;
  if (startVal === endVal) {
    totalEl.textContent = `+${fmt(endVal)}`;
    return;
  }
  const startTs = performance.now();
  const dur = 520;
  const step = (now) => {
    const p = Math.min(1, (now - startTs) / dur);
    feverDisplayWin = Math.round(startVal + (endVal - startVal) * p);
    if (totalEl) totalEl.textContent = `+${fmt(feverDisplayWin)}`;
    if (p < 1) {
      feverRollRaf = trackRaf(step);
    } else {
      feverRollRaf = 0;
    }
  };
  feverRollRaf = trackRaf(step);
}

function setFeverMode(active, { combo = 0, totalWin = 0, label = 'FEVER RUSH' } = {}) {
  feverActive = Boolean(active);
  feverLabelText = label;
  feverComboVal = combo;
  feverTargetWin = Math.max(0, Math.floor(totalWin));

  shellEl?.classList.toggle('fever-active', feverActive);
  feverBgEl?.classList.toggle('active', feverActive);
  feverBarEl?.classList.toggle('active', feverActive);

  if (feverActive) {
    setAura('rainbow', 0);
    feverDisplayWin = feverTargetWin;
    updateFeverRollingDisplay();
  } else {
    feverDisplayWin = 0;
    feverTargetWin = 0;
    clearAura();
  }
}

function updateFever({ combo, totalWin, label } = {}) {
  if (!feverActive) return;
  if (typeof combo === 'number') feverComboVal = combo;
  if (typeof totalWin === 'number') feverTargetWin = Math.max(0, Math.floor(totalWin));
  if (label) feverLabelText = label;
  updateFeverRollingDisplay();
}

async function playGrandPreview() {
  clearAll();
  const token = sequenceToken;

  // 1. 待機畫面預覽（idle.jpeg + 去背 idle_sheet.jpeg 看板娘揮手）
  if (lcdStageRef) {
    const lIdle = await lcdStageRef.showPopup({
      state: 'idle',
      title: '金元寶看板娘',
      subtitle: '待機動畫＋6×6 去背動作表預覽！',
      duration: 1650
    });
    if (lIdle.aborted || token !== sequenceToken) return;

    // 2. 聽牌激熱畫面（reach.jpeg + 閃白 + 震動 + 紅框）
    setAura('red', 0);
    const lReach = await lcdStageRef.showPopup({
      state: 'reach',
      title: '激熱!!',
      subtitle: '🔥 激熱!! 聽牌中!!',
      duration: 1400
    });
    if (lReach.aborted || token !== sequenceToken) return;
  } else {
    setAura('red', 0);
  }

  const c1 = await playCutin({
    text: '🔥 激熱 GEKIATSU!!',
    sub: '柏青哥演出特效預覽',
    tier: 'red',
    imageKey: 'gekiatsu',
    pato: true,
    duration: 1300
  });
  if (c1.aborted || token !== sequenceToken) return;

  // 3. PUSH!! 一擊必殺
  const p1 = await promptPush({
    label: '一擊必殺',
    sub: '快按下 PUSH 體驗役物重擊！',
    tier: 'rainbow',
    timeoutMs: 3000
  });
  if (p1.aborted || token !== sequenceToken) return;

  audio.kyuin();
  const y1 = await playYakumono({
    title: '👑 大當り!!',
    subtitle: 'FEVER RUSH 狂熱啟動',
    tier: 'rainbow',
    duration: 1350
  });
  if (y1.aborted || token !== sequenceToken) return;

  // 4. 大獎畫面（win.jpeg + 彩虹掃光 + 跳動派彩 + 黃金雨）
  audio.feverMelody();
  const cascade = trackAudio(audio.coinCascade(1900));
  setFeverMode(true, { combo: 5, totalWin: 0, label: 'FEVER RUSH' });
  updateFever({ combo: 5, totalWin: 88888, label: 'FEVER RUSH' });
  fx.goldenRain(68);
  fx.confettiBurst(48);

  if (lcdStageRef) {
    await lcdStageRef.showPopup({
      state: 'win',
      title: 'BIG WIN!',
      subtitle: '🎉 恭喜狂贏！FEVER RUSH ×5 連莊！',
      payout: 88888,
      duration: 2400
    });
  } else {
    await new Promise((r) => trackTimeout(r, scaleMs(2400, 1100)));
  }

  cascade?.stop();
  if (token === sequenceToken) {
    setFeverMode(false);
  }
}

function clearAll() {
  sequenceToken += 1;

  for (const id of activeTimers) window.clearTimeout(id);
  activeTimers.clear();
  for (const id of activeRafs) window.cancelAnimationFrame(id);
  activeRafs.clear();
  feverRollRaf = 0;

  for (const stopHandle of activeAudioStops) {
    try {
      stopHandle.stop();
    } catch {
      // 忽略
    }
  }
  activeAudioStops.clear();

  for (const fn of Array.from(activeCleanups)) {
    try {
      fn();
    } catch {
      // 忽略
    }
  }
  activeCleanups.clear();

  clearOverlay();
  clearAura();
  lcdStageRef?.closePopup(true);
  shellEl?.classList.remove('pk-shake', 'fever-active');
  feverBgEl?.classList.remove('active');
  feverBarEl?.classList.remove('active');
  feverActive = false;
  feverDisplayWin = 0;
  feverTargetWin = 0;
}

export const pachinkoFX = {
  init,
  setLcdStage,
  registerCutin,
  getSpeedFactor,
  setAura,
  clearAura,
  playCutin,
  playYakumono,
  promptPush,
  playBlackoutFreeze,
  setFeverMode,
  updateFever,
  playGrandPreview,
  clearAll
};
