/**
 * 把 AI 畫的 2x2 四視圖切成四張。AI 不一定把四格畫成一樣大（側面比較寬、正面和背面比較窄），
 * 所以不從正中間切，而是找背景白色的空隙：先找上下兩排中間的空白，再找每一排左右兩隻中間的空白，最後裁到每隻的範圍再留一點邊。
 * ink(x, y)：這一點不是白色背景。回傳左上、右上、左下、右下四格（左側、正面、右側、背面）。
 */
export type Rect = { x: number; y: number; w: number; h: number };

/** 在 from～to 之間找最長一段「幾乎沒有東西」的位置，回傳中間點；找不到空白就回傳東西最少的位置。 */
function gap(counts: number[], from: number, to: number, tol: number) {
  let best = { len: 0, at: -1 }, start = -1;
  let min = { v: Infinity, at: Math.round((from + to) / 2) };
  for (let i = from; i <= to; i++) {
    if (counts[i] < min.v) min = { v: counts[i], at: i };
    if (counts[i] <= tol) {
      if (start < 0) start = i;
      if (i - start + 1 > best.len) best = { len: i - start + 1, at: Math.floor((start + i) / 2) };
    } else start = -1;
  }
  return best.at >= 0 ? best.at : min.at;
}

/** 這一格裡有東西的範圍，四邊各留 margin（以長邊算）；整格都空就回傳整格。 */
function trim(ink: (x: number, y: number) => boolean, r: Rect, margin: number): Rect {
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = r.y; y < r.y + r.h; y++)
    for (let x = r.x; x < r.x + r.w; x++)
      if (ink(x, y)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (x1 < 0) return r;
  const m = Math.round(Math.max(x1 - x0, y1 - y0) * margin);
  const nx = Math.max(r.x, x0 - m), ny = Math.max(r.y, y0 - m);
  return { x: nx, y: ny, w: Math.min(r.x + r.w, x1 + 1 + m) - nx, h: Math.min(r.y + r.h, y1 + 1 + m) - ny };
}

export function splitSheet(ink: (x: number, y: number) => boolean, w: number, h: number, margin = 0.06): Rect[] {
  const rows = Array.from({ length: h }, (_, y) => { let c = 0; for (let x = 0; x < w; x++) if (ink(x, y)) c++; return c; });
  const midY = gap(rows, Math.round(h * 0.25), Math.round(h * 0.75), Math.max(1, w * 0.002));
  const out: Rect[] = [];
  for (const [y, bh] of [[0, midY], [midY, h - midY]]) {
    const cols = Array.from({ length: w }, (_, x) => { let c = 0; for (let yy = y; yy < y + bh; yy++) if (ink(x, yy)) c++; return c; });
    const midX = gap(cols, Math.round(w * 0.15), Math.round(w * 0.9), Math.max(1, bh * 0.002));
    out.push(trim(ink, { x: 0, y, w: midX, h: bh }, margin), trim(ink, { x: midX, y, w: w - midX, h: bh }, margin));
  }
  return out;
}
