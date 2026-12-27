import { audio } from '../../core/audio.js';
import { immersive } from '../../core/immersive.js';
import { fmt } from '../../core/ui.js';
import { setPendingPvpPreset } from '../pvpLobby.js';
import { mountLiarsDice } from './liarsDice.js';
import { mountDiceHighLow } from './diceHighLow.js';
import { mountSibala } from './sibala.js';
import { mountSicBo } from './sicBo.js';
import { mountGreedDice } from './greedDice.js';
import { mountDicePoker } from './dicePoker.js';

const ANTES = [100, 500, 1000, 3000];

const MODES = [
  {
    id: 'liar',
    pvpId: 'dice_liar',
    icon: '🤥',
    tag: '2～4 人心理戰',
    title: '吹牛（大話骰）',
    desc: '5 顆藏盅、1點萬能(飛/齋)、抓吹牛同步開盅'
  },
  {
    id: 'highlow',
    pvpId: 'dice_highlow',
    icon: '🎲',
    tag: '2～4 人極速',
    title: '骰子比大小',
    desc: '3 顆 2明1暗、加碼 ×2、豹子＞順子＞對子'
  },
  {
    id: 'sibala',
    pvpId: 'dice_sibala',
    icon: '🥣',
    tag: '台灣香腸攤',
    title: '台灣十八啦',
    desc: '公雞大瓷碗甩 4 骰，一色豹子 ×2、無面免費重丟'
  },
  {
    id: 'sicbo',
    pvpId: 'dice_sicbo',
    icon: '🏮',
    tag: '賭場押注桌',
    title: '澳門骰寶',
    desc: '大小單雙、任意圍骰 1:24、指定 1:150 與總和'
  },
  {
    id: 'greed',
    pvpId: 'dice_greed',
    icon: '🔥',
    tag: '膽小鬼對決',
    title: '貪心骰子',
    desc: '6 骰疊分見好就收 vs 繼續拚，HOT DICE 爆衝'
  },
  {
    id: 'poker',
    pvpId: 'dice_poker',
    icon: '⛵',
    tag: '鎖定重搖',
    title: '骰子梭哈',
    desc: '5 骰最多重搖 2 次，五條快艇＞四條＞葫蘆'
  }
];

let containerRef = null;
let navigateFn = null;
let selAnte = 500;
let activeCtrl = null;

function stopActive() {
  if (activeCtrl) {
    try { activeCtrl.unmount?.(); } catch {}
    activeCtrl = null;
  }
}

function launchSolo(id) {
  if (!containerRef) return;
  stopActive();
  const onBack = () => {
    stopActive();
    renderHub();
  };
  if (id === 'liar') activeCtrl = mountLiarsDice(containerRef, { mode: 'solo', ante: selAnte, onBack });
  else if (id === 'highlow') activeCtrl = mountDiceHighLow(containerRef, { mode: 'solo', ante: selAnte, onBack });
  else if (id === 'sibala') activeCtrl = mountSibala(containerRef, { mode: 'solo', ante: selAnte, onBack });
  else if (id === 'sicbo') activeCtrl = mountSicBo(containerRef, { mode: 'solo', ante: selAnte, onBack });
  else if (id === 'greed') activeCtrl = mountGreedDice(containerRef, { mode: 'solo', ante: selAnte, onBack });
  else if (id === 'poker') activeCtrl = mountDicePoker(containerRef, { mode: 'solo', ante: selAnte, onBack });
}

function renderHub() {
  if (!containerRef) return;
  containerRef.innerHTML = `
    <div class="dz-hub-wrap">
      <div class="dz-hub-head">
        <div>
          <div class="dz-hub-title">🎲 骰子專區</div>
          <div class="dz-hub-sub">紅黑金賭桌 · 6 大經典玩法 · 單人 AI / 連線開房</div>
        </div>
        <div class="dz-top-tools">
          <button type="button" class="dz-icon-btn" id="dz-hub-fs">${immersive.isActive() ? '✕' : '⛶'}</button>
          <button type="button" class="dz-icon-btn" id="dz-hub-lobby">🏛️</button>
        </div>
      </div>

      <div class="dz-ante-bar">
        <span class="dz-ante-lbl">共用底注</span>
        <div class="dz-ante-chips">
          ${ANTES.map((amt) => `<button type="button" class="dz-ante-btn ${selAnte === amt ? 'active' : ''}" data-dz-ante="${amt}">$${fmt(amt)}</button>`).join('')}
        </div>
      </div>

      <div class="dz-hub-grid">
        ${MODES.map((m) => `
          <div class="dz-mode-card">
            <div class="dz-mc-top">
              <span class="dz-mc-icon">${m.icon}</span>
              <span class="dz-mc-tag">${m.tag}</span>
            </div>
            <div class="dz-mc-title">${m.title}</div>
            <div class="dz-mc-desc">${m.desc}</div>
            <div class="dz-mc-actions">
              <button type="button" class="dz-mc-btn solo" data-dz-solo="${m.id}">🤖 單人</button>
              <button type="button" class="dz-mc-btn pvp" data-dz-pvp="${m.pvpId}">⚔️ 連線</button>
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  `;

  containerRef.querySelector('#dz-hub-fs')?.addEventListener('click', () => {
    audio.btn();
    immersive.toggle();
    const btn = containerRef?.querySelector('#dz-hub-fs');
    if (btn) btn.textContent = immersive.isActive() ? '✕' : '⛶';
  });
  containerRef.querySelector('#dz-hub-lobby')?.addEventListener('click', () => {
    audio.btn();
    navigateFn?.('lobby');
  });
  containerRef.querySelectorAll('[data-dz-ante]').forEach((b) => {
    b.addEventListener('click', () => {
      audio.btn();
      selAnte = Number(b.dataset.dzAnte);
      renderHub();
    });
  });
  containerRef.querySelectorAll('[data-dz-solo]').forEach((b) => {
    b.addEventListener('click', () => {
      audio.diceCupShake();
      launchSolo(b.dataset.dzSolo);
    });
  });
  containerRef.querySelectorAll('[data-dz-pvp]').forEach((b) => {
    b.addEventListener('click', () => {
      audio.btn();
      setPendingPvpPreset({ category: 'dice', gameId: b.dataset.dzPvp, ante: selAnte });
      navigateFn?.('pvp');
    });
  });
}

export function mount(container, { navigate } = {}) {
  containerRef = container;
  navigateFn = navigate;
  renderHub();
}

export function unmount() {
  stopActive();
  containerRef = null;
  navigateFn = null;
}
