import Link from "next/link";
import { AcceptInvite } from "@/components/FamilyInvite";
import { SignInCard } from "@/components/Gate";
import { PageHead } from "@/components/ui";
import { currentUid } from "@/lib/auth";
import { getInvite, inviteProblem, listCaring } from "@/lib/family";
import { isDemo } from "@/lib/repo";

export const metadata = { title: "加入家人共同照顧" };

export const dynamic = "force-dynamic";

/** 家人打開邀請連結：登入後按「加入」。 */
export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [uid, inv] = await Promise.all([currentUid(), getInvite(token)]);
  const head = <PageHead title="一起照顧毛孩" sub="家人邀請你一起看毛孩的照顧日曆和醫療紀錄，也一起收到 LINE 提醒。" />;
  if (!uid) return <>{head}<SignInCard what="加入一起照顧" /></>;
  // 已經加入過：直接帶過去
  const joined = inv && (await listCaring(uid)).find((f) => f.ownerUid === inv.ownerUid);
  if (joined) return <>{head}<p className="card">你已經在一起照顧了。<Link href={`/family/${joined.id}`}>看{joined.ownerName || "家人"}的毛孩</Link></p></>;
  const problem = isDemo(uid) ? "示範帳號不能加入，請用自己的 LINE 登入。" : inviteProblem(inv, uid);
  return (
    <>
      {head}
      {problem
        ? <><p className="card error-box">{problem}</p><div className="row" style={{ marginTop: 12 }}><Link className="btn small" href="/me">回我的毛孩</Link><Link className="btn small" href="/">看看「從此有你」</Link></div></>
        : <AcceptInvite token={token} ownerName={inv!.ownerName} />}
    </>
  );
}
