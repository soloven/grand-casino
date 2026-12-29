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

const COLS = 3;
const ROWS = 3;
const CELL_H = 54;
const BET_OPTIONS = [100, 500, 1000];

const SYMBOLS = {
  seven: { id: 'seven', label: '紅七', icon: '7️⃣', pay3: 25, html: '7️⃣' },
  bar: { id: 'bar', label: 'BAR', icon: 'BAR', pay3: 15, html: '<span class="sym-bar">BAR</span>' },
  dumpling: { id: 'dumpling', label: '金元寶餃子', icon: '🥟', pay3: 10, scatter: true, html: '🥟' },
  wild: { id: 'wild', label: 'Wild 百搭', icon: '🃏', pay3: 30, html: '🃏' },
  bell: { id: 'bell', label: '鈴鐺', icon: '🔔', pay3: 6, html: '🔔' },
  melon: { id: 'melon', label: '西瓜', icon: '🍉', pay3: 4, html: '🍉' },
  cherry: { id: 'cherry', label: '櫻桃', icon: '🍒', pay3: 2.5, html: '🍒' }
};

// 3 條經典 14 格循環實體滾輪帶
const REEL_STRIPS = [
  ['cherry', 'bell', 'seven', 'melon', 'dumpling', 'cherry', 'bar', 'bell', 'wild', 'melon', 'cherry', 'dumpling', 'bell', 'melon'],
  ['melon', 'cherry', 'bar', 'bell', 'dumpling', 'melon', 'seven', 'cherry', 'bell', 'wild', 'melon', 'cherry', 'dumpling', 'bar'],
  ['bell', 'melon', 'cherry', 'dumpling', 'bar', 'bell', 'wild', 'cherry', 'seven', 'melon', 'bell', 'dumpling', 'cherry', 'melon']
];
const STRIP_LEN = REEL_STRIPS[0].length;
const LOOP_PX = STRIP_LEN * CELL_H;

// 5 條經典連線（上橫、中橫、下橫、左上→右下、左下→右上）
const PAYLINES = [
  { rows: [0, 0, 0], y: [27, 27, 27], name: '上橫線' },
  { rows: [1, 1, 1], y: [81, 81, 81], name: '中橫線' },
  { rows: [2, 2, 2], y: [135, 135, 135], name: '下橫線' },
  { rows: [0, 1, 2], y: [27, 81, 135], name: '斜線 ↘' },
  { rows: [2, 1, 0], y: [135, 81, 27], name: '斜線 ↗' }
];
const LINE_X = [50, 150, 250];

let timers = null;
let containerRef = null;
let lcdCtrl = null;
let mountToken = 0;
let activeHb = null;
let spinRafId = 0;
let lastFrameTs = 0;
let tournamentCtx = null;
let savedSlotCfg = null;

// 3 軸滾輪物理狀態
const drums = Array.from({ length: COLS }, (_, c) => ({
  col: c,
  offset: c * 2 * CELL_H, // 捲動像素偏移（向下捲動即數值遞減 mod LOOP_PX）
  speed: 0,               // px/s
  mode: 'idle',           // 'idle' | 'spinning' | 'braking' | 'bounce'
  stopTargetOffset: 0,
  autoStopAt: 0,
  bounceStart: 0,
  bounceBase: 0,
  reachSlow: false
}));

let state = {
  configured: false,
  playerCount: 1,
  aiInitCash: DEFAULT_AI_BANKROLL,
  rosterOffset: 0,
  tableAis: [],
  allBankrupt: false,
  clearBonus: 0,
  bet: 100,
  spinning: false,
  auto: false,
  freeSpins: 0,
  feverTotal: 0,
  winLines: [],       // array of PAYLINES indices
  winCells: new Set(),// "c-r"
  showPaytable: false,
  statusText: '拉下右側紅桿或點 SPIN，手動按 STOP 目押！'
};

function renderSlotAiStripHtml(showDeltas = false) {
  return renderAiStripBar(state.tableAis, {
    settingsBtnId: 'slot-cfg-btn',
    historyBtnId: 'slot-hist-btn',
    soloLabel: '單人拉霸模式',
    showDeltas
  });
}

function updateSlotAiStrip(showDeltas = true) {
  const host = containerRef?.querySelector('#slot-ai-strip');
  if (!host) return;
  host.innerHTML = renderSlotAiStripHtml(showDeltas);
  host.querySelector('#slot-cfg-btn')?.addEventListener('click', openSlotSettings);
  host.querySelector('#slot-hist-btn')?.addEventListener('click', () => {
    audio.btn();
    openGameHistoryModal(document.querySelector('#app-shell') || containerRef, { gameId: 'slot' });
  });
}

function openSlotSettings() {
  audio.btn();
  state.auto = false;
  openUnifiedSetupModal(containerRef, {
    title: '🥟 餃子拉霸・對戰設定',
    subtitle: '可選 1 人單機，或 2～4 人籌碼淘汰錦標賽！',
    allowSolo: true,
    playerCount: state.playerCount,
    aiInitCash: state.aiInitCash,
    bet: state.bet,
    betOptions: BET_OPTIONS,
    betLabel: '單注金額',
    ctaLabel: '🎰 確認進場',
    showCancel: state.configured
  }, ({ playerCount, aiInitCash, bet }) => {
    state.configured = true;
    state.playerCount = playerCount;
    state.aiInitCash = aiInitCash;
    state.bet = bet;
    state.allBankrupt = false;
    state.clearBonus = 0;
    state.rosterOffset += 1;
    state.tableAis = playerCount >= 2 ? pickOpponents(playerCount - 1, aiInitCash, state.rosterOffset) : [];
    render();
  });
}

function modLoop(v) {
  return ((v % LOOP_PX) + LOOP_PX) % LOOP_PX;
}

function getVisibleGrid() {
  return drums.map((d) => {
    const strip = REEL_STRIPS[d.col];
    const topIdx = Math.round(modLoop(d.offset) / CELL_H) % STRIP_LEN;
    return [
      strip[topIdx],
      strip[(topIdx + 1) % STRIP_LEN],
      strip[(topIdx + 2) % STRIP_LEN]
    ];
  });
}

function evaluateGrid(grid, bet, isFreeSpin) {
  let totalWin = 0;
  const winLines = [];
  const winCells = new Set();
  const hits = [];
  const mult = isFreeSpin ? 2 : 1;

  PAYLINES.forEach((line, li) => {
    const ids = line.rows.map((r, c) => grid[c][r]);
    let targetId = ids.find((id) => id !== 'wild');
    if (!targetId) targetId = 'wild';
    const matched = ids.every((id) => id === targetId || id === 'wild');
    if (matched) {
      const sym = SYMBOLS[targetId];
      const payout = Math.round(bet * sym.pay3 * mult);
      totalWin += payout;
      winLines.push(li);
      line.rows.forEach((r, c) => winCells.add(`${c}-${r}`));
      hits.push(`${sym.icon}×3`);
    }
  });

  // Scatter：任意位置 3 顆以上 🥟 送 5 次免費旋轉
  let scatterCount = 0;
  for (let c = 0; c < COLS; c += 1) {
    for (let r = 0; r < ROWS; r += 1) {
      if (grid[c][r] === 'dumpling') scatterCount += 1;
    }
  }
  const triggeredFree = scatterCount >= 3 ? 5 : 0;
  if (triggeredFree > 0) {
    totalWin += Math.round(bet * 3 * mult);
  }

  return { totalWin, winLines, winCells, hits, scatterCount, triggeredFree };
}

function buildStripHtml(col) {
  const strip = REEL_STRIPS[col];
  // 複製兩輪以保證無縫循環捲動
  const doubled = [...strip, ...strip];
  return doubled.map((id, idx) => `<div class="drum-cell" data-sidx="${idx % STRIP_LEN}">${SYMBOLS[id].html}</div>`).join('');
}

function updateDrumTransforms() {
  if (!containerRef) return;
  for (let c = 0; c < COLS; c += 1) {
    const d = drums[c];
    const stripEl = containerRef.querySelector(`.drum-strip[data-col="${c}"]`);
    if (!stripEl) continue;
    const y = -modLoop(d.offset);
    stripEl.style.transform = `translate3d(0, ${y.toFixed(1)}px, 0)`;
    stripEl.classList.toggle('fast-blur', d.mode === 'spinning' && d.speed > 900);
  }
}

function updateStopButtons() {
  if (!containerRef) return;
  for (let c = 0; c < COLS; c += 1) {
    const btn = containerRef.querySelector(`.mech-stop-btn[data-stop="${c}"]`);
    if (!btn) continue;
    const armed = drums[c].mode === 'spinning';
    btn.classList.toggle('armed', armed);
    btn.disabled = !armed;
  }
}

function setStatus(text) {
  state.statusText = text;
  const el = containerRef?.querySelector('#slot-status');
  if (el) el.textContent = text;
}

function highlightWins() {
  if (!containerRef) return;
  // 清空舊高亮
  containerRef.querySelectorAll('.drum-cell.win-flash').forEach((el) => el.classList.remove('win-flash'));
  const svg = containerRef.querySelector('#mech-laser-svg');
  if (svg) {
    svg.innerHTML = state.winLines.map((li) => {
      const line = PAYLINES[li];
      const d = `M ${LINE_X[0]} ${line.y[0]} L ${LINE_X[1]} ${line.y[1]} L ${LINE_X[2]} ${line.y[2]}`;
      return `<path class="mech-laser-line" d="${d}" />`;
    }).join('');
  }

  for (let c = 0; c < COLS; c += 1) {
    const topIdx = Math.round(modLoop(drums[c].offset) / CELL_H) % STRIP_LEN;
    const stripEl = containerRef.querySelector(`.drum-strip[data-col="${c}"]`);
    if (!stripEl) continue;
    const cells = stripEl.querySelectorAll('.drum-cell');
    for (let r = 0; r < ROWS; r += 1) {
      if (state.winCells.has(`${c}-${r}`)) {
        const idx = (topIdx + r) % STRIP_LEN;
        cells[idx]?.classList.add('win-flash');
        cells[idx + STRIP_LEN]?.classList.add('win-flash');
      }
    }
  }
}

function checkTwoReelReach() {
  const stoppedCols = drums.filter((d) => d.mode === 'idle' || d.mode === 'bounce');
  if (stoppedCols.length !== 2) return null;
  const moving = drums.find((d) => d.mode === 'spinning');
  if (!moving) return null;

  const grid = getVisibleGrid();
  const c1 = stoppedCols[0].col;
  const c2 = stoppedCols[1].col;
  const highSet = new Set(['seven', 'bar', 'dumpling', 'wild']);

  // 任一連線前兩格成對且為高價符號
  for (const line of PAYLINES) {
    const a = grid[c1][line.rows[c1]];
    const b = grid[c2][line.rows[c2]];
    if ((a === b && highSet.has(a)) || ((a === 'wild' || b === 'wild') && (highSet.has(a) || highSet.has(b)))) {
      return { col: moving.col, sym: a === 'wild' ? b : a };
    }
  }

  // 兩軸合計有 2 顆以上 🥟 Scatter
  let sc = 0;
  for (const d of stoppedCols) {
    for (let r = 0; r < ROWS; r += 1) {
      if (grid[d.col][r] === 'dumpling') sc += 1;
    }
  }
  if (sc >= 2) return { col: moving.col, sym: 'dumpling' };
  return null;
}

function brakeDrum(col) {
  const d = drums[col];
  if (d.mode !== 'spinning') return;

  // 往下捲動（offset 遞減）時，對齊前方最近一格
  const cur = modLoop(d.offset);
  const nextGrid = Math.floor(cur / CELL_H) * CELL_H;
  let dist = cur - nextGrid;
  if (dist < 16) dist += CELL_H; // 多滑一格避免瞬間閃停

  d.mode = 'braking';
  d.stopTargetOffset = modLoop(cur - dist);
  updateStopButtons();
}

function triggerReachIfReady() {
  const reach = checkTwoReelReach();
  if (!reach) return;
  const target = drums[reach.col];
  if (target.reachSlow) return;

  target.reachSlow = true;
  target.speed = 680;
  target.autoStopAt = Math.max(target.autoStopAt, performance.now() + 1850);

  const winEl = containerRef?.querySelector(`.drum-window[data-col="${reach.col}"]`);
  winEl?.classList.add('reach-glow');
  const isDump = reach.sym === 'dumpling';
  const line = isDump ? '「金元寶餃子聽牌!!」' : reach.sym === 'seven' ? '「紅7就在眼前!!」' : '「機會來了!! 要中了嗎!?」';
  lcdCtrl?.setState('reach', { subtitle: line });
  pachinkoFX.setAura(isDump || reach.sym === 'seven' ? 'red' : 'gold', 2400);
  setStatus(`🔥 聽牌 REACH！${line}`);
  activeHb?.stop();
  activeHb = audio.playHeartbeatRamp(5, pachinkoFX.getSpeedFactor());
}

function stopLoopIfIdle() {
  const anyActive = drums.some((d) => d.mode !== 'idle');
  if (!anyActive && spinRafId) {
    window.cancelAnimationFrame(spinRafId);
    spinRafId = 0;
  }
}

function playSlotBurstWheel(targetMult) {
  return new Promise((resolve) => {
    const host = containerRef?.querySelector('.slot-screen');
    if (!host) { resolve(); return; }
    const ov = document.createElement('div');
    ov.className = 'burst-wheel-overlay';
    ov.innerHTML = `
      <div class="burst-wheel-card">
        <div class="burst-wheel-title">🔥 隨機爆倍率轉輪</div>
        <div class="burst-wheel-num" id="bw-num">×2</div>
        <div class="burst-wheel-sub" id="bw-sub">鎖定倍率中…</div>
      </div>
    `;
    host.appendChild(ov);
    const numEl = ov.querySelector('#bw-num');
    const subEl = ov.querySelector('#bw-sub');
    const choices = [2, 3, 4, 5, 6, 8, 10];
    let ticks = 0;
    const step = () => {
      if (!ov.isConnected) { resolve(); return; }
      ticks += 1;
      if (ticks < 10) {
        if (numEl) numEl.textContent = `×${choices[Math.floor(Math.random() * choices.length)]}`;
        audio.maryTick(ticks);
        timers?.setTimeout(step, 58);
      } else {
        if (numEl) {
          numEl.textContent = `×${targetMult}`;
          numEl.classList.add('locked');
        }
        if (subEl) subEl.textContent = `💥 獎金直接 ×${targetMult} 倍！！`;
        audio.burstAlertSlam();
        fx.goldenRain(55);
        timers?.setTimeout(() => {
          ov.remove();
          resolve();
        }, 720);
      }
    };
    step();
  });
}

async function finalizeRound(wasFreeSpin) {
  const myToken = mountToken;
  activeHb?.stop();
  activeHb = null;
  containerRef?.querySelectorAll('.drum-window.reach-glow').forEach((el) => el.classList.remove('reach-glow'));

  let grid = getVisibleGrid();
  let res = evaluateGrid(grid, state.bet, wasFreeSpin);

  // 全館爆率加權：提升第 3 軸補齊連線或餃子的爽感命中率
  if (
    res.totalWin === 0 &&
    res.triggeredFree === 0 &&
    burstConfig.getState().globalJackpotRate > 1.0 &&
    Math.random() < burstConfig.scaleProbability(0.08, 0.28)
  ) {
    const midSym = grid[0][1];
    const targetIdx = REEL_STRIPS[2].indexOf(midSym);
    if (targetIdx >= 0) {
      drums[2].offset = ((targetIdx - 1 + STRIP_LEN) % STRIP_LEN) * CELL_H;
      updateDrumTransforms();
      grid = getVisibleGrid();
      res = evaluateGrid(grid, state.bet, wasFreeSpin);
    }
  }

  // 全黑冷凍逆轉彩蛋（依 globalJackpotRate 加權）
  const blackoutProb = burstConfig.scaleProbability(0.03, 0.14);
  if (!wasFreeSpin && res.totalWin === 0 && res.triggeredFree === 0 && Math.random() < blackoutProb) {
    const rev = await pachinkoFX.playBlackoutFreeze({
      title: '⚡ SUPER FEVER!!',
      subtitle: '全黑冷凍逆轉・紅 7 強制降臨！'
    });
    if (rev.aborted || !containerRef || myToken !== mountToken) return;

    // 轉到 7️⃣ 連線位置
    for (let c = 0; c < COLS; c += 1) {
      const idx7 = REEL_STRIPS[c].indexOf('seven');
      const topIdx = (idx7 - 1 + STRIP_LEN) % STRIP_LEN;
      drums[c].offset = topIdx * CELL_H;
    }
    updateDrumTransforms();
    grid = getVisibleGrid();
    res = evaluateGrid(grid, state.bet, wasFreeSpin);
    res.triggeredFree = 5;
  }

  state.spinning = false;
  state.winLines = res.winLines;
  state.winCells = res.winCells;
  highlightWins();
  updateStopButtons();

  const spinBtn = containerRef?.querySelector('#slot-spin-btn');
  if (spinBtn) {
    spinBtn.disabled = false;
    spinBtn.textContent = state.freeSpins > 0 ? `🎁 免費轉 (${state.freeSpins})` : '🎰 SPIN 拉桿';
  }
  containerRef?.querySelectorAll('.bet-pill').forEach((b) => { b.disabled = false; });

  if (res.triggeredFree > 0) {
    state.freeSpins += res.triggeredFree;
    showToast(`🥟 觸發免費旋轉！獲得 +${res.triggeredFree} 次 FEVER RUSH！`, 'gold');
    if (spinBtn) {
      spinBtn.textContent = `🎁 免費轉 (${state.freeSpins})`;
    }
    lcdCtrl?.setState('fever', {
      title: 'FEVER!!',
      subtitle: `免費旋轉 ×2（剩餘 ${state.freeSpins} 次）`,
      payout: res.totalWin
    });
    audio.kyuin();
    const yk = await pachinkoFX.playYakumono({
      title: 'SUPER FEVER!!',
      subtitle: `金元寶免費旋轉 ×2（共 ${state.freeSpins} 次）`,
      tier: 'rainbow'
    });
    if (yk.aborted || !containerRef || myToken !== mountToken) return;
    audio.feverMelody();
    if (!wasFreeSpin) state.feverTotal = res.totalWin;
    pachinkoFX.setFeverMode(true, {
      combo: state.freeSpins,
      totalWin: state.feverTotal,
      label: 'FEVER RUSH'
    });
  } else if (wasFreeSpin) {
    state.feverTotal += res.totalWin;
    if (state.freeSpins > 0) {
      pachinkoFX.updateFever({
        combo: state.freeSpins,
        totalWin: state.feverTotal,
        label: 'FEVER RUSH'
      });
    }
  }

  if (res.totalWin > 0) {
    let slotBurstMult = 1;
    if (res.totalWin >= state.bet * 3 || res.triggeredFree > 0) {
      slotBurstMult = burstConfig.rollBurstMultiplier(10);
      await playSlotBurstWheel(slotBurstMult);
      if (!containerRef || myToken !== mountToken) return;
      res.totalWin = Math.round(res.totalWin * slotBurstMult);
    }
    if (tournamentCtx) {
      tournamentCtx.addScore(res.totalWin, res.totalWin >= 800 ? `🎰 ${onlineService.getState().profile.nickname} 單轉爆分 +${fmt(res.totalWin)}！` : '');
    } else {
      wallet.credit(res.totalWin);
      if (res.totalWin >= 1000) {
        onlineService.publishAnnouncement({
          game: '餃子拉霸',
          amount: res.totalWin,
          text: `🎰 恭喜【${onlineService.getState().profile.nickname}】在【餃子拉霸】${slotBurstMult > 1 ? `爆倍率 ×${slotBurstMult}，` : ''}狂贏 +${fmt(res.totalWin)} 籌碼！`
        });
        onlineService.flushWalletSync();
      }
    }
    const label = res.hits.length ? res.hits.join(' · ') : `🥟×${res.scatterCount}`;
    setStatus(`🎉 中獎 +${fmt(res.totalWin)} 籌碼！${slotBurstMult > 1 ? `（🔥 ×${slotBurstMult}）` : ''}（${label}）`);
    if (res.totalWin >= state.bet * 4) {
      lcdCtrl?.setState('win', {
        title: slotBurstMult > 1 ? `BIG ×${slotBurstMult}!` : 'BIG WIN!',
        subtitle: `狂贏 +${fmt(res.totalWin)} 籌碼！`,
        payout: res.totalWin
      });
      audio.kyuin();
      audio.coinCascade(1400);
      fx.goldenRain(52);
      fx.showBigWin(slotBurstMult > 1 ? `BURST ×${slotBurstMult}!` : 'BIG WIN!', res.totalWin);
    } else {
      lcdCtrl?.setState('win', {
        title: 'WIN!',
        subtitle: `恭喜獲得 +${fmt(res.totalWin)} 籌碼！`,
        payout: res.totalWin
      });
      audio.win();
      fx.coinBurst(18);
    }
  } else if (res.triggeredFree > 0) {
    setStatus(`🎁 進入 FEVER RUSH！剩餘 ${state.freeSpins} 次免費轉！`);
  } else {
    setStatus('再拉一次！手動按 STOP 挑戰目押紅 7！');
    lcdCtrl?.setState(state.freeSpins > 0 ? 'fever' : 'idle');
  }

  const visGrid = getVisibleGrid();
  const midIcons = [0, 1, 2].map((c) => SYMBOLS[visGrid[c]?.[1]]?.icon || '🥟');
  const effectiveBet = wasFreeSpin ? 0 : state.bet;
  const hitLabel = res.totalWin > 0
    ? (res.hits.length ? res.hits.join(' · ') : `🥟×${res.scatterCount}`)
    : (res.triggeredFree > 0 ? '觸發 FEVER RUSH' : '未連線');
  recordGameRound({
    gameId: 'slot',
    mode: tournamentCtx ? '錦標賽' : '單人',
    bet: effectiveBet,
    payout: res.totalWin,
    net: res.totalWin - effectiveBet,
    resultBadge: res.triggeredFree > 0 ? '🎁 FEVER 啟動!' : (res.totalWin >= state.bet * 4 ? '777 大獎!' : (res.totalWin > 0 ? '連線中獎' : '未中獎')),
    detailText: `中線：${midIcons.join(' ')}｜${hitLabel}${wasFreeSpin ? '（免費轉）' : ''}`,
    visualData: { type: 'icons', items: midIcons },
    isWin: res.totalWin > 0 || res.triggeredFree > 0,
    isBigWin: res.totalWin >= state.bet * 4 || res.triggeredFree > 0
  });

  if (wasFreeSpin && state.freeSpins === 0 && res.triggeredFree === 0) {
    pachinkoFX.setFeverMode(false);
    showToast(`🔥 FEVER RUSH 結束！總計贏得 +${fmt(state.feverTotal)} 籌碼！`, 'gold');
    state.feverTotal = 0;
    lcdCtrl?.setState('idle');
  }

  // 2～4 人淘汰錦標賽同步結算
  if (state.tableAis.length > 0 && !state.allBankrupt) {
    const tRes = simulateTournamentRound(state.tableAis, state.bet, Math.min(100, state.bet));
    if (tRes.newlyBankrupt.length > 0) {
      audio.bankruptStamp();
      const screen = containerRef?.querySelector('.slot-screen');
      screen?.classList.add('table-shake');
      timers.setTimeout(() => screen?.classList.remove('table-shake'), 420);
      showToast(`💸 ${tRes.newlyBankrupt.map((a) => `${a.icon}${a.name}`).join('、')} 破產淘汰！`, 'gold');
    }
    if (tRes.allBankrupt) {
      state.allBankrupt = true;
      state.auto = false;
      state.clearBonus = state.bet * 5;
      wallet.credit(state.clearBonus);
      audio.tableClearFanfare();
      fx.goldenRain(45);
      lcdCtrl?.setState('win', {
        title: '🏆 機台霸主!',
        subtitle: `全場 AI 破產・清桌獎金 +$${fmt(state.clearBonus)}`,
        payout: state.clearBonus
      });
      setStatus(`🏆 清桌大獲全勝！奪得機台霸主獎金 +$${fmt(state.clearBonus)}！`);
    }
    updateSlotAiStrip(true);
  }

  if (tournamentCtx && tournamentCtx.getSpinsLeft() <= 0) {
    state.auto = false;
    setStatus('🏁 10 轉已完成！等待其他玩家結算…');
    tournamentCtx.markDone();
    return;
  }

  if (state.auto && containerRef && myToken === mountToken) {
    const delay = res.totalWin >= state.bet * 4 ? 1900 : 950;
    timers.setTimeout(() => {
      if (state.auto && !state.spinning && containerRef && myToken === mountToken) {
        startSpin(false);
      }
    }, delay);
  }
}

let currentRoundWasFree = false;

function tickDrums(now) {
  if (!containerRef) {
    spinRafId = 0;
    return;
  }
  const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTs) / 1000));
  lastFrameTs = now;

  let anyMoving = false;
  let justFinishedStop = false;

  for (let c = 0; c < COLS; c += 1) {
    const d = drums[c];
    if (d.mode === 'spinning') {
      anyMoving = true;
      d.offset = modLoop(d.offset - d.speed * dt);
      if (now >= d.autoStopAt) {
        brakeDrum(c);
      }
    } else if (d.mode === 'braking') {
      anyMoving = true;
      const cur = modLoop(d.offset);
      const step = Math.max(420, d.speed * 0.72) * dt;
      let remain = cur - d.stopTargetOffset;
      if (remain < 0) remain += LOOP_PX;
      if (remain <= step) {
        // 機械過衝微彈：先多衝 12px，再俐落彈回正中央格線
        d.offset = d.stopTargetOffset;
        d.mode = 'bounce';
        d.bounceStart = now;
        d.bounceBase = d.stopTargetOffset;
        audio.mechStop(c);
      } else {
        d.offset = modLoop(cur - step);
      }
    } else if (d.mode === 'bounce') {
      const p = (now - d.bounceStart) / 150;
      if (p >= 1) {
        d.offset = d.bounceBase;
        d.mode = 'idle';
        d.speed = 0;
        d.reachSlow = false;
        justFinishedStop = true;
        updateStopButtons();
      } else {
        anyMoving = true;
        // 向下過衝 12px 再 damped 彈回 0
        const overshoot = Math.sin(p * Math.PI) * 12 * (1 - p * 0.35);
        d.offset = modLoop(d.bounceBase - overshoot);
      }
    }
  }

  updateDrumTransforms();

  if (justFinishedStop) {
    triggerReachIfReady();
  }

  if (anyMoving) {
    spinRafId = window.requestAnimationFrame(tickDrums);
  } else {
    spinRafId = 0;
    if (state.spinning) {
      finalizeRound(currentRoundWasFree);
    }
  }
}

function animateLeverSnap() {
  const arm = containerRef?.querySelector('#mech-lever-arm');
  if (!arm) return;
  arm.classList.remove('dragging');
  arm.style.transform = 'translate(-50%, 64px)';
  timers.setTimeout(() => {
    if (arm) arm.style.transform = 'translate(-50%, 0px)';
  }, 190);
}

function startSpin(fromLever = false) {
  if (!containerRef || state.spinning) return;
  if (tournamentCtx) {
    if (tournamentCtx.getSpinsLeft() <= 0) {
      state.auto = false;
      setStatus('🏁 10 轉已完成！等待結算中…');
      tournamentCtx.markDone();
      return;
    }
    tournamentCtx.consumeSpin();
  }
  const isFree = tournamentCtx ? true : state.freeSpins > 0;
  if (!isFree) {
    if (!wallet.debit(state.bet)) {
      state.auto = false;
      setStatus('籌碼不足！請降低下注或領取破產救濟。');
      showToast('籌碼不足！餘額低於 500 可點右上救濟金。', 'error');
      audio.lose();
      const autoBtn = containerRef.querySelector('#slot-auto-btn');
      if (autoBtn) {
        autoBtn.classList.remove('running');
        autoBtn.textContent = 'AUTO 自動';
      }
      return;
    }
  } else if (!tournamentCtx) {
    state.freeSpins -= 1;
  }

  currentRoundWasFree = isFree;
  state.spinning = true;
  state.winLines = [];
  state.winCells = new Set();
  containerRef.querySelectorAll('.drum-cell.win-flash').forEach((el) => el.classList.remove('win-flash'));
  containerRef.querySelectorAll('.drum-window.reach-glow').forEach((el) => el.classList.remove('reach-glow'));
  const svg = containerRef.querySelector('#mech-laser-svg');
  if (svg) svg.innerHTML = '';

  if (fromLever) animateLeverSnap();
  audio.leverPull();

  lcdCtrl?.setState(isFree ? 'fever' : 'spin', {
    subtitle: isFree ? `🎁 免費旋轉 ×2（剩餘 ${state.freeSpins} 次）` : '高速捲動中！快按 STOP 目押！'
  });
  setStatus(isFree ? `🎁 免費旋轉進行中...（剩餘 ${state.freeSpins} 次）` : '滾輪高速捲動！可依序按下 STOP 手動急停！');

  const spinBtn = containerRef.querySelector('#slot-spin-btn');
  if (spinBtn) spinBtn.disabled = true;
  containerRef.querySelectorAll('.bet-pill').forEach((b) => { b.disabled = true; });

  const now = performance.now();
  const baseStops = [1150, 1520, 1900];
  const speedScale = pachinkoFX.getSpeedFactor();
  for (let c = 0; c < COLS; c += 1) {
    drums[c].mode = 'spinning';
    drums[c].speed = 1480 + c * 110;
    drums[c].reachSlow = false;
    drums[c].autoStopAt = now + Math.max(480, Math.round(baseStops[c] * speedScale));
  }

  updateStopButtons();
  lastFrameTs = now;
  if (spinRafId) window.cancelAnimationFrame(spinRafId);
  spinRafId = window.requestAnimationFrame(tickDrums);
}

function render() {
  if (!containerRef) return;

  containerRef.innerHTML = `
    <div class="game-screen slot-screen">
      <div id="slot-ai-strip" style="width:100%;flex-shrink:0;">${renderSlotAiStripHtml(false)}</div>
      <div class="slot-lcd-host" id="slot-lcd-host"></div>

      <div class="mech-cabinet-row">
        <div class="mech-frame">
          <div class="slot-bulbs">${'<span class="slot-bulb"></span>'.repeat(9)}</div>
          <div class="mech-drums-shell">
            <div class="mech-drums">
              ${Array.from({ length: COLS }, (_, c) => `
                <div class="drum-window" data-col="${c}">
                  <div class="drum-strip" data-col="${c}">${buildStripHtml(c)}</div>
                  <div class="drum-center-guide"></div>
                  <div class="drum-cylinder-shade"></div>
                </div>
              `).join('')}
            </div>
            <svg class="mech-laser-svg" id="mech-laser-svg" viewBox="0 0 300 162" preserveAspectRatio="none"></svg>
          </div>
        </div>

        <div class="mech-lever-zone" id="mech-lever-zone" role="button" aria-label="拉下機械拉桿啟動滾輪">
          <div class="mech-lever-slot">
            <div class="mech-lever-arm" id="mech-lever-arm">
              <div class="mech-lever-knob"></div>
            </div>
          </div>
          <div class="mech-lever-hint">拉下<br/>啟動</div>
        </div>
      </div>

      <div class="slot-status" id="slot-status">${state.statusText}</div>

      <div class="mech-stop-row">
        <button type="button" class="mech-stop-btn" data-stop="0" disabled>STOP</button>
        <button type="button" class="mech-stop-btn" data-stop="1" disabled>STOP</button>
        <button type="button" class="mech-stop-btn" data-stop="2" disabled>STOP</button>
      </div>

      <div class="slot-controls">
        <div class="slot-bet-row">
          ${BET_OPTIONS.map((b) => `
            <button type="button" class="bet-pill ${state.bet === b ? 'active' : ''}" data-bet="${b}" ${state.spinning ? 'disabled' : ''}>${fmt(b)}</button>
          `).join('')}
          <button type="button" class="btn-dark" id="slot-paytable-btn" style="font-size:12px;">賠率</button>
        </div>
        <div class="slot-spin-row">
          <button type="button" class="btn-dark slot-auto-btn ${state.auto ? 'running' : ''}" id="slot-auto-btn">
            ${state.auto ? '⏹ 停自動' : 'AUTO 自動'}
          </button>
          <button type="button" class="btn-gold slot-spin-btn" id="slot-spin-btn" ${state.spinning ? 'disabled' : ''}>
            ${state.freeSpins > 0 ? `🎁 免費轉 (${state.freeSpins})` : '🎰 SPIN 拉桿'}
          </button>
        </div>
      </div>
    </div>

    ${state.showPaytable ? `
      <div class="modal-backdrop" id="slot-modal-bg">
        <div class="modal-card">
          <div class="modal-title">🎰 經典 3 軸拉霸賠率表</div>
          <div class="paytable-list">
            ${Object.values(SYMBOLS).map((s) => `
              <div class="paytable-item">
                <span class="paytable-emoji">${s.html}</span>
                <div>
                  <div style="font-weight:800;color:#fff;">${s.label}</div>
                  <div style="color:#b6add4;">三連線 ×${s.pay3}</div>
                </div>
              </div>
            `).join('')}
          </div>
          <p style="font-size:11px;color:#b6add4;margin-top:10px;line-height:1.45;">
            • 5 條連線：上橫、中橫、下橫、左上→右下、左下→右上。<br/>
            • 🃏 Wild 可替代任意符號；任意位置 3 顆以上 🥟 金元寶餃子送 <strong>5 次免費旋轉（派彩 ×2）</strong>。<br/>
            • 可直接拉下右側紅桿或點擊 SPIN，轉動中按下左／中／右 <strong>STOP</strong> 即可手動目押急停！
          </p>
          <div class="modal-actions">
            <button type="button" class="btn-gold" id="slot-modal-close">知道了</button>
          </div>
        </div>
      </div>
    ` : ''}
  `;

  // 掛載上方常駐液晶螢幕
  const lcdHost = containerRef.querySelector('#slot-lcd-host');
  lcdCtrl?.unmount();
  if (lcdHost) {
    lcdCtrl = lcdStage.mountDocked(lcdHost, {
      initialState: state.freeSpins > 0 ? 'fever' : 'idle',
      title: '金元寶夜市館'
    });
  }

  updateDrumTransforms();
  updateStopButtons();
  highlightWins();
  bindEvents();
}

function bindEvents() {
  if (!containerRef) return;

  // 換桌設定
  containerRef.querySelector('#slot-cfg-btn')?.addEventListener('click', openSlotSettings);
  containerRef.querySelector('#slot-hist-btn')?.addEventListener('click', () => {
    audio.btn();
    openGameHistoryModal(document.querySelector('#app-shell') || containerRef, { gameId: 'slot' });
  });

  // 賠率表
  containerRef.querySelector('#slot-paytable-btn')?.addEventListener('click', () => {
    audio.btn();
    state.showPaytable = true;
    render();
  });
  containerRef.querySelector('#slot-modal-close')?.addEventListener('click', () => {
    audio.btn();
    state.showPaytable = false;
    render();
  });
  containerRef.querySelector('#slot-modal-bg')?.addEventListener('click', (e) => {
    if (e.target.id === 'slot-modal-bg') {
      state.showPaytable = false;
      render();
    }
  });

  // 下注額
  containerRef.querySelectorAll('.bet-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.spinning) return;
      audio.chip();
      state.bet = Number(btn.dataset.bet);
      containerRef.querySelectorAll('.bet-pill').forEach((b) => {
        b.classList.toggle('active', Number(b.dataset.bet) === state.bet);
      });
    });
  });

  // SPIN & AUTO
  containerRef.querySelector('#slot-spin-btn')?.addEventListener('click', () => {
    if (!state.spinning) startSpin(true);
  });

  containerRef.querySelector('#slot-auto-btn')?.addEventListener('click', () => {
    audio.btn();
    state.auto = !state.auto;
    const autoBtn = containerRef.querySelector('#slot-auto-btn');
    if (autoBtn) {
      autoBtn.classList.toggle('running', state.auto);
      autoBtn.textContent = state.auto ? '⏹ 停自動' : 'AUTO 自動';
    }
    if (state.auto && !state.spinning) {
      startSpin(false);
    }
  });

  // 3 顆手動急停 STOP 按鈕（使用 pointerdown 獲得極致零延遲手感）
  containerRef.querySelectorAll('.mech-stop-btn').forEach((btn) => {
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const col = Number(btn.dataset.stop);
      brakeDrum(col);
    });
  });

  // 右側紅色圓球金屬拉桿（Pointer Events 拖曳向下＋點擊皆可觸發）
  const leverZone = containerRef.querySelector('#mech-lever-zone');
  const leverArm = containerRef.querySelector('#mech-lever-arm');
  if (leverZone && leverArm) {
    let dragging = false;
    let startY = 0;
    let currentDy = 0;
    let fired = false;

    const resetLever = () => {
      dragging = false;
      leverArm.classList.remove('dragging');
      leverArm.style.transform = 'translate(-50%, 0px)';
    };

    leverZone.addEventListener('pointerdown', (e) => {
      if (state.spinning) return;
      dragging = true;
      fired = false;
      startY = e.clientY;
      currentDy = 0;
      leverArm.classList.add('dragging');
      try {
        leverZone.setPointerCapture(e.pointerId);
      } catch {
        // 忽略
      }
    });

    leverZone.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      currentDy = Math.max(0, Math.min(68, e.clientY - startY));
      leverArm.style.transform = `translate(-50%, ${currentDy}px)`;
      if (currentDy >= 34 && !fired) {
        fired = true;
        startSpin(false);
      }
    });

    const onEnd = () => {
      if (!dragging) return;
      const shouldTapFire = !fired && currentDy < 18 && !state.spinning;
      resetLever();
      if (shouldTapFire) {
        startSpin(true);
      }
    };

    leverZone.addEventListener('pointerup', onEnd);
    leverZone.addEventListener('pointercancel', resetLever);
  }
}

export function mount(container, opts = {}) {
  containerRef = container;
  mountToken += 1;
  timers = createTimers();
  tournamentCtx = opts?.tournament || null;
  if (tournamentCtx) {
    savedSlotCfg = {
      configured: state.configured,
      playerCount: state.playerCount,
      bet: state.bet,
      freeSpins: state.freeSpins,
      tableAis: state.tableAis
    };
    state.configured = true;
    state.playerCount = 1;
    state.tableAis = [];
    state.bet = 100;
    state.freeSpins = 0;
  }
  state.spinning = false;
  for (let c = 0; c < COLS; c += 1) {
    drums[c].mode = 'idle';
    drums[c].speed = 0;
    drums[c].reachSlow = false;
  }
  if (state.freeSpins > 0) {
    pachinkoFX.setFeverMode(true, {
      combo: state.freeSpins,
      totalWin: state.feverTotal,
      label: 'FEVER RUSH'
    });
  }
  render();
  if (!state.configured) {
    openSlotSettings();
  }
}

export function unmount() {
  mountToken += 1;
  stopLoopIfIdle();
  if (spinRafId) {
    window.cancelAnimationFrame(spinRafId);
    spinRafId = 0;
  }
  activeHb?.stop();
  activeHb = null;
  lcdCtrl?.unmount();
  lcdCtrl = null;
  state.auto = false;
  state.spinning = false;
  if (tournamentCtx && savedSlotCfg) {
    Object.assign(state, savedSlotCfg);
    savedSlotCfg = null;
  }
  tournamentCtx = null;
  pachinkoFX.clearAll();
  timers?.clearAll();
  timers = null;
  containerRef = null;
}
