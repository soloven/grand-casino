// PWA 安裝提示與 Service Worker 安全註冊模組

let deferredInstallPrompt = null;
let initialized = false;

export function canInstallPwa() {
  return Boolean(deferredInstallPrompt);
}

export async function promptPwaInstall() {
  if (!deferredInstallPrompt) return false;
  const evt = deferredInstallPrompt;
  deferredInstallPrompt = null;
  try {
    await evt.prompt();
    const res = await evt.userChoice;
    return res?.outcome === 'accepted';
  } catch {
    return false;
  }
}

export function initPwa() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
  });

  if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
    const register = () => {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
    };
    if (document.readyState === 'complete') {
      register();
    } else {
      window.addEventListener('load', register, { once: true });
    }
  }
}
