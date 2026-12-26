"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { editRecordAction } from "@/app/actions";
import { RecordFieldsForm } from "@/components/RecordUpload";
import { callAction } from "@/lib/callAction";
import type { RecordFields } from "@/lib/records";

/** 每筆紀錄下面的「修改」：AI 看錯、自己打錯字、想補金額或回診日時用。 */
export function RecordEdit({ id, initial, left, del }: { id: string; initial: RecordFields; left: ReactNode; del: ReactNode }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [fields, setFields] = useState(initial);
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const bar = (
    <div className="row between" style={{ marginTop: 10 }}>
      {left}
      {!open && (
        <div className="row" style={{ gap: 6 }}>
          <button className="btn small" onClick={() => { setFields(initial); setError(""); setOpen(true); }}>修改</button>
          {del}
        </div>
      )}
    </div>
  );
  if (!open) return bar;
  const save = () => start(async () => {
    setError("");
    const r = await callAction(() => editRecordAction(id, fields));
    if (!r.ok) { setError(r.error); return; }
    setOpen(false);
    router.refresh();
  });
  return (
    <div className="rec-edit stack">
      {bar}
      <RecordFieldsForm value={fields} onChange={setFields} />
      {error && <p className="error-box" role="alert">{error}</p>}
      <div className="row">
        <button className="btn primary small" disabled={busy} onClick={save}>{busy ? "存檔中…" : "存檔"}</button>
        <button className="btn small" disabled={busy} onClick={() => setOpen(false)}>取消</button>
      </div>
    </div>
  );
}
