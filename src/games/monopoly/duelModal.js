import { wallet } from '../../core/wallet.js';
import { audio } from '../../core/audio.js';
import { fx } from '../../core/fx.js';
import {
  monopolySync,
  TILES,
  DICE_FACES,
  BUILDING_TIERS,
  countProps
} from '../../core/monopolySync.js';
import { fmt } from '../../core/ui.js';
import { recordGameRound } from '../../core/gameHistory.js';
import { getProfileByIndex } from '../../core/aiRoster.js';
import { onlineService } from '../../core/onlineService.js';
import { GODS } from './data.js';
import { mountDiceStage } from '../dice/diceVisual.js';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function playerLabel() {
  const p = onlineService.getState().profile;
  return `${esc(p.avatar)} ${esc(p.nickname)}`;
}

const CASH_TIERS = [200, 500, 1000];
const GAME_DEFS = [
  { id: 'dice', icon: '🎲', label: '雙骰比大小' },
  { id: 'blackjack', icon: '🃏', label: '極速 21 點' },
  { id: 'slot', icon: '🎰', label: '迷你拉霸' }
];

const SLOT_SYMS = [
  { id: '7', icon: '7️⃣', rank: 4, w: 12 },
  { id: 'dump', icon: '🥟', rank: 3, w: 22 },
  { id: 'gem', icon: '💎', rank: 2, w: 30 },
  { id: 'apple', icon: '🍎', rank: 1, w: 36 }
];

const CARD_SUITS = ['♠', '♥', '♦', '♣'];
const CARD_RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

function cardVal(rank) {
  if (rank === 'A') return 11;
  if (rank === 'J' || rank === 'Q' || rank === 'K') return 10;
  return Number(rank);
}

function handScore(hand) {
  let sum = 0;
  let aces = 0;
  for (const c of hand) {
    sum += cardVal(c.rank);
    if (c.rank === 'A') aces += 1;
  }
  while (sum > 21 && aces > 0) {
    sum -= 10;
    aces -= 1;
  }
  return sum;
}

function drawCard(deck) {
  if (deck.length === 0) {
    for (const s of CARD_SUITS) {
      for (const r of CARD_RANKS) deck.push({ suit: s, rank: r });
    }
    for (let i = deck.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
  }
  return deck.pop();
}

function renderCardHtml(card, hidden = false) {
  if (hidden) {
    return '<div class="m25-bj-card hidden">🂠</div>';
  }
  const isRed = card.suit === '♥' || card.suit === '♦';
  return `<div class="m25-bj-card ${isRed ? 'red' : ''}"><span>${card.rank}</span><small>${card.suit}</small></div>`;
}

function rollDie() {
  return 1 + Math.floor(Math.random() * 6);
}

function rollPair(hasFortune, forceDiffAgainst = null) {
  let d1 = rollDie();
  let d2 = rollDie();
  if (hasFortune && d1 + d2 <= 6) {
    if (d1 <= d2) d1 = rollDie();
    else d2 = rollDie();
  }
  if (forceDiffAgainst !== null && d1 + d2 === forceDiffAgainst) {
    d1 = d1 < 6 ? d1 + 1 : d1 - 1;
  }
  return [d1, d2];
}

function spinSymbol(hasFortune) {
  const weights = SLOT_SYMS.map((s) => (hasFortune && s.rank >= 3 ? s.w + 8 : s.w));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = Math.random() * total;
  for (let i = 0; i < SLOT_SYMS.length; i += 1) {
    r -= weights[i];
    if (r <= 0) return SLOT_SYMS[i];
  }
  return SLOT_SYMS[SLOT_SYMS.length - 1];
}

function evalSlot(reels) {
  const rs = reels.map((s) => s.rank).sort((a, b) => b - a);
  if (rs[0] === rs[1] && rs[1] === rs[2]) {
    return { score: 300 + rs[0] * 20, label: `三連線 ${reels[0].icon}`, triple: true };
  }
  if (rs[0] === rs[1] || rs[1] === rs[2]) {
    const pairR = rs[1];
    const kicker = rs[0] === rs[1] ? rs[2] : rs[0];
    const pSym = SLOT_SYMS.find((s) => s.rank === pairR);
    return { score: 200 + pairR * 20 + kicker, label: `一對 ${pSym.icon}`, triple: false };
  }
  const hiSym = SLOT_SYMS.find((s) => s.rank === rs[0]);
  return { score: 100 + rs[0] * 20 + rs[1] * 4 + rs[2], label: `最大 ${hiSym.icon}`, triple: false };
}

function getNonLandmarkProps(ms, owner) {
  const list = [];
  for (const [tid, prop] of Object.entries(ms.properties || {})) {
    if (prop && prop.owner === owner && prop.level < 3) {
      const tile = TILES[Number(tid)];
      if (tile) list.push({ tileId: tile.id, tile, level: prop.level });
    }
  }
  return list;
}

function isBadGod(godObj) {
  return Boolean(godObj && GODS[godObj.id] && !GODS[godObj.id].good);
}

function isGoodGod(godObj) {
  return Boolean(godObj && GODS[godObj.id] && GODS[godObj.id].good);
}

function pickAiBanter({ tileName, winner, stakeType, critText, godMsg, propMsg }) {
  if (godMsg && godMsg.includes('轉移成功')) {
    return winner === 'player'
      ? '「不要把窮神／衰神丟給我啊～！」'
      : '「哈哈！這尊神明先寄放你那邊囉！」';
  }
  if (godMsg && godMsg.includes('搶走')) {
    return winner === 'player'
      ? '「喂！我的護身神明怎麼跟人跑了！」'
      : '「多謝啦，你的好神明我就不客氣收下了！」';
  }
  if (propMsg && winner === 'player') {
    return `「竟然在${tileName}踢館成功，地產還我啦！」`;
  }
  if (propMsg && winner === 'ai') {
    return `「謝謝贊助這塊台灣寶地，我會好好經營的！」`;
  }
  if (critText && winner === 'player') {
    return `「${critText.replace(/！$/, '')}也太扯了吧！」`;
  }
  if (stakeType === 'dignity') {
    return winner === 'player'
      ? '「籌碼不夠還贏我，算你狠！」'
      : '「下次記得帶夠籌碼再來挑戰我！」';
  }
  if (winner === 'player') {
    return `「竟然在${tileName}踢館我？！算你有兩下子！」`;
  }
  return `「${tileName}可是我的主場，承讓啦！」`;
}

export function openEncounterDuel({
  tile,
  challenger = 'player',
  modalLayer,
  renderer,
  showBanner,
  syncUI,
  onDone
}) {
  let cancelled = false;
  let duelDiceStage = null;
  const localTimers = new Set();

  const wait = (fn, ms) => {
    const id = window.setTimeout(() => {
      localTimers.delete(id);
      if (!cancelled) fn();
    }, ms);
    localTimers.add(id);
    return id;
  };

  const clearLocalTimers = () => {
    for (const id of localTimers) window.clearTimeout(id);
    localTimers.clear();
  };

  const destroyDiceStage = () => {
    if (duelDiceStage) {
      try { duelDiceStage.destroy(); } catch {}
      duelDiceStage = null;
    }
  };

  const cleanupLayer = () => {
    destroyDiceStage();
    modalLayer.classList.remove('duel-backdrop');
    modalLayer.style.display = 'none';
    modalLayer.innerHTML = '';
  };

  const finish = (skipTileAfter = false) => {
    if (cancelled) return;
    cancelled = true;
    clearLocalTimers();
    cleanupLayer();
    renderer.setInputLocked(false);
    syncUI();
    onDone?.({ skipTileAfter });
  };

  // 取得當下戰況快照
  const initMs = monopolySync.getState();
  const initPBal = wallet.getBalance();
  const minCash = Math.min(initPBal, initMs.aiCash);
  const canCash = minCash >= 200;
  const aiProps = getNonLandmarkProps(initMs, 'ai');
  const pProps = getNonLandmarkProps(initMs, 'player');
  const canProp = aiProps.length > 0 || pProps.length > 0;
  const canGod = Boolean(initMs.playerGod || initMs.aiGod);

  let stakeType = canCash ? 'cash' : (canProp ? 'prop' : (canGod ? 'god' : 'dignity'));
  let cashAmt = minCash >= 500 ? 500 : 200;
  let targetPropId = aiProps.length > 0 ? aiProps[0].tileId : -1;
  let raiseMult = 1;
  let sideBonusPot = 0;
  let suddenMult = 1;
  let tieCount = 0;
  let chosenGame = 'dice';

  // AI 發起挑戰時自動決定賭注與小遊戲
  let aiQuote = `「在【${tile.name}】冤家路窄！敢不敢跟我賭一把？」`;
  if (challenger === 'ai') {
    const pickGame = GAME_DEFS[Math.floor(Math.random() * GAME_DEFS.length)].id;
    chosenGame = pickGame;
    const gLabel = GAME_DEFS.find((g) => g.id === pickGame).label;
    if (isBadGod(initMs.aiGod) && canGod) {
      stakeType = 'god';
      aiQuote = `「哼哼，來一場【${gLabel}】，賭注是身上的神明～！」`;
    } else if (canCash) {
      stakeType = 'cash';
      cashAmt = minCash >= 1000 && Math.random() < 0.35 ? 1000 : (minCash >= 500 ? 500 : 200);
      aiQuote = `「在【${tile.name}】遇到我算你倒楣！$${fmt(cashAmt)}【${gLabel}】，接不接？」`;
    } else if (canProp) {
      stakeType = 'prop';
      aiQuote = `「籌碼不夠？那就押上地產玩【${gLabel}】吧！」`;
    } else if (canGod) {
      stakeType = 'god';
      aiQuote = `「身上沒現金？那就賭神明【${gLabel}】！」`;
    } else {
      stakeType = 'dignity';
      aiQuote = `「就來場尊嚴對決【${gLabel}】，輸的退後兩格！」`;
    }
  }

  function renderCard(html) {
    if (cancelled) return null;
    modalLayer.classList.add('duel-backdrop');
    modalLayer.innerHTML = `<div class="m25-duel-card">${html}</div>`;
    modalLayer.style.display = 'flex';
    return modalLayer.firstElementChild;
  }

  function fighterStripHtml() {
    const ms = monopolySync.getState();
    const aiProf = getProfileByIndex(ms.aiProfileIdx);
    const pGod = ms.playerGod ? GODS[ms.playerGod.id] : null;
    const aGod = ms.aiGod ? GODS[ms.aiGod.id] : null;
    const pBal = wallet.getBalance();
    return `
      <div class="m25-duel-vs">
        <div class="m25-duel-fighter is-p">
          <div class="m25-df-name">${playerLabel()} ${ms.playerDuelStreak >= 2 ? `<span class="m25-streak">🔥${ms.playerDuelStreak}</span>` : ''}</div>
          <div class="m25-df-meta">🪙 $${fmt(pBal)} · 🏠${countProps(ms, 'player')}</div>
          <div class="m25-df-god">${pGod ? `${pGod.icon} ${pGod.name}` : '無神明'}</div>
        </div>
        <div class="m25-vs-badge">VS</div>
        <div class="m25-duel-fighter is-a">
          <div class="m25-df-name">${aiProf.icon} ${aiProf.name} ${ms.aiDuelStreak >= 2 ? `<span class="m25-streak">🔥${ms.aiDuelStreak}</span>` : ''}</div>
          <div class="m25-df-meta">🪙 $${fmt(ms.aiCash)} · 🏠${countProps(ms, 'ai')}</div>
          <div class="m25-df-god">${aGod ? `${aGod.icon} ${aGod.name}` : '無神明'}</div>
        </div>
      </div>
    `;
  }

  function godBuffHintHtml() {
    const ms = monopolySync.getState();
    const tips = [];
    if (ms.playerGod?.id === 'wealth') tips.push('💰 大財神：贏籌碼 ×1.5・輸減免 30%');
    if (ms.playerGod?.id === 'fortune') tips.push('🍀 福神：擲骰／拉霸微幅提升好運');
    if (isBadGod(ms.playerGod)) tips.push(`${GODS[ms.playerGod.id].icon} ${GODS[ms.playerGod.id].name}警語：贏了可一腳踹給對手！`);
    if (tips.length === 0) return '';
    return `<div class="m25-duel-god-tip">${tips.join(' ｜ ')}</div>`;
  }

  function stakeSummaryText() {
    const effMult = raiseMult * suddenMult;
    if (stakeType === 'cash') {
      const pot = Math.round(cashAmt * effMult);
      return `🪙 籌碼 $${fmt(pot)}${suddenMult > 1 ? '（加賽）' : raiseMult > 1 ? '（反加碼）' : ''}`;
    }
    if (stakeType === 'prop') {
      const tgt = targetPropId >= 0 ? TILES[targetPropId]?.name : '隨機';
      const extra = sideBonusPot > 0 ? ` ＋ $${fmt(Math.round(sideBonusPot * suddenMult))}` : '';
      return `🏠 押地產（目標：${tgt}）${extra}`;
    }
    if (stakeType === 'god') {
      const extra = sideBonusPot > 0 ? ` ＋ $${fmt(Math.round(sideBonusPot * suddenMult))}` : '';
      return `🙏 搶神明／互塞壞神${extra}`;
    }
    return `😤 尊嚴對賭（贏奪 ≤$150／退 2 格）`;
  }

  // ========== Phase 1：賭注與遊戲選擇 ==========
  function renderSetupPhase() {
    const ms = monopolySync.getState();
    const pBal = wallet.getBalance();
    const curMin = Math.min(pBal, ms.aiCash);

    if (challenger === 'ai') {
      const el = renderCard(`
        <div class="m25-duel-head">⚔️ 【${tile.name}】狹路相逢！</div>
        ${fighterStripHtml()}
        ${godBuffHintHtml()}
        <div class="m25-duel-bubble">${aiQuote}</div>
        <div class="m25-duel-summary">目前賭注：<b>${stakeSummaryText()}</b><br/>小遊戲：<b>${GAME_DEFS.find((g) => g.id === chosenGame).icon} ${GAME_DEFS.find((g) => g.id === chosenGame).label}</b></div>
        <div class="m25-m-actions">
          <button type="button" class="btn-emerald" id="duel-accept">🔥 接戰</button>
          <button type="button" class="btn-gold" id="duel-raise">💥 反加碼 ×1.5</button>
        </div>
      `);
      if (!el) return;
      el.querySelector('#duel-accept').addEventListener('click', () => {
        audio.btn();
        startMinigame(chosenGame);
      });
      el.querySelector('#duel-raise').addEventListener('click', () => {
        audio.duelCrit();
        if (stakeType === 'cash') {
          raiseMult = 1.5;
        } else {
          sideBonusPot = 300;
        }
        startMinigame(chosenGame);
      });
      return;
    }

    const godBtnLabel = isBadGod(ms.playerGod)
      ? `🙏 贏了踹飛${GODS[ms.playerGod.id].name}`
      : isGoodGod(ms.aiGod)
        ? `🙏 搶走對手${GODS[ms.aiGod.id].name}`
        : '🙏 賭神明護佑';

    const el = renderCard(`
      <div class="m25-duel-head">⚔️ 【${tile.name}】狹路相逢！</div>
      ${fighterStripHtml()}
      ${godBuffHintHtml()}
      <div class="m25-duel-sec-label">① 選擇賭注</div>
      <div class="m25-duel-stakes">
        ${canCash ? CASH_TIERS.map((amt) => `
          <button type="button" class="m25-duel-chip ${stakeType === 'cash' && cashAmt === amt ? 'active' : ''}" data-cash="${amt}" ${curMin < amt ? 'disabled' : ''}>
            🪙 $${fmt(amt)}
          </button>
        `).join('') : `
          <button type="button" class="m25-duel-chip active" data-dignity="1" style="grid-column:span 3;">
            😤 尊嚴對賭（餘額不足 $200，贏取 ≤$150／退格）
          </button>
        `}
        <button type="button" class="m25-duel-chip wide ${stakeType === 'prop' ? 'active' : ''}" id="duel-st-prop" ${canProp ? '' : 'disabled'}>
          🏠 押上地產（Lv.1~2）
        </button>
        <button type="button" class="m25-duel-chip wide ${stakeType === 'god' ? 'active' : ''}" id="duel-st-god" ${canGod ? '' : 'disabled'}>
          ${godBtnLabel}
        </button>
      </div>
      ${stakeType === 'prop' && aiProps.length > 0 ? `
        <div class="m25-duel-prop-pick">
          ${aiProps.slice(0, 4).map((p) => `
            <button type="button" class="m25-duel-chip ${targetPropId === p.tileId ? 'active' : ''}" data-pid="${p.tileId}">
              ${p.tile.name} Lv.${p.level}
            </button>
          `).join('')}
        </div>
      ` : ''}
      <div class="m25-duel-sec-label">② 選擇對決小遊戲</div>
      <div class="m25-duel-games">
        ${GAME_DEFS.map((g) => `
          <button type="button" class="btn-dark m25-duel-game-btn" data-game="${g.id}">${g.icon}<br/><span>${g.label}</span></button>
        `).join('')}
        <button type="button" class="btn-gold m25-duel-game-btn" data-game="random">🎲<br/><span>隨機開賭</span></button>
      </div>
    `);
    if (!el) return;

    el.querySelectorAll('[data-cash]').forEach((btn) => {
      btn.addEventListener('click', () => {
        audio.btn();
        stakeType = 'cash';
        cashAmt = Number(btn.dataset.cash);
        renderSetupPhase();
      });
    });
    el.querySelector('[data-dignity]')?.addEventListener('click', () => {
      audio.btn();
      stakeType = 'dignity';
      renderSetupPhase();
    });
    el.querySelector('#duel-st-prop')?.addEventListener('click', () => {
      if (!canProp) return;
      audio.btn();
      stakeType = 'prop';
      if (targetPropId < 0 && aiProps.length > 0) targetPropId = aiProps[0].tileId;
      renderSetupPhase();
    });
    el.querySelector('#duel-st-god')?.addEventListener('click', () => {
      if (!canGod) return;
      audio.btn();
      stakeType = 'god';
      renderSetupPhase();
    });
    el.querySelectorAll('[data-pid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        audio.btn();
        targetPropId = Number(btn.dataset.pid);
        renderSetupPhase();
      });
    });
    el.querySelectorAll('[data-game]').forEach((btn) => {
      btn.addEventListener('click', () => {
        audio.chip();
        let g = btn.dataset.game;
        if (g === 'random') {
          g = GAME_DEFS[Math.floor(Math.random() * GAME_DEFS.length)].id;
        }
        chosenGame = g;
        startMinigame(g);
      });
    });
  }

  function startMinigame(gameId) {
    if (gameId === 'dice') runDiceGame();
    else if (gameId === 'blackjack') runBlackjackGame();
    else runSlotGame();
  }

  // ========== 小遊戲 1：雙骰比大小（3D 物理 Canvas） ==========
  function runDiceGame() {
    let busyRoll = false;
    let pDice = [1, 1];
    let aDice = [1, 1];

    const renderDice = (msg, rolling = false, tieMode = false, mountStage = true) => {
      if (mountStage) destroyDiceStage();
      const el = renderCard(`
        <div class="m25-duel-head">🎲 雙骰比大小（3D 物理）</div>
        <div class="m25-duel-stake-pill">${stakeSummaryText()}</div>
        <div class="m25-duel-canvas-slot" id="duel-3d-slot"></div>
        <div style="display:flex;justify-content:space-between;font-size:11px;font-weight:800;color:#fde68a;padding:0 4px;">
          <span>${playerLabel()}：${rolling ? '…' : `${pDice[0] + pDice[1]} 點${pDice[0] === pDice[1] && !tieMode ? '(豹子!)' : ''}`}</span>
          <span>🤵 小開：${rolling ? '翻滾中' : `${aDice[0] + aDice[1]} 點${aDice[0] === aDice[1] && !tieMode ? '(豹子!)' : ''}`}</span>
        </div>
        <div class="m25-duel-msg">${msg}</div>
        <div class="m25-m-actions">
          <button type="button" class="btn-gold" id="duel-dice-go" ${busyRoll ? 'disabled' : ''}>
            ${tieMode ? '⚡ 再擲決勝 (+20%)' : '🎲 擲出 3D 雙骰'}
          </button>
        </div>
      `);
      if (!el) return;
      const slot = el.querySelector('#duel-3d-slot');
      const doThrow = (gesture = null) => {
        if (busyRoll) return;
        busyRoll = true;
        const btn = el.querySelector('#duel-dice-go');
        if (btn) btn.disabled = true;
        const ms = monopolySync.getState();
        const pFinal = rollPair(ms.playerGod?.id === 'fortune');
        const pSum = pFinal[0] + pFinal[1];
        const forceDiff = tieCount >= 5 ? pSum : null;
        const aFinal = rollPair(ms.aiGod?.id === 'fortune', forceDiff);
        const aSum = aFinal[0] + aFinal[1];
        pDice = pFinal;
        aDice = aFinal;

        duelDiceStage?.throwDice([pFinal[0], pFinal[1], aFinal[0], aFinal[1]], {
          power: gesture?.power || 1.15,
          dirX: gesture?.dirX || 0.25,
          dirY: gesture?.dirY || -0.3,
          onDone() {
            if (cancelled) return;
            if (pSum === aSum) {
              tieCount += 1;
              suddenMult = Math.round(suddenMult * 1.2 * 100) / 100;
              busyRoll = false;
              audio.duelDrum();
              renderDice(`⚡ 同為 ${pSum} 點！延長加賽，賭注 +20%！`, false, true);
              return;
            }
            const winner = pSum > aSum ? 'player' : 'ai';
            const winDice = winner === 'player' ? pFinal : aFinal;
            const isDoubles = winDice[0] === winDice[1];
            const critMult = isDoubles ? 2 : 1;
            const critText = isDoubles ? '💥 豹子暴擊 ×2！' : '';
            if (isDoubles) audio.duelCrit();
            duelDiceStage?.setFacesInstant([pFinal[0], pFinal[1], aFinal[0], aFinal[1]], {
              highlightFn: (_, i) => (winner === 'player' ? i < 2 : i >= 2)
            });
            wait(() => settleDuel({
              winner,
              critMult,
              critText,
              detail: `雙骰比大小：你 ${pSum} 點 VS 小開 ${aSum} 點`
            }), 650);
          }
        });
      };

      if (slot && mountStage) {
        duelDiceStage = mountDiceStage(slot, {
          scene: 'felt',
          count: 4,
          dieSize: 18,
          allowFlick: true,
          hint: '左2=你 · 右2=小開 · 滑動可甩骰',
          initialFaces: [pDice[0], pDice[1], aDice[0], aDice[1]],
          onFlickThrow: (g) => doThrow(g)
        });
      }

      el.querySelector('#duel-dice-go')?.addEventListener('click', () => doThrow(null));
    };

    renderDice('點擊或滑動擲骰！雙骰相同（豹子）賭注 ×2 倍！', false, false);
  }

  // ========== 小遊戲 2：極速 21 點對決 ==========
  function runBlackjackGame() {
    const deck = [];
    const pHand = [drawCard(deck), drawCard(deck)];
    const aHand = [drawCard(deck), drawCard(deck)];
    let revealAi = false;
    let locked = false;
    let highTieMode = false;
    let pHiCard = null;
    let aHiCard = null;
    audio.cardDeal();

    const finishHands = () => {
      revealAi = true;
      locked = true;
      audio.cardFlip();
      const stepAi = () => {
        const ps = handScore(pHand);
        const as = handScore(aHand);
        if (ps <= 21 && as < 16) {
          aHand.push(drawCard(deck));
          audio.cardDeal();
          renderBj('小開補牌中…');
          wait(stepAi, 360);
          return;
        }
        renderBj(`結算：你 ${ps} 點 VS 小開 ${as} 點`);
        wait(() => {
          if ((ps > 21 && as > 21) || ps === as) {
            tieCount += 1;
            suddenMult = Math.round(suddenMult * 1.2 * 100) / 100;
            highTieMode = true;
            locked = false;
            audio.duelDrum();
            renderBj('⚡ 平手！加抽單張高牌決勝（賭注 +20%）！');
            return;
          }
          const winner = ps > 21 ? 'ai' : as > 21 ? 'player' : (ps > as ? 'player' : 'ai');
          const is21Win = winner === 'player' && ps === 21;
          const critMult = is21Win ? 2 : 1;
          const critText = is21Win ? '👑 21點暴賺 ×2！' : '';
          if (is21Win) audio.duelCrit();
          settleDuel({
            winner,
            critMult,
            critText,
            detail: `極速 21 點：你 ${ps}${ps > 21 ? '(爆)' : ''} VS 小開 ${as}${as > 21 ? '(爆)' : ''}`
          });
        }, 560);
      };
      renderBj('小開翻牌中…');
      wait(stepAi, 350);
    };

    const renderBj = (msg) => {
      const ps = handScore(pHand);
      const as = revealAi ? handScore(aHand) : '?';
      const el = renderCard(`
        <div class="m25-duel-head">🃏 極速 21 點對決</div>
        <div class="m25-duel-stake-pill">${stakeSummaryText()}</div>
        ${highTieMode ? `
          <div class="m25-bj-box">
            <div class="m25-ds-label">⚡ 單張高牌加賽</div>
            <div class="m25-bj-hand" style="justify-content:center;gap:18px;">
              <div><small>你</small>${pHiCard ? renderCardHtml(pHiCard) : renderCardHtml(null, true)}</div>
              <div><small>小開</small>${aHiCard ? renderCardHtml(aHiCard) : renderCardHtml(null, true)}</div>
            </div>
          </div>
        ` : `
          <div class="m25-bj-box">
            <div class="m25-ds-label">🤵 小開 <b>${as}</b></div>
            <div class="m25-bj-hand">${aHand.map((c, i) => renderCardHtml(c, !revealAi && i === 0)).join('')}</div>
          </div>
          <div class="m25-bj-box">
            <div class="m25-ds-label">${playerLabel()} <b>${ps}</b></div>
            <div class="m25-bj-hand">${pHand.map((c) => renderCardHtml(c, false)).join('')}</div>
          </div>
        `}
        <div class="m25-duel-msg">${msg}</div>
        <div class="m25-m-actions">
          ${highTieMode ? `
            <button type="button" class="btn-gold" id="duel-bj-hi" ${locked ? 'disabled' : ''}>⚡ 抽牌決勝 (+20%)</button>
          ` : `
            <button type="button" class="btn-emerald" id="duel-bj-hit" ${locked ? 'disabled' : ''}>🃏 要牌</button>
            <button type="button" class="btn-gold" id="duel-bj-stand" ${locked ? 'disabled' : ''}>✋ 停牌</button>
          `}
        </div>
      `);
      if (!el) return;
      el.querySelector('#duel-bj-hit')?.addEventListener('click', () => {
        if (locked) return;
        pHand.push(drawCard(deck));
        audio.cardDeal();
        const score = handScore(pHand);
        if (score >= 21) {
          finishHands();
        } else {
          renderBj(`目前 ${score} 點，要補牌嗎？`);
        }
      });
      el.querySelector('#duel-bj-stand')?.addEventListener('click', () => {
        if (locked) return;
        finishHands();
      });
      el.querySelector('#duel-bj-hi')?.addEventListener('click', () => {
        if (locked) return;
        locked = true;
        audio.cardFlip();
        pHiCard = drawCard(deck);
        let pv = cardVal(pHiCard.rank) + (pHiCard.rank === 'A' ? 3 : 0);
        do {
          aHiCard = drawCard(deck);
        } while (cardVal(aHiCard.rank) + (aHiCard.rank === 'A' ? 3 : 0) === pv);
        const av = cardVal(aHiCard.rank) + (aHiCard.rank === 'A' ? 3 : 0);
        renderBj(`高牌：你 ${pHiCard.rank}${pHiCard.suit} VS 小開 ${aHiCard.rank}${aHiCard.suit}`);
        wait(() => settleDuel({
          winner: pv > av ? 'player' : 'ai',
          critMult: 1,
          critText: '',
          detail: `高牌延長賽：你 ${pHiCard.rank}${pHiCard.suit} VS 小開 ${aHiCard.rank}${aHiCard.suit}`
        }), 580);
      });
    };

    if (handScore(pHand) === 21) {
      renderBj('起手 21 點 Blackjack！自動亮牌結算！');
      wait(finishHands, 550);
    } else {
      renderBj('不超過 21 點且大於對手獲勝（21 點勝出 ×2！）');
    }
  }

  // ========== 小遊戲 3：一把定輸贏・迷你拉霸 ==========
  function runSlotGame() {
    let busySpin = false;
    let pReels = [SLOT_SYMS[1], SLOT_SYMS[1], SLOT_SYMS[1]];
    let aReels = [SLOT_SYMS[2], SLOT_SYMS[2], SLOT_SYMS[2]];
    let pStop = 3;
    let aStop = 3;

    const renderSlot = (msg, tieMode = false) => {
      const el = renderCard(`
        <div class="m25-duel-head">🎰 迷你拉霸・一把定輸贏</div>
        <div class="m25-duel-stake-pill">${stakeSummaryText()}</div>
        <div class="m25-slot-group">
          <div class="m25-ds-label">${playerLabel()}</div>
          <div class="m25-slot-reels">
            ${pReels.map((s, i) => `<div class="m25-slot-cell ${i >= pStop ? 'spinning' : ''}">${i >= pStop ? '❓' : s.icon}</div>`).join('')}
          </div>
        </div>
        <div class="m25-slot-group">
          <div class="m25-ds-label">🤵 小開</div>
          <div class="m25-slot-reels">
            ${aReels.map((s, i) => `<div class="m25-slot-cell ${i >= aStop ? 'spinning' : ''}">${i >= aStop ? '❓' : s.icon}</div>`).join('')}
          </div>
        </div>
        <div class="m25-slot-legend">7️⃣ &gt; 🥟 &gt; 💎 &gt; 🍎 ｜ 三連線 &gt; 一對 &gt; 單高</div>
        <div class="m25-duel-msg">${msg}</div>
        <div class="m25-m-actions">
          <button type="button" class="btn-gold" id="duel-slot-go" ${busySpin ? 'disabled' : ''}>
            ${tieMode ? '⚡ 再轉決勝 (+20%)' : '🎰 一把開轉！'}
          </button>
        </div>
      `);
      if (!el) return;
      el.querySelector('#duel-slot-go')?.addEventListener('click', () => {
        if (busySpin) return;
        busySpin = true;
        const ms = monopolySync.getState();
        const pHasF = ms.playerGod?.id === 'fortune';
        const aHasF = ms.aiGod?.id === 'fortune';
        pReels = [spinSymbol(pHasF), spinSymbol(pHasF), spinSymbol(pHasF)];
        aReels = [spinSymbol(aHasF), spinSymbol(aHasF), spinSymbol(aHasF)];
        if (tieCount >= 5 && evalSlot(pReels).score === evalSlot(aReels).score) {
          aReels[0] = SLOT_SYMS[(SLOT_SYMS.indexOf(aReels[0]) + 1) % SLOT_SYMS.length];
        }
        pStop = 0;
        aStop = 0;
        audio.leverPull();
        renderSlot('滾輪高速旋轉中…');

        [220, 440, 680].forEach((msAt, idx) => {
          wait(() => {
            pStop = idx + 1;
            audio.mechStop(idx);
            renderSlot(idx < 2 ? '你的滾輪依序煞車中…' : '換小開開獎！');
          }, msAt);
        });
        [920, 1140, 1380].forEach((msAt, idx) => {
          wait(() => {
            aStop = idx + 1;
            audio.mechStop(idx);
            renderSlot(idx < 2 ? '小開滾輪煞車中…' : '比對牌型中…');
          }, msAt);
        });
        wait(() => {
          const pe = evalSlot(pReels);
          const ae = evalSlot(aReels);
          if (pe.score === ae.score) {
            tieCount += 1;
            suddenMult = Math.round(suddenMult * 1.2 * 100) / 100;
            busySpin = false;
            audio.duelDrum();
            renderSlot(`⚡ 雙方同分（${pe.label}）！加賽 +20%！`, true);
            return;
          }
          const winner = pe.score > ae.score ? 'player' : 'ai';
          const winEval = winner === 'player' ? pe : ae;
          const critMult = winEval.triple ? 2 : 1;
          const critText = winEval.triple ? '💥 三連線暴擊 ×2！' : '';
          if (winEval.triple) audio.duelCrit();
          settleDuel({
            winner,
            critMult,
            critText,
            detail: `迷你拉霸：你「${pe.label}」VS 小開「${ae.label}」`
          });
        }, 1720);
      });
    };

    renderSlot('點擊開轉！三連線勝出直接 ×2 倍暴賺！', false);
  }

  // ========== Phase 3：結算與跨視窗同步 ==========
  function settleDuel({ winner, critMult = 1, critText = '', detail = '' }) {
    const loser = winner === 'player' ? 'ai' : 'player';
    const ms0 = monopolySync.getState();

    // 連勝計算
    const nextPStreak = winner === 'player' ? ms0.playerDuelStreak + 1 : 0;
    const nextAStreak = winner === 'ai' ? ms0.aiDuelStreak + 1 : 0;
    const winnerNewStreak = winner === 'player' ? nextPStreak : nextAStreak;
    const streakMult = winnerNewStreak >= 2 ? 1.5 : 1;
    const streakText = streakMult > 1 ? `🔥 ${winnerNewStreak}連勝懸賞 ×1.5` : '';

    // 大財神微加成（贏籌碼 ×1.5 / 輸減免 30%）
    const winnerWealthMult = (winner === 'player' ? ms0.playerGod?.id : ms0.aiGod?.id) === 'wealth' ? 1.5 : 1;
    const loserWealthMit = (loser === 'player' ? ms0.playerGod?.id : ms0.aiGod?.id) === 'wealth' ? 0.7 : 1;

    let cashMsg = '';
    let propMsg = '';
    let godMsg = '';
    let skipTileAfter = false;
    let transferredTileId = -1;

    // 計算籌碼變動（實拿上限：AI 賠光為止）
    let aiDrained = false;
    let totalMoved = 0;
    const applyCashTransfer = (baseAmount) => {
      if (baseAmount <= 0) return 0;
      const scaled = Math.round(baseAmount * raiseMult * suddenMult * critMult * streakMult * winnerWealthMult * loserWealthMit);
      if (winner === 'player') {
        const curAi = monopolySync.getState().aiCash;
        const paid = Math.min(curAi, scaled);
        if (paid > 0) {
          monopolySync.update((d) => { d.aiCash = Math.max(0, d.aiCash - paid); });
          wallet.credit(paid);
          totalMoved += paid;
        }
        if (paid < scaled || monopolySync.getState().aiCash <= 0) aiDrained = true;
        return paid;
      }
      const paid = wallet.forceDebit(scaled);
      if (paid > 0) {
        monopolySync.update((d) => { d.aiCash += paid; });
        totalMoved += paid;
      }
      return paid;
    };

    if (stakeType === 'cash') {
      const moved = applyCashTransfer(cashAmt);
      cashMsg = winner === 'player'
        ? `🪙 贏得 +$${fmt(moved)} 籌碼${aiDrained ? '（已榨乾全部籌碼！）' : ''}`
        : `💸 損失 -$${fmt(moved)} 籌碼`;
    } else if (stakeType === 'dignity') {
      const loserCash = loser === 'player' ? wallet.getBalance() : ms0.aiCash;
      const take = Math.min(150, loserCash);
      if (take > 0) {
        if (winner === 'player') {
          monopolySync.update((d) => { d.aiCash = Math.max(0, d.aiCash - take); });
          wallet.credit(take);
          totalMoved += take;
        } else {
          const paid = wallet.forceDebit(take);
          monopolySync.update((d) => { d.aiCash += paid; });
          totalMoved += paid;
        }
      }
      if (loserCash < 150) {
        monopolySync.update((d) => {
          const len = TILES.length;
          if (loser === 'player') d.playerPos = (d.playerPos - 2 + len) % len;
          else d.aiPos = (d.aiPos - 2 + len) % len;
        });
        if (loser === challenger) skipTileAfter = true;
        cashMsg = winner === 'player'
          ? `😤 贏得尊嚴 +$${fmt(take)}（小開被罰退 2 格！）`
          : `😤 尊嚴對決落敗 -$${fmt(take)}（被罰退 2 格！）`;
      } else {
        cashMsg = winner === 'player' ? `😤 贏得尊嚴獎金 +$${fmt(take)}` : `😤 尊嚴對決落敗 -$${fmt(take)}`;
      }
    } else if (stakeType === 'prop') {
      const loserProps = getNonLandmarkProps(monopolySync.getState(), loser);
      if (loserProps.length > 0) {
        let picked = loserProps.find((p) => p.tileId === targetPropId);
        if (!picked) picked = loserProps[Math.floor(Math.random() * loserProps.length)];
        transferredTileId = picked.tileId;
        monopolySync.update((d) => {
          d.properties[picked.tileId].owner = winner;
        });
        renderer.triggerBuildPop(picked.tileId);
        propMsg = winner === 'player'
          ? `🏠 奪得【${picked.tile.name}】(${BUILDING_TIERS[picked.level]})！`
          : `🏠 讓渡【${picked.tile.name}】(${BUILDING_TIERS[picked.level]}) 給小開`;
      } else {
        const moved = applyCashTransfer(600);
        propMsg = winner === 'player'
          ? `🪙 對手無可讓渡地產，改賠 +$${fmt(moved)}！`
          : `💸 你無可讓渡地產，改賠 -$${fmt(moved)}`;
      }
      if (sideBonusPot > 0) {
        const sideMoved = applyCashTransfer(sideBonusPot);
        cashMsg = winner === 'player' ? `🪙 反加碼彩池 +$${fmt(sideMoved)}` : `💸 反加碼彩池 -$${fmt(sideMoved)}`;
      }
    } else if (stakeType === 'god') {
      const curMs = monopolySync.getState();
      const wKey = winner === 'player' ? 'playerGod' : 'aiGod';
      const lKey = loser === 'player' ? 'playerGod' : 'aiGod';
      const wGod = curMs[wKey];
      const lGod = curMs[lKey];
      if (isBadGod(wGod)) {
        const gDef = GODS[wGod.id];
        monopolySync.update((d) => {
          d[wKey] = null;
          d[lKey] = { id: gDef.id, turns: 3 };
          d.povertyGod = d.playerGod?.id === 'poverty';
        });
        audio.godTransfer();
        godMsg = winner === 'player'
          ? `${gDef.icon} ${gDef.name}轉移成功！一腳踹給小開！`
          : `${gDef.icon} 小開把 ${gDef.name} 硬塞給你啦！`;
        showBanner(`${gDef.icon} ${gDef.name}轉移成功！`, winner === 'player' ? '踹給澳門小開！' : '落到你身上了…', gDef.color);
      } else if (isGoodGod(lGod)) {
        const gDef = GODS[lGod.id];
        monopolySync.update((d) => {
          d[lKey] = null;
          d[wKey] = { id: gDef.id, turns: 3 };
          d.povertyGod = d.playerGod?.id === 'poverty';
        });
        audio.godTransfer();
        godMsg = winner === 'player'
          ? `${gDef.icon} 成功搶走對手的【${gDef.name}】！`
          : `${gDef.icon} 小開搶走了你的【${gDef.name}】！`;
        showBanner(`${gDef.icon} 神明搶奪成功！`, `${winner === 'player' ? '你' : '小開'}獲得 ${gDef.name}`, gDef.color);
      } else {
        const side = applyCashTransfer(400);
        monopolySync.update((d) => {
          if (d[wKey]) d[wKey].turns = 3;
        });
        godMsg = `✨ 神明庇佑延長至 3 回合${side > 0 ? ` · ${winner === 'player' ? '+' : '-'}$${fmt(side)}` : ''}`;
      }
      if (sideBonusPot > 0) {
        const sideMoved = applyCashTransfer(sideBonusPot);
        cashMsg = winner === 'player' ? `🪙 反加碼彩池 +$${fmt(sideMoved)}` : `💸 反加碼彩池 -$${fmt(sideMoved)}`;
      }
    }

    // 寫入連勝與 1 回合免對賭藍盾（設為 2，雙方各結束一次回合時各 -1）
    monopolySync.update((d) => {
      d.playerDuelStreak = nextPStreak;
      d.aiDuelStreak = nextAStreak;
      d.duelShield = 2;
      d.log = `⚔️ 【${tile.name}】對賭：${winner === 'player' ? '你獲勝！' : '小開獲勝！'} ${cashMsg || propMsg || godMsg}`;
    });
    recordGameRound({
      gameId: 'monopoly25d',
      mode: '單人',
      bet: totalMoved,
      payout: winner === 'player' ? totalMoved * 2 : 0,
      net: winner === 'player' ? totalMoved : -totalMoved,
      resultBadge: winner === 'player' ? `⚔️ 對賭勝・${tile.name}` : `⚔️ 對賭敗・${tile.name}`,
      detailText: `${cashMsg || propMsg || godMsg || detail || '相遇對賭結算'}`,
      isWin: winner === 'player',
      isBigWin: winner === 'player' && totalMoved >= 1000
    });

    if (winner === 'player') {
      audio.bigWin();
      fx.goldenRain(30);
    } else {
      audio.lose();
    }
    renderer.triggerLoserKnockback(loser);
    if (transferredTileId >= 0) {
      renderer.focusTile(transferredTileId, 1.05);
    }

    const banter = pickAiBanter({
      tileName: tile.name,
      winner,
      stakeType,
      critText,
      godMsg,
      propMsg
    });

    const lines = [cashMsg, propMsg, godMsg, critText, streakText].filter(Boolean);
    const el = renderCard(`
      <div class="m25-duel-head ${winner === 'player' ? 'win' : 'lose'}">
        ${winner === 'player' ? '🏆 對賭大勝利！' : '💥 對賭落敗！'}
      </div>
      <div class="m25-duel-detail">${detail}</div>
      <div class="m25-duel-result">
        ${lines.map((l) => `<div><b>${l}</b></div>`).join('')}
        <div class="m25-shield-note">🛡️ 雙方獲得 1 回合免對賭保護盾</div>
      </div>
      <div class="m25-duel-bubble">${banter}</div>
      <div class="m25-m-actions">
        <button type="button" class="btn-gold" id="duel-close">✅ 結束對賭・繼續環島</button>
      </div>
    `);
    if (!el) return;
    syncUI();
    el.querySelector('#duel-close').addEventListener('click', () => {
      audio.btn();
      finish(skipTileAfter);
    });
  }

  // ========== 開場演出（~950ms 鏡頭拉近 + 電光衝突 + 戰鼓） ==========
  renderer.setInputLocked(true);
  renderer.triggerDuelClash(tile.id);
  audio.duelDrum();
  showBanner(`⚔️ 在【${tile.name}】狹路相逢！`, '對賭開戰！', '#fde047');

  wait(() => {
    renderSetupPhase();
  }, 950);

  return {
    cancel() {
      if (cancelled) return;
      cancelled = true;
      clearLocalTimers();
      cleanupLayer();
      renderer.setInputLocked(false);
    }
  };
}
