import './styles/main.css';
import './styles/games.css';
import './styles/pachinko.css';
import './styles/lcd.css';
import './styles/adventure.css';
import './styles/pachinkoGame.css';
import './styles/coinPusher.css';
import './styles/monopoly25d.css';
import './styles/pinballMary.css';
import './styles/stockMarket.css';
import './styles/cardGames.css';
import './styles/pvp.css';
import './styles/xiangqi.css';
import './styles/twMahjong.css';
import './styles/diceZone.css';
import './styles/tablet.css';
import './styles/historyModal.css';
import './styles/seniorScale.css';

import { wallet } from './core/wallet.js';
import { initFontScale, getFontScale, cycleFontScale, subscribeFontScale, FONT_SCALE_META } from './core/fontScale.js';
import { initPwa } from './core/pwa.js';
import { audio, initAudioUnlock } from './core/audio.js';
import { fx } from './core/fx.js';
import { pachinkoFX } from './core/pachinkoFX.js';
import { lcdStage } from './core/lcdStage.js';
import { immersive } from './core/immersive.js';
import { burstConfig } from './core/burstConfig.js';
import { openBurstSettingsModal } from './components/burstSettingsModal.js';
import { onlineService } from './core/onlineService.js';
import { openProfileModal, openLeaderboardModal } from './components/onlineModals.js';
import { fmt, setToastContainer, showToast } from './core/ui.js';
import { mountMonopoly25D } from './games/monopoly/gameView.js';

import * as lobbyGame from './games/lobby.js';
import * as slotGame from './games/slot.js';
import * as pachinkoGame from './games/pachinko.js';
import * as coinPusherGame from './games/coinPusher.js';
import * as pinballMaryGame from './games/pinballMary.js';
import * as maryGame from './games/mary.js';
import * as blackjackGame from './games/blackjack.js';
import * as mahjongGame from './games/mahjong.js';
import * as sevensGame from './games/sevens.js';
import * as solitaireGame from './games/solitaire.js';
import * as bigTwoGame from './games/bigTwo.js';
import * as chinesePokerGame from './games/chinesePoker.js';
import * as monopolyGame from './games/monopoly.js';
import * as adventureGame from './games/adventure.js';
import * as pvpLobbyGame from './games/pvpLobby.js';
import * as xiangqiHubGame from './games/xiangqi/xiangqiHub.js';
import * as diceHubGame from './games/dice/diceHub.js';

const CASINO_SUBS = [
  { id: 'slot', label: '🥟 餃子拉霸', mod: slotGame },
  { id: 'pachinko', label: '🎯 柏青哥', mod: pachinkoGame },
  { id: 'pusher', label: '🪙 推幣機', mod: coinPusherGame },
  { id: 'pinball', label: '🎯 彈珠台', mod: pinballMaryGame },
  { id: 'mary', label: '🍎 小瑪莉', mod: maryGame },
  { id: 'blackjack', label: '🃏 21點', mod: blackjackGame },
  { id: 'sevens', label: '7️⃣ 排七', mod: sevensGame },
  { id: 'bigtwo', label: '✌️ 大老二', mod: bigTwoGame },
  { id: 'chinesepoker', label: '🃏 十三支', mod: chinesePokerGame },
  { id: 'solitaire', label: '🃏 經典接龍', mod: solitaireGame },
  { id: 'mahjong', label: '🀄 台灣麻將', mod: mahjongGame },
  { id: 'xiangqi', label: '♟️ 象棋專區', mod: xiangqiHubGame },
  { id: 'dice', label: '🎲 骰子專區', mod: diceHubGame }
];

const NAV_TABS = [
  { id: 'lobby', icon: '🏛️', label: '大廳' },
  { id: 'casino', icon: '🎰', label: '博弈館' },
  { id: 'monopoly', icon: '🎲', label: '大富翁' },
  { id: 'adventure', icon: '⚔️', label: '冒險' }
];

let currentTab = 'lobby';
let currentCasinoSub = 'slot';
let activeModule = null;

initFontScale();
initPwa();

const appRoot = document.querySelector('#app');
const isStandaloneMonopoly = new URLSearchParams(window.location.search).get('view') === 'monopoly25d';

if (isStandaloneMonopoly) {
  appRoot.innerHTML = `
    <div id="standalone-monopoly-root">
      <div id="standalone-monopoly-host" style="width:100%;height:100%;"></div>
      <div id="toast-layer" aria-live="polite"></div>
    </div>
  `;
  const standaloneRoot = appRoot.querySelector('#standalone-monopoly-root');
  const standaloneHost = appRoot.querySelector('#standalone-monopoly-host');
  const toastLayer = appRoot.querySelector('#toast-layer');
  setToastContainer(toastLayer);
  initAudioUnlock();
  fx.init(standaloneRoot);
  pachinkoFX.init(standaloneRoot, standaloneHost);
  lcdStage.init(standaloneRoot);
  pachinkoFX.setLcdStage(lcdStage);
  onlineService.init();

  mountMonopoly25D(standaloneHost, {
    isStandaloneWindow: true,
    onExit() {
      window.close();
      window.setTimeout(() => {
        if (!window.closed) {
          window.location.href = window.location.pathname;
        }
      }, 150);
    }
  });
} else {

appRoot.innerHTML = `
  <div id="app-shell">
    <div class="immersive-float-bar" id="immersive-float-bar" aria-label="沉浸全螢幕控制列">
      <div class="imm-balance-pill" title="共用虛擬籌碼餘額">
        <span>🪙</span>
        <span class="imm-balance-val" id="imm-balance-val">10,000</span>
      </div>
      <button type="button" class="imm-exit-btn" id="imm-exit-btn">✕ 退出全螢幕</button>
    </div>

    <header class="top-bar" id="top-bar">
      <div class="top-left">
        <div class="balance-pill" title="共用虛擬籌碼餘額">
          <span class="bal-main">
            <span class="balance-coin">🪙</span>
            <span class="balance-value" id="top-balance">10,000</span>
          </span>
          <span class="bal-vip-sub" id="top-vip">🎟️ VIP 1</span>
        </div>
        <button type="button" class="top-profile-pill" id="top-profile-btn" aria-label="編輯玩家暱稱與頭像" title="點擊編輯暱稱與頭像">
          <span class="top-prof-av" id="top-prof-av">😎</span>
          <span class="top-prof-name" id="top-prof-name">賭神</span>
          <span class="top-prof-edit">✏️</span>
        </button>
      </div>
      <div class="top-actions">
        <button type="button" class="relief-btn" id="top-relief-btn" aria-label="領取破產救濟金">🆘 +3,000</button>
        <button type="button" class="font-scale-btn" id="top-font-btn" aria-label="切換字體大小：標準／大字／特大">字:特大</button>
        <button type="button" class="speed-btn" id="top-speed-btn" aria-label="切換演出速度">⚡標準</button>
        <button type="button" class="icon-btn burst-cfg-trigger" id="top-burst-btn" aria-label="全館爆率與倍率設定">🔥</button>
        <button type="button" class="icon-btn" id="top-fs-btn" aria-label="切換沉浸全螢幕">⛶</button>
        <button type="button" class="icon-btn" id="top-mute-btn" aria-label="切換音效靜音">🔊</button>
      </div>
    </header>

    <div class="global-live-bar" id="global-live-bar" title="點擊切換跑馬燈顯示">
      <span class="glb-online" id="top-online-badge">🟡 離線</span>
      <div class="glb-marquee" id="global-marquee-wrap">
        <span class="glb-marquee-text" id="global-marquee-text">🏆 歡迎來到皇家娛樂城！單次贏得 1,000 以上自動全服播報！</span>
      </div>
      <span class="glb-jp" id="top-jp-pill">🏆 50,000</span>
    </div>

    <main class="main-stage" id="main-stage"></main>

    <div class="casino-drawer-backdrop" id="casino-drawer-backdrop"></div>
    <div class="casino-drawer" id="casino-drawer" aria-label="快速切換機台">
      <div class="casino-drawer-head">
        <span>🎰 快速切換機台</span>
        <button type="button" class="casino-drawer-close" id="casino-drawer-close" aria-label="關閉選單">✕</button>
      </div>
      <div class="casino-drawer-grid">
        ${CASINO_SUBS.map((s) => `
          <button type="button" class="drawer-game-btn" data-sub="${s.id}">${s.label}</button>
        `).join('')}
      </div>
    </div>

    <nav class="bottom-nav" id="bottom-nav" aria-label="主導覽列">
      ${NAV_TABS.map((t) => `
        <button type="button" class="nav-btn" data-tab="${t.id}">
          <span class="nav-icon">${t.icon}</span>
          <span>${t.label}</span>
        </button>
      `).join('')}
    </nav>

    <div id="toast-layer" aria-live="polite"></div>
  </div>
`;

const shellEl = appRoot.querySelector('#app-shell');
const mainStage = appRoot.querySelector('#main-stage');
const drawerEl = appRoot.querySelector('#casino-drawer');
const drawerBackdropEl = appRoot.querySelector('#casino-drawer-backdrop');
const drawerCloseBtn = appRoot.querySelector('#casino-drawer-close');
const topBarEl = appRoot.querySelector('#top-bar');
const topBalanceEl = appRoot.querySelector('#top-balance');
const immBalanceEl = appRoot.querySelector('#imm-balance-val');
const topVipEl = appRoot.querySelector('#top-vip');
const topProfileBtn = appRoot.querySelector('#top-profile-btn');
const topProfAvEl = appRoot.querySelector('#top-prof-av');
const topProfNameEl = appRoot.querySelector('#top-prof-name');
const topReliefBtn = appRoot.querySelector('#top-relief-btn');
const topFontBtn = appRoot.querySelector('#top-font-btn');
const topSpeedBtn = appRoot.querySelector('#top-speed-btn');
const topBurstBtn = appRoot.querySelector('#top-burst-btn');
const topFsBtn = appRoot.querySelector('#top-fs-btn');
const immExitBtn = appRoot.querySelector('#imm-exit-btn');
const topMuteBtn = appRoot.querySelector('#top-mute-btn');
const globalLiveBar = appRoot.querySelector('#global-live-bar');
const topOnlineBadge = appRoot.querySelector('#top-online-badge');
const globalMarqueeText = appRoot.querySelector('#global-marquee-text');
const topJpPill = appRoot.querySelector('#top-jp-pill');
const toastLayer = appRoot.querySelector('#toast-layer');

setToastContainer(toastLayer);
initAudioUnlock();
fx.init(shellEl);
pachinkoFX.init(shellEl, mainStage);
lcdStage.init(shellEl);
pachinkoFX.setLcdStage(lcdStage);

function updateHeader(snapshot = wallet.getState()) {
  const vip = wallet.getVipInfo(snapshot.maxBalance);
  const isTurbo = snapshot.fxSpeed === 'turbo';
  const balText = fmt(snapshot.balance);
  topBalanceEl.textContent = balText;
  if (immBalanceEl) immBalanceEl.textContent = balText;
  topVipEl.textContent = `${vip.current.icon} ${vip.current.short}`;
  topVipEl.title = vip.current.name;
  const canRelief = wallet.canClaimRelief();
  topReliefBtn.classList.toggle('active', canRelief);
  topBarEl?.classList.toggle('has-relief', canRelief);
  topSpeedBtn.textContent = isTurbo ? '⚡極速' : '⚡標準';
  topSpeedBtn.classList.toggle('turbo', isTurbo);
  topMuteBtn.textContent = snapshot.muted ? '🔇' : '🔊';
}

let drawerOpen = false;

function setDrawerOpen(open) {
  drawerOpen = Boolean(open);
  drawerEl.classList.toggle('open', drawerOpen);
  drawerBackdropEl.classList.toggle('open', drawerOpen);
}

function updateNavUI() {
  drawerEl.querySelectorAll('.drawer-game-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.sub === currentCasinoSub);
  });
  appRoot.querySelectorAll('#bottom-nav .nav-btn').forEach((btn) => {
    const isCasino = btn.dataset.tab === 'casino';
    btn.classList.toggle('active', btn.dataset.tab === currentTab);
    if (isCasino) {
      const labelSpan = btn.querySelector('span:last-child');
      if (labelSpan) labelSpan.textContent = currentTab === 'casino' ? '博弈館▴' : '博弈館';
    }
  });
}

function resolveModule(tab, sub) {
  if (tab === 'lobby') return lobbyGame;
  if (tab === 'pvp') return pvpLobbyGame;
  if (tab === 'xiangqi') return xiangqiHubGame;
  if (tab === 'dice') return diceHubGame;
  if (tab === 'monopoly') return monopolyGame;
  if (tab === 'adventure') return adventureGame;
  const found = CASINO_SUBS.find((s) => s.id === sub) || CASINO_SUBS[0];
  return found.mod;
}

function navigate(tab, sub) {
  if (tab === 'casino' && sub) {
    currentCasinoSub = sub;
  }
  const nextMod = resolveModule(tab, currentCasinoSub);
  if (currentTab === tab && activeModule === nextMod) return;

  if (activeModule && typeof activeModule.unmount === 'function') {
    activeModule.unmount();
  }
  onlineService.flushWalletSync();
  lcdStage.closePopup(true);
  pachinkoFX.clearAll();

  currentTab = tab;
  activeModule = nextMod;
  mainStage.innerHTML = '';
  mainStage.scrollTop = 0;
  updateNavUI();
  activeModule.mount(mainStage, { navigate });
  fx.resize();
}

// 綁定頂部按鈕
topProfileBtn?.addEventListener('click', () => {
  audio.btn();
  openProfileModal(shellEl);
});

topReliefBtn.addEventListener('click', () => {
  if (wallet.claimRelief()) {
    audio.win();
    fx.coinBurst(18);
    showToast('已領取破產救濟金 +3,000 籌碼！東山再起！', 'gold');
  }
});

function updateFontBtnUI(scale = getFontScale()) {
  if (!topFontBtn) return;
  const meta = FONT_SCALE_META[scale] || FONT_SCALE_META.xlarge;
  topFontBtn.textContent = meta.btnText;
  topFontBtn.classList.toggle('is-xlarge', scale === 'xlarge');
  topFontBtn.classList.toggle('is-large', scale === 'large');
}
topFontBtn?.addEventListener('click', () => {
  audio.btn();
  const next = cycleFontScale();
  showToast(FONT_SCALE_META[next].toast, 'gold');
  fx.resize();
});
subscribeFontScale(updateFontBtnUI);
updateFontBtnUI();

topSpeedBtn.addEventListener('click', () => {
  const mode = wallet.toggleFxSpeed();
  audio.btn();
  showToast(mode === 'turbo' ? '演出速度：⚡ 極速模式' : '演出速度：標準完整演出', 'info');
});

function updateBurstTriggerUI(b = burstConfig.getState()) {
  if (!topBurstBtn) return;
  topBurstBtn.classList.toggle('hot', b.burstPreset === 'hot');
  topBurstBtn.classList.toggle('mega', b.burstPreset === 'mega');
  topBurstBtn.textContent = b.burstPreset === 'mega' ? '💥' : '🔥';
}
topBurstBtn?.addEventListener('click', () => {
  audio.btn();
  openBurstSettingsModal(shellEl);
});
burstConfig.subscribe(updateBurstTriggerUI);
updateBurstTriggerUI();

topFsBtn.addEventListener('click', () => {
  audio.btn();
  immersive.toggle();
});

immExitBtn.addEventListener('click', () => {
  audio.btn();
  immersive.exit();
});

immersive.subscribe((on) => {
  if (on) setDrawerOpen(false);
  topFsBtn.textContent = on ? '✕' : '⛶';
  topFsBtn.setAttribute('aria-label', on ? '退出沉浸全螢幕' : '切換沉浸全螢幕');
  fx.resize();
});

topMuteBtn.addEventListener('click', () => {
  const muted = wallet.toggleMuted();
  if (!muted) audio.btn();
  showToast(muted ? '已開啟靜音模式' : '已開啟音效與震動', 'info');
});

// 綁定底部快速切換機台抽屜
drawerBackdropEl.addEventListener('click', () => {
  setDrawerOpen(false);
});
drawerCloseBtn.addEventListener('click', () => {
  audio.btn();
  setDrawerOpen(false);
});
drawerEl.querySelectorAll('.drawer-game-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    audio.btn();
    setDrawerOpen(false);
    navigate('casino', btn.dataset.sub);
  });
});

// 綁定底部導覽列（已在博弈館內再點一次「博弈館」→ 展開快速切換抽屜）
appRoot.querySelectorAll('#bottom-nav .nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    audio.btn();
    const tab = btn.dataset.tab;
    if (tab === 'casino' && currentTab === 'casino') {
      setDrawerOpen(!drawerOpen);
      return;
    }
    setDrawerOpen(false);
    navigate(tab);
  });
});

// 全域視窗縮放監聽
window.addEventListener('resize', () => {
  fx.resize();
}, { passive: true });

// 訂閱共用錢包與全服連線狀態
function updateGlobalBar(o = onlineService.getState()) {
  if (o.profile) {
    if (topProfAvEl) topProfAvEl.textContent = o.profile.avatar;
    if (topProfNameEl) topProfNameEl.textContent = o.profile.nickname;
    if (topProfileBtn) topProfileBtn.title = `${o.profile.avatar} ${o.profile.nickname}（點擊編輯暱稱與頭像）`;
  }
  if (!globalLiveBar) return;
  globalLiveBar.classList.toggle('collapsed', Boolean(o.profile?.marqueeHidden));
  if (topOnlineBadge) {
    topOnlineBadge.textContent = o.status === 'online' ? `🟢 ${o.onlineCount}人` : '🟡 離線';
    topOnlineBadge.classList.toggle('online', o.status === 'online');
  }
  if (topJpPill) {
    topJpPill.textContent = `🏆 ${fmt(o.jackpotPool)}`;
  }
  const latest = o.announcements?.[o.announcements.length - 1];
  if (latest && globalMarqueeText && !globalLiveBar.classList.contains('flashing')) {
    globalMarqueeText.textContent = latest.text;
  }
}

globalLiveBar?.addEventListener('click', (e) => {
  if (e.target === topOnlineBadge) {
    audio.btn();
    openLeaderboardModal(shellEl);
    return;
  }
  if (e.target === topJpPill) {
    audio.btn();
    openLeaderboardModal(shellEl);
    return;
  }
  audio.btn();
  onlineService.toggleMarqueeHidden();
});

onlineService.onAnnouncement((item) => {
  if (!globalMarqueeText || !globalLiveBar) return;
  globalMarqueeText.textContent = item.text;
  globalLiveBar.classList.remove('collapsed');
  globalLiveBar.classList.add('flashing');
  window.setTimeout(() => globalLiveBar.classList.remove('flashing'), 2600);
});

onlineService.subscribe(updateGlobalBar);
onlineService.init();
updateGlobalBar();

wallet.subscribe(updateHeader);
updateHeader();
navigate('lobby');

// 首次進場尚未自訂過暱稱時，溫和自動彈出取名視窗
let promptDismissed = false;
try { promptDismissed = Boolean(sessionStorage.getItem('gc_nickname_prompt_dismissed')); } catch {}
if (!onlineService.getState().profile.hasCustomNickname && !promptDismissed) {
  window.setTimeout(() => {
    const curProf = onlineService.getState().profile;
    let dismissedNow = false;
    try { dismissedNow = Boolean(sessionStorage.getItem('gc_nickname_prompt_dismissed')); } catch {}
    if (!curProf.hasCustomNickname && !dismissedNow && !document.querySelector('.online-modal-backdrop')) {
      openProfileModal(shellEl, { isFirstTime: true });
    }
  }, 450);
}
}
