import { describe, expect, it } from "vitest";
import { assessReadiness, compareReadiness } from "@/lib/readiness";
import type { AssessAnswers } from "@/lib/types";

const base: AssessAnswers = {
  kind: "狗", alone: "8～10 小時", activity: "30 分鐘～1 小時", travel: "很少", budget: "2,000～4,000 元", fund: "沒有",
  housing: "租屋，還沒問房東", space: "公寓或大樓", family: [], otherPets: "沒有", changes: [], experience: "第一次養",
  backup: "還沒想過", ownerHealth: "應該可以", reason: "想了很久",
};

describe("跟上一次評估比", () => {
  it("房東同意、存了預備金之後：總分變高，只列出有變的面向", () => {
    const before = assessReadiness(base);
    const after = assessReadiness({ ...base, housing: "租屋，房東同意", fund: "1～3 萬元" });
    const c = compareReadiness({ at: "2026-10-31T02:00:00.000Z", result: before }, after);
    expect(c.total).toBe(after.total - before.total);
    expect(c.total).toBeGreaterThan(0);
    expect(c.since).toBe("2026-10-31T02:00:00.000Z");
    const labels = c.dims.map((d) => d.label);
    expect(labels.length).toBeGreaterThan(0);
    expect(c.dims.every((d) => d.to !== d.from)).toBe(true);
    // 沒改的面向（時間）不列
    expect(labels).not.toContain(before.dims.find((d) => d.key === "time")!.label);
  });
  it("一模一樣就是 0 分、沒有變動", () => {
    const r = assessReadiness(base);
    expect(compareReadiness({ at: "2026-10-31T02:00:00.000Z", result: r }, r)).toEqual({ since: "2026-10-31T02:00:00.000Z", total: 0, dims: [] });
  });
});
