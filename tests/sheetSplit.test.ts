import { describe, expect, it } from "vitest";
import { splitSheet, type Rect } from "@/lib/sheetSplit";

const inkOf = (boxes: Rect[]) => (x: number, y: number) => boxes.some((b) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h);
const inside = (outer: Rect, inner: Rect) => outer.x <= inner.x && outer.y <= inner.y && outer.x + outer.w >= inner.x + inner.w && outer.y + outer.h >= inner.y + inner.h;

describe("切 AI 畫的四視圖", () => {
  it("四格一樣大：每格切到一隻", () => {
    const dogs = [{ x: 20, y: 30, w: 160, h: 120 }, { x: 250, y: 30, w: 100, h: 130 }, { x: 20, y: 240, w: 160, h: 120 }, { x: 260, y: 230, w: 90, h: 140 }];
    const r = splitSheet(inkOf(dogs), 400, 400);
    r.forEach((cell, i) => expect(inside(cell, dogs[i])).toBe(true));
  });

  it("側面畫得比較寬（2026-12-16 德國牧羊犬的實際排法）：不會從正中間把側面切斷", () => {
    const dogs = [{ x: 10, y: 15, w: 330, h: 180 }, { x: 385, y: 15, w: 60, h: 190 }, { x: 10, y: 230, w: 345, h: 185 }, { x: 390, y: 230, w: 60, h: 190 }];
    const r = splitSheet(inkOf(dogs), 460, 430);
    r.forEach((cell, i) => {
      expect(inside(cell, dogs[i])).toBe(true);
      dogs.forEach((d, j) => { if (j !== i) expect(inside(cell, d)).toBe(false); });
    });
  });

  it("裁到那隻的範圍再留一點邊", () => {
    const dogs = [{ x: 50, y: 50, w: 100, h: 50 }, { x: 250, y: 50, w: 50, h: 50 }, { x: 50, y: 250, w: 100, h: 50 }, { x: 250, y: 250, w: 50, h: 50 }];
    const [a] = splitSheet(inkOf(dogs), 400, 400, 0.1);
    expect(a).toEqual({ x: 40, y: 40, w: 120, h: 70 });
  });
});
