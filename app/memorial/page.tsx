import Link from "next/link";
import { DemoBanner, SignInCard } from "@/components/Gate";
import { Badge, PageHead, PetAvatar } from "@/components/ui";
import { currentUid } from "@/lib/auth";
import { isDemo, listMemorials, listPets, realPhotoOf } from "@/lib/repo";

export const metadata = { title: "紀念與告別" };

export const dynamic = "force-dynamic";

export default async function MemorialHome() {
  const uid = await currentUid();
  const intro = <PageHead title="紀念與告別" sub="陪牠走完一生，也是終養的一部分。當牠離開，用你手機裡的照片重建牠的 3D 樣子，留下你們的故事。" />;
  if (!uid) return <>{intro}<SignInCard what="為牠建立紀念" /></>;
  const [all, pets] = await Promise.all([listMemorials(uid), listPets(uid)]);
  // 牠還在時留下的 3D 放在「我的毛孩」，這裡只列紀念
  const memorials = all.filter((m) => !m.keepsake);
  const photoOf = new Map(pets.map((p) => [p.id, p.photo]));
  // 已經離開、還沒有紀念的毛孩：直接帶去為牠建立
  const waiting = pets.filter((p) => p.status === "已離開" && !memorials.some((m) => m.petId === p.id));
  const allAlive = pets.length > 0 && pets.every((p) => p.status === "在世");
  return (
    <>
      <DemoBanner uid={uid} />
      {intro}
      <div className="list">
        {memorials.map((m) => (
          <Link className="item" key={m.id} href={`/memorial/${m.id}`}>
            <PetAvatar name={m.petName} photo={photoOf.get(m.petId) ?? realPhotoOf(m)} />
            <div className="grow"><b>{m.petName}</b><br /><span className="small muted">{m.status === "完成" ? "3D 紀念" : "3D 製作"}</span></div>
            <Badge>{m.status}</Badge>
          </Link>
        ))}
        {!isDemo(uid) && waiting.map((p) => (
          <Link className="item" key={p.id} href={`/memorial/new?pet=${p.id}`}>
            <PetAvatar name={p.name} photo={p.photo} />
            <div className="grow"><b>為{p.name}建立紀念</b><br /><span className="small muted">用照片重建牠的樣子，寫下想對牠說的話</span></div>
            <span aria-hidden>›</span>
          </Link>
        ))}
        {memorials.length === 0 && waiting.length === 0 && <div className="card empty">還沒有紀念。</div>}
        {memorials.length === 0 && !isDemo(uid) && (
          <Link className="item" href="/memorial/demo-memorial-afu">
            <PetAvatar name="阿福" photo="/demo/afu.jpg" />
            <div className="grow"><b>先看看完成的樣子</b><br /><span className="small muted">示範的 3D 紀念：阿福會坐下、握手、睡覺，也能打開鏡頭陪你</span></div>
            <span aria-hidden>›</span>
          </Link>
        )}
      </div>
      {isDemo(uid) ? (
        <p className="small muted" style={{ marginTop: 12 }}>示範帳號不能建立紀念。點上面的阿福，看看完成的 3D 紀念長什麼樣子。</p>
      ) : (
        <div style={{ marginTop: 16 }}>
          {pets.length ? <Link className={`btn ${allAlive ? "" : "primary"}`} href="/memorial/new">建立 3D 紀念</Link> : <p className="small muted">先在「我的毛孩」<Link href="/pets/new">新增毛孩</Link>，才能建立紀念。</p>}
          {allAlive && <p className="small muted" style={{ marginTop: 10 }}>毛孩都還在身邊的話，不用等到離開：在「<Link href="/me">我的毛孩</Link>」按「幫牠留下 3D」，現在就能轉著看、打開鏡頭讓牠陪你。</p>}
        </div>
      )}
      <section className="card home-how">
        <h2>3D 紀念怎麼做</h2>
        <ol>
          <li><b>選幾張牠的照片</b><span>手機裡平常拍的就可以，有正面、側面最好。</span></li>
          <li><b>AI 補畫看不到的角度</b><span>照片不夠的角度由 AI 補畫；蝴蝶結、項圈和衣服會拿掉，做出來比較乾淨。</span></li>
          <li><b>牠會坐下、握手、轉圈、睡覺</b><span>點一下可以摸摸牠；用 iPhone 還能讓牠以真實大小出現在家裡。</span></li>
          <li><b>寫下想對牠說的話</b><span>可以分享給家人朋友一起看，也可以只留給自己。</span></li>
        </ol>
      </section>
    </>
  );
}
