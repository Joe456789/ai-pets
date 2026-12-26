import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteChangeAction } from "@/app/actions";
import { ActionButton } from "@/components/ActionButton";
import { ChangeView } from "@/components/ChangeView";
import { DemoBanner, SignInCard } from "@/components/Gate";
import { PrintButton } from "@/components/PrintButton";
import { PageHead } from "@/components/ui";
import { currentUid } from "@/lib/auth";
import { getChange, isDemo } from "@/lib/repo";
import { fmtDate, taipeiDate } from "@/lib/time";

export const metadata = { title: "生活變動檢查" };

export const dynamic = "force-dynamic";

export default async function SavedChange({ params }: { params: Promise<{ id: string }> }) {
  const uid = await currentUid();
  if (!uid) return <SignInCard what="看你的生活變動準備清單" />;
  const c = await getChange(uid, (await params).id);
  if (!c) notFound();
  const remindOn = c.remindOn && c.remindOn >= taipeiDate() ? c.remindOn : null;
  return (
    <>
      <DemoBanner uid={uid} />
      <PageHead
        title="生活變動準備清單"
        sub={`${fmtDate(c.at)} 做的檢查・${c.answers.when}${c.answers.date ? `（${c.answers.date.replaceAll("-", "/")}）` : ""}`}
        action={<span className="row no-print" style={{ gap: 6 }}><PrintButton label="列印" /><Link className="btn small" href={c.petId ? `/change?pet=${c.petId}` : "/change"}>再做一次</Link></span>}
      />
      <ChangeView plan={c.plan} petName={c.petName} change={c.answers.change} aiNote={c.aiNote} remindOn={remindOn} />
      {!isDemo(uid) && (
        <div className="no-print" style={{ marginTop: 16 }}>
          <ActionButton small label="刪除這份準備清單" confirm={`確定要刪除這份準備清單嗎？${remindOn ? "前一週的 LINE 提醒也會取消。" : ""}刪除後無法復原。`} run={deleteChangeAction.bind(null, c.id)} goTo="/me" />
        </div>
      )}
    </>
  );
}
