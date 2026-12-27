import { wallet } from '../core/wallet.js';
import { audio } from '../core/audio.js';
import { fx } from '../core/fx.js';
import { pachinkoFX } from '../core/pachinkoFX.js';
import { lcdStage } from '../core/lcdStage.js';
import { createTimers, fmt, showToast } from '../core/ui.js';

const SUITS = [
  { sym: '♠', red: false },
  { sym: '♥', red: true },
  { sym: '♦', red: true },
  { sym: '♣', red: false }
];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

let timers = null;
let containerRef = null;
let state = {
  phase: 'bet', // 'bet' | 'player' | 'dealer' | 'done'
  deck: [],
  playerHand: [],
  dealerHand: [],
  bet: 500,
  lastBet: 500,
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
  if (state.deck.length < 20) state.deck = createShoe();
  return state.deck.pop();
}

function handValue(hand) {
  let sum = 0;
  let aces = 0;
  for (const c of hand) {
    if (c.rank === 'A') {
      sum += 11;
      aces += 1;
    } else if (['J', 'Q', 'K'].includes(c.rank)) {
      sum += 10;
    } else {
      sum += Number(c.rank);
    }
  }
  while (sum > 21 && aces > 0) {
    sum -= 10;
    aces -= 1;
  }
  return sum;
}

function renderCard(card, hidden = false, flip = false) {
  if (hidden) {
    return `<div class="playing-card back">?</div>`;
  }
  const cls = ['playing-card', card.red ? 'red' : '', flip ? 'flip' : ''].filter(Boolean).join(' ');
  return `
    <div class="${cls}">
      <div class="card-corner">${card.rank}${card.suit}</div>
      <div class="card-center">${card.suit}</div>
      <div class="card-corner bottom">${card.rank}${card.suit}</div>
    </div>
  `;
}

function render() {
  if (!containerRef) return;
  const dealerShown = state.holeHidden && state.dealerHand.length > 0
    ? handValue([state.dealerHand[0]])
    : handValue(state.dealerHand);
  const playerScore = handValue(state.playerHand);
  const canDouble = state.phase === 'player' && state.playerHand.length === 2 && wallet.canAfford(state.bet);

  containerRef.innerHTML = `
    <div class="game-screen bj-screen">
      <div class="bj-table">
        <div class="bj-hand-zone">
          <div class="bj-zone-label">
            <span>🎩 莊家</span>
            <span class="bj-score-badge">${state.dealerHand.length ? `${dealerShown}${state.holeHidden ? ' + ?' : ' 點'}` : '--'}</span>
          </div>
          <div class="bj-cards">
            ${state.dealerHand.map((c, idx) => renderCard(c, state.holeHidden && idx === 1, state.flipReveal && idx === 1)).join('')}
          </div>
        </div>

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
        ${state.phase === 'bet' || state.phase === 'done' ? `
          <div class="bj-bet-summary">
            <span>目前押注：${fmt(state.bet)} 籌碼</span>
            <span>Blackjack 賠 1.5x</span>
          </div>
          <div class="chip-rack">
            <button type="button" class="chip-btn chip-100" data-add="100">+100</button>
            <button type="button" class="chip-btn chip-500" data-add="500">+500</button>
            <button type="button" class="chip-btn chip-1000" data-add="1000">+1K</button>
            <button type="button" class="chip-btn chip-clear" id="bj-clear-btn">重置</button>
          </div>
          <div class="bj-action-row single">
            <button type="button" class="btn-gold" id="bj-deal-btn">🃏 ${state.phase === 'done' ? '再來一局' : '發牌開始'} (${fmt(state.bet)})</button>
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

function startRound() {
  if (state.bet <= 0) state.bet = 100;
  if (!wallet.debit(state.bet)) {
    showToast('籌碼不足！餘額低於 500 可點右上救濟金。', 'error');
    audio.lose();
    return;
  }

  state.lastBet = state.bet;
  state.phase = 'player';
  state.holeHidden = true;
  state.playerHand = [drawCard(), drawCard()];
  state.dealerHand = [drawCard(), drawCard()];
  audio.cardDeal();

  const pVal = handValue(state.playerHand);
  const dVal = handValue(state.dealerHand);

  if (pVal === 21 && dVal === 21) {
    state.holeHidden = false;
    state.flipReveal = true;
    state.phase = 'done';
    wallet.credit(state.bet, false);
    state.message = '雙方起手 Blackjack！平手退回押注。';
    audio.cardFlip();
  } else if (pVal === 21) {
    state.holeHidden = false;
    state.flipReveal = true;
    state.phase = 'done';
    const payout = Math.round(state.bet * 2.5);
    wallet.credit(payout);
    state.message = `🔥 天生 BLACKJACK！贏得 +${fmt(payout - state.bet)}！`;
    pachinkoFX.setAura('rainbow', 2600);
    audio.kyuin();
    lcdStage.showPopup({
      state: 'win',
      title: 'BLACKJACK!',
      subtitle: `天生 21 點・派彩 +${fmt(payout)}`,
      duration: 1350
    });
    pachinkoFX.playCutin({
      text: '🌈 確定 BLACKJACK!!',
      sub: `天生 21 點・派彩 +${fmt(payout)}`,
      tier: 'rainbow',
      imageKey: 'kakutei'
    });
    audio.coinCascade(1400);
    fx.goldenRain(48);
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
    state.holeHidden = false;
    state.flipReveal = true;
    state.phase = 'done';
    state.message = `💥 爆牌（${pVal} 點）！損失 ${fmt(state.bet)} 籌碼。`;
    audio.lose();
  } else if (pVal === 21) {
    state.message = '正好 21 點！自動停牌等待莊家...';
    render();
    timers.setTimeout(runDealerTurn, 420);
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
    state.holeHidden = false;
    state.flipReveal = true;
    state.phase = 'done';
    state.message = `💥 雙倍爆牌（${pVal} 點）！損失 ${fmt(state.bet)}。`;
    audio.lose();
    render();
    return;
  }
  state.message = `雙倍下注獲得 ${pVal} 點！莊家開牌中...`;
  render();
  timers.setTimeout(runDealerTurn, 450);
}

function playerStand() {
  if (state.phase !== 'player') return;
  runDealerTurn();
}

function runDealerTurn() {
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
      timers.setTimeout(step, 520);
      return;
    }

    const pVal = handValue(state.playerHand);
    state.phase = 'done';
    if (dVal > 21 || pVal > dVal) {
      const payout = state.bet * 2;
      wallet.credit(payout);
      state.message = dVal > 21
        ? `🎉 莊家爆牌（${dVal}）！你贏得 +${fmt(state.bet)}！`
        : `🎉 ${pVal} 點勝過莊家 ${dVal} 點！贏得 +${fmt(state.bet)}！`;
      if (state.bet >= 1500) {
        audio.bigWin();
        fx.showBigWin('BIG WIN!', payout);
      } else {
        audio.win();
        fx.coinBurst(18);
      }
    } else if (pVal === dVal) {
      wallet.credit(state.bet, false);
      state.message = `🤝 同為 ${pVal} 點，平手退還押注 ${fmt(state.bet)}。`;
    } else {
      state.message = `莊家 ${dVal} 點勝出，再接再厲！`;
      audio.lose();
    }
    // 還原建議押注額避免雙倍後忘記改回
    state.bet = state.lastBet;
    render();
  };

  timers.setTimeout(step, 520);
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
