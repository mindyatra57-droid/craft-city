// All the art: ground tiles, buildings, trees, glows. Everything is drawn
// procedurally into cached sprites at bake time, then blitted per frame.
import { clamp, clamp01, lerp, rng, hash2, shade, mixHex, rgba, hexToRgb } from './util.js';

export const TILE_W = 64;
export const TILE_H = 32;
export const HW = TILE_W / 2;
export const HH = TILE_H / 2;

// ---------------------------------------------------------------- palette
export const PAL = {
  grass: ['#7f9a60', '#849f65', '#7a955b', '#88a369', '#75904f'],
  road: '#4a4e58',
  roadDark: '#3c4049',
  roadLight: '#585d68',
  kerb: '#8d8f86',
  water: '#4d7f92',
  wallLight: ['#e9dfc9', '#e2d5bb', '#d9c9ad', '#cfbfa2', '#e5d6bd'],
  wallBrick: ['#b06a5a', '#a45c4e', '#ba7663', '#9d574a'],
  roofWarm: ['#a5503f', '#964a3b', '#b45c47', '#8b4536'],
  roofCool: ['#5d6a72', '#4f5a63', '#6b757c'],
  glass: ['#89aebe', '#7ba2b4', '#96b8c7'],
  metal: '#9aa3a8',
  concrete: '#c2bdb0',
  winDay: '#43555f',
  winNight: '#ffcf8a',
};

const WINDOW_NIGHT_GLOW = 'rgba(255,196,120,0.55)';

// ---------------------------------------------------------------- geometry
export function tileToWorld(x, y) {
  return { x: (x - y) * HW, y: (x + y) * HH };
}

export function worldToTile(wx, wy) {
  const a = wx / HW;
  const b = wy / HH;
  return { x: Math.floor((a + b) / 2), y: Math.floor((b - a) / 2) };
}

function diamondPath(ctx, cx, cy, w, d) {
  ctx.beginPath();
  ctx.moveTo(cx, cy - d);
  ctx.lineTo(cx + w, cy);
  ctx.lineTo(cx, cy + d);
  ctx.lineTo(cx - w, cy);
  ctx.closePath();
}

// A vertical quad on a face: edge P0->P1, from height v0 to v1.
function faceQuad(ctx, P0, P1, v0, v1, color) {
  ctx.beginPath();
  ctx.moveTo(P0.x, P0.y - v0);
  ctx.lineTo(P1.x, P1.y - v0);
  ctx.lineTo(P1.x, P1.y - v1);
  ctx.lineTo(P0.x, P0.y - v1);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

// A rectangular window on a face, addressed in (u along edge, v height).
function faceRect(ctx, P0, P1, u0, u1, v0, v1, color) {
  const ax = P0.x + (P1.x - P0.x) * u0;
  const ay = P0.y + (P1.y - P0.y) * u0;
  const bx = P0.x + (P1.x - P0.x) * u1;
  const by = P0.y + (P1.y - P0.y) * u1;
  ctx.beginPath();
  ctx.moveTo(ax, ay - v0);
  ctx.lineTo(bx, by - v0);
  ctx.lineTo(bx, by - v1);
  ctx.lineTo(ax, ay - v1);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

// ---------------------------------------------------------------- props
function shadowBlob(ctx, w, d, h, alpha = 0.2) {
  const ox = h * 0.52;
  const oy = h * 0.26;
  ctx.fillStyle = rgba('#16210f', alpha);
  diamondPath(ctx, ox, oy, w * 1.02, d * 1.02);
  ctx.fill();
  ctx.fillStyle = rgba('#16210f', alpha * 0.5);
  diamondPath(ctx, ox * 1.25, oy * 1.25, w * 1.1, d * 1.1);
  ctx.fill();
}

function drawTree(ctx, x, y, s, hue) {
  const trunkH = 8 * s;
  ctx.fillStyle = '#6b5138';
  ctx.fillRect(x - 1.1 * s, y - trunkH, 2.2 * s, trunkH);
  const g = hue;
  const blobs = [
    [x, y - trunkH - 6 * s, 7 * s, 5 * s, shade(g, 0.06)],
    [x - 3 * s, y - trunkH - 3 * s, 5 * s, 4 * s, shade(g, -0.08)],
    [x + 3.2 * s, y - trunkH - 4 * s, 5 * s, 4 * s, shade(g, -0.02)],
    [x + 0.5 * s, y - trunkH - 10 * s, 4.6 * s, 3.6 * s, shade(g, 0.14)],
  ];
  for (const [bx, by, rx, ry, col] of blobs) {
    ctx.beginPath();
    ctx.ellipse(bx, by, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
  }
}

// ---------------------------------------------------------------- buildings
function wallColors(rand) {
  const pick = rand();
  if (pick > 0.78) return PAL.wallBrick[Math.floor(rand() * PAL.wallBrick.length)];
  return PAL.wallLight[Math.floor(rand() * PAL.wallLight.length)];
}

function boxBuilding(ctx, opt) {
  const {
    w,
    d,
    h,
    wall,
    roof,
    topColor,
    litChance = 0,
    night = false,
    winRows = 1,
    winCols = 2,
    winColor,
  } = opt;
  const T = { x: 0, y: -d };
  const R = { x: w, y: 0 };
  const B = { x: 0, y: d };
  const L = { x: -w, y: 0 };

  // faces: L->B lit, B->R shaded
  faceQuad(ctx, L, B, 0, h, wall);
  faceQuad(ctx, B, R, 0, h, shade(wall, -0.26));

  // windows
  const wc = night ? PAL.winNight : winColor || PAL.winDay;
  const rows = winRows;
  const cols = winCols;
  const rowStep = (h * 0.78) / Math.max(1, rows);
  const winH = Math.min(h * 0.34, rowStep * 0.62);
  for (let r = 0; r < rows; r++) {
    const v1 = h * 0.18 + r * rowStep;
    const v0 = v1 + Math.max(2.2, winH);
    for (let cix = 0; cix < cols; cix++) {
      const u0 = 0.18 + (cix * 0.64) / cols;
      const u1 = u0 + 0.64 / cols * 0.72;
      const lit = night && hash2(r * 7 + cix, Math.round(h), 3) < 0.72 + litChance;
      if (night && lit) {
        ctx.save();
        ctx.shadowColor = WINDOW_NIGHT_GLOW;
        ctx.shadowBlur = 7;
        faceRect(ctx, L, B, u0, u1, v1, v0, wc);
        ctx.restore();
      } else {
        faceRect(ctx, L, B, u0, u1, v1, v0, night ? '#2a3038' : wc);
      }
      const u0b = u0 + 0.1;
      const u1b = u1 - 0.1;
      const litB = night && hash2(r * 5 + cix + 40, Math.round(h), 9) < 0.6 + litChance;
      if (night && litB) {
        ctx.save();
        ctx.shadowColor = WINDOW_NIGHT_GLOW;
        ctx.shadowBlur = 6;
        faceRect(ctx, B, R, u0b, u1b, v1, v0, wc);
        ctx.restore();
      } else {
        faceRect(ctx, B, R, u0b, u1b, v1, v0, night ? '#242a31' : shade(winColor || PAL.winDay, -0.15));
      }
    }
  }

  // top face
  ctx.beginPath();
  ctx.moveTo(T.x, T.y - h);
  ctx.lineTo(R.x, R.y - h);
  ctx.lineTo(B.x, B.y - h);
  ctx.lineTo(L.x, L.y - h);
  ctx.closePath();
  ctx.fillStyle = topColor || roof;
  ctx.fill();

  return { T, R, B, L, h };
}

function gableRoof(ctx, top, roofH, roof, ridgeAlongX) {
  const { T, R, B, L, h } = top;
  // ridge runs parallel to the L->B edge (front-left)
  const m1 = { x: (L.x + T.x) / 2, y: (L.y + T.y) / 2 - h - roofH };
  const m2 = { x: (B.x + R.x) / 2, y: (B.y + R.y) / 2 - h - roofH };
  // front-left plane (lit)
  ctx.beginPath();
  ctx.moveTo(L.x, L.y - h);
  ctx.lineTo(B.x, B.y - h);
  ctx.lineTo(m2.x, m2.y);
  ctx.lineTo(m1.x, m1.y);
  ctx.closePath();
  ctx.fillStyle = roof;
  ctx.fill();
  // back-right plane (shaded)
  ctx.beginPath();
  ctx.moveTo(T.x, T.y - h);
  ctx.lineTo(R.x, R.y - h);
  ctx.lineTo(m2.x, m2.y);
  ctx.lineTo(m1.x, m1.y);
  ctx.closePath();
  ctx.fillStyle = shade(roof, -0.3);
  ctx.fill();
  // gable end triangle facing us
  ctx.beginPath();
  ctx.moveTo(B.x, B.y - h);
  ctx.lineTo(R.x, R.y - h);
  ctx.lineTo(m2.x, m2.y);
  ctx.closePath();
  ctx.fillStyle = shade(roof, -0.14);
  ctx.fill();
  return m1;
}

function sawtoothRoof(ctx, top, roof, teeth) {
  const { T, R, B, L, h } = top;
  const span = { x: (R.x - L.x), y: (R.y - L.y) };
  for (let i = 0; i < teeth; i++) {
    const t0 = i / teeth;
    const t1 = (i + 1) / teeth;
    const a = { x: L.x + span.x * t0, y: L.y + span.y * t0 - h };
    const b = { x: L.x + span.x * t1, y: L.y + span.y * t1 - h };
    const peak = { x: b.x, y: b.y - 7 };
    const back = { x: b.x + (T.x - L.x) * 0.0, y: b.y - 12 };
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(peak.x, peak.y);
    ctx.closePath();
    ctx.fillStyle = i % 2 ? shade(roof, -0.12) : roof;
    ctx.fill();
    // glazing strip on the vertical of the tooth
    ctx.beginPath();
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(back.x, back.y);
    ctx.lineTo(back.x, back.y - 1);
    ctx.lineTo(b.x, b.y);
    ctx.closePath();
    ctx.fillStyle = rgba('#9fc4d4', 0.7);
    ctx.fill();
  }
}

function cylinder(ctx, x, y, rx, ry, height, color) {
  ctx.fillStyle = shade(color, -0.18);
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI);
  ctx.lineTo(x - rx, y - height);
  ctx.lineTo(x + rx, y - height);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(x, y - height, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = shade(color, 0.1);
  ctx.fill();
  // band
  ctx.strokeStyle = shade(color, -0.3);
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.ellipse(x, y - height * 0.45, rx, ry, 0, 0, Math.PI);
  ctx.stroke();
}

// kind: house | apartment | shop | office | factory | power | water | park
export function drawBuilding(ctx, kind, level, variant, night, seed) {
  const rand = rng(seed * 7919 + variant * 104729 + level * 31 + kind.length * 13);
  const v = variant / 8; // 0..1 variation knob

  if (kind === 'house') {
    const w = HW * (0.5 + v * 0.08);
    const d = HH * (0.62 + v * 0.1);
    const h = 15 + v * 8 + level * 5;
    const wall = wallColors(rand);
    const roof = PAL.roofWarm[Math.floor(rand() * PAL.roofWarm.length)];
    shadowBlob(ctx, w, d, h + 8);
    const top = boxBuilding(ctx, { w, d, h, wall, roof, night, winRows: level > 1 ? 2 : 1, winCols: 2 });
    if (level === 1) {
      gableRoof(ctx, top, 9 + v * 4, roof);
      // chimney
      if (rand() > 0.5) {
        ctx.fillStyle = shade(wall, -0.35);
        ctx.fillRect(-w * 0.45, -h - 16, 3.4, 12);
      }
      // door
      faceRect(ctx, top.L, top.B, 0.42, 0.58, 0, 7, shade(wall, -0.55));
    } else {
      // second storey set back, flat roof + parapet
      const w2 = w * 0.74;
      const d2 = d * 0.74;
      const h2 = h + 16 + v * 6;
      faceQuad(ctx, { x: -w2, y: 0 }, { x: 0, y: d2 }, h, h2, shade(wall, 0.05));
      faceQuad(ctx, { x: 0, y: d2 }, { x: w2, y: 0 }, h, h2, shade(wall, -0.2));
      ctx.beginPath();
      ctx.moveTo(0, -d2 - h2);
      ctx.lineTo(w2, -h2);
      ctx.lineTo(0, d2 - h2);
      ctx.lineTo(-w2, -h2);
      ctx.closePath();
      ctx.fillStyle = shade(roof, -0.1);
      ctx.fill();
      for (let i = 0; i < 2; i++) {
        const u = 0.24 + i * 0.34;
        faceRect(ctx, { x: -w2, y: 0 }, { x: 0, y: d2 }, u, u + 0.16, h + 4, h + 12, night ? PAL.winNight : PAL.winDay);
      }
    }
    // garden wall
    ctx.strokeStyle = rgba(shade(wall, -0.4), 0.5);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-HW * 0.9, HH * 0.1);
    ctx.lineTo(0, HH * 0.92);
    ctx.stroke();
    return;
  }

  if (kind === 'apartment') {
    const w = HW * (0.6 + v * 0.14);
    const d = HH * (0.64 + v * 0.14);
    const h = 34 + level * 10 + v * 18;
    const walls = ['#e6d8bf', '#d9c9ad', '#cbb99b', '#b4695a', '#a75d4e', '#c9cdcb', '#d5d2c6'];
    const wall = walls[Math.floor(rand() * walls.length)];
    const cols = v > 0.48 ? 3 : 2;
    const stepped = variant % 3 === 1;
    const hBase = stepped ? h * 0.6 : h;
    const floors = Math.max(3, Math.round(hBase / 12));
    const roofCol = ['#6b6f72', '#5c6266', '#7a7d7c'][Math.floor(rand() * 3)];
    shadowBlob(ctx, w, d, h + 6);
    const top = boxBuilding(ctx, {
      w, d, h: hBase, wall, roof: roofCol, night,
      winRows: floors, winCols: cols,
      topColor: shade(wall, -0.28),
    });
    faceQuad(ctx, top.L, top.B, 0, 4.2, shade(wall, -0.34));
    faceQuad(ctx, top.B, top.R, 0, 4.2, shade(wall, -0.46));
    for (let f = 1; f < floors; f++) {
      if (variant % 3 === 0 && f % 2 === 0) continue;
      const vv = (f * hBase) / floors;
      faceQuad(ctx, { x: -w, y: 0 }, { x: 0, y: d }, vv - 0.6, vv + 1.6, shade(wall, -0.44));
      ctx.strokeStyle = rgba(shade(wall, 0.32), 0.75);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-w, -vv - 2.6);
      ctx.lineTo(0, d - vv - 2.6);
      ctx.stroke();
    }
    if (variant % 2 === 0) {
      faceQuad(ctx, { x: -w, y: 0 }, { x: -w * 0.86, y: d * 0.14 }, 0, hBase, shade(wall, 0.1));
    }
    if (stepped) {
      const w2 = w * 0.7;
      const d2 = d * 0.7;
      faceQuad(ctx, { x: -w2, y: 0 }, { x: 0, y: d2 }, hBase, h, wall);
      faceQuad(ctx, { x: 0, y: d2 }, { x: w2, y: 0 }, hBase, h, shade(wall, -0.26));
      const upRows = Math.max(1, Math.round((h - hBase) / 12));
      for (let r = 0; r < upRows; r++) {
        const v0 = hBase + 3 + (r * (h - hBase - 4)) / upRows;
        const lit = night && hash2(r + 3, Math.round(h), 17) < 0.7;
        const col = night ? (lit ? PAL.winNight : '#2a3038') : PAL.winDay;
        if (lit) {
          ctx.save();
          ctx.shadowColor = WINDOW_NIGHT_GLOW;
          ctx.shadowBlur = 6;
        }
        faceRect(ctx, { x: -w2, y: 0 }, { x: 0, y: d2 }, 0.2, 0.42, v0, v0 + 3.4, col);
        faceRect(ctx, { x: -w2, y: 0 }, { x: 0, y: d2 }, 0.58, 0.8, v0, v0 + 3.4, col);
        if (lit) ctx.restore();
      }
      ctx.beginPath();
      ctx.moveTo(0, -d2 - h);
      ctx.lineTo(w2, -h);
      ctx.lineTo(0, d2 - h);
      ctx.lineTo(-w2, -h);
      ctx.closePath();
      ctx.fillStyle = shade(roofCol, 0.06);
      ctx.fill();
      ctx.strokeStyle = rgba('#ffffff', 0.16);
      ctx.lineWidth = 1.2;
      ctx.stroke();
      cylinder(ctx, w2 * 0.3, -h - d2 * 0.1, 2.8, 1.5, 4.5, '#b9b2a2');
    } else {
      ctx.beginPath();
      ctx.moveTo(0, -d - h);
      ctx.lineTo(w, -h);
      ctx.lineTo(0, d - h);
      ctx.lineTo(-w, -h);
      ctx.closePath();
      ctx.strokeStyle = rgba('#ffffff', 0.18);
      ctx.lineWidth = 1.4;
      ctx.stroke();
      const bx = -w * 0.28;
      const by = -h - d * 0.18;
      faceQuad(ctx, { x: bx, y: by }, { x: bx + w * 0.34, y: by + d * 0.34 }, h, h + 5, shade(wall, -0.12));
      faceQuad(ctx, { x: bx + w * 0.34, y: by + d * 0.34 }, { x: bx + w * 0.68, y: by }, h, h + 5, shade(wall, -0.3));
      ctx.beginPath();
      ctx.moveTo(bx, by - h - 5);
      ctx.lineTo(bx + w * 0.34, by + d * 0.34 - h - 5);
      ctx.lineTo(bx + w * 0.68, by - h - 5);
      ctx.lineTo(bx + w * 0.34, by - d * 0.34 - h - 5);
      ctx.closePath();
      ctx.fillStyle = roofCol;
      ctx.fill();
      cylinder(ctx, w * 0.34, -h - d * 0.06, 3.2, 1.7, 5.5, '#b9b2a2');
    }
    return;
  }

  if (kind === 'shop') {
    const w = HW * (0.62 + v * 0.1);
    const d = HH * (0.66 + v * 0.1);
    const h = level === 1 ? 15 + v * 5 : 24 + v * 8;
    const wall = wallColors(rand);
    const awn = ['#c4553f', '#3f7d6b', '#b6863a', '#4a6c8c'][Math.floor(rand() * 4)];
    shadowBlob(ctx, w, d, h + 6);
    const top = boxBuilding(ctx, {
      w, d, h, wall, roof: '#6e7276', night,
      winRows: level === 1 ? 1 : 2, winCols: 2, litChance: 0.2,
    });
    // shopfront glazing on the lit face
    faceRect(ctx, top.L, top.B, 0.14, 0.86, 1.5, h * 0.62, night ? '#ffd79a' : '#57707c');
    if (night) {
      ctx.save();
      ctx.shadowColor = WINDOW_NIGHT_GLOW;
      ctx.shadowBlur = 10;
      faceRect(ctx, top.L, top.B, 0.14, 0.86, 1.5, h * 0.62, rgba('#ffd79a', 0.85));
      ctx.restore();
    }
    // striped awning
    const stripes = 6;
    for (let i = 0; i < stripes; i++) {
      const u0 = 0.1 + (i * 0.8) / stripes;
      const u1 = u0 + 0.8 / stripes;
      const col = i % 2 ? '#efe6d4' : awn;
      faceQuad(ctx, top.L, top.B, h * 0.62, h * 0.62 + 4, col);
      faceRect(ctx, top.L, top.B, u0, u1, h * 0.62, h * 0.62 + 4, col);
    }
    // sign board
    faceRect(ctx, top.L, top.B, 0.2, 0.8, h - 0.5, h + 4, shade(awn, -0.15));
    ctx.beginPath();
    ctx.moveTo(0, -d - h);
    ctx.lineTo(w, -h);
    ctx.lineTo(0, d - h);
    ctx.lineTo(-w, -h);
    ctx.closePath();
    ctx.fillStyle = '#6e7276';
    ctx.fill();
    // AC box on the roof
    ctx.fillStyle = '#b6b6ac';
    ctx.fillRect(w * 0.1, -h - d * 0.35, 4.5, 3);
    return;
  }

  if (kind === 'office') {
    const w = HW * (0.6 + v * 0.1);
    const d = HH * (0.64 + v * 0.1);
    const h = 34 + level * 10 + v * 14;
    const glass = PAL.glass[Math.floor(rand() * PAL.glass.length)];
    shadowBlob(ctx, w, d, h + 6);
    faceQuad(ctx, { x: -w, y: 0 }, { x: 0, y: d }, 0, h, glass);
    faceQuad(ctx, { x: 0, y: d }, { x: w, y: 0 }, 0, h, shade(glass, -0.3));
    // floor slabs and mullions
    const floors = Math.max(4, Math.round(h / 11));
    for (let f = 1; f < floors; f++) {
      const vv = (f * h) / floors;
      faceQuad(ctx, { x: -w, y: 0 }, { x: 0, y: d }, vv, vv + 1.4, shade(glass, 0.24));
      faceQuad(ctx, { x: 0, y: d }, { x: w, y: 0 }, vv, vv + 1.4, shade(glass, -0.05));
      if (night) {
        const lit = hash2(f, Math.round(h), 11) < 0.62;
        if (lit) {
          ctx.save();
          ctx.shadowColor = WINDOW_NIGHT_GLOW;
          ctx.shadowBlur = 6;
          faceQuad(ctx, { x: -w, y: 0 }, { x: 0, y: d }, vv + 1.6, vv + 8, rgba(PAL.winNight, 0.55));
          ctx.restore();
        }
      }
    }
    for (let i = 1; i < 5; i++) {
      const u = i / 5;
      ctx.strokeStyle = rgba('#2f3b41', 0.35);
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(-w + (w) * u, (d) * u);
      ctx.lineTo(-w + (w) * u, (d) * u - h);
      ctx.stroke();
    }
    // top + parapet + antenna
    ctx.beginPath();
    ctx.moveTo(0, -d - h);
    ctx.lineTo(w, -h);
    ctx.lineTo(0, d - h);
    ctx.lineTo(-w, -h);
    ctx.closePath();
    ctx.fillStyle = shade(glass, -0.45);
    ctx.fill();
    ctx.strokeStyle = rgba('#ffffff', 0.22);
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.strokeStyle = '#8d9499';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(w * 0.1, -h - d * 0.1);
    ctx.lineTo(w * 0.1, -h - d * 0.1 - 14);
    ctx.stroke();
    ctx.fillStyle = night ? '#ff6b5e' : '#c0c4c8';
    ctx.beginPath();
    ctx.arc(w * 0.1, -h - d * 0.1 - 14, 1.6, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  if (kind === 'factory') {
    const w = HW * (0.72 + v * 0.14);
    const d = HH * (0.72 + v * 0.14);
    const h = 12 + level * 4 + v * 6;
    const walls = ['#b9b3a4', '#a9a49a', '#c3bcab', '#a97f6c', '#9d9c93'];
    const wall = walls[Math.floor(rand() * walls.length)];
    const roof = ['#6d7378', '#5f666b', '#767c80'][Math.floor(rand() * 3)];
    const roofStyle = variant % 3; // 0 sawtooth, 1 flat with skylights, 2 shallow gable
    shadowBlob(ctx, w, d, h + 26);
    const top = boxBuilding(ctx, { w, d, h, wall, roof, night, winRows: 1, winCols: 3, litChance: 0.3 });
    if (roofStyle === 0) {
      sawtoothRoof(ctx, top, roof, 3);
    } else if (roofStyle === 1) {
      ctx.beginPath();
      ctx.moveTo(0, -d - h);
      ctx.lineTo(w, -h);
      ctx.lineTo(0, d - h);
      ctx.lineTo(-w, -h);
      ctx.closePath();
      ctx.fillStyle = roof;
      ctx.fill();
      for (let i = -1; i <= 1; i++) {
        ctx.strokeStyle = rgba('#9fc4d4', 0.55);
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(i * w * 0.42 - w * 0.1, -h + i * d * 0.1 - d * 0.42);
        ctx.lineTo(i * w * 0.42 + w * 0.42, -h + i * d * 0.1 + d * 0.42);
        ctx.stroke();
      }
    } else {
      gableRoof(ctx, top, 6, roof);
    }
    const chimneyH = 18 + v * 18;
    const cx = w * (0.3 + v * 0.3);
    if (variant % 4 !== 3) {
      ctx.fillStyle = shade('#9a9a92', -0.1);
      ctx.fillRect(cx, -h - chimneyH, 4.2, chimneyH);
      ctx.fillStyle = '#d8d3c6';
      ctx.fillRect(cx, -h - chimneyH + 6, 4.2, 3);
      ctx.fillStyle = shade('#9a9a92', -0.35);
      ctx.fillRect(cx, -h - chimneyH - 1, 4.2, 2.4);
    }
    if (variant % 2 === 1) {
      ctx.fillStyle = shade('#9a9a92', -0.05);
      ctx.fillRect(-w * 0.55, -h - 14, 3.2, 14);
    }
    cylinder(ctx, -w * 0.45, -h * 0.18, 4.6, 2.4, 8 + v * 4, '#b3b7b2');
    if (level > 1) {
      const w2 = w * 0.6;
      const d2 = d * 0.6;
      faceQuad(ctx, { x: -w2 - 2, y: d * 0.3 }, { x: -2, y: d * 0.3 + d2 }, 0, h * 0.75, shade(wall, 0.05));
      faceQuad(ctx, { x: -2, y: d * 0.3 + d2 }, { x: w2 - 2, y: d * 0.3 }, 0, h * 0.75, shade(wall, -0.22));
      ctx.beginPath();
      ctx.moveTo(-2, d * 0.3 - d2 - h * 0.75);
      ctx.lineTo(w2 - 2, d * 0.3 - h * 0.75);
      ctx.lineTo(-2, d * 0.3 + d2 - h * 0.75);
      ctx.lineTo(-w2 - 2, d * 0.3 - h * 0.75);
      ctx.closePath();
      ctx.fillStyle = shade(roof, -0.05);
      ctx.fill();
    }
    return;
  }

  if (kind === 'power') {
    const w = HW * 0.8;
    const d = HH * 0.8;
    const h = 16;
    shadowBlob(ctx, w, d, 54);
    const wall = '#b7b0a0';
    const top = boxBuilding(ctx, { w, d, h, wall, roof: '#5e6a6f', night, winRows: 1, winCols: 3, litChance: 0.5 });
    ctx.beginPath();
    ctx.moveTo(0, -d - h);
    ctx.lineTo(w, -h);
    ctx.lineTo(0, d - h);
    ctx.lineTo(-w, -h);
    ctx.closePath();
    ctx.fillStyle = '#5e6a6f';
    ctx.fill();
    // cooling tower: hyperboloid silhouette
    const cx = w * 0.34;
    const baseY = -h * 0.1;
    const tw = 7.5;
    const topW = 5.4;
    const th = 44;
    ctx.beginPath();
    ctx.moveTo(cx - tw, baseY);
    ctx.bezierCurveTo(cx - tw * 0.82, baseY - th * 0.45, cx - topW, baseY - th * 0.7, cx - topW, baseY - th);
    ctx.lineTo(cx + topW, baseY - th);
    ctx.bezierCurveTo(cx + topW, baseY - th * 0.7, cx + tw * 0.82, baseY - th * 0.45, cx + tw, baseY);
    ctx.closePath();
    const g = ctx.createLinearGradient(cx - tw, 0, cx + tw, 0);
    g.addColorStop(0, '#d5d2c6');
    g.addColorStop(0.55, '#b9b5a8');
    g.addColorStop(1, '#8e8b80');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = rgba('#6e6b62', 0.5);
    ctx.lineWidth = 0.8;
    for (let i = 1; i < 4; i++) {
      const yy = baseY - (th * i) / 4;
      ctx.beginPath();
      ctx.moveTo(cx - tw * (1 - i * 0.04), yy);
      ctx.lineTo(cx + tw * (1 - i * 0.04), yy);
      ctx.stroke();
    }
    // second stack
    ctx.fillStyle = '#9d9a90';
    ctx.fillRect(-w * 0.62, -h - 30, 4.6, 30);
    ctx.fillStyle = '#d8d3c6';
    ctx.fillRect(-w * 0.62, -h - 26, 4.6, 3);
    // transformer yard
    ctx.fillStyle = '#8f948f';
    ctx.fillRect(-w * 0.2, -h * 0.4, 6, 3.4);
    return;
  }

  if (kind === 'water') {
    const w = HW * 0.6;
    const d = HH * 0.6;
    shadowBlob(ctx, w, d, 50);
    // legs
    ctx.fillStyle = '#8d8a80';
    const legH = 24;
    for (const [lx, ly] of [[-w * 0.6, d * 0.1], [w * 0.55, d * 0.05], [0, d * 0.7]]) {
      ctx.fillRect(lx, ly - legH, 2.4, legH);
    }
    // cross braces
    ctx.strokeStyle = rgba('#7d7a72', 0.8);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-w * 0.6, -legH * 0.55);
    ctx.lineTo(w * 0.55, -legH * 0.45);
    ctx.stroke();
    // tank
    cylinder(ctx, 0, -legH, 8.6, 4.2, 15, '#cfd3d0');
    // conical roof
    ctx.beginPath();
    ctx.ellipse(0, -legH - 15, 8.6, 4.2, 0, Math.PI, 0);
    ctx.lineTo(0, -legH - 23);
    ctx.closePath();
    ctx.fillStyle = '#8f9a9e';
    ctx.fill();
    ctx.strokeStyle = rgba('#ffffff', 0.25);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(0, -legH - 15, 8.6, 4.2, 0, Math.PI, 0);
    ctx.stroke();
    return;
  }

  if (kind === 'park') {
    // path
    ctx.strokeStyle = rgba('#c9bb96', 0.9);
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(-HW * 0.7, HH * 0.2);
    ctx.quadraticCurveTo(0, HH * 0.1, HW * 0.6, -HH * 0.3);
    ctx.stroke();
    // pond
    ctx.beginPath();
    ctx.ellipse(-HW * 0.24, HH * 0.24, 8.5, 4.4, 0, 0, Math.PI * 2);
    ctx.fillStyle = PAL.water;
    ctx.fill();
    ctx.strokeStyle = rgba('#ffffff', 0.22);
    ctx.lineWidth = 1;
    ctx.stroke();
    // trees
    drawTree(ctx, HW * 0.38, -HH * 0.12, 0.95, '#5d8a45');
    drawTree(ctx, -HW * 0.42, -HH * 0.5, 0.8, '#68924c');
    if (variant % 2 === 0) drawTree(ctx, HW * 0.1, -HH * 0.72, 0.7, '#547f3f');
    // bench
    ctx.fillStyle = '#8a6b4a';
    ctx.fillRect(HW * 0.12, HH * 0.5, 6, 2);
    return;
  }
}

// Bounds of a sprite in local tile coords (origin = tile centre on the ground).
export function spriteBounds(kind, level) {
  let top = -60;
  if (kind === 'apartment') top = -(40 + level * 12 + 12 + 26);
  else if (kind === 'office') top = -(34 + level * 10 + 14 + 22);
  else if (kind === 'power') top = -86;
  else if (kind === 'water') top = -50;
  else if (kind === 'factory') top = -62;
  else if (kind === 'shop') top = level === 1 ? -34 : -44;
  else if (kind === 'house') top = level === 1 ? -42 : -54;
  else if (kind === 'park') top = -34;
  return { l: -HW - 14, t: top, r: HW + 16, b: HH + 22 };
}

export function drawTreeTile(ctx, tx, ty, variant, night) {
  const c = tileToWorld(tx, ty);
  const s = 0.8 + hash2(tx, ty, 21) * 0.5;
  shadowBlob(ctx, 6 * s, 3 * s, 10 * s, 0.16);
  drawTree(ctx, c.x + (hash2(tx, ty, 5) - 0.5) * 8, c.y + (hash2(tx, ty, 6) - 0.5) * 5, s,
    ['#5d8a45', '#6a9350', '#547f3f', '#739b57'][Math.floor(hash2(tx, ty, 9) * 4)]);
}

// soft round glow used for street lamps at night
export function makeGlow(color) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, rgba(color, 0.9));
  g.addColorStop(0.35, rgba(color, 0.34));
  g.addColorStop(1, rgba(color, 0));
  c.fillStyle = g;
  c.fillRect(0, 0, 64, 64);
  return cv;
}
