import { audio } from '../core/audio.js';
import { onlineService, AVATAR_CHOICES, generateRandomNickname } from '../core/onlineService.js';
import { fmt, showToast } from '../core/ui.js';

const DISMISS_KEY = 'gc_nickname_prompt_dismissed';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let activeBackdrop = null;
let activeUnsub = null;

function closeActive() {
  if (activeUnsub) {
    activeUnsub();
    activeUnsub = null;
  }
  if (activeBackdrop) {
    activeBackdrop.remove();
    activeBackdrop = null;
  }
}

export function openProfileModal(
  hostEl = document.querySelector('#app-shell') || document.body,
  { isFirstTime = false } = {}
) {
  closeActive();
  const s = onlineService.getState();
  let selectedAvatar = s.profile.avatar;

  const markDismissed = () => {
    if (!isFirstTime) return;
    try { sessionStorage.setItem(DISMISS_KEY, '1'); } catch {}
  };

  const backdrop = document.createElement('div');
  backdrop.className = 'online-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', isFirstTime ? '歡迎設定專屬暱稱' : '編輯玩家暱稱與頭像');

  const safeInitName = escapeHtml(s.profile.nickname);
  const initLen = Array.from(s.profile.nickname).length;

  backdrop.innerHTML = `
    <div class="online-modal-card">
      <div class="online-modal-head">
        <div class="online-modal-title">${isFirstTime ? '👋 歡迎來到娛樂城！' : '✏️ 編輯玩家暱稱與頭像'}</div>
        <button type="button" class="burst-close-btn" id="prof-close-x" aria-label="關閉">✕</button>
      </div>
      ${isFirstTime
        ? '<div class="prof-sub">請輸入你的專屬暱稱，排行榜與全服大獎跑馬燈都將顯示你的大名！</div>'
        : ''}
      <div class="online-status-line">
        ${s.status === 'online'
          ? `<span>🟢 雲端已連線（線上 ${s.onlineCount} 人）</span>`
          : '<span>🟡 離線單機模式（資料存於本機）</span>'}
      </div>

      <div class="prof-preview-box">
        <span class="prof-preview-lbl">即時名牌預覽</span>
        <div class="prof-preview-pill" id="prof-preview-pill">
          <span id="prof-preview-av">${selectedAvatar}</span>
          <b id="prof-preview-name">${safeInitName}</b>
          <span>✏️</span>
        </div>
      </div>

      <label class="online-label" for="prof-name-input">玩家暱稱（支援中英文・數字，1～12 字元）</label>
      <div class="prof-input-row">
        <input type="text" id="prof-name-input" class="online-input" maxlength="12" value="${safeInitName}" placeholder="例如：三峽賭神" autocomplete="nickname" />
        <button type="button" class="btn-dark prof-rand-btn" id="prof-rand-btn">🎲 隨機</button>
      </div>
      <div class="prof-meta-row">
        <span class="prof-error-msg" id="prof-error" aria-live="polite"></span>
        <span class="prof-char-count" id="prof-char-count">${initLen} / 12</span>
      </div>

      <div class="online-label">選擇 Q 版頭像</div>
      <div class="avatar-grid">
        ${AVATAR_CHOICES.map((em) => `
          <button type="button" class="avatar-pick-btn ${em === selectedAvatar ? 'active' : ''}" data-av="${em}" aria-label="選擇頭像 ${em}">${em}</button>
        `).join('')}
      </div>

      <div class="online-modal-actions">
        ${isFirstTime
          ? '<button type="button" class="btn-dark" id="prof-later-btn">稍後再說</button>'
          : `<button type="button" class="btn-dark" id="prof-marquee-toggle">${s.profile.marqueeHidden ? '📢 開啟跑馬燈' : '🔕 隱藏跑馬燈'}</button>`}
        <button type="button" class="btn-gold" id="prof-save-btn">💾 儲存暱稱</button>
      </div>
    </div>
  `;

  hostEl.appendChild(backdrop);
  activeBackdrop = backdrop;

  const nameInput = backdrop.querySelector('#prof-name-input');
  const errorEl = backdrop.querySelector('#prof-error');
  const countEl = backdrop.querySelector('#prof-char-count');
  const previewAvEl = backdrop.querySelector('#prof-preview-av');
  const previewNameEl = backdrop.querySelector('#prof-preview-name');
  const marqueeBtn = backdrop.querySelector('#prof-marquee-toggle');
  const avBtns = [...backdrop.querySelectorAll('.avatar-pick-btn')];

  const syncPreview = () => {
    const raw = nameInput.value;
    const len = Array.from(raw.trim()).length;
    if (countEl) countEl.textContent = `${len} / 12`;
    if (previewAvEl) previewAvEl.textContent = selectedAvatar;
    if (previewNameEl) previewNameEl.textContent = raw.trim() || '未命名玩家';
    if (raw.trim() && errorEl) {
      errorEl.textContent = '';
      nameInput.classList.remove('error');
    }
  };

  nameInput.addEventListener('input', syncPreview);

  backdrop.querySelector('#prof-rand-btn')?.addEventListener('click', () => {
    audio.btn();
    nameInput.value = generateRandomNickname();
    syncPreview();
  });

  avBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.btn();
      selectedAvatar = btn.dataset.av;
      avBtns.forEach((b) => b.classList.toggle('active', b === btn));
      syncPreview();
    });
  });

  marqueeBtn?.addEventListener('click', () => {
    audio.btn();
    const hidden = onlineService.toggleMarqueeHidden();
    marqueeBtn.textContent = hidden ? '📢 開啟跑馬燈' : '🔕 隱藏跑馬燈';
  });

  const handleSave = () => {
    const trimmed = nameInput.value.trim();
    if (!trimmed) {
      audio.btn();
      if (errorEl) errorEl.textContent = '請輸入暱稱';
      nameInput.classList.add('error');
      nameInput.focus();
      return;
    }
    const safeName = Array.from(trimmed).slice(0, 12).join('');
    const res = onlineService.updateProfile({ nickname: safeName, avatar: selectedAvatar });
    if (!res?.ok) {
      if (errorEl) errorEl.textContent = res?.error || '請輸入暱稱';
      nameInput.classList.add('error');
      nameInput.focus();
      return;
    }
    markDismissed();
    audio.win();
    showToast(`✅ 暱稱已更新為【${safeName}】`, 'gold');
    closeActive();
  };

  backdrop.querySelector('#prof-save-btn')?.addEventListener('click', handleSave);
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSave();
    }
  });

  const dismissAndClose = () => {
    audio.btn();
    markDismissed();
    closeActive();
  };
  backdrop.querySelector('#prof-later-btn')?.addEventListener('click', dismissAndClose);
  backdrop.querySelector('#prof-close-x')?.addEventListener('click', dismissAndClose);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) dismissAndClose();
  });

  if (isFirstTime) {
    window.setTimeout(() => {
      try { nameInput.select(); } catch {}
    }, 60);
  }
}

export function openLeaderboardModal(hostEl = document.querySelector('#app-shell') || document.body) {
  closeActive();
  const s = onlineService.getState();

  const backdrop = document.createElement('div');
  backdrop.className = 'online-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', '全服富豪排行榜');

  backdrop.innerHTML = `
    <div class="online-modal-card lb-card">
      <div class="online-modal-head">
        <div class="online-modal-title">🏆 全服富豪榜 TOP 20</div>
        <button type="button" class="burst-close-btn" id="lb-close-x" aria-label="關閉">✕</button>
      </div>
      <div class="online-status-line" id="lb-status-line">
        ${s.status === 'online'
          ? `<span>🟢 即時連線中 · 線上 ${s.onlineCount} 人 · 共池 ${fmt(s.jackpotPool)}</span>`
          : '<span>🟡 離線單機（僅顯示本機資產）</span>'}
      </div>
      <div class="lb-list" id="lb-list">
        <div class="lb-empty">載入排行榜中…</div>
      </div>
      <div class="lb-my-rank" id="lb-my-rank">
        <span>我的排名：--</span>
      </div>
      <button type="button" class="btn-gold" id="lb-done-btn" style="min-height:44px;width:100%;">✅ 關閉排行榜</button>
    </div>
  `;

  hostEl.appendChild(backdrop);
  activeBackdrop = backdrop;

  const listEl = backdrop.querySelector('#lb-list');
  const myRankEl = backdrop.querySelector('#lb-my-rank');
  const statusEl = backdrop.querySelector('#lb-status-line');

  const renderRows = ({ list, myRank, me, offline }) => {
    if (!listEl) return;
    if (statusEl) {
      const cur = onlineService.getState();
      statusEl.innerHTML = offline
        ? '<span>🟡 離線單機（僅顯示本機資產）</span>'
        : `<span>🟢 即時連線中 · 線上 ${cur.onlineCount} 人 · 共池 ${fmt(cur.jackpotPool)}</span>`;
    }
    if (!list || list.length === 0) {
      listEl.innerHTML = '<div class="lb-empty">目前還沒有玩家上榜，快來搶頭香！</div>';
    } else {
      listEl.innerHTML = list.map((p) => {
        const medal = p.rank === 1 ? '🥇' : p.rank === 2 ? '🥈' : p.rank === 3 ? '🥉' : `#${p.rank}`;
        const isMe = p.uid === me.uid;
        return `
          <div class="lb-row ${p.rank <= 3 ? `top-${p.rank}` : ''} ${isMe ? 'me' : ''}">
            <span class="lb-rank">${medal}</span>
            <span class="lb-avatar">${escapeHtml(p.avatar)}</span>
            <span class="lb-name">${escapeHtml(p.nickname)}</span>
            <span class="lb-bal">🪙 ${fmt(p.balance)}</span>
          </div>
        `;
      }).join('');
    }
    if (myRankEl && me) {
      myRankEl.innerHTML = `
        <span><b>我的排名：#${myRank}</b> · ${escapeHtml(me.avatar)} ${escapeHtml(me.nickname)}</span>
        <span class="lb-bal">🪙 ${fmt(me.balance)}</span>
      `;
    }
  };

  activeUnsub = onlineService.subscribeLeaderboard(renderRows);

  const close = () => {
    audio.btn();
    closeActive();
  };
  backdrop.querySelector('#lb-close-x')?.addEventListener('click', close);
  backdrop.querySelector('#lb-done-btn')?.addEventListener('click', close);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
}
