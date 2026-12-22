import { describe, expect, it } from "vitest";
import { fitOf, normalizeRest, restRig } from "@/lib/petRest";

/** 用方塊拼：每塊 [x0,y0,z0,x1,y1,z1]，高度已經是 1（放正之後的樣子） */
function pts(boxes: number[][]) {
  const out: number[] = [], tag: number[] = [];
  boxes.forEach(([x0, y0, z0, x1, y1, z1], b) => {
    for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) for (let k = 0; k <= 4; k++) {
      out.push(x0 + ((x1 - x0) * i) / 8, y0 + ((y1 - y0) * j) / 8, z0 + ((z1 - z0) * k) / 4);
      tag.push(b);
    }
  });
  return { pos: new Float32Array(out), tag };
}
const avg = (h: Float32Array, tag: number[], b: number) => { let s = 0, c = 0; tag.forEach((t, i) => { if (t === b) { s += h[i]; c++; } }); return s / c; };

describe("坐著、趴著的模型", () => {
  it("趴著（抬頭）：整隻縮到約半高，只有頭會動，身體和前腳不動", () => {
    const { pos, tag } = pts([[-1.2, 0, -0.3, 0.8, 0.55, 0.3], [0.7, 0.5, -0.2, 1.2, 1, 0.2], [0.8, 0, -0.3, 1.2, 0.15, 0.3]]);
    const r = restRig(pos, "趴著");
    expect(r.fit).toBeGreaterThan(0.45);
    expect(r.fit).toBeLessThan(0.65);
    expect(avg(r.head, tag, 1)).toBeGreaterThan(0.7);
    expect(avg(r.head, tag, 0)).toBeLessThan(0.1);
    expect(avg(r.head, tag, 2)).toBe(0);
  });
  it("趴著、頭也貼地（最高的是背）：不轉頭，不會把背扭起來", () => {
    const { pos } = pts([[-1.5, 0, -0.5, 1.5, 0.4, 0.5], [-0.5, 0.3, -0.4, 0.3, 1, 0.4]]);
    expect(Math.max(...restRig(pos, "趴著").head)).toBe(0);
  });
  it("坐著：大小照站立身高，頭在最上面會動，屁股不動", () => {
    const { pos, tag } = pts([[-0.4, 0, -0.2, 0.2, 0.5, 0.2], [0, 0.3, -0.15, 0.3, 0.7, 0.15], [0.05, 0.68, -0.12, 0.45, 1, 0.12]]);
    const r = restRig(pos, "坐著");
    expect(r.fit).toBe(1);
    expect(avg(r.head, tag, 2)).toBeGreaterThan(0.7);
    expect(avg(r.head, tag, 0)).toBe(0);
  });
  it("蜷成一團或躺平，大小都在合理範圍", () => {
    for (const len of [1.2, 2, 3, 5, 9]) {
      const f = fitOf("趴著", len);
      expect(f).toBeGreaterThanOrEqual(0.25);
      expect(f).toBeLessThanOrEqual(0.65);
    }
  });
  it("坐著、尾巴往旁邊伸（寬比長大）：不管模型原本朝哪邊，頭都會轉到 +X，而且不會歪掉", () => {
    for (const deg of [0, 70, 180, 250]) {
      const { pos, tag } = pts([[-0.4, 0, -0.2, 0.2, 0.5, 0.2], [0, 0.3, -0.15, 0.3, 0.7, 0.15], [0.05, 0.68, -0.12, 0.45, 1, 0.12], [-0.4, 0, 0.2, -0.3, 0.08, 0.9]]);
      const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180);
      for (let i = 0; i < pos.length; i += 3) { const x = pos[i], z = pos[i + 2]; pos[i] = 3 * (x * c - z * s); pos[i + 1] *= 3; pos[i + 2] = 3 * (x * s + z * c); }
      normalizeRest(pos);
      const mean = (b: number, k: number) => { const v = tag.flatMap((g, i) => (g === b ? [pos[i * 3 + k]] : [])); return v.reduce((p, q) => p + q) / v.length; };
      const dx = mean(2, 0) - mean(0, 0), dz = mean(2, 2) - mean(0, 2);
      expect(dx).toBeGreaterThan(0.25);
      expect(Math.abs(dz)).toBeLessThan(dx * 0.6);
      const ys = pos.filter((_, i) => i % 3 === 1);
      expect(Math.min(...ys)).toBeCloseTo(0);
      expect(Math.max(...ys)).toBeCloseTo(1);
    }
  });
  it("頭就在身體正上方、看不出朝哪邊：保持原本的方向", () => {
    const { pos } = pts([[-0.3, 0, -0.5, 0.3, 1, 0.5]]);
    const before = pos.slice();
    normalizeRest(pos);
    pos.forEach((v, i) => expect(v).toBeCloseTo(before[i]));
  });
});
