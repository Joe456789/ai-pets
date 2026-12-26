import { beforeEach, describe, expect, it } from "vitest";
import { resetFileDb } from "@/lib/db/file";
import { addCare, getCare, updateCare } from "@/lib/repo";

beforeEach(() => resetFileDb());

const base = { uid: "u1", petId: "p1", petName: "麻糬", kind: "驅蟲" as const, label: "體內驅蟲", everyMonths: 1, lastDone: "2026-12-01" };

describe("修改照顧項目", () => {
  it("改間隔，下次日期從上次做的那天重新算，也會重新提醒", async () => {
    const c = await addCare(base, "2026-12-10");
    expect(c.nextDue).toBe("2027-01-01");
    const next = await updateCare(c.id, { label: "體內驅蟲（三個月藥）", everyMonths: 3 }, "2026-12-10");
    expect(next).toMatchObject({ label: "體內驅蟲（三個月藥）", everyMonths: 3, nextDue: "2027-03-01", remindedFor: "", lastDone: "2026-12-01" });
  });
  it("只改名稱、日期沒變，已經提醒過的不重送", async () => {
    const c = await addCare(base, "2026-12-31");
    await updateCare(c.id, { label: "驅蟲", everyMonths: 1 }, "2026-12-31");
    const { getDb } = await import("@/lib/db");
    await getDb().update(`care/${c.id}`, { remindedFor: "2027-01-01" });
    const next = await updateCare(c.id, { label: "體內外驅蟲", everyMonths: 1 }, "2026-12-31");
    expect(next?.remindedFor).toBe("2027-01-01");
  });
  it("改短之後已經到期的，不另外推播（畫面會標該做了）", async () => {
    const c = await addCare({ ...base, everyMonths: 12, lastDone: "2026-01-05" }, "2026-12-10");
    const next = await updateCare(c.id, { label: "健康檢查", everyMonths: 6 }, "2026-12-10");
    expect(next?.nextDue).toBe("2026-07-05");
    expect(next?.remindedFor).toBe("2026-07-05");
    expect((await getCare(c.id))?.everyMonths).toBe(6);
  });
});
