"use client";
import Link from "next/link";
import { useEffect } from "react";

/** 頁面出錯（例如手機網路斷掉、伺服器一時沒回應）時顯示，不要讓人看到空白頁。 */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <section className="card stack" style={{ marginTop: 24, textAlign: "center" }}>
      <h1 style={{ margin: 0 }}>出了一點問題</h1>
      <p className="muted">可能是網路不穩，或伺服器一時沒有回應。你填的資料如果還沒存檔，請再按一次。</p>
      <div className="row" style={{ justifyContent: "center", gap: 8, flexWrap: "wrap" }}>
        <button className="btn primary" onClick={() => reset()}>再試一次</button>
        <Link className="btn" href="/">回首頁</Link>
      </div>
      {error.digest && <p className="tiny">錯誤代碼：{error.digest}</p>}
    </section>
  );
}
