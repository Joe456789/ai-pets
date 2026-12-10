import { describe, expect, it } from "vitest";
import { boxColor, dogMask, dominantColor, palette, recolorPixels, type RGB } from "@/lib/petRecolor";

const img = (w: number, h: number, color: (x: number, y: number) => RGB) => {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set([...color(x, y), 255], (y * w + x) * 4);
  return d;
};

describe("換毛色", () => {
  it("照片中間是狗、四周是背景：抓到的是狗的毛色", () => {
    const fur: RGB = [200, 160, 90], bg: RGB = [40, 120, 40];
    const d = img(100, 100, (x, y) => (x > 25 && x < 75 && y > 25 && y < 75 ? fur : bg));
    const c = dominantColor(d, 100, 100, 0.6);
    c.forEach((v, i) => expect(Math.abs(v - fur[i])).toBeLessThan(3));
  });

  it("框裡的毛色：陰影和反光不算，框外的背景不算", () => {
    // 100×100：左半邊背景綠；右半邊是毛，上面 1/5 反光、下面 1/5 陰影
    const d = img(100, 100, (x, y) => (x < 50 ? [40, 120, 40] : y < 20 ? [255, 250, 240] : y >= 80 ? [30, 20, 10] : [120, 80, 50]));
    expect(boxColor(d, 100, 100, [0, 500, 1000, 1000])).toEqual([120, 80, 50]);
    expect(boxColor(d, 100, 100, [0, 0, 10, 10])).toBeNull(); // 框太小
  });

  it("去背景：狗的框裡混到的草地會被丟掉，只算狗的毛", () => {
    // 草地背景，中間一隻黑狗，狗的框故意框太大（框到很多草）
    const grass: RGB = [110, 130, 60], dog: RGB = [35, 30, 28];
    const d = img(200, 100, (x, y) => (x > 80 && x < 120 && y > 40 && y < 70 ? dog : grass));
    const box = [100, 200, 900, 800];
    expect(boxColor(d, 200, 100, box)).toEqual(grass); // 沒去背景：草比狗多，抓到草
    const mask = dogMask(d, 200, 100, box);
    expect(boxColor(d, 200, 100, box, mask)).toEqual(dog);
  });

  it("虎斑貓：深色條紋面積比較大，也不會只抓到條紋的顏色", () => {
    // 6 成深色條紋、4 成淺色底毛：整體看起來是中間亮度，不是最暗的條紋
    const d = img(100, 100, (x) => (x % 10 < 6 ? [40, 30, 20] : [150, 125, 95]));
    const c = boxColor(d, 100, 100, [0, 0, 1000, 1000])!;
    expect(c[0]).toBeGreaterThan(70); // 只抓條紋會是 40
  });

  it("橘白貓：白毛和橘毛分開算，主色是橘、不會混成淡米色", () => {
    const d = img(100, 100, (x) => (x < 55 ? [235, 233, 228] : [200, 120, 50]));
    const p = palette(d, 100, 100);
    expect(p.main).toEqual([200, 120, 50]);
    expect(p.white).toEqual([235, 233, 228]);
  });

  it("沒有白毛的狗：white 是 null；全白的貓：主色就是白", () => {
    expect(palette(img(50, 50, () => [90, 60, 40]), 50, 50).white).toBeNull();
    expect(palette(img(50, 50, () => [240, 238, 235]), 50, 50).main).toEqual([240, 238, 235]);
  });

  it("兩組顏色各換各的：模板的橘換成黑、模板的白保持白", () => {
    const src = new Uint8ClampedArray([200, 120, 50, 255, 235, 233, 228, 255]);
    const dst = new Uint8ClampedArray(8);
    recolorPixels(src, dst, [[[200, 120, 50], [30, 28, 26]], [[235, 233, 228], [240, 240, 240]]]);
    expect(Array.from(dst.slice(0, 3))).toEqual([30, 28, 26]);
    expect(Array.from(dst.slice(4, 7))).toEqual([240, 240, 240]);
  });

  it("毛色換掉、明暗比例保留；不同色系的鼻子和舌頭不動", () => {
    const base: RGB = [200, 160, 90];
    const src = new Uint8ClampedArray([
      200, 160, 90, 255, // 毛
      100, 80, 45, 255, // 陰影裡的毛
      230, 120, 140, 255, // 粉紅舌頭
      5, 5, 5, 255, // 黑鼻子
    ]);
    const dst = new Uint8ClampedArray(src.length);
    recolorPixels(src, dst, [[base, [90, 60, 40]]]); // 巧克力色
    expect(Array.from(dst.slice(0, 3))).toEqual([90, 60, 40]);
    expect(Array.from(dst.slice(4, 7))).toEqual([45, 30, 20]);
    expect(Array.from(dst.slice(8, 12))).toEqual([230, 120, 140, 255]);
    expect(Array.from(dst.slice(12, 16))).toEqual([5, 5, 5, 255]);
  });
});
