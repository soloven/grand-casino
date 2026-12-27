import { wallet } from '../../core/wallet.js';
import { audio } from '../../core/audio.js';
import { fx } from '../../core/fx.js';
import { onlineService } from '../../core/onlineService.js';
import { roomService, AI_BACKFILL_POOL } from '../../core/roomService.js';
import { fmt, showToast } from '../../core/ui.js';
import { rollDice, evalSibala, compareSibala } from './diceRules.js';
import { DICE_QUICK_CHATS, renderDieHtml, renderRoosterBowlHtml, renderQuickChatBar, showDiceBubble } from './diceVisual.js';

const arr = (v) => (Array.isArray(v) ? v : []);
const obj = (v) => (v && typeof v === 'object' ? v : {});
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function makeSibalaState(order, roundNum = 1, activeUids = null) {
  const pool = activeUids && activeUids.length ? activeUids : order;
  return {
    game: 'dice_sibala',
    order,
    activeUids: pool,
    roundNum,
    turnIdx: 0,
    phase: 'roll', // 'roll' | 'ended'
    results: {}, // { [uid]: { dice, eval } }
    bowlDice: [1, 4, 4, 6],
    rolling: false,
    winnerUids: [],
    isTieBreak: Boolean(activeUids && activeUids.length < order.length),
    log: '公雞碗就緒！輪流丟進 4 顆紅黑骰比點數！'
  };
}

export function createInitialSibalaState(room) {
  const seats = roomService.getSeatsArray(room).filter(Boolean).slice(0, 4);
  return makeSibalaState(seats.map((s) => s.uid), 1);
}

export function mountSibala(container, opts = {}) {
  const mode = opts.mode === 'pvp' ? 'pvp' : 'solo';
  const ante = Number(opts.room?.ante || opts.ante || 500);
  const onLeave = opts.onLeave || opts.onBack || (() => {});
  const onFinish = opts.onFinish || null;

  let alive = true;
  let curRoom = opts.room || null;
  let myUid = opts.myUid || 'solo_player';
  let soloSeats = [];
  let soloGs = null;
  let aiTimer = 0;
  let rollTimer = 0;
  let busy = false;
  let lastActionIds = {};
  let settledRound = -1;
  let lastChatTs = 0;

  const isHost = () => (mode === 'solo' ? true : curRoom?.hostUid === myUid);
  const getGs = () => (mode === 'solo' ? soloGs : curRoom?.gameState);
  const getSeats = () => (mode === 'solo' ? soloSeats : roomService.getSeatsArray(curRoom).filter(Boolean).slice(0, 4));
  const seatInfo = (uid) => getSeats().find((s) => s.uid === uid) || { uid, nickname: '玩家', avatar: '🥣', isAI: true };
  const isAiUid = (uid) => (mode === 'solo' ? uid !== myUid : Boolean(seatInfo(uid).isAI || seatInfo(uid).connected === false));

  if (mode === 'solo') {
    const prof = onlineService.getState().profile;
    soloSeats = [
      { uid: 'solo_player', nickname: prof?.nickname || '你', avatar: prof?.avatar || '😎', isAI: false },
      ...AI_BACKFILL_POOL.slice(0, 3).map((a) => ({ uid: a.id, nickname: a.nickname, avatar: a.avatar, isAI: true }))
    ];
    soloGs = makeSibalaState(soloSeats.map((s) => s.uid), 1);
  }

  const commit = async (nextGs) => {
    if (mode === 'solo') {
      soloGs = nextGs;
      render();
      scheduleAi();
      return;
    }
    await roomService.updateGameState(curRoom.code, nextGs, true);
  };

  const doThrowFor = async (uid) => {
    const gs = getGs();
    if (!gs || gs.phase !== 'roll' || busy) return;
    const active = arr(gs.activeUids);
    if (active[gs.turnIdx] !== uid) return;
    busy = true;
    audio.diceBowlRoll();
    const d = rollDice(4);
    const ev = evalSibala(d);
    await commit({ ...gs, bowlDice: d, rolling: true, log: `${seatInfo(uid).nickname} 擲骰中…` });
    rollTimer = window.setTimeout(async () => {
      if (!alive) { busy = false; return; }
      const g = getGs();
      if (!g) { busy = false; return; }
      if (!ev.valid) {
        showDiceBubble(container, seatInfo(uid).nickname, '🔄 無面！免費再丟一次！');
        await commit({ ...g, bowlDice: d, rolling: false, log: `${seatInfo(uid).nickname} 擲出【無面】！自動免費重丟` });
        busy = false;
        return;
      }
      if (ev.points === 12) showDiceBubble(container, seatInfo(uid).nickname, '🥣 十八啦！！');
      if (ev.leopard) showDiceBubble(container, seatInfo(uid).nickname, '💥 一色豹子通殺 ×2！');

      const nextResults = { ...obj(g.results), [uid]: { dice: d, eval: ev } };
      const nextIdx = g.turnIdx + 1;
      if (nextIdx < active.length) {
        await commit({
          ...g,
          bowlDice: d,
          rolling: false,
          results: nextResults,
          turnIdx: nextIdx,
          log: `${seatInfo(uid).nickname} 擲出【${ev.label}】！輪到 ${seatInfo(active[nextIdx]).nickname}`
        });
      } else {
        // 全員出點 → 比大小（若平手則加賽）
        let best = null;
        let winners = [];
        for (const u of active) {
          const rEv = nextResults[u].eval;
          if (!best || compareSibala(rEv, best) > 0) {
            best = rEv;
            winners = [u];
          } else if (compareSibala(rEv, best) === 0) {
            winners.push(u);
          }
        }
        if (winners.length > 1) {
          await commit({
            ...makeSibalaState(arr(g.order), g.roundNum, winners),
            bowlDice: d,
            log: `⚔️ 平手（${best.label}）！平手者進入加賽重丟！`
          });
        } else {
          await commit({
            ...g,
            bowlDice: d,
            rolling: false,
            results: nextResults,
            winnerUids: winners,
            phase: 'ended',
            log: `🏆 ${seatInfo(winners[0]).nickname} 以【${best.label}】奪冠${best.leopard ? '（×2通殺！）' : ''}！`
          });
        }
      }
      busy = false;
    }, 620);
  };

  const scheduleAi = () => {
    if (aiTimer) { window.clearTimeout(aiTimer); aiTimer = 0; }
    if (!alive || !isHost()) return;
    const gs = getGs();
    if (!gs || gs.phase !== 'roll' || gs.rolling) return;
    const uid = arr(gs.activeUids)[gs.turnIdx];
    if (!uid || !isAiUid(uid)) return;
    aiTimer = window.setTimeout(() => {
      if (alive && !busy) doThrowFor(uid);
    }, 850);
  };

  const processActions = async () => {
    if (mode !== 'pvp' || !isHost() || busy || !curRoom?.actions) return;
    for (const [uid, act] of Object.entries(obj(curRoom.actions))) {
      if (!act?.id || lastActionIds[uid] === act.id) continue;
      lastActionIds[uid] = act.id;
      if (act.type === 'throw') await doThrowFor(uid);
    }
  };

  const dispatchThrow = async () => {
    if (mode === 'solo' || isHost()) await doThrowFor(myUid);
    else {
      await roomService.submitPlayerAction(curRoom.code, {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: 'throw',
        ts: Date.now()
      });
    }
  };

  const render = () => {
    if (!alive || !container) return;
    const gs = getGs();
    if (!gs) return;
    const order = arr(gs.order);
    const active = arr(gs.activeUids);
    const curUid = active[gs.turnIdx];
    const myTurn = gs.phase === 'roll' && curUid === myUid && !gs.rolling;
    const winnerUid = arr(gs.winnerUids)[0];

    if (gs.phase === 'ended' && settledRound !== gs.roundNum) {
      settledRound = gs.roundNum;
      const winEv = obj(gs.results)[winnerUid]?.eval;
      const mult = winEv?.leopard ? 2 : 1;
      if (mode === 'solo') {
        if (winnerUid === myUid) {
          const gain = ante * (order.length - 1) * mult;
          wallet.credit(gain, true);
          audio.bigWin();
          fx.goldenRain(36);
          showToast(`🥣 十八啦獲勝！+$${fmt(gain)}`, 'gold');
          if (gain >= 1000) {
            onlineService.publishAnnouncement({
              game: '台灣十八啦',
              amount: gain,
              text: `🥣 恭喜【${onlineService.getState().profile.nickname}】在【台灣十八啦】抱走 +$${fmt(gain)} 籌碼！`
            });
          }
        } else {
          wallet.forceDebit(ante * mult);
          audio.lose();
          showToast(`💸 落敗 -$${fmt(ante * mult)}`, 'error');
        }
      } else if (winnerUid === myUid) {
        audio.bigWin();
        fx.goldenRain(36);
      }
    }

    const diceHtml = arr(gs.bowlDice).map((v) => renderDieHtml(v, { size: 'lg', shaking: gs.rolling })).join('');

    container.innerHTML = `
      <div class="dz-arena">
        <div class="dz-topbar">
          <div>
            <div class="dz-hub-title" style="font-size:15px;">🥣 台灣十八啦（公雞碗）</div>
            <div class="dz-hub-sub">${gs.isTieBreak ? '⚔️ 平手加賽' : `第 ${gs.roundNum} 局`} · 豹子通殺 ×2</div>
          </div>
          <button type="button" class="dz-icon-btn" id="sb-exit-btn">🚪</button>
        </div>

        <div class="dz-seats-row">
          ${order.map((uid) => {
            const info = seatInfo(uid);
            const r = obj(gs.results)[uid];
            const isW = gs.phase === 'ended' && winnerUid === uid;
            return `
              <div class="dz-seat-pill ${curUid === uid && gs.phase === 'roll' ? 'active' : ''} ${uid === myUid ? 'me' : ''}">
                <span class="dz-seat-name">${esc(info.avatar)} ${esc(info.nickname)} ${isW ? '👑' : ''}</span>
                <span class="dz-seat-sub">${r?.eval?.label || (active.includes(uid) ? '待擲骰' : '旁觀')}</span>
              </div>
            `;
          }).join('')}
        </div>

        <div class="dz-status-bar">
          <span>${esc(gs.log || '')}</span>
          <span class="dz-tag-pill">$${fmt(ante)}</span>
        </div>

        <div class="dz-stage-body">
          ${renderRoosterBowlHtml(diceHtml, { rolling: gs.rolling })}
          <div style="text-align:center;font-size:11.5px;color:#fde68a;font-weight:800;">
            一色豹子 ×2 ＞ 十八啦(12) ＞ 11~4 ＞ BG(3) · 無面免費重擲
          </div>
        </div>

        ${renderQuickChatBar('sb')}

        <div class="dz-controls-box">
          ${gs.phase === 'roll' ? `
            <div class="dz-btn-row">
              <button type="button" class="btn-gold" id="sb-throw-btn" ${myTurn ? '' : 'disabled'}>
                ${myTurn ? '🥣 甩進公雞碗！（4骰）' : `等待 ${esc(seatInfo(curUid).nickname)} 擲骰…`}
              </button>
            </div>
          ` : `
            <div class="dz-btn-row">
              <button type="button" class="btn-dark" id="sb-leave-btn">🚪 離開</button>
              ${mode === 'pvp' && isHost() && onFinish ? `<button type="button" class="btn-emerald" id="sb-podium-btn">🏆 頒獎台</button>` : ''}
              ${isHost() ? `<button type="button" class="btn-gold" id="sb-next-btn">🔄 再來一碗</button>` : '<button type="button" class="btn-gold" disabled>等待房主…</button>'}
            </div>
          `}
        </div>
      </div>
    `;

    container.querySelector('#sb-exit-btn')?.addEventListener('click', () => { audio.btn(); onLeave(); });
    container.querySelector('#sb-leave-btn')?.addEventListener('click', () => { audio.btn(); onLeave(); });
    container.querySelector('#sb-throw-btn')?.addEventListener('click', dispatchThrow);
    container.querySelector('#sb-next-btn')?.addEventListener('click', async () => {
      settledRound = -1;
      await commit(makeSibalaState(order, (gs.roundNum || 1) + 1));
    });
    container.querySelector('#sb-podium-btn')?.addEventListener('click', () => {
      const rankings = order.map((uid) => {
        const info = seatInfo(uid);
        const ev = obj(gs.results)[uid]?.eval;
        return { uid, nickname: info.nickname, avatar: info.avatar, isAI: Boolean(info.isAI), score: (ev?.rank || 0) * 100 + (ev?.points || 0), extra: ev?.label || '—' };
      });
      onFinish?.(rankings);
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

  render();
  scheduleAi();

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
      scheduleAi();
    },
    unmount() {
      alive = false;
      if (aiTimer) window.clearTimeout(aiTimer);
      if (rollTimer) window.clearTimeout(rollTimer);
    }
  };
}
