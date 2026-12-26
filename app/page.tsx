import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { inLine, liffTarget } from "@/lib/liffState";

// 加好友網址是部署後才設定的環境變數，不能在建置時就固定下來。
export const dynamic = "force-dynamic";

/** 三個階段：一句話說明＋可以直接點的功能（評審和沒登入的人多半從這頁進來，2026-12-26 改版） */
const STAGES = [
  {
    n: "1", cls: "", tag: "相遇之前", title: "先想清楚，再決定要不要養",
    body: "15 題看時間、經濟、住處和家人，規則算出準備度和風險，AI 寫成白話，再估算一輩子的花費，結果可以用 LINE 傳給一起住的人討論。決定要養，就照清單準備、簽下承諾，每年回來看一次。",
    links: [["/assess", "飼養前評估"], ["/prepare", "養前準備清單"], ["/promise", "飼養承諾書"], ["/assess/basis", "評估的依據"]],
  },
  {
    n: "2", cls: "mid", tag: "相守的日子", title: "在對的時間提醒，生活改變時一步步準備",
    body: "驅蟲、疫苗、健檢到期前一天用 LINE 提醒，也能加到手機行事曆。拍下單據，AI 照原文整理成紀錄；換醫院時打開看診摘要。家人也能一起照顧。",
    links: [["/care", "照顧日曆"], ["/change", "生活變動檢查"], ["/learn", "飼主小學堂"], ["/family", "家人共同照顧"]],
  },
  {
    n: "3", cls: "end", tag: "好好說再見", title: "用照片留下牠的 3D",
    body: "AI 依飼主的照片畫出同一個姿勢的四個角度，確認像牠才重建 3D。牠會坐下、握手、睡覺，也能用手機讓牠陪在身邊。",
    links: [["/memorial", "紀念與告別"]],
  },
] as const;

const STATS = [["15 題", "飼養前評估"], ["8 種", "生活變動檢查"], ["21 堂", "飼主小學堂"], ["12 種", "3D 毛孩的動作"]] as const;

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // 從 LINE 打開時，proxy.ts 已經先轉走了；這裡是保險。
  const target = liffTarget(await searchParams);
  if (target) redirect(target);
  if (inLine((await headers()).get("user-agent"))) redirect("/me");
  const addUrl = process.env.LINE_ADD_URL;
  return (
    <>
      <section className="home-hero">
        <div className="home-hero-text">
          <p className="home-eyebrow">一個 LINE 帳號，陪你和毛孩走一輩子</p>
          <h1>從此有你，<br />就是一輩子。</h1>
          <p className="home-lead">很多貓狗不是一開始就被放棄，而是在生活改變的時候。「從此有你」用 AI 陪你在養之前想清楚、養的時候把照顧記下來，到最後好好說再見。</p>
          <div className="row home-cta">
            {addUrl && <a className="btn primary" href={addUrl}>加入 LINE 好友</a>}
            <Link className="btn primary-soft" href="/demo">看示範帳號（不用登入）</Link>
            {!addUrl && <Link className="btn" href="/assess">先做飼養前評估</Link>}
          </div>
          <p className="small muted home-note">{addUrl && <><Link href="/assess">先做飼養前評估</Link>（三分鐘，不用登入）・</>}不用下載 App；評估、準備清單和承諾書不用登入也能用。</p>
        </div>
        <div className="home-phones" aria-hidden>
          <div className="phone side"><img src="/home/report.jpg" alt="飼養前評估報告的畫面" width={520} height={1013} /></div>
          <div className="phone front"><img src="/home/memorial.jpg" alt="3D 紀念頁的畫面：阿福站著，下面有動作按鈕" width={520} height={1013} /></div>
          <div className="phone side"><img src="/home/care.jpg" alt="照顧日曆的畫面" width={520} height={1013} /></div>
        </div>
      </section>

      <ul className="home-stats">
        {STATS.map(([num, label]) => <li key={label}><b>{num}</b><span>{label}</span></li>)}
      </ul>

      <h2 className="home-h2">從相遇到說再見，三個階段都陪著你</h2>
      <div className="journey">
        {STAGES.map((s) => (
          <section key={s.n} className={`step ${s.cls}`}>
            <span className="step-n">{s.n}</span>
            <span className="tag">{s.tag}</span>
            <h3>{s.title}</h3>
            <p>{s.body}</p>
            <div className="step-links">
              {s.links.map(([href, label]) => <Link key={href} className="chip" href={href}>{label} ›</Link>)}
            </div>
          </section>
        ))}
      </div>

      <section className="card home-how">
        <h2>怎麼開始</h2>
        <ol>
          <li><b>加入 LINE 好友</b><span>搜尋官方帳號，或掃描 QR code。</span></li>
          <li><b>點下面的選單</b><span>評估、毛孩、小學堂、紀念都在裡面，用 LINE 身分登入，不用另外註冊。</span></li>
          <li><b>新增你的毛孩</b><span>設好驅蟲、疫苗和健檢，之後到期前一天會提醒你。</span></li>
        </ol>
      </section>

      <section className="card" style={{ marginTop: 14 }}>
        <h2>為什麼要做這件事</h2>
        <p className="muted small" style={{ marginTop: 6 }}>搬家、經濟壓力、家人反對、生小孩、醫療費用，是飼主放棄貓狗時常說出的理由，其中很多在養之前就看得到。從評估開始想清楚，養了之後把照顧和花費記下來，就更有機會陪牠走完一生。</p>
      </section>
    </>
  );
}
