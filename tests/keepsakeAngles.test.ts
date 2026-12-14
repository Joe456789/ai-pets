import { describe, expect, it } from "vitest";
import { reviewAngles, type AngleCheck } from "@/lib/keepsakeAngles";

const ok = (angle: AngleCheck["angle"], over: Partial<AngleCheck> = {}): AngleCheck => ({ animal: true, standing: true, angle, wholeBody: true, feet: true, problem: "", ...over });

describe("隨便上傳的六張照片", () => {
  it("六個角度都有、都站著才可以送出，順序不重要", () => {
    const r = reviewAngles([ok("上面"), ok("正面"), ok("側面"), ok("下面"), ok("背面"), ok("側面")]);
    expect(r).toMatchObject({ ready: true, missing: [], pending: 0 });
  });

  it("拍到全身的側面會排到第一張（3D 的身形照它做）", () => {
    const r = reviewAngles([ok("上面"), ok("側面", { wholeBody: false }), ok("正面"), ok("側面"), ok("下面"), ok("背面")]);
    expect(r.order[0]).toBe(3);
    expect([...r.order].sort()).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("缺的角度會列出來；側面只有一張時說還要幾張", () => {
    const r = reviewAngles([ok("側面"), ok("正面"), ok("背面"), ok("正面"), ok("下面"), ok("下面")]);
    expect(r.ready).toBe(false);
    expect(r.missing).toEqual(["側面（還要 1 張）", "上面"]);
  });

  it("坐著或趴著的那張要重拍，也不算進角度裡", () => {
    const r = reviewAngles([ok("側面"), ok("側面", { standing: false, problem: "牠坐著" }), ok("正面"), ok("背面"), ok("上面"), ok("下面")]);
    expect(r.ready).toBe(false);
    expect(r.problems[1]).toBe("牠坐著");
    expect(r.missing).toEqual(["側面（還要 1 張）"]);
  });

  it("看不出角度的照片要重拍", () => {
    const r = reviewAngles([ok("側面"), ok("側面"), ok("正面"), ok("背面"), ok("上面"), ok("其他")]);
    expect(r.problems[5]).not.toBe("");
    expect(r.ready).toBe(false);
  });

  it("還在判斷的時候不能送出；AI 判斷失敗的那張不擋人", () => {
    expect(reviewAngles([ok("側面"), undefined, ok("正面"), ok("背面"), ok("上面"), ok("下面")]).ready).toBe(false);
    const r = reviewAngles([ok("側面"), null, ok("正面"), ok("背面"), ok("上面"), ok("下面")]);
    expect(r).toMatchObject({ ready: true, missing: [] });
  });

  it("不到六張不能送出", () => {
    expect(reviewAngles([ok("側面"), ok("側面"), ok("正面"), ok("背面"), ok("上面")]).ready).toBe(false);
  });

  it("兩張側面都拍到全身時，腳掌清楚的那張放第一", () => {
    const r = reviewAngles([ok("側面", { feet: false }), ok("正面"), ok("側面"), ok("背面"), ok("上面"), ok("下面")]);
    expect(r.order[0]).toBe(2);
    expect(r.tip).toBe("");
  });

  it("側面照的腳掌都被擋住：提醒，但還是可以送出", () => {
    const r = reviewAngles([ok("側面", { feet: false }), ok("側面", { feet: false }), ok("正面"), ok("背面"), ok("上面"), ok("下面")]);
    expect(r.ready).toBe(true);
    expect(r.tip).toContain("腳掌");
  });
});
