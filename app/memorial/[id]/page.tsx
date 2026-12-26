import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { retryMemorialAction, shareMemorialAction } from "@/app/actions";
import { ActionButton } from "@/components/ActionButton";
import { DemoBanner } from "@/components/Gate";
import { CancelMemorial } from "@/components/CancelMemorial";
import { MemorialViewer } from "@/components/MemorialViewer";
import { RealSizeAr } from "@/components/RealSizeAr";
import { ShareLink } from "@/components/ShareLink";
import { TributeEditor } from "@/components/TributeEditor";
import { currentUid, signArTicket } from "@/lib/auth";
import { signedUrl } from "@/lib/media";
import { poseOf } from "@/lib/pose";
import { getMemorial, getPet, isDemo, realPhotoOf } from "@/lib/repo";

export const dynamic = "force-dynamic";

/** 分享連結的預覽標題：有正確的分享碼才寫出名字；紀念頁不給搜尋引擎收錄。 */
export async function generateMetadata({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string }> }): Promise<Metadata> {
  const [{ id }, { t }] = await Promise.all([params, searchParams]);
  const m = await getMemorial(id).catch(() => null);
  const ok = m && ((m.shareToken && t === m.shareToken) || isDemo(m.uid) || (await currentUid()) === m.uid);
  const title = ok ? `${m.petName}${m.keepsake ? "的 3D" : "的 3D 紀念"}｜從此有你` : "3D 紀念｜從此有你";
  return { title: { absolute: title }, robots: { index: false, follow: false }, openGraph: { title, description: "用照片留下牠的樣子：會坐下、握手、睡覺，點一下可以摸摸牠。", siteName: "從此有你", locale: "zh_TW", images: [{ url: "/opengraph-image.png", width: 1200, height: 630 }] } };
}

export default async function MemorialPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string }> }) {
  const [{ id }, { t }] = await Promise.all([params, searchParams]);
  const m = await getMemorial(id);
  if (!m) notFound();
  const uid = await currentUid();
  const owner = uid === m.uid;
  const shared = Boolean(m.shareToken && t && t === m.shareToken);
  // 示範帳號做好的紀念（虛構資料）大家都能看，讓還沒有紀念的人先看看完成的樣子
  const example = !owner && isDemo(m.uid) && m.status === "完成";
  // 不是本人、也沒有正確的分享連結，就當作不存在。
  if (!owner && !shared && !example) notFound();
  const editable = owner && !isDemo(m.uid);
  const pet = await getPet(m.uid, m.petId);
  // 分享頁的訪客沒有登入，私人檔案要帶簽章才讀得到。
  const asset = (u: string) => (u.startsWith("/files/") && !owner ? signedUrl(u) : u);
  const keep = Boolean(m.keepsake);
  const pose = m.status === "完成" && m.glb ? await poseOf(m) : undefined;
  // 工作站排到之後再做（例如 TRELLIS.2 今天的免費額度用完）
  const later = m.status === "排隊中" && m.retryAfter && new Date(m.retryAfter) > new Date()
    ? new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(m.retryAfter))
    : "";
  const years = keep ? "" : pet?.birth ? `${pet.birth.slice(0, 4)} — ${(pet.passedAt ?? m.createdAt).slice(0, 4)}` : "";
  const shareUrl = m.shareToken ? `${(process.env.APP_URL ?? "").replace(/\/$/, "")}/memorial/${m.id}?t=${m.shareToken}` : "";

  return (
    <>
      {owner && <DemoBanner uid={m.uid} />}
      {example && !shared && (
        <p className="notice row between" style={{ marginBottom: 14 }}>
          <span>這是示範用的 3D 紀念，資料是虛構的。你的毛孩也可以這樣留下來。</span>
          <Link className="btn small" href="/memorial">回紀念與告別</Link>
        </p>
      )}
      <article className="memorial">
        {m.status === "完成" && m.glb ? (
          <MemorialViewer url={asset(m.glb)} name={m.petName} pose={pose} />
        ) : (
          <div className="memorial-stage" style={{ display: "grid", placeItems: "center", padding: 20, textAlign: "center" }}>
            <div className="stack" style={{ justifyItems: "center" }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {realPhotoOf(m) && <img src={asset(realPhotoOf(m)!)} alt={`${m.petName}的照片`} style={{ width: 180, height: 180, objectFit: "cover", borderRadius: "50%", border: "4px solid rgba(255,255,255,.25)" }} />}
              <span className="status-pill">{m.status === "失敗" ? "這次沒有做成功" : m.status === "製作中" ? "3D 工作站正在重建牠的樣子…" : later ? `今天的製作量滿了，${later}之後會自動繼續` : "排隊中，輪到時就會開始製作"}</span>
              {m.status === "失敗" && <span className="small">{m.error}</span>}
              {m.status !== "失敗" && <span className="small" style={{ opacity: .8 }}>完成後會用 LINE 通知你。</span>}
            </div>
          </div>
        )}
        <div className="memorial-body">
          <h1>{m.petName}</h1>
          {years && <p className="years">{years}</p>}
          {keep && <p className="years">趁牠還在時留下的 3D</p>}
          {!keep && m.tributeOk && m.tribute && <p className="tribute">{m.tribute}</p>}
          <div className="row" style={{ marginTop: 16 }}>
            {m.status === "完成" && m.glb && <Link className="btn primary" href={`/memorial/${m.id}/ar${!owner && t ? `?t=${t}` : ""}`}>打開鏡頭，讓{m.petName}陪你</Link>}
            {m.status === "完成" && m.glb && <RealSizeAr modelUrl={asset(m.glb)} heightCm={m.heightCm} name={m.petName} pose={pose} externalHref={`/memorial/${m.id}/ar?k=${encodeURIComponent(signArTicket(m.id))}&openExternalBrowser=1`} />}
            {editable && m.status === "失敗" && <ActionButton label="重新排隊" run={retryMemorialAction.bind(null, m.id)} />}
            {editable && keep && <Link className="btn" href={`/pets/${m.petId}/keep`}>重拍</Link>}
          </div>
        </div>
      </article>

      {example && !shared && (
        <section className="card stack" style={{ marginTop: 16 }}>
          <h2 style={{ margin: 0 }}>也想為你的毛孩留下 3D？</h2>
          <p className="small muted">牠還在身邊的話，可以從「我的毛孩」幫牠拍幾個角度；已經離開的話，用手機裡的照片就可以建立紀念。</p>
          <div className="row" style={{ gap: 8 }}>
            <Link className="btn small primary" href="/me">到我的毛孩</Link>
            <Link className="btn small" href="/memorial/new">建立 3D 紀念</Link>
          </div>
        </section>
      )}

      {editable && (
        <div className="stack" style={{ marginTop: 16 }}>
          {m.status !== "完成" && (
            <section className="card stack">
              <h2 style={{ margin: 0 }}>不想做了？</h2>
              <p className="small">還沒做好的 3D 可以取消，這次上傳的照片會一起刪掉。</p>
              <CancelMemorial id={m.id} name={m.petName} back={keep ? `/pets/${m.petId}` : "/memorial"} />
            </section>
          )}
          {!keep && <TributeEditor id={m.id} initial={m.tribute} hasMemories={Boolean(m.memories.trim())} />}
          <section className="card stack">
            <h2 style={{ margin: 0 }}>分享給家人朋友</h2>
            {m.shareToken ? (
              <>
                <p className="small">有這個連結的人都能看這個紀念頁（不能修改）：</p>
                <ShareLink url={shareUrl} message={keep ? `這是${m.petName}的 3D，可以轉著看，也能打開鏡頭讓牠出現在身邊：` : `想念${m.petName}的時候，可以來這裡看看牠：`} />
                <ActionButton small label="關閉分享" run={shareMemorialAction.bind(null, m.id, false)} />
              </>
            ) : (
              <>
                <p className="small muted">預設只有你看得到。開啟後會產生一個分享連結。</p>
                <ActionButton small label="開啟分享連結" run={shareMemorialAction.bind(null, m.id, true)} />
              </>
            )}
          </section>
          {keep ? (
            <section className="card">
              <h2>以後也會在</h2>
              <p className="small muted">這份 3D 會一直留在這裡。很久以後的某一天，如果需要為牠建立紀念，可以直接用這份，不用再找照片。</p>
            </section>
          ) : <section className="card">
            <h2>如果你很難過</h2>
            <p className="small muted">失去陪伴多年的家人，難過很正常，不需要急著走出來。可以和家人朋友聊聊牠，或寫下想對牠說的話。如果悲傷影響到睡眠、工作或生活很久，可以撥打安心專線 1925（24 小時、免付費），和專業的人談談。</p>
          </section>}
        </div>
      )}
      {!owner && <p className="small muted" style={{ marginTop: 14, textAlign: "center" }}>這是 {m.petName} 的{keep ? " 3D " : "紀念"}頁，由「<Link href="/">從此有你</Link>」用照片重建 3D 模型。</p>}
    </>
  );
}
