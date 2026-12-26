"use client";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { addRecordAction, confirmReceiptAction, readReceiptAction, type ReceiptPreview } from "@/app/actions";
import { callAction } from "@/lib/callAction";
import { taipeiToday } from "@/lib/clientDate";
import { shrinkImage } from "@/lib/clientImage";
import { recordToFields, type RecordFields } from "@/lib/records";

const fmt = (d: string) => (d ? d.replaceAll("-", "/") : "看不清楚");
const EMPTY: RecordFields = { visitDate: "", clinic: "", items: "", meds: "", followUp: "", total: "" };

/** 自己填或修改紀錄的欄位。項目和藥品一行一個。 */
export function RecordFieldsForm({ value, onChange }: { value: RecordFields; onChange: (v: RecordFields) => void }) {
  const set = (k: keyof RecordFields) => (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value });
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="row" style={{ gap: 10, alignItems: "flex-start" }}>
        <label className="field grow">看診日期<input type="date" value={value.visitDate} max={taipeiToday()} onChange={set("visitDate")} /></label>
        <label className="field grow">金額（元）<input inputMode="numeric" value={value.total} maxLength={9} onChange={set("total")} placeholder="例如 1200" /></label>
      </div>
      <label className="field">醫院<input value={value.clinic} maxLength={40} onChange={set("clinic")} placeholder="例如：○○動物醫院" /></label>
      <label className="field">項目（一行一個）<textarea rows={3} value={value.items} onChange={set("items")} placeholder={"例如：\n疫苗（三合一）\n健康檢查"} /></label>
      <label className="field">藥品（一行一個，「藥名：用法」）<textarea rows={2} value={value.meds} onChange={set("meds")} placeholder="例如：心絲蟲預防藥：每月一次" /></label>
      <label className="field">回診日期（選填，前一天用 LINE 提醒你）<input type="date" value={value.followUp} min={value.visitDate || undefined} onChange={set("followUp")} /></label>
    </div>
  );
}

/**
 * 在網頁直接拍醫療單據：拍照 → AI 照原文整理 → 你看過、按確認才存。流程和 LINE 聊天室的「拍醫療單據」一樣。
 * AI 暫停或用量用完時，照片先留著，自己照單據填重點；也可以不拍照直接填。
 */
export function RecordUpload({ petId, petName }: { petId: string; petName: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<ReceiptPreview | null>(null);
  const [editing, setEditing] = useState(false);
  const [blank, setBlank] = useState(false);
  const [fields, setFields] = useState<RecordFields>(EMPTY);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState<"" | "read" | "save">("");
  const [, start] = useTransition();

  const pick = () => { setError(""); setSaved(false); input.current?.click(); };

  const read = (file: File | undefined) => {
    if (!file) return;
    setBusy("read");
    start(async () => {
      const form = new FormData();
      form.set("petId", petId);
      form.set("photo", await shrinkImage(file));
      const r = await callAction(() => readReceiptAction(form));
      setBusy("");
      if (!r.ok) { setError(r.error); return; }
      setPreview(r.data);
      setFields(recordToFields(r.data.draft));
      setEditing(Boolean(r.data.manual));
    });
  };

  const done = () => { setPreview(null); setEditing(false); setBlank(false); setSaved(true); router.refresh(); };

  const finish = (keep: boolean) => {
    if (!preview) return;
    setBusy("save");
    setError("");
    start(async () => {
      const r = await callAction(() => confirmReceiptAction(preview.token, keep, keep && editing ? fields : undefined));
      setBusy("");
      if (!r.ok) { setError(r.error); if (!keep) setPreview(null); return; }
      if (keep) done(); else { setPreview(null); setEditing(false); }
    });
  };

  const saveBlank = () => {
    setBusy("save");
    setError("");
    start(async () => {
      const r = await callAction(() => addRecordAction(petId, fields));
      setBusy("");
      if (!r.ok) { setError(r.error); return; }
      done();
    });
  };

  // 手機只允許在按下的當下打開相機，所以直接開；舊的草稿在讀新照片時會被伺服器換掉。
  const retake = () => { setPreview(null); setEditing(false); pick(); };

  const d = preview?.draft;
  return (
    <section className="card stack upload">
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; read(f); }} />
      {!preview && !blank && (
        <>
          <div className="row between">
            <div>
              <h2 style={{ margin: 0 }}>拍新的單據</h2>
              <p className="small muted" style={{ margin: "4px 0 0" }}>診斷證明、收據、明細或藥袋都可以，一次一張。</p>
            </div>
            <button className="btn primary" disabled={busy !== ""} onClick={pick}>{busy === "read" ? "整理中…" : "拍照或選照片"}</button>
          </div>
          {busy === "read" && <p className="notice">正在照原文整理{petName}的單據，大約 10～20 秒。</p>}
          {saved && <p className="ok-box">已經存到下面的紀錄了。{"　"}<button className="linkish" onClick={pick}>再拍一張</button></p>}
          {error && <p className="error-box" role="alert">{error}</p>}
          <p className="tiny">沒有單據？<button className="linkish" onClick={() => { setError(""); setSaved(false); setFields(EMPTY); setBlank(true); }}>不拍照，自己填一筆</button></p>
        </>
      )}

      {blank && (
        <>
          <h2 style={{ margin: 0 }}>自己填一筆紀錄</h2>
          <RecordFieldsForm value={fields} onChange={setFields} />
          {error && <p className="error-box" role="alert">{error}</p>}
          <div className="row">
            <button className="btn primary" disabled={busy !== ""} onClick={saveBlank}>{busy === "save" ? "存檔中…" : "存檔"}</button>
            <button className="btn" disabled={busy !== ""} onClick={() => { setBlank(false); setError(""); }}>取消</button>
          </div>
        </>
      )}

      {preview && d && (
        <>
          <h2 style={{ margin: 0 }}>{editing ? (preview.manual ? "照著單據填重點" : "修改內容") : "確認一下，沒問題再存"}</h2>
          {preview.manual && <p className="notice">{preview.manual}。照片已經先放著，請照著單據填日期、項目和金額，填完一樣會存成紀錄。</p>}
          <div className="review">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <a href={preview.photo} target="_blank" rel="noreferrer"><img className="thumb" src={preview.photo} alt="單據照片" /></a>
            {!editing && (
              <dl>
                <dt>日期</dt><dd>{fmt(d.visitDate)}</dd>
                {d.clinic && <><dt>醫院</dt><dd>{d.clinic}</dd></>}
                {d.items.length > 0 && <><dt>項目</dt><dd>{d.items.map((i) => (i.note ? `${i.name}（${i.note}）` : i.name)).join("、")}</dd></>}
                {d.meds.length > 0 && <><dt>藥品</dt><dd>{d.meds.map((m) => <div key={m.name}>{m.name}{m.usage && <span className="muted">：{m.usage}</span>}</div>)}</dd></>}
                {d.followUp && <><dt>回診</dt><dd>{fmt(d.followUp)}（前一天用 LINE 提醒你）</dd></>}
                {d.total !== null && <><dt>金額</dt><dd>{d.total.toLocaleString()} 元</dd></>}
              </dl>
            )}
          </div>
          {editing && <RecordFieldsForm value={fields} onChange={setFields} />}
          {!editing && d.terms.length > 0 && (
            <div className="terms">
              <b className="small">名詞白話說明</b>（一般意思，詳情請問你的獸醫）
              {d.terms.map((t) => <div key={t.term}>・<b>{t.term}</b>：{t.plain}</div>)}
            </div>
          )}
          {!editing && <p className="tiny">AI 只照單據上寫的整理，不做判讀。有看錯的地方，可以按「修改」自己改，或「重拍」拍清楚一點。</p>}
          {error && <p className="error-box" role="alert">{error}</p>}
          <div className="row">
            <button className="btn primary" disabled={busy !== ""} onClick={() => finish(true)}>{busy === "save" ? "存檔中…" : editing ? "存檔" : "確認存檔"}</button>
            {!editing && <button className="btn" disabled={busy !== ""} onClick={() => setEditing(true)}>修改</button>}
            {editing && !preview.manual && <button className="btn" disabled={busy !== ""} onClick={() => { setEditing(false); setFields(recordToFields(d)); setError(""); }}>取消修改</button>}
            <button className="btn" disabled={busy !== ""} onClick={retake}>重拍</button>
            <button className="btn small" disabled={busy !== ""} onClick={() => finish(false)}>不要存</button>
          </div>
        </>
      )}
    </section>
  );
}
