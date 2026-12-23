// Camera, sprite cache and the frame. Ground is batched by colour, buildings
// are blitted from sprites baked once per (kind, level, variant, light, zoom).
import { clamp, clamp01, lerp, smooth, mixHex, rgba, hash2 } from './util.js';
import { TILE_W, TILE_H, HW, HH, PAL, drawBuilding, spriteBounds, drawTreeTile, makeGlow, tileToWorld, worldToTile } from './art.js';
import { G, T, idx, inBounds } from './world.js';

const ZOOM_BUCKETS = [0.5, 0.6, 0.72, 0.86, 1.0, 1.18, 1.4, 1.65, 1.95, 2.3];
const SPRITE_CACHE_MAX = 140;

const SKY = [
  [0, '#0a1024', '#16203a'],
  [4.5, '#101a34', '#243257'],
  [6.0, '#2c3560', '#c4795a'],
  [7.5, '#5d87ad', '#cfd9dd'],
  [12, '#78a9cf', '#d6e5ee'],
  [16.5, '#6f9ec6', '#d9dfe2'],
  [18.0, '#3d3a66', '#e08a5c'],
  [19.5, '#1b2340', '#3a3a63'],
  [21, '#0c1329', '#18213b'],
  [24, '#0a1024', '#16203a'],
];

export function lightEnv(hour) {
  const h = ((hour % 24) + 24) % 24;
  let night;
  if (h >= 20 || h < 5) night = 1;
  else if (h < 7.5) night = 1 - smooth((h - 5) / 2.5);
  else if (h < 17.5) night = 0;
  else night = smooth((h - 17.5) / 2.5);
  // warm light at sunrise and sunset
  const bump = (c, w) => Math.exp(-((h - c) * (h - c)) / (w * w));
  const warm = clamp01(bump(6.4, 1.5) * 0.9 + bump(18.4, 1.6) * 1.0);
  let top = SKY[0][1];
  let bot = SKY[0][2];
  for (let i = 0; i < SKY.length - 1; i++) {
    const [h0, t0, b0] = SKY[i];
    const [h1, t1, b1] = SKY[i + 1];
    if (h >= h0 && h <= h1) {
      const t = smooth((h - h0) / (h1 - h0));
      top = mixHex(t0, t1, t);
      bot = mixHex(b0, b1, t);
      break;
    }
  }
  const tint = mixHex(mixHex('#ffffff', '#41508c', night * 0.55), '#ffb27a', warm * 0.1);
  return { night, warm, top, bot, tint };
}

function bucketFor(zoom) {
  for (const b of ZOOM_BUCKETS) if (b >= zoom - 0.001) return b;
  return ZOOM_BUCKETS[ZOOM_BUCKETS.length - 1];
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.dpr = 1;
    this.cam = { x: 0, y: 0, zoom: 1 };
    this.cache = new Map();
    this.glow = makeGlow('#ffcf8a');
    this.view = { w: 0, h: 0 };
    this.stats = { sprites: 0, tiles: 0 };
    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.dpr = dpr;
    this.view = { w, h };
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.cache.clear();
  }

  worldCenter() {
    const c = tileToWorld(G / 2, G / 2);
    return c;
  }

  centerOnMap() {
    const c = this.worldCenter();
    this.cam.zoom = 1;
    this.cam.x = this.view.w / 2 - c.x * this.cam.zoom;
    this.cam.y = this.view.h / 2 - c.y * this.cam.zoom;
    this.clampCam();
  }

  clampCam() {
    // keep the map centre within the viewport, with a little give at the edges
    const c = this.worldCenter();
    const cx = c.x * this.cam.zoom + this.cam.x;
    const cy = c.y * this.cam.zoom + this.cam.y;
    const mx = Math.min(this.view.w * 0.46, 220);
    const my = Math.min(this.view.h * 0.42, 260);
    if (cx < mx) this.cam.x += mx - cx;
    if (cx > this.view.w - mx) this.cam.x -= cx - (this.view.w - mx);
    if (cy < my) this.cam.y += my - cy;
    if (cy > this.view.h - my) this.cam.y -= cy - (this.view.h - my);
  }

  screenToWorld(sx, sy) {
    return { x: (sx - this.cam.x) / this.cam.zoom, y: (sy - this.cam.y) / this.cam.zoom };
  }

  worldToScreen(wx, wy) {
    return { x: wx * this.cam.zoom + this.cam.x, y: wy * this.cam.zoom + this.cam.y };
  }

  tileAt(sx, sy) {
    const w = this.screenToWorld(sx, sy);
    const t = worldToTile(w.x, w.y);
    return inBounds(t.x, t.y) ? t : null;
  }

  sprite(state, kind, level, variant, night, zoom) {
    const bucket = bucketFor(zoom);
    const key = `${kind}|${level}|${variant}|${night ? 1 : 0}|${bucket}`;
    const hit = this.cache.get(key);
    if (hit) {
      // refresh LRU order
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit;
    }
    const b = spriteBounds(kind, level);
    const w = b.r - b.l;
    const h = b.b - b.t;
    const S = Math.min(bucket * this.dpr, 3.2);
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.ceil(w * S));
    cv.height = Math.max(1, Math.ceil(h * S));
    const c = cv.getContext('2d');
    c.scale(S, S);
    c.translate(-b.l, -b.t);
    const seed = variant * 37 + level * 11 + kind.length * 5;
    if (kind === '__tree') drawTreeTile(c, 0, 0, variant, night);
    else drawBuilding(c, kind, level, variant, night, seed);
    const spr = { cv, w, h, l: b.l, t: b.t };
    if (this.cache.size >= SPRITE_CACHE_MAX) {
      const first = this.cache.keys().next().value;
      this.cache.delete(first);
    }
    this.cache.set(key, spr);
    this.stats.sprites = this.cache.size;
    return spr;
  }

  groundColor(state, x, y, night) {
    const i = idx(x, y);
    const t = state.type[i];
    if (t === T.ROAD) return PAL.road;
    const s = hash2(x >> 1, y >> 1, 7);
    const base = PAL.grass[Math.floor(s * PAL.grass.length) % PAL.grass.length];
    return base;
  }

  draw(state, env, opts) {
    const { ctx, dpr, cam } = this;
    const W = this.view.w;
    const H = this.view.h;
    const zoom = cam.zoom;
    const particles = opts.particles || [];
    const highlight = opts.highlight;

    // sky
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, env.top);
    g.addColorStop(1, env.bot);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // camera transform
    ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * cam.x, dpr * cam.y);

    const viewL = -cam.x / zoom - 80;
    const viewR = (W - cam.x) / zoom + 80;
    const viewT = -cam.y / zoom - 220;
    const viewB = (H - cam.y) / zoom + 80;

    // ---- pass 1: ground, batched by colour
    const buckets = new Map();
    const zoneBuckets = new Map();
    let tileCount = 0;
    const diag = [];
    for (let s = 0; s <= 2 * G - 2; s++) {
      const x0 = Math.max(0, s - G + 1);
      const x1 = Math.min(G - 1, s);
      for (let x = x0; x <= x1; x++) {
        const y = s - x;
        const wx = (x - y) * HW;
        const wy = (x + y) * HH;
        if (wx < viewL || wx > viewR || wy < viewT || wy > viewB) continue;
        diag.push(x, y);
        tileCount++;
        const i = idx(x, y);
        const t = state.type[i];
        const col = this.groundColor(state, x, y, env.night);
        let arr = buckets.get(col);
        if (!arr) buckets.set(col, (arr = []));
        arr.push(wx, wy);
        if ((t === T.RES || t === T.COM || t === T.IND) && state.lvl[i] === 0) {
          const zc = t === T.RES ? '#79c063' : t === T.COM ? '#59a0dd' : '#e0b447';
          let z = zoneBuckets.get(zc);
          if (!z) zoneBuckets.set(zc, (z = []));
          z.push(wx, wy);
        }
      }
    }

    // hinterland: a plain behind the playable map so the edge never shows sky
    {
      const cx0 = 0;
      const cy0 = ((G - 1) / 2) * 2 * HH;
      const hw0 = (G - 1) * HW + 620;
      const hh0 = (G - 1) * HH + 310;
      ctx.beginPath();
      ctx.moveTo(cx0, cy0 - hh0);
      ctx.lineTo(cx0 + hw0, cy0);
      ctx.lineTo(cx0, cy0 + hh0);
      ctx.lineTo(cx0 - hw0, cy0);
      ctx.closePath();
      ctx.fillStyle = '#5d7849';
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(cx0, cy0 - hh0 + 26);
      ctx.lineTo(cx0 + hw0 - 26, cy0);
      ctx.lineTo(cx0, cy0 + hh0 - 26);
      ctx.lineTo(cx0 - hw0 + 26, cy0);
      ctx.closePath();
      ctx.strokeStyle = 'rgba(38,52,30,0.35)';
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    for (const [col, arr] of buckets) {
      ctx.beginPath();
      for (let i = 0; i < arr.length; i += 2) {
        const wx = arr[i];
        const wy = arr[i + 1];
        ctx.moveTo(wx, wy - HH);
        ctx.lineTo(wx + HW, wy);
        ctx.lineTo(wx, wy + HH);
        ctx.lineTo(wx - HW, wy);
        ctx.closePath();
      }
      ctx.fillStyle = col;
      ctx.fill();
    }

    // zone tints
    for (const [col, arr] of zoneBuckets) {
      ctx.beginPath();
      for (let i = 0; i < arr.length; i += 2) {
        const wx = arr[i];
        const wy = arr[i + 1];
        ctx.moveTo(wx, wy - HH);
        ctx.lineTo(wx + HW, wy);
        ctx.lineTo(wx, wy + HH);
        ctx.lineTo(wx - HW, wy);
        ctx.closePath();
      }
      ctx.fillStyle = rgba(col, 0.34);
      ctx.fill();
      ctx.strokeStyle = rgba(col, 0.62);
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // grid (skipping asphalt, where it only reads as seams)
    ctx.beginPath();
    for (let i = 0; i < diag.length; i += 2) {
      const x = diag[i];
      const y = diag[i + 1];
      if (state.type[idx(x, y)] === T.ROAD) continue;
      const wx = (x - y) * HW;
      const wy = (x + y) * HH;
      ctx.moveTo(wx, wy - HH);
      ctx.lineTo(wx + HW, wy);
      ctx.lineTo(wx, wy + HH);
      ctx.lineTo(wx - HW, wy);
    }
    ctx.strokeStyle = rgba('#25331d', 0.1);
    ctx.lineWidth = 1;
    ctx.stroke();

    // centre dashes on straight road runs
    ctx.beginPath();
    let dash = false;
    for (let i = 0; i < diag.length; i += 2) {
      const x = diag[i];
      const y = diag[i + 1];
      if (state.type[idx(x, y)] !== T.ROAD) continue;
      const nx = x > 0 && state.type[idx(x - 1, y)] === T.ROAD;
      const px = x < G - 1 && state.type[idx(x + 1, y)] === T.ROAD;
      const ny = y > 0 && state.type[idx(x, y - 1)] === T.ROAD;
      const py = y < G - 1 && state.type[idx(x, y + 1)] === T.ROAD;
      const wx = (x - y) * HW;
      const wy = (x + y) * HH;
      if (nx && px && !ny && !py) {
        ctx.moveTo(wx - HW * 0.55, wy - HH * 0.55);
        ctx.lineTo(wx + HW * 0.55, wy + HH * 0.55);
        dash = true;
      } else if (ny && py && !nx && !px) {
        ctx.moveTo(wx + HW * 0.55, wy - HH * 0.55);
        ctx.lineTo(wx - HW * 0.55, wy + HH * 0.55);
        dash = true;
      }
    }
    if (dash) {
      ctx.strokeStyle = rgba('#d8cfae', 0.22);
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 6]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // road kerbs, one path
    ctx.beginPath();
    let anyKerb = false;
    for (let i = 0; i < diag.length; i += 2) {
      const x = diag[i];
      const y = diag[i + 1];
      if (state.type[idx(x, y)] !== T.ROAD) continue;
      const wx = (x - y) * HW;
      const wy = (x + y) * HH;
      const nbr = {
        nx: x > 0 && state.type[idx(x - 1, y)] === T.ROAD,
        px: x < G - 1 && state.type[idx(x + 1, y)] === T.ROAD,
        ny: y > 0 && state.type[idx(x, y - 1)] === T.ROAD,
        py: y < G - 1 && state.type[idx(x, y + 1)] === T.ROAD,
      };
      const edges = [
        [wx, wy - HH, wx + HW, wy, nbr.ny],
        [wx + HW, wy, wx, wy + HH, nbr.px],
        [wx, wy + HH, wx - HW, wy, nbr.py],
        [wx - HW, wy, wx, wy - HH, nbr.nx],
      ];
      for (const [x1, y1, x2, y2, isRoad] of edges) {
        if (isRoad) continue;
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        anyKerb = true;
      }
    }
    if (anyKerb) {
      ctx.strokeStyle = rgba(PAL.kerb, 0.5);
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }

    // ---- pass 2: buildings, trees, lights (diagonal order = correct overlap)
    const nightF = env.night;
    const tall = [];
    for (let i = 0; i < diag.length; i += 2) {
      const x = diag[i];
      const y = diag[i + 1];
      const id = idx(x, y);
      const t = state.type[id];
      const wx = (x - y) * HW;
      const wy = (x + y) * HH;
      if (t === T.EMPTY) {
        if (state.tree[id]) {
          const v = Math.floor(hash2(x, y, 3) * 4);
          const spr = this.sprite(state, '__tree', 1, v, false, zoom);
          ctx.drawImage(spr.cv, wx + spr.l, wy + spr.t, spr.w, spr.h);
        }
        continue;
      }
      if (t === T.ROAD) {
        if (nightF > 0.05 && (x * 3 + y * 5) % 7 === 0) {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = 0.5 * nightF;
          const s = 26;
          ctx.drawImage(this.glow, wx - s / 2, wy - HH - s / 2 + 2, s, s);
          ctx.globalAlpha = 1;
          ctx.globalCompositeOperation = 'source-over';
        }
        continue;
      }
      const lvl = state.lvl[id];
      if (!lvl) {
        if (t === T.POWER || t === T.WATER) {
          // unbuilt service plot: small marker
          ctx.fillStyle = rgba('#8b8f7a', 0.5);
          ctx.fillRect(wx - 3, wy - 3, 6, 6);
        }
        continue;
      }
      const kind = t === T.RES ? 'house' : t === T.COM ? 'shop' : t === T.IND ? 'factory' : t === T.POWER ? 'power' : t === T.WATER ? 'water' : t === T.PARK ? 'park' : null;
      if (!kind) continue;
      let k = kind;
      if (t === T.RES && lvl >= 3) k = 'apartment';
      if (t === T.COM && lvl >= 3) k = 'office';
      const variant = state.variant[id] % 8;
      const spr = this.sprite(state, k, lvl, variant, false, zoom);
      ctx.drawImage(spr.cv, wx + spr.l, wy + spr.t, spr.w, spr.h);
      if (nightF > 0.04) {
        const sn = this.sprite(state, k, lvl, variant, true, zoom);
        ctx.globalAlpha = nightF;
        ctx.drawImage(sn.cv, wx + spr.l, wy + spr.t, spr.w, spr.h);
        ctx.globalAlpha = 1;
      }
      if (lvl >= 2 && (t === T.RES || t === T.COM)) tall.push(wx, wy, lvl);
    }

    // ---- pass 3: overlays in screen space
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (highlight) {
      const wx = (highlight.x - highlight.y) * HW;
      const wy = (highlight.x + highlight.y) * HH;
      ctx.save();
      ctx.translate(cam.x, cam.y);
      ctx.scale(zoom, zoom);
      ctx.beginPath();
      ctx.moveTo(wx, wy - HH);
      ctx.lineTo(wx + HW, wy);
      ctx.lineTo(wx, wy + HH);
      ctx.lineTo(wx - HW, wy);
      ctx.closePath();
      ctx.fillStyle = rgba(highlight.color || '#ffffff', 0.28);
      ctx.fill();
      ctx.strokeStyle = rgba(highlight.color || '#ffffff', 0.95);
      ctx.lineWidth = 2 / zoom;
      ctx.stroke();
      ctx.restore();
    }

    // particles: floating cost text
    if (particles.length) {
      ctx.save();
      ctx.translate(cam.x, cam.y);
      ctx.scale(zoom, zoom);
      ctx.textAlign = 'center';
      for (const p of particles) {
        const t = p.life / p.max;
        ctx.globalAlpha = clamp01(t * 1.4);
        ctx.font = `600 ${13 / Math.max(0.8, zoom)}px ui-sans-serif, system-ui, sans-serif`;
        ctx.fillStyle = p.color;
        ctx.strokeStyle = 'rgba(8,12,18,0.55)';
        ctx.lineWidth = 3 / zoom;
        ctx.strokeText(p.text, p.x, p.y - (1 - t) * 26);
        ctx.fillText(p.text, p.x, p.y - (1 - t) * 26);
      }
      ctx.globalAlpha = 1;
      ctx.restore();
    }

    // ambient light + vignette
    if (env.night > 0.01 || env.warm > 0.01) {
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = env.tint;
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
    }
    const vg = ctx.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.35, W / 2, H * 0.5, Math.max(W, H) * 0.8);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, `rgba(6,10,18,${0.16 + env.night * 0.16})`);
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);

    this.stats.tiles = tileCount;
  }
}
