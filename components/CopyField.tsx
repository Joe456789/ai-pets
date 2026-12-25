"use client";

import { useState } from "react";

/** 一個唯讀的網址欄位加「複製」按鈕；不能自動複製時請他長按自己複製。 */
export function CopyField({ value, label = "複製網址" }: { value: string; label?: string }) {
  const [msg, setMsg] = useState("");
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); setMsg("已經複製。"); } catch { setMsg("沒辦法自動複製，請長按網址自己複製。"); }
  };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <input className="copy-field" readOnly value={value} onFocus={(e) => e.currentTarget.select()} aria-label="網址" />
      <div className="row" style={{ gap: 8 }}>
        <button className="btn small" onClick={copy}>{label}</button>
        {msg && <span className="small muted" role="status">{msg}</span>}
      </div>
    </div>
  );
}
