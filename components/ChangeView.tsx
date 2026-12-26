import { Badge, Notice } from "@/components/ui";
import type { ChangePhase, ChangePlan } from "@/lib/types";

const PHASES: { key: ChangePhase; title: string }[] = [
  { key: "現在", title: "現在就可以做" },
  { key: "變動前", title: "變動之前" },
  { key: "變動後", title: "變動之後" },
];
const TONE = { 低: "good", 中: "warn", 高: "bad" } as const;

// 用 LINE 請人幫忙時的開頭（「我最近要搬家，…」）
const ASK: Record<string, string> = {
  搬家: "要搬家", 懷孕或家裡有新生兒: "家裡要有新生兒", 出國或長時間不在家: "要出國一陣子", 工作變忙或輪班: "工作變得比較忙",
  經濟變緊: "手頭比較緊", 結婚或同居: "要和另一半一起住", 家人過敏或生病: "家裡有人過敏或生病", 自己生病或體力變差: "身體不太好",
};
const askText = (change: string, petName: string) =>
  `我最近${ASK[change] ?? "生活有些變動"}，${petName}可能需要有人幫忙照顧一陣子。到時候可以拜託你嗎？`;

/** 生活變動檢查的結果：程度、AI 的一段話、分階段清單、可以找誰。剛做完和存檔後看都用這個。 */
export function ChangeView({ plan, petName, change, aiNote, aiError, remindOn }: {
  plan: ChangePlan; petName: string; change: string; aiNote: string | null; aiError?: string; remindOn?: string | null;
}) {
  // 沒有 AI 說明時（AI 暫停或失敗），從清單挑出最該先做的一件事
  const first = plan.steps.find((s) => s.phase === "現在")?.text ?? plan.steps[0]?.text;
  return (
    <div className="stack">
      <section className="card stack">
        <div className="row between">
          <h2 style={{ margin: 0 }}>{petName}・{change}</h2>
          <Badge tone={TONE[plan.level]}>{`需要準備：${plan.level}`}</Badge>
        </div>
        <p>{plan.headline}</p>
        {plan.why.length > 0 && <p className="small muted">主要原因：{plan.why.join("、")}</p>}
        {aiNote ? <p><span className="ai-tag">AI 說明</span>　{aiNote}</p> : first && <p><span className="ai-tag">先做這件事</span>　{first}</p>}
        {!aiNote && aiError && <p className="tiny">{aiError}，上面這件事是從清單裡挑出來的。</p>}
        {remindOn && <p className="small">已設好提醒：{remindOn.slice(5).replace("-", "/")} 會用 LINE 提醒你再看一次這份清單。</p>}
      </section>

      {PHASES.map(({ key, title }) => {
        const list = plan.steps.filter((s) => s.phase === key);
        if (!list.length) return null;
        return (
          <section className="card" key={key}>
            <h2>{title}</h2>
            <ul className="points">{list.map((s) => <li key={s.text}>{s.text}</li>)}</ul>
          </section>
        );
      })}

      <section className="card">
        <h2>可以找誰幫忙</h2>
        <ul className="points small">{plan.help.map((h) => <li key={h}>{h}</li>)}</ul>
        <a className="btn small no-print" style={{ marginTop: 4 }} target="_blank" rel="noreferrer"
          href={`https://line.me/R/share?text=${encodeURIComponent(askText(change, petName || "毛孩"))}`}>用 LINE 先問問家人朋友</a>
        <p className="tiny" style={{ marginTop: 8 }}>程度和清單由固定規則整理，AI 只負責寫說明。每個家庭情況不同，請依實際狀況調整。<a href="/assess/basis">為什麼是這些變動</a></p>
      </section>
      <Notice />
    </div>
  );
}
