import Link from "next/link";
import { ActionButton } from "@/components/ActionButton";
import { DemoBanner, SignInCard } from "@/components/Gate";
import { Badge, PageHead, PetAvatar } from "@/components/ui";
import { logoutAction, setLessonOffAction } from "@/app/actions";
import { DeleteAccount } from "@/components/DeleteAccount";
import { canSeeOps } from "@/lib/metrics";
import { listCaring, listFamily } from "@/lib/family";
import { currentUid } from "@/lib/auth";
import { ageYears } from "@/lib/records";
import { ageShort } from "@/lib/visit";
import { daysBetween, dueLabel } from "@/lib/care";
import { nextReview } from "@/lib/promise";
import { getOwner, getPrepare, isDemo, latestPromisePerPet, listAssessments, listCare, listChanges, listMemorials, listPets, listPromises, listRecords } from "@/lib/repo";
import { fmtDate, taipeiDate } from "@/lib/time";

export const metadata = { title: "我的毛孩" };

export const dynamic = "force-dynamic";

export default async function MePage({ searchParams }: { searchParams: Promise<{ deleted?: string; added?: string }> }) {
  const uid = await currentUid();
  // 剛刪除帳號：在 LINE 裡會自動用 LINE 重新登入成一個全新的帳號，所以兩種情況都顯示
  const sp = await searchParams;
  const deleted = sp.deleted === "1" && <p className="ok-box" style={{ marginBottom: 14 }}>你的帳號和所有資料都已經刪除。謝謝你曾經用「從此有你」照顧牠。</p>;
  if (!uid) return <>{deleted}<PageHead title="我的毛孩" sub="每隻毛孩的醫療紀錄、照顧提醒、看診摘要和承諾書，都放在這裡。" /><SignInCard what="管理你的毛孩和紀錄" /></>;
  const [owner, pets, assessments, memorials, care, changes, promises, prepare, family, caring] = await Promise.all([getOwner(uid), listPets(uid), listAssessments(uid), listMemorials(uid), listCare(uid), listChanges(uid), listPromises(uid), getPrepare(uid), listFamily(uid), listCaring(uid)]);
  const hasAlive = pets.some((p) => p.status === "在世");
  // 剛新增的毛孩：告訴他存好了，下一步可以做什麼
  const justAdded = sp.added ? pets.find((p) => p.id === sp.added && p.status === "在世") : undefined;
  const memorialOf = new Map(memorials.filter((m) => !m.keepsake).map((m) => [m.petId, m]));
  const keepOf = new Map(memorials.filter((m) => m.keepsake).map((m) => [m.petId, m]));
  const today = taipeiDate();
  const recordsOf = new Map(await Promise.all(pets.map(async (p) => [p.id, await listRecords(uid, p.id)] as const)));
  const nextVisit = (id: string) => (recordsOf.get(id) ?? []).map((r) => r.followUp).filter((d) => d && d >= today).sort()[0];
  const unlinked = hasAlive && !isDemo(uid) ? promises.find((p) => !p.petId) : undefined;
  // 照顧項目和回診放在一起，照日期排，最多 4 件
  const upcoming = [
    ...care.map((c) => ({ key: c.id, date: c.nextDue, text: `${c.petName}・${c.label}`, href: "/care" })),
    ...pets.filter((p) => p.status === "在世").flatMap((p) => { const d = nextVisit(p.id); return d ? [{ key: `v-${p.id}`, date: d, text: `${p.name}・回診`, href: `/pets/${p.id}/records` }] : []; }),
    // 承諾書快滿一年（一個月內）：每隻在世的毛孩最新那份
    // 示範帳號只能看、不能按「看過了」，承諾書回顧不放進來（不然會一直顯示逾期）
    ...latestPromisePerPet(isDemo(uid) ? [] : promises).filter((p) => p.petId && pets.some((x) => x.id === p.petId && x.status === "在世"))
      .flatMap((p) => { const d = nextReview(p); return daysBetween(today, d) <= 30 ? [{ key: `pr-${p.id}`, date: d, text: `${p.petName}・承諾書回顧`, href: `/promise/${p.id}` }] : []; }),
  ].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4);
  return (
    <>
      {deleted}
      <DemoBanner uid={uid} />
      {justAdded && (
        <p className="ok-box" role="status" style={{ marginBottom: 14 }}>
          已新增{justAdded.name}！接下來可以<Link href="/care">設定驅蟲、疫苗提醒</Link>，或<Link href={`/pets/${justAdded.id}/records`}>記下第一筆醫療紀錄</Link>。
        </p>
      )}
      <PageHead title={`${owner?.displayName ?? "你"}的毛孩`} action={!isDemo(uid) && pets.length > 0 ? <Link className="btn small primary" href="/pets/new">新增毛孩</Link> : undefined} />

      {hasAlive && (
        <section className="card stack" style={{ marginBottom: 16 }}>
          <div className="row between">
            <h2 style={{ margin: 0 }}>接下來的照顧</h2>
            <Link className="btn small" href="/care">{care.length ? "照顧日曆" : "設定提醒"}</Link>
          </div>
          {care.length === 0 && upcoming.length === 0 && <p className="small muted">加入驅蟲、疫苗、健康檢查，到期前一天用 LINE 提醒你。</p>}
          {upcoming.map((u) => {
            const due = dueLabel(u.date, today);
            return (
              <Link className="row between upcoming-row" key={u.key} href={u.href}>
                <span>{u.text}</span>
                <Badge tone={due.tone === "late" ? "bad" : due.tone === "soon" ? "warn" : "muted"}>{due.text}</Badge>
              </Link>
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
            <h2 style={{ margin: 0 }}>從這裡開始</h2>
            <div className="start-now">
              <div className="grow"><b>已經在養了</b><br /><span className="small muted">新增毛孩，設好驅蟲、疫苗和回診提醒，醫療紀錄也有地方放。</span></div>
              <Link className="btn small primary" href="/pets/new">新增毛孩</Link>
            </div>
            <p className="small" style={{ margin: "4px 0 0" }}><b>還在考慮</b>　照這三步走，不急著決定：</p>
            <div className="list start-steps">
              {([["/assess", "飼養前評估", "三分鐘看看時間、經濟、住處準備好了沒"], ["/prepare", "養前準備清單", "接回家前要準備什麼、大概要多少錢"], ["/promise", "飼養承諾書", "寫下照顧一輩子的承諾，先說好緊急時誰能接手"]] as const).map(([href, t, d], i) => (
                <Link className="item" key={href} href={href}>
                  <span className="step-no" aria-hidden>{i + 1}</span>
                  <div className="grow"><b>{t}</b><br /><span className="small muted">{d}</span></div>
                  <span aria-hidden>›</span>
                </Link>
              ))}
            </div>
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
                <span className="small muted">{[p.kind, p.size, p.sex, age === null ? "" : p.status === "在世" ? ageShort(p.birth, today) : `${age} 歲`].filter(Boolean).join("・")}</span>
                {p.traits?.length ? <span className="tiny" style={{ display: "block" }}>{p.traits.join("・")}</span> : null}
                {next && <span className="next-visit">下次回診 {next.slice(5).replace("-", "/")}</span>}
                <div className="row" style={{ gap: 6, marginTop: 6 }}>
                  <Link className={`btn small ${p.status === "在世" ? "primary" : ""}`} href={`/pets/${p.id}/records`}>醫療紀錄{count ? `（${count}）` : ""}</Link>
                  {p.status === "在世" && count > 0 && <Link className="btn small" href={`/pets/${p.id}/visit`}>看診摘要</Link>}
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

      {/* 還沒有毛孩也還沒評估：上面「從這裡開始」已經有評估，不重複 */}
      {(assessments.length > 0 || pets.length > 0) && <section className="card" style={{ marginTop: 18 }}>
        <h2>飼養前評估</h2>
        {assessments.length === 0 && <p className="small muted">{hasAlive ? "想再養一隻之前，先做一次，看看時間、空間和花費還夠不夠。" : "還沒做過。"}<Link href="/assess">現在做</Link></p>}
        <div className="list">
          {assessments.slice(0, 5).map((a, i) => {
            // 跟前一次比（清單是新的在上面）
            const prev = assessments[i + 1];
            const diff = prev ? a.result.total - prev.result.total : 0;
            return (
              <Link className="item" key={a.id} href={`/assess/${a.id}`}>
                <div className="grow">
                  <b>{a.result.total} 分</b>
                  {diff !== 0 && <span className={`score-diff ${diff > 0 ? "up" : "down"}`}>{diff > 0 ? `比上次 +${diff}` : `比上次 ${diff}`}</span>}
                  　<span className="small muted">{fmtDate(a.at)}</span>
                </div>
                <Badge>{a.result.verdict}</Badge>
              </Link>
            );
          })}
        </div>
      </section>}

      <section className="card" style={{ marginTop: 18 }}>
        <h2>承諾與準備</h2>
        <div className="list">
          {/* 還沒養時簽的承諾書，現在有毛孩了：直接帶去連到牠 */}
          {unlinked && (
            <Link className="item" href={`/promise/${unlinked.id}`}>
              <div className="grow"><b>把承諾書連到你的毛孩</b><br /><span className="small muted">{`${fmtDate(unlinked.at)} 簽給「${unlinked.petName}」的承諾，接牠回家了嗎？`}</span></div>
              <span className="btn small primary">連到牠</span>
            </Link>
          )}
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
        {!isDemo(uid) && (
          <div className="row between" style={{ gap: 10, padding: "10px 0", borderTop: "1px solid var(--line)" }}>
            <span className="small grow"><b>LINE 小學堂推播</b>　{owner?.lessonOff ? "已關閉（照顧和回診提醒照常傳）" : "每月一課，毛孩到了重要月齡也會推"}</span>
            <ActionButton small label={owner?.lessonOff ? "重新開啟" : "不要主動推"} run={setLessonOffAction.bind(null, !owner?.lessonOff)} />
          </div>
        )}
        {!isDemo(uid) && <div><DeleteAccount /></div>}
      </section>
    </>
  );
}
