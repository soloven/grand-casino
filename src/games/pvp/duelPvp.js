import { audio } from '../../core/audio.js';
import { roomService } from '../../core/roomService.js';

const DICE_FACES = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
const SLOT_ICONS = ['🍒', '🍊', '🍉', '🥟', '7️⃣'];
const ROUND_NAMES = ['', '第 1 局：雙骰比大小', '第 2 局：迷你拉霸', '第 3 局：決勝三骰'];
const ROUND_SEC = 12;

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function rollRoundOutcome(roundNum) {
  if (roundNum === 1) {
    const a = 1 + Math.floor(Math.random() * 6);
    const b = 1 + Math.floor(Math.random() * 6);
    const bonus = a === b ? 6 : 0;
    return { text: `${DICE_FACES[a]}${DICE_FACES[b]}${a === b ? ' 豹子!' : ''}`, pts: a + b + bonus };
  }
  if (roundNum === 2) {
    const picks = [0, 1, 2].map(() => Math.floor(Math.random() * SLOT_ICONS.length));
    const txt = picks.map((i) => SLOT_ICONS[i]).join('');
    let pts = picks[0] + picks[1] + picks[2] + 3;
    if (picks[0] === picks[1] && picks[1] === picks[2]) pts += 18;
    else if (picks[0] === picks[1] || picks[1] === picks[2] || picks[0] === picks[2]) pts += 7;
    return { text: txt, pts };
  }
  const ds = [0, 1, 2].map(() => 1 + Math.floor(Math.random() * 6));
  const sum = ds[0] + ds[1] + ds[2];
  const triple = ds[0] === ds[1] && ds[1] === ds[2];
  return { text: `${ds.map((d) => DICE_FACES[d]).join('')}${triple ? ' 豹子!' : ''}`, pts: sum + (triple ? 15 : 0) };
}

export function createInitialDuelState(room) {
  const seats = roomService.getSeatsArray(room).filter(Boolean);
  const totals = {};
  seats.forEach((s) => { totals[s.uid] = 0; });
  return {
    round: 1,
    phase: 'pick', // 'pick' | 'reveal'
    locks: {},     // uid -> { text, pts }
    totals,
    deadline: Date.now() + ROUND_SEC * 1000,
    log: '點擊「🔥 鎖定出手」完成第 1 局！'
  };
}

export function mountDuelPvp(container, { room: initRoom, myUid, onFinish, onLeave }) {
  let alive = true;
  let curRoom = initRoom;
  let aiTimer = 0;
  let tickTimer = 0;
  let advTimer = 0;
  let busy = false;

  container.innerHTML = `<div class="pvp-arena-duel" id="pvp-duel-root"></div>`;
  const root = container.querySelector('#pvp-duel-root');

  const isHost = () => curRoom.hostUid === myUid;

  const lockSeat = async (uid) => {
    if (busy || !curRoom.gameState) return;
    const gs = curRoom.gameState;
    if (gs.phase !== 'pick' || gs.locks?.[uid]) return;
    busy = true;
    const res = rollRoundOutcome(gs.round || 1);
    const nextLocks = { ...(gs.locks || {}), [uid]: res };
    const seats = roomService.getSeatsArray(curRoom).filter(Boolean);
    const allLocked = seats.every((s) => nextLocks[s.uid]);
    const nextTotals = { ...(gs.totals || {}) };
    if (allLocked) {
      seats.forEach((s) => { nextTotals[s.uid] = (nextTotals[s.uid] || 0) + (nextLocks[s.uid]?.pts || 0); });
    }
    audio.diceRoll();
    await roomService.updateGameState(curRoom.code, {
      ...gs,
      locks: nextLocks,
      totals: nextTotals,
      phase: allLocked ? 'reveal' : 'pick',
      deadline: allLocked ? Date.now() + 2000 : gs.deadline,
      log: allLocked ? `第 ${gs.round} 局揭曉！` : gs.log
    }, true);
    busy = false;
  };

  const scheduleHostLogic = () => {
    if (aiTimer) { window.clearTimeout(aiTimer); aiTimer = 0; }
    if (!alive || !curRoom.gameState || curRoom.status !== 'playing' || !isHost()) return;
    const gs = curRoom.gameState;
    const seats = roomService.getSeatsArray(curRoom).filter(Boolean);

    if (gs.phase === 'reveal') {
      if (!advTimer) {
        advTimer = window.setTimeout(async () => {
          advTimer = 0;
          if (!alive || curRoom.status !== 'playing') return;
          if ((gs.round || 1) >= 3) {
            const rankings = seats.map((s) => ({
              uid: s.uid,
              nickname: s.nickname,
              avatar: s.avatar,
              isAI: Boolean(s.isAI),
              score: gs.totals?.[s.uid] || 0,
              extra: `總分 ${gs.totals?.[s.uid] || 0} 分`
            }));
            onFinish(rankings);
          } else {
            const nextR = (gs.round || 1) + 1;
            await roomService.updateGameState(curRoom.code, {
              round: nextR,
              phase: 'pick',
              locks: {},
              totals: gs.totals,
              deadline: Date.now() + ROUND_SEC * 1000,
              log: `進入 ${ROUND_NAMES[nextR]}！`
            }, true);
          }
        }, 1900);
      }
      return;
    }

    const unlockedAi = seats.find((s) => s.isAI && !gs.locks?.[s.uid]);
    if (unlockedAi) {
      aiTimer = window.setTimeout(() => {
        if (!alive || curRoom.status !== 'playing') return;
        lockSeat(unlockedAi.uid);
      }, 650);
      return;
    }

    const unlockedHuman = seats.find((s) => !s.isAI && !gs.locks?.[s.uid]);
    if (unlockedHuman) {
      const rem = Math.max(0, (gs.deadline || Date.now()) - Date.now());
      aiTimer = window.setTimeout(() => {
        if (!alive || curRoom.status !== 'playing') return;
        lockSeat(unlockedHuman.uid);
      }, rem + 150);
    }
  };

  const render = () => {
    if (!root || !curRoom.gameState) return;
    const gs = curRoom.gameState;
    const seats = roomService.getSeatsArray(curRoom).filter(Boolean);
    const myLock = gs.locks?.[myUid];
    const remSec = Math.max(0, Math.ceil(((gs.deadline || Date.now()) - Date.now()) / 1000));

    root.innerHTML = `
      <div class="pvp-bj-top">
        <span class="pvp-bj-title">🎲 ${ROUND_NAMES[gs.round || 1]}</span>
        <div style="display:flex;align-items:center;gap:4px;">
          <span class="pvp-turn-pill">${gs.phase === 'reveal' ? '開牌中！' : `⏱ ${remSec}s`}</span>
          <button type="button" class="pvp-th-exit" id="pvp-duel-exit" aria-label="退出對戰">✕</button>
        </div>
      </div>
      <div class="pvp-bj-log">${esc(gs.log || '')}</div>
      <div class="pvp-bj-grid">
        ${seats.map((s) => {
          const lk = gs.locks?.[s.uid];
          const isMe = s.uid === myUid;
          return `
            <div class="pvp-bj-seat ${isMe ? 'me' : ''} ${lk ? 'active' : ''}">
              <div class="pvp-bj-head">
                <span>${esc(s.avatar)} ${esc(s.nickname)}</span>
                <span class="pvp-bj-tag">總 ${gs.totals?.[s.uid] || 0} 分</span>
              </div>
              <div class="pvp-duel-roll">
                ${gs.phase === 'reveal' && lk
                  ? `<b>${lk.text}</b> <small>+${lk.pts}</small>`
                  : lk
                    ? (isMe ? `<b>${lk.text}</b> <small>已鎖定</small>` : '✅ 已鎖定')
                    : '⏳ 思考中…'}
              </div>
            </div>
          `;
        }).join('')}
      </div>
      <div class="pvp-duel-cta">
        <button type="button" class="btn-gold" id="pvp-duel-fire" style="width:100%;" ${gs.phase === 'pick' && !myLock ? '' : 'disabled'}>
          ${gs.phase === 'reveal' ? '準備下一局…' : myLock ? '✅ 已鎖定，等待其他玩家…' : '🔥 鎖定出手！'}
        </button>
      </div>
    `;

    root.querySelector('#pvp-duel-exit')?.addEventListener('click', () => onLeave?.());
    root.querySelector('#pvp-duel-fire')?.addEventListener('click', () => lockSeat(myUid));
  };

  const scheduleTick = () => {
    if (!alive) return;
    render();
    tickTimer = window.setTimeout(scheduleTick, 450);
  };

  render();
  scheduleTick();
  scheduleHostLogic();

  return {
    update(nextRoom) {
      if (!nextRoom) return;
      curRoom = nextRoom;
      render();
      scheduleHostLogic();
    },
    unmount() {
      alive = false;
      if (aiTimer) window.clearTimeout(aiTimer);
      if (tickTimer) window.clearTimeout(tickTimer);
      if (advTimer) window.clearTimeout(advTimer);
    }
  };
}
