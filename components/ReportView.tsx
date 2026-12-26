"use client";
import { useEffect, useState } from "react";
import { Badge, Notice } from "@/components/ui";
import { COST_TABLE, lifetimeCost, type CostProfile, type LifetimeCost } from "@/lib/lifetimeCost";
import type { ReadinessChange } from "@/lib/readiness";
import { taipeiDate } from "@/lib/time";
import type { AssessReport, ReadinessResult } from "@/lib/types";

/** 傳給一起住的人的那段話：分數、花費、最需要先談的事，最後附上評估的網址讓對方也做一次。 */
export function shareText(result: ReadinessResult, cost: LifetimeCost, origin = "") {
  const risks = result.risks.slice(0, 2).map((r) => `・${r.text}`).join("\n");
  return [
    `我做了「從此有你」的飼養前評估：${result.total} 分（${result.verdict}）。`,
    `如果養${result.fit.kind}，一輩子大約要花 ${cost.total.toLocaleString()} 元，平均每月約 ${cost.perMonth.toLocaleString()} 元。`,
    risks && `想先跟你談談這幾件事：\n${risks}`,
    origin && `你也可以做一次：${origin}/assess`,
  ].filter(Boolean).join("\n\n");
}

const colorOf = (v: number) => (v >= 75 ? "var(--moss)" : v >= 55 ? "#c99a2e" : "var(--rose)");

export function ReportView({ result, cost, report, aiError, prepareQs, change }: { result: ReadinessResult; cost: LifetimeCost; report: AssessReport | null; aiError?: string; prepareQs?: string; change?: ReadinessChange | null }) {
  const [profile, setProfile] = useState<CostProfile>(cost.profile);
  const c = profile === cost.profile ? cost : lifetimeCost(profile);
  const byRules = report?.by === "rules";
  const wait = result.verdict === "先等等";
  // 分享的訊息附上網址：伺服器算不出網域，等到瀏覽器再補
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  return (
    <div className="stack">
      <section className="card">
        <div className="verdict">
          <div className="ring" style={{ ["--v" as string]: result.total, ["--c" as string]: colorOf(result.total) }}><b>{result.total}</b></div>
          <div>
            <p className="small muted">飼養準備度</p>
            <h2>{result.verdict}</h2>
          </div>
        </div>
        {change && <ChangeNote change={change} />}
        {report ? (
          <>
            <p style={{ marginTop: 14 }}><span className="ai-tag">{byRules ? "依你的答案整理" : "AI 說明"}</span>　{report.summary}</p>
            {byRules && aiError && <p className="tiny" style={{ marginTop: 6 }}>{aiError}，這份說明是依你的答案和固定規則整理的。</p>}
          </>
        ) : (
          aiError && <p className="small muted" style={{ marginTop: 14 }}>{aiError}</p>
        )}
      </section>

      <section className="card">
        <h2>六個面向</h2>
        <div className="dims">
          {result.dims.map((d) => (
            <div key={d.key}>
              <div className="dim-top"><b>{d.label}</b><span>{d.score}</span></div>
              <div className="dim-bar"><span style={{ width: `${d.score}%`, background: colorOf(d.score) }} /></div>
              <p className="tiny">{d.note}</p>
            </div>
          ))}
        </div>
        <p className="tiny" style={{ marginTop: 10 }}>分數由固定規則計算（時間 20%、經濟 20%、居住 20%、家庭 15%、{result.dims.find((d) => d.key === "future")?.label ?? "未來變動"} 15%、支援 10%），AI 只負責寫說明。<a href="/assess/basis">每一題的依據</a></p>
      </section>

      {result.risks.length > 0 && (
        <section className="card">
          <h2>要先想清楚的地方</h2>
          <div className="stack" style={{ gap: 8 }}>
            {result.risks.map((r) => <div className="risk" key={r.text}><Badge>{r.level}</Badge><span>{r.text}</span></div>)}
          </div>
        </section>
      )}

      <section className="card">
        <h2>可能適合你的類型</h2>
        <p className="small">種類：<b>{result.fit.kind}</b>　體型：<b>{result.fit.size}</b><br />年齡：<b>{result.fit.age}</b>　活動量：<b>{result.fit.energy}</b></p>
        {result.fit.why.length > 0 && <ul className="points small muted" style={{ marginTop: 8 }}>{result.fit.why.map((w) => <li key={w}>{w}</li>)}</ul>}
        <p className="tiny" style={{ marginTop: 8 }}>這是依你的生活條件給的方向。每隻貓狗個性不同，實際見面相處最準。</p>
      </section>

      <section className="card">
        <h2>一輩子大約要花多少</h2>
        <div className="tabs" role="tablist">
          {(Object.keys(COST_TABLE) as CostProfile[]).map((p) => <button key={p} role="tab" aria-selected={p === profile} className={p === profile ? "on" : ""} onClick={() => setProfile(p)}>{p}</button>)}
        </div>
        <p className="cost-total">約 {c.total.toLocaleString()} 元</p>
        <p className="small muted">以平均 {c.years} 年計算，平均每月約 {c.perMonth.toLocaleString()} 元；另外建議準備 {c.emergency.toLocaleString()} 元緊急醫療預備金。</p>
        <table className="cost-lines">
          <tbody>{c.lines.map((l) => <tr key={l.label}><td><b>{l.label}</b><br /><span className="tiny">{l.how}</span></td><td className="num">{l.amount.toLocaleString()} 元</td></tr>)}</tbody>
        </table>
        <p className="tiny" style={{ marginTop: 8 }}>依台灣常見市價粗估，不含重大疾病與意外。實際花費依地區、品種和個體狀況差很多。</p>
      </section>

      {report && (
        <section className="card">
          <h2>{!byRules && <><span className="ai-tag">AI</span> </>}給你的建議</h2>
          {report.strengths.length > 0 && <><p className="small"><b>做得好的地方</b></p><ul className="points small">{report.strengths.map((s) => <li key={s}>{s}</li>)}</ul></>}
          {report.prepare.length > 0 && <><p className="small" style={{ marginTop: 10 }}><b>開始前先準備</b></p><ul className="points small">{report.prepare.map((s) => <li key={s}>{s}</li>)}</ul></>}
          {report.ifNotReady.length > 0 && <><p className="small" style={{ marginTop: 10 }}><b>改變這些，就更適合了</b></p><ul className="points small">{report.ifNotReady.map((s) => <li key={s}>{s}</li>)}</ul></>}
        </section>
      )}
      <section className="card no-print">
        <h2>下一步</h2>
        <div className="list">
          {wait && <a className="item" href="/assess"><div className="grow"><b>條件準備好了，再評估一次</b><br /><span className="small muted">先把「要先想清楚的地方」處理好，分數會跟著變</span></div><span aria-hidden>›</span></a>}
          <a className="item" href={`/prepare${prepareQs ? `?${prepareQs}` : ""}`}><div className="grow"><b>養前準備清單</b><br /><span className="small muted">{wait ? "先看看接牠回家要準備什麼、要多少錢" : "接回家前、第一週、第一個月要做的事，已經帶入你的條件"}</span></div><span aria-hidden>›</span></a>
          <a className="item" target="_blank" rel="noreferrer" href={`https://line.me/R/share?text=${encodeURIComponent(shareText(result, c, origin))}`}>
            <div className="grow"><b>用 LINE 和一起住的人討論</b><br /><span className="small muted">把分數、花費和要先談的事傳給家人、室友或另一半，訊息先寫好了</span></div><span aria-hidden>›</span>
          </a>
          {!wait && <a className="item" href="/promise"><div className="grow"><b>簽一份飼養承諾書</b><br /><span className="small muted">寫下照顧一輩子的承諾，也先說好緊急時誰能接手</span></div><span aria-hidden>›</span></a>}
          <a className="item" href="/learn"><div className="grow"><b>飼主小學堂</b><br /><span className="small muted">每次幾分鐘，先學會照顧的基本功</span></div><span aria-hidden>›</span></a>
        </div>
      </section>
      <Notice />
    </div>
  );
}

/** 跟上一次評估比：準備得更好了，要讓他看得到。 */
function ChangeNote({ change }: { change: ReadinessChange }) {
  const day = taipeiDate(change.since).replaceAll("-", "/");
  const t = change.total;
  const head = t > 0 ? `比上次（${day}）多了 ${t} 分` : t < 0 ? `比上次（${day}）少了 ${-t} 分` : `跟上次（${day}）一樣`;
  return (
    <div className={`readiness-change ${t > 0 ? "up" : t < 0 ? "down" : ""}`}>
      <b>{head}</b>
      {change.dims.length > 0 && (
        <ul>
          {change.dims.map((d) => <li key={d.label}>{d.label} {d.from} → {d.to}{d.to > d.from ? "（進步了）" : ""}</li>)}
        </ul>
      )}
      {t > 0 && <span className="tiny">你正在一步步準備好，這很不容易。</span>}
    </div>
  );
}

