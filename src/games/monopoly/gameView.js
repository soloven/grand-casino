import { wallet } from '../../core/wallet.js';
import { audio } from '../../core/audio.js';
import { fx } from '../../core/fx.js';
import { recordGameRound } from '../../core/gameHistory.js';
import { openGameHistoryModal } from '../../ui/historyModal.js';
import {
  monopolySync,
  TILES,
  DICE_FACES,
  PASS_START_BONUS,
  BUILDING_TIERS,
  propRent,
  upgradeCost,
  countProps,
  calcPropertyAssets,
  pickNextDestination,
  calcDestinationReward
} from '../../core/monopolySync.js';
import { stockMarket, STOCK_DEFS, STOCK_ECONOMY_CONFIG } from '../../core/stockMarket.js';
import { openStockTerminal } from '../../components/stockTerminal.js';
import { lcdStage } from '../../core/lcdStage.js';
import { onlineService } from '../../core/onlineService.js';
import { openProfileModal } from '../../components/onlineModals.js';
import { AI_BANKROLL_OPTIONS, getProfileByIndex } from '../../core/aiRoster.js';
import { playTransientDiceOverlay } from '../dice/diceVisual.js';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
import { fmt, createTimers, showToast } from '../../core/ui.js';
import { GODS, GOD_IDS, CARDS, CARD_IDS, HSR_IDS, TUNNEL_PAIR, TUNNEL_TOLL, FATE_GOOD, FATE_BAD, randomCardId } from './data.js';
import { createTaiwanMapRenderer } from './mapRenderer.js';
import { openEncounterDuel } from './duelModal.js';

export function mountMonopoly25D(hostEl, { isStandaloneWindow = false, onExit = () => {} } = {}) {
  const timers = createTimers();
  let alive = true;
  let busy = false;
  let duelCtrl = null;
  let stockCtrl = null;
  let tickerMode = 'god';
  let roadblockModeCardIdx = -1;
  let modalEl = null;
  let bannerTimer = 0;
  let lastTickerTileId = -1;

  monopolySync.reload();

  hostEl.innerHTML = `
    <div class="m25-root" id="m25-root">
      <div class="m25-canvas-wrap">
        <canvas class="m25-canvas" id="m25-canvas"></canvas>
      </div>

      <!-- 頂部懸浮狀態列 -->
      <header class="m25-top-bar">
        <div class="m25-top-row1">
          <button type="button" class="m25-btn-back" id="m25-back-btn">🔙 ${isStandaloneWindow ? '返回大廳' : '關閉'}</button>
          <div class="m25-wallet-pill">🪙 <b id="m25-wallet">${fmt(wallet.getBalance())}</b></div>
          <div class="m25-top-tools">
            <button type="button" class="m25-tool-btn" id="m25-focus-me" aria-label="回到我的位置">📍</button>
            <button type="button" class="m25-tool-btn" id="m25-overview" aria-label="台灣全景">🗺️</button>
            <button type="button" class="m25-tool-btn" id="m25-shop-btn" aria-label="隨身卡片店">🏪</button>
            <button type="button" class="m25-tool-btn" id="m25-reset-btn" aria-label="重開新局">🔄</button>
          </div>
        </div>
        <div class="m25-status-row">
          <div class="m25-pchip m25-pchip-p" id="m25-chip-p">🧑 你</div>
          <button type="button" class="m25-stock-btn" id="m25-stock-btn" aria-label="打開模擬股市">📈 股市</button>
          <button type="button" class="gh-entry-btn m25-hist-btn" id="m25-hist-btn" aria-label="遊玩紀錄">📜 紀錄</button>
          <div class="m25-ai-pills-wrap" id="m25-ai-pills"></div>
        </div>
        <button type="button" class="m25-ticker" id="m25-ticker" style="display:none;"></button>
      </header>

      <!-- 右側縮放控制 -->
      <div class="m25-zoom-col">
        <button type="button" class="m25-zoom-btn" id="m25-duel-rule" aria-label="對賭規則">⚔️</button>
        <button type="button" class="m25-zoom-btn" id="m25-zoom-in" aria-label="放大地圖">➕</button>
        <button type="button" class="m25-zoom-btn" id="m25-zoom-out" aria-label="縮小地圖">➖</button>
      </div>

      <!-- 路障放置模式提示 -->
      <div class="m25-mode-hint" id="m25-mode-hint" style="display:none;">
        <span>🚧 請點擊地圖上發光的目標城鎮放置路障</span>
        <button type="button" class="m25-btn-sm" id="m25-mode-cancel">取消</button>
      </div>

      <!-- 動漫大字演出橫幅 -->
      <div class="m25-banner" id="m25-banner" style="display:none;"></div>

      <!-- 底部道具卡手牌 ＋ 擲骰區 -->
      <footer class="m25-dock">
        <div class="m25-cards-scroll" id="m25-cards"></div>
        <div class="m25-dice-col">
          <button type="button" class="m25-roll-btn" id="m25-roll-btn">🎲 擲骰子</button>
          <button type="button" class="m25-free-btn" id="m25-free-btn" style="display:none;">🎟️ 免費(0)</button>
        </div>
      </footer>

      <div class="m25-modal-layer" id="m25-modal-layer" style="display:none;"></div>
    </div>
  `;

  const root = hostEl.querySelector('#m25-root');
  const canvas = hostEl.querySelector('#m25-canvas');
  const walletEl = hostEl.querySelector('#m25-wallet');
  const chipPEl = hostEl.querySelector('#m25-chip-p');
  const aiPillsWrap = hostEl.querySelector('#m25-ai-pills');
  const tickerEl = hostEl.querySelector('#m25-ticker');
  const modeHintEl = hostEl.querySelector('#m25-mode-hint');
  const bannerEl = hostEl.querySelector('#m25-banner');
  const cardsEl = hostEl.querySelector('#m25-cards');
  const rollBtn = hostEl.querySelector('#m25-roll-btn');
  const freeBtn = hostEl.querySelector('#m25-free-btn');
  const stockBtn = hostEl.querySelector('#m25-stock-btn');
  const duelRuleBtn = hostEl.querySelector('#m25-duel-rule');
  const modalLayer = hostEl.querySelector('#m25-modal-layer');

  const getState = () => monopolySync.getState();
  const getAiProf = () => getProfileByIndex(getState().aiProfileIdx);
  const getPlayerProfile = () => onlineService.getState().profile;

  function getAiList() {
    const ms = getState();
    return Array.isArray(ms.ais) && ms.ais.length > 0 ? ms.ais : [];
  }

  function getAiSlot(slotId) {
    const list = getAiList();
    if (!slotId || slotId === 'ai') return list[0] || null;
    return list.find((a) => a.slotId === slotId) || list[0] || null;
  }

  function nextActiveTurnAfter(curActor) {
    const list = getAiList();
    const order = ['player', ...list.filter((a) => !a.bankrupt).map((a) => a.slotId)];
    if (order.length <= 1) return 'player';
    const idx = order.indexOf(curActor);
    if (idx < 0) return order[0];
    return order[(idx + 1) % order.length];
  }

  function flashChipDelta(who, delta) {
    if (!alive || !delta) return;
    const host = who === 'player'
      ? chipPEl
      : aiPillsWrap?.querySelector(`[data-ai-slot="${who === 'ai' ? 'ai0' : who}"]`) || aiPillsWrap?.firstElementChild;
    if (!host) return;
    const tag = document.createElement('span');
    tag.className = `chip-float ${delta > 0 ? 'pos' : 'neg'}`;
    tag.textContent = `${delta > 0 ? '+' : '-'}$${fmt(Math.abs(delta))}`;
    host.appendChild(tag);
    timers.setTimeout(() => tag.remove(), 1950);
  }

  function triggerAiBankruptcyIfNeeded() {
    const ms = getState();
    const list = getAiList();
    let newlyBusted = [];

    monopolySync.update((d) => {
      for (const a of (d.ais || [])) {
        if (!a.bankrupt && a.cash <= 0) {
          let confiscated = 0;
          for (const [tid, p] of Object.entries(d.properties || {})) {
            if (p && (p.owner === a.slotId || (a.slotId === 'ai0' && p.owner === 'ai'))) {
              delete d.properties[tid];
              confiscated += 1;
            }
          }
          a.cash = 0;
          a.bankrupt = true;
          newlyBusted.push({ ai: { ...a }, confiscated });
        }
      }
      if (newlyBusted.length > 0) {
        d.log = newlyBusted.map((b) => `💸 ${b.ai.icon}${b.ai.name} 破產充公 ${b.confiscated} 地`).join('、');
      }
    });

    if (newlyBusted.length === 0) return false;

    const totalConfiscated = newlyBusted.reduce((s, b) => s + b.confiscated, 0);
    root?.classList.add('table-shake');
    timers.setTimeout(() => root?.classList.remove('table-shake'), 420);
    audio.bankruptStamp();

    const afterMs = getState();
    const allDead = (afterMs.ais || []).length > 0 && afterMs.ais.every((a) => a.bankrupt);

    if (!allDead) {
      showToast(`💸 ${newlyBusted.map((b) => `${b.ai.icon}${b.ai.name}`).join('、')} 破產退場！（充公 ${totalConfiscated} 地）`, 'gold');
      syncUI();
      return false;
    }

    stockMarket.resetAiForNewBoard();
    const clearBonus = Math.max(3000, Math.round((afterMs.aiInitCash || 5000) * 0.6 * Math.max(1, (afterMs.playerCount || 2) - 1)));
    wallet.credit(clearBonus);
    recordGameRound({
      gameId: 'monopoly25d',
      mode: '單人',
      bet: 0,
      payout: clearBonus,
      net: clearBonus,
      resultBadge: '🏆 環島清桌冠軍!',
      detailText: `擊敗全部 ${(afterMs.playerCount || 2) - 1} 名對手｜獲頒獎金 +$${fmt(clearBonus)}`,
      isWin: true,
      isBigWin: true
    });
    flashChipDelta('player', clearBonus);
    audio.tableClearFanfare();
    fx.goldenRain(50);
    lcdStage.showPopup({
      state: 'win',
      title: '🏆 大富翁清桌大勝！',
      subtitle: `全場對手破產・獎金 +$${fmt(clearBonus)}`,
      payout: clearBonus,
      duration: 2200
    });
    busy = false;
    syncUI();

    let nextCount = afterMs.playerCount || 2;
    let nextCash = afterMs.aiInitCash || 5000;
    const renderWinModal = () => {
      openModal(`
        <div class="pk-clear-banner" style="margin-bottom:8px;">🏆 大富翁清桌大獲全勝！</div>
        <div class="m25-m-title">👑 所有對手已全數破產淘汰！</div>
        <div class="m25-m-body">
          共充公 <b>${totalConfiscated} 處</b> 台灣地產，清桌獎金：<b class="gold-txt">+$${fmt(clearBonus)}</b>！
        </div>
        <div style="font-size:11.5px;color:#7dd3fc;font-weight:800;margin-top:4px;">👥 下一局對戰人數</div>
        <div class="m25-bank-row" style="grid-template-columns:repeat(3, minmax(0, 1fr));">
          ${[2, 3, 4].map((n) => `
            <button type="button" class="m25-bank-btn ${nextCount === n ? 'active' : ''}" data-wcnt="${n}">${n}人</button>
          `).join('')}
        </div>
        <div style="font-size:11.5px;color:#6ee7b7;font-weight:800;margin-top:4px;">💰 設定新對手初始籌碼</div>
        <div class="m25-bank-row">
          ${AI_BANKROLL_OPTIONS.map((amt) => `
            <button type="button" class="m25-bank-btn ${nextCash === amt ? 'active' : ''}" data-wbank="${amt}">$${fmt(amt)}</button>
          `).join('')}
        </div>
        <div class="m25-m-actions" style="margin-top:10px;">
          <button type="button" class="btn-gold" id="m25-next-rival-btn">🔄 邀請新一批對手重開新局</button>
        </div>
      `, (el) => {
        el.querySelectorAll('[data-wcnt]').forEach((b) => {
          b.addEventListener('click', () => { audio.btn(); nextCount = Number(b.dataset.wcnt); renderWinModal(); });
        });
        el.querySelectorAll('[data-wbank]').forEach((b) => {
          b.addEventListener('click', () => { audio.btn(); nextCash = Number(b.dataset.wbank); renderWinModal(); });
        });
        el.querySelector('#m25-next-rival-btn').addEventListener('click', () => {
          audio.chip();
          monopolySync.resetBoard({ playerCount: nextCount, aiInitCash: nextCash, nextAi: true });
          stockMarket.resetAiForNewBoard();
          closeModal();
          renderer.focusOverview();
          showToast(`新局開啟！（${nextCount}人桌・AI 初始 $${fmt(nextCash)}）`, 'gold');
          busy = false;
          syncUI();
        });
      });
    };
    renderWinModal();
    return true;
  }

  function openNewGameSetupModal() {
    if (busy || duelCtrl || stockCtrl) return;
    let chosenCount = getState().playerCount || 2;
    let chosenCash = getState().aiInitCash || 5000;
    const renderSetup = () => {
      openModal(`
        <div class="m25-m-title">🔄 2.5D 台灣環島・開桌設定</div>
        <div class="m25-m-body">保留共用錢包、推幣機免費骰券與你的持股。</div>
        <div style="font-size:11.5px;color:#7dd3fc;font-weight:800;">👥 對戰總人數（多色棋子同棋盤）</div>
        <div class="m25-bank-row" style="grid-template-columns:repeat(3, minmax(0, 1fr));">
          ${[2, 3, 4].map((n) => `
            <button type="button" class="m25-bank-btn ${chosenCount === n ? 'active' : ''}" data-rcnt="${n}">${n}人 (1v${n - 1})</button>
          `).join('')}
        </div>
        <div style="font-size:11.5px;color:#6ee7b7;font-weight:800;margin-top:4px;">💰 AI 初始籌碼</div>
        <div class="m25-bank-row">
          ${AI_BANKROLL_OPTIONS.map((amt) => `
            <button type="button" class="m25-bank-btn ${chosenCash === amt ? 'active' : ''}" data-rbank="${amt}">$${fmt(amt)}</button>
          `).join('')}
        </div>
        <div class="m25-m-actions" style="flex-direction:column;margin-top:10px;">
          <button type="button" class="btn-gold" id="m25-rs-next">🔄 邀請新一批對手開新局</button>
          <button type="button" class="btn-dark" id="m25-rs-cancel">取消</button>
        </div>
      `, (el) => {
        el.querySelectorAll('[data-rcnt]').forEach((b) => {
          b.addEventListener('click', () => { audio.btn(); chosenCount = Number(b.dataset.rcnt); renderSetup(); });
        });
        el.querySelectorAll('[data-rbank]').forEach((b) => {
          b.addEventListener('click', () => { audio.btn(); chosenCash = Number(b.dataset.rbank); renderSetup(); });
        });
        el.querySelector('#m25-rs-next').addEventListener('click', () => {
          audio.chip();
          monopolySync.resetBoard({ playerCount: chosenCount, aiInitCash: chosenCash, nextAi: true });
          stockMarket.resetAiForNewBoard();
          closeModal();
          renderer.focusOverview();
          showToast(`已重開新局！（${chosenCount}人桌・AI $${fmt(chosenCash)}）`, 'gold');
          syncUI();
        });
        el.querySelector('#m25-rs-cancel').addEventListener('click', () => {
          audio.btn();
          closeModal();
          syncUI();
        });
      });
    };
    renderSetup();
  }

  function showBanner(text, sub = '', color = '#fde047') {
    if (!alive || !bannerEl) return;
    bannerEl.innerHTML = `<div class="m25-banner-main" style="color:${color}">${text}</div>${sub ? `<div class="m25-banner-sub">${sub}</div>` : ''}`;
    bannerEl.style.display = 'flex';
    bannerEl.classList.remove('show');
    void bannerEl.offsetWidth;
    bannerEl.classList.add('show');
    if (bannerTimer) timers.clearTimeout(bannerTimer);
    bannerTimer = timers.setTimeout(() => {
      if (bannerEl) bannerEl.style.display = 'none';
    }, 1150);
  }

  function closeModal() {
    modalLayer.style.display = 'none';
    modalLayer.innerHTML = '';
    modalEl = null;
    renderer.setPreviewPath([]);
  }

  function openModal(html, onBind) {
    modalLayer.innerHTML = `<div class="m25-modal-card">${html}</div>`;
    modalLayer.style.display = 'flex';
    modalEl = modalLayer.firstElementChild;
    onBind?.(modalEl);
  }

  function clearRoadblockMode() {
    roadblockModeCardIdx = -1;
    modeHintEl.style.display = 'none';
    renderer.setSelectableTiles([]);
  }

  function giveCard(who, cardId) {
    let added = false;
    monopolySync.update((d) => {
      const arr = who === 'player' ? d.playerCards : d.aiCards;
      if (arr.length < 5) {
        arr.push(cardId);
        added = true;
      }
    });
    return added;
  }

  function consumeCard(who, idx) {
    let cid = null;
    monopolySync.update((d) => {
      const arr = who === 'player' ? d.playerCards : d.aiCards;
      if (idx >= 0 && idx < arr.length) {
        cid = arr.splice(idx, 1)[0];
      }
    });
    return cid;
  }

  function spawnGodsIfNeeded() {
    const ms = getState();
    if (ms.mapGods.length >= 2) return;
    if (ms.round > 1 && ms.round % 2 !== 0) return;
    const occupied = new Set(ms.mapGods.map((g) => g.tileId));
    occupied.add(ms.playerPos);
    occupied.add(ms.aiPos);
    const pool = TILES.filter((t) => !occupied.has(t.id));
    if (!pool.length) return;
    const t = pool[Math.floor(Math.random() * pool.length)];
    const godId = GOD_IDS[Math.floor(Math.random() * GOD_IDS.length)];
    const god = GODS[godId];
    monopolySync.update((d) => {
      d.mapGods.push({ tileId: t.id, id: godId });
    });
    lastTickerTileId = t.id;
    tickerMode = 'god';
    tickerEl.textContent = `${god.icon} ${god.name}降臨在【${t.name}】！（點擊查看）`;
    tickerEl.style.display = 'block';
    audio.chip();
  }

  function advanceStockRound() {
    const res = stockMarket.advanceMarketDay({ runAi: true });
    if ((res.highlights && res.highlights.length > 0) || res.dividendPaid > 0) {
      tickerMode = 'stock';
      tickerEl.textContent = `📈 ${res.headline}（點擊看盤）`;
      tickerEl.style.display = 'block';
    }
  }

  function openStockOverlay({ exchangePerk = null, endTurnOnClose = false } = {}) {
    if (!alive || stockCtrl || duelCtrl) return;
    audio.btn();
    renderer.setInputLocked(true);
    stockMarket.reload();
    stockCtrl = openStockTerminal(root, {
      defaultLive: false,
      exchangePerk,
      onClose() {
        stockCtrl = null;
        renderer.setInputLocked(false);
        if (endTurnOnClose && alive) endPlayerTurn();
        else syncUI();
      }
    });
    syncUI();
  }

  function syncUI() {
    if (!alive) return;
    const ms = getState();
    walletEl.textContent = fmt(wallet.getBalance());

    const pStockVal = stockMarket.calcTotalStockValue('player');
    const pNet = wallet.getBalance() + calcPropertyAssets(ms, 'player') + pStockVal;
    const ais = getAiList();
    const fmtK = (v) => (v >= 10000 ? `${(v / 1000).toFixed(1)}k` : (v >= 1000 ? `${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k` : fmt(v)));

    const pProf = getPlayerProfile();
    const pGod = ms.playerGod ? GODS[ms.playerGod.id] : null;
    const shieldIcon = ms.duelShield > 0 ? '🛡️' : '';
    const pStreak = ms.playerDuelStreak >= 2 ? `🔥${ms.playerDuelStreak}` : '';
    const pStkIcon = pStockVal > 0 ? '📈' : '';
    const pTxt = `${pProf.avatar}${pProf.nickname} $${fmtK(pNet)} 🏠${countProps(ms, 'player')}${pStkIcon}${pGod ? ` ${pGod.icon}${ms.playerGod.turns}` : ''}${ms.playerTurtle > 0 ? ` 🐢${ms.playerTurtle}` : ''}${pStreak}${shieldIcon}`;
    chipPEl.title = `${pProf.avatar} ${pProf.nickname}（點擊編輯暱稱與頭像）`;
    chipPEl.style.cursor = 'pointer';

    let pSpan = chipPEl.querySelector('.m25-pchip-txt');
    if (!pSpan) {
      pSpan = document.createElement('span');
      pSpan.className = 'm25-pchip-txt';
      chipPEl.innerHTML = '';
      chipPEl.appendChild(pSpan);
    }
    pSpan.textContent = pTxt;

    if (aiPillsWrap) {
      const compact = ais.length >= 2;
      aiPillsWrap.innerHTML = ais.map((a) => {
        const propsN = countProps(ms, a.slotId);
        const label = compact
          ? `${a.icon}$${fmtK(a.cash)}`
          : `${a.icon}${a.name} $${fmtK(a.cash)} 🏠${propsN}`;
        return `
          <div class="m25-pchip m25-pchip-a ${a.bankrupt ? 'bankrupt' : ''}" data-ai-slot="${a.slotId}" style="border-color:${a.color};">
            <span class="m25-pchip-txt">${label}</span>
            ${a.bankrupt ? '<span class="bankrupt-stamp">💸 破產</span>' : ''}
          </div>
        `;
      }).join('');
    }

    const allDead = ais.length > 0 && ais.every((a) => a.bankrupt);
    if (duelRuleBtn) {
      duelRuleBtn.classList.toggle('active', Boolean(ms.passByDuel));
    }

    const locked = busy || allDead || ms.turn !== 'player' || Boolean(modalEl) || Boolean(duelCtrl) || Boolean(stockCtrl);
    rollBtn.disabled = locked;
    rollBtn.textContent = allDead ? '🏆 對手已破產' : (ms.turn === 'player' ? (busy ? '移動中…' : '🎲 擲骰子') : '對手回合…');

    if (ms.freeDiceTickets > 0) {
      freeBtn.style.display = 'block';
      freeBtn.disabled = locked;
      freeBtn.textContent = `🎟️ 免費(${ms.freeDiceTickets})`;
    } else {
      freeBtn.style.display = 'none';
    }

    // 渲染道具卡手牌列
    if (ms.playerCards.length === 0) {
      cardsEl.innerHTML = '<div class="m25-no-card">無道具卡（可點 🏪 購買）</div>';
    } else {
      cardsEl.innerHTML = ms.playerCards.map((cid, idx) => {
        const c = CARDS[cid];
        if (!c) return '';
        const isPassive = cid === 'free' || cid === 'buy';
        return `
          <button type="button" class="m25-card-btn ${roadblockModeCardIdx === idx ? 'active' : ''}" data-cidx="${idx}" ${locked || isPassive ? 'disabled' : ''} title="${c.desc}">
            <span class="m25-card-ico">${c.icon}</span>
            <span class="m25-card-name">${c.name}</span>
          </button>
        `;
      }).join('');

      cardsEl.querySelectorAll('.m25-card-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.cidx);
          usePlayerCard(idx);
        });
      });
    }
  }

  function showTileInfo(tileId) {
    const ms = getState();
    const t = TILES[tileId];
    if (!t) return;
    const prop = ms.properties[t.id];
    const godHere = ms.mapGods.find((g) => g.tileId === t.id);
    const hasBlock = Boolean(ms.roadblocks[t.id]);
    const pProf = getPlayerProfile();
    const ownerTxt = !prop ? '無主空地' : prop.owner === 'player' ? `${esc(pProf.avatar)} ${esc(pProf.nickname)}` : `${getAiProf().icon} ${getAiProf().name}`;
    openModal(`
      <div class="m25-m-title">${t.icon} ${t.name} <small style="color:${t.color};">[${t.region}]</small></div>
      <div class="m25-m-body">
        ${t.type === 'prop' ? `
          <div>持有者：<b>${ownerTxt}</b> ${prop ? `（${BUILDING_TIERS[prop.level]} Lv.${prop.level}）` : ''}</div>
          <div>購地價：<b class="gold-txt">$${fmt(t.price)}</b> ｜ 過路費：<b class="gold-txt">$${fmt(prop ? propRent(t, prop) : t.rent)}</b></div>
        ` : `<div>類型：<b>${t.type === 'start' ? '起點（經過 +$2,000）' : t.type === 'stock' ? `📈 ${t.subName || '證券交易所'}（停靠享隨機福利＋開盤）` : t.type === 'casino' ? '賭場挑戰格' : t.type === 'cardshop' ? '神祕卡片屋' : t.type === 'card' ? '命運卡片格' : '福利紅利格'}</b></div>`}
        ${t.route ? `<div style="color:#fde68a;">🛣️ 公路線：<b>${t.route}</b></div>` : ''}
        ${t.tunnel ? `<div style="color:#facc15;">🛣️ 國5雪山隧道（可付 $${TUNNEL_TOLL} 往返【${TILES[TUNNEL_PAIR[t.id]].name}】）</div>` : ''}
        ${t.hsr ? '<div style="color:#7dd3fc;">🚄 台灣高鐵車站（可付 $250 傳送）</div>' : ''}
        ${godHere ? `<div style="color:${GODS[godHere.id].color};">${GODS[godHere.id].icon} ${GODS[godHere.id].name}駐留中</div>` : ''}
        ${hasBlock ? '<div style="color:#facc15;">🚧 設有施工路障</div>' : ''}
      </div>
      <div class="m25-m-actions"><button type="button" class="btn-gold" id="m25-m-ok">關閉</button></div>
    `, (el) => {
      el.querySelector('#m25-m-ok').addEventListener('click', () => { audio.btn(); closeModal(); syncUI(); });
    });
  }

  function showLakeModal() {
    const ms = getState();
    const canClaim = !ms.lakeBonusClaimed;
    openModal(`
      <div class="m25-m-title">💧 南投・日月潭風景明信片</div>
      <div class="m25-m-body">
        位於台灣中央山脈西麓、中橫支線旁的翡翠明珠！<br/>
        ${canClaim ? '🎁 <b>首次打卡彩蛋</b>：可領取觀光幸運禮金 <b class="gold-txt">+$300</b> 籌碼！' : '✅ 本局已領取日月潭打卡禮金。'}
      </div>
      <div class="m25-m-actions">
        ${canClaim ? '<button type="button" class="btn-gold" id="m25-lake-claim">🎁 打卡領 +$300</button>' : ''}
        <button type="button" class="btn-dark" id="m25-lake-close">關閉</button>
      </div>
    `, (el) => {
      el.querySelector('#m25-lake-claim')?.addEventListener('click', () => {
        monopolySync.update((d) => { d.lakeBonusClaimed = true; });
        wallet.credit(300);
        audio.kyuin();
        fx.coinBurst(16);
        showBanner('💧 日月潭打卡成功！', '獲得觀光幸運禮金 +$300', '#38bdf8');
        closeModal();
        syncUI();
      });
      el.querySelector('#m25-lake-close').addEventListener('click', () => {
        audio.btn();
        closeModal();
        syncUI();
      });
    });
  }

  const renderer = createTaiwanMapRenderer(canvas, {
    getState,
    onLandmarkTap(id) {
      if (id === 'sun_moon_lake' && !busy && !modalEl && !duelCtrl) {
        audio.chip();
        showLakeModal();
      }
    },
    onTileTap(tileId) {
      if (duelCtrl) return;
      if (roadblockModeCardIdx >= 0) {
        const ms = getState();
        const allowed = [];
        for (let d = -8; d <= 8; d += 1) {
          if (d === 0) continue;
          allowed.push((ms.playerPos + d + TILES.length) % TILES.length);
        }
        if (allowed.includes(tileId)) {
          consumeCard('player', roadblockModeCardIdx);
          clearRoadblockMode();
          monopolySync.update((d) => {
            d.roadblocks[tileId] = true;
            d.log = `🚧 在【${TILES[tileId].name}】立起了施工路障！`;
          });
          audio.mechStop(1);
          showBanner('🚧 路障設置完成！', TILES[tileId].name, '#facc15');
          syncUI();
        }
        return;
      }
      if (!busy && !modalEl && !duelCtrl) {
        audio.btn();
        showTileInfo(tileId);
      }
    }
  });

  // ========== 8 張道具卡邏輯 ==========
  function usePlayerCard(idx) {
    const ms = getState();
    if (busy || ms.turn !== 'player' || modalEl) return;
    const cid = ms.playerCards[idx];
    if (!cid) return;
    clearRoadblockMode();
    audio.btn();

    if (cid === 'remote') {
      const renderRemote = (pick = 1) => {
        const path = [];
        for (let s = 1; s <= pick; s += 1) path.push((ms.playerPos + s) % TILES.length);
        renderer.setPreviewPath(path);
        const dest = TILES[path[path.length - 1]];
        openModal(`
          <div class="m25-m-title">🎯 遙控骰子</div>
          <div class="m25-m-body">選擇步數，預覽落點：<b>${dest.icon} ${dest.name}</b></div>
          <div class="m25-remote-grid">
            ${[1, 2, 3, 4, 5, 6].map((n) => `<button type="button" class="m25-num-btn ${n === pick ? 'active' : ''}" data-n="${n}">${DICE_FACES[n]} ${n}</button>`).join('')}
          </div>
          <div class="m25-m-actions">
            <button type="button" class="btn-dark" id="m25-rem-cancel">取消</button>
            <button type="button" class="btn-gold" id="m25-rem-go">走出 ${pick} 步</button>
          </div>
        `, (el) => {
          el.querySelectorAll('.m25-num-btn').forEach((b) => {
            b.addEventListener('click', () => {
              audio.btn();
              renderRemote(Number(b.dataset.n));
            });
          });
          el.querySelector('#m25-rem-cancel').addEventListener('click', () => { audio.btn(); closeModal(); syncUI(); });
          el.querySelector('#m25-rem-go').addEventListener('click', () => {
            consumeCard('player', idx);
            closeModal();
            showBanner(`🎯 遙控走出 ${pick} 步！`, dest.name, '#7dd3fc');
            movePlayerTurn(pick);
          });
        });
      };
      renderRemote(1);
      return;
    }

    if (cid === 'roadblock') {
      roadblockModeCardIdx = idx;
      const targets = [];
      for (let d = -8; d <= 8; d += 1) {
        if (d === 0) continue;
        targets.push((ms.playerPos + d + TILES.length) % TILES.length);
      }
      renderer.setSelectableTiles(targets);
      renderer.focusTile(ms.playerPos, 0.85);
      modeHintEl.style.display = 'flex';
      syncUI();
      return;
    }

    if (cid === 'turtle') {
      openModal(`
        <div class="m25-m-title">🐢 烏龜卡</div>
        <div class="m25-m-body">選擇目標，使其接下來 <b>2 回合只走 1 步</b>：</div>
        <div class="m25-m-actions" style="flex-direction:column;">
          <button type="button" class="btn-crimson" id="m25-t-ai">${getAiProf().icon} 對「${getAiProf().name}」施放</button>
          <button type="button" class="btn-emerald" id="m25-t-me">${esc(getPlayerProfile().avatar)} 對「${esc(getPlayerProfile().nickname)}」施放（精準踩格）</button>
          <button type="button" class="btn-dark" id="m25-t-no">取消</button>
        </div>
      `, (el) => {
        el.querySelector('#m25-t-ai').addEventListener('click', () => {
          consumeCard('player', idx);
          monopolySync.update((d) => { d.aiTurtle = 2; });
          audio.win();
          closeModal();
          showBanner('🐢 烏龜附身！', `${getAiProf().name}接下來 2 回合慢吞吞`, '#34d399');
          syncUI();
        });
        el.querySelector('#m25-t-me').addEventListener('click', () => {
          consumeCard('player', idx);
          monopolySync.update((d) => { d.playerTurtle = 2; });
          audio.btn();
          closeModal();
          showBanner('🐢 烏龜慢步！', '你接下來 2 回合每次走 1 步', '#7dd3fc');
          syncUI();
        });
        el.querySelector('#m25-t-no').addEventListener('click', () => { closeModal(); syncUI(); });
      });
      return;
    }

    if (cid === 'equalize') {
      consumeCard('player', idx);
      const pBal = wallet.getBalance();
      const total = pBal + ms.aiCash;
      const avg = Math.floor(total / 2);
      const diff = avg - pBal;
      if (diff > 0) wallet.credit(diff, false);
      else if (diff < 0) wallet.forceDebit(-diff);
      monopolySync.update((d) => {
        d.aiCash = avg;
        d.log = `⚖️ 發動均富卡！雙方籌碼均分為 $${fmt(avg)}！`;
      });
      audio.kyuin();
      fx.goldenRain(26);
      showBanner('⚖️ 均富卡發動！', `大家一起發大財！各得 $${fmt(avg)}`, '#fde047');
      syncUI();
      return;
    }

    if (cid === 'dismiss') {
      const pGod = ms.playerGod ? GODS[ms.playerGod.id] : null;
      const aGod = ms.aiGod ? GODS[ms.aiGod.id] : null;
      if (!pGod && !aGod) {
        showToast('目前雙方都沒有附身神明！', 'info');
        return;
      }
      openModal(`
        <div class="m25-m-title">💨 送神卡</div>
        <div class="m25-m-body">選擇要送走的神明：</div>
        <div class="m25-m-actions" style="flex-direction:column;">
          ${pGod ? `<button type="button" class="btn-emerald" id="m25-d-me">送走自己身上的【${pGod.icon} ${pGod.name}】</button>` : ''}
          ${aGod ? `<button type="button" class="btn-crimson" id="m25-d-ai">送走對手身上的【${aGod.icon} ${aGod.name}】</button>` : ''}
          <button type="button" class="btn-dark" id="m25-d-no">取消</button>
        </div>
      `, (el) => {
        el.querySelector('#m25-d-me')?.addEventListener('click', () => {
          consumeCard('player', idx);
          monopolySync.update((d) => { d.playerGod = null; d.povertyGod = false; });
          audio.godBanish();
          closeModal();
          showBanner('💨 送神成功！', `已驅逐 ${pGod.name}`, '#38bdf8');
          syncUI();
        });
        el.querySelector('#m25-d-ai')?.addEventListener('click', () => {
          consumeCard('player', idx);
          monopolySync.update((d) => { d.aiGod = null; });
          audio.godBanish();
          closeModal();
          showBanner('💨 送神成功！', `對手失去 ${aGod.name}`, '#fb923c');
          syncUI();
        });
        el.querySelector('#m25-d-no').addEventListener('click', () => { closeModal(); syncUI(); });
      });
      return;
    }

    if (cid === 'stay') {
      consumeCard('player', idx);
      closeModal();
      showBanner('🛑 原地停留！', `再次觸發【${TILES[ms.playerPos].name}】`, '#fde047');
      busy = true;
      syncUI();
      resolveLanding('player');
      return;
    }

    if (cid === 'redcard' || cid === 'blackcard') {
      const isRed = cid === 'redcard';
      const sm = stockMarket.getState();
      openModal(`
        <div class="m25-m-title">${isRed ? '🟥 紅卡（拉鎖漲停 +10%）' : '⬛ 黑卡（砸鎖跌停 -10%）'}</div>
        <div class="m25-m-body">選擇目標股票立即${isRed ? '飆升漲停' : '重挫跌停'}：</div>
        <div class="m25-shop-list">
          ${STOCK_DEFS.map((def) => {
            const s = sm.stocks[def.code];
            const aiSh = sm.aiHoldings[def.code]?.shares || 0;
            const pSh = sm.playerHoldings[def.code]?.shares || 0;
            const cd = stockMarket.getCardCooldown(def.code);
            return `
              <button type="button" class="m25-shop-item" data-scode="${def.code}" ${cd > 0 ? 'disabled' : ''}>
                <div class="m25-shop-left">
                  <span class="m25-shop-ico">${cd > 0 ? '🔒' : (isRed ? '📈' : '📉')}</span>
                  <div>
                    <div class="m25-shop-name">${def.code} ${def.name}${cd > 0 ? `（冷卻${cd}盤）` : ''}</div>
                    <div class="m25-shop-desc">我 ${pSh} 股 ｜ 🤖 小開 ${aiSh} 股</div>
                  </div>
                </div>
                <b class="gold-txt">$${fmt(s.price)}</b>
              </button>
            `;
          }).join('')}
        </div>
        <div class="m25-m-actions"><button type="button" class="btn-dark" id="m25-sc-cancel">取消</button></div>
      `, (el) => {
        el.querySelectorAll('[data-scode]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const code = btn.dataset.scode;
            const def = STOCK_DEFS.find((d) => d.code === code);
            const res = isRed ? stockMarket.applyRedCard(code, 'player') : stockMarket.applyBlackCard(code, 'player');
            if (!res.ok) {
              showToast(res.reason, 'error');
              return;
            }
            consumeCard('player', idx);
            closeModal();
            showBanner(
              res.watchCapped ? '⚠️ 監管觀察 ±6%' : (isRed ? '🟥 紅卡漲停！' : '⬛ 黑卡跌停！'),
              def.name,
              isRed ? '#ff5c70' : '#34d399'
            );
            syncUI();
          });
        });
        el.querySelector('#m25-sc-cancel').addEventListener('click', () => { closeModal(); syncUI(); });
      });
    }
  }

  // ========== 隨身卡片店（每回合限購 1 張） ==========
  function openCardShop(freeGift = false) {
    const ms = getState();
    if (!freeGift && ms.shopBoughtRound === ms.round) {
      showToast('本回合已購買過 1 張道具卡囉！', 'info');
      return;
    }
    if (ms.playerCards.length >= 5) {
      showToast('手牌已滿（上限 5 張），請先使用一張！', 'error');
      return;
    }
    const choices = CARD_IDS.slice().sort(() => Math.random() - 0.5).slice(0, 3);
    openModal(`
      <div class="m25-m-title">${freeGift ? '🎁 免費挑選一張卡片' : '🏪 隨身卡片店'}</div>
      <div class="m25-shop-list">
        ${choices.map((cid) => {
          const c = CARDS[cid];
          const isRB = cid === 'redcard' || cid === 'blackcard';
          const price = isRB ? stockMarket.getCardPrice(cid) : c.price;
          const ownedCnt = isRB ? ms.playerCards.filter((id) => id === cid).length : 0;
          const maxed = isRB && ownedCnt >= STOCK_ECONOMY_CONFIG.maxRedBlackCards;
          const disabled = maxed || (!freeGift && !wallet.canAfford(price));
          return `
            <button type="button" class="m25-shop-item" data-cid="${cid}" data-price="${price}" ${disabled ? 'disabled' : ''}>
              <div class="m25-shop-left">
                <span class="m25-shop-ico">${c.icon}</span>
                <div>
                  <div class="m25-shop-name">${c.name}${maxed ? '（已達上限2張）' : ''}</div>
                  <div class="m25-shop-desc">${c.desc}</div>
                </div>
              </div>
              <b class="gold-txt">${freeGift ? '免費' : `$${fmt(price)}`}</b>
            </button>
          `;
        }).join('')}
      </div>
      <div class="m25-m-actions"><button type="button" class="btn-dark" id="m25-shop-close">離開</button></div>
    `, (el) => {
      el.querySelectorAll('.m25-shop-item').forEach((btn) => {
        btn.addEventListener('click', () => {
          const cid = btn.dataset.cid;
          const c = CARDS[cid];
          const price = Number(btn.dataset.price) || c.price;
          if (!freeGift && !wallet.debit(price, false)) {
            showToast('共用錢包籌碼不足！', 'error');
            return;
          }
          giveCard('player', cid);
          if (!freeGift) monopolySync.update((d) => { d.shopBoughtRound = d.round; });
          audio.chip();
          showToast(`獲得道具卡【${c.icon} ${c.name}】！`, 'gold');
          closeModal();
          if (freeGift && busy) endPlayerTurn();
          else syncUI();
        });
      });
      el.querySelector('#m25-shop-close').addEventListener('click', () => {
        closeModal();
        if (freeGift && busy) endPlayerTurn();
        else syncUI();
      });
    });
  }

  // ========== 回合結算與神明附身 ==========
  function checkPassGod(who, tileId) {
    const ms = getState();
    const gIdx = ms.mapGods.findIndex((g) => g.tileId === tileId);
    if (gIdx < 0) return;
    const gObj = ms.mapGods[gIdx];
    const god = GODS[gObj.id];
    monopolySync.update((d) => {
      d.mapGods.splice(gIdx, 1);
      if (who === 'player') {
        d.playerGod = { id: gObj.id, turns: 3 };
        d.povertyGod = gObj.id === 'poverty';
      } else {
        d.aiGod = { id: gObj.id, turns: 3 };
      }
    });
    if (god.good) audio.kyuin();
    else audio.povertyHaunt();
    showBanner(`${god.icon} ${god.name}附身！`, `${who === 'player' ? esc(getPlayerProfile().nickname) : getAiProf().name}：${god.quote}`, god.color);
  }

  function applyStartOfTurnGod(who) {
    const ms = getState();
    const gObj = who === 'player' ? ms.playerGod : ms.aiGod;
    if (!gObj) return;
    if (gObj.id === 'poverty') {
      const steal = 80 + Math.floor(Math.random() * 71);
      if (who === 'player') {
        const paid = wallet.forceDebit(steal);
        monopolySync.update((d) => { d.povertyStealTotal += paid; });
        audio.povertyHaunt();
        showToast(`👻 窮神偷扣了 $${paid} 籌碼…`, 'error');
      } else {
        monopolySync.update((d) => { d.aiCash = Math.max(0, d.aiCash - steal); });
        showToast(`👻 窮神偷扣了對手 $${steal} 籌碼！`, 'info');
      }
    } else if (gObj.id === 'fortune') {
      if (giveCard(who, randomCardId()) && who === 'player') {
        audio.chip();
        showToast('🍀 福神庇佑！獲得 1 張免費道具卡！', 'gold');
      }
    }
  }

  function tickGodTurns(who) {
    monopolySync.update((d) => {
      const key = who === 'player' ? 'playerGod' : 'aiGod';
      if (d[key]) {
        d[key].turns -= 1;
        if (d[key].turns <= 0) {
          d[key] = null;
          if (who === 'player') d.povertyGod = false;
        }
      }
    });
  }

  function triggerBadLuckDowngrade(who) {
    const ms = getState();
    const owned = Object.entries(ms.properties).filter(([, p]) => p.owner === who && p.level > 1);
    if (owned.length > 0) {
      const [tid] = owned[Math.floor(Math.random() * owned.length)];
      monopolySync.update((d) => { d.properties[tid].level -= 1; });
      showToast(`🌩️ 衰神作祟！【${TILES[tid].name}】被降級 1 層！`, 'error');
    } else if (who === 'player') {
      wallet.forceDebit(260);
      showToast('🌩️ 衰神作祟！修繕損失 -$260 籌碼！', 'error');
    }
  }

  function launchDuel(who, pos, afterDuel) {
    if (!alive || duelCtrl) return;
    const tile = TILES[pos];
    if (!tile) {
      afterDuel?.();
      return;
    }
    busy = true;
    syncUI();
    duelCtrl = openEncounterDuel({
      tile,
      challenger: who,
      modalLayer,
      renderer,
      showBanner,
      syncUI,
      onDone({ skipTileAfter } = {}) {
        duelCtrl = null;
        if (!alive) return;
        if (triggerAiBankruptcyIfNeeded()) return;
        syncUI();
        if (skipTileAfter) {
          if (who === 'player') {
            endPlayerTurn();
          } else {
            tickGodTurns('ai');
            monopolySync.update((d) => {
              if (d.duelShield > 0) d.duelShield -= 1;
              d.turn = 'player';
              d.round += 1;
            });
            spawnGodsIfNeeded();
            applyStartOfTurnGod('player');
            advanceStockRound();
            busy = false;
            syncUI();
          }
          return;
        }
        afterDuel?.();
      }
    });
  }

  function openDuelRuleModal() {
    const ms = getState();
    const isPassBy = Boolean(ms.passByDuel);
    openModal(`
      <div class="m25-m-title">⚔️ 冤家路窄・對賭規則</div>
      <div class="m25-m-body">
        當你與 <b>${getAiProf().name}</b> 相遇時，立刻開啟紫金對賭擂台（籌碼／搶地產／互塞神明）！<br/>
        目前連勝：<b>🔥 ${ms.playerDuelStreak} 連勝</b>（2 連勝起獎金 ×1.5）<br/>
        免對賭盾：<b>${ms.duelShield > 0 ? '🛡️ 生效中（1 回合保護）' : '無'}</b>
      </div>
      <div class="m25-m-actions" style="flex-direction:column;">
        <button type="button" class="${!isPassBy ? 'btn-gold' : 'btn-dark'}" id="m25-dr-exact">
          ${!isPassBy ? '✅ ' : ''}🎯 僅同格必觸發（預設）
        </button>
        <button type="button" class="${isPassBy ? 'btn-gold' : 'btn-dark'}" id="m25-dr-pass">
          ${isPassBy ? '✅ ' : ''}⚡ 擦身而過詢問對賭（更刺激！）
        </button>
        <button type="button" class="btn-dark" id="m25-dr-close">關閉</button>
      </div>
    `, (el) => {
      el.querySelector('#m25-dr-exact').addEventListener('click', () => {
        audio.btn();
        monopolySync.update((d) => { d.passByDuel = false; });
        showToast('對賭規則：僅同格必觸發', 'info');
        closeModal();
        syncUI();
      });
      el.querySelector('#m25-dr-pass').addEventListener('click', () => {
        audio.chip();
        monopolySync.update((d) => { d.passByDuel = true; });
        showToast('對賭規則：擦身而過詢問對賭！', 'gold');
        closeModal();
        syncUI();
      });
      el.querySelector('#m25-dr-close').addEventListener('click', () => {
        audio.btn();
        closeModal();
        syncUI();
      });
    });
  }

  function askPassByDuel(tile) {
    return new Promise((resolve) => {
      openModal(`
        <div class="m25-m-title">⚔️ 擦身而過！</div>
        <div class="m25-m-body">在 <b>【${tile.name}】</b> 與${getAiProf().name}擦身而過！<br/>是否立即停步發起「冤家路窄」對賭？</div>
        <div class="m25-m-actions">
          <button type="button" class="btn-gold" id="m25-pb-yes">⚔️ 立即開賭</button>
          <button type="button" class="btn-dark" id="m25-pb-no">🏃 繼續移動</button>
        </div>
      `, (el) => {
        el.querySelector('#m25-pb-yes').addEventListener('click', () => {
          audio.duelDrum();
          closeModal();
          resolve(true);
        });
        el.querySelector('#m25-pb-no').addEventListener('click', () => {
          audio.btn();
          closeModal();
          resolve(false);
        });
      });
    });
  }

  function endPlayerTurn() {
    if (!alive) return;
    tickGodTurns('player');
    const next = nextActiveTurnAfter('player');
    monopolySync.update((d) => {
      if (d.doubleIncomeTurns > 0) d.doubleIncomeTurns = Math.max(0, d.doubleIncomeTurns - 1);
      if (d.duelShield > 0) d.duelShield = Math.max(0, d.duelShield - 1);
      d.turn = next;
    });
    if (next === 'player') {
      busy = false;
      syncUI();
      return;
    }
    busy = true;
    syncUI();
    timers.setTimeout(() => runAiTurn(next), 600);
  }

  async function hopMove(who, steps) {
    const isP = who === 'player';
    let pos = isP ? getState().playerPos : (getAiSlot(who)?.pos ?? getState().aiPos);
    renderer.focusTile(pos, 0.92);

    for (let s = 0; s < steps; s += 1) {
      if (!alive) return;
      const next = (pos + 1) % TILES.length;
      audio.trainStep(s);
      await renderer.animatePawnHop(who, pos, next, 180);
      pos = next;
      monopolySync.update((d) => {
        if (isP) d.playerPos = pos;
        else {
          const slot = (d.ais || []).find((a) => a.slotId === who);
          if (slot) slot.pos = pos;
          else d.aiPos = pos;
        }
      });

      // 經過起點
      if (pos === 0) {
        const mult = (isP && getState().doubleIncomeTurns > 0 ? 2 : 1) * (isP && getState().playerGod?.id === 'wealth' ? 2 : 1);
        const bonus = PASS_START_BONUS * mult;
        if (isP) {
          wallet.credit(bonus);
          audio.win();
          showToast(`🏁 經過台北 101 起點！+${fmt(bonus)} 籌碼`, 'gold');
        } else {
          monopolySync.update((d) => {
            const slot = (d.ais || []).find((a) => a.slotId === who);
            if (slot) slot.cash += PASS_START_BONUS;
          });
        }
      }

      // 經過神明立即附身
      checkPassGod(who, pos);

      // 經過台北 101 / 新竹證交所 / 新營期貨廳顯示股市快訊
      if (who === 'player' && (pos === 0 || pos === 3 || pos === 10)) {
        if (pos === 3) {
          stockMarket.addCatalyst('2330', 0.035, '📈 經過新竹證交所！下盤【護國晶圓】波動升溫！');
          showToast('📈 經過新竹證交所！下盤【護國晶圓】波動升溫', 'info');
        } else if (pos === 10) {
          showToast('📈 經過新營期貨廳！留意 2x/5x 合約維持率', 'info');
        } else {
          showToast(`📈 證券行快訊：${stockMarket.getState().news}`, 'info');
        }
      }

      // 玩家抵達目的地
      if (who === 'player' && pos === getState().destinationId) {
        const ms = getState();
        const dt = TILES[pos];
        const mult = (ms.doubleIncomeTurns > 0 ? 2 : 1) * (ms.playerGod?.id === 'wealth' ? 2 : 1);
        const reward = calcDestinationReward(ms) * mult;
        wallet.credit(reward);
        recordGameRound({
          gameId: 'monopoly25d',
          mode: '單人',
          bet: 0,
          payout: reward,
          net: reward,
          resultBadge: `🎯 抵達【${dt.name}】`,
          detailText: `環島目的地獎金 +$${fmt(reward)}${mult > 1 ? `（×${mult} 倍加成）` : ''}`,
          isWin: true,
          isBigWin: reward >= 1000
        });
        monopolySync.update((d) => {
          d.destinationStreak += 1;
          if (d.playerGod?.id === 'poverty') d.playerGod = null;
          d.povertyGod = false;
          d.povertyStealTotal = 0;
          d.destinationId = pickNextDestination(pos);
          d.log = `🎯 抵達目的地【${dt.name}】！獲得 +${fmt(reward)} 籌碼！`;
        });
        audio.destinationFanfare();
        fx.goldenRain(28);
        showBanner('🎯 抵達目的地！', `${dt.name} · +$${fmt(reward)}`, '#38bdf8');
      }

      // 撞上施工路障強制攔停
      if (getState().roadblocks[pos]) {
        monopolySync.update((d) => { delete d.roadblocks[pos]; });
        audio.mechStop(2);
        showBanner('🚧 撞上路障！', `${who === 'player' ? esc(getPlayerProfile().nickname) : getAiProf().name}被迫停在【${TILES[pos].name}】`, '#facc15');
        break;
      }

      // 可選規則：擦身而過詢問是否發起對賭（僅中途經過且無免對賭盾時觸發）
      if (s < steps - 1 && getState().passByDuel && getState().duelShield <= 0) {
        const oppPos = who === 'player' ? getState().aiPos : getState().playerPos;
        if (pos === oppPos) {
          if (who === 'player') {
            const accept = await askPassByDuel(TILES[pos]);
            if (!alive) return;
            if (accept) {
              launchDuel('player', pos, () => resolveLanding('player', false, true));
              return;
            }
          } else if (Math.random() < 0.45) {
            launchDuel('ai', pos, () => resolveLanding('ai', false, true));
            return;
          }
        }
      }
      syncUI();
    }

    resolveLanding(who);
  }

  function resolveLanding(who, fromTransfer = false, skipDuel = false) {
    const ms = getState();
    const pos = who === 'player' ? ms.playerPos : ms.aiPos;
    const tile = TILES[pos];
    const godId = (who === 'player' ? ms.playerGod?.id : ms.aiGod?.id) || null;

    // ⚔️ 同格必觸發相遇對賭（含一般擲骰、遙控骰子、路障攔停、高鐵／雪隧傳送）
    if (!skipDuel && ms.duelShield <= 0 && ms.playerPos === ms.aiPos) {
      launchDuel(who, pos, () => resolveLanding(who, fromTransfer, true));
      return;
    }

    if (who === 'player') {
      // 台北起點 (0)：國5雪隧 + 高鐵站 + 起點紅利
      if (!fromTransfer && tile.id === 0) {
        const tunnelDst = TUNNEL_PAIR[0];
        openModal(`
          <div class="m25-m-title">🏙️ 台北樞紐（國1 / 國5 / 高鐵）</div>
          <div class="m25-m-body">選擇快速通行路線，或直接領取台北起點紅利 <b>+$500</b>：</div>
          <div class="m25-m-actions" style="flex-direction:column;">
            <button type="button" class="btn-emerald" id="m25-tunnel-go" ${wallet.canAfford(TUNNEL_TOLL) ? '' : 'disabled'}>🛣️ 走國5雪隧直達【${TILES[tunnelDst].name}】（-$${TUNNEL_TOLL}）</button>
            ${HSR_IDS.filter((id) => id !== pos).map((id) => `
              <button type="button" class="btn-dark" data-hsr="${id}" ${wallet.canAfford(250) ? '' : 'disabled'}>🚄 搭高鐵至【${TILES[id].name}】（-$250）</button>
            `).join('')}
            <button type="button" class="btn-gold" id="m25-hsr-bonus">💰 領台北紅利 +$500</button>
          </div>
        `, (el) => {
          el.querySelector('#m25-tunnel-go').addEventListener('click', () => {
            if (!wallet.debit(TUNNEL_TOLL, false)) return;
            monopolySync.update((d) => { d.playerPos = tunnelDst; });
            stockMarket.addCatalyst('8888', 0.045, '🚄 利多：國5雪隧車流創新高，【環島高鐵】運量飆升！');
            audio.kyuin();
            closeModal();
            renderer.focusTile(tunnelDst, 0.95);
            showBanner('🛣️ 穿越雪山隧道！', `直達【${TILES[tunnelDst].name}】`, '#fde047');
            resolveLanding('player', true);
          });
          el.querySelectorAll('[data-hsr]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const dst = Number(btn.dataset.hsr);
              if (!wallet.debit(250, false)) return;
              monopolySync.update((d) => { d.playerPos = dst; });
              stockMarket.addCatalyst('8888', 0.045, '🚄 利多：高鐵班班客滿，【環島高鐵】受惠看漲！');
              audio.kyuin();
              closeModal();
              renderer.focusTile(dst, 0.95);
              showBanner('🚄 高鐵飆速直達！', TILES[dst].name, '#38bdf8');
              resolveLanding('player', true);
            });
          });
          el.querySelector('#m25-hsr-bonus').addEventListener('click', () => {
            wallet.credit(500);
            audio.win();
            closeModal();
            endPlayerTurn();
          });
        });
        return;
      }

      // 其他高鐵車站彩蛋
      if (!fromTransfer && tile.hsr && pos !== 0) {
        openModal(`
          <div class="m25-m-title">🚄 台灣高鐵・${tile.name}站</div>
          <div class="m25-m-body">可付 <b>$250</b> 直達其他高鐵站，或領取 <b>$600</b> 觀光獎金：</div>
          <div class="m25-m-actions" style="flex-direction:column;">
            ${HSR_IDS.filter((id) => id !== pos).map((id) => `
              <button type="button" class="btn-dark" data-hsr="${id}" ${wallet.canAfford(250) ? '' : 'disabled'}>🚄 搭至【${TILES[id].name}】（-$250）</button>
            `).join('')}
            <button type="button" class="btn-gold" id="m25-hsr-bonus">💰 領觀光獎金 +$600</button>
          </div>
        `, (el) => {
          el.querySelectorAll('[data-hsr]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const dst = Number(btn.dataset.hsr);
              if (!wallet.debit(250, false)) return;
              monopolySync.update((d) => { d.playerPos = dst; });
              audio.kyuin();
              closeModal();
              renderer.focusTile(dst, 0.95);
              showBanner('🚄 高鐵飆速直達！', TILES[dst].name, '#38bdf8');
              resolveLanding('player', true);
            });
          });
          el.querySelector('#m25-hsr-bonus').addEventListener('click', () => {
            wallet.credit(600);
            audio.win();
            closeModal();
            endPlayerTurn();
          });
        });
        return;
      }

      if (tile.type === 'start' || tile.type === 'bonus') {
        const gain = tile.type === 'bonus' ? 800 : 500;
        wallet.credit(gain);
        audio.win();
        fx.coinBurst(16);
        showToast(`${tile.icon} ${tile.name}紅利！+${fmt(gain)} 籌碼`, 'gold');
        endPlayerTurn();
        return;
      }

      if (tile.type === 'card') {
        const isBad = godId === 'badluck' || Math.random() < 0.35;
        if (isBad) {
          const ev = FATE_BAD[Math.floor(Math.random() * FATE_BAD.length)];
          wallet.forceDebit(Math.abs(ev.delta));
          audio.lose();
          showToast(`❓ ${ev.text}`, 'error');
          if (godId === 'badluck') triggerBadLuckDowngrade('player');
        } else {
          const ev = FATE_GOOD[Math.floor(Math.random() * FATE_GOOD.length)];
          if (ev.giveCard) giveCard('player', randomCardId());
          else if (ev.shield) monopolySync.update((d) => { d.playerShields += ev.shield; });
          else wallet.credit(ev.delta);
          audio.win();
          fx.coinBurst(12);
          showToast(`❓ ${ev.text}`, 'gold');
        }
        endPlayerTurn();
        return;
      }

      if (tile.type === 'stock') {
        audio.exchangeBell();
        const perk = stockMarket.rollExchangePerk(tile);
        showBanner(`🏛️ ${tile.subName || '證券交易所'}！`, perk.title, '#fde047');
        timers.setTimeout(() => {
          if (alive) openStockOverlay({ exchangePerk: perk, endTurnOnClose: true });
        }, 480);
        return;
      }

      if (tile.type === 'cardshop') {
        openCardShop(true);
        return;
      }

      if (tile.type === 'casino') {
        if (godId === 'badluck') {
          audio.lose();
          triggerBadLuckDowngrade('player');
          showToast('🌩️ 衰神附身，賭場挑戰直接落空！', 'error');
          endPlayerTurn();
          return;
        }
        const canTunnel = !fromTransfer && tile.tunnel && TUNNEL_PAIR[pos] !== undefined;
        const tunnelDst = canTunnel ? TUNNEL_PAIR[pos] : -1;
        openModal(`
          <div class="m25-m-title">🎰 ${tile.name}・賭場挑戰</div>
          <div class="m25-m-body">免費猜大小：勝出拿 <b>+$1,200</b> 籌碼＋<b>免單盾 ×1</b>！${canTunnel ? `<br/>或直接走國5雪隧直達【${TILES[tunnelDst].name}】！` : ''}</div>
          <div class="m25-m-actions" style="${canTunnel ? 'flex-direction:column;' : ''}">
            <button type="button" class="btn-gold" id="m25-c-hi">猜大 (8-13)</button>
            <button type="button" class="btn-emerald" id="m25-c-lo">猜小 (1-6)</button>
            ${canTunnel ? `<button type="button" class="btn-dark" id="m25-c-tunnel" ${wallet.canAfford(TUNNEL_TOLL) ? '' : 'disabled'}>🛣️ 走國5雪隧直達【${TILES[tunnelDst].name}】（-$${TUNNEL_TOLL}）</button>` : ''}
          </div>
        `, (el) => {
          const run = (hi) => {
            const n = 1 + Math.floor(Math.random() * 13);
            const win = (hi && n >= 8) || (!hi && n <= 6);
            if (win) {
              const r = ms.doubleIncomeTurns > 0 ? 2400 : 1200;
              wallet.credit(r);
              monopolySync.update((d) => { d.playerShields += 1; });
              audio.bigWin();
              fx.coinBurst(18);
              showToast(`開出 ${n}！勝出 +$${fmt(r)} ＋ 免單盾！`, 'gold');
            } else {
              audio.lose();
              showToast(`開出 ${n}！可惜落空。`, 'info');
            }
            closeModal();
            endPlayerTurn();
          };
          el.querySelector('#m25-c-hi').addEventListener('click', () => run(true));
          el.querySelector('#m25-c-lo').addEventListener('click', () => run(false));
          el.querySelector('#m25-c-tunnel')?.addEventListener('click', () => {
            if (!wallet.debit(TUNNEL_TOLL, false)) return;
            monopolySync.update((d) => { d.playerPos = tunnelDst; });
            audio.kyuin();
            closeModal();
            renderer.focusTile(tunnelDst, 0.95);
            showBanner('🛣️ 穿越雪山隧道！', `直達【${TILES[tunnelDst].name}】`, '#fde047');
            resolveLanding('player', true);
          });
        });
        return;
      }

      if (tile.type === 'prop') {
        const prop = ms.properties[tile.id];
        if (!prop) {
          if (godId === 'fortune') {
            monopolySync.update((d) => { d.properties[tile.id] = { owner: 'player', level: 1 }; });
            renderer.triggerBuildPop(tile.id);
            audio.win();
            showBanner('🍀 福神免費蓋屋！', `獲得【${tile.name}】`, '#34d399');
            endPlayerTurn();
            return;
          }
          openModal(`
            <div class="m25-m-title">${tile.icon} 買下【${tile.name}】？</div>
            <div class="m25-m-body">價格：<b class="gold-txt">$${fmt(tile.price)}</b> ｜ 過路費：<b>$${fmt(tile.rent)}</b></div>
            <div class="m25-m-actions">
              <button type="button" class="btn-dark" id="m25-b-no">略過</button>
              <button type="button" class="btn-gold" id="m25-b-ok" ${wallet.canAfford(tile.price) ? '' : 'disabled'}>買下</button>
            </div>
          `, (el) => {
            el.querySelector('#m25-b-no').addEventListener('click', () => { closeModal(); endPlayerTurn(); });
            el.querySelector('#m25-b-ok').addEventListener('click', () => {
              if (wallet.debit(tile.price, false)) {
                monopolySync.update((d) => { d.properties[tile.id] = { owner: 'player', level: 1 }; });
                if (tile.id === 3) {
                  stockMarket.addCatalyst('2330', 0.06, '🔥 快訊：新竹科園擴廠加速，【護國晶圓】買盤湧入！');
                }
                renderer.triggerBuildPop(tile.id);
                audio.win();
                fx.coinBurst(14);
              }
              closeModal();
              endPlayerTurn();
            });
          });
          return;
        }
        if (prop.owner === 'player') {
          if (prop.level < 3) {
            const cost = upgradeCost(tile);
            if (godId === 'fortune') {
              monopolySync.update((d) => { d.properties[tile.id].level += 1; });
              renderer.triggerBuildPop(tile.id);
              audio.win();
              showBanner('🍀 福神免費升級！', `【${tile.name}】→ ${BUILDING_TIERS[prop.level + 1]}`, '#34d399');
              endPlayerTurn();
              return;
            }
            openModal(`
              <div class="m25-m-title">⬆️ 升級【${tile.name}】</div>
              <div class="m25-m-body">${BUILDING_TIERS[prop.level]} → <b class="gold-txt">${BUILDING_TIERS[prop.level + 1]}</b><br>費用：<b>$${fmt(cost)}</b></div>
              <div class="m25-m-actions">
                <button type="button" class="btn-dark" id="m25-u-no">暫不</button>
                <button type="button" class="btn-emerald" id="m25-u-ok" ${wallet.canAfford(cost) ? '' : 'disabled'}>升級</button>
              </div>
            `, (el) => {
              el.querySelector('#m25-u-no').addEventListener('click', () => { closeModal(); endPlayerTurn(); });
              el.querySelector('#m25-u-ok').addEventListener('click', () => {
                if (wallet.debit(cost, false)) {
                  monopolySync.update((d) => { d.properties[tile.id].level += 1; });
                  renderer.triggerBuildPop(tile.id);
                  audio.win();
                }
                closeModal();
                endPlayerTurn();
              });
            });
            return;
          }
          endPlayerTurn();
          return;
        }

        // 對手地產：神明判定 → 道具卡 → 護盾 → 賭一把抵過路費
        if (godId === 'wealth') {
          showBanner('💰 大財神護體！', `免付【${tile.name}】過路費`, '#facc15');
          audio.shield();
          endPlayerTurn();
          return;
        }
        if (godId === 'land') {
          if (prop.level < 3) {
            monopolySync.update((d) => { d.properties[tile.id].owner = 'player'; });
            renderer.triggerBuildPop(tile.id);
            audio.kyuin();
            showBanner('⛰️ 土地公顯靈！', `免費徵收【${tile.name}】！`, '#38bdf8');
          } else {
            showBanner('⛰️ 土地公庇佑！', `地標免付過路費`, '#38bdf8');
          }
          endPlayerTurn();
          return;
        }

        const baseToll = propRent(tile, prop);
        const toll = godId === 'poverty' ? Math.round(baseToll * 1.5) : baseToll;
        const freeIdx = ms.playerCards.indexOf('free');
        const buyIdx = ms.playerCards.indexOf('buy');

        openModal(`
          <div class="m25-m-title">💸 踩到對手的【${tile.name}】</div>
          <div class="m25-m-body">應付過路費：<b class="gold-txt">$${fmt(toll)}</b>${godId === 'poverty' ? '（👻窮神 ×1.5）' : ''}</div>
          <div class="m25-m-actions" style="flex-direction:column;">
            ${freeIdx >= 0 ? `<button type="button" class="btn-emerald" id="m25-pay-free">🎟️ 使用免費卡（0 元）</button>` : ''}
            ${ms.playerShields > 0 ? `<button type="button" class="btn-emerald" id="m25-pay-shield">🛡️ 使用免單盾（剩 ${ms.playerShields}）</button>` : ''}
            ${buyIdx >= 0 ? `<button type="button" class="btn-gold" id="m25-pay-buy" ${wallet.canAfford(tile.price) ? '' : 'disabled'}>🏠 購地卡強買（$${fmt(tile.price)}）</button>` : ''}
            <button type="button" class="btn-gold" id="m25-pay-duel">🃏 賭一把抵過路費</button>
            <button type="button" class="btn-crimson" id="m25-pay-cash">直接付 $${fmt(toll)}</button>
          </div>
        `, (el) => {
          el.querySelector('#m25-pay-free')?.addEventListener('click', () => {
            consumeCard('player', freeIdx);
            audio.shield();
            showToast('🎟️ 免費卡生效！免付過路費！', 'gold');
            closeModal();
            endPlayerTurn();
          });
          el.querySelector('#m25-pay-shield')?.addEventListener('click', () => {
            monopolySync.update((d) => { d.playerShields -= 1; });
            audio.shield();
            closeModal();
            endPlayerTurn();
          });
          el.querySelector('#m25-pay-buy')?.addEventListener('click', () => {
            if (!wallet.debit(tile.price, false)) return;
            consumeCard('player', buyIdx);
            monopolySync.update((d) => { d.properties[tile.id].owner = 'player'; });
            renderer.triggerBuildPop(tile.id);
            audio.kyuin();
            showBanner('🏠 強勢購地！', `買下【${tile.name}】`, '#fde047');
            closeModal();
            endPlayerTurn();
          });
          el.querySelector('#m25-pay-duel').addEventListener('click', () => {
            const p = 1 + Math.floor(Math.random() * 13);
            const a = 1 + Math.floor(Math.random() * 13);
            if (p >= a) {
              audio.kyuin();
              showBanner('🃏 賭贏免單！', `${p} 點 VS ${a} 點`, '#34d399');
              recordGameRound({
                gameId: 'monopoly25d',
                mode: '單人',
                bet: toll,
                payout: toll,
                net: 0,
                resultBadge: '🃏 賭一把免單!',
                detailText: `【${tile.name}】比大小 ${p} 點勝 ${a} 點，免付過路費 $${fmt(toll)}`,
                isWin: true
              });
            } else {
              const fine = Math.round(toll * 1.5);
              const paid = wallet.forceDebit(fine);
              monopolySync.update((d) => {
                const slot = (d.ais || []).find((a) => a.slotId === prop.owner);
                if (slot) slot.cash += paid;
                else d.aiCash += paid;
              });
              flashChipDelta(prop.owner, paid);
              audio.lose();
              showBanner('💥 賭輸付 1.5×', `${p} VS ${a} · -$${fmt(paid)}`, '#f43f5e');
              recordGameRound({
                gameId: 'monopoly25d',
                mode: '單人',
                bet: paid,
                payout: 0,
                net: -paid,
                resultBadge: '💥 賭一把落敗 1.5×',
                detailText: `【${tile.name}】比大小 ${p} 點敗於 ${a} 點，賠償 $${fmt(paid)}`,
                isWin: false
              });
            }
            closeModal();
            endPlayerTurn();
          });
          el.querySelector('#m25-pay-cash').addEventListener('click', () => {
            const paid = wallet.forceDebit(toll);
            monopolySync.update((d) => {
              const slot = (d.ais || []).find((a) => a.slotId === prop.owner);
              if (slot) slot.cash += paid;
              else d.aiCash += paid;
            });
            flashChipDelta(prop.owner, paid);
            audio.lose();
            closeModal();
            endPlayerTurn();
          });
        });
      }
      return;
    }

    // 多 AI 落點結算（who 為 'ai0' | 'ai1' | 'ai2'）
    const curSlotId = who === 'ai' ? 'ai0' : who;
    const curAi = getAiSlot(curSlotId);
    if (curAi && !curAi.bankrupt) {
      const aTile = TILES[curAi.pos];
      if (aTile.type === 'stock') {
        const note = stockMarket.runAiExchangeVisit(ms);
        showToast(note, 'info');
      } else if (aTile.type === 'prop') {
        const prop = ms.properties[aTile.id];
        if (!prop && curAi.cash >= aTile.price) {
          monopolySync.update((d) => {
            const s = (d.ais || []).find((a) => a.slotId === curSlotId);
            if (!s) return;
            s.cash = Math.max(0, s.cash - aTile.price);
            d.properties[aTile.id] = { owner: curSlotId, level: 1 };
          });
          renderer.triggerBuildPop(aTile.id);
          showToast(`${curAi.icon} ${curAi.name}買下【${aTile.name}】`, 'info');
        } else if (prop && prop.owner === curSlotId && prop.level < 3 && curAi.cash >= upgradeCost(aTile)) {
          monopolySync.update((d) => {
            const s = (d.ais || []).find((a) => a.slotId === curSlotId);
            if (!s) return;
            s.cash = Math.max(0, s.cash - upgradeCost(aTile));
            d.properties[aTile.id].level += 1;
          });
          renderer.triggerBuildPop(aTile.id);
        } else if (prop && prop.owner === 'player') {
          const rentMult = (ms.playerGod?.id === 'wealth' ? 2 : 1) * (ms.doubleIncomeTurns > 0 ? 2 : 1);
          const toll = propRent(aTile, prop) * rentMult;
          const paid = Math.min(curAi.cash, toll);
          monopolySync.update((d) => {
            const s = (d.ais || []).find((a) => a.slotId === curSlotId);
            if (s) s.cash = Math.max(0, s.cash - paid);
          });
          wallet.credit(paid);
          flashChipDelta('player', paid);
          flashChipDelta(curSlotId, -paid);
          audio.win();
          fx.coinBurst(16);
          showToast(`💰 收租 +$${fmt(paid)}（${curAi.name}踩到${aTile.name}${paid < toll ? '・已榨乾' : ''}）`, 'gold');
          if (triggerAiBankruptcyIfNeeded()) return;
        } else if (prop && prop.owner !== curSlotId) {
          // AI 互踩過路費
          const toll = propRent(aTile, prop);
          const paid = Math.min(curAi.cash, toll);
          monopolySync.update((d) => {
            const payer = (d.ais || []).find((a) => a.slotId === curSlotId);
            const owner = (d.ais || []).find((a) => a.slotId === prop.owner);
            if (payer) payer.cash = Math.max(0, payer.cash - paid);
            if (owner) owner.cash += paid;
          });
          flashChipDelta(curSlotId, -paid);
          flashChipDelta(prop.owner, paid);
          if (triggerAiBankruptcyIfNeeded()) return;
        }
      }
    }

    tickGodTurns('ai');
    const nextActor = nextActiveTurnAfter(curSlotId);
    monopolySync.update((d) => {
      if (nextActor === 'player') {
        if (d.duelShield > 0) d.duelShield = Math.max(0, d.duelShield - 1);
        d.round += 1;
      }
      d.turn = nextActor;
    });

    if (nextActor === 'player') {
      spawnGodsIfNeeded();
      applyStartOfTurnGod('player');
      advanceStockRound();
      busy = false;
      syncUI();
    } else {
      syncUI();
      timers.setTimeout(() => runAiTurn(nextActor), 560);
    }
  }

  function movePlayerTurn(forcedSteps = null) {
    if (busy || getState().turn !== 'player') return;
    clearRoadblockMode();
    busy = true;
    syncUI();
    let steps = forcedSteps;
    if (steps === null) {
      if (getState().playerTurtle > 0) {
        steps = 1;
        monopolySync.update((d) => { d.playerTurtle = Math.max(0, d.playerTurtle - 1); });
      } else {
        steps = 1 + Math.floor(Math.random() * 6);
      }
      playTransientDiceOverlay(hostEl, [steps], { scene: 'felt' });
      audio.diceHit({ material: 'felt', speed: 0.8 });
      showBanner(`${DICE_FACES[steps]} 擲出 ${steps} 點`, '出發！', '#fde047');
    }
    monopolySync.update((d) => { d.lastDice = steps; });
    timers.setTimeout(() => hopMove('player', steps), 780);
  }

  function runAiTurn(slotId = 'ai0') {
    if (!alive) return;
    const ai = getAiSlot(slotId);
    if (!ai || ai.bankrupt) {
      const next = nextActiveTurnAfter(slotId);
      monopolySync.update((d) => { d.turn = next; });
      if (next === 'player') { busy = false; syncUI(); }
      else timers.setTimeout(() => runAiTurn(next), 320);
      return;
    }
    if (slotId === 'ai0') {
      applyStartOfTurnGod('ai');
      if (triggerAiBankruptcyIfNeeded()) return;
    }
    let steps = 1 + Math.floor(Math.random() * 6);
    if (ai.turtle > 0) {
      steps = 1;
      monopolySync.update((d) => {
        const s = (d.ais || []).find((a) => a.slotId === slotId);
        if (s) s.turtle = Math.max(0, s.turtle - 1);
      });
    }
    hopMove(slotId, steps);
  }

  // 事件綁定
  hostEl.querySelector('#m25-back-btn').addEventListener('click', () => {
    audio.btn();
    onExit();
  });
  hostEl.querySelector('#m25-focus-me').addEventListener('click', () => {
    audio.btn();
    renderer.focusTile(getState().playerPos, 0.95);
  });
  hostEl.querySelector('#m25-overview').addEventListener('click', () => {
    audio.btn();
    renderer.focusOverview();
  });
  hostEl.querySelector('#m25-shop-btn').addEventListener('click', () => {
    audio.btn();
    openCardShop(false);
  });
  hostEl.querySelector('#m25-hist-btn')?.addEventListener('click', () => {
    audio.btn();
    openGameHistoryModal(document.querySelector('#standalone-monopoly-root') || document.querySelector('#app-shell') || root, { gameId: 'monopoly25d' });
  });
  hostEl.querySelector('#m25-reset-btn').addEventListener('click', () => {
    audio.btn();
    openNewGameSetupModal();
  });
  stockBtn?.addEventListener('click', () => openStockOverlay());
  chipPEl?.addEventListener('click', () => {
    if (busy || duelCtrl || stockCtrl) return;
    audio.btn();
    openProfileModal(root);
  });
  duelRuleBtn?.addEventListener('click', () => {
    if (busy || duelCtrl || modalEl || stockCtrl) return;
    audio.btn();
    openDuelRuleModal();
  });
  hostEl.querySelector('#m25-zoom-in').addEventListener('click', () => renderer.zoomBy(1.2));
  hostEl.querySelector('#m25-zoom-out').addEventListener('click', () => renderer.zoomBy(0.84));
  hostEl.querySelector('#m25-mode-cancel').addEventListener('click', () => {
    clearRoadblockMode();
    syncUI();
  });
  tickerEl.addEventListener('click', () => {
    if (tickerMode === 'stock') openStockOverlay();
    else if (lastTickerTileId >= 0) renderer.focusTile(lastTickerTileId, 1.0);
  });
  rollBtn.addEventListener('click', () => movePlayerTurn(null));
  freeBtn.addEventListener('click', () => {
    const ms = getState();
    if (busy || ms.turn !== 'player' || ms.freeDiceTickets <= 0) return;
    monopolySync.update((d) => {
      d.freeDiceTickets -= 1;
      d.doubleIncomeTurns += 2;
    });
    audio.kyuin();
    showToast('🎟️ 使用推幣機免費幸運骰！開啟 2 回合 2× 收益！', 'gold');
    movePlayerTurn(null);
  });

  const unsubMono = monopolySync.subscribe(() => syncUI());
  const unsubWallet = wallet.subscribe(() => syncUI());
  const unsubStock = stockMarket.subscribe(() => syncUI());
  const unsubOnline = onlineService.subscribe(() => syncUI());

  syncUI();
  renderer.focusOverview();

  return {
    unmount() {
      alive = false;
      duelCtrl?.cancel();
      duelCtrl = null;
      stockCtrl?.close();
      stockCtrl = null;
      timers.clearAll();
      unsubMono();
      unsubWallet();
      unsubStock();
      unsubOnline();
      renderer.destroy();
    }
  };
}
