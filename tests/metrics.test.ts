import { describe, expect, it } from "vitest";
import { canSeeOps, summarize, type OwnerBundle, type Snapshot } from "@/lib/metrics";
import { DEMO_UID } from "@/lib/repo";
import type { AssessmentDoc, PetDoc, PromiseDoc } from "@/lib/types";

const owner = (uid: string, createdAt: string, extra: Partial<OwnerBundle> = {}): OwnerBundle => ({
  owner: { uid, displayName: uid, createdAt }, pets: [], assessments: [], promises: [], prepare: null, changes: [], records: [], learn: [], ...extra,
});
const pet = (id: string, status: PetDoc["status"] = "在世"): PetDoc => ({ id, name: id, kind: "貓", status, createdAt: "2026-12-01T00:00:00Z" });
const assessment = (verdict: AssessmentDoc["result"]["verdict"], risks: string[] = []): AssessmentDoc => ({
  id: verdict, at: "2026-12-01T00:00:00Z", answers: {} as AssessmentDoc["answers"], report: null,
  result: { total: 50, verdict, dims: [], risks: risks.map((text) => ({ level: "高" as const, text })), fit: { kind: "", size: "", age: "", energy: "", why: [] } },
});
const promise = (agreed: boolean | null): PromiseDoc => ({
  id: String(agreed), petId: "", petName: "x", signer: "x", items: [], fallbacks: [], note: "", signedOn: "2026-12-01", at: "2026-12-01T00:00:00Z",
  backup: agreed === null ? null : { name: "姊姊", relation: "家人", contact: "", agreed },
});
const empty: Omit<Snapshot, "owners"> = { care: [], memorials: [], reminders: [], waitlist: [], ai: { calls: 3, costTwd: 0.4 } };

describe("營運數據", () => {
  const s: Snapshot = {
    ...empty,
    owners: [
      owner(DEMO_UID, "2026-12-20T00:00:00Z", { pets: [pet("demo")], assessments: [assessment("先等等")] }),
      owner("Ua", "2026-12-22T02:00:00Z", { pets: [pet("p1"), pet("p2", "已離開")], assessments: [assessment("先等等", ["房東不同意養：住處不能養"]), assessment("準備好了")], promises: [promise(true)] }),
      owner("Ub", "2026-10-01T00:00:00Z", { assessments: [assessment("再準備一下", ["房東不同意養：住處不能養", "家裡有人過敏：先讓過敏的人…"])], promises: [promise(false)] }),
      owner("Uc", "2026-12-24T15:00:00Z"),
    ],
    care: [
      { id: "c1", uid: "Ua", petId: "p1", petName: "p1", kind: "驅蟲", label: "驅蟲", everyMonths: 1, lastDone: "", nextDue: "2026-12-20", remindedFor: "", createdAt: "" },
      { id: "c2", uid: DEMO_UID, petId: "demo", petName: "demo", kind: "驅蟲", label: "驅蟲", everyMonths: 1, lastDone: "", nextDue: "2026-12-20", remindedFor: "", createdAt: "" },
    ],
    waitlist: [{ id: "w", interest: "3D 紀念", uid: "Ua", contact: "", name: "", note: "", at: "" }],
  };
  const m = summarize(s, "2026-12-25");

  it("不算示範帳號", () => {
    expect(m.owners).toBe(3);
    expect(m.pets).toEqual({ alive: 1, passed: 1 });
    expect(m.assessments.total).toBe(3);
    expect(m.care).toEqual({ items: 1, overdue: 1 });
  });
  it("近 30 天新加入、每週新加入（最近 8 週，這週在最後）", () => {
    expect(m.newOwners30d).toBe(2);
    expect(m.weekly).toHaveLength(8);
    // 2026-12-25 是星期五，這週從 12/21 開始；Ua 是 12/22、Uc 是台灣時間 12/24 晚上加入
    expect(m.weekly.at(-1)).toEqual({ label: "12/21", n: 2 });
  });
  it("評估結果依固定順序，高風險取冒號前面的標題", () => {
    expect(m.assessments.verdicts).toEqual([{ label: "準備好了", n: 1 }, { label: "再準備一下", n: 1 }, { label: "先等等", n: 1 }]);
    expect(m.assessments.topRisks[0]).toEqual({ label: "房東不同意養", n: 2 });
  });
  it("責任飼養漏斗：加入 → 有毛孩 → 設提醒 → 承諾書 → 說好的緊急照顧人", () => {
    expect(m.funnel.map((f) => f.n)).toEqual([3, 1, 1, 2, 1]);
    expect(m.promises).toEqual({ total: 2, withBackup: 2, agreed: 1, reviewed: 0 });
  });
  it("等候名單每個方案都列出來，沒人的是 0", () => {
    expect(m.waitlist).toEqual([{ label: "家庭方案", n: 0 }, { label: "3D 紀念", n: 1 }, { label: "合作方案", n: 0 }]);
  });
  it("正式環境只有 OPS_UIDS 看得到；本機和離線模式登入就看得到", () => {
    expect(canSeeOps(null, { NODE_ENV: "development" })).toBe(false);
    expect(canSeeOps("dev-owner", { NODE_ENV: "development" })).toBe(true);
    expect(canSeeOps("Ua", { NODE_ENV: "production" })).toBe(false);
    expect(canSeeOps("Ua", { NODE_ENV: "production", OPS_UIDS: "Ux, Ua" })).toBe(true);
    expect(canSeeOps("Ua", { NODE_ENV: "production", LL_OFFLINE: "1" })).toBe(true);
  });
});

describe("方案等候名單", () => {
  it("同一個人同一個方案只記一筆，重複登記是更新；不同方案分開記", async () => {
    const { resetFileDb } = await import("@/lib/db/file");
    const repo = await import("@/lib/repo");
    resetFileDb();
    const a = await repo.joinWaitlist({ interest: "家庭方案", uid: "", contact: "Me@Example.com", name: "", note: "" });
    const b = await repo.joinWaitlist({ interest: "家庭方案", uid: "", contact: "me@example.com", name: "小明", note: "想要" });
    const c = await repo.joinWaitlist({ interest: "3D 紀念", uid: "", contact: "me@example.com", name: "", note: "" });
    expect([a.isNew, b.isNew, c.isNew]).toEqual([true, false, true]);
    const all = await repo.listWaitlist();
    expect(all).toHaveLength(2);
    expect(all.find((w) => w.interest === "家庭方案")?.name).toBe("小明");
  });
});
