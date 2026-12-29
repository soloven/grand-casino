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
import { onlineService } from '../core/onlineService.js';
import { AI_BANKROLL_OPTIONS, getProfileByIndex } from '../core/aiRoster.js';
import { fmt } from '../core/ui.js';
import { openGameHistoryModal } from '../ui/historyModal.js';
import { GODS } from './monopoly/data.js';
import { mountMonopoly25D } from './monopoly/gameView.js';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let containerRef = null;
let unsubMono = null;
let unsubWallet = null;
let unsubStock = null;
let unsubOnline = null;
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
  const aiCount = Math.max(1, (ms.playerCount || 2) - 1);
  const aiList = Array.isArray(ms.ais) && ms.ais.length > 0 ? ms.ais : [getProfileByIndex(ms.aiProfileIdx)];
  const pProf = onlineService.getState().profile;

  containerRef.innerHTML = `
    <div class="m25-launcher-wrap">
      <div class="m25-launcher-card">
        <span class="m25-l-badge">🏝️ ${esc(pProf.avatar)} ${esc(pProf.nickname)} 的環島進度 · 28 格</span>
        <div class="m25-l-title">2.5D 台灣環島大富翁</div>
        <div class="m25-l-sub">
          支援 <b>2～4 人同棋盤多色棋子</b>、4 大高鐵站瞬移、<br/>
          3 階段拔地建築、5 大神明附身與推幣機即時雙向連動！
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
            <small>目前同場對手（${ms.playerCount || 2}人桌）</small>
            <b>${aiList.map((a) => `${a.icon}${a.bankrupt ? '💸' : ''}`).join(' ')} (${aiCount}位)</b>
          </div>
          <div class="m25-l-stat">
            <small>目前神明 / 免費骰</small>
            <b>${god ? `${god.icon}${ms.playerGod.turns}` : '無'} / 🎟️${ms.freeDiceTickets}</b>
          </div>
        </div>

        <div style="font-size:11.5px;color:#7dd3fc;font-weight:800;">👥 對戰總人數（切換將重開棋盤）</div>
        <div class="m25-bank-row" style="grid-template-columns:repeat(3, minmax(0, 1fr));">
          ${[2, 3, 4].map((n) => `
            <button type="button" class="m25-bank-btn ${(ms.playerCount || 2) === n ? 'active' : ''}" data-mcnt="${n}">${n}人 (1v${n - 1})</button>
          `).join('')}
        </div>

        <div style="font-size:11.5px;color:#6ee7b7;font-weight:800;">💰 新局 AI 初始籌碼</div>
        <div class="m25-bank-row">
          ${AI_BANKROLL_OPTIONS.map((amt) => `
            <button type="button" class="m25-bank-btn ${ms.aiInitCash === amt ? 'active' : ''}" data-mbank="${amt}">$${fmt(amt)}</button>
          `).join('')}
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
        <button type="button" class="btn-dark m25-l-sec" id="m25-launcher-hist">
          📜 查看大富翁對戰紀錄
        </button>
      </div>
    </div>
  `;

  containerRef.querySelectorAll('[data-mcnt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.btn();
      const val = Number(btn.dataset.mcnt);
      monopolySync.resetBoard({ playerCount: val, aiInitCash: ms.aiInitCash });
      stockMarket.resetAiForNewBoard();
    });
  });
  containerRef.querySelectorAll('[data-mbank]').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.btn();
      const val = Number(btn.dataset.mbank);
      monopolySync.update((d) => { d.aiInitCash = val; });
    });
  });
  containerRef.querySelector('#m25-launch-win')?.addEventListener('click', launchStandalone);
  containerRef.querySelector('#m25-launch-inline')?.addEventListener('click', () => {
    audio.btn();
    openFallbackOverlay();
  });
  containerRef.querySelector('#m25-launcher-hist')?.addEventListener('click', () => {
    audio.btn();
    openGameHistoryModal(document.querySelector('#app-shell') || containerRef, { gameId: 'monopoly25d' });
  });
}

export function mount(container) {
  containerRef = container;
  monopolySync.reload();
  stockMarket.reload();
  unsubMono = monopolySync.subscribe(() => { if (!overlayEl) render(); });
  unsubWallet = wallet.subscribe(() => { if (!overlayEl) render(); });
  unsubStock = stockMarket.subscribe(() => { if (!overlayEl) render(); });
  unsubOnline = onlineService.subscribe(() => { if (!overlayEl) render(); });
  render();
}

export function unmount() {
  if (unsubMono) { unsubMono(); unsubMono = null; }
  if (unsubWallet) { unsubWallet(); unsubWallet = null; }
  if (unsubStock) { unsubStock(); unsubStock = null; }
  if (unsubOnline) { unsubOnline(); unsubOnline = null; }
  if (overlayCtrl) { overlayCtrl.unmount(); overlayCtrl = null; }
  if (overlayEl) { overlayEl.remove(); overlayEl = null; }
  containerRef = null;
}
