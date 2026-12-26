"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { joinWaitlistAction } from "@/app/actions";
import { callAction } from "@/lib/callAction";
import { INTERESTS, type Interest } from "@/lib/plans";

/** 登記等候名單：付費方案開放時通知。登入的人用 LINE 通知，不用留聯絡方式。 */
export function WaitlistForm({ signedIn, initial }: { signedIn: boolean; initial?: Interest }) {
  const [interest, setInterest] = useState<Interest>(initial ?? "家庭方案");
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [note, setNote] = useState("");
  const [website, setWebsite] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const submit = () => start(async () => {
    const r = await callAction(() => joinWaitlistAction({ interest, name, contact, note, website }));
    setMsg(r.ok ? { ok: true, text: r.data.isNew ? `登記好了！「${interest}」開放時會通知你。` : `你已經登記過「${interest}」，我們更新了你的資料。` } : { ok: false, text: r.error });
  });
  return (
    <section className="card stack" id="waitlist">
      <h2 style={{ margin: 0 }}>登記等候名單</h2>
      <p className="small muted">付費方案還沒開放。先登記，開放時第一個通知你；合作洽談也從這裡留言。</p>
      <div className="chips">
        {INTERESTS.map((i) => <button key={i} type="button" className={`chip ${interest === i ? "on" : ""}`} aria-pressed={interest === i} onClick={() => setInterest(i)}>{i}</button>)}
      </div>
      <label className="field">怎麼稱呼你（選填）<input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder={interest === "合作方案" ? "例如：○○動物醫院 王醫師" : "例如：小明"} /></label>
      {!signedIn && <label className="field">Email、電話或 LINE ID<input value={contact} maxLength={80} onChange={(e) => setContact(e.target.value)} inputMode="email" /></label>}
      <label className="field">想說的話（選填）<textarea value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder={interest === "合作方案" ? "想合作的內容、規模" : "最想要哪個功能？"} /></label>
      {/* 給機器人填的欄位，人看不到 */}
      <input className="hp" tabIndex={-1} autoComplete="off" aria-hidden value={website} onChange={(e) => setWebsite(e.target.value)} name="website" />
      {msg && <p className={msg.ok ? "ok-box" : "error-box"} role="status">{msg.text}</p>}
      <button className="btn primary" disabled={pending} onClick={submit}>{pending ? "登記中…" : "登記"}</button>
      <p className="tiny">{signedIn ? "開放時會用 LINE 通知你。" : "聯絡方式只用來通知方案開放，不會拿去做別的事。"}<Link href="/privacy">隱私權政策</Link></p>
    </section>
  );
}
