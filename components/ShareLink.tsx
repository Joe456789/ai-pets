"use client";
import { useState } from "react";

/** 分享連結：一鍵複製，或直接用 LINE 傳出去（在 LINE 裡最自然的做法）。 */
export function ShareLink({ url, message }: { url: string; message: string }) {
  const [msg, setMsg] = useState("");
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setMsg("已經複製了。"); } catch { setMsg("沒辦法自動複製，請長按上面的連結自己複製。"); }
  };
  const line = `https://line.me/R/share?text=${encodeURIComponent(`${message}\n${url}`)}`;
  return (
    <>
      <input className="field" readOnly value={url} onFocus={(e) => e.currentTarget.select()} style={{ padding: 10, border: "1px solid var(--line)", borderRadius: 10 }} aria-label="分享連結" />
      <div className="row" style={{ gap: 8 }}>
        <button className="btn small" type="button" onClick={copy}>複製連結</button>
        <a className="btn small primary" href={line} target="_blank" rel="noreferrer">用 LINE 傳給家人朋友</a>
      </div>
      {msg && <p className="small muted" role="status">{msg}</p>}
    </>
  );
}
