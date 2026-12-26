import { WaitlistForm } from "@/components/WaitlistForm";
import { PageHead } from "@/components/ui";
import { currentUid } from "@/lib/auth";
import { INTERESTS, PLANS, type Interest } from "@/lib/plans";
import { isDemo } from "@/lib/repo";

export const metadata = { title: "方案" };

export const dynamic = "force-dynamic";

/** 方案與收費：跟終養不棄養直接有關的功能永遠免費；家庭多人使用和 3D 紀念這類有額外成本的才收費。付費還沒開放，先收等候名單。 */
export default async function PlansPage({ searchParams }: { searchParams: Promise<{ want?: string }> }) {
  const uid = await currentUid();
  const want = (await searchParams).want;
  const initial = (INTERESTS as readonly string[]).includes(want ?? "") ? (want as Interest) : undefined;
  return (
    <>
      <PageHead title="方案" sub="讓毛孩不被放棄的功能，永遠免費。一家人一起照顧、或想留下牠 3D 樣子的時候，再選需要的方案。" />
      <div className="plans">
        {PLANS.map((p) => (
          <section key={p.key} className={`card plan ${p.key === "free" ? "plan-free" : ""}`}>
            <p className="tiny">{p.who}</p>
            <h2 style={{ margin: "2px 0 0" }}>{p.name}</h2>
            <p className="plan-price">{p.price}{p.priceNote && <span className="tiny">　{p.priceNote}</span>}</p>
            <ul className="points small">{p.features.map((f) => <li key={f}>{f}</li>)}</ul>
            {p.interest
              ? <a className="btn small" href={`/plans?want=${encodeURIComponent(p.interest)}#waitlist`}>{p.key === "partner" ? "洽談合作" : "開放時通知我"}</a>
              : <a className="btn small primary" href="/assess">現在就開始</a>}
          </section>
        ))}
      </div>
      <p className="tiny" style={{ margin: "10px 0 18px" }}>價格還在規劃中，正式開放前可能調整；目前所有功能都可以免費使用。</p>

      <section className="card" style={{ marginBottom: 16 }}>
        <h2>為什麼這樣收費</h2>
        <ul className="points small muted">
          <li>評估、承諾書、提醒這些是防止棄養最有用的，不能因為錢而用不到，所以永遠免費。</li>
          <li>AI 整理單據、畫 3D 的四個角度、重建 3D 模型都有實際的運算成本；一家人一起用，提醒和資料也會多好幾倍。</li>
          <li>我們不賣資料、不放廣告、不推薦特定品牌。合作單位只會看到匿名的統計。</li>
        </ul>
      </section>

      <WaitlistForm key={initial ?? "none"} signedIn={Boolean(uid && !isDemo(uid))} initial={initial} />
    </>
  );
}
