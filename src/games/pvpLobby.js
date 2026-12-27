import { audio } from '../core/audio.js';
import { fx } from '../core/fx.js';
import { wallet } from '../core/wallet.js';
import {
  roomService,
  PVP_CATEGORIES,
  PVP_GAMES,
  PVP_GAME_MAP,
  PVP_ANTE_OPTIONS,
  getPrizeSplitText
} from '../core/roomService.js';
import { mountTournamentStage } from '../core/tournamentHud.js';
import { fmt, showToast } from '../core/ui.js';

import * as pachinkoGame from './pachinko.js';
import * as coinPusherGame from './coinPusher.js';
import * as pinballMaryGame from './pinballMary.js';
import * as slotGame from './slot.js';
import * as maryGame from './mary.js';
import * as adventureGame from './adventure.js';

import { createInitialMonopolyPvpState, mountMonopolyPvp } from './pvp/monopolyPvp.js';
import { createInitialBlackjackState, mountBlackjackPvp } from './pvp/blackjackPvp.js';
import { createInitialMahjongState, mountMahjongPvp } from './pvp/mahjongPvp.js';
import { createInitialTwMahjongState, mountTaiwanMahjong } from './mahjong/taiwanMahjong.js';
import { TW_STAKE_PRESETS } from './mahjong/twRules.js';
import { createInitialLiarState, mountLiarsDice } from './dice/liarsDice.js';
import { createInitialHighLowState, mountDiceHighLow } from './dice/diceHighLow.js';
import { createInitialSibalaState, mountSibala } from './dice/sibala.js';
import { createInitialSicBoState, mountSicBo } from './dice/sicBo.js';
import { createInitialGreedState, mountGreedDice } from './dice/greedDice.js';
import { createInitialDicePokerState, mountDicePoker } from './dice/dicePoker.js';
import { createInitialStockPvpState, mountStockPvp } from './pvp/stockPvp.js';
import { createInitialClassicPvpState, mountClassicXiangqi } from './xiangqi/classicXiangqi.js';
import { createInitialBanqiPvpState, mountBanqi } from './xiangqi/banqi.js';
import { createInitialXiangqiMahjongState, mountXiangqiMahjong } from './xiangqi/xiangqiMahjong.js';
import { createInitialJieqiPvpState, mountJieqi } from './xiangqi/jieqi.js';
import { createInitialShowdownState, mountXiangqiShowdown } from './xiangqi/xiangqiShowdown.js';

const TOURNEY_MODULES = {
  pachinko_tourney: pachinkoGame,
  pusher_tourney: coinPusherGame,
  pinball_tourney: pinballMaryGame,
  slot_tourney: slotGame,
  mary_tourney: maryGame,
  tower_pvp: adventureGame
};

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildInitialGameState(gameId, room) {
  if (gameId === 'monopoly_pvp') return createInitialMonopolyPvpState(room);
  if (gameId === 'blackjack_pvp') return createInitialBlackjackState(room);
  if (gameId === 'mahjong_pvp') return createInitialMahjongState(room);
  if (gameId === 'mahjong_tw4') return createInitialTwMahjongState(room);
  if (gameId === 'dice_liar') return createInitialLiarState(room);
  if (gameId === 'dice_highlow') return createInitialHighLowState(room);
  if (gameId === 'dice_sibala') return createInitialSibalaState(room);
  if (gameId === 'dice_sicbo') return createInitialSicBoState(room);
  if (gameId === 'dice_greed') return createInitialGreedState(room);
  if (gameId === 'dice_poker') return createInitialDicePokerState(room);
  if (gameId === 'stock_pvp') return createInitialStockPvpState(room);
  if (gameId === 'xiangqi_classic') return createInitialClassicPvpState(room);
  if (gameId === 'xiangqi_banqi') return createInitialBanqiPvpState(room);
  if (gameId === 'xiangqi_mahjong') return createInitialXiangqiMahjongState(room);
  if (gameId === 'xiangqi_jieqi') return createInitialJieqiPvpState(room);
  if (gameId === 'xiangqi_showdown') return createInitialShowdownState(room);
  return { mode: 'tournament' };
}

let pendingPreset = null;
export function setPendingPvpPreset({ category, gameId, ante, twStake } = {}) {
  pendingPreset = { category, gameId, ante, twStake };
}

let rootEl = null;
let navigateFn = null;
let view = 'browse'; // 'browse' | 'waiting' | 'playing' | 'podium'
let selCategory = 'turn';
let selGameId = 'monopoly_pvp';
let createMax = 4;
let createAnte = 500;
let createTwStake = TW_STAKE_PRESETS[1];
let createAutoAI = true;
let createPrivate = false;
let openRooms = [];
let activeCode = null;
let activeRoom = null;
let activeMatchKey = '';
let activeCtrl = null;
let unsubOpen = null;
let unsubRoom = null;
let unsubWallet = null;

function stopMatch() {
  if (activeCtrl) {
    try { activeCtrl.unmount?.(); } catch {}
    activeCtrl = null;
  }
  activeMatchKey = '';
}

function clearRoomSub() {
  if (unsubRoom) {
    unsubRoom();
    unsubRoom = null;
  }
}

function enterRoom(code) {
  clearRoomSub();
  stopMatch();
  activeCode = code;
  unsubRoom = roomService.subscribeRoom(code, (room) => {
    activeRoom = room;
    if (!room) {
      showToast('房間已關閉或不存在', 'info');
      activeCode = null;
      view = 'browse';
      stopMatch();
      render();
      return;
    }
    if (room.status === 'waiting') {
      stopMatch();
      view = 'waiting';
      render();
    } else if (room.status === 'playing') {
      const mKey = `${room.code}_${room.roundSeq || 1}`;
      if (view !== 'playing' || activeMatchKey !== mKey) {
        const payRes = roomService.ensureEntryFeePaid(room);
        if (!payRes.ok) {
          showToast(payRes.error || '籌碼不足無法入場', 'error');
          roomService.leaveRoom(room.code);
          activeCode = null;
          view = 'browse';
          render();
          return;
        }
        view = 'playing';
        activeMatchKey = mKey;
        mountActiveMatch(room);
      } else {
        activeCtrl?.update?.(room);
      }
    } else if (room.status === 'finished') {
      stopMatch();
      view = 'podium';
      const pRes = roomService.claimPodiumPayout(room);
      if (pRes.prize > 0) {
        audio.bigWin();
        fx.goldenRain(45);
        showToast(`🏆 恭喜第 ${pRes.rank} 名！獲得獎金 +$${fmt(pRes.prize)}`, 'gold');
      } else {
        audio.btn();
      }
      render();
    }
  });
}

function mountActiveMatch(room) {
  if (!rootEl) return;
  stopMatch();
  const gDef = PVP_GAME_MAP[room.gameId];
  const myUid = roomService.getMyUid();
  if (!gDef) return;

  rootEl.innerHTML = `<div class="pvp-stage-shell" id="pvp-stage-shell"></div>`;
  const shell = rootEl.querySelector('#pvp-stage-shell');

  const onFinish = (rankings) => {
    roomService.finishRoom(room.code, rankings);
  };
  const onLeave = async () => {
    audio.btn();
    stopMatch();
    const c = room.code;
    clearRoomSub();
    await roomService.leaveRoom(c);
    activeCode = null;
    activeRoom = null;
    view = 'browse';
    render();
  };

  if (TOURNEY_MODULES[room.gameId]) {
    activeCtrl = mountTournamentStage(shell, {
      room,
      gameDef: gDef,
      gameModule: TOURNEY_MODULES[room.gameId],
      onLeave
    });
    return;
  }

  if (room.gameId === 'monopoly_pvp') {
    activeCtrl = mountMonopolyPvp(shell, { room, myUid, onFinish, onLeave });
  } else if (room.gameId === 'blackjack_pvp') {
    activeCtrl = mountBlackjackPvp(shell, { room, myUid, onFinish, onLeave });
  } else if (room.gameId === 'mahjong_pvp') {
    activeCtrl = mountMahjongPvp(shell, { room, myUid, onFinish, onLeave });
  } else if (room.gameId === 'mahjong_tw4') {
    activeCtrl = mountTaiwanMahjong(shell, { mode: 'pvp', room, myUid, onLeave });
  } else if (room.gameId === 'dice_liar') {
    activeCtrl = mountLiarsDice(shell, { mode: 'pvp', room, myUid, onFinish, onLeave });
  } else if (room.gameId === 'dice_highlow') {
    activeCtrl = mountDiceHighLow(shell, { mode: 'pvp', room, myUid, onFinish, onLeave });
  } else if (room.gameId === 'dice_sibala') {
    activeCtrl = mountSibala(shell, { mode: 'pvp', room, myUid, onFinish, onLeave });
  } else if (room.gameId === 'dice_sicbo') {
    activeCtrl = mountSicBo(shell, { mode: 'pvp', room, myUid, onLeave });
  } else if (room.gameId === 'dice_greed') {
    activeCtrl = mountGreedDice(shell, { mode: 'pvp', room, myUid, onFinish, onLeave });
  } else if (room.gameId === 'dice_poker') {
    activeCtrl = mountDicePoker(shell, { mode: 'pvp', room, myUid, onFinish, onLeave });
  } else if (room.gameId === 'stock_pvp') {
    activeCtrl = mountStockPvp(shell, { room, myUid, onFinish, onLeave });
  } else if (room.gameId === 'xiangqi_classic') {
    activeCtrl = mountClassicXiangqi(shell, { mode: 'pvp', room, myUid, ante: room.ante, onFinish, onLeave });
  } else if (room.gameId === 'xiangqi_banqi') {
    activeCtrl = mountBanqi(shell, { mode: 'pvp', room, myUid, ante: room.ante, onFinish, onLeave });
  } else if (room.gameId === 'xiangqi_mahjong') {
    activeCtrl = mountXiangqiMahjong(shell, { mode: 'pvp', room, myUid, ante: room.ante, onFinish, onLeave });
  } else if (room.gameId === 'xiangqi_jieqi') {
    activeCtrl = mountJieqi(shell, { mode: 'pvp', room, myUid, ante: room.ante, onFinish, onLeave });
  } else if (room.gameId === 'xiangqi_showdown') {
    activeCtrl = mountXiangqiShowdown(shell, { mode: 'pvp', room, myUid, ante: room.ante, onFinish, onLeave });
  }
}

function renderBrowse() {
  const games = PVP_GAMES.filter((g) => g.category === selCategory);
  const gDef = PVP_GAME_MAP[selGameId] || games[0];
  if (gDef && !gDef.allowedCounts.includes(createMax)) {
    createMax = gDef.defaultCount;
  }
  const connLabel = roomService.isUsingFirebase() ? '🟢 雲端即時連線' : '🟡 同機雙分頁模式';

  rootEl.innerHTML = `
    <div class="pvp-wrap">
      <div class="pvp-head">
        <div>
          <div class="pvp-title">⚔️ 全館多人對戰大廳</div>
          <div class="pvp-sub">${connLabel} · 支援 AI 自動補位</div>
        </div>
        <button type="button" class="btn-dark pvp-back-btn" id="pvp-home-btn">🏛️ 大廳</button>
      </div>

      <div class="pvp-cat-tabs">
        ${PVP_CATEGORIES.map((c) => `
          <button type="button" class="pvp-cat-btn ${selCategory === c.id ? 'active' : ''}" data-cat="${c.id}">${c.label}</button>
        `).join('')}
      </div>

      <div class="pvp-games-grid">
        ${games.map((g) => `
          <button type="button" class="pvp-game-card ${selGameId === g.id ? 'selected' : ''}" data-gid="${g.id}">
            <div class="pvp-gc-top"><span>${g.icon}</span><small>${g.modeTag}</small></div>
            <div class="pvp-gc-title">${g.title}</div>
            <div class="pvp-gc-desc">${g.desc}</div>
          </button>
        `).join('')}
      </div>

      <section class="pvp-create-box">
        <div class="pvp-box-title">➕ 建立房間：<b>${gDef.icon} ${gDef.short}</b></div>
        <div class="pvp-row">
          <span class="pvp-lbl">人數</span>
          <div class="pvp-chips">
            ${gDef.allowedCounts.map((n) => `
              <button type="button" class="pvp-chip-btn ${createMax === n ? 'active' : ''}" data-cnt="${n}">${n} 人房</button>
            `).join('')}
          </div>
        </div>
        ${gDef.directSettle ? `
          <div class="pvp-row">
            <span class="pvp-lbl">底/台</span>
            <div class="pvp-chips">
              ${TW_STAKE_PRESETS.map((sp) => `
                <button type="button" class="pvp-chip-btn ${createTwStake.id === sp.id ? 'active' : ''}" data-twstake="${sp.id}">${sp.label}</button>
              `).join('')}
            </div>
          </div>
        ` : `
          <div class="pvp-row">
            <span class="pvp-lbl">底注</span>
            <div class="pvp-chips">
              ${PVP_ANTE_OPTIONS.map((amt) => `
                <button type="button" class="pvp-chip-btn ${createAnte === amt ? 'active' : ''}" data-ante="${amt}">$${fmt(amt)}</button>
              `).join('')}
            </div>
          </div>
        `}
        <button type="button" class="pvp-ai-toggle ${createAutoAI ? 'on' : ''}" id="pvp-ai-auto-btn">
          <span>🤖 空位自動由 AI 補滿</span>
          <b>${createAutoAI ? '✅ 開啟' : '關閉'}</b>
        </button>
        <button type="button" class="pvp-ai-toggle ${createPrivate ? '' : 'on'}" id="pvp-private-btn">
          <span>${createPrivate ? '🔒 私密房（僅房號加入）' : '🌐 公開房（大廳可見）'}</span>
          <b>${createPrivate ? '私密' : '公開'}</b>
        </button>
        <div class="pvp-split-hint">${gDef.directSettle ? `🀄 正宗算台直接結算：底 $${fmt(createTwStake.base)} ＋ 台數 × $${fmt(createTwStake.tai)}` : getPrizeSplitText(createMax, createAnte)}</div>
        <button type="button" class="btn-gold pvp-cta-btn" id="pvp-create-btn">${gDef.directSettle ? `🚀 建立四人麻將房（${createTwStake.label}）` : `🚀 建立房間（底注 $${fmt(createAnte)}）`}</button>
      </section>

      <section class="pvp-join-box">
        <div class="pvp-box-title">🔑 輸入 4 碼房號加入</div>
        <div class="pvp-join-row">
          <input type="text" inputmode="numeric" maxlength="4" class="online-input" id="pvp-code-input" placeholder="例如：1234" />
          <button type="button" class="btn-emerald pvp-join-btn" id="pvp-join-btn">加入</button>
        </div>
      </section>

      <section class="pvp-open-box">
        <div class="pvp-box-title">🌐 開放中房間（${openRooms.length}）</div>
        <div class="pvp-open-list">
          ${openRooms.length === 0
            ? '<div class="pvp-empty">目前沒有等待中的房間，快來當房主！</div>'
            : openRooms.map((r) => {
              const gd = PVP_GAME_MAP[r.gameId] || { icon: '🎮', short: r.gameId };
              const cnt = roomService.getSeatsArray(r).filter(Boolean).length;
              return `
                <div class="pvp-open-row">
                  <div class="pvp-or-info">
                    <b>#${r.code} · ${gd.icon} ${gd.short}</b>
                    <small>${cnt}/${r.maxPlayers}人 · 底注 $${fmt(r.ante)}${r.autoFillAI ? ' · 🤖補位' : ''}</small>
                  </div>
                  <button type="button" class="btn-gold pvp-or-join" data-join="${r.code}">⚡ 加入</button>
                </div>
              `;
            }).join('')}
        </div>
      </section>
    </div>
  `;

  rootEl.querySelector('#pvp-home-btn')?.addEventListener('click', () => {
    audio.btn();
    navigateFn?.('lobby');
  });
  rootEl.querySelectorAll('.pvp-cat-btn').forEach((b) => {
    b.addEventListener('click', () => {
      audio.btn();
      selCategory = b.dataset.cat;
      const first = PVP_GAMES.find((g) => g.category === selCategory);
      if (first) { selGameId = first.id; createMax = first.defaultCount; }
      render();
    });
  });
  rootEl.querySelectorAll('.pvp-game-card').forEach((b) => {
    b.addEventListener('click', () => {
      audio.btn();
      selGameId = b.dataset.gid;
      const gd = PVP_GAME_MAP[selGameId];
      if (gd && !gd.allowedCounts.includes(createMax)) createMax = gd.defaultCount;
      render();
    });
  });
  rootEl.querySelectorAll('[data-cnt]').forEach((b) => {
    b.addEventListener('click', () => { audio.btn(); createMax = Number(b.dataset.cnt); render(); });
  });
  rootEl.querySelectorAll('[data-ante]').forEach((b) => {
    b.addEventListener('click', () => { audio.btn(); createAnte = Number(b.dataset.ante); render(); });
  });
  rootEl.querySelectorAll('[data-twstake]').forEach((b) => {
    b.addEventListener('click', () => {
      audio.btn();
      const found = TW_STAKE_PRESETS.find((p) => p.id === b.dataset.twstake);
      if (found) createTwStake = found;
      render();
    });
  });
  rootEl.querySelector('#pvp-ai-auto-btn')?.addEventListener('click', () => {
    audio.btn();
    createAutoAI = !createAutoAI;
    render();
  });
  rootEl.querySelector('#pvp-private-btn')?.addEventListener('click', () => {
    audio.btn();
    createPrivate = !createPrivate;
    render();
  });
  rootEl.querySelector('#pvp-create-btn')?.addEventListener('click', async () => {
    audio.btn();
    const res = await roomService.createRoom({
      gameId: selGameId,
      maxPlayers: createMax,
      ante: createAnte,
      autoFillAI: createAutoAI,
      isPrivate: createPrivate,
      twStake: gDef.directSettle ? createTwStake : null
    });
    if (!res.ok) { showToast(res.error, 'error'); return; }
    showToast(`已建立房間 #${res.code}！`, 'gold');
    enterRoom(res.code);
  });
  rootEl.querySelector('#pvp-join-btn')?.addEventListener('click', async () => {
    audio.btn();
    const code = rootEl.querySelector('#pvp-code-input')?.value?.trim();
    const res = await roomService.joinRoom(code);
    if (!res.ok) { showToast(res.error, 'error'); return; }
    enterRoom(res.code);
  });
  rootEl.querySelectorAll('[data-join]').forEach((b) => {
    b.addEventListener('click', async () => {
      audio.btn();
      const res = await roomService.joinRoom(b.dataset.join);
      if (!res.ok) { showToast(res.error, 'error'); return; }
      enterRoom(res.code);
    });
  });
}

function renderWaiting() {
  const room = activeRoom;
  if (!room) return;
  const gDef = PVP_GAME_MAP[room.gameId] || { icon: '🎮', title: room.gameId, modeTag: '' };
  const myUid = roomService.getMyUid();
  const isHost = room.hostUid === myUid;
  const seats = roomService.getSeatsArray(room);
  const mySeatId = roomService.findMySeatId(room);
  const mySeat = mySeatId ? room.seats[mySeatId] : null;
  const allHumansReady = roomService.getHumanSeats(room).every((s) => s.ready);
  const canStart = isHost && allHumansReady && (room.autoFillAI || seats.filter(Boolean).length >= 2);

  rootEl.innerHTML = `
    <div class="pvp-wrap">
      <div class="pvp-wait-head">
        <div>
          <div class="pvp-code-badge">房號 <b>#${room.code}</b></div>
          <div class="pvp-sub">${gDef.icon} ${gDef.title}（${gDef.modeTag}）</div>
        </div>
        <button type="button" class="btn-dark" id="pvp-copy-code">📋 複製</button>
      </div>

      <div class="pvp-pot-bar">
        ${gDef.directSettle
          ? `<span>🀄 底／台 <b>${room.twStake?.base || 300}底 / ${room.twStake?.tai || 100}台</b></span><span>正宗 16 張直接算台結算（不收固定入場費）</span>`
          : `<span>💰 底注 <b>$${fmt(room.ante)}</b></span><span>${getPrizeSplitText(room.maxPlayers, room.ante)}</span>`}
      </div>

      ${isHost ? `
        <button type="button" class="pvp-ai-toggle ${room.autoFillAI ? 'on' : ''}" id="pvp-wait-ai-toggle">
          <span>🤖 開局空位自動由 AI 補滿</span>
          <b>${room.autoFillAI ? '✅ 開啟' : '關閉'}</b>
        </button>
      ` : `<div class="pvp-info-strip">${room.autoFillAI ? '🤖 房主已開啟 AI 自動補位，開局即刻補滿' : '👥 等待更多真人玩家加入中…'}</div>`}

      <div class="pvp-seats-grid">
        ${seats.map((s, idx) => {
          if (!s) {
            return `
              <div class="pvp-seat-card empty">
                <div class="pvp-seat-empty-txt">[ 🤖 空位（${room.autoFillAI ? '開局自動補 AI' : '等待加入'}） ]</div>
                ${isHost ? `<button type="button" class="btn-dark pvp-seat-act" data-add-ai="${idx}">➕ 立即填入 AI</button>` : ''}
              </div>
            `;
          }
          const isSeatHost = s.uid === room.hostUid;
          return `
            <div class="pvp-seat-card ${s.isAI ? 'is-ai' : ''} ${s.uid === myUid ? 'is-me' : ''}">
              <div class="pvp-sc-row">
                <span class="pvp-sc-av">${esc(s.avatar)}</span>
                <div class="pvp-sc-meta">
                  <b>${esc(s.nickname)} ${isSeatHost ? '👑' : ''}</b>
                  <small>${s.isAI ? '智慧 AI 補位' : s.ready ? '✅ 已準備' : '⏳ 準備中'}</small>
                </div>
              </div>
              ${isHost && s.isAI ? `<button type="button" class="btn-crimson pvp-seat-act" data-rm-ai="${idx}">✕ 移出 AI</button>` : ''}
            </div>
          `;
        }).join('')}
      </div>

      <div class="pvp-wait-actions">
        <button type="button" class="btn-dark" id="pvp-leave-btn">🚪 離開房間</button>
        ${isHost
          ? `<button type="button" class="btn-gold" id="pvp-start-btn" ${canStart ? '' : 'disabled'}>🚀 開始對戰</button>`
          : `<button type="button" class="${mySeat?.ready ? 'btn-crimson' : 'btn-emerald'}" id="pvp-ready-btn">${mySeat?.ready ? '取消準備' : '✅ 準備'}</button>`}
      </div>
    </div>
  `;

  rootEl.querySelector('#pvp-copy-code')?.addEventListener('click', () => {
    audio.btn();
    try { navigator.clipboard?.writeText(room.code); } catch {}
    showToast(`已複製房號 #${room.code}`, 'info');
  });
  rootEl.querySelector('#pvp-wait-ai-toggle')?.addEventListener('click', () => {
    audio.btn();
    roomService.toggleAutoFillAI(room.code);
  });
  rootEl.querySelectorAll('[data-add-ai]').forEach((b) => {
    b.addEventListener('click', () => { audio.btn(); roomService.addAiToSeat(room.code, Number(b.dataset.addAi)); });
  });
  rootEl.querySelectorAll('[data-rm-ai]').forEach((b) => {
    b.addEventListener('click', () => { audio.btn(); roomService.removeAiFromSeat(room.code, Number(b.dataset.rmAi)); });
  });
  rootEl.querySelector('#pvp-ready-btn')?.addEventListener('click', () => {
    audio.btn();
    roomService.toggleReady(room.code);
  });
  rootEl.querySelector('#pvp-start-btn')?.addEventListener('click', async () => {
    audio.kyuin();
    const res = await roomService.startRoom(room.code, (nextRoom) => buildInitialGameState(nextRoom.gameId, nextRoom));
    if (!res.ok) showToast(res.error, 'error');
  });
  rootEl.querySelector('#pvp-leave-btn')?.addEventListener('click', async () => {
    audio.btn();
    const c = room.code;
    clearRoomSub();
    await roomService.leaveRoom(c);
    activeCode = null;
    activeRoom = null;
    view = 'browse';
    render();
  });
}

function renderPodium() {
  const room = activeRoom;
  if (!room || !room.result) return;
  const gDef = PVP_GAME_MAP[room.gameId] || { icon: '🏆', title: '多人對戰' };
  const myUid = roomService.getMyUid();
  const isHost = room.hostUid === myUid;
  const rankings = room.result.rankings || [];

  rootEl.innerHTML = `
    <div class="pvp-wrap pvp-podium-wrap">
      <div class="pvp-podium-card">
        <div class="pvp-pod-badge">🏆 對戰結算頒獎台</div>
        <div class="pvp-pod-title">${gDef.icon} ${gDef.title}</div>
        <div class="pvp-pod-sub">總獎池 $${fmt(room.result.pot || room.potTotal || 0)}</div>
        <div class="pvp-pod-list">
          ${rankings.map((r) => {
            const medal = r.rank === 1 ? '🥇' : r.rank === 2 ? '🥈' : r.rank === 3 ? '🥉' : `#${r.rank}`;
            return `
              <div class="pvp-pod-row rank-${r.rank} ${r.uid === myUid ? 'me' : ''}">
                <span class="pvp-pr-rank">${medal}</span>
                <span class="pvp-pr-av">${esc(r.avatar)}</span>
                <div class="pvp-pr-info">
                  <b>${esc(r.nickname)} ${r.isAI ? '<span class="pvp-ai-tag">AI</span>' : ''}</b>
                  <small>${esc(r.extra || `${fmt(r.score)} 分`)}</small>
                </div>
                <span class="pvp-pr-prize">${r.prize > 0 ? (r.isAI ? '系統回收' : `+$${fmt(r.prize)}`) : '$0'}</span>
              </div>
            `;
          }).join('')}
        </div>
        <div class="pvp-wait-actions">
          <button type="button" class="btn-dark" id="pvp-pod-exit">🚪 返回對戰大廳</button>
          ${isHost
            ? '<button type="button" class="btn-gold" id="pvp-pod-rematch">🔄 原班人馬再戰一局</button>'
            : '<button type="button" class="btn-gold" disabled>等待房主開下一局…</button>'}
        </div>
      </div>
    </div>
  `;

  rootEl.querySelector('#pvp-pod-rematch')?.addEventListener('click', () => {
    audio.btn();
    roomService.rematchRoom(room.code);
  });
  rootEl.querySelector('#pvp-pod-exit')?.addEventListener('click', async () => {
    audio.btn();
    const c = room.code;
    clearRoomSub();
    await roomService.leaveRoom(c);
    activeCode = null;
    activeRoom = null;
    view = 'browse';
    render();
  });
}

function render() {
  if (!rootEl) return;
  if (view === 'waiting') renderWaiting();
  else if (view === 'podium') renderPodium();
  else if (view === 'browse') renderBrowse();
}

export function mount(container, { navigate } = {}) {
  rootEl = container;
  navigateFn = navigate;
  if (pendingPreset) {
    if (pendingPreset.category) selCategory = pendingPreset.category;
    if (pendingPreset.gameId) selGameId = pendingPreset.gameId;
    if (pendingPreset.ante) createAnte = pendingPreset.ante;
    if (pendingPreset.twStake) createTwStake = pendingPreset.twStake;
    const gd = PVP_GAME_MAP[selGameId];
    if (gd) createMax = gd.defaultCount;
    pendingPreset = null;
  }
  if (activeCode) {
    enterRoom(activeCode);
  } else {
    view = 'browse';
    render();
  }
  unsubOpen = roomService.subscribeOpenRooms((list) => {
    openRooms = list;
    if (view === 'browse' && rootEl) renderBrowse();
  });
  unsubWallet = wallet.subscribe(() => {
    if (view === 'browse' && rootEl) {
      // 不打斷輸入框焦點，僅保留簡單狀態
    }
  });
}

export function unmount() {
  stopMatch();
  clearRoomSub();
  if (unsubOpen) { unsubOpen(); unsubOpen = null; }
  if (unsubWallet) { unsubWallet(); unsubWallet = null; }
  rootEl = null;
}
