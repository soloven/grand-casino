// 傳統台灣實體麻將高解析向量 SVG 牌面引擎（純前端、記憶體快取、零外部圖檔）

const CORNER_KEY = 'gc_mj_corner_index';

const CALLI_FONT = "'DFKai-SB','BiauKai','Kaiti TC','STKaiti','Noto Serif TC','PMingLiU',serif";
const NUM_FONT = "'Arial Black','Helvetica Neue',sans-serif";

const C_INK = '#111827';
const C_RED = '#c81e1e';
const C_RED_DARK = '#8b1111';
const C_GREEN = '#117a43';
const C_GREEN_LIGHT = '#22a35d';
const C_GREEN_DARK = '#0a4f2b';
const C_BLUE = '#164488';
const C_BLUE_LIGHT = '#2b6cc4';
const C_BLUE_DARK = '#0d2b57';
const C_GOLD = '#d99a1a';

const NUM_CN = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const HONOR_CN = { E: '東', S: '南', W: '西', N: '北', Z: '中', F: '發', B: '白' };

export const ALL_STANDARD_TILES = [
  '1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m',
  '1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p',
  '1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s',
  'E', 'S', 'W', 'N', 'Z', 'F', 'B'
];

export const ALL_FLOWER_TILES = ['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8'];

const svgCache = new Map();
const urlCache = new Map();

function readCornerPref() {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(CORNER_KEY) === '1';
  } catch {
    return false;
  }
}

let cornerIndexEnabled = readCornerPref();

export function getCornerIndexEnabled() {
  return cornerIndexEnabled;
}

export function setCornerIndexEnabled(enabled) {
  cornerIndexEnabled = Boolean(enabled);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CORNER_KEY, cornerIndexEnabled ? '1' : '0');
    }
  } catch {
    // 忽略儲存錯誤
  }
  return cornerIndexEnabled;
}

export function toggleCornerIndex() {
  return setCornerIndexEnabled(!cornerIndexEnabled);
}

function tileBaseFrame() {
  return (
    `<rect x="3" y="3" width="94" height="130" rx="10" fill="none" stroke="rgba(168,150,118,0.42)" stroke-width="1.6"/>` +
    `<rect x="6" y="6" width="88" height="124" rx="8" fill="none" stroke="rgba(255,255,255,0.75)" stroke-width="1.4"/>`
  );
}

// ── 萬子（1m–9m）──
function renderWanBody(n) {
  const cn = NUM_CN[n] || String(n);
  return (
    `<text x="50" y="52" text-anchor="middle" font-family="${CALLI_FONT}" font-size="47" font-weight="900" fill="${C_INK}" stroke="${C_INK}" stroke-width="0.9">${cn}</text>` +
    `<text x="50" y="114" text-anchor="middle" font-family="${CALLI_FONT}" font-size="56" font-weight="900" fill="${C_RED}" stroke="${C_RED_DARK}" stroke-width="0.7">萬</text>`
  );
}

// ── 筒子同心圓元件 ──
function drawPin(cx, cy, r, mainColor) {
  const rim = mainColor === C_RED ? C_RED_DARK : mainColor === C_GREEN ? C_GREEN_DARK : C_BLUE_DARK;
  const dotR = (r * 0.24).toFixed(2);
  const innerR = (r * 0.56).toFixed(2);
  const midR = (r * 0.72).toFixed(2);
  const petalR = (r * 0.13).toFixed(2);
  let petals = '';
  for (let i = 0; i < 6; i += 1) {
    const a = (i * Math.PI) / 3;
    const px = (cx + Math.cos(a) * r * 0.68).toFixed(2);
    const py = (cy + Math.sin(a) * r * 0.68).toFixed(2);
    petals += `<circle cx="${px}" cy="${py}" r="${petalR}" fill="#ffffff" opacity="0.92"/>`;
  }
  return (
    `<g>` +
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${mainColor}" stroke="${rim}" stroke-width="${Math.max(1.2, r * 0.09).toFixed(2)}"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${midR}" fill="none" stroke="#ffffff" stroke-width="${Math.max(1, r * 0.11).toFixed(2)}" opacity="0.95"/>` +
    petals +
    `<circle cx="${cx}" cy="${cy}" r="${innerR}" fill="#fffdf7" stroke="${rim}" stroke-width="0.9"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${(r * 0.4).toFixed(2)}" fill="${mainColor}"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${dotR}" fill="#fffdf7"/>` +
    `</g>`
  );
}

// ── 一筒：傳統大型精緻紅綠藍花瓣大圓輪 ──
function renderOnePin() {
  const cx = 50;
  const cy = 68;
  let outerPetals = '';
  for (let i = 0; i < 12; i += 1) {
    const a = (i * Math.PI) / 6;
    const px = (cx + Math.cos(a) * 32.5).toFixed(2);
    const py = (cy + Math.sin(a) * 32.5).toFixed(2);
    outerPetals += `<circle cx="${px}" cy="${py}" r="6.2" fill="${i % 2 === 0 ? C_BLUE : C_BLUE_LIGHT}" stroke="${C_BLUE_DARK}" stroke-width="1"/>`;
  }
  let innerPetals = '';
  for (let i = 0; i < 8; i += 1) {
    const a = (i * Math.PI) / 4;
    const px = (cx + Math.cos(a) * 19.5).toFixed(2);
    const py = (cy + Math.sin(a) * 19.5).toFixed(2);
    innerPetals += `<circle cx="${px}" cy="${py}" r="4.8" fill="${i % 2 === 0 ? C_GREEN : C_GREEN_LIGHT}" stroke="${C_GREEN_DARK}" stroke-width="0.8"/>`;
  }
  let rosette = '';
  for (let i = 0; i < 6; i += 1) {
    const a = (i * Math.PI) / 3;
    const px = (cx + Math.cos(a) * 9.5).toFixed(2);
    const py = (cy + Math.sin(a) * 9.5).toFixed(2);
    rosette += `<circle cx="${px}" cy="${py}" r="4.2" fill="${C_RED}" stroke="${C_RED_DARK}" stroke-width="0.7"/>`;
  }
  return (
    `<g>` +
    `<circle cx="${cx}" cy="${cy}" r="39" fill="${C_BLUE_DARK}"/>` +
    outerPetals +
    `<circle cx="${cx}" cy="${cy}" r="29" fill="#fffdf7" stroke="${C_BLUE_DARK}" stroke-width="1.6"/>` +
    `<circle cx="${cx}" cy="${cy}" r="26" fill="${C_GREEN_DARK}"/>` +
    innerPetals +
    `<circle cx="${cx}" cy="${cy}" r="16.2" fill="#fffdf7" stroke="${C_GREEN_DARK}" stroke-width="1.2"/>` +
    rosette +
    `<circle cx="${cx}" cy="${cy}" r="6.4" fill="${C_GOLD}" stroke="${C_RED_DARK}" stroke-width="1.1"/>` +
    `<circle cx="${cx}" cy="${cy}" r="3.1" fill="${C_RED}"/>` +
    `<circle cx="${cx - 1}" cy="${cy - 1}" r="1.2" fill="#fffdf7"/>` +
    `</g>`
  );
}

function renderPinBody(n) {
  switch (n) {
    case 1: return renderOnePin();
    case 2:
      return drawPin(50, 38, 22.5, C_GREEN) + drawPin(50, 98, 22.5, C_BLUE);
    case 3:
      return drawPin(26, 30, 17.5, C_BLUE) + drawPin(50, 68, 17.5, C_RED) + drawPin(74, 106, 17.5, C_GREEN);
    case 4:
      return (
        drawPin(29, 36, 18.5, C_BLUE) + drawPin(71, 36, 18.5, C_GREEN) +
        drawPin(29, 100, 18.5, C_GREEN) + drawPin(71, 100, 18.5, C_BLUE)
      );
    case 5:
      return (
        drawPin(26, 31, 16, C_BLUE) + drawPin(74, 31, 16, C_GREEN) +
        drawPin(50, 68, 16.5, C_RED) +
        drawPin(26, 105, 16, C_GREEN) + drawPin(74, 105, 16, C_BLUE)
      );
    case 6:
      return (
        drawPin(30, 30, 16, C_GREEN) + drawPin(70, 30, 16, C_GREEN) +
        drawPin(30, 74, 16, C_RED) + drawPin(70, 74, 16, C_RED) +
        drawPin(30, 109, 16, C_RED) + drawPin(70, 109, 16, C_RED)
      );
    case 7:
      return (
        drawPin(23, 23, 13, C_GREEN) + drawPin(50, 33, 13, C_GREEN) + drawPin(77, 43, 13, C_GREEN) +
        drawPin(30, 78, 15, C_RED) + drawPin(70, 78, 15, C_RED) +
        drawPin(30, 111, 15, C_RED) + drawPin(70, 111, 15, C_RED)
      );
    case 8:
      return (
        drawPin(30, 23, 13, C_BLUE) + drawPin(70, 23, 13, C_BLUE) +
        drawPin(30, 53, 13, C_BLUE) + drawPin(70, 53, 13, C_BLUE) +
        drawPin(30, 83, 13, C_BLUE) + drawPin(70, 83, 13, C_BLUE) +
        drawPin(30, 113, 13, C_BLUE) + drawPin(70, 113, 13, C_BLUE)
      );
    case 9:
    default:
      return (
        drawPin(22, 26, 12.8, C_BLUE) + drawPin(50, 26, 12.8, C_BLUE) + drawPin(78, 26, 12.8, C_BLUE) +
        drawPin(22, 68, 12.8, C_RED) + drawPin(50, 68, 12.8, C_RED) + drawPin(78, 68, 12.8, C_RED) +
        drawPin(22, 110, 12.8, C_GREEN) + drawPin(50, 110, 12.8, C_GREEN) + drawPin(78, 110, 12.8, C_GREEN)
      );
  }
}

// ── 條子立體竹節元件 ──
function drawBamboo(cx, cy, w, h, color, angle = 0) {
  const dark = color === C_RED ? C_RED_DARK : color === C_BLUE ? C_BLUE_DARK : C_GREEN_DARK;
  const hw = w * 0.5;
  const hh = h * 0.5;
  const nw = hw * 0.68;
  const capH = Math.min(7, h * 0.16);
  const path =
    `M ${-hw} ${-hh + capH} ` +
    `Q ${-hw} ${-hh} 0 ${-hh} ` +
    `Q ${hw} ${-hh} ${hw} ${-hh + capH} ` +
    `L ${nw} -2.2 L ${hw} 0 L ${nw} 2.2 ` +
    `L ${hw} ${hh - capH} ` +
    `Q ${hw} ${hh} 0 ${hh} ` +
    `Q ${-hw} ${hh} ${-hw} ${hh - capH} ` +
    `L ${-nw} 2.2 L ${-hw} 0 L ${-nw} -2.2 Z`;
  const tf = angle ? `translate(${cx},${cy}) rotate(${angle})` : `translate(${cx},${cy})`;
  return (
    `<g transform="${tf}">` +
    `<path d="${path}" fill="${color}" stroke="${dark}" stroke-width="1.6" stroke-linejoin="round"/>` +
    `<line x1="0" y1="${(-hh + capH * 0.7).toFixed(1)}" x2="0" y2="${(hh - capH * 0.7).toFixed(1)}" stroke="#fffdf7" stroke-width="${Math.max(1.4, w * 0.14).toFixed(1)}" stroke-linecap="round" opacity="0.88"/>` +
    `<ellipse cx="0" cy="0" rx="${(hw * 0.85).toFixed(1)}" ry="2.6" fill="#fffdf7" stroke="${dark}" stroke-width="1"/>` +
    `<ellipse cx="0" cy="${(-hh + capH * 0.55).toFixed(1)}" rx="${(hw * 0.52).toFixed(1)}" ry="1.8" fill="#fffdf7" opacity="0.65"/>` +
    `<ellipse cx="0" cy="${(hh - capH * 0.55).toFixed(1)}" rx="${(hw * 0.52).toFixed(1)}" ry="1.8" fill="#fffdf7" opacity="0.65"/>` +
    `</g>`
  );
}

// ── 一條：傳統台灣彩繪孔雀／么雞小鳥 ──
function renderOneSou() {
  return (
    `<g>` +
    // 棲枝
    `<path d="M 16 98 Q 50 92 84 99" fill="none" stroke="${C_RED_DARK}" stroke-width="4.2" stroke-linecap="round"/>` +
    `<path d="M 16 98 Q 50 92 84 99" fill="none" stroke="${C_GOLD}" stroke-width="1.8" stroke-linecap="round"/>` +
    // 扇形尾羽（翡翠綠／藏青／朱紅眼斑）
    `<path d="M 48 80 L 18 112 Q 29 124 44 114 Z" fill="${C_GREEN}" stroke="${C_GREEN_DARK}" stroke-width="1.4"/>` +
    `<path d="M 50 82 L 36 121 Q 50 128 64 121 Z" fill="${C_BLUE}" stroke="${C_BLUE_DARK}" stroke-width="1.4"/>` +
    `<path d="M 52 80 L 56 114 Q 71 124 82 112 Z" fill="${C_GREEN_LIGHT}" stroke="${C_GREEN_DARK}" stroke-width="1.4"/>` +
    `<circle cx="29" cy="111" r="4.5" fill="${C_RED}" stroke="#fffdf7" stroke-width="1.2"/>` +
    `<circle cx="50" cy="117" r="5" fill="${C_RED}" stroke="#fffdf7" stroke-width="1.2"/>` +
    `<circle cx="71" cy="111" r="4.5" fill="${C_RED}" stroke="#fffdf7" stroke-width="1.2"/>` +
    `<circle cx="50" cy="117" r="2" fill="${C_GOLD}"/>` +
    // 雙腳利爪
    `<path d="M 43 88 L 41 97 M 41 97 L 37 99 M 41 97 L 45 99" stroke="${C_GOLD}" stroke-width="2.6" stroke-linecap="round"/>` +
    `<path d="M 57 88 L 59 97 M 59 97 L 55 99 M 59 97 L 63 99" stroke="${C_GOLD}" stroke-width="2.6" stroke-linecap="round"/>` +
    // 展開雙翼
    `<path d="M 42 58 Q 16 46 14 70 Q 25 80 42 74 Z" fill="${C_BLUE}" stroke="${C_BLUE_DARK}" stroke-width="1.4"/>` +
    `<path d="M 58 58 Q 84 46 86 70 Q 75 80 58 74 Z" fill="${C_BLUE}" stroke="${C_BLUE_DARK}" stroke-width="1.4"/>` +
    `<path d="M 38 63 Q 22 57 20 70 Q 28 73 39 70 Z" fill="${C_RED}" opacity="0.9"/>` +
    `<path d="M 62 63 Q 78 57 80 70 Q 72 73 61 70 Z" fill="${C_RED}" opacity="0.9"/>` +
    // 飽滿鳥身
    `<ellipse cx="50" cy="69" rx="18" ry="23" fill="${C_GREEN}" stroke="${C_GREEN_DARK}" stroke-width="1.6"/>` +
    `<ellipse cx="50" cy="73" rx="11.5" ry="15" fill="${C_RED}" opacity="0.92"/>` +
    `<path d="M 42 70 Q 50 76 58 70 M 43 77 Q 50 82 57 77" fill="none" stroke="#fffdf7" stroke-width="1.5" stroke-linecap="round" opacity="0.85"/>` +
    // 頸部與頭部＋冠羽
    `<path d="M 43 45 Q 40 30 50 28 Q 60 30 57 45 Z" fill="${C_GREEN}" stroke="${C_GREEN_DARK}" stroke-width="1.4"/>` +
    `<circle cx="50" cy="31" r="11.5" fill="${C_GREEN}" stroke="${C_GREEN_DARK}" stroke-width="1.5"/>` +
    `<path d="M 46 21 L 41 11 M 50 20 L 50 9 M 54 21 L 59 11" stroke="${C_RED}" stroke-width="2.4" stroke-linecap="round"/>` +
    `<circle cx="41" cy="11" r="2.6" fill="${C_GOLD}"/>` +
    `<circle cx="50" cy="9" r="2.8" fill="${C_RED}"/>` +
    `<circle cx="59" cy="11" r="2.6" fill="${C_GOLD}"/>` +
    // 鳥喙與炯炯眼睛
    `<polygon points="59,28 73,32 59,36" fill="${C_GOLD}" stroke="${C_RED_DARK}" stroke-width="1.1"/>` +
    `<circle cx="53.5" cy="29.5" r="3.4" fill="#fffdf7"/>` +
    `<circle cx="54.5" cy="29.5" r="1.9" fill="${C_INK}"/>` +
    `<circle cx="55.2" cy="28.7" r="0.7" fill="#fffdf7"/>` +
    `</g>`
  );
}

function renderSouBody(n) {
  switch (n) {
    case 1: return renderOneSou();
    case 2:
      return drawBamboo(50, 38, 17, 46, C_BLUE) + drawBamboo(50, 98, 17, 46, C_GREEN);
    case 3:
      return (
        drawBamboo(50, 37, 16, 44, C_GREEN) +
        drawBamboo(28, 98, 16, 44, C_GREEN) + drawBamboo(72, 98, 16, 44, C_GREEN)
      );
    case 4:
      return (
        drawBamboo(29, 38, 16, 44, C_BLUE) + drawBamboo(71, 38, 16, 44, C_GREEN) +
        drawBamboo(29, 98, 16, 44, C_GREEN) + drawBamboo(71, 98, 16, 44, C_BLUE)
      );
    case 5:
      return (
        drawBamboo(24, 37, 14.5, 42, C_GREEN) + drawBamboo(76, 37, 14.5, 42, C_BLUE) +
        drawBamboo(50, 68, 14.5, 40, C_RED) +
        drawBamboo(24, 99, 14.5, 42, C_BLUE) + drawBamboo(76, 99, 14.5, 42, C_GREEN)
      );
    case 6:
      return (
        drawBamboo(24, 38, 14.5, 44, C_GREEN) + drawBamboo(50, 38, 14.5, 44, C_GREEN) + drawBamboo(76, 38, 14.5, 44, C_GREEN) +
        drawBamboo(24, 98, 14.5, 44, C_GREEN) + drawBamboo(50, 98, 14.5, 44, C_GREEN) + drawBamboo(76, 98, 14.5, 44, C_GREEN)
      );
    case 7:
      return (
        drawBamboo(50, 26, 13.5, 31, C_RED) +
        drawBamboo(24, 68, 13.5, 33, C_GREEN) + drawBamboo(50, 68, 13.5, 33, C_GREEN) + drawBamboo(76, 68, 13.5, 33, C_GREEN) +
        drawBamboo(24, 110, 13.5, 33, C_GREEN) + drawBamboo(50, 110, 13.5, 33, C_GREEN) + drawBamboo(76, 110, 13.5, 33, C_GREEN)
      );
    case 8:
      // 經典台灣麻將對稱 M/W 折竹八條
      return (
        drawBamboo(18, 37, 12.5, 40, C_GREEN) + drawBamboo(82, 37, 12.5, 40, C_GREEN) +
        drawBamboo(38, 37, 12, 38, C_GREEN, 26) + drawBamboo(62, 37, 12, 38, C_GREEN, -26) +
        drawBamboo(18, 99, 12.5, 40, C_GREEN) + drawBamboo(82, 99, 12.5, 40, C_GREEN) +
        drawBamboo(38, 99, 12, 38, C_GREEN, -26) + drawBamboo(62, 99, 12, 38, C_GREEN, 26)
      );
    case 9:
    default:
      return (
        drawBamboo(23, 27, 13, 33, C_GREEN) + drawBamboo(50, 27, 13, 33, C_RED) + drawBamboo(77, 27, 13, 33, C_GREEN) +
        drawBamboo(23, 68, 13, 33, C_GREEN) + drawBamboo(50, 68, 13, 33, C_RED) + drawBamboo(77, 68, 13, 33, C_GREEN) +
        drawBamboo(23, 109, 13, 33, C_GREEN) + drawBamboo(50, 109, 13, 33, C_RED) + drawBamboo(77, 109, 13, 33, C_GREEN)
      );
  }
}

// ── 字牌（東南西北中發白）──
function renderWhiteBoard() {
  // 傳統深藍雙層雕花矩形空心框（不含乾澀文字）
  return (
    `<g>` +
    `<rect x="13" y="13" width="74" height="110" rx="6" fill="none" stroke="${C_BLUE}" stroke-width="5.2"/>` +
    `<rect x="21" y="21" width="58" height="94" rx="3" fill="none" stroke="${C_BLUE}" stroke-width="2.2" stroke-dasharray="6 3"/>` +
    `<rect x="26" y="26" width="48" height="84" rx="2" fill="none" stroke="${C_BLUE_LIGHT}" stroke-width="1.2" opacity="0.65"/>` +
    // 四角迴紋雕花
    `<path d="M 13 27 L 27 27 L 27 13 M 87 27 L 73 27 L 73 13 M 13 109 L 27 109 L 27 123 M 87 109 L 73 109 L 73 123" fill="none" stroke="${C_BLUE_DARK}" stroke-width="2.6" stroke-linejoin="round"/>` +
    `<circle cx="20" cy="20" r="2.6" fill="${C_BLUE_DARK}"/>` +
    `<circle cx="80" cy="20" r="2.6" fill="${C_BLUE_DARK}"/>` +
    `<circle cx="20" cy="116" r="2.6" fill="${C_BLUE_DARK}"/>` +
    `<circle cx="80" cy="116" r="2.6" fill="${C_BLUE_DARK}"/>` +
    `</g>`
  );
}

function renderHonorBody(code) {
  if (code === 'B') return renderWhiteBoard();
  const ch = HONOR_CN[code] || code;
  const color = code === 'Z' ? C_RED : code === 'F' ? C_GREEN : C_INK;
  const stroke = code === 'Z' ? C_RED_DARK : code === 'F' ? C_GREEN_DARK : C_INK;
  const size = code === 'Z' ? 80 : code === 'F' ? 72 : 76;
  const y = code === 'Z' ? 96 : code === 'F' ? 94 : 95;
  return `<text x="50" y="${y}" text-anchor="middle" font-family="${CALLI_FONT}" font-size="${size}" font-weight="900" fill="${color}" stroke="${stroke}" stroke-width="1.2">${ch}</text>`;
}

// ── 花牌（春夏秋冬 / 梅蘭竹菊）──
const FLOWER_META = {
  f1: { num: '1', ch: '春', color: C_RED, icon: '🌸' },
  f2: { num: '2', ch: '夏', color: C_RED, icon: '☀️' },
  f3: { num: '3', ch: '秋', color: C_RED, icon: '🍁' },
  f4: { num: '4', ch: '冬', color: C_RED, icon: '❄️' },
  f5: { num: '1', ch: '梅', color: C_BLUE, icon: '🌺' },
  f6: { num: '2', ch: '蘭', color: C_BLUE, icon: '🌿' },
  f7: { num: '3', ch: '竹', color: C_BLUE, icon: '🎋' },
  f8: { num: '4', ch: '菊', color: C_BLUE, icon: '🌼' }
};

function renderFlowerBody(code) {
  const m = FLOWER_META[code] || FLOWER_META.f1;
  return (
    `<g>` +
    `<text x="80" y="30" text-anchor="middle" font-family="${NUM_FONT}" font-size="22" font-weight="900" fill="${m.color}">${m.num}</text>` +
    `<circle cx="50" cy="60" r="21" fill="none" stroke="${m.color}" stroke-width="2" stroke-dasharray="4 3" opacity="0.65"/>` +
    `<text x="50" y="68" text-anchor="middle" font-size="28">${m.icon}</text>` +
    `<text x="50" y="114" text-anchor="middle" font-family="${CALLI_FONT}" font-size="40" font-weight="900" fill="${m.color}">${m.ch}</text>` +
    `</g>`
  );
}

// ── 翡翠綠麻將牌背 ──
function renderBackSvg() {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 136">` +
    `<rect x="1" y="1" width="98" height="134" rx="11" fill="${C_GREEN}" stroke="${C_GREEN_DARK}" stroke-width="2.5"/>` +
    `<rect x="8" y="8" width="84" height="120" rx="7" fill="${C_GREEN_DARK}" stroke="${C_GOLD}" stroke-width="2" opacity="0.9"/>` +
    `<rect x="15" y="15" width="70" height="106" rx="5" fill="none" stroke="rgba(167,243,208,0.45)" stroke-width="1.6"/>` +
    `<path d="M 50 38 L 68 68 L 50 98 L 32 68 Z" fill="none" stroke="rgba(254,240,138,0.55)" stroke-width="2"/>` +
    `<circle cx="50" cy="68" r="8" fill="rgba(254,240,138,0.35)"/>` +
    `</svg>`
  );
}

// ── 可選極小角標（方便新手辨識數字）──
function renderCornerBadge(code) {
  if (!code || code === 'back' || code.startsWith('f')) return '';
  const last = code[code.length - 1];
  let txt = '';
  let color = C_INK;
  if (last === 'm') { txt = code[0]; color = C_RED; }
  else if (last === 'p') { txt = code[0]; color = C_BLUE; }
  else if (last === 's') { txt = code[0]; color = C_GREEN; }
  else return '';
  return `<text x="11" y="23" font-family="${NUM_FONT}" font-size="18" font-weight="900" fill="${color}" stroke="#fffdf7" stroke-width="3" paint-order="stroke" opacity="0.88">${txt}</text>`;
}

export function getMahjongTileSvg(code, { cornerIndex = cornerIndexEnabled } = {}) {
  const safeCode = String(code || 'back');
  const key = `${safeCode}|${cornerIndex ? 1 : 0}`;
  const cached = svgCache.get(key);
  if (cached) return cached;

  let svg;
  if (safeCode === 'back') {
    svg = renderBackSvg();
  } else {
    let body = '';
    if (safeCode.endsWith('m') && safeCode.length === 2) {
      body = renderWanBody(Number(safeCode[0]));
    } else if (safeCode.endsWith('p') && safeCode.length === 2) {
      body = renderPinBody(Number(safeCode[0]));
    } else if (safeCode.endsWith('s') && safeCode.length === 2) {
      body = renderSouBody(Number(safeCode[0]));
    } else if (FLOWER_META[safeCode]) {
      body = renderFlowerBody(safeCode);
    } else {
      body = renderHonorBody(safeCode);
    }
    svg =
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 136">` +
      tileBaseFrame() +
      body +
      (cornerIndex ? renderCornerBadge(safeCode) : '') +
      `</svg>`;
  }

  svgCache.set(key, svg);
  return svg;
}

export function getMahjongTileDataUrl(code, opts = {}) {
  const safeCode = String(code || 'back');
  const ci = opts.cornerIndex !== undefined ? Boolean(opts.cornerIndex) : cornerIndexEnabled;
  const key = `${safeCode}|${ci ? 1 : 0}`;
  const cached = urlCache.get(key);
  if (cached) return cached;
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(getMahjongTileSvg(safeCode, { cornerIndex: ci }))}`;
  urlCache.set(key, url);
  return url;
}

export function renderMahjongTileImg(code, { cornerIndex, alt = '', cls = '' } = {}) {
  const src = getMahjongTileDataUrl(code, { cornerIndex });
  const safeAlt = String(alt || code || '').replace(/"/g, '&quot;');
  const klass = cls ? `mjt-img ${cls}` : 'mjt-img';
  return `<img class="${klass}" src="${src}" alt="${safeAlt}" draggable="false" />`;
}

export function warmMahjongTileCache() {
  for (const code of ALL_STANDARD_TILES) {
    getMahjongTileDataUrl(code, { cornerIndex: false });
  }
  getMahjongTileDataUrl('back', { cornerIndex: false });
}

warmMahjongTileCache();
