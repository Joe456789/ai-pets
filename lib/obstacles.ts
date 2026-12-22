// 鏡頭模式的障礙物：把畫面上認出的桌椅換算到地板上，讓牠繞開。
// 手機在原點（x=z=0），地板是 y=0。每個障礙物記的是「靠近你這一側的底邊」，
// 從底邊往後、一直到「家具上緣再過去就看得到地板」的距離（far），牠都不能去——
// 這樣牠不會踩進家具，也不會浮在家具前面。矮茶几後面看得到的地板可以站；沙發、餐椅後面整片都不行。
import { Vector3 } from "three";

type P = { x: number; z: number };
export type Obstacle = { a: P; b: P; far: number; label: string; hits: number; misses: number; manual?: boolean };
/** 畫面上的方框，用 -1～1 的畫面座標（左下是 -1,-1）。 */
export type Box = { l: number; r: number; b: number; t: number; label: string };

/** 超過這個距離（公尺）的地板推算誤差太大，不採用。 */
const MAX_DIST = 5.5;
/** 從底邊到「上緣後面看得到地板」不超過這個距離（公尺）才算矮家具。 */
const LOW = 1.8;
/** 連續認到幾次才算數、應該看得到卻沒認到幾次就拿掉。 */
const CONFIRM = 2, FORGET = 5;
/** 牠離你至少要這麼遠（公尺）。 */
export const MIN_DIST = 0.6;

const mid = (o: { a: P; b: P }) => ({ x: (o.a.x + o.b.x) / 2, z: (o.a.z + o.b.z) / 2 });
const gap = (p: P, q: P) => Math.hypot(p.x - q.x, p.z - q.z);
const width = (o: { a: P; b: P }) => gap(o.a, o.b);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const bearing = (p: P) => Math.atan2(p.x, -p.z);

/** 影片上的方框（像素）換成畫面座標；影片是 object-fit: cover，會放大並裁掉邊。 */
export function boxOnStage(b: { originX: number; originY: number; width: number; height: number }, vw: number, vh: number, w: number, h: number) {
  const s = Math.max(w / vw, h / vh);
  const nx = (x: number) => ((x - vw / 2) * s * 2) / w;
  const ny = (y: number) => (-(y - vh / 2) * s * 2) / h;
  return { l: nx(b.originX), r: nx(b.originX + b.width), t: ny(b.originY), b: ny(b.originY + b.height) };
}

/** 方框底邊落在地板的哪裡。cast 是「畫面上的點 → 地板上的點」。太遠、或底邊在地平線以上就不採用。 */
export function boxToFloor(box: Box, cast: (nx: number, ny: number) => Vector3 | null): Obstacle | null {
  const a = cast(box.l, box.b), b = cast(box.r, box.b);
  if (!a || !b) return null;
  const top = cast((box.l + box.r) / 2, box.t);
  const reach = top ? Math.hypot(top.x, top.z) : Infinity;
  // 餐桌、椅子這種高的家具，後面幾乎都被擋住、也常有別的東西，整片都不站；只有矮茶几後面可以
  const low = reach < Math.hypot((a.x + b.x) / 2, (a.z + b.z) / 2) + LOW;
  const o = { far: low ? reach : Infinity, a: { x: a.x, z: a.z }, b: { x: b.x, z: b.z }, label: box.label, hits: 1, misses: 0 };
  if (Math.hypot(mid(o).x, mid(o).z) > MAX_DIST || width(o) < 0.08) return null;
  return o;
}

/**
 * 把這一次認到的結果併進記住的清單。轉開手機後看不到的障礙物會留著；
 * 應該看得到（expected）卻連續認不到，就當作已經移走。
 */
export function mergeObstacles(list: Obstacle[], found: Obstacle[], expected: (o: Obstacle) => boolean): Obstacle[] {
  const left = [...found];
  const out: Obstacle[] = [];
  for (const o of list) {
    let best = -1, bd = Infinity;
    left.forEach((f, i) => {
      const d = gap(mid(o), mid(f));
      if (d < Math.max(0.45, (width(o) + width(f)) * 0.4) && d < bd) { bd = d; best = i; }
    });
    if (o.manual) { if (best >= 0) left.splice(best, 1); out.push(o); continue; }
    if (best < 0) {
      const misses = expected(o) ? o.misses + 1 : o.misses;
      if (misses < (o.hits >= CONFIRM ? FORGET : 2)) out.push({ ...o, misses });
      continue;
    }
    const f = left.splice(best, 1)[0];
    const mix = (p: P, q: P) => ({ x: p.x + (q.x - p.x) * 0.35, z: p.z + (q.z - p.z) * 0.35 });
    out.push({ ...o, a: mix(o.a, f.a), b: mix(o.b, f.b), far: Number.isFinite(o.far) && Number.isFinite(f.far) ? o.far + (f.far - o.far) * 0.35 : f.far, label: f.label, hits: o.hits + 1, misses: 0 });
  }
  return [...out, ...left];
}

export const confirmed = (list: Obstacle[]) => list.filter((o) => o.manual || o.hits >= CONFIRM);

/** 飼主自己在地板上標的障礙物：以點到的位置為中心、正對著你的一段。 */
export function markAt(p: P, size = 0.6): Obstacle {
  const d = Math.hypot(p.x, p.z) || 1;
  const sx = (-p.z / d) * (size / 2), sz = (p.x / d) * (size / 2);
  return { a: { x: p.x - sx, z: p.z - sz }, b: { x: p.x + sx, z: p.z + sz }, far: Infinity, label: "障礙物", hits: 1, misses: 0, manual: true };
}

export function distToEdge(p: P, o: { a: P; b: P }) {
  const dx = o.b.x - o.a.x, dz = o.b.z - o.a.z;
  const t = Math.min(1, Math.max(0, ((p.x - o.a.x) * dx + (p.z - o.a.z) * dz) / (dx * dx + dz * dz || 1)));
  return gap(p, { x: o.a.x + dx * t, z: o.a.z + dz * t });
}

/** 牠（半徑 c）能不能站在這裡。 */
export function blocked(p: P, obs: Obstacle[], c: number) {
  const d = Math.hypot(p.x, p.z);
  for (const o of obs) {
    if (distToEdge(p, o) < c) return true;
    if (d > o.far + c) continue;
    const a = bearing(o.a), half = wrap(bearing(o.b) - a) / 2;
    const off = Math.abs(wrap(bearing(p) - (a + half)));
    if (off > Math.abs(half) + Math.asin(Math.min(1, c / Math.max(d, c)))) continue;
    // 從你這裡看過去，在底邊的後面
    const nx = o.b.z - o.a.z, nz = -(o.b.x - o.a.x);
    const side = (q: P) => (q.x - o.a.x) * nx + (q.z - o.a.z) * nz;
    if (side(p) * side({ x: 0, z: 0 }) < 0) return true;
  }
  return false;
}

function clear(p: P, q: P, obs: Obstacle[], c: number) {
  const n = Math.max(1, Math.ceil(gap(p, q) / 0.08));
  for (let i = 1; i <= n; i++) {
    const k = { x: p.x + ((q.x - p.x) * i) / n, z: p.z + ((q.z - p.z) * i) / n };
    if (Math.hypot(k.x, k.z) < MIN_DIST * 0.9 || blocked(k, obs, c)) return false;
  }
  return true;
}

/** 離 p 最近、牠站得下的位置。ok 可以再加條件（例如要在畫面裡）。整圈都站不下就回傳 null。 */
export function nearestFree(p: P, obs: Obstacle[], c: number, ok: (q: P) => boolean = () => true): Vector3 | null {
  if (!blocked(p, obs, c) && ok(p)) return new Vector3(p.x, 0, p.z);
  let best: Vector3 | null = null, bd = Infinity;
  for (let d = 0.7; d <= 4; d += 0.15) for (let i = 0; i < 72; i++) {
    const t = (i / 72) * Math.PI * 2;
    const q = { x: Math.sin(t) * d, z: -Math.cos(t) * d };
    const g = gap(p, q);
    if (g < bd && ok(q) && !blocked(q, obs, c)) { bd = g; best = new Vector3(q.x, 0, q.z); }
  }
  return best;
}

/**
 * 從 from 走到 to、繞開障礙物的路線（不含起點）。to 站不下時改到旁邊最近的空位。
 * 走不到回傳 null。牠已經被新認到的障礙物壓到時，先走出來再繞。
 */
export function planPath(from: P, to: P, obs: Obstacle[], c: number, ok?: (q: P) => boolean): Vector3[] | null {
  if (!obs.length) return [new Vector3(to.x, 0, to.z)];
  const goal = nearestFree(to, obs, c, ok);
  const start = nearestFree(from, obs, c);
  if (!goal || !start) return null;
  const lead = gap(start, from) > 0.01 ? [start] : [];
  if (clear(start, goal, obs, c)) return [...lead, goal];

  // 每個障礙物的兩端和前方各放幾個轉折點，找最短的一條
  const nodes: P[] = [start, goal];
  const m = c * 1.2 + 0.05;
  for (const o of obs) {
    const w = width(o) || 1;
    const ux = (o.b.x - o.a.x) / w, uz = (o.b.z - o.a.z) / w;
    const c0 = mid(o), d = Math.hypot(c0.x, c0.z) || 1;
    const fx = -c0.x / d, fz = -c0.z / d; // 朝向你
    for (const [q, s] of [[o.a, -1], [o.b, 1]] as const) {
      for (const [side, front] of [[1, 0], [0.8, 0.8], [0, 1]]) {
        const k = { x: q.x + ux * s * m * side + fx * m * front, z: q.z + uz * s * m * side + fz * m * front };
        if (Math.hypot(k.x, k.z) >= MIN_DIST && !blocked(k, obs, c)) nodes.push(k);
      }
      // 矮家具的後方角落
      const qd = Math.hypot(q.x, q.z) || 1;
      if (o.far < 6) for (const out of [0, 1]) {
        const g = (o.far + m) / qd;
        const k = { x: q.x * g + ux * s * m * out, z: q.z * g + uz * s * m * out };
        if (!blocked(k, obs, c)) nodes.push(k);
      }
    }
  }
  const dist = nodes.map(() => Infinity), prev = nodes.map(() => -1), done = nodes.map(() => false);
  dist[0] = 0;
  for (;;) {
    let i = -1;
    dist.forEach((v, k) => { if (!done[k] && v < Infinity && (i < 0 || v < dist[i])) i = k; });
    if (i < 0) return null;
    if (i === 1) break;
    done[i] = true;
    for (let j = 1; j < nodes.length; j++) {
      const d = dist[i] + gap(nodes[i], nodes[j]);
      if (!done[j] && d < dist[j] && clear(nodes[i], nodes[j], obs, c)) { dist[j] = d; prev[j] = i; }
    }
  }
  const path: Vector3[] = [];
  for (let i = 1; i > 0; i = prev[i]) path.unshift(new Vector3(nodes[i].x, 0, nodes[i].z));
  return [...lead, ...path];
}
