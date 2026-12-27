import { wallet } from '../core/wallet.js';
import { audio } from '../core/audio.js';
import { fx } from '../core/fx.js';
import { pachinkoFX } from '../core/pachinkoFX.js';
import { lcdStage } from '../core/lcdStage.js';
import { createTimers, fmt, showToast } from '../core/ui.js';

// 精簡 64 張牌庫：1m-9m（萬子）+ 東南西北中發白（字牌），每張 4 張
const TILE_TYPES = [
  '1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m',
  'E', 'S', 'W', 'N', 'Z', 'F', 'B'
];
const TILE_ORDER = Object.fromEntries(TILE_TYPES.map((t, i) => [t, i]));
const WAN_CN = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const HONOR_CN = { E: '東', S: '南', W: '西', N: '北', Z: '中', F: '發', B: '白' };
const BET_UNITS = [200, 500, 1000];

function isWan(t) {
  return t.endsWith('m');
}
function isHonor(t) {
  return !isWan(t);
}
function wanNum(t) {
  return isWan(t) ? Number(t[0]) : -1;
}
function tileLabel(t) {
  return isWan(t) ? `${WAN_CN[wanNum(t)]}萬` : HONOR_CN[t];
}
function tileClass(t) {
  if (isWan(t)) return 'wan';
  if (t === 'Z') return 'dragon-z';
  if (t === 'F') return 'dragon-f';
  if (t === 'B') return 'dragon-b';
  return 'wind';
}
function tileHtmlInner(t) {
  if (isWan(t)) {
    return `<span>${WAN_CN[wanNum(t)]}</span><span class="mj-sub">萬</span>`;
  }
  return `<span>${HONOR_CN[t]}</span>`;
}
function sortTiles(arr) {
  return [...arr].sort((a, b) => TILE_ORDER[a] - TILE_ORDER[b]);
}

function countMap(tiles) {
  const m = Object.create(null);
  for (const t of tiles) m[t] = (m[t] || 0) + 1;
  return m;
}

function canFormMelds(counts) {
  let first = null;
  for (const t of TILE_TYPES) {
    if ((counts[t] || 0) > 0) {
      first = t;
      break;
    }
  }
  if (!first) return true;

  // 刻子
  if (counts[first] >= 3) {
    counts[first] -= 3;
    if (canFormMelds(counts)) {
      counts[first] += 3;
      return true;
    }
    counts[first] += 3;
  }

  // 順子（僅萬子）
  if (isWan(first)) {
    const n = wanNum(first);
    if (n <= 7) {
      const t2 = `${n + 1}m`;
      const t3 = `${n + 2}m`;
      if ((counts[t2] || 0) > 0 && (counts[t3] || 0) > 0) {
        counts[first] -= 1;
        counts[t2] -= 1;
        counts[t3] -= 1;
        if (canFormMelds(counts)) {
          counts[first] += 1;
          counts[t2] += 1;
          counts[t3] += 1;
          return true;
        }
        counts[first] += 1;
        counts[t2] += 1;
        counts[t3] += 1;
      }
    }
  }

  return false;
}

function isSevenPairs(tiles, melds) {
  if (melds.length > 0 || tiles.length !== 14) return false;
  const counts = countMap(tiles);
  let pairs = 0;
  for (const t of TILE_TYPES) {
    if ((counts[t] || 0) === 2) pairs += 1;
    else if ((counts[t] || 0) === 4) pairs += 2;
    else if ((counts[t] || 0) > 0) return false;
  }
  return pairs === 7;
}

function isStandardHu(tiles) {
  if (tiles.length % 3 !== 2) return false;
  const counts = countMap(tiles);
  for (const t of TILE_TYPES) {
    if ((counts[t] || 0) >= 2) {
      counts[t] -= 2;
      const ok = canFormMelds(counts);
      counts[t] += 2;
      if (ok) return true;
    }
  }
  return false;
}

function canHu(tiles, melds = []) {
  return isSevenPairs(tiles, melds) || isStandardHu(tiles);
}

function getAllMeldsBacktrack(counts, out = []) {
  let first = null;
  for (const t of TILE_TYPES) {
    if ((counts[t] || 0) > 0) {
      first = t;
      break;
    }
  }
  if (!first) return [out];

  const results = [];
  if (counts[first] >= 3) {
    counts[first] -= 3;
    results.push(...getAllMeldsBacktrack(counts, [...out, { type: 'pong', tile: first }]));
    counts[first] += 3;
  }
  if (isWan(first)) {
    const n = wanNum(first);
    if (n <= 7) {
      const t2 = `${n + 1}m`;
      const t3 = `${n + 2}m`;
      if ((counts[t2] || 0) > 0 && (counts[t3] || 0) > 0) {
        counts[first] -= 1;
        counts[t2] -= 1;
        counts[t3] -= 1;
        results.push(...getAllMeldsBacktrack(counts, [...out, { type: 'chi', tile: first }]));
        counts[first] += 1;
        counts[t2] += 1;
        counts[t3] += 1;
      }
    }
  }
  return results;
}

function getTenpaiWaits(hand13, melds, visibleCounts) {
  const waits = [];
  for (const t of TILE_TYPES) {
    if (canHu([...hand13, t], melds)) {
      const left = Math.max(0, 4 - (visibleCounts[t] || 0));
      waits.push({ tile: t, left });
    }
  }
  return waits;
}

function scoreTai(hand14, melds, { isZimo, isRinshan, isHaitei }) {
  const items = [{ name: '底台', tai: 1 }];
  const allTiles = [...hand14, ...melds.flatMap((m) => m.tiles)];
  const allWan = allTiles.every(isWan);
  const allHonor = allTiles.every(isHonor);
  const hasWan = allTiles.some(isWan);
  const hasHonor = allTiles.some(isHonor);
  const isMenqing = melds.every((m) => m.type === 'ankan');

  if (isMenqing && isZimo) items.push({ name: '門清自摸', tai: 3 });
  else {
    if (isMenqing) items.push({ name: '門清', tai: 1 });
    if (isZimo) items.push({ name: '自摸', tai: 1 });
  }
  if (isRinshan) items.push({ name: '槓上開花', tai: 1 });
  if (isHaitei) items.push({ name: '海底撈月', tai: 1 });

  if (isSevenPairs(hand14, melds)) {
    items.push({ name: '七對子', tai: 4 });
  }

  if (allHonor) items.push({ name: '字一色', tai: 8 });
  else if (allWan) items.push({ name: '清一色', tai: 6 });
  else if (hasWan && hasHonor) items.push({ name: '混一色', tai: 3 });

  // 檢查碰碰胡與三元牌（取最高分組拆解）
  const counts = countMap(hand14);
  let bestBonus = [];
  let bestScore = -1;

  for (const pair of TILE_TYPES) {
    if ((counts[pair] || 0) < 2) continue;
    counts[pair] -= 2;
    const decompositions = getAllMeldsBacktrack(counts);
    counts[pair] += 2;
    for (const dec of decompositions) {
      const combined = [...dec, ...melds.map((m) => ({ type: m.type === 'chi' ? 'chi' : 'pong', tile: m.tiles[0] }))];
      const bonus = [];
      const allPongs = combined.every((m) => m.type !== 'chi');
      if (allPongs) bonus.push({ name: '碰碰胡', tai: 4 });

      const dragons = ['Z', 'F', 'B'];
      const dragonPongs = dragons.filter((d) => combined.some((m) => m.type !== 'chi' && m.tile === d)).length;
      if (dragonPongs === 3) {
        bonus.push({ name: '大三元', tai: 8 });
      } else if (dragonPongs === 2 && dragons.includes(pair)) {
        bonus.push({ name: '小三元', tai: 4 });
      } else {
        for (const d of dragons) {
          if (combined.some((m) => m.type !== 'chi' && m.tile === d)) {
            bonus.push({ name: `${HONOR_CN[d]}刻`, tai: 1 });
          }
        }
      }
      if (combined.some((m) => m.type !== 'chi' && m.tile === 'E')) {
        bonus.push({ name: '東風刻', tai: 1 });
      }
      const s = bonus.reduce((sum, x) => sum + x.tai, 0);
      if (s > bestScore) {
        bestScore = s;
        bestBonus = bonus;
      }
    }
  }
  if (bestBonus.length) items.push(...bestBonus);

  const totalTai = items.reduce((sum, i) => sum + i.tai, 0);
  return { items, totalTai };
}

function getChiOptions(hand, tile) {
  if (!isWan(tile)) return [];
  const n = wanNum(tile);
  const c = countMap(hand);
  const opts = [];
  if (n >= 3 && c[`${n - 2}m`] && c[`${n - 1}m`]) {
    opts.push([`${n - 2}m`, `${n - 1}m`, tile]);
  }
  if (n >= 2 && n <= 8 && c[`${n - 1}m`] && c[`${n + 1}m`]) {
    opts.push([`${n - 1}m`, tile, `${n + 1}m`]);
  }
  if (n <= 7 && c[`${n + 1}m`] && c[`${n + 2}m`]) {
    opts.push([tile, `${n + 1}m`, `${n + 2}m`]);
  }
  return opts;
}

function getAnkanOptions(hand) {
  const c = countMap(hand);
  return TILE_TYPES.filter((t) => c[t] === 4);
}

let timers = null;
let containerRef = null;
let mountToken = 0;
let state = {
  phase: 'idle', // 'idle' | 'player-turn' | 'player-claim' | 'ai-turn' | 'ended'
  betPerTai: 200,
  wall: [],
  playerHand: [],
  aiHand: [],
  playerMelds: [],
  aiMelds: [],
  playerRiver: [],
  aiRiver: [],
  drawnTileIdx: -1,
  selectedIdx: -1,
  lastDiscard: null,
  lastDiscardBy: null,
  claimActions: null,
  statusMsg: '選擇每台籌碼，點擊「開局」開始二人快速麻將！',
  resultModal: null,
  rinshan: false
};

function visibleCountMap() {
  const m = Object.create(null);
  const add = (t) => { m[t] = (m[t] || 0) + 1; };
  state.playerHand.forEach(add);
  state.playerRiver.forEach(add);
  state.aiRiver.forEach(add);
  state.playerMelds.forEach((g) => g.tiles.forEach(add));
  state.aiMelds.forEach((g) => g.tiles.forEach(add));
  return m;
}

function createWall() {
  const w = [];
  for (const t of TILE_TYPES) {
    for (let i = 0; i < 4; i += 1) w.push(t);
  }
  for (let i = w.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [w[i], w[j]] = [w[j], w[i]];
  }
  return w;
}

function startNewGame() {
  if (!wallet.canAfford(state.betPerTai * 2)) {
    showToast('籌碼不足！請降低台底或領取救濟金。', 'error');
    audio.lose();
    return;
  }
  audio.mahjongAction();
  state.wall = createWall();
  state.playerHand = sortTiles(state.wall.splice(0, 13));
  state.aiHand = sortTiles(state.wall.splice(0, 13));
  state.playerMelds = [];
  state.aiMelds = [];
  state.playerRiver = [];
  state.aiRiver = [];
  state.selectedIdx = -1;
  state.claimActions = null;
  state.resultModal = null;
  state.lastDiscard = null;
  state.lastDiscardBy = null;
  state.rinshan = false;
  playerDraw(false);
}

function playerDraw(isRinshan = false) {
  if (state.wall.length === 0) {
    endDraw();
    return;
  }
  const tile = state.wall.pop();
  state.playerHand.push(tile);
  state.drawnTileIdx = state.playerHand.length - 1;
  state.selectedIdx = -1;
  state.rinshan = isRinshan;
  state.phase = 'player-turn';
  audio.mahjongTile();
  state.statusMsg = `摸到【${tileLabel(tile)}】· 點一下預覽聽牌，再點一下打出`;
  render();
}

function aiDrawAndDiscard() {
  if (!containerRef) return;
  if (state.wall.length === 0) {
    endDraw();
    return;
  }
  const tile = state.wall.pop();
  state.aiHand.push(tile);

  // 檢查 AI 自摸
  if (canHu(state.aiHand, state.aiMelds)) {
    const scored = scoreTai(state.aiHand, state.aiMelds, {
      isZimo: true,
      isRinshan: false,
      isHaitei: state.wall.length === 0
    });
    finishRound('ai', scored, 'AI 自摸胡牌！');
    return;
  }

  // AI 智慧選牌打出（優先打孤立字牌，再打邊張）
  const c = countMap(state.aiHand);
  let pickIdx = 0;
  let worstScore = 999;
  for (let i = 0; i < state.aiHand.length; i += 1) {
    const t = state.aiHand[i];
    let s = (c[t] - 1) * 10;
    if (isWan(t)) {
      const n = wanNum(t);
      if (c[`${n - 1}m`]) s += 5;
      if (c[`${n + 1}m`]) s += 5;
      if (c[`${n - 2}m`]) s += 2;
      if (c[`${n + 2}m`]) s += 2;
      if (n >= 3 && n <= 7) s += 1;
    } else {
      s -= 1;
    }
    if (s < worstScore) {
      worstScore = s;
      pickIdx = i;
    }
  }

  const discard = state.aiHand.splice(pickIdx, 1)[0];
  state.aiHand = sortTiles(state.aiHand);
  state.aiRiver.push(discard);
  state.lastDiscard = discard;
  state.lastDiscardBy = 'ai';
  audio.mahjongTile();

  // 檢查玩家可否 吃/碰/槓/胡
  const canWin = canHu([...state.playerHand, discard], state.playerMelds);
  const canPong = (countMap(state.playerHand)[discard] || 0) >= 2;
  const canKong = (countMap(state.playerHand)[discard] || 0) >= 3;
  const chiOpts = getChiOptions(state.playerHand, discard);

  if (canWin || canPong || canKong || chiOpts.length > 0) {
    state.phase = 'player-claim';
    state.claimActions = { tile: discard, canWin, canPong, canKong, chiOpts };
    state.statusMsg = `對手打出【${tileLabel(discard)}】，是否要叫牌？`;
    render();
    return;
  }

  timers.setTimeout(() => playerDraw(false), 320);
}

function playerDiscard(idx) {
  if (state.phase !== 'player-turn') return;
  const tile = state.playerHand.splice(idx, 1)[0];
  state.playerHand = sortTiles(state.playerHand);
  state.playerRiver.push(tile);
  state.selectedIdx = -1;
  state.drawnTileIdx = -1;
  state.lastDiscard = tile;
  state.lastDiscardBy = 'player';
  state.rinshan = false;
  audio.mahjongTile();

  // AI 檢查榮胡
  if (canHu([...state.aiHand, tile], state.aiMelds)) {
    const scored = scoreTai([...state.aiHand, tile], state.aiMelds, {
      isZimo: false,
      isRinshan: false,
      isHaitei: state.wall.length === 0
    });
    finishRound('ai', scored, `AI 榮胡【${tileLabel(tile)}】！`);
    return;
  }

  // AI 簡單判斷碰
  const aiCount = countMap(state.aiHand)[tile] || 0;
  if (aiCount >= 2 && (isHonor(tile) || Math.random() < 0.4)) {
    state.playerRiver.pop();
    removeTiles(state.aiHand, [tile, tile]);
    state.aiMelds.push({ type: 'pong', tiles: [tile, tile, tile] });
    audio.mahjongAction();
    state.statusMsg = `對手碰了【${tileLabel(tile)}】！`;
    state.phase = 'ai-turn';
    render();
    timers.setTimeout(() => {
      if (!containerRef || state.aiHand.length === 0) return;
      const drop = state.aiHand.pop();
      state.aiRiver.push(drop);
      state.lastDiscard = drop;
      state.lastDiscardBy = 'ai';
      render();
      timers.setTimeout(() => playerDraw(false), 380);
    }, 550);
    return;
  }

  state.phase = 'ai-turn';
  state.statusMsg = '對手思考出牌中...';
  render();
  timers.setTimeout(aiDrawAndDiscard, 520);
}

function removeTiles(arr, list) {
  for (const t of list) {
    const i = arr.indexOf(t);
    if (i >= 0) arr.splice(i, 1);
  }
}

function endDraw() {
  state.phase = 'ended';
  state.resultModal = {
    winner: 'draw',
    title: '🤝 流局',
    items: [],
    totalTai: 0,
    delta: 0
  };
  state.statusMsg = '牌牆已空，本局流局！';
  render();
}

function finishRound(winner, scored, headline, { isZimo = false } = {}) {
  state.phase = 'ended';
  const amount = scored.totalTai * state.betPerTai;
  let delta = 0;
  if (winner === 'player') {
    wallet.credit(amount);
    delta = amount;
    if (isZimo || scored.totalTai >= 4) {
      pachinkoFX.setAura('rainbow', 2600);
      audio.kyuin();
      audio.coinCascade(1500);
      fx.goldenRain(52);
      const myToken = mountToken;
      (async () => {
        await lcdStage.showPopup({
          state: 'win',
          title: isZimo ? '自摸!' : '胡牌!',
          subtitle: `${scored.totalTai} 台大勝・+${fmt(amount)}`,
          duration: 1150
        });
        if (!containerRef || myToken !== mountToken) return;
        const cRes = await pachinkoFX.playCutin({
          text: isZimo ? '🌈 確定・自摸胡牌!!' : '🌈 確定・大牌胡牌!!',
          sub: `${scored.totalTai} 台大勝・+${fmt(amount)} 籌碼`,
          tier: 'rainbow',
          imageKey: 'kakutei'
        });
        if (cRes.aborted || !containerRef || myToken !== mountToken) return;
        if (scored.totalTai >= 8) {
          await pachinkoFX.playYakumono({
            title: '役滿級大牌!!',
            subtitle: `${scored.totalTai} 台稱霸雀壇`,
            tier: 'rainbow'
          });
        }
      })();
    } else {
      audio.win();
      fx.coinBurst(20);
    }
  } else {
    const paid = wallet.forceDebit(amount);
    delta = -paid;
    audio.lose();
  }
  state.statusMsg = headline;
  state.resultModal = {
    winner,
    title: headline,
    items: scored.items,
    totalTai: scored.totalTai,
    delta
  };
  render();
}

function buildFloatingActions() {
  if (state.phase === 'player-turn') {
    const btns = [];
    if (canHu(state.playerHand, state.playerMelds)) {
      btns.push(`<button type="button" class="btn-gold" id="mj-zimo-btn">🎉 自摸胡牌</button>`);
    }
    const ankans = getAnkanOptions(state.playerHand);
    if (ankans.length > 0 && state.wall.length > 0) {
      btns.push(`<button type="button" class="btn-emerald" id="mj-ankan-btn" data-tile="${ankans[0]}">暗槓 ${tileLabel(ankans[0])}</button>`);
    }
    return btns.join('');
  }

  if (state.phase === 'player-claim' && state.claimActions) {
    const ca = state.claimActions;
    const btns = [];
    if (ca.canWin) btns.push(`<button type="button" class="btn-gold" id="mj-ron-btn">🎉 胡！</button>`);
    if (ca.canKong && state.wall.length > 0) btns.push(`<button type="button" class="btn-emerald" id="mj-kong-btn">槓</button>`);
    if (ca.canPong) btns.push(`<button type="button" class="btn-emerald" id="mj-pong-btn">碰</button>`);
    ca.chiOpts.forEach((opt, i) => {
      btns.push(`<button type="button" class="btn-dark" data-chi="${i}">吃 ${opt.map(wanNum).join('')}</button>`);
    });
    btns.push(`<button type="button" class="btn-crimson" id="mj-pass-btn">過</button>`);
    return btns.join('');
  }
  return '';
}

function renderHandRows() {
  const hand = state.playerHand;
  if (hand.length === 0) return '';
  const split = Math.ceil(hand.length / 2);
  const rows = [hand.slice(0, split), hand.slice(split)];
  let globalIdx = 0;

  return rows.map((row) => `
    <div class="mj-hand-row">
      ${row.map((t) => {
        const idx = globalIdx;
        globalIdx += 1;
        const cls = [
          'mj-hand-btn',
          tileClass(t),
          state.selectedIdx === idx ? 'selected' : '',
          state.drawnTileIdx === idx ? 'drawn' : ''
        ].filter(Boolean).join(' ');
        return `<button type="button" class="${cls}" data-hidx="${idx}">${tileHtmlInner(t)}</button>`;
      }).join('')}
    </div>
  `).join('');
}

function renderTenpaiHint() {
  if (state.phase !== 'player-turn') return '';
  if (state.selectedIdx < 0 || state.selectedIdx >= state.playerHand.length) {
    return '<span>💡 點一下手牌可預覽「聽牌提示」，再點一次打出</span>';
  }
  const copy = [...state.playerHand];
  const removed = copy.splice(state.selectedIdx, 1)[0];
  const waits = getTenpaiWaits(copy, state.playerMelds, visibleCountMap());
  if (waits.length === 0) {
    return `<span>再點一次打出【${tileLabel(removed)}】（尚未聽牌）</span>`;
  }
  const list = waits.map((w) => `${tileLabel(w.tile)}(剩${w.left})`).join('、');
  return `<span>🔥 打出【${tileLabel(removed)}】聽：${list}</span>`;
}

function renderMelds(melds) {
  if (!melds.length) return '';
  return `
    <div class="mj-melds">
      ${melds.map((m) => `
        <div class="mj-meld-group">
          ${m.tiles.map((t) => `<span class="mj-tile sm ${tileClass(t)}">${tileLabel(t)[0]}</span>`).join('')}
        </div>
      `).join('')}
    </div>
  `;
}

function render() {
  if (!containerRef) return;
  const actionsHtml = buildFloatingActions();

  containerRef.innerHTML = `
    <div class="game-screen mj-screen">
      <div class="mj-table">
        <div class="mj-ai-zone">
          <div class="mj-zone-meta">
            <span>🤖 雀友 AI（${state.aiHand.length} 張）</span>
            <span>剩餘牌山：${state.wall.length}</span>
          </div>
          <div class="mj-ai-hand">
            ${state.aiHand.map(() => '<span class="mj-tile back"></span>').join('')}
          </div>
          ${renderMelds(state.aiMelds)}
        </div>

        <div class="mj-river-wrap">
          <div class="mj-river">
            ${state.aiRiver.length
              ? state.aiRiver.map((t, i) => `<span class="mj-tile sm ${tileClass(t)} ${state.lastDiscardBy === 'ai' && i === state.aiRiver.length - 1 ? 'latest' : ''}">${isWan(t) ? `${wanNum(t)}萬` : HONOR_CN[t]}</span>`).join('')
              : '<span style="font-size:11px;color:rgba(255,255,255,0.45);">對手河牌區</span>'}
          </div>
          <div class="mj-status">${state.statusMsg}</div>
          <div class="mj-river">
            ${state.playerRiver.length
              ? state.playerRiver.map((t, i) => `<span class="mj-tile sm ${tileClass(t)} ${state.lastDiscardBy === 'player' && i === state.playerRiver.length - 1 ? 'latest' : ''}">${isWan(t) ? `${wanNum(t)}萬` : HONOR_CN[t]}</span>`).join('')
              : '<span style="font-size:11px;color:rgba(255,255,255,0.45);">你的河牌區</span>'}
          </div>
          ${renderMelds(state.playerMelds)}
        </div>
      </div>

      ${actionsHtml ? `<div class="mj-action-bar">${actionsHtml}</div>` : ''}

      <div class="mj-hand-box">
        ${state.phase === 'idle' || state.phase === 'ended' ? `
          <div class="mj-bet-row">
            ${BET_UNITS.map((u) => `
              <button type="button" class="bet-pill ${state.betPerTai === u ? 'active' : ''}" data-tai="${u}">${fmt(u)}/台</button>
            `).join('')}
          </div>
          <button type="button" class="btn-gold" id="mj-start-btn" style="min-height:48px;font-size:15px;">
            🀄 ${state.phase === 'ended' ? '再戰一局' : '開始對局'}（每台 ${fmt(state.betPerTai)}）
          </button>
        ` : `
          <div class="mj-tenpai-hint">${renderTenpaiHint()}</div>
          <div class="mj-hand-rows">${renderHandRows()}</div>
        `}
      </div>
    </div>

    ${state.resultModal ? `
      <div class="modal-backdrop">
        <div class="modal-card">
          <div class="modal-title">${state.resultModal.title}</div>
          ${state.resultModal.items.length ? `
            <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:10px;">
              ${state.resultModal.items.map((it) => `
                <div style="display:flex;justify-content:space-between;font-size:14px;padding:6px 10px;background:rgba(0,0,0,0.28);border-radius:8px;">
                  <span>${it.name}</span>
                  <span class="text-gold" style="font-weight:800;">${it.tai} 台</span>
                </div>
              `).join('')}
            </div>
            <div style="text-align:center;font-size:18px;font-weight:900;color:${state.resultModal.delta >= 0 ? '#6ee7b7' : '#fda4af'};">
              合計 ${state.resultModal.totalTai} 台 · ${state.resultModal.delta >= 0 ? '+' : ''}${fmt(state.resultModal.delta)} 籌碼
            </div>
          ` : `<p style="text-align:center;color:#b6add4;">雙方無輸贏，不計籌碼。</p>`}
          <div class="modal-actions">
            <button type="button" class="btn-dark" id="mj-modal-close">看牌面</button>
            <button type="button" class="btn-gold" id="mj-modal-next">再來一局</button>
          </div>
        </div>
      </div>
    ` : ''}
  `;

  bindEvents();
}

function bindEvents() {
  if (!containerRef) return;

  containerRef.querySelectorAll('.bet-pill[data-tai]').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.chip();
      state.betPerTai = Number(btn.dataset.tai);
      render();
    });
  });

  containerRef.querySelector('#mj-start-btn')?.addEventListener('click', startNewGame);
  containerRef.querySelector('#mj-modal-next')?.addEventListener('click', startNewGame);
  containerRef.querySelector('#mj-modal-close')?.addEventListener('click', () => {
    state.resultModal = null;
    render();
  });

  // 手牌雙擊出牌防誤觸
  containerRef.querySelectorAll('.mj-hand-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.phase !== 'player-turn') return;
      const idx = Number(btn.dataset.hidx);
      if (state.selectedIdx === idx) {
        playerDiscard(idx);
      } else {
        state.selectedIdx = idx;
        audio.mahjongTile();
        render();
      }
    });
  });

  containerRef.querySelector('#mj-zimo-btn')?.addEventListener('click', () => {
    const scored = scoreTai(state.playerHand, state.playerMelds, {
      isZimo: true,
      isRinshan: state.rinshan,
      isHaitei: state.wall.length === 0
    });
    finishRound('player', scored, '🎉 自摸胡牌！', { isZimo: true });
  });

  containerRef.querySelector('#mj-ankan-btn')?.addEventListener('click', (e) => {
    const tile = e.currentTarget.dataset.tile;
    removeTiles(state.playerHand, [tile, tile, tile, tile]);
    state.playerMelds.push({ type: 'ankan', tiles: [tile, tile, tile, tile] });
    audio.mahjongAction();
    showToast(`暗槓【${tileLabel(tile)}】補摸一牌！`, 'gold');
    playerDraw(true);
  });

  containerRef.querySelector('#mj-ron-btn')?.addEventListener('click', () => {
    const tile = state.claimActions.tile;
    state.aiRiver.pop();
    const full = [...state.playerHand, tile];
    const scored = scoreTai(full, state.playerMelds, {
      isZimo: false,
      isRinshan: false,
      isHaitei: state.wall.length === 0
    });
    finishRound('player', scored, `🎉 榮胡【${tileLabel(tile)}】！`);
  });

  containerRef.querySelector('#mj-pong-btn')?.addEventListener('click', () => {
    const tile = state.claimActions.tile;
    state.aiRiver.pop();
    removeTiles(state.playerHand, [tile, tile]);
    state.playerMelds.push({ type: 'pong', tiles: [tile, tile, tile] });
    state.claimActions = null;
    state.phase = 'player-turn';
    state.drawnTileIdx = -1;
    state.selectedIdx = -1;
    audio.mahjongAction();
    state.statusMsg = `碰了【${tileLabel(tile)}】！請選擇一張牌打出`;
    render();
  });

  containerRef.querySelector('#mj-kong-btn')?.addEventListener('click', () => {
    const tile = state.claimActions.tile;
    state.aiRiver.pop();
    removeTiles(state.playerHand, [tile, tile, tile]);
    state.playerMelds.push({ type: 'kong', tiles: [tile, tile, tile, tile] });
    state.claimActions = null;
    audio.mahjongAction();
    showToast(`明槓【${tileLabel(tile)}】補摸一牌！`, 'gold');
    playerDraw(true);
  });

  containerRef.querySelectorAll('button[data-chi]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const optIdx = Number(btn.dataset.chi);
      const ca = state.claimActions;
      const combo = ca.chiOpts[optIdx];
      state.aiRiver.pop();
      const needed = [...combo];
      const remIdx = needed.indexOf(ca.tile);
      if (remIdx >= 0) needed.splice(remIdx, 1);
      removeTiles(state.playerHand, needed);
      state.playerMelds.push({ type: 'chi', tiles: combo });
      state.claimActions = null;
      state.phase = 'player-turn';
      state.drawnTileIdx = -1;
      state.selectedIdx = -1;
      audio.mahjongAction();
      state.statusMsg = `吃了 ${combo.map(tileLabel).join('')}！請打出一張牌`;
      render();
    });
  });

  containerRef.querySelector('#mj-pass-btn')?.addEventListener('click', () => {
    state.claimActions = null;
    audio.btn();
    playerDraw(false);
  });
}

export function mount(container) {
  containerRef = container;
  mountToken += 1;
  timers = createTimers();
  render();
}

export function unmount() {
  mountToken += 1;
  pachinkoFX.clearAll();
  timers?.clearAll();
  timers = null;
  containerRef = null;
}
