"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { cancelMemorialAction } from "@/app/actions";

/** 取消還沒做好的 3D：先問一次，確定才刪（LINE 裡的瀏覽器有時不會跳確認視窗，所以不用 window.confirm）。 */
export function CancelMemorial({ id, name, back }: { id: string; name: string; back: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const run = () => start(async () => {
    setError("");
    const r = await cancelMemorialAction(id);
    if (!r.ok) { setError(r.error); return; }
    router.push(back);
    router.refresh();
  });

  if (!open) return <button type="button" className="btn" style={{ justifySelf: "start" }} onClick={() => setOpen(true)}>取消製作</button>;
  return (
    <section className="card stack danger-card">
      <b>確定要取消{name}的 3D 嗎？</b>
      <p className="small">會刪掉這次上傳的照片，取消後沒辦法復原。想再做的話，要重新上傳照片。</p>
      {error && <p className="error-box" role="alert">{error}</p>}
      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn danger" disabled={busy} onClick={run}>{busy ? "取消中…" : "確定取消"}</button>
        <button type="button" className="btn" disabled={busy} onClick={() => setOpen(false)}>不要取消</button>
      </div>
    </section>
  );
}
