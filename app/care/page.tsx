import Link from "next/link";
import { CalendarLink } from "@/components/CalendarLink";
import { CareActions } from "@/components/CareActions";
import { CareForm } from "@/components/CareForm";
import { DemoBanner, SignInCard } from "@/components/Gate";
import { Badge, Notice, PageHead } from "@/components/ui";
import { currentUid } from "@/lib/auth";
import { careSuggestions, dueLabel, stageOf } from "@/lib/care";
import { listCaring } from "@/lib/family";
import { getOwner, isDemo, listCare, listPets, listRecords } from "@/lib/repo";
import { taipeiDate } from "@/lib/time";

export const metadata = { title: "照顧日曆" };

export const dynamic = "force-dynamic";

const TONE = { late: "bad", soon: "warn", later: "muted" } as const;

export default async function CarePage() {
  const uid = await currentUid();
  const head = <PageHead title="照顧日曆" sub="驅蟲、疫苗、健康檢查這些定期要做的事，到期前一天用 LINE 提醒你。做完按「完成了」，自動算下一次。" />;
  if (!uid) return <>{head}<SignInCard what="設定照顧提醒" /></>;
  const [items, pets, owner, caring] = await Promise.all([listCare(uid), listPets(uid), getOwner(uid), listCaring(uid)]);
  const today = taipeiDate();
  const alive = pets.filter((p) => p.status === "在世");
  const readOnly = isDemo(uid);
  // 醫療紀錄裡還沒到的回診日，也放在照顧日曆上（跟手機行事曆一致）
  const visits = (await Promise.all(alive.map(async (p) => (await listRecords(uid, p.id))
    .filter((r) => r.followUp && r.followUp >= today)
    .map((r) => ({ id: r.id, petId: p.id, petName: p.name, date: r.followUp, clinic: r.clinic })))))
    .flat().sort((a, b) => a.date.localeCompare(b.date));

  return (
    <>
      <DemoBanner uid={uid} />
      {head}

      {alive.length === 0 ? (
        <div className="card empty stack" style={{ justifyItems: "center" }}>
          <span>先新增你的毛孩，就可以設定驅蟲、疫苗和健檢的提醒。</span>
          {!readOnly && <Link className="btn primary small" href="/pets/new">新增毛孩</Link>}
          {/* 只幫家人照顧、自己沒養的：家人毛孩的照顧項目在家人那一頁 */}
          {caring.length > 0 && (
            <span className="small">你在幫忙照顧的毛孩：{caring.map((f, i) => <span key={f.id}>{i > 0 && "、"}<Link href={`/family/${f.id}`}>{f.ownerName || "家人"}的毛孩</Link></span>)}，照顧項目在那一頁。</span>
          )}
        </div>
      ) : (
        <div className="list">
          {items.length === 0 && <div className="card empty">還沒有照顧項目。從下面的建議開始加。</div>}
          {items.map((c) => {
            const due = dueLabel(c.nextDue, today);
            return (
              <div className="item care-item" key={c.id}>
                <div className="grow">
                  <div className="row" style={{ gap: 8 }}><b>{c.label}</b><Badge tone={TONE[due.tone]}>{due.text}</Badge></div>
                  <span className="small muted">{c.petName}・每 {c.everyMonths} 個月・上次 {c.lastDone ? c.lastDone.replaceAll("-", "/") : "不記得"}</span>
                  {due.tone === "late" && !readOnly && <span className="tiny" style={{ display: "block", marginTop: 4 }}>已經做了的話，按「改日期」選做的那天，下次會從那天算；還沒做，記得帶{c.petName}去。</span>}
                  {/* 幼年基礎疫苗是每個月一劑；牠滿一歲了還是每個月，提醒改成一年一次 */}
                  {c.kind === "疫苗" && c.everyMonths < 12 && (() => { const p = pets.find((x) => x.id === c.petId); return p && stageOf(p) !== "幼年"; })() && (
                    <span className="tiny" style={{ display: "block", marginTop: 4 }}>{c.petName}已經滿一歲了。基礎疫苗打完的話，按「修改」把間隔改成 12 個月。</span>
                  )}
                </div>
                {!readOnly && <CareActions id={c.id} label={c.label} everyMonths={c.everyMonths} today={today} lastDone={c.lastDone} petName={c.petName} />}
              </div>
            );
          })}
        </div>
      )}

      {visits.length > 0 && (
        <section className="stack" style={{ marginTop: 16 }}>
          <h2 style={{ margin: 0 }}>接下來的回診</h2>
          <div className="list">
            {visits.map((v) => {
              const due = dueLabel(v.date, today);
              return (
                <Link className="item" key={v.id} href={`/pets/${v.petId}/records`}>
                  <div className="grow">
                    <div className="row" style={{ gap: 8 }}><b>{v.petName}回診</b><Badge tone={TONE[due.tone]}>{due.text}</Badge></div>
                    <span className="small muted">{[due.tone === "later" ? "" : v.date.replaceAll("-", "/"), v.clinic].filter(Boolean).join("・") || "醫療紀錄裡的回診日"}</span>
                  </div>
                  <span className="muted" aria-hidden>›</span>
                </Link>
              );
            })}
          </div>
          <p className="tiny muted" style={{ margin: 0 }}>回診日來自醫療紀錄，前一天會用 LINE 提醒；要改日期請到醫療紀錄修改。</p>
        </section>
      )}

      {!readOnly && alive.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <CareForm
            today={today}
            pets={alive.map((p) => {
              const have = new Set(items.filter((c) => c.petId === p.id).map((c) => c.kind));
              return { id: p.id, name: p.name, suggestions: careSuggestions(p).filter((s) => !have.has(s.kind)) };
            })}
          />
        </div>
      )}
      {(alive.length > 0 || caring.length > 0) && (
        <section className="card stack" style={{ marginTop: 16 }}>
          <h2>加到手機行事曆</h2>
          <p className="small">驅蟲、疫苗、健康檢查和回診的日子會出現在手機的行事曆，前一天早上 9 點提醒。按了「完成了」，下一次的日期也會自己更新。{caring.length > 0 && "一起照顧的毛孩也會放進去。"}</p>
          <CalendarLink initial={owner?.calToken ?? null} canReset={!readOnly} />
        </section>
      )}
      {alive.length > 0 && <div style={{ marginTop: 16 }}><Notice /></div>}
    </>
  );
}
