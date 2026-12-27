import { audio } from '../core/audio.js';
import { burstConfig, BURST_PRESETS } from '../core/burstConfig.js';
import { showToast } from '../core/ui.js';

let activeBackdrop = null;

export function closeBurstSettingsModal() {
  if (activeBackdrop) {
    activeBackdrop.remove();
    activeBackdrop = null;
  }
}

export function openBurstSettingsModal(hostEl = document.querySelector('#app-shell') || document.body) {
  closeBurstSettingsModal();
  const s = burstConfig.getState();

  const backdrop = document.createElement('div');
  backdrop.className = 'burst-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', '全館爆率與倍率調參');

  backdrop.innerHTML = `
    <div class="burst-modal-card">
      <div class="burst-modal-head">
        <div class="burst-modal-title">🔥 全館爆率／倍率調參</div>
        <button type="button" class="burst-close-btn" id="bm-close-x" aria-label="關閉">✕</button>
      </div>
      <div class="burst-modal-sub">修改後即時套用至柏青哥、推幣機與全館機台並自動存檔</div>

      <div class="burst-preset-row">
        ${Object.values(BURST_PRESETS).map((p) => `
          <button type="button" class="burst-preset-btn ${s.burstPreset === p.id ? 'active' : ''}" data-preset="${p.id}">
            <strong>${p.label}</strong>
            <small>${p.desc.split('·')[0].trim()}</small>
          </button>
        `).join('')}
      </div>

      <div class="burst-slider-group">
        <div class="burst-slider-head">
          <span>🎯 柏青哥出珠倍率</span>
          <b id="bm-val-pko">×${s.pachinkoBallMultiplier}</b>
        </div>
        <input type="range" class="burst-slider" id="bm-sl-pko" min="1" max="10" step="1" value="${s.pachinkoBallMultiplier}" aria-label="柏青哥出珠倍率" />
      </div>

      <div class="burst-slider-group">
        <div class="burst-slider-head">
          <span>🪙 推幣機爆幣倍率</span>
          <b id="bm-val-cp">×${s.coinPusherBurstMultiplier}</b>
        </div>
        <input type="range" class="burst-slider" id="bm-sl-cp" min="1" max="10" step="1" value="${s.coinPusherBurstMultiplier}" aria-label="推幣機爆幣倍率" />
      </div>

      <div class="burst-slider-group">
        <div class="burst-slider-head">
          <span>✨ 全館爆率加權</span>
          <b id="bm-val-rate">${s.globalJackpotRate.toFixed(1)}x</b>
        </div>
        <input type="range" class="burst-slider" id="bm-sl-rate" min="0.5" max="3.0" step="0.1" value="${s.globalJackpotRate}" aria-label="全館爆率加權" />
      </div>

      <div class="burst-modal-actions">
        <button type="button" class="btn-dark" id="bm-reset-btn">↺ 恢復預設</button>
        <button type="button" class="btn-gold" id="bm-done-btn">✅ 完成</button>
      </div>
    </div>
  `;

  hostEl.appendChild(backdrop);
  activeBackdrop = backdrop;

  const slPko = backdrop.querySelector('#bm-sl-pko');
  const slCp = backdrop.querySelector('#bm-sl-cp');
  const slRate = backdrop.querySelector('#bm-sl-rate');
  const valPko = backdrop.querySelector('#bm-val-pko');
  const valCp = backdrop.querySelector('#bm-val-cp');
  const valRate = backdrop.querySelector('#bm-val-rate');
  const presetBtns = [...backdrop.querySelectorAll('.burst-preset-btn')];

  const syncDom = (cur) => {
    slPko.value = String(cur.pachinkoBallMultiplier);
    slCp.value = String(cur.coinPusherBurstMultiplier);
    slRate.value = String(cur.globalJackpotRate);
    valPko.textContent = `×${cur.pachinkoBallMultiplier}`;
    valCp.textContent = `×${cur.coinPusherBurstMultiplier}`;
    valRate.textContent = `${cur.globalJackpotRate.toFixed(1)}x`;
    presetBtns.forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === cur.burstPreset);
    });
  };

  presetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.preset;
      audio.btn();
      burstConfig.setPreset(id);
      syncDom(burstConfig.getState());
      showToast(`已切換爆率預設：${BURST_PRESETS[id].label}`, 'gold');
    });
  });

  slPko.addEventListener('input', () => {
    burstConfig.update({ pachinkoBallMultiplier: Number(slPko.value) });
    syncDom(burstConfig.getState());
  });
  slCp.addEventListener('input', () => {
    burstConfig.update({ coinPusherBurstMultiplier: Number(slCp.value) });
    syncDom(burstConfig.getState());
  });
  slRate.addEventListener('input', () => {
    burstConfig.update({ globalJackpotRate: Number(slRate.value) });
    syncDom(burstConfig.getState());
  });

  backdrop.querySelector('#bm-reset-btn')?.addEventListener('click', () => {
    audio.btn();
    burstConfig.reset();
    syncDom(burstConfig.getState());
    showToast('已恢復預設：🔥 爽感爆率（1.5x）', 'info');
  });

  const close = () => {
    audio.btn();
    closeBurstSettingsModal();
  };
  backdrop.querySelector('#bm-done-btn')?.addEventListener('click', close);
  backdrop.querySelector('#bm-close-x')?.addEventListener('click', close);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
}
