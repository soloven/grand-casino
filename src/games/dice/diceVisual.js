// 🎲 真 3D 透視投影與剛體彈跳物理骰子引擎（Canvas 2D + 四元數 + 材質音效驅動）
import { audio, vibrate } from '../../core/audio.js';

export const DICE_QUICK_CHATS = [
  '🤥 你在吹牛吧！',
  '🥣 十八啦！！',
  '🔥 再拚一把！',
  '😱 爆掉啦！',
  '😎 穩贏的啦！'
];

// ════════════ 純 3D 四元數數學與標準實體骰面排列（對面相加為 7） ════════════
// +Z=1（大紅點）, -Z=6, +Y=2, -Y=5, +X=3, -X=4（紅點）
export const FACE_NORMALS = {
  1: [0, 0, 1],
  6: [0, 0, -1],
  2: [0, 1, 0],
  5: [0, -1, 0],
  3: [1, 0, 0],
  4: [-1, 0, 0]
};

const SQ2 = Math.SQRT1_2;

export const FACE_UP_QUAT = {
  1: [1, 0, 0, 0],
  6: [0, 1, 0, 0],
  2: [SQ2, SQ2, 0, 0],
  5: [SQ2, -SQ2, 0, 0],
  3: [SQ2, 0, -SQ2, 0],
  4: [SQ2, 0, SQ2, 0]
};

// 每面的局部基底（u = 右, v = 上, n = 外法向量），確保右手座標系與正確透視點數
const FACE_BASIS = {
  1: { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
  6: { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] },
  2: { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] },
  5: { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
  3: { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] },
  4: { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] }
};

const PIP_COORDS = {
  1: [[0, 0]],
  2: [[-0.5, -0.5], [0.5, 0.5]],
  3: [[-0.52, -0.52], [0, 0], [0.52, 0.52]],
  4: [[-0.48, -0.48], [0.48, -0.48], [-0.48, 0.48], [0.48, 0.48]],
  5: [[-0.48, -0.48], [0.48, -0.48], [0, 0], [-0.48, 0.48], [0.48, 0.48]],
  6: [[-0.46, -0.52], [0.46, -0.52], [-0.46, 0], [0.46, 0], [-0.46, 0.52], [0.46, 0.52]]
};

export function quatNorm(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

export function quatMul(a, b) {
  return [
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]
  ];
}

export function quatSlerp(a, b, t) {
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  let dot = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (dot < 0) { dot = -dot; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  if (dot > 0.9995) {
    return quatNorm([
      a[0] + t * (bx - a[0]),
      a[1] + t * (by - a[1]),
      a[2] + t * (bz - a[2]),
      a[3] + t * (bw - a[3])
    ]);
  }
  const theta0 = Math.acos(Math.min(1, dot));
  const theta = theta0 * t;
  const sinT = Math.sin(theta);
  const sinT0 = Math.sin(theta0);
  const s0 = Math.cos(theta) - (dot * sinT) / sinT0;
  const s1 = sinT / sinT0;
  return quatNorm([
    s0 * a[0] + s1 * bx,
    s0 * a[1] + s1 * by,
    s0 * a[2] + s1 * bz,
    s0 * a[3] + s1 * bw
  ]);
}

export function quatRotateVec(q, v) {
  const [w, x, y, z] = q;
  const [vx, vy, vz] = v;
  const ix = w * vx + y * vz - z * vy;
  const iy = w * vy + z * vx - x * vz;
  const iz = w * vz + x * vy - y * vx;
  const iw = -x * vx - y * vy - z * vz;
  return [
    ix * w + iw * -x + iy * -z - iz * -y,
    iy * w + iw * -y + iz * -x - ix * -z,
    iz * w + iw * -z + ix * -y - iy * -x
  ];
}

function quatIntegrate(q, wx, wy, wz, dt) {
  const dq = [
    0.5 * (-q[1] * wx - q[2] * wy - q[3] * wz),
    0.5 * (q[0] * wx + q[2] * wz - q[3] * wy),
    0.5 * (q[0] * wy + q[3] * wx - q[1] * wz),
    0.5 * (q[0] * wz + q[1] * wy - q[2] * wx)
  ];
  return quatNorm([q[0] + dq[0] * dt, q[1] + dq[1] * dt, q[2] + dq[2] * dt, q[3] + dq[3] * dt]);
}

function makeTargetQuat(face, yawRad = 0) {
  const base = FACE_UP_QUAT[face] || FACE_UP_QUAT[1];
  const half = yawRad * 0.5;
  const zRot = [Math.cos(half), 0, 0, Math.sin(half)];
  return quatNorm(quatMul(zRot, base));
}

// ════════════ 向後相容的輕量 HTML 輔助函式 ════════════
const PIP_POS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function renderDieHtml(val, opts = {}) {
  const size = opts.size || 'md';
  const hidden = Boolean(opts.hidden);
  const cls = [
    'dz-die', `sz-${size}`,
    opts.shaking ? 'shaking' : '',
    opts.locked ? 'locked' : '',
    opts.selected ? 'selected' : '',
    opts.highlight ? 'highlight' : '',
    opts.dim ? 'dim' : '',
    hidden ? 'hidden' : ''
  ].filter(Boolean).join(' ');
  if (hidden) return `<span class="${cls}" aria-label="未揭曉骰子"><span>?</span></span>`;
  const v = Math.max(1, Math.min(6, Math.floor(Number(val) || 1)));
  const isRed = v === 1 || v === 4;
  const pips = PIP_POS[v] || [4];
  const cells = [];
  for (let i = 0; i < 9; i += 1) {
    cells.push(pips.includes(i) ? `<i class="dz-pip ${isRed ? 'red' : 'blk'} ${v === 1 ? 'big' : ''}"></i>` : '<i class="dz-pip-empty"></i>');
  }
  return `<span class="${cls}" data-die-val="${v}">${cells.join('')}${opts.locked ? '<em class="dz-lock-dot">🔒</em>' : ''}</span>`;
}

export function renderCupHtml({ shaking = false, lifted = false, label = '', innerHtml = '' } = {}) {
  return `<div class="dz-cup-stage ${lifted ? 'lifted' : ''} ${shaking ? 'shaking' : ''}"><div class="dz-cup-inner">${innerHtml}</div><div class="dz-cup-lid"><div class="dz-cup-rim"></div><span class="dz-cup-emblem">🎲</span>${label ? `<span class="dz-cup-lbl">${esc(label)}</span>` : ''}</div></div>`;
}

export function renderRoosterBowlHtml(diceHtml, { rolling = false } = {}) {
  return `<div class="dz-bowl-wrap ${rolling ? 'rolling' : ''}"><div class="dz-bowl-ceramic"><div class="dz-bowl-pattern">🐓 公雞碗</div><div class="dz-bowl-dice">${diceHtml}</div></div></div>`;
}

export function renderQuickChatBar(idPrefix = 'dz') {
  return `<div class="dz-chat-bar" id="${idPrefix}-chat-bar">${DICE_QUICK_CHATS.map((msg, i) => `<button type="button" class="dz-chat-pill" data-dz-chat="${i}">${esc(msg)}</button>`).join('')}</div>`;
}

export function showDiceBubble(hostEl, sender, text) {
  if (!hostEl || !text) return;
  const old = hostEl.querySelector('.dz-chat-bubble');
  if (old) old.remove();
  const el = document.createElement('div');
  el.className = 'dz-chat-bubble';
  el.innerHTML = `<b>${esc(sender)}：</b>${esc(text)}`;
  hostEl.appendChild(el);
  window.setTimeout(() => el.remove(), 3800);
}

// ════════════ 真 3D 透視骰子繪製（背面剔除 + Lambert 光照 + 圓角 + 凹槽點數 + 動態陰影） ════════════
const LIGHT_DIR = (() => {
  const lx = -0.35, ly = -0.45, lz = 0.82;
  const l = Math.hypot(lx, ly, lz);
  return [lx / l, ly / l, lz / l];
})();

function drawRoundedQuad(ctx, pts, radiusRatio = 0.16) {
  const n = pts.length;
  ctx.beginPath();
  for (let i = 0; i < n; i += 1) {
    const prev = pts[(i - 1 + n) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    const ax = curr.x + (prev.x - curr.x) * radiusRatio;
    const ay = curr.y + (prev.y - curr.y) * radiusRatio;
    const bx = curr.x + (next.x - curr.x) * radiusRatio;
    const by = curr.y + (next.y - curr.y) * radiusRatio;
    if (i === 0) ctx.moveTo(ax, ay);
    else ctx.lineTo(ax, ay);
    ctx.quadraticCurveTo(curr.x, curr.y, bx, by);
  }
  ctx.closePath();
}

function renderSingleDie3D(ctx, die, cx, cy, projScale, camDist, halfSize) {
  const hs = halfSize;
  const zLift = die.z + (die.selected ? 10 : 0) + (die.wobbleZ || 0);

  const project3 = (wx, wy, wz) => {
    const dz = Math.max(90, camDist - wz);
    const p = (camDist / dz) * projScale;
    return { x: cx + wx * p, y: cy + wy * p, p };
  };

  // 1) 隨高度變化的動態地面陰影（z 越高 → 變大、變淡、微偏）
  const shFactor = Math.max(0.18, 1 - zLift / 160);
  const shR = hs * (1.14 + zLift * 0.0085) * projScale;
  const shX = cx + die.x * projScale + zLift * 0.28;
  const shY = cy + die.y * projScale + zLift * 0.36 + hs * 0.26 * projScale;
  ctx.save();
  ctx.fillStyle = `rgba(4, 2, 10, ${(0.44 * shFactor).toFixed(3)})`;
  ctx.beginPath();
  ctx.ellipse(shX, shY, shR, shR * 0.72, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 2) 若為「蓋單顆小骰盅」（如比大小暗骰）
  if (die.hidden) {
    const p = project3(die.x, die.y, zLift);
    const r = hs * 1.18 * p.p;
    ctx.save();
    const g = ctx.createRadialGradient(p.x - r * 0.3, p.y - r * 0.45, r * 0.1, p.x, p.y, r);
    g.addColorStop(0, '#dc2626');
    g.addColorStop(0.65, '#7f1d1d');
    g.addColorStop(1, '#3b070e');
    ctx.fillStyle = g;
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(p.x - r, p.y - r * 0.92, r * 2, r * 1.84, r * 0.48);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fef08a';
    ctx.font = `900 ${Math.round(r * 0.9)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', p.x, p.y + 1);
    ctx.restore();
    return { screenX: p.x, screenY: p.y, screenR: r };
  }

  // 3) 計算 6 個面法向量與深度排序（背面剔除）
  const q = die.q;
  const visibleFaces = [];
  for (let f = 1; f <= 6; f += 1) {
    const b = FACE_BASIS[f];
    const n = quatRotateVec(q, b.n);
    if (n[2] <= 0.02) continue; // Backface Culling
    const u = quatRotateVec(q, b.u);
    const v = quatRotateVec(q, b.v);
    visibleFaces.push({ f, n, u, v, depth: n[2] });
  }
  visibleFaces.sort((a, b) => a.depth - b.depth);

  let centerProj = project3(die.x, die.y, zLift);

  ctx.save();
  if (die.dim) ctx.globalAlpha = 0.42;

  for (let i = 0; i < visibleFaces.length; i += 1) {
    const { f, n, u, v } = visibleFaces[i];
    const corners = [
      [-1, -1], [1, -1], [1, 1], [-1, 1]
    ].map(([su, sv]) => {
      const wx = die.x + (n[0] + u[0] * su + v[0] * sv) * hs;
      const wy = die.y + (n[1] + u[1] * su + v[1] * sv) * hs;
      const wz = zLift + (n[2] + u[2] * su + v[2] * sv) * hs;
      return project3(wx, wy, wz);
    });

    // Lambert 光照計算象牙白亮面 / 側面陰影
    const ndl = Math.max(0, n[0] * LIGHT_DIR[0] + n[1] * LIGHT_DIR[1] + n[2] * LIGHT_DIR[2]);
    const lum = 0.62 + 0.38 * ndl;
    const r = Math.min(255, Math.round(252 * lum));
    const g = Math.min(255, Math.round(244 * lum));
    const bl = Math.min(255, Math.round(224 * lum));
    const spec = Math.pow(Math.max(0, n[2] * 0.8 + ndl * 0.2), 14) * 18;

    drawRoundedQuad(ctx, corners, 0.16);
    const grad = ctx.createLinearGradient(corners[0].x, corners[0].y, corners[2].x, corners[2].y);
    grad.addColorStop(0, `rgb(${Math.min(255, r + Math.round(spec))},${Math.min(255, g + Math.round(spec))},${Math.min(255, bl + Math.round(spec))})`);
    grad.addColorStop(1, `rgb(${Math.max(120, r - 24)},${Math.max(115, g - 26)},${Math.max(100, bl - 28)})`);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = die.selected
      ? '#38bdf8'
      : die.highlight
        ? '#34d399'
        : die.locked
          ? '#f59e0b'
          : 'rgba(130, 112, 82, 0.68)';
    ctx.lineWidth = (die.selected || die.highlight || die.locked) ? 2.1 : 1.05;
    ctx.stroke();

    // 繪製凹槽透視點數（1 與 4 為經典台灣大紅點）
    const isRed = f === 1 || f === 4;
    const pipRBase = (f === 1 ? 0.28 : 0.175) * hs;
    const coords = PIP_COORDS[f];
    const exLen = Math.hypot(u[0], u[1]);
    const eyLen = Math.hypot(v[0], v[1]);
    const tiltAngle = Math.atan2(u[1], u[0]);

    for (let k = 0; k < coords.length; k += 1) {
      const [pu, pv] = coords[k];
      const wx = die.x + (n[0] + u[0] * pu + v[0] * pv) * hs;
      const wy = die.y + (n[1] + u[1] * pu + v[1] * pv) * hs;
      const wz = zLift + (n[2] + u[2] * pu + v[2] * pv) * hs;
      const pp = project3(wx, wy, wz);
      const rx = Math.max(1.2, pipRBase * pp.p * Math.max(0.28, exLen));
      const ry = Math.max(1.2, pipRBase * pp.p * Math.max(0.28, eyLen));

      // 內凹陰影微邊
      ctx.save();
      ctx.translate(pp.x, pp.y);
      ctx.rotate(tiltAngle);
      ctx.fillStyle = isRed ? 'rgba(120, 12, 12, 0.48)' : 'rgba(0, 0, 0, 0.42)';
      ctx.beginPath();
      ctx.ellipse(0, -0.7, rx * 1.06, ry * 1.06, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = isRed ? '#dc2626' : '#18181b';
      ctx.beginPath();
      ctx.ellipse(0, 0.2, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();

      // 細微點內高光
      ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.beginPath();
      ctx.ellipse(rx * 0.22, ry * 0.26, rx * 0.26, ry * 0.24, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // 4) 狀態外環 / 鎖定徽章
  const screenR = hs * 1.25 * centerProj.p;
  if (die.highlight) {
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.92)';
    ctx.lineWidth = 2.6;
    ctx.shadowColor = '#fde047';
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.arc(centerProj.x, centerProj.y, screenR + 2, 0, Math.PI * 2);
    ctx.stroke();
  } else if (die.selected) {
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.92)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(centerProj.x, centerProj.y, screenR + 2, 0, Math.PI * 2);
    ctx.stroke();
  } else if (die.locked) {
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('🔒', centerProj.x + screenR * 0.72, centerProj.y - screenR * 0.72);
  }

  ctx.restore();
  return { screenX: centerProj.x, screenY: centerProj.y, screenR };
}

// ════════════ 60 FPS 持久化 3D 物理骰子舞台 ════════════
export function mountDiceStage(hostEl, opts = {}) {
  const scene = opts.scene || 'felt'; // 'felt' | 'bowl' | 'cup' | 'dome'
  const diceCount = Math.max(1, Math.min(6, Number(opts.count) || 3));
  const halfSize = Number(opts.dieSize) || (diceCount >= 6 ? 17.5 : diceCount === 5 ? 18.5 : 21);
  const allowFlick = Boolean(opts.allowFlick);
  const interactiveDice = Boolean(opts.interactiveDice);
  const onDieTap = opts.onDieTap || null;
  const onFlickThrow = opts.onFlickThrow || null;
  const onCupShake = opts.onCupShake || null;
  const onCupPeekChange = opts.onCupPeekChange || null;
  const initialFaces = Array.isArray(opts.initialFaces) ? opts.initialFaces : Array.from({ length: diceCount }, (_, i) => (i % 6) + 1);

  const canvas = document.createElement('canvas');
  canvas.className = 'dz-canvas-stage';
  canvas.style.touchAction = 'none';
  hostEl.innerHTML = '';
  hostEl.appendChild(canvas);
  const ctx = canvas.getContext('2d');

  let width = 340;
  let height = 200;
  let dpr = 1;
  let alive = true;
  let rafId = 0;
  let lastTs = 0;
  let settleTimer = 0;
  let onThrowDone = null;
  let hintText = opts.hint || '';
  let transparentBg = Boolean(opts.transparent);

  // 物理座標界限（單位 px，中心原點）
  let boundX = 128;
  let boundY = 74;
  let bowlR = 94;

  // 吹牛骰盅狀態
  let cup = {
    revealed: Boolean(opts.cupRevealed),
    keepPeek: Boolean(opts.keepPeek),
    peekTilt: 0, // 0 = 蓋緊, 0.55 = 掀開一角偷看, 1 = 全掀
    dragX: 0,
    shaking: false
  };

  // 骰寶玻璃圓頂震動馬達
  let domeActive = false;
  let domeVib = 0;

  // 手勢甩骰／掀盅追蹤
  let ptrDown = false;
  let ptrStartX = 0;
  let ptrStartY = 0;
  let ptrLastX = 0;
  let ptrLastY = 0;
  let ptrLastTs = 0;
  let ptrVx = 0;
  let ptrVy = 0;
  let ptrMoved = false;
  let cupShakeAudioAcc = 0;
  let flickTrails = []; // { x, y, life }
  let hitRects = [];

  const material = scene === 'bowl' ? 'ceramic' : scene === 'cup' ? 'cup' : scene === 'dome' ? 'dome' : 'felt';

  function layoutRestPositions(count) {
    const pos = [];
    if (scene === 'bowl') {
      const rr = count <= 2 ? 22 : 30;
      for (let i = 0; i < count; i += 1) {
        const a = (i / count) * Math.PI * 2 + 0.4;
        pos.push([Math.cos(a) * rr, Math.sin(a) * rr * 0.78]);
      }
      return pos;
    }
    if (scene === 'cup') {
      if (count === 5) {
        return [[-50, -18], [0, -18], [50, -18], [-25, 24], [25, 24]];
      }
    }
    const cols = count <= 3 ? count : (count === 4 ? 2 : 3);
    const rows = Math.ceil(count / cols);
    const sx = halfSize * 2.75;
    const sy = halfSize * 2.45;
    for (let i = 0; i < count; i += 1) {
      const r = Math.floor(i / cols);
      const c = i % cols;
      const rowCols = r === rows - 1 ? count - r * cols : cols;
      const x = (c - (rowCols - 1) * 0.5) * sx;
      const y = (r - (rows - 1) * 0.5) * sy;
      pos.push([x, y]);
    }
    return pos;
  }

  let dice = [];
  function initDice(faces) {
    const pts = layoutRestPositions(faces.length);
    dice = faces.map((f, i) => {
      const face = Math.max(1, Math.min(6, Math.floor(Number(f) || 1)));
      const restYaw = (Math.random() - 0.5) * 0.34;
      return {
        id: i,
        x: pts[i][0],
        y: pts[i][1],
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        wx: 0,
        wy: 0,
        wz: 0,
        q: makeTargetQuat(face, restYaw),
        targetFace: face,
        restYaw,
        bounces: 4,
        rolling: false,
        wobbleTime: 0,
        wobbleZ: 0,
        selected: false,
        locked: false,
        highlight: false,
        dim: false,
        hidden: false
      };
    });
  }
  initDice(initialFaces);

  function resize() {
    const rect = hostEl.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = rect.width;
    height = rect.height;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    boundX = Math.max(76, width * 0.44 - halfSize);
    boundY = Math.max(46, height * 0.42 - halfSize);
    bowlR = Math.max(58, Math.min(width * 0.4, height * 0.42));
    draw();
  }

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
  ro?.observe(hostEl);
  window.addEventListener('resize', resize, { passive: true });

  function wake() {
    if (!alive || rafId) return;
    lastTs = 0;
    rafId = window.requestAnimationFrame(frame);
  }

  function stepPhysics(dt) {
    const sub = 2;
    const h = dt / sub;
    const grav = 680;
    const restitution = scene === 'bowl' ? 0.50 : scene === 'dome' ? 0.62 : 0.44;
    const maxR = bowlR - halfSize * 1.1;
    let anyActive = domeActive;

    for (let st = 0; st < sub; st += 1) {
      for (let i = 0; i < dice.length; i += 1) {
        const d = dice[i];
        if (!d.rolling) {
          if (d.wobbleTime > 0) {
            d.wobbleTime = Math.max(0, d.wobbleTime - h);
            d.wobbleZ = Math.sin(d.wobbleTime * 68) * d.wobbleTime * 16;
            anyActive = true;
          } else {
            d.wobbleZ = 0;
          }
          continue;
        }
        anyActive = true;

        // 骰寶震動馬達
        if (domeActive && d.z < 12) {
          d.vz = 175 + Math.random() * 140;
          d.vx += (Math.random() - 0.5) * 260;
          d.vy += (Math.random() - 0.5) * 240;
          d.wx = (Math.random() - 0.5) * 22;
          d.wy = (Math.random() - 0.5) * 22;
          d.wz = (Math.random() - 0.5) * 14;
          audio.diceHit({ material: 'dome', speed: 0.72 });
        }

        // 十八啦碗底向心微凹曲率
        if (scene === 'bowl') {
          const dist = Math.hypot(d.x, d.y);
          if (dist > 18) {
            const pull = 3.2 * dist;
            d.vx -= (d.x / dist) * pull * h;
            d.vy -= (d.y / dist) * pull * h;
          }
        }

        d.vz -= grav * h;
        d.x += d.vx * h;
        d.y += d.vy * h;
        d.z += d.vz * h;

        // 落地多段彈跳
        if (d.z <= 0) {
          d.z = 0;
          const impact = Math.abs(d.vz);
          if (impact > 42) {
            d.vz = impact * restitution;
            d.bounces += 1;
            d.vx *= 0.78;
            d.vy *= 0.78;
            // 切線速度耦合旋轉
            d.wx = d.vy * 0.09 + (Math.random() - 0.5) * 4;
            d.wy = -d.vx * 0.09 + (Math.random() - 0.5) * 4;
            d.wz *= 0.76;
            const normSpd = Math.min(1, impact / 240);
            audio.diceHit({ material, speed: normSpd });
          } else {
            d.vz = 0;
            d.vx *= Math.pow(0.84, h * 60);
            d.vy *= Math.pow(0.84, h * 60);
            d.wx *= Math.pow(0.82, h * 60);
            d.wy *= Math.pow(0.82, h * 60);
            d.wz *= Math.pow(0.82, h * 60);
          }
        } else {
          // 空中微弱空氣阻尼
          d.vx *= Math.pow(0.992, h * 60);
          d.vy *= Math.pow(0.992, h * 60);
        }

        // 圓形碗壁 / 玻璃罩 / 方形木框邊界碰撞
        if (scene === 'bowl' || scene === 'dome') {
          const dist = Math.hypot(d.x, d.y);
          const limit = scene === 'dome' ? Math.min(boundX, boundY) * 0.92 : maxR;
          if (dist > limit) {
            const nx = d.x / dist;
            const ny = d.y / dist;
            d.x = nx * limit;
            d.y = ny * limit;
            const dot = d.vx * nx + d.vy * ny;
            if (dot > 0) {
              d.vx -= (1.68) * dot * nx;
              d.vy -= (1.68) * dot * ny;
              // 碗壁高速繞圈保留切向速度
              if (scene === 'bowl') {
                d.vx *= 0.92;
                d.vy *= 0.92;
              }
              const spd = Math.min(1, Math.abs(dot) / 210);
              if (spd > 0.14) audio.diceHit({ material, speed: spd });
            }
          }
        } else {
          if (d.x < -boundX) { d.x = -boundX; if (d.vx < 0) { const sp = Math.min(1, Math.abs(d.vx) / 210); d.vx = -d.vx * 0.62; if (sp > 0.12) audio.diceHit({ material: 'ivory', speed: sp }); } }
          if (d.x > boundX) { d.x = boundX; if (d.vx > 0) { const sp = Math.min(1, Math.abs(d.vx) / 210); d.vx = -d.vx * 0.62; if (sp > 0.12) audio.diceHit({ material: 'ivory', speed: sp }); } }
          if (d.y < -boundY) { d.y = -boundY; if (d.vy < 0) { const sp = Math.min(1, Math.abs(d.vy) / 210); d.vy = -d.vy * 0.62; if (sp > 0.12) audio.diceHit({ material: 'ivory', speed: sp }); } }
          if (d.y > boundY) { d.y = boundY; if (d.vy > 0) { const sp = Math.min(1, Math.abs(d.vy) / 210); d.vy = -d.vy * 0.62; if (sp > 0.12) audio.diceHit({ material: 'ivory', speed: sp }); } }
        }

        // 角速度積分 ＋ 最後 2 次落地階段平滑四元數導引至 targetFace
        d.q = quatIntegrate(d.q, d.wx, d.wy, d.wz, h);
        const speedLin = Math.hypot(d.vx, d.vy);
        if (!domeActive && d.bounces >= 2) {
          const targetQ = makeTargetQuat(d.targetFace, d.restYaw);
          const blend = Math.min(0.28, (d.bounces >= 3 ? 0.16 : 0.08) + (speedLin < 35 ? 0.14 : 0));
          d.q = quatSlerp(d.q, targetQ, blend * (h * 60));
        }

        // 停止條件（最後加入 0.11s「喀達」重心落穩微晃）
        if (!domeActive && d.z === 0 && d.vz === 0 && speedLin < 9 && d.bounces >= 2) {
          d.vx = 0;
          d.vy = 0;
          d.wx = 0;
          d.wy = 0;
          d.wz = 0;
          d.q = makeTargetQuat(d.targetFace, d.restYaw);
          d.rolling = false;
          d.wobbleTime = 0.12;
          audio.diceHit({ material: 'ivory', speed: 0.28, kind: 'dice' });
        }
      }

      // 骰子彼此 3D 彈性互撞（防止穿模重疊）
      const minDist = halfSize * 2.18;
      for (let i = 0; i < dice.length; i += 1) {
        const a = dice[i];
        for (let j = i + 1; j < dice.length; j += 1) {
          const b = dice[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dz = b.z - a.z;
          const dist = Math.hypot(dx, dy, dz * 0.65);
          if (dist < minDist && dist > 0.001) {
            const nx = dx / dist;
            const ny = dy / dist;
            const overlap = (minDist - dist) * 0.52;
            a.x -= nx * overlap;
            a.y -= ny * overlap;
            b.x += nx * overlap;
            b.y += ny * overlap;
            const rvx = b.vx - a.vx;
            const rvy = b.vy - a.vy;
            const relN = rvx * nx + rvy * ny;
            if (relN < 0) {
              const imp = -relN * 0.72;
              a.vx -= imp * nx;
              a.vy -= imp * ny;
              b.vx += imp * nx;
              b.vy += imp * ny;
              if (imp > 36 && (a.rolling || b.rolling)) {
                audio.diceHit({ material: 'ivory', speed: Math.min(1, imp / 160), kind: 'dice' });
              }
            }
          }
        }
      }
    }

    // 淡出拖尾光跡
    for (let i = flickTrails.length - 1; i >= 0; i -= 1) {
      flickTrails[i].life -= dt;
      if (flickTrails[i].life <= 0) flickTrails.splice(i, 1);
      else anyActive = true;
    }

    // 骰盅掀開插值
    const wantPeek = cup.revealed ? 1 : (cup.keepPeek ? 0.85 : cup.peekTilt);
    if (Math.abs((cup._dispPeek || 0) - wantPeek) > 0.01) {
      cup._dispPeek = (cup._dispPeek || 0) + (wantPeek - (cup._dispPeek || 0)) * Math.min(1, dt * 14);
      anyActive = true;
    } else {
      cup._dispPeek = wantPeek;
    }
    if (cup.shaking) anyActive = true;

    if (domeActive) domeVib += dt * 48;

    return anyActive;
  }

  function drawSceneBackdrop() {
    ctx.clearRect(0, 0, width, height);
    if (transparentBg) return;

    const cx = width * 0.5;
    const cy = height * 0.5;

    if (scene === 'bowl') {
      // 深暗紅夜市背景 ＋ 復古公雞大瓷碗
      const bg = ctx.createRadialGradient(cx, cy, bowlR * 0.4, cx, cy, width * 0.75);
      bg.addColorStop(0, '#5a1322');
      bg.addColorStop(1, '#1a060b');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);

      // 瓷碗外陰影
      ctx.fillStyle = 'rgba(0,0,0,0.52)';
      ctx.beginPath();
      ctx.ellipse(cx, cy + 8, bowlR + 10, bowlR * 0.84 + 10, 0, 0, Math.PI * 2);
      ctx.fill();

      // 紅金碗沿
      const bowlG = ctx.createRadialGradient(cx - 18, cy - 22, 10, cx, cy, bowlR + 4);
      bowlG.addColorStop(0, '#fffef7');
      bowlG.addColorStop(0.68, '#f0ece1');
      bowlG.addColorStop(0.9, '#d6d3c9');
      bowlG.addColorStop(1, '#94a3b8');
      ctx.fillStyle = bowlG;
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.ellipse(cx, cy, bowlR + 2, bowlR * 0.84 + 2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(cx, cy, bowlR + 6, bowlR * 0.84 + 6, 0, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = 'rgba(185, 28, 28, 0.35)';
      ctx.font = '900 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('🐓 十八啦公雞碗', cx, cy + bowlR * 0.56);
      return;
    }

    if (scene === 'dome') {
      const bg = ctx.createRadialGradient(cx, cy, 18, cx, cy, width * 0.72);
      bg.addColorStop(0, '#3a1019');
      bg.addColorStop(1, '#0b0408');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);

      const baseR = Math.min(boundX, boundY) * 1.06;
      const vibX = domeActive ? Math.sin(domeVib) * 2.4 : 0;
      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(cx + vibX, cy + 4, baseR + 10, baseR * 0.82 + 8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      return;
    }

    // felt / cup 經典紅黑金賭桌木框
    const bg = ctx.createRadialGradient(cx, cy - 12, 16, cx, cy, width * 0.72);
    bg.addColorStop(0, scene === 'cup' ? '#4a1120' : '#0f5c41');
    bg.addColorStop(1, scene === 'cup' ? '#17060b' : '#042218');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = 'rgba(250, 204, 21, 0.48)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(6, 6, width - 12, height - 12, 14);
    ctx.stroke();
  }

  function drawCupOverlay() {
    if (scene !== 'cup') return;
    const peek = cup._dispPeek || 0;
    if (peek >= 0.96) return;

    const cx = width * 0.5 + (cup.shaking ? Math.sin(performance.now() * 0.042) * 12 : cup.dragX);
    const cy = height * 0.5 - peek * (height * 0.62);
    const w = Math.min(width * 0.72, 232);
    const h = Math.min(height * 0.72, 126);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-peek * 0.24 + (cup.shaking ? Math.sin(performance.now() * 0.05) * 0.08 : 0));
    ctx.globalAlpha = Math.max(0.18, 1 - peek * 0.75);

    const lidG = ctx.createLinearGradient(-w * 0.5, -h * 0.5, w * 0.5, h * 0.5);
    lidG.addColorStop(0, '#991b1b');
    lidG.addColorStop(0.5, '#640d18');
    lidG.addColorStop(1, '#2a0409');
    ctx.fillStyle = lidG;
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.roundRect(-w * 0.5, -h * 0.5, w, h, [28, 28, 12, 12]);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#fde047';
    ctx.fillRect(-w * 0.5 + 4, h * 0.5 - 9, w - 8, 5);
    ctx.font = '900 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fef9c3';
    ctx.fillText(cup.shaking ? '搖盅中…' : '🎲 壓住左右搖 · 上滑偷看', 0, -4);
    ctx.restore();
  }

  function drawDomeGlass() {
    if (scene !== 'dome') return;
    const cx = width * 0.5;
    const cy = height * 0.5;
    const r = Math.min(boundX, boundY) * 1.06;
    ctx.save();
    const g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.35, 6, cx, cy, r + 10);
    g.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
    g.addColorStop(0.55, 'rgba(186, 230, 253, 0.08)');
    g.addColorStop(1, 'rgba(250, 204, 21, 0.22)');
    ctx.fillStyle = g;
    ctx.strokeStyle = domeActive ? '#fde047' : 'rgba(250, 204, 21, 0.58)';
    ctx.lineWidth = domeActive ? 3 : 2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, r + 10, r * 0.82 + 8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function draw() {
    if (!alive || !ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawSceneBackdrop();

    // 拋出光跡
    for (let i = 0; i < flickTrails.length; i += 1) {
      const ft = flickTrails[i];
      ctx.fillStyle = `rgba(254, 240, 138, ${(ft.life / 0.28) * 0.48})`;
      ctx.beginPath();
      ctx.arc(ft.x, ft.y, 4 * (ft.life / 0.28) + 1.5, 0, Math.PI * 2);
      ctx.fill();
    }

    const cx = width * 0.5;
    const cy = height * 0.5;
    const projScale = 1;
    const camDist = 340;
    const sorted = dice.slice().sort((a, b) => a.y - b.y || a.z - b.z);
    hitRects = [];
    for (let i = 0; i < sorted.length; i += 1) {
      const d = sorted[i];
      const hit = renderSingleDie3D(ctx, d, cx, cy, projScale, camDist, halfSize);
      hitRects.push({ id: d.id, ...hit });
    }

    drawDomeGlass();
    drawCupOverlay();

    if (hintText && !cup.shaking) {
      ctx.fillStyle = 'rgba(254, 240, 138, 0.78)';
      ctx.font = '800 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(hintText, width * 0.5, height - 10);
    }
  }

  function frame(ts) {
    if (!alive) return;
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.035, Math.max(0.004, (ts - lastTs) / 1000));
    lastTs = ts;

    const active = stepPhysics(dt);
    draw();

    const anyRolling = dice.some((d) => d.rolling);
    if (!anyRolling && onThrowDone) {
      const fn = onThrowDone;
      onThrowDone = null;
      fn();
    }

    if (active) {
      rafId = window.requestAnimationFrame(frame);
    } else {
      rafId = 0;
    }
  }

  function throwDice(targetFaces, throwOpts = {}) {
    const faces = Array.isArray(targetFaces) ? targetFaces : dice.map((d) => d.targetFace);
    if (faces.length !== dice.length) initDice(faces);
    const power = Math.max(0.65, Math.min(1.65, Number(throwOpts.power) || 1.0));
    const dirX = Number(throwOpts.dirX) || 0;
    const dirY = Number(throwOpts.dirY) || 0;
    const lockMask = Array.isArray(throwOpts.lockedMask) ? throwOpts.lockedMask : [];
    const pts = layoutRestPositions(faces.length);
    onThrowDone = typeof throwOpts.onDone === 'function' ? throwOpts.onDone : null;

    if (settleTimer) { window.clearTimeout(settleTimer); settleTimer = 0; }
    vibrate(14);

    dice.forEach((d, i) => {
      d.targetFace = Math.max(1, Math.min(6, Math.floor(Number(faces[i]) || 1)));
      d.restYaw = (Math.random() - 0.5) * 0.36;
      if (lockMask[i]) {
        d.rolling = false;
        d.z = 0;
        d.vz = 0;
        d.q = makeTargetQuat(d.targetFace, d.restYaw);
        return;
      }
      d.rolling = true;
      d.bounces = 0;
      d.z = 16 + Math.random() * 20;
      d.vz = (170 + Math.random() * 95) * power;
      if (scene === 'bowl') {
        const ang = (i / dice.length) * Math.PI * 2;
        d.x = Math.cos(ang) * (bowlR * 0.62);
        d.y = Math.sin(ang) * (bowlR * 0.50);
        // 沿碗壁高速切向繞圈
        const spd = (240 + Math.random() * 90) * power;
        d.vx = -Math.sin(ang) * spd + dirX * 90;
        d.vy = Math.cos(ang) * spd * 0.85 + dirY * 90;
      } else {
        d.x = pts[i][0] * 0.85 - dirX * 26;
        d.y = pts[i][1] * 0.85 - dirY * 22;
        d.vx = dirX * 150 + (Math.random() - 0.5) * 140 * power;
        d.vy = dirY * 140 + (Math.random() - 0.5) * 120 * power;
      }
      d.wx = (Math.random() - 0.5) * 20 * power;
      d.wy = (Math.random() - 0.5) * 20 * power;
      d.wz = (Math.random() - 0.5) * 14 * power;
    });

    // 安全保底：2.2s 後強制完成並對齊精準點數
    settleTimer = window.setTimeout(() => {
      if (!alive) return;
      dice.forEach((d) => {
        if (d.rolling) {
          d.rolling = false;
          d.z = 0; d.vz = 0; d.vx = 0; d.vy = 0;
          d.q = makeTargetQuat(d.targetFace, d.restYaw);
        }
      });
      draw();
      if (onThrowDone) {
        const fn = onThrowDone;
        onThrowDone = null;
        fn();
      }
    }, 2200);

    wake();
  }

  function setFacesInstant(faces, states = {}) {
    if (Array.isArray(faces) && faces.length !== dice.length) initDice(faces);
    const pts = layoutRestPositions(dice.length);
    dice.forEach((d, i) => {
      if (Array.isArray(faces) && faces[i] >= 1 && faces[i] <= 6) {
        d.targetFace = faces[i];
      }
      if (!d.rolling) {
        d.x = pts[i][0];
        d.y = pts[i][1];
        d.z = 0;
        d.q = makeTargetQuat(d.targetFace, d.restYaw);
      }
      if (states.selectedSet) d.selected = states.selectedSet.has(i);
      if (states.lockedMask) d.locked = Boolean(states.lockedMask[i]);
      if (states.highlightFn) d.highlight = Boolean(states.highlightFn(d.targetFace, i));
      if (states.dimFn) d.dim = Boolean(states.dimFn(d.targetFace, i));
      if (states.hiddenMask) d.hidden = Boolean(states.hiddenMask[i]);
    });
    draw();
  }

  function setCupState(patch = {}) {
    Object.assign(cup, patch);
    wake();
  }

  function startDomeMotor() {
    domeActive = true;
    dice.forEach((d) => { d.rolling = true; d.bounces = 0; });
    wake();
  }

  function stopDomeMotor(targetFaces, onDone) {
    domeActive = false;
    dice.forEach((d, i) => {
      d.targetFace = Math.max(1, Math.min(6, Math.floor(Number(targetFaces?.[i]) || d.targetFace)));
      d.bounces = 2;
      d.vz = Math.min(d.vz, 60);
    });
    onThrowDone = typeof onDone === 'function' ? onDone : null;
    wake();
  }

  // Pointer Events：支援滑動甩骰 / 點擊選骰 / 吹牛按住搖盅與上滑掀盅
  const onPointerDown = (e) => {
    ptrDown = true;
    ptrMoved = false;
    ptrStartX = e.clientX;
    ptrStartY = e.clientY;
    ptrLastX = e.clientX;
    ptrLastY = e.clientY;
    ptrLastTs = performance.now();
    ptrVx = 0;
    ptrVy = 0;
    try { canvas.setPointerCapture(e.pointerId); } catch {}
  };

  const onPointerMove = (e) => {
    if (!ptrDown) return;
    const now = performance.now();
    const dt = Math.max(8, now - ptrLastTs) / 1000;
    ptrVx = (e.clientX - ptrLastX) / dt;
    ptrVy = (e.clientY - ptrLastY) / dt;
    ptrLastX = e.clientX;
    ptrLastY = e.clientY;
    ptrLastTs = now;
    const dx = e.clientX - ptrStartX;
    const dy = e.clientY - ptrStartY;
    if (Math.hypot(dx, dy) > 8) ptrMoved = true;

    if (scene === 'cup' && !cup.revealed && !cup.keepPeek) {
      if (dy < -14) {
        cup.peekTilt = Math.min(0.72, Math.abs(dy) / 86);
        cup.shaking = false;
        cup.dragX = 0;
        onCupPeekChange?.(cup.peekTilt > 0.1);
      } else if (Math.abs(dx) > 16) {
        cup.shaking = true;
        cup.dragX = Math.max(-18, Math.min(18, dx * 0.25));
        cupShakeAudioAcc += dt;
        if (cupShakeAudioAcc > 0.11) {
          cupShakeAudioAcc = 0;
          audio.diceHit({ material: 'cup', speed: 0.78 });
        }
        onCupShake?.();
      }
      wake();
    } else if (allowFlick && ptrMoved) {
      const rect = canvas.getBoundingClientRect();
      flickTrails.push({ x: e.clientX - rect.left, y: e.clientY - rect.top, life: 0.28 });
      if (flickTrails.length > 18) flickTrails.shift();
      wake();
    }
  };

  const onPointerUp = (e) => {
    if (!ptrDown) return;
    ptrDown = false;
    try { canvas.releasePointerCapture(e.pointerId); } catch {}

    if (scene === 'cup' && !cup.revealed && !cup.keepPeek) {
      if (cup.peekTilt > 0.1) audio.diceCupLift();
      cup.peekTilt = 0;
      cup.shaking = false;
      cup.dragX = 0;
      onCupPeekChange?.(false);
      wake();
      return;
    }

    if (!ptrMoved && interactiveDice && onDieTap) {
      const rect = canvas.getBoundingClientRect();
      const lx = e.clientX - rect.left;
      const ly = e.clientY - rect.top;
      for (let i = hitRects.length - 1; i >= 0; i -= 1) {
        const h = hitRects[i];
        if (Math.hypot(lx - h.screenX, ly - h.screenY) <= h.screenR + 8) {
          onDieTap(h.id);
          return;
        }
      }
      return;
    }

    if (allowFlick && ptrMoved) {
      const spd = Math.hypot(ptrVx, ptrVy);
      if (spd > 210 && onFlickThrow) {
        const power = Math.max(0.85, Math.min(1.55, spd / 520));
        onFlickThrow({
          dirX: Math.max(-1, Math.min(1, ptrVx / 480)),
          dirY: Math.max(-1, Math.min(1, ptrVy / 480)),
          power
        });
      }
    }
  };

  const onPointerCancel = () => {
    ptrDown = false;
    cup.peekTilt = 0;
    cup.shaking = false;
    cup.dragX = 0;
    wake();
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);

  resize();
  draw();

  return {
    throwDice,
    setFacesInstant,
    setCupState,
    startDomeMotor,
    stopDomeMotor,
    setHint(txt) { hintText = txt || ''; draw(); },
    destroy() {
      alive = false;
      if (rafId) window.cancelAnimationFrame(rafId);
      if (settleTimer) window.clearTimeout(settleTimer);
      ro?.disconnect();
      window.removeEventListener('resize', resize);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
    }
  };
}

// ════════════ 大富翁 2.5D 廣場輕量 3D 擲骰覆蓋層 ════════════
export function playTransientDiceOverlay(parentEl, targetFaces = [6], opts = {}) {
  if (!parentEl) return;
  const old = parentEl.querySelector('.m25-dice3d-overlay');
  if (old) old.remove();
  const wrap = document.createElement('div');
  wrap.className = 'm25-dice3d-overlay';
  parentEl.appendChild(wrap);

  const stage = mountDiceStage(wrap, {
    scene: opts.scene || 'felt',
    count: targetFaces.length,
    dieSize: 28,
    transparent: true,
    initialFaces: targetFaces
  });
  stage.throwDice(targetFaces, {
    power: 1.05,
    dirX: (Math.random() - 0.5) * 0.6,
    dirY: -0.35,
    onDone() {
      window.setTimeout(() => {
        wrap.classList.add('fade-out');
        window.setTimeout(() => {
          stage.destroy();
          wrap.remove();
        }, 280);
      }, 360);
    }
  });
}
