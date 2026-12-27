import { TILES, MAP_W, MAP_H, SUN_MOON_LAKE } from '../../core/monopolySync.js';
import { onlineService } from '../../core/onlineService.js';
import { GODS, HSR_IDS, HIGHWAY_SHIELDS } from './data.js';

const WORLD_W = MAP_W;
const WORLD_H = MAP_H;
const MIN_ZOOM = 0.35;
const MAX_ZOOM = 1.85;

function drawSmoothClosed(ctx, pts) {
  ctx.beginPath();
  const n = pts.length;
  for (let i = 0; i < n; i += 1) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const mx1 = (p0.x + p1.x) * 0.5;
    const my1 = (p0.y + p1.y) * 0.5;
    const mx2 = (p1.x + p2.x) * 0.5;
    const my2 = (p1.y + p2.y) * 0.5;
    if (i === 0) ctx.moveTo(mx1, my1);
    ctx.quadraticCurveTo(p1.x, p1.y, mx2, my2);
  }
  ctx.closePath();
}

function buildFallbackOutlineCache() {
  const c = document.createElement('canvas');
  c.width = WORLD_W;
  c.height = WORLD_H;
  const ctx = c.getContext('2d');

  // 若底圖尚未載入完成，依真實 28 節點外推繪製正確比例的簡易輪廓（不再退回舊橢圓）
  ctx.save();
  drawSmoothClosed(ctx, TILES);
  ctx.lineWidth = 46;
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.14)';
  ctx.stroke();

  const landG = ctx.createLinearGradient(360, 120, 960, 1480);
  landG.addColorStop(0, '#1f6f54');
  landG.addColorStop(0.5, '#195f4f');
  landG.addColorStop(1, '#134942');
  ctx.fillStyle = landG;
  ctx.fill();
  ctx.strokeStyle = 'rgba(253, 224, 71, 0.65)';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.restore();
  return c;
}

function drawHighwayLabel(ctx, text, x, y, kind = 'freeway', alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  const w = text.length > 2 ? 42 : 36;
  const h = 18;
  ctx.fillStyle = kind === 'freeway' ? '#15803d' : kind === 'cross' ? '#b45309' : '#1d4ed8';
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.roundRect(x - w * 0.5, y - h * 0.5, w, h, kind === 'freeway' ? 8 : 4);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.font = '900 10.5px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 0.5);
  ctx.restore();
}

export function createTaiwanMapRenderer(canvas, { getState, onTileTap = () => {}, onLandmarkTap = () => {} }) {
  const ctx = canvas.getContext('2d');
  const fallbackCache = buildFallbackOutlineCache();

  // 優先載入真實 3:4 台灣公路地圖底圖
  let mapImg = null;
  let mapReady = false;
  const imgLoader = new Image();
  imgLoader.decoding = 'async';
  imgLoader.onload = () => {
    if (alive) {
      mapImg = imgLoader;
      mapReady = true;
    }
  };
  imgLoader.src = `${import.meta.env.BASE_URL}assets/taiwan_map_bg.jpg`;

  let width = 390;
  let height = 700;
  let dpr = 1;
  let alive = true;
  let rafId = 0;
  let lastTs = 0;
  let time = 0;

  let camX = 595;
  let camY = 795;
  let camZoom = 0.48;
  let targetCam = null;
  let vx = 0;
  let vy = 0;
  let followLocked = false;

  let previewPath = [];
  let selectableTiles = new Set();
  const buildPopTimers = new Map();
  const dustPuffs = [];
  let inputLocked = false;
  let shakeTime = 0;
  const clashFx = { active: false, x: 0, y: 0, life: 0, maxLife: 1.05, bolts: [] };
  const loserFx = { player: null, ai: null, ai0: null, ai1: null, ai2: null };

  // 預先生成星點光暈
  const stars = Array.from({ length: 28 }, (_, i) => ({
    x: ((i * 217) % (WORLD_W + 400)) - 200,
    y: ((i * 311) % (WORLD_H + 300)) - 150,
    r: 1.2 + (i % 3) * 0.6,
    p: i * 1.1
  }));

  const pawnAnim = {
    player: { active: false, x: TILES[0].x, y: TILES[0].y, z: 0 },
    ai: { active: false, x: TILES[0].x, y: TILES[0].y, z: 0 },
    ai0: { active: false, x: TILES[0].x, y: TILES[0].y, z: 0 },
    ai1: { active: false, x: TILES[0].x, y: TILES[0].y, z: 0 },
    ai2: { active: false, x: TILES[0].x, y: TILES[0].y, z: 0 }
  };

  function clampCamera() {
    camZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, camZoom));
    const marginX = 120;
    const marginY = 100;
    camX = Math.max(marginX, Math.min(WORLD_W - marginX, camX));
    camY = Math.max(marginY, Math.min(WORLD_H - marginY, camY));
  }

  function resize() {
    const parent = canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = rect.width;
    height = rect.height;
    const nw = Math.round(width * dpr);
    const nh = Math.round(height * dpr);
    if (canvas.width !== nw || canvas.height !== nh) {
      canvas.width = nw;
      canvas.height = nh;
    }
  }

  function screenToWorld(sx, sy) {
    return {
      x: (sx - width * 0.5) / camZoom + camX,
      y: (sy - height * 0.5) / camZoom + camY
    };
  }

  function fitOverviewZoom() {
    const zx = (width - 20) / 1160;
    const zy = (height - 205) / 1540;
    return Math.max(MIN_ZOOM, Math.min(1.0, Math.min(zx, zy)));
  }

  function focusOverview() {
    followLocked = false;
    targetCam = { x: 595, y: 795, zoom: fitOverviewZoom() };
    vx = 0;
    vy = 0;
  }

  function focusTile(tileId, zoom = null) {
    const t = TILES[tileId];
    if (!t) return;
    followLocked = true;
    targetCam = {
      x: t.x,
      y: t.y,
      zoom: zoom !== null ? Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom)) : Math.max(camZoom, 0.92)
    };
    vx = 0;
    vy = 0;
  }

  function zoomBy(factor) {
    targetCam = null;
    camZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, camZoom * factor));
    clampCamera();
  }

  function triggerBuildPop(tileId) {
    buildPopTimers.set(tileId, 0);
  }

  function setPreviewPath(ids = []) {
    previewPath = Array.isArray(ids) ? ids : [];
  }

  function setSelectableTiles(ids = []) {
    selectableTiles = new Set(Array.isArray(ids) ? ids : []);
  }

  function setInputLocked(flag) {
    inputLocked = Boolean(flag);
    if (inputLocked) {
      pointers.clear();
      dragging = false;
      lastPinchDist = 0;
      vx = 0;
      vy = 0;
    }
  }

  function triggerDuelClash(tileId) {
    const t = TILES[tileId];
    if (!t) return;
    focusTile(tileId, 1.32);
    clashFx.active = true;
    clashFx.x = t.x;
    clashFx.y = t.y - 12;
    clashFx.life = 0;
    clashFx.maxLife = 1.05;
    clashFx.bolts = Array.from({ length: 10 }, (_, i) => {
      const ang = (Math.PI * 2 * i) / 10 + (Math.random() - 0.5) * 0.25;
      return {
        ang,
        len: 46 + Math.random() * 34,
        jag: 8 + Math.random() * 10,
        gold: i % 2 === 0
      };
    });
    shakeTime = 0.48;
  }

  function triggerLoserKnockback(who) {
    if (!who) return;
    loserFx[who] = { life: 0, maxLife: 1.45 };
  }

  function animatePawnHop(who, fromId, toId, durMs = 190) {
    const a = TILES[fromId] || TILES[0];
    const b = TILES[toId] || TILES[0];
    const p = pawnAnim[who];
    if (!p) return Promise.resolve();
    p.active = true;
    const start = performance.now();
    return new Promise((resolve) => {
      const step = (now) => {
        if (!alive) { p.active = false; resolve(); return; }
        const u = Math.min(1, (now - start) / durMs);
        p.x = a.x + (b.x - a.x) * u;
        p.y = a.y + (b.y - a.y) * u;
        p.z = Math.sin(u * Math.PI) * 32;
        if (followLocked && who === 'player') {
          targetCam = { x: p.x, y: p.y, zoom: Math.max(camZoom, 0.92) };
        }
        if (u < 1) {
          window.requestAnimationFrame(step);
        } else {
          p.active = false;
          p.x = b.x;
          p.y = b.y;
          p.z = 0;
          dustPuffs.push({ x: b.x, y: b.y + 6, life: 0, maxLife: 0.36, r: 9 });
          resolve();
        }
      };
      window.requestAnimationFrame(step);
    });
  }

  function ownerColorHex(owner) {
    if (owner === 'player') return { fill: '#0ea5e9', stroke: '#38bdf8', bg: 'rgba(56, 189, 248, 0.32)', tower: '#1d4ed8', mid: '#1e3a8a', nodeFill: '#0c4a6e' };
    if (owner === 'ai1') return { fill: '#9333ea', stroke: '#c084fc', bg: 'rgba(192, 132, 252, 0.32)', tower: '#7e22ce', mid: '#581c87', nodeFill: '#4c1d95' };
    if (owner === 'ai2') return { fill: '#d97706', stroke: '#fbbf24', bg: 'rgba(251, 191, 36, 0.32)', tower: '#b45309', mid: '#78350f', nodeFill: '#78350f' };
    return { fill: '#e11d48', stroke: '#fb7185', bg: 'rgba(244, 63, 94, 0.34)', tower: '#b91c1c', mid: '#7f1d1d', nodeFill: '#7f1d1d' };
  }

  // 繪製 2.5D 建築（縮小為 0.78×，貼合內陸且絕不蓋住標籤）
  function drawBuilding(t, prop) {
    const pop = buildPopTimers.has(t.id) ? buildPopTimers.get(t.id) : 1;
    const bounce = (pop < 1 ? 1 + Math.sin(pop * Math.PI) * 0.32 : 1) * 0.78;
    const oc = ownerColorHex(prop.owner);

    ctx.save();
    ctx.translate(t.bx, t.by);
    ctx.scale(bounce, bounce);

    ctx.fillStyle = oc.bg;
    ctx.strokeStyle = oc.stroke;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.ellipse(0, 6, 24, 11, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    if (prop.level === 1) {
      ctx.fillStyle = '#451a03';
      ctx.fillRect(-15, -14, 30, 18);
      ctx.fillStyle = 'rgba(254, 240, 138, 0.8)';
      ctx.fillRect(-11, -10, 22, 9);
      for (let i = 0; i < 4; i += 1) {
        ctx.fillStyle = i % 2 === 0 ? '#ef4444' : '#f8fafc';
        ctx.fillRect(-18 + i * 9, -22, 9, 9);
      }
      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.arc(16, -12, 4.2, 0, Math.PI * 2);
      ctx.fill();
    } else if (prop.level === 2) {
      ctx.fillStyle = oc.mid;
      ctx.fillRect(-19, -34, 38, 38);
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 2;
      ctx.strokeRect(-19, -34, 38, 38);
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.arc(0, -2, 7.5, Math.PI, 0);
      ctx.fill();
      ctx.fillRect(-7.5, -2, 15, 6);
      ctx.fillStyle = '#eab308';
      ctx.beginPath();
      ctx.moveTo(-21, -34);
      ctx.lineTo(0, -47);
      ctx.lineTo(21, -34);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#fde68a';
      [-11, 0, 11].forEach((wx) => ctx.fillRect(wx - 2.8, -26, 5.6, 5.6));
    } else {
      const beamG = ctx.createLinearGradient(0, -92, 0, -44);
      beamG.addColorStop(0, 'rgba(254, 240, 138, 0)');
      beamG.addColorStop(1, oc.bg);
      ctx.fillStyle = beamG;
      ctx.beginPath();
      ctx.moveTo(-16, -92);
      ctx.lineTo(16, -92);
      ctx.lineTo(8, -54);
      ctx.lineTo(-8, -54);
      ctx.closePath();
      ctx.fill();

      const towerG = ctx.createLinearGradient(-15, -62, 15, 4);
      towerG.addColorStop(0, '#fef08a');
      towerG.addColorStop(0.5, '#f59e0b');
      towerG.addColorStop(1, oc.tower);
      ctx.fillStyle = towerG;
      ctx.fillRect(-13, -54, 26, 58);
      ctx.strokeStyle = '#fffbeb';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(-13, -54, 26, 58);
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.moveTo(-9, -54);
      ctx.lineTo(0, -69);
      ctx.lineTo(9, -54);
      ctx.closePath();
      ctx.fill();

      ctx.font = 'bold 18px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('👑', 0, -77 + Math.sin(time * 5 + t.id) * 4);
    }

    ctx.fillStyle = 'rgba(0,0,0,0.75)';
    ctx.beginPath();
    ctx.roundRect(-16, 8, 32, 12, 6);
    ctx.fill();
    ctx.fillStyle = '#fde047';
    ctx.font = 'bold 9.5px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('★'.repeat(prop.level), 0, 14);
    ctx.restore();
  }

  function drawStockExchange(t) {
    const isFutures = t.stockRole === 'futures';
    const pulse = 0.85 + Math.sin(time * 4.5 + t.id) * 0.15;
    ctx.save();
    ctx.translate(t.bx, t.by);
    ctx.scale(0.84, 0.84);

    // 底座光圈
    ctx.fillStyle = isFutures ? 'rgba(249, 115, 22, 0.28)' : 'rgba(239, 68, 68, 0.26)';
    ctx.strokeStyle = isFutures ? '#fb923c' : '#fde047';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.ellipse(0, 6, 25, 11, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    if (!isFutures) {
      // 新竹：竹科證交所（紅綠電子看板 ＋ 金牛）
      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(-20, -28, 40, 26, 4);
      ctx.fill();
      ctx.stroke();

      // 迷你紅綠 K 棒閃爍
      const barCols = ['#ef4444', '#10b981', '#ef4444', '#ef4444'];
      const barHs = [10, 7, 14, 17];
      for (let i = 0; i < 4; i += 1) {
        const h = barHs[i] * (0.85 + 0.18 * Math.sin(time * 5 + i));
        ctx.fillStyle = barCols[i];
        ctx.fillRect(-14 + i * 8, -7 - h, 5, h);
      }

      ctx.font = 'bold 14px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🐂', 0, -37 + Math.sin(time * 4) * 2.5);
    } else {
      // 新營：南區期貨廳（霓虹合約數據塔）
      const towerG = ctx.createLinearGradient(-12, -48, 12, 4);
      towerG.addColorStop(0, '#c084fc');
      towerG.addColorStop(0.5, '#7e22ce');
      towerG.addColorStop(1, '#1e1b4b');
      ctx.fillStyle = towerG;
      ctx.strokeStyle = '#fb923c';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(-13, -40, 26, 42, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = `rgba(253, 224, 71, ${pulse})`;
      ctx.fillRect(-8, -32, 16, 4);
      ctx.fillStyle = '#34d399';
      ctx.fillRect(-8, -23, 12, 4);
      ctx.fillStyle = '#f87171';
      ctx.fillRect(-8, -14, 16, 4);

      ctx.font = 'bold 15px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('⚡', 0, -50 + Math.sin(time * 5.2) * 2.5);
    }

    ctx.fillStyle = 'rgba(0,0,0,0.8)';
    ctx.beginPath();
    ctx.roundRect(-22, 8, 44, 13, 6);
    ctx.fill();
    ctx.fillStyle = '#fef08a';
    ctx.font = '900 8.5px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isFutures ? '期貨廳' : '證交所', 0, 14.5);
    ctx.restore();
  }

  function drawRoadblock(t) {
    ctx.save();
    ctx.translate(t.x, t.y - 3);
    ctx.scale(0.85, 0.85);
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.ellipse(0, 13, 18, 6.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#facc15';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-16, -9, 32, 16, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#0f172a';
    for (let sx = -12; sx <= 9; sx += 9) {
      ctx.beginPath();
      ctx.moveTo(sx, -9);
      ctx.lineTo(sx + 5, -9);
      ctx.lineTo(sx + 1, 7);
      ctx.lineTo(sx - 4, 7);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(0, -13, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawMapGod(t, godDef) {
    const bob = Math.sin(time * 4.5 + t.id) * 5;
    ctx.save();
    ctx.translate(t.x, t.y - 30 + bob);
    const halo = ctx.createRadialGradient(0, 0, 3, 0, 0, 26);
    halo.addColorStop(0, godDef.color);
    halo.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, 26, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(15, 10, 30, 0.88)';
    ctx.strokeStyle = godDef.color;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(0, 0, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.font = '18px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(godDef.icon, 0, 1);

    ctx.fillStyle = godDef.color;
    ctx.font = '900 10.5px sans-serif';
    ctx.strokeStyle = '#090612';
    ctx.lineWidth = 3;
    ctx.strokeText(godDef.name, 0, 22);
    ctx.fillText(godDef.name, 0, 22);
    ctx.restore();
  }

  function drawPawn(who, x, y, z, godObj, turtleTurns, hasDuelShield = false, { color = '#e11d48', icon = '🤵', ox = 0 } = {}) {
    const isP = who === 'player';
    const lfx = loserFx[who];
    let wobbleX = 0;
    let knockZ = 0;
    if (lfx) {
      const u = Math.min(1, lfx.life / lfx.maxLife);
      wobbleX = Math.sin(lfx.life * 28) * 10 * (1 - u);
      knockZ = Math.sin(Math.min(1, u * 2.2) * Math.PI) * 16;
    }

    ctx.save();
    ctx.fillStyle = `rgba(0, 0, 0, ${Math.max(0.2, 0.52 - (z + knockZ) * 0.008)})`;
    ctx.beginPath();
    ctx.ellipse(x + ox + wobbleX, y + 4, 14, 6.5, 0, 0, Math.PI * 2);
    ctx.fill();

    const px = x + ox + wobbleX;
    const py = y - 14 - z - knockZ;

    if (hasDuelShield) {
      const shieldPulse = 18.5 + Math.sin(time * 5.5) * 1.8;
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
      ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(px, py, shieldPulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    if (godObj && GODS[godObj.id]) {
      const g = GODS[godObj.id];
      const gx = px + (isP ? -22 : 22);
      const gy = py - 22 + Math.sin(time * 5.2 + (isP ? 0 : 2)) * 4.5;
      ctx.save();
      ctx.fillStyle = 'rgba(10, 6, 22, 0.88)';
      ctx.strokeStyle = g.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(gx, gy, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.font = '14px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(g.icon, gx, gy + 1);
      ctx.restore();
    }

    ctx.fillStyle = isP ? '#0ea5e9' : color;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(px, py, 14.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.font = '18px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isP ? (onlineService.getState().profile.avatar || '🧑') : icon, px, py + 1);

    if (turtleTurns > 0) {
      ctx.font = '13px sans-serif';
      ctx.fillText('🐢', px + 13, py - 13);
    }

    if (hasDuelShield) {
      ctx.font = '13px sans-serif';
      ctx.fillText('🛡️', px - 14, py - 13);
    }

    if (lfx) {
      const u = Math.min(1, lfx.life / lfx.maxLife);
      for (let i = 0; i < 3; i += 1) {
        const puffT = Math.max(0, Math.min(1, (u * 1.4) - i * 0.2));
        if (puffT <= 0 || puffT >= 1) continue;
        ctx.fillStyle = `rgba(226, 232, 240, ${(1 - puffT) * 0.6})`;
        ctx.beginPath();
        ctx.arc(px + (i - 1) * 9, py - 20 - puffT * 24, 5 + puffT * 7, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = Math.max(0, 1 - Math.max(0, u - 0.65) / 0.35);
      ctx.font = '17px sans-serif';
      ctx.fillText('😭', px, py - 28 - Math.sin(u * Math.PI) * 10);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  function drawNodeLabel(t, alpha, isDest) {
    if (alpha <= 0.02) return;
    const text = t.name;
    const off = t.labelOffset || 'left';
    const fontSize = t.hub ? 15 : 13;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = `900 ${fontSize}px sans-serif`;
    const tw = ctx.measureText(text).width;
    const pw = tw + 14;
    const ph = fontSize + 9;

    let lx = 0;
    let ly = 0;
    if (off === 'left') {
      lx = -18 - pw;
      ly = -ph * 0.5;
    } else if (off === 'left-top') {
      lx = -14 - pw;
      ly = -18 - ph * 0.65;
    } else if (off === 'right') {
      lx = 18;
      ly = -ph * 0.5;
    } else if (off === 'right-top') {
      lx = 14;
      ly = -18 - ph * 0.65;
    } else {
      // bottom
      lx = -pw * 0.5;
      ly = 18;
    }

    ctx.fillStyle = isDest ? 'rgba(12, 74, 110, 0.92)' : 'rgba(8, 17, 36, 0.88)';
    ctx.strokeStyle = isDest ? '#38bdf8' : t.hub ? '#fde047' : 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = t.hub || isDest ? 2 : 1.4;
    ctx.beginPath();
    ctx.roundRect(lx, ly, pw, ph, 7);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = isDest ? '#bae6fd' : t.hub ? '#fef9c3' : '#f8fafc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, lx + pw * 0.5, ly + ph * 0.5 + 0.5);
    ctx.restore();
  }

  function render() {
    if (!canvas.width || !canvas.height) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    // 1. 無縫深藍海洋背景（延伸至螢幕外絕不露黑邊）
    const oceanG = ctx.createLinearGradient(0, 0, 0, canvas.height);
    oceanG.addColorStop(0, '#091f38');
    oceanG.addColorStop(0.5, '#0b2544');
    oceanG.addColorStop(1, '#0d2b4e');
    ctx.fillStyle = oceanG;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.save();
    ctx.scale(dpr, dpr);
    const sx = shakeTime > 0 ? (Math.random() * 2 - 1) * 7 * (shakeTime / 0.48) : 0;
    const sy = shakeTime > 0 ? (Math.random() * 2 - 1) * 7 * (shakeTime / 0.48) : 0;
    ctx.translate(width * 0.5 + sx, height * 0.5 + sy);
    ctx.scale(camZoom, camZoom);
    ctx.translate(-camX, -camY);

    // 海面星點與柔和波紋
    ctx.fillStyle = 'rgba(186, 230, 253, 0.25)';
    for (let i = 0; i < stars.length; i += 1) {
      const s = stars[i];
      const a = 0.14 + 0.18 * (0.5 + 0.5 * Math.sin(time * 2 + s.p));
      ctx.globalAlpha = a;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    ctx.strokeStyle = 'rgba(125, 211, 252, 0.11)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 10; i += 1) {
      const wy = ((i * 155 + time * 14) % WORLD_H);
      const wx = i % 2 === 0 ? 110 + (i * 17) % 140 : WORLD_W - 140 - (i * 13) % 100;
      ctx.beginPath();
      ctx.moveTo(wx - 42, wy);
      ctx.quadraticCurveTo(wx, wy + Math.sin(time * 1.8 + i) * 6, wx + 42, wy);
      ctx.stroke();
    }

    // 2. 真實 3:4 台灣公路地圖底圖（載入前使用真實比例節點外推輪廓降級）
    if (mapReady && mapImg) {
      ctx.drawImage(mapImg, 0, 0, WORLD_W, WORLD_H);
    } else {
      ctx.drawImage(fallbackCache, 0, 0);
    }

    // 海域淡字標註（低不透明度不搶戲）
    ctx.save();
    ctx.fillStyle = 'rgba(186, 230, 253, 0.34)';
    ctx.font = '800 32px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('台灣海峽', Math.round(0.14 * WORLD_W), Math.round(0.36 * WORLD_H));
    ctx.fillText('太平洋', Math.round(0.88 * WORLD_W), Math.round(0.58 * WORLD_H));
    ctx.restore();

    // 3. 環島 28 格平滑發光公路軌跡
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    drawSmoothClosed(ctx, TILES);
    ctx.strokeStyle = 'rgba(6, 18, 36, 0.58)';
    ctx.lineWidth = 14;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.72)';
    ctx.lineWidth = 6.5;
    ctx.stroke();
    ctx.setLineDash([12, 14]);
    ctx.lineDashOffset = -time * 28;
    ctx.strokeStyle = 'rgba(255, 251, 235, 0.85)';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.restore();

    // 4. 三條真實公路／軌道捷徑
    // 4a. 台灣高鐵快捷線（台北 → 台中 → 高雄 → 花蓮）
    ctx.save();
    ctx.setLineDash([8, 10]);
    ctx.lineDashOffset = -time * 22;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    HSR_IDS.forEach((id, i) => {
      const t = TILES[id];
      if (i === 0) ctx.moveTo(t.x, t.y);
      else ctx.lineTo(t.x, t.y);
    });
    ctx.closePath();
    ctx.stroke();
    ctx.restore();

    // 4b. 國道 5 號雪山隧道（台北 0 ⇄ 宜蘭 25）
    {
      const tp = TILES[0];
      const yl = TILES[25];
      ctx.save();
      ctx.setLineDash([10, 8]);
      ctx.lineDashOffset = -time * 32;
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 5;
      ctx.shadowColor = '#f59e0b';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.moveTo(tp.x, tp.y);
      ctx.quadraticCurveTo(tp.x + 28, (tp.y + yl.y) * 0.5, yl.x, yl.y);
      ctx.stroke();
      ctx.restore();
    }

    // 4c. 中橫公路支線（台中 6 → 日月潭 → 花蓮 22）
    {
      const tc = TILES[6];
      const hl = TILES[22];
      ctx.save();
      ctx.setLineDash([10, 9]);
      ctx.lineDashOffset = -time * 20;
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(tc.x, tc.y);
      ctx.quadraticCurveTo(SUN_MOON_LAKE.x - 10, SUN_MOON_LAKE.y - 6, SUN_MOON_LAKE.x, SUN_MOON_LAKE.y);
      ctx.quadraticCurveTo(SUN_MOON_LAKE.x + 68, SUN_MOON_LAKE.y - 76, hl.x, hl.y);
      ctx.stroke();
      ctx.restore();
    }

    // 5. 日月潭風景地標光點（位於真實南投山區）
    {
      const pulse = 14 + Math.sin(time * 4) * 4;
      ctx.save();
      ctx.translate(SUN_MOON_LAKE.x, SUN_MOON_LAKE.y);
      const lg = ctx.createRadialGradient(0, 0, 2, 0, 0, pulse + 10);
      lg.addColorStop(0, 'rgba(34, 211, 238, 0.92)');
      lg.addColorStop(0.55, 'rgba(253, 224, 71, 0.36)');
      lg.addColorStop(1, 'rgba(34, 211, 238, 0)');
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.arc(0, 0, pulse + 10, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#0891b2';
      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(0, 0, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('💧', 0, 0.5);

      ctx.fillStyle = 'rgba(8, 17, 36, 0.85)';
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(-28, 13, 56, 17, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#bae6fd';
      ctx.font = '800 11px sans-serif';
      ctx.fillText('日月潭', 0, 22);
      ctx.restore();
    }

    // 6. 迷你國道／省道盾牌徽章
    for (let i = 0; i < HIGHWAY_SHIELDS.length; i += 1) {
      const sh = HIGHWAY_SHIELDS[i];
      const showAlpha = sh.alwaysShow
        ? 0.92
        : camZoom >= 0.62
          ? Math.min(0.95, (camZoom - 0.60) / 0.14)
          : 0;
      if (showAlpha <= 0.02) continue;
      drawHighwayLabel(ctx, sh.label, sh.nx * WORLD_W, sh.ny * WORLD_H, sh.kind, showAlpha);
    }

    // 7. 遙控骰子預測虛線路徑
    const ms = getState();
    if (previewPath.length > 0) {
      ctx.save();
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 8;
      ctx.setLineDash([12, 8]);
      ctx.lineDashOffset = -time * 48;
      ctx.beginPath();
      const startT = TILES[ms.playerPos];
      ctx.moveTo(startT.x, startT.y);
      previewPath.forEach((id) => {
        const t = TILES[id];
        if (t) ctx.lineTo(t.x, t.y);
      });
      ctx.stroke();
      ctx.restore();
    }

    // 8. 28 格精緻小節點 ＋ Zoom LOD 方向標籤（zoom < 0.72 只顯示主要樞紐與活躍點）
    const detailAlpha = Math.max(0, Math.min(1, (camZoom - 0.70) / 0.14));
    const nodeScale = Math.max(0.88, Math.min(1.18, 0.92 / Math.max(0.75, camZoom * 0.95)));

    for (let i = 0; i < TILES.length; i += 1) {
      const t = TILES[i];
      const prop = ms.properties[t.id];
      const isDest = i === ms.destinationId;
      const isSel = selectableTiles.has(i);
      const isPrevEnd = previewPath.length > 0 && previewPath[previewPath.length - 1] === i;
      const hasPawn = i === ms.playerPos || (ms.ais || []).some((a) => !a.bankrupt && a.pos === i);
      const hasGod = ms.mapGods.some((g) => g.tileId === i);
      const hasBlock = Boolean(ms.roadblocks[i]);
      const baseR = (t.hub ? 15.5 : 12) * nodeScale;

      ctx.save();
      ctx.translate(t.x, t.y);

      if (isDest || isSel || isPrevEnd) {
        const pulse = baseR + 7 + Math.sin(time * 6) * 4;
        ctx.strokeStyle = isPrevEnd ? '#fde047' : isSel ? '#fb923c' : '#38bdf8';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(0, 0, pulse, 0, Math.PI * 2);
        ctx.stroke();
      }

      // 投影
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.beginPath();
      ctx.ellipse(0, 4, baseR + 1, baseR * 0.78, 0, 0, Math.PI * 2);
      ctx.fill();

      // 節點圓點
      ctx.fillStyle = prop ? ownerColorHex(prop.owner).nodeFill : '#121830';
      ctx.strokeStyle = prop ? ownerColorHex(prop.owner).stroke : t.color;
      ctx.lineWidth = prop || t.hub ? 3.5 : 2.8;
      ctx.beginPath();
      ctx.arc(0, 0, baseR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // 小圖示（放大或樞紐/特殊點才畫 emoji 避免遠看擠雜）
      if (t.hub || isDest || camZoom >= 0.72) {
        ctx.font = `${Math.round(baseR * 0.95)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(t.icon, 0, 0.5);
      } else {
        ctx.fillStyle = t.color;
        ctx.beginPath();
        ctx.arc(0, 0, 4, 0, Math.PI * 2);
        ctx.fill();
      }

      if (t.hsr) {
        ctx.fillStyle = '#0284c7';
        ctx.strokeStyle = '#e0f2fe';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(baseR - 1, -baseR + 1, 7.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.font = '8.5px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('🚄', baseR - 1, -baseR + 1.5);
      }

      if (t.id === 0 || t.type === 'stock') {
        ctx.fillStyle = t.type === 'stock' ? '#7c2d12' : '#991b1b';
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = t.type === 'stock' ? 1.8 : 1.2;
        ctx.beginPath();
        ctx.arc(-baseR + 1, baseR - 1, t.type === 'stock' ? 9 : 7.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.font = t.type === 'stock' ? '10px sans-serif' : '8.5px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('📈', -baseR + 1, baseR - 0.5);
      }

      if (isDest) {
        ctx.font = '15px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('🎯', -baseR, -baseR - 2 + Math.sin(time * 6) * 2.5);
      }

      // LOD 文字標籤
      const mustShow = t.hub || hasPawn || isDest || prop || hasGod || hasBlock || isSel || isPrevEnd;
      const labelAlpha = mustShow ? 1 : detailAlpha;
      drawNodeLabel(t, labelAlpha, isDest);

      ctx.restore();
    }

    // 9. Y 軸深度排序：建築、路障、神明、棋子
    const entities = [];
    for (const t of TILES) {
      const prop = ms.properties[t.id];
      if (prop) entities.push({ y: t.by, draw: () => drawBuilding(t, prop) });
      if (t.type === 'stock') entities.push({ y: t.by, draw: () => drawStockExchange(t) });
      if (ms.roadblocks[t.id]) entities.push({ y: t.y + 4, draw: () => drawRoadblock(t) });
    }
    for (const g of ms.mapGods) {
      const t = TILES[g.tileId];
      const gd = GODS[g.id];
      if (t && gd) entities.push({ y: t.y + 6, draw: () => drawMapGod(t, gd) });
    }
    const pPos = pawnAnim.player.active ? pawnAnim.player : { x: TILES[ms.playerPos].x, y: TILES[ms.playerPos].y, z: 0 };
    const hasDuelShield = ms.duelShield > 0;
    const offsets = [-12, 12, -4, 4];
    entities.push({
      y: pPos.y + 12,
      draw: () => drawPawn('player', pPos.x, pPos.y, pPos.z, ms.playerGod, ms.playerTurtle, hasDuelShield, { ox: offsets[0] })
    });
    (ms.ais || []).forEach((a, idx) => {
      if (a.bankrupt) return;
      const anim = pawnAnim[a.slotId] || pawnAnim.ai;
      const ap = anim && anim.active ? anim : { x: TILES[a.pos].x, y: TILES[a.pos].y, z: 0 };
      const ox = offsets[(idx + 1) % offsets.length];
      entities.push({
        y: ap.y + 11 - idx * 0.1,
        draw: () => drawPawn(a.slotId, ap.x, ap.y, ap.z, a.god, a.turtle, hasDuelShield, { color: a.color, icon: a.icon, ox })
      });
    });
    entities.sort((a, b) => a.y - b.y);
    entities.forEach((e) => e.draw());

    // 9.5 相遇對賭電光火花衝突特效
    if (clashFx.active) {
      const u = Math.min(1, clashFx.life / clashFx.maxLife);
      const alpha = Math.max(0, 1 - u);
      ctx.save();
      ctx.translate(clashFx.x, clashFx.y);
      ctx.globalAlpha = alpha;

      const ringR = 14 + u * 64;
      const flashG = ctx.createRadialGradient(0, 0, 2, 0, 0, ringR);
      flashG.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
      flashG.addColorStop(0.35, 'rgba(253, 224, 71, 0.72)');
      flashG.addColorStop(0.7, 'rgba(56, 189, 248, 0.35)');
      flashG.addColorStop(1, 'rgba(56, 189, 248, 0)');
      ctx.fillStyle = flashG;
      ctx.beginPath();
      ctx.arc(0, 0, ringR, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = Math.max(1.5, 5 * (1 - u));
      ctx.beginPath();
      ctx.arc(0, 0, 12 + u * 56, 0, Math.PI * 2);
      ctx.stroke();

      for (let i = 0; i < clashFx.bolts.length; i += 1) {
        const b = clashFx.bolts[i];
        const rEnd = b.len * (0.45 + u * 0.9);
        const mx = Math.cos(b.ang) * (rEnd * 0.5) + Math.sin(time * 55 + i) * b.jag * 0.4;
        const my = Math.sin(b.ang) * (rEnd * 0.5) + Math.cos(time * 55 + i) * b.jag * 0.4;
        const ex = Math.cos(b.ang) * rEnd;
        const ey = Math.sin(b.ang) * rEnd;
        ctx.strokeStyle = b.gold ? '#fde047' : '#38bdf8';
        ctx.lineWidth = Math.max(1.2, 3.2 * (1 - u));
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(mx, my);
        ctx.lineTo(ex, ey);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 10. 落地塵煙
    for (let i = 0; i < dustPuffs.length; i += 1) {
      const d = dustPuffs[i];
      const a = Math.max(0, 1 - d.life / d.maxLife);
      ctx.fillStyle = `rgba(255, 255, 255, ${a * 0.5})`;
      ctx.beginPath();
      ctx.ellipse(d.x, d.y, d.r + d.life * 36, (d.r + d.life * 36) * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // 11. 輕量漂浮半透明雲朵
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    for (let i = 0; i < 4; i += 1) {
      const cx = ((i * 360 + time * (8 + i * 2.4)) % (WORLD_W + 240)) - 120;
      const cy = 220 + i * 330;
      ctx.beginPath();
      ctx.ellipse(cx, cy, 78, 22, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(cx + 28, cy - 10, 44, 16, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  function loop(ts) {
    if (!alive) return;
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
    lastTs = ts;
    time += dt;

    for (const [tid, p] of buildPopTimers.entries()) {
      const next = p + dt * 3.2;
      if (next >= 1) buildPopTimers.delete(tid);
      else buildPopTimers.set(tid, next);
    }
    for (let i = dustPuffs.length - 1; i >= 0; i -= 1) {
      dustPuffs[i].life += dt;
      if (dustPuffs[i].life >= dustPuffs[i].maxLife) dustPuffs.splice(i, 1);
    }
    if (shakeTime > 0) {
      shakeTime = Math.max(0, shakeTime - dt);
    }
    if (clashFx.active) {
      clashFx.life += dt;
      if (clashFx.life >= clashFx.maxLife) clashFx.active = false;
    }
    for (const k of ['player', 'ai', 'ai0', 'ai1', 'ai2']) {
      if (loserFx[k]) {
        loserFx[k].life += dt;
        if (loserFx[k].life >= loserFx[k].maxLife) loserFx[k] = null;
      }
    }

    if (targetCam) {
      const k = 1 - Math.exp(-8 * dt);
      camX += (targetCam.x - camX) * k;
      camY += (targetCam.y - camY) * k;
      camZoom += (targetCam.zoom - camZoom) * k;
      clampCamera();
      if (Math.hypot(targetCam.x - camX, targetCam.y - camY) < 2 && Math.abs(targetCam.zoom - camZoom) < 0.01) {
        targetCam = null;
      }
    } else if (!dragging && (Math.abs(vx) > 2 || Math.abs(vy) > 2)) {
      camX += vx * dt;
      camY += vy * dt;
      vx *= Math.pow(0.88, dt * 60);
      vy *= Math.pow(0.88, dt * 60);
      clampCamera();
    }

    render();
    rafId = window.requestAnimationFrame(loop);
  }

  const pointers = new Map();
  let dragging = false;
  let movedDist = 0;
  let lastPinchDist = 0;
  let downPos = { x: 0, y: 0 };

  const onPointerDown = (e) => {
    if (inputLocked) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { canvas.setPointerCapture(e.pointerId); } catch {}
    if (pointers.size === 1) {
      dragging = true;
      movedDist = 0;
      downPos = { x: e.clientX, y: e.clientY };
      vx = 0;
      vy = 0;
    } else if (pointers.size === 2) {
      const [p1, p2] = Array.from(pointers.values());
      lastPinchDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      targetCam = null;
    }
  };

  const onPointerMove = (e) => {
    if (inputLocked) return;
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 2) {
      const [p1, p2] = Array.from(pointers.values());
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      if (lastPinchDist > 10) {
        camZoom *= dist / lastPinchDist;
        clampCamera();
      }
      lastPinchDist = dist;
      return;
    }

    if (dragging) {
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      movedDist += Math.hypot(dx, dy);
      if (movedDist > 6) {
        targetCam = null;
        followLocked = false;
      }
      camX -= dx / camZoom;
      camY -= dy / camZoom;
      vx = (-dx / camZoom) * 28;
      vy = (-dy / camZoom) * 28;
      clampCamera();
    }
  };

  const onPointerUp = (e) => {
    if (inputLocked) return;
    pointers.delete(e.pointerId);
    try { canvas.releasePointerCapture(e.pointerId); } catch {}
    if (pointers.size < 2) lastPinchDist = 0;
    if (pointers.size === 0) {
      const wasTap = dragging && movedDist < 8 && Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) < 10;
      dragging = false;
      if (wasTap) {
        const rect = canvas.getBoundingClientRect();
        const wp = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
        // 優先檢測日月潭地標點擊彩蛋
        if (Math.hypot(wp.x - SUN_MOON_LAKE.x, wp.y - SUN_MOON_LAKE.y) < 34) {
          onLandmarkTap('sun_moon_lake');
          return;
        }
        let hitId = -1;
        let best = 38;
        for (const t of TILES) {
          const d = Math.hypot(wp.x - t.x, wp.y - t.y);
          const db = Math.hypot(wp.x - t.bx, wp.y - t.by);
          const m = Math.min(d, db);
          if (m < best) { best = m; hitId = t.id; }
        }
        if (hitId >= 0) onTileTap(hitId);
      }
    }
  };

  const onWheel = (e) => {
    if (inputLocked) return;
    e.preventDefault();
    targetCam = null;
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    camZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, camZoom * factor));
    clampCamera();
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
  if (ro && canvas.parentElement) ro.observe(canvas.parentElement);
  window.addEventListener('resize', resize, { passive: true });

  resize();
  camZoom = fitOverviewZoom();
  rafId = window.requestAnimationFrame(loop);

  return {
    focusOverview,
    focusTile,
    zoomBy,
    animatePawnHop,
    triggerBuildPop,
    setPreviewPath,
    setSelectableTiles,
    setInputLocked,
    triggerDuelClash,
    triggerLoserKnockback,
    destroy() {
      alive = false;
      if (rafId) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener('resize', resize);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);
    }
  };
}
