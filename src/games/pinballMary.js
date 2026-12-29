import { wallet } from '../core/wallet.js';
import { audio } from '../core/audio.js';
import { fx } from '../core/fx.js';
import { pachinkoFX } from '../core/pachinkoFX.js';
import { lcdStage } from '../core/lcdStage.js';
import { immersive } from '../core/immersive.js';
import { burstConfig } from '../core/burstConfig.js';
import { onlineService } from '../core/onlineService.js';
import { recordGameRound } from '../core/gameHistory.js';
import { openGameHistoryModal } from '../ui/historyModal.js';
import { createTimers, fmt, showToast } from '../core/ui.js';
import { createPinballPhysics } from './pinballMary/physics.js';

const SAVE_KEY = 'casino_pinball_mary_v1';
const BET_MULTS = [1, 2, 5];
const MULT_VALUES = [1, 2, 3, 5];
const NUDGE_COOLDOWN_MS = 5000;
const BASE_METER_THRESHOLD = 200;
const MAX_MARY_QUEUE = 10;
const GIFT_TARGET = 6;

const GIFTS = [
  { id: 'charm', num: '①', icon: '🥟', name: '餃子吊飾', prize: 150 },
  { id: 'gacha', num: '②', icon: '🎁', name: '限定扭蛋', prize: 500 },
  { id: 'god', num: '③', icon: '👑', name: '黃金財神', prize: 1500 }
];

// 重平衡加權小瑪莉獎項表（總權重 100）
const FRUITS = [
  { id: 'pineapple', icon: '🍍', label: '+25', kind: 'score', val: 25, w: 9 },
  { id: 'apple', icon: '🍎', label: '+10', kind: 'score', val: 10, w: 16 },
  { id: 'dumpling', icon: '🥟', label: '金餃', kind: 'gift', val: 80, w: 3 },
  { id: 'orange', icon: '🍊', label: '+15', kind: 'score', val: 15, w: 13 },
  { id: 'ball2', icon: '⚪', label: '+2球', kind: 'balls', val: 2, w: 9 },
  { id: 'banana', icon: '🍌', label: '+18', kind: 'score', val: 18, w: 11 },
  { id: 'bar', icon: '💎', label: 'BAR', kind: 'gift', val: 140, w: 2 },
  { id: 'grape', icon: '🍇', label: '+20', kind: 'score', val: 20, w: 10 },
  { id: 'ball4', icon: '🟡', label: '+4球', kind: 'balls', val: 4, w: 3.5 },
  { id: 'melon', icon: '🍉', label: '+30', kind: 'score', val: 30, w: 6 },
  { id: 'cherry', icon: '🍒', label: '+10', kind: 'score', val: 10, w: 13 },
  { id: 'star', icon: '⭐', label: '連送', kind: 'bonus_spin', val: 35, w: 4.5 }
];

const TOTAL_FRUIT_WEIGHT = FRUITS.reduce((sum, f) => sum + f.w, 0);

function pickWeightedFruitIndex() {
  const rate = burstConfig.getState().globalJackpotRate;
  const weights = FRUITS.map((f) => (f.id === 'dumpling' || f.id === 'bar' ? f.w * rate : f.w));
  const total = weights.reduce((sum, w) => sum + w, 0);
  let r = Math.random() * total;
  for (let i = 0; i < FRUITS.length; i += 1) {
    r -= weights[i];
    if (r <= 0) return i;
  }
  return 1;
}

// 緊湊 12 格圓角矩形跑道燈圈（貼合中央黑框減少空白）
const FRUIT_COORDS = [
  [23, 12.5], [41, 12.5], [59, 12.5], [77, 12.5],
  [92, 35], [92, 65],
  [77, 87.5], [59, 87.5], [41, 87.5], [23, 87.5],
  [8, 65], [8, 35]
];

const DEFAULT_STATE = {
  balls: 15,
  score: 0,
  betMult: 1,
  greenCharge: 0, // 0..4 (滿 4 自動轉小瑪莉)
  multLevel: 0, // 0..3 => ×1, ×2, ×3, ×5
  giftCharge: 0, // 0..6 (滿 6 掉落禮品)
  nextGiftIdx: 0, // 0..2 => ① ② ③
  maryQueue: 0, // 上限 10 次
  autoMeter: 0, // 進洞分數自動轉進度
  giftCollection: { charm: 0, gacha: 0, god: 0 }
};

function loadState() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw);
    const merged = {
      ...structuredClone(DEFAULT_STATE),
      ...parsed,
      giftCollection: {
        ...DEFAULT_STATE.giftCollection,
        ...(parsed.giftCollection || {})
      }
    };
    merged.maryQueue = Math.max(0, Math.min(MAX_MARY_QUEUE, Math.floor(Number(merged.maryQueue) || 0)));
    merged.autoMeter = Math.max(0, Math.floor(Number(merged.autoMeter) || 0));
    merged.giftCharge = Math.max(0, Math.min(GIFT_TARGET, Math.floor(Number(merged.giftCharge) || 0)));
    merged.multLevel = Math.max(0, Math.min(3, Math.floor(Number(merged.multLevel) || 0)));
    merged.greenCharge = Math.max(0, Math.min(4, Math.floor(Number(merged.greenCharge) || 0)));
    return merged;
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

function saveState(s) {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(s));
  } catch {
    // 忽略儲存限制
  }
}

let cleanupFn = null;

export function mount(container, opts = {}) {
  if (cleanupFn) cleanupFn();
  const tournamentCtx = opts?.tournament || null;
  lcdStage.preloadAssets();

  const timers = createTimers();
  const state = tournamentCtx
    ? { balls: 9999, score: 0, betMult: 1, multLevel: 0, greenCharge: 0, giftCharge: 0, autoMeter: 0, pendingMarySpins: 0, nextGiftIdx: 0, giftCollection: {}, autoShoot: false }
    : loadState();
  let physics = null;
  let spinning = false;
  let autoShoot = false;
  let autoNextAt = 0;
  let autoRafId = 0;
  let nudgeReadyAt = 0;
  let nudgeTickerId = 0;
  let ringIndex = 0;
  let alive = true;
  let mascotRafId = 0;
  let mascotFrame = 0;
  let mascotLastTs = 0;
  let lastStretchBeep = 0;
  let activeDroppingIdx = -1;
  let feverUntil = 0;
  let feverMult = 1;
  let feverTickId = 0;
  let pbmSession = { spent: 0, returned: 0, ballsBought: 0, giftsWon: 0 };

  const flushPinballSession = (reason = '離開機台') => {
    if (pbmSession.spent <= 0 && pbmSession.returned <= 0 && pbmSession.giftsWon <= 0) return;
    recordGameRound({
      gameId: 'pinball_mary',
      mode: tournamentCtx ? '錦標賽' : '單人',
      bet: pbmSession.spent,
      payout: pbmSession.returned,
      net: pbmSession.returned - pbmSession.spent,
      resultBadge: `場次結算・${reason}`,
      detailText: `購珠 ${pbmSession.ballsBought} 顆｜掉落禮品 ${pbmSession.giftsWon} 次｜投入 $${fmt(pbmSession.spent)}・收回 $${fmt(pbmSession.returned)}`,
      isWin: pbmSession.returned > pbmSession.spent
    });
    pbmSession = { spent: 0, returned: 0, ballsBought: 0, giftsWon: 0 };
  };

  container.innerHTML = `
    <div class="pbm-shell" id="pbm-shell">
      <section class="pbm-showcase" aria-label="禮品懸掛櫥窗">
        <div class="pbm-showcase-top">
          <div class="pbm-cabinet-title">🎯 台灣彈珠賓果禮品台</div>
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
            <button type="button" class="gh-entry-btn" id="pbm-hist-btn" aria-label="遊玩紀錄">📜 紀錄</button>
            <div class="pbm-collection-badge" id="pbm-coll-badge">收藏 0</div>
          </div>
        </div>
        <div class="pbm-gifts-row">
          ${GIFTS.map((g, i) => `
            <div class="pbm-gift-slot" data-idx="${i}">
              <div class="pbm-gift-wire"></div>
              <div class="pbm-gift-charm">
                <span class="pbm-gift-icon">${g.icon}</span>
                <div class="pbm-gift-meta">
                  <span class="pbm-gift-name">${g.name}</span>
                  <span class="pbm-gift-prize">+${fmt(g.prize)}</span>
                </div>
              </div>
              <div class="pbm-gift-lamp">${g.num}</div>
            </div>
          `).join('')}
        </div>
      </section>

      <section class="pbm-mary-board" aria-label="小瑪莉水果燈圈">
        <div class="pbm-mascot-corner left" id="pbm-mascot-left">
          <span class="pbm-mascot-fallback">🥟</span>
        </div>
        <div class="pbm-mascot-corner right" id="pbm-mascot-right">
          <span class="pbm-mascot-fallback">🥟</span>
        </div>

        <div class="pbm-ring-layer">
          ${FRUITS.map((f, i) => {
            const [lx, ly] = FRUIT_COORDS[i];
            return `
              <div class="pbm-fruit-node" data-ring="${i}" style="left:${lx.toFixed(1)}%;top:${ly.toFixed(1)}%;">
                <span class="fi">${f.icon}</span>
                <span class="fl">${f.label}</span>
              </div>
            `;
          }).join('')}

          <div class="pbm-center-panel">
            <div class="pbm-bulb-row-top">
              <div class="pbm-bulbs-inline">
                <span class="pbm-bulb-label">瑪莉</span>
                <span class="pbm-bulb green" data-g="0"></span>
                <span class="pbm-bulb green" data-g="1"></span>
                <span class="pbm-bulb green" data-g="2"></span>
                <span class="pbm-bulb green" data-g="3"></span>
              </div>
              <span class="pbm-bulb-label" id="pbm-gift-txt">禮品 0/${GIFT_TARGET}</span>
            </div>

            <div class="pbm-center-mid">
              <div class="pbm-matrix-col">
                <span class="pbm-bulb-label" id="pbm-mult-label">倍率 ×1</span>
                <div class="pbm-matrix-dots">
                  <span class="pbm-bulb red" data-m="0"></span>
                  <span class="pbm-bulb red" data-m="1"></span>
                  <span class="pbm-bulb red" data-m="2"></span>
                  <span class="pbm-bulb red" data-m="3"></span>
                </div>
              </div>
              <div class="pbm-matrix-col">
                <div class="pbm-matrix-dots">
                  <span class="pbm-bulb purple" data-p="0"></span>
                  <span class="pbm-bulb purple" data-p="1"></span>
                  <span class="pbm-bulb purple" data-p="2"></span>
                  <span class="pbm-bulb purple" data-p="3"></span>
                  <span class="pbm-bulb purple" data-p="4"></span>
                  <span class="pbm-bulb purple" data-p="5"></span>
                </div>
              </div>
            </div>

            <div class="pbm-auto-meter">
              <span class="pbm-meter-txt" id="pbm-meter-txt">自動轉 0/200</span>
              <div class="pbm-meter-track"><div class="pbm-meter-fill" id="pbm-meter-fill"></div></div>
            </div>

            <div class="pbm-status-banner" id="pbm-status">中力道 45~78% 最準！拉滿會過衝！</div>

            <div class="pbm-led-row">
              <div class="pbm-led-box">
                <span class="pbm-led-tag">得分</span>
                <span class="pbm-led-val" id="pbm-led-score">0</span>
              </div>
              <div class="pbm-led-box">
                <span class="pbm-led-tag">彈珠</span>
                <span class="pbm-led-val balls" id="pbm-led-balls">15</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="pbm-board-wrap">
        <canvas class="pbm-board-canvas" id="pbm-canvas"></canvas>
        <div class="pbm-board-hint" id="pbm-board-hint">中力道控球進洞 · 拉滿 100% 會過衝彈邊！</div>
      </section>

      <section class="pbm-console" aria-label="實體操作台">
        <div class="pbm-console-btns">
          <div class="pbm-pad-row top">
            <div role="button" tabindex="0" class="pbm-pad red" id="pbm-buy-btn">
              <span>🪙 +20 彈珠</span>
              <small id="pbm-buy-cost">花費 200</small>
            </div>
            <div role="button" tabindex="0" class="pbm-pad amber" id="pbm-bet-btn">
              <span id="pbm-bet-txt">押注 ×1</span>
              <small>切換倍率</small>
            </div>
          </div>
          <div class="pbm-pad-row bottom">
            <div role="button" tabindex="0" class="pbm-pad silver" id="pbm-center-btn">
              <span id="pbm-center-txt">💰 結算</span>
              <small id="pbm-center-sub">EXIT 領出</small>
            </div>
            <div role="button" tabindex="0" class="pbm-pad slate" id="pbm-nudge-btn">
              <span id="pbm-nudge-txt">📳 輕推</span>
              <small id="pbm-nudge-sub">救球</small>
            </div>
            <div role="button" tabindex="0" class="pbm-pad slate" id="pbm-auto-btn">
              <span id="pbm-auto-txt">⚡ 自動</span>
              <small id="pbm-auto-sub">連射</small>
            </div>
          </div>
        </div>

        <div class="pbm-plunger-zone" id="pbm-plunger" role="button" tabindex="0" aria-label="彈簧發射拉桿">
          <span class="pbm-plunger-label">下拉發射</span>
          <div class="pbm-plunger-track">
            <div class="pbm-power-bar"><div class="pbm-power-fill" id="pbm-power-fill"></div></div>
            <div class="pbm-knob-shaft">
              <div class="pbm-shaft-rod"></div>
              <div class="pbm-knob-head" id="pbm-knob-head">拉桿</div>
            </div>
          </div>
          <span class="pbm-plunger-power-txt" id="pbm-power-txt">輕點隨機</span>
        </div>

        <div class="pbm-exit-glow" aria-hidden="true"></div>
      </section>
    </div>
  `;

  const shellEl = container.querySelector('#pbm-shell');
  const canvasEl = container.querySelector('#pbm-canvas');
  const boardHintEl = container.querySelector('#pbm-board-hint');
  const statusEl = container.querySelector('#pbm-status');
  const ledScoreEl = container.querySelector('#pbm-led-score');
  const ledBallsEl = container.querySelector('#pbm-led-balls');
  const multLabelEl = container.querySelector('#pbm-mult-label');
  const giftTxtEl = container.querySelector('#pbm-gift-txt');
  const meterTxtEl = container.querySelector('#pbm-meter-txt');
  const meterFillEl = container.querySelector('#pbm-meter-fill');
  const collBadgeEl = container.querySelector('#pbm-coll-badge');
  const buyBtn = container.querySelector('#pbm-buy-btn');
  const buyCostEl = container.querySelector('#pbm-buy-cost');
  const betBtn = container.querySelector('#pbm-bet-btn');
  const betTxtEl = container.querySelector('#pbm-bet-txt');
  const centerBtn = container.querySelector('#pbm-center-btn');
  const centerTxtEl = container.querySelector('#pbm-center-txt');
  const centerSubEl = container.querySelector('#pbm-center-sub');
  const nudgeBtn = container.querySelector('#pbm-nudge-btn');
  const nudgeTxtEl = container.querySelector('#pbm-nudge-txt');
  const nudgeSubEl = container.querySelector('#pbm-nudge-sub');
  const autoBtn = container.querySelector('#pbm-auto-btn');
  const autoSubEl = container.querySelector('#pbm-auto-sub');
  const plungerEl = container.querySelector('#pbm-plunger');
  const knobHeadEl = container.querySelector('#pbm-knob-head');
  const powerFillEl = container.querySelector('#pbm-power-fill');
  const powerTxtEl = container.querySelector('#pbm-power-txt');
  const mascotLeftEl = container.querySelector('#pbm-mascot-left');
  const mascotRightEl = container.querySelector('#pbm-mascot-right');
  const fruitNodes = [...container.querySelectorAll('.pbm-fruit-node')];
  const giftSlots = [...container.querySelectorAll('.pbm-gift-slot')];

  timers.setTimeout(() => boardHintEl?.classList.add('fade'), 3400);

  function getMeterThreshold() {
    return BASE_METER_THRESHOLD * state.betMult;
  }

  function setStatus(msg) {
    if (statusEl) statusEl.textContent = msg;
  }

  function updateUI() {
    if (!tournamentCtx) saveState(state);
    ledScoreEl.textContent = fmt(state.score);
    ledBallsEl.textContent = String(state.balls);

    const activeMult = MULT_VALUES[state.multLevel] || 1;
    const fLeft = Math.max(0, Math.ceil((feverUntil - performance.now()) / 1000));
    shellEl.classList.toggle('pbm-fever', fLeft > 0);
    multLabelEl.textContent = fLeft > 0 ? `🔥狂熱×${feverMult} (${fLeft}s)` : `倍率 ×${activeMult}`;
    giftTxtEl.textContent = `禮品 ${state.giftCharge}/${GIFT_TARGET}`;
    betTxtEl.textContent = `押注 ×${state.betMult}`;
    buyCostEl.textContent = `花費 ${fmt(200 * state.betMult)}`;

    const threshold = getMeterThreshold();
    const meterPct = Math.min(100, Math.round((state.autoMeter / threshold) * 100));
    meterTxtEl.textContent = `自動轉 ${fmt(state.autoMeter)}/${fmt(threshold)}`;
    meterFillEl.style.width = `${meterPct}%`;

    const totalColl = Object.values(state.giftCollection).reduce((a, b) => a + b, 0);
    collBadgeEl.textContent = `收藏 ${totalColl}`;

    shellEl.querySelectorAll('.pbm-bulb.green').forEach((el, i) => {
      el.classList.toggle('on', i < state.greenCharge);
    });
    shellEl.querySelectorAll('.pbm-bulb.red').forEach((el, i) => {
      el.classList.toggle('on', i <= state.multLevel);
    });
    shellEl.querySelectorAll('.pbm-bulb.purple').forEach((el, i) => {
      el.classList.toggle('on', i < state.giftCharge);
    });

    giftSlots.forEach((slot, i) => {
      slot.classList.toggle('target', i === state.nextGiftIdx);
      slot.classList.toggle('dropping', i === activeDroppingIdx);
    });

    const pendingTotal = state.maryQueue + (spinning ? 1 : 0);
    if (pendingTotal > 0) {
      centerBtn.classList.add('ready-mary');
      centerTxtEl.textContent = `⚡ 加速開獎`;
      centerSubEl.textContent = `剩餘 ${pendingTotal} 次`;
    } else {
      centerBtn.classList.remove('ready-mary');
      centerTxtEl.textContent = `💰 結算`;
      centerSubEl.textContent = state.score > 0 ? `領 ${fmt(state.score)}` : 'EXIT 領出';
    }

    autoBtn.classList.toggle('auto-on', autoShoot);
    autoSubEl.textContent = autoShoot ? '連射中' : '連射';
  }

  function highlightRing(idx, mode = 'active') {
    fruitNodes.forEach((el, i) => {
      el.classList.remove('active', 'trail', 'won');
      if (i === idx) el.classList.add(mode);
      else if (mode === 'active' && i === (idx - 1 + FRUITS.length) % FRUITS.length) {
        el.classList.add('trail');
      }
    });
  }

  // ---------- 看板娘角標繪製 ----------
  let mascotCanvases = [];
  function mountMascots() {
    const assets = lcdStage.getAssets();
    if (!assets.spriteSheet || mascotCanvases.length > 0) return;
    mascotLeftEl.innerHTML = '<canvas width="60" height="60"></canvas>';
    mascotRightEl.innerHTML = '<canvas width="60" height="60"></canvas>';
    mascotCanvases = [
      mascotLeftEl.querySelector('canvas').getContext('2d'),
      mascotRightEl.querySelector('canvas').getContext('2d')
    ];
    const loopMascot = (ts) => {
      if (!alive) return;
      const ss = lcdStage.getAssets().spriteSheet;
      if (ss) {
        const fps = spinning ? 18 : 9;
        if (ts - mascotLastTs >= 1000 / fps) {
          mascotLastTs = ts;
          mascotFrame = (mascotFrame + 1) % ss.frames;
          const col = mascotFrame % ss.cols;
          const row = Math.floor(mascotFrame / ss.cols);
          for (const mctx of mascotCanvases) {
            mctx.clearRect(0, 0, 60, 60);
            mctx.drawImage(ss.canvas, col * ss.cellW, row * ss.cellH, ss.cellW, ss.cellH, 0, 0, 60, 60);
          }
        }
      }
      mascotRafId = window.requestAnimationFrame(loopMascot);
    };
    mascotRafId = window.requestAnimationFrame(loopMascot);
  }
  mountMascots();
  const unsubLcd = lcdStage.onReady(() => mountMascots());

  function tickPinballFever() {
    if (!alive) return;
    if (performance.now() < feverUntil) {
      updateUI();
      feverTickId = timers.setTimeout(tickPinballFever, 350);
    } else {
      feverMult = 1;
      feverTickId = 0;
      updateUI();
    }
  }

  function activatePinballFever(reason = '彈珠狂熱') {
    const rate = burstConfig.getState().globalJackpotRate;
    feverMult = burstConfig.rollBurstMultiplier(8);
    feverUntil = performance.now() + 10000;
    const freeBalls = Math.max(3, Math.round(6 * rate));
    state.balls += freeBalls;
    audio.burstAlertSlam();
    setStatus(`🔥 ${reason}！免費 +${freeBalls} 球・進洞 ×${feverMult}（10s）`);
    showToast(`🔥 彈珠爆率狂熱啟動！+${freeBalls} 顆彈珠・得分 ×${feverMult}（10 秒）`, 'gold');
    if (feverTickId) timers.clearTimeout(feverTickId);
    tickPinballFever();
  }

  // ---------- ① ② ③ 禮品掉落（完成後重置倍率為 ×1，觸發 10s 狂熱） ----------
  function triggerGiftDrop() {
    const idx = state.nextGiftIdx;
    const gift = GIFTS[idx] || GIFTS[0];
    const payout = Math.round(gift.prize * state.betMult);
    state.giftCharge = 0;
    state.multLevel = 0; // 禮品結算後倍率歸回 ×1
    state.nextGiftIdx = (idx + 1) % GIFTS.length;
    state.giftCollection[gift.id] = (state.giftCollection[gift.id] || 0) + 1;
    activeDroppingIdx = idx;

    if (tournamentCtx) {
      tournamentCtx.addScore(payout, `🎁 ${onlineService.getState().profile.nickname} 掉落 ${gift.num}${gift.name} (+${fmt(payout)})！`);
    } else {
      wallet.credit(payout);
      pbmSession.returned += payout;
      if (idx === 2 || payout >= 1000) {
        onlineService.publishAnnouncement({
          game: '台灣彈珠台',
          amount: payout,
          text: `🎁 恭喜【${onlineService.getState().profile.nickname}】在【台灣彈珠台】掉落 ${gift.num}${gift.name}，狂贏 +${fmt(payout)} 籌碼！`
        });
      }
      onlineService.flushWalletSync();
    }
    pbmSession.giftsWon += 1;
    recordGameRound({
      gameId: 'pinball_mary',
      mode: tournamentCtx ? '錦標賽' : '單人',
      bet: 0,
      payout,
      net: payout,
      resultBadge: `🎁 禮品掉落 ${gift.num}`,
      detailText: `獲得 ${gift.num}【${gift.name}】獎金 +$${fmt(payout)}（倍率 ×${state.betMult}）`,
      visualData: { type: 'icons', items: [gift.icon] },
      isWin: true,
      isBigWin: true
    });
    audio.giftDropFanfare();
    fx.coinBurst(idx === 2 ? 32 : 18);
    if (idx === 2) {
      pachinkoFX.triggerCutIn({ text: `🎁 頭獎 ${gift.name}!!`, tier: 'rainbow', duration: 1100 });
      fx.goldenRain(1100);
    } else {
      fx.confettiBurst(22);
    }
    setStatus(`🎁 獲得 ${gift.num}${gift.name} +${fmt(payout)}（倍率重置 ×1）`);
    showToast(`🎁 禮品掉落！${gift.num} ${gift.name} +${fmt(payout)} 籌碼！`, 'gold');
    activatePinballFever(`🎁 ${gift.name}`);
    updateUI();

    timers.setTimeout(() => {
      if (!alive) return;
      activeDroppingIdx = -1;
      updateUI();
    }, 880);
  }

  // ---------- 小瑪莉自動佇列＆上限保護（<= 10） ----------
  function enqueueMarySpin(silent = false) {
    if (state.maryQueue >= MAX_MARY_QUEUE) {
      const cash = Math.round(35 * state.betMult);
      state.score += cash;
      if (!silent) showToast(`⚡ 待轉已滿 ${MAX_MARY_QUEUE} 次！自動折算 +${fmt(cash)} 分`, 'gold');
      updateUI();
      return;
    }
    state.maryQueue += 1;
    updateUI();
    if (!spinning) {
      consumeNextMarySpin();
    }
  }

  function resolveMaryPrize(fruit, silent = false) {
    const activeMult = MULT_VALUES[state.multLevel] || 1;
    let pts = 0;
    let balls = 0;
    let giftTriggered = false;

    if (fruit.kind === 'balls') {
      balls = fruit.val;
      state.balls += balls;
      if (!silent) setStatus(`🎉 ${fruit.icon} 免費彈珠 +${balls} 顆！`);
    } else if (fruit.kind === 'gift') {
      pts = fruit.val * activeMult * state.betMult;
      state.score += pts;
      giftTriggered = true;
      if (!silent) {
        setStatus(`🔥 ${fruit.icon} ${fruit.label} +${fmt(pts)} ＆ 禮品掉落！`);
        if (fruit.id === 'dumpling' || fruit.id === 'bar') activatePinballFever(`${fruit.icon} ${fruit.label}`);
      }
    } else if (fruit.kind === 'bonus_spin') {
      pts = fruit.val * activeMult * state.betMult;
      state.score += pts;
      if (state.maryQueue < MAX_MARY_QUEUE) state.maryQueue += 1;
      if (!silent) setStatus(`⭐ 射燈連送！+${fmt(pts)} 加轉 1 次`);
    } else {
      pts = fruit.val * activeMult * state.betMult;
      state.score += pts;
      if (!silent) setStatus(`🎉 中獎 ${fruit.icon} +${fmt(pts)} 分`);
    }

    // 每次開獎後倍率降 2 階（防止永久卡在 ×5 暴賺）
    state.multLevel = Math.max(0, state.multLevel - 2);

    // 稀有射燈連送（從 22% 調降至 7%）
    if (!silent && Math.random() < 0.07 && state.maryQueue < MAX_MARY_QUEUE) {
      state.maryQueue += 1;
      showToast('✨ 稀有射燈加碼！再贈 1 次自動轉！', 'info');
    }

    if (!silent) {
      audio.maryBellRing();
      updateUI();
    }

    if (giftTriggered) {
      if (silent) triggerGiftDrop();
      else timers.setTimeout(() => { if (alive) triggerGiftDrop(); }, 220);
    }

    return { pts, balls, giftTriggered };
  }

  function consumeNextMarySpin() {
    if (spinning || !alive || state.maryQueue <= 0) return;
    const isTurbo = state.maryQueue >= 2;
    state.maryQueue -= 1;
    spinning = true;
    updateUI();

    const target = pickWeightedFruitIndex();
    const laps = isTurbo ? 1 : 2;
    const dist = (target - ringIndex + FRUITS.length) % FRUITS.length;
    const totalSteps = laps * FRUITS.length + dist + (isTurbo ? 0 : FRUITS.length);
    let step = 0;

    if (!isTurbo) setStatus('🎰 小瑪莉自動跑燈中…');

    const tick = () => {
      if (!alive || !spinning) return;
      ringIndex = (ringIndex + 1) % FRUITS.length;
      highlightRing(ringIndex, 'active');
      if (!isTurbo || step % 2 === 0) audio.maryTick(ringIndex);
      step += 1;

      if (step >= totalSteps) {
        spinning = false;
        highlightRing(ringIndex, 'won');
        resolveMaryPrize(FRUITS[ringIndex], false);
        if (state.maryQueue > 0 && alive) {
          timers.setTimeout(() => {
            if (alive && !spinning && state.maryQueue > 0) consumeNextMarySpin();
          }, isTurbo ? 160 : 380);
        }
        return;
      }

      const remain = totalSteps - step;
      let delay = isTurbo ? 22 : 44;
      if (remain <= 6) delay = isTurbo ? 38 + (6 - remain) * 8 : 78 + (6 - remain) * 26;
      timers.setTimeout(tick, delay);
    };
    tick();
  }

  function flushAllMarySpins() {
    const count = state.maryQueue + (spinning ? 1 : 0);
    if (count <= 0) return;
    spinning = false;
    state.maryQueue = 0;

    let totalPts = 0;
    let totalBalls = 0;
    for (let i = 0; i < count; i += 1) {
      const idx = pickWeightedFruitIndex();
      ringIndex = idx;
      const res = resolveMaryPrize(FRUITS[idx], true);
      totalPts += res.pts;
      totalBalls += res.balls;
    }
    highlightRing(ringIndex, 'won');
    audio.maryBellRing();
    fx.coinBurst(16);
    setStatus(`⚡ 加速開完 ${count} 次！+${fmt(totalPts)} 分${totalBalls ? ` +${totalBalls}球` : ''}`);
    showToast(`⚡ 已加速開獎 ${count} 次：+${fmt(totalPts)} 分${totalBalls ? `、免費彈珠 +${totalBalls} 顆` : ''}！`, 'gold');
    updateUI();
  }

  // ---------- 彈珠進洞結算（含自動轉進度門檻） ----------
  function handleHoleHit(hole) {
    const activeMult = MULT_VALUES[state.multLevel] || 1;
    const hotFactor = hole.hot ? 2 : 1;
    const fMult = performance.now() < feverUntil ? feverMult : 1;
    const gained = Math.round(hole.pts * activeMult * state.betMult * hotFactor * fMult);
    state.score += gained;
    state.autoMeter += gained;
    if (tournamentCtx) tournamentCtx.addScore(gained);

    audio.pinballHole(hole.kind);
    const hotPrefix = `${fMult > 1 ? `🔥×${fMult} ` : ''}${hole.hot ? '🔥2×金洞 ' : ''}`;

    if (hole.kind === 'rainbow') {
      setStatus(`${hotPrefix}🌈 彩虹主洞！立即自動開轉 +${fmt(gained)}`);
      fx.sparkBurst(14);
      enqueueMarySpin();
    } else if (hole.kind === 'mult') {
      if (state.multLevel < 3) {
        state.multLevel += 1;
        setStatus(`${hotPrefix}🔴 倍率升至 ×${MULT_VALUES[state.multLevel]}！+${fmt(gained)}`);
      } else {
        setStatus(`${hotPrefix}🔴 滿倍率 ×5！+${fmt(gained)}`);
      }
    } else if (hole.kind === 'gift') {
      state.giftCharge += 1;
      setStatus(`${hotPrefix}🟣 禮品燈 ${state.giftCharge}/${GIFT_TARGET}！+${fmt(gained)}`);
      if (state.giftCharge >= GIFT_TARGET) {
        updateUI();
        triggerGiftDrop();
        return;
      }
    } else if (hole.kind === 'bonus') {
      state.balls += 1;
      setStatus(`${hotPrefix}🟢 幸運側洞 +1 彈珠！+${fmt(gained)}`);
    } else {
      state.greenCharge += 1;
      setStatus(`${hotPrefix}得分 +${fmt(gained)} · 瑪莉 ${state.greenCharge}/4`);
      if (state.greenCharge >= 4) {
        state.greenCharge = 0;
        enqueueMarySpin();
      }
    }

    // 分數門檻自動轉觸發
    const threshold = getMeterThreshold();
    while (state.autoMeter >= threshold) {
      state.autoMeter -= threshold;
      enqueueMarySpin();
    }

    if (Math.random() < 0.25) physics?.rotateHotHoles();
    updateUI();
  }

  // ---------- 物理盤面初始化 ----------
  physics = createPinballPhysics(canvasEl, {
    onHoleHit: handleHoleHit,
    onBumperHit: (pts = 3) => {
      const activeMult = MULT_VALUES[state.multLevel] || 1;
      const fMult = performance.now() < feverUntil ? feverMult : 1;
      const gained = Math.round(pts * activeMult * state.betMult * fMult);
      state.score += gained;
      audio.bumperPop();
      setStatus(`💥 碰碰菇反彈 +${fmt(gained)}${fMult > 1 ? ` (×${fMult})` : ''}！`);
      updateUI();
    },
    onBallRefund: () => {
      state.balls += 1;
      audio.btn();
      setStatus('↩️ 力道太輕，彈珠退回待發區！');
      updateUI();
    },
    onDrain: () => {
      // 落空回收通道 0 分
    },
    onClink: () => {
      audio.ballClink();
    }
  });

  // ---------- 發射鋼珠 ----------
  function fireBall(power = 0.62) {
    if (state.balls <= 0) {
      autoShoot = false;
      updateUI();
      setStatus('彈珠不足！請按「+20 彈珠」補球');
      showToast('彈珠不足囉！請按紅色「+20 彈珠」補球。', 'warn');
      return false;
    }
    state.balls -= 1;
    audio.plungerRelease(power);
    physics.launchBall(power);
    updateUI();
    return true;
  }

  // ---------- 互動彈簧拉桿（Pointer Events） ----------
  let pulling = false;
  let pullPointerId = null;
  let pullStartY = 0;
  let pullRatio = 0;

  const setKnobVisual = (ratio) => {
    const r = Math.max(0, Math.min(1, ratio));
    knobHeadEl.style.transform = `translateY(${Math.round(r * 22)}px)`;
    powerFillEl.style.height = `${Math.round(r * 100)}%`;
    physics?.setPullPreview(r);
    if (r <= 0.04) powerTxtEl.textContent = '輕點隨機';
    else if (r < 0.34) powerTxtEl.textContent = '力道：弱';
    else if (r < 0.80) powerTxtEl.textContent = '力道：中';
    else powerTxtEl.textContent = '過衝！';
  };

  plungerEl.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    audio.unlock();
    pulling = true;
    pullPointerId = e.pointerId;
    pullStartY = e.clientY;
    pullRatio = 0;
    plungerEl.classList.add('pulling');
    try { plungerEl.setPointerCapture(e.pointerId); } catch {}
  });

  plungerEl.addEventListener('pointermove', (e) => {
    if (!pulling || e.pointerId !== pullPointerId) return;
    const dy = Math.max(0, e.clientY - pullStartY);
    pullRatio = Math.max(0, Math.min(1, dy / 62));
    setKnobVisual(pullRatio);
    const now = performance.now();
    if (pullRatio > 0.12 && now - lastStretchBeep > 110) {
      lastStretchBeep = now;
      audio.plungerStretch(pullRatio);
    }
  });

  const endPull = (e) => {
    if (!pulling || (pullPointerId !== null && e.pointerId !== pullPointerId)) return;
    pulling = false;
    pullPointerId = null;
    plungerEl.classList.remove('pulling');
    const launchPower = pullRatio < 0.08 ? (0.44 + Math.random() * 0.44) : Math.max(0.10, pullRatio);
    setKnobVisual(0);
    fireBall(launchPower);
  };

  plungerEl.addEventListener('pointerup', endPull);
  plungerEl.addEventListener('pointercancel', () => {
    if (!pulling) return;
    pulling = false;
    pullPointerId = null;
    plungerEl.classList.remove('pulling');
    setKnobVisual(0);
  });

  container.querySelector('#pbm-hist-btn')?.addEventListener('click', () => {
    audio.btn();
    openGameHistoryModal(document.querySelector('#app-shell') || container, { gameId: 'pinball_mary' });
  });
  // ---------- 操作按鈕事件 ----------
  buyBtn.addEventListener('click', () => {
    const cost = 200 * state.betMult;
    if (!wallet.debit(cost)) {
      audio.lose();
      showToast(`籌碼不足！需要 ${fmt(cost)} 籌碼`, 'error');
      return;
    }
    state.balls += 20;
    pbmSession.spent += cost;
    pbmSession.ballsBought += 20;
    audio.chip();
    setStatus('🪙 已兌換 +20 彈珠！');
    showToast(`已花費 ${fmt(cost)} 籌碼兌換 20 顆彈珠！`, 'gold');
    updateUI();
  });

  betBtn.addEventListener('click', () => {
    const cur = BET_MULTS.indexOf(state.betMult);
    state.betMult = BET_MULTS[(cur + 1) % BET_MULTS.length];
    audio.btn();
    showToast(`已切換為 ×${state.betMult} 倍率（獎金、補球與門檻同步調整）`, 'info');
    updateUI();
  });

  centerBtn.addEventListener('click', () => {
    if (spinning || state.maryQueue > 0) {
      audio.btn();
      flushAllMarySpins();
      return;
    }
    if (state.score <= 0) {
      audio.btn();
      showToast('目前尚無累積得分可結算，快射球賺分吧！', 'info');
      return;
    }
    const amt = state.score;
    wallet.credit(amt);
    pbmSession.returned += amt;
    flushPinballSession('EXIT 退幣');
    state.score = 0;
    state.multLevel = 0;
    state.autoMeter = 0;
    audio.cashRegister();
    fx.coinBurst(22);
    setStatus(`💰 EXIT 退幣 +${fmt(amt)} 籌碼！`);
    showToast(`💰 已將 ${fmt(amt)} 得分結算匯入共用錢包！`, 'gold');
    updateUI();
  });

  function updateNudgeBtn() {
    const remain = Math.ceil((nudgeReadyAt - performance.now()) / 1000);
    if (remain > 0) {
      nudgeBtn.classList.add('disabled');
      nudgeTxtEl.textContent = `⏳ ${remain}s`;
      nudgeSubEl.textContent = '冷卻中';
      nudgeTickerId = timers.setTimeout(updateNudgeBtn, 250);
    } else {
      nudgeBtn.classList.remove('disabled');
      nudgeTxtEl.textContent = '📳 輕推';
      nudgeSubEl.textContent = '救球';
      nudgeTickerId = 0;
    }
  }

  nudgeBtn.addEventListener('click', () => {
    if (performance.now() < nudgeReadyAt) return;
    nudgeReadyAt = performance.now() + NUDGE_COOLDOWN_MS;
    physics?.nudge();
    setStatus('📳 輕推機台！鋼珠晃動！');
    if (nudgeTickerId) timers.clearTimeout(nudgeTickerId);
    updateNudgeBtn();
  });

  autoBtn.addEventListener('click', () => {
    autoShoot = !autoShoot;
    audio.btn();
    if (autoShoot) {
      autoNextAt = performance.now() + 80;
      setStatus('⚡ 自動連射已開啟！');
    } else {
      setStatus('已關閉自動連射');
    }
    updateUI();
  });

  const autoLoop = (ts) => {
    if (!alive) return;
    if (autoShoot && ts >= autoNextAt) {
      if (state.balls <= 0) {
        autoShoot = false;
        updateUI();
      } else if (physics.getActiveBallCount() < 5) {
        // 自動連射隨機涵蓋中力道到略強，維持真實散射感
        fireBall(0.42 + Math.random() * 0.48);
        autoNextAt = ts + 620;
      } else {
        autoNextAt = ts + 220;
      }
    }
    autoRafId = window.requestAnimationFrame(autoLoop);
  };
  autoRafId = window.requestAnimationFrame(autoLoop);

  const unsubImmersive = immersive.subscribe(() => {
    updateUI();
    physics?.resize(true);
  });

  // 初始化 UI；若舊存檔有待轉佇列則立即自動開始消化
  highlightRing(ringIndex, 'active');
  updateUI();
  if (state.maryQueue > 0) {
    timers.setTimeout(() => {
      if (alive && !spinning && state.maryQueue > 0) consumeNextMarySpin();
    }, 350);
  }

  cleanupFn = () => {
    alive = false;
    flushPinballSession('離開機台');
    spinning = false;
    timers.clearAll();
    if (autoRafId) window.cancelAnimationFrame(autoRafId);
    if (mascotRafId) window.cancelAnimationFrame(mascotRafId);
    unsubLcd();
    unsubImmersive();
    physics?.destroy();
    physics = null;
    cleanupFn = null;
  };
}

export function unmount() {
  if (cleanupFn) cleanupFn();
}
