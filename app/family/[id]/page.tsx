import Link from "next/link";
import { notFound } from "next/navigation";
import { completeCareAction, removeFamilyAction } from "@/app/actions";
import { ActionButton } from "@/components/ActionButton";
import { SignInCard } from "@/components/Gate";
import { Badge, Notice, PageHead, PetAvatar } from "@/components/ui";
import { currentUid } from "@/lib/auth";
import { dueLabel } from "@/lib/care";
import { DEMO_PREVIEW, getFamily } from "@/lib/family";
import { ageYears } from "@/lib/records";
import { ageShort } from "@/lib/visit";
import { DEMO_UID, isDemo, listCare, listPets, listRecords } from "@/lib/repo";
import { taipeiDate } from "@/lib/time";
import type { FamilyDoc } from "@/lib/types";

export const metadata = { title: "家人的毛孩" };

export const dynamic = "force-dynamic";

const slash = (d: string) => (d ? d.replaceAll("-", "/") : "日期不清楚");

/** 家人看到的畫面：飼主的毛孩、照顧日曆、回診日和最近的看診。只能看；照顧項目可以按「完成了」。照片不給看。 */
export default async function FamilyView({ params }: { params: Promise<{ id: string }> }) {
  const uid = await currentUid();
  if (!uid) return <SignInCard what="看家人的毛孩" />;
  const id = (await params).id;
  const preview = id === DEMO_PREVIEW && isDemo(uid);
  const f: FamilyDoc | null = preview
    ? { id, ownerUid: DEMO_UID, ownerName: "示範飼主", memberUid: uid, memberName: "姊姊", at: "" }
    : await getFamily(id);
  if (!f || f.memberUid !== uid) notFound();
  const today = taipeiDate();
  const [pets, care] = await Promise.all([listPets(f.ownerUid), listCare(f.ownerUid)]);
  const alive = pets.filter((p) => p.status === "在世");
  const records = new Map(await Promise.all(alive.map(async (p) => [p.id, await listRecords(f.ownerUid, p.id)] as const)));
  const owner = f.ownerName || "家人";
  return (
    <>
      {preview && <p className="notice" style={{ marginBottom: 14 }}>這是示範：被邀請的家人打開時，會看到這個畫面（家人只能看，不能修改）。</p>}
      <PageHead title={`${owner}的毛孩`} sub={`你和${owner}一起照顧。驅蟲、疫苗和回診前一天，你也會收到 LINE 提醒。`} />
      {alive.length === 0 && <p className="card empty">{pets.length ? `${owner}的毛孩都已經離開了。謝謝你一起陪過牠們。` : `${owner}還沒有新增毛孩。`}</p>}
      <div className="stack">
        {alive.map((p) => {
          const age = ageYears(p);
          const items = care.filter((c) => c.petId === p.id);
          const recs = records.get(p.id) ?? [];
          const next = recs.map((r) => r.followUp).filter((d) => d && d >= today).sort()[0];
          return (
            <section className="card stack" key={p.id}>
              <div className="row" style={{ gap: 12 }}>
                <PetAvatar name={p.name} />
                <div className="grow">
                  <b>{p.name}</b><br />
                  <span className="small muted">{[p.kind, p.size, p.sex, age !== null ? ageShort(p.birth, today) : ""].filter(Boolean).join("・")}</span>
                </div>
              </div>
              {(p.traits?.length || p.likes || p.habits) ? (
                <dl className="pet-facts">
                  {p.traits?.length ? <><dt>個性</dt><dd>{p.traits.join("、")}</dd></> : null}
                  {p.likes && <><dt>喜歡</dt><dd>{p.likes}</dd></>}
                  {p.habits && <><dt>小習慣</dt><dd>{p.habits}</dd></>}
                </dl>
              ) : null}
              {next && <p className="next-visit">下次回診 {slash(next)}</p>}
              <div>
                <b className="small">照顧日曆</b>
                {items.length === 0 && <p className="small muted">還沒有設定照顧項目。</p>}
                {items.map((c) => {
                  const due = dueLabel(c.nextDue, today);
                  return (
                    <div className="row between" key={c.id} style={{ marginTop: 6 }}>
                      <span>{c.label}</span>
                      <span className="row" style={{ gap: 6 }}>
                        <Badge tone={due.tone === "late" ? "bad" : due.tone === "soon" ? "warn" : "muted"}>{due.text}</Badge>
                        {!preview && (due.tone === "late" || due.tone === "soon") && <ActionButton small label="完成了" run={completeCareAction.bind(null, c.id)} />}
                      </span>
                    </div>
                  );
                })}
              </div>
              <div>
                <b className="small">最近的看診</b>
                {recs.length === 0 && <p className="small muted">還沒有醫療紀錄。</p>}
                {recs.slice(0, 3).map((r) => (
                  <div className="rec" key={r.id} style={{ marginTop: 6 }}>
                    <div className="rec-head"><span className="rec-date">{slash(r.visitDate)}</span><span className="small muted">{r.clinic}</span></div>
                    <dl>
                      {r.items.length > 0 && <><dt>項目</dt><dd>{r.items.map((i) => (i.note ? `${i.name}（${i.note}）` : i.name)).join("、")}</dd></>}
                      {r.meds.length > 0 && <><dt>藥品</dt><dd>{r.meds.map((m) => (m.usage ? `${m.name}：${m.usage}` : m.name)).join("、")}</dd></>}
                    </dl>
                  </div>
                ))}
              </div>
              <div><Link className="btn small" href={preview ? `/pets/${p.id}/visit` : `/pets/${p.id}/visit?f=${f.id}`}>看診摘要（帶牠看醫生時給醫生看）</Link></div>
            </section>
          );
        })}
      </div>
      <div style={{ marginTop: 16 }}><Notice /></div>
      {preview
        ? <div style={{ marginTop: 16 }}><Link className="btn small" href="/family">回家人共同照顧</Link></div>
        : <div style={{ marginTop: 16 }}><ActionButton small label="不再一起照顧" confirm={`確定不再一起照顧${owner}的毛孩？`} run={removeFamilyAction.bind(null, f.id)} /></div>}
    </>
  );
}
