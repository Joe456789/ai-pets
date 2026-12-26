"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { savePetAction } from "@/app/actions";
import { callAction } from "@/lib/callAction";
import { taipeiToday } from "@/lib/clientDate";
import { shrinkImage } from "@/lib/clientImage";
import { MAX_TRAITS, TRAITS } from "@/lib/personality";
import type { PetDoc } from "@/lib/types";

export function PetForm({ pet }: { pet?: PetDoc }) {
  const router = useRouter();
  const thisMonth = taipeiToday().slice(0, 7);
  const [kind, setKind] = useState(pet?.kind ?? "狗");
  const [status, setStatus] = useState(pet?.status ?? "在世");
  const [traits, setTraits] = useState<string[]>(pet?.traits ?? []);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const [preview, setPreview] = useState(pet?.photo ?? "");
  // 選了新照片時用暫時網址預覽，換掉或離開時釋放
  useEffect(() => () => { if (preview.startsWith("blob:")) URL.revokeObjectURL(preview); }, [preview]);

  const submit = (form: FormData) => start(async () => {
    setError("");
    const photo = form.get("photo");
    if (photo instanceof File && photo.size > 0) form.set("photo", await shrinkImage(photo));
    const r = await callAction(() => savePetAction(form));
    if (!r.ok) { setError(r.error); return; }
    router.push(status === "已離開" && pet?.status !== "已離開" ? `/memorial/new?pet=${r.data}` : pet ? "/me" : `/me?added=${r.data}`);
  });

  return (
    <form action={submit} className="card stack">
      {pet && <input type="hidden" name="id" value={pet.id} />}
      <label className="field">名字<input name="name" defaultValue={pet?.name} maxLength={20} required /></label>
      <div className="row">
        <label className="field grow">種類
          <select name="kind" value={kind} onChange={(e) => setKind(e.target.value as PetDoc["kind"])}><option>狗</option><option>貓</option></select>
        </label>
        {kind === "狗" && (
          <label className="field grow">體型
            <select name="size" defaultValue={pet?.size ?? "中型"}><option>小型</option><option>中型</option><option>大型</option></select>
          </label>
        )}
        <label className="field grow">性別
          <select name="sex" defaultValue={pet?.sex ?? ""}><option value="">不填</option><option>公</option><option>母</option></select>
        </label>
      </div>
      <label className="field">出生年月（大約就好）<input type="month" name="birth" defaultValue={pet?.birth} max={thisMonth} /></label>
      {status === "在世" && (
        <div className="row">
          <label className="check"><input type="checkbox" name="neutered" defaultChecked={pet?.neutered} />已結紮</label>
          <label className="check"><input type="checkbox" name="chipped" defaultChecked={pet?.chipped} />已植入晶片並登記</label>
        </div>
      )}
      <fieldset className="field">
        <legend>個性（最多 {MAX_TRAITS} 個）</legend>
        <div className="chips">
          {TRAITS.map((t) => {
            const on = traits.includes(t);
            return (
              <label key={t} className={`chip ${on ? "on" : ""}`}>
                <input type="checkbox" name="traits" value={t} checked={on} disabled={!on && traits.length >= MAX_TRAITS}
                  onChange={() => setTraits(on ? traits.filter((x) => x !== t) : [...traits, t])} />{t}
              </label>
            );
          })}
        </div>
      </fieldset>
      <label className="field">喜歡的事（選填）<input name="likes" defaultValue={pet?.likes} maxLength={60} placeholder="例如：追球、曬太陽、吃地瓜" /></label>
      <label className="field">小習慣（選填）<input name="habits" defaultValue={pet?.habits} maxLength={80} placeholder="例如：你回家時會在門口轉圈" /></label>
      <p className="tiny" style={{ marginTop: -6 }}>個性會讓 3D 的牠動起來更像牠：活潑的會到處跑跳，愛睡覺的常常坐著陪你。</p>
      <div className="field">
        <span id="pet-photo-label">照片（選填）</span>
        <div className="photo-pick">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {preview ? <img className="avatar" src={preview} alt="選好的照片" /> : <span className="avatar" aria-hidden>{(pet?.name || "照").slice(0, 1)}</span>}
          <label className="btn small">
            {preview ? "換一張照片" : "選一張照片"}
            <input className="sr-only" type="file" name="photo" accept="image/*" aria-labelledby="pet-photo-label"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) setPreview(URL.createObjectURL(f)); }} />
          </label>
          <span className="tiny muted">正面、清楚的就好</span>
        </div>
      </div>
      {pet && (
        <label className="field">狀態
          <select name="status" value={status} onChange={(e) => setStatus(e.target.value as PetDoc["status"])}><option>在世</option><option>已離開</option></select>
        </label>
      )}
      {status === "已離開" && (
        <label className="field">離開的日子
          {/* 預設今天；過幾天才來改的人，可以選真正離開的那天（紀念頁的年份用這個） */}
          <input type="date" name="passedOn" max={taipeiToday()} defaultValue={pet?.passedAt ? new Date(pet.passedAt).toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" }) : taipeiToday()} />
        </label>
      )}
      {status === "已離開" && pet?.status !== "已離開" && <p className="small muted">很遺憾。存檔後，牠的照顧日曆和還沒送出的回診、生活變動提醒都會取消，不會再收到；醫療紀錄和承諾書會留著。接著可以為牠建立 3D 紀念。</p>}
      {error && <p className="error-box" role="alert">{error}</p>}
      <button className="btn primary" disabled={pending}>{pending ? "儲存中…" : "儲存"}</button>
    </form>
  );
}
