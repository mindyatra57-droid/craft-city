// City state and simulation: grid, money, growth, services, save/load.
import { clamp, clamp01, hash2, bytesToB64, b64ToBytes } from './util.js';

export const G = 48;
export const DAY_MS = 45000; // one game day at 1x
export const START_MONEY = 3000;

export const T = { EMPTY: 0, ROAD: 1, RES: 2, COM: 3, IND: 4, POWER: 5, WATER: 6, PARK: 7 };

export const COST = { road: 10, res: 20, com: 30, ind: 40, power: 600, water: 280, park: 120, bulldoze: 5 };
export const REFUND = 0.4;

export const TOOLS = [
  { id: 'road', type: T.ROAD, label: 'Road', cost: COST.road },
  { id: 'res', type: T.RES, label: 'Homes', cost: COST.res },
  { id: 'com', type: T.COM, label: 'Shops', cost: COST.com },
  { id: 'ind', type: T.IND, label: 'Industry', cost: COST.ind },
  { id: 'power', type: T.POWER, label: 'Power', cost: COST.power },
  { id: 'water', type: T.WATER, label: 'Water', cost: COST.water },
  { id: 'park', type: T.PARK, label: 'Park', cost: COST.park },
  { id: 'bulldoze', type: -1, label: 'Clear', cost: COST.bulldoze },
];

const CAP = {
  [T.RES]: [0, 5, 13, 26],
  [T.COM]: [0, 7, 16, 30],
  [T.IND]: [0, 12, 24, 44],
};

const UPKEEP_BY_TYPE = {
  [T.RES]: (l) => 0.6 + l * 0.5,
  [T.COM]: (l) => 1.0 + l * 0.8,
  [T.IND]: (l) => 1.2 + l * 1.2,
  [T.POWER]: () => 12,
  [T.WATER]: () => 6,
  [T.PARK]: () => 2.5,
};

export const POWER_CAP = 70;
export const WATER_CAP = 55;
const POWER_REACH = 14;
const WATER_REACH = 16;

export function idx(x, y) {
  return y * G + x;
}

export function newCity(seed = Math.floor(Math.random() * 1e9)) {
  const n = G * G;
  const st = {
    version: 1,
    seed,
    money: START_MONEY,
    debt: 0,
    day: 1,
    hour: 7.5,
    speed: 1,
    type: new Uint8Array(n),
    lvl: new Uint8Array(n),
    variant: new Uint8Array(n),
    tree: new Uint8Array(n),
    powered: new Uint8Array(n),
    watered: new Uint8Array(n),
    stats: {
      pop: 0,
      jobs: 0,
      comJobs: 0,
      indJobs: 0,
      happiness: 72,
      powerUsed: 0,
      powerCap: 0,
      waterUsed: 0,
      waterCap: 0,
      buildings: 0,
      income: 0,
      upkeep: 0,
      net: 0,
      demandR: 0,
      demandC: 0,
      demandI: 0,
    },
    log: [],
  };
  // scatter trees
  for (let y = 0; y < G; y++) {
    for (let x = 0; x < G; x++) {
      st.tree[idx(x, y)] = hash2(x, y, seed) < 0.11 ? 1 : 0;
    }
  }
  return st;
}

export function inBounds(x, y) {
  return x >= 0 && y >= 0 && x < G && y < G;
}

export function neighbors(state, x, y) {
  return {
    nx: inBounds(x - 1, y) && state.type[idx(x - 1, y)] === T.ROAD,
    px: inBounds(x + 1, y) && state.type[idx(x + 1, y)] === T.ROAD,
    ny: inBounds(x, y - 1) && state.type[idx(x, y - 1)] === T.ROAD,
    py: inBounds(x, y + 1) && state.type[idx(x, y + 1)] === T.ROAD,
  };
}

export function hasRoad(state, x, y) {
  const n = neighbors(state, x, y);
  return n.nx || n.px || n.ny || n.py;
}

export function canPlace(state, toolId, x, y) {
  if (!inBounds(x, y)) return { ok: false, reason: '' };
  const i = idx(x, y);
  const cur = state.type[i];
  const tool = TOOLS.find((t) => t.id === toolId);
  if (!tool) return { ok: false, reason: '' };

  if (toolId === 'bulldoze') {
    if (cur === T.EMPTY) return { ok: false, reason: 'Nothing to clear' };
    return { ok: true, cost: COST.bulldoze, refund: refundFor(state, i) };
  }
  if (cur !== T.EMPTY) return { ok: false, reason: 'That tile is taken' };
  if (toolId === 'res' || toolId === 'com' || toolId === 'ind') {
    if (!hasRoad(state, x, y)) return { ok: false, reason: 'Zones need a road alongside' };
  }
  if (state.money < tool.cost) return { ok: false, reason: 'Not enough money' };
  return { ok: true, cost: tool.cost };
}

function refundFor(state, i) {
  const t = state.type[i];
  const l = state.lvl[i];
  if (t === T.ROAD) return Math.round(COST.road * REFUND);
  if (t === T.POWER) return Math.round(COST.power * REFUND);
  if (t === T.WATER) return Math.round(COST.water * REFUND);
  if (t === T.PARK) return Math.round(COST.park * REFUND);
  if (t === T.RES) return Math.round((COST.res + l * 30) * REFUND);
  if (t === T.COM) return Math.round((COST.com + l * 40) * REFUND);
  if (t === T.IND) return Math.round((COST.ind + l * 50) * REFUND);
  return 0;
}

export function place(state, toolId, x, y) {
  const check = canPlace(state, toolId, x, y);
  if (!check.ok) return check;
  const i = idx(x, y);
  const tool = TOOLS.find((t) => t.id === toolId);

  if (toolId === 'bulldoze') {
    state.money += check.refund - COST.bulldoze;
    state.type[i] = T.EMPTY;
    state.lvl[i] = 0;
    state.variant[i] = 0;
    state.tree[i] = 0;
    state.powered[i] = 0;
    state.watered[i] = 0;
    return { ok: true, spent: COST.bulldoze, refund: check.refund };
  }

  state.money -= tool.cost;
  state.type[i] = tool.type;
  state.lvl[i] = 0;
  state.tree[i] = 0;
  state.variant[i] = Math.floor(hash2(x, y, state.seed + 11) * 8);
  return { ok: true, spent: tool.cost };
}

// ---------------------------------------------------------------- services
function bfsRoads(state, sources, maxDepth) {
  const dist = new Int16Array(G * G).fill(-1);
  let frontier = [];
  for (const s of sources) {
    if (dist[s] < 0) {
      dist[s] = 0;
      frontier.push(s);
    }
  }
  let depth = 0;
  while (frontier.length && depth < maxDepth) {
    const next = [];
    for (const i of frontier) {
      const x = i % G;
      const y = (i / G) | 0;
      const cand = [];
      if (x > 0) cand.push(i - 1);
      if (x < G - 1) cand.push(i + 1);
      if (y > 0) cand.push(i - G);
      if (y < G - 1) cand.push(i + G);
      for (const j of cand) {
        if (state.type[j] !== T.ROAD || dist[j] >= 0) continue;
        dist[j] = depth + 1;
        next.push(j);
      }
    }
    frontier = next;
    depth++;
  }
  return dist;
}

function sourceRoads(state, type) {
  const out = [];
  for (let y = 0; y < G; y++) {
    for (let x = 0; x < G; x++) {
      if (state.type[idx(x, y)] !== type) continue;
      const cand = [
        [x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1],
      ];
      for (const [cx, cy] of cand) {
        if (!inBounds(cx, cy)) continue;
        const j = idx(cx, cy);
        if (state.type[j] === T.ROAD) out.push(j);
      }
    }
  }
  return out;
}

function applyService(state, sourceType, reach, capacity, flag) {
  const sources = sourceRoads(state, sourceType);
  const dist = bfsRoads(state, sources, reach);
  const candidates = [];
  for (let y = 0; y < G; y++) {
    for (let x = 0; x < G; x++) {
      const i = idx(x, y);
      const t = state.type[i];
      if (t !== T.RES && t !== T.COM && t !== T.IND) continue;
      let best = -1;
      const cand = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]];
      for (const [cx, cy] of cand) {
        if (!inBounds(cx, cy)) continue;
        const d = dist[idx(cx, cy)];
        if (d >= 0 && (best < 0 || d < best)) best = d;
      }
      if (best >= 0) candidates.push([best, i, state.lvl[i] > 0 ? 0 : 1]);
    }
  }
  // built buildings first (nearest first), then empty plots take whatever is spare
  candidates.sort((a, b) => a[2] - b[2] || a[0] - b[0]);
  state[flag].fill(0);
  let used = 0;
  for (const [, i, empty] of candidates) {
    if (used >= capacity) break;
    state[flag][i] = 1;
    if (!empty) used++;
  }
  return { used, cap: capacity };
}

// ---------------------------------------------------------------- fields
function boxBlur(src, radius) {
  const tmp = new Float32Array(G * G);
  const out = new Float32Array(G * G);
  const w = radius * 2 + 1;
  for (let y = 0; y < G; y++) {
    let sum = 0;
    for (let x = -radius; x <= radius; x++) sum += src[y * G + clamp(x, 0, G - 1)];
    for (let x = 0; x < G; x++) {
      tmp[y * G + x] = sum / w;
      sum -= src[y * G + clamp(x - radius, 0, G - 1)];
      sum += src[y * G + clamp(x + radius + 1, 0, G - 1)];
    }
  }
  for (let x = 0; x < G; x++) {
    let sum = 0;
    for (let y = -radius; y <= radius; y++) sum += tmp[clamp(y, 0, G - 1) * G + x];
    for (let y = 0; y < G; y++) {
      out[y * G + x] = sum / w;
      sum -= tmp[clamp(y - radius, 0, G - 1) * G + x];
      sum += tmp[clamp(y + radius + 1, 0, G - 1) * G + x];
    }
  }
  return out;
}

function buildFields(state) {
  const resF = new Float32Array(G * G);
  const jobF = new Float32Array(G * G);
  const polF = new Float32Array(G * G);
  const parkF = new Float32Array(G * G);
  for (let i = 0; i < G * G; i++) {
    const t = state.type[i];
    const l = state.lvl[i];
    if (!l) {
      if (t === T.PARK) parkF[i] = 1;
      continue;
    }
    if (t === T.RES) resF[i] = CAP[T.RES][l];
    else if (t === T.COM) jobF[i] = CAP[T.COM][l];
    else if (t === T.IND) {
      jobF[i] = CAP[T.IND][l];
      polF[i] = CAP[T.IND][l] * 1.1;
    }
  }
  const max = (a) => {
    let m = 0;
    for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i];
    return m || 1;
  };
  const resB = boxBlur(resF, 5);
  const jobB = boxBlur(jobF, 5);
  const polB = boxBlur(polF, 4);
  const parkB = boxBlur(parkF, 6);
  return {
    res: resB, jobs: jobB, pol: polB, park: parkB,
    resMax: max(resB), jobMax: max(jobB), polMax: max(polB), parkMax: max(parkB),
  };
}

// ---------------------------------------------------------------- the day
export function tickDay(state) {
  const s = state.stats;
  const fields = buildFields(state);

  // services
  const power = applyService(state, T.POWER, POWER_REACH, countCap(state, T.POWER, POWER_CAP), 'powered');
  const water = applyService(state, T.WATER, WATER_REACH, countCap(state, T.WATER, WATER_CAP), 'watered');
  s.powerUsed = power.used;
  s.powerCap = power.cap;
  s.waterUsed = water.used;
  s.waterCap = water.cap;

  // counts
  let resCap = 0;
  let comCap = 0;
  let indCap = 0;
  let buildings = 0;
  let roads = 0;
  let upkeep = 0;
  let resUnpowered = 0;
  let resUnwatered = 0;
  let resCount = 0;
  let parkScore = 0;
  let polScore = 0;

  for (let i = 0; i < G * G; i++) {
    const t = state.type[i];
    if (t === T.EMPTY) continue;
    const l = state.lvl[i];
    if (t === T.ROAD) {
      roads++;
      upkeep += 0.35;
      continue;
    }
    if (t === T.POWER) { upkeep += 12; continue; }
    if (t === T.WATER) { upkeep += 6; continue; }
    if (t === T.PARK) { upkeep += 2.5; continue; }
    if (!l) continue;
    buildings++;
    upkeep += UPKEEP_BY_TYPE[t] ? UPKEEP_BY_TYPE[t](l) : 0;
    if (t === T.RES) {
      resCap += CAP[T.RES][l];
      resCount++;
      if (!state.powered[i]) resUnpowered++;
      if (!state.watered[i]) resUnwatered++;
      parkScore += fields.park[i] / fields.parkMax;
      polScore += fields.pol[i] / fields.polMax;
    } else if (t === T.COM) comCap += CAP[T.COM][l];
    else if (t === T.IND) indCap += CAP[T.IND][l];
  }

  const residents = resCap;
  const workforce = residents * 0.62;
  const externalJobs = 12 + residents * 0.08;
  const comActive = Math.min(comCap, residents * 0.5 + 10);
  const indActive = Math.min(indCap, residents * 0.5 + 15);
  const jobs = comActive + indActive + externalJobs;
  const localJobs = comActive + indActive;
  const unemployment = workforce > 0 ? clamp01((workforce - localJobs) / workforce) : 0;

  // happiness
  let h = 72;
  if (resCount > 0) {
    h += clamp01(parkScore / resCount) * 14;
    h -= clamp01(polScore / resCount) * 22;
    h -= (resUnpowered / resCount) * 14;
    h -= (resUnwatered / resCount) * 9;
  }
  h -= unemployment * 20;
  if (residents > 0 && jobs > residents * 1.6) h += 3;
  s.happiness = clamp(h, 0, 100);

  // money
  const taxRate = 0.65 + 0.35 * (s.happiness / 100);
  const income = (residents * 1.5 + comActive * 1.5 + indActive * 0.95) * taxRate;
  const net = income - upkeep;
  s.income = income;
  s.upkeep = upkeep;
  s.net = net;
  state.money += net;

  if (state.debt > 0) {
    const pay = Math.min(state.debt, Math.max(0, state.money * 0.3, net * 0.5));
    if (pay > 0) {
      state.debt -= pay;
      state.money -= pay;
    }
    if (state.debt < 1) state.debt = 0;
  }

  // demand: homes follow jobs, shops and industry follow the size of the town
  const dR = clamp01((jobs - workforce * 1.1) / (jobs * 0.6 + 20));
  const dC = clamp01((residents * 0.35 + 6 - comCap) / (residents * 0.35 + 12));
  const dI = clamp01((60 + residents * 0.5 - indCap) / (70 + residents * 0.5));
  s.demandR = dR;
  s.demandC = dC;
  s.demandI = dI;

  s.pop = Math.round(residents);
  s.jobs = Math.round(jobs);
  s.comJobs = Math.round(comActive);
  s.indJobs = Math.round(indActive);
  s.buildings = buildings;

  // growth
  const demByType = { [T.RES]: dR, [T.COM]: dC, [T.IND]: dI };
  const fieldFor = { [T.RES]: fields.jobs, [T.COM]: fields.res, [T.IND]: fields.res };
  const maxFor = { [T.RES]: fields.jobMax, [T.COM]: fields.resMax, [T.IND]: fields.resMax };

  for (let y = 0; y < G; y++) {
    for (let x = 0; x < G; x++) {
      const i = idx(x, y);
      const t = state.type[i];
      if (t !== T.RES && t !== T.COM && t !== T.IND) continue;
      const l = state.lvl[i];
      if (l >= 3) continue;
      if (!state.powered[i] || !state.watered[i]) continue;
      if (!hasRoad(state, x, y)) continue;
      const demand = demByType[t];
      if (demand < 0.02) continue;
      if (l === 1 && (demand < 0.1 || s.happiness < 50)) continue;
      if (l === 2 && (demand < 0.28 || s.happiness < 60)) continue;
      const local = clamp01(fieldFor[t][i] / maxFor[t]);
      const boost = 0.6 + local * 0.9;
      let p = demand * (0.42 + s.happiness / 200) * boost * (l === 0 ? 1.9 : 0.9);
      if (state.money < 0) p *= 0.35;
      if (hash2(x, y, state.day * 31 + l) < p) {
        state.lvl[i] = l + 1;
        if (l === 0) state.variant[i] = Math.floor(hash2(x, y, state.seed + 11) * 8);
      }
    }
  }
  return { income, upkeep, net };
}

function countCap(state, type, per) {
  let n = 0;
  for (let i = 0; i < G * G; i++) if (state.type[i] === type) n++;
  return n * per;
}

export function serviceSummary(state) {
  let plants = 0;
  let towers = 0;
  for (let i = 0; i < G * G; i++) {
    if (state.type[i] === T.POWER) plants++;
    else if (state.type[i] === T.WATER) towers++;
  }
  return { plants, towers };
}

// ---------------------------------------------------------------- save
const SAVE_KEY = 'craftcity.save.v1';

export function saveCity(state, camera) {
  try {
    const n = G * G;
    const payload = {
      v: 1,
      seed: state.seed,
      money: Math.round(state.money * 100) / 100,
      debt: Math.round(state.debt * 100) / 100,
      day: state.day,
      hour: Math.round(state.hour * 1000) / 1000,
      speed: state.speed,
      type: bytesToB64(state.type),
      lvl: bytesToB64(state.lvl),
      variant: bytesToB64(state.variant),
      tree: bytesToB64(state.tree),
      cam: camera ? { x: Math.round(camera.x), y: Math.round(camera.y), zoom: Math.round(camera.zoom * 1000) / 1000 } : null,
      ts: Date.now(),
      n,
    };
    localStorage.setItem(SAVE_KEY, JSON.stringify(payload));
    return true;
  } catch (e) {
    return false;
  }
}

export function loadCity() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (!p || p.v !== 1) return null;
    const n = G * G;
    const st = newCity(p.seed);
    st.money = p.money;
    st.debt = p.debt || 0;
    st.day = p.day || 1;
    st.hour = p.hour || 7.5;
    st.speed = p.speed == null ? 1 : p.speed;
    st.type = b64ToBytes(p.type, Uint8Array, n);
    st.lvl = b64ToBytes(p.lvl, Uint8Array, n);
    st.variant = b64ToBytes(p.variant, Uint8Array, n);
    st.tree = b64ToBytes(p.tree, Uint8Array, n);
    st.powered = new Uint8Array(n);
    st.watered = new Uint8Array(n);
    return { state: st, camera: p.cam || null, ts: p.ts || 0 };
  } catch (e) {
    return null;
  }
}

export function clearSave() {
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch (e) {
    /* ignore */
  }
}

export function takeLoan(state, amount = 1500, repay = 1650) {
  state.money += amount;
  state.debt += repay;
  return { amount, repay };
}
