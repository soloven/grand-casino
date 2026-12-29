import { wallet } from '../core/wallet.js';
import { audio } from '../core/audio.js';
import { monopolySync } from '../core/monopolySync.js';
import { stockMarket, STOCK_DEFS, STOCK_ECONOMY_CONFIG } from '../core/stockMarket.js';
import { fmt, showToast } from '../core/ui.js';
import { openGameHistoryModal } from '../ui/historyModal.js';

const LIVE_INTERVAL_MS = 6000;
const NEXT_COOLDOWN_MS = 1200;
const MARGIN_TIERS = [100, 300, 500, 1000];
const DIV_MULTS = [0.5, 1, 1.5, 2];

function formatSignPct(val) {
  const n = Number(val) || 0;
  return `${n > 0 ? '+' : ''}${n.toFixed(2)}%`;
}

function colorClass(val) {
  if (val > 0) return 'stk-up';
  if (val < 0) return 'stk-down';
  return 'stk-flat';
}

export function openStockTerminal(hostEl, { defaultLive = false, exchangePerk = null, onClose = () => {} } = {}) {
  let alive = true;
  let selectedCode = STOCK_DEFS[0].code;
  let chartMode = 'candle'; // 'candle' | 'line'
  let holderTab = 'player'; // 'player' | 'ai'
  let tradeMode = '1x';     // '1x' | '2x' | '5x'
  let selectedMargin = 300;
  let liveMode = Boolean(defaultLive);
  let showTuning = false;
  let show5xRisk = false;
  let pendingPromo = exchangePerk?.type === 'promo' ? { ...exchangePerk, bought: false } : null;
  let lastTickAt = performance.now();
  let nextCooldownUntil = 0;
  let rafId = 0;
  let lastLiqAtShown = 0;
  let chartCanvas = null;

  const overlay = document.createElement('div');
  overlay.className = 'stk-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-label', '娛樂城模擬股市');
  overlay.innerHTML = `
    <div class="stk-shell" id="stk-shell">
      <header class="stk-head">
        <div class="stk-head-left">
          <div class="stk-title">📈 娛樂城股市</div>
          <div class="stk-bal">🪙 <b id="stk-bal-val">${fmt(wallet.getBalance())}</b></div>
        </div>
        <div class="stk-head-right">
          <button type="button" class="gh-entry-btn" id="stk-hist-btn" aria-label="交易紀錄">📜 紀錄</button>
          <button type="button" class="stk-mode-btn" id="stk-mode-toggle">回合盤</button>
          <button type="button" class="stk-gear-btn" id="stk-gear-btn" aria-label="經濟調參">⚙️</button>
          <button type="button" class="stk-close-btn" id="stk-close-btn" aria-label="關閉股市">✕</button>
        </div>
      </header>

      <div class="stk-news-bar" id="stk-news-bar"></div>
      <div class="stk-perk-banner" id="stk-perk-banner" style="display:none;"></div>
      <div class="stk-liq-banner" id="stk-liq-banner" style="display:none;"></div>
      <div class="stk-god-banner" id="stk-god-banner" style="display:none;"></div>

      <section class="stk-tune-panel" id="stk-tune-panel" style="display:none;"></section>

      <div class="stk-live-strip" id="stk-live-strip">
        <div class="stk-live-meta">
          <span id="stk-day-label">第 1 盤</span>
          <span id="stk-fee-label">手續費 0%</span>
          <span id="stk-cd-label" style="display:none;">6.0s</span>
        </div>
        <div class="stk-live-track" id="stk-live-track" style="display:none;">
          <div class="stk-live-fill" id="stk-live-fill"></div>
        </div>
        <button type="button" class="stk-next-btn" id="stk-next-btn">⏭️ 下一盤</button>
      </div>

      <div class="stk-scroll">
        <div class="stk-tabs-row">
          <div class="stk-tabs">
            <button type="button" class="stk-tab-btn active" data-htab="player">👤 我的部位</button>
            <button type="button" class="stk-tab-btn" data-htab="ai">🤖 對手部位</button>
          </div>
          <div class="stk-portfolio-sum" id="stk-portfolio-sum">總市值 $0</div>
        </div>

        <div class="stk-grid" id="stk-grid"></div>

        <section class="stk-chart-card">
          <div class="stk-chart-head">
            <div class="stk-chart-title" id="stk-chart-title"></div>
            <div class="stk-chart-toggle">
              <button type="button" class="stk-ct-btn active" data-cm="candle">📊 K線</button>
              <button type="button" class="stk-ct-btn" data-cm="line">📈 折線</button>
            </div>
          </div>
          <div class="stk-canvas-wrap">
            <canvas class="stk-canvas" id="stk-canvas"></canvas>
          </div>
          <div class="stk-pos-bar" id="stk-pos-bar"></div>
        </section>

        <div class="stk-card-row" id="stk-card-row" style="display:none;"></div>

        <section class="stk-trade-box">
          <div class="stk-lev-bar">
            <button type="button" class="stk-lev-btn active" data-tmode="1x">現股 1x</button>
            <button type="button" class="stk-lev-btn" data-tmode="2x">⚡ 合約 2x</button>
            <button type="button" class="stk-lev-btn danger" data-tmode="5x">🔥 合約 5x</button>
          </div>
          <div id="stk-trade-panel"></div>
        </section>

        <section class="stk-contracts-box" id="stk-contracts-box" style="display:none;"></section>
      </div>

      <div class="stk-risk-modal" id="stk-risk-modal" style="display:none;">
        <div class="stk-risk-card">
          <div class="stk-risk-title">⚠️ 5x 高槓桿風險提示</div>
          <div class="stk-risk-body">
            5x 合約價格反向波動約 <b>18%</b>（且每盤計收借貸 <b>0.9%</b> 資金利息）即會觸發 <b>💥 強制平倉（爆倉）</b>，保證金可能歸零！<br/>
            同盤內新開 5x 合約之標的將觸發監管觀察（紅／黑卡限幅 ±6%）。
          </div>
          <label class="stk-risk-check">
            <input type="checkbox" id="stk-risk-ack" /> 不再提示
          </label>
          <div class="stk-risk-actions">
            <button type="button" class="stk-risk-cancel" id="stk-risk-cancel">返回</button>
            <button type="button" class="stk-risk-ok" id="stk-risk-ok">了解，開啟 5x</button>
          </div>
        </div>
      </div>
    </div>
  `;

  hostEl.appendChild(overlay);

  const shellEl = overlay.querySelector('#stk-shell');
  const balEl = overlay.querySelector('#stk-bal-val');
  const modeToggleBtn = overlay.querySelector('#stk-mode-toggle');
  const gearBtn = overlay.querySelector('#stk-gear-btn');
  const closeBtn = overlay.querySelector('#stk-close-btn');
  const newsEl = overlay.querySelector('#stk-news-bar');
  const perkBannerEl = overlay.querySelector('#stk-perk-banner');
  const liqBannerEl = overlay.querySelector('#stk-liq-banner');
  const godBannerEl = overlay.querySelector('#stk-god-banner');
  const tunePanelEl = overlay.querySelector('#stk-tune-panel');
  const dayLabelEl = overlay.querySelector('#stk-day-label');
  const feeLabelEl = overlay.querySelector('#stk-fee-label');
  const cdLabelEl = overlay.querySelector('#stk-cd-label');
  const liveTrackEl = overlay.querySelector('#stk-live-track');
  const liveFillEl = overlay.querySelector('#stk-live-fill');
  const nextBtn = overlay.querySelector('#stk-next-btn');
  const portSumEl = overlay.querySelector('#stk-portfolio-sum');
  const gridEl = overlay.querySelector('#stk-grid');
  const chartTitleEl = overlay.querySelector('#stk-chart-title');
  const posBarEl = overlay.querySelector('#stk-pos-bar');
  const cardRowEl = overlay.querySelector('#stk-card-row');
  const tradePanelEl = overlay.querySelector('#stk-trade-panel');
  const contractsBoxEl = overlay.querySelector('#stk-contracts-box');
  const riskModalEl = overlay.querySelector('#stk-risk-modal');
  chartCanvas = overlay.querySelector('#stk-canvas');

  function triggerLiqFlash() {
    shellEl.classList.remove('liq-flash');
    void shellEl.offsetWidth;
    shellEl.classList.add('liq-flash');
  }

  function renderTunePanel() {
    if (!showTuning) {
      tunePanelEl.style.display = 'none';
      return;
    }
    const ec = stockMarket.getState().economy;
    tunePanelEl.style.display = 'flex';
    tunePanelEl.innerHTML = `
      <div class="stk-tune-row">
        <span>🟥 紅卡價：<b>$${fmt(ec.redCardPrice)}</b></span>
        <input type="range" min="400" max="3000" step="50" value="${ec.redCardPrice}" id="stk-tune-red" aria-label="紅卡價格" />
      </div>
      <div class="stk-tune-row">
        <span>⬛ 黑卡價：<b>$${fmt(ec.blackCardPrice)}</b></span>
        <input type="range" min="400" max="3000" step="50" value="${ec.blackCardPrice}" id="stk-tune-black" aria-label="黑卡價格" />
      </div>
      <div class="stk-tune-mult">
        <span>全局配息：</span>
        ${DIV_MULTS.map((m) => `
          <button type="button" class="stk-tm-btn ${ec.dividendMult === m ? 'active' : ''}" data-dm="${m}">${m}x</button>
        `).join('')}
        <button type="button" class="stk-tm-reset" id="stk-tune-reset">↺ 預設</button>
      </div>
    `;
    tunePanelEl.querySelector('#stk-tune-red').addEventListener('change', (e) => {
      stockMarket.updateEconomyConfig({ redCardPrice: Number(e.target.value) });
    });
    tunePanelEl.querySelector('#stk-tune-black').addEventListener('change', (e) => {
      stockMarket.updateEconomyConfig({ blackCardPrice: Number(e.target.value) });
    });
    tunePanelEl.querySelectorAll('[data-dm]').forEach((b) => {
      b.addEventListener('click', () => {
        audio.btn();
        stockMarket.updateEconomyConfig({ dividendMult: Number(b.dataset.dm) });
      });
    });
    tunePanelEl.querySelector('#stk-tune-reset').addEventListener('click', () => {
      audio.btn();
      stockMarket.resetEconomyConfig();
      showToast('已恢復預設經濟平衡參數！', 'info');
    });
  }

  function renderPerkBanner() {
    if (!exchangePerk) {
      perkBannerEl.style.display = 'none';
      return;
    }
    perkBannerEl.style.display = 'flex';
    const ms = monopolySync.getState();
    if (exchangePerk.type === 'promo' && pendingPromo) {
      const ownedCnt = ms.playerCards.filter((id) => id === pendingPromo.cardId).length;
      const handFull = ms.playerCards.length >= 5;
      const disabled = pendingPromo.bought || ownedCnt >= STOCK_ECONOMY_CONFIG.maxRedBlackCards || handFull || !wallet.canAfford(pendingPromo.promoPrice);
      const btnText = pendingPromo.bought
        ? '已搶購'
        : ownedCnt >= STOCK_ECONOMY_CONFIG.maxRedBlackCards
          ? '已滿2張'
          : handFull
            ? '手牌已滿'
            : `🔥 $${fmt(pendingPromo.promoPrice)} 搶購`;
      perkBannerEl.innerHTML = `
        <div class="stk-perk-txt"><b>${pendingPromo.title}</b> · ${pendingPromo.text}</div>
        <button type="button" class="stk-perk-btn" id="stk-perk-buy" ${disabled ? 'disabled' : ''}>${btnText}</button>
      `;
      perkBannerEl.querySelector('#stk-perk-buy')?.addEventListener('click', () => {
        if (disabled) return;
        if (!wallet.debit(pendingPromo.promoPrice, false)) {
          showToast('共用錢包籌碼不足！', 'error');
          return;
        }
        monopolySync.update((d) => { d.playerCards.push(pendingPromo.cardId); });
        pendingPromo.bought = true;
        audio.stockTrade();
        showToast(`搶購成功！獲得 8 折${pendingPromo.cardId === 'redcard' ? '紅卡' : '黑卡'}！`, 'gold');
        render();
      });
    } else {
      perkBannerEl.innerHTML = `<div class="stk-perk-txt"><b>${exchangePerk.title}</b> · ${exchangePerk.text}</div>`;
    }
  }

  function drawChart() {
    if (!alive || !chartCanvas) return;
    const parent = chartCanvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.floor(rect.width);
    const h = Math.floor(rect.height);
    if (chartCanvas.width !== Math.floor(w * dpr) || chartCanvas.height !== Math.floor(h * dpr)) {
      chartCanvas.width = Math.floor(w * dpr);
      chartCanvas.height = Math.floor(h * dpr);
    }

    const ctx = chartCanvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#0f172a');
    bg.addColorStop(1, '#080d1d');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const sm = stockMarket.getState();
    const stk = sm.stocks[selectedCode];
    if (!stk || !stk.history.length) return;

    const bars = stk.history;
    const holdMap = holderTab === 'player' ? sm.playerHoldings : sm.aiHoldings;
    const holding = holdMap[selectedCode];
    const contMap = holderTab === 'player' ? sm.playerContracts : sm.aiContracts;
    const contract = contMap[selectedCode];
    const cMet = contract ? stockMarket.getContractMetrics(contract, stk.price) : null;

    let hi = Math.max(...bars.map((b) => b.h));
    let lo = Math.min(...bars.map((b) => b.l));
    if (holding && holding.shares > 0) {
      hi = Math.max(hi, holding.avgCost);
      lo = Math.min(lo, holding.avgCost);
    }
    if (cMet && cMet.liqPrice > 0) {
      hi = Math.max(hi, cMet.liqPrice);
      lo = Math.min(lo, cMet.liqPrice);
    }
    const span = Math.max(4, hi - lo);
    hi += span * 0.14;
    lo = Math.max(1, lo - span * 0.14);
    const range = Math.max(1, hi - lo);

    const padL = 8;
    const padR = 46;
    const padT = 12;
    const padB = 14;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const yOf = (val) => padT + ((hi - val) / range) * plotH;

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1;
    ctx.font = '700 9.5px sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= 2; i += 1) {
      const val = hi - (range * i) / 2;
      const py = yOf(val);
      ctx.beginPath();
      ctx.moveTo(padL, py);
      ctx.lineTo(padL + plotW, py);
      ctx.stroke();
      ctx.fillText(`$${Math.round(val)}`, padL + plotW + 4, py);
    }

    const n = bars.length;
    const stepX = n > 1 ? plotW / n : plotW;

    if (chartMode === 'candle') {
      const cw = Math.max(5, Math.min(16, stepX * 0.58));
      for (let i = 0; i < n; i += 1) {
        const b = bars[i];
        const cx = padL + i * stepX + stepX * 0.5;
        const isUp = b.c >= b.o;
        const col = b.limit === 'up'
          ? '#ff3b5c'
          : b.limit === 'down'
            ? '#00e676'
            : isUp
              ? '#ef4444'
              : '#10b981';

        ctx.strokeStyle = col;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(cx, yOf(b.h));
        ctx.lineTo(cx, yOf(b.l));
        ctx.stroke();

        const yTop = Math.min(yOf(b.o), yOf(b.c));
        const bodyH = Math.max(2.5, Math.abs(yOf(b.c) - yOf(b.o)));
        ctx.fillStyle = col;
        ctx.fillRect(cx - cw * 0.5, yTop, cw, bodyH);
        if (b.limit) {
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1;
          ctx.strokeRect(cx - cw * 0.5, yTop, cw, bodyH);
        }
      }
    } else {
      const lineCol = stk.change >= 0 ? '#f87171' : '#34d399';
      const fillG = ctx.createLinearGradient(0, padT, 0, padT + plotH);
      fillG.addColorStop(0, stk.change >= 0 ? 'rgba(239, 68, 68, 0.35)' : 'rgba(16, 185, 129, 0.35)');
      fillG.addColorStop(1, 'rgba(15, 23, 42, 0)');

      ctx.beginPath();
      bars.forEach((b, i) => {
        const cx = padL + i * stepX + stepX * 0.5;
        const cy = yOf(b.c);
        if (i === 0) ctx.moveTo(cx, cy);
        else ctx.lineTo(cx, cy);
      });
      ctx.strokeStyle = lineCol;
      ctx.lineWidth = 2.4;
      ctx.stroke();

      ctx.lineTo(padL + (n - 1) * stepX + stepX * 0.5, padT + plotH);
      ctx.lineTo(padL + stepX * 0.5, padT + plotH);
      ctx.closePath();
      ctx.fillStyle = fillG;
      ctx.fill();

      const lastB = bars[n - 1];
      ctx.fillStyle = lineCol;
      ctx.beginPath();
      ctx.arc(padL + (n - 1) * stepX + stepX * 0.5, yOf(lastB.c), 3.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // 現股均價虛線（黃色）
    let avgY = -999;
    if (holding && holding.shares > 0) {
      avgY = yOf(holding.avgCost);
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(padL, avgY);
      ctx.lineTo(padL + plotW, avgY);
      ctx.stroke();
      ctx.fillStyle = '#fde047';
      ctx.font = '800 9.5px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`均$${Math.round(holding.avgCost)}`, padL + 4, Math.max(padT + 8, avgY - 7));
      ctx.restore();
    }

    // 合約強平價虛線（紫橘色，自動避開均價標籤）
    if (cMet && cMet.liqPrice > 0) {
      const ly = yOf(cMet.liqPrice);
      const labelY = Math.abs(ly - avgY) < 16 ? Math.min(padT + plotH - 8, ly + 10) : Math.max(padT + 8, ly - 7);
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = '#fb923c';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(padL, ly);
      ctx.lineTo(padL + plotW, ly);
      ctx.stroke();
      ctx.fillStyle = '#f97316';
      ctx.font = '900 9.5px sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(`💥強平 $${cMet.liqPrice.toFixed(1)}`, padL + plotW - 4, labelY);
      ctx.restore();
    }

    const maxHist = Math.max(...bars.map((b) => b.h));
    const minHist = Math.min(...bars.map((b) => b.l));
    ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
    ctx.font = '700 9.5px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`高 $${maxHist}  低 $${minHist}  (${n}盤)`, padL + 2, h - 5);
  }

  function render() {
    if (!alive) return;
    const sm = stockMarket.getState();
    const ms = monopolySync.getState();
    const bal = wallet.getBalance();
    const curStk = sm.stocks[selectedCode];
    const curDef = STOCK_DEFS.find((d) => d.code === selectedCode) || STOCK_DEFS[0];

    balEl.textContent = fmt(bal);
    modeToggleBtn.textContent = liveMode ? '⚡ 即時盤' : '回合盤';
    modeToggleBtn.classList.toggle('live', liveMode);
    gearBtn.classList.toggle('active', showTuning);
    dayLabelEl.textContent = `第 ${sm.day} 盤`;
    feeLabelEl.textContent = liveMode
      ? (stockMarket.isFeeWaived() ? '🎫 免手續費' : '手續費 1%')
      : '手續費 0%';
    liveTrackEl.style.display = liveMode ? 'block' : 'none';
    cdLabelEl.style.display = liveMode ? 'inline' : 'none';
    newsEl.textContent = sm.news;

    // 爆倉警示條
    if (sm.lastLiquidations && sm.lastLiquidations.length > 0) {
      const latest = sm.lastLiquidations[sm.lastLiquidations.length - 1];
      liqBannerEl.style.display = 'flex';
      liqBannerEl.innerHTML = `<span>${latest.msg}</span><button type="button" class="stk-liq-x" id="stk-liq-x">✕</button>`;
      liqBannerEl.querySelector('#stk-liq-x')?.addEventListener('click', () => stockMarket.clearLiquidations());
      if (latest.owner === 'player' && latest.at > lastLiqAtShown) {
        lastLiqAtShown = latest.at;
        triggerLiqFlash();
      }
    } else {
      liqBannerEl.style.display = 'none';
    }

    // 神明提示／警語
    const pGodId = ms.playerGod?.id;
    if (sm.insiderTip) {
      godBannerEl.style.display = 'block';
      godBannerEl.className = 'stk-god-banner good';
      godBannerEl.textContent = sm.insiderTip.text;
    } else if (pGodId === 'wealth') {
      godBannerEl.style.display = 'block';
      godBannerEl.className = 'stk-god-banner gold';
      godBannerEl.textContent = '💰 大財神庇佑：獲利與股利額外 +20% 紅利！';
    } else if (pGodId === 'poverty' || pGodId === 'badluck') {
      godBannerEl.style.display = 'block';
      godBannerEl.className = 'stk-god-banner warn';
      godBannerEl.textContent = `${pGodId === 'poverty' ? '👻 窮神' : '🌩️ 衰神'}警語：附身期間買股有風險遇到主力倒貨！`;
    } else {
      godBannerEl.style.display = 'none';
    }

    renderPerkBanner();
    renderTunePanel();

    // 部位頁籤摘要
    overlay.querySelectorAll('.stk-tab-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.htab === holderTab);
    });
    const pnlInfo = stockMarket.calcUnrealizedPnL(holderTab);
    portSumEl.innerHTML = `${holderTab === 'player' ? '我' : '小開'}總值 <b>$${fmt(pnlInfo.value)}</b> <span class="${colorClass(pnlInfo.pnl)}">${pnlInfo.pnl >= 0 ? '+' : ''}${fmt(pnlInfo.pnl)}</span>`;

    // 6 檔股票緊湊清單（含配息率＋倒數＋合約標記）
    gridEl.innerHTML = STOCK_DEFS.map((def) => {
      const s = sm.stocks[def.code];
      const pSh = sm.playerHoldings[def.code]?.shares || 0;
      const aSh = sm.aiHoldings[def.code]?.shares || 0;
      const pCon = sm.playerContracts[def.code];
      const divInfo = stockMarket.getEffectiveDividendInfo(def, ms);
      const badgeCls = s.limitState === 'up'
        ? 'limit-up'
        : s.limitState === 'down'
          ? 'limit-down'
          : colorClass(s.change);
      const badgeTxt = s.limitState === 'up'
        ? '漲停 ▲'
        : s.limitState === 'down'
          ? '跌停 ▼'
          : formatSignPct(s.changePct);
      const divTag = divInfo.interval > 0
        ? `息${divInfo.ratePct}%·${divInfo.daysUntil}盤`
        : '無配息';
      return `
        <button type="button" class="stk-tile ${def.code === selectedCode ? 'selected' : ''}" data-code="${def.code}">
          <div class="stk-tile-top">
            <span class="stk-code">${def.code}</span>
            <span class="stk-name">${def.name}</span>
          </div>
          <div class="stk-price ${colorClass(s.change)}">$${fmt(s.price)}</div>
          <div class="stk-badge ${badgeCls}">${badgeTxt}</div>
          <div class="stk-div-tag ${divInfo.interval > 0 ? '' : 'none'}">${divTag}</div>
          <div class="stk-own-row">
            <span>我${pSh}</span>
            ${pCon ? `<span class="stk-con-dot ${pCon.side}">${pCon.leverage}x${pCon.side === 'long' ? '多' : '空'}</span>` : ''}
            ${aSh > 0 ? `<span class="stk-ai-tag">🤖${aSh}</span>` : ''}
          </div>
        </button>
      `;
    }).join('');

    gridEl.querySelectorAll('.stk-tile').forEach((btn) => {
      btn.addEventListener('click', () => {
        audio.btn();
        selectedCode = btn.dataset.code;
        render();
      });
    });

    // 圖表標題與持倉資訊
    const limLbl = curStk.limitState === 'up' ? ' <em class="stk-lim-tag up">漲停</em>' : curStk.limitState === 'down' ? ' <em class="stk-lim-tag down">跌停</em>' : '';
    chartTitleEl.innerHTML = `<b>${curDef.code} ${curDef.name}</b> <span class="${colorClass(curStk.change)}">$${fmt(curStk.price)} (${formatSignPct(curStk.changePct)})</span>${limLbl}`;

    overlay.querySelectorAll('.stk-ct-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.cm === chartMode);
    });

    const holdMap = holderTab === 'player' ? sm.playerHoldings : sm.aiHoldings;
    const h = holdMap[selectedCode];
    if (h && h.shares > 0) {
      const mval = Math.round(curStk.price * h.shares);
      const costTot = Math.round(h.avgCost * h.shares);
      const pnl = mval - costTot;
      const pct = costTot > 0 ? ((pnl / costTot) * 100).toFixed(1) : '0.0';
      posBarEl.innerHTML = `
        <span>現股 <b>${h.shares}</b></span>
        <span>均價 <b>$${h.avgCost.toFixed(1)}</b></span>
        <span>市值 <b>$${fmt(mval)}</b></span>
        <span class="${colorClass(pnl)}">損益 <b>${pnl >= 0 ? '+' : ''}${fmt(pnl)} (${pnl >= 0 ? '+' : ''}${pct}%)</b></span>
      `;
    } else {
      const di = stockMarket.getEffectiveDividendInfo(curDef, ms);
      posBarEl.innerHTML = `<span>${curDef.sector}｜${di.interval > 0 ? `每 ${di.interval} 盤配息 ${di.ratePct}%（剩 ${di.daysUntil} 盤，限現股）` : '無配息・專供短線與合約'}</span>`;
    }

    // 紅卡 / 黑卡快捷列（含冷卻與同盤 5x 監管觀察提示）
    const rcIdx = ms.playerCards.indexOf('redcard');
    const bcIdx = ms.playerCards.indexOf('blackcard');
    if (rcIdx >= 0 || bcIdx >= 0) {
      const cd = stockMarket.getCardCooldown(selectedCode);
      const watch = stockMarket.isSameDay5xWatch(selectedCode);
      const note = watch ? '⚠️±6%' : '';
      cardRowEl.style.display = 'flex';
      cardRowEl.innerHTML = `
        ${rcIdx >= 0 ? `<button type="button" class="stk-card-btn red" id="stk-use-red" ${cd > 0 ? 'disabled' : ''}>${cd > 0 ? `🔒 冷卻中 (剩 ${cd} 盤)` : `🟥 紅卡拉漲停 ${note}`}</button>` : ''}
        ${bcIdx >= 0 ? `<button type="button" class="stk-card-btn black" id="stk-use-black" ${cd > 0 ? 'disabled' : ''}>${cd > 0 ? `🔒 冷卻中 (剩 ${cd} 盤)` : `⬛ 黑卡砸跌停 ${note}`}</button>` : ''}
      `;
      cardRowEl.querySelector('#stk-use-red')?.addEventListener('click', () => {
        const res = stockMarket.applyRedCard(selectedCode, 'player');
        if (!res.ok) { showToast(res.reason, 'error'); return; }
        monopolySync.update((d) => {
          const i = d.playerCards.indexOf('redcard');
          if (i >= 0) d.playerCards.splice(i, 1);
        });
        showToast(res.watchCapped ? `⚠️ 監管觀察！【${curDef.name}】限幅 +6%` : `🟥 紅卡發動！【${curDef.name}】鎖死紅燈漲停！`, 'gold');
      });
      cardRowEl.querySelector('#stk-use-black')?.addEventListener('click', () => {
        const res = stockMarket.applyBlackCard(selectedCode, 'player');
        if (!res.ok) { showToast(res.reason, 'error'); return; }
        monopolySync.update((d) => {
          const i = d.playerCards.indexOf('blackcard');
          if (i >= 0) d.playerCards.splice(i, 1);
        });
        showToast(res.watchCapped ? `⚠️ 監管觀察！【${curDef.name}】限幅 -6%` : `⬛ 黑卡發動！【${curDef.name}】重挫綠燈跌停！`, 'info');
      });
    } else {
      cardRowEl.style.display = 'none';
    }

    // 交易模式膠囊
    overlay.querySelectorAll('.stk-lev-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.tmode === tradeMode);
    });

    if (tradeMode === '1x') {
      const maxQty = stockMarket.calcMaxBuyQty(selectedCode, bal, liveMode);
      const pShares = sm.playerHoldings[selectedCode]?.shares || 0;
      tradePanelEl.innerHTML = `
        <div class="stk-trade-row">
          <button type="button" class="stk-btn-buy" data-buy="10" ${maxQty < 10 ? 'disabled' : ''}>買 10</button>
          <button type="button" class="stk-btn-buy" data-buy="50" ${maxQty < 50 ? 'disabled' : ''}>買 50</button>
          <button type="button" class="stk-btn-buy" data-buy="half" ${Math.floor(maxQty / 2) <= 0 ? 'disabled' : ''}>${Math.floor(maxQty / 2) > 0 ? `半倉 (${Math.floor(maxQty / 2)})` : '半倉'}</button>
          <button type="button" class="stk-btn-buy max" data-buy="max" ${maxQty <= 0 ? 'disabled' : ''}>${maxQty > 0 ? `MAX (${maxQty})` : 'MAX 全押'}</button>
        </div>
        <div class="stk-trade-row sell" style="margin-top:5px;">
          <button type="button" class="stk-btn-sell" data-sell="10" ${pShares < 10 ? 'disabled' : ''}>賣 10</button>
          <button type="button" class="stk-btn-sell" data-sell="50" ${pShares < 50 ? 'disabled' : ''}>賣 50</button>
          <button type="button" class="stk-btn-sell all" data-sell="all" ${pShares <= 0 ? 'disabled' : ''}>${pShares > 0 ? `全賣 (${pShares})` : '全部賣出'}</button>
        </div>
      `;
      tradePanelEl.querySelectorAll('[data-buy]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const k = btn.dataset.buy;
          const mq = stockMarket.calcMaxBuyQty(selectedCode, wallet.getBalance(), liveMode);
          const qty = k === 'max' ? mq : k === 'half' ? Math.floor(mq / 2) : Number(k);
          const res = stockMarket.buyStock(selectedCode, qty, { isLive: liveMode });
          if (!res.ok) { showToast(res.reason, 'error'); return; }
          showToast(`買進 ${curDef.name} ${res.qty} 股（-$${fmt(res.total)}）${res.warn || ''}`, 'gold');
        });
      });
      tradePanelEl.querySelectorAll('[data-sell]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const k = btn.dataset.sell;
          const held = stockMarket.getState().playerHoldings[selectedCode]?.shares || 0;
          const qty = k === 'all' ? held : Number(k);
          const res = stockMarket.sellStock(selectedCode, qty, { isLive: liveMode });
          if (!res.ok) { showToast(res.reason, 'error'); return; }
          const bonusTxt = res.wealthBonus > 0 ? `（含大財神 +$${fmt(res.wealthBonus)}）` : '';
          showToast(`賣出 ${curDef.name} ${res.qty} 股，入帳 +$${fmt(res.payout)}${bonusTxt}`, res.profit >= 0 ? 'gold' : 'info');
        });
      });
    } else {
      const lev = tradeMode === '5x' ? 5 : 2;
      const existing = sm.playerContracts[selectedCode];
      const conflictLong = existing && (existing.side !== 'long' || existing.leverage !== lev);
      const conflictShort = existing && (existing.side !== 'short' || existing.leverage !== lev);
      const freeHint = sm.freeInterestQuota > 0 ? ` · 🎫 免息券×${sm.freeInterestQuota}` : '';
      tradePanelEl.innerHTML = `
        <div class="stk-margin-row">
          ${MARGIN_TIERS.map((m) => `
            <button type="button" class="stk-m-btn ${selectedMargin === m ? 'active' : ''}" data-mg="${m}">$${fmt(m)}</button>
          `).join('')}
        </div>
        <div class="stk-con-hint">名目 <b>$${fmt(selectedMargin * lev)}</b>｜借貸息 ${lev === 5 ? '0.9%' : '0.4%'}/盤｜單檔上限 $3,000${freeHint}</div>
        <div class="stk-con-actions">
          <button type="button" class="stk-btn-buy" id="stk-open-long" ${conflictLong || !wallet.canAfford(selectedMargin) ? 'disabled' : ''}>📈 開多 (買漲)</button>
          <button type="button" class="stk-btn-sell" id="stk-open-short" ${conflictShort || !wallet.canAfford(selectedMargin) ? 'disabled' : ''}>📉 開空 (買跌)</button>
        </div>
      `;
      tradePanelEl.querySelectorAll('[data-mg]').forEach((b) => {
        b.addEventListener('click', () => {
          audio.btn();
          selectedMargin = Number(b.dataset.mg);
          render();
        });
      });
      const doOpen = (side) => {
        const res = stockMarket.openContract(selectedCode, { side, leverage: lev, margin: selectedMargin, isLive: liveMode });
        if (!res.ok) { showToast(res.reason, 'error'); return; }
        showToast(`開出 ${curDef.name} ${lev}x ${side === 'long' ? '做多' : '做空'}（保證金 $${fmt(selectedMargin)}）${res.freeTicks > 0 ? ' · 前2盤免息！' : ''}`, 'gold');
      };
      tradePanelEl.querySelector('#stk-open-long').addEventListener('click', () => doOpen('long'));
      tradePanelEl.querySelector('#stk-open-short').addEventListener('click', () => doOpen('short'));
    }

    // 合約部位列表
    const cMap = holderTab === 'player' ? sm.playerContracts : sm.aiContracts;
    const cList = Object.values(cMap || {});
    if (cList.length > 0) {
      contractsBoxEl.style.display = 'flex';
      contractsBoxEl.innerHTML = `
        <div class="stk-cb-head">⚡ ${holderTab === 'player' ? '我的' : '對手'}合約部位（${cList.length}）</div>
        ${cList.map((c) => {
          const def = STOCK_DEFS.find((d) => d.code === c.code);
          const s = sm.stocks[c.code];
          const met = stockMarket.getContractMetrics(c, s.price);
          const barCls = met.maintPct <= 25 ? 'danger' : met.maintPct <= 45 ? 'warn' : 'safe';
          const barW = Math.max(4, Math.min(100, met.maintPct));
          return `
            <div class="stk-cb-item">
              <div class="stk-cb-top">
                <span class="stk-cb-tag ${c.side}">${c.leverage}x ${c.side === 'long' ? '多' : '空'}</span>
                <b>${def.name}</b>
                <span class="${colorClass(met.pnl)} stk-cb-pnl">${met.pnl >= 0 ? '+' : ''}${fmt(met.pnl)}</span>
              </div>
              <div class="stk-cb-meta">
                <span>保 $${fmt(c.margin)}</span>
                <span>開 $${c.entryPrice.toFixed(1)}</span>
                <span class="stk-liq-txt">💥強平 $${met.liqPrice.toFixed(1)}</span>
                <span>息 $${Math.round(c.accruedInterest)}${c.freeInterestLeft > 0 ? `(免${c.freeInterestLeft})` : ''}</span>
              </div>
              <div class="stk-cb-foot">
                <div class="stk-maint-wrap">
                  <div class="stk-maint-fill ${barCls}" style="width:${barW}%"></div>
                </div>
                <span class="stk-maint-pct">${met.maintPct.toFixed(0)}%</span>
                ${holderTab === 'player' ? `<button type="button" class="stk-close-con-btn" data-cc="${c.code}">平倉結算</button>` : ''}
              </div>
            </div>
          `;
        }).join('')}
      `;
      contractsBoxEl.querySelectorAll('[data-cc]').forEach((b) => {
        b.addEventListener('click', () => {
          const code = b.dataset.cc;
          const res = stockMarket.closeContract(code, { isLive: liveMode });
          if (!res.ok) { showToast(res.reason, 'error'); return; }
          const def = STOCK_DEFS.find((d) => d.code === code);
          showToast(`平倉 ${def.name}，入帳 +$${fmt(res.payout)}${res.wealthBonus > 0 ? `（含財神+$${res.wealthBonus}）` : ''}`, res.pnl >= 0 ? 'gold' : 'info');
        });
      });
    } else {
      contractsBoxEl.style.display = 'none';
    }

    riskModalEl.style.display = show5xRisk ? 'flex' : 'none';
    drawChart();
  }

  function loop(now) {
    if (!alive) return;
    if (liveMode) {
      const elapsed = now - lastTickAt;
      const remain = Math.max(0, LIVE_INTERVAL_MS - elapsed);
      if (liveFillEl) liveFillEl.style.width = `${Math.min(100, (elapsed / LIVE_INTERVAL_MS) * 100)}%`;
      if (cdLabelEl) cdLabelEl.textContent = `${(remain / 1000).toFixed(1)}s`;
      if (elapsed >= LIVE_INTERVAL_MS) {
        lastTickAt = now;
        stockMarket.advanceMarketDay({ runAi: false });
      }
    }
    if (nextBtn) nextBtn.disabled = now < nextCooldownUntil;
    rafId = window.requestAnimationFrame(loop);
  }

  overlay.querySelector('#stk-hist-btn')?.addEventListener('click', () => {
    audio.btn();
    openGameHistoryModal(overlay, { gameId: 'stock_market' });
  });
  // 事件綁定
  modeToggleBtn.addEventListener('click', () => {
    audio.btn();
    liveMode = !liveMode;
    lastTickAt = performance.now();
    showToast(liveMode ? '⚡ 已切換即時盤（每 6 秒跳動，手續費 1%）' : '已切換回合盤（0% 手續費）', 'info');
    render();
  });

  gearBtn.addEventListener('click', () => {
    audio.btn();
    showTuning = !showTuning;
    renderTunePanel();
    gearBtn.classList.toggle('active', showTuning);
  });

  nextBtn.addEventListener('click', () => {
    const now = performance.now();
    if (now < nextCooldownUntil) return;
    nextCooldownUntil = now + NEXT_COOLDOWN_MS;
    lastTickAt = now;
    audio.btn();
    const res = stockMarket.advanceMarketDay({ runAi: false });
    if (res.dividendPaid > 0) {
      showToast(`💰 領取現金股利 +$${fmt(res.dividendPaid)}！`, 'gold');
    }
  });

  overlay.querySelectorAll('.stk-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.btn();
      holderTab = btn.dataset.htab;
      render();
    });
  });

  overlay.querySelectorAll('.stk-ct-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.btn();
      chartMode = btn.dataset.cm;
      drawChart();
      render();
    });
  });

  overlay.querySelectorAll('.stk-lev-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.btn();
      const target = btn.dataset.tmode;
      if (target === '5x' && !stockMarket.getState().risk5xAck) {
        show5xRisk = true;
        render();
        return;
      }
      tradeMode = target;
      render();
    });
  });

  overlay.querySelector('#stk-risk-cancel').addEventListener('click', () => {
    audio.btn();
    show5xRisk = false;
    render();
  });
  overlay.querySelector('#stk-risk-ok').addEventListener('click', () => {
    audio.btn();
    if (overlay.querySelector('#stk-risk-ack')?.checked) {
      stockMarket.setRisk5xAck(true);
    }
    show5xRisk = false;
    tradeMode = '5x';
    render();
  });

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => drawChart()) : null;
  if (ro && chartCanvas.parentElement) ro.observe(chartCanvas.parentElement);

  const unsubStock = stockMarket.subscribe(render);
  const unsubWallet = wallet.subscribe(render);
  const unsubMono = monopolySync.subscribe(render);

  function close() {
    if (!alive) return;
    alive = false;
    if (rafId) window.cancelAnimationFrame(rafId);
    ro?.disconnect();
    unsubStock();
    unsubWallet();
    unsubMono();
    overlay.remove();
    onClose?.();
  }

  closeBtn.addEventListener('click', () => {
    audio.btn();
    close();
  });

  render();
  rafId = window.requestAnimationFrame(loop);

  return { close };
}
