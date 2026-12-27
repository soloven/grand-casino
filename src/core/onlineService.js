import { signInAnonymously } from 'firebase/auth';
import {
  ref,
  set,
  update,
  get,
  push,
  remove,
  onValue,
  onDisconnect,
  runTransaction,
  query,
  orderByChild,
  limitToLast
} from 'firebase/database';
import { auth, db, isFirebaseReady } from './firebase.js';
import { wallet } from './wallet.js';
import { audio } from './audio.js';
import { fx } from './fx.js';
import { pachinkoFX } from './pachinkoFX.js';
import { fmt, showToast } from './ui.js';

const PROFILE_KEY = 'grand_casino_profile_v1';
const TAB_KEY = 'gc_presence_tab_id';
const BASE_JACKPOT = 50000;

export const AVATAR_CHOICES = ['😎', '🥟', '🦊', '👑', '🐉', '🐱', '🍀', '🎲', '🐯', '💎', '🎰', '🌟'];

const RAND_PREFIX = ['夜市', '三峽', '九份', '澳門', '黃金', '逢甲', '台北', '高雄', '霓虹', '暴富'];
const RAND_SUFFIX = ['賭神', '雀聖', '財神', '大亨', '神手', '金餃', '千金', '發財', '小開', '至尊'];

export function generateRandomNickname() {
  const pre = RAND_PREFIX[Math.floor(Math.random() * RAND_PREFIX.length)];
  const suf = RAND_SUFFIX[Math.floor(Math.random() * RAND_SUFFIX.length)];
  const withNum = Math.random() < 0.65 ? String(10 + Math.floor(Math.random() * 89)) : '';
  return clampNickname(`${pre}${suf}${withNum}`);
}

function clampNickname(raw) {
  return Array.from(String(raw ?? '').trim()).slice(0, 12).join('');
}

function getTabId() {
  try {
    let tid = sessionStorage.getItem(TAB_KEY);
    if (!tid) {
      tid = Math.random().toString(36).slice(2, 10);
      sessionStorage.setItem(TAB_KEY, tid);
    }
    return tid;
  } catch {
    return Math.random().toString(36).slice(2, 10);
  }
}

function loadProfile() {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      const hasCustom = Boolean(p.hasCustomNickname ?? p.customized);
      return {
        nickname: clampNickname(p.nickname) || `賭神#${1000 + Math.floor(Math.random() * 8999)}`,
        avatar: AVATAR_CHOICES.includes(p.avatar) ? p.avatar : '😎',
        hasCustomNickname: hasCustom,
        customized: hasCustom,
        updatedAt: Number(p.updatedAt) || 0,
        marqueeHidden: Boolean(p.marqueeHidden)
      };
    }
  } catch {
    // 忽略儲存錯誤
  }
  const fresh = {
    nickname: `賭神#${1000 + Math.floor(Math.random() * 8999)}`,
    avatar: '😎',
    hasCustomNickname: false,
    customized: false,
    updatedAt: 0,
    marqueeHidden: false
  };
  saveProfile(fresh);
  return fresh;
}

function saveProfile(p) {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
    localStorage.setItem('hasCustomNickname', p.hasCustomNickname ? 'true' : 'false');
  } catch {
    // 忽略儲存錯誤
  }
}

const listeners = new Set();
const announceListeners = new Set();

let initialized = false;
let uid = null;
let status = 'offline'; // 'connecting' | 'online' | 'offline'
let onlineCount = 1;
let jackpotPool = BASE_JACKPOT;
let announcements = [];
let latestAnnouncementKey = '';
let profile = loadProfile();
let tabId = getTabId();
let presenceRef = null;
let walletSyncTimer = 0;
let jpCommitTimer = 0;
let pendingJackpotAdd = 0;
let lastBroadcastAt = Object.create(null);

function emit() {
  const snap = getState();
  listeners.forEach((fn) => {
    try { fn(snap); } catch {}
  });
}

function emitAnnouncement(item) {
  announceListeners.forEach((fn) => {
    try { fn(item); } catch {}
  });
}

function getState() {
  return {
    status,
    uid,
    onlineCount,
    jackpotPool,
    announcements,
    profile: { ...profile }
  };
}

function goOfflineGracefully() {
  status = 'offline';
  onlineCount = 1;
  emit();
}

async function performInitialUserSync() {
  if (!uid || !db) return;
  try {
    const userRef = ref(db, `users/${uid}`);
    const snap = await get(userRef);
    const localW = wallet.getState();
    if (snap.exists()) {
      const remote = snap.val() || {};
      const rUpd = Number(remote.updatedAt) || 0;
      const rBal = Number(remote.balance);
      if (Number.isFinite(rBal) && rUpd > (localW.updatedAt || 0)) {
        wallet.applyCloudSnapshot({
          balance: rBal,
          maxBalance: Number(remote.maxBalance) || rBal,
          updatedAt: rUpd
        });
      }
      if (remote.profile && typeof remote.profile === 'object') {
        const remoteUpd = Number(remote.profile.updatedAt) || 0;
        const remoteCustom = Boolean(remote.profile.hasCustomNickname ?? remote.profile.customized);
        const shouldAdoptRemote =
          (!profile.hasCustomNickname && (remoteCustom || remoteUpd > (profile.updatedAt || 0)))
          || (remoteCustom && remoteUpd > (profile.updatedAt || 0));
        if (shouldAdoptRemote) {
          const rName = clampNickname(remote.profile.nickname);
          if (rName) {
            profile = {
              ...profile,
              nickname: rName,
              avatar: AVATAR_CHOICES.includes(remote.profile.avatar) ? remote.profile.avatar : profile.avatar,
              hasCustomNickname: remoteCustom || profile.hasCustomNickname,
              customized: remoteCustom || profile.hasCustomNickname,
              updatedAt: remoteUpd
            };
            saveProfile(profile);
            emit();
          }
        }
      }
    }
    await flushWalletSync();
  } catch {
    goOfflineGracefully();
  }
}

function scheduleWalletSync() {
  if (status !== 'online' || !uid || !db) return;
  if (walletSyncTimer) return;
  walletSyncTimer = window.setTimeout(() => {
    walletSyncTimer = 0;
    flushWalletSync();
  }, 1500);
}

async function flushWalletSync() {
  if (walletSyncTimer) {
    window.clearTimeout(walletSyncTimer);
    walletSyncTimer = 0;
  }
  if (!uid || !db || status !== 'online') return;
  try {
    const w = wallet.getState();
    await update(ref(db, `users/${uid}`), {
      balance: w.balance,
      maxBalance: w.maxBalance,
      updatedAt: w.updatedAt || Date.now(),
      profile: {
        nickname: profile.nickname,
        avatar: profile.avatar,
        hasCustomNickname: Boolean(profile.hasCustomNickname),
        updatedAt: profile.updatedAt || Date.now()
      }
    });
  } catch {
    // 離線或權限受限時靜默降級
  }
}

function commitJackpotContribution() {
  if (jpCommitTimer) {
    window.clearTimeout(jpCommitTimer);
    jpCommitTimer = 0;
  }
  const add = pendingJackpotAdd;
  pendingJackpotAdd = 0;
  if (add <= 0) return;

  // 即使離線也先更新本地顯示，不阻塞體驗
  if (status !== 'online' || !db) {
    jackpotPool += add;
    emit();
    return;
  }
  runTransaction(ref(db, 'global/jackpotPool'), (cur) => {
    const base = Number.isFinite(cur) && cur >= BASE_JACKPOT ? cur : BASE_JACKPOT;
    return base + add;
  }).catch(() => {});
}

function contributeJackpot(wagerAmount) {
  const amt = Number(wagerAmount) || 0;
  if (amt <= 0) return;
  const cut = Math.max(1, Math.round(amt * 0.02));
  pendingJackpotAdd += cut;
  if (pendingJackpotAdd >= 10) {
    commitJackpotContribution();
  } else if (!jpCommitTimer) {
    jpCommitTimer = window.setTimeout(commitJackpotContribution, 1200);
  }
}

async function publishAnnouncement({ game = '娛樂城', amount = 0, text = '', isJackpot = false } = {}) {
  const amt = Math.round(Number(amount) || 0);
  if (!isJackpot && amt < 1000) return;
  const now = Date.now();
  if (!isJackpot && lastBroadcastAt[game] && now - lastBroadcastAt[game] < 1200) return;
  lastBroadcastAt[game] = now;

  const finalText = text || `🔥 恭喜【${profile.nickname}】在【${game}】大贏 +${fmt(amt)} 籌碼！`;
  const payload = {
    uid: uid || 'local',
    nickname: profile.nickname,
    avatar: profile.avatar,
    game,
    amount: amt,
    text: finalText,
    isJackpot: Boolean(isJackpot),
    ts: now
  };

  if (status !== 'online' || !db) {
    announcements = [...announcements.slice(-9), { id: `local_${now}`, ...payload }];
    emitAnnouncement(payload);
    emit();
    return;
  }

  try {
    await push(ref(db, 'announcements'), payload);
  } catch {
    // 靜默失敗避免控制台紅字
  }
}

async function tryClaimGlobalJackpot({ game = '娛樂城', chance = 0.25 } = {}) {
  if (Math.random() >= chance) return { won: false, prize: 0 };

  let prize = 0;
  if (status === 'online' && db) {
    try {
      const txRes = await runTransaction(ref(db, 'global/jackpotPool'), (cur) => {
        const pool = Number.isFinite(cur) && cur >= BASE_JACKPOT ? cur : BASE_JACKPOT;
        prize = Math.floor(pool * 0.5);
        return BASE_JACKPOT;
      });
      if (!txRes.committed || prize <= 0) return { won: false, prize: 0 };
    } catch {
      return { won: false, prize: 0 };
    }
  } else {
    prize = Math.floor(jackpotPool * 0.5);
    jackpotPool = BASE_JACKPOT;
    emit();
  }

  wallet.credit(prize, true);
  audio.burstAlertSlam();
  fx.goldenRain(65);
  pachinkoFX.playCutin({
    text: '💥 全服共池 JACKPOT!!',
    sub: `${game} 獨得 50% 獎池 +${fmt(prize)}`,
    tier: 'rainbow'
  });
  showToast(`💥 恭喜獨得全服共池彩金 +${fmt(prize)} 籌碼！`, 'gold');
  await flushWalletSync();
  await publishAnnouncement({
    game,
    amount: prize,
    isJackpot: true,
    text: `👑💥【特報】恭喜【${profile.nickname}】在【${game}】獨得全服共池 JACKPOT +${fmt(prize)} 籌碼！！`
  });
  return { won: true, prize };
}

function updateProfile({ nickname, avatar } = {}) {
  const rawName = clampNickname(nickname);
  if (!rawName) {
    return { ok: false, error: '請輸入暱稱' };
  }
  const cleanAvatar = AVATAR_CHOICES.includes(avatar) ? avatar : profile.avatar;
  const now = Date.now();
  profile = {
    ...profile,
    nickname: rawName,
    avatar: cleanAvatar,
    hasCustomNickname: true,
    customized: true,
    updatedAt: now
  };
  saveProfile(profile);
  if (status === 'online' && db && uid) {
    update(ref(db, `users/${uid}/profile`), {
      nickname: profile.nickname,
      avatar: profile.avatar,
      hasCustomNickname: true,
      updatedAt: now
    }).catch(() => {});
    if (presenceRef) {
      update(presenceRef, {
        nickname: profile.nickname,
        avatar: profile.avatar
      }).catch(() => {});
    }
    flushWalletSync();
  }
  emit();
  return { ok: true, profile: { ...profile } };
}

function toggleMarqueeHidden() {
  profile = { ...profile, marqueeHidden: !profile.marqueeHidden };
  saveProfile(profile);
  emit();
  return profile.marqueeHidden;
}

function subscribeLeaderboard(cb) {
  const buildFallback = () => {
    const w = wallet.getState();
    const me = {
      uid: uid || 'local',
      nickname: profile.nickname,
      avatar: profile.avatar,
      balance: w.balance,
      rank: 1
    };
    cb({ list: [me], myRank: 1, me, offline: true });
  };

  if (status !== 'online' || !db) {
    buildFallback();
    const unsubW = wallet.subscribe(() => buildFallback());
    const unsubP = () => listeners.delete(buildFallback);
    listeners.add(buildFallback);
    return () => { unsubW(); unsubP(); };
  }

  let lastRows = null;
  const emitRows = (rows) => {
    const w = wallet.getState();
    const patched = rows.map((r) => (
      r.uid === uid
        ? { ...r, nickname: profile.nickname, avatar: profile.avatar }
        : r
    ));
    patched.sort((a, b) => b.balance - a.balance);
    const list = patched.map((r, i) => ({ ...r, rank: i + 1 }));
    const myIdx = list.findIndex((r) => r.uid === uid);
    const me = myIdx >= 0
      ? list[myIdx]
      : { uid: uid || 'local', nickname: profile.nickname, avatar: profile.avatar, balance: w.balance, rank: '20+' };
    cb({ list, myRank: me.rank, me, offline: false });
  };
  const onProfileChange = () => {
    if (lastRows) emitRows(lastRows);
  };
  listeners.add(onProfileChange);

  try {
    const q = query(ref(db, 'users'), orderByChild('balance'), limitToLast(20));
    const unsub = onValue(q, (snap) => {
      const raw = snap.val() || {};
      lastRows = Object.entries(raw).map(([id, data]) => ({
        uid: id,
        nickname: clampNickname(data?.profile?.nickname || '神秘賭客') || '神秘賭客',
        avatar: AVATAR_CHOICES.includes(data?.profile?.avatar) ? data.profile.avatar : '😎',
        balance: Number.isFinite(data?.balance) ? Math.floor(data.balance) : 0
      }));
      emitRows(lastRows);
    }, () => buildFallback());
    return () => {
      listeners.delete(onProfileChange);
      unsub();
    };
  } catch {
    listeners.delete(onProfileChange);
    buildFallback();
    return () => {};
  }
}

async function init() {
  if (initialized) return;
  initialized = true;

  // 監聽跨視窗（主廳 ↔ ?view=monopoly25d）個人檔案即時同步
  window.addEventListener('storage', (e) => {
    if (e.key === PROFILE_KEY && e.newValue) {
      profile = loadProfile();
      emit();
    }
  });

  // 監聽錢包變動（1.5 秒節流寫入雲端）與押注 2% 共池提撥
  wallet.subscribe((_snap, meta) => {
    if (!meta?.fromCloud && !meta?.sandbox) scheduleWalletSync();
  });
  wallet.onDebit((amt) => contributeJackpot(amt));

  window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushWalletSync();
      commitJackpotContribution();
    }
  });
  window.addEventListener('pagehide', () => {
    flushWalletSync();
    commitJackpotContribution();
    if (presenceRef && status === 'online') {
      try { remove(presenceRef).catch(() => {}); } catch {}
    }
  });

  if (!isFirebaseReady || !auth || !db) {
    goOfflineGracefully();
    return;
  }

  status = 'connecting';
  emit();

  try {
    const cred = await signInAnonymously(auth);
    uid = cred.user?.uid || null;
    if (!uid) {
      goOfflineGracefully();
      return;
    }

    // 初始化 / 監聽連線狀態與 Presence
    onValue(ref(db, '.info/connected'), (snap) => {
      const connected = Boolean(snap.val());
      if (connected) {
        status = 'online';
        presenceRef = ref(db, `presence/${uid}_${tabId}`);
        onDisconnect(presenceRef).remove().catch(() => {});
        set(presenceRef, {
          uid,
          nickname: profile.nickname,
          avatar: profile.avatar,
          ts: Date.now()
        }).catch(() => {});
        performInitialUserSync();
        emit();
      } else {
        goOfflineGracefully();
      }
    }, () => goOfflineGracefully());

    // 監聽全服線上人數
    onValue(ref(db, 'presence'), (snap) => {
      const val = snap.val();
      onlineCount = val ? Math.max(1, Object.keys(val).length) : 1;
      emit();
    }, () => {});

    // 確保並監聽全服共池彩金
    const jpRef = ref(db, 'global/jackpotPool');
    runTransaction(jpRef, (cur) => (Number.isFinite(cur) && cur >= BASE_JACKPOT ? cur : BASE_JACKPOT)).catch(() => {});
    onValue(jpRef, (snap) => {
      const val = snap.val();
      if (Number.isFinite(val) && val >= 0) {
        jackpotPool = Math.floor(val);
        emit();
      }
    }, () => {});

    // 監聽最新 10 筆全服大獎跑馬燈
    const annQ = query(ref(db, 'announcements'), limitToLast(10));
    let firstLoad = true;
    onValue(annQ, (snap) => {
      const val = snap.val() || {};
      const list = Object.entries(val)
        .map(([id, data]) => ({ id, ...data }))
        .sort((a, b) => (a.ts || 0) - (b.ts || 0));
      announcements = list;
      const newest = list[list.length - 1];
      if (newest && newest.id !== latestAnnouncementKey) {
        latestAnnouncementKey = newest.id;
        if (!firstLoad) {
          emitAnnouncement(newest);
          audio.marqueeChime();
        }
      }
      firstLoad = false;
      emit();
    }, () => {});
  } catch {
    goOfflineGracefully();
  }
}

export const onlineService = {
  init,
  getState,
  getProfile: () => ({ ...profile }),
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  onAnnouncement(fn) {
    announceListeners.add(fn);
    return () => announceListeners.delete(fn);
  },
  updateProfile,
  toggleMarqueeHidden,
  flushWalletSync,
  contributeJackpot,
  publishAnnouncement,
  tryClaimGlobalJackpot,
  subscribeLeaderboard
};
