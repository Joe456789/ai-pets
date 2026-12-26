import Link from "next/link";
import { notFound } from "next/navigation";
import { DemoBanner, SignInCard } from "@/components/Gate";
import { PrintButton } from "@/components/PrintButton";
import { PageHead } from "@/components/ui";
import { VisitNote } from "@/components/VisitNote";
import { currentUid } from "@/lib/auth";
import { HEALTH_NOTICE } from "@/lib/constants";
import { getFamily } from "@/lib/family";
import { DEMO_UID, getPet, isDemo, listCare, listRecords } from "@/lib/repo";
import { taipeiDate } from "@/lib/time";
import { buildVisit, MED_DAYS } from "@/lib/visit";

/** 標題有毛孩名字和日期：存成 PDF 時檔名就是「麻糬的看診摘要 2026-12-26」，傳給醫院也找得到。 */
export async function generateMetadata({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ f?: string }> }) {
  const uid = await currentUid();
  const [{ id }, { f }] = await Promise.all([params, searchParams]);
  let owner = uid;
  if (uid && f) { const fam = await getFamily(f); owner = fam && fam.memberUid === uid ? fam.ownerUid : null; }
  const pet = owner ? await getPet(owner, id) : null;
  return { title: pet ? `${pet.name}的看診摘要 ${taipeiDate()}` : "看診摘要" };
}

export const dynamic = "force-dynamic";

const slash = (d: string) => (d ? d.replaceAll("-", "/") : "日期不明");

/**
 * 看診摘要：一頁給醫生看（也可以列印）。飼主本人看自己的毛孩；一起照顧的家人用 ?f=家人關係的 ID 打開，
 * 只有那位家人本人打得開（家人帶牠去看診時用）。
 */
export default async function Visit({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ f?: string }> }) {
  const uid = await currentUid();
  if (!uid) return <SignInCard what="看看診摘要" />;
  const [{ id }, { f }] = await Promise.all([params, searchParams]);
  let owner = uid;
  let back = { href: `/pets/${id}/records`, label: "回醫療紀錄" };
  if (f) {
    const fam = await getFamily(f);
    if (!fam || fam.memberUid !== uid) notFound();
    owner = fam.ownerUid;
    back = { href: `/family/${fam.id}`, label: `回${fam.ownerName || "家人"}的毛孩` };
  }
  let pet = await getPet(owner, id);
  // 示範毛孩的看診摘要（虛構資料）大家都能看：還沒有紀錄的人先看看整理出來長什麼樣子
  const example = !pet && !f && !isDemo(uid) && id.startsWith("demo-") ? await getPet(DEMO_UID, id) : null;
  if (example) { pet = example; owner = DEMO_UID; back = { href: "/me", label: "回我的毛孩" }; }
  if (!pet) notFound();
  const today = taipeiDate();
  const [records, care] = await Promise.all([listRecords(owner, pet.id), listCare(owner)]);
  const s = buildVisit(pet, records, care, today);

  return (
    <>
      <DemoBanner uid={uid} />
      {example && <p className="notice" style={{ marginBottom: 14 }}>這是示範的看診摘要，資料是虛構的。你的毛孩有醫療紀錄之後，就會自動整理成這樣。</p>}
      <PageHead title={`${pet.name}的看診摘要`} sub="換醫院、看新醫生，或家人帶牠去看診時，打開這頁給醫生看，也可以列印帶去。" action={<Link className="btn small no-print" href={back.href}>{back.label}</Link>} />

      <section className="card visit-sheet stack">
        <div className="visit-top">
          <b className="visit-name">{pet.name}</b>
          <span className="small muted">整理日期 {slash(today)}</span>
        </div>
        <dl className="visit-basics">
          {s.basics.map((b) => <div key={b.label}><dt>{b.label}</dt><dd>{b.value}</dd></div>)}
        </dl>
        {s.nextVisit && <p className="next-visit">下次回診 {slash(s.nextVisit)}</p>}

        <VisitNote petId={pet.id} />

        <div>
          <h3>最近 {Math.round(MED_DAYS / 30)} 個月開的藥</h3>
          {s.meds.length === 0 ? <p className="small muted">紀錄裡最近 {Math.round(MED_DAYS / 30)} 個月沒有開藥。</p> : (
            <ul className="visit-list">
              {s.meds.map((m) => <li key={m.name}><b>{m.name}</b>{m.usage && `：${m.usage}`}<span className="tiny"> （{slash(m.date)} 開的）</span></li>)}
            </ul>
          )}
          {s.meds.length > 0 && <p className="tiny">現在是不是還在吃，請直接告訴醫生。</p>}
        </div>

        <div>
          <h3>預防保健</h3>
          {s.care.length === 0 ? <p className="small muted">照顧日曆還沒有設定驅蟲、疫苗或健康檢查。</p> : (
            <table className="visit-table">
              <thead><tr><th>項目</th><th>上次</th><th>下次</th></tr></thead>
              <tbody>
                {s.care.map((c, i) => (
                  <tr key={`${c.label}-${i}`}>
                    <td>{c.label}</td>
                    <td>{c.lastDone ? slash(c.lastDone) : "不記得"}</td>
                    <td className={c.late ? "visit-late" : ""}>{c.nextDue ? slash(c.nextDue) : "—"}{c.late && <span style={{ whiteSpace: "nowrap" }}>（過期）</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div>
          <h3>看診紀錄{s.visits.length > 0 && `（最近 ${s.visits.length} 次）`}</h3>
          {s.visits.length === 0 && <p className="small muted">還沒有看診紀錄。看完診拍下單據，下次就會整理在這裡。</p>}
          {s.visits.map((v) => (
            <article className="visit-entry" key={v.id}>
              <div className="rec-head"><span className="rec-date">{slash(v.date)}</span>{v.clinic && <span className="small muted">{v.clinic}</span>}</div>
              <dl>
                {v.items.length > 0 && <><dt>項目</dt><dd>{v.items.join("、")}</dd></>}
                {v.meds.length > 0 && <><dt>藥品</dt><dd>{v.meds.map((m) => <div key={m}>{m}</div>)}</dd></>}
                {v.followUp && <><dt>回診</dt><dd>{slash(v.followUp)}</dd></>}
              </dl>
            </article>
          ))}
          {s.older > 0 && <p className="tiny">更早還有 {s.older} 筆紀錄（最早一筆 {slash(s.since)}），在「醫療紀錄」看得到全部。</p>}
        </div>

        <p className="visit-foot">
          這份摘要整理自飼主存的紀錄（單據照片由 AI 照原文整理、飼主確認後存檔），可能有遺漏或錯字，請以醫院的病歷為準。<br />
          {HEALTH_NOTICE}
        </p>
      </section>

      <div className="row no-print" style={{ gap: 8, marginTop: 12, flexWrap: "wrap" }}>
        <PrintButton />
        <Link className="btn small" href={back.href}>{back.label}</Link>
      </div>
    </>
  );
}
