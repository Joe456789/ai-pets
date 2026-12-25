import Link from "next/link";
import { removeFamilyAction } from "@/app/actions";
import { ActionButton } from "@/components/ActionButton";
import { InviteFamily } from "@/components/FamilyInvite";
import { DemoBanner, SignInCard } from "@/components/Gate";
import { PageHead } from "@/components/ui";
import { currentUid } from "@/lib/auth";
import { FAMILY_MAX, listCaring, listFamily } from "@/lib/family";
import { isDemo } from "@/lib/repo";
import { fmtDate } from "@/lib/time";

export const dynamic = "force-dynamic";

/** 家人共同照顧：邀請家人（或承諾書上的緊急照顧人），以及我在幫忙照顧誰的毛孩。 */
export default async function FamilyPage() {
  const uid = await currentUid();
  if (!uid) return <SignInCard what="邀請家人一起照顧" />;
  const [members, caring] = await Promise.all([listFamily(uid), listCaring(uid)]);
  return (
    <>
      <DemoBanner uid={uid} />
      <PageHead title="家人共同照顧" sub="邀請家人，或承諾書上的緊急照顧人，一起看毛孩的照顧日曆、回診日和醫療紀錄，也一起收到 LINE 提醒。萬一你臨時不能照顧，接手的人不會手忙腳亂。" />
      <section className="card stack">
        <h2 style={{ margin: 0 }}>一起照顧我的毛孩</h2>
        {members.length === 0 && <p className="small muted">還沒有家人加入。</p>}
        {members.length > 0 && (
          <div className="list">
            {members.map((m) => (
              <div className="item" key={m.id}>
                <div className="grow"><b>{m.memberName || "家人"}</b><br /><span className="small muted">{fmtDate(m.at)} 加入</span></div>
                <ActionButton small label="移除" confirm={`確定不再讓${m.memberName || "這位家人"}看你的毛孩資料？`} run={removeFamilyAction.bind(null, m.id)} />
              </div>
            ))}
          </div>
        )}
        {isDemo(uid) ? <p className="small muted">示範帳號不能邀請家人。</p> : <InviteFamily full={members.length >= FAMILY_MAX} />}
        <p className="tiny">家人只能看，不能修改或刪除資料；驅蟲、疫苗這些照顧項目可以幫你按「完成了」。測試期間最多 {FAMILY_MAX} 位。</p>
      </section>

      {caring.length > 0 && (
        <section className="card" style={{ marginTop: 16 }}>
          <h2>我在幫忙照顧</h2>
          <div className="list">
            {caring.map((f) => (
              <div className="item" key={f.id}>
                <Link className="grow" href={`/family/${f.id}`}><b>{f.ownerName || "家人"}的毛孩</b><br /><span className="small muted">看照顧日曆和醫療紀錄</span></Link>
                <ActionButton small label="退出" confirm={`確定不再一起照顧${f.ownerName || "這位家人"}的毛孩？`} run={removeFamilyAction.bind(null, f.id)} />
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
