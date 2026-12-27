import { wallet } from '../core/wallet.js';
import { audio } from '../core/audio.js';
import { fx } from '../core/fx.js';
import { lcdStage } from '../core/lcdStage.js';
import { openUnifiedSetupModal } from '../components/tableSetupModal.js';
import {
  AI_BANKROLL_OPTIONS,
  DEFAULT_AI_BANKROLL,
  pickOpponents,
  chargeAi,
  creditAi,
  checkBankrupt,
  clearRoundFlags
} from '../core/aiRoster.js';
import { createTimers, fmt, showToast } from '../core/ui.js';
import { cardPower, makeShuffledDeck, sortCards, evaluateCombo, canBeat, findBeatingCombos } from './bigTwo/rules.js';

const ANTES = [100, 500, 1000];
const COUNTS = [
  { n: 2, label: '2人 (1v1)' },
  { n: 3, label: '3人 (1v2)' },
  { n: 4, label: '4人 (1v3)' }
];

let timers = null;
let containerRef = null;
let state = {
  phase: 'setup', // 'setup' | 'play' | 'done'
  playerCount: 4,
  ante: 500,
  aiInitCash: DEFAULT_AI_BANKROLL,
  rosterOffset: 0,
  tableAis: [],
  activeSeats: [],
  activeCount: 4,
  actualPot: 0,
  hands: [],
  selectedIds: new Set(),
  turn: 0,
  lastPlay: null,
  lastOwner: -1,
  passCount: 0,
  mustIncludeId: null,
  passedSeats: new Set(),
  hintIdx: 0,
  playerLastDelta: 0,
  tableShake: false,
  statusMsg: '選擇人數、底注與 AI 初始籌碼，開局搶先出完 13 張牌！',
  result: null
};

function aiAtSeat(seat) {
  const aiIdx = state.activeSeats[seat];
  return aiIdx >= 0 ? state.tableAis[aiIdx] : null;
}

function whoLabel(seat) {
  if (seat === 0) return '🧑 你';
  const ai = aiAtSeat(seat);
  return ai ? `${ai.icon} ${ai.name}` : '對手';
}

function startNewTable() {
  state.tableAis = pickOpponents(state.playerCount - 1, state.aiInitCash, state.rosterOffset);
  startHand();
}

function startHand() {
  const survIdxs = state.tableAis
    .map((a, idx) => (a && !a.bankrupt ? idx : -1))
    .filter((idx) => idx >= 0);

  if (survIdxs.length === 0) {
    state.rosterOffset += Math.max(1, state.playerCount - 1);
    startNewTable();
    return;
  }

  if (!wallet.debit(state.ante)) {
    showToast('共用錢包籌碼不足！', 'error');
    return;
  }

  clearRoundFlags(state.tableAis);
  state.playerLastDelta = 0;
  state.tableShake = false;

  let actualPot = state.ante;
  for (const idx of survIdxs) {
    const { paid } = chargeAi(state.tableAis[idx], state.ante);
    actualPot += paid;
  }

  state.activeSeats = [-1, ...survIdxs];
  state.activeCount = state.activeSeats.length;
  state.actualPot = actualPot;

  const n = state.activeCount;
  const deck = makeShuffledDeck();
  const hands = Array.from({ length: n }, () => []);
  for (let i = 0; i < n * 13; i += 1) {
    hands[i % n].push(deck[i]);
  }
  hands.forEach(sortCards);

  let starter = 0;
  let minCard = hands[0][0];
  for (let s = 0; s < n; s += 1) {
    if (cardPower(hands[s][0]) < cardPower(minCard)) {
      minCard = hands[s][0];
      starter = s;
    }
  }

  state.phase = 'play';
  state.hands = hands;
  state.selectedIds = new Set();
  state.turn = starter;
  state.lastPlay = null;
  state.lastOwner = -1;
  state.passCount = 0;
  state.mustIncludeId = minCard.id;
  state.passedSeats = new Set();
  state.hintIdx = 0;
  state.result = null;
  audio.cardDeal();

  if (starter === 0) {
    state.statusMsg = `你持有 ${minCard.sym}${minCard.rank}，首回合必須包含此牌出牌！`;
    render();
  } else {
    state.statusMsg = `${whoLabel(starter)} 持有 ${minCard.sym}${minCard.rank}，先手出牌！`;
    render();
    timers.setTimeout(runAiTurn, 520);
  }
}

function executePlay(seat, combo) {
  const hand = state.hands[seat];
  const ids = new Set(combo.cards.map((c) => c.id));
  state.hands[seat] = hand.filter((c) => !ids.has(c.id));
  state.lastPlay = combo;
  state.lastOwner = seat;
  state.passCount = 0;
  state.passedSeats.clear();
  state.mustIncludeId = null;
  state.selectedIds.clear();
  state.hintIdx = 0;

  if (combo.monster > 0) audio.monsterPlay();
  else audio.cardDeal();
  state.statusMsg = `${whoLabel(seat)} 出 ${combo.label}`;

  if (state.hands[seat].length === 0) {
    finishGame(seat);
    return;
  }
  advanceTurn();
}

function executePass(seat) {
  state.passedSeats.add(seat);
  state.passCount += 1;
  state.selectedIds.clear();
  state.hintIdx = 0;
  audio.btn();
  state.statusMsg = `${whoLabel(seat)} PASS`;

  if (state.passCount >= state.activeCount - 1) {
    state.lastPlay = null;
    state.passCount = 0;
    state.passedSeats.clear();
    state.turn = state.lastOwner >= 0 ? state.lastOwner : ((seat + 1) % state.activeCount);
    state.statusMsg = `${whoLabel(state.turn)} 取得自由出牌權！`;
    if (state.turn === 0) {
      render();
    } else {
      render();
      timers.setTimeout(runAiTurn, 480);
    }
    return;
  }
  advanceTurn();
}

function advanceTurn() {
  state.turn = (state.turn + 1) % state.activeCount;
  if (state.turn === 0) {
    render();
  } else {
    render();
    timers.setTimeout(runAiTurn, 460);
  }
}

function runAiTurn() {
  if (!containerRef || state.phase !== 'play' || state.turn === 0) return;
  const seat = state.turn;
  const combos = findBeatingCombos(state.hands[seat], state.lastPlay, state.mustIncludeId);
  if (combos.length === 0) {
    executePass(seat);
    return;
  }
  const pick = !state.lastPlay
    ? (combos.find((c) => c.len === 5 && c.monster === 0) || combos[0])
    : combos[0];
  executePlay(seat, pick);
}

function finishGame(winnerSeat) {
  state.phase = 'done';
  const unit = Math.max(10, Math.round(state.ante * 0.25));
  const rows = [];

  for (let s = 0; s < state.activeCount; s += 1) {
    const rem = state.hands[s].length;
    const isDouble = rem >= 10;
    const pen = s === winnerSeat ? 0 : rem * unit * (isDouble ? 2 : 1);
    rows.push({
      seat: s,
      aiIdx: state.activeSeats[s],
      label: whoLabel(s),
      rem,
      isDouble,
      pen,
      actualPaid: 0,
      drained: false,
      bankruptNow: false,
      delta: -state.ante
    });
  }

  let payout = 0;
  let playerDelta = -state.ante;

  if (winnerSeat === 0) {
    let losersSum = 0;
    for (const r of rows) {
      if (r.seat === 0) continue;
      const ai = state.tableAis[r.aiIdx];
      const { paid, drained } = chargeAi(ai, r.pen);
      r.actualPaid = paid;
      r.drained = drained;
      r.delta = -(state.ante + paid);
      ai.lastDelta = r.delta;
      losersSum += paid;
    }
    payout = state.actualPot + losersSum;
    wallet.credit(payout);
    playerDelta = payout - state.ante;
    rows.find((r) => r.seat === 0).delta = playerDelta;
  } else {
    const winAi = aiAtSeat(winnerSeat);
    let losersSum = 0;
    for (const r of rows) {
      if (r.seat === winnerSeat) continue;
      if (r.seat === 0) {
        const pPaid = wallet.forceDebit(r.pen);
        r.actualPaid = pPaid;
        r.delta = -(state.ante + pPaid);
        playerDelta = r.delta;
        losersSum += pPaid;
      } else {
        const ai = state.tableAis[r.aiIdx];
        const { paid, drained } = chargeAi(ai, r.pen);
        r.actualPaid = paid;
        r.drained = drained;
        r.delta = -(state.ante + paid);
        ai.lastDelta = r.delta;
        losersSum += paid;
      }
    }
    const winCredit = state.actualPot + losersSum;
    creditAi(winAi, winCredit);
    winAi.lastDelta = winCredit - state.ante;
    rows.find((r) => r.seat === winnerSeat).delta = winAi.lastDelta;
  }

  state.playerLastDelta = playerDelta;

  const newlyBankrupt = [];
  for (const r of rows) {
    if (r.seat === 0) continue;
    const ai = state.tableAis[r.aiIdx];
    if (checkBankrupt(ai, state.ante)) {
      r.bankruptNow = true;
      newlyBankrupt.push(ai);
    }
  }

  if (newlyBankrupt.length > 0) {
    state.tableShake = true;
    audio.bankruptStamp();
    timers.setTimeout(() => {
      state.tableShake = false;
      containerRef?.querySelector('.bt-screen')?.classList.remove('table-shake');
    }, 420);
  }

  const allBankrupt = state.tableAis.length > 0 && state.tableAis.every((a) => a.bankrupt);
  let clearBonus = 0;

  if (allBankrupt) {
    clearBonus = state.ante * 5;
    wallet.credit(clearBonus);
    state.playerLastDelta += clearBonus;
    audio.tableClearFanfare();
    fx.goldenRain(45);
    lcdStage.showPopup({
      state: 'win',
      title: '🏆 大老二清桌制霸！',
      subtitle: `全場對手破產・額外獎金 +$${fmt(clearBonus)}`,
      payout: clearBonus,
      duration: 2000
    });
  } else if (winnerSeat === 0) {
    audio.bigWin();
    fx.goldenRain(36);
    lcdStage.showPopup({
      state: 'win',
      title: '✌️ 大老二稱王！',
      subtitle: '13 張率先出完！',
      payout,
      duration: 1750
    });
  } else {
    audio.lose();
  }

  state.result = {
    winner: winnerSeat,
    winnerLabel: whoLabel(winnerSeat),
    rows,
    payout,
    playerDelta: state.playerLastDelta,
    unit,
    newlyBankrupt,
    allBankrupt,
    clearBonus
  };
  render();
}

function getSelectedEval() {
  const chosen = state.hands[0].filter((c) => state.selectedIds.has(c.id));
  if (chosen.length === 0) return { ok: false, reason: '請選取要出的牌' };
  const combo = evaluateCombo(chosen);
  if (!combo) return { ok: false, reason: '不合法的牌型' };
  if (state.mustIncludeId && !chosen.some((c) => c.id === state.mustIncludeId)) {
    const mc = state.hands[0].find((c) => c.id === state.mustIncludeId);
    return { ok: false, reason: `首回合必須包含 ${mc ? mc.sym + mc.rank : '最小牌'}` };
  }
  if (!canBeat(combo, state.lastPlay)) {
    return { ok: false, reason: '點數或牌型壓不過上家' };
  }
  return { ok: true, combo };
}

function renderSeats(showDeltas = false) {
  const totalSeats = 1 + state.tableAis.length;
  return `
    <div class="ai-strip-bar">
      <div class="seat-row seats-${totalSeats}" style="flex:1;min-width:0;">
      ${state.tableAis.map((ai, aiIdx) => {
        const activeSeat = state.activeSeats.indexOf(aiIdx);
        const isActiveTurn = state.phase === 'play' && activeSeat > 0 && state.turn === activeSeat;
        const midCls = totalSeats === 4 && aiIdx === 1 ? 'seat-mid' : '';
        const passed = activeSeat > 0 && state.passedSeats.has(activeSeat);
        const metaTxt = ai.bankrupt
          ? '已淘汰'
          : (state.phase === 'play' && activeSeat > 0
            ? (passed ? 'PASS' : `剩 ${state.hands[activeSeat]?.length ?? 0} 張`)
            : ai.title);
        const floatHtml = showDeltas && ai.lastDelta !== 0
          ? `<span class="chip-float ${ai.lastDelta > 0 ? 'pos' : 'neg'}">${ai.lastDelta > 0 ? '+' : '-'}$${fmt(Math.abs(ai.lastDelta))}</span>`
          : '';
        const stampHtml = ai.bankrupt
          ? `<span class="bankrupt-stamp ${ai.justBankrupted ? 'slam' : ''}">💸 破產</span>`
          : '';
        return `
          <div class="seat-pill ${isActiveTurn ? 'active' : ''} ${ai.bankrupt ? 'bankrupt' : ''} ${midCls}">
            <div class="seat-name">${ai.icon} ${ai.name}</div>
            <div class="seat-chips">💰 ${fmt(ai.chips)}</div>
            <div class="seat-meta">${metaTxt}</div>
            ${stampHtml}
            ${floatHtml}
          </div>
        `;
      }).join('')}
      </div>
      <button type="button" class="ai-strip-cfg-btn" id="bt-cfg-btn" aria-label="換桌設定">⚙️</button>
    </div>
  `;
}

function render() {
  if (!containerRef) return;

  if (state.phase === 'setup') {
    containerRef.innerHTML = `
      <div class="bt-screen">
        <div class="sev-ante-panel">
          <div class="sev-hero-card">
            <div style="font-size:23px;font-weight:900;color:#fef08a;">✌️ 大老二（Big Two）</div>
            <div style="font-size:11.5px;color:#cbd5e1;line-height:1.4;">
              2 &gt; A &gt; K ... &gt; 3 ｜ ♠ &gt; ♥ &gt; ♦ &gt; ♣<br/>
              順子／葫蘆／鐵支／同花順，<b>剩 ≥10 張加倍・破產退場！</b>
            </div>
            <div style="font-size:11.5px;color:#7dd3fc;font-weight:800;">對戰總人數</div>
            <div class="pk-count-row">
              ${COUNTS.map((c) => `
                <button type="button" class="pk-count-btn ${state.playerCount === c.n ? 'active' : ''}" data-cnt="${c.n}">${c.label}</button>
              `).join('')}
            </div>
            <div style="font-size:11.5px;color:#fde68a;font-weight:800;">選擇底注</div>
            <div class="sev-ante-row">
              ${ANTES.map((a) => `
                <button type="button" class="sev-ante-btn ${state.ante === a ? 'active' : ''}" data-ante="${a}">$${fmt(a)}</button>
              `).join('')}
            </div>
            <div style="font-size:11.5px;color:#6ee7b7;font-weight:800;">💰 AI 初始籌碼</div>
            <div class="pk-bank-row">
              ${AI_BANKROLL_OPTIONS.map((amt) => `
                <button type="button" class="pk-bank-btn ${state.aiInitCash === amt ? 'active' : ''}" data-bank="${amt}">$${fmt(amt)}</button>
              `).join('')}
            </div>
            <button type="button" class="btn-gold sev-cta-btn" id="bt-start-btn" ${wallet.canAfford(state.ante) ? '' : 'disabled'}>
              🔥 開局發牌（$${fmt(state.ante)}）
            </button>
          </div>
        </div>
      </div>
    `;
    containerRef.querySelectorAll('[data-cnt]').forEach((b) => {
      b.addEventListener('click', () => { audio.btn(); state.playerCount = Number(b.dataset.cnt); render(); });
    });
    containerRef.querySelectorAll('[data-ante]').forEach((b) => {
      b.addEventListener('click', () => { audio.btn(); state.ante = Number(b.dataset.ante); render(); });
    });
    containerRef.querySelectorAll('[data-bank]').forEach((b) => {
      b.addEventListener('click', () => { audio.btn(); state.aiInitCash = Number(b.dataset.bank); render(); });
    });
    containerRef.querySelector('#bt-start-btn')?.addEventListener('click', startNewTable);
    return;
  }

  if (state.phase === 'done' && state.result) {
    const r = state.result;
    const survivingCount = state.tableAis.filter((a) => !a.bankrupt).length;
    containerRef.innerHTML = `
      <div class="bt-screen ${state.tableShake ? 'table-shake' : ''}">
        ${renderSeats(true)}
        <div class="sev-result-panel">
          <div class="sev-hero-card">
            ${r.allBankrupt ? `<div class="pk-clear-banner">🏆 清桌大獲全勝！額外獎金 +$${fmt(r.clearBonus)}</div>` : ''}
            <div style="font-size:21px;font-weight:900;color:${r.allBankrupt || r.winner === 0 ? '#fde047' : '#fb7185'};">
              ${r.allBankrupt ? '👑 全場對手破產！' : r.winner === 0 ? '✌️ 大老二稱王！' : `💸 ${r.winnerLabel} 獲勝`}
            </div>
            <div class="pk-player-delta-bar">
              <span>🧑 你本局淨額</span>
              <b class="${state.playerLastDelta >= 0 ? 'pk-delta-pos' : 'pk-delta-neg'}">${state.playerLastDelta >= 0 ? '+' : '-'}$${fmt(Math.abs(state.playerLastDelta))}</b>
            </div>
            <div class="sev-score-table">
              ${r.rows.map((row) => `
                <div class="sev-score-row ${row.seat === r.winner ? 'win' : ''}">
                  <span>${row.label}${row.bankruptNow ? '<span class="seat-tag-drained">💸破產</span>' : (row.drained ? '<span class="seat-tag-drained">已榨乾</span>' : '')}</span>
                  <span>${row.seat === r.winner ? '🏆完出' : `剩${row.rem}${row.isDouble ? '(×2)' : ''}`} · <b class="${row.delta >= 0 ? 'pk-delta-pos' : 'pk-delta-neg'}">${row.delta >= 0 ? '+' : '-'}$${fmt(Math.abs(row.delta))}</b></span>
                </div>
              `).join('')}
            </div>
            ${r.allBankrupt ? `
              <button type="button" class="btn-gold sev-cta-btn" id="bt-fresh-btn">🔄 邀請新一批 AI 重新開桌</button>
            ` : `
              <button type="button" class="btn-gold sev-cta-btn" id="bt-again-btn">🔁 下一局（剩餘 ${1 + survivingCount} 人・$${fmt(state.ante)}）</button>
            `}
            <button type="button" class="btn-dark sev-cta-btn" id="bt-chg-btn" style="min-height:44px;font-size:13px;">⚙️ 變更人數／底注／籌碼</button>
          </div>
        </div>
      </div>
    `;
    containerRef.querySelector('#bt-again-btn')?.addEventListener('click', () => { audio.btn(); startHand(); });
    containerRef.querySelector('#bt-fresh-btn')?.addEventListener('click', () => {
      audio.btn();
      state.rosterOffset += Math.max(1, state.playerCount - 1);
      startNewTable();
    });
    containerRef.querySelector('#bt-chg-btn')?.addEventListener('click', () => { audio.btn(); state.phase = 'setup'; render(); });
    return;
  }

  const isMyTurn = state.turn === 0;
  const selEval = isMyTurn ? getSelectedEval() : { ok: false, reason: '等待對手出牌…' };
  const canPass = isMyTurn && Boolean(state.lastPlay) && !state.mustIncludeId;
  const warnMsg = isMyTurn && state.selectedIds.size > 0 && !selEval.ok;

  containerRef.innerHTML = `
    <div class="bt-screen ${state.tableShake ? 'table-shake' : ''}">
      ${renderSeats(false)}
      <div class="bt-table">
        <div class="bt-last-label">${state.lastPlay ? `${whoLabel(state.lastOwner)}：${state.lastPlay.label}` : '🆓 自由出牌回合'}</div>
        <div class="bt-played-row">
          ${state.lastPlay ? state.lastPlay.cards.map((c) => `
            <div class="bt-play-card ${c.red ? 'red' : ''} ${state.lastPlay.monster > 0 ? 'monster' : ''}">
              <span class="bt-card-r">${c.rank}</span>
              <span class="bt-card-s">${c.sym}</span>
            </div>
          `).join('') : '<span style="color:rgba(255,255,255,0.45);font-size:13px;font-weight:800;">請打出任意合法牌型</span>'}
        </div>
        <div class="bt-msg ${warnMsg ? 'warn' : ''}">${warnMsg ? `⚠️ ${selEval.reason}` : state.statusMsg}</div>
      </div>

      <div class="bt-hand-wrap">
        <div class="bt-hand-grid">
          ${state.hands[0].map((c) => {
            const sel = state.selectedIds.has(c.id);
            const must = state.mustIncludeId === c.id;
            return `
              <div class="bt-card ${c.red ? 'red' : ''} ${sel ? 'sel' : ''} ${must ? 'must' : ''}" data-cid="${c.id}">
                <span class="sev-card-r">${c.rank}</span>
                <span class="sev-card-s">${c.sym}</span>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <div class="bt-actions">
        <button type="button" class="btn-dark bt-act-btn" id="bt-hint" ${isMyTurn ? '' : 'disabled'}>💡 提示</button>
        <button type="button" class="btn-dark bt-act-btn" id="bt-clear" ${isMyTurn && state.selectedIds.size > 0 ? '' : 'disabled'}>🧹 重選</button>
        <button type="button" class="btn-crimson bt-act-btn" id="bt-pass" ${canPass ? '' : 'disabled'}>⏭️ PASS</button>
        <button type="button" class="btn-gold bt-act-btn" id="bt-play" ${isMyTurn && selEval.ok ? '' : 'disabled'}>🔥 出牌</button>
      </div>
    </div>
  `;

  containerRef.querySelector('#bt-cfg-btn')?.addEventListener('click', () => {
    audio.btn();
    openUnifiedSetupModal(containerRef, {
      title: '✌️ 大老二・換桌設定',
      subtitle: '變更人數、AI 初始籌碼或底注後重新開桌',
      playerCount: state.playerCount,
      aiInitCash: state.aiInitCash,
      bet: state.ante,
      betOptions: ANTES,
      betLabel: '選擇底注'
    }, ({ playerCount, aiInitCash, bet }) => {
      state.playerCount = playerCount;
      state.aiInitCash = aiInitCash;
      state.ante = bet;
      state.rosterOffset += 1;
      startNewTable();
    });
  });

  if (isMyTurn) {
    containerRef.querySelectorAll('[data-cid]').forEach((el) => {
      el.addEventListener('click', () => {
        const cid = el.dataset.cid;
        audio.btn();
        if (state.selectedIds.has(cid)) state.selectedIds.delete(cid);
        else if (state.selectedIds.size < 5) state.selectedIds.add(cid);
        render();
      });
    });
    containerRef.querySelector('#bt-hint')?.addEventListener('click', () => {
      const combos = findBeatingCombos(state.hands[0], state.lastPlay, state.mustIncludeId);
      if (combos.length === 0) {
        showToast('沒有能壓過上家的牌，請點 PASS！', 'info');
        return;
      }
      const pick = combos[state.hintIdx % combos.length];
      state.hintIdx += 1;
      state.selectedIds = new Set(pick.cards.map((c) => c.id));
      audio.chip();
      render();
    });
    containerRef.querySelector('#bt-clear')?.addEventListener('click', () => {
      audio.btn();
      state.selectedIds.clear();
      render();
    });
    containerRef.querySelector('#bt-pass')?.addEventListener('click', () => {
      if (canPass) executePass(0);
    });
    containerRef.querySelector('#bt-play')?.addEventListener('click', () => {
      const ev = getSelectedEval();
      if (ev.ok) executePlay(0, ev.combo);
      else showToast(ev.reason, 'error');
    });
  }
}

export function mount(container) {
  timers = createTimers();
  containerRef = container;
  render();
  if (state.phase === 'play' && state.turn !== 0) {
    timers.setTimeout(runAiTurn, 480);
  }
}

export function unmount() {
  timers?.clearAll();
  timers = null;
  containerRef = null;
}
