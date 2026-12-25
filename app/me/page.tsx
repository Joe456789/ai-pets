import Link from "next/link";
import { ActionButton } from "@/components/ActionButton";
import { DemoBanner, SignInCard } from "@/components/Gate";
import { Badge, PageHead, PetAvatar } from "@/components/ui";
import { logoutAction } from "@/app/actions";
import { DeleteAccount } from "@/components/DeleteAccount";
import { canSeeOps } from "@/lib/metrics";
import { listCaring, listFamily } from "@/lib/family";
import { currentUid } from "@/lib/auth";
import { ageYears } from "@/lib/records";
import { dueLabel } from "@/lib/care";
import { getOwner, getPrepare, isDemo, listAssessments, listCare, listChanges, listMemorials, listPets, listPromises, listRecords } from "@/lib/repo";
import { fmtDate, taipeiDate } from "@/lib/time";

export const dynamic = "force-dynamic";

export default async function MePage({ searchParams }: { searchParams: Promise<{ deleted?: string }> }) {
  const uid = await currentUid();
  // 剛刪除帳號：在 LINE 裡會自動用 LINE 重新登入成一個全新的帳號，所以兩種情況都顯示
  const deleted = (await searchParams).deleted === "1" && <p className="ok-box" style={{ marginBottom: 14 }}>你的帳號和所有資料都已經刪除。謝謝你曾經用「從此有你」照顧牠。</p>;
  if (!uid) return <>{deleted}<SignInCard what="管理你的毛孩和紀錄" /></>;
  const [owner, pets, assessments, memorials, care, changes, promises, prepare, family, caring] = await Promise.all([getOwner(uid), listPets(uid), listAssessments(uid), listMemorials(uid), listCare(uid), listChanges(uid), listPromises(uid), getPrepare(uid), listFamily(uid), listCaring(uid)]);
  const hasAlive = pets.some((p) => p.status === "在世");
  const memorialOf = new Map(memorials.filter((m) => !m.keepsake).map((m) => [m.petId, m]));
  const keepOf = new Map(memorials.filter((m) => m.keepsake).map((m) => [m.petId, m]));
  const today = taipeiDate();
  const recordsOf = new Map(await Promise.all(pets.map(async (p) => [p.id, await listRecords(uid, p.id)] as const)));
  const nextVisit = (id: string) => (recordsOf.get(id) ?? []).map((r) => r.followUp).filter((d) => d && d >= today).sort()[0];
  return (
    <>
      {deleted}
      <DemoBanner uid={uid} />
      <PageHead title={`${owner?.displayName ?? "你"}的毛孩`} action={!isDemo(uid) ? <Link className="btn small primary" href="/pets/new">新增毛孩</Link> : undefined} />

      {hasAlive && (
        <section className="card stack" style={{ marginBottom: 16 }}>
          <div className="row between">
            <h2 style={{ margin: 0 }}>接下來的照顧</h2>
            <Link className="btn small" href="/care">{care.length ? "照顧日曆" : "設定提醒"}</Link>
          </div>
          {care.length === 0 && <p className="small muted">加入驅蟲、疫苗、健康檢查，到期前一天用 LINE 提醒你。</p>}
          {care.slice(0, 3).map((c) => {
            const due = dueLabel(c.nextDue, today);
            return (
              <div className="row between" key={c.id}>
                <span>{c.petName}・{c.label}</span>
                <Badge tone={due.tone === "late" ? "bad" : due.tone === "soon" ? "warn" : "muted"}>{due.text}</Badge>
              </div>
            );
          })}
        </section>
      )}

      {caring.length > 0 && (
        <section className="card stack" style={{ marginBottom: 16 }}>
          <h2 style={{ margin: 0 }}>我在幫忙照顧</h2>
          <div className="list">
            {caring.map((f) => (
              <Link className="item" key={f.id} href={`/family/${f.id}`}>
                <div className="grow"><b>{f.ownerName || "家人"}的毛孩</b><br /><span className="small muted">照顧日曆、回診日和醫療紀錄</span></div>
                <span aria-hidden>›</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="list">
        {pets.length === 0 && (
          <div className="card stack">
            <b>還沒有毛孩</b>
            <p className="small muted">已經在養了，就<Link href="/pets/new">新增毛孩</Link>，設好驅蟲、疫苗和回診提醒。還在考慮的話，照這三步走：</p>
            <ol className="points small">
              <li><Link href="/assess">飼養前評估</Link>：三分鐘看看時間、經濟、住處準備好了沒</li>
              <li><Link href="/prepare">養前準備清單</Link>：接回家前要準備什麼、大概要多少錢</li>
              <li><Link href="/promise">飼養承諾書</Link>：寫下照顧一輩子的承諾，先說好緊急時誰能接手</li>
            </ol>
          </div>
        )}
        {pets.map((p) => {
          const age = ageYears(p, p.status === "已離開" && p.passedAt ? new Date(p.passedAt) : undefined);
          const m = memorialOf.get(p.id);
          const next = p.status === "在世" ? nextVisit(p.id) : undefined;
          const count = recordsOf.get(p.id)?.length ?? 0;
          return (
            <div className="item" key={p.id}>
              <PetAvatar name={p.name} photo={p.photo} />
              <div className="grow">
                <div className="row" style={{ gap: 8 }}><b>{p.name}</b><Badge>{p.status}</Badge></div>
                <span className="small muted">{[p.kind, p.size, p.sex, age !== null ? `${age} 歲` : ""].filter(Boolean).join("・")}</span>
                {p.traits?.length ? <span className="tiny" style={{ display: "block" }}>{p.traits.join("・")}</span> : null}
                {next && <span className="next-visit">下次回診 {next.slice(5).replace("-", "/")}</span>}
                <div className="row" style={{ gap: 6, marginTop: 6 }}>
                  <Link className={`btn small ${p.status === "在世" ? "primary" : ""}`} href={`/pets/${p.id}/records`}>醫療紀錄{count ? `（${count}）` : ""}</Link>
                  {p.status === "在世" && <Link className="btn small" href={`/change?pet=${p.id}`}>生活變動</Link>}
                  {!isDemo(uid) && <Link className="btn small" href={`/pets/${p.id}`}>編輯／刪除</Link>}
                  {p.status === "在世" && (keepOf.get(p.id)
                    ? <Link className="btn small" href={`/memorial/${keepOf.get(p.id)!.id}`}>{keepOf.get(p.id)!.status === "完成" ? "牠的 3D" : `3D ${keepOf.get(p.id)!.status}`}</Link>
                    : !isDemo(uid) && <Link className="btn small" href={`/pets/${p.id}/keep`}>幫牠留下 3D</Link>)}
                  {m ? <Link className="btn small" href={`/memorial/${m.id}`}>3D 紀念</Link>
                    : p.status === "已離開" && !isDemo(uid) && <Link className="btn small" href={`/memorial/new?pet=${p.id}`}>建立紀念</Link>}
                </div>
              </div>
            </div>
          );
        })}
      </section>

      {(hasAlive || changes.length > 0) && (
        <section className="card" style={{ marginTop: 18 }}>
          <div className="row between">
            <h2 style={{ margin: 0 }}>生活變動準備清單</h2>
            <Link className="btn small" href="/change">做一次檢查</Link>
          </div>
          {changes.length === 0 && <p className="small muted" style={{ marginTop: 8 }}>要搬家、懷孕、出國或工作變忙時，先做一次，拿到分階段的準備清單。</p>}
          <div className="list" style={{ marginTop: changes.length ? 10 : 0 }}>
            {changes.slice(0, 5).map((c) => (
              <Link className="item" key={c.id} href={`/change/${c.id}`}>
                <div className="grow"><b>{c.petName}・{c.answers.change}</b>　<span className="small muted">{fmtDate(c.at)}</span></div>
                <Badge tone={c.plan.level === "高" ? "bad" : c.plan.level === "中" ? "warn" : "good"}>{`準備：${c.plan.level}`}</Badge>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="card" style={{ marginTop: 18 }}>
        <h2>飼養前評估</h2>
        {assessments.length === 0 && <p className="small muted">還沒做過。<Link href="/assess">現在做</Link></p>}
        <div className="list">
          {assessments.slice(0, 5).map((a) => (
            <Link className="item" key={a.id} href={`/assess/${a.id}`}>
              <div className="grow"><b>{a.result.total} 分</b>　<span className="small muted">{fmtDate(a.at)}</span></div>
              <Badge>{a.result.verdict}</Badge>
            </Link>
          ))}
        </div>
      </section>

      <section className="card" style={{ marginTop: 18 }}>
        <h2>承諾與準備</h2>
        <div className="list">
          <Link className="item" href="/promise">
            <div className="grow"><b>飼養承諾書</b><br /><span className="small muted">{promises.length ? `已經簽了 ${promises.length} 份，每年承諾日會提醒你回顧` : "寫下照顧一輩子的承諾，也先說好緊急時誰能接手"}</span></div>
            <span aria-hidden>›</span>
          </Link>
          <Link className="item" href="/family">
            <div className="grow"><b>家人共同照顧</b><br /><span className="small muted">{family.length ? `${family.length} 位家人一起照顧，也會一起收到提醒` : "邀請家人或緊急照顧人，一起看照顧日曆和紀錄"}</span></div>
            <span aria-hidden>›</span>
          </Link>
          <Link className="item" href="/prepare">
            <div className="grow"><b>養前準備清單</b><br /><span className="small muted">{prepare ? `完成 ${prepare.done.length} 項，接著做下去` : "接回家前、第一週、第一個月要做的事和花費"}</span></div>
            <span aria-hidden>›</span>
          </Link>
          <Link className="item" href="/plans">
            <div className="grow"><b>方案</b><br /><span className="small muted">家庭方案、3D 紀念、合作方案</span></div>
            <span aria-hidden>›</span>
          </Link>
          {canSeeOps(uid) && (
            <Link className="item" href="/ops">
              <div className="grow"><b>營運數據</b><br /><span className="small muted">所有飼主的統計（營運人員才看得到）</span></div>
              <span aria-hidden>›</span>
            </Link>
          )}
        </div>
      </section>

      <section className="card stack" style={{ marginTop: 18 }}>
        <h2 style={{ margin: 0 }}>帳號與隱私</h2>
        <div className="row" style={{ gap: 8 }}>
          <a className="btn small" href="/api/me/export">下載我的資料</a>
          <Link className="btn small" href="/privacy">隱私權政策</Link>
          <Link className="btn small" href="/terms">使用條款</Link>
          <ActionButton small label="登出" run={logoutAction} />
        </div>
        {!isDemo(uid) && <div><DeleteAccount /></div>}
      </section>
    </>
  );
}
