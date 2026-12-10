import { describe, expect, it } from "vitest";
import { silhouetteParts } from "@/lib/silhouetteParts";
import { boxFur } from "@/lib/petRecolor";

// 200×120 的假剪影：頭朝右。身體 x40–160 y30–70，四隻腳到 y110，頭 x160–195 y10–50，尾巴 x5–40 y35–42
const W = 200, H = 120;
function cat() {
  const m = new Uint8Array(W * H);
  const fill = (x0: number, y0: number, x1: number, y1: number) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * W + x] = 1; };
  fill(40, 30, 160, 70); fill(160, 10, 195, 50);
  for (const x of [45, 65, 130, 145]) fill(x, 70, x + 10, 110);
  fill(5, 35, 40, 42);
  return m;
}
const center = (b: number[]) => [((b[1] + b[3]) / 2000) * W, ((b[0] + b[2]) / 2000) * H];

describe("用剪影切部位的框", () => {
  it("側面：頭、前腳在頭那端，後腳、尾巴在另一端，背在上、肚子在下", () => {
    const parts = silhouetteParts(cat(), W, H, "right")!;
    const at = (p: string) => center(parts.find((x) => x.part === p)!.box);
    expect(at("head")[0]).toBeGreaterThan(150);
    expect(at("tail")[0]).toBeLessThan(40);
    expect(at("frontPaw")[0]).toBeGreaterThan(at("hindPaw")[0]);
    expect(at("frontPaw")[1]).toBeGreaterThan(95);
    expect(at("back")[1]).toBeLessThan(at("belly")[1]);
    expect(at("belly")[1]).toBeLessThan(72);
  });

  it("AI 給的頭框在剪影外面就不信，自己找比較高的那端", () => {
    const parts = silhouetteParts(cat(), W, H, "left", [0, 0, 50, 50])!;
    expect(center(parts.find((x) => x.part === "head")!.box)[0]).toBeGreaterThan(150);
  });

  it("躺著、捲起來（other）切不了，回傳 null", () => {
    expect(silhouetteParts(cat(), W, H, "other")).toBeNull();
  });

  it("白底花貓：框裡一半白一半橘，算出來是橘不是淡橘", () => {
    const d = new Uint8ClampedArray(40 * 40 * 4);
    for (let i = 0; i < 1600; i++) d.set(i % 40 < 20 ? [240, 238, 232, 255] : [200, 120, 50, 255], i * 4);
    const r = boxFur(d, 40, 40, [0, 0, 1000, 1000])!;
    expect(r.color[0]).toBeGreaterThan(190);
    expect(r.color[2]).toBeLessThan(70);
  });
});

import { erode, whiteGain } from "@/lib/petRecolor";
describe("去背邊緣和白平衡", () => {
  it("mask 往內縮 2 像素：10×10 的方塊剩 6×6", () => {
    const m = new Uint8Array(20 * 20);
    for (let y = 5; y < 15; y++) for (let x = 5; x < 15; x++) m[y * 20 + x] = 1;
    expect(erode(m, 20, 20).reduce((a, v) => a + v, 0)).toBe(36);
  });
  it("白毛量到偏暗偏綠，增益把它拉回 235；沒有白毛就不調", () => {
    const g = whiteGain([160, 180, 150]);
    expect([160 * g[0], 180 * g[1], 150 * g[2]].map(Math.round)).toEqual([235, 235, 235]);
    expect(whiteGain(null)).toEqual([1, 1, 1]);
  });
  it("框裡混到草地的綠色不算進毛色", () => {
    const d = new Uint8ClampedArray(40 * 40 * 4);
    for (let i = 0; i < 1600; i++) d.set(i % 40 < 15 ? [90, 140, 60, 255] : [120, 110, 100, 255], i * 4);
    expect(boxFur(d, 40, 40, [0, 0, 1000, 1000])!.color).toEqual([120, 110, 100]);
  });
});
