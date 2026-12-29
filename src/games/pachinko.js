import { wallet } from '../core/wallet.js';
import { audio } from '../core/audio.js';
import { fx } from '../core/fx.js';
import { pachinkoFX } from '../core/pachinkoFX.js';
import { lcdStage } from '../core/lcdStage.js';
import { burstConfig } from '../core/burstConfig.js';
import { onlineService } from '../core/onlineService.js';
import { recordGameRound } from '../core/gameHistory.js';
import { openGameHistoryModal } from '../ui/historyModal.js';
import { createTimers, fmt, showToast } from '../core/ui.js';

import {
  RATES,
  SPECS,
  HOLD_TIERS,
  loadIcState,
  saveIcState,
  computePrizes
} from './pachinko/specs.js';
import { createPachinkoBoard } from './pachinko/physics.js';

const MAX_HOLDS = 4;

let ic = loadIcState();
let timers = null;
let containerRef = null;
let mountToken = 0;
let walletUnsub = null;
let boardCtrl = null;
let lcdCtrl = null;

// Runtime machine state
let view = 'select'; // 'select' | 'machine'
let firing = false;
let sliderFiring = false;
let stopHit = false; // ⏸️ 止打（保留滿 4 顆時暫停發射）
let autoPlay = false;
let power = 64;      // 20..100 (>=68 為右打；64 為最佳左打甜點區)
let fireTimer = 0;

let holds = [];      // [{ tier, win }]
let spinning = false;
let digits = [7, 7, 7];
let digitsRolling = [false, false, false];
let dramaText = '';
let ykState = '';    // '' | 'reach' | 'open'

let rushMode = false;
let rushLeft = 0;
let bonusStreak = 0;
let bonusActive = false;
let feverFountainActive = false;
let activeBurstMult = 1;
let activeWfAudio = null;

let pushActive = false;
let pushResolver = null;
let pushTimer = 0;
let activeSpinId = 0;
let spinStartedAt = 0;
let tournamentCtx = null;

// 2-step Prize Counter -> TUC Exchange modal
let exchangeModal = null; // null | { step: 'prize'|'tuc', info }

function activeSpec() {
  return SPECS[ic.specId] || SPECS.sweet;
}

function currentDenom() {
  const sp = activeSpec();
  if (sp.id === 'burst') return ic.burstDenom === 319 ? 319 : 99;
  return sp.denom;
}

function saveIc() {
  if (tournamentCtx) return;
  saveIcState(ic);
}

function digitClass(n, idx) {
  const base = n === 7 ? 'seven' : n % 2 === 1 ? 'odd' : 'even';
  return `pko-digit ${base} ${digitsRolling[idx] ? 'rolling' : ''}`;
}

let pkoSession = { spent: 0, returned: 0, ballsLent: 0, jackpots: 0 };

function flushPachinkoSession(reason = '離開機台') {
  if (pkoSession.spent <= 0 && pkoSession.returned <= 0 && pkoSession.ballsLent <= 0) return;
  recordGameRound({
    gameId: 'pachinko',
    mode: tournamentCtx ? '錦標賽' : '單人',
    bet: pkoSession.spent,
    payout: pkoSession.returned,
    net: pkoSession.returned - pkoSession.spent,
    resultBadge: `場次結算・${reason}`,
    detailText: `本場借珠 ${fmt(pkoSession.ballsLent)} 顆｜大獎 ${pkoSession.jackpots} 次｜累計投入 $${fmt(pkoSession.spent)}・收回 $${fmt(pkoSession.returned)}`,
    isWin: pkoSession.returned > pkoSession.spent
  });
  pkoSession = { spent: 0, returned: 0, ballsLent: 0, jackpots: 0 };
}

function lendBalls(count = 125) {
  const cost = count * ic.rate;
  if (!wallet.debit(cost, false)) {
    showToast(`籌碼不足！貸球 ${count} 顆需要 ${fmt(cost)} 籌碼`, 'error');
    audio.lose();
    return false;
  }
  ic.balls += count;
  pkoSession.spent += cost;
  pkoSession.ballsLent += count;
  saveIc();
  audio.chip();
  showToast(`已貸球 +${count} 顆鋼珠（扣除 ${fmt(cost)} 籌碼）`, 'gold');
  updateBallHud();
  return true;
}

function settleImmediately() {
  if (ic.balls <= 0) {
    showToast('IC 卡目前沒有鋼珠可結算！', 'info');
    return;
  }
  const info = computePrizes(ic.balls, ic.rate);
  exchangeModal = { step: 'prize', info };
  renderModalLayer();
}

function completeTucExchange(silent = false) {
  if (!exchangeModal) return;
  const { info } = exchangeModal;
  wallet.credit(info.totalChips, false);
  pkoSession.returned += info.totalChips;
  flushPachinkoSession('TUC 換金');
  if (info.snack && !ic.snacks.some((s) => s.id === info.snack.id)) {
    ic.snacks.unshift(info.snack);
    ic.snacks = ic.snacks.slice(0, 12);
  }
  ic.balls = 0;
  saveIc();
  exchangeModal = null;
  stopAllFiring();
  rushMode = false;
  rushLeft = 0;
  bonusStreak = 0;
  bonusActive = false;
  holds = [];
  pachinkoFX.setFeverMode(false);
  audio.cashRegister();
  fx.coinBurst(24);
  if (!silent) {
    showToast(`💰 TUC 換金完成！+${fmt(info.totalChips)} 籌碼已匯入錢包${info.snack ? ` · 獲得 ${info.snack.icon}${info.snack.name}` : ''}`, 'gold');
  }
  updateBallHud();
  renderModalLayer();
  if (view === 'select') render();
}

function ensureBallsOrAutoLend() {
  if (ic.balls > 0) return true;
  const cost = 125 * ic.rate;
  if (wallet.debit(cost, false)) {
    ic.balls += 125;
    pkoSession.spent += cost;
    pkoSession.ballsLent += 125;
    saveIc();
    audio.chip();
    updateBallHud();
    showToast('已自動借珠 +125 球', 'gold');
    return true;
  }
  showToast(`籌碼不足！自動借珠需 ${fmt(cost)} 籌碼`, 'error');
  audio.lose();
  return false;
}

function stopAllFiring() {
  firing = false;
  sliderFiring = false;
  autoPlay = false;
  if (fireTimer) {
    timers?.clearTimeout(fireTimer);
    fireTimer = 0;
  }
  updateConsoleUI();
}

function updateBallHud() {
  const pill = containerRef?.querySelector('#pko-ball-pill');
  if (pill) {
    pill.textContent = `⚪ ${fmt(ic.balls)} 球`;
  }
}

function updateDigitsUI() {
  if (!containerRef) return;
  for (let i = 0; i < 3; i += 1) {
    const el = containerRef.querySelector(`.pko-digit[data-d="${i}"]`);
    if (!el) continue;
    el.textContent = String(digits[i]);
    el.className = digitClass(digits[i], i);
  }
  const dramaEl = containerRef.querySelector('#pko-drama-banner');
  if (dramaEl) {
    dramaEl.textContent = dramaText;
    dramaEl.classList.toggle('hidden', !dramaText);
  }
}

function updateHoldsUI() {
  if (!containerRef) return;
  for (let i = 0; i < MAX_HOLDS; i += 1) {
    const el = containerRef.querySelector(`.pko-hold-orb[data-h="${i}"]`);
    if (!el) continue;
    const h = holds[i];
    el.className = h ? `pko-hold-orb lit-${h.tier.id}` : 'pko-hold-orb';
  }
  const stopBtn = containerRef.querySelector('#pko-stop-btn');
  if (stopBtn) {
    stopBtn.classList.toggle('btn-stop-warn', holds.length >= MAX_HOLDS && !stopHit && !rushMode);
  }
}

function updateYakumonoUI() {
  const yk = containerRef?.querySelector('#pko-yakumono');
  if (!yk) return;
  yk.className = `pko-yakumono ${ykState}`.trim();
  const core = yk.querySelector('.pko-yk-core');
  if (core) {
    core.textContent = feverFountainActive
      ? '🎉 大獎大發 FEVER JACKPOT！'
      : bonusStreak > 0 && (rushMode || bonusActive)
        ? `🔥 BONUS ×${String(bonusStreak).padStart(2, '0')} · 確變中`
        : rushMode
          ? `⚡ RUSH 剩餘 ${rushLeft} 轉`
          : '🥟 黃金元寶餃子機關';
  }
  const badge = containerRef?.querySelector('#pko-burst-badge');
  if (badge) {
    badge.classList.toggle('hidden', !feverFountainActive);
    badge.textContent = `🔥 爆珠倍率 ×${activeBurstMult}`;
  }
}

function updateConsoleUI() {
  if (!containerRef) return;
  const stopBtn = containerRef.querySelector('#pko-stop-btn');
  const autoBtn = containerRef.querySelector('#pko-auto-btn');
  const sideBtn = containerRef.querySelector('#pko-side-btn');
  const firePad = containerRef.querySelector('#pko-fire-pad');
  const pushBtn = containerRef.querySelector('#pko-push-btn');
  const rightHint = containerRef.querySelector('#pko-right-hint');
  const warnBanner = containerRef.querySelector('#pko-warn-banner');
  const livePill = containerRef.querySelector('#pko-live-pill');
  const zonePill = containerRef.querySelector('#pko-zone-pill');
  const slider = containerRef.querySelector('#pko-power-slider');

  if (stopBtn) stopBtn.textContent = stopHit ? '▶️ 解除止打' : '⏸️ 止打';
  if (autoBtn) {
    autoBtn.textContent = autoPlay ? '⏹ 停止自動' : '⚡ 自動打';
    autoBtn.classList.toggle('btn-crimson', autoPlay);
    autoBtn.classList.toggle('btn-dark', !autoPlay);
  }
  const isRight = power >= 68;
  const isFiringNow = (firing || sliderFiring || autoPlay) && !stopHit;
  if (sideBtn) {
    sideBtn.textContent = isRight ? '👉 右打中' : '👈 左打中';
    sideBtn.classList.toggle('btn-right-alert', rushMode && !isRight);
  }
  if (rightHint) {
    rightHint.classList.toggle('hidden', !(rushMode && !isRight));
  }
  if (warnBanner) {
    warnBanner.classList.toggle('hidden', !(!rushMode && !bonusActive && isRight));
  }
  if (livePill) {
    livePill.classList.toggle('active', isFiringNow || feverFountainActive);
    livePill.classList.toggle('fever', feverFountainActive);
    livePill.textContent = feverFountainActive
      ? '🔥 超級大發・爆量出珠中！'
      : stopHit
        ? '⏸️ 止打暫停中'
        : isFiringNow
          ? `🟢 射出中（每秒 ${rushMode ? '4' : '2.6'} 顆）`
          : '⚪ 待機中・按自動打或發射';
  }
  if (zonePill) {
    zonePill.textContent = (rushMode || bonusActive)
      ? '🔥 右打：大獎連莊出珠中！'
      : !isRight
        ? '👈 左打：瞄準中央始動口'
        : '⚠️ 右打：目前右側閉鎖中';
    zonePill.classList.toggle('warn', !rushMode && !bonusActive && isRight);
    zonePill.classList.toggle('rush', rushMode || bonusActive);
  }
  if (slider) slider.value = String(power);
  if (firePad) {
    firePad.classList.toggle('firing', firing || sliderFiring || autoPlay);
    firePad.textContent = stopHit
      ? '⏸️ 止打暫停中'
      : autoPlay
        ? (isRight ? '⚡ 右打自動發射中' : '⚡ 自動發射中')
        : '🎯 按住發射鋼珠';
  }
  if (pushBtn) {
    pushBtn.classList.toggle('hot', pushActive);
    pushBtn.innerHTML = pushActive
      ? '<span>PUSH!</span><small>🔥 快按！</small>'
      : '<span>PUSH</span><small>待機</small>';
  }
}

// ---------- Hold Orb & Spin Queue ----------

function rollHoldOrb() {
  const sp = activeSpec();
  const denom = rushMode ? sp.rushDenom : currentDenom();
  const win = Math.random() < burstConfig.scaleProbability(1 / denom, 0.55);

  // 依據是否中獎配出極具日本味的「先読み保留玉」變色期待度
  let tier = HOLD_TIERS[0]; // white
  const r = Math.random();
  if (win) {
    if (r < 0.14) tier = HOLD_TIERS[5]; // rainbow
    else if (r < 0.42) tier = HOLD_TIERS[4]; // gold
    else if (r < 0.78) tier = HOLD_TIERS[3]; // red
    else tier = HOLD_TIERS[2]; // green
  } else {
    if (r < 0.04) tier = HOLD_TIERS[4]; // gold teaser
    else if (r < 0.14) tier = HOLD_TIERS[3]; // red teaser
    else if (r < 0.36) tier = HOLD_TIERS[2]; // green
    else if (r < 0.65) tier = HOLD_TIERS[1]; // blue
    else tier = HOLD_TIERS[0]; // white
  }
  return { tier, win };
}

function safePlayYakumono(opts) {
  return Promise.race([
    Promise.resolve(pachinkoFX.playYakumono(opts)).catch(() => {}),
    new Promise((r) => timers?.setTimeout(r, 2600) ?? setTimeout(r, 2600))
  ]);
}

function recoverStalledSpinIfNeeded() {
  const limitMs = feverFountainActive ? 16000 : 9500;
  if ((spinning || bonusActive) && spinStartedAt > 0 && performance.now() - spinStartedAt > limitMs) {
    activeSpinId += 1;
    spinStartedAt = 0;
    spinning = false;
    bonusActive = false;
    pushActive = false;
    pushResolver = null;
    digitsRolling = [false, false, false];
    dramaText = '';
    updateDigitsUI();
    updateConsoleUI();
    if (holds.length > 0) maybeStartNextSpin();
  }
}

function enqueueHold() {
  recoverStalledSpinIfNeeded();
  audio.ballPocket();
  // 始動口入賞保底賞球 +3 顆
  ic.balls += 3;
  saveIc();
  updateBallHud();

  let addedHold = false;
  if (holds.length < MAX_HOLDS) {
    const orb = rollHoldOrb();
    holds.push(orb);
    addedHold = true;
    if (orb.tier.id === 'rainbow' || orb.tier.id === 'gold') {
      pachinkoFX.setAura(orb.tier.id === 'rainbow' ? 'rainbow' : 'gold', 1100);
      audio.kyuin();
    }
    updateHoldsUI();
  }
  maybeStartNextSpin();
  return { addedHold };
}

function awaitPushPress(timeoutMs = 2800) {
  pushActive = true;
  updateConsoleUI();
  return new Promise((resolve) => {
    let done = false;
    const finish = (pressed) => {
      if (done) return;
      done = true;
      pushActive = false;
      pushResolver = null;
      if (pushTimer) {
        timers?.clearTimeout(pushTimer);
        pushTimer = 0;
      }
      audio.pushImpact();
      updateConsoleUI();
      resolve(pressed);
    };
    pushResolver = () => finish(true);
    pushTimer = timers.setTimeout(() => finish(false), timeoutMs);
  });
}

async function maybeStartNextSpin() {
  if (!containerRef || view !== 'machine' || spinning || bonusActive) return;
  if (holds.length === 0) {
    if (!rushMode) {
      lcdCtrl?.setState('idle', { subtitle: '鋼珠進始動口點亮保留玉！' });
      ykState = '';
      updateYakumonoUI();
    }
    return;
  }

  const orb = holds.shift();
  updateHoldsUI();
  activeSpinId += 1;
  const mySpinId = activeSpinId;
  const myToken = mountToken;
  spinStartedAt = performance.now();
  spinning = true;

  try {
    const isReach = orb.win || ['green', 'red', 'gold', 'rainbow'].includes(orb.tier.id) || Math.random() < 0.24;
    const targetNum = orb.win
      ? (rushMode || Math.random() < 0.65 ? 7 : [1, 3, 5, 9][Math.floor(Math.random() * 4)])
      : 1 + Math.floor(Math.random() * 9);

    if (rushMode) {
      rushLeft = Math.max(0, rushLeft - 1);
      updateYakumonoUI();
    }

    lcdCtrl?.setState(rushMode ? 'fever' : 'spin', {
      subtitle: rushMode ? `⚡ 確變 RUSH 右打中（剩 ${rushLeft} 轉）` : `保留消化中（期待度：${orb.tier.label}）`
    });

    digitsRolling = [true, true, true];
    dramaText = '';
    updateDigitsUI();

    const speed = pachinkoFX.getSpeedFactor();
    const spinStep = () => {
      if (!containerRef || myToken !== mountToken || mySpinId !== activeSpinId || !spinning) return;
      for (let i = 0; i < 3; i += 1) {
        if (digitsRolling[i]) digits[i] = 1 + Math.floor(Math.random() * 9);
      }
      updateDigitsUI();
      if (digitsRolling.some(Boolean)) {
        timers?.setTimeout(spinStep, 60);
      }
    };
    spinStep();

    // 左數字停
    await new Promise((r) => timers?.setTimeout(r, Math.round((rushMode ? 240 : 420) * speed)));
    if (!containerRef || myToken !== mountToken || mySpinId !== activeSpinId) return;
    digits[0] = targetNum;
    digitsRolling[0] = false;
    audio.reelStop(0);
    updateDigitsUI();

    // 右數字停
    await new Promise((r) => timers?.setTimeout(r, Math.round((rushMode ? 220 : 400) * speed)));
    if (!containerRef || myToken !== mountToken || mySpinId !== activeSpinId) return;
    digits[2] = isReach ? targetNum : ((targetNum + 1 + Math.floor(Math.random() * 7)) % 9) + 1;
    digitsRolling[2] = false;
    audio.reelStop(2);
    updateDigitsUI();

    if (isReach) {
      ykState = 'reach';
      updateYakumonoUI();
      lcdCtrl?.setState('reach', {
        subtitle: orb.tier.id === 'rainbow' ? '🌈 彩虹確定!! 100% 必中!' : '🚨 激熱聽牌！準備決戰!'
      });

      const isHot = orb.win || ['red', 'gold', 'rainbow'].includes(orb.tier.id);
      if (isHot && !rushMode) {
        pachinkoFX.setAura(orb.tier.id === 'rainbow' ? 'rainbow' : 'red', 2400);
        audio.pachinkoAlert();
        dramaText = '🚨 警告！';
        updateDigitsUI();
        await new Promise((r) => timers?.setTimeout(r, Math.round(420 * speed)));
        if (!containerRef || myToken !== mountToken || mySpinId !== activeSpinId) return;
        dramaText = '🔥 覺醒！';
        updateDigitsUI();
        await new Promise((r) => timers?.setTimeout(r, Math.round(420 * speed)));
        if (!containerRef || myToken !== mountToken || mySpinId !== activeSpinId) return;
        dramaText = '⚔️ 決戰！快按 PUSH！';
        updateDigitsUI();

        await awaitPushPress(Math.round(2800 * (speed < 1 ? 0.7 : 1)));
        if (!containerRef || myToken !== mountToken || mySpinId !== activeSpinId) return;
      } else {
        await new Promise((r) => timers?.setTimeout(r, Math.round((rushMode ? 300 : 680) * speed)));
        if (!containerRef || myToken !== mountToken || mySpinId !== activeSpinId) return;
      }
    }

    // 中央數字揭曉
    digits[1] = orb.win ? targetNum : ((targetNum % 9) + 1);
    digitsRolling[1] = false;
    audio.reelStop(1);
    dramaText = '';
    updateDigitsUI();

    if (orb.win) {
      await triggerBigWin(targetNum, myToken);
    } else {
      ykState = rushMode ? 'open' : '';
      updateYakumonoUI();
      if (rushMode && rushLeft === 0) {
        rushMode = false;
        boardCtrl?.setRushMode(false);
        boardCtrl?.setAttackerOpen(false);
        pachinkoFX.setFeverMode(false);
        showToast(`⚡ RUSH 確變結束！本次共連莊 ${bonusStreak} 回`, 'info');
        bonusStreak = 0;
        lcdCtrl?.setState('idle', { subtitle: '回到通常模式，歡迎繼續挑戰！' });
        updateConsoleUI();
      }
    }
  } finally {
    if (mySpinId === activeSpinId) {
      spinning = false;
      bonusActive = false;
      spinStartedAt = 0;
      digitsRolling = [false, false, false];
      dramaText = '';
      updateDigitsUI();
      updateConsoleUI();
      if (containerRef && view === 'machine' && myToken === mountToken && holds.length > 0) {
        timers?.setTimeout(maybeStartNextSpin, rushMode ? 240 : 420);
      }
    }
  }
}

async function triggerBigWin(num, myToken) {
  const sp = activeSpec();
  bonusActive = true;
  bonusStreak += 1;
  ykState = 'open';
  updateYakumonoUI();

  try {
    const cfg = burstConfig.getState();
    const rolled = burstConfig.rollBurstMultiplier(10);
    const effectiveMult = Math.min(10, Math.max(cfg.pachinkoBallMultiplier, rolled));
    const [bMin, bMax] = sp.bonusBalls;
    const payoutBalls = bMin + Math.floor(Math.random() * (bMax - bMin + 1));
    const chipDividend = Math.round(payoutBalls * ic.rate * 0.25 * effectiveMult);
    const enterRush = rushMode
      ? Math.random() < sp.rushContinue
      : (num % 2 === 1 || Math.random() < burstConfig.scaleProbability(sp.rushEntry, 0.9));

    feverFountainActive = true;
    activeBurstMult = effectiveMult;
    ykState = 'open';
    updateYakumonoUI();
    updateConsoleUI();

    audio.burstAlertSlam();
    audio.rushBeat();
    activeWfAudio?.stop();
    activeWfAudio = audio.waterfallLoop(6200);
    boardCtrl?.setAttackerOpen(true);
    boardCtrl?.setRushMode(true);
    boardCtrl?.spawnBonusWaterfall(38);
    boardCtrl?.startFeverFountain({
      durationMs: 6000,
      mult: effectiveMult,
      onGoldCredit: (val) => {
        ic.balls += val;
        if (tournamentCtx) tournamentCtx.addScore(val);
        else {
          const div = Math.max(1, Math.round(val * ic.rate * 0.1));
          wallet.credit(div, false);
          pkoSession.returned += div;
        }
        updateBallHud();
      },
      onSilverCredit: (val) => {
        ic.balls += val;
        if (tournamentCtx) tournamentCtx.addScore(val);
        updateBallHud();
      },
      onDone: () => {
        feverFountainActive = false;
        activeWfAudio?.stop();
        activeWfAudio = null;
        saveIc();
        updateYakumonoUI();
        updateConsoleUI();
      }
    });
    wallet.credit(chipDividend, false);
    pkoSession.returned += chipDividend;
    pkoSession.jackpots += 1;
    recordGameRound({
      gameId: 'pachinko',
      mode: tournamentCtx ? '錦標賽' : '單人',
      bet: 0,
      payout: chipDividend,
      net: chipDividend,
      resultBadge: `${num}${num}${num} 大獎大發 ×${effectiveMult}`,
      detailText: `FEVER 噴出 +${fmt(payoutBalls)} 顆鋼珠｜額外紅利 +$${fmt(chipDividend)}｜連莊 ×${String(bonusStreak).padStart(2, '0')}`,
      isWin: true,
      isBigWin: true
    });
    fx.goldenRain(58);
    lcdCtrl?.setState('win', {
      title: `FEVER ×${effectiveMult}!`,
      subtitle: `爆量出珠中・BONUS ×${String(bonusStreak).padStart(2, '0')}！`,
      payout: payoutBalls
    });

    await safePlayYakumono({
      title: `${num}${num}${num} 大獎大發 ×${effectiveMult}!`,
      subtitle: `中央瀑布狂噴！額外 +$${fmt(chipDividend)}`,
      tier: 'rainbow',
      duration: 1350
    });
    if (!containerRef || myToken !== mountToken) return;

    ic.balls += payoutBalls;
    saveIc();
    updateBallHud();
    showToast(`🎉 大獎大發 ×${effectiveMult}！+${fmt(payoutBalls)} 球＆+$${fmt(chipDividend)} 籌碼！`, 'gold');
    const totalChipEquiv = payoutBalls * ic.rate + chipDividend;
    if (tournamentCtx) {
      const feed = num === 7 ? `🔥 ${onlineService.getState().profile.nickname} 轉出 777 大發 ×${effectiveMult} (+${fmt(payoutBalls)}球)！` : '';
      tournamentCtx.addScore(payoutBalls, feed);
    } else {
      if (totalChipEquiv >= 1000) {
        onlineService.publishAnnouncement({
          game: '柏青哥',
          amount: totalChipEquiv,
          text: `🔥 恭喜【${onlineService.getState().profile.nickname}】在【柏青哥】觸發 FEVER 大發 ×${effectiveMult}，狂贏 +${fmt(totalChipEquiv)} 籌碼！`
        });
      }
      onlineService.flushWalletSync();
      if (num === 7) {
        onlineService.tryClaimGlobalJackpot({ game: '柏青哥', chance: 0.25 });
      }
    }

    if (enterRush) {
      rushMode = true;
      rushLeft = sp.rushSpins;
      pachinkoFX.setFeverMode(true, {
        combo: bonusStreak,
        totalWin: ic.balls,
        label: '確變 RUSH'
      });
      showToast('👉 突入確變 RUSH！一鍵切至「右打」加速連莊！', 'gold');
    } else {
      rushMode = false;
      rushLeft = 0;
      boardCtrl?.setRushMode(false);
      pachinkoFX.setFeverMode(false);
      bonusStreak = 0;
    }

    boardCtrl?.setAttackerOpen(rushMode);
  } finally {
    bonusActive = false;
    updateYakumonoUI();
    updateConsoleUI();
  }
}

// ---------- Continuous Ball Firing Loop ----------

function scheduleNextFire() {
  if (fireTimer) {
    timers?.clearTimeout(fireTimer);
    fireTimer = 0;
  }
  recoverStalledSpinIfNeeded();
  if (!containerRef || view !== 'machine' || stopHit || (!firing && !sliderFiring && !autoPlay)) return;

  // 若餘球歸零且籌碼足夠，自動借珠 125 顆立刻繼續打
  if (ic.balls <= 0) {
    if (!ensureBallsOrAutoLend()) {
      stopAllFiring();
      return;
    }
  }

  const fired = boardCtrl?.fireBall(power / 100);
  if (fired) {
    ic.balls = Math.max(0, ic.balls - 1);
    saveIc();
    updateBallHud();
    onlineService.contributeJackpot(ic.rate);
  }

  fireTimer = timers.setTimeout(scheduleNextFire, rushMode ? 250 : 380);
}

// ---------- Render Select Panel ----------

function renderSelectView() {
  const sp = activeSpec();
  const chips = wallet.getBalance();
  const lendCost = 125 * ic.rate;

  containerRef.innerHTML = `
    <div class="pko-select-wrap">
      <div class="pko-select-hero">
        <h2>🎯 正宗日式柏青哥</h2>
        <p>真實 2D 物理鋼珠 · 裂開餃子機關 · 確變右打連莊 · TUC 換金</p>
      </div>

      <div class="pko-sec-label">💴 1. 選擇倍率（貸球費率）</div>
      <div class="pko-rate-grid">
        ${RATES.map((r) => `
          <button type="button" class="pko-choice-card ${ic.rate === r.rate ? 'active' : ''}" data-rate="${r.rate}">
            <strong>${r.label}</strong>
            <small>${r.desc}</small>
          </button>
        `).join('')}
      </div>

      <div class="pko-sec-label">🎰 2. 選擇機台規格（Spec）</div>
      <div class="pko-spec-list">
        ${Object.values(SPECS).map((s) => `
          <button type="button" class="pko-choice-card ${ic.specId === s.id ? 'active' : ''}" data-spec="${s.id}">
            <strong>${s.icon} ${s.name}</strong>
            <small>${s.desc}</small>
            <div class="pko-spec-meta">
              <span class="pko-tag">機率 1/${s.id === 'burst' ? ic.burstDenom : s.denom}</span>
              <span class="pko-tag">突入 ${Math.round(s.rushEntry * 100)}%</span>
              <span class="pko-tag">繼續 ${Math.round(s.rushContinue * 100)}%</span>
            </div>
          </button>
        `).join('')}
        ${ic.specId === 'burst' ? `
          <div class="pko-rate-grid">
            <button type="button" class="btn-dark ${ic.burstDenom === 99 ? 'btn-gold' : ''}" data-burst="99">加速體驗 1/99</button>
            <button type="button" class="btn-dark ${ic.burstDenom === 319 ? 'btn-gold' : ''}" data-burst="319">王道真實 1/319</button>
          </div>
        ` : ''}
      </div>

      <div class="pko-ic-box">
        <div class="pko-ic-row">
          <span>💳 IC 卡持玉：<strong class="text-gold">${fmt(ic.balls)} 顆</strong>（${ic.rate}圓區）</span>
          <span style="color:#6ee7b7;">錢包 ${fmt(chips)}</span>
        </div>
        <div class="pko-ic-btns">
          <button type="button" class="btn-emerald" id="pko-sel-lend">💴 貸球 +125 (${fmt(lendCost)})</button>
          <button type="button" class="btn-dark" id="pko-sel-settle" ${ic.balls <= 0 ? 'disabled' : ''}>💳 IC卡結算</button>
        </div>
        ${ic.snacks.length ? `
          <div class="pko-snacks-strip">
            <span style="color:#b6add4;">景品收藏：</span>
            ${ic.snacks.map((sn) => `<span class="pko-snack-chip">${sn.icon} ${sn.name}</span>`).join('')}
          </div>
        ` : ''}
      </div>

      <button type="button" class="btn-gold" id="pko-enter-btn" style="min-height:52px;font-size:17px;">
        🎯 入座開打（${ic.rate}圓區 · ${sp.icon} ${sp.id === 'burst' ? `1/${ic.burstDenom}` : sp.denomLabel}）
      </button>
    </div>
    <div id="pko-modal-layer"></div>
  `;

  bindSelectEvents();
  renderModalLayer();
}

function bindSelectEvents() {
  if (!containerRef) return;

  containerRef.querySelectorAll('[data-rate]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextRate = Number(btn.dataset.rate);
      if (nextRate === ic.rate) return;
      // 切換倍率時自動將舊倍率鋼珠無損結算回錢包，防止匯率套利
      if (ic.balls > 0) {
        const refund = ic.balls * ic.rate;
        wallet.credit(refund, false);
        showToast(`切換倍率已自動退還 ${fmt(refund)} 籌碼至錢包`, 'info');
        ic.balls = 0;
      }
      ic.rate = nextRate;
      saveIc();
      audio.btn();
      renderSelectView();
    });
  });

  containerRef.querySelectorAll('[data-spec]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ic.specId = btn.dataset.spec;
      saveIc();
      audio.btn();
      renderSelectView();
    });
  });

  containerRef.querySelectorAll('[data-burst]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ic.burstDenom = Number(btn.dataset.burst);
      saveIc();
      audio.btn();
      renderSelectView();
    });
  });

  containerRef.querySelector('#pko-sel-lend')?.addEventListener('click', () => {
    if (lendBalls(125)) renderSelectView();
  });

  containerRef.querySelector('#pko-sel-settle')?.addEventListener('click', settleImmediately);

  containerRef.querySelector('#pko-enter-btn')?.addEventListener('click', () => {
    audio.btn();
    if (ic.balls <= 0 && wallet.canAfford(125 * ic.rate)) {
      lendBalls(125);
    }
    view = 'machine';
    renderMachineView();
  });
}

// ---------- Render Machine Cabinet ----------

function renderMachineView() {
  destroyControllers();
  containerRef.innerHTML = `
    <div class="pko-machine">
      <div class="pko-topbar">
        <div class="pko-ball-pill" id="pko-ball-pill">⚪ ${fmt(ic.balls)} 球</div>
        <div class="pko-top-actions">
          <button type="button" class="gh-entry-btn" id="pko-hist-btn" aria-label="遊玩紀錄">📜 紀錄</button>
          <button type="button" class="btn-emerald pko-mini-btn" id="pko-lend-btn">💴+125</button>
          <button type="button" class="btn-dark pko-mini-btn" id="pko-settle-btn">💳結算</button>
          <button type="button" class="btn-dark pko-mini-btn" id="pko-switch-btn">🔄換台</button>
        </div>
      </div>

      <div class="pko-yakumono ${ykState}" id="pko-yakumono">
        <span class="pko-yk-half pko-yk-left">🥟</span>
        <span class="pko-yk-core">🥟 黃金元寶餃子機關</span>
        <span class="pko-yk-half pko-yk-right">🥟</span>
      </div>

      <div class="pko-board-stage">
        <div class="pko-board-wrap">
          <canvas class="pko-physics-canvas" id="pko-physics-canvas"></canvas>

          <div class="pko-live-pill" id="pko-live-pill">⚪ 待機中・按自動打或發射</div>
          <div class="pko-burst-badge hidden" id="pko-burst-badge">🔥 爆珠倍率 ×2</div>

          <div class="pko-embedded-lcd" id="pko-embedded-lcd">
            <div class="pko-digits-overlay">
              <div class="${digitClass(digits[0], 0)}" data-d="0">${digits[0]}</div>
              <div class="${digitClass(digits[1], 1)}" data-d="1">${digits[1]}</div>
              <div class="${digitClass(digits[2], 2)}" data-d="2">${digits[2]}</div>
            </div>
            <div class="pko-drama-banner hidden" id="pko-drama-banner"></div>
          </div>

          <div class="pko-holds">
            ${Array.from({ length: MAX_HOLDS }, (_, i) => `<span class="pko-hold-orb" data-h="${i}"></span>`).join('')}
          </div>

          <div class="pko-warn-banner hidden" id="pko-warn-banner">💡 平常建議拉回「左打」瞄準始動口</div>
          <div class="pko-right-hint hidden" id="pko-right-hint">👉 切換右打！</div>
          <div class="pko-zone-pill" id="pko-zone-pill">👈 左打：瞄準中央始動口</div>
        </div>
      </div>

      <div class="pko-console">
        <div class="pko-console-top">
          <button type="button" class="btn-dark" id="pko-stop-btn">⏸️ 止打</button>
          <button type="button" class="btn-dark" id="pko-auto-btn">⚡ 自動打</button>
          <button type="button" class="btn-dark" id="pko-side-btn">👈 左打中</button>
        </div>
        <div class="pko-console-main">
          <button type="button" class="pko-push-btn" id="pko-push-btn">
            <span>PUSH</span>
            <small>待機</small>
          </button>
          <div class="pko-handle-box">
            <div class="pko-slider-row">
              <span>左打</span>
              <input type="range" min="22" max="100" value="${power}" class="pko-slider" id="pko-power-slider" aria-label="發射力道滑桿" />
              <span>右打</span>
            </div>
            <button type="button" class="btn-gold pko-fire-pad" id="pko-fire-pad">🎯 按住發射鋼珠</button>
          </div>
        </div>
      </div>
    </div>
    <div id="pko-modal-layer"></div>
  `;

  // 掛載 2D 物理鋼珠釘盤
  const canvas = containerRef.querySelector('#pko-physics-canvas');
  boardCtrl = createPachinkoBoard(canvas, {
    onPegHit: () => audio.ballClink(),
    onStartPocket: () => enqueueHold(),
    onRightGate: () => {
      if (rushMode) enqueueHold();
    },
    onAttackerHit: () => {
      audio.ballAttacker();
      ic.balls += 15;
      saveIc();
      updateBallHud();
    }
  });
  boardCtrl.setRushMode(rushMode);
  boardCtrl.setAttackerOpen(rushMode || bonusActive);

  // 掛載內嵌 16:9 看板娘液晶螢幕
  const lcdHost = containerRef.querySelector('#pko-embedded-lcd');
  lcdCtrl = lcdStage.mountDocked(lcdHost, {
    initialState: rushMode ? 'fever' : 'idle',
    subtitle: rushMode ? '⚡ 確變 RUSH 右打連莊中！' : '彈鋼珠進始動口轉大獎！'
  });

  updateHoldsUI();
  updateYakumonoUI();
  updateConsoleUI();
  bindMachineEvents();
  renderModalLayer();
}

function bindMachineEvents() {
  if (!containerRef) return;

  containerRef.querySelector('#pko-hist-btn')?.addEventListener('click', () => {
    audio.btn();
    openGameHistoryModal(document.querySelector('#app-shell') || containerRef, { gameId: 'pachinko' });
  });
  containerRef.querySelector('#pko-lend-btn')?.addEventListener('click', () => lendBalls(125));
  containerRef.querySelector('#pko-settle-btn')?.addEventListener('click', settleImmediately);
  containerRef.querySelector('#pko-switch-btn')?.addEventListener('click', () => {
    stopAllFiring();
    destroyControllers();
    pachinkoFX.setFeverMode(false);
    view = 'select';
    audio.btn();
    renderSelectView();
  });

  containerRef.querySelector('#pko-stop-btn')?.addEventListener('click', () => {
    stopHit = !stopHit;
    audio.btn();
    if (stopHit) {
      if (fireTimer) { timers?.clearTimeout(fireTimer); fireTimer = 0; }
    } else if (autoPlay || firing) {
      scheduleNextFire();
    }
    updateConsoleUI();
  });

  containerRef.querySelector('#pko-auto-btn')?.addEventListener('click', () => {
    const next = !autoPlay;
    if (next) {
      if (!ensureBallsOrAutoLend()) {
        autoPlay = false;
        updateConsoleUI();
        return;
      }
      autoPlay = true;
      stopHit = false;
      audio.btn();
      updateConsoleUI();
      scheduleNextFire();
    } else {
      autoPlay = false;
      audio.btn();
      updateConsoleUI();
      if (!firing && !sliderFiring && fireTimer) { timers?.clearTimeout(fireTimer); fireTimer = 0; }
    }
  });

  containerRef.querySelector('#pko-side-btn')?.addEventListener('click', () => {
    power = power >= 68 ? 64 : 88;
    audio.btn();
    updateConsoleUI();
  });

  const slider = containerRef.querySelector('#pko-power-slider');
  if (slider) {
    slider.addEventListener('pointerdown', () => {
      power = Number(slider.value);
      if (ensureBallsOrAutoLend()) {
        stopHit = false;
        sliderFiring = true;
        updateConsoleUI();
        scheduleNextFire();
      }
    });
    slider.addEventListener('input', () => {
      power = Number(slider.value);
      if (ic.balls <= 0) ensureBallsOrAutoLend();
      updateConsoleUI();
    });
    const endSlider = () => {
      sliderFiring = false;
      updateConsoleUI();
      if (!autoPlay && !firing && fireTimer) {
        timers?.clearTimeout(fireTimer);
        fireTimer = 0;
      }
    };
    slider.addEventListener('pointerup', endSlider);
    slider.addEventListener('pointercancel', endSlider);
  }

  containerRef.querySelector('#pko-push-btn')?.addEventListener('click', () => {
    if (pushActive && pushResolver) {
      pushResolver();
    } else {
      audio.pushImpact();
    }
  });

  // 按住發射pad（Pointer Events）
  const firePad = containerRef.querySelector('#pko-fire-pad');
  if (firePad) {
    const startHold = (e) => {
      e.preventDefault();
      if (!ensureBallsOrAutoLend()) return;
      if (stopHit) { stopHit = false; }
      firing = true;
      updateConsoleUI();
      scheduleNextFire();
    };
    const endHold = () => {
      firing = false;
      updateConsoleUI();
      if (!autoPlay && !sliderFiring && fireTimer) {
        timers?.clearTimeout(fireTimer);
        fireTimer = 0;
      }
    };
    firePad.addEventListener('pointerdown', startHold);
    firePad.addEventListener('pointerup', endHold);
    firePad.addEventListener('pointercancel', endHold);
  }
}

// ---------- 2-Step Prize Counter -> TUC Exchange Modal ----------

function renderModalLayer() {
  const layer = containerRef?.querySelector('#pko-modal-layer');
  if (!layer) return;
  if (!exchangeModal) {
    layer.innerHTML = '';
    return;
  }

  const { step, info } = exchangeModal;
  if (step === 'prize') {
    layer.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card">
          <div class="modal-title">🎁 景品櫃台 · 鋼珠換算</div>
          <div class="pko-prize-grid">
            <div class="pko-prize-row"><span>總持玉數</span><strong class="text-gold">${fmt(info.balls)} 顆（${info.rate}圓區）</strong></div>
            <div class="pko-prize-row"><span>🥇 大金塊代幣 (500球)</span><strong>× ${info.big}</strong></div>
            <div class="pko-prize-row"><span>🥈 中金塊代幣 (125球)</span><strong>× ${info.mid}</strong></div>
            <div class="pko-prize-row"><span>🥉 小金塊代幣 (25球)</span><strong>× ${info.small}</strong></div>
            ${info.snack ? `<div class="pko-prize-row"><span>零頭贈送小零食</span><strong>${info.snack.icon} ${info.snack.name}</strong></div>` : ''}
            <div class="pko-prize-row" style="border-top:1px solid rgba(255,255,255,0.15);padding-top:6px;">
              <span>預計可換回籌碼</span><strong style="color:#6ee7b7;">+${fmt(info.totalChips)}</strong>
            </div>
          </div>
          <div class="modal-actions" style="flex-direction:column;">
            <button type="button" class="btn-gold" id="pko-to-tuc-btn">🪟 前往神秘 TUC 換金所</button>
            <button type="button" class="btn-dark" id="pko-quick-settle-btn">⚡ 一鍵直接入帳</button>
            <button type="button" class="btn-dark" id="pko-modal-cancel-btn">取消繼續打</button>
          </div>
        </div>
      </div>
    `;
    layer.querySelector('#pko-to-tuc-btn')?.addEventListener('click', () => {
      audio.btn();
      exchangeModal.step = 'tuc';
      renderModalLayer();
    });
    layer.querySelector('#pko-quick-settle-btn')?.addEventListener('click', () => completeTucExchange(false));
    layer.querySelector('#pko-modal-cancel-btn')?.addEventListener('click', () => {
      exchangeModal = null;
      renderModalLayer();
    });
    return;
  }

  // Step 2: TUC Cash Exchange Window
  layer.innerHTML = `
    <div class="modal-backdrop">
      <div class="modal-card">
        <div class="modal-title">🪟 神秘 TUC 換金所</div>
        <div class="pko-tuc-window">
          <div style="font-size:40px;">🪟✨</div>
          <div style="font-size:12px;color:#cbd5e1;margin-top:6px;">
            窗內伸出一隻神秘的手：<br/>「請將金塊代幣放進小托盤中…」
          </div>
          <div style="font-size:22px;font-weight:900;color:#6ee7b7;margin-top:8px;">
            +${fmt(info.totalChips)} 籌碼
          </div>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn-gold" id="pko-tuc-confirm-btn">💴 投入代幣換現金</button>
        </div>
      </div>
    </div>
  `;
  layer.querySelector('#pko-tuc-confirm-btn')?.addEventListener('click', () => completeTucExchange(false));
}

function render() {
  if (!containerRef) return;
  if (view === 'machine') renderMachineView();
  else renderSelectView();
}

function destroyControllers() {
  if (fireTimer) {
    timers?.clearTimeout(fireTimer);
    fireTimer = 0;
  }
  if (pushTimer) {
    timers?.clearTimeout(pushTimer);
    pushTimer = 0;
  }
  activeSpinId += 1;
  spinStartedAt = 0;
  spinning = false;
  bonusActive = false;
  feverFountainActive = false;
  activeWfAudio?.stop();
  activeWfAudio = null;
  digitsRolling = [false, false, false];
  dramaText = '';
  pushActive = false;
  pushResolver = null;
  boardCtrl?.destroy();
  boardCtrl = null;
  lcdCtrl?.unmount();
  lcdCtrl = null;
}

export function mount(container, opts = {}) {
  containerRef = container;
  mountToken += 1;
  timers = createTimers();
  tournamentCtx = opts?.tournament || null;
  ic = tournamentCtx
    ? { rate: 1, specId: 'sweet', burstDenom: 99, balls: 9999, totalIn: 0, totalOut: 0 }
    : loadIcState();
  view = tournamentCtx ? 'machine' : 'select';
  exchangeModal = null;
  firing = false;
  sliderFiring = false;
  autoPlay = false;
  stopHit = false;
  activeSpinId += 1;
  spinStartedAt = 0;
  spinning = false;
  bonusActive = false;
  feverFountainActive = false;
  activeWfAudio?.stop();
  activeWfAudio = null;
  digitsRolling = [false, false, false];
  dramaText = '';
  render();

  walletUnsub = wallet.subscribe(() => {
    if (containerRef && view === 'select' && !exchangeModal) {
      renderSelectView();
    }
  });
}

export function unmount() {
  flushPachinkoSession('離開機台');
  mountToken += 1;
  if (walletUnsub) {
    walletUnsub();
    walletUnsub = null;
  }
  stopAllFiring();
  destroyControllers();
  pachinkoFX.clearAll();
  saveIc();
  tournamentCtx = null;
  timers?.clearAll();
  timers = null;
  containerRef = null;
}
