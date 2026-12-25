"use client";

import { useState } from "react";
import { calendarLinkAction, resetCalendarLinkAction } from "@/app/actions";

/**
 * 照顧日曆加到手機行事曆。第一次按會產生私人的訂閱網址；之後直接打開訂閱頁
 * （在 LINE 裡會用手機瀏覽器打開，iPhone 才跳得出「訂閱」）。
 */
export function CalendarLink({ initial, canReset }: { initial: string | null; canReset: boolean }) {
  const [token, setToken] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const run = async (fn: () => ReturnType<typeof calendarLinkAction>, done: string) => {
    setBusy(true);
    setMsg("");
    const r = await fn();
    setBusy(false);
    if (r.ok) { setToken(r.data); setMsg(done); } else setMsg(r.error);
  };
  const reset = () => {
    if (confirm("重新產生以後，舊的網址會失效，已經訂閱的行事曆要重新訂閱一次。確定嗎？")) void run(resetCalendarLinkAction, "已經換成新的網址，請再訂閱一次。");
  };
  return (
    <div className="stack" style={{ gap: 8 }}>
      {token
        ? <a className="btn primary" href={`/cal/${token}?openExternalBrowser=1`}>打開訂閱頁</a>
        : <button className="btn primary" disabled={busy} onClick={() => void run(calendarLinkAction, "好了，按「打開訂閱頁」。")}>{busy ? "準備中…" : "產生我的行事曆網址"}</button>}
      {token && canReset && <button className="btn small" disabled={busy} onClick={reset}>不小心傳給別人了？重新產生網址</button>}
      {msg && <p className="small muted" role="status">{msg}</p>}
    </div>
  );
}
