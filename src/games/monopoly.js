import { wallet } from '../core/wallet.js';
import { audio } from '../core/audio.js';
import {
  monopolySync,
  TILES,
  countProps,
  calcPropertyAssets,
  stepsToDestination
} from '../core/monopolySync.js';
import { stockMarket } from '../core/stockMarket.js';
import { fmt } from '../core/ui.js';
import { GODS } from './monopoly/data.js';
import { mountMonopoly25D } from './monopoly/gameView.js';

let containerRef = null;
let unsubMono = null;
let unsubWallet = null;
let unsubStock = null;
let overlayCtrl = null;
let overlayEl = null;

function closeFallbackOverlay() {
  if (overlayCtrl) {
    overlayCtrl.unmount();
    overlayCtrl = null;
  }
  if (overlayEl) {
    overlayEl.remove();
    overlayEl = null;
  }
  render();
}

function openFallbackOverlay() {
  closeFallbackOverlay();
  overlayEl = document.createElement('div');
  overlayEl.className = 'mono-fallback-overlay';
  document.body.appendChild(overlayEl);
  overlayCtrl = mountMonopoly25D(overlayEl, {
    isStandaloneWindow: false,
    onExit: closeFallbackOverlay
  });
}

function launchStandalone() {
  audio.btn();
  const url = `${window.location.origin}${window.location.pathname}?view=monopoly25d`;
  const win = window.open(url, 'grand_casino_monopoly25d');
  if (!win || win.closed) {
    openFallbackOverlay();
  }
}

function render() {
  if (!containerRef) return;
  const ms = monopolySync.getState();
  const bal = wallet.getBalance();
  const assets = calcPropertyAssets(ms, 'player');
  const stockVal = stockMarket.calcTotalStockValue('player');
  const owned = countProps(ms, 'player');
  const god = ms.playerGod ? GODS[ms.playerGod.id] : null;
  const destTile = TILES[ms.destinationId] || TILES[0];
  const dist = stepsToDestination(ms.playerPos, ms.destinationId);

  containerRef.innerHTML = `
    <div class="m25-launcher-wrap">
      <div class="m25-launcher-card">
        <span class="m25-l-badge">🏝️ 台灣 28 格環島 · 大富翁 4 系統</span>
        <div class="m25-l-title">2.5D 台灣環島大富翁</div>
        <div class="m25-l-sub">
          自由拖曳縮放立體台灣島、4 大高鐵站瞬移、3 階段拔地建築、<br/>
          5 大經典神明附身、8 張道具卡與推幣機即時雙向連動！
        </div>

        <div class="m25-l-stats">
          <div class="m25-l-stat">
            <small>總資產（籌碼＋地產＋股票）</small>
            <b>$${fmt(bal + assets + stockVal)}</b>
          </div>
          <div class="m25-l-stat">
            <small>擁有台灣城鎮</small>
            <b>🏠 ${owned} 座</b>
          </div>
          <div class="m25-l-stat">
            <small>目前附身神明</small>
            <b>${god ? `${god.icon} ${god.name} (${ms.playerGod.turns})` : '無'}</b>
          </div>
          <div class="m25-l-stat">
            <small>推幣機免費幸運骰</small>
            <b>🎟️ ${ms.freeDiceTickets} 張</b>
          </div>
        </div>

        <div style="font-size:12px;color:#7dd3fc;font-weight:800;">
          🎯 下一站目的地：【${destTile.name}】（還差 ${dist} 步）
        </div>

        <button type="button" class="btn-gold m25-l-cta" id="m25-launch-win">
          🚀 進入 2.5D 台灣環島大富翁（開啟獨立視窗）
        </button>
        <button type="button" class="btn-dark m25-l-sec" id="m25-launch-inline">
          🖥️ 直接於本頁滿版開啟
        </button>
      </div>
    </div>
  `;

  containerRef.querySelector('#m25-launch-win')?.addEventListener('click', launchStandalone);
  containerRef.querySelector('#m25-launch-inline')?.addEventListener('click', () => {
    audio.btn();
    openFallbackOverlay();
  });
}

export function mount(container) {
  containerRef = container;
  monopolySync.reload();
  stockMarket.reload();
  unsubMono = monopolySync.subscribe(() => { if (!overlayEl) render(); });
  unsubWallet = wallet.subscribe(() => { if (!overlayEl) render(); });
  unsubStock = stockMarket.subscribe(() => { if (!overlayEl) render(); });
  render();
}

export function unmount() {
  if (unsubMono) { unsubMono(); unsubMono = null; }
  if (unsubWallet) { unsubWallet(); unsubWallet = null; }
  if (unsubStock) { unsubStock(); unsubStock = null; }
  if (overlayCtrl) { overlayCtrl.unmount(); overlayCtrl = null; }
  if (overlayEl) { overlayEl.remove(); overlayEl = null; }
  containerRef = null;
}
