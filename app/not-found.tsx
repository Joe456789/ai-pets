import Link from "next/link";

export default function NotFound() {
  return (
    <section className="card stack" style={{ marginTop: 24, textAlign: "center" }}>
      <h1 style={{ margin: 0 }}>找不到這個頁面</h1>
      <p className="muted">連結可能打錯了，或這份資料已經刪除、分享已經關閉。</p>
      <div className="row" style={{ justifyContent: "center", gap: 8, flexWrap: "wrap" }}>
        <Link className="btn primary" href="/">回首頁</Link>
        <Link className="btn" href="/me">我的毛孩</Link>
      </div>
    </section>
  );
}
