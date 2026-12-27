import { wallet } from './wallet.js';
import { roomService } from './roomService.js';
import { fmt } from './ui.js';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtClock(sec) {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export function mountTournamentStage(container, { room: initRoom, gameDef, gameModule, onLeave }) {
  let alive = true;
  let curRoom = initRoom;
  let mySeatId = roomService.findMySeatId(initRoom);
  let myScore = 0;
  let myFloor = 1;
  let spinsLeft = gameDef.maxTurns || 0;
  let myDone = false;
  let bossDefeated = false;
  let finishSent = false;

  let syncTimer = 0;
  let clockTimer = 0;
  let aiTimer = 0;
  let feedTimer = 0;
  let lastFeedTs = 0;
  let aiLocalState = {}; // seatId -> { score, spins, floor, done }

  // 進入隔離錢包沙盒，絕不污染真實籌碼或寫入雲端餘額
  wallet.enterTournamentSandbox({ balance: 999999 });

  container.innerHTML = `
    <div class="pvp-tourney-wrap" id="pvp-tourney-wrap">
      <div class="pvp-tourney-hud">
        <div class="pvp-th-left">
          <span class="pvp-th-timer" id="pvp-th-timer">${gameDef.durationSec ? `⏱ ${fmtClock(gameDef.durationSec)}` : `🎰 ${spinsLeft}/${gameDef.maxTurns}轉`}</span>
          <button type="button" class="pvp-th-exit" id="pvp-th-exit" aria-label="退出競賽">✕</button>
        </div>
        <div class="pvp-th-ranks" id="pvp-th-ranks"></div>
      </div>
      <div class="pvp-tourney-feed" id="pvp-tourney-feed" style="display:none;"></div>
      <div class="pvp-tourney-body" id="pvp-tourney-body"></div>
    </div>
  `;

  const timerEl = container.querySelector('#pvp-th-timer');
  const ranksEl = container.querySelector('#pvp-th-ranks');
  const feedEl = container.querySelector('#pvp-tourney-feed');
  const bodyEl = container.querySelector('#pvp-tourney-body');

  const showFeed = (text) => {
    if (!feedEl || !text) return;
    feedEl.textContent = text;
    feedEl.style.display = 'block';
    if (feedTimer) window.clearTimeout(feedTimer);
    feedTimer = window.setTimeout(() => {
      if (feedEl) feedEl.style.display = 'none';
    }, 2400);
  };

  const renderRanks = () => {
    if (!ranksEl || !curRoom) return;
    const seats = roomService.getSeatsArray(curRoom).filter(Boolean);
    const isTower = gameDef.id === 'tower_pvp';
    const myUid = roomService.getMyUid();
    const sorted = [...seats].sort((a, b) => (b.score || 0) - (a.score || 0));
    ranksEl.innerHTML = sorted.map((s, idx) => {
      const isMe = s.uid === myUid;
      const crown = idx === 0 && (s.score || 0) > 0 ? '👑' : `${idx + 1}.`;
      const shortName = Array.from(String(s.nickname || '玩家').replace(/^🤖\s*/, '')).slice(0, 4).join('');
      const metric = isTower ? `F${s.floor || 1}` : fmt(s.score || 0);
      return `<span class="pvp-rank-chip ${idx === 0 ? 'lead' : ''} ${isMe ? 'me' : ''}">${crown}${esc(s.avatar)}${esc(shortName)} <b>${metric}</b></span>`;
    }).join('');
  };

  const flushScore = () => {
    if (syncTimer) {
      window.clearTimeout(syncTimer);
      syncTimer = 0;
    }
    if (!alive || !mySeatId) return;
    roomService.updateSeatProgress(curRoom.code, mySeatId, {
      score: Math.round(myScore),
      floor: myFloor,
      spins: (gameDef.maxTurns || 0) - spinsLeft,
      done: myDone,
      bossDefeated
    });
  };

  const scheduleScoreSync = () => {
    if (syncTimer) return;
    syncTimer = window.setTimeout(flushScore, 600);
  };

  const checkHostFinish = () => {
    if (!alive || finishSent || !curRoom || curRoom.status !== 'playing') return;
    if (curRoom.hostUid !== roomService.getMyUid()) return;
    const seats = roomService.getSeatsArray(curRoom).filter(Boolean);
    const elapsed = (Date.now() - (curRoom.startedAt || Date.now())) / 1000;
    const timedUp = gameDef.durationSec ? elapsed >= gameDef.durationSec : elapsed >= 180;
    const towerBoss = gameDef.id === 'tower_pvp' && seats.some((s) => s.bossDefeated);
    const allSpinsDone = Boolean(gameDef.maxTurns) && seats.every((s) => s.done);

    if (timedUp || towerBoss || allSpinsDone) {
      finishSent = true;
      const rankings = seats.map((s) => ({
        uid: s.uid,
        nickname: s.nickname,
        avatar: s.avatar,
        isAI: Boolean(s.isAI),
        score: Math.round(Number(s.score) || 0),
        extra: gameDef.id === 'tower_pvp'
          ? (s.bossDefeated ? '🏆 擊敗第7層 Boss' : `第 ${s.floor || 1}/7 層`)
          : gameDef.maxTurns
            ? `${s.spins || gameDef.maxTurns}/${gameDef.maxTurns} 轉`
            : `${fmt(s.score || 0)} 分`
      }));
      roomService.finishRoom(curRoom.code, rankings);
    }
  };

  const scheduleClock = () => {
    if (!alive) return;
    if (gameDef.durationSec) {
      const rem = gameDef.durationSec - ((Date.now() - (curRoom.startedAt || Date.now())) / 1000);
      if (timerEl) timerEl.textContent = `⏱ ${fmtClock(rem)}`;
      if (rem <= 0) {
        flushScore();
        checkHostFinish();
        return;
      }
    } else if (timerEl) {
      timerEl.textContent = `🎰 剩 ${Math.max(0, spinsLeft)}/${gameDef.maxTurns} 轉`;
    }
    checkHostFinish();
    clockTimer = window.setTimeout(scheduleClock, 500);
  };

  const simulateAiStep = () => {
    if (!alive || !curRoom || curRoom.status !== 'playing') return;
    const isMeHost = curRoom.hostUid === roomService.getMyUid() || curRoom.hostUid === curRoom.seats?.[mySeatId]?.uid;
    if (isMeHost) {
      const entries = Object.entries(curRoom.seats || {});
      for (const [seatId, s] of entries) {
        if (!s || !s.isAI || s.done) continue;
        if (!aiLocalState[seatId]) {
          aiLocalState[seatId] = { score: s.score || 0, spins: s.spins || 0, floor: s.floor || 1, done: false };
        }
        const st = aiLocalState[seatId];
        if (gameDef.id === 'pachinko_tourney') {
          const isJackpot = Math.random() < 0.14;
          const add = isJackpot ? 380 + Math.floor(Math.random() * 480) : 25 + Math.floor(Math.random() * 75);
          st.score += add;
          roomService.updateSeatProgress(curRoom.code, seatId, { score: st.score });
          if (isJackpot) roomService.pushFeed(curRoom.code, `🔥 ${s.avatar} ${s.nickname} 觸發 777 大發 +${add}！`);
        } else if (gameDef.id === 'pusher_tourney') {
          const isFever = Math.random() < 0.15;
          const add = isFever ? 220 + Math.floor(Math.random() * 380) : 18 + Math.floor(Math.random() * 52);
          st.score += add;
          roomService.updateSeatProgress(curRoom.code, seatId, { score: st.score });
          if (isFever) roomService.pushFeed(curRoom.code, `💥 ${s.avatar} ${s.nickname} 引爆 FEVER 爆幣 +${add}！`);
        } else if (gameDef.id === 'pinball_tourney') {
          const isGift = Math.random() < 0.12;
          const add = isGift ? 250 + Math.floor(Math.random() * 450) : 20 + Math.floor(Math.random() * 65);
          st.score += add;
          roomService.updateSeatProgress(curRoom.code, seatId, { score: st.score });
          if (isGift) roomService.pushFeed(curRoom.code, `🎁 ${s.avatar} ${s.nickname} 掉落禮品 +${add}！`);
        } else if (gameDef.id === 'slot_tourney' || gameDef.id === 'mary_tourney') {
          if (st.spins < (gameDef.maxTurns || 10)) {
            st.spins += 1;
            const win = Math.random() < 0.48 ? (120 + Math.floor(Math.random() * 480)) : 0;
            st.score += win;
            if (st.spins >= (gameDef.maxTurns || 10)) st.done = true;
            roomService.updateSeatProgress(curRoom.code, seatId, { score: st.score, spins: st.spins, done: st.done });
            if (win >= 450) roomService.pushFeed(curRoom.code, `🎰 ${s.avatar} ${s.nickname} 單轉爆分 +${win}！`);
          }
        } else if (gameDef.id === 'tower_pvp') {
          if (Math.random() < 0.34 && st.floor < 7) {
            st.floor += 1;
            const add = 180 + Math.floor(Math.random() * 240);
            st.score += add;
            const defeatedBoss = st.floor >= 7 && Math.random() < 0.45;
            if (defeatedBoss) {
              st.score += 1200;
              st.done = true;
              roomService.updateSeatProgress(curRoom.code, seatId, { score: st.score, floor: 7, done: true, bossDefeated: true });
              roomService.pushFeed(curRoom.code, `👑 ${s.avatar} ${s.nickname} 率先擊敗第 7 層 Boss！`);
            } else {
              roomService.updateSeatProgress(curRoom.code, seatId, { score: st.score, floor: st.floor });
              roomService.pushFeed(curRoom.code, `⚔️ ${s.avatar} ${s.nickname} 攻上第 ${st.floor}/7 層！`);
            }
          }
        }
      }
      checkHostFinish();
    }
    const nextMs = 2000 + Math.floor(Math.random() * 1000);
    aiTimer = window.setTimeout(simulateAiStep, nextMs);
  };

  const tournamentCtx = {
    isTimed: Boolean(gameDef.durationSec),
    maxTurns: gameDef.maxTurns || 0,
    getSpinsLeft: () => spinsLeft,
    consumeSpin() {
      if (!gameDef.maxTurns) return true;
      if (spinsLeft <= 0) return false;
      spinsLeft -= 1;
      if (timerEl) timerEl.textContent = `🎰 剩 ${spinsLeft}/${gameDef.maxTurns} 轉`;
      scheduleScoreSync();
      return true;
    },
    addScore(points, feedMsg = '') {
      const pts = Math.round(Number(points) || 0);
      if (pts <= 0) return;
      myScore += pts;
      if (curRoom?.seats?.[mySeatId]) {
        curRoom.seats[mySeatId].score = myScore;
      }
      renderRanks();
      scheduleScoreSync();
      if (feedMsg) {
        roomService.pushFeed(curRoom.code, feedMsg);
      }
    },
    updateProgress({ floor, score, bossDefeated: bd, feedMsg } = {}) {
      if (Number.isFinite(floor)) myFloor = Math.max(myFloor, Math.min(7, Math.floor(floor)));
      if (Number.isFinite(score)) myScore = Math.max(myScore, Math.round(score));
      if (bd) { bossDefeated = true; myDone = true; }
      if (curRoom?.seats?.[mySeatId]) {
        curRoom.seats[mySeatId].score = myScore;
        curRoom.seats[mySeatId].floor = myFloor;
      }
      renderRanks();
      flushScore();
      if (feedMsg) roomService.pushFeed(curRoom.code, feedMsg);
      if (bd) checkHostFinish();
    },
    markDone() {
      myDone = true;
      flushScore();
      checkHostFinish();
    }
  };

  container.querySelector('#pvp-th-exit')?.addEventListener('click', () => {
    onLeave?.();
  });

  // 掛載底層遊戲（隔離模式）
  gameModule.mount(bodyEl, { tournament: tournamentCtx });
  renderRanks();
  scheduleClock();
  aiTimer = window.setTimeout(simulateAiStep, 900);

  return {
    update(nextRoom) {
      if (!nextRoom) return;
      curRoom = nextRoom;
      mySeatId = roomService.findMySeatId(nextRoom) || mySeatId;
      const latest = nextRoom.feed?.latest;
      if (latest && latest.ts > lastFeedTs) {
        lastFeedTs = latest.ts;
        showFeed(latest.text);
      }
      renderRanks();
    },
    unmount() {
      alive = false;
      if (syncTimer) window.clearTimeout(syncTimer);
      if (clockTimer) window.clearTimeout(clockTimer);
      if (aiTimer) window.clearTimeout(aiTimer);
      if (feedTimer) window.clearTimeout(feedTimer);
      try { gameModule.unmount?.(); } catch {}
      wallet.exitTournamentSandbox();
    }
  };
}
