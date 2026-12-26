import Link from "next/link";
import { notFound } from "next/navigation";
import { deletePromiseAction, linkPromiseAction, reviewPromiseAction } from "@/app/actions";
import { ActionButton } from "@/components/ActionButton";
import { DemoBanner, SignInCard } from "@/components/Gate";
import { PrintButton } from "@/components/PrintButton";
import { PromiseView } from "@/components/PromiseView";
import { PageHead } from "@/components/ui";
import { currentUid } from "@/lib/auth";
import { nextReview, promiseGaps } from "@/lib/promise";
import { getPromise, isDemo, latestPromisePerPet, listPets, listPromises } from "@/lib/repo";
import { daysBetween } from "@/lib/care";
import { taipeiDate } from "@/lib/time";

/** 存成 PDF 時檔名就是「給小白的承諾書」。 */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const uid = await currentUid();
  const p = uid ? await getPromise(uid, (await params).id) : null;
  return { title: p ? `給${p.petName}的承諾書` : "承諾書" };
}

export const dynamic = "force-dynamic";

export default async function SavedPromise({ params }: { params: Promise<{ id: string }> }) {
  const uid = await currentUid();
  if (!uid) return <SignInCard what="看你的飼養承諾書" />;
  const p = await getPromise(uid, (await params).id);
  if (!p) notFound();
  const gaps = promiseGaps(p);
  // 還沒養時簽的：接牠回家以後，可以把這份承諾連到牠
  const pets = isDemo(uid) ? [] : await listPets(uid);
  const linkable = !p.petId ? pets.filter((x) => x.status === "在世") : [];
  // 每年回顧：最新的那份、牠還在，快到回顧日（一個月內）或已經過了，才問「內容都還適用嗎」
  const latest = !isDemo(uid) && latestPromisePerPet(await listPromises(uid)).some((x) => x.id === p.id);
  const gone = p.petId && pets.find((x) => x.id === p.petId)?.status === "已離開";
  const reviewSoon = latest && !gone && daysBetween(taipeiDate(), nextReview(p)) <= 30;
  return (
    <>
      <DemoBanner uid={uid} />
      {/* 列印時只印承諾書本身，一張 A4 */}
      <div className="no-print"><PageHead title="飼養承諾書" action={<PrintButton />} /></div>
      {linkable.length > 0 && (
        <section className="card no-print" style={{ marginBottom: 16 }}>
          <h2>已經接牠回家了嗎？</h2>
          <p className="small muted">這份承諾是在還沒養的時候簽的。把它連到牠的資料，名字會改成牠的，滿一年的回顧提醒也會跟著牠。</p>
          <div className="row" style={{ marginTop: 10, gap: 8, flexWrap: "wrap" }}>
            {linkable.slice(0, 6).map((x) => <ActionButton key={x.id} small primary={linkable.length === 1} label={`這是給${x.name}的`} run={linkPromiseAction.bind(null, p.id, x.id)} />)}
          </div>
        </section>
      )}
      {reviewSoon && (
        <section className="card no-print" style={{ marginBottom: 16 }}>
          <h2>一年了，回來看看這份承諾</h2>
          <p className="small muted">緊急照顧人還找得到嗎？備案還適用嗎？都沒變的話，按下面記下這次回顧，明年再提醒你；有變的話，重新簽一份。</p>
          <div className="row" style={{ marginTop: 10, gap: 8 }}>
            <ActionButton small primary label="看過了，內容都還適用" showData run={reviewPromiseAction.bind(null, p.id)} />
            <Link className="btn small" href={p.petId ? `/promise?pet=${p.petId}` : "/promise"}>重新簽一份</Link>
          </div>
        </section>
      )}
      {/* 牠已經離開了：這份承諾做到了，不再提醒補緊急照顧人 */}
      {gone && (
        <section className="card no-print" style={{ marginBottom: 16, background: "var(--moss-soft)" }}>
          <h2 style={{ marginTop: 0 }}>你做到了這份承諾</h2>
          <p className="small" style={{ margin: 0 }}>謝謝你陪{p.petName}走完一輩子。這份承諾書會一直留著，想念的時候可以回來看看。</p>
          <div className="row" style={{ marginTop: 10, gap: 8 }}>
            <Link className="btn small" href="/memorial">紀念與告別</Link>
          </div>
        </section>
      )}
      <PromiseView p={p} />
      {gaps.length > 0 && !gone && (
        <section className="card no-print" style={{ marginTop: 16 }}>
          <h2>還可以更完整</h2>
          <ul className="points small">{gaps.map((g) => <li key={g}>{g}</li>)}</ul>
          <div className="row" style={{ marginTop: 10 }}>
            {/* 還沒問過緊急照顧人：直接用 LINE 問，訊息先寫好（只傳這段話，不會附上承諾書內容） */}
            {p.backup && !p.backup.agreed && !isDemo(uid) && (
              <a className="btn small primary" target="_blank" rel="noreferrer"
                href={`https://line.me/R/share?text=${encodeURIComponent(p.petId
                  ? `我在承諾書寫了你當${p.petName}的緊急照顧人：如果我生病、住院或出國，可以請你先幫忙照顧${p.petName}嗎？`
                  : "我在準備養毛孩，簽了一份飼養承諾書，想請你當緊急照顧人：如果我生病、住院或出國，可以請你先幫忙照顧牠嗎？")}`}>
                用 LINE 問問{p.backup.name}
              </a>
            )}
            <Link className={`btn small ${p.backup && !p.backup.agreed ? "" : "primary"}`} href={p.petId ? `/promise?pet=${p.petId}` : "/promise"}>重新簽一份</Link>
            {p.petId && <Link className="btn small" href={`/change?pet=${p.petId}`}>做生活變動檢查</Link>}
          </div>
        </section>
      )}
      {gaps.length === 0 && !isDemo(uid) && !gone && (
        <section className="card no-print" style={{ marginTop: 16 }}>
          <h2>情況變了嗎？</h2>
          <p className="small muted">搬家、換了緊急照顧人，或想加上新的約定時，可以重新簽一份。新的會放在最上面，舊的可以留著，也可以刪掉。</p>
          <div className="row" style={{ marginTop: 10 }}><Link className="btn small" href={p.petId ? `/promise?pet=${p.petId}` : "/promise"}>重新簽一份</Link></div>
        </section>
      )}
      {p.backup && p.petId && !gone && (
        <section className="card no-print" style={{ marginTop: 16 }}>
          <h2>讓{p.backup.name}也看得到{p.petName}的照顧資料</h2>
          <p className="small muted">邀請{p.backup.name}加入「家人共同照顧」：看得到照顧日曆、回診日和醫療紀錄，也會一起收到提醒。真的要接手時，就知道牠吃什麼、什麼時候該打疫苗。</p>
          <div className="row" style={{ marginTop: 10 }}><Link className="btn small primary" href="/family">邀請{p.backup.name}</Link></div>
        </section>
      )}
      {!isDemo(uid) && (
        <div className="no-print" style={{ marginTop: 16 }}>
          <ActionButton small label="刪除這份承諾書" confirm="確定要刪除這份承諾書嗎？刪除後無法復原。" run={deletePromiseAction.bind(null, p.id)} goTo="/me" />
        </div>
      )}
    </>
  );
}
