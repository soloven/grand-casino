import { wallet } from '../core/wallet.js';
import { audio } from '../core/audio.js';
import { fx } from '../core/fx.js';
import { pachinkoFX } from '../core/pachinkoFX.js';
import { lcdStage } from '../core/lcdStage.js';
import { immersive } from '../core/immersive.js';
import { burstConfig } from '../core/burstConfig.js';
import { openBurstSettingsModal } from '../components/burstSettingsModal.js';
import { onlineService } from '../core/onlineService.js';
import { recordGameRound } from '../core/gameHistory.js';
import { openGameHistoryModal } from '../ui/historyModal.js';
import {
  monopolySync,
  TILES,
  DICE_FACES,
  BUILDING_TIERS,
  upgradeCost,
  countProps,
  calcPropertyAssets,
  stepsToDestination,
  pickNextDestination,
  calcDestinationReward
} from '../core/monopolySync.js';
import { fmt, createTimers, showToast } from '../core/ui.js';
import { CARDS, randomCardId } from './monopoly/data.js';
import { createCoinPusherEngine } from './coinPusher/engine.js';
import {
  showPalmBankModal,
  showJackpotWheelModal,
  showDoubleOrNothingModal
} from './coinPusher/modals.js';

const STORAGE_KEY = 'casino_coinpusher_state_v1';
const MINI_SYMS = ['🍒', '🥟', '🔔', '💎', '7️⃣', '🌈'];
const DROP_MULTS = [1, 5, 10, 30];
const MAX_CHECKER_STOCK = 8;

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { credit: 0, jackpotPool: 1500, orbCount: 0, viewMode: 'mono', showPip: true, dropMult: 1, autoTopUp: false };
    const p = JSON.parse(raw);
    return {
      credit: Number.isFinite(p.credit) ? Math.max(0, Math.floor(p.credit)) : 0,
      jackpotPool: Number.isFinite(p.jackpotPool) ? Math.max(1500, Math.floor(p.jackpotPool)) : 1500,
      orbCount: Number.isFinite(p.orbCount) ? Math.max(0, Math.min(10, Math.floor(p.orbCount))) : 0,
      viewMode: p.viewMode === 'wheel' ? 'wheel' : 'mono',
      showPip: p.showPip !== false,
      dropMult: DROP_MULTS.includes(p.dropMult) ? p.dropMult : 1,
      autoTopUp: Boolean(p.autoTopUp)
    };
  } catch {
    return { credit: 0, jackpotPool: 1500, orbCount: 0, viewMode: 'mono', showPip: true, dropMult: 1, autoTopUp: false };
  }
}

let state = loadState();
let tournamentCtx = null;
let savedSingleState = null;
let cpSession = { spent: 0, returned: 0, coinsDropped: 0, orbsDropped: 0 };

function flushPusherSession(reason = '離開機台') {
  if (cpSession.spent <= 0 && cpSession.returned <= 0 && cpSession.coinsDropped <= 0) return;
  recordGameRound({
    gameId: 'coin_pusher',
    mode: tournamentCtx ? '錦標賽' : '單人',
    bet: cpSession.spent,
    payout: cpSession.returned,
    net: cpSession.returned - cpSession.spent,
    resultBadge: `場次結算・${reason}`,
    detailText: `投幣 ${fmt(cpSession.coinsDropped)} 枚｜彩球/大獎 ${cpSession.orbsDropped} 次｜累計投入 $${fmt(cpSession.spent)}・收回 $${fmt(cpSession.returned)}`,
    isWin: cpSession.returned > cpSession.spent
  });
  cpSession = { spent: 0, returned: 0, coinsDropped: 0, orbsDropped: 0 };
}
let timers = null;
let engine = null;
let lcdCtrl = null;
let autoFire = false;
let holdFire = false;
let fireRafId = 0;
let lastFireTs = 0;
let modalBusy = false;
let miniSpinning = false;
let checkerStock = 0;
let lastStockBeep = 0;
let bucketCooldownUntil = 0;
let rootEl = null;
let unsubMono = null;
let unsubImmersive = null;

// UI 浮動層狀態
let settingsOpen = false;
let exchangeOpen = false;
let helpOpen = false;
let trackDrawerOpen = false;
let autoDrawerTimer = 0;
let pipCelebrateTimer = 0;
let activeWfAudio = null;

// 大富翁非阻塞事件佇列狀態
let moveQueue = [];
let moveActive = false;
let diceRolling = false;
let displayDice = 1;
let floatPrompt = null;
let floatTimerId = 0;

function persist() {
  if (tournamentCtx) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 忽略儲存錯誤
  }
}

export function mount(container, opts = {}) {
  tournamentCtx = opts?.tournament || null;
  if (tournamentCtx) {
    savedSingleState = JSON.parse(JSON.stringify(state));
    state = { ...state, credit: 9999, viewMode: 'wheel', autoTopUp: false };
  }
  timers = createTimers();
  autoFire = false;
  holdFire = false;
  modalBusy = false;
  miniSpinning = false;
  checkerStock = 0;
  bucketCooldownUntil = 0;
  settingsOpen = false;
  exchangeOpen = false;
  helpOpen = false;
  trackDrawerOpen = false;
  moveQueue = [];
  moveActive = false;
  diceRolling = false;
  floatPrompt = null;

  monopolySync.reload();
  const initMs = monopolySync.getState();
  displayDice = initMs.lastDice || 1;

  container.innerHTML = `
    <div class="cp-root" id="cp-root">
      <!-- 第 1 條：極簡單行狀態膠囊列 (<= 36px) -->
      <header class="cp-hud-bar" aria-label="推幣機狀態列">
        <div class="cp-hud-left">
          <span class="cp-hud-jp">🏆 JP <b id="cp-jp-val">${fmt(state.jackpotPool)}</b></span>
          <span class="cp-hud-sep">｜</span>
          <span class="cp-hud-credit">🪙 持幣 <b id="cp-credit-val">${fmt(state.credit)}</b></span>
        </div>
        <div class="cp-hud-right">
          <div role="button" tabindex="0" class="cp-pill-trigger" id="cp-hist-btn" aria-label="遊玩紀錄">📜 紀錄</div>
          <div role="button" tabindex="0" class="cp-pill-trigger" id="cp-mode-toggle" aria-label="切換大富翁與傳統轉盤模式">${state.viewMode === 'mono' ? '🚂 大富翁' : '🎡 轉盤'}</div>
          <div role="button" tabindex="0" class="cp-icon-trigger" id="cp-settings-btn" aria-label="開啟推幣機設定">⚙️</div>
          <div role="button" tabindex="0" class="cp-pill-trigger cp-fs-trigger ${immersive.isActive() ? 'active' : ''}" id="cp-fs-toggle" aria-label="切換沉浸全螢幕">${immersive.isActive() ? '✕ 退出' : '⛶ 全螢幕'}</div>
        </div>
      </header>

      <!-- 第 2 條：極簡單行進度條 (<= 32px) -->
      <div class="cp-sub-bar" id="cp-sub-bar">
        <div class="cp-sub-mono" id="cp-sub-mono">
          <span class="cp-sub-text" id="cp-sub-mono-text">🚂 載入中…</span>
          <div role="button" tabindex="0" class="cp-sub-expand" id="cp-track-toggle" aria-label="展開前方路線圖">▾</div>
        </div>
        <div class="cp-sub-wheel" id="cp-sub-wheel" style="display:none;">
          <span class="cp-orb-mini-label" id="cp-orb-text">🔮 ${state.orbCount}/10</span>
          <div class="cp-orb-bar"><div class="cp-orb-fill" id="cp-orb-fill" style="width:${state.orbCount * 10}%"></div></div>
          <div class="cp-minislot" id="cp-minislot" aria-label="過關閘門迷你老虎機">
            <span class="cp-ms-cell" id="cp-ms-0">🥟</span>
            <span class="cp-ms-cell" id="cp-ms-1">7️⃣</span>
            <span class="cp-ms-cell" id="cp-ms-2">🥟</span>
          </div>
          <span class="cp-stock-badge" id="cp-stock-badge" style="display:none;">×0</span>
        </div>
      </div>

      <!-- 主視覺主角：2.5D 物理推幣機 Canvas（佔 45%~50% 可視高度） -->
      <div class="cp-board-stage">
      <div class="cp-board-wrap" id="cp-board-wrap">
        <canvas class="cp-board-canvas" id="cp-board-canvas"></canvas>

        <!-- 看板娘浮動小視窗 (PIP) -->
        <div class="cp-pip-lcd" id="cp-pip-lcd">
          <div class="cp-poverty-badge" id="cp-poverty-badge" style="display:none;">👻 窮神</div>
        </div>

        <!-- 右上角說明圖示 -->
        <div role="button" tabindex="0" class="cp-help-badge" id="cp-help-btn" aria-label="遊戲玩法說明">❓</div>

        <!-- 初次進入 3 秒淡出提示 -->
        <div class="cp-intro-tip" id="cp-intro-tip">👆 滑動盤面瞄準 · 推落彩球觸發大獎！</div>

        <!-- 可展開 7 格鐵道覆蓋抽屜（不擠壓版面） -->
        <div class="cp-track-drawer" id="cp-track-drawer" style="display:none;">
          <div class="cp-td-head">
            <span id="cp-td-title">🚂 桃鐵路線總覽</span>
            <div class="cp-td-right">
              <div class="cp-mono-dice" id="cp-mono-dice">${DICE_FACES[displayDice] || '🎲'}</div>
              <div role="button" tabindex="0" class="cp-td-close" id="cp-td-close" aria-label="收合路線圖">▴</div>
            </div>
          </div>
          <div class="cp-track-row" id="cp-track-row"></div>
        </div>

        <!-- 非阻塞購地/升級浮動條 -->
        <div class="cp-float-prompt" id="cp-float-prompt" style="display:none;"></div>

        <!-- 瀑布加速浮層 -->
        <div class="cp-wf-bar" id="cp-wf-bar">
          <span id="cp-wf-text">💰 瀑布狂噴中！</span>
          <button type="button" class="cp-wf-ff-btn" id="cp-wf-ff-btn">⚡ 加速派彩</button>
        </div>

        <!-- ⚙️ 設定浮動選單 -->
        <div class="cp-popover cp-settings-popover" id="cp-settings-popover" style="display:none;">
          <div class="cp-pop-head">
            <span>⚙️ 機台設定</span>
            <div role="button" tabindex="0" class="cp-td-close" id="cp-settings-close" aria-label="關閉設定">✕</div>
          </div>
          <button type="button" class="cp-pop-item" id="cp-opt-autobuy">
            <span>⚡ 自動買地 / 升級</span>
            <b class="cp-pop-state" id="cp-state-autobuy">關</b>
          </button>
          <button type="button" class="cp-pop-item" id="cp-opt-stash">
            <span>📥 暫存骰子球 (<span id="cp-opt-tickets">0</span>)</span>
            <b class="cp-pop-state" id="cp-state-stash">關</b>
          </button>
          <button type="button" class="cp-pop-item" id="cp-opt-pip">
            <span>💃 看板娘小視窗</span>
            <b class="cp-pop-state" id="cp-state-pip">開</b>
          </button>
          <button type="button" class="cp-pop-item" id="cp-opt-autotopup">
            <span>💳 不足自動補幣</span>
            <b class="cp-pop-state" id="cp-state-autotopup">關</b>
          </button>
          <button type="button" class="cp-pop-item" id="cp-opt-burst">
            <span>🔥 全館爆率／倍率設定</span>
            <b class="cp-pop-state on">調參</b>
          </button>
        </div>

        <!-- ❓ 玩法說明浮動卡 -->
        <div class="cp-popover cp-help-popover" id="cp-help-popover" style="display:none;">
          <div class="cp-pop-head">
            <span>❓ 推幣機玩法說明</span>
            <div role="button" tabindex="0" class="cp-td-close" id="cp-help-close" aria-label="關閉說明">✕</div>
          </div>
          <div class="cp-help-list">
            <div>👆 <b>滑動盤面 / 左右鈕</b>：瞄準頂部出幣滑槽</div>
            <div>🪣 <b>×1 / ×5 / ×10 / ×30</b>：切換單發、扇撒、橫牆與倒整桶</div>
            <div>🎲 <b>藍白骰子球</b>：推落前進大富翁 1 顆骰</div>
            <div>🚄 <b>黃金特急球</b>：推落狂奔 2～3 顆骰子</div>
            <div>✨ <b>財神大球</b>：資產結算 ×2～3 ＋ 轟飛窮神</div>
            <div>🔮 <b>任務球 / 🌈 巨球</b>：觸發 JP 大轉盤與翻倍豪賭</div>
          </div>
        </div>
      </div>
      </div>

      <!-- 底部精簡大拇指操作區 -->
      <section class="cp-console" id="cp-console">
        <!-- 💴 換幣快捷浮層（錨定於操作台上方） -->
        <div class="cp-popover cp-exchange-popover" id="cp-exchange-popover" style="display:none;">
          <div class="cp-pop-head">
            <span>💴 從共用錢包兌換代幣</span>
            <div role="button" tabindex="0" class="cp-td-close" id="cp-ex-close" aria-label="關閉換幣">✕</div>
          </div>
          <div class="cp-ex-grid">
            <button type="button" class="cp-ex-btn" id="cp-buy-100">+100</button>
            <button type="button" class="cp-ex-btn" id="cp-buy-500">+500</button>
            <button type="button" class="cp-ex-btn cp-ex-gold" id="cp-buy-1000">+1,000</button>
          </div>
        </div>

        <!-- 投幣倍率切換列 (26~30px 極簡膠囊條) -->
        <div class="cp-mult-bar" id="cp-mult-bar" aria-label="投幣倍率模式">
          <div role="button" tabindex="0" class="cp-mult-pill" data-mult="1">×1</div>
          <div role="button" tabindex="0" class="cp-mult-pill" data-mult="5">×5</div>
          <div role="button" tabindex="0" class="cp-mult-pill" data-mult="10">×10</div>
          <div role="button" tabindex="0" class="cp-mult-pill" data-mult="30">🪣 ×30</div>
        </div>

        <div class="cp-row-fire">
          <button type="button" class="cp-nudge-btn" id="cp-aim-left" aria-label="射角左移">👈</button>
          <button type="button" class="cp-fire-btn" id="cp-fire-btn">🪙 按住連發投幣</button>
          <button type="button" class="cp-nudge-btn" id="cp-aim-right" aria-label="射角右移">👉</button>
        </div>
        <div class="cp-row-utils">
          <button type="button" class="cp-util-btn cp-auto-btn" id="cp-auto-btn">⚡ 自動連發</button>
          <button type="button" class="cp-util-btn cp-buy-btn" id="cp-exchange-btn">💴 換幣</button>
          <button type="button" class="cp-util-btn cp-bank-btn" id="cp-bank-btn">🏦 掌紋存幣</button>
        </div>
      </section>
    </div>
  `;

  rootEl = container.querySelector('#cp-root');
  const jpEl = container.querySelector('#cp-jp-val');
  const creditEl = container.querySelector('#cp-credit-val');
  const modeToggleEl = container.querySelector('#cp-mode-toggle');
  const fsToggleEl = container.querySelector('#cp-fs-toggle');
  const settingsBtn = container.querySelector('#cp-settings-btn');
  const settingsPopover = container.querySelector('#cp-settings-popover');
  const optAutoBuyBtn = container.querySelector('#cp-opt-autobuy');
  const optStashBtn = container.querySelector('#cp-opt-stash');
  const optPipBtn = container.querySelector('#cp-opt-pip');
  const optAutoTopUpBtn = container.querySelector('#cp-opt-autotopup');
  const stateAutoBuyEl = container.querySelector('#cp-state-autobuy');
  const stateStashEl = container.querySelector('#cp-state-stash');
  const statePipEl = container.querySelector('#cp-state-pip');
  const stateAutoTopUpEl = container.querySelector('#cp-state-autotopup');
  const optTicketsEl = container.querySelector('#cp-opt-tickets');
  const stockBadgeEl = container.querySelector('#cp-stock-badge');
  const multPills = [...container.querySelectorAll('.cp-mult-pill')];

  const subMonoEl = container.querySelector('#cp-sub-mono');
  const subMonoTextEl = container.querySelector('#cp-sub-mono-text');
  const subWheelEl = container.querySelector('#cp-sub-wheel');
  const orbTextEl = container.querySelector('#cp-orb-text');
  const orbFillEl = container.querySelector('#cp-orb-fill');
  const miniSlotEl = container.querySelector('#cp-minislot');
  const msCells = [
    container.querySelector('#cp-ms-0'),
    container.querySelector('#cp-ms-1'),
    container.querySelector('#cp-ms-2')
  ];

  const trackToggleEl = container.querySelector('#cp-track-toggle');
  const trackDrawerEl = container.querySelector('#cp-track-drawer');
  const trackRowEl = container.querySelector('#cp-track-row');
  const tdTitleEl = container.querySelector('#cp-td-title');
  const diceEl = container.querySelector('#cp-mono-dice');

  const pipEl = container.querySelector('#cp-pip-lcd');
  const povertyBadgeEl = container.querySelector('#cp-poverty-badge');
  const helpBtn = container.querySelector('#cp-help-btn');
  const helpPopover = container.querySelector('#cp-help-popover');
  const introTipEl = container.querySelector('#cp-intro-tip');
  const floatPromptEl = container.querySelector('#cp-float-prompt');
  const wfBarEl = container.querySelector('#cp-wf-bar');
  const wfTextEl = container.querySelector('#cp-wf-text');
  const wfFfBtn = container.querySelector('#cp-wf-ff-btn');

  const exchangeBtn = container.querySelector('#cp-exchange-btn');
  const exchangePopover = container.querySelector('#cp-exchange-popover');
  const fireBtn = container.querySelector('#cp-fire-btn');
  const autoBtn = container.querySelector('#cp-auto-btn');
  const boardCanvas = container.querySelector('#cp-board-canvas');

  // 掛載看板娘 PIP 小視窗
  lcdCtrl = lcdStage.mountDocked(pipEl, {
    initialState: 'idle',
    title: '',
    subtitle: ''
  });

  // 3 秒後優雅淡出初次教學字
  timers.setTimeout(() => {
    if (!introTipEl) return;
    introTipEl.classList.add('fade-out');
    timers.setTimeout(() => introTipEl.remove(), 350);
  }, 3000);

  const setLcd = (s, subtitle = '') => {
    lcdCtrl?.setState(s, { title: '', subtitle });
    if (s === 'win' || s === 'fever' || s === 'reach') {
      pipEl.classList.add('celebrate');
      if (pipCelebrateTimer) timers.clearTimeout(pipCelebrateTimer);
      pipCelebrateTimer = timers.setTimeout(() => {
        pipEl.classList.remove('celebrate');
      }, 2200);
    }
  };

  const closeAllPopovers = () => {
    settingsOpen = false;
    exchangeOpen = false;
    helpOpen = false;
    settingsPopover.style.display = 'none';
    exchangePopover.style.display = 'none';
    helpPopover.style.display = 'none';
  };

  const renderTrack = (ms) => {
    const len = TILES.length;
    const html = [];
    for (let offset = -1; offset <= 5; offset += 1) {
      const idx = (ms.playerPos + offset + len) % len;
      const t = TILES[idx];
      const prop = ms.properties[t.id];
      const isHere = offset === 0;
      const isDest = idx === ms.destinationId;
      const ownerCls = prop ? (prop.owner === 'player' ? 'own-p' : 'own-a') : '';
      html.push(`
        <div class="cp-track-node ${isHere ? 'here' : ''} ${isDest ? 'dest' : ''} ${ownerCls}">
          <div class="cp-tn-top">${isHere ? '🧑' : isDest ? '🎯' : t.icon}</div>
          <div class="cp-tn-name">${t.name.slice(0, 3)}</div>
          ${prop ? `<div class="cp-tn-lvl">${'★'.repeat(prop.level)}</div>` : ''}
        </div>
      `);
    }
    trackRowEl.innerHTML = html.join('');
    const dist = stepsToDestination(ms.playerPos, ms.destinationId);
    const destTile = TILES[ms.destinationId];
    tdTitleEl.textContent = `🚂 距【${destTile.name}】剩 ${dist} 步${ms.povertyGod ? ' · 👻窮神' : ''}`;
  };

  const syncUI = () => {
    const ms = monopolySync.getState();
    const isMono = state.viewMode === 'mono';

    jpEl.textContent = fmt(state.jackpotPool);
    creditEl.textContent = fmt(state.credit);
    modeToggleEl.textContent = isMono ? '🚂 大富翁' : '🎡 轉盤';

    stateAutoBuyEl.textContent = ms.autoBuy ? '開' : '關';
    stateAutoBuyEl.classList.toggle('on', ms.autoBuy);
    stateStashEl.textContent = ms.stashDice ? '開' : '關';
    stateStashEl.classList.toggle('on', ms.stashDice);
    statePipEl.textContent = state.showPip ? '開' : '關';
    statePipEl.classList.toggle('on', state.showPip);
    stateAutoTopUpEl.textContent = state.autoTopUp ? '開' : '關';
    stateAutoTopUpEl.classList.toggle('on', state.autoTopUp);
    optTicketsEl.textContent = fmt(ms.freeDiceTickets);

    if (stockBadgeEl) {
      stockBadgeEl.style.display = checkerStock > 0 ? 'inline-flex' : 'none';
      stockBadgeEl.textContent = `×${checkerStock}`;
    }

    multPills.forEach((el) => {
      const m = Number(el.dataset.mult);
      el.classList.toggle('active', m === state.dropMult);
      el.classList.toggle('bucket', m === 30);
    });

    const isCooling = state.dropMult === 30 && performance.now() < bucketCooldownUntil;
    fireBtn.classList.toggle('mode-5', state.dropMult === 5);
    fireBtn.classList.toggle('mode-10', state.dropMult === 10);
    fireBtn.classList.toggle('mode-30', state.dropMult === 30);
    fireBtn.classList.toggle('cooling', isCooling);
    if (state.dropMult === 30) {
      fireBtn.textContent = isCooling ? '🪣 倒桶冷卻中…' : '🪣 倒整桶 (30 枚)';
    } else if (state.dropMult === 10) {
      fireBtn.textContent = '🪙 狂撒 10 枚';
    } else if (state.dropMult === 5) {
      fireBtn.textContent = '🪙 五連扇撒 (×5)';
    } else {
      fireBtn.textContent = '🪙 按住連發投幣';
    }

    pipEl.style.display = state.showPip ? 'block' : 'none';
    povertyBadgeEl.style.display = ms.povertyGod ? 'block' : 'none';

    subMonoEl.style.display = isMono ? 'flex' : 'none';
    subWheelEl.style.display = isMono ? 'none' : 'flex';

    const dist = stepsToDestination(ms.playerPos, ms.destinationId);
    const destTile = TILES[ms.destinationId];
    const ownedCount = countProps(ms, 'player');
    const assets = calcPropertyAssets(ms, 'player');
    subMonoTextEl.textContent = `🚂 距【${destTile.name}】剩 ${dist} 步 ｜ 🏠 ${ownedCount}($${fmt(assets)}) ｜ 🎲 暫存 ${ms.freeDiceTickets}${ms.povertyGod ? ' 👻' : ''}`;

    diceEl.textContent = DICE_FACES[displayDice] || '🎲';
    diceEl.classList.toggle('rolling', diceRolling);
    trackDrawerEl.style.display = trackDrawerOpen && isMono ? 'flex' : 'none';
    if (trackDrawerOpen && isMono) renderTrack(ms);

    orbTextEl.textContent = `🔮 ${state.orbCount}/10`;
    orbFillEl.style.width = `${Math.min(100, state.orbCount * 10)}%`;

    const wfOn = engine?.isWaterfallActive() ?? false;
    wfBarEl.classList.toggle('active', wfOn);
    if (wfOn) {
      wfTextEl.textContent = `💰 瀑布：剩 ${fmt(engine.getWaterfallRemaining())} 枚`;
    }
    autoBtn.classList.toggle('active', autoFire);
  };

  const peekTrackDrawer = (durationMs = 2400) => {
    if (state.viewMode !== 'mono') return;
    trackDrawerOpen = true;
    syncUI();
    if (autoDrawerTimer) timers.clearTimeout(autoDrawerTimer);
    autoDrawerTimer = timers.setTimeout(() => {
      autoDrawerTimer = 0;
      trackDrawerOpen = false;
      if (rootEl) syncUI();
    }, durationMs);
  };

  const addCredit = (amount) => {
    const amt = Math.floor(Number(amount) || 0);
    if (amt <= 0) return;
    state.credit += amt;
    persist();
    syncUI();
  };

  const hideFloatPrompt = () => {
    if (floatTimerId) {
      timers.clearTimeout(floatTimerId);
      floatTimerId = 0;
    }
    floatPrompt = null;
    if (floatPromptEl) {
      floatPromptEl.style.display = 'none';
      floatPromptEl.innerHTML = '';
    }
  };

  const showFloatPrompt = (info) => {
    hideFloatPrompt();
    floatPrompt = info;
    const t = TILES[info.tileId];
    const canPay = wallet.canAfford(info.cost);
    const actionLabel = info.kind === 'buy' ? `買下 ${fmt(info.cost)}` : `升級 ${fmt(info.cost)}`;
    floatPromptEl.innerHTML = `
      <div class="cp-fp-text">
        <span>${t.icon} <b>${t.name}</b></span>
        <small>${info.kind === 'buy' ? '建「夜市攤」' : `升至「${BUILDING_TIERS[info.nextLevel]}」`}</small>
      </div>
      <div class="cp-fp-btns">
        <button type="button" class="cp-fp-ok" id="cp-fp-ok" ${canPay ? '' : 'disabled'}>${actionLabel}</button>
        <button type="button" class="cp-fp-no" id="cp-fp-no">略過</button>
      </div>
    `;
    floatPromptEl.style.display = 'flex';

    floatPromptEl.querySelector('#cp-fp-no')?.addEventListener('click', () => {
      audio.btn();
      hideFloatPrompt();
    });
    floatPromptEl.querySelector('#cp-fp-ok')?.addEventListener('click', () => {
      if (!floatPrompt) return;
      const cur = floatPrompt;
      if (!wallet.debit(cur.cost, false)) {
        showToast('共用錢包籌碼不足！', 'error');
        return;
      }
      monopolySync.update((draft) => {
        if (cur.kind === 'buy') {
          draft.properties[cur.tileId] = { owner: 'player', level: 1 };
          draft.log = `🏠 於推幣機買下【${TILES[cur.tileId].name}】！`;
        } else if (draft.properties[cur.tileId]) {
          draft.properties[cur.tileId].level = Math.min(3, draft.properties[cur.tileId].level + 1);
          draft.log = `⬆️ 於推幣機升級【${TILES[cur.tileId].name}】至 Lv.${draft.properties[cur.tileId].level}！`;
        }
      });
      audio.win();
      fx.coinBurst(12);
      showToast(cur.kind === 'buy' ? `🏠 買下【${t.name}】！` : `⬆️ 【${t.name}】升級「${BUILDING_TIERS[cur.nextLevel]}」！`, 'gold');
      hideFloatPrompt();
      syncUI();
    });

    floatTimerId = timers.setTimeout(() => hideFloatPrompt(), 6500);
  };

  const handleDestinationArrival = () => {
    const ms = monopolySync.getState();
    const destTile = TILES[ms.destinationId];
    const baseReward = calcDestinationReward(ms);
    const hadPoverty = ms.povertyGod;
    const banishBonus = hadPoverty ? Math.max(100, ms.povertyStealTotal * 2) : 0;
    const total = baseReward + banishBonus;

    monopolySync.update((draft) => {
      draft.destinationStreak += 1;
      draft.povertyGod = false;
      draft.povertyStealTotal = 0;
      draft.destinationId = pickNextDestination(draft.playerPos);
      draft.log = `🎯 抵達目的地【${destTile.name}】！狂噴 ${fmt(total)} 枚代幣！`;
    });

    audio.destinationFanfare();
    if (hadPoverty) audio.godBanish();
    pachinkoFX.playCutin({
      text: '🎯 抵達目的地!!',
      sub: hadPoverty ? `${destTile.name} · 轟飛窮神 +${fmt(total)}` : `${destTile.name} · 瀑布 +${fmt(total)}`,
      tier: 'rainbow'
    });
    fx.goldenRain(32);
    setLcd('fever', `目的地 +${fmt(total)}!`);
    showToast(`🎯 抵達【${destTile.name}】！超級瀑布狂噴 ${fmt(total)} 枚！`, 'gold');
    engine?.startWaterfall(total);
    engine?.spawnMonopolyBall(Math.random() < 0.45 ? 'express' : 'dice');
    syncUI();
  };

  const resolveTileEffect = (tileId) => {
    const ms = monopolySync.getState();
    const tile = TILES[tileId];
    const applyPovertySteal = () => {
      const curMs = monopolySync.getState();
      if (!curMs.povertyGod) return;
      const steal = Math.min(state.credit, 15 + Math.floor(Math.random() * 16));
      if (steal > 0) {
        state.credit -= steal;
        persist();
      }
      monopolySync.update((d) => {
        d.povertyStealTotal += Math.max(15, steal);
      });
      audio.povertyHaunt();
      showToast(steal > 0 ? `👻 淘氣窮神偷走了 ${steal} 枚代幣…` : '👻 淘氣窮神在角落搗蛋！快推財神大球！', 'error');
    };

    if (tile.type === 'prop') {
      const prop = ms.properties[tile.id];
      if (!prop) {
        if (ms.autoBuy && wallet.canAfford(tile.price)) {
          wallet.debit(tile.price, false);
          monopolySync.update((d) => {
            d.properties[tile.id] = { owner: 'player', level: 1 };
            d.log = `⚡ 自動買下【${tile.name}】！`;
          });
          audio.win();
          showToast(`⚡ 自動買下【${tile.name}】（-$${fmt(tile.price)}）`, 'gold');
        } else {
          showFloatPrompt({ kind: 'buy', tileId: tile.id, cost: tile.price, nextLevel: 1 });
        }
      } else if (prop.owner === 'player') {
        const rentCoins = 30 + prop.level * 15;
        engine?.spawnBonusBurst(Math.min(10, Math.ceil(rentCoins / 5)));
        addCredit(rentCoins);
        if (prop.level < 3) {
          const cost = upgradeCost(tile);
          const nextLevel = prop.level + 1;
          if (ms.autoBuy && wallet.canAfford(cost)) {
            wallet.debit(cost, false);
            monopolySync.update((d) => {
              d.properties[tile.id].level = nextLevel;
              d.log = `⚡ 自動升級【${tile.name}】為${BUILDING_TIERS[nextLevel]}！`;
            });
            audio.win();
            showToast(`⚡ 自動升級【${tile.name}】→ ${BUILDING_TIERS[nextLevel]}！`, 'gold');
          } else {
            showFloatPrompt({ kind: 'upgrade', tileId: tile.id, cost, nextLevel });
          }
        } else {
          showToast(`👑 巡視黃金地標【${tile.name}】！噴出 +${rentCoins} 枚！`, 'gold');
        }
      } else {
        if (Math.random() < 0.5) {
          const gain = 40 + Math.floor(Math.random() * 45);
          engine?.spawnBonusBurst(8);
          addCredit(gain);
          showToast(`💰 幸運撿漏！噴出 +${gain} 枚代幣！`, 'gold');
        } else if (!ms.povertyGod) {
          monopolySync.update((d) => {
            d.povertyGod = true;
            d.log = '👻 淘氣窮神附身！推落財神大球或抵達目的地轟飛牠！';
          });
          audio.povertyHaunt();
          setLcd('reach', '窮神!');
          showToast('👻 踩到對手地產！淘氣窮神附身啦！', 'error');
        }
      }
      applyPovertySteal();
      syncUI();
      return;
    }

    if (tile.type === 'casino') {
      if (Math.random() < 0.62) {
        engine?.spawnBonusBurst(9);
        addCredit(40);
        engine?.spawnMonopolyBall('dice');
        audio.win();
        showToast('🎰 賭場格勝出！+40 枚並掉落 🎲 骰子球！', 'gold');
      } else {
        addCredit(15);
        showToast('🎰 賭場格安慰獎 +15 枚代幣', 'info');
      }
      applyPovertySteal();
      syncUI();
      return;
    }

    if (tile.type === 'card' || tile.type === 'cardshop') {
      const cid = randomCardId();
      const card = CARDS[cid];
      let gotCard = false;
      monopolySync.update((d) => {
        if (d.playerCards.length < 5) {
          d.playerCards.push(cid);
          gotCard = true;
        }
      });
      if (gotCard) {
        audio.chip();
        engine?.spawnBonusBurst(6);
        addCredit(25);
        showToast(`🃏 獲得道具卡【${card.icon} ${card.name}】＋25 枚！`, 'gold');
      } else {
        engine?.spawnBonusBurst(9);
        addCredit(45);
        showToast('🃏 手牌已滿，改噴 +45 枚代幣獎勵！', 'gold');
      }
      applyPovertySteal();
      syncUI();
      return;
    }

    if (tile.type === 'chance') {
      if (Math.random() < 0.52) {
        const gain = 45 + Math.floor(Math.random() * 55);
        engine?.spawnBonusBurst(10);
        addCredit(gain);
        audio.coinSpill();
        showToast(`💰 藍格紅利！噴出 +${gain} 枚獎勵代幣！`, 'gold');
      } else if (!ms.povertyGod) {
        monopolySync.update((d) => {
          d.povertyGod = true;
          d.log = '👻 淘氣窮神來搗蛋！快推落財神大球！';
        });
        audio.povertyHaunt();
        setLcd('reach', '窮神!');
        showToast('👻 壞運格！淘氣窮神偷偷跟上來了！', 'error');
      } else {
        addCredit(30);
        showToast('❓ 路邊拾獲 +30 枚代幣', 'info');
      }
      applyPovertySteal();
      syncUI();
      return;
    }

    const bonus = tile.type === 'bonus' ? 60 + Math.floor(Math.random() * 40) : 35 + Math.floor(Math.random() * 35);
    engine?.spawnBonusBurst(tile.type === 'bonus' ? 12 : 8);
    addCredit(bonus);
    audio.coinSpill();
    showToast(`${tile.icon} ${tile.name}補給！噴出 +${bonus} 枚代幣！`, 'gold');
    applyPovertySteal();
    syncUI();
  };

  const processMoveQueue = () => {
    if (moveActive || !rootEl) return;
    const job = moveQueue.shift();
    if (!job) return;
    moveActive = true;
    diceRolling = true;
    peekTrackDrawer(2600);
    audio.diceRoll();
    syncUI();

    let ticks = 0;
    const rollStep = () => {
      if (!rootEl) { moveActive = false; return; }
      ticks += 1;
      displayDice = 1 + Math.floor(Math.random() * 6);
      syncUI();
      if (ticks < 6) {
        timers.setTimeout(rollStep, 65);
        return;
      }
      diceRolling = false;
      let totalSteps = 0;
      for (let i = 0; i < job.count; i += 1) {
        totalSteps += 1 + Math.floor(Math.random() * 6);
      }
      displayDice = Math.min(6, Math.max(1, Math.ceil(totalSteps / job.count)));
      monopolySync.update((d) => { d.lastDice = displayDice; });
      if (job.kind === 'express') {
        showToast(`🚄 黃金特急擲出 ${job.count} 顆骰，狂奔 ${totalSteps} 步！`, 'gold');
        setLcd('spin', `特急${totalSteps}步`);
      } else {
        showToast(`🎲 擲出 ${totalSteps} 點！前進 ${totalSteps} 步`, 'info');
      }
      syncUI();

      let rem = totalSteps;
      let stepIdx = 0;
      const hop = () => {
        if (!rootEl) { moveActive = false; return; }
        if (rem <= 0) {
          resolveTileEffect(monopolySync.getState().playerPos);
          moveActive = false;
          timers.setTimeout(processMoveQueue, 260);
          return;
        }
        let hitDest = false;
        let passedStart = false;
        monopolySync.update((d) => {
          const next = (d.playerPos + 1) % TILES.length;
          d.playerPos = next;
          if (next === 0) passedStart = true;
          if (next === d.destinationId) hitDest = true;
        });
        audio.trainStep(stepIdx++);
        if (passedStart) {
          engine?.spawnBonusBurst(10);
          addCredit(50);
          showToast('🏁 經過起點！額外噴出 +50 枚代幣！', 'gold');
        }
        syncUI();

        if (hitDest) {
          handleDestinationArrival();
          moveActive = false;
          timers.setTimeout(processMoveQueue, 350);
          return;
        }

        rem -= 1;
        timers.setTimeout(hop, 190);
      };
      hop();
    };
    rollStep();
  };

  const triggerFeverWaterfall = (baseAmount, reasonLabel = 'FEVER 爆發') => {
    const cfg = burstConfig.getState();
    const rolled = burstConfig.rollBurstMultiplier(10);
    const mult = Math.min(10, Math.max(cfg.coinPusherBurstMultiplier, rolled));
    const tunedBase = Math.round(baseAmount * 0.85);
    const total = Math.max(90, Math.round(tunedBase * mult));
    const chipDiv = Math.round(total * 0.22);
    if (tournamentCtx) {
      tournamentCtx.addScore(total, `💥 ${onlineService.getState().profile.nickname} 引爆 ${reasonLabel} ×${mult} (+${fmt(total)})！`);
    } else {
      wallet.credit(chipDiv, false);
      cpSession.returned += chipDiv;
      cpSession.orbsDropped += 1;
      recordGameRound({
        gameId: 'coin_pusher',
        mode: '單人',
        bet: 0,
        payout: chipDiv,
        net: chipDiv,
        resultBadge: `🪙 ${reasonLabel} ×${mult}`,
        detailText: `瀑布狂噴 ${fmt(total)} 枚代幣｜紅利直匯 +$${fmt(chipDiv)}`,
        isWin: true,
        isBigWin: true
      });
      if (total >= 1000) {
        onlineService.publishAnnouncement({
          game: '推幣機',
          amount: total,
          text: `🎉 恭喜【${onlineService.getState().profile.nickname}】在【推幣機】引爆代幣瀑布 ×${mult}，獲得 +${fmt(total)} 籌碼！`
        });
      }
      onlineService.flushWalletSync();
    }
    audio.burstAlertSlam();
    activeWfAudio?.stop();
    activeWfAudio = audio.waterfallLoop(5800);
    pachinkoFX.playCutin({
      text: '🎉 FEVER 爆幣大爆發!!',
      sub: `${reasonLabel} · ×${mult} → +${fmt(total)} 枚`,
      tier: 'rainbow'
    });
    fx.goldenRain(42);
    setLcd('fever', `FEVER ×${mult}!`);
    showToast(`🎉 ${reasonLabel} ×${mult}！瀑布狂噴 ${fmt(total)} 枚（另紅利 +$${fmt(chipDiv)}）`, 'gold');
    engine?.startWaterfall(total, { fever: true, mult, durationSec: 5.8 });
    syncUI();
  };

  const handleGodBallDrop = () => {
    const ms = monopolySync.getState();
    let owned = 0;
    let totalLvl = 0;
    for (const p of Object.values(ms.properties)) {
      if (p && p.owner === 'player') {
        owned += 1;
        totalLvl += Math.max(1, Number(p.level) || 1);
      }
    }
    const mult = Math.random() < 0.45 ? 3 : 2;
    const base = Math.max(120, owned * 65 + totalLvl * 45);
    const banishBonus = ms.povertyGod ? Math.max(100, ms.povertyStealTotal * 2) : 0;
    const total = base * mult + banishBonus;

    monopolySync.update((d) => {
      if (d.povertyGod) {
        d.povertyGod = false;
        d.povertyStealTotal = 0;
      }
      d.log = `✨ 財神大球爆發！資產 ×${mult}${banishBonus ? ' ＋ 轟飛窮神' : ''}，狂噴 ${fmt(total)} 枚！`;
    });

    audio.godBanish();
    triggerFeverWaterfall(total, banishBonus ? '✨ 財神轟飛窮神' : '✨ 金元寶財神大球');
  };

  const triggerHomeRunBonus = () => {
    const roll = Math.random();
    if (roll < 0.25) {
      audio.homeRun();
      engine?.spawnBonusBurst(16);
      showToast('⚾ 全壘打！噴出 50 枚獎勵金幣！', 'gold');
      setLcd('win', '全壘打!');
      addCredit(50);
    } else if (roll < 0.62) {
      audio.win();
      engine?.spawnBonusBurst(10);
      showToast('⚾ 二壘安打！噴出 35 枚代幣！', 'gold');
      setLcd('reach', '長打+35');
      addCredit(35);
    } else {
      audio.coinSpill();
      engine?.spawnBonusBurst(6);
      showToast('⚾ 一壘安打！噴出 20 枚代幣！', 'info');
      addCredit(20);
    }
    timers.setTimeout(() => setLcd('idle', ''), 1400);
  };

  const triggerJackpotFlow = async (reasonLabel = '集滿 10 顆任務球！') => {
    if (modalBusy) return;
    modalBusy = true;
    const prevAuto = autoFire;
    autoFire = false;
    holdFire = false;
    closeAllPopovers();
    syncUI();

    setLcd('reach', 'JP 挑戰!');
    audio.pachinkoAlert();
    showToast(`🎡 ${reasonLabel} 啟動巨型轉盤！`, 'gold');

    const seg = await showJackpotWheelModal(rootEl, state.jackpotPool);
    if (!rootEl) { modalBusy = false; return; }

    let payout = seg.value;
    if (seg.type === 'jackpot') {
      pachinkoFX.playCutin({ text: '👑 JACKPOT 爆發!!', sub: `+${fmt(payout)} 枚`, tier: 'rainbow' });
      fx.goldenRain(32);
      setLcd('fever', 'JACKPOT!');
      state.jackpotPool = 1500;
      persist();
      onlineService.tryClaimGlobalJackpot({ game: '推幣機', chance: 0.30 });
    }

    if (seg.type === 'double' || payout >= 300) {
      const dblRes = await showDoubleOrNothingModal(rootEl, payout);
      if (!rootEl) { modalBusy = false; return; }

      if (dblRes.overflow) {
        wallet.credit(dblRes.amount, true);
        cpSession.returned += dblRes.amount;
        cpSession.orbsDropped += 1;
        recordGameRound({
          gameId: 'coin_pusher',
          mode: '單人',
          bet: 0,
          payout: dblRes.amount,
          net: dblRes.amount,
          resultBadge: '👑 JP 爆機補幣!!',
          detailText: `機台爆機直匯共用錢包 +$${fmt(dblRes.amount)}`,
          isWin: true,
          isBigWin: true
        });
        pachinkoFX.playCutin({ text: '⚠️ 爆機補幣!!', sub: `+${fmt(dblRes.amount)} 直匯錢包`, tier: 'rainbow' });
        fx.goldenRain(40);
        showToast('⚠️ 機台吐到沒幣了！+3,000 籌碼已直匯共用錢包！', 'gold');
        setLcd('fever', '爆機!');
        modalBusy = false;
        syncUI();
        return;
      }

      if (dblRes.lost) {
        showToast('💀 翻倍豪賭掉進 OUT！下次再拚！', 'error');
        setLcd('idle', '');
        modalBusy = false;
        syncUI();
        return;
      }

      payout = dblRes.amount;
    }

    if (payout > 0) {
      if (seg.type === 'jackpot' || payout >= 300) {
        triggerFeverWaterfall(payout, seg.type === 'jackpot' ? '👑 轉盤 JACKPOT' : '🎡 轉盤大獎');
      } else {
        setLcd('win', `+${fmt(payout)}`);
        fx.coinBurst(24);
        engine?.startWaterfall(payout);
        showToast(`💰 啟動雙噴口瀑布：${fmt(payout)} 枚狂瀉中！`, 'gold');
      }
    }

    autoFire = prevAuto;
    modalBusy = false;
    syncUI();
  };

  const spinMiniSlot = () => {
    if (miniSpinning || modalBusy) return;
    miniSpinning = true;
    let ticks = 0;

    const step = () => {
      ticks += 1;
      for (let i = 0; i < 3; i += 1) {
        msCells[i].textContent = MINI_SYMS[Math.floor(Math.random() * MINI_SYMS.length)];
      }
      if (ticks < 8) {
        timers.setTimeout(step, 70);
        return;
      }
      miniSpinning = false;
      const r = Math.random();
      const sevenProb = burstConfig.scaleProbability(0.059, 0.25);
      if (r < sevenProb) {
        msCells.forEach((c) => { c.textContent = '7️⃣'; });
        miniSlotEl.classList.add('hit');
        timers.setTimeout(() => miniSlotEl.classList.remove('hit'), 1200);
        triggerFeverWaterfall(320, '🎰 閘門 777 FEVER!');
      } else if (r < sevenProb + 0.068) {
        msCells.forEach((c) => { c.textContent = '✨'; });
        engine?.spawnMonopolyBall('god');
        showToast('🎰 閘門連線 ✨！金元寶財神大球降臨！', 'gold');
      } else if (r < sevenProb + 0.136) {
        msCells.forEach((c) => { c.textContent = '🌈'; });
        miniSlotEl.classList.add('hit');
        timers.setTimeout(() => miniSlotEl.classList.remove('hit'), 1100);
        engine?.spawnMegaBall();
        showToast('🎰 閘門連線 🌈！七彩大球降臨盤面！', 'gold');
      } else if (r < sevenProb + 0.241) {
        msCells.forEach((c) => { c.textContent = '🚄'; });
        engine?.spawnMonopolyBall('express');
        showToast('🎰 閘門連線 🚄！黃金特急球登場！', 'gold');
      } else if (r < sevenProb + 0.366) {
        msCells.forEach((c) => { c.textContent = '🥟'; });
        miniSlotEl.classList.add('hit');
        timers.setTimeout(() => miniSlotEl.classList.remove('hit'), 900);
        engine?.spawnBonusBurst(8);
        audio.coinSpill();
        showToast('🎰 閘門 🥟 連線！額外噴出 8 枚金銀幣！', 'gold');
      }

      if (checkerStock > 0 && !modalBusy && rootEl) {
        checkerStock -= 1;
        engine?.setCheckerStock(checkerStock);
        syncUI();
        timers.setTimeout(() => {
          if (rootEl && !miniSpinning && !modalBusy) spinMiniSlot();
        }, 260);
      }
    };
    step();
  };

  engine = createCoinPusherEngine(boardCanvas, {
    onCoinScored(val, meta = {}) {
      addCredit(val);
      if (tournamentCtx) tournamentCtx.addScore(val);
      if (meta.waterfall && engine) syncUI();
    },
    onBallDropped(kind) {
      if (tournamentCtx) {
        tournamentCtx.addScore(kind === 'mega' ? 180 : 60, kind === 'mega' ? `🌈 ${onlineService.getState().profile.nickname} 推落七彩大球！` : '');
        if (kind === 'dice' || kind === 'express' || kind === 'god') return;
      }
      if (kind === 'dice' || kind === 'express') {
        const ms = monopolySync.getState();
        if (ms.stashDice) {
          const addTickets = kind === 'express' ? 2 : 1;
          monopolySync.update((d) => { d.freeDiceTickets += addTickets; });
          audio.chip();
          showToast(`📥 已暫存 +${addTickets} 張「免費幸運骰」！可至大富翁分頁使用`, 'info');
          syncUI();
          return;
        }
        const diceCount = kind === 'express' ? (Math.random() < 0.5 ? 2 : 3) : 1;
        moveQueue.push({ count: diceCount, kind });
        processMoveQueue();
        return;
      }
      if (kind === 'god') {
        handleGodBallDrop();
        return;
      }
      if (kind === 'mega') {
        audio.kyuin();
        fx.confettiBurst(24);
        triggerJackpotFlow('🌈 推落七彩大球！');
        return;
      }
      state.orbCount = Math.min(10, state.orbCount + 1);
      persist();
      syncUI();
      if (state.orbCount >= 10) {
        state.orbCount = 0;
        persist();
        syncUI();
        triggerJackpotFlow('🔮 集滿 10 顆任務球！');
      } else {
        triggerHomeRunBonus();
      }
    },
    onCheckerPass() {
      if (!miniSpinning && !modalBusy) {
        spinMiniSlot();
        return;
      }
      if (checkerStock < MAX_CHECKER_STOCK) {
        checkerStock += 1;
        engine?.setCheckerStock(checkerStock);
        const now = performance.now();
        if (now - lastStockBeep >= 120) {
          lastStockBeep = now;
          audio.chip();
        }
        syncUI();
      }
    },
    onWaterfallDone() {
      activeWfAudio?.stop();
      activeWfAudio = null;
      syncUI();
      setLcd('idle', '');
    }
  });

  const flashExchangeHint = () => {
    exchangeBtn.classList.remove('flash-hint');
    void exchangeBtn.offsetWidth;
    exchangeBtn.classList.add('flash-hint');
    timers.setTimeout(() => exchangeBtn?.classList.remove('flash-hint'), 1400);
  };

  const doFire = () => {
    if (modalBusy) return false;
    const mode = state.dropMult;

    if (mode === 30 && performance.now() < bucketCooldownUntil) {
      return false;
    }

    if (state.credit < mode && state.autoTopUp) {
      const need = mode - state.credit;
      const targetChunk = Math.max(100, Math.ceil(need / 100) * 100);
      const bal = wallet.getBalance();
      const topUp = bal >= targetChunk ? targetChunk : Math.min(bal, need);
      if (topUp > 0 && wallet.debit(topUp, false)) {
        state.credit += topUp;
        cpSession.spent += topUp;
        persist();
        audio.chip();
        showToast(`💳 已自動補幣 +${fmt(topUp)} 枚！`, 'gold');
      }
    }

    if (state.credit <= 0) {
      if (autoFire) { autoFire = false; }
      holdFire = false;
      syncUI();
      flashExchangeHint();
      showToast('機台持幣不足，請先點「💴 換幣」！', 'error');
      return false;
    }

    const actualCount = Math.min(state.credit, mode);
    state.credit -= actualCount;
    cpSession.coinsDropped += actualCount;
    state.jackpotPool += actualCount === 1
      ? (Math.random() < 0.5 ? 1 : 0)
      : Math.max(1, Math.round(actualCount * 0.5));
    persist();
    onlineService.contributeJackpot(actualCount);

    if (mode === 30) {
      bucketCooldownUntil = performance.now() + 1250;
      holdFire = false;
      timers.setTimeout(() => { if (rootEl) syncUI(); }, 1270);
    }

    engine?.fireBurst(mode, actualCount);
    if (actualCount < mode) {
      showToast(`剩餘持幣不足 ${mode} 枚，已全數撒出 ${actualCount} 枚！`, 'info');
      flashExchangeHint();
    }
    syncUI();
    return true;
  };

  const fireLoop = (ts) => {
    if (!rootEl) return;
    if ((holdFire || autoFire) && !modalBusy && state.dropMult !== 30) {
      const gap = state.dropMult === 10 ? 720 : (state.dropMult === 5 ? 420 : 185);
      if (ts - lastFireTs >= gap) {
        lastFireTs = ts;
        doFire();
      }
    }
    if (engine?.isWaterfallActive()) {
      wfBarEl.classList.add('active');
      wfTextEl.textContent = `💰 瀑布：剩 ${fmt(engine.getWaterfallRemaining())} 枚`;
    } else if (wfBarEl.classList.contains('active')) {
      wfBarEl.classList.remove('active');
    }
    fireRafId = window.requestAnimationFrame(fireLoop);
  };
  fireRafId = window.requestAnimationFrame(fireLoop);

  // 模式快切
  modeToggleEl.addEventListener('click', () => {
    audio.btn();
    state.viewMode = state.viewMode === 'mono' ? 'wheel' : 'mono';
    if (state.viewMode !== 'mono') trackDrawerOpen = false;
    persist();
    syncUI();
  });

  // ⛶ 一鍵沉浸全螢幕
  fsToggleEl.addEventListener('click', () => {
    audio.btn();
    immersive.toggle();
  });

  unsubImmersive = immersive.subscribe((on) => {
    if (!fsToggleEl) return;
    fsToggleEl.textContent = on ? '✕ 退出' : '⛶ 全螢幕';
    fsToggleEl.classList.toggle('active', on);
  });

  // 路線展開抽屜
  trackToggleEl.addEventListener('click', () => {
    audio.btn();
    if (autoDrawerTimer) { timers.clearTimeout(autoDrawerTimer); autoDrawerTimer = 0; }
    trackDrawerOpen = !trackDrawerOpen;
    syncUI();
  });
  container.querySelector('#cp-td-close').addEventListener('click', () => {
    audio.btn();
    if (autoDrawerTimer) { timers.clearTimeout(autoDrawerTimer); autoDrawerTimer = 0; }
    trackDrawerOpen = false;
    syncUI();
  });

  // ⚙️ 設定選單
  settingsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    audio.btn();
    const next = !settingsOpen;
    closeAllPopovers();
    settingsOpen = next;
    settingsPopover.style.display = next ? 'flex' : 'none';
  });
  container.querySelector('#cp-settings-close').addEventListener('click', closeAllPopovers);

  optAutoBuyBtn.addEventListener('click', () => {
    audio.btn();
    const next = !monopolySync.getState().autoBuy;
    monopolySync.update({ autoBuy: next });
    showToast(next ? '⚡ 已開啟自動買地 / 升級' : '已關閉自動買地', 'info');
    syncUI();
  });
  optStashBtn.addEventListener('click', () => {
    audio.btn();
    const next = !monopolySync.getState().stashDice;
    monopolySync.update({ stashDice: next });
    showToast(next ? '📥 已開啟暫存骰子球（轉為免費幸運骰券）' : '🚂 已切回即時自動走步', 'info');
    syncUI();
  });
  optPipBtn.addEventListener('click', () => {
    audio.btn();
    state.showPip = !state.showPip;
    persist();
    syncUI();
  });
  optAutoTopUpBtn.addEventListener('click', () => {
    audio.btn();
    state.autoTopUp = !state.autoTopUp;
    persist();
    showToast(state.autoTopUp ? '💳 已開啟持幣不足時自動補幣' : '已關閉自動補幣（避免誤花）', 'info');
    syncUI();
  });
  container.querySelector('#cp-opt-burst')?.addEventListener('click', () => {
    audio.btn();
    closeAllPopovers();
    openBurstSettingsModal(document.querySelector('#app-shell') || rootEl);
  });

  // 投幣倍率切換列 (×1 / ×5 / ×10 / 🪣 ×30)
  multPills.forEach((pill) => {
    pill.addEventListener('click', () => {
      const m = Number(pill.dataset.mult);
      if (!DROP_MULTS.includes(m) || m === state.dropMult) return;
      audio.btn();
      state.dropMult = m;
      holdFire = false;
      if (m === 30 && autoFire) {
        autoFire = false;
        showToast('🪣 倒整桶採單次點擊施放，已暫停自動連發', 'info');
      }
      persist();
      syncUI();
    });
  });

  container.querySelector('#cp-hist-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    audio.btn();
    closeAllPopovers();
    openGameHistoryModal(document.querySelector('#app-shell') || container, { gameId: 'coin_pusher' });
  });
  // ❓ 說明浮層
  helpBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    audio.btn();
    const next = !helpOpen;
    closeAllPopovers();
    helpOpen = next;
    helpPopover.style.display = next ? 'flex' : 'none';
  });
  container.querySelector('#cp-help-close').addEventListener('click', closeAllPopovers);

  // 💴 換幣快捷浮層
  exchangeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    audio.btn();
    const next = !exchangeOpen;
    closeAllPopovers();
    exchangeOpen = next;
    exchangePopover.style.display = next ? 'flex' : 'none';
  });
  container.querySelector('#cp-ex-close').addEventListener('click', closeAllPopovers);

  const buyCoins = (amt) => {
    audio.unlock();
    if (!wallet.debit(amt, false)) {
      showToast('共用錢包籌碼不足！可至頂部領取破產救濟金', 'error');
      return;
    }
    audio.chip();
    state.credit += amt;
    cpSession.spent += amt;
    persist();
    closeAllPopovers();
    syncUI();
    showToast(`已兌換 +${fmt(amt)} 枚推幣代幣！`, 'gold');
  };
  container.querySelector('#cp-buy-100').addEventListener('click', () => buyCoins(100));
  container.querySelector('#cp-buy-500').addEventListener('click', () => buyCoins(500));
  container.querySelector('#cp-buy-1000').addEventListener('click', () => buyCoins(1000));

  // 點擊盤面空白處自動收合浮層
  boardCanvas.addEventListener('pointerdown', () => {
    if (settingsOpen || exchangeOpen || helpOpen) closeAllPopovers();
  });

  // Pointer Events 綁定連發鈕
  const startHold = (e) => {
    e.preventDefault();
    audio.unlock();
    closeAllPopovers();
    holdFire = true;
    fireBtn.classList.add('holding');
    lastFireTs = performance.now();
    doFire();
  };
  const stopHold = () => {
    holdFire = false;
    fireBtn.classList.remove('holding');
  };
  fireBtn.addEventListener('pointerdown', startHold);
  fireBtn.addEventListener('pointerup', stopHold);
  fireBtn.addEventListener('pointercancel', stopHold);
  fireBtn.addEventListener('pointerleave', stopHold);

  container.querySelector('#cp-aim-left').addEventListener('click', () => {
    audio.btn();
    engine?.nudgeAim(-24);
  });
  container.querySelector('#cp-aim-right').addEventListener('click', () => {
    audio.btn();
    engine?.nudgeAim(24);
  });

  autoBtn.addEventListener('click', () => {
    audio.btn();
    if (!autoFire && state.dropMult === 30) {
      showToast('🪣 倒整桶為單次豪撒模式，請直接點上方大按鈕！', 'info');
      return;
    }
    if (!autoFire && state.credit <= 0 && !state.autoTopUp) {
      flashExchangeHint();
      showToast('請先點「💴 換幣」！', 'error');
      return;
    }
    autoFire = !autoFire;
    syncUI();
    showToast(autoFire ? `⚡ 已開啟 ×${state.dropMult} 自動連發` : '已暫停自動連發', 'info');
  });

  wfFfBtn.addEventListener('click', () => {
    audio.btn();
    activeWfAudio?.stop();
    activeWfAudio = null;
    engine?.fastForwardWaterfall();
    syncUI();
  });

  container.querySelector('#cp-bank-btn').addEventListener('click', async () => {
    if (modalBusy) return;
    audio.btn();
    closeAllPopovers();
    if (state.credit <= 0) {
      showToast('目前機台持幣為 0，無需存幣', 'info');
      return;
    }
    modalBusy = true;
    autoFire = false;
    holdFire = false;
    syncUI();
    const ok = await showPalmBankModal(rootEl, state.credit, (saved) => {
      wallet.credit(saved, false);
      cpSession.returned += saved;
      flushPusherSession('掌紋存幣');
      state.credit = 0;
      persist();
      syncUI();
      fx.coinBurst(16);
      showToast(`✅ 掌紋認證成功！已存入 +${fmt(saved)} 籌碼至錢包`, 'gold');
    });
    modalBusy = false;
    if (ok) syncUI();
  });

  unsubMono = monopolySync.subscribe(() => {
    if (rootEl) syncUI();
  });

  syncUI();
}

export function unmount() {
  flushPusherSession('離開機台');
  activeWfAudio?.stop();
  activeWfAudio = null;
  autoFire = false;
  holdFire = false;
  modalBusy = false;
  checkerStock = 0;
  bucketCooldownUntil = 0;
  moveQueue = [];
  moveActive = false;
  floatPrompt = null;
  if (unsubMono) {
    unsubMono();
    unsubMono = null;
  }
  if (unsubImmersive) {
    unsubImmersive();
    unsubImmersive = null;
  }
  if (fireRafId) {
    window.cancelAnimationFrame(fireRafId);
    fireRafId = 0;
  }
  timers?.clearAll();
  timers = null;
  engine?.destroy();
  engine = null;
  lcdCtrl?.unmount();
  lcdCtrl = null;
  if (tournamentCtx && savedSingleState) {
    state = savedSingleState;
    savedSingleState = null;
  }
  tournamentCtx = null;
  rootEl = null;
}
