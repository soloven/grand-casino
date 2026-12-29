import { wallet } from '../core/wallet.js';
import { audio } from '../core/audio.js';
import { fx } from '../core/fx.js';
import { lcdStage } from '../core/lcdStage.js';
import { openUnifiedSetupModal } from '../components/tableSetupModal.js';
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
import { createTimers, fmt, showToast } from '../core/ui.js';

const SUITS = [
  { id: 'S', sym: '♠', red: false },
  { id: 'H', sym: '♥', red: true },
  { id: 'D', sym: '♦', red: true },
  { id: 'C', sym: '♣', red: false }
];
const RANK_LABEL = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const ANTES = [100, 500, 1000];
const COUNTS = [
  { n: 2, label: '2人 (1v1)' },
  { n: 3, label: '3人 (1v2)' },
  { n: 4, label: '4人 (1v3)' }
];

let timers = null;
let containerRef = null;
let state = {
  phase: 'ante', // 'ante' | 'play' | 'done'
  playerCount: 4,
  ante: 500,
  aiInitCash: DEFAULT_AI_BANKROLL,
  rosterOffset: 0,
  tableAis: [],
  activeSeats: [], // [ -1 (player), aiIdx1, aiIdx2, ... ]
  activeCount: 4,
  actualPot: 0,
  hands: [],
  covered: [],
  tracks: { S: null, H: null, D: null, C: null },
  turn: 0,
  round: 1,
  mustPlayS7: false,
  lastPlayedCard: null, // { id, suit, rank, seat, icon }
  peekTable: false,
  playerLastDelta: 0,
  tableShake: false,
  lastAction: '選擇人數、底注與 AI 初始籌碼，點擊「開局發牌」！',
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

function makeShuffledDeck(activeCount) {
  const deck = [];
  for (const s of SUITS) {
    for (let r = 1; r <= 13; r += 1) {
      deck.push({ suit: s.id, rank: r, sym: s.sym, red: s.red, id: `${s.id}${r}` });
    }
  }
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  // 確保 ♠7 一定落在發出的 activeCount * 13 張內
  const dealSize = activeCount * 13;
  const s7Idx = deck.findIndex((c) => c.id === 'S7');
  if (s7Idx >= dealSize) {
    const swapIdx = Math.floor(Math.random() * dealSize);
    [deck[s7Idx], deck[swapIdx]] = [deck[swapIdx], deck[s7Idx]];
  }
  return deck;
}

function sortHand(hand) {
  const order = { S: 0, H: 1, D: 2, C: 3 };
  hand.sort((a, b) => (order[a.suit] - order[b.suit]) || (a.rank - b.rank));
}

function isLegalPlay(card) {
  if (state.mustPlayS7) return card.suit === 'S' && card.rank === 7;
  const tr = state.tracks[card.suit];
  if (!tr) return card.rank === 7;
  return card.rank === tr.min - 1 || card.rank === tr.max + 1;
}

function getLegalCards(seat) {
  return state.hands[seat].filter(isLegalPlay);
}

function coveredPoints(seat) {
  return state.covered[seat].reduce((sum, c) => sum + c.rank, 0);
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
  const deck = makeShuffledDeck(n);
  const hands = Array.from({ length: n }, () => []);
  for (let i = 0; i < n * 13; i += 1) {
    hands[i % n].push(deck[i]);
  }
  hands.forEach(sortHand);
  const starter = hands.findIndex((h) => h.some((c) => c.id === 'S7'));

  state.phase = 'play';
  state.hands = hands;
  state.covered = Array.from({ length: n }, () => []);
  state.tracks = { S: null, H: null, D: null, C: null };
  state.turn = starter >= 0 ? starter : 0;
  state.round = 1;
  state.mustPlayS7 = true;
  state.lastPlayedCard = null;
  state.peekTable = false;
  state.result = null;
  audio.cardDeal();

  if (state.turn === 0) {
    state.lastAction = '你持有 ♠7，請先出 ♠7 開局！';
    render();
  } else {
    state.lastAction = `${whoLabel(state.turn)} 持有 ♠7，強制先出！`;
    render();
    timers.setTimeout(() => runAiTurn(), 550);
  }
}

function playCard(seat, cardId) {
  const hand = state.hands[seat];
  const idx = hand.findIndex((c) => c.id === cardId);
  if (idx < 0) return;
  const card = hand[idx];
  if (!isLegalPlay(card)) return;

  hand.splice(idx, 1);
  const tr = state.tracks[card.suit];
  if (!tr) state.tracks[card.suit] = { min: 7, max: 7 };
  else {
    tr.min = Math.min(tr.min, card.rank);
    tr.max = Math.max(tr.max, card.rank);
  }
  state.mustPlayS7 = false;
  state.lastPlayedCard = {
    id: card.id,
    suit: card.suit,
    rank: card.rank,
    seat,
    icon: seat === 0 ? '🧑' : (aiAtSeat(seat)?.icon || '🤖')
  };
  audio.cardDeal();
  state.lastAction = `${whoLabel(seat)} 打出 ${card.sym}${RANK_LABEL[card.rank]}`;
  advanceTurn();
}

function coverCard(seat, cardId) {
  const hand = state.hands[seat];
  const idx = hand.findIndex((c) => c.id === cardId);
  if (idx < 0) return;
  const [card] = hand.splice(idx, 1);
  state.covered[seat].push(card);
  audio.cardCover();
  state.lastAction = seat === 0
    ? `你蓋掉 ${card.sym}${RANK_LABEL[card.rank]}（+${card.rank} 點）`
    : `${whoLabel(seat)} 無牌可出，蓋牌 1 張`;
  advanceTurn();
}

function pickAiPlay(seat, legal) {
  const hand = state.hands[seat];
  return legal.slice().sort((a, b) => {
    const score = (c) => {
      let s = 0;
      const dist = Math.abs(c.rank - 7);
      const dir = c.rank < 7 ? -1 : 1;
      for (const other of hand) {
        if (other.id !== c.id && other.suit === c.suit && (other.rank - 7) * dir > 0 && Math.abs(other.rank - 7) > dist) s += 3;
      }
      if (c.rank === 7) s += 2;
      return s - dist * 0.1;
    };
    return score(b) - score(a);
  })[0];
}

function runAiTurn() {
  if (!containerRef || state.phase !== 'play' || state.turn === 0) return;
  const seat = state.turn;
  const legal = getLegalCards(seat);
  if (legal.length > 0) playCard(seat, pickAiPlay(seat, legal).id);
  else coverCard(seat, state.hands[seat].slice().sort((a, b) => a.rank - b.rank)[0].id);
}

function finishGame() {
  state.phase = 'done';
  const n = state.activeCount;
  const pot = state.actualPot;
  const rawRows = Array.from({ length: n }, (_, seat) => ({
    seat,
    aiIdx: state.activeSeats[seat],
    label: whoLabel(seat),
    pts: coveredPoints(seat),
    cnt: state.covered[seat].length,
    delta: -state.ante,
    bankruptNow: false,
    chipsAfter: seat === 0 ? wallet.getBalance() : (aiAtSeat(seat)?.chips ?? 0)
  })).sort((a, b) => a.pts - b.pts || a.cnt - b.cnt);

  const minPts = rawRows[0].pts;
  const winners = rawRows.filter((r) => r.pts === minPts);
  const share = Math.round(pot / winners.length);
  const playerWon = winners.some((w) => w.seat === 0);
  const perfectDragon = playerWon && state.covered[0].length === 0;
  let payout = 0;

  for (const w of winners) {
    if (w.seat === 0) {
      payout = perfectDragon ? share * 2 : share;
      wallet.credit(payout);
      w.delta = payout - state.ante;
      w.chipsAfter = wallet.getBalance();
    } else {
      const ai = aiAtSeat(w.seat);
      creditAi(ai, share);
      w.delta = share - state.ante;
      w.chipsAfter = ai.chips;
    }
  }

  state.playerLastDelta = playerWon ? (payout - state.ante) : -state.ante;
  const myRow = rawRows.find((r) => r.seat === 0);
  recordGameRound({
    gameId: 'sevens',
    mode: '單人',
    bet: state.ante,
    payout: playerWon ? payout : 0,
    net: state.playerLastDelta,
    resultBadge: perfectDragon ? '🐉 斷龍完勝 ×2!' : (playerWon ? '🏆 排七奪冠' : `蓋牌 ${myRow?.pts ?? 0}點`),
    detailText: `我方蓋牌 ${myRow?.cnt ?? 0} 張 (${myRow?.pts ?? 0}點)｜冠軍：${winners.map((w) => w.label).join('、')}`,
    isWin: playerWon,
    isBigWin: perfectDragon
  });

  const newlyBankrupt = [];
  for (const row of rawRows) {
    if (row.seat === 0) continue;
    const ai = state.tableAis[row.aiIdx];
    ai.lastDelta = row.delta;
    if (checkBankrupt(ai, state.ante)) {
      row.bankruptNow = true;
      newlyBankrupt.push(ai);
    }
    row.chipsAfter = ai.chips;
  }

  if (newlyBankrupt.length > 0) {
    state.tableShake = true;
    audio.bankruptStamp();
    timers.setTimeout(() => {
      state.tableShake = false;
      containerRef?.querySelector('.sev-screen')?.classList.remove('table-shake');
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
      title: '🏆 排七清桌制霸！',
      subtitle: `全場對手破產・額外獎金 +$${fmt(clearBonus)}`,
      payout: clearBonus,
      duration: 2000
    });
  } else if (playerWon) {
    if (perfectDragon) {
      audio.bigWin();
      fx.goldenRain(36);
      lcdStage.showPopup({ state: 'win', title: '🐉 斷龍完勝 ×2！', subtitle: '0 蓋牌 13 張全出完！', payout, duration: 1800 });
    } else {
      audio.win();
      fx.coinBurst(22);
    }
  } else {
    audio.lose();
  }

  state.result = {
    rows: rawRows,
    winners,
    payout,
    perfectDragon,
    pot,
    newlyBankrupt,
    allBankrupt,
    clearBonus
  };
  render();
}

function advanceTurn() {
  if (state.hands.every((h) => h.length === 0)) {
    finishGame();
    return;
  }
  state.turn = (state.turn + 1) % state.activeCount;
  state.round = Math.max(1, 14 - Math.min(...state.hands.map((h) => h.length)));
  if (state.turn === 0) {
    const legal = getLegalCards(0);
    state.lastAction = legal.length === 0
      ? '⚠️ 無合法牌可出！請選擇 1 張要蓋掉的牌'
      : state.mustPlayS7 ? '請出 ♠7 開局！' : `輪到你了！（可出 ${legal.length} 張）`;
    render();
  } else {
    render();
    timers.setTimeout(() => runAiTurn(), 400);
  }
}

function renderLane(suit) {
  const tr = state.tracks[suit.id];
  const lp = state.lastPlayedCard;
  const minTxt = tr && tr.min < 7 ? `${suit.sym}${RANK_LABEL[tr.min]}` : '最小';
  const maxTxt = tr && tr.max > 7 ? `${suit.sym}${RANK_LABEL[tr.max]}` : '最大';
  const isMinLast = Boolean(lp && lp.suit === suit.id && lp.rank === tr?.min && lp.rank < 7);
  const is7Last = Boolean(lp && lp.suit === suit.id && lp.rank === 7);
  const isMaxLast = Boolean(lp && lp.suit === suit.id && lp.rank === tr?.max && lp.rank > 7);
  const leftCnt = tr && tr.min < 7 ? 7 - tr.min : 0;
  const rightCnt = tr && tr.max > 7 ? tr.max - 7 : 0;
  return `
    <div class="sev-lane">
      <div class="sev-lane-suit ${suit.red ? 'red' : ''}">${suit.sym}</div>
      <div class="sev-lane-track">
        <div class="sev-slot-side left">
          ${leftCnt > 1 ? `<span class="sev-ext-cnt">${leftCnt}張</span>` : ''}
          <div class="sev-mini-card ${tr && tr.min < 7 ? (suit.red ? 'red' : '') : 'empty'} ${isMinLast ? 'just-played' : ''}">${minTxt}${isMinLast ? `<span class="sev-who-tag">${lp.icon}</span>` : ''}</div>
        </div>
        <div class="sev-mini-card ${tr ? `center7 ${suit.red ? 'red' : ''}` : 'empty'} ${is7Last ? 'just-played' : ''}">${suit.sym}7${is7Last ? `<span class="sev-who-tag">${lp.icon}</span>` : ''}</div>
        <div class="sev-slot-side right">
          <div class="sev-mini-card ${tr && tr.max > 7 ? (suit.red ? 'red' : '') : 'empty'} ${isMaxLast ? 'just-played' : ''}">${maxTxt}${isMaxLast ? `<span class="sev-who-tag">${lp.icon}</span>` : ''}</div>
          ${rightCnt > 1 ? `<span class="sev-ext-cnt">${rightCnt}張</span>` : ''}
        </div>
      </div>
    </div>
  `;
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
        const metaTxt = ai.bankrupt
          ? '已淘汰'
          : (state.phase === 'play' && activeSeat > 0
            ? `剩${state.hands[activeSeat]?.length ?? 0} · 蓋${state.covered[activeSeat]?.length ?? 0}`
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
      <div style="display:flex;align-items:center;gap:4px;flex-shrink:0;">
        <button type="button" class="gh-entry-btn" id="sev-hist-btn" aria-label="遊玩紀錄">📜 紀錄</button>
        <button type="button" class="ai-strip-cfg-btn" id="sev-cfg-btn" aria-label="換桌設定">⚙️</button>
      </div>
    </div>
  `;
}

function render() {
  if (!containerRef) return;

  if (state.phase === 'ante') {
    containerRef.innerHTML = `
      <div class="sev-screen">
        <div class="sev-ante-panel">
          <div class="sev-hero-card">
            <div style="font-size:23px;font-weight:900;color:#fef08a;">7️⃣ 排七（Sevens）</div>
            <div style="font-size:11.5px;color:#cbd5e1;line-height:1.4;">
              自由選擇 2～4 人對戰 ｜ 持 <b>♠7</b> 先出<br/>
              比蓋牌總點數越低越贏，<b>0 蓋牌斷龍 ×2！破產自動退場！</b>
            </div>
            <div style="font-size:11.5px;color:#7dd3fc;font-weight:800;">對戰總人數</div>
            <div class="pk-count-row">
              ${COUNTS.map((c) => `
                <button type="button" class="pk-count-btn ${state.playerCount === c.n ? 'active' : ''}" data-cnt="${c.n}">${c.label}</button>
              `).join('')}
            </div>
            <div style="font-size:11.5px;color:#fde68a;font-weight:800;">底注（開局獎池 = 底注 × 存活人數）</div>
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
            <button type="button" class="btn-gold sev-cta-btn" id="sev-start-btn" ${wallet.canAfford(state.ante) ? '' : 'disabled'}>
              🃏 開局發牌（$${fmt(state.ante)}）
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
    containerRef.querySelector('#sev-start-btn')?.addEventListener('click', startNewTable);
    return;
  }

  const isDone = state.phase === 'done' && Boolean(state.result);
  const r = state.result;
  const minPts = isDone ? r.rows[0].pts : 0;
  const survivingCount = state.tableAis.filter((a) => !a.bankrupt).length;
  const isPlayerTurn = state.phase === 'play' && state.turn === 0;
  const legalIds = new Set(isPlayerTurn ? getLegalCards(0).map((c) => c.id) : []);
  const coverMode = isPlayerTurn && legalIds.size === 0;

  const miniCoverCards = (arr) => arr.map((c) => `<span class="bt-mini-c rem ${c.red ? 'red' : ''}">${RANK_LABEL[c.rank]}<small style="font-size:8px;">${c.sym}</small></span>`).join('');
  const revealCoversHtml = isDone ? `
    <div class="sev-reveal-covers">
      ${Array.from({ length: state.activeCount }, (_, seat) => {
        const cov = state.covered[seat] || [];
        const pts = coveredPoints(seat);
        return `
          <div class="sev-rev-seat">
            <div class="sev-rev-head"><span>${whoLabel(seat)}</span><span>${cov.length === 0 ? '🐉 0蓋' : `${pts}點`}</span></div>
            <div class="sev-rev-cards">${cov.length === 0 ? '<span style="font-size:10px;color:#34d399;font-weight:800;">完出無蓋牌！</span>' : miniCoverCards(cov)}</div>
          </div>
        `;
      }).join('')}
    </div>
  ` : '';

  const myCoverStrip = !isDone && (state.covered[0] || []).length > 0 ? `
    <div class="sev-cover-strip">
      <span class="sev-cover-lbl">我的蓋牌 (${coveredPoints(0)}點)</span>
      <div class="bt-mini-row">${miniCoverCards(state.covered[0])}</div>
    </div>
  ` : '';

  const resultOverlayHtml = isDone && !state.peekTable ? `
    <div class="table-result-overlay">
      <div class="table-result-card">
        ${r.allBankrupt ? `<div class="pk-clear-banner">🏆 清桌大獲全勝！額外獎金 +$${fmt(r.clearBonus)}</div>` : ''}
        <div style="font-size:20px;font-weight:900;color:${r.allBankrupt || r.payout > 0 ? '#fde047' : '#fb7185'};">
          ${r.allBankrupt ? '👑 全場對手破產！' : r.perfectDragon ? '🐉 斷龍完勝 ×2！' : r.payout > 0 ? '🏆 恭喜獲勝！' : '💸 本局落敗'}
        </div>
        <div class="pk-player-delta-bar" style="align-self:center;">
          <span>🧑 你本局淨額</span>
          <b class="${state.playerLastDelta >= 0 ? 'pk-delta-pos' : 'pk-delta-neg'}">${state.playerLastDelta >= 0 ? '+' : '-'}$${fmt(Math.abs(state.playerLastDelta))}</b>
        </div>
        <div class="sev-score-table">
          ${r.rows.map((row) => `
            <div class="sev-score-row ${row.pts === minPts ? 'win' : ''}">
              <span>${row.label}${row.bankruptNow ? '<span class="seat-tag-drained">💸破產</span>' : ''}</span>
              <span>蓋${row.cnt} · <b>${row.pts}點</b> · <b class="${row.delta >= 0 ? 'pk-delta-pos' : 'pk-delta-neg'}">${row.delta >= 0 ? '+' : '-'}$${fmt(Math.abs(row.delta))}</b></span>
            </div>
          `).join('')}
        </div>
        <div class="table-result-actions">
          <button type="button" class="btn-dark" id="sev-peek-btn">👁️ 查看牌桌</button>
          ${r.allBankrupt
            ? '<button type="button" class="btn-gold" id="sev-fresh-btn">🔄 邀請新 AI</button>'
            : `<button type="button" class="btn-gold" id="sev-again-btn">▶️ 下一局(${1 + survivingCount}人)</button>`}
        </div>
        <button type="button" class="btn-dark" id="sev-chg-ante" style="min-height:44px;font-size:12.5px;">⚙️ 變更人數／底注／籌碼</button>
      </div>
    </div>
  ` : '';

  containerRef.innerHTML = `
    <div class="sev-screen ${state.tableShake ? 'table-shake' : ''}">
      ${renderSeats(isDone)}
      <div class="sev-board">${SUITS.map(renderLane).join('')}</div>
      ${isDone ? revealCoversHtml : myCoverStrip}
      <div class="sev-status ${coverMode ? 'cover' : ''}">${isDone ? '本局已結束！各家蓋牌已全部翻開展示' : state.lastAction}</div>
      ${isDone ? `
        <div class="table-peek-bar">
          <button type="button" class="btn-dark" id="sev-show-res-btn">📊 顯示結算</button>
          ${r.allBankrupt
            ? '<button type="button" class="btn-gold" id="sev-fresh-btn2">🔄 邀請新 AI</button>'
            : `<button type="button" class="btn-gold" id="sev-again-btn2">▶️ 下一局(${1 + survivingCount}人)</button>`}
        </div>
      ` : `
        <div class="sev-hand-wrap ${coverMode ? 'cover' : ''}">
          <div class="sev-hand-grid">
            ${(state.hands[0] || []).map((c) => {
              const isLeg = legalIds.has(c.id);
              const cls = ['sev-card', c.red ? 'red' : '', coverMode ? 'coverable' : (isLeg ? 'legal' : 'dim')].filter(Boolean).join(' ');
              return `
                <div class="${cls}" data-cid="${c.id}">
                  <span class="sev-card-r">${RANK_LABEL[c.rank]}</span>
                  <span class="sev-card-s">${c.sym}</span>
                  ${coverMode ? `<span class="sev-pts-tag">${c.rank}</span>` : ''}
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `}
      ${resultOverlayHtml}
    </div>
  `;

  containerRef.querySelector('#sev-peek-btn')?.addEventListener('click', () => {
    audio.btn();
    state.peekTable = true;
    render();
  });
  containerRef.querySelector('#sev-show-res-btn')?.addEventListener('click', () => {
    audio.btn();
    state.peekTable = false;
    render();
  });
  containerRef.querySelector('#sev-again-btn')?.addEventListener('click', () => { audio.btn(); startHand(); });
  containerRef.querySelector('#sev-again-btn2')?.addEventListener('click', () => { audio.btn(); startHand(); });
  containerRef.querySelector('#sev-fresh-btn')?.addEventListener('click', () => {
    audio.btn();
    state.rosterOffset += Math.max(1, state.playerCount - 1);
    startNewTable();
  });
  containerRef.querySelector('#sev-fresh-btn2')?.addEventListener('click', () => {
    audio.btn();
    state.rosterOffset += Math.max(1, state.playerCount - 1);
    startNewTable();
  });
  containerRef.querySelector('#sev-chg-ante')?.addEventListener('click', () => { audio.btn(); state.phase = 'ante'; render(); });

  containerRef.querySelector('#sev-hist-btn')?.addEventListener('click', () => {
    audio.btn();
    openGameHistoryModal(document.querySelector('#app-shell') || containerRef, { gameId: 'sevens' });
  });
  containerRef.querySelector('#sev-cfg-btn')?.addEventListener('click', () => {
    audio.btn();
    openUnifiedSetupModal(containerRef, {
      title: '7️⃣ 排七・換桌設定',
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

  if (isPlayerTurn) {
    containerRef.querySelectorAll('[data-cid]').forEach((el) => {
      el.addEventListener('click', () => {
        const cid = el.dataset.cid;
        if (coverMode) coverCard(0, cid);
        else if (legalIds.has(cid)) playCard(0, cid);
      });
    });
  }
}

export function mount(container) {
  timers = createTimers();
  containerRef = container;
  render();
  if (state.phase === 'play' && state.turn !== 0) {
    timers.setTimeout(() => runAiTurn(), 450);
  }
}

export function unmount() {
  timers?.clearAll();
  timers = null;
  containerRef = null;
}
