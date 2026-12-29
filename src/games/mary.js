import { wallet } from '../core/wallet.js';
import { audio } from '../core/audio.js';
import { fx } from '../core/fx.js';
import { pachinkoFX } from '../core/pachinkoFX.js';
import { lcdStage } from '../core/lcdStage.js';
import { burstConfig } from '../core/burstConfig.js';
import { onlineService } from '../core/onlineService.js';
import { recordGameRound } from '../core/gameHistory.js';
import { openGameHistoryModal } from '../ui/historyModal.js';
import {
  DEFAULT_AI_BANKROLL,
  pickOpponents,
  simulateTournamentRound
} from '../core/aiRoster.js';
import { openUnifiedSetupModal, renderAiStripBar } from '../components/tableSetupModal.js';
import { createTimers, fmt, showToast } from '../core/ui.js';

const BET_UNIT = 100;

// 8 種可押注圖案（4x2 鍵盤）
const BET_ITEMS = [
  { id: 'bar', name: 'BAR', icon: '🎰', mult: 100, label: '100/50x' },
  { id: '77', name: '77', icon: '7️⃣', mult: 40, label: '40x' },
  { id: 'star', name: '雙星', icon: '⭐', mult: 30, label: '30x' },
  { id: 'melon', name: '西瓜', icon: '🍉', mult: 20, label: '20x' },
  { id: 'bell', name: '鈴鐺', icon: '🔔', mult: 15, label: '15x' },
  { id: 'mango', name: '芒果', icon: '🥭', mult: 10, label: '10x' },
  { id: 'orange', name: '橘子', icon: '🍊', mult: 10, label: '10x' },
  { id: 'apple', name: '蘋果', icon: '🍎', mult: 5, label: '5x' }
];

// 7x7 外圈 24 格順時針座標 (row, col) 1-based
const RING_COORDS = [
  [1, 1], [1, 2], [1, 3], [1, 4], [1, 5], [1, 6], [1, 7],
  [2, 7], [3, 7], [4, 7], [5, 7], [6, 7],
  [7, 7], [7, 6], [7, 5], [7, 4], [7, 3], [7, 2], [7, 1],
  [6, 1], [5, 1], [4, 1], [3, 1], [2, 1]
];

// 24 格內容（左右兩格 index 9 與 21 為 LUCK）
const CELLS = [
  { id: 'orange', icon: '🍊', mult: 10 },
  { id: 'bell', icon: '🔔', mult: 15 },
  { id: 'bar', icon: 'BAR', mult: 50, special: 'bar' },
  { id: 'bar', icon: '👑', mult: 100, special: 'bar' },
  { id: 'apple', icon: '🍎', mult: 5 },
  { id: 'apple', icon: '🍎', mult: 3 },
  { id: 'mango', icon: '🥭', mult: 10 },
  { id: 'melon', icon: '🍉', mult: 20 },
  { id: 'melon', icon: '🍉', mult: 3 },
  { id: 'luck', icon: '🍀', mult: 0, label: 'LUCK', special: 'luck' },
  { id: 'apple', icon: '🍎', mult: 5 },
  { id: 'orange', icon: '🍊', mult: 3 },
  { id: 'orange', icon: '🍊', mult: 10 },
  { id: 'bell', icon: '🔔', mult: 15 },
  { id: '77', icon: '7️⃣', mult: 40 },
  { id: '77', icon: '7️⃣', mult: 3 },
  { id: 'apple', icon: '🍎', mult: 5 },
  { id: 'mango', icon: '🥭', mult: 3 },
  { id: 'mango', icon: '🥭', mult: 10 },
  { id: 'star', icon: '⭐', mult: 30 },
  { id: 'star', icon: '⭐', mult: 3 },
  { id: 'luck', icon: '🍀', mult: 0, label: 'LUCK', special: 'luck' },
  { id: 'apple', icon: '🍎', mult: 5 },
  { id: 'bell', icon: '🔔', mult: 3 }
];

let timers = null;
let containerRef = null;
let mountToken = 0;
let tournamentCtx = null;
let savedMaryCfg = null;
let state = {
  configured: false,
  playerCount: 1,
  aiInitCash: DEFAULT_AI_BANKROLL,
  rosterOffset: 0,
  tableAis: [],
  ante: 100,
  tableShake: false,
  allBankrupt: false,
  clearBonus: 0,
  bets: Object.fromEntries(BET_ITEMS.map((i) => [i.id, 0])),
  lastBets: Object.fromEntries(BET_ITEMS.map((i) => [i.id, 0])),
  activeIdx: 0,
  bonusHits: new Set(),
  spinning: false,
  winPool: 0,
  hiloNumber: '--',
  hiloStreak: 0,
  hiloBusy: false,
  message: '押注水果後按 ▶️ 開始跑燈！'
};

function openMarySettings() {
  audio.btn();
  openUnifiedSetupModal(containerRef, {
    title: '🍎 懷舊小瑪莉・對戰設定',
    subtitle: '可選 1 人單機，或 2～4 人籌碼淘汰錦標賽！',
    allowSolo: true,
    playerCount: state.playerCount,
    aiInitCash: state.aiInitCash,
    bet: state.ante,
    betOptions: [100, 500, 1000],
    betLabel: 'AI 同步單注',
    ctaLabel: '🍎 確認進場',
    showCancel: state.configured
  }, ({ playerCount, aiInitCash, bet }) => {
    state.configured = true;
    state.playerCount = playerCount;
    state.aiInitCash = aiInitCash;
    state.ante = bet;
    state.allBankrupt = false;
    state.clearBonus = 0;
    state.tableShake = false;
    state.rosterOffset += 1;
    state.tableAis = playerCount >= 2 ? pickOpponents(playerCount - 1, aiInitCash, state.rosterOffset) : [];
    render();
  });
}

function totalBetAmount(bets = state.bets) {
  return Object.values(bets).reduce((sum, n) => sum + n, 0) * BET_UNIT;
}

function collectWin() {
  if (state.winPool <= 0) return;
  const gain = state.winPool;
  state.winPool = 0;
  state.hiloStreak = 0;
  pachinkoFX.clearAura();
  wallet.credit(gain);
  audio.win();
  fx.coinBurst(16);
  showToast(`已收取 +${fmt(gain)} 籌碼進錢包！`, 'win');
  state.message = `💰 已入袋 +${fmt(gain)}！歡迎再戰。`;
  render();
}

function render() {
  if (!containerRef) return;
  const credit = wallet.getBalance();
  const canGamble = state.winPool > 0 && !state.spinning && !state.hiloBusy;
  const locked = state.spinning || state.hiloBusy;

  const cellsHtml = CELLS.map((cell, idx) => {
    const [r, c] = RING_COORDS[idx];
    const cls = [
      'mary-cell',
      cell.special || '',
      state.activeIdx === idx ? 'active' : '',
      state.bonusHits.has(idx) ? 'bonus-hit' : ''
    ].filter(Boolean).join(' ');
    const multText = cell.special === 'luck' ? 'LUCK' : `${cell.mult}x`;
    const iconStyle = cell.icon === 'BAR' ? 'font-size:10px;font-weight:900;color:#ffe99c;' : '';
    return `
      <div class="${cls}" data-idx="${idx}" style="grid-row:${r};grid-column:${c};">
        <span class="mary-cell-icon" style="${iconStyle}">${cell.icon}</span>
        <span class="mary-cell-mult">${multText}</span>
      </div>
    `;
  }).join('');

  containerRef.innerHTML = `
    <div class="game-screen mary-screen ${state.tableShake ? 'table-shake' : ''}">
      ${renderAiStripBar(state.tableAis, { settingsBtnId: 'mary-cfg-btn', historyBtnId: 'mary-hist-btn', soloLabel: '單人小瑪莉', showDeltas: !state.spinning })}
      <div class="mary-board" id="mary-board">
        ${cellsHtml}
        <div class="mary-center">
          <div class="mary-led-row">
            <div class="mary-led-box">
              <div class="mary-led-label">WIN 獎金</div>
              <div class="mary-led-num ${state.winPool > 0 ? 'blink' : ''}">${fmt(state.winPool)}</div>
            </div>
            <div class="mary-led-box">
              <div class="mary-led-label">CREDIT 籌碼</div>
              <div class="mary-led-num">${fmt(credit)}</div>
            </div>
          </div>

          <div class="mary-hilo-display">
            <div class="mary-led-label">比倍開獎號碼 (1–13)</div>
            <div class="mary-hilo-num" id="mary-hilo-num">${state.hiloNumber}</div>
          </div>

          <div class="mary-center-msg">${state.message}</div>
        </div>
      </div>

      ${canGamble ? `
        <div class="mary-gamble-bar">
          <button type="button" class="btn-dark" id="mary-lo-btn">🎲 猜小(1-6)</button>
          <button type="button" class="btn-gold" id="mary-collect-btn">💰 得分 +${fmt(state.winPool)}</button>
          <button type="button" class="btn-crimson" id="mary-hi-btn">🎲 猜大(8-13)</button>
        </div>
      ` : ''}

      <div class="mary-keypad">
        ${BET_ITEMS.map((item) => {
          const units = state.bets[item.id] || 0;
          return `
            <button type="button" class="mary-bet-btn ${units > 0 ? 'has-bet' : ''}" data-item="${item.id}" ${locked ? 'disabled' : ''}>
              ${units > 0 ? `<span class="mary-bet-val">${units}</span>` : ''}
              <span class="mary-bet-icon">${item.icon}</span>
              <span class="mary-bet-meta">${item.name} ${item.label}</span>
            </button>
          `;
        }).join('')}
      </div>

      <div class="mary-actions">
        <button type="button" class="btn-dark" id="mary-repeat-btn" ${locked ? 'disabled' : ''}>🔁 續押</button>
        <button type="button" class="btn-dark" id="mary-all-btn" ${locked ? 'disabled' : ''}>➕ 全+1</button>
        <button type="button" class="btn-dark" id="mary-clear-btn" ${locked ? 'disabled' : ''}>🧹 清除</button>
        <button type="button" class="btn-gold" id="mary-start-btn" ${locked ? 'disabled' : ''}>▶️ 開始 (${fmt(totalBetAmount())})</button>
      </div>
    </div>
  `;

  bindEvents();
}

function bindEvents() {
  if (!containerRef) return;

  containerRef.querySelector('#mary-cfg-btn')?.addEventListener('click', openMarySettings);
  containerRef.querySelector('#mary-hist-btn')?.addEventListener('click', () => {
    audio.btn();
    openGameHistoryModal(document.querySelector('#app-shell') || containerRef, { gameId: 'mary' });
  });

  containerRef.querySelectorAll('.mary-bet-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.spinning || state.hiloBusy) return;
      if (state.winPool > 0) collectWin();
      const id = btn.dataset.item;
      const currentTotal = totalBetAmount();
      if (currentTotal + BET_UNIT > wallet.getBalance()) {
        showToast('籌碼不足以繼續加押！', 'error');
        audio.lose();
        return;
      }
      state.bets[id] = Math.min(99, (state.bets[id] || 0) + 1);
      audio.chip();
      render();
    });
  });

  containerRef.querySelector('#mary-repeat-btn')?.addEventListener('click', () => {
    if (state.spinning || state.hiloBusy) return;
    if (state.winPool > 0) collectWin();
    const lastTotal = totalBetAmount(state.lastBets);
    if (lastTotal <= 0) {
      showToast('尚無上一局押注紀錄！', 'info');
      return;
    }
    if (lastTotal > wallet.getBalance()) {
      showToast('籌碼不足以續押！', 'error');
      audio.lose();
      return;
    }
    state.bets = { ...state.lastBets };
    audio.chip();
    render();
  });

  containerRef.querySelector('#mary-all-btn')?.addEventListener('click', () => {
    if (state.spinning || state.hiloBusy) return;
    if (state.winPool > 0) collectWin();
    const needed = totalBetAmount() + BET_ITEMS.length * BET_UNIT;
    if (needed > wallet.getBalance()) {
      showToast('籌碼不足以全押 +1！', 'error');
      audio.lose();
      return;
    }
    for (const item of BET_ITEMS) {
      state.bets[item.id] = Math.min(99, (state.bets[item.id] || 0) + 1);
    }
    audio.chip();
    render();
  });

  containerRef.querySelector('#mary-clear-btn')?.addEventListener('click', () => {
    if (state.spinning || state.hiloBusy) return;
    state.bets = Object.fromEntries(BET_ITEMS.map((i) => [i.id, 0]));
    audio.btn();
    render();
  });

  containerRef.querySelector('#mary-start-btn')?.addEventListener('click', () => {
    if (state.spinning || state.hiloBusy) return;
    if (state.winPool > 0) collectWin();
    startSpin();
  });

  containerRef.querySelector('#mary-collect-btn')?.addEventListener('click', collectWin);
  containerRef.querySelector('#mary-lo-btn')?.addEventListener('click', () => playHiLo('lo'));
  containerRef.querySelector('#mary-hi-btn')?.addEventListener('click', () => playHiLo('hi'));
}

function updateActiveVisual(idx) {
  if (!containerRef) return;
  containerRef.querySelectorAll('.mary-cell.active').forEach((el) => el.classList.remove('active'));
  const target = containerRef.querySelector(`.mary-cell[data-idx="${idx}"]`);
  target?.classList.add('active');
}

function startSpin() {
  if (tournamentCtx) {
    if (tournamentCtx.getSpinsLeft() <= 0) {
      state.message = '🏁 10 轉已完成！等待其他玩家結算…';
      render();
      tournamentCtx.markDone();
      return;
    }
    if (totalBetAmount() <= 0) {
      state.bets = { bar: 100, seven: 100, star: 100, melon: 100 };
    }
    tournamentCtx.consumeSpin();
  }
  const betSum = totalBetAmount();
  if (betSum <= 0) {
    showToast('請先點擊水果鍵盤押注！', 'info');
    return;
  }
  if (!tournamentCtx && !wallet.debit(betSum)) {
    showToast('籌碼不足！餘額低於 500 可領取救濟金。', 'error');
    audio.lose();
    return;
  }

  state.lastBets = { ...state.bets };
  state.spinning = true;
  state.bonusHits = new Set();
  state.hiloNumber = '--';
  state.hiloStreak = 0;
  state.message = '跑燈加速衝刺中...';
  audio.btn();
  render();

  let targetIdx = Math.floor(Math.random() * 24);
  if (burstConfig.getState().globalJackpotRate > 1.0 && Math.random() < burstConfig.scaleProbability(0.10, 0.32)) {
    const hotIdxs = [2, 3, 9, 14, 21]; // BAR / 77 / LUCK
    targetIdx = hotIdxs[Math.floor(Math.random() * hotIdxs.length)];
  }
  const fullLaps = 2 + Math.floor(Math.random() * 2);
  const totalSteps = fullLaps * 24 + ((targetIdx - state.activeIdx + 24) % 24);
  let step = 0;

  const advance = () => {
    if (!containerRef) return;
    step += 1;
    state.activeIdx = (state.activeIdx + 1) % 24;
    updateActiveVisual(state.activeIdx);
    audio.maryTick(step);

    if (step >= totalSteps) {
      handleLanding(state.activeIdx);
      return;
    }

    const remain = totalSteps - step;
    let delay = 48;
    if (remain <= 3) delay = 260;
    else if (remain <= 6) delay = 160;
    else if (remain <= 10) delay = 98;
    else if (step <= 4) delay = 110;
    timers.setTimeout(advance, delay);
  };

  timers.setTimeout(advance, 80);
}

function calcCellPayout(idx) {
  const cell = CELLS[idx];
  if (cell.special === 'luck') return 0;
  const units = state.bets[cell.id] || 0;
  return units * BET_UNIT * cell.mult;
}

async function handleLanding(idx) {
  const cell = CELLS[idx];
  const myToken = mountToken;

  if (cell.special === 'luck') {
    const isTrain = Math.random() < 0.45;
    pachinkoFX.setAura('red', 2600);
    await lcdStage.showPopup({
      state: isTrain ? 'fever' : 'reach',
      title: isTrain ? '開火車!' : 'LUCK!',
      subtitle: isTrain ? '🚂 三連燈激熱發動!!' : '🍀 幸運送燈演出中!!',
      duration: 1200
    });
    if (!containerRef || myToken !== mountToken) return;
    const cRes = await pachinkoFX.playCutin({
      text: isTrain ? '🚂 激熱・開火車!!' : '🔥 激熱 GEKIATSU!!',
      sub: 'LUCK 幸運連鎖燈啟動！',
      tier: 'red',
      imageKey: 'gekiatsu',
      pato: true
    });
    if (cRes.aborted || !containerRef || myToken !== mountToken) return;

    audio.kyuin();
    const yRes = await pachinkoFX.playYakumono({
      title: isTrain ? '開火車三連燈!!' : '幸運送燈!!',
      subtitle: '帕托燈激熱連鎖大放送',
      tier: 'gold'
    });
    if (yRes.aborted || !containerRef || myToken !== mountToken) return;

    audio.maryLuck();
    if (isTrain) {
      const start = Math.floor(Math.random() * 24);
      const hitIndices = [start, (start + 1) % 24, (start + 2) % 24].filter((i) => CELLS[i].special !== 'luck');
      state.message = '🚂 LUCK 觸發！開火車三連燈！';
      showToast('🚂 開火車三連燈！', 'gold');
      hitIndices.forEach((h) => state.bonusHits.add(h));
      let won = 0;
      hitIndices.forEach((h) => { won += calcCellPayout(h); });
      state.spinning = false;
      fx.goldenRain(42);
      finishWin(won, `🚂 火車三連燈中 ${fmt(won)}！`, true);
    } else {
      const extraCount = 2 + Math.floor(Math.random() * 2); // 2~3 顆燈
      const pool = CELLS.map((_, i) => i).filter((i) => CELLS[i].special !== 'luck');
      const picks = [];
      while (picks.length < extraCount && pool.length) {
        const r = Math.floor(Math.random() * pool.length);
        picks.push(pool.splice(r, 1)[0]);
      }
      state.message = `🍀 LUCK 送你 ${extraCount} 顆幸運燈！`;
      showToast(`🍀 送 ${extraCount} 顆燈！`, 'gold');
      let won = 0;
      picks.forEach((p) => {
        state.bonusHits.add(p);
        won += calcCellPayout(p);
      });
      state.spinning = false;
      fx.goldenRain(36);
      finishWin(won, `🍀 幸運送燈中 ${fmt(won)}！`, true);
    }
    return;
  }

  state.spinning = false;
  const won = calcCellPayout(idx);
  const isSpecial = cell.special === 'bar' || cell.id === '77';
  finishWin(won, won > 0 ? `🎉 停中 ${cell.icon} ${cell.mult}x！WIN ${fmt(won)}` : `停中 ${cell.icon}，沒押到真可惜！`, isSpecial);
}

function finishWin(won, msg, allowBurst = false) {
  let finalWon = won;
  let burstMult = 1;
  if (won > 0 && allowBurst && Math.random() < burstConfig.scaleProbability(0.45, 0.90)) {
    burstMult = burstConfig.rollBurstMultiplier(8);
    finalWon = Math.round(won * burstMult);
    audio.burstAlertSlam();
    const board = containerRef?.querySelector('#mary-board');
    board?.classList.add('burst-glow');
    timers?.setTimeout(() => board?.classList.remove('burst-glow'), 1600);
    showToast(`🔥 爆倍率加碼 ×${burstMult}！！派彩升級為 ${fmt(finalWon)}`, 'gold');
  }
  if (finalWon > 0) {
    if (tournamentCtx) {
      tournamentCtx.addScore(finalWon, finalWon >= 800 ? `🍒 ${onlineService.getState().profile.nickname} 小瑪莉爆分 +${fmt(finalWon)}！` : '');
      state.winPool = 0;
      state.message = `${msg}${burstMult > 1 ? ` 🔥×${burstMult}` : ''}（競賽計分 +${fmt(finalWon)}！）`;
    } else {
      state.winPool = finalWon;
      if (finalWon >= 1000) {
        onlineService.publishAnnouncement({
          game: '懷舊小瑪莉',
          amount: finalWon,
          text: `🍎 恭喜【${onlineService.getState().profile.nickname}】在【懷舊小瑪莉】${burstMult > 1 ? `爆倍率 ×${burstMult}，` : ''}贏得 +${fmt(finalWon)} 籌碼！`
        });
      }
      state.message = `${msg}${burstMult > 1 ? ` 🔥×${burstMult}` : ''}（可猜大小 ×2 或按得分）`;
    }
    if (finalWon >= 3000) {
      audio.bigWin();
      fx.showBigWin(burstMult > 1 ? `BURST ×${burstMult}!` : 'JACKPOT!', finalWon);
    } else {
      audio.win();
      fx.coinBurst(18);
    }
  } else {
    state.message = msg;
    audio.lose();
  }

  const lastBetSum = Object.values(state.lastBets || {}).reduce((a, b) => a + (Number(b) || 0), 0);
  const landed = CELLS[state.activeIdx] || {};
  recordGameRound({
    gameId: 'mary',
    mode: tournamentCtx ? '錦標賽' : '單人',
    bet: tournamentCtx ? 0 : lastBetSum,
    payout: finalWon,
    net: finalWon - (tournamentCtx ? 0 : lastBetSum),
    resultBadge: finalWon > 0 ? (burstMult > 1 ? `爆倍率 ×${burstMult}!` : (finalWon >= lastBetSum * 5 ? '大獎中獎!' : '跑燈中獎')) : '未押中',
    detailText: `${msg}${burstMult > 1 ? `（爆倍率 ×${burstMult}）` : ''}`,
    visualData: landed.icon ? { type: 'icons', items: [landed.icon] } : null,
    isWin: finalWon > 0,
    isBigWin: allowBurst || finalWon >= Math.max(1000, lastBetSum * 5)
  });
  if (state.tableAis.length > 0 && !state.allBankrupt) {
    const tRes = simulateTournamentRound(state.tableAis, state.ante, Math.min(100, state.ante));
    if (tRes.newlyBankrupt.length > 0) {
      state.tableShake = true;
      audio.bankruptStamp();
      timers.setTimeout(() => {
        state.tableShake = false;
        containerRef?.querySelector('.mary-screen')?.classList.remove('table-shake');
      }, 420);
      showToast(`💸 ${tRes.newlyBankrupt.map((a) => `${a.icon}${a.name}`).join('、')} 破產淘汰！`, 'gold');
    }
    if (tRes.allBankrupt) {
      state.allBankrupt = true;
      state.clearBonus = state.ante * 5;
      wallet.credit(state.clearBonus);
      audio.tableClearFanfare();
      fx.goldenRain(45);
      lcdStage.showPopup({
        state: 'win',
        title: '🏆 小瑪莉霸主!',
        subtitle: `全場 AI 破產・額外獎金 +$${fmt(state.clearBonus)}`,
        payout: state.clearBonus,
        duration: 2100
      });
      state.message = `🏆 清桌大獲全勝！獎金 +$${fmt(state.clearBonus)}！`;
    }
  }
  if (tournamentCtx && tournamentCtx.getSpinsLeft() <= 0) {
    state.message = '🏁 10 轉已完成！等待其他玩家結算…';
    tournamentCtx.markDone();
  }
  render();
}

async function playHiLo(choice) {
  if (state.winPool <= 0 || state.spinning || state.hiloBusy) return;
  const myToken = mountToken;
  state.hiloBusy = true;

  if (state.hiloStreak >= 2) {
    pachinkoFX.setAura('rainbow', 2600);
    const pRes = await pachinkoFX.promptPush({
      label: '一擊翻倍!!',
      sub: `比倍已連贏 ${state.hiloStreak} 次・彩虹獎金再 ×2！`,
      tier: 'rainbow',
      timeoutMs: 3000
    });
    if (pRes.aborted || !containerRef || myToken !== mountToken) {
      state.hiloBusy = false;
      return;
    }
  } else {
    audio.btn();
  }
  render();

  let ticks = 0;
  const spinNum = () => {
    if (!containerRef || myToken !== mountToken) return;
    ticks += 1;
    const temp = 1 + Math.floor(Math.random() * 13);
    const numEl = containerRef.querySelector('#mary-hilo-num');
    if (numEl) numEl.textContent = String(temp).padStart(2, '0');
    audio.maryTick(ticks);

    if (ticks < 10) {
      timers.setTimeout(spinNum, 65);
      return;
    }

    const result = 1 + Math.floor(Math.random() * 13);
    state.hiloNumber = String(result).padStart(2, '0');
    state.hiloBusy = false;

    const isWin = (choice === 'lo' && result >= 1 && result <= 6) ||
                  (choice === 'hi' && result >= 8 && result <= 13);

    if (isWin) {
      state.winPool *= 2;
      state.hiloStreak += 1;
      if (state.hiloStreak >= 2) {
        pachinkoFX.setAura('rainbow', 2200);
        audio.kyuin();
        audio.coinCascade(1200);
        fx.goldenRain(40);
      } else {
        audio.bigWin();
        fx.coinBurst(22);
      }
      state.message = `開出 ${result}！連贏 ${state.hiloStreak} 次，獎金翻倍為 ${fmt(state.winPool)}！`;
      showToast(`比倍成功！獎金 ×2 → ${fmt(state.winPool)}`, 'gold');
    } else {
      state.winPool = 0;
      state.hiloStreak = 0;
      pachinkoFX.clearAura();
      audio.lose();
      state.message = result === 7 ? '開出幸運 7（莊家通殺），獎金歸零！' : `開出 ${result}！猜錯了，獎金歸零。`;
      showToast(result === 7 ? '開 7 通殺！比倍歸零' : '比倍失敗！', 'error');
    }
    render();
  };

  spinNum();
}

export function mount(container, opts = {}) {
  containerRef = container;
  mountToken += 1;
  timers = createTimers();
  tournamentCtx = opts?.tournament || null;
  if (tournamentCtx) {
    savedMaryCfg = {
      configured: state.configured,
      playerCount: state.playerCount,
      bets: { ...state.bets },
      winPool: state.winPool,
      tableAis: state.tableAis
    };
    state.configured = true;
    state.playerCount = 1;
    state.tableAis = [];
    state.bets = { bar: 100, seven: 100, star: 100, melon: 100 };
    state.winPool = 0;
  }
  state.spinning = false;
  state.hiloBusy = false;
  render();
  if (!state.configured) {
    openMarySettings();
  }
}

export function unmount() {
  mountToken += 1;
  if (!tournamentCtx && state.winPool > 0) {
    wallet.credit(state.winPool);
    state.winPool = 0;
  }
  if (tournamentCtx && savedMaryCfg) {
    Object.assign(state, savedMaryCfg);
    savedMaryCfg = null;
  }
  tournamentCtx = null;
  state.hiloStreak = 0;
  state.spinning = false;
  state.hiloBusy = false;
  pachinkoFX.clearAll();
  timers?.clearAll();
  timers = null;
  containerRef = null;
}
