import { audio } from '../core/audio.js';
import { onlineService, AVATAR_CHOICES } from '../core/onlineService.js';
import { fmt, showToast } from '../core/ui.js';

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

export function openProfileModal(hostEl = document.querySelector('#app-shell') || document.body) {
  closeActive();
  const s = onlineService.getState();
  let selectedAvatar = s.profile.avatar;

  const backdrop = document.createElement('div');
  backdrop.className = 'online-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', '設定玩家暱稱與頭像');

  backdrop.innerHTML = `
    <div class="online-modal-card">
      <div class="online-modal-head">
        <div class="online-modal-title">👤 玩家身分設定</div>
        <button type="button" class="burst-close-btn" id="prof-close-x" aria-label="關閉">✕</button>
      </div>
      <div class="online-status-line">
        ${s.status === 'online'
          ? `<span>🟢 雲端已連線（線上 ${s.onlineCount} 人）</span>`
          : '<span>🟡 離線單機模式（資料存於本機）</span>'}
      </div>

      <label class="online-label" for="prof-name-input">玩家暱稱（最多 12 字）</label>
      <input type="text" id="prof-name-input" class="online-input" maxlength="12" value="${s.profile.nickname.replace(/"/g, '&quot;')}" placeholder="例如：賭神小明" />

      <div class="online-label">選擇 Q 版頭像</div>
      <div class="avatar-grid">
        ${AVATAR_CHOICES.map((em) => `
          <button type="button" class="avatar-pick-btn ${em === selectedAvatar ? 'active' : ''}" data-av="${em}">${em}</button>
        `).join('')}
      </div>

      <div class="online-modal-actions">
        <button type="button" class="btn-dark" id="prof-marquee-toggle">${s.profile.marqueeHidden ? '📢 開啟跑馬燈' : '🔕 隱藏跑馬燈'}</button>
        <button type="button" class="btn-gold" id="prof-save-btn">✅ 儲存並繼續</button>
      </div>
    </div>
  `;

  hostEl.appendChild(backdrop);
  activeBackdrop = backdrop;

  const nameInput = backdrop.querySelector('#prof-name-input');
  const marqueeBtn = backdrop.querySelector('#prof-marquee-toggle');
  const avBtns = [...backdrop.querySelectorAll('.avatar-pick-btn')];

  avBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.btn();
      selectedAvatar = btn.dataset.av;
      avBtns.forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  marqueeBtn?.addEventListener('click', () => {
    audio.btn();
    const hidden = onlineService.toggleMarqueeHidden();
    marqueeBtn.textContent = hidden ? '📢 開啟跑馬燈' : '🔕 隱藏跑馬燈';
  });

  backdrop.querySelector('#prof-save-btn')?.addEventListener('click', () => {
    audio.win();
    const nextName = nameInput.value.trim() || s.profile.nickname;
    onlineService.updateProfile({ nickname: nextName, avatar: selectedAvatar });
    showToast(`歡迎你，${selectedAvatar} ${nextName}！`, 'gold');
    closeActive();
  });

  backdrop.querySelector('#prof-close-x')?.addEventListener('click', () => {
    audio.btn();
    closeActive();
  });
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeActive();
  });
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
            <span class="lb-avatar">${p.avatar}</span>
            <span class="lb-name">${p.nickname}</span>
            <span class="lb-bal">🪙 ${fmt(p.balance)}</span>
          </div>
        `;
      }).join('');
    }
    if (myRankEl && me) {
      myRankEl.innerHTML = `
        <span><b>我的排名：#${myRank}</b> · ${me.avatar} ${me.nickname}</span>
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
