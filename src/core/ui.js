export function fmt(n) {
  return Math.floor(Number(n) || 0).toLocaleString('en-US');
}

export function createTimers() {
  const timeouts = new Set();
  const rafs = new Set();

  return {
    setTimeout(fn, ms) {
      const id = window.setTimeout(() => {
        timeouts.delete(id);
        fn();
      }, ms);
      timeouts.add(id);
      return id;
    },
    clearTimeout(id) {
      window.clearTimeout(id);
      timeouts.delete(id);
    },
    raf(fn) {
      const id = window.requestAnimationFrame((ts) => {
        rafs.delete(id);
        fn(ts);
      });
      rafs.add(id);
      return id;
    },
    cancelRaf(id) {
      window.cancelAnimationFrame(id);
      rafs.delete(id);
    },
    clearAll() {
      for (const id of timeouts) window.clearTimeout(id);
      for (const id of rafs) window.cancelAnimationFrame(id);
      timeouts.clear();
      rafs.clear();
    }
  };
}

let toastContainer = null;

export function showToast(msg, type = 'info') {
  if (!toastContainer) {
    toastContainer = document.querySelector('#toast-layer');
  }
  if (!toastContainer) return;

  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = msg;
  toastContainer.appendChild(el);

  while (toastContainer.children.length > 2) {
    toastContainer.firstElementChild?.remove();
  }

  window.setTimeout(() => {
    el.classList.add('toast-out');
    window.setTimeout(() => el.remove(), 260);
  }, 2500);
}

export function setToastContainer(el) {
  toastContainer = el;
}
