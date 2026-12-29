import {
  HISTORY_CATEGORIES,
  GAME_HISTORY_META,
  getGameHistory,
  getAllHistory,
  clearHistory,
  subscribeHistory
} from '../core/gameHistory.js';
import { audio } from '../core/audio.js';
import { fmt, showToast } from '../core/ui.js';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatHMS(ts) {
  const d = new Date(Number(ts) || Date.now());
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function renderVisualData(vd) {
  if (!vd || typeof vd !== 'object') return '';
  if (vd.type === 'dice' && Array.isArray(vd.values) && vd.values.length > 0) {
    return `
      <span class="gh-vis-row" aria-label="骰子點數">
        ${vd.values.slice(0, 6).map((v) => {
          const n = Math.max(1, Math.min(6, Math.round(Number(v) || 1)));
          const isRed = n === 1 || n === 4;
          return `<span class="gh-die-pill ${isRed ? 'red' : ''}">${n}</span>`;
        }).join('')}
      </span>
    `;
  }
  if (vd.type === 'icons' && Array.isArray(vd.items) && vd.items.length > 0) {
    return `
      <span class="gh-vis-row">
        ${vd.items.slice(0, 6).map((it) => `<span class="gh-icon-pill">${esc(it)}</span>`).join('')}
      </span>
    `;
  }
  if (vd.type === 'tags' && Array.isArray(vd.items) && vd.items.length > 0) {
    return `
      <span class="gh-vis-row">
        ${vd.items.slice(0, 4).map((t) => `<span class="gh-tag-pill">${esc(t)}</span>`).join('')}
      </span>
    `;
  }
  return '';
}

function renderRecordCard(r, showGameTag) {
  const isPos = r.net > 0;
  const isNeg = r.net < 0;
  const cardTone = isPos ? (r.isBigWin ? 'bigwin' : 'win') : isNeg ? 'lose' : 'draw';
  const netLabel = isPos
    ? `淨贏 +$${fmt(r.net)}`
    : isNeg
      ? `淨輸 -$${fmt(Math.abs(r.net))}`
      : '持平 $0';
  const badgeTone = r.isBigWin ? 'gold' : (r.isWin || isPos) ? 'win' : isNeg ? 'lose' : 'flat';

  return `
    <article class="gh-card ${cardTone}">
      <div class="gh-card-r1">
        <span class="gh-seq">第 ${r.roundSeq} 局</span>
        <span class="gh-sep">｜</span>
        <span class="gh-time">${formatHMS(r.timestamp)}</span>
        <span class="gh-mode-pill">${esc(r.mode)}</span>
        ${showGameTag ? `<span class="gh-game-pill">${esc(r.icon || '🎮')} ${esc(r.gameName)}</span>` : ''}
      </div>
      <div class="gh-card-r2">
        <span class="gh-result-badge ${badgeTone}">${esc(r.resultBadge || (isPos ? '勝利' : isNeg ? '落敗' : '平手'))}</span>
        ${renderVisualData(r.visualData)}
      </div>
      ${r.detailText ? `<div class="gh-card-r3">${esc(r.detailText)}</div>` : ''}
      <div class="gh-card-r4">
        <span class="gh-money-step">投入 <b>$${fmt(r.bet)}</b></span>
        <span class="gh-arrow">→</span>
        <span class="gh-money-step">返還 <b>$${fmt(r.payout)}</b></span>
        <span class="gh-arrow">→</span>
        <span class="gh-net-val ${isPos ? 'pos' : isNeg ? 'neg' : 'flat'}">${netLabel}</span>
      </div>
    </article>
  `;
}

export function openGameHistoryModal(hostEl, { gameId = null, gameName = '', initialCategory = 'all' } = {}) {
  // Always mount at top-level shell so modals never clip under #top-bar / .bottom-nav
  const topRoot =
    document.querySelector('#standalone-monopoly-root') ||
    document.querySelector('#app-shell') ||
    document.body;
  const root =
    hostEl === document.body ||
    hostEl?.id === 'app-shell' ||
    hostEl?.id === 'standalone-monopoly-root'
      ? hostEl
      : topRoot;

  // Avoid stacking duplicate overlays
  document.querySelectorAll('.gh-overlay').forEach((el) => el.remove());

  let activeGameId = gameId || null;
  let activeCategory = initialCategory || 'all';
  let activeFilter = 'all'; // 'all' | 'win' | 'big'
  let confirmClear = false;
  let closed = false;

  const overlay = document.createElement('div');
  overlay.className = 'gh-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  root.appendChild(overlay);

  const render = () => {
    if (closed) return;
    const isAllMode = !activeGameId;
    const data = isAllMode
      ? getAllHistory({ category: activeCategory })
      : getGameHistory(activeGameId);

    const meta = activeGameId ? (GAME_HISTORY_META[activeGameId] || { name: gameName || activeGameId, icon: '📜' }) : null;
    const titleText = isAllMode
      ? '📜 全館戰績中心'
      : `📜 ${gameName || meta.name}・紀錄`;

    const allRecords = data.records;
    const filtered = allRecords.filter((r) => {
      if (activeFilter === 'win') return r.net > 0;
      if (activeFilter === 'big') return r.isBigWin || r.isWin;
      return true;
    });

    const stats = data.stats;
    const netClass = stats.totalNet > 0 ? 'pos' : stats.totalNet < 0 ? 'neg' : 'flat';
    const netText = stats.totalNet > 0
      ? `+$${fmt(stats.totalNet)}`
      : stats.totalNet < 0
        ? `-$${fmt(Math.abs(stats.totalNet))}`
        : '$0';

    overlay.innerHTML = `
      <div class="gh-panel">
        <header class="gh-header">
          <div class="gh-title-wrap">
            <h2 class="gh-title">${esc(titleText)}</h2>
            <span class="gh-cap-hint">${isAllMode ? '跨遊戲合併・每款保留最新 100 筆' : '本機自動存檔・保留最新 100 筆'}</span>
          </div>
          <div class="gh-head-actions">
            ${!isAllMode ? `<button type="button" class="gh-switch-btn" id="gh-to-all-btn">🏛️ 全館</button>` : ''}
            <button type="button" class="gh-close-btn" id="gh-close-btn" aria-label="關閉紀錄">✕</button>
          </div>
        </header>

        ${isAllMode ? `
          <div class="gh-cat-strip" role="tablist" aria-label="遊戲分類">
            ${HISTORY_CATEGORIES.map((c) => `
              <button type="button" class="gh-cat-pill ${activeCategory === c.id ? 'active' : ''}" data-gh-cat="${c.id}">
                <span>${c.icon}</span><span>${c.label}</span>
              </button>
            `).join('')}
          </div>
        ` : ''}

        <section class="gh-stats-bar" aria-label="生涯統計">
          <div class="gh-stat-box">
            <span class="gh-stat-lbl">總局數</span>
            <b class="gh-stat-val">${fmt(stats.totalRounds)}</b>
          </div>
          <div class="gh-stat-box">
            <span class="gh-stat-lbl">勝率</span>
            <b class="gh-stat-val gold">${stats.winRate}%</b>
          </div>
          <div class="gh-stat-box">
            <span class="gh-stat-lbl">累計淨輸贏</span>
            <b class="gh-stat-val ${netClass}">${netText}</b>
          </div>
        </section>

        <div class="gh-filter-tabs" role="tablist" aria-label="紀錄篩選">
          <button type="button" class="gh-filter-btn ${activeFilter === 'all' ? 'active' : ''}" data-gh-filter="all">全部 (${allRecords.length})</button>
          <button type="button" class="gh-filter-btn ${activeFilter === 'win' ? 'active' : ''}" data-gh-filter="win">只看贏錢</button>
          <button type="button" class="gh-filter-btn ${activeFilter === 'big' ? 'active' : ''}" data-gh-filter="big">大獎 / 勝場</button>
        </div>

        <div class="gh-list-scroll">
          ${filtered.length > 0
            ? filtered.map((r) => renderRecordCard(r, isAllMode)).join('')
            : `<div class="gh-empty">
                 <div class="gh-empty-ico">📭</div>
                 <div class="gh-empty-txt">${allRecords.length === 0 ? '目前還沒有遊玩紀錄，快去開一局吧！' : '目前篩選條件下沒有符合的紀錄'}</div>
               </div>`
          }
        </div>

        <footer class="gh-footer">
          ${confirmClear ? `
            <div class="gh-confirm-row">
              <span class="gh-confirm-txt">⚠️ 確定要永久清空${isAllMode ? '全部' : '本遊戲'}紀錄？</span>
              <button type="button" class="gh-danger-btn" id="gh-confirm-clear-btn">✅ 確定清空</button>
              <button type="button" class="gh-cancel-btn" id="gh-cancel-clear-btn">取消</button>
            </div>
          ` : `
            <button type="button" class="gh-clear-btn" id="gh-clear-btn" ${allRecords.length === 0 ? 'disabled' : ''}>
              🗑️ ${isAllMode ? '清空全部紀錄' : '清空本遊戲紀錄'}
            </button>
          `}
        </footer>
      </div>
    `;

    overlay.querySelector('#gh-close-btn')?.addEventListener('click', close);
    overlay.querySelector('#gh-to-all-btn')?.addEventListener('click', () => {
      audio.btn();
      activeGameId = null;
      confirmClear = false;
      render();
    });
    overlay.querySelectorAll('[data-gh-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        audio.btn();
        activeCategory = btn.dataset.ghCat;
        confirmClear = false;
        render();
      });
    });
    overlay.querySelectorAll('[data-gh-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        audio.btn();
        activeFilter = btn.dataset.ghFilter;
        render();
      });
    });
    overlay.querySelector('#gh-clear-btn')?.addEventListener('click', () => {
      audio.btn();
      confirmClear = true;
      render();
    });
    overlay.querySelector('#gh-cancel-clear-btn')?.addEventListener('click', () => {
      audio.btn();
      confirmClear = false;
      render();
    });
    overlay.querySelector('#gh-confirm-clear-btn')?.addEventListener('click', () => {
      audio.btn();
      clearHistory(activeGameId || null);
      confirmClear = false;
      showToast(activeGameId ? '已清空本遊戲紀錄' : '已清空全館遊玩紀錄', 'info');
      render();
    });
  };

  const unsub = subscribeHistory(render);

  const onBackdropClick = (e) => {
    if (e.target === overlay) close();
  };
  overlay.addEventListener('click', onBackdropClick);

  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  window.addEventListener('keydown', onKey);

  function close() {
    if (closed) return;
    closed = true;
    audio.btn();
    unsub();
    window.removeEventListener('keydown', onKey);
    overlay.removeEventListener('click', onBackdropClick);
    overlay.remove();
  }

  render();
  return { close };
}
