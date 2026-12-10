/**
 * 換毛色用的部位：AI 在照片上框這些部位，程式從框裡算顏色，再塗到模型同一個部位。
 * 這個檔案不依賴 three.js，伺服器（AI 的提示）和瀏覽器（上色）共用。
 */
export const REGIONS = ["head", "muzzle", "neck", "chest", "back", "belly", "tail", "frontLeg", "frontPaw", "hindLeg", "hindPaw"] as const;
export type Region = (typeof REGIONS)[number];
export type RGB = [number, number, number];

export const REGION_ZH: Record<Region, string> = {
  head: "頭頂和耳朵",
  muzzle: "臉頰和口鼻",
  neck: "脖子",
  chest: "胸口",
  back: "背和身體側面",
  belly: "肚子",
  tail: "尾巴",
  frontLeg: "前腳（腳掌以上）",
  frontPaw: "前腳掌",
  hindLeg: "後腳（腳掌以上）",
  hindPaw: "後腳掌",
};

/** 給 AI 看的部位說明：框要框在哪裡 */
export const REGION_HINT: Record<Region, string> = {
  head: "額頭、頭頂、耳朵（不含眼睛以下）",
  muzzle: "眼睛以下的臉頰、口鼻、下巴",
  neck: "頭和肩膀之間，喉嚨以外",
  chest: "喉嚨到兩隻前腳之間的胸口",
  back: "背和身體側面（肩膀到屁股）",
  belly: "肚子（身體下緣、兩隻前腳和後腳之間）",
  tail: "尾巴",
  frontLeg: "前腳從手肘到腳腕",
  frontPaw: "前腳腳腕以下的腳掌",
  hindLeg: "後腳從大腿到腳跟",
  hindPaw: "後腳腳跟以下的腳掌",
};

/** 照片裡看不到的部位，依序借用這些部位的顏色 */
const FALLBACK: Record<Region, Region[]> = {
  head: ["muzzle", "neck", "back"],
  muzzle: ["head", "neck"],
  neck: ["head", "back", "chest"],
  chest: ["neck", "belly", "back"],
  back: ["neck", "belly", "head"],
  belly: ["chest", "back"],
  tail: ["back"],
  frontLeg: ["hindLeg", "frontPaw", "back"],
  frontPaw: ["frontLeg", "hindPaw"],
  hindLeg: ["frontLeg", "hindPaw", "back"],
  hindPaw: ["hindLeg", "frontPaw"],
};

/** 一次取樣：某張照片的某個框，算出的顏色和用了幾個點 */
export type Sample = { region: Region; color: RGB; n: number };

/**
 * 多張照片、多個框的結果合起來：同一個部位依點數加權平均；
 * 照片裡都看不到的部位，照 FALLBACK 借隔壁部位的顏色。found 是真的有拍到的部位。
 */
export function mergeSamples(samples: Sample[]): { colors: Record<Region, RGB>; found: Set<Region> } | null {
  const acc = new Map<Region, [number, number, number, number]>();
  for (const s of samples) {
    if (s.n <= 0) continue;
    const a = acc.get(s.region) ?? [0, 0, 0, 0];
    a[0] += s.color[0] * s.n; a[1] += s.color[1] * s.n; a[2] += s.color[2] * s.n; a[3] += s.n;
    acc.set(s.region, a);
  }
  if (!acc.size) return null;
  const known = new Map<Region, RGB>();
  for (const [r, a] of acc) known.set(r, [a[0] / a[3], a[1] / a[3], a[2] / a[3]].map(Math.round) as RGB);
  const found = new Set(known.keys());
  // 一層一層借：借到的顏色也可以再借給別人
  for (let pass = 0; pass < REGIONS.length && known.size < REGIONS.length; pass++) {
    for (const r of REGIONS) {
      if (known.has(r)) continue;
      const from = FALLBACK[r].find((f) => known.has(f));
      if (from) known.set(r, known.get(from)!);
    }
  }
  const any = known.values().next().value!;
  const colors = Object.fromEntries(REGIONS.map((r) => [r, known.get(r) ?? any])) as Record<Region, RGB>;
  return { colors, found };
}
