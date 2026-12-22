import { describe, expect, it } from "vitest";
import { memorialOrder, reviewAngles, sideCandidates, viewOf, withView, type AngleCheck } from "@/lib/keepsakeAngles";
import { withDrawn } from "@/components/DrawnSide";
import { realPhotoOf } from "@/lib/repo";

const ok = (angle: AngleCheck["angle"], over: Partial<AngleCheck> = {}): AngleCheck => ({ animal: true, standing: true, angle, facing: "看不出來", wholeBody: true, feet: true, problem: "", ...over });
const left = (over: Partial<AngleCheck> = {}) => ok("側面", { facing: "左", ...over });
const right = (over: Partial<AngleCheck> = {}) => ok("側面", { facing: "右", ...over });

describe("幫牠留下 3D 的照片", () => {
  it("一張站著的側面全身照就可以送出，其他角度列成可以補拍", () => {
    const r = reviewAngles([left()]);
    expect(r).toMatchObject({ ready: true, order: [0], missing: ["右側", "正面", "背面", "上面", "下面"] });
  });

  it("沒有側面照不能送出", () => {
    const r = reviewAngles([ok("正面"), ok("上面")]);
    expect(r).toMatchObject({ ready: false, hasSide: false });
  });

  it("同一側拍了好幾張也可以送出（實際測試：三張左側、兩張右側、一張上面）", () => {
    const shots = [left(), ok("上面"), right(), left(), right({ feet: false }), left()];
    expect(sideCandidates(shots)).toEqual([0, 2, 3, 5]);
    const r = reviewAngles(shots, 3);
    expect(r.ready).toBe(true);
    expect(r.order[0]).toBe(3);
    // 做 3D 的那張，接著其他側面照（完整的先），最後是其他角度；做壞時工作站會依序換側面照重做
    expect(r.order).toEqual([3, 0, 2, 5, 4, 1]);
    expect(r.sides).toBe(5);
  });

  it("挑做 3D 的那張：全身最重要，再來是腳掌清楚；一樣完整的交給 AI 比", () => {
    expect(reviewAngles([left({ wholeBody: false }), right({ feet: false })]).order[0]).toBe(1);
    expect(reviewAngles([left({ feet: false }), right()]).order[0]).toBe(1);
    expect(sideCandidates([left({ feet: false }), right(), ok("正面"), left()])).toEqual([1, 3]);
    expect(sideCandidates([ok("正面")])).toEqual([]);
  });

  it("飼主可以自己換做 3D 的那張，但只能換成可以用的側面照", () => {
    const shots = [left(), right(), ok("正面")];
    expect(reviewAngles(shots, 1).order[0]).toBe(1);
    expect(reviewAngles(shots, 2).order[0]).toBe(0);
  });

  it("坐著、看不到動物的照片不送出，但不擋其他照片", () => {
    const r = reviewAngles([left(), ok("側面", { standing: false, problem: "牠坐著" }), ok("正面", { animal: false })]);
    expect(r.ready).toBe(true);
    expect(r.problems[1]).toBe("牠坐著");
    expect(r.order).toEqual([0]);
    expect(r.sides).toBe(1);
  });

  it("還在判斷的時候不能送出", () => {
    expect(reviewAngles([left(), undefined]).ready).toBe(false);
  });

  it("AI 判斷失敗、找不到側面時不擋人，照上傳順序送", () => {
    expect(reviewAngles([ok("正面"), null, null])).toMatchObject({ ready: true, order: [1, 0, 2] });
  });

  it("做 3D 的那張沒全身或腳被擋：提醒，但還是可以送出", () => {
    expect(reviewAngles([left({ wholeBody: false })]).tip).toContain("全身");
    expect(reviewAngles([left({ feet: false })]).tip).toContain("腳掌");
    expect(reviewAngles([left()]).tip).toBe("");
  });

  it("分左右；分不出左右的側面兩邊都算", () => {
    expect(viewOf(left())).toBe("左側");
    expect(reviewAngles([ok("側面")]).have).toEqual(["左側", "右側"]);
  });

  it("AI 認錯角度時飼主可以自己改", () => {
    expect(viewOf(withView(left(), "右側"))).toBe("右側");
    expect(reviewAngles([withView(ok("其他"), "左側")]).ready).toBe(true);
  });
});

describe("一次傳很多張讓 AI 挑", () => {
  it("幫牠留下 3D：超過六張時只送最好的六張，側面照優先", () => {
    const shots = [ok("上面"), ok("正面"), ok("背面"), ok("下面"), left({ feet: false }), right(), left(), ok("正面"), right({ wholeBody: false })];
    const r = reviewAngles(shots, 5);
    expect(r.order).toEqual([5, 6, 4, 8, 0, 1]);
    expect(r.sides).toBe(4);
  });
});

describe("建立紀念的照片", () => {
  it("站著的側面照排前面，AI 或飼主挑的那張第一；看不到動物的不送", () => {
    const shots = [ok("正面"), left({ feet: false }), { ...ok("其他"), animal: false }, right(), ok("側面", { standing: false })];
    expect(memorialOrder(shots)).toEqual({ order: [3, 1, 0, 4], sides: 2 });
    expect(memorialOrder(shots, 1)).toEqual({ order: [1, 3, 0, 4], sides: 2 });
  });

  it("沒有站著的側面照也能送（牠已經離開，沒辦法重拍），照飼主放的順序", () => {
    expect(memorialOrder([ok("正面", { standing: false }), ok("側面", { standing: false })])).toEqual({ order: [0, 1], sides: 1 });
    expect(memorialOrder([ok("正面"), ok("上面")], 1)).toEqual({ order: [1, 0], sides: 1 });
  });

  it("AI 判斷失敗的照片照樣送；還在判斷的先不算", () => {
    expect(memorialOrder([null, right(), undefined])).toEqual({ order: [1, 0], sides: 1 });
    expect(memorialOrder([null, null])).toEqual({ order: [0, 1], sides: 1 });
  });

  it("最多送六張", () => {
    const shots = Array.from({ length: 10 }, (_, i) => (i % 2 ? left() : ok("正面")));
    const r = memorialOrder(shots);
    expect(r.order).toEqual([1, 3, 5, 7, 9, 0]);
    expect(r.sides).toBe(5);
  });
});

describe("AI 畫的四視圖", () => {
  const f = (n: string) => new File(["x"], n);
  const views = ["左", "正", "右", "背"].map(f);
  it("選了 AI 畫的：四張放最前面，飼主的照片接在後面最多 6 張；側面照多算 AI 畫的左側那張", () => {
    const files = ["a", "b", "c", "d", "e", "f", "g"].map(f);
    const r = withDrawn(files, 3, { use: "drawn", files: views }, 6);
    expect(r.files.map((x) => x.name)).toEqual(["左", "正", "右", "背", "a", "b", "c", "d", "e", "f"]);
    expect(r).toMatchObject({ sides: 4, views: 4 });
  });
  it("飼主只有一張照片：側面照最多算到兩張", () => {
    expect(withDrawn([f("a")], 3, { use: "drawn", files: views }, 6)).toMatchObject({ sides: 2, views: 4 });
  });
  it("用自己的照片：不變", () => {
    const files = [f("a"), f("b")];
    expect(withDrawn(files, 1, { use: "photos" }, 6)).toEqual({ files, sides: 1, views: 0 });
  });
});

describe("第一張真的照片", () => {
  const p = ["0", "1", "2", "3", "4", "5"];
  it("跳過開頭的四視圖", () => expect(realPhotoOf({ photos: p, drawn: true, views: 4 })).toBe("4"));
  it("舊資料只有一張 AI 側面照", () => expect(realPhotoOf({ photos: p, drawn: true })).toBe("1"));
  it("沒有 AI 畫的", () => expect(realPhotoOf({ photos: p })).toBe("0"));
  it("全部都是 AI 畫的就用第一張", () => expect(realPhotoOf({ photos: p.slice(0, 4), drawn: true, views: 4 })).toBe("0"));
});
