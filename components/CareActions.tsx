"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { completeCareAction, deleteCareAction, editCareAction } from "@/app/actions";
import { callAction } from "@/lib/callAction";

type Mode = "idle" | "date" | "edit";

/**
 * 照顧項目的按鈕：「完成了」（預設今天）、「改日期」（前幾天做的，下次從那天算）、
 * 「修改」（改名稱或間隔，例如獸醫說這種驅蟲藥三個月一次）、「刪除」。
 * 手機上整排放在項目下面，展開的表單佔滿一整行，不會把文字擠成一直排。
 */
export function CareActions({ id, label, everyMonths, today, lastDone, petName }: {
  id: string; label: string; everyMonths: number; today: string; lastDone: string; petName: string;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("idle");
  const [day, setDay] = useState(today);
  const [name, setName] = useState(label);
  const [months, setMonths] = useState(String(everyMonths));
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [busy, start] = useTransition();
  const run = (fn: () => Promise<{ ok: true; data?: unknown } | { ok: false; error: string }>, done?: (data: unknown) => string) => start(async () => {
    setError(""); setSaved("");
    const r = await callAction(fn);
    if (!r.ok) { setError(r.error); return; }
    setMode("idle");
    if (done) setSaved(done(r.data));
    router.refresh();
  });
  // 按了「完成了」要看得到有記下來，下次是哪天
  const nextText = (d: unknown) => (typeof d === "string" && d ? `記下了，下次是 ${d.replaceAll("-", "/")}` : "記下了");
  const open = (m: Mode) => { setError(""); setSaved(""); setDay(today); setName(label); setMonths(String(everyMonths)); setMode(m); };
  const del = () => { if (window.confirm(`刪除「${petName}的${label}」？`)) run(() => deleteCareAction(id)); };

  return (
    <div className={`care-actions ${mode !== "idle" ? "open" : ""}`}>
      {mode === "idle" && (
        <>
          <button className="btn small primary" disabled={busy} onClick={() => run(() => completeCareAction(id), nextText)}>{busy ? "…" : "完成了"}</button>
          <button className="linkish small" type="button" onClick={() => open("date")}>改日期</button>
          <button className="linkish small" type="button" onClick={() => open("edit")}>修改</button>
          <button className="btn small" disabled={busy} onClick={del}>刪除</button>
        </>
      )}
      {mode === "date" && (
        <div className="care-panel">
          <label className="field">哪一天做的<input type="date" value={day} min={lastDone || undefined} max={today} onChange={(e) => setDay(e.target.value)} /></label>
          <div className="row" style={{ gap: 6 }}>
            <button className="btn small primary" disabled={busy || !day} onClick={() => run(() => completeCareAction(id, day), nextText)}>{busy ? "…" : "記下"}</button>
            <button className="btn small" type="button" disabled={busy} onClick={() => setMode("idle")}>取消</button>
          </div>
        </div>
      )}
      {mode === "edit" && (
        <div className="care-panel">
          <div className="row" style={{ gap: 8, alignItems: "flex-end", flexWrap: "nowrap" }}>
            <label className="field grow">項目名稱<input value={name} maxLength={20} onChange={(e) => setName(e.target.value)} /></label>
            <label className="field" style={{ width: 100, flex: "none" }}>每幾個月<input type="number" inputMode="numeric" min={1} max={36} value={months} onChange={(e) => setMonths(e.target.value)} /></label>
          </div>
          <div className="row" style={{ gap: 6 }}>
            <button className="btn small primary" disabled={busy} onClick={() => run(() => editCareAction(id, { label: name, everyMonths: Number(months) }))}>{busy ? "存檔中…" : "存檔"}</button>
            <button className="btn small" type="button" disabled={busy} onClick={() => setMode("idle")}>取消</button>
          </div>
        </div>
      )}
      {error && <p className="error-box" role="alert" style={{ flexBasis: "100%" }}>{error}</p>}
      {saved && !error && <p className="ok-box" role="status" style={{ flexBasis: "100%" }}>{saved}</p>}
    </div>
  );
}
