// 養前準備清單：接牠回家前、第一週、第一個月要做的事，以及大概要準備多少錢。
// 全部是固定規則，不用 AI；價格是台灣常見市價的粗估區間，不推薦任何品牌（主辦單位是寵物食品公司，也避免變成業配）。
import { COST_TABLE, type CostProfile } from "@/lib/lifetimeCost";
import type { PetSize } from "@/lib/types";

export type PrepareAnswers = {
  kind: "狗" | "貓";
  size?: PetSize;
  age: "幼年" | "成年" | "老年";
  home: "套房" | "公寓或大樓" | "有院子";
  /** 租屋 */
  rent: boolean;
  /** 家裡有 6 歲以下小孩 */
  kids: boolean;
  /** 家裡已經有其他寵物 */
  otherPets: boolean;
};

export type PrepPhase = "接回家前" | "第一週" | "第一個月";
export const PHASES: PrepPhase[] = ["接回家前", "第一週", "第一個月"];

export type PrepItem = {
  key: string;
  phase: PrepPhase;
  group: "住處與家人" | "用品" | "健康" | "安全" | "生活";
  text: string;
  why?: string;
  /** 粗估花費區間（元） */
  cost?: [number, number];
  link?: { href: string; label: string };
};

export type PreparePlan = {
  items: PrepItem[];
  setup: [number, number];
  emergency: number;
  monthly: number;
  profile: CostProfile;
};

export const profileOf = (a: Pick<PrepareAnswers, "kind" | "size">): CostProfile =>
  a.kind === "貓" ? "貓" : a.size === "小型" ? "小型犬" : a.size === "大型" ? "大型犬" : "中型犬";

/** 依體型放大狗的用品花費。 */
const scale = (a: PrepareAnswers, [lo, hi]: [number, number]): [number, number] => {
  if (a.kind === "貓") return [lo, hi];
  const f = a.size === "大型" ? 1.8 : a.size === "小型" ? 0.8 : 1.2;
  return [Math.round((lo * f) / 100) * 100, Math.round((hi * f) / 100) * 100];
};

export function buildPrepare(a: PrepareAnswers): PreparePlan {
  const dog = a.kind === "狗";
  const items: PrepItem[] = [];
  const add = (x: PrepItem) => items.push(x);

  // 接回家前：住處與家人
  if (a.rent) add({ key: "landlord", phase: "接回家前", group: "住處與家人", text: "請房東書面同意可以養，最好寫進租約。", why: "住處不能養是最常見的棄養原因之一。" });
  add({ key: "family-ok", phase: "接回家前", group: "住處與家人", text: "跟一起住的人都談過，大家都同意。" });
  add({ key: "roles", phase: "接回家前", group: "住處與家人", text: `排好分工：誰餵飯、誰${dog ? "遛狗" : "清貓砂"}、誰帶去看醫生。` });
  add({ key: "promise", phase: "接回家前", group: "住處與家人", text: "簽一份飼養承諾書，先想好緊急照顧人。", link: { href: "/promise", label: "簽承諾書" } });
  if (a.kids) add({ key: "kids", phase: "接回家前", group: "住處與家人", text: "跟小孩約好規則：不追、不拉尾巴，牠躲起來時不打擾。", why: "小孩和毛孩都安全，才能一起長大。" });
  if (a.otherPets) add({ key: "intro", phase: "接回家前", group: "住處與家人", text: "準備一個可以先分開的房間，讓新舊成員慢慢認識（一到兩週）。" });

  // 接回家前：用品
  if (dog) {
    add({ key: "leash", phase: "接回家前", group: "用品", text: "項圈或胸背、牽繩、寫上電話的名牌。", cost: scale(a, [500, 1500]) });
    add({ key: "dog-food", phase: "接回家前", group: "用品", text: "飼料：先跟原本吃的一樣，之後慢慢換（第一個月份量）。", cost: scale(a, [800, 1800]) });
    add({ key: "dog-bowl", phase: "接回家前", group: "用品", text: "飯碗、水碗。", cost: [200, 600] });
    add({ key: "dog-bed", phase: "接回家前", group: "用品", text: "睡墊或睡窩，放在安靜的角落。", cost: scale(a, [500, 2000]) });
    add({ key: "dog-crate", phase: "接回家前", group: "用品", text: "外出籠或提籃（看醫生、搭車用）。", cost: scale(a, [800, 2500]) });
    add({ key: "pads", phase: "接回家前", group: "用品", text: "尿布墊、撿便袋、清潔用品。", cost: [300, 800] });
    add({ key: "dog-toys", phase: "接回家前", group: "用品", text: "啃咬玩具、互動玩具（避免牠啃家具）。", cost: [300, 800] });
  } else {
    add({ key: "litter", phase: "接回家前", group: "用品", text: `貓砂盆和貓砂（盆數建議比貓多一個）。`, cost: [600, 2000] });
    add({ key: "cat-food", phase: "接回家前", group: "用品", text: "飼料：先跟原本吃的一樣，之後慢慢換（第一個月份量）。", cost: [600, 1500] });
    add({ key: "cat-bowl", phase: "接回家前", group: "用品", text: "飯碗、水碗（貓喜歡水碗離飯碗遠一點）。", cost: [200, 600] });
    add({ key: "scratch", phase: "接回家前", group: "用品", text: "貓抓板或貓抓柱（不然會抓沙發）。", cost: [200, 800] });
    add({ key: "cat-carrier", phase: "接回家前", group: "用品", text: "外出籠（看醫生一定要用，不要用抱的）。", cost: [600, 2000] });
    add({ key: "cat-bed", phase: "接回家前", group: "用品", text: "可以躲起來的窩或紙箱，剛到新家會想躲。", cost: [0, 1200] });
    add({ key: "cat-toys", phase: "接回家前", group: "用品", text: "逗貓棒等玩具，每天陪玩 15 分鐘以上。", cost: [200, 600] });
  }

  // 接回家前：安全
  if (!dog || a.home !== "有院子") add({ key: "window", phase: "接回家前", group: "安全", text: dog ? "陽台和樓梯口加裝圍欄。" : "窗戶裝紗窗或防墜網，陽台封好。", why: dog ? "避免衝出去或摔落。" : "貓墜樓很常見，尤其是剛到新家的時候。" });
  add({ key: "hazards", phase: "接回家前", group: "安全", text: "收好電線、藥品、清潔劑、巧克力、葡萄等有毒食物。" + (dog ? "" : "百合花對貓有劇毒，家裡不要放。") });
  add({ key: "vet-near", phase: "接回家前", group: "健康", text: "找好住家附近的動物醫院，和一間 24 小時急診，存進手機。" });
  add({ key: "fund", phase: "接回家前", group: "健康", text: `開一個醫療預備金帳戶，目標先存到 ${COST_TABLE[profileOf(a)].emergency.toLocaleString()} 元。`, why: "一次急診或手術常常就要 1～3 萬元，有預備金就不會因為錢而放棄。" });

  // 第一週
  add({ key: "checkup", phase: "第一週", group: "健康", text: "帶去做第一次健康檢查，確認疫苗和驅蟲紀錄。", cost: [800, 2000] });
  add({ key: "chip", phase: "第一週", group: "健康", text: "植入晶片、完成寵物登記（已經有晶片就把資料改成你的）。", cost: [300, 1000] });
  if (a.age === "幼年") add({ key: "vaccine", phase: "第一週", group: "健康", text: "排好幼年疫苗的時間（通常要打 2～3 劑），加進照顧日曆。", cost: [1600, 4500], link: { href: "/care", label: "設定提醒" } });
  add({ key: "corner", phase: "第一週", group: "生活", text: "給牠一個安靜的角落，前幾天不要一直抱、不要急著帶出門玩。" });
  add({ key: "care-cal", phase: "第一週", group: "生活", text: "在「從此有你」新增毛孩，設定驅蟲、疫苗、健檢提醒。", link: { href: "/pets/new", label: "新增毛孩" } });

  // 第一個月
  if (a.age !== "老年") add({ key: "neuter", phase: "第一個月", group: "健康", text: "跟獸醫討論絕育的時間（通常 5～6 個月大以後）。", cost: dog ? scale(a, [3000, 8000]) : [1500, 4000] });
  if (a.age === "老年") add({ key: "senior", phase: "第一個月", group: "健康", text: "老年的毛孩建議做一次完整的血液和心臟檢查，了解牠的身體狀況。", cost: [2000, 6000] });
  if (dog) add({ key: "train", phase: "第一個月", group: "生活", text: "開始基本訓練（叫名字、坐下、等待），用獎勵的方式，不要打罵。" + (a.age === "幼年" ? "3 個月大以前多接觸不同的人和聲音。" : "") });
  else add({ key: "routine", phase: "第一個月", group: "生活", text: "固定吃飯和陪玩的時間，觀察牠上廁所和吃飯的習慣有沒有變。" });
  add({ key: "insurance", phase: "第一個月", group: "健康", text: "了解寵物保險：比較保障範圍、等待期、自付額，不一定要買，但要知道選項。" });
  add({ key: "learn", phase: "第一個月", group: "生活", text: "上完小學堂「接回家的第一週」那一課。", link: { href: "/learn", label: "打開小學堂" } });

  const setup = items.reduce<[number, number]>((s, x) => (x.cost ? [s[0] + x.cost[0], s[1] + x.cost[1]] : s), [0, 0]);
  const r = COST_TABLE[profileOf(a)];
  return { items, setup, emergency: r.emergency, monthly: Math.round((r.monthly + r.routineYear / 12) / 100) * 100, profile: profileOf(a) };
}

/** 存起來的勾選只留現在清單裡有的項目。 */
export const cleanDone = (plan: PreparePlan, done: string[]) => [...new Set(done)].filter((k) => plan.items.some((x) => x.key === k));
