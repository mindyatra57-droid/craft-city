// Boot, input, the clock and the frame loop.
import { Renderer, lightEnv } from './render.js';
import { G, T, DAY_MS, idx, inBounds, newCity, place, canPlace, tickDay, saveCity, loadCity, clearSave, takeLoan, COST, TOOLS } from './world.js';
import { UI } from './ui.js';
import { clamp, hash2, fmtMoney } from './util.js';
import { tileToWorld, HW, HH } from './art.js';

const params = new URLSearchParams(location.search);
const DEBUG = params.has('demo') || params.has('bench');

const canvas = document.getElementById('scene');
const renderer = new Renderer(canvas);

let loaded = loadCity();
let state = loaded ? loaded.state : newCity();
let camera = renderer.cam;
if (loaded && loaded.camera) {
  camera.x = loaded.camera.x;
  camera.y = loaded.camera.y;
  camera.zoom = loaded.camera.zoom;
} else {
  camera.zoom = 0.72;
  renderer.centerOnMap();
  camera.zoom = 0.72;
}

const particles = [];
let dirty = true;
let lastNight = -1;
let lastWarm = -1;
let lastUI = 0;
let lastSave = 0;
let selectedTool = null;
let highlight = null;
let highlightUntil = 0;

// ---------------------------------------------------------------- ui
const ui = new UI({
  onTool(id) {
    selectedTool = selectedTool === id ? null : id;
    ui.setTool(selectedTool);
  },
  onSpeed() {
    const order = [1, 2, 3, 0];
    const i = order.indexOf(state.speed);
    state.speed = order[(i + 1) % order.length];
    ui.update(state, lightEnv(state.hour));
    ui.toast(state.speed === 0 ? 'Paused' : `Speed ${state.speed}×`, 1100);
  },
  onSave() {
    doSave(true);
  },
  onNewCity() {
    clearSave();
    state = newCity();
    tickDay(state);
    camera.zoom = 0.72;
    renderer.centerOnMap();
    selectedTool = null;
    ui.setTool(null);
    dirty = true;
    doSave(true);
    ui.toast('New map, clean slate');
  },
});

ui.setTool(null);
tickDay(state);

function doSave(explicit) {
  if (DEBUG) {
    ui.setSaveState('debug');
    return;
  }
  const ok = saveCity(state, camera);
  ui.setSaveState(ok ? (explicit ? 'saved' : 'auto') : 'not saved');
  if (explicit) ui.toast(ok ? 'City saved on this phone' : 'Could not save on this device');
  lastSave = performance.now();
}

const nudges = {};
function growthNudges() {
  const s = state.stats;
  let zoned = 0;
  for (let i = 0; i < G * G; i++) {
    const t = state.type[i];
    if (t === T.RES || t === T.COM || t === T.IND) zoned++;
  }
  if (zoned === 0) return;
  if (s.powerCap === 0 && !nudges.power) {
    nudges.power = 1;
    ui.toast('Plots need power: build a power plant', 2400);
  } else if (s.waterCap === 0 && !nudges.water) {
    nudges.water = 1;
    ui.toast('Plots need water: build a water tower', 2400);
  } else if (s.powerCap > 0 && s.powerUsed >= s.powerCap && !nudges.powerFull) {
    nudges.powerFull = 1;
    ui.toast('Power is maxed out, add another plant', 2200);
  } else if (s.waterCap > 0 && s.waterUsed >= s.waterCap && !nudges.waterFull) {
    nudges.waterFull = 1;
    ui.toast('Water is maxed out, add another tower', 2200);
  }
}

// ---------------------------------------------------------------- input
const ptrs = new Map();
let gesture = null;
let longPress = 0;
let lastInvalidToast = 0;

function canvasPoint(e) {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

function tileUnder(pt) {
  return renderer.tileAt(pt.x, pt.y);
}

function paintTile(tx, ty) {
  if (!selectedTool) return;
  const res = place(state, selectedTool, tx, ty);
  if (!res.ok) {
    if (res.reason && performance.now() - lastInvalidToast > 1400) {
      ui.toast(res.reason);
      lastInvalidToast = performance.now();
    }
    return;
  }
  const c = tileToWorld(tx, ty);
  const label = res.refund ? `+${fmtMoney(res.refund - COST.bulldoze)}` : `-${fmtMoney(res.spent)}`;
  particles.push({
    x: c.x, y: c.y - 6, text: label, life: 900, max: 900,
    color: res.refund ? '#a9e6bd' : '#ffd9a0',
  });
  if (res.refund) {
    particles.push({ x: c.x, y: c.y - 6, text: '', life: 1, max: 1, color: '#fff' });
  }
  highlight = { x: tx, y: ty, color: res.refund ? '#8fe0a8' : '#ffd9a0' };
  highlightUntil = performance.now() + 260;
  dirty = true;
  if (navigator.vibrate) navigator.vibrate(8);
}

function startPaint() {
  if (!selectedTool) return;
  const paintable = ['road', 'res', 'com', 'ind', 'park', 'bulldoze'];
  if (!paintable.includes(selectedTool)) return;
  gesture.mode = 'paint';
  if (navigator.vibrate) navigator.vibrate(6);
  const t = tileUnder({ x: gesture.x, y: gesture.y });
  if (t) {
    gesture.lastTile = t;
    paintTile(t.x, t.y);
  }
  ui.toast('Keep dragging to paint', 900);
}

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  const p = canvasPoint(e);
  ptrs.set(e.pointerId, p);
  if (ptrs.size === 1) {
    gesture = {
      mode: 'idle',
      x: p.x, y: p.y,
      startX: p.x, startY: p.y,
      camX: camera.x, camY: camera.y,
      lastTile: null,
      t0: performance.now(),
    };
    clearTimeout(longPress);
    longPress = setTimeout(() => {
      if (gesture && gesture.mode === 'idle') startPaint();
    }, 240);
  } else if (ptrs.size === 2) {
    clearTimeout(longPress);
    const [a, b] = [...ptrs.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    gesture = {
      mode: 'pinch',
      d0: d,
      zoom0: camera.zoom,
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      camX: camera.x,
      camY: camera.y,
    };
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (!ptrs.has(e.pointerId)) return;
  const p = canvasPoint(e);
  ptrs.set(e.pointerId, p);

  if (gesture && gesture.mode === 'pinch' && ptrs.size >= 2) {
    const [a, b] = [...ptrs.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const z = clamp(gesture.zoom0 * (d / Math.max(1, gesture.d0)), minZoom(), 2.4);
    const wx = (gesture.mid.x - gesture.camX) / gesture.zoom0;
    const wy = (gesture.mid.y - gesture.camY) / gesture.zoom0;
    camera.zoom = z;
    camera.x = mid.x - wx * z;
    camera.y = mid.y - wy * z;
    renderer.clampCam();
    dirty = true;
    return;
  }

  if (!gesture) return;
  const dx = p.x - gesture.startX;
  const dy = p.y - gesture.startY;

  if (gesture.mode === 'paint') {
    const t = tileUnder(p);
    if (t && (!gesture.lastTile || t.x !== gesture.lastTile.x || t.y !== gesture.lastTile.y)) {
      // walk the tiles between the last one and this one so fast drags do not skip
      const lt = gesture.lastTile;
      if (lt) {
        const steps = Math.max(Math.abs(t.x - lt.x), Math.abs(t.y - lt.y));
        for (let s = 1; s <= steps; s++) {
          const tx = Math.round(lt.x + ((t.x - lt.x) * s) / steps);
          const ty = Math.round(lt.y + ((t.y - lt.y) * s) / steps);
          if (tx !== t.x || ty !== t.y) paintTile(tx, ty);
        }
      }
      paintTile(t.x, t.y);
      gesture.lastTile = t;
    }
    return;
  }

  if (gesture.mode === 'idle' && Math.hypot(dx, dy) > 11) {
    clearTimeout(longPress);
    gesture.mode = 'pan';
  }
  if (gesture.mode === 'pan') {
    camera.x = gesture.camX + dx;
    camera.y = gesture.camY + dy;
    renderer.clampCam();
    dirty = true;
  }
});

function endPointer(e) {
  ptrs.delete(e.pointerId);
  clearTimeout(longPress);
  if (!gesture) return;
  if (gesture.mode === 'idle' && ptrs.size === 0) {
    const dt = performance.now() - gesture.t0;
    if (dt < 700) {
      const t = tileUnder({ x: gesture.x, y: gesture.y });
      if (t) {
        if (!selectedTool) {
          ui.toast('Pick a tool below, then tap the map', 1500);
        } else {
          paintTile(t.x, t.y);
        }
      }
    }
  }
  if (ptrs.size === 0) gesture = null;
  else if (ptrs.size === 1) {
    const [p] = [...ptrs.values()];
    gesture = {
      mode: 'pan', x: p.x, y: p.y, startX: p.x, startY: p.y,
      camX: camera.x, camY: camera.y, lastTile: null, t0: performance.now(),
    };
  }
}

canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// desktop convenience
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const p = canvasPoint(e);
  const wx = (p.x - camera.x) / camera.zoom;
  const wy = (p.y - camera.y) / camera.zoom;
  const z = clamp(camera.zoom * (e.deltaY < 0 ? 1.12 : 0.89), minZoom(), 2.4);
  camera.zoom = z;
  camera.x = p.x - wx * z;
  camera.y = p.y - wy * z;
  renderer.clampCam();
  dirty = true;
}, { passive: false });

function minZoom() {
  const mapW = G * 64 + 240;
  const mapH = G * 32 + 320;
  return clamp(Math.min(window.innerWidth / mapW, window.innerHeight / mapH), 0.26, 1);
}

window.addEventListener('resize', () => {
  renderer.resize();
  renderer.clampCam();
  dirty = true;
});

// ---------------------------------------------------------------- loop
let last = performance.now();
let accSave = 0;

function frame(ts) {
  const dt = Math.min(64, ts - last);
  last = ts;

  if (state.speed > 0) {
    const dh = (dt / DAY_MS) * 24 * state.speed;
    state.hour += dh;
    while (state.hour >= 24) {
      state.hour -= 24;
      state.day++;
      const r = tickDay(state);
      dirty = true;
      growthNudges();
      if (state.day === 2) ui.toast('Your first day is booked', 1600);
      if (r && state.money < 0 && state.debt === 0) ui.toast('You are in the red · clear something or take a loan', 2400);
    }
    dirty = true;
  }

  // particles
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    if (p.life <= 0) particles.splice(i, 1);
  }
  if (highlight && performance.now() > highlightUntil) highlight = null;

  const env = lightEnv(state.hour);
  const lightChanged = Math.abs(env.night - lastNight) > 0.004 || Math.abs(env.warm - lastWarm) > 0.012;
  if (dirty || lightChanged || particles.length) {
    renderer.draw(state, env, { particles, highlight });
    lastNight = env.night;
    lastWarm = env.warm;
    dirty = false;
  }

  if (ts - lastUI > 180) {
    ui.update(state, env);
    lastUI = ts;
  }
  if (ts - accSave > 5000) {
    accSave = ts;
    doSave(false);
  }
  requestAnimationFrame(frame);
}

// expose for testing / benchmarking
window.__game = {
  get state() { return state; },
  renderer,
  draw() { renderer.draw(state, lightEnv(state.hour), { particles, highlight }); },
  tick: () => tickDay(state),
  setTool: (id) => { selectedTool = id; ui.setTool(id); },
};

// ---------------------------------------------------------------- demo + bench
if (params.has('demo')) {
  const days = Number(params.get('demo')) || 12;
  buildDemo(state, Number(params.get('size')) || 9);
  for (let i = 0; i < days; i++) {
    state.hour = 9;
    tickDay(state);
    state.day++;
  }
  state.hour = params.has('hour') ? Number(params.get('hour')) : 8.5;
  state.speed = params.has('play') ? 1 : 0; // a frozen clock unless asked to run
  renderer.centerOnMap();
  camera.zoom = Number(params.get('zoom')) || 0.85;
  renderer.clampCam();
  dirty = true;
}

if (params.has('bench')) {
  const frames = Number(params.get('bench')) || 90;
  buildDemo(state, Number(params.get('size')) || 13);
  for (let i = 0; i < 60; i++) tickDay(state);
  if (params.has('dense')) {
    // stress fixture: fill every zoned plot to level 3
    for (let i = 0; i < G * G; i++) {
      const t = state.type[i];
      if (t === T.RES || t === T.COM || t === T.IND) state.lvl[i] = 3;
    }
    tickDay(state);
  }
  renderer.centerOnMap();
  camera.zoom = Number(params.get('zoom')) || 1;
  renderer.clampCam();
  const times = [];
  const env = lightEnv(state.hour);
  // warm up: bake the sprites first so the measurement is steady-state frames
  for (let i = 0; i < 4; i++) renderer.draw(state, env, { particles: [], highlight: null });
  for (let i = 0; i < frames; i++) {
    const t0 = performance.now();
    renderer.draw(state, env, { particles: [], highlight: null });
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  const p95 = times[Math.floor(times.length * 0.95)];
  let buildings = 0;
  for (let i = 0; i < G * G; i++) if (state.lvl[i] > 0) buildings++;
  window.__benchResult = {
    frames,
    avgMs: Math.round(avg * 100) / 100,
    p95Ms: Math.round(p95 * 100) / 100,
    fps: Math.round(1000 / avg),
    buildings,
    tilesDrawn: renderer.stats.tiles,
    sprites: renderer.stats.sprites,
    viewport: `${renderer.view.w}x${renderer.view.h}@${renderer.dpr}`,
  };
  document.title = `bench ${window.__benchResult.fps}fps ${buildings}b`;
}

function buildDemo(st, size) {
  // a rough little town: road grid, zones by distance, services and parks
  const cx = 24;
  const cy = 24;
  for (let i = -size; i <= size; i++) {
    for (let j = -size; j <= size; j++) {
      const x = cx + i;
      const y = cy + j;
      if (!inBounds(x, y)) continue;
      const k = idx(x, y);
      st.tree[k] = 0;
      st.type[k] = i % 4 === 0 || j % 4 === 0 ? T.ROAD : T.EMPTY;
      st.lvl[k] = 0;
    }
  }
  for (let i = -size; i <= size; i++) {
    for (let j = -size; j <= size; j++) {
      const x = cx + i;
      const y = cy + j;
      if (!inBounds(x, y)) continue;
      const k = idx(x, y);
      if (st.type[k] !== T.EMPTY) continue;
      if (!(i % 4 === 1 || i % 4 === 3 || j % 4 === 1 || j % 4 === 3)) continue;
      const d = Math.hypot(i, j);
      let t = T.RES;
      if (d < 3 && i % 4 === 1 && j % 4 === 1) t = T.PARK;
      else if (d >= 6 && d < 10) t = T.COM;
      else if (d >= 10) t = T.IND;
      st.type[k] = t;
      st.variant[k] = Math.floor(hash2(x, y, 11) * 8);
    }
  }
  for (const [dx, dy, t] of [
    [-3, -3, T.POWER], [3, 3, T.POWER], [-3, 3, T.POWER], [3, -3, T.POWER],
    [-1, -5, T.WATER], [5, 1, T.WATER], [-5, 1, T.WATER], [1, 5, T.WATER],
    [-1, 1, T.WATER], [5, -5, T.WATER],
  ]) {
    const x = cx + dx;
    const y = cy + dy;
    if (!inBounds(x, y)) continue;
    const k = idx(x, y);
    st.type[k] = t;
    st.lvl[k] = 1;
  }
  st.money = 40000;
}

requestAnimationFrame(frame);

// first-run hint
try {
  if (!localStorage.getItem('craftcity.seen')) {
    setTimeout(() => ui.toast('Drag to look · pinch to zoom', 3000), 600);
    localStorage.setItem('craftcity.seen', '1');
  }
} catch (e) {
  /* private mode */
}

window.addEventListener('pagehide', () => doSave(false));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) doSave(false);
});

// install prompt
let installEvent = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvent = e;
  ui.showInstall(true);
});
document.getElementById('btn-install').addEventListener('click', async () => {
  if (!installEvent) return;
  installEvent.prompt();
  const res = await installEvent.userChoice;
  if (res.outcome === 'accepted') ui.toast('Installed · open it from your home screen');
  installEvent = null;
  ui.showInstall(false);
});

// loan button appears in the money chip when the treasury is negative
document.getElementById('chip-money').addEventListener('click', () => {
  if (state.money >= 0) {
    ui.toast(`${fmtMoney(state.stats.net)} a day after upkeep`, 1600);
    return;
  }
  if (state.debt > 0) {
    ui.toast(`Loan outstanding: ${fmtMoney(state.debt)}`, 1600);
    return;
  }
  const loan = takeLoan(state);
  ui.toast(`Borrowed ${fmtMoney(loan.amount)} · repay ${fmtMoney(loan.repay)} from taxes`);
  dirty = true;
});

// offline shell
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
