import { wallet } from '../../core/wallet.js';
import { audio } from '../../core/audio.js';
import { fx } from '../../core/fx.js';
import { burstConfig } from '../../core/burstConfig.js';
import { onlineService } from '../../core/onlineService.js';
import { roomService, AI_BACKFILL_POOL } from '../../core/roomService.js';
import { fmt, showToast } from '../../core/ui.js';
import { rollDice, SICBO_BETS, evalSicBoBet } from './diceRules.js';
import { DICE_QUICK_CHATS, renderDieHtml, renderQuickChatBar, showDiceBubble } from './diceVisual.js';

const BET_MS = 15000;
const CHIPS = [100, 500, 1000];
const arr = (v) => (Array.isArray(v) ? v : []);
const obj = (v) => (v && typeof v === 'object' ? v : {});
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function makeSicBoState(order, roundNum = 1) {
  return {
    game: 'dice_sicbo',
    order,
    roundNum,
    phase: 'bet', // 'bet' | 'rolling' | 'result'
    dice: [2, 3, 5],
    bets: {}, // { [uid]: { [betId]: amount } }
    deadline: Date.now() + BET_MS,
    lastSummary: '',
    log: '請選擇籌碼點擊下注格！（圍骰通吃大小單雙）'
  };
}

export function createInitialSicBoState(room) {
  const seats = roomService.getSeatsArray(room).filter(Boolean).slice(0, 4);
  return makeSicBoState(seats.map((s) => s.uid), 1);
}

export function mountSicBo(container, opts = {}) {
  const mode = opts.mode === 'pvp' ? 'pvp' : 'solo';
  const onLeave = opts.onLeave || opts.onBack || (() => {});

  let alive = true;
  let curRoom = opts.room || null;
  let myUid = opts.myUid || 'solo_player';
  let selChip = 100;
  let soloSeats = [];
  let soloGs = null;
  let busy = false;
  let tickTimer = 0;
  let rollTimer = 0;
  let aiTimer = 0;
  let lastActionIds = {};
  let settledRound = -1;
  let lastChatTs = 0;

  const isHost = () => (mode === 'solo' ? true : curRoom?.hostUid === myUid);
  const getGs = () => (mode === 'solo' ? soloGs : curRoom?.gameState);
  const getSeats = () => (mode === 'solo' ? soloSeats : roomService.getSeatsArray(curRoom).filter(Boolean).slice(0, 4));
  const seatInfo = (uid) => getSeats().find((s) => s.uid === uid) || { uid, nickname: '玩家', avatar: '🏮', isAI: true };

  if (mode === 'solo') {
    const prof = onlineService.getState().profile;
    soloSeats = [
      { uid: 'solo_player', nickname: prof?.nickname || '你', avatar: prof?.avatar || '😎', isAI: false },
      ...AI_BACKFILL_POOL.slice(0, 3).map((a) => ({ uid: a.id, nickname: a.nickname, avatar: a.avatar, isAI: true }))
    ];
    soloGs = makeSicBoState(soloSeats.map((s) => s.uid), 1);
  }

  const commit = async (nextGs) => {
    if (mode === 'solo') {
      soloGs = nextGs;
      render();
      return;
    }
    await roomService.updateGameState(curRoom.code, nextGs, true);
  };

  const applyBet = async (uid, betId, amt) => {
    const gs = getGs();
    if (!gs || gs.phase !== 'bet') return;
    if (uid === myUid && !wallet.canAfford(amt)) {
      showToast('籌碼不足！', 'error');
      return;
    }
    if (uid === myUid) {
      if (mode === 'solo') wallet.debit(amt, true);
      else wallet.debitReal(amt, true);
      audio.chip();
    }
    const bets = { ...obj(gs.bets) };
    const mine = { ...obj(bets[uid]) };
    mine[betId] = (Number(mine[betId]) || 0) + amt;
    bets[uid] = mine;
    await commit({ ...gs, bets });
  };

  const doRollNow = async () => {
    const gs = getGs();
    if (!gs || gs.phase !== 'bet' || busy) return;
    busy = true;
    // 幫 AI 補下注
    const bets = { ...obj(gs.bets) };
    arr(gs.order).forEach((uid) => {
      if (seatInfo(uid).isAI && !bets[uid]) {
        const pick = ['big', 'small', 'odd', 'even'][Math.floor(Math.random() * 4)];
        bets[uid] = { [pick]: 100 };
      }
    });
    const d = rollDice(3);
    audio.diceCupShake();
    await commit({ ...gs, bets, dice: d, phase: 'rolling', log: '玻璃大骰盅高速搖動中…' });
    rollTimer = window.setTimeout(async () => {
      if (!alive) { busy = false; return; }
      audio.diceCupLift();
      const s = d[0] + d[1] + d[2];
      const isTriple = d[0] === d[1] && d[1] === d[2];
      const summary = isTriple ? `圍骰 ${d.join('')}（通吃大小單雙）` : `${d.join(' + ')} = ${s} 點（${s >= 11 ? '大' : '小'}・${s % 2 ? '單' : '雙'}）`;
      await commit({ ...getGs(), dice: d, phase: 'result', lastSummary: summary, log: `🎉 開出：${summary}` });
      busy = false;
    }, 680);
  };

  const schedulePvpTimer = () => {
    if (aiTimer) { window.clearTimeout(aiTimer); aiTimer = 0; }
    if (mode !== 'pvp' || !alive || !isHost()) return;
    const gs = getGs();
    if (!gs || gs.phase !== 'bet') return;
    const rem = Math.max(0, (gs.deadline || Date.now()) - Date.now());
    aiTimer = window.setTimeout(() => {
      if (alive && getGs()?.phase === 'bet') doRollNow();
    }, rem + 150);
  };

  const processActions = async () => {
    if (mode !== 'pvp' || !isHost() || busy || !curRoom?.actions) return;
    for (const [uid, act] of Object.entries(obj(curRoom.actions))) {
      if (!act?.id || lastActionIds[uid] === act.id) continue;
      lastActionIds[uid] = act.id;
      if (act.type === 'bet') await applyBet(uid, act.payload?.betId, Number(act.payload?.amt) || 100);
    }
  };

  const placeMyBet = async (betId) => {
    const gs = getGs();
    if (!gs || gs.phase !== 'bet') return;
    if (!wallet.canAfford(selChip)) { showToast('籌碼不足！', 'error'); return; }
    if (mode === 'solo' || isHost()) {
      await applyBet(myUid, betId, selChip);
    } else {
      wallet.debitReal(selChip, true);
      audio.chip();
      await roomService.submitPlayerAction(curRoom.code, {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: 'bet',
        payload: { betId, amt: selChip },
        ts: Date.now()
      });
    }
  };

  const render = () => {
    if (!alive || !container) return;
    const gs = getGs();
    if (!gs) return;
    const myBets = obj(obj(gs.bets)[myUid]);
    const myTotalBet = Object.values(myBets).reduce((a, b) => a + (Number(b) || 0), 0);
    const remSec = Math.max(0, Math.ceil(((gs.deadline || Date.now()) - Date.now()) / 1000));

    // 開獎派彩（每個玩家各自幂等領取）
    if (gs.phase === 'result' && settledRound !== gs.roundNum) {
      settledRound = gs.roundNum;
      let winReturn = 0;
      const d = arr(gs.dice);
      for (const [betId, amt] of Object.entries(myBets)) {
        const res = evalSicBoBet(betId, d);
        if (res.win) {
          winReturn += Number(amt) * (res.odds + 1);
        }
      }
      if (winReturn > 0) {
        const burstRate = burstConfig.getState().globalJackpotRate;
        const bonus = winReturn >= 400 && burstRate > 1.0 && Math.random() < 0.25 ? Math.round(winReturn * 0.25 * (burstRate - 1)) : 0;
        const finalPay = winReturn + bonus;
        if (mode === 'solo') wallet.credit(finalPay, true);
        else wallet.creditReal(finalPay, true);
        audio.bigWin();
        fx.goldenRain(32);
        showToast(`🏮 骰寶中獎！返還 +$${fmt(finalPay)}${bonus ? `（含爆率紅利 +$${fmt(bonus)}）` : ''}`, 'gold');
        if (finalPay >= 1000) {
          onlineService.publishAnnouncement({
            game: '澳門骰寶',
            amount: finalPay,
            text: `🏮 恭喜【${onlineService.getState().profile.nickname}】在【澳門骰寶】贏得 +$${fmt(finalPay)} 籌碼！`
          });
        }
      } else if (myTotalBet > 0) {
        audio.lose();
      }
    }

    const mainBets = SICBO_BETS.filter((b) => b.group === 'main');
    const tripleBets = SICBO_BETS.filter((b) => b.group === 'triple' || b.group === 'specTriple');
    const sumBets = SICBO_BETS.filter((b) => b.group === 'sum');

    container.innerHTML = `
      <div class="dz-arena">
        <div class="dz-topbar">
          <div>
            <div class="dz-hub-title" style="font-size:15px;">🏮 澳門骰寶（Sic Bo）</div>
            <div class="dz-hub-sub">${gs.phase === 'bet' ? `押注倒數 ${remSec}s` : '開獎結算'} · 已押 $${fmt(myTotalBet)}</div>
          </div>
          <button type="button" class="dz-icon-btn" id="sb2-exit-btn">🚪</button>
        </div>

        <div class="dz-sicbo-dome">
          ${arr(gs.dice).map((v) => renderDieHtml(v, { size: 'lg', shaking: gs.phase === 'rolling' })).join('')}
        </div>

        <div class="dz-status-bar">
          <span>${esc(gs.log || '')}</span>
        </div>

        <div class="dz-stage-body" style="justify-content:flex-start;gap:5px;">
          <div class="dz-sicbo-grid">
            ${mainBets.map((b) => `
              <button type="button" class="dz-bet-cell ${myBets[b.id] ? 'has-bet' : ''}" data-sb-bet="${b.id}">
                <b>${b.label}</b>
                <small>1:${b.odds}${myBets[b.id] ? ` · $${myBets[b.id]}` : ''}</small>
              </button>
            `).join('')}
          </div>
          <div class="dz-sicbo-grid triples">
            ${tripleBets.map((b) => `
              <button type="button" class="dz-bet-cell ${myBets[b.id] ? 'has-bet' : ''}" data-sb-bet="${b.id}">
                <b>${b.id === 'anyTriple' ? '任意圍' : b.label}</b>
                <small>1:${b.odds}</small>
              </button>
            `).join('')}
          </div>
          <div class="dz-sicbo-grid sums">
            ${sumBets.map((b) => `
              <button type="button" class="dz-bet-cell ${myBets[b.id] ? 'has-bet' : ''}" data-sb-bet="${b.id}">
                <b>${b.label.replace('點', '')}</b>
                <small>1:${b.odds}</small>
              </button>
            `).join('')}
          </div>
        </div>

        ${renderQuickChatBar('sicbo')}

        <div class="dz-controls-box">
          <div class="dz-ante-chips" style="grid-template-columns:repeat(3,1fr);">
            ${CHIPS.map((amt) => `
              <button type="button" class="dz-ante-btn ${selChip === amt ? 'active' : ''}" data-sb-chip="${amt}">$${fmt(amt)}</button>
            `).join('')}
          </div>
          <div class="dz-btn-row">
            ${gs.phase === 'bet'
              ? (isHost()
                ? `<button type="button" class="btn-gold" id="sb2-roll-btn">🎲 搖開大骰盅！</button>`
                : `<button type="button" class="btn-gold" disabled>等待開獎（${remSec}s）</button>`)
              : (isHost()
                ? `<button type="button" class="btn-gold" id="sb2-next-btn">🔄 下一局押注</button>`
                : `<button type="button" class="btn-gold" disabled>等待房主開新局…</button>`)}
          </div>
        </div>
      </div>
    `;

    container.querySelector('#sb2-exit-btn')?.addEventListener('click', () => { audio.btn(); onLeave(); });
    container.querySelectorAll('[data-sb-chip]').forEach((b) => {
      b.addEventListener('click', () => { selChip = Number(b.dataset.sbChip); audio.btn(); render(); });
    });
    container.querySelectorAll('[data-sb-bet]').forEach((b) => {
      b.addEventListener('click', () => placeMyBet(b.dataset.sbBet));
    });
    container.querySelector('#sb2-roll-btn')?.addEventListener('click', doRollNow);
    container.querySelector('#sb2-next-btn')?.addEventListener('click', async () => {
      settledRound = -1;
      await commit(makeSicBoState(arr(gs.order), (gs.roundNum || 1) + 1));
      schedulePvpTimer();
    });
    container.querySelectorAll('[data-dz-chat]').forEach((b) => {
      b.addEventListener('click', () => {
        const text = DICE_QUICK_CHATS[Number(b.dataset.dzChat)];
        const prof = onlineService.getState().profile;
        audio.btn();
        showDiceBubble(container, prof?.nickname || '你', text);
        if (mode === 'pvp') roomService.sendQuickChat(curRoom.code, text);
      });
    });
  };

  const tick = () => {
    if (!alive) return;
    const gs = getGs();
    if (gs?.phase === 'bet') {
      const sub = container.querySelector('.dz-hub-sub');
      const remSec = Math.max(0, Math.ceil(((gs.deadline || Date.now()) - Date.now()) / 1000));
      const myBets = obj(obj(gs.bets)[myUid]);
      const tot = Object.values(myBets).reduce((a, b) => a + (Number(b) || 0), 0);
      if (sub) sub.textContent = `押注倒數 ${remSec}s · 已押 $${fmt(tot)}`;
    }
    tickTimer = window.setTimeout(tick, 500);
  };

  render();
  tick();
  schedulePvpTimer();

  return {
    update(nextRoom) {
      if (!alive || !nextRoom) return;
      const prevTs = lastChatTs;
      curRoom = nextRoom;
      const chat = nextRoom.feed?.chat;
      if (chat && chat.ts > prevTs) {
        lastChatTs = chat.ts;
        showDiceBubble(container, chat.sender, chat.text);
      }
      render();
      processActions();
      schedulePvpTimer();
    },
    unmount() {
      alive = false;
      if (tickTimer) window.clearTimeout(tickTimer);
      if (rollTimer) window.clearTimeout(rollTimer);
      if (aiTimer) window.clearTimeout(aiTimer);
    }
  };
}
