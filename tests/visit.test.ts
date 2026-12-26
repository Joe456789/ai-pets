import { describe, expect, it } from "vitest";
import type { CareItem, PetDoc, RecordDoc } from "@/lib/types";
import { ageShort, ageText, buildVisit, VISITS_SHOWN } from "@/lib/visit";

const TODAY = "2026-12-25";
const pet: PetDoc = { id: "p1", name: "麻糬", kind: "狗", size: "中型", sex: "母", birth: "2023-10", neutered: true, status: "在世", createdAt: "2024-01-01T00:00:00Z" };

let n = 0;
const rec = (visitDate: string, extra: Partial<RecordDoc> = {}): RecordDoc => ({
  id: `r${n++}`, petId: "p1", photo: "", createdAt: `${visitDate || "2026-01-01"}T10:00:00Z`, isMedicalDoc: true,
  visitDate, clinic: "", items: [], meds: [], followUp: "", total: null, terms: [], ...extra,
});
const careItem = (label: string, nextDue: string, extra: Partial<CareItem> = {}): CareItem => ({
  id: `c${n++}`, uid: "u", petId: "p1", petName: "麻糬", kind: "驅蟲", label, everyMonths: 1, lastDone: "", nextDue, remindedFor: "", createdAt: "", ...extra,
});

describe("看診摘要：年紀", () => {
  it("用年月算到幾歲幾個月；不知道或比今天晚就不寫", () => {
    expect(ageText("2023-10", TODAY)).toBe("約 3 歲 2 個月");
    expect(ageText("2020-12", TODAY)).toBe("約 6 歲");
    expect(ageText("2026-05", TODAY)).toBe("約 7 個月");
    expect(ageText(undefined, TODAY)).toBe("");
    expect(ageText("2027-03", TODAY)).toBe("");
  });

  it("清單上的短版：滿一歲寫幾歲，不到一歲寫幾個月，不寫「0 歲」", () => {
    expect(ageShort("2023-10", TODAY)).toBe("3 歲");
    expect(ageShort("2026-05", TODAY)).toBe("7 個月");
    expect(ageShort(TODAY.slice(0, 7), TODAY)).toBe("未滿 1 個月");
    expect(ageShort(undefined, TODAY)).toBe("");
  });
});

describe("看診摘要：整理紀錄", () => {
  it("基本資料照毛孩的設定寫，沒記錄的寫「未記錄」", () => {
    const s = buildVisit(pet, [], [], TODAY);
    const v = Object.fromEntries(s.basics.map((b) => [b.label, b.value]));
    expect(v["種類"]).toBe("狗・中型");
    expect(v["年紀"]).toBe("約 3 歲 2 個月");
    expect(v["出生"]).toBe("2023 年 10 月");
    expect(v["名字"]).toBeUndefined();
    expect(v["結紮"]).toBe("已結紮");
    expect(v["晶片"]).toBe("未記錄");
    expect(s.visits).toEqual([]);
    expect(s.since).toBe("");
  });

  it("看診新的在前；只列最近幾次，其餘算在「較早」裡", () => {
    const recs = ["2026-03-01", "2026-12-01", "2025-06-10", "2026-08-15", "2026-05-02", "2026-10-20", "2026-11-11", "2026-01-05"].map((d) => rec(d));
    const s = buildVisit(pet, recs, [], TODAY);
    expect(s.visits.map((v) => v.date)).toEqual(["2026-12-01", "2026-11-11", "2026-10-20", "2026-08-15", "2026-05-02", "2026-03-01"]);
    expect(s.visits).toHaveLength(VISITS_SHOWN);
    expect(s.older).toBe(2);
    expect(s.since).toBe("2025-06-10");
  });

  it("最近 3 個月開的藥：同一種藥只留最近一次，太久以前的不列", () => {
    const recs = [
      rec("2026-12-10", { meds: [{ name: "耳滴劑", usage: "一天兩次" }] }),
      rec("2026-11-01", { meds: [{ name: "耳滴劑", usage: "一天一次" }, { name: "止癢藥", usage: "早晚各一顆" }] }),
      rec("2026-08-01", { meds: [{ name: "抗生素", usage: "一天兩次" }] }),
    ];
    const s = buildVisit(pet, recs, [], TODAY);
    expect(s.meds).toEqual([
      { name: "耳滴劑", usage: "一天兩次", date: "2026-12-10" },
      { name: "止癢藥", usage: "早晚各一顆", date: "2026-11-01" },
    ]);
  });

  it("項目和藥品寫成一行一行；下次回診取今天以後最近的", () => {
    const recs = [
      rec("2026-12-10", { clinic: "安心動物醫院", items: [{ name: "耳道檢查", note: "左耳" }], meds: [{ name: "耳滴劑", usage: "一天兩次" }], followUp: "2027-01-08" }),
      rec("2026-11-01", { followUp: "2026-11-15" }),
      rec("2026-10-01", { followUp: "2027-03-01" }),
    ];
    const s = buildVisit(pet, recs, [], TODAY);
    expect(s.visits[0]).toMatchObject({ clinic: "安心動物醫院", items: ["耳道檢查（左耳）"], meds: ["耳滴劑：一天兩次"], followUp: "2027-01-08" });
    expect(s.nextVisit).toBe("2027-01-08");
  });

  it("預防保健照下次日期排，過期的標出來；別隻毛孩的不列", () => {
    const care = [
      careItem("心絲蟲預防", "2027-01-05"),
      careItem("狂犬病疫苗", "2026-12-01", { kind: "疫苗", lastDone: "2025-12-01" }),
      careItem("", "2027-06-01", { kind: "健康檢查" }),
      careItem("貓的驅蟲", "2026-12-30", { petId: "p2" }),
    ];
    const s = buildVisit(pet, [], care, TODAY);
    expect(s.care.map((c) => [c.label, c.late])).toEqual([["狂犬病疫苗", true], ["心絲蟲預防", false], ["健康檢查", false]]);
  });
});
