"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/assess", label: "飼養前評估", icon: "M9 3h6v3H9z M8 4.5H5.5V21h13V4.5H16 M8.5 13l2.2 2.2 4.6-4.7" },
  { href: "/me", label: "我的毛孩", icon: "M12 21c-4-3-7-5.5-7-9a4 4 0 0 1 7-2.6A4 4 0 0 1 19 12c0 3.5-3 6-7 9z" },
  { href: "/learn", label: "小學堂", icon: "M12 6.5C10 5 6.5 4.6 3.5 5.3V19c3-.7 6.5-.3 8.5 1.2 2-1.5 5.5-1.9 8.5-1.2V5.3C17.5 4.6 14 5 12 6.5z M12 6.5V20" },
  { href: "/memorial", label: "紀念", icon: "M6 21V10a6 6 0 0 1 12 0v11z M10 14h4" },
];

// 每個分頁底下還有哪些頁：「我的毛孩」有毛孩頁、醫療紀錄、照顧日曆、生活變動、家人共同照顧；
// 「飼養前評估」有養前準備清單和承諾書（歡迎訊息裡同屬「相遇之前」）。
const UNDER: Record<string, string[]> = {
  "/me": ["/pets", "/care", "/change", "/family", "/join", "/cal"],
  "/assess": ["/prepare", "/promise"],
};
export const isActive = (href: string, path: string) => {
  // 簽好的承諾書是自己的紀錄（從「我的毛孩」打開、刪除後也回那裡）；簽的那一頁才算「相遇之前」
  if (path.startsWith("/promise/")) return href === "/me";
  return path === href || path.startsWith(`${href}/`) || (UNDER[href] ?? []).some((p) => path === p || path.startsWith(`${p}/`));
};

/** 網站頁首的選單（不在 LINE 裡時）：和底部分頁用同一套規則標出現在在哪裡。 */
export function SiteNav() {
  const path = usePathname();
  return (
    <nav className="site-nav" aria-label="主要">
      {TABS.map((t) => (
        <Link key={t.href} href={t.href} aria-current={isActive(t.href, path) ? "page" : undefined}>{t.label}</Link>
      ))}
    </nav>
  );
}

/** 在 LINE 裡打開時的底部分頁，取代網站頁首，用起來像 App。 */
export function TabBar() {
  const path = usePathname();
  return (
    <nav className="tabbar" aria-label="分頁">
      {TABS.map((t) => {
        const on = isActive(t.href, path);
        return (
          <Link key={t.href} href={t.href} className={on ? "on" : ""} aria-current={on ? "page" : undefined} prefetch>
            <svg viewBox="0 0 24 24" aria-hidden><path d={t.icon} /></svg>
            <span>{t.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
