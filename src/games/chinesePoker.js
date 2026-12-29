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
import {
  makeShuffledDeck,
  sortDesc,
  eval3,
  eval5,
  compareEval,
  checkSpecialHand,
  isValidArrangement,
  generateTopArrangements,
  scorePairwise
} from './chinesePoker/engine.js';

const ANTES = [100, 500, 1000];
const COUNTS = [
  { n: 2, label: '2人 (1v1)' },
  { n: 3, label: '3人 (1v2)' },
  { n: 4, label: '4人 (1v3)' }
];
const LANE_CAP = { front: 3, mid: 5, back: 5 };
const LANE_LABEL = { front: '頭墩', mid: '中墩', back: '尾墩' };

let timers = null;
let containerRef = null;
let state = {
  phase: 'setup', // 'setup' | 'arrange' | 'showdown'
  playerCount: 4,
  ante: 500,
  aiInitCash: DEFAULT_AI_BANKROLL,
  rosterOffset: 0,
  tableAis: [],
  allCards13: [],
  pool: [],
  lanes: { front: [], mid: [], back: [] },
  activeLane: 'back',
  smartPresets: [],
  presetIdx: 0,
  specialHand: null,
  useSpecial: false,
  aiHands: [],
  revealStep: 0,
  playerLastDelta: 0,
  tableShake: false,
  showSummary: null
};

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

  clearRoundFlags(state.tableAis);
  state.playerLastDelta = 0;
  state.tableShake = false;

  const deck = makeShuffledDeck();
  const pCards = sortDesc(deck.slice(0, 13));
  const aiHands = [];
  survIdxs.forEach((aiIdx, posIdx) => {
    const c13 = sortDesc(deck.slice((posIdx + 1) * 13, (posIdx + 2) * 13));
    const sp = checkSpecialHand(c13);
    const best = generateTopArrangements(c13)[0];
    aiHands.push({ aiIdx, cards: c13, special: sp, ...best });
  });

  state.phase = 'arrange';
  state.allCards13 = pCards;
  state.pool = [...pCards];
  state.lanes = { front: [], mid: [], back: [] };
  state.activeLane = 'back';
  state.smartPresets = generateTopArrangements(pCards);
  state.presetIdx = 0;
  state.specialHand = checkSpecialHand(pCards);
  state.useSpecial = false;
  state.aiHands = aiHands;
  state.revealStep = 0;
  state.showSummary = null;
  audio.cardDeal();
  render();
}

function applySmartPreset(idx) {
  if (!state.smartPresets.length) return;
  const p = state.smartPresets[idx % state.smartPresets.length];
  state.lanes = {
    front: [...p.front],
    mid: [...p.mid],
    back: [...p.back]
  };
  state.pool = [];
  state.useSpecial = false;
  audio.chip();
  render();
}

function clearLanes() {
  state.lanes = { front: [], mid: [], back: [] };
  state.pool = sortDesc([...state.allCards13]);
  state.activeLane = 'back';
  state.useSpecial = false;
  audio.btn();
  render();
}

function putCardIntoActiveLane(cardId) {
  const idx = state.pool.findIndex((c) => c.id === cardId);
  if (idx < 0) return;
  let target = state.activeLane;
  if (state.lanes[target].length >= LANE_CAP[target]) {
    const order = ['back', 'mid', 'front'];
    target = order.find((k) => state.lanes[k].length < LANE_CAP[k]);
    if (!target) return;
    state.activeLane = target;
  }
  const [card] = state.pool.splice(idx, 1);
  state.lanes[target].push(card);
  if (state.lanes[target].length >= LANE_CAP[target]) {
    const next = ['back', 'mid', 'front'].find((k) => state.lanes[k].length < LANE_CAP[k]);
    if (next) state.activeLane = next;
  }
  audio.cardDeal();
  render();
}

function returnCardFromLane(laneKey, cardId) {
  const idx = state.lanes[laneKey].findIndex((c) => c.id === cardId);
  if (idx < 0) return;
  const [card] = state.lanes[laneKey].splice(idx, 1);
  state.pool.push(card);
  state.pool = sortDesc(state.pool);
  state.activeLane = laneKey;
  audio.btn();
  render();
}

function getArrangementStatus() {
  const { front, mid, back } = state.lanes;
  const filled = front.length === 3 && mid.length === 5 && back.length === 5;
  const ef = front.length === 3 ? eval3(front) : null;
  const em = mid.length === 5 ? eval5(mid) : null;
  const eb = back.length === 5 ? eval5(back) : null;
  const foul = filled && !isValidArrangement(front, mid, back);
  const midFoul = em && eb && compareEval(eb, em) < 0;
  const frontFoul = ef && em && compareEval(em, ef) < 0;
  return { filled, ef, em, eb, foul, midFoul, frontFoul };
}

function startShowdown(asSpecial = false) {
  const st = getArrangementStatus();
  if (!asSpecial && (!st.filled || st.foul)) {
    showToast('請先排滿 3/5/5 且避免倒水！', 'error');
    return;
  }
  state.useSpecial = asSpecial && Boolean(state.specialHand);
  state.phase = 'showdown';
  state.revealStep = 0;

  const pEntry = state.useSpecial
    ? { seat: 0, special: state.specialHand, front: [], mid: [], back: [] }
    : { seat: 0, special: null, front: state.lanes.front, mid: state.lanes.mid, back: state.lanes.back, ef: st.ef, em: st.em, eb: st.eb };

  const pairs = state.aiHands.map((ai) => ({
    ai,
    score: scorePairwise(pEntry, ai),
    actualDelta: 0,
    drained: false,
    bankruptNow: false
  }));
  const scoopedCount = pairs.filter((p) => p.score.scoop === 1).length;
  const homeRun = state.aiHands.length >= 2 && scoopedCount === state.aiHands.length;
  let totalWaters = pairs.reduce((s, p) => s + p.score.net, 0);
  if (homeRun && totalWaters > 0) totalWaters *= 2;
  const chipDelta = totalWaters * state.ante;

  state.showSummary = {
    pEntry,
    pairs,
    scoopedCount,
    homeRun,
    totalWaters,
    chipDelta,
    actualPlayerDelta: 0,
    allBankrupt: false,
    clearBonus: 0
  };
  render();

  timers.setTimeout(() => {
    state.revealStep = 1;
    audio.cardFlip();
    render();
  }, 420);
  timers.setTimeout(() => {
    state.revealStep = 2;
    audio.cardFlip();
    render();
  }, 1020);
  timers.setTimeout(() => {
    state.revealStep = 3;
    audio.cardFlip();
    if (scoopedCount > 0 || pairs.some((p) => p.score.scoop === -1)) audio.gunShot();
    render();
  }, 1620);
  timers.setTimeout(() => {
    state.revealStep = 4;
    const sum = state.showSummary;
    const mult = sum.homeRun && sum.pairs.reduce((s, p) => s + p.score.net, 0) > 0 ? 2 : 1;

    // 先扣除玩家輸給 AI 的籌碼
    for (const pair of sum.pairs) {
      const rawAmt = pair.score.net * state.ante * (pair.score.net > 0 ? mult : 1);
      if (rawAmt < 0) {
        const aiObj = state.tableAis[pair.ai.aiIdx];
        const paid = wallet.forceDebit(-rawAmt);
        creditAi(aiObj, paid);
        aiObj.lastDelta = paid;
        pair.actualDelta = -paid;
      }
    }

    // 再結算 AI 賠給玩家的籌碼（賠光為止）
    let totalGain = 0;
    for (const pair of sum.pairs) {
      const rawAmt = pair.score.net * state.ante * (pair.score.net > 0 ? mult : 1);
      if (rawAmt > 0) {
        const aiObj = state.tableAis[pair.ai.aiIdx];
        const { paid, drained } = chargeAi(aiObj, rawAmt);
        totalGain += paid;
        aiObj.lastDelta = -paid;
        pair.actualDelta = paid;
        pair.drained = drained;
      }
    }
    if (totalGain > 0) wallet.credit(totalGain);

    sum.actualPlayerDelta = sum.pairs.reduce((s, p) => s + p.actualDelta, 0);
    state.playerLastDelta = sum.actualPlayerDelta;
    const myDelta = sum.actualPlayerDelta;
    const totWater = sum.pairs.reduce((s, p) => s + (p.score?.net || 0), 0);
    recordGameRound({
      gameId: 'chinesepoker',
      mode: '單人',
      bet: myDelta < 0 ? Math.abs(myDelta) : state.ante,
      payout: myDelta > 0 ? state.ante + myDelta : 0,
      net: myDelta,
      resultBadge: myDelta > 0 ? (mult > 1 ? `🔥 全壘打/打槍 +${totWater}水` : `勝・+${totWater}水`) : (myDelta < 0 ? `敗・${totWater}水` : '平手 0水'),
      detailText: `比水結算：${totWater >= 0 ? '+' : ''}${totWater} 水（底注 $${fmt(state.ante)}）`,
      isWin: myDelta > 0,
      isBigWin: myDelta >= state.ante * 4
    });

    // 破產判定
    let anyNewBankrupt = false;
    for (const pair of sum.pairs) {
      const aiObj = state.tableAis[pair.ai.aiIdx];
      if (checkBankrupt(aiObj, state.ante)) {
        pair.bankruptNow = true;
        anyNewBankrupt = true;
      }
    }
    if (anyNewBankrupt) {
      state.tableShake = true;
      audio.bankruptStamp();
      timers.setTimeout(() => {
        state.tableShake = false;
        containerRef?.querySelector('.cp-screen')?.classList.remove('table-shake');
      }, 420);
    }

    const allBankrupt = state.tableAis.length > 0 && state.tableAis.every((a) => a.bankrupt);
    sum.allBankrupt = allBankrupt;

    if (allBankrupt) {
      const clearBonus = state.ante * 5;
      sum.clearBonus = clearBonus;
      wallet.credit(clearBonus);
      state.playerLastDelta += clearBonus;
      audio.tableClearFanfare();
      fx.goldenRain(45);
      lcdStage.showPopup({
        state: 'win',
        title: '🏆 十三支清桌制霸！',
        subtitle: `全場對手破產・額外獎金 +$${fmt(clearBonus)}`,
        payout: clearBonus,
        duration: 2000
      });
    } else if (sum.actualPlayerDelta > 0) {
      if (homeRun) {
        audio.bigWin();
        fx.goldenRain(42);
        lcdStage.showPopup({
          state: 'win',
          title: '🏆 全壘打通殺 ×2！',
          subtitle: `打槍全場 ${scoopedCount} 家！`,
          payout: sum.actualPlayerDelta,
          duration: 1850
        });
      } else if (scoopedCount > 0) {
        audio.win();
        fx.coinBurst(24);
      } else {
        audio.win();
      }
    } else if (sum.actualPlayerDelta < 0) {
      audio.lose();
    }
    render();
  }, 2250);
}

function fmtCardsInline(cards) {
  if (!cards || cards.length === 0) return '—';
  return `<div class="cp-tiny-cards">${cards.map((c) => `<span class="cp-tiny-c ${c.red ? 'red' : ''}"><span>${c.rank}</span><span>${c.sym}</span></span>`).join('')}</div>`;
}

function renderSeats(showDeltas = false) {
  const totalSeats = 1 + state.tableAis.length;
  return `
    <div class="ai-strip-bar">
      <div class="seat-row seats-${totalSeats}" style="flex:1;min-width:0;">
      ${state.tableAis.map((ai, aiIdx) => {
        const midCls = totalSeats === 4 && aiIdx === 1 ? 'seat-mid' : '';
        const metaTxt = ai.bankrupt
          ? '已淘汰'
          : (state.phase === 'showdown' ? '亮牌比水中' : '已理牌就緒');
        const floatHtml = showDeltas && ai.lastDelta !== 0
          ? `<span class="chip-float ${ai.lastDelta > 0 ? 'pos' : 'neg'}">${ai.lastDelta > 0 ? '+' : '-'}$${fmt(Math.abs(ai.lastDelta))}</span>`
          : '';
        const stampHtml = ai.bankrupt
          ? `<span class="bankrupt-stamp ${ai.justBankrupted ? 'slam' : ''}">💸 破產</span>`
          : '';
        return `
          <div class="seat-pill ${ai.bankrupt ? 'bankrupt' : ''} ${midCls}">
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
        <button type="button" class="gh-entry-btn" id="cp-hist-btn" aria-label="遊玩紀錄">📜 紀錄</button>
        <button type="button" class="ai-strip-cfg-btn" id="cp-cfg-btn" aria-label="換桌設定">⚙️</button>
      </div>
    </div>
  `;
}

function render() {
  if (!containerRef) return;

  if (state.phase === 'setup') {
    containerRef.innerHTML = `
      <div class="cp-screen">
        <div class="sev-ante-panel">
          <div class="sev-hero-card">
            <div style="font-size:23px;font-weight:900;color:#fef08a;">🃏 十三支（比水）</div>
            <div style="font-size:11.5px;color:#cbd5e1;line-height:1.4;">
              自由選擇 2～4 人桌 ｜ 一鍵智慧理牌不倒水<br/>
              三墩全贏 <b>🔫 打槍 ×2</b>、全場通殺 <b>🏆 全壘打 ×2・破產退場！</b>
            </div>
            <div style="font-size:11.5px;color:#7dd3fc;font-weight:800;">對戰總人數</div>
            <div class="pk-count-row">
              ${COUNTS.map((c) => `
                <button type="button" class="pk-count-btn ${state.playerCount === c.n ? 'active' : ''}" data-cnt="${c.n}">${c.label}</button>
              `).join('')}
            </div>
            <div style="font-size:11.5px;color:#fde68a;font-weight:800;">每水底注金額</div>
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
            <button type="button" class="btn-gold sev-cta-btn" id="cp-start-btn">
              🃏 發牌理牌（每水 $${fmt(state.ante)}）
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
    containerRef.querySelector('#cp-start-btn').addEventListener('click', startNewTable);
    return;
  }

  if (state.phase === 'showdown' && state.showSummary) {
    const sum = state.showSummary;
    const step = state.revealStep;
    const myArr = sum.pEntry;
    const survivingCount = state.tableAis.filter((a) => !a.bankrupt).length;

    containerRef.innerHTML = `
      <div class="cp-screen ${state.tableShake ? 'table-shake' : ''}">
        ${renderSeats(step >= 4)}
        ${step >= 4 && sum.allBankrupt ? `<div class="pk-clear-banner">🏆 清桌大獲全勝！額外獎金 +$${fmt(sum.clearBonus)}</div>` : ''}
        <div class="cp-show-grid">
          <div class="cp-show-card me">
            <div class="cp-show-head">
              <span>🧑 你 ${myArr.special ? myArr.special.label : ''}</span>
              ${step >= 4 ? `<b class="${state.playerLastDelta >= 0 ? 'cp-water-pos' : 'cp-water-neg'}">${sum.totalWaters >= 0 ? '+' : ''}${sum.totalWaters}水 (${state.playerLastDelta >= 0 ? '+' : '-'}$${fmt(Math.abs(state.playerLastDelta))})</b>` : '<span style="color:#7dd3fc;">逐墩比牌中…</span>'}
            </div>
            ${myArr.special ? `<div style="font-size:12px;color:#fde047;font-weight:800;">特殊報到！直接通吃對手 +${myArr.special.waters} 水/家</div>` : `
              <div class="cp-show-lanes">
                <div class="cp-show-lane ${step === 1 ? 'comparing' : ''} ${step >= 1 ? 'revealed' : ''}">頭墩 ${step >= 1 ? myArr.ef.label : '🂠'}<div class="cp-show-cards-txt">${step >= 1 ? fmtCardsInline(myArr.front) : '? ? ?'}</div></div>
                <div class="cp-show-lane ${step === 2 ? 'comparing' : ''} ${step >= 2 ? 'revealed' : ''}">中墩 ${step >= 2 ? myArr.em.label : '🂠'}<div class="cp-show-cards-txt">${step >= 2 ? fmtCardsInline(myArr.mid) : '? ? ? ? ?'}</div></div>
                <div class="cp-show-lane ${step === 3 ? 'comparing' : ''} ${step >= 3 ? 'revealed' : ''}">尾墩 ${step >= 3 ? myArr.eb.label : '🂠'}<div class="cp-show-cards-txt">${step >= 3 ? fmtCardsInline(myArr.back) : '? ? ? ? ?'}</div></div>
              </div>
            `}
          </div>

          ${sum.pairs.map(({ ai, score, drained, bankruptNow }) => {
            const aiObj = state.tableAis[ai.aiIdx];
            const pGunnedAi = step >= 3 && score.scoop === 1;
            const aiGunnedP = step >= 3 && score.scoop === -1;
            const tagHtml = step >= 4
              ? (bankruptNow ? '<span class="seat-tag-drained">💸破產</span>' : (drained ? '<span class="seat-tag-drained">已榨乾</span>' : ''))
              : '';
            return `
              <div class="cp-show-card ${pGunnedAi || aiGunnedP ? 'gunned' : ''}">
                <div class="cp-show-head">
                  <span>${aiObj.icon} ${aiObj.name} ${ai.special ? ai.special.label : ''} ${pGunnedAi ? '🔫被你打槍!' : aiGunnedP ? '🔫打槍你!' : ''}${tagHtml}</span>
                  ${step >= 3 ? `<b class="${score.net >= 0 ? 'cp-water-pos' : 'cp-water-neg'}">${score.net >= 0 ? '+' : ''}${score.net}水</b>` : '<span>…</span>'}
                </div>
                <div class="cp-show-lanes">
                  <div class="cp-show-lane ${step === 1 ? 'comparing' : ''} ${step >= 1 ? 'revealed' : ''}">頭 ${step >= 1 ? `${ai.ef.label} <span class="${score.lanes[0] >= 0 ? 'cp-lane-res-win' : 'cp-lane-res-lose'}">${score.lanes[0] >= 0 ? '+' : ''}${score.lanes[0]}</span>` : '🂠'}<div class="cp-show-cards-txt">${step >= 1 ? fmtCardsInline(ai.front) : '? ? ?'}</div></div>
                  <div class="cp-show-lane ${step === 2 ? 'comparing' : ''} ${step >= 2 ? 'revealed' : ''}">中 ${step >= 2 ? `${ai.em.label} <span class="${score.lanes[1] >= 0 ? 'cp-lane-res-win' : 'cp-lane-res-lose'}">${score.lanes[1] >= 0 ? '+' : ''}${score.lanes[1]}</span>` : '🂠'}<div class="cp-show-cards-txt">${step >= 2 ? fmtCardsInline(ai.mid) : '? ? ? ? ?'}</div></div>
                  <div class="cp-show-lane ${step === 3 ? 'comparing' : ''} ${step >= 3 ? 'revealed' : ''}">尾 ${step >= 3 ? `${ai.eb.label} <span class="${score.lanes[2] >= 0 ? 'cp-lane-res-win' : 'cp-lane-res-lose'}">${score.lanes[2] >= 0 ? '+' : ''}${score.lanes[2]}</span>` : '🂠'}<div class="cp-show-cards-txt">${step >= 3 ? fmtCardsInline(ai.back) : '? ? ? ? ?'}</div></div>
                </div>
              </div>
            `;
          }).join('')}
        </div>

        ${step >= 4 ? `
          <div class="cp-foul-bar ${sum.homeRun || sum.allBankrupt ? 'special' : state.playerLastDelta >= 0 ? 'ok' : ''}">
            ${sum.homeRun ? '🏆 全壘打通殺 ×2！ ' : ''}${state.playerLastDelta >= 0 ? `實得 +$${fmt(state.playerLastDelta)}` : `淨損 -$${fmt(-state.playerLastDelta)}`}
          </div>
          <div class="cp-actions" style="grid-template-columns:1fr 1fr;">
            <button type="button" class="btn-dark cp-act-btn" id="cp-chg-btn">⚙️ 換人數／籌碼</button>
            ${sum.allBankrupt
              ? '<button type="button" class="btn-gold cp-act-btn" id="cp-fresh-btn">🔄 邀請新 AI 開桌</button>'
              : `<button type="button" class="btn-gold cp-act-btn" id="cp-next-btn">🔁 下一局（${1 + survivingCount}人）</button>`}
          </div>
        ` : `<div class="cp-foul-bar ok">翻牌比水中…（頭墩 → 中墩 → 尾墩）</div>`}
      </div>
    `;

    containerRef.querySelector('#cp-next-btn')?.addEventListener('click', () => { audio.btn(); startHand(); });
    containerRef.querySelector('#cp-fresh-btn')?.addEventListener('click', () => {
      audio.btn();
      state.rosterOffset += Math.max(1, state.playerCount - 1);
      startNewTable();
    });
    containerRef.querySelector('#cp-chg-btn')?.addEventListener('click', () => { audio.btn(); state.phase = 'setup'; render(); });
    return;
  }

  const st = getArrangementStatus();
  const statusBarCls = state.specialHand && !st.foul ? 'special' : st.foul ? '' : 'ok';
  const statusBarTxt = st.foul
    ? '⚠️ 倒水（相公）！必須符合 尾墩 ≥ 中墩 ≥ 頭墩'
    : state.specialHand
      ? `🌟 偵測到特殊牌型：${state.specialHand.label}（可直接報到！）`
      : st.filled
        ? '✅ 理牌完成且無倒水！點擊「確認比牌」開戰'
        : `請排滿三墩（點手牌放入高亮槽位，點槽內牌退回）`;

  containerRef.innerHTML = `
    <div class="cp-screen ${state.tableShake ? 'table-shake' : ''}">
      ${renderSeats(false)}

      <div class="cp-lanes">
        ${['front', 'mid', 'back'].map((k) => {
          const cap = LANE_CAP[k];
          const arr = state.lanes[k];
          const ev = k === 'front' ? st.ef : k === 'mid' ? st.em : st.eb;
          const isFoul = (k === 'front' && st.frontFoul) || (k === 'mid' && st.midFoul);
          return `
            <div class="cp-lane ${state.activeLane === k ? 'active' : ''} ${isFoul ? 'foul' : ''}" data-lane="${k}">
              <div class="cp-lane-head">
                <span>${LANE_LABEL[k]} (${arr.length}/${cap})</span>
                <span class="cp-lane-tag ${isFoul ? 'foul' : ''}">${ev ? ev.label : (state.activeLane === k ? '點擊放入此墩' : '點擊切換')}</span>
              </div>
              <div class="cp-lane-slots ${k === 'front' ? 'front' : ''}">
                ${arr.map((c) => `
                  <div class="cp-mini-card ${c.red ? 'red' : ''}" data-ret="${k}:${c.id}">
                    <span>${c.rank}</span><span>${c.sym}</span>
                  </div>
                `).join('')}
                ${Array.from({ length: cap - arr.length }).map(() => '<div class="cp-slot-empty"></div>').join('')}
              </div>
            </div>
          `;
        }).join('')}
      </div>

      <div class="cp-foul-bar ${statusBarCls}">${statusBarTxt}</div>

      <div class="cp-pool-wrap">
        <div class="cp-pool-grid">
          ${state.pool.length > 0 ? state.pool.map((c) => `
            <div class="cp-pool-card ${c.red ? 'red' : ''}" data-pick="${c.id}">
              <span>${c.rank}</span><span>${c.sym}</span>
            </div>
          `).join('') : '<div style="grid-column:span 7;text-align:center;color:#94a3b8;font-size:11.5px;padding:14px 0;">13 張牌已全數放入三墩（點擊任一牌可微調）</div>'}
        </div>
      </div>

      <div class="cp-actions">
        <button type="button" class="btn-dark cp-act-btn" id="cp-smart">🤖 智慧理牌</button>
        <button type="button" class="btn-dark cp-act-btn" id="cp-alt" ${state.smartPresets.length > 1 ? '' : 'disabled'}>🔄 換排法</button>
        <button type="button" class="btn-crimson cp-act-btn" id="cp-clear">🧹 清空</button>
        ${state.specialHand
          ? '<button type="button" class="btn-gold cp-act-btn" id="cp-special">🌟 報到</button>'
          : `<button type="button" class="btn-gold cp-act-btn" id="cp-confirm" ${st.filled && !st.foul ? '' : 'disabled'}>✅ 比牌</button>`}
      </div>
    </div>
  `;

  containerRef.querySelector('#cp-hist-btn')?.addEventListener('click', () => {
    audio.btn();
    openGameHistoryModal(document.querySelector('#app-shell') || containerRef, { gameId: 'chinesepoker' });
  });
  containerRef.querySelector('#cp-cfg-btn')?.addEventListener('click', () => {
    audio.btn();
    openUnifiedSetupModal(containerRef, {
      title: '🃏 十三支・換桌設定',
      subtitle: '變更人數、AI 初始籌碼或每水底注後重新開桌',
      playerCount: state.playerCount,
      aiInitCash: state.aiInitCash,
      bet: state.ante,
      betOptions: ANTES,
      betLabel: '每水底注金額'
    }, ({ playerCount, aiInitCash, bet }) => {
      state.playerCount = playerCount;
      state.aiInitCash = aiInitCash;
      state.ante = bet;
      state.rosterOffset += 1;
      startNewTable();
    });
  });

  containerRef.querySelectorAll('[data-lane]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-ret]')) return;
      audio.btn();
      state.activeLane = el.dataset.lane;
      render();
    });
  });
  containerRef.querySelectorAll('[data-ret]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const [lk, cid] = el.dataset.ret.split(':');
      returnCardFromLane(lk, cid);
    });
  });
  containerRef.querySelectorAll('[data-pick]').forEach((el) => {
    el.addEventListener('click', () => putCardIntoActiveLane(el.dataset.pick));
  });
  containerRef.querySelector('#cp-smart')?.addEventListener('click', () => {
    state.presetIdx = 0;
    applySmartPreset(0);
  });
  containerRef.querySelector('#cp-alt')?.addEventListener('click', () => {
    state.presetIdx = (state.presetIdx + 1) % state.smartPresets.length;
    applySmartPreset(state.presetIdx);
  });
  containerRef.querySelector('#cp-clear')?.addEventListener('click', clearLanes);
  containerRef.querySelector('#cp-confirm')?.addEventListener('click', () => startShowdown(false));
  containerRef.querySelector('#cp-special')?.addEventListener('click', () => startShowdown(true));
}

export function mount(container) {
  timers = createTimers();
  containerRef = container;
  render();
}

export function unmount() {
  timers?.clearAll();
  timers = null;
  containerRef = null;
}
