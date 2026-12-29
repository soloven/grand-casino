import { wallet } from '../../core/wallet.js';
import { audio } from '../../core/audio.js';
import { fx } from '../../core/fx.js';
import { onlineService } from '../../core/onlineService.js';
import { roomService, AI_BACKFILL_POOL } from '../../core/roomService.js';
import { fmt, showToast } from '../../core/ui.js';
import { rollDice, evalSibala, compareSibala } from './diceRules.js';
import { DICE_QUICK_CHATS, mountDiceStage, renderQuickChatBar, showDiceBubble } from './diceVisual.js';
import { recordGameRound } from '../../core/gameHistory.js';
import { openGameHistoryModal } from '../../ui/historyModal.js';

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
    results: {},
    bowlDice: [1, 4, 4, 6],
    rollSeq: 0,
    rolling: false,
    winnerUids: [],
    isTieBreak: Boolean(activeUids && activeUids.length < order.length),
    log: '滑動甩進公雞碗，或點按鈕擲 4 顆紅黑骰！'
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
  let lastRollSeq = -1;

  // 持久化 3 區外殼（避免重繪破壞 60 FPS 3D Canvas）
  container.innerHTML = `
    <div class="dz-arena" id="sb-arena">
      <div id="sb-top-slot" style="display:flex;flex-direction:column;gap:5px;flex-shrink:0;"></div>
      <div class="dz-canvas-slot" id="sb-canvas-slot"></div>
      <div id="sb-bot-slot" style="display:flex;flex-direction:column;gap:5px;flex-shrink:0;"></div>
    </div>
  `;
  const arenaEl = container.querySelector('#sb-arena');
  const topSlot = container.querySelector('#sb-top-slot');
  const canvasSlot = container.querySelector('#sb-canvas-slot');
  const botSlot = container.querySelector('#sb-bot-slot');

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

  const stage = mountDiceStage(canvasSlot, {
    scene: 'bowl',
    count: 4,
    dieSize: 21,
    allowFlick: true,
    hint: '🖐️ 滑動碗內甩骰 · 繞圈撞擊停定',
    initialFaces: arr(getGs()?.bowlDice || [1, 4, 4, 6]),
    onFlickThrow(gesture) {
      const gs = getGs();
      if (gs?.phase === 'roll' && arr(gs.activeUids)[gs.turnIdx] === myUid && !gs.rolling) {
        dispatchThrow(gesture);
      }
    }
  });

  const commit = async (nextGs) => {
    if (mode === 'solo') {
      soloGs = nextGs;
      render();
      scheduleAi();
      return;
    }
    await roomService.updateGameState(curRoom.code, nextGs, true);
  };

  const doThrowFor = async (uid, gesture = null) => {
    const gs = getGs();
    if (!gs || gs.phase !== 'roll' || busy) return;
    const active = arr(gs.activeUids);
    if (active[gs.turnIdx] !== uid) return;
    busy = true;
    const d = rollDice(4);
    const ev = evalSibala(d);
    const nextSeq = (gs.rollSeq || 0) + 1;
    await commit({
      ...gs,
      bowlDice: d,
      rollSeq: nextSeq,
      rolling: true,
      log: `${seatInfo(uid).nickname} 甩進公雞碗…`
    });
    lastRollSeq = nextSeq;
    stage.throwDice(d, {
      power: gesture?.power || 1.12,
      dirX: gesture?.dirX || 0.4,
      dirY: gesture?.dirY || -0.25
    });

    rollTimer = window.setTimeout(async () => {
      if (!alive) { busy = false; return; }
      const g = getGs();
      if (!g) { busy = false; return; }
      if (!ev.valid) {
        showDiceBubble(arenaEl, seatInfo(uid).nickname, '🔄 無面！免費再丟一次！');
        await commit({ ...g, bowlDice: d, rolling: false, log: `${seatInfo(uid).nickname} 擲出【無面】！自動免費重丟` });
        busy = false;
        return;
      }
      if (ev.points === 12) showDiceBubble(arenaEl, seatInfo(uid).nickname, '🥣 十八啦！！');
      if (ev.leopard) showDiceBubble(arenaEl, seatInfo(uid).nickname, '💥 一色豹子通殺 ×2！');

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
        let best = null;
        let winners = [];
        for (const u of active) {
          const rEv = nextResults[u].eval;
          if (!best || compareSibala(rEv, best) > 0) { best = rEv; winners = [u]; }
          else if (compareSibala(rEv, best) === 0) winners.push(u);
        }
        if (winners.length > 1) {
          await commit({
            ...makeSibalaState(arr(g.order), g.roundNum, winners),
            bowlDice: d,
            rollSeq: nextSeq,
            log: `⚔️ 平手（${best.label}）！加賽重丟！`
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
    }, 1050);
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
    }, 900);
  };

  const processActions = async () => {
    if (mode !== 'pvp' || !isHost() || busy || !curRoom?.actions) return;
    for (const [uid, act] of Object.entries(obj(curRoom.actions))) {
      if (!act?.id || lastActionIds[uid] === act.id) continue;
      lastActionIds[uid] = act.id;
      if (act.type === 'throw') await doThrowFor(uid, act.payload?.gesture);
    }
  };

  const dispatchThrow = async (gesture = null) => {
    if (mode === 'solo' || isHost()) await doThrowFor(myUid, gesture);
    else {
      await roomService.submitPlayerAction(curRoom.code, {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: 'throw',
        payload: { gesture },
        ts: Date.now()
      });
    }
  };

  const render = () => {
    if (!alive) return;
    const gs = getGs();
    if (!gs) return;
    const order = arr(gs.order);
    const active = arr(gs.activeUids);
    const curUid = active[gs.turnIdx];
    const myTurn = gs.phase === 'roll' && curUid === myUid && !gs.rolling;
    const winnerUid = arr(gs.winnerUids)[0];

    // 同步遠端 3D 碗公擲骰動畫
    if ((gs.rollSeq || 0) > lastRollSeq && gs.rolling) {
      lastRollSeq = gs.rollSeq;
      stage.throwDice(arr(gs.bowlDice), { power: 1.12, dirX: 0.4, dirY: -0.25 });
    } else if (!gs.rolling) {
      stage.setFacesInstant(arr(gs.bowlDice));
    }

    if (gs.phase === 'ended' && settledRound !== gs.roundNum) {
      settledRound = gs.roundNum;
      const winEv = obj(gs.results)[winnerUid]?.eval;
      const mult = winEv?.leopard ? 2 : 1;
      const iWon = winnerUid === myUid;
      let payout = 0;
      const stake = ante * mult;
      if (mode === 'solo') {
        if (iWon) {
          const gain = stake * (order.length - 1);
          payout = stake + gain;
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
          wallet.forceDebit(stake);
          audio.lose();
          showToast(`💸 落敗 -$${fmt(stake)}`, 'error');
        }
      } else if (iWon) {
        payout = stake * order.length;
        audio.bigWin();
        fx.goldenRain(36);
      }
      const myRes = obj(gs.results)[myUid];
      const myDice = arr(myRes?.dice);
      const winInfo = seatInfo(winnerUid);
      recordGameRound({
        gameId: 'sibala',
        mode: mode === 'solo' ? '單人' : '多人對戰',
        bet: stake,
        payout,
        net: payout - stake,
        resultBadge: iWon ? `勝・${myRes?.eval?.label || '贏'}` : `敗・${myRes?.eval?.label || '輸'}`,
        detailText: `我的骰點：${myRes?.eval?.label || '—'}｜贏家 ${winInfo.nickname}：${winEv?.label || '—'}${mult > 1 ? '（豹子×2）' : ''}`,
        visualData: myDice.length ? { type: 'dice', values: myDice } : null,
        isWin: iWon,
        isBigWin: iWon && Boolean(winEv?.leopard)
      });
    }

    topSlot.innerHTML = `
      <div class="dz-topbar">
        <div>
          <div class="dz-hub-title" style="font-size:15px;">🥣 台灣十八啦（3D 公雞碗）</div>
          <div class="dz-hub-sub">${gs.isTieBreak ? '⚔️ 平手加賽' : `第 ${gs.roundNum} 局`} · 豹子通殺 ×2</div>
        </div>
        <div class="dz-top-btns">
          <button type="button" class="gh-entry-btn" id="sb-hist-btn" aria-label="遊玩紀錄">📜 紀錄</button>
          <button type="button" class="dz-icon-btn" id="sb-exit-btn">🚪</button>
        </div>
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
    `;

    botSlot.innerHTML = `
      <div style="text-align:center;font-size:10.5px;color:#fde68a;font-weight:800;">
        一色豹子 ×2 ＞ 十八啦(12) ＞ 11~4 ＞ BG(3) · 無面免費重擲
      </div>
      ${renderQuickChatBar('sb')}
      <div class="dz-controls-box">
        ${gs.phase === 'roll' ? `
          <div class="dz-btn-row">
            <button type="button" class="btn-gold" id="sb-throw-btn" ${myTurn ? '' : 'disabled'}>
              ${myTurn ? '🥣 甩進公雞碗！（或手滑碗內）' : `等待 ${esc(seatInfo(curUid).nickname)} 擲骰…`}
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
    `;

    topSlot.querySelector('#sb-hist-btn')?.addEventListener('click', () => {
      audio.btn();
      openGameHistoryModal(arenaEl, { gameId: 'sibala' });
    });
    topSlot.querySelector('#sb-exit-btn')?.addEventListener('click', () => { audio.btn(); onLeave(); });
    botSlot.querySelector('#sb-leave-btn')?.addEventListener('click', () => { audio.btn(); onLeave(); });
    botSlot.querySelector('#sb-throw-btn')?.addEventListener('click', () => dispatchThrow(null));
    botSlot.querySelector('#sb-next-btn')?.addEventListener('click', async () => {
      settledRound = -1;
      await commit(makeSibalaState(order, (gs.roundNum || 1) + 1));
    });
    botSlot.querySelector('#sb-podium-btn')?.addEventListener('click', () => {
      const rankings = order.map((uid) => {
        const info = seatInfo(uid);
        const ev = obj(gs.results)[uid]?.eval;
        return { uid, nickname: info.nickname, avatar: info.avatar, isAI: Boolean(info.isAI), score: (ev?.rank || 0) * 100 + (ev?.points || 0), extra: ev?.label || '—' };
      });
      onFinish?.(rankings);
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
        showDiceBubble(arenaEl, chat.sender, chat.text);
      }
      render();
      processActions();
      scheduleAi();
    },
    unmount() {
      alive = false;
      if (aiTimer) window.clearTimeout(aiTimer);
      if (rollTimer) window.clearTimeout(rollTimer);
      stage.destroy();
    }
  };
}
