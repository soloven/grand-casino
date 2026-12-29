import { audio } from '../../core/audio.js';
import { TILES, MAP_W, MAP_H, propRent, upgradeCost } from '../../core/monopolySync.js';
import { roomService } from '../../core/roomService.js';
import { fmt } from '../../core/ui.js';
import { recordGameRound } from '../../core/gameHistory.js';
import { openGameHistoryModal } from '../../ui/historyModal.js';

const PAWN_COLORS = ['#0ea5e9', '#e11d48', '#a855f7', '#f59e0b'];
const TURN_SEC = 25;
const MAX_ROUNDS = 8;

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function calcAssets(gs, uid) {
  const cash = Number(gs.cash?.[uid]) || 0;
  let propVal = 0;
  Object.entries(gs.properties || {}).forEach(([tid, p]) => {
    if (p && p.owner === uid) {
      const t = TILES[Number(tid)];
      if (t) propVal += t.price + Math.max(0, (p.level || 1) - 1) * upgradeCost(t);
    }
  });
  return cash + propVal;
}

export function createInitialMonopolyPvpState(room) {
  const seats = roomService.getSeatsArray(room).filter(Boolean);
  const pos = {};
  const cash = {};
  const cards = {};
  const bankrupt = {};
  seats.forEach((s) => {
    pos[s.uid] = 0;
    cash[s.uid] = 5000;
    cards[s.uid] = { remote: 1, roadblock: 1 };
    bankrupt[s.uid] = false;
  });
  return {
    order: seats.map((s) => s.uid),
    pos,
    cash,
    cards,
    bankrupt,
    properties: {},
    roadblocks: {},
    round: 1,
    maxRounds: MAX_ROUNDS,
    turnIdx: 0,
    phase: 'roll', // 'roll' | 'buy' | 'duel'
    pendingBuyTile: -1,
    lastDice: 0,
    turnDeadline: Date.now() + TURN_SEC * 1000,
    log: '🏝️ 台灣環島 28 格多人對戰開局！全員起點 $5,000。'
  };
}

export function mountMonopolyPvp(container, { room: initRoom, myUid, onFinish, onLeave }) {
  let alive = true;
  let curRoom = initRoom;
  let aiTimer = 0;
  let tickTimer = 0;
  let busy = false;
  let roadblockMode = false;
  let remoteOpen = false;

  // 2.5D 地圖視角狀態
  let camX = MAP_W * 0.52;
  let camY = MAP_H * 0.44;
  let camZoom = 0.34;
  let rafId = 0;
  let mapImg = null;
  let mapImgLoaded = false;

  container.innerHTML = `
    <div class="pvp-mono-root" id="pvp-mono-root">
      <div class="pvp-mono-top">
        <div class="pvp-mono-players" id="pvp-mono-players"></div>
        <div class="pvp-mono-meta">
          <button type="button" class="gh-entry-btn" id="pvp-m-hist-btn" aria-label="遊玩紀錄">📜 紀錄</button>
          <span id="pvp-mono-round">R1/${MAX_ROUNDS}</span>
          <span class="pvp-turn-pill" id="pvp-mono-timer">⏱ ${TURN_SEC}s</span>
          <button type="button" class="pvp-th-exit" id="pvp-m-exit" aria-label="退出對戰">✕</button>
        </div>
      </div>
      <div class="pvp-mono-canvas-wrap" id="pvp-mono-wrap">
        <canvas class="pvp-mono-canvas" id="pvp-mono-canvas"></canvas>
        <div class="pvp-mono-log" id="pvp-mono-log"></div>
        <div class="pvp-mono-buy" id="pvp-mono-buy" style="display:none;"></div>
        <div class="pvp-mono-remote" id="pvp-mono-remote" style="display:none;"></div>
      </div>
      <div class="pvp-mono-dock">
        <button type="button" class="btn-gold" id="pvp-m-roll">🎲 擲骰子</button>
        <button type="button" class="btn-dark" id="pvp-m-remote">🎮 遙控</button>
        <button type="button" class="btn-dark" id="pvp-m-block">🚧 路障</button>
        <button type="button" class="btn-dark" id="pvp-m-focus">📍</button>
      </div>
    </div>
  `;

  const wrapEl = container.querySelector('#pvp-mono-wrap');
  const canvas = container.querySelector('#pvp-mono-canvas');
  const ctx = canvas.getContext('2d');
  const playersEl = container.querySelector('#pvp-mono-players');
  const roundEl = container.querySelector('#pvp-mono-round');
  const timerEl = container.querySelector('#pvp-mono-timer');
  const logEl = container.querySelector('#pvp-mono-log');
  const buyEl = container.querySelector('#pvp-mono-buy');
  const remoteEl = container.querySelector('#pvp-mono-remote');
  const rollBtn = container.querySelector('#pvp-m-roll');
  const remoteBtn = container.querySelector('#pvp-m-remote');
  const blockBtn = container.querySelector('#pvp-m-block');
  const focusBtn = container.querySelector('#pvp-m-focus');

  const isHost = () => curRoom.hostUid === myUid;

  // 載入真實台灣 3:4 底圖
  mapImg = new Image();
  mapImg.onload = () => { mapImgLoaded = true; drawMap(); };
  mapImg.src = `${import.meta.env.BASE_URL}assets/taiwan_map_bg.jpg`;

  const fitCanvas = () => {
    if (!wrapEl || !canvas) return;
    const rect = wrapEl.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    camZoom = Math.min((rect.width / MAP_W) * 1.18, (rect.height / MAP_H) * 1.06);
    drawMap();
  };

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fitCanvas) : null;
  ro?.observe(wrapEl);
  window.addEventListener('resize', fitCanvas);

  // Pan / Tap 互動（Pointer Events + pointercancel）
  let dragging = false;
  let moved = false;
  let px0 = 0;
  let py0 = 0;
  let cx0 = 0;
  let cy0 = 0;

  const worldFromScreen = (sx, sy) => {
    const r = canvas.getBoundingClientRect();
    return {
      x: (sx - r.width / 2) / camZoom + camX,
      y: (sy - r.height / 2) / camZoom + camY
    };
  };

  canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    moved = false;
    px0 = e.clientX;
    py0 = e.clientY;
    cx0 = camX;
    cy0 = camY;
    try { canvas.setPointerCapture(e.pointerId); } catch {}
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - px0;
    const dy = e.clientY - py0;
    if (Math.hypot(dx, dy) > 6) moved = true;
    camX = Math.max(100, Math.min(MAP_W - 100, cx0 - dx / camZoom));
    camY = Math.max(120, Math.min(MAP_H - 120, cy0 - dy / camZoom));
    drawMap();
  });
  const onPointerUp = async (e) => {
    if (!dragging) return;
    dragging = false;
    if (!moved && roadblockMode && curRoom.gameState?.order?.[curRoom.gameState.turnIdx] === myUid) {
      const r = canvas.getBoundingClientRect();
      const wp = worldFromScreen(e.clientX - r.left, e.clientY - r.top);
      let bestId = -1;
      let bestD = 75;
      TILES.forEach((t) => {
        const d = Math.hypot(wp.x - t.x, wp.y - t.y);
        if (d < bestD) { bestD = d; bestId = t.id; }
      });
      if (bestId >= 0) {
        roadblockMode = false;
        const gs = curRoom.gameState;
        const nextCards = { ...(gs.cards || {}) };
        nextCards[myUid] = { ...(nextCards[myUid] || {}), roadblock: Math.max(0, (nextCards[myUid]?.roadblock || 0) - 1) };
        const nextBlocks = { ...(gs.roadblocks || {}), [bestId]: true };
        audio.chip();
        await roomService.updateGameState(curRoom.code, {
          ...gs,
          cards: nextCards,
          roadblocks: nextBlocks,
          log: `🚧 在【${TILES[bestId].name}】放置了施工路障！`
        }, true);
        renderHud();
        drawMap();
      }
    }
  };
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', () => { dragging = false; });

  function drawMap() {
    if (!alive || !canvas) return;
    const r = canvas.getBoundingClientRect();
    const w = r.width;
    const h = r.height;
    if (w < 10 || h < 10) return;

    ctx.fillStyle = '#091f38';
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(camZoom, camZoom);
    ctx.translate(-camX, -camY);

    if (mapImgLoaded && mapImg) {
      ctx.drawImage(mapImg, 0, 0, MAP_W, MAP_H);
    } else {
      ctx.fillStyle = '#0f3858';
      ctx.fillRect(0, 0, MAP_W, MAP_H);
    }

    // 公路連線
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.75)';
    ctx.lineWidth = 8;
    ctx.setLineDash([16, 10]);
    ctx.beginPath();
    TILES.forEach((t, i) => {
      if (i === 0) ctx.moveTo(t.x, t.y);
      else ctx.lineTo(t.x, t.y);
    });
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);

    const gs = curRoom.gameState;
    const seats = roomService.getSeatsArray(curRoom).filter(Boolean);
    const uidToIdx = {};
    seats.forEach((s, i) => { uidToIdx[s.uid] = i; });

    // 節點與建築
    TILES.forEach((t) => {
      const prop = gs?.properties?.[t.id];
      const ownerIdx = prop ? (uidToIdx[prop.owner] ?? -1) : -1;
      const color = ownerIdx >= 0 ? PAWN_COLORS[ownerIdx % PAWN_COLORS.length] : '#0f172a';
      ctx.fillStyle = color;
      ctx.strokeStyle = roadblockMode ? '#fde047' : '#ffffff';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(t.x, t.y, t.hub ? 22 : 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (prop) {
        ctx.font = 'bold 20px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#fde047';
        ctx.fillText('★'.repeat(Math.max(1, prop.level || 1)), t.x, t.y - 26);
      }
      if (gs?.roadblocks?.[t.id]) {
        ctx.font = '26px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('🚧', t.x, t.y + 8);
      }

      ctx.font = 'bold 20px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#fef9c3';
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.lineWidth = 5;
      const ly = t.y + 38;
      ctx.strokeText(t.name, t.x, ly);
      ctx.fillText(t.name, t.x, ly);
    });

    // 繪製 2～4 顆玩家／AI 棋子
    if (gs) {
      seats.forEach((s, idx) => {
        if (gs.bankrupt?.[s.uid]) return;
        const tid = gs.pos?.[s.uid] ?? 0;
        const t = TILES[tid] || TILES[0];
        const ox = (idx - (seats.length - 1) / 2) * 28;
        const oy = -26;
        const px = t.x + ox;
        const py = t.y + oy;
        const isActive = gs.order?.[gs.turnIdx] === s.uid;
        ctx.save();
        ctx.fillStyle = PAWN_COLORS[idx % PAWN_COLORS.length];
        ctx.strokeStyle = isActive ? '#fde047' : '#ffffff';
        ctx.lineWidth = isActive ? 7 : 4;
        ctx.beginPath();
        ctx.arc(px, py, isActive ? 28 : 23, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.font = '28px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(s.avatar || '😎', px, py + 2);
        ctx.restore();
      });
    }

    ctx.restore();
  }

  const nextActiveIdx = (gs) => {
    const n = gs.order.length;
    for (let i = 1; i <= n; i += 1) {
      const cand = (gs.turnIdx + i) % n;
      if (!gs.bankrupt?.[gs.order[cand]]) return cand;
    }
    return gs.turnIdx;
  };

  const finalizeIfEnded = (gs) => {
    const seats = roomService.getSeatsArray(curRoom).filter(Boolean);
    const aliveSeats = seats.filter((s) => !gs.bankrupt?.[s.uid]);
    if (gs.round > (gs.maxRounds || MAX_ROUNDS) || aliveSeats.length <= 1) {
      const rankings = seats.map((s) => {
        const total = calcAssets(gs, s.uid);
        return {
          uid: s.uid,
          nickname: s.nickname,
          avatar: s.avatar,
          isAI: Boolean(s.isAI),
          score: total,
          extra: `資產 $${fmt(total)}`
        };
      });
      const sorted = [...rankings].sort((a, b) => b.score - a.score);
      const myR = sorted.find((r) => r.uid === myUid);
      const iWon = sorted[0]?.uid === myUid;
      const ante = Number(curRoom.ante || curRoom.bet || 0);
      recordGameRound({
        gameId: 'monopoly25d',
        mode: '多人對戰',
        bet: ante,
        payout: iWon ? ante * seats.length : 0,
        net: iWon ? ante * (seats.length - 1) : -ante,
        resultBadge: iWon ? '🏆 連線大富翁冠軍!' : `連線第 ${sorted.findIndex((r) => r.uid === myUid) + 1} 名`,
        detailText: `房間 ${curRoom.code || ''}｜${myR?.extra || ''}｜冠軍 ${sorted[0]?.nickname || ''}`,
        isWin: iWon
      });
      onFinish(rankings);
      return true;
    }
    return false;
  };

  const advanceTurn = async (gs, logText) => {
    const nextIdx = nextActiveIdx(gs);
    const nextRound = nextIdx <= gs.turnIdx ? (gs.round || 1) + 1 : (gs.round || 1);
    const nextGs = {
      ...gs,
      turnIdx: nextIdx,
      round: nextRound,
      phase: 'roll',
      pendingBuyTile: -1,
      turnDeadline: Date.now() + TURN_SEC * 1000,
      log: logText
    };
    if (finalizeIfEnded(nextGs)) return;
    await roomService.updateGameState(curRoom.code, nextGs, true);
  };

  const performMove = async (uid, forcedSteps = null, consumeRemote = false) => {
    if (busy || !curRoom.gameState) return;
    const gs0 = curRoom.gameState;
    if (gs0.phase !== 'roll' || gs0.order[gs0.turnIdx] !== uid) return;
    busy = true;
    remoteOpen = false;
    const seats = roomService.getSeatsArray(curRoom).filter(Boolean);
    const me = seats.find((s) => s.uid === uid);
    const steps = forcedSteps || (1 + Math.floor(Math.random() * 6));
    const oldPos = gs0.pos?.[uid] || 0;
    let newPos = oldPos;
    const blocks = { ...(gs0.roadblocks || {}) };
    let hitBlock = false;
    let passedStart = false;
    for (let i = 1; i <= steps; i += 1) {
      newPos = (oldPos + i) % TILES.length;
      if (newPos === 0) passedStart = true;
      if (blocks[newPos]) { delete blocks[newPos]; hitBlock = true; break; }
    }

    const nextPos = { ...(gs0.pos || {}), [uid]: newPos };
    const nextCash = { ...(gs0.cash || {}) };
    const nextCards = { ...(gs0.cards || {}) };
    const nextProps = { ...(gs0.properties || {}) };
    const nextBankrupt = { ...(gs0.bankrupt || {}) };
    if (consumeRemote) {
      nextCards[uid] = { ...(nextCards[uid] || {}), remote: Math.max(0, (nextCards[uid]?.remote || 0) - 1) };
    }
    if (passedStart) nextCash[uid] = (nextCash[uid] || 0) + 1200;

    const tile = TILES[newPos];
    let log = `${me?.avatar || ''}${me?.nickname || '玩家'} 擲出 ${steps} 點 →【${tile.name}】${passedStart ? ' (過起點+$1,200)' : ''}${hitBlock ? ' 🚧撞路障停下!' : ''}`;

    // 檢查相遇對賭（與同格他人 PK 雙骰 ±$400）
    const opp = seats.find((s) => s.uid !== uid && !nextBankrupt[s.uid] && (nextPos[s.uid] || 0) === newPos);
    if (opp) {
      const r1 = 1 + Math.floor(Math.random() * 6);
      const r2 = 1 + Math.floor(Math.random() * 6);
      const wUid = r1 >= r2 ? uid : opp.uid;
      const lUid = r1 >= r2 ? opp.uid : uid;
      const take = Math.min(400, nextCash[lUid] || 0);
      nextCash[lUid] = (nextCash[lUid] || 0) - take;
      nextCash[wUid] = (nextCash[wUid] || 0) + take;
      const wName = wUid === uid ? me?.nickname : opp.nickname;
      log += `｜⚔️相遇對賭(${r1}vs${r2}) ${wName} 贏得 $${take}!`;
    }

    const baseGs = {
      ...gs0,
      pos: nextPos,
      cash: nextCash,
      cards: nextCards,
      properties: nextProps,
      roadblocks: blocks,
      bankrupt: nextBankrupt,
      lastDice: steps
    };

    const prop = nextProps[tile.id];
    if (tile.type === 'prop' && !prop && (nextCash[uid] || 0) >= tile.price) {
      if (me?.isAI) {
        if (Math.random() < 0.72) {
          nextCash[uid] -= tile.price;
          nextProps[tile.id] = { owner: uid, level: 1 };
          log += `｜🏠 AI 購下地產 (-$${fmt(tile.price)})`;
        }
        audio.diceRoll();
        await advanceTurn(baseGs, log);
        busy = false;
        return;
      }
      audio.diceRoll();
      await roomService.updateGameState(curRoom.code, {
        ...baseGs,
        phase: 'buy',
        pendingBuyTile: tile.id,
        turnDeadline: Date.now() + 14000,
        log
      }, true);
      busy = false;
      return;
    }

    if (tile.type === 'prop' && prop && prop.owner === uid && prop.level < 3) {
      const up = upgradeCost(tile);
      if ((nextCash[uid] || 0) >= up && me?.isAI) {
        nextCash[uid] -= up;
        nextProps[tile.id] = { ...prop, level: prop.level + 1 };
        log += `｜⬆️ 升級 Lv.${prop.level + 1}`;
      }
    } else if (tile.type === 'prop' && prop && prop.owner !== uid) {
      const rent = propRent(tile, prop);
      const paid = Math.min(nextCash[uid] || 0, rent);
      nextCash[uid] = (nextCash[uid] || 0) - paid;
      nextCash[prop.owner] = (nextCash[prop.owner] || 0) + paid;
      log += `｜💸 付過路費 -$${fmt(paid)}`;
      if (nextCash[uid] <= 0) {
        nextBankrupt[uid] = true;
        Object.entries(nextProps).forEach(([k, p]) => { if (p?.owner === uid) delete nextProps[k]; });
        log += `｜☠️ ${me?.nickname} 破產！`;
      }
    } else if (tile.type === 'bonus') {
      nextCash[uid] = (nextCash[uid] || 0) + 500;
      log += '｜🎁 紅利 +$500';
    }

    audio.diceRoll();
    await advanceTurn(baseGs, log);
    busy = false;
  };

  const resolveBuy = async (buy) => {
    if (busy || !curRoom.gameState || curRoom.gameState.phase !== 'buy') return;
    busy = true;
    const gs = curRoom.gameState;
    const uid = gs.order[gs.turnIdx];
    const t = TILES[gs.pendingBuyTile];
    const nextCash = { ...gs.cash };
    const nextProps = { ...gs.properties };
    let log = gs.log;
    if (buy && t && !nextProps[t.id] && (nextCash[uid] || 0) >= t.price) {
      nextCash[uid] -= t.price;
      nextProps[t.id] = { owner: uid, level: 1 };
      audio.chip();
      log = `🏠 買下【${t.name}】(-$${fmt(t.price)})！`;
    } else {
      log = `跳過購買【${t?.name || ''}】`;
    }
    await advanceTurn({ ...gs, cash: nextCash, properties: nextProps }, log);
    busy = false;
  };

  const scheduleHost = () => {
    if (aiTimer) { window.clearTimeout(aiTimer); aiTimer = 0; }
    if (!alive || !curRoom.gameState || curRoom.status !== 'playing' || !isHost()) return;
    const gs = curRoom.gameState;
    const activeUid = gs.order[gs.turnIdx];
    const seat = roomService.getSeatsArray(curRoom).find((s) => s?.uid === activeUid);
    if (!seat) return;

    if (seat.isAI) {
      aiTimer = window.setTimeout(() => {
        if (!alive || curRoom.status !== 'playing') return;
        if (curRoom.gameState?.phase === 'roll') performMove(activeUid);
        else if (curRoom.gameState?.phase === 'buy') resolveBuy(true);
      }, 1200);
    } else {
      const rem = Math.max(0, (gs.turnDeadline || Date.now()) - Date.now());
      aiTimer = window.setTimeout(() => {
        if (!alive || curRoom.status !== 'playing') return;
        const g = curRoom.gameState;
        if (!g || g.order[g.turnIdx] !== activeUid) return;
        if (g.phase === 'buy') resolveBuy(false);
        else performMove(activeUid);
      }, rem + 200);
    }
  };

  const renderHud = () => {
    const gs = curRoom.gameState;
    if (!gs) return;
    const seats = roomService.getSeatsArray(curRoom).filter(Boolean);
    const activeUid = gs.order[gs.turnIdx];
    const isMyTurn = activeUid === myUid;
    const remSec = Math.max(0, Math.ceil(((gs.turnDeadline || Date.now()) - Date.now()) / 1000));

    if (roundEl) roundEl.textContent = `R${Math.min(gs.round || 1, gs.maxRounds || MAX_ROUNDS)}/${gs.maxRounds || MAX_ROUNDS}`;
    if (timerEl) timerEl.textContent = `⏱ ${remSec}s`;
    if (logEl) logEl.textContent = gs.log || '';
    if (playersEl) {
      playersEl.innerHTML = seats.map((s, idx) => `
        <span class="pvp-mp-chip ${s.uid === activeUid ? 'active' : ''} ${gs.bankrupt?.[s.uid] ? 'bust' : ''}" style="border-color:${PAWN_COLORS[idx % PAWN_COLORS.length]};">
          ${esc(s.avatar)} $${fmt(gs.cash?.[s.uid] || 0)}
        </span>
      `).join('');
    }

    const myCards = gs.cards?.[myUid] || {};
    rollBtn.disabled = !isMyTurn || gs.phase !== 'roll' || busy;
    rollBtn.textContent = isMyTurn && gs.phase === 'roll' ? '🎲 擲骰子' : '等待中…';
    remoteBtn.disabled = !isMyTurn || gs.phase !== 'roll' || (myCards.remote || 0) <= 0;
    remoteBtn.textContent = `🎮 ${myCards.remote || 0}`;
    blockBtn.disabled = !isMyTurn || (myCards.roadblock || 0) <= 0;
    blockBtn.textContent = roadblockMode ? '點地圖' : `🚧 ${myCards.roadblock || 0}`;

    if (isMyTurn && gs.phase === 'buy' && gs.pendingBuyTile >= 0) {
      const t = TILES[gs.pendingBuyTile];
      buyEl.style.display = 'flex';
      buyEl.innerHTML = `
        <span>🏠 購買 <b>${esc(t.name)}</b> ($${fmt(t.price)})？</span>
        <div class="pvp-mb-btns">
          <button type="button" class="btn-gold" id="pvp-buy-yes">買下</button>
          <button type="button" class="btn-dark" id="pvp-buy-no">跳過</button>
        </div>
      `;
      buyEl.querySelector('#pvp-buy-yes')?.addEventListener('click', () => resolveBuy(true));
      buyEl.querySelector('#pvp-buy-no')?.addEventListener('click', () => resolveBuy(false));
    } else {
      buyEl.style.display = 'none';
    }

    if (remoteOpen && isMyTurn && gs.phase === 'roll') {
      remoteEl.style.display = 'flex';
      remoteEl.innerHTML = [1, 2, 3, 4, 5, 6].map((n) => `<button type="button" class="btn-dark pvp-rem-num" data-n="${n}">${n}</button>`).join('');
      remoteEl.querySelectorAll('.pvp-rem-num').forEach((b) => {
        b.addEventListener('click', () => performMove(myUid, Number(b.dataset.n), true));
      });
    } else {
      remoteEl.style.display = 'none';
    }
  };

  container.querySelector('#pvp-m-hist-btn')?.addEventListener('click', () => {
    audio.btn();
    openGameHistoryModal(document.querySelector('#app-shell') || container, { gameId: 'monopoly25d' });
  });
  container.querySelector('#pvp-m-exit')?.addEventListener('click', () => onLeave?.());
  rollBtn.addEventListener('click', () => performMove(myUid));
  remoteBtn.addEventListener('click', () => { audio.btn(); remoteOpen = !remoteOpen; renderHud(); });
  blockBtn.addEventListener('click', () => { audio.btn(); roadblockMode = !roadblockMode; renderHud(); drawMap(); });
  focusBtn.addEventListener('click', () => {
    audio.btn();
    const tid = curRoom.gameState?.pos?.[myUid] || 0;
    const t = TILES[tid] || TILES[0];
    camX = t.x;
    camY = t.y;
    drawMap();
  });

  const scheduleTick = () => {
    if (!alive) return;
    renderHud();
    tickTimer = window.setTimeout(scheduleTick, 500);
  };

  fitCanvas();
  renderHud();
  scheduleTick();
  scheduleHost();

  return {
    update(nextRoom) {
      if (!nextRoom) return;
      curRoom = nextRoom;
      renderHud();
      drawMap();
      scheduleHost();
    },
    unmount() {
      alive = false;
      if (aiTimer) window.clearTimeout(aiTimer);
      if (tickTimer) window.clearTimeout(tickTimer);
      if (rafId) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener('resize', fitCanvas);
    }
  };
}
