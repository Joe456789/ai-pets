/**
 * 坐著或趴著的模型：照片裡牠就是這個姿勢，腳收在身體底下，沒辦法分出四條腿來走路。
 * 硬套站立的骨架會把肚子和腿扯開，所以改成「休息」：只會呼吸、頭輕輕轉向你，其他都不動。
 *
 * 座標跟 petRig 一樣（normalizeRest 之後）：底部 y=0、高度 1、頭朝 +X。
 */
import type { Pose } from "@/lib/types";

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export type RestRig = {
  /** 要乘上「站著時的身高」的大小。 */
  fit: number;
  length: number;
  width: number;
  /** 頭轉動的中心（脖子）。 */
  neck: [number, number, number];
  /** 每個點有多少跟著頭動（0～1）。頭趴在地上、找不到明顯的頭時全部是 0。 */
  head: Float32Array;
};

/**
 * 模型高度都會先調成 1，但牠趴著時只有站著的一半高；直接當成身高，趴著的狗會大一倍。
 * 趴著改用身長換算（頭到尾約是站立身高的 1.4 倍）；坐著時頭頂跟站著差不多高。
 */
export function fitOf(pose: Pose, length: number) {
  return pose === "趴著" ? Math.min(0.65, Math.max(0.25, 1.4 / length)) : 1;
}

export function restRig(pos: Float32Array, pose: Pose): RestRig {
  const n = pos.length / 3;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < n; i++) {
    x0 = Math.min(x0, pos[i * 3]); x1 = Math.max(x1, pos[i * 3]);
    z0 = Math.min(z0, pos[i * 3 + 2]); z1 = Math.max(z1, pos[i * 3 + 2]);
  }
  const length = x1 - x0, width = z1 - z0, fit = fitOf(pose, length);
  // 頭：最高的那一群點的中心。站立身高約是頭的 3 倍大，換算成這個模型的大小
  let tx = 0, ty = 0, tz = 0, c = 0;
  for (let i = 0; i < n; i++) if (pos[i * 3 + 1] > 0.88) { tx += pos[i * 3]; ty += pos[i * 3 + 1]; tz += pos[i * 3 + 2]; c++; }
  tx /= c || 1; ty /= c || 1; tz /= c || 1;
  const r = Math.min(0.5, 0.2 / fit);
  const center: [number, number, number] = [tx, ty - r * 0.7, tz];
  // 最高的地方在身體中段，代表頭是趴下來的（最高的是背），就不轉頭
  const raised = pose === "坐著" || tx > (x0 + x1) / 2 + length * 0.12;
  const head = new Float32Array(n);
  if (raised) for (let i = 0; i < n; i++) {
    const d = Math.hypot(pos[i * 3] - center[0], pos[i * 3 + 1] - center[1], pos[i * 3 + 2] - center[2]);
    // 低於脖子的部分（胸口、前腳）留在原地
    head[i] = (1 - smooth(r * 0.9, r * 2.1, d)) * smooth(center[1] - r * 1.5, center[1] - r * 0.3, pos[i * 3 + 1]);
  }
  return { fit, length, width, neck: [center[0] - r * 0.4, center[1] - r, center[2]], head };
}

/**
 * 把坐著、趴著的模型放正：底部 y=0、高度 1、中心在原點、頭朝 +X。直接改 pos 和 extra（同一隻的零件）。
 * 站著的用 normalizeRig，它靠「身體是比較長的那一邊」認方向；坐著時長寬差不多，會被橫過來，
 * 所以這裡改看最高的地方（頭）在身體中心的哪一邊。頭就在正上方、看不出來時，保持模型原本的方向。
 */
export function normalizeRest(pos: Float32Array, extra: Float32Array[] = []) {
  const n = pos.length / 3;
  let y0 = Infinity, y1 = -Infinity, cx = 0, cz = 0;
  for (let i = 0; i < n; i++) { y0 = Math.min(y0, pos[i * 3 + 1]); y1 = Math.max(y1, pos[i * 3 + 1]); cx += pos[i * 3]; cz += pos[i * 3 + 2]; }
  cx /= n; cz /= n;
  const h = y1 - y0;
  let tx = 0, tz = 0, c = 0;
  for (let i = 0; i < n; i++) if (pos[i * 3 + 1] > y0 + h * 0.8) { tx += pos[i * 3] - cx; tz += pos[i * 3 + 2] - cz; c++; }
  tx /= c; tz /= c;
  const d = Math.hypot(tx, tz);
  const [ux, uz] = d > h * 0.1 ? [tx / d, tz / d] : [1, 0];
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const p of [pos, ...extra]) for (let i = 0; i < p.length; i += 3) {
    const x = p[i], z = p[i + 2];
    p[i] = (x * ux + z * uz) / h; p[i + 1] = (p[i + 1] - y0) / h; p[i + 2] = (z * ux - x * uz) / h;
    if (p === pos) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + 2]); z1 = Math.max(z1, p[i + 2]); }
  }
  for (const p of [pos, ...extra]) for (let i = 0; i < p.length; i += 3) { p[i] -= (x0 + x1) / 2; p[i + 2] -= (z0 + z1) / 2; }
}
