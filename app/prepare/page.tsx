import { DemoBanner } from "@/components/Gate";
import { PrepareForm } from "@/components/PrepareForm";
import { PageHead } from "@/components/ui";
import { parsePrepareQuery } from "@/lib/assessAdvice";
import { currentUid } from "@/lib/auth";
import { getPrepare, isDemo } from "@/lib/repo";

export const metadata = { title: "養前準備清單" };

export const dynamic = "force-dynamic";

/** 養前準備清單：決定要養之後，接回家前、第一週、第一個月要做的事和要準備的錢。不用登入也能用。 */
export default async function PreparePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const uid = await currentUid();
  const saved = uid ? await getPrepare(uid) : null;
  // 從評估結果點過來的，先帶入評估時的條件
  const fromAssess = parsePrepareQuery(await searchParams);
  const initial = fromAssess ?? saved?.answers;
  return (
    <>
      {uid && <DemoBanner uid={uid} />}
      <PageHead title="養前準備清單" sub="決定要養了？接牠回家前把這些準備好，第一週和第一個月也照著做。很多手忙腳亂、甚至後悔，都是因為沒準備就接回家。" />
      {fromAssess && <p className="ok-box small" style={{ marginBottom: 12 }}>已經帶入你在飼養前評估填的條件，可以再自己調整。</p>}
      {/* key 只跟著網址帶進來的條件換（從評估點過來時要重新帶入）。不能用存檔的內容當 key：
          存檔後頁面重新整理，key 一變表單就重建，「已存到你的帳號」會消失，那一瞬間剛勾的也會不見。 */}
      <PrepareForm key={fromAssess ? JSON.stringify(fromAssess) : "saved"} initial={initial} initialDone={saved?.done} canSave={Boolean(uid && !isDemo(uid))} />
    </>
  );
}
