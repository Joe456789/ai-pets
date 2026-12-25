import Link from "next/link";
import { notFound } from "next/navigation";
import { DemoBanner, SignInCard } from "@/components/Gate";
import { ReportView } from "@/components/ReportView";
import { PageHead } from "@/components/ui";
import { currentUid } from "@/lib/auth";
import { prepareFromAssess, prepareQuery, ruleReport } from "@/lib/assessAdvice";
import { lifetimeCost } from "@/lib/lifetimeCost";
import { costProfileOf } from "@/lib/readiness";
import { getAssessment } from "@/lib/repo";
import { fmtDate } from "@/lib/time";

export const dynamic = "force-dynamic";

export default async function SavedReport({ params }: { params: Promise<{ id: string }> }) {
  const uid = await currentUid();
  if (!uid) return <SignInCard what="看你的評估報告" />;
  const a = await getAssessment(uid, (await params).id);
  if (!a) notFound();
  const cost = lifetimeCost(costProfileOf(a.result.fit));
  // 當時 AI 沒寫報告的，用規則補上建議
  const report = a.report ?? ruleReport(a.answers, a.result, cost);
  return (
    <>
      <DemoBanner uid={uid} />
      <PageHead title="飼養前評估報告" sub={`${fmtDate(a.at)} 的評估`} action={<Link className="btn small" href="/assess">重新評估</Link>} />
      <ReportView result={a.result} cost={cost} report={report} prepareQs={prepareQuery(prepareFromAssess(a.answers, a.result))} />
    </>
  );
}
