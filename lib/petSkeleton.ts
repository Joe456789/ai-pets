/**
 * 四足動物的真骨架：從模型自動量出關節位置、算出每個點跟著哪幾根骨頭（蒙皮），
 * 再用「腳掌踩在指定位置、膝蓋自動彎」（反向運動學）算出每一格的姿勢。
 *
 * 座標（normalizeRig 之後）：腳底 y=0、身高 1、頭朝 +X、左側是 +Z。
 * 所有骨頭在站姿時的旋轉都是 0，所以「世界旋轉」直接就是相對站姿的旋轉。
 */
import * as THREE from "three";
import type { RigInfo } from "@/lib/petRig";

type V = THREE.Vector3;
type Q = THREE.Quaternion;
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

export const BONES = [
  "pelvis", "spine", "chest", "neck", "head", "tail1", "tail2", "tail3",
  "flUpper", "flLower", "flFoot", "frUpper", "frLower", "frFoot",
  "blUpper", "blLower", "blFoot", "brUpper", "brLower", "brFoot",
] as const;
export const PARENT = [-1, 0, 1, 2, 3, 0, 5, 6, 2, 8, 9, 2, 11, 12, 0, 14, 15, 0, 17, 18];
const PELVIS = 0, SPINE = 1, CHEST = 2, NECK = 3, HEAD = 4, TAIL = 5, LEG = 8;

export type Leg = {
  bone: number;      // 大腿骨的編號（接著是小腿、腳掌）
  front: boolean;
  hip: V; knee: V; ankle: V; paw: V;
  l1: number; l2: number;
  pole: number;      // 膝蓋彎的方向：+1 往前（後腿）、-1 往後（前腿的肘）
  d1: V; d2: V;      // 站姿時大腿、小腿的方向
};

export type Skel = {
  rest: V[];          // 每根骨頭起點（關節）在站姿的位置
  legs: Leg[];        // 前左、前右、後左、後右
  shoulder: V;        // 兩個前肩的中點
  sitY: number;       // 坐下時骨盆的高度
  sitTail: number;    // 坐下時尾巴要抬多少，才不會插進地板
  headYaw: number;    // 模型的頭原本朝哪邊（0 = 正前方）
  face: V;            // 頭朝的方向（水平單位向量）
  mouth: V;           // 嘴巴的位置
  tailDroop: number;  // 尾巴原本垂下的角度
  downPy: number;     // 趴下時骨盆的高度
  downSy: number;     // 趴下時前肩的高度
  halfW: number;      // 軀幹一半的寬度（側躺時身體中線離地多高）
  halfH: number;      // 背到身體中線的距離（翻肚時身體中線離地多高）
  sitPx: number;      // 坐下時骨盆的前後位置（趴下時屁股留在這裡）
  lieY: number[];     // 趴下時每條腳離地多高（前腳是手肘、後腳是腳掌；腳越粗越高）
  sitPawY: number;    // 坐下時後腳掌離地多高（腳掌放平時腳跟才不會插進地板）
  bellyNeck: number;  // 翻肚時脖子往肚子那邊收多少，頭才不會插進地板
  sleepNeck: number;  // 側躺睡著時頭多轉多少，才會貼著地
  sniffNeck: number;  // 聞地上時要低多深（前半身往下壓、前腳微彎、脖子往下伸），鼻子才碰得到地
  skinIndex: Uint16Array;
  skinWeight: Float32Array;
};

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/** 兩節骨頭的反向運動學：已知臀部和腳踝位置，算出膝蓋位置。目標太遠或太近時腳踝會被拉回可到達的範圍。 */
export function solveKnee(hip: V, ankle: V, l1: number, l2: number, pole: number, knee: V, ankleOut: V) {
  const dir = ankleOut.copy(ankle).sub(hip);
  let dist = dir.length();
  if (dist < 1e-6) { dir.set(0, -1, 0); dist = 1e-6; } else dir.multiplyScalar(1 / dist);
  dist = clamp(dist, Math.abs(l1 - l2) + 1e-3, l1 + l2 - 1e-4);
  const a = (l1 * l1 + dist * dist - l2 * l2) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  // 膝蓋往 pole（前或後）彎：取 ±X 垂直於腿的那個分量
  const k = dir.x * pole;
  let px = pole - dir.x * k, py = -dir.y * k, pz = -dir.z * k;
  const pl = Math.hypot(px, py, pz);
  if (pl < 1e-5) { px = 0; py = 1; pz = 0; } else { px /= pl; py /= pl; pz /= pl; }
  knee.set(hip.x + dir.x * a + px * h, hip.y + dir.y * a + py * h, hip.z + dir.z * a + pz * h);
  ankleOut.set(hip.x + dir.x * dist, hip.y + dir.y * dist, hip.z + dir.z * dist);
}

/**
 * 蒙皮權重沿著模型表面抹平：把位置相同的點（貼圖接縫會把一個點拆成好幾個）合成一個，
 * 再讓每個點的權重往相鄰點的平均靠。骨頭交界不再有一條硬摺痕，腳擺動時大腿和身體之間會平順地拉開。
 * 貼近地板的腳掌點不動，腳才踩得穩。
 */
export function smoothWeights(pos: Float32Array, index: ArrayLike<number> | null, dense: Float32Array, nb: number, pinned: Uint8Array, iterations = 10) {
  const n = pos.length / 3;
  // 合併位置相同的點
  const key = new Map<string, number>();
  const weld = new Int32Array(n);
  let m = 0;
  for (let i = 0; i < n; i++) {
    const k = `${Math.round(pos[i * 3] * 2e4)},${Math.round(pos[i * 3 + 1] * 2e4)},${Math.round(pos[i * 3 + 2] * 2e4)}`;
    let w = key.get(k);
    if (w === undefined) { w = m++; key.set(k, w); }
    weld[i] = w;
  }
  // 合併後的權重：同一位置的點取平均
  const W = new Float32Array(m * nb), cnt = new Float32Array(m), pin = new Uint8Array(m);
  for (let i = 0; i < n; i++) {
    const w = weld[i];
    cnt[w]++;
    if (pinned[i]) pin[w] = 1;
    for (let b = 0; b < nb; b++) W[w * nb + b] += dense[i * nb + b];
  }
  for (let w = 0; w < m; w++) for (let b = 0; b < nb; b++) W[w * nb + b] /= cnt[w];
  // 相鄰關係（邊）
  const tri = index ?? Array.from({ length: n }, (_, i) => i);
  const edges = new Set<number>();
  const ea: number[] = [], eb: number[] = [];
  const addEdge = (a: number, b: number) => {
    if (a === b) return;
    const lo = Math.min(a, b), hi = Math.max(a, b), k = lo * m + hi;
    if (edges.has(k)) return;
    edges.add(k); ea.push(lo); eb.push(hi);
  };
  for (let t = 0; t + 2 < tri.length; t += 3) {
    const a = weld[tri[t]], b = weld[tri[t + 1]], c = weld[tri[t + 2]];
    addEdge(a, b); addEdge(b, c); addEdge(c, a);
  }
  const sum = new Float32Array(m * nb), deg = new Float32Array(m);
  for (let it = 0; it < iterations; it++) {
    sum.fill(0); deg.fill(0);
    for (let e = 0; e < ea.length; e++) {
      const a = ea[e], b = eb[e];
      deg[a]++; deg[b]++;
      for (let k = 0; k < nb; k++) { sum[a * nb + k] += W[b * nb + k]; sum[b * nb + k] += W[a * nb + k]; }
    }
    for (let w = 0; w < m; w++) {
      if (pin[w] || !deg[w]) continue;
      for (let k = 0; k < nb; k++) W[w * nb + k] = 0.5 * W[w * nb + k] + (0.5 * sum[w * nb + k]) / deg[w];
    }
  }
  for (let i = 0; i < n; i++) if (!pinned[i]) for (let b = 0; b < nb; b++) dense[i * nb + b] = W[weld[i] * nb + b];
}

/** pos 必須已經 normalizeRig 過；rig 是 analyzeRig 的結果；index 是三角形（有的話權重會沿表面抹平）。 */
export function buildSkeleton(pos: Float32Array, rig: RigInfo, index: ArrayLike<number> | null = null): Skel {
  const n = pos.length / 3;
  const W = rig.weights;
  const X = (i: number) => pos[i * 3], Y = (i: number) => pos[i * 3 + 1], Z = (i: number) => pos[i * 3 + 2];
  const belly = rig.hipY - 0.12;
  const centroid = (pick: (i: number) => boolean) => {
    let x = 0, y = 0, z = 0, c = 0;
    for (let i = 0; i < n; i++) if (pick(i)) { x += X(i); y += Y(i); z += Z(i); c++; }
    return c >= 3 ? V3(x / c, y / c, z / c) : null;
  };
  const rest: V[] = BONES.map(() => V3());

  // ── 四條腿：在幾個高度切一刀，取截面中心當關節
  const kneeY = Math.max(0.12, belly - 0.01);
  const ankleY = kneeY * 0.42;
  const legs: Leg[] = [];
  const scratchK = V3(), scratchA = V3();
  for (let k = 0; k < 4; k++) {
    const id = k + 1, front = k < 2, side = k % 2 === 0 ? 1 : -1;
    const legX = front ? rig.frontX : rig.backX;
    const mine = (i: number) => Math.round(W[i * 4]) === id;
    const at = (yc: number, half: number, fb: V) => {
      const c = centroid((i) => mine(i) && W[i * 4 + 1] > 0.25 && Math.abs(Y(i) - yc) < half);
      return c ? c.setY(yc) : fb;
    };
    const paw = at(0.03, 0.035, V3(legX, 0, side * rig.width * 0.22)).setY(0);
    const ankle = at(ankleY, 0.03, V3(paw.x, ankleY, paw.z));
    const kneeM = at(kneeY, 0.03, V3(legX, kneeY, paw.z));
    const top = centroid((i) => mine(i) && Y(i) > belly && Y(i) < rig.hipY);
    const hip = V3(top ? top.x : legX, rig.hipY + (front ? 0.07 : 0.05), (top ? top.z : kneeM.z) * 0.85);
    const l1 = hip.distanceTo(kneeM), l2 = kneeM.distanceTo(ankle);
    const pole = front ? -1 : 1;
    // 站姿的膝蓋改用同一套算法算出來的位置，這樣站著時模型跟原本一模一樣
    solveKnee(hip, ankle, l1, l2, pole, scratchK, scratchA);
    const knee = scratchK.clone();
    const b = LEG + k * 3;
    rest[b].copy(hip); rest[b + 1].copy(knee); rest[b + 2].copy(ankle);
    legs.push({ bone: b, front, hip, knee, ankle, paw, l1, l2, pole, d1: knee.clone().sub(hip).normalize(), d2: ankle.clone().sub(knee).normalize() });
  }

  // ── 身體：骨盆（後腿上方）→ 脊椎 → 胸（前腿上方）
  const span = rig.frontX - rig.backX;
  const xs = rig.backX + 0.36 * span, xc = rig.backX + 0.72 * span;
  const isTorso = (i: number) => W[i * 4 + 1] < 0.1 && W[i * 4 + 2] < 0.1 && W[i * 4 + 3] < 0.1;
  const torsoY = (x: number) => centroid((i) => isTorso(i) && Math.abs(X(i) - x) < 0.05 && Y(i) > belly)?.y ?? rig.hipY + 0.1;
  rest[PELVIS].set(rig.backX, torsoY(rig.backX), 0);
  rest[SPINE].set(xs, torsoY(xs), 0);
  rest[CHEST].set(xc, torsoY(xc), 0);

  // ── 脖子和頭：離脖子根部越遠越屬於頭
  const N = V3(rig.neck[0], rig.neck[1], 0);
  const headD = new Float32Array(n);
  const ds: number[] = [];
  for (let i = 0; i < n; i++) {
    // 脖子根部下面的是胸口，不算往頭的方向
    headD[i] = Math.hypot(X(i) - N.x, Y(i) - N.y, Z(i) - N.z) * smooth(N.y - 0.1, N.y + 0.02, Y(i));
    if (W[i * 4 + 3] > 0.5 && Y(i) > N.y) ds.push(headD[i]);
  }
  ds.sort((a, b) => a - b);
  const headR = ds.length ? ds[Math.floor(ds.length * 0.95)] : 0.3;
  const skull = centroid((i) => W[i * 4 + 3] > 0.5 && headD[i] > 0.45 * headR) ?? V3(N.x + 0.08, N.y + 0.15, 0);
  const headJ = N.clone().add(skull.clone().sub(N).setLength(0.4 * headR));
  rest[NECK].copy(N);
  rest[HEAD].copy(headJ);
  // 頭朝哪邊：嘴巴和下巴在頭的下半部、而且比頭頂（含耳朵）更往前
  const isHead = (i: number) => W[i * 4 + 3] > 0.5 && headD[i] > 0.52 * headR;
  const upper = centroid((i) => isHead(i) && Y(i) >= skull.y) ?? skull;
  const lower = centroid((i) => isHead(i) && Y(i) < skull.y - 0.02) ?? skull.clone().add(V3(0.08, -0.05, 0));
  const face = V3(lower.x - upper.x, 0, lower.z - upper.z);
  if (face.length() < 0.015) face.set(1, 0, 0);
  face.normalize();
  // 更準的方法：兩個耳尖的連線跟臉的方向垂直。取頭頂最高的那些點（耳尖），看它們水平上往哪個方向排開
  let top = 0;
  for (let i = 0; i < n; i++) if (isHead(i)) top = Math.max(top, Y(i));
  let ex = 0, ez = 0, ec = 0;
  for (let i = 0; i < n; i++) if (isHead(i) && Y(i) > top - 0.07) { ex += X(i); ez += Z(i); ec++; }
  if (ec >= 6) {
    ex /= ec; ez /= ec;
    let cxx = 0, cxz = 0, czz = 0;
    for (let i = 0; i < n; i++) if (isHead(i) && Y(i) > top - 0.07) { const dx = X(i) - ex, dz = Z(i) - ez; cxx += dx * dx; cxz += dx * dz; czz += dz * dz; }
    const ang = 0.5 * Math.atan2(2 * cxz, cxx - czz); // 耳朵排開的方向
    const along = cxx * Math.cos(ang) ** 2 + 2 * cxz * Math.sin(ang) * Math.cos(ang) + czz * Math.sin(ang) ** 2;
    const across = cxx + czz - along;
    if (along > across * 2.5) { // 兩個耳朵分得夠開才採用
      const px = -Math.sin(ang), pz = Math.cos(ang);
      const sign = px * face.x + pz * face.z >= 0 ? 1 : -1;
      face.set(px * sign, 0, pz * sign);
    }
  }
  // 嘴巴：頭下半部最往前的那一群點
  const fwd: { i: number; d: number }[] = [];
  for (let i = 0; i < n; i++) if (isHead(i) && Y(i) < skull.y) fwd.push({ i, d: (X(i) - upper.x) * face.x + (Z(i) - upper.z) * face.z });
  fwd.sort((a, b) => b.d - a.d);
  const tip = fwd.slice(0, Math.max(3, Math.floor(fwd.length * 0.12)));
  const mouth = V3();
  for (const t of tip) mouth.add(V3(X(t.i), Y(t.i), Z(t.i)));
  if (tip.length) mouth.multiplyScalar(1 / tip.length); else mouth.copy(skull).addScaledVector(face, 0.12);
  const headYaw = Math.atan2(-face.z, face.x);
  // 頭這顆球：照片裡頭常常低低地往前伸，嘴巴、下巴、舌頭跟脖子根部差不多高，
  // 光看「離脖子根部多遠」會被算成脖子，轉頭時整張嘴留在原地被拉爛。
  // 所以另外以頭的中心（耳朵、眼睛、嘴巴的中間）畫一顆球，球裡的點整塊跟著頭轉。
  const core = centroid((i) => W[i * 4 + 3] > 0.5 && Y(i) > N.y + 0.02)?.lerp(mouth, 0.35) ?? skull.clone();
  const coreD = new Float32Array(n);
  const cd: number[] = [];
  for (let i = 0; i < n; i++) {
    coreD[i] = Math.hypot(X(i) - core.x, Y(i) - core.y, Z(i) - core.z);
    if (W[i * 4 + 3] > 0.5 && Y(i) > N.y + 0.02) cd.push(coreD[i]);
  }
  cd.sort((a, b) => a - b);
  const coreR = cd.length ? cd[Math.floor(cd.length * 0.9)] : headR * 0.6;

  // ── 尾巴：沿著尾巴分三節
  const T = V3(rig.tail[0], rig.tail[1], 0);
  const tailD = new Float32Array(n);
  const td: number[] = [];
  for (let i = 0; i < n; i++) {
    tailD[i] = Math.hypot(X(i) - T.x, Y(i) - T.y, Z(i) - T.z);
    if (W[i * 4 + 2] > 0.4) td.push(tailD[i]);
  }
  td.sort((a, b) => a - b);
  const tailR = td.length ? Math.max(0.08, td[Math.floor(td.length * 0.95)]) : 0.25;
  const band = (a: number, b: number, fb: V) => centroid((i) => W[i * 4 + 2] > 0.4 && tailD[i] > a * tailR && tailD[i] < b * tailR) ?? fb;
  const t2 = band(0.27, 0.4, V3(T.x - tailR * 0.33, T.y - tailR * 0.1, 0));
  const t3 = band(0.6, 0.73, V3(T.x - tailR * 0.66, T.y - tailR * 0.2, 0));
  const tEnd = band(0.88, 1.2, V3(T.x - tailR, T.y - tailR * 0.3, 0));
  rest[TAIL].copy(T); rest[TAIL + 1].copy(t2); rest[TAIL + 2].copy(t3);
  const tailDroop = clamp(Math.atan2(T.y - tEnd.y, Math.max(0.02, T.x - tEnd.x)), 0, 1.4);

  // ── 蒙皮：先算每個點對每根骨頭的權重，沿表面抹平，最後每個點留最重的四根
  const NB = BONES.length;
  const dense = new Float32Array(n * NB);
  const pinned = new Uint8Array(n);
  const skinIndex = new Uint16Array(n * 4);
  const skinWeight = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const acc = dense.subarray(i * NB, i * NB + NB);
    const x = X(i), y = Y(i);
    let lw = W[i * 4 + 1], tw = W[i * 4 + 2], hw = W[i * 4 + 3];
    // 頭這顆球裡、在脖子根部前面的點（嘴巴、下巴、垂下來的舌頭）整塊算頭
    const ball = x > N.x + 0.02 ? 1 - smooth(0.8, 1.05, coreD[i] / coreR) : 0;
    if (ball > hw) { const k = lw + tw > 0 ? Math.min(1, (1 - ball) / (lw + tw)) : 1; lw *= k; tw *= k; hw = ball; }
    const sum = lw + tw + hw;
    if (sum > 1) { lw /= sum; tw /= sum; hw /= sum; }
    const id = Math.round(W[i * 4]);
    if (lw > 0.9 && y < ankleY * 0.7) pinned[i] = 1;
    if (lw > 0 && id > 0) {
      const b = LEG + (id - 1) * 3;
      const up = smooth(kneeY - 0.03, kneeY + 0.03, y);
      const foot = 1 - smooth(ankleY - 0.025, ankleY + 0.025, y);
      acc[b] += lw * up; acc[b + 2] += lw * foot; acc[b + 1] += lw * Math.max(0, 1 - up - foot);
    }
    if (tw > 0) {
      const t = tailD[i] / tailR;
      const a = smooth(1 / 3 - 0.08, 1 / 3 + 0.08, t), b = smooth(2 / 3 - 0.08, 2 / 3 + 0.08, t);
      acc[TAIL] += tw * (1 - a); acc[TAIL + 1] += tw * (a - b); acc[TAIL + 2] += tw * b;
    }
    if (hw > 0) {
      const h = Math.max(smooth(0.32, 0.52, headD[i] / headR), ball);
      acc[NECK] += hw * (1 - h); acc[HEAD] += hw * h;
    }
    const body = Math.max(0, 1 - lw - tw - hw);
    if (body > 0) {
      const s = smooth(xs - 0.07, xs + 0.07, x), c = smooth(xc - 0.07, xc + 0.07, x);
      acc[PELVIS] += body * (1 - s); acc[SPINE] += body * (s - c); acc[CHEST] += body * c;
    }
  }
  smoothWeights(pos, index, dense, NB, pinned);
  for (let i = 0; i < n; i++) {
    const acc = dense.subarray(i * NB, i * NB + NB);
    let total = 0;
    for (let j = 0; j < 4; j++) {
      let best = 0;
      for (let b = 1; b < acc.length; b++) if (acc[b] > acc[best]) best = b;
      skinIndex[i * 4 + j] = best;
      skinWeight[i * 4 + j] = acc[best];
      total += acc[best];
      acc[best] = -1;
    }
    if (total <= 0) { skinIndex[i * 4] = PELVIS; skinWeight[i * 4] = 1; total = 1; }
    for (let j = 0; j < 4; j++) skinWeight[i * 4 + j] = Math.max(0, skinWeight[i * 4 + j]) / total;
  }

  // ── 坐下時骨盆要降到多低：身體後半往上仰之後，屁股最低點剛好碰到地板
  const P0 = rest[PELVIS];
  const sitTh = SIT_TILT;
  let low = 0;
  for (let i = 0; i < n; i++) {
    if (W[i * 4 + 2] > 0.3 || Y(i) < kneeY || X(i) > xs || X(i) < P0.x - 0.15) continue;
    const yy = (X(i) - P0.x) * Math.sin(sitTh) + (Y(i) - P0.y) * Math.cos(sitTh);
    low = Math.min(low, yy);
  }
  const sitY = clamp(-low + 0.01, 0.14, P0.y - 0.15);
  const shoulder = legs[0].hip.clone().add(legs[1].hip).multiplyScalar(0.5);

  // ── 趴下、側躺、翻肚時身體離地多高（只量軀幹，不含腳、頭、尾巴）
  const tz: number[] = [];
  for (let i = 0; i < n; i++) if (isTorso(i) && Y(i) > belly) tz.push(Math.abs(Z(i)));
  tz.sort((a, b) => a - b);
  const halfW = clamp(tz.length ? tz[Math.floor(tz.length * 0.9)] : 0.15, 0.06, 0.4);
  const topAt = (x0: number, fb: number) => {
    const ys: number[] = [];
    for (let i = 0; i < n; i++) if (isTorso(i) && Math.abs(X(i) - x0) < 0.06) ys.push(Y(i));
    ys.sort((a, b) => a - b);
    return ys.length >= 5 ? ys[Math.floor(ys.length * 0.95)] : fb;
  };
  const halfH = clamp((topAt(rig.backX, P0.y + 0.1) - P0.y + topAt(xc, rest[CHEST].y + 0.1) - rest[CHEST].y) / 2, 0.05, 0.4);
  // 趴下：前肩低到手肘碰地（上臂往後斜），但胸口不能穿進地板；骨盆低到肚子貼地
  const downSy = Math.max(((legs[0].l1 + legs[1].l1) / 2) * 0.62 + 0.03, shoulder.y - belly + 0.012);
  const downPy = Math.max(0.08, P0.y - belly + 0.03);

  const skel: Skel = { rest, legs, shoulder, sitY, sitTail: tailDroop * 0.9, headYaw, face, mouth, tailDroop, downPy, downSy, halfW, halfH, sitPx: P0.x,
    lieY: [0.035, 0.035, 0.035, 0.035], sitPawY: 0.012, bellyNeck: 0.8, sleepNeck: 0.3, sniffNeck: 0.7, skinIndex, skinWeight };
  fitPoses(skel, pos);
  return skel;
}

/** 一格的姿勢參數（都已經平滑過）。長度以身高為 1，角度是弧度。 */
export type Frame = {
  sit: number;      // 0 站著 ~ 1 坐下
  phase: number;    // 步伐（圈數）
  amp: number;      // 0 站著 ~ 1 邁開步伐
  stride: number;   // 一步的長度
  trot: number;     // 0 走路的腳步順序 ~ 1 小跑步
  lift: number;     // 跳起來的高度
  crouch: number;   // 蹲低
  gallop: number;   // 0 ~ 1 奔跑（後腳一起推、前腳一起落地，身體一伸一縮）
  flex: number;     // 背弓起（正）或伸直（負），弧度
  rock: number;     // 前高後低（正）的高度差，跳躍和奔跑用
  tuck: number;     // 0 ~ 1 腳收起來（跳到空中）
  look: number;     // 頭比原本多轉多少（正值＝往左轉）
  tilt: number;     // 歪頭
  nod: number;      // 低頭（負值＝抬頭）
  wag: number; wagAmp: number; tailUp: number;
  breath: number;
  // ── 躺著的姿勢（0 ~ 1；三個加起來最多 1，剩下的比例是站著或坐著）
  down: number;     // 趴下：前腳往前平放、後腳收在肚子旁邊
  side: number;     // 側躺
  belly: number;    // 翻肚：背貼地、四腳朝天
  sideDir: number;  // 側躺、翻滾往哪邊倒：+1 或 -1
  over: number;     // 翻滾：趴著時身體沿前後的軸多轉了多少（一圈是 2π）
  curl: number;     // 0 ~ 1 四隻腳收向身體（翻滾時）
  sleep: number;    // 0 ~ 1 睡著：頭放低，側躺時頭也貼著地
  // ── 動作
  bow: number;      // 0 ~ 1 伸懶腰、邀你玩：前半身趴低、屁股翹高
  beg: number;      // 0 ~ 1 拜託：坐著把上半身立起來，前腳收在胸前
  paw: number;      // 0 ~ 1 握手：舉起一隻前腳
  pawSide: number;  // 用哪一邊的腳：+1 是 legs[0]、-1 是 legs[1]（伸懶腰抬後腳時是 legs[2]、legs[3]）
  sniff: number;    // 0 ~ 1 低頭聞地上
  bend: number;     // 身體左右彎（轉彎、轉圈），弧度
  roll: number;     // 抖身體：身體沿前後的軸左右轉的幅度，弧度
  rollW: number;    // 抖身體的相位：頭先抖、越後面越晚，一波從頭傳到尾巴
  reach: number;    // 0 ~ 1 伸懶腰的後半段：身體往前推、胸口抬起來、後腳往後伸直
  kick: number;     // 0 ~ 1 伸懶腰時一隻後腳往後抬（哪一隻看 pawSide）
  scratch: number;  // 0 ~ 1 坐著用後腳抓脖子
  scratchW: number; // 抓癢的相位
  scratchSide: number; // 用哪一側的後腳抓：+1 是 +Z 那側（牠的右邊）、-1 是 -Z 那側
};
export const restFrame = (): Frame => ({
  sit: 0, phase: 0, amp: 0, stride: 0, trot: 0, gallop: 0, flex: 0, rock: 0, tuck: 0, lift: 0, crouch: 0, look: 0, tilt: 0, nod: 0, wag: 0, wagAmp: 0, tailUp: 0, breath: 0,
  down: 0, side: 0, belly: 0, sideDir: 1, over: 0, curl: 0, sleep: 0, bow: 0, beg: 0, paw: 0, pawSide: 1, sniff: 0, bend: 0, roll: 0, rollW: 0, reach: 0, kick: 0, scratch: 0, scratchW: 0, scratchSide: 1,
});

export type Solved = { pos: V[]; q: Q[] };
export const newSolved = (): Solved => ({ pos: BONES.map(() => V3()), q: BONES.map(() => new THREE.Quaternion()) });

/** 坐下時屁股（骨盆）至少往上仰這麼多；坐下骨盆高度也照這個角度算，屁股才剛好碰地。 */
const SIT_TILT = 1.0;
/** 坐下時胸口最多比站姿往下轉多少（再多就變成駝背）。 */
const CHEST_DIP = 0.1;
/** 趴著時前肩比手肘高出上臂長度的幾成（越大胸口撐得越高、前腳伸得越出去）。 */
const PROP = 0.6;
/** 拜託的時候，骨盆到前肩這條線跟地板的夾角（快要立直）。 */
const BEG_ANG = 1.2;
const AX = V3(1, 0, 0), AY = V3(0, 1, 0), AZ = V3(0, 0, 1);
const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qc = new THREE.Quaternion(), qi = new THREE.Quaternion();
const va = V3(), vb = V3(), vd = V3(), ve = V3();
const rotY = (q: Q, a: number) => q.setFromAxisAngle(AY, a);
const frac = (x: number) => x - Math.floor(x);
const TAU = Math.PI * 2;
/** 腳掌（腳踝 → 腳掌那一節）要往前轉多少才會平放在地上。站姿時這一節本來就往前斜，每隻不一樣。 */
const flatOf = (L: Leg) => -Math.atan2(L.paw.y - L.ankle.y, L.paw.x - L.ankle.x);
// 每條腿在步伐裡的起點：走路是後左→前左→後右→前右，小跑是對角線的兩隻腳一起
const WALK_OFF = [0.25, 0.75, 0, 0.5];
const TROT_OFF = [0.5, 1.0, 0, 0.5];
// 奔跑：後面兩隻腳先後蹬地，半圈後前面兩隻腳先後落地
const GALLOP_OFF = [0.58, 0.68, 0, 0.1];
/** 這一格每條腿在步伐裡的起點（三種步法依比例混合）。 */
export function legOffset(k: number, trot: number, gallop: number) {
  const wt = WALK_OFF[k] + (TROT_OFF[k] - WALK_OFF[k]) * trot;
  return wt + (GALLOP_OFF[k] - wt) * gallop;
}
/** 一圈裡腳踩在地上的比例：走路長、小跑短、奔跑最短。 */
export const dutyOf = (trot: number, gallop: number) => (0.62 - 0.12 * trot) * (1 - gallop) + 0.36 * gallop;

/** 坐下後，某些點裡最低的在哪（把網格真的擺成坐姿來量）。skip：忽略最低的幾成，長毛垂下來的那一撮不算。 */
/** 擺成姿勢 f 之後，這些點裡第 q 低（0 ~ 1 的比例）的高度。直接用骨架算，不經過 three.js。 */
function lowest(s: Skel, pos: ArrayLike<number>, verts: number[], f: Frame, out: Solved, q: number) {
  if (!verts.length) return 0;
  solvePose(s, f, out);
  const v = V3(), sum = V3();
  const ys = new Float32Array(verts.length);
  verts.forEach((i, n) => {
    sum.set(0, 0, 0);
    for (let j = 0; j < 4; j++) {
      const w = s.skinWeight[i * 4 + j], b = s.skinIndex[i * 4 + j];
      if (w > 0) sum.addScaledVector(v.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]).sub(s.rest[b]).applyQuaternion(out.q[b]).add(out.pos[b]), w);
    }
    ys[n] = sum.y;
  });
  return ys.sort()[Math.floor(verts.length * q)];
}

/**
 * 坐、趴、側躺、翻肚、睡著的高度照這隻的身形微調：先估的數字常常讓身體懸空或穿進地板（毛多、腳粗、頭大都不一樣）。
 * 這裡真的擺出每個姿勢去量最低的地方，調到剛好貼地。
 */
function fitPoses(s: Skel, pos: ArrayLike<number>) {
  // 每個點歸到權重最大的骨頭；點太多時隔幾個取一個就夠了
  const n = s.skinIndex.length / 4, step = Math.max(1, Math.floor(n / 12000));
  const butt: number[] = [], tail: number[] = [], rear: number[] = [], chest: number[] = [], head: number[] = [];
  const leg: number[][] = [[], [], [], []], thigh: number[] = [], shin: number[] = [];
  for (let i = 0; i < n; i += step) {
    let p = 0, t = 0, best = 0, bw = -1;
    for (let j = 0; j < 4; j++) {
      const b = s.skinIndex[i * 4 + j], w = s.skinWeight[i * 4 + j];
      if (b === PELVIS) p += w; else if (b >= TAIL && b < TAIL + 3) t += w;
      if (w > bw) { bw = w; best = b; }
    }
    if (t > 0.5) tail.push(i); else if (p > 0.7) butt.push(i);
    if (best === PELVIS || best === SPINE) rear.push(i);
    else if (best === CHEST) chest.push(i);
    else if (best === NECK || best === HEAD) head.push(i);
    else if (best >= LEG) {
      const k = s.legs.findIndex((L) => best >= L.bone && best < L.bone + 3);
      if (k >= 0) {
        const L = s.legs[k];
        // 前腳整條都量；後腳只量小腿和腳掌（大腿由骨盆的高度決定）
        if (L.front || best > L.bone) leg[k].push(i);
        if (!L.front) (best === L.bone ? thigh : shin).push(i);
      }
    }
  }
  const out = newSolved();
  const low = (verts: number[], f: Partial<Frame>, q = 0.02) => lowest(s, pos, verts, { ...restFrame(), ...f }, out, q);

  // 坐下：屁股剛好碰地，大腿也不能插進地板；後腳掌放平，腳跟不插進地板
  const P0y = s.rest[PELVIS].y, first = s.sitY;
  if (butt.length) for (let k = 0; k < 10; k++) {
    const m = Math.min(low(butt, { sit: 1 }), thigh.length ? low(thigh, { sit: 1 }) : Infinity);
    s.sitY = clamp(s.sitY - 0.7 * (m + 0.01), 0.12, Math.max(first, P0y - 0.08));
  }
  for (let k = 0; k < 8; k++) s.sitPawY = clamp(s.sitPawY - 0.8 * (low(shin, { sit: 1 }) + 0.005), 0, 0.15);
  if (tail.length) {
    // 找剛好不插進地板的最小角度；怎麼抬都不夠（尾巴根部太低）就用最高的那個，不要一直折上去
    let best = s.sitTail, high = -Infinity;
    for (let a = Math.min(s.sitTail, 1); a <= 1.3; a += 0.1) {
      s.sitTail = a;
      const y = low(tail, { sit: 1 }, 0.05);
      if (y > high + 0.005) { high = y; best = a; }
      if (y > -0.02) break;
    }
    s.sitTail = best;
  }
  solvePose(s, { ...restFrame(), sit: 1 }, out);
  s.sitPx = out.pos[PELVIS].x;

  // 趴下：肚子、胸口貼地，再把四條腳抬到不穿進地板
  const S0y = s.shoulder.y;
  const hips = [...rear, ...thigh]; // 屁股靠在收起來的後腿上
  for (let k = 0; k < 10; k++) {
    const r = low(hips, { sit: 1, down: 1 }), c = low(chest, { sit: 1, down: 1 });
    s.downPy = clamp(s.downPy - 0.8 * r, 0.05, P0y);
    s.downSy = clamp(s.downSy - 0.8 * c, 0.05, S0y);
  }
  for (let j = 0; j < 4; j++) for (let k = 0; k < 8; k++) {
    const y = low(leg[j], { sit: 1, down: 1 }, 0.02);
    s.lieY[j] = clamp(s.lieY[j] - 0.8 * y, 0, 0.3);
  }
  // 醒著趴的時候胸口靠前腳撐著、離地一點點：前肩夠高，手肘才放得下、前腳才伸得出去（不然前腳會整個收在胸口裡面）
  const fl = s.legs.filter((L) => L.front);
  const prop = fl.reduce((a, L) => a + s.lieY[L.bone === s.legs[0].bone ? 0 : 1] + L.l1 * PROP, 0) / fl.length;
  if (prop > s.downSy) {
    s.downSy = prop;
    for (let j = 0; j < 2; j++) for (let k = 0; k < 6; k++) s.lieY[j] = clamp(s.lieY[j] - 0.8 * low(leg[j], { sit: 1, down: 1 }, 0.02), 0, 0.3);
  }
  // 側躺、翻肚：身體中線的高度，量到身體剛好貼地
  for (let k = 0; k < 8; k++) s.halfW = clamp(s.halfW - 0.9 * low([...rear, ...chest], { sit: 1, side: 1 }), 0.04, 0.6);
  for (let k = 0; k < 8; k++) s.halfH = clamp(s.halfH - 0.9 * low([...rear, ...chest], { sit: 1, belly: 1 }), 0.04, 0.6);
  // 翻肚時頭會跟著翻到身體下面：脖子往肚子那邊收，收到頭不插進地板就好
  for (let a = 0; a <= 1.6 + 1e-6; a += 0.1) {
    s.bellyNeck = a;
    if (low(head, { sit: 1, belly: 1 }) > -0.005) break;
  }
  // 側躺睡著：頭整顆貼地
  let bestA = 0, bestE = Infinity;
  for (let a = -0.4; a <= 1.2 + 1e-6; a += 0.1) {
    s.sleepNeck = a;
    const e = Math.abs(low(head, { sit: 1, side: 1, sleep: 1 }));
    if (e < bestE) { bestE = e; bestA = a; }
  }
  s.sleepNeck = bestA;
  // 聞地上：鼻子低到快碰到地
  for (let a = 0.2; a <= 1.4 + 1e-6; a += 0.05) {
    s.sniffNeck = a;
    if (low(head, { sniff: 1 }, 0.01) < 0.04) break;
  }
}

/**
 * 一個姿勢的目標：骨盆位置、身體各節（含頭和尾巴）的旋轉、四個腳掌放哪、腳掌朝哪。
 * 站坐、趴下、側躺、翻肚各自先算好，再依比例混合，最後才解膝蓋。
 */
type Target = { pelvis: V; q: Q[]; paw: V[]; foot: Q[] };
const newTarget = (): Target => ({ pelvis: V3(), q: BONES.map(() => new THREE.Quaternion()), paw: [V3(), V3(), V3(), V3()], foot: [0, 1, 2, 3].map(() => new THREE.Quaternion()) });
const TB = newTarget(), TL = newTarget();
const FK = BONES.map(() => V3());

/** 由身體各節的旋轉算出關節位置（含四個髖關節）。 */
function bodyFK(s: Skel, t: Target, p: V[]) {
  const r = s.rest, q = t.q;
  p[PELVIS].copy(t.pelvis);
  p[SPINE].copy(r[SPINE]).sub(r[PELVIS]).applyQuaternion(q[PELVIS]).add(p[PELVIS]);
  p[CHEST].copy(r[CHEST]).sub(r[SPINE]).applyQuaternion(q[SPINE]).add(p[SPINE]);
  p[NECK].copy(r[NECK]).sub(r[CHEST]).applyQuaternion(q[CHEST]).add(p[CHEST]);
  p[HEAD].copy(r[HEAD]).sub(r[NECK]).applyQuaternion(q[NECK]).add(p[NECK]);
  p[TAIL].copy(r[TAIL]).sub(r[PELVIS]).applyQuaternion(q[PELVIS]).add(p[PELVIS]);
  p[TAIL + 1].copy(r[TAIL + 1]).sub(r[TAIL]).applyQuaternion(q[TAIL]).add(p[TAIL]);
  p[TAIL + 2].copy(r[TAIL + 2]).sub(r[TAIL + 1]).applyQuaternion(q[TAIL + 1]).add(p[TAIL + 1]);
  for (const L of s.legs) {
    const parent = L.front ? CHEST : PELVIS;
    p[L.bone].copy(L.hip).sub(r[parent]).applyQuaternion(q[parent]).add(p[parent]);
  }
}

/** 脖子和頭：身體仰起來時頭保持水平；轉頭由脖子和頭分擔。tc：胸口仰角；lift：脖子多抬一點（趴著時頭要抬起來）。 */
function headOf(s: Skel, f: Frame, q: Q[], tc: number, lift: number) {
  const look = clamp(f.look, -1.7, 1.7);
  const d = s.sniffNeck * f.sniff;
  // 抓癢：脖子往抓的那一邊彎下去、頭歪向那隻腳（往 +Z 轉是繞 Y 負轉）
  const sc = f.scratch * f.sit * (f.scratchSide >= 0 ? 1 : -1), sa = Math.abs(sc);
  rotY(q[NECK], look * 0.4 + 0.6 * f.bend - 0.5 * sc).multiply(qa.setFromAxisAngle(AZ, tc * 0.35 + lift - 1.2 * d - 0.3 * f.sleep - 0.55 * sa));
  vb.set(s.face.z, 0, -s.face.x); // 繞這個軸轉＝低頭
  rotY(q[HEAD], look + 0.8 * f.bend - 0.7 * sc).multiply(qa.setFromAxisAngle(s.face, f.tilt + 0.5 * sc))
    .multiply(qb.setFromAxisAngle(vb, f.nod + 0.35 * f.sniff + 0.55 * d + 0.2 * f.sleep + 0.3 * sa));
}

/** 尾巴：一節一節接力擺動。base：跟著身體的仰角；raise：往上抬多少。 */
function tailOf(f: Frame, q: Q[], base: number, raise: number) {
  const w1 = f.wagAmp * Math.sin(f.wag), w2 = w1 + f.wagAmp * 0.9 * Math.sin(f.wag - 0.8), w3 = w2 + f.wagAmp * 0.9 * Math.sin(f.wag - 1.6);
  const yb = -0.6 * f.bend;
  rotY(q[TAIL], w1 + yb).multiply(qa.setFromAxisAngle(AZ, base - raise * 0.6));
  rotY(q[TAIL + 1], w2 + yb).multiply(qa.setFromAxisAngle(AZ, base - raise * 0.9));
  rotY(q[TAIL + 2], w3 + yb).multiply(qa.setFromAxisAngle(AZ, base - raise));
}

/** 前腳趴在地上：手肘碰地、前臂往前平放、腳掌朝前。y 是手肘離地多高（腳越粗越高）。回傳腳掌的位置。 */
function forearmFlat(L: Leg, hip: V, y: number, out: V) {
  const dy = Math.max(0, hip.y - y);
  const back = Math.sqrt(Math.max(0, L.l1 * L.l1 - dy * dy));
  const foot = L.paw.distanceTo(L.ankle);
  return out.set(hip.x - back + L.l2 * 0.95 + foot * 0.95, y * 0.6, hip.z * 0.92);
}

/** 站著、走路、坐下、跳躍，以及從站、坐變化出來的動作（伸懶腰、拜託、握手、抖身體、聞地上）。 */
function basePose(s: Skel, f: Frame, t: Target) {
  const { rest, legs } = s;
  const q = t.q;
  const P0 = rest[PELVIS], S0 = s.shoulder;

  // 身體：骨盆高度決定身體仰角，讓前肩一直留在前腳正上方（坐下時前腳自然撐直）
  const vx = S0.x - P0.x, vy = S0.y - P0.y;
  const D = Math.hypot(vx, vy), a0 = Math.atan2(vy, vx);
  const bow = f.bow * (1 - f.sit);
  const reach = f.reach * (1 - f.sit);
  const bob = f.amp * (-0.006 + 0.008 * Math.sin(f.phase * 2 * TAU));
  const common = f.lift - f.crouch + bob;
  const py = P0.y + (s.sitY - P0.y) * f.sit + common - f.rock * 0.5 + 0.02 * bow - 0.05 * reach;
  const sy = S0.y - 0.02 * f.sit + common - f.crouch * 0.3 + f.rock * 0.5 + (s.downSy + 0.04 - S0.y) * bow - 0.13 * s.sniffNeck * f.sniff - 0.015 * reach;
  const ang = Math.asin(clamp((sy - py) / D, -1, 1));
  let th = ang - a0;
  let px = S0.x - D * Math.cos(ang);
  const sway = 0.05 * f.amp * Math.sin(f.phase * TAU);

  // 身體長的（貓）前肩撐不高，整條背仰不起來；坐下時骨盆自己再多仰一點，後半身縮成坐姿
  // 骨盆多仰會把脊椎和前肩往上頂。前腳伸直還踩得到地就不管；搆不到才把胸口往下轉，只轉剛好夠的量。
  // 胸口最多轉到比站姿低 CHEST_DIP，還不夠就讓骨盆少仰一點
  let curl = f.sit * Math.max(0, SIT_TILT - th), tc = th;
  if (curl > 0) {
    const ax = rest[SPINE].x - P0.x, ay = rest[SPINE].y - P0.y;
    const bx = S0.x - rest[SPINE].x, by = S0.y - rest[SPINE].y;
    const B = Math.hypot(bx, by), b0 = Math.atan2(by, bx);
    let reach = Infinity; // 前腿伸直時，前肩最高能到哪
    for (const L of legs) if (L.front) {
      const dx = L.hip.x - L.ankle.x;
      reach = Math.min(reach, L.ankle.y + Math.sqrt(Math.max(0, ((L.l1 + L.l2) * 0.995) ** 2 - dx * dx)) + S0.y - L.hip.y);
    }
    reach = Math.max(sy, reach);
    const spineY = (c: number) => py + ax * Math.sin(th + c) + ay * Math.cos(th + c);
    const chestAt = (c: number) => Math.min(th, Math.asin(clamp((reach - spineY(c)) / B, -1, 1)) - b0);
    const floor = Math.min(th, -CHEST_DIP * f.sit);
    if (chestAt(curl) < floor) {
      let lo = 0, hi = curl;
      for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (chestAt(m) < floor) hi = m; else lo = m; }
      curl = lo;
    }
    tc = chestAt(curl);
    px = S0.x - ax * Math.cos(th + curl) + ay * Math.sin(th + curl) - B * Math.cos(tc + b0);
  }
  // 拜託：屁股留在原地，上半身繞著屁股立起來，前腳離地
  const beg = f.beg * f.sit;
  if (beg > 0) {
    const tb = BEG_ANG - a0;
    th += (tb - th) * beg;
    tc += (tb * 0.9 - tc) * beg;
    curl *= 1 - beg;
  }
  // 弓背：骨盆往下轉、胸往下轉（頭朝 +X，繞 Z 正轉是抬頭），中間的脊椎不動；轉彎時前後兩半往同一邊彎
  // 抓癢：上半身稍微轉向抓的那一邊
  const scr = f.scratch * f.sit, zs = f.scratchSide >= 0 ? 1 : -1;
  rotY(q[PELVIS], -sway - 0.5 * f.bend + 0.08 * zs * scr).multiply(qa.setFromAxisAngle(AZ, th + f.flex * 0.5 + curl));
  q[SPINE].setFromAxisAngle(AZ, tc);
  rotY(q[CHEST], sway + 0.5 * f.bend - 0.2 * zs * scr).multiply(qa.setFromAxisAngle(AZ, tc - f.flex * 0.5 + 0.012 * Math.sin(f.breath) - 0.6 * s.sniffNeck * f.sniff));
  t.pelvis.set(px + 0.09 * reach, py, P0.z); // 伸懶腰後半段：腳踩著不動，身體往前推，後腳就往後伸直
  headOf(s, f, q, tc, 0);
  // 尾巴：坐下時抬平才不會插進地板
  tailOf(f, q, th * (1 - f.sit), f.tailUp + s.sitTail * f.sit);
  // 抖身體：整個身體沿前後的軸左右轉，頭先甩、一波一波傳到屁股和尾巴尖（越後面越晚）；頭甩最大、屁股最小，腳踩著不動
  if (f.roll) {
    const r = (gain: number, lag: number) => qa.setFromAxisAngle(AX, f.roll * gain * Math.sin(f.rollW - lag));
    q[PELVIS].premultiply(r(0.55, 1.2));
    q[SPINE].premultiply(r(0.8, 0.9));
    q[CHEST].premultiply(r(1, 0.6));
    q[NECK].premultiply(r(1.1, 0.3));
    q[HEAD].premultiply(r(1.2, 0));
    for (let i = 0; i < 3; i++) q[TAIL + i].premultiply(r(0.5 + 0.3 * i, 1.5 + 0.4 * i));
  }
  bodyFK(s, t, FK);

  // 腿：先決定腳掌要踩在哪
  const beta = dutyOf(f.trot, f.gallop); // 一圈裡腳踩在地上的比例
  const air = Math.max(0, f.lift - 0.02) * 0.85;
  for (let k = 0; k < 4; k++) {
    const L = legs[k];
    const ph = frac(f.phase + legOffset(k, f.trot, f.gallop));
    let dx: number, dy = 0, swing = 0;
    if (ph < beta) dx = 0.5 - ph / beta; // 踩在地上：隨身體前進而往後
    else {
      const u = (ph - beta) / (1 - beta);
      dx = -0.5 + (0.5 - 0.5 * Math.cos(Math.PI * u)); // 抬起來往前跨
      swing = Math.sin(Math.PI * u);
      dy = (0.035 + 0.12 * f.stride + 0.02 * f.trot + 0.05 * f.gallop) * swing * (L.front ? 1 : 1 - 0.45 * f.gallop);
    }
    // 奔跑時前腳往前伸得多、後腳落在肚子下方就好，腳才不會擠在一起
    dx += (L.front ? 0.18 : -0.2) * f.gallop;
    const paw = t.paw[k].copy(L.paw);
    paw.x += dx * f.stride * f.amp;
    paw.y += dy * f.amp + air;
    // 跳到空中：前腳往上收到胸前、後腳往後上方收
    if (f.tuck > 0) {
      paw.y += f.tuck * (L.front ? 0.2 : 0.13);
      paw.x += f.tuck * (L.front ? -0.03 : 0.05);
    }
    // 腳掌的角度：跨步時腳尖往後垂；後腳坐下時整個腳掌平貼地板、往前伸
    let pitch = -0.55 * swing * f.amp - 0.35 * Math.min(1, air / 0.08) - 0.7 * f.tuck;
    if (!L.front) {
      pitch += flatOf(L) * 0.85 * f.sit;
      paw.x += (px + 0.17 - L.paw.x) * f.sit;
      paw.y += s.sitPawY * f.sit;
    }
    const foot = t.foot[k].setFromAxisAngle(AZ, pitch);
    const hip = FK[L.bone];
    if (!L.front) {
      // 伸懶腰：一隻後腳往後上方抬、伸直，腳尖朝下
      const kick = f.kick * (1 - f.sit);
      if (kick > 0 && k === (f.pawSide >= 0 ? 2 : 3)) {
        paw.x -= 0.1 * kick;
        paw.y += 0.07 * kick;
        foot.slerp(qb.setFromAxisAngle(AZ, -0.8), kick);
      }
      // 抓癢：後腳往前上方伸到脖子那一側（搆得到多遠就伸多遠），快速上下抓
      if (scr > 0 && (Math.sign(L.hip.z) || 1) === zs) {
        vd.copy(FK[NECK]).sub(hip).setZ(0).normalize();
        const len = (L.l1 + L.l2) * 0.86 + L.paw.distanceTo(L.ankle) * 0.7;
        const w = Math.sin(f.scratchW);
        ve.copy(hip).addScaledVector(vd, len).add(va.set(0.012 * w, 0.03 * w, 0));
        ve.z = zs * (s.halfW + 0.02); // 貼著身體側面，不穿進身體
        paw.lerp(ve, scr);
        foot.slerp(qb.setFromAxisAngle(AZ, Math.atan2(vd.y, vd.x) + flatOf(L)), scr);
      }
      continue;
    }
    // 伸懶腰：前腳往前平放在地上
    if (bow > 0) { paw.lerp(forearmFlat(L, hip, s.lieY[k], vd), bow); foot.slerp(qb.setFromAxisAngle(AZ, flatOf(L) * 0.9), bow); }
    // 拜託：前腳收在胸前
    if (beg > 0) { paw.lerp(vd.set(hip.x + 0.07, hip.y - (L.l1 + L.l2) * 0.45, hip.z * 0.8), beg); foot.slerp(qb.setFromAxisAngle(AZ, -0.8), beg); }
    // 握手：一隻前腳往前舉
    const raise = f.paw * (k === (f.pawSide >= 0 ? 0 : 1) ? 1 : 0);
    if (raise > 0) {
      const r = (L.l1 + L.l2) * 0.9, a = f.sit > 0.5 ? -0.35 : -0.75;
      paw.lerp(vd.set(hip.x + r * Math.cos(a), hip.y + r * Math.sin(a), hip.z), raise);
      foot.slerp(qb.setFromAxisAngle(AZ, 0.6), raise);
    }
  }
}

/** 躺著：rho = 0 趴著、π/2 側躺、π 翻肚；繼續轉就是翻滾。 */
function liePose(s: Skel, f: Frame, t: Target, rho: number) {
  const { rest, legs } = s;
  const q = t.q;
  const P0 = rest[PELVIS], S0 = s.shoulder;
  const D = Math.hypot(S0.x - P0.x, S0.y - P0.y), a0 = Math.atan2(S0.y - P0.y, S0.x - P0.x);
  // 趴著：屁股留在坐下的位置，身體放低到肚子貼地，前腳往前滑出去
  const th = Math.asin(clamp((s.downSy - s.downPy) / D, -1, 1)) - a0;
  rotY(q[PELVIS], -0.5 * f.bend).multiply(qa.setFromAxisAngle(AZ, th));
  q[SPINE].setFromAxisAngle(AZ, th);
  rotY(q[CHEST], 0.5 * f.bend).multiply(qa.setFromAxisAngle(AZ, th + 0.015 * Math.sin(f.breath)));
  t.pelvis.set(s.sitPx, s.downPy, P0.z);
  const r = ((rho % TAU) + TAU) % TAU;
  headOf(s, f, q, th, 0.22 * (1 - f.sleep) * Math.max(0, Math.cos(r)) - s.bellyNeck * Math.max(0, -Math.cos(r)));
  tailOf(f, q, th, s.tailDroop * 0.95 + 0.25 * f.tailUp); // 尾巴平放在地上
  bodyFK(s, t, FK);
  for (let k = 0; k < 4; k++) {
    const L = legs[k], hip = FK[L.bone];
    if (L.front) { forearmFlat(L, hip, s.lieY[k], t.paw[k]); t.foot[k].setFromAxisAngle(AZ, flatOf(L) * 0.75); }
    else { t.paw[k].set(hip.x + (L.l1 + L.l2) * 0.15, s.lieY[k], hip.z * 1.2); t.foot[k].setFromAxisAngle(AZ, flatOf(L) * 0.95); }
  }
  if (r < 1e-4 && f.curl < 1e-4) return;

  // 側躺、翻肚、翻滾：整個身體沿前後的軸轉，身體中線的高度照轉到哪一面著地
  const re = r > Math.PI ? r - TAU : r; // -π ~ π
  const dir = f.sideDir >= 0 ? 1 : -1;
  const c = Math.cos(r), sn = Math.sin(r);
  const pivotY = (FK[PELVIS].y + (FK[legs[0].bone].y + FK[legs[1].bone].y) / 2) / 2;
  // 身體的橫切面當成橢圓：轉到哪一面著地，中線就離地多高（側躺是半個寬度、翻肚是背的厚度）
  const h = Math.hypot(s.halfW * sn, (c >= 0 ? pivotY : s.halfH) * c);
  qc.setFromAxisAngle(AX, dir * re);
  for (const i of [PELVIS, SPINE, CHEST, TAIL, TAIL + 1, TAIL + 2]) q[i].premultiply(qc);
  // 醒著的時候頭盡量抬正，睡著了才整顆頭貼地
  const keep = 0.72 * Math.sin(re) * (1 - f.sleep);
  const drop = s.sleepNeck * f.sleep * Math.abs(sn) * Math.sign(re);
  q[NECK].premultiply(qa.setFromAxisAngle(AX, dir * (re - keep * 0.5 + drop * 0.5)));
  q[HEAD].premultiply(qa.setFromAxisAngle(AX, dir * (re - keep + drop)));
  va.set(0, t.pelvis.y - pivotY, t.pelvis.z).applyQuaternion(qc);
  t.pelvis.set(t.pelvis.x, h + va.y, va.z);
  bodyFK(s, t, FK);
  // 腳跟著身體一起轉、稍微彎起來放鬆；翻肚時收得更多
  const wRel = smooth(0.1, 1.1, Math.abs(re)); // 身體還沒翻過去時腳照樣平放在地上
  // 腳放鬆：膝蓋、手肘微彎，前腳稍微往前、後腳稍微往後；側躺時上面那兩條腳會往下垂
  const relax = 0.2 + 0.14 * Math.abs(sn) + 0.18 * Math.max(0, -c) + 0.25 * f.curl;
  const droop = Math.abs(sn) * (1 - f.curl) * (0.3 + 0.15 * f.sleep);
  for (let k = 0; k < 4; k++) {
    const L = legs[k], parent = L.front ? CHEST : PELVIS;
    vb.copy(L.paw).sub(L.hip).multiplyScalar(1 - relax);
    vb.x += (L.front ? 0.07 : -0.06) * (1 + relax);
    vb.applyQuaternion(q[parent]).add(FK[L.bone]);
    vb.y -= droop * Math.max(0, vb.y - s.lieY[k] * 0.6);
    t.paw[k].lerp(vb, wRel);
    t.paw[k].y = Math.max(t.paw[k].y, s.lieY[k] * 0.6); // 腳掌不會穿進地板
    qb.copy(q[parent]).multiply(qa.setFromAxisAngle(AZ, (L.front ? 0.5 : 0.6) * (0.4 + relax)));
    t.foot[k].slerp(qb, wRel);
  }
}

/** a 往 b 靠 w 的比例（位置線性內插、旋轉球面內插）。 */
function mix(a: Target, b: Target, w: number) {
  a.pelvis.lerp(b.pelvis, w);
  for (let i = 0; i < LEG; i++) a.q[i].slerp(b.q[i], w);
  for (let k = 0; k < 4; k++) { a.paw[k].lerp(b.paw[k], w); a.foot[k].slerp(b.foot[k], w); }
}

/** 由姿勢參數算出每根骨頭的位置和旋轉（相對站姿）。 */
export function solvePose(s: Skel, f: Frame, out: Solved): Solved {
  const { pos: p, q } = out;
  basePose(s, f, TB);
  const lie = f.down + f.side + f.belly;
  if (lie > 1e-4) {
    const rho = (Math.PI / 2 * f.side + Math.PI * f.belly) / lie + f.over;
    liePose(s, f, TL, rho);
    mix(TB, TL, Math.min(1, lie));
  }
  for (let i = 0; i < LEG; i++) q[i].copy(TB.q[i]);
  bodyFK(s, TB, p);
  // 腿：已知髖和腳掌，反推膝蓋；大腿、小腿的旋轉跟著上一節轉，身體側躺、翻肚時腳不會扭成麻花
  for (let k = 0; k < 4; k++) {
    const L = s.legs[k], b = L.bone, parent = L.front ? CHEST : PELVIS;
    const hip = p[b];
    q[b + 2].copy(TB.foot[k]);
    const ankle = vd.copy(L.paw).sub(L.ankle).applyQuaternion(q[b + 2]).negate().add(TB.paw[k]);
    solveKnee(hip, ankle, L.l1, L.l2, L.pole, p[b + 1], p[b + 2]);
    ve.copy(p[b + 1]).sub(hip).normalize().applyQuaternion(qi.copy(q[parent]).invert());
    q[b].copy(q[parent]).multiply(qa.setFromUnitVectors(L.d1, ve));
    ve.copy(p[b + 2]).sub(p[b + 1]).normalize().applyQuaternion(qi.copy(q[b]).invert());
    q[b + 1].copy(q[b]).multiply(qa.setFromUnitVectors(L.d2, ve));
  }
  return out;
}

/** 腳掌實際落在哪（測試和除錯用）。 */
export function pawPosition(s: Skel, out: Solved, k: number, target = V3()) {
  const L = s.legs[k];
  return target.copy(L.paw).sub(L.ankle).applyQuaternion(out.q[L.bone + 2]).add(out.pos[L.bone + 2]);
}
