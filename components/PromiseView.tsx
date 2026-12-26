import { nextReview, PROMISES } from "@/lib/promise";
import type { PromiseDoc } from "@/lib/types";

const slash = (d: string) => d.replaceAll("-", "/");

/** 承諾書本身：可以列印（列印時只印這一張）。 */
export function PromiseView({ p }: { p: Pick<PromiseDoc, "petName" | "signer" | "items" | "backup" | "fallbacks" | "note" | "signedOn" | "reviewedOn"> }) {
  const items = PROMISES.filter((x) => p.items.includes(x.key));
  return (
    <article className="card promise-sheet">
      <p className="promise-kicker">從此有你・飼養承諾書</p>
      <h2 className="promise-title">我會照顧{p.petName}一輩子</h2>
      <p className="small muted">我，<b>{p.signer}</b>，在 {slash(p.signedOn)} 寫下這份承諾：</p>
      <ol className="promise-items">
        {items.map((x) => (
          <li key={x.key}><b>{x.title}</b><br /><span className="small muted">{x.text}</span></li>
        ))}
      </ol>
      <div className="promise-box">
        <p className="small"><b>緊急照顧人</b>　我生病、住院或出國時，先請這個人幫忙：</p>
        {p.backup ? (
          <p className="small">{p.backup.name}（{p.backup.relation}）{p.backup.contact ? `・${p.backup.contact}` : ""}　<span className={`badge ${p.backup.agreed ? "good" : "warn"}`}>{p.backup.agreed ? "已經說好" : "還沒問過對方"}</span></p>
        ) : <p className="small muted">還沒有填。</p>}
      </div>
      {p.fallbacks.length > 0 && (
        <div className="promise-box">
          <p className="small"><b>真的照顧不了時，我會先：</b></p>
          <ul className="points small">{p.fallbacks.map((f) => <li key={f}>{f}</li>)}</ul>
        </div>
      )}
      {p.note && <p className="promise-note">「{p.note}」</p>}
      <div className="promise-sign">
        <span>簽名：<b>{p.signer}</b></span>
        <span>日期：{slash(p.signedOn)}</span>
      </div>
      <p className="tiny">每年回來看一次：{p.reviewedOn ? `上次回顧 ${slash(p.reviewedOn)}，` : ""}下次回顧 {slash(nextReview(p))}</p>
    </article>
  );
}
