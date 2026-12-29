import { wallet } from '../core/wallet.js';
import { audio } from '../core/audio.js';
import { fx } from '../core/fx.js';
import { pachinkoFX } from '../core/pachinkoFX.js';
import { lcdStage } from '../core/lcdStage.js';
import { burstConfig } from '../core/burstConfig.js';
import { recordGameRound } from '../core/gameHistory.js';
import { openGameHistoryModal } from '../ui/historyModal.js';
import {
  AI_BANKROLL_OPTIONS,
  DEFAULT_AI_BANKROLL,
  pickOpponents,
  chargeAi,
  creditAi,
  checkBankrupt,
  clearRoundFlags
} from '../core/aiRoster.js';
import { openUnifiedSetupModal, renderAiStripBar } from '../components/tableSetupModal.js';
import { createTimers, fmt, showToast } from '../core/ui.js';

const SUITS = [
  { sym: '♠', red: false },
  { sym: '♥', red: true },
  { sym: '♦', red: true },
  { sym: '♣', red: false }
];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const COUNTS = [
  { n: 1, label: '1人 單人' },
  { n: 2, label: '2人 (1v1)' },
  { n: 3, label: '3人 (1v2)' },
  { n: 4, label: '4人 (1v3)' }
];
const ANTES = [100, 500, 1000];

let timers = null;
let containerRef = null;
let state = {
  phase: 'setup', // 'setup' | 'bet' | 'player' | 'dealer' | 'done'
  playerCount: 1,
  aiInitCash: DEFAULT_AI_BANKROLL,
  rosterOffset: 0,
  tableAis: [],
  aiHands: [], // { aiIdx, hand, bet, status }
  tableShake: false,
  allBankrupt: false,
  clearBonus: 0,
  deck: [],
  playerHand: [],
  dealerHand: [],
  bet: 500,
  lastBet: 500,
  winStreak: 0,
  holeHidden: true,
  flipReveal: false,
  message: '選擇籌碼下注，點擊「發牌」對決莊家！'
};

function createShoe() {
  const shoe = [];
  for (let d = 0; d < 6; d += 1) {
    for (const suit of SUITS) {
      for (const rank of RANKS) {
        shoe.push({ rank, suit: suit.sym, red: suit.red });
      }
    }
  }
  for (let i = shoe.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [shoe[i], shoe[j]] = [shoe[j], shoe[i]];
  }
  return shoe;
}

function drawCard() {
  if (state.deck.length < 24) state.deck = createShoe();
  return state.deck.pop();
}

function handValue(hand) {
  let sum = 0;
  let aces = 0;
  for (const c of hand) {
    if (c.rank === 'A') { sum += 11; aces += 1; }
    else if (['J', 'Q', 'K'].includes(c.rank)) sum += 10;
    else sum += Number(c.rank);
  }
  while (sum > 21 && aces > 0) {
    sum -= 10;
    aces -= 1;
  }
  return sum;
}

function renderCard(card, hidden = false, flip = false) {
  if (hidden) return `<div class="playing-card back">?</div>`;
  const cls = ['playing-card', card.red ? 'red' : '', flip ? 'flip' : ''].filter(Boolean).join(' ');
  return `
    <div class="${cls}">
      <div class="card-corner">${card.rank}${card.suit}</div>
      <div class="card-center">${card.suit}</div>
      <div class="card-corner bottom">${card.rank}${card.suit}</div>
    </div>
  `;
}

function initTable(playerCount, aiInitCash, bet) {
  state.playerCount = playerCount;
  state.aiInitCash = aiInitCash;
  state.bet = bet;
  state.lastBet = bet;
  state.tableAis = playerCount >= 2 ? pickOpponents(playerCount - 1, aiInitCash, state.rosterOffset) : [];
  state.aiHands = [];
  state.playerHand = [];
  state.dealerHand = [];
  state.allBankrupt = false;
  state.clearBonus = 0;
  state.tableShake = false;
  state.phase = 'bet';
  state.message = playerCount >= 2
    ? `同桌 ${playerCount} 人已就位！下注對抗莊家，把 AI 熬到破產奪霸主！`
    : '選擇籌碼下注，點擊「發牌」對決莊家！';
  if (state.deck.length < 24) state.deck = createShoe();
  render();
}

function openSettings() {
  audio.btn();
  openUnifiedSetupModal(containerRef, {
    title: '🃏 21 點・換桌設定',
    subtitle: '可選 1 人單挑莊家，或 2～4 人同桌賭客對抗',
    allowSolo: true,
    playerCount: state.playerCount,
    aiInitCash: state.aiInitCash,
    bet: state.lastBet,
    betOptions: ANTES,
    betLabel: '預設底注'
  }, ({ playerCount, aiInitCash, bet }) => {
    if (state.phase === 'player' || state.phase === 'dealer') {
      wallet.credit(state.bet, false);
    }
    state.rosterOffset += 1;
    initTable(playerCount, aiInitCash, bet);
  });
}

function aiMeta(ai, idx) {
  if (ai.bankrupt) return '已淘汰';
  const entry = state.aiHands.find((h) => h.aiIdx === idx);
  if (!entry) return ai.title;
  const val = handValue(entry.hand);
  if (entry.status === 'win') return `✅ 勝 ${val}點`;
  if (entry.status === 'bj') return `🔥 BJ!`;
  if (entry.status === 'push') return `🤝 平 ${val}點`;
  if (entry.status === 'lose') return `❌ 敗 ${val}點`;
  if (entry.status === 'bust') return `💥 爆 ${val}點`;
  return `${val}點 · 押$${fmt(entry.bet)}`;
}

function render() {
  if (!containerRef) return;

  if (state.phase === 'setup') {
    containerRef.innerHTML = `
      <div class="game-screen bj-screen">
        <div class="sev-ante-panel">
          <div class="sev-hero-card">
            <div style="font-size:23px;font-weight:900;color:#fef08a;">🃏 經典 21 點</div>
            <div style="font-size:11.5px;color:#cbd5e1;line-height:1.4;">
              支援 <b>1 人單機</b> 或 <b>2～4 人同桌對抗莊家</b>！<br/>
              同桌 AI 各自押注要牌，輸光破產離桌，全場清桌獎金 <b>×5</b>！
            </div>
            <div style="font-size:11.5px;color:#7dd3fc;font-weight:800;">對戰總人數</div>
            <div class="tsm-counts" style="grid-template-columns:repeat(4, minmax(0, 1fr));">
              ${COUNTS.map((c) => `
                <button type="button" class="tsm-count-btn ${state.playerCount === c.n ? 'active' : ''}" data-bj-cnt="${c.n}">${c.label}</button>
              `).join('')}
            </div>
            ${state.playerCount >= 2 ? `
              <div style="font-size:11.5px;color:#6ee7b7;font-weight:800;">💰 AI 初始籌碼</div>
              <div class="pk-bank-row">
                ${AI_BANKROLL_OPTIONS.map((amt) => `
                  <button type="button" class="pk-bank-btn ${state.aiInitCash === amt ? 'active' : ''}" data-bj-bank="${amt}">$${fmt(amt)}</button>
                `).join('')}
              </div>
            ` : ''}
            <div style="font-size:11.5px;color:#fde68a;font-weight:800;">預設單注／底注</div>
            <div class="sev-ante-row">
              ${ANTES.map((a) => `
                <button type="button" class="sev-ante-btn ${state.bet === a ? 'active' : ''}" data-bj-ante="${a}">$${fmt(a)}</button>
              `).join('')}
            </div>
            <button type="button" class="btn-gold sev-cta-btn" id="bj-setup-go">🚀 進入牌桌（$${fmt(state.bet)}）</button>
          </div>
        </div>
      </div>
    `;
    containerRef.querySelectorAll('[data-bj-cnt]').forEach((b) => {
      b.addEventListener('click', () => { audio.btn(); state.playerCount = Number(b.dataset.bjCnt); render(); });
    });
    containerRef.querySelectorAll('[data-bj-bank]').forEach((b) => {
      b.addEventListener('click', () => { audio.btn(); state.aiInitCash = Number(b.dataset.bjBank); render(); });
    });
    containerRef.querySelectorAll('[data-bj-ante]').forEach((b) => {
      b.addEventListener('click', () => { audio.btn(); state.bet = Number(b.dataset.bjAnte); render(); });
    });
    containerRef.querySelector('#bj-setup-go')?.addEventListener('click', () => {
      audio.chip();
      initTable(state.playerCount, state.aiInitCash, state.bet);
    });
    return;
  }

  const dealerShown = state.holeHidden && state.dealerHand.length > 0
    ? handValue([state.dealerHand[0]])
    : handValue(state.dealerHand);
  const playerScore = handValue(state.playerHand);
  const canDouble = state.phase === 'player' && state.playerHand.length === 2 && wallet.canAfford(state.bet);
  const stripHtml = renderAiStripBar(state.tableAis, {
    settingsBtnId: 'bj-cfg-btn',
    historyBtnId: 'bj-hist-btn',
    soloLabel: '單人 21 點',
    showDeltas: state.phase === 'done',
    metaFn: aiMeta
  });

  const aiTableRowHtml = state.aiHands.length > 0 ? `
    <div class="bj-ai-table-row" style="grid-template-columns:repeat(${state.aiHands.length}, minmax(0, 1fr));">
      ${state.aiHands.map((entry) => {
        const ai = state.tableAis[entry.aiIdx];
        if (!ai) return '';
        const val = handValue(entry.hand);
        const cls = entry.status === 'win' || entry.status === 'bj' ? 'win' : (entry.status === 'lose' || entry.status === 'bust' ? 'lose' : '');
        const tag = entry.status === 'bj' ? 'BJ!' : entry.status === 'win' ? `勝 ${val}` : entry.status === 'push' ? `平 ${val}` : entry.status === 'bust' ? `爆 ${val}` : entry.status === 'lose' ? `敗 ${val}` : `${val}點`;
        return `
          <div class="bj-ai-seat-box ${cls}">
            <div class="bj-ai-seat-head">${ai.icon}${ai.name} · ${tag}</div>
            <div class="bj-mini-cards">
              ${entry.hand.map((c) => `<span class="bj-mini-card ${c.red ? 'red' : ''}">${c.rank}<small style="font-size:8px;">${c.suit}</small></span>`).join('')}
            </div>
          </div>
        `;
      }).join('')}
    </div>
  ` : '';

  const streakMult = burstConfig.getStreakMultiplier(state.winStreak);
  const streakBadgeHtml = state.winStreak >= 1
    ? `<div class="streak-badge ${state.winStreak >= 2 ? 'hot' : ''}">${state.winStreak >= 2 ? `🔥 ${state.winStreak} 連勝 · 爆倍率 ×${streakMult.toFixed(1)}` : '🔥 1 連勝（2連勝啟動 ×1.5）'}</div>`
    : '';

  containerRef.innerHTML = `
    <div class="game-screen bj-screen ${state.tableShake ? 'table-shake' : ''}">
      ${stripHtml}
      ${state.allBankrupt ? `<div class="pk-clear-banner">🏆 21 點清桌制霸！額外獎金 +$${fmt(state.clearBonus)}</div>` : ''}
      <div class="bj-table" style="gap:6px;">
        ${streakBadgeHtml}
        <div class="bj-hand-zone">
          <div class="bj-zone-label">
            <span>🎩 莊家</span>
            <span class="bj-score-badge">${state.dealerHand.length ? `${dealerShown}${state.holeHidden ? ' + ?' : ' 點'}` : '--'}</span>
          </div>
          <div class="bj-cards">
            ${state.dealerHand.map((c, idx) => renderCard(c, state.holeHidden && idx === 1, state.flipReveal && idx === 1)).join('')}
          </div>
        </div>

        ${aiTableRowHtml}

        <div class="bj-center-msg">${state.message}</div>

        <div class="bj-hand-zone">
          <div class="bj-cards">
            ${state.playerHand.map((c) => renderCard(c, false, false)).join('')}
          </div>
          <div class="bj-zone-label">
            <span>🧑 玩家</span>
            <span class="bj-score-badge">${state.playerHand.length ? `${playerScore} 點` : '--'}</span>
          </div>
        </div>
      </div>

      <div class="bj-controls">
        ${state.allBankrupt ? `
          <div class="bj-action-row single">
            <button type="button" class="btn-gold" id="bj-fresh-btn">🔄 邀請新一批 AI 重新開桌</button>
          </div>
        ` : (state.phase === 'bet' || state.phase === 'done') ? `
          <div class="bj-bet-summary">
            <span>目前押注：${fmt(state.bet)} 籌碼</span>
            <span>${state.phase === 'done' ? '牌面保留展示中，點下一局重發' : 'Blackjack 賠 1.5x'}</span>
          </div>
          <div class="chip-rack">
            <button type="button" class="chip-btn chip-100" data-add="100">+100</button>
            <button type="button" class="chip-btn chip-500" data-add="500">+500</button>
            <button type="button" class="chip-btn chip-1000" data-add="1000">+1K</button>
            <button type="button" class="chip-btn chip-clear" id="bj-clear-btn">重置</button>
          </div>
          <div class="bj-action-row single">
            <button type="button" class="btn-gold" id="bj-deal-btn">${state.phase === 'done' ? `▶️ 下一局 (${fmt(state.bet)})` : `🃏 發牌開始 (${fmt(state.bet)})`}</button>
          </div>
        ` : `
          <div class="bj-bet-summary">
            <span>本局押注：${fmt(state.bet)} 籌碼</span>
            <span>請選擇行動</span>
          </div>
          <div class="bj-action-row">
            <button type="button" class="btn-emerald" id="bj-hit-btn" ${state.phase !== 'player' ? 'disabled' : ''}>➕ 要牌</button>
            <button type="button" class="btn-crimson" id="bj-stand-btn" ${state.phase !== 'player' ? 'disabled' : ''}>✋ 停牌</button>
            <button type="button" class="btn-gold" id="bj-double-btn" ${canDouble ? '' : 'disabled'}>×2 雙倍</button>
          </div>
        `}
      </div>
    </div>
  `;

  state.flipReveal = false;
  bindEvents();
}

function bindEvents() {
  if (!containerRef) return;
  containerRef.querySelector('#bj-cfg-btn')?.addEventListener('click', openSettings);
  containerRef.querySelector('#bj-hist-btn')?.addEventListener('click', () => {
    audio.btn();
    openGameHistoryModal(document.querySelector('#app-shell') || containerRef, { gameId: 'blackjack' });
  });
  containerRef.querySelector('#bj-fresh-btn')?.addEventListener('click', () => {
    audio.btn();
    state.rosterOffset += Math.max(1, state.playerCount - 1);
    initTable(state.playerCount, state.aiInitCash, state.lastBet);
  });

  containerRef.querySelectorAll('.chip-btn[data-add]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const add = Number(btn.dataset.add);
      if (state.bet + add > wallet.getBalance()) {
        showToast('籌碼不足以增加下注！', 'error');
        audio.lose();
        return;
      }
      audio.chip();
      state.bet += add;
      render();
    });
  });

  containerRef.querySelector('#bj-clear-btn')?.addEventListener('click', () => {
    audio.btn();
    state.bet = Math.min(100, Math.max(0, wallet.getBalance()));
    if (state.bet === 0) state.bet = 100;
    render();
  });

  containerRef.querySelector('#bj-deal-btn')?.addEventListener('click', startRound);
  containerRef.querySelector('#bj-hit-btn')?.addEventListener('click', playerHit);
  containerRef.querySelector('#bj-stand-btn')?.addEventListener('click', playerStand);
  containerRef.querySelector('#bj-double-btn')?.addEventListener('click', playerDouble);
}

function settleAllAis(dVal) {
  if (!state.aiHands.length) return;
  let anyNewBankrupt = false;
  for (const entry of state.aiHands) {
    const ai = state.tableAis[entry.aiIdx];
    if (!ai) continue;
    const val = handValue(entry.hand);
    let payout = 0;
    if (val > 21) {
      entry.status = 'bust';
      payout = 0;
    } else if (val === 21 && entry.hand.length === 2 && !(dVal === 21 && state.dealerHand.length === 2)) {
      entry.status = 'bj';
      payout = Math.round(entry.bet * 2.5);
    } else if (dVal > 21 || val > dVal) {
      entry.status = 'win';
      payout = entry.bet * 2;
    } else if (val === dVal) {
      entry.status = 'push';
      payout = entry.bet;
    } else {
      entry.status = 'lose';
      payout = 0;
    }
    if (payout > 0) creditAi(ai, payout);
    ai.lastDelta = payout - entry.bet;
    if (checkBankrupt(ai, Math.min(100, state.lastBet))) {
      anyNewBankrupt = true;
    }
  }
  if (anyNewBankrupt) {
    state.tableShake = true;
    audio.bankruptStamp();
    timers.setTimeout(() => {
      state.tableShake = false;
      containerRef?.querySelector('.bj-screen')?.classList.remove('table-shake');
    }, 420);
  }
  if (state.tableAis.length > 0 && state.tableAis.every((a) => a.bankrupt)) {
    state.allBankrupt = true;
    state.clearBonus = state.lastBet * 5;
    wallet.credit(state.clearBonus);
    audio.tableClearFanfare();
    fx.goldenRain(45);
    lcdStage.showPopup({
      state: 'win',
      title: '🏆 21 點清桌制霸！',
      subtitle: `全場賭客破產・額外獎金 +$${fmt(state.clearBonus)}`,
      payout: state.clearBonus,
      duration: 2100
    });
  }
}

function playOutAiHands() {
  for (const entry of state.aiHands) {
    const ai = state.tableAis[entry.aiIdx];
    if (!ai || ai.bankrupt) continue;
    while (handValue(entry.hand) < 17) {
      entry.hand.push(drawCard());
    }
    if (handValue(entry.hand) > 21) entry.status = 'bust';
  }
}

function startRound() {
  if (state.bet <= 0) state.bet = 100;
  if (!wallet.debit(state.bet)) {
    showToast('籌碼不足！餘額低於 500 可點右上救濟金。', 'error');
    audio.lose();
    return;
  }

  clearRoundFlags(state.tableAis);
  state.tableShake = false;
  state.lastBet = state.bet;
  state.phase = 'player';
  state.holeHidden = true;
  state.playerHand = [drawCard(), drawCard()];
  state.dealerHand = [drawCard(), drawCard()];

  // 同桌存活 AI 同步下注發牌
  state.aiHands = [];
  state.tableAis.forEach((ai, aiIdx) => {
    if (ai.bankrupt) return;
    const { paid } = chargeAi(ai, state.lastBet);
    if (paid > 0) {
      state.aiHands.push({ aiIdx, hand: [drawCard(), drawCard()], bet: paid, status: 'playing' });
    }
  });
  audio.cardDeal();

  const pVal = handValue(state.playerHand);
  const dVal = handValue(state.dealerHand);

  if (pVal === 21 && dVal === 21) {
    playOutAiHands();
    state.holeHidden = false;
    state.flipReveal = true;
    state.phase = 'done';
    wallet.credit(state.bet, false);
    settleAllAis(dVal);
    state.message = '雙方起手 Blackjack！平手退回押注。';
    audio.cardFlip();
    recordGameRound({
      gameId: 'blackjack',
      mode: '單人',
      bet: state.bet,
      payout: state.bet,
      net: 0,
      resultBadge: '平手・雙 BJ',
      detailText: `玩家 21 點 vs 莊家 21 點`,
      isWin: false
    });
  } else if (pVal === 21) {
    playOutAiHands();
    state.holeHidden = false;
    state.flipReveal = true;
    state.phase = 'done';
    state.winStreak += 1;
    const sMult = burstConfig.getStreakMultiplier(state.winStreak);
    const baseProfit = Math.round(state.bet * 1.5);
    const profit = Math.round(baseProfit * sMult);
    let extraBonus = 0;
    if (Math.random() < burstConfig.scaleProbability(0.45, 0.88)) {
      extraBonus = Math.round(state.bet * 0.5 * burstConfig.getState().globalJackpotRate);
      audio.burstAlertSlam();
    } else {
      audio.kyuin();
    }
    const payout = state.bet + profit + extraBonus;
    wallet.credit(payout);
    settleAllAis(dVal);
    recordGameRound({
      gameId: 'blackjack',
      mode: '單人',
      bet: state.bet,
      payout,
      net: payout - state.bet,
      resultBadge: 'Blackjack 21!',
      detailText: `玩家天生 21 點 vs 莊家 ${dVal} 點${extraBonus > 0 ? `｜爆率紅利 +$${fmt(extraBonus)}` : ''}`,
      isWin: true,
      isBigWin: true
    });
    state.message = `🔥 天生 BLACKJACK！贏得 +${fmt(profit + extraBonus)}${sMult > 1 ? ` (×${sMult.toFixed(1)})` : ''}${extraBonus > 0 ? ` 含紅利+${fmt(extraBonus)}` : ''}！`;
    pachinkoFX.setAura('rainbow', 2600);
    lcdStage.showPopup({
      state: 'win',
      title: 'BLACKJACK!',
      subtitle: `天生 21 點・派彩 +${fmt(payout)}`,
      duration: 1350
    });
    audio.coinCascade(1400);
    fx.goldenRain(42);
  } else {
    state.message = `目前 ${pVal} 點，要牌、停牌或雙倍下注？`;
  }

  render();
}

function playerHit() {
  if (state.phase !== 'player') return;
  audio.cardDeal();
  state.playerHand.push(drawCard());
  const pVal = handValue(state.playerHand);

  if (pVal > 21) {
    if (state.aiHands.length > 0) {
      state.message = `💥 你爆牌（${pVal} 點）！等待同桌 AI 與莊家結算…`;
      render();
      timers.setTimeout(() => runDealerTurn(true), 450);
      return;
    }
    state.holeHidden = false;
    state.flipReveal = true;
    state.phase = 'done';
    state.winStreak = 0;
    state.message = `💥 爆牌（${pVal} 點）！損失 ${fmt(state.bet)} 籌碼。`;
    audio.lose();
  } else if (pVal === 21) {
    state.message = '正好 21 點！自動停牌等待莊家...';
    render();
    timers.setTimeout(() => runDealerTurn(false), 420);
    return;
  } else {
    state.message = `目前 ${pVal} 點，繼續要牌還是停牌？`;
  }
  render();
}

function playerDouble() {
  if (state.phase !== 'player' || state.playerHand.length !== 2) return;
  if (!wallet.debit(state.bet, false)) {
    showToast('籌碼不足以雙倍下注！', 'error');
    return;
  }
  state.bet *= 2;
  audio.chip();
  state.playerHand.push(drawCard());
  const pVal = handValue(state.playerHand);

  if (pVal > 21) {
    if (state.aiHands.length > 0) {
      state.message = `💥 雙倍爆牌（${pVal} 點）！等待同桌結算…`;
      render();
      timers.setTimeout(() => runDealerTurn(true), 450);
      return;
    }
    state.holeHidden = false;
    state.flipReveal = true;
    state.phase = 'done';
    state.winStreak = 0;
    state.message = `💥 雙倍爆牌（${pVal} 點）！損失 ${fmt(state.bet)}。`;
    state.bet = state.lastBet;
    audio.lose();
    render();
    return;
  }
  state.message = `雙倍下注獲得 ${pVal} 點！莊家開牌中...`;
  render();
  timers.setTimeout(() => runDealerTurn(false), 450);
}

function playerStand() {
  if (state.phase !== 'player') return;
  runDealerTurn(false);
}

function runDealerTurn(playerBusted = false) {
  playOutAiHands();
  state.phase = 'dealer';
  state.holeHidden = false;
  state.flipReveal = true;
  audio.cardFlip();
  render();

  const step = () => {
    if (!containerRef) return;
    const dVal = handValue(state.dealerHand);
    if (dVal < 17) {
      audio.cardDeal();
      state.dealerHand.push(drawCard());
      render();
      timers.setTimeout(step, 480);
      return;
    }

    const pVal = handValue(state.playerHand);
    state.phase = 'done';
    if (playerBusted) {
      state.winStreak = 0;
      state.message = `💥 你已爆牌（${pVal} 點），莊家 ${dVal} 點結算完畢！`;
      audio.lose();
      recordGameRound({
        gameId: 'blackjack',
        mode: '單人',
        bet: state.bet,
        payout: 0,
        net: -state.bet,
        resultBadge: `爆牌 (${pVal}點)`,
        detailText: `玩家 ${pVal} 點爆牌 vs 莊家 ${dVal} 點`,
        isWin: false
      });
    } else if (dVal > 21 || pVal > dVal) {
      state.winStreak += 1;
      const sMult = burstConfig.getStreakMultiplier(state.winStreak);
      const profit = Math.round(state.bet * sMult);
      const payout = state.bet + profit;
      wallet.credit(payout);
      state.message = dVal > 21
        ? `🎉 莊家爆牌（${dVal}）！贏得 +${fmt(profit)}${sMult > 1 ? `（🔥連勝×${sMult.toFixed(1)}）` : ''}！`
        : `🎉 ${pVal} 點勝過莊家 ${dVal} 點！贏得 +${fmt(profit)}${sMult > 1 ? `（🔥連勝×${sMult.toFixed(1)}）` : ''}！`;
      recordGameRound({
        gameId: 'blackjack',
        mode: '單人',
        bet: state.bet,
        payout,
        net: profit,
        resultBadge: dVal > 21 ? '勝・莊家爆牌' : `勝・${pVal}點贏`,
        detailText: `玩家 ${pVal} 點 vs 莊家 ${dVal} 點${sMult > 1 ? `｜連勝×${sMult.toFixed(1)}` : ''}`,
        isWin: true,
        isBigWin: sMult >= 2.0 || state.bet >= 1500
      });
      if (sMult >= 2.0) audio.burstAlertSlam();
      if (state.bet >= 1500 || sMult >= 2.0) {
        audio.bigWin();
        fx.showBigWin(sMult > 1 ? `STREAK ×${sMult.toFixed(1)}!` : 'BIG WIN!', payout);
      } else {
        audio.win();
        fx.coinBurst(18);
      }
    } else if (pVal === dVal) {
      wallet.credit(state.bet, false);
      state.message = `🤝 同為 ${pVal} 點，平手退還押注 ${fmt(state.bet)}。`;
      recordGameRound({
        gameId: 'blackjack',
        mode: '單人',
        bet: state.bet,
        payout: state.bet,
        net: 0,
        resultBadge: `平手 (${pVal}點)`,
        detailText: `玩家 ${pVal} 點 vs 莊家 ${dVal} 點`,
        isWin: false
      });
    } else {
      state.winStreak = 0;
      state.message = `莊家 ${dVal} 點勝出，再接再厲！`;
      audio.lose();
      recordGameRound({
        gameId: 'blackjack',
        mode: '單人',
        bet: state.bet,
        payout: 0,
        net: -state.bet,
        resultBadge: `惜敗 (${pVal}點)`,
        detailText: `玩家 ${pVal} 點 vs 莊家 ${dVal} 點`,
        isWin: false
      });
    }
    settleAllAis(dVal);
    state.bet = state.lastBet;
    render();
  };

  timers.setTimeout(step, 480);
}

export function mount(container) {
  containerRef = container;
  timers = createTimers();
  if (state.deck.length === 0) state.deck = createShoe();
  render();
}

export function unmount() {
  if (state.phase === 'player' || state.phase === 'dealer') {
    wallet.credit(state.bet, false);
    state.phase = 'bet';
    state.bet = state.lastBet;
    state.playerHand = [];
    state.dealerHand = [];
  }
  timers?.clearAll();
  timers = null;
  containerRef = null;
}
