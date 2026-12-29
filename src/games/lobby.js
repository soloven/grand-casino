import { wallet } from '../core/wallet.js';
import { getFontScale, setFontScale, subscribeFontScale, FONT_SCALE_META } from '../core/fontScale.js';
import { audio } from '../core/audio.js';
import { pachinkoFX } from '../core/pachinkoFX.js';
import { stockMarket } from '../core/stockMarket.js';
import { openStockTerminal } from '../components/stockTerminal.js';
import { onlineService } from '../core/onlineService.js';
import { openProfileModal, openLeaderboardModal } from '../components/onlineModals.js';
import { openGameHistoryModal } from '../ui/historyModal.js';
import { fmt, showToast } from '../core/ui.js';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const GAMES = [
  {
    id: 'slot',
    tab: 'casino',
    sub: 'slot',
    icon: '🥟',
    tag: '熱門機台',
    title: '餃子拉霸',
    desc: '液晶動畫＋3軸機械滾輪、拉桿與 STOP 手動急停',
    a: '#591c34',
    b: '#240b1d'
  },
  {
    id: 'pachinko',
    tab: 'casino',
    sub: 'pachinko',
    icon: '🎯',
    tag: '主打機台',
    title: '正宗柏青哥',
    desc: '2D物理鋼珠、裂開役物、確變右打與 TUC 換金',
    a: '#6b1839',
    b: '#290826'
  },
  {
    id: 'pusher',
    tab: 'casino',
    sub: 'pusher',
    icon: '🪙',
    tag: '熱門狂噴',
    title: '日式推幣機',
    desc: '2.5D物理推盤、任務球JP轉盤、翻倍落球與掌紋存幣',
    a: '#6b4408',
    b: '#271404'
  },
  {
    id: 'pinball',
    tab: 'casino',
    sub: 'pinball',
    icon: '🎯',
    tag: '懷舊新作',
    title: '台灣彈珠台',
    desc: '①②③禮品櫥窗、12燈小瑪莉轉圈與手動彈簧拉桿',
    a: '#6e2816',
    b: '#2b0d10'
  },
  {
    id: 'mary',
    tab: 'casino',
    sub: 'mary',
    icon: '🍎',
    tag: '懷舊街機',
    title: '懷舊小瑪莉',
    desc: '24 格經典跑燈、開火車三連燈與猜大小比倍',
    a: '#4c1d24',
    b: '#220b12'
  },
  {
    id: 'blackjack',
    tab: 'casino',
    sub: 'blackjack',
    icon: '🃏',
    tag: '經典牌桌',
    title: '經典 21 點',
    desc: '祖母綠牌桌對決莊家，Blackjack 賠 1.5 倍',
    a: '#0d543e',
    b: '#06261d'
  },
  {
    id: 'sevens',
    tab: 'casino',
    sub: 'sevens',
    icon: '7️⃣',
    tag: '2～4人對戰',
    title: '排七',
    desc: '自由選 2～4 人四花色接龍、蓋牌比點與斷龍完勝 ×2',
    a: '#065f46',
    b: '#022c22'
  },
  {
    id: 'bigtwo',
    tab: 'casino',
    sub: 'bigtwo',
    icon: '✌️',
    tag: '2～4人對戰',
    title: '大老二',
    desc: '台灣標準規則、鐵支同花順怪物牌與智慧提示出牌',
    a: '#155e75',
    b: '#083344'
  },
  {
    id: 'chinesepoker',
    tab: 'casino',
    sub: 'chinesepoker',
    icon: '🃏',
    tag: '2～4人比水',
    title: '十三支',
    desc: '一鍵智慧理牌、頭中尾逐墩翻牌、打槍與全壘打 ×2',
    a: '#1e3a8a',
    b: '#0f172a'
  },
  {
    id: 'solitaire',
    tab: 'casino',
    sub: 'solitaire',
    icon: '🃏',
    tag: '單人挑戰',
    title: '經典接龍',
    desc: '點擊自動移牌＋拖曳雙操作、自動收牌與通關 5 倍獎金',
    a: '#115e59',
    b: '#042f2e'
  },
  {
    id: 'mahjong',
    tab: 'casino',
    sub: 'mahjong',
    icon: '🀄',
    tag: '2人快打 / 4人正宗',
    title: '台灣麻將',
    desc: '136 張正宗四人 16 張算台結算、一炮多響與二人極速模式',
    a: '#104f4d',
    b: '#082629'
  },
  {
    id: 'monopoly',
    tab: 'monopoly',
    sub: null,
    icon: '🎲',
    tag: '獨立存檔',
    title: '娛樂城大富翁',
    desc: '20 格環形棋盤買地升級、賭場挑戰與免單比大小',
    a: '#1f3668',
    b: '#0f172a'
  },
  {
    id: 'adventure',
    tab: 'adventure',
    sub: null,
    icon: '⚔️',
    tag: '零本金闖關',
    title: '賭神之塔',
    desc: '7 層分岔爬塔選路、黑市商店、隨機事件與 12 種遺物',
    a: '#4c1d6e',
    b: '#1e0b2e'
  },
  {
    id: 'pvp',
    tab: 'pvp',
    sub: null,
    icon: '⚔️',
    tag: '即時連線・AI補位',
    title: '多人對戰大廳',
    desc: '全館 22 款 2～4 人開房 PK、錦標賽與 AI 自動補位',
    a: '#6d28d9',
    b: '#3b0764'
  },
  {
    id: 'xiangqi',
    tab: 'xiangqi',
    sub: null,
    icon: '♟️',
    tag: '6 大玩法・紅木專區',
    title: '象棋專區',
    desc: '大盤象棋、台灣暗棋、象棋麻將、揭棋、10關殘局與三張比大',
    a: '#6b2c12',
    b: '#2a0f06'
  },
  {
    id: 'dice',
    tab: 'dice',
    sub: null,
    icon: '🎲',
    tag: '6 大玩法・紅黑金',
    title: '骰子專區',
    desc: '吹牛、比大小、台灣十八啦、澳門骰寶、貪心骰子與骰子梭哈',
    a: '#6b1122',
    b: '#26060d'
  },
  {
    id: 'stock',
    tab: 'stock',
    sub: null,
    icon: '📈',
    tag: '紅漲綠跌',
    title: '模擬股市',
    desc: '6 檔台灣概念股、K線看盤、紅黑卡鎖漲跌停與短線交易',
    a: '#7f1d1d',
    b: '#1e1b4b'
  }
];

let unsubscribe = null;
let unsubOnline = null;
let unsubFont = null;
let stockCtrl = null;

export function mount(container, { navigate }) {
  const render = () => {
    const s = wallet.getState();
    const vip = wallet.getVipInfo(s.maxBalance);
    const needRelief = wallet.canClaimRelief();
    const on = onlineService.getState();
    const fs = getFontScale();

    container.innerHTML = `
      <div class="lobby-wrap">
        <section class="lobby-hero">
          <div class="lobby-online-row">
            <button type="button" class="lobby-profile-pill" id="lobby-profile-btn" title="點擊編輯暱稱與頭像">
              <span>${esc(on.profile.avatar)}</span>
              <b>${esc(on.profile.nickname)}</b>
              <span class="lobby-prof-edit">✏️</span>
            </button>
            <span class="lobby-presence-pill ${on.status === 'online' ? 'online' : ''}">
              ${on.status === 'online' ? `🟢 線上人數：${on.onlineCount} 人` : '🟡 離線單機'}
            </span>
          </div>

          <div class="lobby-font-bar" role="group" aria-label="全站字體大小切換">
            <span class="lobby-font-lbl">👓 字體</span>
            <div class="lobby-font-opts">
              <button type="button" class="lobby-font-opt ${fs === 'normal' ? 'active' : ''}" data-fs="normal">標準</button>
              <button type="button" class="lobby-font-opt ${fs === 'large' ? 'active' : ''}" data-fs="large">大字</button>
              <button type="button" class="lobby-font-opt ${fs === 'xlarge' ? 'active' : ''}" data-fs="xlarge">特大</button>
            </div>
          </div>

          <div class="lobby-jackpot-banner" id="lobby-jp-banner">
            <span>🏆 全服共池 JACKPOT</span>
            <b>${fmt(on.jackpotPool)}</b>
          </div>

          <button type="button" class="lobby-pvp-cta" id="lobby-pvp-btn">
            ⚔️ 多人對戰大廳（全館 22 款・AI 自動補位）
          </button>
          <button type="button" class="lobby-xq-cta" id="lobby-xq-btn">
            🏮 ♟️ 象棋專區（6 大玩法・單人 AI / 連線開房）
          </button>
          <button type="button" class="lobby-dice-cta" id="lobby-dice-btn">
            🎲 骰子專區（6 大玩法・吹牛／十八啦／骰寶）
          </button>

          <div class="lobby-brand">
            <div>
              <h1>Grand Casino 皇家娛樂城</h1>
              <div class="lobby-brand-sub">單手直式暢玩 · 共用籌碼 · 雲端同步</div>
            </div>
            <div class="vip-badge">${vip.current.icon} ${vip.current.name}</div>
          </div>

          <div class="lobby-stats">
            <div class="stat-box">
              <div class="stat-label">目前籌碼</div>
              <div class="stat-val">${fmt(s.balance)}</div>
            </div>
            <div class="stat-box">
              <div class="stat-label">歷史最高</div>
              <div class="stat-val">${fmt(s.maxBalance)}</div>
            </div>
            <div class="stat-box">
              <div class="stat-label">累計獎金</div>
              <div class="stat-val">${fmt(s.totalWins)}</div>
            </div>
          </div>

          <div class="vip-progress-wrap">
            <div class="vip-progress-meta">
              <span>${vip.next ? `距離 ${vip.next.name}` : '已達最高至尊稱號！'}</span>
              <span>${vip.progress}%</span>
            </div>
            <div class="vip-bar">
              <div class="vip-bar-fill" style="width:${vip.progress}%"></div>
            </div>
          </div>
        </section>

        ${needRelief ? `
          <div class="lobby-relief-banner">
            <span>🆘 籌碼低於 500，可領取破產救濟金！</span>
            <button type="button" class="btn-gold lobby-relief-cta" id="lobby-relief-btn">領取 +3,000</button>
          </div>
        ` : ''}

        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <div class="lobby-section-title">🎯 精選遊戲館（共 17 款）</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn-gold lobby-tool-btn" id="lobby-lb-btn">🏆 全服富豪榜</button>
            <button type="button" class="btn-gold lobby-tool-btn" id="lobby-history-btn">📜 戰績紀錄</button>
            <button type="button" class="btn-dark lobby-tool-btn" id="lobby-preview-fx-btn">🎆 預覽</button>
          </div>
        </div>

        <div class="game-grid">
          ${GAMES.map((g) => `
            <button type="button" class="game-card" data-tab="${g.tab}" data-sub="${g.sub || ''}" style="--card-a:${g.a};--card-b:${g.b};">
              <span class="game-card-tag">${g.tag}</span>
              <div class="game-card-icon">${g.icon}</div>
              <div class="game-card-title">${g.title}</div>
              <div class="game-card-desc">${g.desc}</div>
            </button>
          `).join('')}
        </div>
      </div>
    `;

    container.querySelectorAll('.game-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        audio.btn();
        const tab = btn.dataset.tab;
        if (tab === 'stock') {
          stockCtrl?.close();
          stockMarket.reload();
          stockCtrl = openStockTerminal(document.querySelector('#app-shell') || container, {
            defaultLive: true,
            onClose: () => {
              stockCtrl = null;
              render();
            }
          });
          return;
        }
        const sub = btn.dataset.sub || undefined;
        navigate(tab, sub);
      });
    });

    const reliefBtn = container.querySelector('#lobby-relief-btn');
    if (reliefBtn) {
      reliefBtn.addEventListener('click', () => {
        if (wallet.claimRelief()) {
          audio.win();
          showToast('已領取破產救濟金 +3,000 籌碼！', 'gold');
        }
      });
    }

    container.querySelector('#lobby-pvp-btn')?.addEventListener('click', () => {
      audio.btn();
      navigate('pvp');
    });

    container.querySelector('#lobby-xq-btn')?.addEventListener('click', () => {
      audio.chessClack();
      navigate('xiangqi');
    });

    container.querySelector('#lobby-dice-btn')?.addEventListener('click', () => {
      audio.diceCupShake();
      navigate('dice');
    });

    container.querySelector('#lobby-profile-btn')?.addEventListener('click', () => {
      audio.btn();
      openProfileModal(document.querySelector('#app-shell') || container);
    });

    container.querySelector('#lobby-lb-btn')?.addEventListener('click', () => {
      audio.btn();
      openLeaderboardModal(document.querySelector('#app-shell') || container);
    });

    container.querySelector('#lobby-history-btn')?.addEventListener('click', () => {
      audio.btn();
      openGameHistoryModal(document.querySelector('#app-shell') || container);
    });

    container.querySelectorAll('.lobby-font-opt').forEach((btn) => {
      btn.addEventListener('click', () => {
        audio.btn();
        const next = setFontScale(btn.dataset.fs);
        showToast(FONT_SCALE_META[next].toast, 'gold');
      });
    });

    container.querySelector('#lobby-preview-fx-btn')?.addEventListener('click', () => {
      audio.unlock();
      pachinkoFX.playGrandPreview();
    });
  };

  render();
  unsubscribe = wallet.subscribe(render);
  unsubOnline = onlineService.subscribe(render);
  unsubFont = subscribeFontScale(render);
}

export function unmount() {
  if (stockCtrl) {
    stockCtrl.close();
    stockCtrl = null;
  }
  if (unsubscribe) {
    unsubscribe();
    unsubscribe = null;
  }
  if (unsubOnline) {
    unsubOnline();
    unsubOnline = null;
  }
  if (unsubFont) {
    unsubFont();
    unsubFont = null;
  }
}
