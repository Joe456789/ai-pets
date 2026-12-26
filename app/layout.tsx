import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { SiteNav, TabBar } from "@/components/TabBar";
import { isAppMode } from "@/lib/appMode";
import { offline } from "@/lib/offline";
import "./globals.css";

const DESCRIPTION = "從決定養貓狗、照顧牠一輩子，到最後好好說再見。用 AI 陪飼主實踐終養不棄養。";

export const metadata: Metadata = {
  // 分享連結時 LINE / FB 會抓預覽圖（app/opengraph-image.png），要用完整網址
  metadataBase: new URL(process.env.APP_URL || "https://langlang-partner-wve7cxaedq-de.a.run.app"),
  title: { default: "從此有你", template: "%s｜從此有你" },
  description: DESCRIPTION,
  openGraph: { title: "從此有你｜陪你和毛孩走一輩子", description: DESCRIPTION, siteName: "從此有你", locale: "zh_TW", type: "website" },
};

// 只做了淺色版：明確說是淺色，手機開深色模式時，輸入框和日期選單才不會變成黑底配米色頁面
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#f8f3ea", viewportFit: "cover", colorScheme: "only light" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // 在 LINE 裡（LIFF）打開：不要網站頁首和頁尾，改用底部分頁，像 App 一樣。
  const app = await isAppMode();
  return (
    <html lang="zh-Hant">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link href="https://fonts.googleapis.com/css2?family=Noto+Sans+TC:wght@400;500;700&family=Noto+Serif+TC:wght@500;900&display=swap" rel="stylesheet" />
      </head>
      <body className={app ? "in-line" : undefined}>
        {offline() && <p className="offline-flag">離線模式：AI 和 LINE 暫停，資料只存在這台電腦</p>}
        {!app && (
          <header className="site-head">
            <Link className="brand" href="/"><span className="brand-mark" aria-hidden>有</span>從此有你</Link>
            <SiteNav />
          </header>
        )}
        <main className="wrap">{children}</main>
        {app ? <TabBar /> : (
          <footer className="site-foot">
            <span>本作品提供之資訊僅供輔助參考，不能取代獸醫師之診斷、治療或專業建議。</span>
            <span>示範帳號的毛孩、單據和紀念都是虛構資料。</span>
            <nav className="foot-links" aria-label="其他">
              <Link href="/plans">方案</Link>
              <Link href="/privacy">隱私權政策</Link>
              <Link href="/terms">使用條款</Link>
            </nav>
          </footer>
        )}
      </body>
    </html>
  );
}
