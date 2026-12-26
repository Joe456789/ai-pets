import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("@/app/actions", () => ({ classifyKeepsakePhotoAction: vi.fn(), createMemorialAction: vi.fn(), pickSidePhotoAction: vi.fn() }));

const { MemorialForm } = await import("@/components/MemorialForm");
const render = (pets: { id: string; name: string; alive?: boolean }[], initial?: string) =>
  renderToStaticMarkup(createElement(MemorialForm, { pets, initial, keeps: [] }));

describe("建立紀念：選到還在世的毛孩", () => {
  it("先提醒會被標成已離開、引導改用留下 3D，沒勾確認不能送出", () => {
    const html = render([{ id: "p1", name: "小白", alive: true }]);
    expect(html).toContain("小白（在世）");
    expect(html).toContain("建立紀念會把小白標成「已離開」");
    expect(html).toContain('href="/pets/p1/keep"');
    expect(html).toContain("小白已經離開了，我要為牠建立紀念");
    expect(/<button class="btn primary" disabled=""/.test(html)).toBe(true);
  });
  it("已離開的毛孩不會出現這段提醒", () => {
    const html = render([{ id: "p2", name: "阿福" }, { id: "p1", name: "小白", alive: true }]);
    expect(html).not.toContain("標成「已離開」");
    expect(html).toContain("小白（在世）");
  });
});
