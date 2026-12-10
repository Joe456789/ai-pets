import type { Region } from "@/lib/furRegions";

/** 框的格式跟 AI 一樣：[ymin, xmin, ymax, xmax]，0 到 1000 */
export type Part = { part: Region; box: number[] };
export type View = "left" | "right" | "front" | "back" | "other";

/**
 * 用去背的剪影切出各部位的框（不靠 AI 畫框，OpenAI 畫的框位置常常差很多）。
 * AI 只提供看到哪一面和頭的框（這兩件事它做得到）。
 * 側面：身體那幾排幾乎塞滿、腳那幾排很空 → 找出肚子的高度；頭那一端是前腳、另一端是後腳；遠端很細的一段是尾巴。
 * 正面／背面：照高度切。其他角度（躺著、捲起來）切不了，回傳 null 讓呼叫的人改用 AI 的框。
 */
export function silhouetteParts(mask: Uint8Array, w: number, h: number, view: View, headBox?: number[]): Part[] | null {
  let X0 = w, X1 = -1, Y0 = h, Y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) {
    if (x < X0) X0 = x; if (x > X1) X1 = x; if (y < Y0) Y0 = y; if (y > Y1) Y1 = y;
  }
  if (X1 - X0 < 20 || Y1 - Y0 < 20 || view === "other") return null;
  const W = X1 - X0, H = Y1 - Y0;
  const box = (part: Region, y0: number, x0: number, y1: number, x1: number): Part => ({
    part,
    box: [Math.min(y0, y1) / h, Math.min(x0, x1) / w, Math.max(y0, y1) / h, Math.max(x0, x1) / w].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 1000)),
  });
  // AI 的頭框：要跟剪影重疊才信
  let hb = headBox?.length === 4 ? [(headBox[0] / 1000) * h, (headBox[1] / 1000) * w, (headBox[2] / 1000) * h, (headBox[3] / 1000) * w] : null;
  if (hb && (hb[3] < X0 || hb[1] > X1 || hb[2] < Y0 || hb[0] > Y1)) hb = null;

  if (view === "front" || view === "back") {
    const hy = hb ? Math.max(hb[2], Y0 + H * 0.2) : Y0 + H * 0.4;
    const legY = Y0 + H * 0.7, pawY = Y1 - H * 0.12;
    if (view === "front") {
      const out = [box("chest", hy, X0, legY, X1), box("frontLeg", legY, X0, pawY, X1), box("frontPaw", pawY, X0, Y1, X1)];
      if (hb) out.push(box("head", hb[0], hb[1], hb[2], hb[3]));
      else out.push(box("head", Y0, X0, hy, X1));
      return out;
    }
    return [box("back", Y0, X0 + W * 0.2, Y0 + H * 0.45, X1 - W * 0.2), box("hindLeg", Y0 + H * 0.45, X0, pawY, X1), box("hindPaw", pawY, X0, Y1, X1)];
  }

  // ── 側面 ──
  const top = new Int32Array(w).fill(-1), cnt = new Int32Array(w);
  for (let x = X0; x <= X1; x++) for (let y = Y0; y <= Y1; y++) if (mask[y * w + x]) { if (top[x] < 0) top[x] = y; cnt[x]++; }
  // 頭在哪一端：有頭框看頭框；沒有就看哪一端比較高
  const endTop = (a: number, b: number) => { let s = 0, n = 0; for (let x = Math.round(a); x <= b; x++) if (top[x] >= 0) { s += top[x]; n++; } return n ? s / n : h; };
  const right = hb ? (hb[1] + hb[3]) / 2 > (X0 + X1) / 2 : endTop(X1 - W * 0.2, X1) < endTop(X0, X0 + W * 0.2);
  const s = right ? 1 : -1;
  const headEnd = right ? X1 : X0, farEnd = right ? X0 : X1;
  if (!hb) hb = [Y0, right ? X1 - W * 0.22 : X0, Y0 + H * 0.5, right ? X1 : X0 + W * 0.22];
  const headIn = Math.round(Math.min(X1, Math.max(X0, right ? hb[1] : hb[3])));
  // 尾巴：從遠端往內，欄位很矮的一段
  const counts = [...cnt.slice(X0, X1 + 1)].filter((c) => c > 0).sort((a, b) => a - b);
  const thin = counts[Math.floor(counts.length * 0.6)] * 0.35;
  let tailIn = farEnd;
  while ((tailIn - headIn) * s < 0 && cnt[tailIn] < thin) tailIn += s;
  const hasTail = Math.abs(tailIn - farEnd) > W * 0.04;
  const ta = Math.min(headIn, tailIn), tb = Math.max(headIn, tailIn), TW = tb - ta;
  if (TW < W * 0.2) return null;
  // 背的高度、肚子的高度：身體那幾欄從上往下，第一排「塞不滿一半」的就是肚子下緣（再下面是腳）
  const tops = [...top.slice(ta, tb + 1)].filter((t) => t >= 0).sort((a, b) => a - b);
  const topY = tops[Math.floor(tops.length / 2)];
  let bellyY = topY;
  const c0 = Math.round(ta + TW * 0.25), c1 = Math.round(tb - TW * 0.25);
  for (let y = topY; y <= Y1; y++) {
    let f = 0;
    for (let x = c0; x <= c1; x++) f += mask[y * w + x];
    if (y > topY + 3 && f < (c1 - c0 + 1) * 0.45) break;
    bellyY = y;
  }
  const d = Math.max(4, bellyY - topY), paw = Math.max(3, (Y1 - bellyY) * 0.2);
  const at = (f: number) => (right ? tb - TW * f : ta + TW * f); // 從頭那一端量過去 f 比例的位置
  const out: Part[] = [
    box("head", hb[0], hb[1], hb[2], hb[3]),
    box("muzzle", hb[0] + (hb[2] - hb[0]) * 0.45, headEnd - (headEnd - headIn) * 0.4, hb[2], headEnd),
    box("neck", Y0, at(0), topY + d * 0.5, at(0.15)),
    box("back", Math.min(...tops), at(0.1), topY + d * 0.45, at(1)),
    box("chest", topY + d * 0.45, at(0), bellyY, at(0.25)),
    box("belly", topY + d * 0.6, at(0.3), bellyY, at(0.85)),
  ];
  // 腳：肚子以下，靠頭那一半是前腳（可以伸到頭下面），另一半是後腳
  const fx0 = right ? ta + TW * 0.5 : headIn - (headEnd - headIn) * 0.5, fx1 = right ? headIn + (headEnd - headIn) * 0.5 : ta + TW * 0.5;
  const hx0 = right ? Math.min(tailIn, ta) : ta + TW * 0.5, hx1 = right ? ta + TW * 0.5 : Math.max(tailIn, tb);
  if (Y1 - bellyY > H * 0.08) {
    out.push(box("frontLeg", bellyY, fx0, Y1 - paw, fx1), box("frontPaw", Y1 - paw, fx0, Y1, fx1));
    out.push(box("hindLeg", bellyY, hx0, Y1 - paw, hx1), box("hindPaw", Y1 - paw, hx0, Y1, hx1));
  }
  if (hasTail) {
    const a = Math.min(tailIn, farEnd), b = Math.max(tailIn, farEnd);
    let ty0 = h, ty1 = 0;
    for (let x = a; x <= b; x++) for (let y = Y0; y <= Y1; y++) if (mask[y * w + x]) { ty0 = Math.min(ty0, y); ty1 = Math.max(ty1, y); }
    out.push(box("tail", ty0, a, ty1, b));
  }
  return out;
}
