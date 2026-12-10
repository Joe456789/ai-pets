import { describe, expect, it } from "vitest";
import { mergeSamples, REGIONS } from "@/lib/furRegions";
import { regionMultipliers } from "@/lib/petRecolor";

describe("依部位換毛色", () => {
  it("同一個部位出現在多張照片：依點數加權平均", () => {
    const m = mergeSamples([
      { region: "back", color: [0, 0, 0], n: 300 },
      { region: "back", color: [100, 100, 100], n: 100 },
    ])!;
    expect(m.colors.back).toEqual([25, 25, 25]);
    expect(m.found).toEqual(new Set(["back"]));
  });

  it("沒拍到的部位借隔壁的顏色：前腳掌借前腳、尾巴借背", () => {
    const m = mergeSamples([
      { region: "back", color: [20, 20, 20], n: 100 },
      { region: "frontLeg", color: [200, 150, 90], n: 100 },
    ])!;
    expect(m.colors.frontPaw).toEqual([200, 150, 90]);
    expect(m.colors.hindLeg).toEqual([200, 150, 90]);
    expect(m.colors.tail).toEqual([20, 20, 20]);
    for (const r of REGIONS) expect(m.colors[r]).toBeDefined();
  });

  it("什麼都沒算到：回傳 null", () => {
    expect(mergeSamples([])).toBeNull();
  });

  it("頂點色是「照片顏色 ÷ 模板顏色」：照片跟模板一樣時是 1", () => {
    const R = REGIONS.length;
    const w = new Float32Array(R); w[REGIONS.indexOf("back")] = 1;
    const tpl = REGIONS.map(() => [0.2, 0.2, 0.2] as [number, number, number]);
    const same = Object.fromEntries(REGIONS.map((r) => [r, [124, 124, 124]])) as never; // sRGB 124 ≈ 線性 0.2
    const out = regionMultipliers(w, tpl, same);
    for (const v of out) expect(v).toBeCloseTo(1, 1);
  });
});
