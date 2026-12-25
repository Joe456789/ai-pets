import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { CopyField } from "@/components/CopyField";
import { PageHead } from "@/components/ui";
import { getCalToken } from "@/lib/calendar";
import { offline, offlineBaseUrl } from "@/lib/offline";

export const dynamic = "force-dynamic";
export const metadata = { title: "加到手機行事曆", robots: { index: false, follow: false } };

// 正式環境用固定的 APP_URL（和 proxy.ts 一樣，不相信請求帶來的 Host）；離線模式指向本機。
async function siteOrigin() {
  if (offline()) return offlineBaseUrl();
  if (process.env.NODE_ENV === "production" && process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
}

/**
 * 訂閱手機行事曆的說明頁。從 LINE 按進來時會用手機瀏覽器打開（?openExternalBrowser=1），
 * 因為 iPhone 要在 Safari 裡按 webcal 連結才會跳出「訂閱」。這頁不需要登入：網址裡的 token 就是鑰匙。
 */
export default async function CalendarSubscribe({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!(await getCalToken(token))) notFound();
  const feed = `${await siteOrigin()}/api/cal/${token}.ics`;
  const webcal = feed.replace(/^https?:/, "webcal:");

  return (
    <>
      <PageHead title="加到手機行事曆" sub="訂閱以後，驅蟲、疫苗、健康檢查和回診的日子會出現在手機的行事曆，前一天早上 9 點提醒。在照顧日曆按了「完成了」，下一次的日期也會自己更新。" />

      <section className="card stack">
        <h2>iPhone</h2>
        <p className="small">按下面的按鈕，再按「訂閱」。</p>
        <a className="btn primary" href={webcal}>訂閱行事曆</a>
        <p className="tiny">按了沒反應的話：打開「設定」→「App」→「行事曆」→「行事曆帳號」→「加入帳號」→「其他」→「加入已訂閱的行事曆」，貼上下面的網址。</p>
      </section>

      <section className="card stack" style={{ marginTop: 12 }}>
        <h2>Android、Google 日曆</h2>
        <p className="small">用電腦打開 Google 日曆，在左邊「其他日曆」旁按「＋」→「透過網址新增」，貼上這個網址。手機上的 Google 日曆會自己同步。</p>
        <CopyField value={feed} />
        <a className="btn small" href={`${feed}?download=1`}>只匯入一次（下載 .ics 檔，之後不會自己更新）</a>
      </section>

      <p className="small muted" style={{ marginTop: 12 }}>這個網址等於你的照顧日曆，請不要傳給別人。不小心傳出去的話，回「照顧日曆」重新產生網址，舊的就會失效。</p>
    </>
  );
}
