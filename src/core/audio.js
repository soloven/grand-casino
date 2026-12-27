import { wallet } from './wallet.js';

let ctx = null;
let unlocked = false;
let lastClinkAt = 0;

function getCtx() {
  if (wallet.getState().muted) return null;
  if (!ctx) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      ctx = new AudioCtx();
    } catch {
      return null;
    }
  }
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

function unlockAudio() {
  if (unlocked && ctx && ctx.state === 'running') return;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return;
  if (!ctx) {
    try {
      ctx = new AudioCtx();
    } catch {
      return;
    }
  }
  if (ctx.state === 'suspended') {
    ctx.resume().then(() => {
      unlocked = true;
    }).catch(() => {});
  } else {
    unlocked = true;
  }
  // 播放極短靜音緩衝以喚醒 iOS Safari
  try {
    const buffer = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    src.start(0);
  } catch {
    // 忽略
  }
}

export function initAudioUnlock() {
  const onPointerDown = () => unlockAudio();
  const onPointerCancel = () => {};
  window.addEventListener('pointerdown', onPointerDown, { passive: true });
  window.addEventListener('pointercancel', onPointerCancel, { passive: true });
  return () => {
    window.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointercancel', onPointerCancel);
  };
}

export function vibrate(pattern = 15) {
  if (wallet.getState().muted) return;
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // 部分瀏覽器不支援震動 API
  }
}

function tone({
  freq = 440,
  endFreq = null,
  dur = 0.08,
  type = 'triangle',
  gain = 0.12,
  delay = 0
}) {
  const ac = getCtx();
  if (!ac) return;
  const t = ac.currentTime + delay;
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (endFreq !== null) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + dur);
  }
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g);
  g.connect(ac.destination);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

function noiseBurst({ dur = 0.06, gain = 0.08, delay = 0, cutoff = 1800 }) {
  const ac = getCtx();
  if (!ac) return;
  const t = ac.currentTime + delay;
  const length = Math.max(1, Math.floor(ac.sampleRate * dur));
  const buffer = ac.createBuffer(1, length, ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) {
    data[i] = (Math.random() * 2 - 1) * (1 - i / length);
  }
  const src = ac.createBufferSource();
  src.buffer = buffer;
  const filter = ac.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(cutoff, t);
  const g = ac.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(filter);
  filter.connect(g);
  g.connect(ac.destination);
  src.start(t);
}

export const audio = {
  vibrate,
  unlock: unlockAudio,
  btn() {
    tone({ freq: 520, endFreq: 680, dur: 0.05, type: 'sine', gain: 0.08 });
    vibrate(8);
  },
  chip() {
    tone({ freq: 1320, endFreq: 1980, dur: 0.045, type: 'triangle', gain: 0.09 });
    tone({ freq: 1850, dur: 0.04, type: 'sine', gain: 0.05, delay: 0.025 });
    vibrate(10);
  },
  reelTick() {
    tone({ freq: 300 + Math.random() * 90, dur: 0.025, type: 'square', gain: 0.03 });
  },
  reelStop(col = 0) {
    const base = 180 + col * 42;
    tone({ freq: base, endFreq: base * 0.55, dur: 0.09, type: 'triangle', gain: 0.14 });
    noiseBurst({ dur: 0.035, gain: 0.06, cutoff: 900 });
    vibrate(14);
  },
  leverPull() {
    // 金屬拉桿往下壓的機械咔嚓聲＋彈簧回彈
    noiseBurst({ dur: 0.06, gain: 0.16, cutoff: 1400 });
    tone({ freq: 280, endFreq: 110, dur: 0.075, type: 'sawtooth', gain: 0.14 });
    tone({ freq: 520, endFreq: 860, dur: 0.06, type: 'triangle', gain: 0.09, delay: 0.08 });
    noiseBurst({ dur: 0.04, gain: 0.11, delay: 0.085, cutoff: 2600 });
    vibrate(22);
  },
  mechStop(col = 0) {
    // 機械滾輪急煞卡榫「喀！」聲
    const base = 210 + col * 48;
    noiseBurst({ dur: 0.045, gain: 0.18, cutoff: 1150 });
    tone({ freq: base, endFreq: 72, dur: 0.08, type: 'square', gain: 0.12 });
    tone({ freq: base * 2.1, endFreq: base * 1.4, dur: 0.04, type: 'triangle', gain: 0.08, delay: 0.01 });
    vibrate(16);
  },
  maryTick(pitchIdx = 0) {
    const notes = [523.25, 587.33, 659.25, 698.46, 783.99, 880, 987.77, 1046.5];
    const f = notes[Math.abs(pitchIdx) % notes.length];
    tone({ freq: f, dur: 0.042, type: 'square', gain: 0.055 });
  },
  maryLuck() {
    const seq = [523, 659, 784, 1046, 784, 1046, 1318];
    seq.forEach((f, i) => {
      tone({ freq: f, dur: 0.09, type: 'square', gain: 0.08, delay: i * 0.065 });
    });
    vibrate([25, 35, 25, 35, 60]);
  },
  cardDeal() {
    noiseBurst({ dur: 0.055, gain: 0.11, cutoff: 2600 });
    tone({ freq: 240, endFreq: 110, dur: 0.05, type: 'sine', gain: 0.04 });
    vibrate(8);
  },
  cardFlip() {
    noiseBurst({ dur: 0.065, gain: 0.12, cutoff: 3400 });
    tone({ freq: 420, endFreq: 760, dur: 0.06, type: 'triangle', gain: 0.06 });
  },
  mahjongTile() {
    noiseBurst({ dur: 0.04, gain: 0.12, cutoff: 3200 });
    tone({ freq: 920, endFreq: 480, dur: 0.045, type: 'triangle', gain: 0.09 });
    vibrate(10);
  },
  mahjongAction() {
    tone({ freq: 392, dur: 0.08, type: 'triangle', gain: 0.13 });
    tone({ freq: 587, dur: 0.14, type: 'triangle', gain: 0.13, delay: 0.06 });
    vibrate([18, 25, 25]);
  },
  diceRoll() {
    for (let i = 0; i < 4; i += 1) {
      noiseBurst({ dur: 0.035, gain: 0.09, delay: i * 0.055, cutoff: 1400 + i * 250 });
      tone({ freq: 260 + Math.random() * 200, dur: 0.03, type: 'triangle', gain: 0.05, delay: i * 0.055 });
    }
    vibrate(18);
  },
  stepHop() {
    tone({ freq: 360, endFreq: 540, dur: 0.065, type: 'sine', gain: 0.08 });
  },
  hit() {
    noiseBurst({ dur: 0.09, gain: 0.14, cutoff: 750 });
    tone({ freq: 180, endFreq: 58, dur: 0.14, type: 'sawtooth', gain: 0.14 });
    vibrate(28);
  },
  crit() {
    noiseBurst({ dur: 0.13, gain: 0.18, cutoff: 1100 });
    tone({ freq: 280, endFreq: 65, dur: 0.18, type: 'sawtooth', gain: 0.18 });
    tone({ freq: 880, endFreq: 1320, dur: 0.14, type: 'square', gain: 0.08, delay: 0.03 });
    vibrate([35, 30, 55]);
  },
  shield() {
    tone({ freq: 340, endFreq: 680, dur: 0.14, type: 'triangle', gain: 0.11 });
    tone({ freq: 680, endFreq: 880, dur: 0.12, type: 'sine', gain: 0.07, delay: 0.08 });
    vibrate(18);
  },
  heal() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => {
      tone({ freq: f, dur: 0.12, type: 'sine', gain: 0.09, delay: i * 0.06 });
    });
    vibrate(16);
  },
  win() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => {
      tone({ freq: f, dur: 0.14, type: 'triangle', gain: 0.12, delay: i * 0.075 });
    });
    vibrate([20, 30, 35]);
  },
  bigWin() {
    const notes = [523.25, 659.25, 783.99, 1046.5, 987.77, 1046.5, 1318.5];
    notes.forEach((f, i) => {
      tone({ freq: f, dur: 0.16, type: i % 2 === 0 ? 'triangle' : 'square', gain: 0.1, delay: i * 0.085 });
    });
    vibrate([30, 35, 30, 35, 75]);
  },
  lose() {
    const notes = [392, 349.23, 311.13, 261.63];
    notes.forEach((f, i) => {
      tone({ freq: f, dur: 0.16, type: 'triangle', gain: 0.1, delay: i * 0.09 });
    });
    vibrate([35, 45, 50]);
  },

  // ========== 日式柏青哥／柏青嫂靈魂音效 ==========

  kyuin() {
    // 經典「キュイン！」高頻清脆金屬閃鳴聲
    const ac = getCtx();
    if (!ac) return;
    const now = ac.currentTime;
    const makeSweep = (f0, f1, dur, delay, gain, type = 'sine') => {
      const osc = ac.createOscillator();
      const g = ac.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(f0, now + delay);
      osc.frequency.exponentialRampToValueAtTime(f1, now + delay + dur * 0.45);
      osc.frequency.exponentialRampToValueAtTime(f1 * 1.12, now + delay + dur);
      g.gain.setValueAtTime(0.0001, now + delay);
      g.gain.linearRampToValueAtTime(gain, now + delay + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, now + delay + dur);
      osc.connect(g);
      g.connect(ac.destination);
      osc.start(now + delay);
      osc.stop(now + delay + dur + 0.03);
    };
    makeSweep(1400, 3200, 0.28, 0, 0.12, 'triangle');
    makeSweep(2100, 4400, 0.34, 0.02, 0.08, 'sine');
    makeSweep(1050, 2637, 0.42, 0.09, 0.1, 'sine');
    tone({ freq: 2637, dur: 0.45, type: 'sine', gain: 0.09, delay: 0.12 });
    tone({ freq: 3520, dur: 0.38, type: 'triangle', gain: 0.06, delay: 0.14 });
    vibrate([20, 20, 50]);
  },

  patoSiren(cycles = 2) {
    // 帕托燈紅光旋轉警報音（640Hz ↔ 1280Hz）
    const timers = new Set();
    let stopped = false;
    const activeOscs = [];

    const ac = getCtx();
    if (ac) {
      const oneCycle = 0.56;
      const totalDur = oneCycle * Math.max(1, cycles);
      const start = ac.currentTime;
      const osc = ac.createOscillator();
      const g = ac.createGain();
      osc.type = 'sawtooth';

      const filter = ac.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2200, start);

      osc.frequency.setValueAtTime(640, start);
      for (let i = 0; i < cycles; i += 1) {
        const t = start + i * oneCycle;
        osc.frequency.linearRampToValueAtTime(1280, t + oneCycle * 0.5);
        osc.frequency.linearRampToValueAtTime(640, t + oneCycle);
      }

      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(0.085, start + 0.03);
      g.gain.setValueAtTime(0.085, start + totalDur - 0.06);
      g.gain.exponentialRampToValueAtTime(0.0001, start + totalDur);

      osc.connect(filter);
      filter.connect(g);
      g.connect(ac.destination);
      osc.start(start);
      osc.stop(start + totalDur + 0.04);
      activeOscs.push(osc);
    }

    const vibeId = window.setTimeout(() => {
      if (!stopped) vibrate([50, 40, 50, 40, 80]);
      timers.delete(vibeId);
    }, 10);
    timers.add(vibeId);

    return {
      stop() {
        stopped = true;
        for (const id of timers) window.clearTimeout(id);
        timers.clear();
        for (const osc of activeOscs) {
          try {
            osc.stop();
          } catch {
            // 已結束
          }
        }
      }
    };
  },

  heartbeat(strength = 1) {
    const s = Math.min(1.6, Math.max(0.6, strength));
    // 雙拍「咚-咚」心跳重低音
    tone({ freq: 92 * s, endFreq: 38, dur: 0.14, type: 'sine', gain: 0.22 });
    tone({ freq: 72 * s, endFreq: 34, dur: 0.12, type: 'triangle', gain: 0.12, delay: 0.01 });
    tone({ freq: 86 * s, endFreq: 36, dur: 0.12, type: 'sine', gain: 0.16, delay: 0.14 });
    vibrate([22, 55, 16]);
  },

  playHeartbeatRamp(beats = 5, speedFactor = 1) {
    let stopped = false;
    const timers = new Set();
    let idx = 0;

    const schedule = () => {
      if (stopped || idx >= beats) return;
      const ratio = idx / Math.max(1, beats - 1);
      audio.heartbeat(0.9 + ratio * 0.45);
      idx += 1;
      const gap = Math.max(160, Math.round((560 - ratio * 280) * speedFactor));
      const id = window.setTimeout(() => {
        timers.delete(id);
        schedule();
      }, gap);
      timers.add(id);
    };
    schedule();

    return {
      stop() {
        stopped = true;
        for (const id of timers) window.clearTimeout(id);
        timers.clear();
      }
    };
  },

  cutinSlash() {
    noiseBurst({ dur: 0.14, gain: 0.16, cutoff: 3400 });
    tone({ freq: 1800, endFreq: 260, dur: 0.18, type: 'sawtooth', gain: 0.1 });
    tone({ freq: 220, endFreq: 68, dur: 0.26, type: 'sawtooth', gain: 0.16, delay: 0.04 });
    tone({ freq: 523.25, dur: 0.28, type: 'triangle', gain: 0.09, delay: 0.05 });
    tone({ freq: 783.99, dur: 0.32, type: 'triangle', gain: 0.08, delay: 0.07 });
    vibrate([25, 20, 45]);
  },

  glassShatter() {
    noiseBurst({ dur: 0.18, gain: 0.2, cutoff: 4800 });
    noiseBurst({ dur: 0.22, gain: 0.15, delay: 0.03, cutoff: 6200 });
    for (let i = 0; i < 6; i += 1) {
      tone({
        freq: 2000 + Math.random() * 2600,
        endFreq: 900 + Math.random() * 800,
        dur: 0.09 + Math.random() * 0.08,
        type: 'triangle',
        gain: 0.06,
        delay: i * 0.025
      });
    }
    vibrate([45, 25, 65]);
  },

  yakumonoSlam() {
    // 役物重擊轟鳴 + 金屬撞擊 + 碎屏脆響
    tone({ freq: 135, endFreq: 28, dur: 0.42, type: 'sawtooth', gain: 0.24 });
    tone({ freq: 95, endFreq: 26, dur: 0.46, type: 'sine', gain: 0.28 });
    noiseBurst({ dur: 0.22, gain: 0.22, cutoff: 620 });
    // 金屬合體三和弦
    [523.25, 659.25, 1046.5].forEach((f, i) => {
      tone({ freq: f, dur: 0.34, type: 'square', gain: 0.06, delay: 0.04 + i * 0.015 });
    });
    // 碎裂高音餘韻
    noiseBurst({ dur: 0.16, gain: 0.14, delay: 0.05, cutoff: 4600 });
    vibrate([80, 40, 150]);
  },

  coinCascade(durationMs = 1400) {
    let stopped = false;
    const timers = new Set();
    const endAt = performance.now() + durationMs;

    const drip = () => {
      if (stopped || performance.now() >= endAt) return;
      const base = 1800 + Math.random() * 1600;
      tone({ freq: base, endFreq: base * 1.18, dur: 0.055, type: 'sine', gain: 0.055 });
      if (Math.random() < 0.6) {
        tone({ freq: base * 1.5, dur: 0.04, type: 'triangle', gain: 0.035, delay: 0.018 });
      }
      const next = 48 + Math.random() * 56;
      const id = window.setTimeout(() => {
        timers.delete(id);
        drip();
      }, next);
      timers.add(id);
    };
    drip();

    return {
      stop() {
        stopped = true;
        for (const id of timers) window.clearTimeout(id);
        timers.clear();
      }
    };
  },

  blackoutShock() {
    // 撕裂閃電 + 重低音落雷 + 逆轉確定 Kyuin
    noiseBurst({ dur: 0.24, gain: 0.24, cutoff: 2800 });
    tone({ freq: 240, endFreq: 32, dur: 0.55, type: 'sawtooth', gain: 0.26 });
    tone({ freq: 110, endFreq: 24, dur: 0.6, type: 'sine', gain: 0.26 });
    const id = window.setTimeout(() => audio.kyuin(), 180);
    return { stop() { window.clearTimeout(id); } };
  },

  feverMelody() {
    // 高亢節奏感 8-bit/電子 RUSH 狂熱旋律
    const lead = [
      { f: 523.25, d: 0.09 },
      { f: 659.25, d: 0.09 },
      { f: 783.99, d: 0.09 },
      { f: 1046.5, d: 0.14 },
      { f: 783.99, d: 0.08 },
      { f: 1046.5, d: 0.12 },
      { f: 1174.66, d: 0.11 },
      { f: 1318.51, d: 0.28 }
    ];
    let t = 0;
    lead.forEach((n, idx) => {
      tone({ freq: n.f, dur: n.d * 1.1, type: 'square', gain: 0.065, delay: t });
      if (idx % 2 === 0) {
        tone({ freq: n.f * 0.25, dur: n.d * 1.5, type: 'sawtooth', gain: 0.08, delay: t });
      }
      t += n.d + 0.025;
    });
    vibrate([25, 25, 25, 25, 70]);
  },

  // ========== 正宗日式柏青哥鋼珠音效 ==========

  ballClink() {
    const nowMs = performance.now();
    if (nowMs - lastClinkAt < 48) return;
    lastClinkAt = nowMs;
    const f = 2200 + Math.random() * 1400;
    tone({ freq: f, endFreq: f * 0.85, dur: 0.032, type: 'sine', gain: 0.038 });
  },

  ballPocket() {
    tone({ freq: 880, dur: 0.075, type: 'triangle', gain: 0.1 });
    tone({ freq: 1320, dur: 0.11, type: 'sine', gain: 0.09, delay: 0.05 });
    vibrate(14);
  },

  ballAttacker() {
    const f = 1480 + Math.random() * 240;
    tone({ freq: f, endFreq: f * 1.32, dur: 0.055, type: 'square', gain: 0.055 });
  },

  pachinkoAlert() {
    [0, 0.22].forEach((d) => {
      tone({ freq: 920, endFreq: 1480, dur: 0.14, type: 'sawtooth', gain: 0.1, delay: d });
      tone({ freq: 1480, endFreq: 860, dur: 0.12, type: 'square', gain: 0.06, delay: d + 0.09 });
    });
    vibrate([40, 30, 60]);
  },

  pushImpact() {
    noiseBurst({ dur: 0.16, gain: 0.22, cutoff: 820 });
    tone({ freq: 150, endFreq: 34, dur: 0.34, type: 'sawtooth', gain: 0.24 });
    tone({ freq: 620, endFreq: 190, dur: 0.18, type: 'square', gain: 0.09, delay: 0.02 });
    vibrate([45, 25, 95]);
  },

  rushBeat() {
    const notes = [587.33, 739.99, 880, 1174.66, 987.77, 1174.66, 1479.98];
    notes.forEach((f, i) => {
      tone({ freq: f, dur: 0.095, type: i % 2 === 0 ? 'square' : 'sawtooth', gain: 0.058, delay: i * 0.075 });
    });
    vibrate([22, 22, 22, 48]);
  },

  cashRegister() {
    noiseBurst({ dur: 0.07, gain: 0.14, cutoff: 3600 });
    tone({ freq: 1046.5, dur: 0.1, type: 'triangle', gain: 0.12, delay: 0.04 });
    tone({ freq: 1567.98, dur: 0.22, type: 'sine', gain: 0.14, delay: 0.11 });
    vibrate([20, 20, 40]);
  },

  // ========== 日式狂噴推幣機音效 ==========

  coinDrop() {
    const nowMs = performance.now();
    if (nowMs - lastClinkAt < 45) return;
    lastClinkAt = nowMs;
    const base = 1950 + Math.random() * 1100;
    tone({ freq: base, endFreq: base * 1.12, dur: 0.048, type: 'sine', gain: 0.048 });
    tone({ freq: base * 1.5, dur: 0.03, type: 'triangle', gain: 0.025, delay: 0.01 });
  },

  coinSpill() {
    for (let i = 0; i < 6; i += 1) {
      const f = 1750 + Math.random() * 1650;
      tone({ freq: f, endFreq: f * 1.16, dur: 0.055, type: 'sine', gain: 0.055, delay: i * 0.032 });
    }
    noiseBurst({ dur: 0.09, gain: 0.06, cutoff: 4200 });
    vibrate([12, 18, 12]);
  },

  rouletteTick(pitchIdx = 0) {
    const freqs = [660, 740, 830, 880, 987, 1046, 1175, 1318];
    const f = freqs[Math.abs(pitchIdx) % freqs.length];
    tone({ freq: f, endFreq: f * 0.72, dur: 0.045, type: 'square', gain: 0.055 });
    noiseBurst({ dur: 0.02, gain: 0.05, cutoff: 2900 });
  },

  drumRoll() {
    for (let i = 0; i < 10; i += 1) {
      const d = i * 0.065;
      noiseBurst({ dur: 0.035, gain: 0.08 + i * 0.005, delay: d, cutoff: 900 + i * 90 });
      tone({ freq: 130 + i * 8, endFreq: 85, dur: 0.05, type: 'triangle', gain: 0.07, delay: d });
    }
    vibrate([15, 25, 15, 25, 30]);
  },

  homeRun() {
    // 清脆揮棒擊球聲 + 歡呼上行旋律
    noiseBurst({ dur: 0.055, gain: 0.2, cutoff: 2400 });
    tone({ freq: 420, endFreq: 180, dur: 0.07, type: 'triangle', gain: 0.16 });
    const fanfare = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    fanfare.forEach((f, i) => {
      tone({ freq: f, dur: 0.13, type: 'square', gain: 0.065, delay: 0.07 + i * 0.07 });
    });
    vibrate([25, 25, 55]);
  },

  palmScan() {
    // 未來感掌紋光束掃描 + 認證通過雙音
    tone({ freq: 520, endFreq: 1480, dur: 0.55, type: 'sine', gain: 0.075 });
    tone({ freq: 260, endFreq: 740, dur: 0.55, type: 'triangle', gain: 0.045 });
    tone({ freq: 1046.5, dur: 0.12, type: 'triangle', gain: 0.12, delay: 0.65 });
    tone({ freq: 1567.98, dur: 0.22, type: 'sine', gain: 0.12, delay: 0.78 });
    vibrate([20, 40, 20, 30, 50]);
  },

  comedyFail() {
    // 滑稽落空「哇哇哇～噗！」音效
    const slides = [
      { f0: 392, f1: 350, d: 0.2 },
      { f0: 370, f1: 330, d: 0.2 },
      { f0: 349, f1: 311, d: 0.2 },
      { f0: 330, f1: 165, d: 0.42 }
    ];
    slides.forEach((s, i) => {
      tone({ freq: s.f0, endFreq: s.f1, dur: s.d, type: 'sawtooth', gain: 0.095, delay: i * 0.19 });
    });
    vibrate([40, 40, 90]);
  },

  // ========== 推幣機 × 大富翁雙向連動音效 ==========

  trainStep(stepIdx = 0) {
    const scale = [587.33, 659.25, 783.99, 880, 1046.5];
    const f = scale[Math.abs(stepIdx) % scale.length];
    tone({ freq: f, endFreq: f * 1.06, dur: 0.055, type: 'triangle', gain: 0.085 });
    tone({ freq: f * 1.5, dur: 0.03, type: 'sine', gain: 0.035, delay: 0.02 });
  },

  destinationFanfare() {
    const seq = [
      { f: 523.25, d: 0.11, t: 0 },
      { f: 659.25, d: 0.11, t: 0.09 },
      { f: 783.99, d: 0.11, t: 0.18 },
      { f: 1046.5, d: 0.2, t: 0.27 },
      { f: 987.77, d: 0.09, t: 0.44 },
      { f: 1046.5, d: 0.34, t: 0.54 }
    ];
    seq.forEach((n) => {
      tone({ freq: n.f, dur: n.d, type: 'triangle', gain: 0.12, delay: n.t });
      tone({ freq: n.f * 0.5, dur: n.d, type: 'square', gain: 0.045, delay: n.t });
    });
    vibrate([30, 25, 30, 25, 90]);
  },

  povertyHaunt() {
    // 淘氣窮神陰森下行音效
    tone({ freq: 440, endFreq: 210, dur: 0.26, type: 'sine', gain: 0.11 });
    tone({ freq: 392, endFreq: 175, dur: 0.3, type: 'triangle', gain: 0.08, delay: 0.16 });
    vibrate([30, 30, 50]);
  },

  godBanish() {
    // 財神大球轟飛窮神：上揚光束 + 清脆金鈴
    tone({ freq: 320, endFreq: 1280, dur: 0.28, type: 'sawtooth', gain: 0.1 });
    [1046.5, 1318.51, 1567.98, 2093].forEach((f, i) => {
      tone({ freq: f, dur: 0.18, type: 'triangle', gain: 0.09, delay: 0.1 + i * 0.055 });
    });
    vibrate([25, 20, 65]);
  },

  // ========== 台灣彈珠賓果禮品台音效 ==========

  plungerStretch(ratio = 0.5) {
    // 彈簧拉桿拉伸喀啦聲
    const r = Math.min(1, Math.max(0, ratio));
    const f = 180 + r * 420;
    noiseBurst({ dur: 0.022, gain: 0.06, cutoff: 1400 + r * 1200 });
    tone({ freq: f, endFreq: f * 1.15, dur: 0.032, type: 'triangle', gain: 0.055 });
  },

  plungerRelease(power = 0.7) {
    // 彈簧回彈擊發鋼珠聲
    const p = Math.min(1, Math.max(0.25, power));
    noiseBurst({ dur: 0.06, gain: 0.15 * p + 0.05, cutoff: 1900 });
    tone({ freq: 160 + p * 160, endFreq: 520 + p * 440, dur: 0.095, type: 'sawtooth', gain: 0.1 });
    tone({ freq: 680 + p * 380, endFreq: 1320, dur: 0.06, type: 'sine', gain: 0.08, delay: 0.025 });
    vibrate(Math.round(14 + p * 22));
  },

  pinballHole(special = 'score') {
    if (special === 'rainbow') {
      const notes = [659.25, 783.99, 987.77, 1318.51, 1567.98];
      notes.forEach((f, i) => {
        tone({ freq: f, dur: 0.12, type: 'triangle', gain: 0.1, delay: i * 0.045 });
      });
      vibrate([22, 18, 45]);
      return;
    }
    if (special === 'gift' || special === 'mult' || special === 'bonus') {
      tone({ freq: 783.99, dur: 0.08, type: 'triangle', gain: 0.1 });
      tone({ freq: 1046.5, dur: 0.1, type: 'sine', gain: 0.1, delay: 0.045 });
      tone({ freq: 1318.51, dur: 0.14, type: 'triangle', gain: 0.09, delay: 0.09 });
      vibrate([16, 16, 26]);
      return;
    }
    // 一般進洞叮咚和弦
    tone({ freq: 659.25, dur: 0.07, type: 'triangle', gain: 0.09 });
    tone({ freq: 987.77, dur: 0.11, type: 'sine', gain: 0.085, delay: 0.04 });
    vibrate(14);
  },

  maryBellRing() {
    // 懷舊台式小瑪莉連鈴中獎聲
    const seq = [1046.5, 1318.51, 1567.98, 1318.51, 1567.98, 2093];
    seq.forEach((f, i) => {
      tone({ freq: f, dur: 0.09, type: 'square', gain: 0.06, delay: i * 0.055 });
      tone({ freq: f * 0.5, dur: 0.08, type: 'triangle', gain: 0.05, delay: i * 0.055 });
    });
    vibrate([20, 20, 35]);
  },

  giftDropFanfare() {
    // 禮品斷線掉落慶祝號角
    const notes = [
      { f: 523.25, d: 0.1, t: 0 },
      { f: 659.25, d: 0.1, t: 0.08 },
      { f: 783.99, d: 0.1, t: 0.16 },
      { f: 1046.5, d: 0.22, t: 0.24 },
      { f: 783.99, d: 0.09, t: 0.42 },
      { f: 1046.5, d: 0.1, t: 0.5 },
      { f: 1318.51, d: 0.36, t: 0.58 }
    ];
    notes.forEach((n) => {
      tone({ freq: n.f, dur: n.d, type: 'triangle', gain: 0.12, delay: n.t });
      tone({ freq: n.f * 0.5, dur: n.d, type: 'sawtooth', gain: 0.04, delay: n.t });
    });
    noiseBurst({ dur: 0.18, gain: 0.09, delay: 0.55, cutoff: 3800 });
    vibrate([35, 25, 35, 25, 85]);
  },

  // ========== 推幣機狂撒 / 倒整桶多枚放幣音效 ==========

  coinFanDrop(count = 5) {
    // ×5 / ×10 快速連續遞增音高的金屬彈落和弦
    const isTen = count >= 8;
    const notes = isTen
      ? [1174.66, 1318.51, 1479.98, 1567.98, 1760, 1975.53, 2093, 2349.32]
      : [1318.51, 1479.98, 1661.22, 1864.66, 2093];
    const step = isTen ? 0.032 : 0.036;
    notes.forEach((f, i) => {
      tone({ freq: f, endFreq: f * 1.09, dur: 0.06, type: 'sine', gain: isTen ? 0.048 : 0.055, delay: i * step });
      if (i % 2 === 0) {
        tone({ freq: f * 1.5, dur: 0.038, type: 'triangle', gain: 0.025, delay: i * step + 0.01 });
      }
    });
    if (isTen) {
      noiseBurst({ dur: 0.1, gain: 0.045, delay: 0.06, cutoff: 4200 });
    }
    vibrate(isTen ? [16, 14, 24] : [12, 16, 18]);
  },

  bucketPour() {
    // 🪣 ×30 傾倒整桶的厚實金屬瀑布聲（14 響層次分明不爆音）
    for (let i = 0; i < 14; i += 1) {
      const delay = i * 0.042 + Math.random() * 0.01;
      const base = 1580 + Math.random() * 1550;
      const g = 0.044 + Math.random() * 0.016;
      tone({ freq: base, endFreq: base * 1.14, dur: 0.058, type: 'sine', gain: g, delay });
      if (i % 2 === 0) {
        tone({ freq: base * 0.75, dur: 0.045, type: 'triangle', gain: 0.03, delay: delay + 0.012 });
      }
    }
    noiseBurst({ dur: 0.24, gain: 0.065, delay: 0.02, cutoff: 3400 });
    noiseBurst({ dur: 0.2, gain: 0.05, delay: 0.26, cutoff: 4400 });
    vibrate([24, 24, 32, 24, 48]);
  },

  bumperPop() {
    // 彈力碰碰菇清脆「砰！」彈跳音效
    tone({ freq: 380, endFreq: 120, dur: 0.09, type: 'triangle', gain: 0.14 });
    tone({ freq: 980, endFreq: 1480, dur: 0.075, type: 'sine', gain: 0.09, delay: 0.01 });
    noiseBurst({ dur: 0.035, gain: 0.08, cutoff: 1850 });
    vibrate(14);
  },

  // ========== 2.5D 台灣大富翁：冤家路窄相遇對賭音效 ==========

  duelDrum() {
    // 雙拍戰鼓轟鳴 + 電光交鋒掃頻
    tone({ freq: 115, endFreq: 42, dur: 0.24, type: 'sine', gain: 0.28 });
    tone({ freq: 140, endFreq: 48, dur: 0.18, type: 'triangle', gain: 0.15 });
    noiseBurst({ dur: 0.08, gain: 0.14, cutoff: 520 });
    tone({ freq: 95, endFreq: 36, dur: 0.28, type: 'sine', gain: 0.3, delay: 0.18 });
    tone({ freq: 122, endFreq: 40, dur: 0.22, type: 'triangle', gain: 0.16, delay: 0.18 });
    noiseBurst({ dur: 0.1, gain: 0.16, delay: 0.18, cutoff: 640 });
    // 金屬電光交錯聲
    tone({ freq: 1680, endFreq: 420, dur: 0.2, type: 'sawtooth', gain: 0.08, delay: 0.16 });
    noiseBurst({ dur: 0.12, gain: 0.14, delay: 0.16, cutoff: 3600 });
    vibrate([40, 30, 70]);
  },

  duelCrit() {
    // 豹子 / 21點 / 三連線暴擊上揚琶音
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    notes.forEach((f, i) => {
      tone({ freq: f, dur: 0.16, type: i % 2 === 0 ? 'triangle' : 'square', gain: 0.1, delay: i * 0.055 });
    });
    tone({ freq: 130, endFreq: 38, dur: 0.28, type: 'sine', gain: 0.24 });
    noiseBurst({ dur: 0.16, gain: 0.12, delay: 0.06, cutoff: 4200 });
    vibrate([30, 20, 40, 20, 75]);
  },

  godTransfer() {
    // 搞笑神明轉移 / 踢飛窮神彈跳音
    tone({ freq: 260, endFreq: 780, dur: 0.13, type: 'sine', gain: 0.15 });
    tone({ freq: 780, endFreq: 220, dur: 0.14, type: 'triangle', gain: 0.14, delay: 0.11 });
    tone({ freq: 220, endFreq: 640, dur: 0.18, type: 'sine', gain: 0.15, delay: 0.23 });
    noiseBurst({ dur: 0.09, gain: 0.1, delay: 0.12, cutoff: 2200 });
    vibrate([25, 30, 45]);
  },

  // ========== 娛樂城紅綠股市模式音效 ==========

  stockTrade() {
    // 下單成交收銀機清脆叮噹聲
    tone({ freq: 1480, endFreq: 2220, dur: 0.06, type: 'triangle', gain: 0.11 });
    tone({ freq: 2220, dur: 0.09, type: 'sine', gain: 0.08, delay: 0.045 });
    noiseBurst({ dur: 0.03, gain: 0.06, delay: 0.01, cutoff: 3800 });
    vibrate(14);
  },

  stockLimitUp() {
    // 紅燈漲停歡呼鐘聲
    [880, 1108.73, 1318.51, 1760].forEach((f, i) => {
      tone({ freq: f, dur: 0.18, type: 'triangle', gain: 0.11, delay: i * 0.06 });
      tone({ freq: f * 1.5, dur: 0.14, type: 'sine', gain: 0.04, delay: i * 0.06 + 0.015 });
    });
    vibrate([20, 25, 45]);
  },

  stockLimitDown() {
    // 綠燈跌停警示低嗡聲
    tone({ freq: 220, endFreq: 155, dur: 0.26, type: 'sawtooth', gain: 0.12 });
    tone({ freq: 165, endFreq: 110, dur: 0.3, type: 'triangle', gain: 0.1, delay: 0.08 });
    noiseBurst({ dur: 0.12, gain: 0.07, cutoff: 650 });
    vibrate([35, 30, 50]);
  },

  stockDividend() {
    // 股利發放清脆連音
    [1046.5, 1318.51, 1567.98, 2093].forEach((f, i) => {
      tone({ freq: f, dur: 0.13, type: 'sine', gain: 0.095, delay: i * 0.055 });
    });
    vibrate([15, 20, 30]);
  },

  // ========== 融資槓桿合約 & 交易所音效 ==========

  contractOpen() {
    // 開倉確認金屬鎖定音
    tone({ freq: 587.33, endFreq: 1174.66, dur: 0.11, type: 'triangle', gain: 0.13 });
    noiseBurst({ dur: 0.04, gain: 0.09, delay: 0.02, cutoff: 3200 });
    tone({ freq: 1174.66, dur: 0.09, type: 'sine', gain: 0.07, delay: 0.07 });
    vibrate(18);
  },

  contractClose() {
    // 平倉獲利收銀音
    tone({ freq: 1318.51, endFreq: 1975.53, dur: 0.08, type: 'triangle', gain: 0.12 });
    tone({ freq: 1975.53, dur: 0.14, type: 'sine', gain: 0.09, delay: 0.06 });
    noiseBurst({ dur: 0.035, gain: 0.06, delay: 0.02, cutoff: 4200 });
    vibrate([15, 20, 25]);
  },

  contractWarn() {
    // 瀕臨爆倉警戒雙嗶聲
    tone({ freq: 880, dur: 0.07, type: 'square', gain: 0.09 });
    tone({ freq: 880, dur: 0.07, type: 'square', gain: 0.09, delay: 0.12 });
    vibrate([25, 25, 25]);
  },

  contractLiquidate() {
    // 💥 爆倉強平警報爆音
    tone({ freq: 320, endFreq: 55, dur: 0.42, type: 'sawtooth', gain: 0.2 });
    noiseBurst({ dur: 0.26, gain: 0.18, cutoff: 1400 });
    tone({ freq: 740, endFreq: 440, dur: 0.14, type: 'square', gain: 0.1, delay: 0.04 });
    tone({ freq: 740, endFreq: 392, dur: 0.18, type: 'square', gain: 0.1, delay: 0.22 });
    vibrate([70, 35, 90, 35, 120]);
  },

  exchangeBell() {
    // 交易所開盤鐘聲 / 福利鈴聲
    [1046.5, 1567.98, 2093].forEach((f, i) => {
      tone({ freq: f, dur: 0.36, type: 'sine', gain: 0.11 - i * 0.02, delay: i * 0.025 });
      tone({ freq: f * 2, dur: 0.18, type: 'triangle', gain: 0.03, delay: i * 0.025 });
    });
    vibrate([20, 25, 40]);
  },

  // ========== 排七 & 經典接龍撲克音效 ==========

  cardCover() {
    // 排七蓋牌悶響
    noiseBurst({ dur: 0.06, gain: 0.12, cutoff: 760 });
    tone({ freq: 190, endFreq: 95, dur: 0.09, type: 'triangle', gain: 0.13 });
    vibrate(14);
  },

  solitaireChain(step = 0) {
    // 接龍連續收牌五聲音階遞增叮噹聲
    const scale = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51, 1567.98, 1760, 2093];
    const f = scale[Math.max(0, Math.floor(step)) % scale.length];
    tone({ freq: f, dur: 0.11, type: 'triangle', gain: 0.11 });
    tone({ freq: f * 1.5, dur: 0.08, type: 'sine', gain: 0.045, delay: 0.02 });
    vibrate(10);
  },

  // ========== 大老二 & 十三支音效 ==========

  gunShot() {
    // 十三支「🔫 打槍！」雙連響
    noiseBurst({ dur: 0.09, gain: 0.2, cutoff: 1900 });
    tone({ freq: 210, endFreq: 52, dur: 0.13, type: 'sawtooth', gain: 0.17 });
    noiseBurst({ dur: 0.1, gain: 0.22, delay: 0.14, cutoff: 2300 });
    tone({ freq: 240, endFreq: 48, dur: 0.15, type: 'sawtooth', gain: 0.19, delay: 0.14 });
    vibrate([30, 35, 55]);
  },

  monsterPlay() {
    // 大老二鐵支／同花順怪物牌震撼音
    tone({ freq: 140, endFreq: 45, dur: 0.26, type: 'sawtooth', gain: 0.2 });
    noiseBurst({ dur: 0.12, gain: 0.14, cutoff: 1200 });
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      tone({ freq: f, dur: 0.18, type: 'triangle', gain: 0.1, delay: 0.04 + i * 0.035 });
    });
    vibrate([40, 25, 65]);
  },

  // ========== AI 破產蓋章 & 清桌制霸音效 ==========

  bankruptStamp() {
    // 重重蓋下「破產」紅印的悶響 + 金屬震音
    noiseBurst({ dur: 0.085, gain: 0.24, cutoff: 1100 });
    tone({ freq: 155, endFreq: 42, dur: 0.24, type: 'sawtooth', gain: 0.22 });
    tone({ freq: 120, endFreq: 38, dur: 0.26, type: 'triangle', gain: 0.18, delay: 0.01 });
    tone({ freq: 880, endFreq: 520, dur: 0.16, type: 'square', gain: 0.055, delay: 0.04 });
    vibrate([50, 30, 90]);
  },

  tableClearFanfare() {
    // 清桌制霸凱旋和弦
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98];
    notes.forEach((f, i) => {
      tone({ freq: f, dur: 0.24, type: i < 3 ? 'triangle' : 'sine', gain: 0.11, delay: i * 0.075 });
      tone({ freq: f * 0.5, dur: 0.18, type: 'square', gain: 0.038, delay: i * 0.075 });
    });
    vibrate([30, 25, 30, 25, 110]);
  },

  // ========== 全館爆率 & 爆倍率狂熱音效 ==========

  burstAlertSlam() {
    // 警報號角 + 重擊低音爆響 + 金屬和弦
    tone({ freq: 520, endFreq: 1480, dur: 0.22, type: 'sawtooth', gain: 0.14 });
    tone({ freq: 140, endFreq: 34, dur: 0.36, type: 'sine', gain: 0.26, delay: 0.06 });
    noiseBurst({ dur: 0.2, gain: 0.2, delay: 0.06, cutoff: 1100 });
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      tone({ freq: f, dur: 0.3, type: 'triangle', gain: 0.09, delay: 0.1 + i * 0.03 });
    });
    vibrate([55, 30, 110]);
  },

  waterfallLoop(durationMs = 5500) {
    // 瀑布嘩啦連擊聲＋熱血節奏脈動（純 setTimeout，無 setInterval）
    let stopped = false;
    const timers = new Set();
    const endAt = performance.now() + durationMs;
    const scale = [1046.5, 1174.66, 1318.51, 1567.98, 1760, 2093];
    let step = 0;

    const tick = () => {
      if (stopped || performance.now() >= endAt) return;
      const f = scale[step % scale.length] * (0.94 + Math.random() * 0.12);
      tone({ freq: f, dur: 0.055, type: 'triangle', gain: 0.075 });
      noiseBurst({ dur: 0.025, gain: 0.04, cutoff: 4200 + Math.random() * 1600 });
      if (step % 4 === 0) {
        tone({ freq: 110, endFreq: 52, dur: 0.09, type: 'sine', gain: 0.11 });
      }
      step += 1;
      const id = window.setTimeout(() => {
        timers.delete(id);
        tick();
      }, 65 + Math.floor(Math.random() * 35));
      timers.add(id);
    };
    tick();

    return {
      stop() {
        stopped = true;
        for (const id of timers) window.clearTimeout(id);
        timers.clear();
      }
    };
  },

  marqueeChime() {
    // 全服大獎跑馬燈輕巧提示音
    tone({ freq: 1174.66, dur: 0.09, type: 'sine', gain: 0.065 });
    tone({ freq: 1567.98, dur: 0.14, type: 'triangle', gain: 0.055, delay: 0.07 });
  },

  chessClack() {
    // 象棋木頭落子啪嗒聲
    tone({ freq: 265, endFreq: 102, dur: 0.065, type: 'triangle', gain: 0.2 });
    noiseBurst({ dur: 0.022, gain: 0.1, cutoff: 2800 });
  },

  chessCapture() {
    // 象棋吃子重擊木聲
    tone({ freq: 175, endFreq: 55, dur: 0.1, type: 'sine', gain: 0.24 });
    tone({ freq: 330, endFreq: 118, dur: 0.065, type: 'triangle', gain: 0.2, delay: 0.025 });
    noiseBurst({ dur: 0.038, gain: 0.15, cutoff: 3400, delay: 0.02 });
  },

  chessCheck() {
    // 🚨 將軍！警示鐘鑼聲
    tone({ freq: 660, endFreq: 640, dur: 0.24, type: 'triangle', gain: 0.17 });
    tone({ freq: 990, endFreq: 960, dur: 0.3, type: 'sine', gain: 0.12, delay: 0.08 });
  },

  diceCupShake() {
    // 骰子在深紅骰盅內喀啦喀啦搖晃聲
    for (let i = 0; i < 6; i += 1) {
      const d = i * 0.058 + Math.random() * 0.015;
      const baseF = 620 + Math.random() * 280;
      tone({ freq: baseF, endFreq: baseF * 0.55, dur: 0.032, type: 'triangle', gain: 0.11, delay: d });
      noiseBurst({ dur: 0.02, gain: 0.065, cutoff: 2600 + Math.random() * 1400, delay: d });
    }
  },

  diceCupLift() {
    // 開盅啪一聲
    tone({ freq: 220, endFreq: 88, dur: 0.09, type: 'sine', gain: 0.22 });
    noiseBurst({ dur: 0.038, gain: 0.13, cutoff: 3200 });
  },

  diceBowlRoll() {
    // 台灣十八啦：公雞大瓷碗清脆滾骰聲
    const gaps = [0, 0.065, 0.125, 0.195, 0.28, 0.38, 0.5];
    gaps.forEach((d, idx) => {
      const f = 1520 + Math.random() * 1180;
      const g = Math.max(0.03, 0.13 - idx * 0.014);
      tone({ freq: f, endFreq: f * 0.88, dur: 0.048, type: 'sine', gain: g, delay: d });
      noiseBurst({ dur: 0.016, gain: g * 0.45, cutoff: 4800, delay: d });
    });
  },

  diceHit({ material = 'felt', speed = 0.6, kind = 'floor' } = {}) {
    // 物理碰撞事件驅動音效（含節流、±8% 音高隨機抖動、撞擊速度音量曲線與微震動）
    const now = performance.now();
    const bucketKey = kind === 'dice' ? 'dice' : material;
    if (!this._diceHitAt) this._diceHitAt = {};
    if (now - (this._diceHitAt[bucketKey] || 0) < 26) return;
    this._diceHitAt[bucketKey] = now;

    const s = Math.max(0.04, Math.min(1.0, Number(speed) || 0.4));
    const jitter = 0.92 + Math.random() * 0.16;

    if (kind === 'dice' || material === 'ivory') {
      const f = (1280 + Math.random() * 340) * jitter;
      tone({ freq: f, endFreq: f * 0.62, dur: 0.034, type: 'triangle', gain: 0.11 * s });
      noiseBurst({ dur: 0.018, gain: 0.075 * s, cutoff: 3600 * jitter });
      if (s > 0.72) vibrate(10);
      return;
    }

    if (material === 'ceramic') {
      const f = (1780 + Math.random() * 680) * jitter;
      tone({ freq: f, endFreq: f * 0.92, dur: 0.075, type: 'sine', gain: 0.12 * s });
      tone({ freq: f * 1.42, endFreq: f * 1.25, dur: 0.042, type: 'triangle', gain: 0.055 * s });
      noiseBurst({ dur: 0.014, gain: 0.055 * s, cutoff: 4600 * jitter });
      if (s > 0.75) vibrate(12);
      return;
    }

    if (material === 'cup') {
      const f = (460 + Math.random() * 290) * jitter;
      tone({ freq: f, endFreq: f * 0.56, dur: 0.042, type: 'triangle', gain: 0.12 * s });
      noiseBurst({ dur: 0.028, gain: 0.08 * s, cutoff: 1950 * jitter });
      if (s > 0.7) vibrate(11);
      return;
    }

    if (material === 'dome') {
      const f = (2050 + Math.random() * 680) * jitter;
      tone({ freq: f, endFreq: f * 0.85, dur: 0.045, type: 'sine', gain: 0.095 * s });
      noiseBurst({ dur: 0.016, gain: 0.06 * s, cutoff: 5200 * jitter });
      if (s > 0.78) vibrate(12);
      return;
    }

    // 絨布賭桌：低頻悶實落桌聲 ＋ 細微布面摩擦
    const f = (155 + Math.random() * 38) * jitter;
    tone({ freq: f, endFreq: f * 0.5, dur: 0.052, type: 'sine', gain: 0.15 * s });
    tone({ freq: (320 + Math.random() * 90) * jitter, endFreq: 160, dur: 0.028, type: 'triangle', gain: 0.055 * s });
    noiseBurst({ dur: 0.022, gain: 0.055 * s, cutoff: 1600 * jitter });
    if (s > 0.82) vibrate(14);
  }
};
