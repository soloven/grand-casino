import { wallet } from '../core/wallet.js';
import { audio } from '../core/audio.js';
import { fx } from '../core/fx.js';
import { lcdStage } from '../core/lcdStage.js';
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
import { recordGameRound } from '../core/gameHistory.js';
import { openGameHistoryModal } from '../ui/historyModal.js';
import { createTimers, fmt, showToast } from '../core/ui.js';

const SUITS = [
  { id: 'S', sym: '♠', red: false },
  { id: 'H', sym: '♥', red: true },
  { id: 'D', sym: '♦', red: true },
  { id: 'C', sym: '♣', red: false }
];
const RANK_LABEL = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const FEES = [
  { fee: 0, label: '免費練習', mult: 0 },
  { fee: 100, label: '$100', mult: 5 },
  { fee: 500, label: '$500', mult: 5 },
  { fee: 1000, label: '$1,000', mult: 5 }
];
const COUNTS = [
  { n: 1, label: '1人 單人' },
  { n: 2, label: '2人 (1v1)' },
  { n: 3, label: '3人 (1v2)' },
  { n: 4, label: '4人 (1v3)' }
];

let timers = null;
let containerRef = null;
let dragState = null;
let ghostEl = null;
let hintPair = null; // { from: string, to: string }
let autoTimerRunning = false;
let raceTimerId = 0;

let state = {
  phase: 'entry', // 'entry' | 'play' | 'won' | 'race-lost'
  playerCount: 1,
  aiInitCash: DEFAULT_AI_BANKROLL,
  rosterOffset: 0,
  tableAis: [],
  racePot: 0,
  raceWinner: null,
  allBankrupt: false,
  clearBonus: 0,
  fee: 500,
  stock: [],
  waste: [],
  foundations: [[], [], [], []], // S, H, D, C
  tableau: [[], [], [], [], [], [], []],
  undoStack: [],
  score: 0,
  moves: 0,
  chainStep: 0
};

function makeDeck() {
  const deck = [];
  for (let si = 0; si < 4; si += 1) {
    const s = SUITS[si];
    for (let r = 1; r <= 13; r += 1) {
      deck.push({ id: `${s.id}${r}`, suitIdx: si, suit: s.id, sym: s.sym, red: s.red, rank: r, faceUp: false });
    }
  }
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function dealPlayable() {
  // 挑選最多 40 組洗牌中開局最流暢的牌局（有露出的 A 或 >=3 步立即可移動）
  let best = null;
  let bestScore = -1;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const deck = makeDeck();
    const tableau = Array.from({ length: 7 }, () => []);
    for (let col = 0; col < 7; col += 1) {
      for (let row = 0; row <= col; row += 1) {
        const c = deck.pop();
        c.faceUp = row === col;
        tableau[col].push(c);
      }
    }
    const tops = tableau.map((c) => c[c.length - 1]);
    let s = 0;
    for (let i = 0; i < 7; i += 1) {
      if (tops[i].rank === 1) s += 4;
      if (tops[i].rank === 2) s += 1;
      for (let j = 0; j < 7; j += 1) {
        if (i !== j && tops[i].red !== tops[j].red && tops[i].rank === tops[j].rank - 1) s += 2;
      }
    }
    if (s > bestScore) {
      bestScore = s;
      best = { tableau, stock: deck };
    }
    if (s >= 6) break;
  }
  return best;
}

function snapshot() {
  return JSON.stringify({
    stock: state.stock,
    waste: state.waste,
    foundations: state.foundations,
    tableau: state.tableau,
    score: state.score,
    moves: state.moves
  });
}

function pushUndo() {
  state.undoStack.push(snapshot());
  if (state.undoStack.length > 60) state.undoStack.shift();
}

function canPlaceFoundation(card, fIdx) {
  if (card.suitIdx !== fIdx) return false;
  const f = state.foundations[fIdx];
  if (f.length === 0) return card.rank === 1;
  return card.rank === f[f.length - 1].rank + 1;
}

function canPlaceTableau(card, colIdx) {
  const col = state.tableau[colIdx];
  if (col.length === 0) return card.rank === 13;
  const top = col[col.length - 1];
  return top.faceUp && top.red !== card.red && card.rank === top.rank - 1;
}

function allFaceUp() {
  return state.tableau.every((col) => col.every((c) => c.faceUp));
}

function countFoundations() {
  return state.foundations.reduce((s, f) => s + f.length, 0);
}

function flipTopIfNeeded(colIdx) {
  const col = state.tableau[colIdx];
  if (col.length > 0 && !col[col.length - 1].faceUp) {
    col[col.length - 1].faceUp = true;
    state.score += 5;
  }
}

function executeMove(source, target, recordUndo = true) {
  if (recordUndo) pushUndo();
  let moving = [];
  if (source.type === 'waste') {
    moving = [state.waste.pop()];
  } else if (source.type === 'foundation') {
    moving = [state.foundations[source.idx].pop()];
  } else if (source.type === 'tableau') {
    moving = state.tableau[source.col].splice(source.row);
    flipTopIfNeeded(source.col);
  }
  if (!moving.length) return false;

  if (target.type === 'foundation') {
    state.foundations[target.idx].push(moving[0]);
    state.score += 10;
    audio.solitaireChain(state.chainStep);
    state.chainStep += 1;
  } else if (target.type === 'tableau') {
    state.tableau[target.col].push(...moving);
    state.chainStep = 0;
    audio.cardDeal();
  }
  state.moves += 1;
  hintPair = null;

  if (countFoundations() === 52) {
    handleVictory();
    return true;
  }
  render();
  return true;
}

function stopRaceLoop() {
  if (raceTimerId) {
    timers?.clearTimeout(raceTimerId);
    raceTimerId = 0;
  }
}

function updateRaceProgressDom() {
  if (!containerRef) return;
  state.tableAis.forEach((ai, idx) => {
    const pill = containerRef.querySelector(`.ai-strip-pill[data-aistrip-idx="${idx}"]`);
    if (!pill) return;
    const fill = pill.querySelector('.ai-prog-fill');
    const txt = pill.querySelector('.ai-prog-txt');
    const p = Math.max(0, Math.min(100, Math.round(ai.progress || 0)));
    if (fill) fill.style.width = `${p}%`;
    if (txt) txt.textContent = `${p}%`;
  });
}

function scheduleRaceTick() {
  stopRaceLoop();
  if (state.phase !== 'play' || state.tableAis.length === 0) return;
  raceTimerId = timers.setTimeout(() => {
    if (!containerRef || state.phase !== 'play') return;
    let winnerAi = null;
    for (const ai of state.tableAis) {
      if (ai.bankrupt) continue;
      ai.progress = Math.min(100, (ai.progress || 0) + (1 + Math.floor(Math.random() * 3)));
      if (ai.progress >= 100 && !winnerAi) winnerAi = ai;
    }
    updateRaceProgressDom();
    if (winnerAi) {
      stopRaceLoop();
      autoTimerRunning = false;
      creditAi(winnerAi, state.racePot);
      winnerAi.lastDelta = state.racePot - state.fee;
      state.raceWinner = winnerAi;
      state.phase = 'race-lost';
      audio.lose();
      render();
      return;
    }
    scheduleRaceTick();
  }, 2600);
}

function handleVictory() {
  stopRaceLoop();
  autoTimerRunning = false;
  state.phase = 'won';
  const isRace = state.tableAis.length > 0;
  const payout = isRace ? state.racePot : (state.fee > 0 ? state.fee * 5 : 0);
  if (payout > 0) {
    wallet.credit(payout);
  }
  recordGameRound({
    gameId: 'solitaire',
    mode: '單人',
    bet: state.fee,
    payout,
    net: payout - state.fee,
    resultBadge: isRace ? '🏆 接龍競速奪冠' : '👑 接龍大通關!',
    detailText: isRace ? `競速擊敗 ${state.tableAis.length} 名對手，贏得獎池 $${fmt(payout)}` : `完成接龍收牌，步數 ${state.moves || 0} 步`,
    isWin: true,
    isBigWin: payout >= Math.max(500, state.fee * 3)
  });
  state.allBankrupt = false;
  state.clearBonus = 0;

  if (isRace) {
    let anyBust = false;
    for (const ai of state.tableAis) {
      if (checkBankrupt(ai, Math.max(1, state.fee))) anyBust = true;
    }
    if (anyBust) audio.bankruptStamp();
    if (state.tableAis.every((a) => a.bankrupt)) {
      state.allBankrupt = true;
      state.clearBonus = Math.max(100, state.fee) * 5;
      wallet.credit(state.clearBonus);
      audio.tableClearFanfare();
      fx.goldenRain(48);
      lcdStage.showPopup({
        state: 'win',
        title: '🏆 接龍清桌霸主！',
        subtitle: `全場對手破產・額外獎金 +$${fmt(state.clearBonus)}`,
        payout: payout + state.clearBonus,
        duration: 2100
      });
      render();
      return;
    }
  }

  audio.bigWin();
  fx.goldenRain(42);
  lcdStage.showPopup({
    state: 'win',
    title: isRace ? '🏆 競速奪冠！' : (payout > 0 ? '👑 接龍大通關 ×5！' : '👑 練習通關！'),
    subtitle: '52 張紙牌全數收齊！',
    payout,
    duration: 1850
  });
  render();
}

function startNewTable() {
  state.tableAis = state.playerCount >= 2
    ? pickOpponents(state.playerCount - 1, state.aiInitCash, state.rosterOffset).map((a) => ({ ...a, progress: 0 }))
    : [];
  startNewGame(state.fee);
}

function startNewGame(fee = state.fee) {
  stopRaceLoop();
  autoTimerRunning = false;
  const effFee = state.playerCount >= 2 && fee <= 0 ? 100 : fee;
  if (effFee > 0 && !wallet.debit(effFee)) {
    showToast('共用錢包籌碼不足！可切換免費練習或降低底注', 'error');
    return;
  }

  clearRoundFlags(state.tableAis);
  let racePot = effFee;
  if (state.tableAis.length > 0) {
    for (const ai of state.tableAis) {
      if (ai.bankrupt) continue;
      ai.progress = 0;
      const { paid } = chargeAi(ai, effFee);
      ai.lastDelta = -paid;
      racePot += paid;
    }
  }

  const dealt = dealPlayable();
  state.phase = 'play';
  state.fee = effFee;
  state.racePot = racePot;
  state.raceWinner = null;
  state.allBankrupt = false;
  state.clearBonus = 0;
  state.stock = dealt.stock;
  state.waste = [];
  state.foundations = [[], [], [], []];
  state.tableau = dealt.tableau;
  state.undoStack = [];
  state.score = 0;
  state.moves = 0;
  state.chainStep = 0;
  hintPair = null;
  audio.cardDeal();
  render();
  if (state.tableAis.length > 0) scheduleRaceTick();
}

function tapStock() {
  if (state.phase !== 'play' || autoTimerRunning) return;
  hintPair = null;
  pushUndo();
  if (state.stock.length > 0) {
    const c = state.stock.pop();
    c.faceUp = true;
    state.waste.push(c);
    audio.cardFlip();
  } else if (state.waste.length > 0) {
    while (state.waste.length > 0) {
      const c = state.waste.pop();
      c.faceUp = false;
      state.stock.push(c);
    }
    audio.cardDeal();
  } else {
    state.undoStack.pop();
    return;
  }
  state.moves += 1;
  render();
}

function tryAutoMove(source) {
  let cards = [];
  if (source.type === 'waste') {
    if (!state.waste.length) return false;
    cards = [state.waste[state.waste.length - 1]];
  } else if (source.type === 'tableau') {
    cards = state.tableau[source.col].slice(source.row);
    if (!cards.length || !cards[0].faceUp) return false;
  } else {
    return false;
  }

  // 單張優先收進 Foundation
  if (cards.length === 1 && canPlaceFoundation(cards[0], cards[0].suitIdx)) {
    return executeMove(source, { type: 'foundation', idx: cards[0].suitIdx });
  }
  // 再找合法 Tableau 欄位（避免無意義 K 在空欄互搬）
  for (let col = 0; col < 7; col += 1) {
    if (source.type === 'tableau' && source.col === col) continue;
    if (source.type === 'tableau' && source.row === 0 && cards[0].rank === 13 && state.tableau[col].length === 0) continue;
    if (canPlaceTableau(cards[0], col)) {
      return executeMove(source, { type: 'tableau', col });
    }
  }
  return false;
}

function findHint() {
  // 1. 可收進 Foundation
  if (state.waste.length > 0) {
    const c = state.waste[state.waste.length - 1];
    if (canPlaceFoundation(c, c.suitIdx)) return { from: c.id, to: `f${c.suitIdx}`, src: { type: 'waste' }, dst: { type: 'foundation', idx: c.suitIdx } };
  }
  for (let col = 0; col < 7; col += 1) {
    const t = state.tableau[col];
    if (t.length > 0) {
      const c = t[t.length - 1];
      if (c.faceUp && canPlaceFoundation(c, c.suitIdx)) {
        return { from: c.id, to: `f${c.suitIdx}`, src: { type: 'tableau', col, row: t.length - 1 }, dst: { type: 'foundation', idx: c.suitIdx } };
      }
    }
  }
  // 2. Tableau 搬牌（能翻開暗牌優先）
  for (let col = 0; col < 7; col += 1) {
    const t = state.tableau[col];
    for (let r = 0; r < t.length; r += 1) {
      if (!t[r].faceUp) continue;
      if (r > 0 && t[r - 1].faceUp) continue; // 移動整段翻開牌的頭
      const c = t[r];
      for (let dst = 0; dst < 7; dst += 1) {
        if (dst === col) continue;
        if (r === 0 && c.rank === 13 && state.tableau[dst].length === 0) continue;
        if (canPlaceTableau(c, dst)) {
          const toId = state.tableau[dst].length > 0 ? state.tableau[dst][state.tableau[dst].length - 1].id : `col${dst}`;
          return { from: c.id, to: toId, src: { type: 'tableau', col, row: r }, dst: { type: 'tableau', col: dst } };
        }
      }
    }
  }
  // 3. Waste 移到 Tableau
  if (state.waste.length > 0) {
    const c = state.waste[state.waste.length - 1];
    for (let dst = 0; dst < 7; dst += 1) {
      if (canPlaceTableau(c, dst)) {
        const toId = state.tableau[dst].length > 0 ? state.tableau[dst][state.tableau[dst].length - 1].id : `col${dst}`;
        return { from: c.id, to: toId, src: { type: 'waste' }, dst: { type: 'tableau', col: dst } };
      }
    }
  }
  if (state.stock.length > 0 || state.waste.length > 0) {
    return { from: 'stock', to: 'stock', msg: '建議點擊左上牌堆翻牌！' };
  }
  return null;
}

function runAutoCompleteStep() {
  if (!containerRef || state.phase !== 'play' || !autoTimerRunning) return;
  // 從廢牌堆或 7 欄頂端找任一張可收進 Foundation 的牌
  if (state.waste.length > 0) {
    const c = state.waste[state.waste.length - 1];
    if (canPlaceFoundation(c, c.suitIdx)) {
      executeMove({ type: 'waste' }, { type: 'foundation', idx: c.suitIdx }, false);
      if (state.phase === 'play') timers.setTimeout(runAutoCompleteStep, 90);
      return;
    }
  }
  for (let col = 0; col < 7; col += 1) {
    const t = state.tableau[col];
    if (t.length > 0) {
      const c = t[t.length - 1];
      if (canPlaceFoundation(c, c.suitIdx)) {
        executeMove({ type: 'tableau', col, row: t.length - 1 }, { type: 'foundation', idx: c.suitIdx }, false);
        if (state.phase === 'play') timers.setTimeout(runAutoCompleteStep, 90);
        return;
      }
    }
  }
  if (state.stock.length > 0) {
    const c = state.stock.pop();
    c.faceUp = true;
    state.waste.push(c);
    render();
    timers.setTimeout(runAutoCompleteStep, 75);
    return;
  }
  autoTimerRunning = false;
  showToast('已沒有可直接自動飛入收牌區的牌了！', 'info');
  render();
}

function clearGhost() {
  if (ghostEl) {
    ghostEl.remove();
    ghostEl = null;
  }
  containerRef?.querySelectorAll('.sol-drop-ok').forEach((el) => el.classList.remove('sol-drop-ok'));
}

function cardHtml(c, extraCls = '', topPx = null, attrs = '') {
  const isHint = hintPair && (hintPair.from === c.id || hintPair.to === c.id);
  const styleAttr = topPx !== null ? `style="top:${topPx}px;"` : '';
  if (!c.faceUp) {
    return `<div class="sol-card back ${extraCls}" ${styleAttr} ${attrs}>❖</div>`;
  }
  return `
    <div class="sol-card ${c.red ? 'red' : ''} ${extraCls} ${isHint ? 'sol-hint' : ''}" data-card-id="${c.id}" ${styleAttr} ${attrs}>
      <div class="sol-card-head"><span>${RANK_LABEL[c.rank]}</span><span>${c.sym}</span></div>
      <div class="sol-card-mid">${c.sym}</div>
    </div>
  `;
}

function bindDragEvents() {
  if (!containerRef) return;
  const screen = containerRef.querySelector('.sol-screen');
  if (!screen) return;

  const onPointerDown = (e) => {
    if (autoTimerRunning || state.phase !== 'play') return;
    const cardEl = e.target.closest('[data-src]');
    if (!cardEl) return;
    const srcType = cardEl.dataset.src;
    const col = Number(cardEl.dataset.col);
    const row = Number(cardEl.dataset.row);
    const idx = Number(cardEl.dataset.idx);
    let source = null;
    let cards = [];
    if (srcType === 'waste') {
      if (!state.waste.length) return;
      source = { type: 'waste' };
      cards = [state.waste[state.waste.length - 1]];
    } else if (srcType === 'foundation') {
      if (!state.foundations[idx]?.length) return;
      source = { type: 'foundation', idx };
      cards = [state.foundations[idx][state.foundations[idx].length - 1]];
    } else if (srcType === 'tableau') {
      cards = state.tableau[col].slice(row);
      if (!cards.length || !cards[0].faceUp) return;
      source = { type: 'tableau', col, row };
    }
    if (!source) return;
    try { screen.setPointerCapture(e.pointerId); } catch {}
    dragState = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      source,
      cards
    };
  };

  const onPointerMove = (e) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    const dist = Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY);
    if (!dragState.moved && dist >= 8) {
      dragState.moved = true;
      ghostEl = document.createElement('div');
      ghostEl.className = 'sol-drag-ghost';
      ghostEl.innerHTML = dragState.cards.map((c, i) => cardHtml(c, 'in-col', i * 20)).join('');
      document.body.appendChild(ghostEl);
    }
    if (dragState.moved && ghostEl) {
      ghostEl.style.left = `${e.clientX - 25}px`;
      ghostEl.style.top = `${e.clientY - 30}px`;
      screen.querySelectorAll('.sol-drop-ok').forEach((el) => el.classList.remove('sol-drop-ok'));
      const under = document.elementFromPoint(e.clientX, e.clientY);
      const fEl = under?.closest('[data-drop-f]');
      const cEl = under?.closest('[data-drop-col]');
      if (fEl && dragState.cards.length === 1 && canPlaceFoundation(dragState.cards[0], Number(fEl.dataset.dropF))) {
        fEl.classList.add('sol-drop-ok');
      } else if (cEl && canPlaceTableau(dragState.cards[0], Number(cEl.dataset.dropCol))) {
        cEl.classList.add('sol-drop-ok');
      }
    }
  };

  const onPointerEnd = (e) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    const ds = dragState;
    dragState = null;
    try { screen.releasePointerCapture(e.pointerId); } catch {}
    if (!ds.moved) {
      clearGhost();
      if (e.type === 'pointerup') {
        if (!tryAutoMove(ds.source)) audio.btn();
      }
      return;
    }
    const under = document.elementFromPoint(e.clientX, e.clientY);
    clearGhost();
    if (e.type === 'pointercancel') return;
    const fEl = under?.closest('[data-drop-f]');
    const cEl = under?.closest('[data-drop-col]');
    if (fEl && ds.cards.length === 1) {
      const fIdx = Number(fEl.dataset.dropF);
      if (canPlaceFoundation(ds.cards[0], fIdx)) {
        executeMove(ds.source, { type: 'foundation', idx: fIdx });
        return;
      }
    }
    if (cEl) {
      const col = Number(cEl.dataset.dropCol);
      if (!(ds.source.type === 'tableau' && ds.source.col === col) && canPlaceTableau(ds.cards[0], col)) {
        executeMove(ds.source, { type: 'tableau', col });
      }
    }
  };

  screen.addEventListener('pointerdown', onPointerDown);
  screen.addEventListener('pointermove', onPointerMove);
  screen.addEventListener('pointerup', onPointerEnd);
  screen.addEventListener('pointercancel', onPointerEnd);
}

function render() {
  if (!containerRef) return;

  if (state.phase === 'entry') {
    const feeOpts = state.playerCount >= 2 ? FEES.filter((f) => f.fee > 0) : FEES;
    if (state.playerCount >= 2 && state.fee === 0) state.fee = 500;
    containerRef.innerHTML = `
      <div class="sol-screen">
        <div class="sev-ante-panel">
          <div class="sev-hero-card">
            <div style="font-size:23px;font-weight:900;color:#fef08a;">🃏 經典紙牌接龍</div>
            <div style="font-size:11.5px;color:#cbd5e1;line-height:1.4;">
              支援 <b>1 人單機 ×5 通關</b> 或 <b>2～4 人競速搶彩池</b>！<br/>
              率先收完 52 張通吃獎池，讓 AI 輸光破產！
            </div>
            <div style="font-size:11.5px;color:#7dd3fc;font-weight:800;">對戰總人數</div>
            <div class="tsm-counts" style="grid-template-columns:repeat(4, minmax(0, 1fr));">
              ${COUNTS.map((c) => `
                <button type="button" class="tsm-count-btn ${state.playerCount === c.n ? 'active' : ''}" data-sol-cnt="${c.n}">${c.label}</button>
              `).join('')}
            </div>
            ${state.playerCount >= 2 ? `
              <div style="font-size:11.5px;color:#6ee7b7;font-weight:800;">💰 AI 初始籌碼</div>
              <div class="pk-bank-row">
                ${AI_BANKROLL_OPTIONS.map((amt) => `
                  <button type="button" class="pk-bank-btn ${state.aiInitCash === amt ? 'active' : ''}" data-sol-bank="${amt}">$${fmt(amt)}</button>
                `).join('')}
              </div>
            ` : ''}
            <div style="font-size:11.5px;color:#fde68a;font-weight:800;">${state.playerCount >= 2 ? '入場底注（勝者通吃彩池）' : '選擇場次'}</div>
            <div class="tsm-counts" style="grid-template-columns:repeat(${feeOpts.length}, minmax(0, 1fr));">
              ${feeOpts.map((f) => `
                <button type="button" class="tsm-count-btn ${state.fee === f.fee ? 'active' : ''}" data-fee="${f.fee}">${f.label}</button>
              `).join('')}
            </div>
            <button type="button" class="btn-gold sev-cta-btn" id="sol-start-btn" ${state.fee > 0 && !wallet.canAfford(state.fee) ? 'disabled' : ''}>
              🃏 ${state.playerCount >= 2 ? `開賽競速（$${fmt(state.fee)} × ${state.playerCount}）` : `開始挑戰${state.fee > 0 ? `（$${fmt(state.fee)} → $${fmt(state.fee * 5)}）` : '（免費練習）'}`}
            </button>
          </div>
        </div>
      </div>
    `;
    containerRef.querySelectorAll('[data-sol-cnt]').forEach((b) => {
      b.addEventListener('click', () => { audio.btn(); state.playerCount = Number(b.dataset.solCnt); render(); });
    });
    containerRef.querySelectorAll('[data-sol-bank]').forEach((b) => {
      b.addEventListener('click', () => { audio.btn(); state.aiInitCash = Number(b.dataset.solBank); render(); });
    });
    containerRef.querySelectorAll('[data-fee]').forEach((b) => {
      b.addEventListener('click', () => { audio.btn(); state.fee = Number(b.dataset.fee); render(); });
    });
    containerRef.querySelector('#sol-start-btn')?.addEventListener('click', startNewTable);
    return;
  }

  if (state.phase === 'won' || state.phase === 'race-lost') {
    const isWin = state.phase === 'won';
    const isRace = state.tableAis.length > 0;
    const payout = isWin ? (isRace ? state.racePot : (state.fee > 0 ? state.fee * 5 : 0)) : 0;
    const surviving = state.tableAis.filter((a) => !a.bankrupt).length;
    containerRef.innerHTML = `
      <div class="sol-screen">
        ${isRace ? renderAiStripBar(state.tableAis, { settingsBtnId: 'sol-cfg-btn', showDeltas: true, progressFn: (ai) => ai.progress || 0 }) : ''}
        <div class="sev-result-panel">
          <div class="sev-hero-card">
            ${state.allBankrupt ? `<div class="pk-clear-banner">🏆 清桌霸主！額外獎金 +$${fmt(state.clearBonus)}</div>` : ''}
            <div style="font-size:23px;font-weight:900;color:${isWin ? '#fde047' : '#fb7185'};">
              ${isWin ? (isRace ? '🏆 競速搶池奪冠！' : '👑 接龍大通關！') : `⏱️ ${state.raceWinner ? `${state.raceWinner.icon}${state.raceWinner.name}` : '對手'} 搶先收完！`}
            </div>
            <div style="font-size:13px;color:#fef9c3;">
              總步數 <b>${state.moves}</b> ｜ 得分 <b>${state.score}</b><br/>
              ${isWin
                ? (payout > 0 ? `贏得獎金 <b class="gold-txt">+$${fmt(payout)}</b>` : '免費練習通關！')
                : `彩池 $${fmt(state.racePot)} 由勝者奪得`}
            </div>
            ${state.allBankrupt
              ? '<button type="button" class="btn-gold sev-cta-btn" id="sol-fresh-btn">🔄 邀請新一批 AI 重新開桌</button>'
              : `<button type="button" class="btn-gold sev-cta-btn" id="sol-again-btn">🔁 ${isRace ? `下一場競速（${1 + surviving}人）` : '再來一局'}</button>`}
            <button type="button" class="btn-dark sev-cta-btn" id="sol-chg-btn" style="min-height:44px;font-size:13px;">⚙️ 變更人數／籌碼／底注</button>
          </div>
        </div>
      </div>
    `;
    containerRef.querySelector('#sol-again-btn')?.addEventListener('click', () => startNewGame(state.fee));
    containerRef.querySelector('#sol-fresh-btn')?.addEventListener('click', () => {
      audio.btn();
      state.rosterOffset += Math.max(1, state.playerCount - 1);
      startNewTable();
    });
    containerRef.querySelector('#sol-chg-btn')?.addEventListener('click', () => {
      audio.btn();
      state.phase = 'entry';
      render();
    });
    containerRef.querySelector('#sol-cfg-btn')?.addEventListener('click', () => {
      audio.btn();
      openUnifiedSetupModal(containerRef, {
        title: '🃏 經典接龍・換桌設定',
        allowSolo: true,
        playerCount: state.playerCount,
        aiInitCash: state.aiInitCash,
        bet: state.fee,
        betOptions: [100, 500, 1000],
        betLabel: '入場底注'
      }, ({ playerCount, aiInitCash, bet }) => {
        state.playerCount = playerCount;
        state.aiInitCash = aiInitCash;
        state.fee = bet;
        state.rosterOffset += 1;
        startNewTable();
      });
    });
    return;
  }

  const canAuto = allFaceUp() && countFoundations() < 52;
  const wasteTop = state.waste[state.waste.length - 1];
  const fCount = countFoundations();
  const stripHtml = renderAiStripBar(state.tableAis, {
    settingsBtnId: 'sol-cfg-btn',
    historyBtnId: 'sol-hist-btn',
    soloLabel: '單人接龍',
    showDeltas: false,
    progressFn: (ai) => ai.progress || 0
  });

  containerRef.innerHTML = `
    <div class="sol-screen">
      ${stripHtml}
      <div class="sol-hud">
        <span>⭐ ${state.score} 分</span>
        <span>收牌 ${fCount}/52</span>
        <span>步數 ${state.moves}</span>
        <span>${state.tableAis.length > 0 ? `🏆池 $${fmt(state.racePot)}` : (state.fee > 0 ? `🏆 $${fmt(state.fee * 5)}` : '練習局')}</span>
      </div>

      <div class="sol-top-grid">
        <div class="sol-slot stock ${hintPair?.from === 'stock' ? 'sol-hint' : ''}" id="sol-stock" role="button" aria-label="發牌堆">
          ${state.stock.length > 0 ? `<div class="sol-card back">🂠</div>` : (state.waste.length > 0 ? '↺' : '')}
        </div>
        <div class="sol-slot" id="sol-waste">
          ${wasteTop ? cardHtml(wasteTop, '', null, 'data-src="waste"') : ''}
        </div>
        <div class="sol-slot spacer"></div>
        ${SUITS.map((s, idx) => {
          const top = state.foundations[idx][state.foundations[idx].length - 1];
          const isHintTo = hintPair?.to === `f${idx}`;
          return `
            <div class="sol-slot ${s.red ? 'red' : ''} ${isHintTo ? 'sol-hint' : ''}" data-drop-f="${idx}">
              ${top ? cardHtml(top, '', null, `data-src="foundation" data-idx="${idx}"`) : s.sym}
            </div>
          `;
        }).join('')}
      </div>

      <div class="sol-tableau">
        ${state.tableau.map((col, ci) => {
          let y = 0;
          const items = col.map((c, ri) => {
            const top = y;
            y += c.faceUp ? 22 : 11;
            return cardHtml(c, 'in-col', top, `data-src="tableau" data-col="${ci}" data-row="${ri}"`);
          }).join('');
          const isHintCol = hintPair?.to === `col${ci}`;
          return `
            <div class="sol-col" data-drop-col="${ci}">
              ${col.length === 0 ? `<div class="sol-col-empty ${isHintCol ? 'sol-hint' : ''}">K</div>` : items}
            </div>
          `;
        }).join('')}
      </div>

      <div class="sol-controls">
        <button type="button" class="sol-ctrl-btn" id="sol-undo" ${state.undoStack.length === 0 || autoTimerRunning ? 'disabled' : ''}>↩️ 復原</button>
        <button type="button" class="sol-ctrl-btn" id="sol-hint" ${autoTimerRunning ? 'disabled' : ''}>💡 提示</button>
        <button type="button" class="sol-ctrl-btn ${canAuto ? 'auto-ready' : ''}" id="sol-auto" ${!canAuto || autoTimerRunning ? 'disabled' : ''}>⚡ 收牌</button>
        <button type="button" class="sol-ctrl-btn" id="sol-reset">🔄 新局</button>
      </div>
    </div>
  `;

  containerRef.querySelector('#sol-stock')?.addEventListener('click', tapStock);
  containerRef.querySelector('#sol-undo')?.addEventListener('click', () => {
    if (!state.undoStack.length || autoTimerRunning) return;
    const prev = JSON.parse(state.undoStack.pop());
    Object.assign(state, prev);
    hintPair = null;
    audio.btn();
    render();
  });
  containerRef.querySelector('#sol-hint')?.addEventListener('click', () => {
    const h = findHint();
    if (!h) {
      showToast('暫無可用移動，試試復原或開新局！', 'info');
      return;
    }
    hintPair = h;
    audio.chip();
    if (h.msg) showToast(h.msg, 'info');
    render();
  });
  containerRef.querySelector('#sol-auto')?.addEventListener('click', () => {
    if (!canAuto || autoTimerRunning) return;
    autoTimerRunning = true;
    runAutoCompleteStep();
  });
  containerRef.querySelector('#sol-hist-btn')?.addEventListener('click', () => {
    audio.btn();
    openGameHistoryModal(document.querySelector('#app-shell') || containerRef, { gameId: 'solitaire' });
  });
  containerRef.querySelector('#sol-cfg-btn')?.addEventListener('click', () => {
    audio.btn();
    openUnifiedSetupModal(containerRef, {
      title: '🃏 經典接龍・換桌設定',
      allowSolo: true,
      playerCount: state.playerCount,
      aiInitCash: state.aiInitCash,
      bet: state.fee,
      betOptions: [100, 500, 1000],
      betLabel: '入場底注'
    }, ({ playerCount, aiInitCash, bet }) => {
      state.playerCount = playerCount;
      state.aiInitCash = aiInitCash;
      state.fee = bet;
      state.rosterOffset += 1;
      startNewTable();
    });
  });

  containerRef.querySelector('#sol-reset')?.addEventListener('click', () => {
    audio.btn();
    stopRaceLoop();
    autoTimerRunning = false;
    state.phase = 'entry';
    render();
  });

  bindDragEvents();
}

export function mount(container) {
  timers = createTimers();
  containerRef = container;
  render();
  if (state.phase === 'play' && state.tableAis.length > 0) {
    scheduleRaceTick();
  }
}

export function unmount() {
  stopRaceLoop();
  clearGhost();
  dragState = null;
  autoTimerRunning = false;
  timers?.clearAll();
  timers = null;
  containerRef = null;
}
