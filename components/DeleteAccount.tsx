"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { deleteAccountAction } from "@/app/actions";

/** 刪除帳號：先展開說明，打「刪除帳號」才按得下去。 */
export function DeleteAccount() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  if (!open) return <button className="btn small" onClick={() => setOpen(true)}>刪除帳號</button>;
  const run = () => start(async () => {
    setError("");
    const r = await deleteAccountAction(text);
    if (!r.ok) { setError(r.error); return; }
    router.replace("/me?deleted=1");
    router.refresh();
  });
  return (
    <div className="card stack danger-card">
      <b>確定要刪除帳號嗎？</b>
      <p className="small">所有毛孩、醫療紀錄和單據照片、評估、承諾書、準備清單、照顧提醒、3D 和紀念頁（包括分享連結）都會<b>永久刪除，沒辦法復原</b>。需要的話，先下載你的資料。</p>
      <p className="small muted">LINE 官方帳號的好友關係不會因此解除；不想再收到訊息，可以在 LINE 封鎖或刪除好友。</p>
      <label className="field">請打「刪除帳號」確認<input value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" /></label>
      {error && <p className="error-box" role="alert">{error}</p>}
      <div className="row">
        <button className="btn danger" disabled={pending || text.trim() !== "刪除帳號"} onClick={run}>{pending ? "刪除中…" : "永久刪除"}</button>
        <button className="btn" disabled={pending} onClick={() => { setOpen(false); setText(""); setError(""); }}>取消</button>
      </div>
    </div>
  );
}
