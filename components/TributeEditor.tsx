"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { saveTributeAction, tributeDraftAction } from "@/app/actions";
import { callAction } from "@/lib/callAction";

/** 紀念文：依回憶寫草稿（AI，或 AI 暫停時用回憶排成一段），飼主改過、按確認才會顯示在紀念頁。 */
export function TributeEditor({ id, initial, hasMemories }: { id: string; initial: string; hasMemories: boolean }) {
  const router = useRouter();
  const [text, setText] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const draft = () => start(async () => {
    setMsg(null);
    const r = await callAction(() => tributeDraftAction(id));
    if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
    setText(r.data.text);
    setMsg({ ok: true, text: r.data.by === "ai" ? "AI 草稿好了，可以直接修改，確認後再顯示。" : `${r.data.note}，先用你寫的回憶排成一段草稿。請改成你想說的話，確認後再顯示。` });
  });
  const save = () => start(async () => {
    const r = await callAction(() => saveTributeAction(id, text));
    if (r.ok) { setMsg({ ok: true, text: "已更新紀念文。" }); router.refresh(); } else setMsg({ ok: false, text: r.error });
  });

  return (
    <section className="card stack">
      <h2 style={{ margin: 0 }}>紀念文</h2>
      <div className="field"><textarea value={text} maxLength={800} onChange={(e) => setText(e.target.value)} placeholder="自己寫，或依你寫的回憶先產生一段草稿。" style={{ minHeight: 160 }} aria-label="紀念文" /></div>
      <div className="row">
        <button className="btn" disabled={pending || !hasMemories} onClick={draft} title={hasMemories ? "" : "建立紀念時有寫回憶才能用"}>{pending ? "處理中…" : "幫我寫草稿"}</button>
        <button className="btn primary" disabled={pending} onClick={save}>確認並顯示</button>
      </div>
      {msg && <p className={msg.ok ? "ok-box" : "error-box"}>{msg.text}</p>}
    </section>
  );
}
