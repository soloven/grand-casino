import { audio } from '../../core/audio.js';
import { STOCK_DEFS } from '../../core/stockMarket.js';
import { roomService } from '../../core/roomService.js';
import { fmt } from '../../core/ui.js';
import { recordGameRound } from '../../core/gameHistory.js';
import { openGameHistoryModal } from '../../ui/historyModal.js';

const MAX_DAYS = 10;
const TICK_SEC = 8;
const INIT_CASH = 10000;
const MIN_PRICE = 10;

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function clampLimits(prev) {
  const p = Math.max(MIN_PRICE, Math.round(prev));
  return { maxP: Math.max(p + 1, Math.round(p * 1.1)), minP: Math.max(MIN_PRICE, Math.min(p - 1, Math.round(p * 0.9))) };
}

function calcEquity(gs, uid) {
  const pf = gs.portfolios?.[uid];
  if (!pf) return INIT_CASH;
  let val = Number(pf.cash) || 0;
  Object.entries(pf.holdings || {}).forEach(([code, h]) => {
    const px = gs.stocks?.[code]?.price || 0;
    val += px * (h?.shares || 0);
  });
  Object.entries(pf.contracts || {}).forEach(([code, c]) => {
    const px = gs.stocks?.[code]?.price || 0;
    if (!c || !px) return;
    const pnl = c.side === 'long'
      ? ((px - c.entry) / c.entry) * c.margin * c.lev
      : ((c.entry - px) / c.entry) * c.margin * c.lev;
    val += Math.max(0, c.margin + pnl);
  });
  return Math.round(val);
}

export function createInitialStockPvpState(room) {
  const seats = roomService.getSeatsArray(room).filter(Boolean);
  const stocks = {};
  STOCK_DEFS.forEach((d) => {
    stocks[d.code] = {
      code: d.code,
      name: d.name,
      price: d.basePrice,
      prev: d.basePrice,
      history: [d.basePrice],
      limit: null
    };
  });
  const portfolios = {};
  seats.forEach((s) => {
    portfolios[s.uid] = {
      cash: INIT_CASH,
      holdings: {},
      contracts: {},
      specialCard: Math.random() < 0.5 ? 'red' : 'black'
    };
  });
  return {
    day: 1,
    maxDays: MAX_DAYS,
    nextTickAt: Date.now() + TICK_SEC * 1000,
    stocks,
    portfolios,
    pendingCards: [], // [{ code, type: 'red'|'black', by }]
    news: '📢 10 盤股市爭霸開盤！每人初始資金 $10,000＋1 張紅/黑卡。'
  };
}

function ensurePortfolioShape(pf) {
  if (!pf || typeof pf !== 'object') {
    return { cash: INIT_CASH, holdings: {}, contracts: {}, specialCard: null };
  }
  if (!Number.isFinite(pf.cash)) pf.cash = INIT_CASH;
  if (!pf.holdings || typeof pf.holdings !== 'object') pf.holdings = {};
  if (!pf.contracts || typeof pf.contracts !== 'object') pf.contracts = {};
  return pf;
}

export function mountStockPvp(container, { room: initRoom, myUid, onFinish, onLeave }) {
  let alive = true;
  let curRoom = initRoom;
  let selCode = STOCK_DEFS[0].code;
  let tradeMode = 1; // 1 = spot, 2 = 2x, 5 = 5x
  let tickTimer = 0;
  let hostTimer = 0;

  container.innerHTML = `<div class="pvp-stk-root" id="pvp-stk-root"></div>`;
  const root = container.querySelector('#pvp-stk-root');
  const isHost = () => curRoom.hostUid === myUid;

  const advanceMarket = async () => {
    if (!alive || !curRoom.gameState || curRoom.status !== 'playing' || !isHost()) return;
    const gs = curRoom.gameState;
    if ((gs.day || 1) >= (gs.maxDays || MAX_DAYS)) {
      const seats = roomService.getSeatsArray(curRoom).filter(Boolean);
      const rankings = seats.map((s) => {
        const eq = calcEquity(gs, s.uid);
        return {
          uid: s.uid,
          nickname: s.nickname,
          avatar: s.avatar,
          isAI: Boolean(s.isAI),
          score: eq,
          extra: `總資產 $${fmt(eq)}`
        };
      });
      const sorted = [...rankings].sort((a, b) => b.score - a.score);
      const myR = sorted.find((r) => r.uid === myUid);
      const iWon = sorted[0]?.uid === myUid;
      const ante = Number(curRoom.ante || curRoom.bet || 0);
      recordGameRound({
        gameId: 'stock_market',
        mode: '多人對戰',
        bet: ante,
        payout: iWon ? ante * seats.length : 0,
        net: iWon ? ante * (seats.length - 1) : -ante,
        resultBadge: iWon ? '🏆 股市爭霸冠軍!' : `股市第 ${sorted.findIndex((r) => r.uid === myUid) + 1} 名`,
        detailText: `房間 ${curRoom.code || ''}｜${myR?.extra || ''}｜冠軍 ${sorted[0]?.nickname || ''}`,
        isWin: iWon
      });
      onFinish(rankings);
      return;
    }

    const nextStocks = {};
    const cardEvents = [];
    const cardsByCode = {};
    (gs.pendingCards || []).forEach((c) => { cardsByCode[c.code] = c; });

    STOCK_DEFS.forEach((def) => {
      const cur = gs.stocks[def.code];
      const { maxP, minP } = clampLimits(cur.price);
      let nextP = cur.price;
      let limit = null;
      if (cardsByCode[def.code]) {
        const c = cardsByCode[def.code];
        nextP = c.type === 'red' ? maxP : minP;
        limit = c.type === 'red' ? 'up' : 'down';
        cardEvents.push(`${c.type === 'red' ? '🔴漲停' : '🟢跌停'} ${def.name}`);
      } else {
        const chg = (Math.random() * 2 - 1) * def.vol * 1.15 + def.drift;
        nextP = Math.max(MIN_PRICE, Math.round(cur.price * (1 + chg)));
        if (nextP >= maxP) { nextP = maxP; limit = 'up'; }
        else if (nextP <= minP) { nextP = minP; limit = 'down'; }
      }
      nextStocks[def.code] = {
        ...cur,
        prev: cur.price,
        price: nextP,
        limit,
        history: [...(cur.history || []), nextP].slice(-12)
      };
    });

    // 清算爆倉合約 & 驅動 AI 智慧操作
    const nextPortfolios = JSON.parse(JSON.stringify(gs.portfolios || {}));
    const seats = roomService.getSeatsArray(curRoom).filter(Boolean);
    seats.forEach((s) => {
      if (!nextPortfolios[s.uid]) return;
      const pf = ensurePortfolioShape(nextPortfolios[s.uid]);
      nextPortfolios[s.uid] = pf;
      Object.entries(pf.contracts).forEach(([code, c]) => {
        const px = nextStocks[code]?.price || 0;
        const pnl = c.side === 'long'
          ? ((px - c.entry) / c.entry) * c.margin * c.lev
          : ((c.entry - px) / c.entry) * c.margin * c.lev;
        if (c.margin + pnl <= c.margin * 0.1) {
          pf.cash += Math.max(0, Math.round(c.margin + pnl));
          delete pf.contracts[code];
        }
      });
      if (s.isAI) {
        const pick = STOCK_DEFS[Math.floor(Math.random() * STOCK_DEFS.length)].code;
        const px = nextStocks[pick].price;
        if (Math.random() < 0.55 && pf.cash >= px * 5) {
          const qty = Math.min(20, Math.floor((pf.cash * 0.45) / px));
          if (qty > 0) {
            pf.cash -= qty * px;
            if (!pf.holdings[pick]) pf.holdings[pick] = { shares: 0, avgCost: px };
            pf.holdings[pick].shares += qty;
          }
        } else {
          const h = pf.holdings[pick];
          if (h && h.shares > 0) {
            pf.cash += h.shares * px;
            delete pf.holdings[pick];
          }
        }
      }
    });

    const nextDay = (gs.day || 1) + 1;
    const news = cardEvents.length > 0
      ? `⚡ 第 ${nextDay} 盤：${cardEvents.join('、')}！`
      : `📊 第 ${nextDay} 盤收盤更新，搶抓最後波段！`;

    await roomService.updateGameState(curRoom.code, {
      ...gs,
      day: nextDay,
      nextTickAt: Date.now() + TICK_SEC * 1000,
      stocks: nextStocks,
      portfolios: nextPortfolios,
      pendingCards: [],
      news
    }, true);
  };

  const scheduleHostTick = () => {
    if (hostTimer) { window.clearTimeout(hostTimer); hostTimer = 0; }
    if (!alive || !curRoom.gameState || curRoom.status !== 'playing' || !isHost()) return;
    const rem = Math.max(300, (curRoom.gameState.nextTickAt || Date.now()) - Date.now());
    hostTimer = window.setTimeout(advanceMarket, rem);
  };

  const mutateMyPortfolio = async (fn) => {
    const gs = curRoom.gameState;
    if (!gs || curRoom.status !== 'playing') return;
    const pf = ensurePortfolioShape(JSON.parse(JSON.stringify(gs.portfolios?.[myUid] || { cash: INIT_CASH, holdings: {}, contracts: {}, specialCard: null })));
    const extraCard = fn(pf, gs);
    if (extraCard === false) return;
    const nextPortfolios = { ...(gs.portfolios || {}), [myUid]: pf };
    const nextPending = extraCard ? [...(gs.pendingCards || []), extraCard] : (gs.pendingCards || []);
    await roomService.updateGameState(curRoom.code, {
      portfolios: nextPortfolios,
      pendingCards: nextPending
    }, false);
    render();
  };

  const sparkSvg = (hist) => {
    const arr = hist && hist.length > 1 ? hist : [100, 100];
    const min = Math.min(...arr);
    const max = Math.max(...arr);
    const span = Math.max(1, max - min);
    const pts = arr.map((v, i) => `${Math.round((i / (arr.length - 1)) * 84)},${Math.round(24 - ((v - min) / span) * 20)}`).join(' ');
    const up = arr[arr.length - 1] >= arr[0];
    return `<svg viewBox="0 0 84 26" class="pvp-spark"><polyline fill="none" stroke="${up ? '#f87171' : '#34d399'}" stroke-width="2" points="${pts}"/></svg>`;
  };

  const render = () => {
    if (!root || !curRoom.gameState) return;
    const gs = curRoom.gameState;
    const pf = gs.portfolios?.[myUid] || { cash: INIT_CASH, holdings: {}, contracts: {}, specialCard: null };
    const st = gs.stocks?.[selCode];
    const seats = roomService.getSeatsArray(curRoom).filter(Boolean);
    const sorted = [...seats].sort((a, b) => calcEquity(gs, b.uid) - calcEquity(gs, a.uid));
    const remSec = Math.max(0, Math.ceil(((gs.nextTickAt || Date.now()) - Date.now()) / 1000));
    const myHold = pf.holdings?.[selCode]?.shares || 0;
    const myCon = pf.contracts?.[selCode];

    root.innerHTML = `
      <div class="pvp-bj-top">
        <span class="pvp-bj-title">📈 股市爭霸 P${gs.day}/${gs.maxDays}</span>
        <div style="display:flex;align-items:center;gap:4px;">
          <button type="button" class="gh-entry-btn" id="pvp-stk-hist-btn" aria-label="交易紀錄">📜 紀錄</button>
          <span class="pvp-turn-pill">下盤 ${remSec}s</span>
          <button type="button" class="pvp-th-exit" id="pvp-stk-exit" aria-label="退出對戰">✕</button>
        </div>
      </div>
      <div class="pvp-stk-ranks">
        ${sorted.map((s, i) => `<span class="pvp-rank-chip ${i === 0 ? 'lead' : ''} ${s.uid === myUid ? 'me' : ''}">${i === 0 ? '👑' : `${i + 1}.`}${esc(s.avatar)} $${fmt(calcEquity(gs, s.uid))}</span>`).join('')}
      </div>
      <div class="pvp-bj-log">${esc(gs.news || '')}</div>
      <div class="pvp-stk-grid">
        ${STOCK_DEFS.map((d) => {
          const item = gs.stocks[d.code];
          const diff = item.price - item.prev;
          const cls = diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat';
          return `
            <button type="button" class="pvp-stk-card ${selCode === d.code ? 'active' : ''}" data-code="${d.code}">
              <div class="pvp-sc-head"><b>${d.name}</b><small>${d.code}</small></div>
              <div class="pvp-sc-px ${cls}">$${item.price} ${item.limit === 'up' ? '🔒漲' : item.limit === 'down' ? '🔒跌' : ''}</div>
              ${sparkSvg(item.history)}
            </button>
          `;
        }).join('')}
      </div>
      <div class="pvp-stk-panel">
        <div class="pvp-sp-head">
          <span><b>${st.name}</b> $${st.price} ｜ 現金 <b>$${fmt(Math.round(pf.cash))}</b></span>
          <span>持 ${myHold}股${myCon ? ` / ${myCon.lev}x${myCon.side === 'long' ? '多' : '空'}` : ''}</span>
        </div>
        <div class="pvp-sp-modes">
          <button type="button" class="btn-dark ${tradeMode === 1 ? 'pvp-mode-on' : ''}" data-tm="1">現股 1x</button>
          <button type="button" class="btn-dark ${tradeMode === 2 ? 'pvp-mode-on' : ''}" data-tm="2">合約 2x</button>
          <button type="button" class="btn-dark ${tradeMode === 5 ? 'pvp-mode-on' : ''}" data-tm="5">合約 5x</button>
          <button type="button" class="btn-crimson" id="pvp-stk-card-btn" ${pf.specialCard ? '' : 'disabled'}>
            ${pf.specialCard === 'red' ? '🔴 紅卡漲停' : pf.specialCard === 'black' ? '🟢 黑卡跌停' : '卡已用'}
          </button>
        </div>
        <div class="pvp-sp-actions">
          ${tradeMode === 1 ? `
            <button type="button" class="btn-crimson" id="pvp-stk-buy">買進 10股 ($${fmt(st.price * 10)})</button>
            <button type="button" class="btn-emerald" id="pvp-stk-sell" ${myHold > 0 ? '' : 'disabled'}>全賣 (${myHold}股)</button>
          ` : `
            <button type="button" class="btn-crimson" id="pvp-stk-long" ${myCon ? 'disabled' : ''}>📈 開多 $1,000</button>
            <button type="button" class="btn-emerald" id="pvp-stk-short" ${myCon ? 'disabled' : ''}>📉 開空 $1,000</button>
            <button type="button" class="btn-gold" id="pvp-stk-close" ${myCon ? '' : 'disabled'}>平倉</button>
          `}
        </div>
      </div>
    `;

    root.querySelector('#pvp-stk-hist-btn')?.addEventListener('click', () => {
      audio.btn();
      openGameHistoryModal(document.querySelector('#app-shell') || root, { gameId: 'stock_market' });
    });
    root.querySelector('#pvp-stk-exit')?.addEventListener('click', () => onLeave?.());
    root.querySelectorAll('.pvp-stk-card').forEach((b) => {
      b.addEventListener('click', () => { audio.btn(); selCode = b.dataset.code; render(); });
    });
    root.querySelectorAll('[data-tm]').forEach((b) => {
      b.addEventListener('click', () => { audio.btn(); tradeMode = Number(b.dataset.tm); render(); });
    });
    root.querySelector('#pvp-stk-buy')?.addEventListener('click', () => {
      const cost = st.price * 10;
      mutateMyPortfolio((p) => {
        if (p.cash < cost) return false;
        p.cash -= cost;
        if (!p.holdings[selCode]) p.holdings[selCode] = { shares: 0, avgCost: st.price };
        p.holdings[selCode].shares += 10;
        audio.chip();
        return null;
      });
    });
    root.querySelector('#pvp-stk-sell')?.addEventListener('click', () => {
      mutateMyPortfolio((p) => {
        const h = p.holdings[selCode];
        if (!h || h.shares <= 0) return false;
        p.cash += h.shares * st.price;
        delete p.holdings[selCode];
        audio.win();
        return null;
      });
    });
    root.querySelector('#pvp-stk-long')?.addEventListener('click', () => {
      mutateMyPortfolio((p) => {
        if (p.contracts[selCode] || p.cash < 1000) return false;
        p.cash -= 1000;
        p.contracts[selCode] = { side: 'long', lev: tradeMode, margin: 1000, entry: st.price };
        audio.btn();
        return null;
      });
    });
    root.querySelector('#pvp-stk-short')?.addEventListener('click', () => {
      mutateMyPortfolio((p) => {
        if (p.contracts[selCode] || p.cash < 1000) return false;
        p.cash -= 1000;
        p.contracts[selCode] = { side: 'short', lev: tradeMode, margin: 1000, entry: st.price };
        audio.btn();
        return null;
      });
    });
    root.querySelector('#pvp-stk-close')?.addEventListener('click', () => {
      mutateMyPortfolio((p) => {
        const c = p.contracts[selCode];
        if (!c) return false;
        const pnl = c.side === 'long'
          ? ((st.price - c.entry) / c.entry) * c.margin * c.lev
          : ((c.entry - st.price) / c.entry) * c.margin * c.lev;
        p.cash += Math.max(0, Math.round(c.margin + pnl));
        delete p.contracts[selCode];
        audio.win();
        return null;
      });
    });
    root.querySelector('#pvp-stk-card-btn')?.addEventListener('click', () => {
      mutateMyPortfolio((p) => {
        if (!p.specialCard) return false;
        const cardType = p.specialCard;
        p.specialCard = null;
        audio.kyuin();
        return { code: selCode, type: cardType, by: myUid };
      });
    });
  };

  const scheduleTick = () => {
    if (!alive) return;
    render();
    tickTimer = window.setTimeout(scheduleTick, 500);
  };

  render();
  scheduleTick();
  scheduleHostTick();

  return {
    update(nextRoom) {
      if (!nextRoom) return;
      curRoom = nextRoom;
      render();
      scheduleHostTick();
    },
    unmount() {
      alive = false;
      if (tickTimer) window.clearTimeout(tickTimer);
      if (hostTimer) window.clearTimeout(hostTimer);
    }
  };
}
