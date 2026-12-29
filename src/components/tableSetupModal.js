import { AI_BANKROLL_OPTIONS, DEFAULT_AI_BANKROLL } from '../core/aiRoster.js';
import { audio } from '../core/audio.js';
import { fmt } from '../core/ui.js';

export function openUnifiedSetupModal(hostEl, options = {}, onConfirm = () => {}, onCancel = null) {
  if (!hostEl) return null;
  const {
    title = '⚙️ 對戰開桌設定',
    subtitle = '自由選擇對戰人數、AI 初始籌碼與底注',
    allowSolo = false,
    countOptions = null,
    betOptions = [100, 500, 1000],
    betLabel = '選擇底注／單注',
    hideBankroll = false,
    hideBet = false,
    ctaLabel = '🚀 確認開局',
    showCancel = true
  } = options;

  let playerCount = options.playerCount ?? (allowSolo ? 1 : 4);
  let aiInitCash = options.aiInitCash ?? DEFAULT_AI_BANKROLL;
  let bet = options.bet ?? betOptions[0] ?? 500;

  const counts = countOptions || [
    ...(allowSolo ? [{ n: 1, label: '1人 單人' }] : []),
    { n: 2, label: '2人 (1v1)' },
    { n: 3, label: '3人 (1v2)' },
    { n: 4, label: '4人 (1v3)' }
  ];

  const backdrop = document.createElement('div');
  backdrop.className = 'tsm-backdrop';
  hostEl.appendChild(backdrop);

  const close = () => {
    backdrop.remove();
  };

  const renderModal = () => {
    const showBank = !hideBankroll && playerCount >= 2;
    const cols = counts.length === 4 ? 4 : counts.length === 3 ? 3 : 2;
    backdrop.innerHTML = `
      <div class="tsm-card" role="dialog" aria-modal="true">
        <div class="tsm-title">${title}</div>
        <div class="tsm-sub">${subtitle}</div>

        <div class="tsm-sec-label">👥 對戰總人數</div>
        <div class="tsm-counts" style="grid-template-columns:repeat(${cols}, minmax(0, 1fr));">
          ${counts.map((c) => `
            <button type="button" class="tsm-count-btn ${playerCount === c.n ? 'active' : ''}" data-tsm-cnt="${c.n}">${c.label}</button>
          `).join('')}
        </div>

        ${showBank ? `
          <div class="tsm-sec-label">💰 AI 初始籌碼</div>
          <div class="pk-bank-row">
            ${AI_BANKROLL_OPTIONS.map((amt) => `
              <button type="button" class="pk-bank-btn ${aiInitCash === amt ? 'active' : ''}" data-tsm-bank="${amt}">$${fmt(amt)}</button>
            `).join('')}
          </div>
        ` : ''}

        ${!hideBet ? `
          <div class="tsm-sec-label">🪙 ${betLabel}</div>
          <div class="tsm-counts" style="grid-template-columns:repeat(${betOptions.length}, minmax(0, 1fr));">
            ${betOptions.map((b) => `
              <button type="button" class="tsm-count-btn ${bet === b ? 'active' : ''}" data-tsm-bet="${b}">${b === 0 ? '免費' : `$${fmt(b)}`}</button>
            `).join('')}
          </div>
        ` : ''}

        <div class="tsm-actions">
          ${showCancel ? `<button type="button" class="btn-dark tsm-btn" id="tsm-cancel">取消</button>` : ''}
          <button type="button" class="btn-gold tsm-btn" id="tsm-confirm">${ctaLabel}</button>
        </div>
      </div>
    `;

    backdrop.querySelectorAll('[data-tsm-cnt]').forEach((b) => {
      b.addEventListener('click', () => {
        audio.btn();
        playerCount = Number(b.dataset.tsmCnt);
        renderModal();
      });
    });
    backdrop.querySelectorAll('[data-tsm-bank]').forEach((b) => {
      b.addEventListener('click', () => {
        audio.btn();
        aiInitCash = Number(b.dataset.tsmBank);
        renderModal();
      });
    });
    backdrop.querySelectorAll('[data-tsm-bet]').forEach((b) => {
      b.addEventListener('click', () => {
        audio.btn();
        bet = Number(b.dataset.tsmBet);
        renderModal();
      });
    });
    backdrop.querySelector('#tsm-cancel')?.addEventListener('click', () => {
      audio.btn();
      close();
      onCancel?.();
    });
    backdrop.querySelector('#tsm-confirm')?.addEventListener('click', () => {
      audio.chip();
      close();
      onConfirm({ playerCount, aiInitCash, bet });
    });
  };

  renderModal();
  return { close };
}

export function renderAiStripBar(ais, {
  settingsBtnId = 'ai-cfg-btn',
  historyBtnId = '',
  soloLabel = '單人模式',
  showDeltas = false,
  metaFn = null,
  progressFn = null
} = {}) {
  const histBtn = historyBtnId
    ? `<button type="button" class="ai-strip-cfg-btn gh-strip-btn" id="${historyBtnId}" aria-label="遊玩紀錄">📜 紀錄</button>`
    : '';
  const list = Array.isArray(ais) ? ais : [];
  if (list.length === 0) {
    return `
      <div class="ai-strip-bar solo">
        <span class="ai-strip-solo-txt">🎮 ${soloLabel}</span>
        <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
          ${histBtn}
          <button type="button" class="ai-strip-cfg-btn" id="${settingsBtnId}">⚙️ 換桌</button>
        </div>
      </div>
    `;
  }

  return `
    <div class="ai-strip-bar">
      <div class="ai-strip-seats" style="grid-template-columns:repeat(${list.length}, minmax(0, 1fr));">
        ${list.map((ai, idx) => {
          const prog = progressFn ? Math.max(0, Math.min(100, Math.round(progressFn(ai, idx)))) : null;
          const meta = metaFn ? metaFn(ai, idx) : '';
          const stampHtml = ai.bankrupt
            ? `<span class="bankrupt-stamp ${ai.justBankrupted ? 'slam' : ''}">💸 破產</span>`
            : '';
          const floatHtml = showDeltas && ai.lastDelta !== 0
            ? `<span class="chip-float ${ai.lastDelta > 0 ? 'pos' : 'neg'}">${ai.lastDelta > 0 ? '+' : '-'}$${fmt(Math.abs(ai.lastDelta))}</span>`
            : '';
          const compactCash = ai.chips >= 10000 ? `${(ai.chips / 1000).toFixed(1)}k` : fmt(ai.chips);
          return `
            <div class="ai-strip-pill ${ai.bankrupt ? 'bankrupt' : ''}" data-aistrip-idx="${idx}">
              <div class="ai-strip-top">
                <span class="ai-strip-name">${ai.icon}${ai.name}</span>
                <span class="ai-strip-chips">$${compactCash}</span>
              </div>
              ${meta ? `<div class="ai-strip-meta">${meta}</div>` : ''}
              ${prog !== null ? `
                <div class="ai-prog-row">
                  <div class="ai-prog-track"><div class="ai-prog-fill" style="width:${prog}%;"></div></div>
                  <span class="ai-prog-txt">${prog}%</span>
                </div>
              ` : ''}
              ${stampHtml}
              ${floatHtml}
            </div>
          `;
        }).join('')}
      </div>
      <div style="display:flex;align-items:center;gap:4px;flex-shrink:0;">
        ${histBtn}
        <button type="button" class="ai-strip-cfg-btn" id="${settingsBtnId}" aria-label="換桌設定">⚙️</button>
      </div>
    </div>
  `;
}
