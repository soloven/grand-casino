import { wallet } from '../core/wallet.js';
import { audio } from '../core/audio.js';
import { fx } from '../core/fx.js';
import { pachinkoFX } from '../core/pachinkoFX.js';
import { lcdStage } from '../core/lcdStage.js';
import { createTimers, fmt, showToast } from '../core/ui.js';
import { recordGameRound } from '../core/gameHistory.js';
import { openGameHistoryModal } from '../ui/historyModal.js';

import {
  RELIC_MAP,
  ITEM_MAP,
  NODE_META,
  EVENTS,
  EVENT_MAP,
  createEnemy,
  createEnemySquad,
  rollNextIntent
} from './adventure/data.js';
import {
  getNodeById,
  getAvailableNextIds
} from './adventure/mapGen.js';
import {
  defaultTowerState,
  loadTowerSave,
  persistTowerSave,
  getRelicCount,
  getTotalItemCount,
  getTotalRelicCount,
  addRelic,
  addItem,
  consumeItem,
  applyVipDiscount,
  pickRelicChoices,
  createShopStock
} from './adventure/state.js';

const DICE_FACES = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];

let save = loadTowerSave();
let timers = null;
let containerRef = null;
let mountToken = 0;
let walletUnsub = null;

let busy = false;
let arenaView = null;
let enemyShake = false;
let enemyFloat = null;
let playerFloat = null;
let showBagModal = false;
let showResetConfirm = false;
let tournamentCtx = null;
let tourneyScore = 0;

function persist() {
  if (tournamentCtx) return;
  persistTowerSave(save);
}

function currentFloorNumber() {
  const cur = getNodeById(save.map, save.currentNodeId);
  return cur ? cur.floor : 0;
}

function applyDmgMult(raw) {
  const mult = 1 + getRelicCount(save, 'soul') * 0.15 + (save.bonusDmgMult || 0);
  return Math.max(1, Math.round(raw * mult));
}

function drawBjValue() {
  const r = 1 + Math.floor(Math.random() * 13);
  return r >= 11 ? 10 : r;
}

function calcBjSum(cards) {
  let sum = 0;
  let aces = 0;
  for (const c of cards) {
    if (c === 1) { sum += 11; aces += 1; }
    else sum += c;
  }
  while (sum > 21 && aces > 0) {
    sum -= 10;
    aces -= 1;
  }
  return sum;
}

function formatCard(v) {
  return v === 1 ? 'A' : String(v);
}

function spawnEnemyDmg(text, cls = '') {
  enemyShake = true;
  enemyFloat = { text, cls };
  timers?.setTimeout(() => { enemyShake = false; }, 380);
  timers?.setTimeout(() => { enemyFloat = null; render(); }, 900);
}

function spawnPlayerDmg(text, cls = '') {
  playerFloat = { text, cls };
  timers?.setTimeout(() => { playerFloat = null; render(); }, 900);
}

// ---------- Top HUD ----------

function renderHud() {
  const fl = currentFloorNumber();
  const totalF = save.map?.totalFloors || 7;
  const chips = wallet.getBalance();
  const bagCount = getTotalRelicCount(save) + getTotalItemCount(save);
  const loopPrefix = save.loop > 1 ? `R${save.loop}·` : '';

  return `
    <div class="tower-hud">
      <div class="tower-hud-stats">
        <span class="tower-stat-pill floor">🗼 ${loopPrefix}${fl}/${totalF}F</span>
        <span class="tower-stat-pill hp">❤️ ${Math.max(0, save.playerHp)}/${save.playerMaxHp}</span>
        <span class="tower-stat-pill">💰 ${fmt(chips)}</span>
      </div>
      <div class="tower-hud-btns">
        <button type="button" class="gh-entry-btn" id="tw-hist-btn" aria-label="冒險紀錄">📜 紀錄</button>
        <button type="button" class="tower-hud-btn" id="tw-bag-btn" aria-label="檢視遺物與道具">🎒${bagCount}</button>
        ${save.view === 'shop' || save.view === 'rest' || (save.view === 'event' && save.eventResult)
          ? `<button type="button" class="tower-hud-btn" id="tw-map-btn" aria-label="返回地圖">🗺️</button>`
          : `<button type="button" class="tower-hud-btn" id="tw-reset-ask-btn" aria-label="放棄重開">🔄</button>`}
      </div>
    </div>
  `;
}

// ---------- Tower Map View ----------

function getLivingEnemies() {
  if (!Array.isArray(save.enemies) || save.enemies.length === 0) {
    if (save.enemy) save.enemies = [save.enemy];
    else return [];
  }
  return save.enemies.filter((x) => x && x.hp > 0);
}

function getActiveTarget() {
  if (!Array.isArray(save.enemies) || save.enemies.length === 0) {
    if (save.enemy) save.enemies = [save.enemy];
    else return null;
  }
  if (save.targetIdx < 0 || save.targetIdx >= save.enemies.length || save.enemies[save.targetIdx].hp <= 0) {
    const next = save.enemies.findIndex((x) => x && x.hp > 0);
    save.targetIdx = next >= 0 ? next : 0;
  }
  save.enemy = save.enemies[save.targetIdx] || save.enemies[0];
  return save.enemy;
}

function renderMapView() {
  const map = save.map;
  const availIds = new Set(getAvailableNextIds(map, save.currentNodeId));
  const visitedSet = new Set(save.visitedIds || []);
  const ec = save.enemyCount || 1;

  // SVG Edges in 340x680 coordinate space matching node xRatio/yRatio
  const edges = [];
  for (const row of map.floors) {
    for (const node of row) {
      const x1 = node.xRatio * 340;
      const y1 = node.yRatio * 680;
      for (const nextId of node.next) {
        const target = getNodeById(map, nextId);
        if (!target) continue;
        const x2 = target.xRatio * 340;
        const y2 = target.yRatio * 680;
        const my = (y1 + y2) * 0.5;
        let cls = 'tower-edge';
        if (visitedSet.has(node.id) && visitedSet.has(target.id)) {
          cls += ' traversed';
        } else if (node.id === save.currentNodeId && availIds.has(target.id)) {
          cls += ' active';
        }
        edges.push(`<path class="${cls}" d="M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}" />`);
      }
    }
  }

  const floorTags = map.floors.map((row, idx) => {
    const yPct = (row[0].yRatio * 100).toFixed(2);
    return `<span class="tower-floor-tag" style="top:${yPct}%;">${idx + 1}F</span>`;
  }).join('');

  const nodesHtml = map.floors.flat().map((node) => {
    const meta = NODE_META[node.type] || NODE_META.battle;
    const isVisited = visitedSet.has(node.id);
    const isCurrent = node.id === save.currentNodeId;
    const isAvail = availIds.has(node.id);
    const cls = [
      'tower-node',
      node.type === 'boss' ? 'boss' : '',
      isVisited ? 'visited' : isAvail ? 'available' : 'locked',
      isCurrent ? 'current' : ''
    ].filter(Boolean).join(' ');

    return `
      <button type="button" class="${cls}" data-node="${node.id}"
        style="left:${(node.xRatio * 100).toFixed(2)}%;top:${(node.yRatio * 100).toFixed(2)}%;--node-accent:${meta.color};"
        ${isAvail ? '' : 'disabled'}>
        ${isVisited ? '<span class="tower-node-check">✓</span>' : ''}
        <span class="tower-node-icon">${meta.icon}</span>
        <span class="tower-node-label">${meta.label}</span>
      </button>
    `;
  }).join('');

  return `
    <div class="adv-squad-bar">
      <button type="button" class="adv-squad-btn ${ec === 1 ? 'active' : ''}" data-tw-ec="1">1v1 單挑 (×1)</button>
      <button type="button" class="adv-squad-btn ${ec === 2 ? 'active' : ''}" data-tw-ec="2">1v2 混戰 (×1.6)</button>
      <button type="button" class="adv-squad-btn ${ec === 3 ? 'active' : ''}" data-tw-ec="3">1v3 圍攻 (×2.3)</button>
    </div>
    <div class="tower-map-scroll" id="tw-map-scroll">
      <div class="tower-map-header">
        <div class="tower-map-title">🗺️ 賭神之塔 ${save.loop > 1 ? `· 無盡輪迴第 ${save.loop} 層` : '· 爬塔選路'}</div>
        <div class="tower-map-sub">${save.currentNodeId ? '點擊金色脈衝節點繼續向上攀登！' : '請從第 1 層任選起點出發！'}</div>
      </div>

      <div class="tower-map-canvas">
        <svg class="tower-map-svg" viewBox="0 0 340 680" preserveAspectRatio="none">
          ${edges.join('')}
        </svg>
        ${floorTags}
        ${nodesHtml}
      </div>

      <div class="tower-legend">
        <span>⚔️ 戰鬥</span>
        <span>💀 精英（必掉稀有遺物）</span>
        <span>❓ 賭局事件</span>
        <span>🏪 黑市商店</span>
        <span>🥟 補血攤</span>
        <span>👑 塔頂 Boss</span>
      </div>
    </div>
  `;
}

// ---------- Battle View ----------

function renderArenaContent() {
  if (!arenaView) {
    return `
      <div style="font-size:34px;">⚔️🎲🃏</div>
      <div class="adv-log">${save.log}</div>
    `;
  }
  if (arenaView.kind === 'slot') {
    return `
      <div class="adv-mini-reels">
        ${arenaView.reels.map((s) => `<div class="adv-mini-reel">${s}</div>`).join('')}
      </div>
      <div class="adv-log">${save.log}</div>
    `;
  }
  if (arenaView.kind === 'dice') {
    return `
      <div class="adv-dice-pair">
        <div class="adv-die">${DICE_FACES[arenaView.d1]}</div>
        <div class="adv-die">${DICE_FACES[arenaView.d2]}</div>
      </div>
      <div class="adv-log">${save.log}</div>
    `;
  }
  if (arenaView.kind === 'bj') {
    const sum = calcBjSum(arenaView.cards);
    const bonus = getRelicCount(save, 'cufflink') * 8;
    return `
      <div style="display:flex;gap:6px;justify-content:center;flex-wrap:wrap;">
        ${arenaView.cards.map((v) => `
          <div class="playing-card" style="width:48px;height:68px;margin:0;padding:4px;">
            <div class="card-corner">${formatCard(v)}</div>
            <div class="card-center" style="font-size:18px;">♠</div>
          </div>
        `).join('')}
      </div>
      <div class="adv-log">點數：<strong class="text-gold">${sum} 點</strong>（停牌 ${applyDmgMult(sum * 2 + bonus)} 傷 · 剛好 21 點 ${applyDmgMult(55 + bonus)} 傷＋暈眩）</div>
      <div style="display:flex;gap:8px;width:100%;">
        <button type="button" class="btn-emerald" id="adv-bj-hit" style="flex:1;">➕ 再抽一張</button>
        <button type="button" class="btn-gold" id="adv-bj-stand" style="flex:1;">⚔️ 停牌攻擊</button>
      </div>
    `;
  }
  return '';
}

function renderBattleView() {
  const squad = Array.isArray(save.enemies) && save.enemies.length > 0
    ? save.enemies
    : (save.enemy ? [save.enemy] : []);
  const e = getActiveTarget() || squad[0];
  const ePct = Math.max(0, Math.min(100, Math.round((e.hp / e.maxHp) * 100)));
  const pPct = Math.max(0, Math.min(100, Math.round((save.playerHp / save.playerMaxHp) * 100)));
  const intent = e.intent || { type: 'atk', value: e.atk, label: `⚔️ ${e.atk}` };

  const enemiesHtml = squad.length <= 1
    ? `
      <div class="adv-enemy-card ${enemyShake ? 'shake' : ''}" style="${e.kind === 'boss' ? 'border-color:#fde047;' : e.kind === 'elite' ? 'border-color:#a855f7;' : ''}">
        <div class="adv-enemy-avatar">${e.icon}</div>
        <div class="adv-enemy-info">
          <div class="adv-enemy-name">
            <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${e.name}</span>
            <span class="adv-intent ${e.stunned ? 'stunned' : ''}">${e.stunned ? '💫 暈眩' : intent.label}</span>
          </div>
          <div class="hp-bar">
            <div class="hp-fill enemy" style="width:${ePct}%;"></div>
            <div class="hp-text">HP ${Math.max(0, e.hp)}/${e.maxHp}${e.shield > 0 ? ` · 🛡️${e.shield}` : ''}</div>
          </div>
        </div>
        ${enemyFloat ? `<div class="adv-float-dmg ${enemyFloat.cls}">${enemyFloat.text}</div>` : ''}
      </div>
    `
    : `
      <div class="adv-enemies-row cnt-${squad.length} ${enemyShake ? 'shake' : ''}">
        ${squad.map((en, idx) => {
          const pct = Math.max(0, Math.min(100, Math.round((en.hp / en.maxHp) * 100)));
          const dead = en.hp <= 0;
          const isTgt = !dead && idx === save.targetIdx;
          const it = en.intent || { label: `⚔️${en.atk}` };
          return `
            <button type="button" class="adv-enemy-mini ${isTgt ? 'targeted' : ''} ${dead ? 'dead' : ''}" data-tw-target="${idx}" ${dead ? 'disabled' : ''}>
              <div class="adv-em-top">${isTgt ? '🎯' : ''}${en.name}</div>
              <div class="adv-em-icon">${en.icon}</div>
              <div class="adv-em-intent">${dead ? '💀 擊破' : (en.stunned ? '💫 暈眩' : it.label)}</div>
              <div class="hp-bar" style="height:12px;width:100%;">
                <div class="hp-fill enemy" style="width:${pct}%;"></div>
                <div class="hp-text" style="font-size:8.5px;">${Math.max(0, en.hp)}/${en.maxHp}${en.shield > 0 ? `🛡${en.shield}` : ''}</div>
              </div>
              ${isTgt && enemyFloat ? `<div class="adv-float-dmg ${enemyFloat.cls}">${enemyFloat.text}</div>` : ''}
            </button>
          `;
        }).join('')}
      </div>
    `;

  const consumableHtml = Object.entries(save.items || {})
    .filter(([id, n]) => n > 0 && ITEM_MAP[id])
    .map(([id, n]) => {
      const it = ITEM_MAP[id];
      return `<button type="button" class="adv-item-btn" data-use-item="${id}" ${busy ? 'disabled' : ''}>${it.icon} ${it.name}×${n}</button>`;
    }).join('');

  const buffTags = [];
  if (save.buffs.force21) buffTags.push('<span class="adv-buff-badge">🃏 下次21點必殺</span>');
  if (save.buffs.forceDouble6) buffTags.push('<span class="adv-buff-badge">🎲 下次雙6重擊</span>');

  const skillLocked = busy || (arenaView && arenaView.kind === 'bj');

  return `
    <div class="game-screen adv-screen">
      ${enemiesHtml}

      ${(buffTags.length || consumableHtml) ? `
        <div style="display:flex;flex-direction:column;gap:4px;">
          ${buffTags.length ? `<div style="display:flex;gap:5px;justify-content:center;flex-wrap:wrap;">${buffTags.join('')}</div>` : ''}
          ${consumableHtml ? `<div class="adv-items-bar">${consumableHtml}</div>` : ''}
        </div>
      ` : ''}

      <div class="adv-arena">
        ${renderArenaContent()}
      </div>

      <div class="adv-player-card">
        <div class="adv-player-meta">
          <span>🧑 賭神挑戰者 ${save.bonusDmgMult > 0 ? `<small class="text-gold">(傷+${Math.round(save.bonusDmgMult * 100)}%)</small>` : ''}</span>
          <span class="text-gold">🛡️ 護盾 ${save.shield}</span>
        </div>
        <div class="hp-bar">
          <div class="hp-fill player" style="width:${pPct}%;"></div>
          <div class="hp-text">HP ${Math.max(0, save.playerHp)} / ${save.playerMaxHp}</div>
        </div>
        ${playerFloat ? `<div class="adv-float-dmg ${playerFloat.cls}">${playerFloat.text}</div>` : ''}
      </div>

      <div class="adv-skills">
        <button type="button" class="btn-gold adv-skill-btn" id="adv-slot-btn" ${skillLocked ? 'disabled' : ''}>
          <span class="skill-icon">🎰</span>
          <span>拉霸斬擊</span>
          <span class="skill-sub">2同1.5x·3同3x</span>
        </button>
        <button type="button" class="btn-emerald adv-skill-btn" id="adv-bj-btn" ${skillLocked ? 'disabled' : ''}>
          <span class="skill-icon">🃏</span>
          <span>21 點蓄力</span>
          <span class="skill-sub">${save.buffs.force21 ? '✨ 必出21點!' : '21點55傷+暈'}</span>
        </button>
        <button type="button" class="btn-crimson adv-skill-btn" id="adv-dice-btn" ${skillLocked ? 'disabled' : ''}>
          <span class="skill-icon">🎲</span>
          <span>豪賭一擲</span>
          <span class="skill-sub">${save.buffs.forceDouble6 ? '✨ 必出雙6!' : '≥8重擊×3'}</span>
        </button>
      </div>
    </div>
  `;
}

// ---------- Event View ----------

function renderEventView() {
  const ev = EVENT_MAP[save.activeEventId] || EVENTS[0];
  const chips = wallet.getBalance();

  return `
    <div class="tower-event-wrap">
      <div class="tower-panel-card">
        <div class="tower-panel-hero">${ev.icon}</div>
        <div class="tower-panel-title">${ev.title}</div>
        <div class="tower-panel-desc">${save.eventResult ? save.eventResult : ev.desc}</div>

        ${save.eventResult ? `
          <div class="modal-actions">
            <button type="button" class="btn-gold" id="tw-back-map-btn">🗺️ 返回爬塔地圖</button>
          </div>
        ` : `
          <div class="tower-choice-list">
            ${ev.choices.map((ch) => {
              const cantChips = ch.needChips && chips < ch.needChips;
              const cantHp = ch.minHp && save.playerHp < ch.minHp;
              const dis = cantChips || cantHp;
              return `
                <button type="button" class="${ch.style} tower-choice-btn" data-ev-choice="${ch.id}" ${dis ? 'disabled' : ''}>
                  <span>${ch.label}</span>
                  <small>${cantChips ? '籌碼不足' : cantHp ? 'HP 不足' : ch.sub}</small>
                </button>
              `;
            }).join('')}
          </div>
        `}
      </div>
    </div>
  `;
}

// ---------- Black Market Shop View ----------

function renderShopView() {
  if (!save.shopStock) {
    save.shopStock = createShopStock(save);
    persist();
  }
  const stock = save.shopStock;
  const hasVip = getRelicCount(save, 'vip_card') > 0;
  const chips = wallet.getBalance();

  const renderPriceBtn = (idAttr, idVal, basePrice, sold) => {
    if (sold) return `<button type="button" class="btn-dark shop-buy-btn" disabled>已售出</button>`;
    const finalPrice = applyVipDiscount(save, basePrice);
    const canBuy = chips >= finalPrice;
    return `
      <button type="button" class="btn-gold shop-buy-btn" ${idAttr}="${idVal}" ${canBuy ? '' : 'disabled'}>
        ${hasVip ? `<span class="shop-old-price">${fmt(basePrice)}</span>` : ''}
        <span>${fmt(finalPrice)}</span>
      </button>
    `;
  };

  const forgePrice = applyVipDiscount(save, stock.forgeBasePrice);
  const refreshPrice = applyVipDiscount(save, stock.refreshBasePrice);

  return `
    <div class="tower-shop-wrap">
      <div class="tower-shop-banner">
        <div>
          <div style="font-size:15px;font-weight:900;color:#ffe99c;">🏪 黑市商店</div>
          <div style="font-size:11px;color:#cbd5e1;">直接消耗共用錢包籌碼${hasVip ? ' · 🎫 VIP 75 折生效中！' : ''}</div>
        </div>
        <button type="button" class="btn-dark" id="tw-shop-refresh-btn" style="padding:0 10px;font-size:11px;" ${chips >= refreshPrice ? '' : 'disabled'}>
          🔄 刷新 (${fmt(refreshPrice)})
        </button>
      </div>

      <div class="tower-shop-sec">✨ 遺物專區</div>
      <div class="tower-shop-grid">
        ${stock.relics.map((entry, idx) => {
          const r = RELIC_MAP[entry.id];
          if (!r) return '';
          return `
            <div class="shop-item-row ${r.rarity === 'rare' ? 'rare' : ''} ${entry.sold ? 'sold' : ''}">
              <div class="shop-item-info">
                <span class="shop-item-icon">${r.icon}</span>
                <div>
                  <div class="shop-item-name">${r.name} ${r.rarity === 'rare' ? '<span class="rarity-tag">稀有</span>' : ''}</div>
                  <div class="shop-item-desc">${r.desc}</div>
                </div>
              </div>
              ${renderPriceBtn('data-buy-relic', idx, entry.basePrice, entry.sold)}
            </div>
          `;
        }).join('')}
      </div>

      <div class="tower-shop-sec">🎒 一次性戰鬥道具（不耗回合）</div>
      <div class="tower-shop-grid">
        ${stock.items.map((entry, idx) => {
          const it = ITEM_MAP[entry.id];
          if (!it) return '';
          return `
            <div class="shop-item-row ${entry.sold ? 'sold' : ''}">
              <div class="shop-item-info">
                <span class="shop-item-icon">${it.icon}</span>
                <div>
                  <div class="shop-item-name">${it.name}</div>
                  <div class="shop-item-desc">${it.desc}</div>
                </div>
              </div>
              ${renderPriceBtn('data-buy-item', idx, entry.basePrice, entry.sold)}
            </div>
          `;
        }).join('')}
      </div>

      <div class="tower-shop-sec">🔨 付費強化服務</div>
      <div class="shop-item-row ${stock.forgeSold ? 'sold' : ''}">
        <div class="shop-item-info">
          <span class="shop-item-icon">❤️</span>
          <div>
            <div class="shop-item-name">鍛造體質</div>
            <div class="shop-item-desc">最大 HP +20 並立即回復 20 HP</div>
          </div>
        </div>
        ${stock.forgeSold
          ? `<button type="button" class="btn-dark shop-buy-btn" disabled>已完成</button>`
          : `<button type="button" class="btn-emerald shop-buy-btn" id="tw-buy-forge-btn" ${chips >= forgePrice ? '' : 'disabled'}>
              ${hasVip ? `<span class="shop-old-price">${fmt(stock.forgeBasePrice)}</span>` : ''}
              <span>${fmt(forgePrice)}</span>
            </button>`}
      </div>

      <button type="button" class="btn-gold" id="tw-back-map-btn" style="min-height:48px;font-size:15px;margin-top:4px;">🚪 離開黑市，返回地圖</button>
    </div>
  `;
}

// ---------- Rest Stall View ----------

function renderRestView() {
  const hasRegular = getRelicCount(save, 'regular') > 0;
  const pct = hasRegular ? 65 : 40;
  const healAmt = Math.round(save.playerMaxHp * (pct / 100));

  return `
    <div class="tower-rest-wrap">
      <div class="tower-panel-card">
        <div class="tower-panel-hero">🥟</div>
        <div class="tower-panel-title">夜市補血攤</div>
        <div class="tower-panel-desc">熱騰騰的金元寶餃子飄出誘人香氣，選擇一項補給繼續攀登吧！</div>
        <div class="tower-choice-list">
          <button type="button" class="btn-emerald tower-choice-btn" id="tw-rest-heal-btn">
            <span>🍜 享用金元寶餃子宴（回復 ${pct}% HP）</span>
            <small>立即回復 +${healAmt} HP${hasRegular ? '（🍜 夜市常客加成生效！）' : ''}</small>
          </button>
          <button type="button" class="btn-gold tower-choice-btn" id="tw-rest-train-btn">
            <span>🔥 磨練賭神手感（永久傷害 +15%）</span>
            <small>滿血玩家的最佳選擇，本輪所有攻擊傷害永久提升</small>
          </button>
        </div>
      </div>
    </div>
  `;
}

// ---------- Modals (Relic Pick / Bag / Reset / Victory / Defeat) ----------

function renderOverlays() {
  const parts = [];

  if (save.view === 'relic-pick') {
    parts.push(`
      <div class="modal-backdrop">
        <div class="modal-card">
          <div class="modal-title">${save.activeNodeType === 'elite' ? '💀 精英擊破！稀有遺物三選一' : '🎁 勝利獎勵！選擇一件遺物'}</div>
          <p style="text-align:center;font-size:12px;color:#6ee7b7;margin-bottom:8px;">已獲得戰利品 <strong>+${fmt(save.lastBattleReward)}</strong> 籌碼（已匯入共用錢包）</p>
          <div class="relic-pick-grid">
            ${save.relicChoices.map((id) => {
              const r = RELIC_MAP[id];
              if (!r) return '';
              return `
                <button type="button" class="relic-pick-btn" data-pick-relic="${id}">
                  <span class="relic-pick-icon">${r.icon}</span>
                  <div>
                    <div class="relic-pick-name">${r.name} ${r.rarity === 'rare' ? '<span class="rarity-tag">稀有</span>' : ''}</div>
                    <div class="relic-pick-desc">${r.desc}</div>
                  </div>
                </button>
              `;
            }).join('')}
          </div>
          <div class="modal-actions">
            <button type="button" class="btn-dark" id="tw-skip-relic-btn">跳過，回復 +12 HP</button>
          </div>
        </div>
      </div>
    `);
  }

  if (save.view === 'victory') {
    parts.push(`
      <div class="modal-backdrop">
        <div class="modal-card">
          <div class="modal-title">👑 征服賭神之塔（輪迴 ${save.loop}）！</div>
          <div style="display:flex;flex-direction:column;gap:7px;font-size:13px;background:rgba(0,0,0,0.32);padding:12px;border-radius:12px;">
            <div style="display:flex;justify-content:space-between;"><span>本戰賞金</span><strong class="text-gold">+${fmt(save.lastBattleReward)} 籌碼</strong></div>
            <div style="display:flex;justify-content:space-between;"><span>累計擊敗對手</span><strong class="text-gold">${save.kills} 位</strong></div>
            <div style="display:flex;justify-content:space-between;"><span>累計入帳籌碼</span><strong style="color:#6ee7b7;">+${fmt(save.totalReward)}</strong></div>
            <div style="display:flex;justify-content:space-between;"><span>持有遺物數</span><strong class="text-gold">${getTotalRelicCount(save)} 件</strong></div>
          </div>
          <div class="modal-actions" style="flex-direction:column;">
            <button type="button" class="btn-gold" id="tw-next-loop-btn">🔥 進入下一層無盡之塔（獎勵 ×1.5，保留遺物道具）</button>
            <button type="button" class="btn-dark" id="tw-new-run-btn">🔄 重新開始新爬塔</button>
          </div>
        </div>
      </div>
    `);
  }

  if (save.view === 'defeat') {
    parts.push(`
      <div class="modal-backdrop">
        <div class="modal-card">
          <div class="modal-title">💀 爬塔失敗 · 戰績結算</div>
          <div style="display:flex;flex-direction:column;gap:7px;font-size:14px;background:rgba(0,0,0,0.32);padding:12px;border-radius:12px;">
            <div style="display:flex;justify-content:space-between;"><span>抵達層數</span><strong class="text-gold">輪迴 ${save.loop} · ${currentFloorNumber()}/7F</strong></div>
            <div style="display:flex;justify-content:space-between;"><span>擊敗對手</span><strong class="text-gold">${save.kills} 位</strong></div>
            <div style="display:flex;justify-content:space-between;"><span>累計入帳籌碼</span><strong style="color:#6ee7b7;">+${fmt(save.totalReward)}</strong></div>
          </div>
          <div class="modal-actions">
            <button type="button" class="btn-gold" id="tw-new-run-btn">🔄 重新開始新爬塔</button>
          </div>
        </div>
      </div>
    `);
  }

  if (showBagModal) {
    const relicRows = Object.entries(save.relics || {})
      .filter(([id, n]) => n > 0 && RELIC_MAP[id])
      .map(([id, n]) => {
        const r = RELIC_MAP[id];
        return `<div class="tower-bag-row"><span style="font-size:20px;">${r.icon}</span><div><strong class="text-gold">${r.name}${n > 1 ? ` ×${n}` : ''}</strong><div style="color:#b6add4;font-size:11px;">${r.desc}</div></div></div>`;
      }).join('');
    const itemRows = Object.entries(save.items || {})
      .filter(([id, n]) => n > 0 && ITEM_MAP[id])
      .map(([id, n]) => {
        const it = ITEM_MAP[id];
        return `<div class="tower-bag-row"><span style="font-size:20px;">${it.icon}</span><div><strong style="color:#a7f3d0;">${it.name} ×${n}</strong><div style="color:#b6add4;font-size:11px;">${it.desc}</div></div></div>`;
      }).join('');

    parts.push(`
      <div class="modal-backdrop" id="tw-bag-bg">
        <div class="modal-card">
          <div class="modal-title">🎒 我的遺物與道具</div>
          <div class="tower-shop-sec">遺物（${getTotalRelicCount(save)} 件）· 永久傷害加成 +${Math.round((getRelicCount(save, 'soul') * 0.15 + (save.bonusDmgMult || 0)) * 100)}%</div>
          <div class="tower-bag-list">${relicRows || '<p style="font-size:12px;color:#b6add4;">尚未持有遺物</p>'}</div>
          <div class="tower-shop-sec" style="margin-top:10px;">一次性戰鬥道具（${getTotalItemCount(save)} 個）</div>
          <div class="tower-bag-list">${itemRows || '<p style="font-size:12px;color:#b6add4;">尚未持有道具（可於黑市商店購買）</p>'}</div>
          <div class="modal-actions">
            <button type="button" class="btn-gold" id="tw-bag-close">關閉</button>
          </div>
        </div>
      </div>
    `);
  }

  if (showResetConfirm) {
    parts.push(`
      <div class="modal-backdrop" id="tw-reset-bg">
        <div class="modal-card">
          <div class="modal-title">🔄 放棄並重開新爬塔？</div>
          <p style="text-align:center;font-size:13px;color:#cbd5e1;line-height:1.5;">
            目前進度將重置回第 1 層（共用錢包籌碼會完整保留）。
          </p>
          <div class="modal-actions">
            <button type="button" class="btn-dark" id="tw-reset-cancel">繼續爬塔</button>
            <button type="button" class="btn-crimson" id="tw-reset-confirm">確定重開</button>
          </div>
        </div>
      </div>
    `);
  }

  return parts.join('');
}

// ---------- Main Render ----------

function render() {
  if (!containerRef) return;

  let bodyHtml = '';
  if (save.view === 'map') bodyHtml = renderMapView();
  else if (save.view === 'battle' || save.view === 'relic-pick' || save.view === 'victory' || save.view === 'defeat') bodyHtml = renderBattleView();
  else if (save.view === 'event') bodyHtml = renderEventView();
  else if (save.view === 'shop') bodyHtml = renderShopView();
  else if (save.view === 'rest') bodyHtml = renderRestView();

  containerRef.innerHTML = `
    <div class="tower-root">
      ${renderHud()}
      ${bodyHtml}
    </div>
    ${renderOverlays()}
  `;

  bindEvents();

  // 地圖視圖自動平滑捲動至目前層數
  if (save.view === 'map') {
    const scroller = containerRef.querySelector('#tw-map-scroll');
    if (scroller) {
      const targetFloor = Math.min(7, Math.max(1, currentFloorNumber() + 1));
      const ratio = 1 - (targetFloor - 1) / 6;
      const top = Math.max(0, ratio * scroller.scrollHeight - scroller.clientHeight * 0.55);
      scroller.scrollTop = top;
    }
  }
}

// ---------- Node Entry Logic ----------

function enterNode(nodeId) {
  const avail = getAvailableNextIds(save.map, save.currentNodeId);
  if (!avail.includes(nodeId)) return;
  const node = getNodeById(save.map, nodeId);
  if (!node) return;

  audio.btn();
  save.currentNodeId = node.id;
  if (!save.visitedIds.includes(node.id)) save.visitedIds.push(node.id);
  save.activeNodeType = node.type;
  arenaView = null;
  busy = false;

  if (node.type === 'battle' || node.type === 'elite' || node.type === 'boss') {
    const ec = save.enemyCount || 1;
    save.enemies = createEnemySquad(node.type, node.floor, save.loop, ec);
    save.targetIdx = 0;
    save.enemy = save.enemies[0];
    save.shield = getRelicCount(save, 'first_strike') * 12 + (save.nextBattleShield || 0);
    save.nextBattleShield = 0;
    save.view = 'battle';
    save.log = ec > 1
      ? `遭遇 ${ec} 名強敵！點擊敵方卡片切換鎖定目標！`
      : `遭遇 ${save.enemy.name}！選擇招式或先使用道具！`;
  } else if (node.type === 'event') {
    const unused = EVENTS.filter((e) => !save.usedEventIds.includes(e.id));
    const pool = unused.length > 0 ? unused : EVENTS;
    const picked = pool[Math.floor(Math.random() * pool.length)];
    if (!save.usedEventIds.includes(picked.id)) save.usedEventIds.push(picked.id);
    save.activeEventId = picked.id;
    save.eventResult = null;
    save.view = 'event';
  } else if (node.type === 'shop') {
    save.shopStock = createShopStock(save);
    save.view = 'shop';
  } else if (node.type === 'rest') {
    save.view = 'rest';
  }

  persist();
  render();
}

// ---------- Event Handler ----------

function handleEventChoice(choiceId) {
  const ev = EVENT_MAP[save.activeEventId];
  if (!ev || save.eventResult) return;
  audio.btn();

  if (ev.id === 'alley_double') {
    if (choiceId === 'bet') {
      if (!wallet.debit(200, false)) {
        showToast('籌碼不足 200！', 'error');
        return;
      }
      const d1 = 1 + Math.floor(Math.random() * 6);
      const d2 = 1 + Math.floor(Math.random() * 6);
      const sum = d1 + d2;
      audio.diceRoll();
      if (sum >= 7) {
        wallet.credit(500);
        save.totalReward += 500;
        audio.kyuin();
        fx.coinBurst(22);
        save.eventResult = `🎲 擲出 ${d1}+${d2}=${sum}（≥7 勝出）！贏回 +500 籌碼！`;
      } else {
        audio.lose();
        save.eventResult = `🎲 擲出 ${d1}+${d2}=${sum}（<7 落敗），損失 200 籌碼。`;
      }
    } else {
      save.eventResult = '你禮貌地婉拒暗巷莊家，安全離開。';
    }
  } else if (ev.id === 'glowing_dumpling') {
    if (choiceId === 'rare') {
      save.playerHp = Math.max(1, save.playerHp - 15);
      const picks = pickRelicChoices(save, 1, true);
      const rId = picks[0];
      addRelic(save, rId);
      audio.bigWin();
      fx.sparkBurst(0.5, 0.4, '#fde047', 22);
      save.eventResult = `✨ 雖然燙掉 15 HP，但獲得稀有遺物【${RELIC_MAP[rId].icon} ${RELIC_MAP[rId].name}】！`;
    } else {
      save.playerHp = Math.min(save.playerMaxHp, save.playerHp + 15);
      audio.heal();
      save.eventResult = '🍜 香噴噴的普通餃子！回復了 +15 HP。';
    }
  } else if (ev.id === 'smoking_slot') {
    if (choiceId === 'kick') {
      if (Math.random() < 0.5) {
        wallet.credit(450);
        save.totalReward += 450;
        audio.win();
        fx.coinBurst(24);
        save.eventResult = '🎉 機台咔啦一響，噴出 +450 籌碼！';
      } else {
        save.playerHp = Math.max(1, save.playerHp - 12);
        audio.hit();
        save.eventResult = '⚡ 滋滋！被漏電電傷 -12 HP，狼狽逃開。';
      }
    } else {
      save.eventResult = '明智地遠離冒煙的機台，繼續前行。';
    }
  } else if (ev.id === 'cheater_deal') {
    if (choiceId === 'buy') {
      if (!wallet.debit(150, false)) {
        showToast('籌碼不足 150！', 'error');
        return;
      }
      addItem(save, 'sleeve_ace');
      audio.win();
      save.eventResult = '🃏 獲得道具【藏在袖口的 A】！已放入背包，戰鬥中可隨時使用。';
    } else {
      save.eventResult = '你拒絕了老千的交易，憑實力闖關。';
    }
  } else if (ev.id === 'night_smith') {
    if (choiceId === 'hp') {
      save.playerMaxHp += 15;
      save.playerHp = Math.min(save.playerMaxHp, save.playerHp + 15);
      audio.heal();
      save.eventResult = '❤️ 鐵匠幫你強化護甲！最大 HP 永久 +15 並回復 15 HP。';
    } else {
      save.nextBattleShield = (save.nextBattleShield || 0) + 25;
      audio.shield();
      save.eventResult = '🛡️ 鐵匠加持護盾！下一場戰鬥開局獲得 +25 護盾！';
    }
  } else if (ev.id === 'god_shrine') {
    if (choiceId === 'sacrifice') {
      const cost = Math.max(1, Math.round(save.playerHp * 0.3));
      save.playerHp = Math.max(1, save.playerHp - cost);
      save.bonusDmgMult = Number(((save.bonusDmgMult || 0) + 0.2).toFixed(2));
      audio.crit();
      save.eventResult = `🔥 獻祭 ${cost} HP！本輪所有攻擊傷害永久 +20%！`;
    } else {
      save.playerHp = Math.min(save.playerMaxHp, save.playerHp + 10);
      audio.heal();
      save.eventResult = '🙏 虔誠祈禱獲得祝福，回復 +10 HP。';
    }
  }

  persist();
  render();
}

// ---------- Consumables (No Turn Cost) ----------

function useConsumableInBattle(itemId) {
  if (busy || save.view !== 'battle') return;
  if (!consumeItem(save, itemId)) return;

  if (itemId === 'heal_dumpling') {
    save.playerHp = Math.min(save.playerMaxHp, save.playerHp + 35);
    audio.heal();
    spawnPlayerDmg('+35 HP', 'heal');
    save.log = '🥟 使用【急救金餃子】，立即回復 35 HP！（不耗回合）';
  } else if (itemId === 'blast_shield') {
    save.shield += 25;
    audio.shield();
    spawnPlayerDmg('+25 盾', 'heal');
    save.log = '🛡️ 使用【籌碼防爆盾】，立即獲得 25 護盾！（不耗回合）';
  } else if (itemId === 'sleeve_ace') {
    save.buffs.force21 = true;
    audio.kyuin();
    save.log = '🃏 使用【藏在袖口的 A】！下次 21 點蓄力必成 21 點必殺！';
  } else if (itemId === 'magnet_dice') {
    save.buffs.forceDouble6 = true;
    audio.kyuin();
    save.log = '🎲 使用【磁鐵灌鉛骰】！下次豪賭一擲必出雙 6 滿點重擊！';
  }
  showToast(`已使用 ${ITEM_MAP[itemId].name}！`, 'gold');
  persist();
  render();
}

// ---------- Combat Resolution ----------

function checkEnemyDefeated() {
  const living = getLivingEnemies();
  if (living.length > 0) {
    getActiveTarget();
    return false;
  }
  const squad = Array.isArray(save.enemies) && save.enemies.length > 0 ? save.enemies : [save.enemy];
  const killsAdd = squad.length;
  save.kills += killsAdd;

  const magnetBonus = getRelicCount(save, 'magnet') * 50;
  const godMult = 1 + getRelicCount(save, 'god') * 0.3;
  const baseReward = squad[0]?.reward || save.enemy?.reward || 300;
  const reward = Math.round((baseReward + magnetBonus) * godMult);
  wallet.credit(reward);
  save.totalReward += reward;
  save.lastBattleReward = reward;
  busy = false;
  arenaView = null;

  if (save.activeNodeType === 'boss') {
    save.view = 'victory';
    recordGameRound({
      gameId: 'adventure_tower',
      mode: tournamentCtx ? '錦標賽' : '單人',
      bet: 0,
      payout: save.totalReward,
      net: save.totalReward,
      resultBadge: '👑 賭神之塔通關!',
      detailText: `第 ${save.loop > 1 ? `R${save.loop} ` : ''}7/7 層通關｜擊敗敵人 ${save.kills} 名｜累計獎金 $${fmt(save.totalReward)}`,
      isWin: true,
      isBigWin: true
    });
    if (tournamentCtx) {
      tourneyScore += 1500;
      tournamentCtx.updateProgress({ floor: 7, score: tourneyScore, bossDefeated: true, feedMsg: '👑 有玩家率先擊敗第 7 層 Boss！' });
    }
    audio.kyuin();
    pachinkoFX.playYakumono({ title: '👑 稱霸賭神之塔!!', subtitle: `獎金 +${fmt(reward)} 籌碼`, tier: 'rainbow' });
    lcdStage.showPopup({ state: 'fever', title: 'TOWER CLEAR!', subtitle: `通關賞金 +${fmt(reward)}！`, payout: reward, duration: 1800 });
    fx.goldenRain(68);
    persist();
    render();
    return true;
  }

  const isElite = save.activeNodeType === 'elite';
  if (tournamentCtx) {
    const fl = currentFloorNumber();
    tourneyScore += isElite ? 450 : 200;
    tournamentCtx.updateProgress({ floor: fl, score: tourneyScore, feedMsg: isElite ? `💀 擊敗第 ${fl} 層精英 (+450)！` : '' });
  }
  save.relicChoices = pickRelicChoices(save, 3, isElite);
  save.view = 'relic-pick';
  audio.bigWin();
  fx.showBigWin(isElite ? 'ELITE CLEAR!' : 'VICTORY!', reward);
  showToast(`勝利！獲得 +${fmt(reward)} 籌碼`, 'gold');
  persist();
  render();
  return true;
}

function dealDamageToEnemy(rawDmg, splashRatio = 0) {
  const tgt = getActiveTarget();
  if (!tgt) return 0;
  const applyOne = (en, amt) => {
    let dmg = amt;
    if (en.shield > 0) {
      const abs = Math.min(en.shield, dmg);
      en.shield -= abs;
      dmg -= abs;
    }
    en.hp = Math.max(0, en.hp - dmg);
    return dmg;
  };
  const dealt = applyOne(tgt, rawDmg);
  if (splashRatio > 0 && Array.isArray(save.enemies)) {
    const spAmt = Math.max(1, Math.round(rawDmg * splashRatio));
    for (const en of save.enemies) {
      if (en !== tgt && en.hp > 0) applyOne(en, spAmt);
    }
  }
  return dealt;
}

function applyDamageToPlayer(rawAmt) {
  const absorbed = Math.min(save.shield, rawAmt);
  save.shield -= absorbed;
  const real = rawAmt - absorbed;
  save.playerHp = Math.max(0, save.playerHp - real);
  return real;
}

function runEnemyTurn() {
  if (!containerRef || save.view !== 'battle') return;
  timers.setTimeout(() => {
    if (!containerRef || save.view !== 'battle') return;
    const living = getLivingEnemies();
    let totalHit = 0;
    let totalHitsCount = 0;
    for (const e of living) {
      if (e.stunned) {
        e.stunned = false;
        e.intent = rollNextIntent(e);
        continue;
      }
      const intent = e.intent || { type: 'atk', value: e.atk };
      if (intent.type === 'shield') {
        e.shield = (e.shield || 0) + intent.value;
      } else if (intent.type === 'double') {
        totalHit += applyDamageToPlayer(intent.value);
        totalHit += applyDamageToPlayer(intent.value);
        totalHitsCount += 2;
      } else {
        totalHit += applyDamageToPlayer(intent.value);
        totalHitsCount += 1;
      }
      e.intent = rollNextIntent(e);
    }
    if (totalHitsCount > 0) {
      if (totalHit > 0) {
        audio.hit();
        spawnPlayerDmg(`-${totalHit}${living.length > 1 ? ` (${living.length}敵)` : ''}`, 'hurt');
      } else {
        audio.shield();
        spawnPlayerDmg('全格擋!', 'heal');
      }
    } else {
      save.log += ' · 敵方全體受制/集盾！';
    }

    if (save.playerHp <= 0) {
      save.view = 'defeat';
      recordGameRound({
        gameId: 'adventure_tower',
        mode: tournamentCtx ? '錦標賽' : '單人',
        bet: 0,
        payout: save.totalReward,
        net: save.totalReward,
        resultBadge: `💀 戰敗於第 ${currentFloorNumber()} 層`,
        detailText: `抵達 ${currentFloorNumber()}/7 層｜擊敗 ${save.kills} 名敵人｜帶回籌碼 $${fmt(save.totalReward)}`,
        isWin: false
      });
      busy = false;
      audio.lose();
      persist();
      render();
      return;
    }

    save.shield += getRelicCount(save, 'vest') * 6;
    getActiveTarget();
    busy = false;
    persist();
    render();
  }, 520);
}

function useSlotSlash() {
  if (busy || save.view !== 'battle') return;
  busy = true;
  audio.btn();
  const basePool = ['⚔️', '🔥', '🥟', '🛡️'];
  const wildChance = 0.14 + getRelicCount(save, 'wheel') * 0.08;
  const pickSym = () => (Math.random() < wildChance ? '🃏' : basePool[Math.floor(Math.random() * basePool.length)]);

  arenaView = { kind: 'slot', reels: ['❓', '❓', '❓'] };
  save.log = '拉霸斬擊轉動中...';
  render();

  let ticks = 0;
  const myToken = mountToken;
  const spin = async () => {
    if (!containerRef || myToken !== mountToken) return;
    ticks += 1;
    arenaView.reels = [pickSym(), pickSym(), pickSym()];
    audio.reelTick();
    render();
    if (ticks < 7) {
      timers.setTimeout(spin, 70);
      return;
    }

    const reels = arenaView.reels;
    const nonWild = reels.filter((s) => s !== '🃏');
    const wilds = reels.length - nonWild.length;
    let bestCount = wilds;
    let mainSym = '⚔️';
    for (const sym of basePool) {
      const cnt = nonWild.filter((s) => s === sym).length + wilds;
      if (cnt > bestCount) { bestCount = cnt; mainSym = sym; }
    }
    const mult = bestCount >= 3 ? 3 : bestCount === 2 ? 1.5 : 1;

    if (mult >= 3) {
      pachinkoFX.setAura('red', 2400);
      await lcdStage.showPopup({ state: 'win', title: '三連暴擊!', subtitle: '300% 超級強化攻擊發動!!', duration: 950 });
      if (!containerRef || myToken !== mountToken) { busy = false; return; }
      const pRes = await pachinkoFX.promptPush({ label: '三連暴擊!!', sub: '300% 超級強化・點擊引爆！', tier: 'red', timeoutMs: 2600 });
      if (pRes.aborted || !containerRef || myToken !== mountToken) { busy = false; return; }
      const cRes = await pachinkoFX.playCutin({ text: '🔥 激熱・三連暴擊!!', sub: '300% 毀滅打擊發動！', tier: 'red', imageKey: 'gekiatsu', pato: true });
      if (cRes.aborted || !containerRef || myToken !== mountToken) { busy = false; return; }
      audio.yakumonoSlam();
    }

    const gloveBonus = getRelicCount(save, 'gloves') * 5;
    let summary = '';
    if (mainSym === '🥟') {
      const heal = Math.round((10 + gloveBonus) * mult);
      save.playerHp = Math.min(save.playerMaxHp, save.playerHp + heal);
      audio.heal();
      spawnPlayerDmg(`+${heal}`, 'heal');
      summary = `🥟 回復 ${heal} HP`;
    } else if (mainSym === '🛡️') {
      const sh = Math.round((10 + gloveBonus) * mult);
      save.shield += sh;
      audio.shield();
      spawnPlayerDmg(`+${sh}盾`, 'heal');
      summary = `🛡️ 獲得 ${sh} 護盾`;
    } else {
      const base = (mainSym === '🔥' ? 18 : 13) + gloveBonus;
      const dmg = applyDmgMult(base * mult);
      dealDamageToEnemy(dmg, mult >= 3 ? 0.35 : 0);
      if (mult >= 3) audio.crit(); else audio.hit();
      spawnEnemyDmg(`-${dmg}${mult >= 3 ? '!' : ''}`);
      summary = `${mainSym} 造成 ${dmg} 傷害`;
    }

    const tag = mult >= 3 ? '【三連暴擊×3】' : mult === 1.5 ? '【二連×1.5】' : '';
    save.log = `拉霸 ${reels.join(' ')} ${tag}${summary}`;
    persist();
    if (checkEnemyDefeated()) return;
    render();
    runEnemyTurn();
  };
  spin();
}

function startBjCharge() {
  if (busy || save.view !== 'battle') return;
  audio.cardDeal();
  if (save.buffs.force21) {
    save.buffs.force21 = false;
    arenaView = { kind: 'bj', cards: [1, 10] };
    save.log = '🃏 【藏在袖口的 A】生效！直接湊成完美 21 點！';
    persist();
    render();
    timers.setTimeout(bjStand, 320);
    return;
  }
  arenaView = { kind: 'bj', cards: [drawBjValue(), drawBjValue()] };
  save.log = '21 點蓄力中，選擇再抽或停牌攻擊！';
  render();
}

function bjHit() {
  if (!arenaView || arenaView.kind !== 'bj' || busy) return;
  audio.cardDeal();
  arenaView.cards.push(drawBjValue());
  const sum = calcBjSum(arenaView.cards);
  if (sum > 21) {
    busy = true;
    save.playerHp = Math.max(0, save.playerHp - 10);
    audio.lose();
    spawnPlayerDmg('-10 爆牌', 'hurt');
    save.log = `💥 爆牌（${sum} 點）！攻擊無效並自損 10 HP！`;
    arenaView = null;
    if (save.playerHp <= 0) {
      save.view = 'defeat';
      recordGameRound({
        gameId: 'adventure_tower',
        mode: tournamentCtx ? '錦標賽' : '單人',
        bet: 0,
        payout: save.totalReward,
        net: save.totalReward,
        resultBadge: `💥 爆牌陣亡・第 ${currentFloorNumber()} 層`,
        detailText: `抵達 ${currentFloorNumber()}/7 層｜擊敗 ${save.kills} 名敵人｜帶回籌碼 $${fmt(save.totalReward)}`,
        isWin: false
      });
      busy = false;
      persist();
      render();
      return;
    }
    persist();
    render();
    runEnemyTurn();
    return;
  }
  render();
}

async function bjStand() {
  if (!arenaView || arenaView.kind !== 'bj' || busy) return;
  busy = true;
  const myToken = mountToken;
  const sum = calcBjSum(arenaView.cards);
  const bonus = getRelicCount(save, 'cufflink') * 8;
  arenaView = null;

  if (sum === 21) {
    pachinkoFX.setAura('rainbow', 2600);
    await lcdStage.showPopup({ state: 'reach', title: '21點神斬!', subtitle: '必殺傷害＋敵人暈眩 1 回合!!', duration: 950 });
    if (!containerRef || myToken !== mountToken) { busy = false; return; }
    const pRes = await pachinkoFX.promptPush({ label: '一擊必殺!!', sub: '21 點神斬＋暈眩敵人！', tier: 'rainbow', timeoutMs: 2600 });
    if (pRes.aborted || !containerRef || myToken !== mountToken) { busy = false; return; }
    audio.kyuin();
    const cRes = await pachinkoFX.playCutin({ text: '🔥 激熱・21點神斬!!', sub: '必殺傷害＋敵人暈眩', tier: 'gold', imageKey: 'kakutei' });
    if (cRes.aborted || !containerRef || myToken !== mountToken) { busy = false; return; }

    const dmg = applyDmgMult(55 + bonus);
    dealDamageToEnemy(dmg, 0.35);
    save.enemy.stunned = true;
    audio.crit();
    fx.goldenRain(36);
    spawnEnemyDmg(`-${dmg} 暈眩!`);
    save.log = `🌟 完美 21 點！造成 ${dmg} 傷害並暈眩敵人 1 回合！`;
  } else {
    const dmg = applyDmgMult(sum * 2 + bonus);
    dealDamageToEnemy(dmg);
    audio.hit();
    spawnEnemyDmg(`-${dmg}`);
    save.log = `🃏 ${sum} 點停牌！造成 ${dmg} 傷害！`;
  }
  persist();
  if (checkEnemyDefeated()) return;
  render();
  runEnemyTurn();
}

function useDiceGamble() {
  if (busy || save.view !== 'battle') return;
  busy = true;
  audio.diceRoll();
  arenaView = { kind: 'dice', d1: 1, d2: 1 };
  save.log = '豪賭骰子翻滾中...';
  render();

  const useMagnet = save.buffs.forceDouble6;
  const rollOne = () => {
    if (useMagnet) return 6;
    const boost = getRelicCount(save, 'dice');
    return Math.min(6, 1 + Math.floor(Math.random() * 6) + boost);
  };

  let ticks = 0;
  const myToken = mountToken;
  const step = () => {
    if (!containerRef || myToken !== mountToken) return;
    ticks += 1;
    arenaView.d1 = 1 + Math.floor(Math.random() * 6);
    arenaView.d2 = 1 + Math.floor(Math.random() * 6);
    render();
    if (ticks < 6) {
      timers.setTimeout(step, 68);
      return;
    }

    const d1 = rollOne();
    const d2 = rollOne();
    if (useMagnet) save.buffs.forceDouble6 = false;
    const sum = d1 + d2;
    arenaView.d1 = d1;
    arenaView.d2 = d2;

    if (sum >= 8) {
      const dmg = applyDmgMult(sum * 3);
      dealDamageToEnemy(dmg);
      audio.crit();
      if (useMagnet) fx.sparkBurst(0.5, 0.35, '#fde047', 22);
      spawnEnemyDmg(`-${dmg} 重擊!`);
      save.log = `🎲 擲出 ${d1}+${d2}=${sum}（≥8 重擊×3）！造成 ${dmg} 傷害！`;
    } else {
      const dmg = applyDmgMult(sum);
      dealDamageToEnemy(dmg);
      audio.hit();
      spawnEnemyDmg(`-${dmg}`);
      save.log = `🎲 擲出 ${d1}+${d2}=${sum}（輕傷×1），造成 ${dmg} 傷害。`;
    }
    persist();
    if (checkEnemyDefeated()) return;
    render();
    runEnemyTurn();
  };
  step();
}

// ---------- Event Bindings ----------

function bindEvents() {
  if (!containerRef) return;

  // HUD
  containerRef.querySelector('#tw-hist-btn')?.addEventListener('click', () => {
    audio.btn();
    openGameHistoryModal(document.querySelector('#app-shell') || containerRef, { gameId: 'adventure_tower' });
  });
  containerRef.querySelector('#tw-bag-btn')?.addEventListener('click', () => {
    audio.btn();
    showBagModal = true;
    render();
  });
  containerRef.querySelector('#tw-bag-close')?.addEventListener('click', () => {
    audio.btn();
    showBagModal = false;
    render();
  });
  containerRef.querySelector('#tw-bag-bg')?.addEventListener('click', (e) => {
    if (e.target.id === 'tw-bag-bg') { showBagModal = false; render(); }
  });

  containerRef.querySelector('#tw-reset-ask-btn')?.addEventListener('click', () => {
    audio.btn();
    showResetConfirm = true;
    render();
  });
  containerRef.querySelector('#tw-reset-cancel')?.addEventListener('click', () => {
    audio.btn();
    showResetConfirm = false;
    render();
  });
  containerRef.querySelector('#tw-reset-bg')?.addEventListener('click', (e) => {
    if (e.target.id === 'tw-reset-bg') { showResetConfirm = false; render(); }
  });
  containerRef.querySelector('#tw-reset-confirm')?.addEventListener('click', () => {
    audio.btn();
    if (save.kills > 0 || save.totalReward > 0) {
      recordGameRound({
        gameId: 'adventure_tower',
        mode: tournamentCtx ? '錦標賽' : '單人',
        bet: 0,
        payout: save.totalReward,
        net: save.totalReward,
        resultBadge: `🏳️ 撤退重開・第 ${currentFloorNumber()} 層`,
        detailText: `主動撤退｜擊敗 ${save.kills} 名敵人｜帶回籌碼 $${fmt(save.totalReward)}`,
        isWin: false
      });
    }
    showResetConfirm = false;
    save = defaultTowerState(1);
    arenaView = null;
    busy = false;
    persist();
    showToast('已開啟全新的賭神之塔！', 'info');
    render();
  });

  // Back to Map
  containerRef.querySelector('#tw-map-btn')?.addEventListener('click', () => {
    audio.btn();
    save.view = 'map';
    persist();
    render();
  });
  containerRef.querySelector('#tw-back-map-btn')?.addEventListener('click', () => {
    audio.btn();
    save.view = 'map';
    persist();
    render();
  });

  // Squad count selector on Map
  containerRef.querySelectorAll('[data-tw-ec]').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.chip();
      save.enemyCount = Number(btn.dataset.twEc);
      persist();
      showToast(`已切換為 1v${save.enemyCount} 戰鬥模式！`, 'gold');
      render();
    });
  });

  // Switch target enemy in multi-enemy battle
  containerRef.querySelectorAll('[data-tw-target]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.twTarget);
      if (!save.enemies?.[idx] || save.enemies[idx].hp <= 0) return;
      audio.btn();
      save.targetIdx = idx;
      save.enemy = save.enemies[idx];
      persist();
      render();
    });
  });

  // Map nodes
  containerRef.querySelectorAll('.tower-node.available').forEach((btn) => {
    btn.addEventListener('click', () => enterNode(btn.dataset.node));
  });

  // Battle skills & consumables
  containerRef.querySelector('#adv-slot-btn')?.addEventListener('click', useSlotSlash);
  containerRef.querySelector('#adv-bj-btn')?.addEventListener('click', startBjCharge);
  containerRef.querySelector('#adv-dice-btn')?.addEventListener('click', useDiceGamble);
  containerRef.querySelector('#adv-bj-hit')?.addEventListener('click', bjHit);
  containerRef.querySelector('#adv-bj-stand')?.addEventListener('click', bjStand);
  containerRef.querySelectorAll('[data-use-item]').forEach((btn) => {
    btn.addEventListener('click', () => useConsumableInBattle(btn.dataset.useItem));
  });

  // Relic pick
  containerRef.querySelectorAll('[data-pick-relic]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.pickRelic;
      addRelic(save, id);
      audio.win();
      showToast(`獲得遺物【${RELIC_MAP[id].name}】！`, 'gold');
      save.relicChoices = [];
      save.view = 'map';
      persist();
      render();
    });
  });
  containerRef.querySelector('#tw-skip-relic-btn')?.addEventListener('click', () => {
    save.playerHp = Math.min(save.playerMaxHp, save.playerHp + 12);
    audio.heal();
    showToast('回復 +12 HP，返回地圖！', 'win');
    save.relicChoices = [];
    save.view = 'map';
    persist();
    render();
  });

  // Random Event choices
  containerRef.querySelectorAll('[data-ev-choice]').forEach((btn) => {
    btn.addEventListener('click', () => handleEventChoice(btn.dataset.evChoice));
  });

  // Black Market Shop
  containerRef.querySelectorAll('[data-buy-relic]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const entry = save.shopStock?.relics?.[Number(btn.dataset.buyRelic)];
      if (!entry || entry.sold) return;
      const price = applyVipDiscount(save, entry.basePrice);
      if (!wallet.debit(price, false)) {
        showToast('籌碼不足！可去博弈館贏些再來！', 'error');
        audio.lose();
        return;
      }
      entry.sold = true;
      addRelic(save, entry.id);
      audio.chip();
      fx.sparkBurst(0.5, 0.4, '#fde047', 16);
      showToast(`已購得遺物【${RELIC_MAP[entry.id].name}】！`, 'gold');
      persist();
      render();
    });
  });

  containerRef.querySelectorAll('[data-buy-item]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const entry = save.shopStock?.items?.[Number(btn.dataset.buyItem)];
      if (!entry || entry.sold) return;
      const price = applyVipDiscount(save, entry.basePrice);
      if (!wallet.debit(price, false)) {
        showToast('籌碼不足！', 'error');
        audio.lose();
        return;
      }
      entry.sold = true;
      addItem(save, entry.id);
      audio.chip();
      showToast(`已購得道具【${ITEM_MAP[entry.id].name}】！`, 'gold');
      persist();
      render();
    });
  });

  containerRef.querySelector('#tw-buy-forge-btn')?.addEventListener('click', () => {
    if (!save.shopStock || save.shopStock.forgeSold) return;
    const price = applyVipDiscount(save, save.shopStock.forgeBasePrice);
    if (!wallet.debit(price, false)) {
      showToast('籌碼不足！', 'error');
      return;
    }
    save.shopStock.forgeSold = true;
    save.playerMaxHp += 20;
    save.playerHp = Math.min(save.playerMaxHp, save.playerHp + 20);
    audio.heal();
    showToast('鍛造成功！最大 HP +20 並已回復！', 'win');
    persist();
    render();
  });

  containerRef.querySelector('#tw-shop-refresh-btn')?.addEventListener('click', () => {
    if (!save.shopStock) return;
    const price = applyVipDiscount(save, save.shopStock.refreshBasePrice);
    if (!wallet.debit(price, false)) {
      showToast('籌碼不足以刷新商店！', 'error');
      return;
    }
    save.shopStock = createShopStock(save);
    audio.btn();
    showToast('黑市商品已全部刷新！', 'info');
    persist();
    render();
  });

  // Rest Stall
  containerRef.querySelector('#tw-rest-heal-btn')?.addEventListener('click', () => {
    const pct = getRelicCount(save, 'regular') > 0 ? 0.65 : 0.4;
    const amt = Math.round(save.playerMaxHp * pct);
    save.playerHp = Math.min(save.playerMaxHp, save.playerHp + amt);
    audio.heal();
    showToast(`享用金元寶餃子宴！回復 +${amt} HP`, 'win');
    save.view = 'map';
    persist();
    render();
  });

  containerRef.querySelector('#tw-rest-train-btn')?.addEventListener('click', () => {
    save.bonusDmgMult = Number(((save.bonusDmgMult || 0) + 0.15).toFixed(2));
    audio.win();
    showToast('賭神手感精進！永久傷害 +15%！', 'gold');
    save.view = 'map';
    persist();
    render();
  });

  // Victory Next Loop & New Run
  containerRef.querySelector('#tw-next-loop-btn')?.addEventListener('click', () => {
    audio.feverMelody();
    save = defaultTowerState(save.loop + 1, {
      playerMaxHp: save.playerMaxHp,
      playerHp: save.playerHp,
      relics: save.relics,
      items: save.items,
      bonusDmgMult: save.bonusDmgMult,
      usedEventIds: [],
      kills: save.kills,
      totalReward: save.totalReward
    });
    persist();
    showToast(`已進入無盡輪迴第 ${save.loop} 層（獎勵倍率 ×1.5）！`, 'gold');
    render();
  });

  containerRef.querySelector('#tw-new-run-btn')?.addEventListener('click', () => {
    audio.btn();
    save = defaultTowerState(1);
    arenaView = null;
    busy = false;
    persist();
    render();
  });
}

export function mount(container, opts = {}) {
  containerRef = container;
  mountToken += 1;
  timers = createTimers();
  tournamentCtx = opts?.tournament || null;
  tourneyScore = 0;
  busy = false;
  arenaView = null;
  showBagModal = false;
  showResetConfirm = false;

  // 若為競速賽使用全新獨立暫存，不讀取或覆蓋原單機存檔
  save = tournamentCtx ? defaultTowerState(1) : loadTowerSave();
  render();

  walletUnsub = wallet.subscribe(() => {
    // 僅更新 HUD 餘額或商店按鈕可買狀態（避免打斷戰鬥動畫）
    if (containerRef && (save.view === 'shop' || save.view === 'event' || save.view === 'map')) {
      render();
    }
  });
}

export function unmount() {
  mountToken += 1;
  if (walletUnsub) {
    walletUnsub();
    walletUnsub = null;
  }
  busy = false;
  arenaView = null;
  showBagModal = false;
  showResetConfirm = false;
  pachinkoFX.clearAll();
  if (!tournamentCtx) persist();
  tournamentCtx = null;
  timers?.clearAll();
  timers = null;
  containerRef = null;
}
