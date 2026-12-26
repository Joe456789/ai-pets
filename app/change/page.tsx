import Link from "next/link";
import { ChangeForm } from "@/components/ChangeForm";
import { DemoBanner } from "@/components/Gate";
import { Badge, PageHead } from "@/components/ui";
import { currentUid } from "@/lib/auth";
import { listChanges, listPets } from "@/lib/repo";
import { fmtDate, taipeiDate } from "@/lib/time";

export const metadata = { title: "生活變動檢查" };

export const dynamic = "force-dynamic";

/** 生活變動檢查。不用登入也能做；登入後可以選自己的毛孩、存檔、設提醒。 */
export default async function ChangePage({ searchParams }: { searchParams: Promise<{ pet?: string }> }) {
  const uid = await currentUid();
  const [all, saved] = uid ? await Promise.all([listPets(uid), listChanges(uid)]) : [[], []];
  const pets = all.filter((p) => p.status === "在世").map((p) => ({ id: p.id, name: p.name, kind: p.kind }));
  const { pet } = await searchParams;
  // 只有一隻毛孩，或從毛孩卡片點進來的，不用再選是哪一隻：少一題
  const count = pets.some((p) => p.id === pet) || pets.length === 1 ? 6 : 7;
  return (
    <>
      {uid && <DemoBanner uid={uid} />}
      <PageHead title="生活變動檢查" sub={`搬家、懷孕、出國、工作變忙、經濟變緊……生活有變動，是很多人放棄毛孩的時候。回答 ${count} 個問題，拿到分階段的準備清單，讓牠可以繼續留在你身邊。`} />
      {/* 存過的清單：回來看還沒做的事，不用重做一次 */}
      {saved.length > 0 && (
        <section className="card stack" style={{ marginBottom: 16 }}>
          <h2 style={{ margin: 0 }}>你存過的準備清單</h2>
          <div className="list">
            {saved.slice(0, 3).map((c) => (
              <Link className="item" key={c.id} href={`/change/${c.id}`}>
                <div className="grow"><b>{c.petName}・{c.answers.change}</b>　<span className="small muted">{fmtDate(c.at)}</span></div>
                <Badge tone={c.plan.level === "高" ? "bad" : c.plan.level === "中" ? "warn" : "good"}>{`準備：${c.plan.level}`}</Badge>
              </Link>
            ))}
          </div>
          <p className="tiny" style={{ margin: 0 }}>又有新的變動，就在下面再做一次。</p>
        </section>
      )}
      <ChangeForm pets={pets} initialPet={pet} today={taipeiDate()} />
    </>
  );
}
