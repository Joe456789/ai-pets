/**
 * 四足動物 3D 模型的自動骨架（不用另外綁骨頭）。
 *
 * 從模型的點位置找出：四隻腳、尾巴、頭，給每個點一組分區權重。
 * 真正的骨架和蒙皮在 petSkeleton.ts，動作在 petAnim.ts。
 *
 * 座標約定（normalizeRig 之後）：腳底 y=0、身高 1、頭朝 +X、身體中心 x=z=0。
 */

export type RigInfo = {
  /** 每個點 4 個數：腳編號（0 不是腳；1 前左、2 前右、3 後左、4 後右）、腳權重、尾巴權重、頭權重 */
  weights: Float32Array;
  hipY: number;
  frontX: number;
  backX: number;
  tail: [number, number];
  neck: [number, number];
  length: number;
  width: number;
  /** 模型原本頭朝 -X，已經轉過來 */
  flipped: boolean;
};

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** 把模型放正：腳底在 0、高度 1、中心在原點、頭朝 +X。直接改 pos。 */
/** extra：同一隻的其他零件（眼睛、鬍鬚），套用一模一樣的轉換，但不參與判斷方向和大小。 */
export function normalizeRig(pos: Float32Array, extra: Float32Array[] = []): { flipped: boolean; scale: number } {
  const n = pos.length / 3;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  const bounds = () => {
    x0 = y0 = z0 = Infinity; x1 = y1 = z1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    }
  };
  bounds();
  // 從上面看，站著的貓狗身體一定比較長；身體沿 Z（一般 3D 模型臉朝 +Z）就繞 Y 轉 90 度變成沿 X
  if (z1 - z0 > x1 - x0) {
    for (const p of [pos, ...extra]) for (let i = 0; i < p.length; i += 3) { const x = p[i]; p[i] = p[i + 2]; p[i + 2] = -x; }
    bounds();
  }
  const s = 1 / (y1 - y0);
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const L = x1 - x0;
  // 頭那一端比較高（耳朵、頭頂），尾巴那端比較低
  let topPlus = -Infinity, topMinus = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1];
    if (x > x1 - 0.22 * L) topPlus = Math.max(topPlus, y);
    if (x < x0 + 0.22 * L) topMinus = Math.max(topMinus, y);
  }
  const flipped = topMinus > topPlus;
  for (const p of [pos, ...extra]) for (let i = 0; i < p.length; i += 3) {
    let x = (p[i] - cx) * s;
    let z = (p[i + 2] - cz) * s;
    if (flipped) { x = -x; z = -z; }
    p[i] = x;
    p[i + 1] = (p[i + 1] - y0) * s;
    p[i + 2] = z;
  }
  return { flipped, scale: s };
}

/** 零件不另外綁骨頭：每個點照抄離它最近的身體點的蒙皮，眼睛就跟著頭、鬍鬚跟著嘴。 */
export function copyNearestSkin(body: Float32Array, idx: ArrayLike<number>, w: ArrayLike<number>, part: Float32Array) {
  const n = part.length / 3, nb = body.length / 3;
  const pi = new Uint16Array(n * 4), pw = new Float32Array(n * 4);
  // shortcut: 逐點暴力找最近點（零件幾千點×身體幾萬點約 0.1 秒），零件很大時再改用空間格子
  for (let i = 0; i < n; i++) {
    const x = part[i * 3], y = part[i * 3 + 1], z = part[i * 3 + 2];
    let best = 0, bd = Infinity;
    for (let j = 0; j < nb; j++) {
      const dx = body[j * 3] - x, dy = body[j * 3 + 1] - y, dz = body[j * 3 + 2] - z, d = dx * dx + dy * dy + dz * dz;
      if (d < bd) { bd = d; best = j; }
    }
    for (let k = 0; k < 4; k++) { pi[i * 4 + k] = idx[best * 4 + k]; pw[i * 4 + k] = w[best * 4 + k]; }
  }
  return { skinIndex: pi, skinWeight: pw };
}

/**
 * 零件（眼睛、鬍鬚…）不另外綁骨頭，照抄身體的蒙皮。一塊一塊（三角形連在一起的一片）分開處理：
 * - 小塊的整塊照抄它最貼近身體那一點的蒙皮：眼睛整顆跟著頭、鬍鬚整根跟著嘴。逐點照抄的話，鬍鬚尖端可能離臉頰、脖子比較近，頭一轉就被扯開。
 * - 大塊的（例如另外一塊的尾巴）照舊逐點照抄最近的身體點。
 * - 完全沒碰到身體的（模型裡放錯位置的零件、減面留下的碎點）不畫：平常在畫面外看不到，頭一轉卻會被甩進畫面裡。
 * gap：離身體多遠算沒碰到；big：多大算大塊（都用身體的單位）。
 * 回傳的 index 是留下來的三角形（null 表示全部留下），dropped 是拿掉幾個點。
 */
export function bindPart(body: Float32Array, idx: ArrayLike<number>, w: ArrayLike<number>, part: Float32Array, index: ArrayLike<number> | null, gap: number, big: number) {
  const n = part.length / 3, nb = body.length / 3;
  const near = new Int32Array(n), dist = new Float32Array(n);
  // shortcut: 逐點暴力找最近點（零件幾千點×身體幾萬點約 0.1 秒），零件很大時再改用空間格子
  for (let i = 0; i < n; i++) {
    const x = part[i * 3], y = part[i * 3 + 1], z = part[i * 3 + 2];
    let best = 0, bd = Infinity;
    for (let j = 0; j < nb; j++) {
      const dx = body[j * 3] - x, dy = body[j * 3 + 1] - y, dz = body[j * 3 + 2] - z, d = dx * dx + dy * dy + dz * dz;
      if (d < bd) { bd = d; best = j; }
    }
    near[i] = best;
    dist[i] = Math.sqrt(bd);
  }
  // 三角形連在一起的點歸成同一塊
  const root = Int32Array.from({ length: n }, (_, i) => i);
  const find = (a: number) => { while (root[a] !== a) { root[a] = root[root[a]]; a = root[a]; } return a; };
  const tri = index ?? Int32Array.from({ length: n - (n % 3) }, (_, i) => i);
  for (let t = 0; t + 2 < tri.length; t += 3) {
    const a = find(tri[t]);
    root[find(tri[t + 1])] = a;
    root[find(tri[t + 2])] = a;
  }
  // 每一塊：最貼近身體的點、範圍
  const anchor = new Int32Array(n).fill(-1), lo = new Float32Array(n * 3).fill(Infinity), hi = new Float32Array(n * 3).fill(-Infinity);
  for (let i = 0; i < n; i++) {
    const r = find(i);
    if (anchor[r] < 0 || dist[i] < dist[anchor[r]]) anchor[r] = i;
    for (let k = 0; k < 3; k++) { lo[r * 3 + k] = Math.min(lo[r * 3 + k], part[i * 3 + k]); hi[r * 3 + k] = Math.max(hi[r * 3 + k], part[i * 3 + k]); }
  }
  const pi = new Uint16Array(n * 4), pw = new Float32Array(n * 4), drop = new Uint8Array(n);
  let dropped = 0;
  for (let i = 0; i < n; i++) {
    const r = find(i), a = anchor[r];
    if (dist[a] > gap) { drop[i] = 1; dropped++; }
    const size = Math.hypot(hi[r * 3] - lo[r * 3], hi[r * 3 + 1] - lo[r * 3 + 1], hi[r * 3 + 2] - lo[r * 3 + 2]);
    const src = size < big ? near[a] : near[i];
    for (let k = 0; k < 4; k++) { pi[i * 4 + k] = idx[src * 4 + k]; pw[i * 4 + k] = w[src * 4 + k]; }
  }
  let kept: Uint32Array | null = null;
  if (dropped) {
    const out: number[] = [];
    for (let t = 0; t + 2 < tri.length; t += 3) if (!drop[tri[t]]) out.push(tri[t], tri[t + 1], tri[t + 2]);
    kept = Uint32Array.from(out);
  }
  return { skinIndex: pi, skinWeight: pw, index: kept, dropped };
}

/** pos 必須已經 normalizeRig 過。 */
export function analyzeRig(pos: Float32Array, flipped = false): RigInfo {
  const n = pos.length / 3;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < n; i++) {
    x0 = Math.min(x0, pos[i * 3]); x1 = Math.max(x1, pos[i * 3]);
    z0 = Math.min(z0, pos[i * 3 + 2]); z1 = Math.max(z1, pos[i * 3 + 2]);
  }
  const L = x1 - x0;

  // 肚子：身體中段最低的點；比這低的就是腳
  let belly = Infinity;
  for (let i = 0; i < n; i++) if (Math.abs(pos[i * 3]) < 0.1 * L) belly = Math.min(belly, pos[i * 3 + 1]);
  belly = Math.min(0.6, Math.max(0.2, Number.isFinite(belly) ? belly : 0.4));

  // 腳掌：貼近地板的點。腳的前後範圍以腳掌為準（垂下來的尾巴不會碰到地板）
  let lx0 = Infinity, lx1 = -Infinity;
  for (let i = 0; i < n; i++) if (pos[i * 3 + 1] < 0.06) { lx0 = Math.min(lx0, pos[i * 3]); lx1 = Math.max(lx1, pos[i * 3]); }
  if (!Number.isFinite(lx0)) { lx0 = x0 + 0.15 * L; lx1 = x1 - 0.15 * L; }
  const legMid = (lx0 + lx1) / 2;
  const inLegs = (x: number) => x > lx0 - 0.03 && x < lx1 + 0.03;

  // 腳：前後用 x 分、左右用 z 分
  const legPts: number[] = [];
  for (let i = 0; i < n; i++) if (pos[i * 3 + 1] < belly && inLegs(pos[i * 3])) legPts.push(i);
  const groupX = [0, 0];
  const groupN = [0, 0];
  const zSum = [0, 0];
  for (const i of legPts) {
    const g = pos[i * 3] > legMid ? 0 : 1;
    const y = pos[i * 3 + 1];
    zSum[g] += pos[i * 3 + 2];
    if (y > belly * 0.5) { groupX[g] += pos[i * 3]; groupN[g]++; }
  }
  const frontX = groupN[0] ? groupX[0] / groupN[0] : lx1 - 0.1 * L;
  const backX = groupN[1] ? groupX[1] / groupN[1] : lx0 + 0.1 * L;
  const zMid = [0, 1].map((g) => {
    const c = legPts.filter((i) => (pos[i * 3] > legMid ? 0 : 1) === g).length;
    return c ? zSum[g] / c : 0;
  });
  const hipY = belly + 0.12;
  const reach = Math.max(0.08, (lx1 - lx0) * 0.22);

  // 尾巴：在後腳掌後面
  const tailStart = lx0 - 0.02;
  let tailY = 0, tailN = 0;
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3];
    if (x < tailStart && x > tailStart - 0.06 && pos[i * 3 + 1] > belly * 0.6) { tailY += pos[i * 3 + 1]; tailN++; }
  }
  const tail: [number, number] = [tailStart, tailN ? tailY / tailN : hipY + 0.15];

  // 頭：在前腳前面、比肩膀高
  const neck: [number, number] = [frontX + 0.06 * L, hipY + 0.28];

  const weights = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    const g = x > legMid ? 0 : 1;
    const legX = g === 0 ? frontX : backX;
    // 腳：肚子以下全權重，到臀部高度慢慢淡出；只算靠近腳的那一段 x
    const nearLeg = smooth(reach * 1.6, reach, Math.abs(x - legX));
    // 尾巴根部附近只算比較高的點（避開後腳跟）；再往後就不管高度都是尾巴（垂到地上的尾巴尖）
    const tailW = smooth(tail[0], tail[0] - 0.12 * L, x) * Math.max(smooth(belly * 0.4, belly * 0.8, y), smooth(tail[0] - 0.05, tail[0] - 0.12, x));
    // 腳掌後面的點原本一律淡出（避開下垂的尾巴），但大狗的後腳跟會凸出到腳掌後面；
    // 尾巴在正中間、腳跟在兩側，所以離中線夠遠又沒被尾巴拿走的點還是算腳
    const heel = smooth(0.03, 0.07, Math.abs(z - zMid[g])) * (1 - tailW);
    const legW = smooth(hipY, belly - 0.04, y) * nearLeg * Math.max(smooth(lx0 - 0.06, lx0 - 0.01, x), heel);
    const side = z > zMid[g] ? 0 : 1;
    const id = legW > 0.001 ? 1 + g * 2 + side : 0;
    const headW = smooth(neck[0] - 0.04 * L, neck[0] + 0.1 * L, x) * smooth(belly, hipY + 0.05, y);
    weights[i * 4] = id;
    weights[i * 4 + 1] = legW;
    weights[i * 4 + 2] = tailW;
    weights[i * 4 + 3] = headW;
  }
  return { weights, hipY, frontX, backX, tail, neck, length: L, width: z1 - z0, flipped };
}
