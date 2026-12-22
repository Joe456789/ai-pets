/**
 * 「幫牠留下 3D」：飼主隨便上傳，AI 判斷每張的角度後，這裡決定能不能送出、哪張不送、送出的順序。
 * 3D 的身形只照第一張做，所以只有「一張站著的側面全身」是必要的；其他角度（最多湊滿六個）是補充，不拍也能送出。
 * 左右不直接問 AI（很容易弄反），只問牠朝畫面哪一邊：朝左時我們看到的就是牠的左側。AI 認錯時飼主可以自己改。
 */

export type AngleCheck = {
  animal: boolean;
  standing: boolean;
  angle: "側面" | "正面" | "背面" | "上面" | "下面" | "其他";
  /** 側面照裡，牠的身體朝畫面哪一邊。 */
  facing: "左" | "右" | "看不出來";
  /** 側面照有多正：鏡頭和牠一樣高、正對身體側面最好；從高處往下或斜前斜後拍，3D 的身形容易走樣。 */
  wholeBody: boolean;
  /** 四隻腳掌都看得清楚，沒被草、地毯擋住。 */
  feet: boolean;
  problem: string;
};

/** null：AI 這張沒判斷成功（不擋人）；undefined：還在判斷。 */
export type Slot = AngleCheck | null | undefined;

export const VIEWS = ["左側", "右側", "正面", "背面", "上面", "下面"] as const;
export type View = (typeof VIEWS)[number];
export const TOTAL = VIEWS.length;

/** 這張是哪個角度。側面但分不出左右時回傳「側面」，當成還缺的那一側。 */
export function viewOf(c: AngleCheck): View | "側面" | "其他" {
  if (c.angle !== "側面") return c.angle;
  return c.facing === "左" ? "左側" : c.facing === "右" ? "右側" : "側面";
}

/** 飼主自己改角度（AI 認錯時）。 */
export function withView(c: AngleCheck, v: View): AngleCheck {
  return v === "左側" ? { ...c, angle: "側面", facing: "左" } : v === "右側" ? { ...c, angle: "側面", facing: "右" } : { ...c, angle: v, facing: "看不出來" };
}

export type Review = {
  /** 每張的問題（沒有就空字串），跟照片同順序。有問題的照片不會送出，但不擋人。 */
  problems: string[];
  /** 已經有的角度。 */
  have: View[];
  /** 還沒拍到的角度（可以補，不補也能送出）。 */
  missing: View[];
  /** 還在判斷的張數。 */
  pending: number;
  /** 有沒有一張可以拿來做 3D 的側面照。 */
  hasSide: boolean;
  /** 可以送出了嗎。 */
  ready: boolean;
  /** 要送出的照片（索引）和順序：第一張是 3D 身形照著做的那張，接著是其他側面照（第一張做壞時工作站會改用），有問題的照片不送。 */
  order: number[];
  /** order 前幾張是側面照。 */
  sides: number;
  /** 可以送出，但做出來可能不夠好的提醒（不擋人）。 */
  tip: string;
};

/** 側面照適不適合拿來做 3D 身形，越高越好；0 是不能用。拍得正不正交給 AI 把幾張放在一起比（pickSidePhoto）。 */
function sideScore(c: AngleCheck) {
  if (c.angle !== "側面") return 0;
  return 1 + (c.wholeBody ? 2 : 0) + (c.feet ? 1 : 0);
}

/** 最完整的側面照（索引），交給 AI 比較哪張拍得最正。 */
export function sideCandidates(slots: Slot[]): number[] {
  const scores = slots.map((c) => (c && c.animal && c.standing ? sideScore(c) : 0));
  const top = Math.max(0, ...scores);
  return top ? scores.flatMap((s, i) => (s === top ? [i] : [])) : [];
}

/** prefer：要拿來做 3D 的那張（索引）：飼主自己點的，或 AI 比較後挑的。不是可用的側面照就忽略。 */
export function reviewAngles(slots: Slot[], prefer = -1): Review {
  const problems = slots.map((c) => {
    if (!c) return "";
    if (!c.animal) return c.problem || "這張看不到貓或狗";
    if (!c.standing) return c.problem || "牠要站著，坐著或趴著的照片拼不起來";
    if (c.angle === "其他") return "看不出是從哪個角度拍的，可以在照片下面直接選角度";
    return "";
  });
  const pending = slots.filter((c) => c === undefined).length;
  const have = VIEWS.filter((v) => slots.some((c, i) => {
    if (!c || problems[i]) return false;
    const w = viewOf(c);
    return w === v || (w === "側面" && (v === "左側" || v === "右側"));
  }));
  const missing = VIEWS.filter((v) => !have.includes(v));
  const scores = slots.map((c, i) => (c && !problems[i] ? sideScore(c) : 0));
  const usable = (i: number) => i >= 0 && i < slots.length && scores[i] > 0;
  const top = Math.max(0, ...scores);
  // AI 全部沒判斷成功、找不到側面時不擋人，照飼主上傳的順序送
  const fallback = top === 0 ? slots.findIndex((c) => c === null) : -1;
  const lead = usable(prefer) ? prefer : top > 0 ? scores.indexOf(top) : fallback;
  const hasSide = lead >= 0;
  const send = slots.map((_, i) => i).filter((i) => i !== lead && slots[i] !== undefined && !problems[i]);
  // 其他側面照排在前面，越完整越前面
  const others = send.filter((i) => scores[i] > 0).sort((a, b) => scores[b] - scores[a] || a - b);
  // 一次可以選很多張讓 AI 挑，只送最好的 TOTAL 張
  const order = hasSide ? [lead, ...others, ...send.filter((i) => scores[i] === 0)].slice(0, TOTAL) : [];
  const sides = hasSide && scores[lead] > 0 ? Math.min(order.length, 1 + others.length) : hasSide ? 1 : 0;
  const best = hasSide ? slots[lead] : null;
  const tip = !best ? ""
    : !best.wholeBody ? "做 3D 的那張側面照沒有拍到全身，缺的部分做出來會不完整。可以退後一點，從頭到尾巴都拍進去。"
    : !best.feet ? "做 3D 的那張腳掌被擋住了，做出來的腳會不完整。可以帶牠到平坦的地板上重拍，不要在草地或地毯上。"
    : "";
  const ready = pending === 0 && hasSide;
  return { problems, have, missing, pending, hasSide, ready, order, sides, tip };
}

/**
 * 建立紀念（牠已經離開）：照片是以前拍的，沒辦法重拍，所以什麼都不擋。
 * 站著的側面照排前面（第一張做壞時工作站會依序換下一張），prefer 是 AI 比較後挑的或飼主點的那張；
 * 沒有站著的側面照就照飼主放的順序（坐著、趴著的會做成休息的樣子）。看不到動物的不送，最多送 TOTAL 張。
 */
export function memorialOrder(slots: Slot[], prefer = -1): { order: number[]; sides: number } {
  const send = slots.map((_, i) => i).filter((i) => slots[i] !== undefined && slots[i]?.animal !== false);
  const scores = slots.map((c) => (c && c.animal && c.standing ? sideScore(c) : 0));
  const top = Math.max(0, ...send.map((i) => scores[i]));
  const lead = send.includes(prefer) ? prefer : top > 0 ? send.find((i) => scores[i] === top)! : send[0];
  if (lead === undefined) return { order: [], sides: 0 };
  const others = send.filter((i) => i !== lead && scores[i] > 0).sort((a, b) => scores[b] - scores[a] || a - b);
  const order = [lead, ...others, ...send.filter((i) => i !== lead && scores[i] === 0)].slice(0, TOTAL);
  return { order, sides: scores[lead] > 0 ? Math.min(order.length, 1 + others.length) : 1 };
}
