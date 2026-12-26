"use client";

/** 連最外層的版面都出錯時的備用畫面（不能用 globals.css，所以樣式寫在這裡）。 */
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="zh-Hant">
      <body style={{ margin: 0, background: "#f8f3ea", color: "#2b2925", fontFamily: '"Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif' }}>
        <main style={{ maxWidth: 480, margin: "15vh auto", padding: 24, textAlign: "center" }}>
          <h1 style={{ fontSize: 24 }}>出了一點問題</h1>
          <p style={{ color: "#5f5a52", lineHeight: 1.7 }}>可能是網路不穩，或伺服器一時沒有回應。請稍後再試一次。</p>
          <button onClick={() => reset()} style={{ marginTop: 12, padding: "10px 22px", borderRadius: 999, border: 0, background: "#b5523b", color: "#fff", fontSize: 16 }}>再試一次</button>
        </main>
      </body>
    </html>
  );
}
