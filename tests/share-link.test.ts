import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ShareLink } from "@/components/ShareLink";

vi.mock("@/app/actions", () => ({ savePrepareAction: vi.fn() }));

describe("紀念的分享連結", () => {
  it("有連結、複製按鈕，和帶好文字的 LINE 分享", () => {
    const html = renderToStaticMarkup(createElement(ShareLink, { url: "https://example.test/memorial/m1?t=abc", message: "想念阿福的時候，可以來這裡看看牠：" }));
    expect(html).toContain('value="https://example.test/memorial/m1?t=abc"');
    expect(html).toContain("複製連結");
    const href = /href="([^"]+)"/.exec(html)?.[1].replaceAll("&amp;", "&") ?? "";
    expect(href.startsWith("https://line.me/R/share?text=")).toBe(true);
    expect(decodeURIComponent(href.split("text=")[1])).toBe("想念阿福的時候，可以來這裡看看牠：\nhttps://example.test/memorial/m1?t=abc");
  });
});

describe("評估報告：傳給一起住的人", () => {
  it("有分數、花費、最多兩件要先談的事和評估網址", async () => {
    const { shareText } = await import("@/components/ReportView");
    const { assessReadiness, costProfileOf } = await import("@/lib/readiness");
    const { lifetimeCost } = await import("@/lib/lifetimeCost");
    const r = assessReadiness({ kind: "還沒決定", alone: "8～10 小時", activity: "30 分鐘～1 小時", travel: "每月 1～2 次", budget: "2,000～4,000 元", fund: "沒有", housing: "租屋，還沒問房東", space: "公寓或大樓", family: [], otherPets: "沒有", changes: ["可能搬家"], experience: "養過貓或狗", backup: "還沒想過", ownerHealth: "應該可以", reason: "想了很久" } as never);
    const c = lifetimeCost(costProfileOf(r.fit));
    const t = shareText(r, c, "https://example.test");
    expect(t).toContain(`${r.total} 分（${r.verdict}）`);
    expect(t).toContain(`${c.total.toLocaleString()} 元`);
    expect(t.match(/^・/gm)?.length).toBe(Math.min(2, r.risks.length));
    expect(t.endsWith("https://example.test/assess")).toBe(true);
    expect(shareText(r, c)).not.toContain("/assess");
  });
});

describe("養前準備清單：和家人分工", () => {
  it("列出還沒做的事（最多 6 件），全部做完時換一句話", async () => {
    const { prepShareText } = await import("@/components/PrepareForm");
    const { buildPrepare } = await import("@/lib/prepare");
    const a = { kind: "狗", size: "中型", age: "幼年", home: "公寓或大樓", rent: true, kids: false, otherPets: false } as const;
    const plan = buildPrepare(a);
    const t = prepShareText(a, plan, [plan.items[0].key]);
    expect(t).toContain(`還有 ${plan.items.length - 1} 件事要準備`);
    expect(t.match(/^・/gm)?.length).toBe(6);
    expect(t).not.toContain(plan.items[0].text);
    expect(t).toContain("誰可以幫忙哪一件");
    expect(prepShareText(a, plan, plan.items.map((x) => x.key))).toContain("準備都做完了");
  });
});
