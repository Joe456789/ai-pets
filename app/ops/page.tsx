import { notFound } from "next/navigation";
import { PageHead } from "@/components/ui";
import { currentUid } from "@/lib/auth";
import { canSeeOps, snapshot, summarize, type Count } from "@/lib/metrics";

export const dynamic = "force-dynamic";

const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "—");

/** 一列一個名字、一條長條、一個數字。長條都用同一個顏色，比的是長短。 */
function MeterList({ rows, total, unit = "" }: { rows: Count[]; total?: number; unit?: string }) {
  const max = Math.max(1, total ?? Math.max(...rows.map((r) => r.n), 0));
  if (!rows.length) return <p className="small muted">還沒有資料。</p>;
  return (
    <div className="meters">
      {rows.map((r) => (
        <div className="meter" key={r.label} title={`${r.label}：${r.n.toLocaleString()}${unit}${total ? `（${pct(r.n, total)}）` : ""}`}>
          <span className="meter-name">{r.label}</span>
          <span className="meter-track">{r.n > 0 && <span className="meter-fill" style={{ width: `${(r.n / max) * 100}%` }} />}</span>
          <span className="meter-num">{r.n.toLocaleString()}{unit}{total ? <span className="tiny">　{pct(r.n, total)}</span> : null}</span>
        </div>
      ))}
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="stat">
      <span className="tiny">{label}</span>
      <b>{value}</b>
      {sub && <span className="tiny">{sub}</span>}
    </div>
  );
}

/** 營運數據：只有統計數字，不出現任何飼主的內容。不含示範帳號。 */
export default async function OpsPage() {
  const uid = await currentUid();
  if (!canSeeOps(uid)) notFound();
  const m = summarize(await snapshot());
  const maxWeek = Math.max(1, ...m.weekly.map((w) => w.n));
  const last = m.weekly.at(-1)!;
  return (
    <>
      <PageHead title="營運數據" sub="所有飼主的統計（不含示範帳號）。只看數字，不看任何人的內容。" />
      <div className="stats">
        <Stat label="飼主" value={m.owners.toLocaleString()} sub={`近 30 天 +${m.newOwners30d}`} />
        <Stat label="在世的毛孩" value={m.pets.alive.toLocaleString()} sub={`已離開 ${m.pets.passed}`} />
        <Stat label="飼養前評估（登入後做的）" value={m.assessments.total.toLocaleString()} />
        <Stat label="飼養承諾書" value={m.promises.total.toLocaleString()} sub={`有說好的緊急照顧人 ${m.promises.agreed}・滿一年回顧過 ${m.promises.reviewed}`} />
        <Stat label="本月 AI 呼叫" value={m.ai.calls.toLocaleString()} sub={`約 NT$ ${m.ai.costTwd.toLocaleString()}`} />
      </div>

      <section className="card" style={{ marginTop: 16 }}>
        <h2>責任飼養漏斗</h2>
        <p className="small muted">從加入到「臨時不能照顧時也有人接手」。每一步都是降低棄養風險的行動。</p>
        <MeterList rows={m.funnel} total={m.funnel[0].n} />
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <h2>每週新加入的飼主</h2>
        <div className="cols" role="img" aria-label={`最近 8 週每週新加入的飼主：${m.weekly.map((w) => `${w.label} 那週 ${w.n} 位`).join("，")}`}>
          {m.weekly.map((w) => (
            <div className="col" key={w.label} title={`${w.label} 那週：${w.n} 位`}>
              {w.n > 0 ? <span className="col-bar" style={{ height: `${(w.n / maxWeek) * 100}%` }} /> : <span />}
              <span className="tiny">{w.label}</span>
            </div>
          ))}
        </div>
        <p className="tiny" style={{ marginTop: 6 }}>這週（{last.label} 起）新加入 {last.n} 位。</p>
        <details className="small" style={{ marginTop: 6 }}>
          <summary>看每週的數字</summary>
          <table className="ops-table">
            <thead><tr><th>那一週（週一）</th><th>新加入</th></tr></thead>
            <tbody>{m.weekly.map((w) => <tr key={w.label}><td>{w.label}</td><td>{w.n}</td></tr>)}</tbody>
          </table>
        </details>
      </section>

      <div className="ops-grid">
        <section className="card">
          <h2>評估結果</h2>
          <MeterList rows={m.assessments.verdicts} total={m.assessments.total} />
          <p className="small" style={{ marginTop: 12 }}><b>最常見的高風險</b></p>
          <MeterList rows={m.assessments.topRisks} />
        </section>
        <section className="card">
          <h2>生活變動檢查</h2>
          <p className="small muted">共 {m.changes.total} 次；其中 {m.changes.worried} 次飼主「很擔心」之後養不下去。</p>
          <MeterList rows={m.changes.levels.map((l) => ({ label: `準備程度：${l.label}`, n: l.n }))} total={m.changes.total} />
          <p className="small" style={{ marginTop: 12 }}><b>最常見的變動</b></p>
          <MeterList rows={m.changes.kinds} />
        </section>
        <section className="card">
          <h2>相守的日子</h2>
          <ul className="points small">
            <li>照顧提醒項目 {m.care.items} 個，過期還沒做 {m.care.overdue} 個</li>
            <li>LINE 提醒：已送出 {m.reminders.sent} 則，排程中 {m.reminders.pending} 則</li>
            <li>醫療紀錄 {m.records.total} 筆，合計 NT$ {m.records.spend.toLocaleString()}</li>
            <li>小學堂作答 {m.learn.answers} 次{m.learn.correctRate !== null ? `，答對率 ${m.learn.correctRate}%` : ""}</li>
            <li>用了養前準備清單的飼主 {m.prepares} 位</li>
          </ul>
        </section>
        <section className="card">
          <h2>3D 紀念</h2>
          <MeterList rows={m.memorials.status} />
          <p className="tiny" style={{ marginTop: 8 }}>其中生前留下的 3D：{m.memorials.keepsakes} 份</p>
          <p className="small" style={{ marginTop: 12 }}><b>方案等候名單</b></p>
          <MeterList rows={m.waitlist} unit=" 人" />
        </section>
      </div>
    </>
  );
}
