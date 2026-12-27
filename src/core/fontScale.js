// 全站字體倍率控制模組（標準 / 大字 / 特大，預設「特大」長輩友善模式）

const STORAGE_KEY = 'gc_font_scale';
const VALID_SCALES = ['normal', 'large', 'xlarge'];
const DEFAULT_SCALE = 'xlarge';

export const FONT_SCALE_META = {
  normal: {
    label: '標準',
    btnText: '字:標準',
    tabletText: '字體：標準',
    toast: '字體已切換為：標準'
  },
  large: {
    label: '大字',
    btnText: '字:大字',
    tabletText: '字體：大字',
    toast: '字體已切換為：大字模式'
  },
  xlarge: {
    label: '特大',
    btnText: '字:特大',
    tabletText: '字體：特大',
    toast: '字體已切換為：👴 特大長輩模式'
  }
};

let currentScale = DEFAULT_SCALE;
let initialized = false;
const listeners = new Set();

function normalize(val) {
  return VALID_SCALES.includes(val) ? val : DEFAULT_SCALE;
}

function readStored() {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_SCALE;
    return normalize(localStorage.getItem(STORAGE_KEY));
  } catch {
    return DEFAULT_SCALE;
  }
}

function applyDom(scale) {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.dataset.fontScale = scale;
  }
}

function emit() {
  listeners.forEach((fn) => {
    try {
      fn(currentScale);
    } catch {
      // 忽略單一訂閱者錯誤
    }
  });
}

export function initFontScale() {
  if (!initialized) {
    initialized = true;
    currentScale = readStored();
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (e) => {
        if (e.key === STORAGE_KEY) {
          const next = normalize(e.newValue);
          if (next !== currentScale) {
            currentScale = next;
            applyDom(currentScale);
            emit();
            window.dispatchEvent(new Event('resize'));
          }
        }
      });
    }
  }
  applyDom(currentScale);
  return currentScale;
}

export function getFontScale() {
  if (!initialized) initFontScale();
  return currentScale;
}

export function setFontScale(next) {
  const valid = normalize(next);
  currentScale = valid;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, valid);
    }
  } catch {
    // 忽略儲存錯誤
  }
  applyDom(valid);
  emit();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('resize'));
  }
  return valid;
}

export function cycleFontScale() {
  const idx = VALID_SCALES.indexOf(getFontScale());
  const next = VALID_SCALES[(idx + 1) % VALID_SCALES.length];
  return setFontScale(next);
}

export function subscribeFontScale(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
}
