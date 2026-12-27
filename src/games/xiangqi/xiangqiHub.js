import { audio } from '../../core/audio.js';
import { immersive } from '../../core/immersive.js';
import { fmt } from '../../core/ui.js';
import { setPendingPvpPreset } from '../pvpLobby.js';
import { mountClassicXiangqi } from './classicXiangqi.js';
import { mountBanqi } from './banqi.js';
import { mountXiangqiMahjong } from './xiangqiMahjong.js';
import { mountJieqi } from './jieqi.js';
import { mountEndgamePuzzle, loadClearedPuzzles } from './endgamePuzzle.js';
import { mountXiangqiShowdown } from './xiangqiShowdown.js';

const ANTES = [100, 500, 1000, 3000];

const MODES = [
  {
    id: 'classic',
    pvpId: 'xiangqi_classic',
    icon: '♟️',
    tag: '2 人經典',
    title: '標準大盤象棋',
    desc: '9×10 完整規則、3 檔 AI、將軍警告與悔棋'
  },
  {
    id: 'banqi',
    pvpId: 'xiangqi_banqi',
    icon: '🎴',
    tag: '2 人半盤',
    title: '台灣暗棋',
    desc: '4×8 翻棋、兵吃帥、炮飛吃、連吃與 50 步判和'
  },
  {
    id: 'mahjong',
    pvpId: 'xiangqi_mahjong',
    icon: '🀄',
    tag: '4 人補 AI',
    title: '象棋麻將',
    desc: '32 顆洗牌摸打、吃碰胡、將帥領軍與五兵合縱'
  },
  {
    id: 'jieqi',
    pvpId: 'xiangqi_jieqi',
    icon: '🎭',
    tag: '2 人盲棋',
    title: '揭棋・盲棋大盤',
    desc: '首步依位走子落子翻開，暗子吃子揭曉驚喜'
  },
  {
    id: 'puzzle',
    pvpId: null,
    icon: '🧩',
    tag: '10 關殘局',
    title: '江湖殘局挑戰',
    desc: '馬後炮、鐵門栓、雙車錯等 10 關絕殺領獎'
  },
  {
    id: 'showdown',
    pvpId: 'xiangqi_showdown',
    icon: '⚡',
    tag: '2～4 人極速',
    title: '象棋三張比大',
    desc: '看牌跟注加注棄牌，將帥至尊 30 秒爽快開牌'
  }
];

let containerRef = null;
let navigateFn = null;
let selAnte = 500;
let activeCtrl = null;
let inGame = false;

function stopActive() {
  if (activeCtrl) {
    try { activeCtrl.unmount?.(); } catch {}
    activeCtrl = null;
  }
  inGame = false;
}

function launchSolo(modeId) {
  if (!containerRef) return;
  stopActive();
  inGame = true;
  const onBack = () => {
    stopActive();
    renderHub();
  };
  if (modeId === 'classic') activeCtrl = mountClassicXiangqi(containerRef, { mode: 'solo', ante: selAnte, onBack });
  else if (modeId === 'banqi') activeCtrl = mountBanqi(containerRef, { mode: 'solo', ante: selAnte, onBack });
  else if (modeId === 'mahjong') activeCtrl = mountXiangqiMahjong(containerRef, { mode: 'solo', ante: selAnte, onBack });
  else if (modeId === 'jieqi') activeCtrl = mountJieqi(containerRef, { mode: 'solo', ante: selAnte, onBack });
  else if (modeId === 'puzzle') activeCtrl = mountEndgamePuzzle(containerRef, { onBack });
  else if (modeId === 'showdown') activeCtrl = mountXiangqiShowdown(containerRef, { mode: 'solo', ante: selAnte, onBack });
}

function renderHub() {
  if (!containerRef) return;
  const clearedCnt = Object.values(loadClearedPuzzles()).filter(Boolean).length;

  containerRef.innerHTML = `
    <div class="xq-hub-wrap">
      <div class="xq-hub-head">
        <div>
          <div class="xq-hub-title">🏮 象棋專區</div>
          <div class="xq-hub-sub">東方胡桃木紋 · 6 大玩法 · 單人打 AI / 連線開房</div>
        </div>
        <div class="xq-hub-tools">
          <button type="button" class="xq-btn-sm" id="xq-hub-fs">${immersive.isActive() ? '✕' : '⛶'}</button>
          <button type="button" class="xq-btn-sm" id="xq-hub-lobby">🏛️</button>
        </div>
      </div>

      <div class="xq-ante-bar">
        <span class="xq-ante-lbl">共用底注</span>
        <div class="xq-ante-chips">
          ${ANTES.map((amt) => `<button type="button" class="xq-ante-btn ${selAnte === amt ? 'active' : ''}" data-ante="${amt}">$${fmt(amt)}</button>`).join('')}
        </div>
      </div>

      <div class="xq-hub-grid">
        ${MODES.map((m) => `
          <div class="xq-mode-card">
            <div class="xq-mc-top">
              <span class="xq-mc-icon">${m.icon}</span>
              <span class="xq-mc-tag">${m.id === 'puzzle' ? `已破 ${clearedCnt}/10` : m.tag}</span>
            </div>
            <div class="xq-mc-title">${m.title}</div>
            <div class="xq-mc-desc">${m.desc}</div>
            <div class="xq-mc-actions">
              ${m.pvpId ? `
                <button type="button" class="xq-mc-btn solo" data-solo="${m.id}">🤖 單人</button>
                <button type="button" class="xq-mc-btn pvp" data-pvp="${m.pvpId}">⚔️ 連線</button>
              ` : `
                <button type="button" class="xq-mc-btn pvp full" data-solo="puzzle">🧩 開始闖關 (${clearedCnt}/10)</button>
              `}
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  `;

  containerRef.querySelector('#xq-hub-fs')?.addEventListener('click', () => {
    audio.btn();
    immersive.toggle();
    const btn = containerRef?.querySelector('#xq-hub-fs');
    if (btn) btn.textContent = immersive.isActive() ? '✕' : '⛶';
  });
  containerRef.querySelector('#xq-hub-lobby')?.addEventListener('click', () => {
    audio.btn();
    navigateFn?.('lobby');
  });
  containerRef.querySelectorAll('[data-ante]').forEach((b) => {
    b.addEventListener('click', () => {
      audio.btn();
      selAnte = Number(b.dataset.ante);
      renderHub();
    });
  });
  containerRef.querySelectorAll('[data-solo]').forEach((b) => {
    b.addEventListener('click', () => {
      audio.chessClack();
      launchSolo(b.dataset.solo);
    });
  });
  containerRef.querySelectorAll('[data-pvp]').forEach((b) => {
    b.addEventListener('click', () => {
      audio.btn();
      setPendingPvpPreset({ category: 'xiangqi', gameId: b.dataset.pvp, ante: selAnte });
      navigateFn?.('pvp');
    });
  });
}

export function mount(container, { navigate } = {}) {
  containerRef = container;
  navigateFn = navigate;
  inGame = false;
  renderHub();
}

export function unmount() {
  stopActive();
  containerRef = null;
}
