import { describe, expect, it } from "vitest";
import { findBannedClaim } from "@/lib/ai/guard";
import { parsePrepareQuery, prepareFromAssess, prepareQuery, ruleReport } from "@/lib/assessAdvice";
import { lifetimeCost } from "@/lib/lifetimeCost";
import { buildPrepare } from "@/lib/prepare";
import { assessReadiness, costProfileOf } from "@/lib/readiness";
import type { AssessAnswers } from "@/lib/types";

const ideal: AssessAnswers = {
  kind: "狗", alone: "4 小時以內", activity: "1 小時以上", travel: "很少", budget: "6,000 元以上", fund: "3 萬元以上", housing: "自有住宅",
  space: "有院子", family: [], otherPets: "沒有", changes: [], experience: "養過貓或狗", backup: "家人或室友",
  ownerHealth: "應該可以", reason: "想了很久",
};
const report = (x: AssessAnswers) => {
  const r = assessReadiness(x);
  return { r, rep: ruleReport(x, r, lifetimeCost(costProfileOf(r.fit))) };
};

describe("不用 AI 的評估說明", () => {
  it("準備好了：講結論和優點，沒有「改變這些」", () => {
    const { rep } = report(ideal);
    expect(rep.by).toBe("rules");
    expect(rep.summary).toContain("已經準備好");
    expect(rep.strengths.length).toBeGreaterThan(0);
    expect(rep.ifNotReady).toEqual([]);
  });
  it("房東不同意：先等等，點出房東，告訴他改變什麼就可以", () => {
    const { r, rep } = report({ ...ideal, housing: "租屋，房東不同意" });
    expect(r.verdict).toBe("先等等");
    expect(rep.summary).toContain("房東不同意養");
    expect(rep.prepare[0]).toContain("可以養寵物的住處");
    expect(rep.ifNotReady[0]).toContain("住處可以養");
  });
  it("還沒問房東、沒有預備金、沒有備援：每一項都有具體要做的事", () => {
    const { rep } = report({ ...ideal, housing: "租屋，還沒問房東", fund: "沒有", backup: "還沒想過" });
    const all = rep.prepare.join("\n");
    expect(all).toContain("請房東");
    expect(all).toContain("緊急醫療預備金");
    expect(all).toContain("臨時可以幫忙照顧的人");
    expect(rep.prepare.length).toBeLessThanOrEqual(5);
  });
  it("隨機的各種答案：長度都在上限內、不會出現健康宣稱", () => {
    const pick = <T,>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)];
    const some = <T,>(a: readonly T[]) => a.filter(() => Math.random() < 0.3);
    for (let i = 0; i < 400; i++) {
      const x: AssessAnswers = {
        kind: pick(["狗", "貓", "還沒決定"] as const), alone: pick(["4 小時以內", "4～8 小時", "8～10 小時", "10 小時以上"] as const),
        activity: pick(["30 分鐘以內", "30 分鐘～1 小時", "1 小時以上"] as const), travel: pick(["很少", "每月 1～2 次", "經常"] as const),
        budget: pick(["2,000 元以內", "2,000～4,000 元", "4,000～6,000 元", "6,000 元以上"] as const), fund: pick(["沒有", "1 萬元以內", "1～3 萬元", "3 萬元以上"] as const),
        housing: pick(["自有住宅", "租屋，房東同意", "租屋，還沒問房東", "租屋，房東不同意", "住家裡，家人同意", "住家裡，家人還沒同意"] as const),
        space: pick(["套房", "公寓或大樓", "有院子"] as const), family: some(["6 歲以下小孩", "長輩", "懷孕或備孕", "有人過敏"] as const),
        otherPets: pick(["沒有", "有狗", "有貓", "有鳥、兔子或鼠類"] as const), changes: some(["可能搬家", "出國讀書或工作", "換工作或輪班", "結婚或同居"] as const),
        experience: pick(["第一次養", "養過貓或狗", "現在就有"] as const), backup: pick(["家人或室友", "朋友", "寵物保姆或住宿", "還沒想過"] as const),
        ownerHealth: pick(["應該可以", "不確定", "可能會有困難"] as const), reason: pick(["想有個陪伴", "家裡小孩想要", "想送給別人", "看到覺得很可愛", "想了很久"] as const),
      };
      const { r, rep } = report(x);
      expect(rep.summary.length).toBeGreaterThan(10);
      expect(rep.strengths.length).toBeLessThanOrEqual(3);
      expect(rep.prepare.length).toBeGreaterThanOrEqual(2);
      expect(rep.prepare.length).toBeLessThanOrEqual(5);
      expect(rep.ifNotReady.length).toBeLessThanOrEqual(3);
      expect(r.verdict === "準備好了" ? rep.ifNotReady.length === 0 : rep.ifNotReady.length > 0).toBe(true);
      expect(findBannedClaim([rep.summary, ...rep.strengths, ...rep.prepare, ...rep.ifNotReady].join("\n"))).toBeFalsy();
      // 帶到準備清單的條件一定合法，而且來回轉換不變
      const p = prepareFromAssess(x, r);
      expect(parsePrepareQuery(Object.fromEntries(new URLSearchParams(prepareQuery(p))))).toEqual(p);
      expect(buildPrepare(p).items.length).toBeGreaterThan(5);
    }
  });
});

describe("評估帶到準備清單", () => {
  it("租屋、有小孩、有其他寵物都帶過去；套房的狗是小型", () => {
    const x: AssessAnswers = { ...ideal, housing: "租屋，房東同意", space: "套房", family: ["6 歲以下小孩"], otherPets: "有貓" };
    const p = prepareFromAssess(x, assessReadiness(x));
    expect(p).toEqual({ kind: "狗", size: "小型", age: "成年", home: "套房", rent: true, kids: true, otherPets: true });
  });
  it("還沒決定、建議「貓或小型犬」時先用貓", () => {
    const x: AssessAnswers = { ...ideal, kind: "還沒決定", space: "公寓或大樓", alone: "4～8 小時", activity: "30 分鐘～1 小時" };
    const r = assessReadiness(x);
    expect(r.fit.kind).toBe("貓或小型犬");
    expect(prepareFromAssess(x, r).kind).toBe("貓");
  });
  it("網址參數亂填就當作沒有", () => {
    expect(parsePrepareQuery({ kind: "魚" })).toBeNull();
    expect(parsePrepareQuery({ kind: "狗", size: "巨大", home: "城堡" })).toMatchObject({ size: "中型", home: "公寓或大樓" });
  });
});

describe("醫療紀錄自己填", () => {
  it("一行一個項目，括號是補充；藥品「藥名：用法」；金額可以有逗號", async () => {
    const { fieldsToDraft } = await import("@/lib/records");
    const d = fieldsToDraft({ visitDate: "2026-12-20", clinic: " 好朋友動物醫院 ", items: "疫苗（三合一）\n健康檢查、體重量測", meds: "心絲蟲預防藥：每月一次\n眼藥水", followUp: "115/12/27", total: "1,200 元" });
    expect(d.items).toEqual([{ name: "疫苗", note: "三合一" }, { name: "健康檢查", note: "" }, { name: "體重量測", note: "" }]);
    expect(d.meds).toEqual([{ name: "心絲蟲預防藥", usage: "每月一次" }, { name: "眼藥水", usage: "" }]);
    expect(d).toMatchObject({ visitDate: "2026-12-20", clinic: "好朋友動物醫院", followUp: "2026-12-27", total: 1200, isMedicalDoc: true });
  });
  it("轉成表單再轉回來不變；亂填的金額當作沒有", async () => {
    const { fieldsToDraft, recordToFields } = await import("@/lib/records");
    const d = fieldsToDraft({ visitDate: "2026-12-20", clinic: "A", items: "洗牙（全口）", meds: "止痛藥：一天兩次", followUp: "", total: "800" });
    expect(fieldsToDraft(recordToFields(d))).toEqual(d);
    expect(fieldsToDraft({ ...recordToFields(d), total: "很多" }).total).toBeNull();
  });
});

describe("不用 AI 的紀念文草稿", () => {
  it("用飼主寫的個性、喜歡的事和回憶排成一段，不加宗教說法", async () => {
    const { tributeTemplate } = await import("@/lib/tribute");
    const t = tributeTemplate({ name: "阿福", kind: "狗", years: "2012～2026", memories: "每天傍晚都在門口等我回家\n下雨天會躲在床底下。最愛追球。", traits: ["黏人", "貪吃"], likes: "在公園追球", habits: "睡覺會打呼" });
    expect(t).toContain("阿福是一隻黏人、貪吃的狗");
    expect(t).toContain("2012～2026");
    expect(t).toContain("牠最喜歡在公園追球。");
    expect(t).toContain("每天傍晚都在門口等我回家。");
    expect(t).not.toMatch(/彩虹橋|天堂|天上|在天之靈/);
  });
  it("回憶很長時只取前面幾句，不會切在句子中間", async () => {
    const { tributeTemplate } = await import("@/lib/tribute");
    const long = Array.from({ length: 30 }, (_, i) => `第${i + 1}件小事。`).join("");
    const t = tributeTemplate({ name: "咪咪", kind: "貓", years: "", memories: long });
    const mem = t.split("\n\n")[1];
    expect(mem.length).toBeLessThanOrEqual(160);
    expect(mem.endsWith("。")).toBe(true);
    expect(t).toContain("咪咪是我們家的貓。");
  });
});
