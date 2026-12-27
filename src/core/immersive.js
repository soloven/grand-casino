let active = false;
let enteredNativeFs = false;
let resizeTimer = 0;
const listeners = new Set();

function applyClass(on) {
  document.body?.classList.toggle('immersive-mode', on);
  document.querySelector('#app')?.classList.toggle('immersive-mode', on);
  document.querySelector('#app-shell')?.classList.toggle('immersive-mode', on);
}

function triggerResize() {
  window.dispatchEvent(new Event('resize'));
  if (resizeTimer) window.clearTimeout(resizeTimer);
  // 配合 0.25s CSS 過渡動畫，完成後再觸發一次精準重算
  resizeTimer = window.setTimeout(() => {
    resizeTimer = 0;
    window.dispatchEvent(new Event('resize'));
  }, 280);
}

function emit() {
  for (const fn of listeners) {
    try {
      fn(active);
    } catch {
      // 忽略單一訂閱者例外
    }
  }
}

function requestNativeFullscreen() {
  const el = document.documentElement;
  const req = el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen;
  if (typeof req !== 'function') return;
  try {
    const res = req.call(el);
    if (res && typeof res.then === 'function') {
      res
        .then(() => { enteredNativeFs = true; })
        .catch(() => { enteredNativeFs = false; });
    } else if (document.fullscreenElement || document.webkitFullscreenElement) {
      enteredNativeFs = true;
    }
  } catch {
    enteredNativeFs = false;
  }
}

function exitNativeFullscreen() {
  const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
  if (!fsEl) {
    enteredNativeFs = false;
    return;
  }
  const ex = document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen;
  if (typeof ex !== 'function') return;
  try {
    const res = ex.call(document);
    if (res && typeof res.catch === 'function') {
      res.catch(() => {});
    }
  } catch {
    // 靜默降級
  }
  enteredNativeFs = false;
}

function enter() {
  if (active) return;
  active = true;
  applyClass(true);
  requestNativeFullscreen();
  triggerResize();
  emit();
}

function exit() {
  if (!active) return;
  active = false;
  applyClass(false);
  exitNativeFullscreen();
  triggerResize();
  emit();
}

function toggle() {
  if (active) exit();
  else enter();
}

function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// 電腦版 ESC 鍵快速退出沉浸模式
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && active) {
    exit();
  }
});

// 僅在使用者透過系統手勢退出原生全螢幕時才同步退出（不影響 CSS 降級模式）
const onFsChange = () => {
  const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
  if (enteredNativeFs && !fsEl && active) {
    enteredNativeFs = false;
    active = false;
    applyClass(false);
    triggerResize();
    emit();
  }
};
document.addEventListener('fullscreenchange', onFsChange);
document.addEventListener('webkitfullscreenchange', onFsChange);

export const immersive = {
  isActive: () => active,
  enter,
  exit,
  toggle,
  subscribe
};
