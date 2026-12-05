/**
 * 「幫牠留下 3D」的六個角度：飼主隨便上傳，AI 判斷每張的角度後，這裡決定還缺什麼、哪張要重拍、送出的順序。
 * 需要：側面兩張（左右各一，不分左右）、正面、背面、上面、下面，每張牠都要站著。
 */

export type AngleCheck = {
  animal: boolean;
  standing: boolean;
  angle: "側面" | "正面" | "背面" | "上面" | "下面" | "其他";
  wholeBody: boolean;
  problem: string;
};

/** null：AI 這張沒判斷成功（不擋人）；undefined：還在判斷。 */
export type Slot = AngleCheck | null | undefined;

export const NEEDED: { angle: AngleCheck["angle"]; count: number }[] = [
  { angle: "側面", count: 2 },
  { angle: "正面", count: 1 },
  { angle: "背面", count: 1 },
  { angle: "上面", count: 1 },
  { angle: "下面", count: 1 },
];
export const TOTAL = NEEDED.reduce((n, x) => n + x.count, 0);

export type Review = {
  /** 每張的問題（沒有就空字串），跟照片同順序。 */
  problems: string[];
  /** 還缺哪些角度，例如 ["上面", "側面（還要 1 張）"]。 */
  missing: string[];
  /** 還在判斷的張數。 */
  pending: number;
  /** 可以送出了嗎。 */
  ready: boolean;
  /** 送出時的順序（照片的索引）：拍到全身的側面放第一張，因為 3D 的身形照第一張做。 */
  order: number[];
};

export function reviewAngles(slots: Slot[]): Review {
  const problems = slots.map((c) => {
    if (!c) return "";
    if (!c.animal) return c.problem || "這張看不到貓或狗，請換一張";
    if (!c.standing) return c.problem || "牠要站著，坐著或趴著的照片拼不起來，請等牠站好再拍";
    if (c.angle === "其他") return "看不出是從哪個角度拍的，請拍側面、正面、背面、上面或下面其中一種";
    return "";
  });
  const pending = slots.filter((c) => c === undefined).length;
  const unknown = slots.some((c) => c === null);
  const count = (a: AngleCheck["angle"]) => slots.filter((c, i) => c && !problems[i] && c.angle === a).length;
  // AI 有張沒判斷成功時，不知道它是哪個角度，就不檢查缺哪些，避免擋住飼主
  const missing = unknown ? [] : NEEDED.flatMap(({ angle, count: need }) => {
    const left = need - count(angle);
    return left <= 0 ? [] : [need > 1 && left < need ? `${angle}（還要 ${left} 張）` : angle];
  });
  const firstSide = slots.findIndex((c, i) => c && !problems[i] && c.angle === "側面" && c.wholeBody);
  const anySide = slots.findIndex((c, i) => c && !problems[i] && c.angle === "側面");
  const lead = firstSide >= 0 ? firstSide : anySide >= 0 ? anySide : 0;
  const order = slots.length ? [lead, ...slots.map((_, i) => i).filter((i) => i !== lead)] : [];
  const ready = slots.length >= TOTAL && pending === 0 && problems.every((p) => !p) && missing.length === 0;
  return { problems, missing, pending, ready, order };
}
