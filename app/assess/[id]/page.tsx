import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteAssessmentAction } from "@/app/actions";
import { ActionButton } from "@/components/ActionButton";
import { DemoBanner, SignInCard } from "@/components/Gate";
import { PrintButton } from "@/components/PrintButton";
import { ReportView } from "@/components/ReportView";
import { PageHead } from "@/components/ui";
import { currentUid } from "@/lib/auth";
import { prepareFromAssess, prepareQuery, ruleReport } from "@/lib/assessAdvice";
import { lifetimeCost } from "@/lib/lifetimeCost";
import { compareReadiness, costProfileOf } from "@/lib/readiness";
import { getAssessment, isDemo, listAssessments } from "@/lib/repo";
import { fmtDate } from "@/lib/time";

export const metadata = { title: "飼養前評估報告" };

export const dynamic = "force-dynamic";

export default async function SavedReport({ params }: { params: Promise<{ id: string }> }) {
  const uid = await currentUid();
  if (!uid) return <SignInCard what="看你的評估報告" />;
  const a = await getAssessment(uid, (await params).id);
  if (!a) notFound();
  const cost = lifetimeCost(costProfileOf(a.result.fit));
  // 當時 AI 沒寫報告的，用規則補上建議
  const report = a.report ?? ruleReport(a.answers, a.result, cost);
  // 這份之前的那一份（照時間），用來看哪裡變了
  const prev = (await listAssessments(uid)).find((x) => x.at < a.at);
  const change = prev ? compareReadiness(prev, a.result) : null;
  return (
    <>
      <DemoBanner uid={uid} />
      <PageHead title="飼養前評估報告" sub={`${fmtDate(a.at)} 的評估`} action={<span className="row no-print" style={{ gap: 6 }}><PrintButton label="列印" /><Link className="btn small" href="/assess">重新評估</Link></span>} />
      <ReportView result={a.result} cost={cost} report={report} prepareQs={prepareQuery(prepareFromAssess(a.answers, a.result))} change={change} />
      {!isDemo(uid) && (
        <div className="no-print" style={{ marginTop: 16 }}>
          <ActionButton small label="刪除這份評估" confirm="確定要刪除這份評估嗎？刪除後無法復原。" run={deleteAssessmentAction.bind(null, a.id)} goTo="/me" />
        </div>
      )}
    </>
  );
}
