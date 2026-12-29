import { wallet } from '../../core/wallet.js';
import { audio } from '../../core/audio.js';
import { fx } from '../../core/fx.js';
import { burstConfig } from '../../core/burstConfig.js';
import { onlineService } from '../../core/onlineService.js';
import { roomService, AI_BACKFILL_POOL } from '../../core/roomService.js';
import { fmt, showToast } from '../../core/ui.js';
import { rollDice, SICBO_BETS, evalSicBoBet } from './diceRules.js';
import { DICE_QUICK_CHATS, mountDiceStage, renderQuickChatBar, showDiceBubble } from './diceVisual.js';
import { recordGameRound, getGameHistory } from '../../core/gameHistory.js';
import { openGameHistoryModal } from '../../ui/historyModal.js';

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
    bets: {},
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
  let motorOn = false;

  container.innerHTML = `
    <div class="dz-arena" id="sb2-arena">
      <div id="sb2-top-slot" style="flex-shrink:0;display:flex;flex-direction:column;gap:4px;"></div>
      <div class="dz-canvas-slot compact" id="sb2-canvas-slot"></div>
      <div id="sb2-bot-slot" style="flex:1;min-height:0;display:flex;flex-direction:column;gap:4px;overflow-y:auto;"></div>
    </div>
  `;
  const arenaEl = container.querySelector('#sb2-arena');
  const topSlot = container.querySelector('#sb2-top-slot');
  const canvasSlot = container.querySelector('#sb2-canvas-slot');
  const botSlot = container.querySelector('#sb2-bot-slot');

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

  const stage = mountDiceStage(canvasSlot, {
    scene: 'dome',
    count: 3,
    dieSize: 20,
    initialFaces: [2, 3, 5]
  });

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
    if (uid === myUid && !wallet.canAfford(amt)) { showToast('籌碼不足！', 'error'); return; }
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
    const bets = { ...obj(gs.bets) };
    arr(gs.order).forEach((uid) => {
      if (seatInfo(uid).isAI && !bets[uid]) {
        const pick = ['big', 'small', 'odd', 'even'][Math.floor(Math.random() * 4)];
        bets[uid] = { [pick]: 100 };
      }
    });
    const d = rollDice(3);
    motorOn = true;
    stage.startDomeMotor();
    await commit({ ...gs, bets, dice: d, phase: 'rolling', log: '玻璃大骰盅高速震動中…' });
    rollTimer = window.setTimeout(async () => {
      if (!alive) { busy = false; return; }
      motorOn = false;
      stage.stopDomeMotor(d, async () => {
        if (!alive) return;
        audio.diceCupLift();
        const s = d[0] + d[1] + d[2];
        const isTriple = d[0] === d[1] && d[1] === d[2];
        const summary = isTriple ? `圍骰 ${d.join('')}（通吃大小單雙）` : `${d.join(' + ')} = ${s} 點（${s >= 11 ? '大' : '小'}・${s % 2 ? '單' : '雙'}）`;
        await commit({ ...getGs(), dice: d, phase: 'result', lastSummary: summary, log: `🎉 開出：${summary}` });
        busy = false;
      });
    }, 850);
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
    if (mode === 'solo' || isHost()) await applyBet(myUid, betId, selChip);
    else {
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
    if (!alive) return;
    const gs = getGs();
    if (!gs) return;
    const myBets = obj(obj(gs.bets)[myUid]);
    const myTotalBet = Object.values(myBets).reduce((a, b) => a + (Number(b) || 0), 0);
    const remSec = Math.max(0, Math.ceil(((gs.deadline || Date.now()) - Date.now()) / 1000));

    // 同步非房主端 3D 玻璃罩震動馬達
    if (gs.phase === 'rolling' && !motorOn) {
      motorOn = true;
      stage.startDomeMotor();
    } else if (gs.phase === 'result' && motorOn) {
      motorOn = false;
      stage.stopDomeMotor(arr(gs.dice));
    } else if (gs.phase === 'result') {
      stage.setFacesInstant(arr(gs.dice), { highlightFn: () => true });
    } else if (gs.phase === 'bet') {
      stage.setFacesInstant(arr(gs.dice), { highlightFn: () => false });
    }

    if (gs.phase === 'result' && settledRound !== gs.roundNum) {
      settledRound = gs.roundNum;
      let winReturn = 0;
      const d = arr(gs.dice);
      const betDetails = [];
      for (const [betId, amt] of Object.entries(myBets)) {
        const res = evalSicBoBet(betId, d);
        const def = SICBO_BETS.find((b) => b.id === betId);
        betDetails.push(`${def?.label || betId}$${fmt(amt)}`);
        if (res.win) winReturn += Number(amt) * (res.odds + 1);
      }
      let finalPay = 0;
      let bonus = 0;
      if (winReturn > 0) {
        const burstRate = burstConfig.getState().globalJackpotRate;
        bonus = winReturn >= 400 && burstRate > 1.0 && Math.random() < 0.25 ? Math.round(winReturn * 0.25 * (burstRate - 1)) : 0;
        finalPay = winReturn + bonus;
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
      const dSum = d.reduce((a, b) => a + b, 0);
      const isTriple = d.length === 3 && d[0] === d[1] && d[1] === d[2];
      const badge = isTriple ? `圍骰 ${d.join('')}` : `${dSum >= 11 ? '大' : '小'} ${dSum}點・${dSum % 2 ? '單' : '雙'}`;
      recordGameRound({
        gameId: 'sicbo',
        mode: mode === 'solo' ? '單人' : '多人對戰',
        bet: myTotalBet,
        payout: finalPay,
        net: finalPay - myTotalBet,
        resultBadge: badge,
        detailText: `${d.join(' + ')} = ${dSum} 點｜${betDetails.length ? `押注：${betDetails.join('、')}` : '觀戰未押注'}${bonus ? `（含爆率紅利 +$${fmt(bonus)}）` : ''}`,
        visualData: { type: 'dice', values: d },
        isBigWin: isTriple || finalPay >= 1000
      });
    }

    const mainBets = SICBO_BETS.filter((b) => b.group === 'main');
    const tripleBets = SICBO_BETS.filter((b) => b.group === 'triple' || b.group === 'specTriple');
    const sumBets = SICBO_BETS.filter((b) => b.group === 'sum');
    const roadItems = getGameHistory('sicbo').records.slice(0, 10).reverse();

    topSlot.innerHTML = `
      <div class="dz-topbar">
        <div>
          <div class="dz-hub-title" style="font-size:15px;">🏮 澳門骰寶（3D 玻璃罩）</div>
          <div class="dz-hub-sub" id="sb2-sub-txt">${gs.phase === 'bet' ? `押注倒數 ${remSec}s` : '開獎結算'} · 已押 $${fmt(myTotalBet)}</div>
        </div>
        <div class="dz-top-btns">
          <button type="button" class="gh-entry-btn" id="sb2-hist-btn" aria-label="遊玩紀錄">📜 紀錄</button>
          <button type="button" class="dz-icon-btn" id="sb2-exit-btn">🚪</button>
        </div>
      </div>
      <div class="dz-status-bar"><span>${esc(gs.log || '')}</span></div>
      ${roadItems.length > 0 ? `
        <div class="dz-road-strip" aria-label="近期開獎走勢">
          <span class="dz-road-lbl">📊 走勢</span>
          ${roadItems.map((it) => {
            const vd = it.visualData?.values || [];
            const sum = vd.reduce((a, b) => a + (Number(b) || 0), 0);
            const tri = vd.length === 3 && vd[0] === vd[1] && vd[1] === vd[2];
            const cls = tri ? 'triple' : sum >= 11 ? 'big' : 'small';
            const txt = tri ? '圍' : sum >= 11 ? `大${sum}` : `小${sum}`;
            return `<span class="dz-road-pill ${cls}">${txt}</span>`;
          }).join('')}
        </div>
      ` : ''}
    `;

    botSlot.innerHTML = `
      <div class="dz-sicbo-grid">
        ${mainBets.map((b) => `<button type="button" class="dz-bet-cell ${myBets[b.id] ? 'has-bet' : ''}" data-sb-bet="${b.id}"><b>${b.label}</b><small>1:${b.odds}${myBets[b.id] ? `·$${myBets[b.id]}` : ''}</small></button>`).join('')}
      </div>
      <div class="dz-sicbo-grid triples">
        ${tripleBets.map((b) => `<button type="button" class="dz-bet-cell ${myBets[b.id] ? 'has-bet' : ''}" data-sb-bet="${b.id}"><b>${b.id === 'anyTriple' ? '任圍' : b.label}</b><small>1:${b.odds}</small></button>`).join('')}
      </div>
      <div class="dz-sicbo-grid sums">
        ${sumBets.map((b) => `<button type="button" class="dz-bet-cell ${myBets[b.id] ? 'has-bet' : ''}" data-sb-bet="${b.id}"><b>${b.label.replace('點', '')}</b><small>1:${b.odds}</small></button>`).join('')}
      </div>
      ${renderQuickChatBar('sicbo')}
      <div class="dz-controls-box" style="margin-top:auto;">
        <div class="dz-ante-chips" style="grid-template-columns:repeat(3,1fr);">
          ${CHIPS.map((amt) => `<button type="button" class="dz-ante-btn ${selChip === amt ? 'active' : ''}" data-sb-chip="${amt}">$${fmt(amt)}</button>`).join('')}
        </div>
        <div class="dz-btn-row">
          ${gs.phase === 'bet'
            ? (isHost() ? `<button type="button" class="btn-gold" id="sb2-roll-btn">🎲 震動開獎！</button>` : `<button type="button" class="btn-gold" disabled>等待開獎（${remSec}s）</button>`)
            : (isHost() ? `<button type="button" class="btn-gold" id="sb2-next-btn">🔄 下一局押注</button>` : `<button type="button" class="btn-gold" disabled>等待房主開新局…</button>`)}
        </div>
      </div>
    `;

    topSlot.querySelector('#sb2-hist-btn')?.addEventListener('click', () => {
      audio.btn();
      openGameHistoryModal(arenaEl, { gameId: 'sicbo' });
    });
    topSlot.querySelector('#sb2-exit-btn')?.addEventListener('click', () => { audio.btn(); onLeave(); });
    botSlot.querySelectorAll('[data-sb-chip]').forEach((b) => {
      b.addEventListener('click', () => { selChip = Number(b.dataset.sbChip); audio.btn(); render(); });
    });
    botSlot.querySelectorAll('[data-sb-bet]').forEach((b) => {
      b.addEventListener('click', () => placeMyBet(b.dataset.sbBet));
    });
    botSlot.querySelector('#sb2-roll-btn')?.addEventListener('click', doRollNow);
    botSlot.querySelector('#sb2-next-btn')?.addEventListener('click', async () => {
      settledRound = -1;
      await commit(makeSicBoState(arr(gs.order), (gs.roundNum || 1) + 1));
      schedulePvpTimer();
    });
    botSlot.querySelectorAll('[data-dz-chat]').forEach((b) => {
      b.addEventListener('click', () => {
        const text = DICE_QUICK_CHATS[Number(b.dataset.dzChat)];
        const prof = onlineService.getState().profile;
        audio.btn();
        showDiceBubble(arenaEl, prof?.nickname || '你', text);
        if (mode === 'pvp') roomService.sendQuickChat(curRoom.code, text);
      });
    });
  };

  const tick = () => {
    if (!alive) return;
    const gs = getGs();
    if (gs?.phase === 'bet') {
      const sub = topSlot.querySelector('#sb2-sub-txt');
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
        showDiceBubble(arenaEl, chat.sender, chat.text);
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
      stage.destroy();
    }
  };
}
