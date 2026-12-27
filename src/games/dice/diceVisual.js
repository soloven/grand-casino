// 🎲 骰子專區共用 3D 立體骰子、骰盅、公雞瓷碗與快捷氣泡元件

export const DICE_QUICK_CHATS = [
  '🤥 你在吹牛吧！',
  '🥣 十八啦！！',
  '🔥 再拚一把！',
  '😱 爆掉啦！',
  '😎 穩贏的啦！'
];

// 3×3 點位配置（1 與 4 為經典台灣紅點）
const PIP_POS = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8]
};

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderDieHtml(val, opts = {}) {
  const size = opts.size || 'md';
  const hidden = Boolean(opts.hidden);
  const cls = [
    'dz-die',
    `sz-${size}`,
    opts.shaking ? 'shaking' : '',
    opts.locked ? 'locked' : '',
    opts.selected ? 'selected' : '',
    opts.highlight ? 'highlight' : '',
    opts.dim ? 'dim' : '',
    hidden ? 'hidden' : ''
  ].filter(Boolean).join(' ');

  if (hidden) {
    return `<span class="${cls}" aria-label="未揭曉骰子"><span>?</span></span>`;
  }
  const v = Math.max(1, Math.min(6, Math.floor(Number(val) || 1)));
  const isRed = v === 1 || v === 4;
  const pips = PIP_POS[v] || [4];
  const cells = [];
  for (let i = 0; i < 9; i += 1) {
    if (pips.includes(i)) {
      cells.push(`<i class="dz-pip ${isRed ? 'red' : 'blk'} ${v === 1 ? 'big' : ''}"></i>`);
    } else {
      cells.push('<i class="dz-pip-empty"></i>');
    }
  }
  const lockBadge = opts.locked ? '<em class="dz-lock-dot">🔒</em>' : '';
  return `<span class="${cls}" data-die-val="${v}">${cells.join('')}${lockBadge}</span>`;
}

export function renderCupHtml({ shaking = false, lifted = false, label = '', innerHtml = '' } = {}) {
  return `
    <div class="dz-cup-stage ${lifted ? 'lifted' : ''} ${shaking ? 'shaking' : ''}">
      <div class="dz-cup-inner">${innerHtml}</div>
      <div class="dz-cup-lid">
        <div class="dz-cup-rim"></div>
        <span class="dz-cup-emblem">🎲</span>
        ${label ? `<span class="dz-cup-lbl">${esc(label)}</span>` : ''}
      </div>
    </div>
  `;
}

export function renderRoosterBowlHtml(diceHtml, { rolling = false } = {}) {
  return `
    <div class="dz-bowl-wrap ${rolling ? 'rolling' : ''}">
      <div class="dz-bowl-ceramic">
        <div class="dz-bowl-pattern">🐓 公雞碗</div>
        <div class="dz-bowl-dice">${diceHtml}</div>
      </div>
    </div>
  `;
}

export function renderQuickChatBar(idPrefix = 'dz') {
  return `
    <div class="dz-chat-bar" id="${idPrefix}-chat-bar">
      ${DICE_QUICK_CHATS.map((msg, i) => `
        <button type="button" class="dz-chat-pill" data-dz-chat="${i}">${esc(msg)}</button>
      `).join('')}
    </div>
  `;
}

export function showDiceBubble(hostEl, sender, text) {
  if (!hostEl || !text) return;
  const old = hostEl.querySelector('.dz-chat-bubble');
  if (old) old.remove();
  const el = document.createElement('div');
  el.className = 'dz-chat-bubble';
  el.innerHTML = `<b>${esc(sender)}：</b>${esc(text)}`;
  hostEl.appendChild(el);
  window.setTimeout(() => el.remove(), 3800);
}
