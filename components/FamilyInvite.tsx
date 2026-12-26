"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { acceptInviteAction, createInviteAction } from "@/app/actions";
import { callAction } from "@/lib/callAction";
import { taipeiDate } from "@/lib/time";

/** 產生邀請連結，複製或用 LINE 傳給家人。 */
export function InviteFamily({ full }: { full: boolean }) {
  const [link, setLink] = useState<{ url: string; until: string } | null>(null);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const make = () => start(async () => {
    setError(""); setMsg("");
    const r = await callAction(() => createInviteAction());
    if (!r.ok) { setError(r.error); return; }
    setLink({ url: r.data.url, until: taipeiDate(r.data.expiresAt).replaceAll("-", "/") });
  });
  const copy = async () => {
    if (!link) return;
    try { await navigator.clipboard.writeText(link.url); setMsg("已經複製，貼到 LINE 傳給家人。"); } catch { setMsg("沒辦法自動複製，請長按連結自己複製。"); }
  };
  const share = link ? `https://line.me/R/share?text=${encodeURIComponent(`一起照顧我們家的毛孩吧！打開這個連結加入（7 天內有效）：\n${link.url}`)}` : "";
  if (full) return <p className="small muted">已經有 5 位家人了，要邀請新的人請先移除一位。</p>;
  return (
    <div className="stack" style={{ gap: 8 }}>
      {!link && <button className="btn primary" disabled={pending} onClick={make}>{pending ? "產生中…" : "產生邀請連結"}</button>}
      {link && (
        <>
          <label className="field">邀請連結（{link.until} 前有效，只能一個人用）<input readOnly value={link.url} onFocus={(e) => e.target.select()} /></label>
          <div className="row">
            <button className="btn primary" onClick={copy}>複製連結</button>
            <a className="btn" href={share} target="_blank" rel="noreferrer">用 LINE 傳給家人</a>
            <button className="btn small" disabled={pending} onClick={make}>再產生一個</button>
          </div>
        </>
      )}
      {msg && <p className="ok-box">{msg}</p>}
      {error && <p className="error-box" role="alert">{error}</p>}
    </div>
  );
}

/** 接受邀請。 */
export function AcceptInvite({ token, ownerName }: { token: string; ownerName: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const go = () => start(async () => {
    setError("");
    const r = await callAction(() => acceptInviteAction(token));
    if (!r.ok) { setError(r.error); return; }
    router.push(`/family/${r.data}`);
  });
  return (
    <section className="card stack">
      <h2 style={{ margin: 0 }}>{ownerName || "你的家人"}邀請你一起照顧牠的毛孩</h2>
      <p className="small">加入後，你可以看毛孩的照顧日曆、回診日和醫療紀錄，驅蟲、疫苗和回診前一天也會收到 LINE 提醒。資料只能看，不能修改。</p>
      {error && <p className="error-box" role="alert">{error}</p>}
      <button className="btn primary" disabled={pending} onClick={go}>{pending ? "加入中…" : "加入，一起照顧"}</button>
    </section>
  );
}
