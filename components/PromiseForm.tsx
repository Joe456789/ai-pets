"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { savePromiseAction, type PromiseResponse } from "@/app/actions";
import { callAction } from "@/lib/callAction";
import { PrintButton } from "@/components/PrintButton";
import { PromiseView } from "@/components/PromiseView";
import { FALLBACKS, PROMISES, RELATIONS, REQUIRED_KEYS } from "@/lib/promise";

type PetLite = { id: string; name: string };

/** 填承諾書：為誰簽 → 勾選承諾 → 緊急照顧人 → 備案 → 想說的話 → 簽名。 */
export function PromiseForm({ pets, signerName, initialPet, canSave, demo = false }: { pets: PetLite[]; signerName: string; initialPet?: string; canSave: boolean; demo?: boolean }) {
  const router = useRouter();
  const [petId, setPetId] = useState(pets.find((p) => p.id === initialPet)?.id ?? pets[0]?.id ?? "");
  const [petName, setPetName] = useState("");
  const [items, setItems] = useState<string[]>(PROMISES.map((p) => p.key));
  const [backupOn, setBackupOn] = useState(true);
  const [backup, setBackup] = useState({ name: "", relation: "家人", contact: "", agreed: false });
  const [fallbacks, setFallbacks] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [signer, setSigner] = useState(signerName);
  const [error, setError] = useState("");
  const [done, setDone] = useState<PromiseResponse | null>(null);
  const [pending, start] = useTransition();

  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const missingCore = REQUIRED_KEYS.some((k) => !items.includes(k));

  if (done && !done.savedId) {
    return (
      <div className="stack">
        <PromiseView p={done.doc} />
        <div className="row no-print">
          <PrintButton />
          <button className="btn small" onClick={() => setDone(null)}>改一下</button>
        </div>
        <p className="small muted no-print">{canSave ? "" : demo ? "示範帳號簽的不會存起來，可以列印看看。加入 LINE 好友、用自己的帳號簽，每年承諾日前一天會提醒你回來看看。" : "這份還沒有存起來。用 LINE 登入後再簽一次，就會存到你的帳號，每年承諾日前一天也會提醒你回來看看。"}</p>
      </div>
    );
  }

  const submit = () => start(async () => {
    setError("");
    const r = await callAction(() => savePromiseAction({
      petId: petId || undefined, petName: petId ? "" : petName, signer, items,
      backup: backupOn && backup.name.trim() ? backup : null, fallbacks, note,
    }));
    if (!r.ok) { setError(r.error); return; }
    if (r.data.savedId) { router.push(`/promise/${r.data.savedId}`); router.refresh(); return; }
    setDone(r.data);
  });

  return (
    <div className="stack">
      <section className="card stack">
        <h2 style={{ margin: 0 }}>1. 這份承諾是給誰的？</h2>
        {pets.length > 0 && (
          <div className="choices">
            {pets.map((p) => <button key={p.id} className={`choice ${petId === p.id ? "on" : ""}`} aria-pressed={petId === p.id} onClick={() => setPetId(p.id)}>{p.name}</button>)}
            <button className={`choice ${petId === "" ? "on" : ""}`} aria-pressed={petId === ""} onClick={() => setPetId("")}>還沒養，給未來的毛孩</button>
          </div>
        )}
        {petId === "" && (
          <label className="field">牠的名字（還沒取名可以空著）<input value={petName} maxLength={20} onChange={(e) => setPetName(e.target.value)} placeholder="未來的毛孩" /></label>
        )}
      </section>

      <section className="card stack">
        <h2 style={{ margin: 0 }}>2. 我承諾</h2>
        <p className="small muted">前兩條是這份承諾的核心，一定要勾；其他可以依你的情況調整。</p>
        <div className="stack" style={{ gap: 8 }}>
          {PROMISES.map((p) => (
            <label key={p.key} className="check-row">
              <input type="checkbox" checked={items.includes(p.key)} onChange={() => setItems(toggle(items, p.key))} />
              <span><b>{p.title}</b>{p.required && <span className="badge bad" style={{ marginLeft: 6 }}>核心</span>}<br /><span className="small muted">{p.text}</span></span>
            </label>
          ))}
        </div>
      </section>

      <section className="card stack">
        <h2 style={{ margin: 0 }}>3. 緊急照顧人</h2>
        <p className="small muted">生病、住院、出國時，誰能馬上接手？先想好、先說好，牠就不會沒人照顧。很多棄養都發生在這種時候。</p>
        <label className="check-row"><input type="checkbox" checked={backupOn} onChange={() => setBackupOn(!backupOn)} /><span>我有可以託付的人</span></label>
        {backupOn && (
          <div className="stack" style={{ gap: 10 }}>
            <label className="field">名字或稱呼<input value={backup.name} maxLength={20} onChange={(e) => setBackup({ ...backup, name: e.target.value })} placeholder="例如：姊姊" /></label>
            <label className="field">關係
              <select value={backup.relation} onChange={(e) => setBackup({ ...backup, relation: e.target.value })}>{RELATIONS.map((r) => <option key={r}>{r}</option>)}</select>
            </label>
            <label className="field">聯絡方式（選填，只存在你的帳號）<input value={backup.contact} maxLength={40} onChange={(e) => setBackup({ ...backup, contact: e.target.value })} placeholder="電話或 LINE ID" /></label>
            <label className="check-row"><input type="checkbox" checked={backup.agreed} onChange={() => setBackup({ ...backup, agreed: !backup.agreed })} /><span>我已經問過對方，對方答應了</span></label>
          </div>
        )}
      </section>

      <section className="card stack">
        <h2 style={{ margin: 0 }}>4. 如果真的照顧不了</h2>
        <p className="small muted">希望永遠用不到。但先想好，真的遇到時才不會慌。</p>
        <div className="stack" style={{ gap: 8 }}>
          {FALLBACKS.map((f) => (
            <label key={f} className="check-row"><input type="checkbox" checked={fallbacks.includes(f)} onChange={() => setFallbacks(toggle(fallbacks, f))} /><span>{f}</span></label>
          ))}
        </div>
      </section>

      <section className="card stack">
        <h2 style={{ margin: 0 }}>5. 想對牠說的話（選填）</h2>
        <div className="field"><textarea value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="例如：歡迎回家，以後的每一天都有我。" aria-label="想對牠說的話" /></div>
        <label className="field">簽名（打上你的名字）<input value={signer} maxLength={20} onChange={(e) => setSigner(e.target.value)} /></label>
        {missingCore && <p className="error-box" role="alert">「照顧一輩子」和「絕不棄養」要勾選才能簽。</p>}
        {error && <p className="error-box" role="alert">{error}</p>}
        <button className="btn primary block" disabled={pending || missingCore || !signer.trim()} onClick={submit}>{pending ? "簽署中…" : "簽下承諾"}</button>
        {!canSave && (demo
          ? <p className="tiny">示範帳號可以試簽、列印，但不會存起來。</p>
          : <p className="tiny">沒有登入也能簽、能列印；登入後才會存起來。<Link href="/demo">先看示範</Link></p>)}
      </section>
    </div>
  );
}
