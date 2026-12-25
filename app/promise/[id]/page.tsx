import Link from "next/link";
import { notFound } from "next/navigation";
import { deletePromiseAction } from "@/app/actions";
import { ActionButton } from "@/components/ActionButton";
import { DemoBanner, SignInCard } from "@/components/Gate";
import { PrintButton } from "@/components/PrintButton";
import { PromiseView } from "@/components/PromiseView";
import { PageHead } from "@/components/ui";
import { currentUid } from "@/lib/auth";
import { promiseGaps } from "@/lib/promise";
import { getPromise, isDemo } from "@/lib/repo";

export const dynamic = "force-dynamic";

export default async function SavedPromise({ params }: { params: Promise<{ id: string }> }) {
  const uid = await currentUid();
  if (!uid) return <SignInCard what="看你的飼養承諾書" />;
  const p = await getPromise(uid, (await params).id);
  if (!p) notFound();
  const gaps = promiseGaps(p);
  return (
    <>
      <DemoBanner uid={uid} />
      <PageHead title="飼養承諾書" action={<PrintButton />} />
      <PromiseView p={p} />
      {gaps.length > 0 && (
        <section className="card no-print" style={{ marginTop: 16 }}>
          <h2>還可以更完整</h2>
          <ul className="points small">{gaps.map((g) => <li key={g}>{g}</li>)}</ul>
          <div className="row" style={{ marginTop: 10 }}>
            <Link className="btn small primary" href={p.petId ? `/promise?pet=${p.petId}` : "/promise"}>重新簽一份</Link>
            {p.petId && <Link className="btn small" href={`/change?pet=${p.petId}`}>做生活變動檢查</Link>}
          </div>
        </section>
      )}
      {p.backup && p.petId && (
        <section className="card no-print" style={{ marginTop: 16 }}>
          <h2>讓{p.backup.name}也看得到{p.petName}的照顧資料</h2>
          <p className="small muted">邀請{p.backup.name}加入「家人共同照顧」：看得到照顧日曆、回診日和醫療紀錄，也會一起收到提醒。真的要接手時，就知道牠吃什麼、什麼時候該打疫苗。</p>
          <div className="row" style={{ marginTop: 10 }}><Link className="btn small primary" href="/family">邀請{p.backup.name}</Link></div>
        </section>
      )}
      {!isDemo(uid) && (
        <div className="no-print" style={{ marginTop: 16 }}>
          <ActionButton small label="刪除這份承諾書" confirm="確定要刪除這份承諾書嗎？刪除後無法復原。" run={deletePromiseAction.bind(null, p.id)} />
        </div>
      )}
    </>
  );
}
