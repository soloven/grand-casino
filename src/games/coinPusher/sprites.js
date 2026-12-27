/**
 * 離屏 Canvas 精靈快取（Offscreen Sprite Cache v2）
 * - 3 種 3D 厚邊齒紋金屬代幣：coinSilver (1×) / coinGold (5×) / coinBigGold (10×)
 * - 5 種多層次半透明玻璃彩球：{ shadow, base, gloss }
 *   將「接地陰影 / 內部折射體(可旋轉) / 外殼彎月高光與環境反光(固定光源)」分層快取，
 *   主迴圈直接 drawImage()，確保 265 枚硬幣同時運作依然穩定 60 FPS。
 */

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/**
 * 繪製 72×58 高解析 3D 圓柱硬幣精靈
 * 幣面金屬直徑 = 2 * rx = 52px（於引擎內精準對齊物理半徑）
 * 橢圓扁平比 = ry / rx = 13 / 26 = 0.50（引擎再依深度 t: 0.42 → 0.54 動態微調）
 * 側邊圓柱厚度 = 8.4px（≈ rx * 0.32）
 */
function drawCoinSprite(tier = 'silver') {
  const W = 72;
  const H = 58;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const cx = W * 0.5;
  const cy = H * 0.40;
  const rx = 26;
  const ry = 13;
  const thick = 8.4; // rx * 0.323 厚實金屬側壁

  const palette = tier === 'bigGold'
    ? {
      rim: ['#450a0a', '#ea580c', '#fef08a', '#f59e0b', '#7c2d12', '#2d0606'],
      tooth: 'rgba(69, 10, 10, 0.42)',
      toothHi: 'rgba(255, 251, 235, 0.38)',
      bevel: ['#fffbeb', '#fde047', '#f97316', '#7c2d12'],
      face: ['#fffbeb', '#fef08a', '#f59e0b', '#9a3412'],
      ringDark: 'rgba(124, 45, 18, 0.72)',
      ringLight: 'rgba(255, 251, 235, 0.85)',
      innerShadow: 'rgba(69, 10, 10, 0.32)'
    }
    : tier === 'gold'
      ? {
        rim: ['#522404', '#d97706', '#fef9c3', '#f59e0b', '#92400e', '#3b1802'],
        tooth: 'rgba(69, 26, 3, 0.40)',
        toothHi: 'rgba(255, 251, 235, 0.36)',
        bevel: ['#fffef0', '#fde047', '#eab308', '#854d0e'],
        face: ['#fffef2', '#fde047', '#eab308', '#92400e'],
        ringDark: 'rgba(113, 63, 18, 0.68)',
        ringLight: 'rgba(255, 251, 235, 0.78)',
        innerShadow: 'rgba(69, 26, 3, 0.28)'
      }
      : {
        rim: ['#1e293b', '#94a3b8', '#ffffff', '#cbd5e1', '#475569', '#0f172a'],
        tooth: 'rgba(15, 23, 42, 0.38)',
        toothHi: 'rgba(255, 255, 255, 0.42)',
        bevel: ['#ffffff', '#e2e8f0', '#94a3b8', '#475569'],
        face: ['#ffffff', '#e2e8f0', '#94a3b8', '#475569'],
        ringDark: 'rgba(30, 41, 59, 0.55)',
        ringLight: 'rgba(255, 255, 255, 0.85)',
        innerShadow: 'rgba(15, 23, 42, 0.26)'
      };

  // 1. 底部柔和羽化接觸投影（Contact Shadow）
  const shG = ctx.createRadialGradient(cx + 1.2, cy + thick + 3.2, 6, cx + 1.2, cy + thick + 3.2, rx * 1.18);
  shG.addColorStop(0, 'rgba(6, 2, 12, 0.68)');
  shG.addColorStop(0.68, 'rgba(6, 2, 12, 0.38)');
  shG.addColorStop(1, 'rgba(6, 2, 12, 0)');
  ctx.fillStyle = shG;
  ctx.beginPath();
  ctx.ellipse(cx + 1.2, cy + thick + 3.2, rx * 1.16, ry * 1.05, 0, 0, Math.PI * 2);
  ctx.fill();

  // 2. 厚實圓柱金屬側壁（左暗 → 中亮 → 右微暗）
  const rimGrad = ctx.createLinearGradient(cx - rx, cy, cx + rx, cy);
  rimGrad.addColorStop(0, palette.rim[0]);
  rimGrad.addColorStop(0.22, palette.rim[1]);
  rimGrad.addColorStop(0.46, palette.rim[2]);
  rimGrad.addColorStop(0.66, palette.rim[3]);
  rimGrad.addColorStop(0.86, palette.rim[4]);
  rimGrad.addColorStop(1, palette.rim[5]);
  ctx.fillStyle = rimGrad;
  ctx.beginPath();
  ctx.ellipse(cx, cy + thick, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(cx - rx, cy, rx * 2, thick);

  // 3. 精細垂直齒邊刻紋（Milled Edge）
  for (let a = 0.12; a < Math.PI - 0.1; a += 0.19) {
    const px = cx + Math.cos(a) * (rx - 0.3);
    const py = cy + Math.sin(a) * ry;
    ctx.strokeStyle = palette.tooth;
    ctx.lineWidth = 1.05;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px, py + thick);
    ctx.stroke();

    ctx.strokeStyle = palette.toothHi;
    ctx.lineWidth = 0.65;
    ctx.beginPath();
    ctx.moveTo(px + 0.9, py);
    ctx.lineTo(px + 0.9, py + thick - 0.4);
    ctx.stroke();
  }

  // 底部倒角陰影線
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.ellipse(cx, cy + thick, rx, ry, 0, 0.15, Math.PI - 0.15);
  ctx.stroke();

  // 4. 外圈亮面高光倒角（Bevel Rim）
  const bevelG = ctx.createLinearGradient(cx - rx, cy - ry, cx + rx, cy + ry);
  bevelG.addColorStop(0, palette.bevel[0]);
  bevelG.addColorStop(0.32, palette.bevel[1]);
  bevelG.addColorStop(0.72, palette.bevel[2]);
  bevelG.addColorStop(1, palette.bevel[3]);
  ctx.fillStyle = bevelG;
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();

  // 5. 內凹幣面＋多段徑向漸層
  const faceG = ctx.createRadialGradient(cx - rx * 0.3, cy - ry * 0.34, 2, cx, cy, rx * 0.92);
  faceG.addColorStop(0, palette.face[0]);
  faceG.addColorStop(0.32, palette.face[1]);
  faceG.addColorStop(0.72, palette.face[2]);
  faceG.addColorStop(1, palette.face[3]);
  ctx.fillStyle = faceG;
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx * 0.85, ry * 0.83, 0, 0, Math.PI * 2);
  ctx.fill();

  // 6. 內陰影（左上凹緣微暗，強化幣面凹陷立體感）
  ctx.strokeStyle = palette.innerShadow;
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx * 0.83, ry * 0.81, 0, Math.PI * 1.05, Math.PI * 1.95);
  ctx.stroke();

  // 7. 雙層浮雕內環
  ctx.strokeStyle = palette.ringDark;
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx * 0.78, ry * 0.76, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = palette.ringLight;
  ctx.lineWidth = 0.95;
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx * 0.64, ry * 0.62, 0, 0, Math.PI * 2);
  ctx.stroke();

  // 8. 中央微浮雕圖騰（大額金幣：皇冠寶石 / 金幣：元寶 / 銀幣：星徽）
  if (tier === 'bigGold') {
    // 皇冠浮雕
    ctx.fillStyle = '#9a3412';
    ctx.beginPath();
    ctx.moveTo(cx - 10, cy + 4);
    ctx.lineTo(cx - 11, cy - 3);
    ctx.lineTo(cx - 4, cy);
    ctx.lineTo(cx, cy - 5.5);
    ctx.lineTo(cx + 4, cy);
    ctx.lineTo(cx + 11, cy - 3);
    ctx.lineTo(cx + 10, cy + 4);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#fef9c3';
    ctx.beginPath();
    ctx.arc(cx, cy + 0.8, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#dc2626';
    ctx.beginPath();
    ctx.arc(cx, cy + 0.8, 1.3, 0, Math.PI * 2);
    ctx.fill();
  } else if (tier === 'gold') {
    // 金元寶浮雕
    ctx.fillStyle = '#854d0e';
    ctx.beginPath();
    ctx.moveTo(cx - 10.5, cy + 1.2);
    ctx.quadraticCurveTo(cx, cy + 7.2, cx + 10.5, cy + 1.2);
    ctx.lineTo(cx + 8, cy - 2);
    ctx.quadraticCurveTo(cx, cy + 1.2, cx - 8, cy - 2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#fef9c3';
    ctx.beginPath();
    ctx.ellipse(cx, cy - 2.3, 5.4, 2.9, 0, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // 八芒星徽浮雕
    ctx.fillStyle = '#475569';
    ctx.beginPath();
    for (let i = 0; i < 8; i += 1) {
      const ang = (i * Math.PI) / 4 - Math.PI / 2;
      const radX = i % 2 === 0 ? 8.5 : 3.9;
      const radY = i % 2 === 0 ? 5.2 : 2.3;
      const px = cx + Math.cos(ang) * radX;
      const py = cy + Math.sin(ang) * radY;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.arc(cx, cy, 2.0, 0, Math.PI * 2);
    ctx.fill();
  }

  // 9. 微斜金屬鏡面高光反射
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx * 0.92, ry * 0.9, 0, 0, Math.PI * 2);
  ctx.clip();
  const shineG = ctx.createLinearGradient(cx - 22, cy - 14, cx + 10, cy + 10);
  shineG.addColorStop(0, 'rgba(255,255,255,0)');
  shineG.addColorStop(0.42, 'rgba(255,255,255,0.44)');
  shineG.addColorStop(0.55, 'rgba(255,255,255,0.12)');
  shineG.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = shineG;
  ctx.fillRect(cx - rx, cy - ry, rx * 2, ry * 2);
  ctx.restore();

  return c;
}

/**
 * 多層次壓克力玻璃球精靈：{ shadow, base, gloss }
 * 尺寸：96×96，球體可視直徑 = 62px (r = 31)
 */
function createGlassBallSprite(opts) {
  const S = 96;
  const cx = S * 0.5;
  const cy = S * 0.5;
  const r = 31;

  // Layer 1: 底部羽化橢圓投影
  const shadow = makeCanvas(S, S);
  {
    const ctx = shadow.getContext('2d');
    const sg = ctx.createRadialGradient(cx + 2, cy + r * 0.78, 5, cx + 2, cy + r * 0.78, r * 1.1);
    sg.addColorStop(0, 'rgba(5, 1, 10, 0.72)');
    sg.addColorStop(0.65, 'rgba(5, 1, 10, 0.34)');
    sg.addColorStop(1, 'rgba(5, 1, 10, 0)');
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.ellipse(cx + 2, cy + r * 0.78, r * 1.05, r * 0.44, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Layer 2: 深色背光底層 ＋ 半透明漸層折射色 ＋ 可隨移動微旋的內部圖案
  const base = makeCanvas(S, S);
  {
    const ctx = base.getContext('2d');
    // 外圈柔光暈
    const halo = ctx.createRadialGradient(cx, cy, r * 0.58, cx, cy, r * 1.4);
    halo.addColorStop(0, opts.glow);
    halo.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.4, 0, Math.PI * 2);
    ctx.fill();

    // 深色背光球體底色
    ctx.fillStyle = opts.backDark;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    // 半透明折射漸層主色
    const g = ctx.createRadialGradient(cx - r * 0.34, cy - r * 0.36, r * 0.08, cx, cy, r);
    opts.stops.forEach(([p, col]) => g.addColorStop(p, col));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    // 內部專屬圖騰
    opts.drawInner?.(ctx, cx, cy, r);
  }

  // Layer 3: 固定光源彎月型白高光 ＋ 右下角環境金/紫反光邊（Rim Light）
  const gloss = makeCanvas(S, S);
  {
    const ctx = gloss.getContext('2d');
    // 右下環境反光邊（Rim Light）
    const rim = ctx.createRadialGradient(cx + r * 0.32, cy + r * 0.42, 3, cx, cy, r);
    rim.addColorStop(0, opts.rimLight);
    rim.addColorStop(0.58, 'rgba(255,255,255,0)');
    ctx.fillStyle = rim;
    ctx.beginPath();
    ctx.arc(cx, cy, r - 0.6, 0, Math.PI * 2);
    ctx.fill();

    // 外殼邊緣高光描線
    ctx.strokeStyle = opts.shellStroke;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.arc(cx, cy, r - 0.8, 0, Math.PI * 2);
    ctx.stroke();

    // 強烈左上角彎月型白高光（Crescent Specular）
    ctx.save();
    ctx.translate(cx - r * 0.32, cy - r * 0.34);
    ctx.rotate(-0.68);
    const hg = ctx.createLinearGradient(0, -10, 0, 10);
    hg.addColorStop(0, 'rgba(255,255,255,0.96)');
    hg.addColorStop(0.65, 'rgba(255,255,255,0.68)');
    hg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = hg;
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 0.42, r * 0.17, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 針點玻璃反光
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.beginPath();
    ctx.arc(cx - r * 0.56, cy - r * 0.14, 3.1, 0, Math.PI * 2);
    ctx.fill();

    // 右下極微弱弧形透光
    ctx.strokeStyle = opts.bottomArc;
    ctx.lineWidth = 2.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, r - 4.5, 0.25, 1.25);
    ctx.stroke();
  }

  return { shadow, base, gloss };
}

export function createCoinPusherSprites() {
  const coinSilver = drawCoinSprite('silver');
  const coinGold = drawCoinSprite('gold');
  const coinBigGold = drawCoinSprite('bigGold');

  const balls = {
    orb: createGlassBallSprite({
      glow: 'rgba(192, 132, 252, 0.58)',
      backDark: '#2e1065',
      rimLight: 'rgba(245, 208, 254, 0.62)',
      shellStroke: 'rgba(250, 232, 255, 0.78)',
      bottomArc: 'rgba(240, 171, 252, 0.5)',
      stops: [
        [0, 'rgba(255,255,255,0.92)'],
        [0.26, 'rgba(232,121,249,0.82)'],
        [0.64, 'rgba(147,51,234,0.88)'],
        [1, 'rgba(59,7,100,0.96)']
      ],
      drawInner(ctx, cx, cy) {
        ctx.fillStyle = 'rgba(255,255,255,0.94)';
        ctx.font = '900 24px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('★', cx, cy + 2);
      }
    }),
    dice: createGlassBallSprite({
      glow: 'rgba(56, 189, 248, 0.65)',
      backDark: '#0c2461',
      rimLight: 'rgba(186, 230, 253, 0.68)',
      shellStroke: 'rgba(224, 242, 254, 0.88)',
      bottomArc: 'rgba(125, 211, 252, 0.56)',
      stops: [
        [0, 'rgba(240,249,255,0.92)'],
        [0.34, 'rgba(125,211,252,0.82)'],
        [0.72, 'rgba(2,132,199,0.88)'],
        [1, 'rgba(30,58,138,0.96)']
      ],
      drawInner(ctx, cx, cy) {
        const box = 27;
        ctx.fillStyle = '#f8fafc';
        ctx.strokeStyle = '#1e3a8a';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.roundRect(cx - box * 0.5, cy - box * 0.5, box, box, 5.5);
        ctx.fill();
        ctx.stroke();

        const o = 7;
        ctx.fillStyle = '#1e3a8a';
        [[-o, -o], [o, -o], [-o, o], [o, o]].forEach(([px, py]) => {
          ctx.beginPath();
          ctx.arc(cx + px, cy + py, 2.7, 0, Math.PI * 2);
          ctx.fill();
        });
        ctx.fillStyle = '#dc2626';
        ctx.beginPath();
        ctx.arc(cx, cy, 3.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }),
    express: createGlassBallSprite({
      glow: 'rgba(245, 158, 11, 0.68)',
      backDark: '#450a0a',
      rimLight: 'rgba(254, 240, 138, 0.65)',
      shellStroke: 'rgba(254, 249, 195, 0.88)',
      bottomArc: 'rgba(253, 224, 71, 0.55)',
      stops: [
        [0, 'rgba(255,251,235,0.95)'],
        [0.3, 'rgba(253,224,71,0.84)'],
        [0.64, 'rgba(234,88,12,0.88)'],
        [1, 'rgba(127,29,29,0.96)']
      ],
      drawInner(ctx, cx, cy, r) {
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.ellipse(cx, cy, r * 0.88, r * 0.34, -0.25, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = '#fff';
        ctx.strokeStyle = '#7f1d1d';
        ctx.lineWidth = 3.2;
        ctx.font = '900 21px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeText('×3', cx, cy + 2);
        ctx.fillText('×3', cx, cy + 2);
      }
    }),
    mega: createGlassBallSprite({
      glow: 'rgba(244, 114, 182, 0.68)',
      backDark: '#3b0764',
      rimLight: 'rgba(254, 240, 138, 0.72)',
      shellStroke: 'rgba(255, 255, 255, 0.9)',
      bottomArc: 'rgba(244, 114, 182, 0.58)',
      stops: [
        [0, 'rgba(255,255,255,0.96)'],
        [0.28, 'rgba(244,114,182,0.85)'],
        [0.58, 'rgba(56,189,248,0.86)'],
        [0.84, 'rgba(250,204,21,0.9)'],
        [1, 'rgba(76,29,149,0.96)']
      ],
      drawInner(ctx, cx, cy) {
        ctx.fillStyle = '#fff';
        ctx.strokeStyle = 'rgba(76, 29, 149, 0.8)';
        ctx.lineWidth = 3.4;
        ctx.font = '900 22px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeText('JP', cx, cy + 2);
        ctx.fillText('JP', cx, cy + 2);
      }
    }),
    god: createGlassBallSprite({
      glow: 'rgba(250, 204, 21, 0.76)',
      backDark: '#064e3b',
      rimLight: 'rgba(254, 240, 138, 0.76)',
      shellStroke: 'rgba(254, 249, 195, 0.95)',
      bottomArc: 'rgba(110, 231, 183, 0.58)',
      stops: [
        [0, 'rgba(254,249,195,0.96)'],
        [0.28, 'rgba(253,224,71,0.86)'],
        [0.68, 'rgba(16,185,129,0.88)'],
        [1, 'rgba(6,78,59,0.96)']
      ],
      drawInner(ctx, cx, cy) {
        ctx.fillStyle = '#fef08a';
        ctx.strokeStyle = '#7f1d1d';
        ctx.lineWidth = 3.6;
        ctx.font = '900 26px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeText('福', cx, cy + 2);
        ctx.fillText('福', cx, cy + 2);
      }
    })
  };

  return { coinSilver, coinGold, coinBigGold, balls };
}
