import { notFound } from "next/navigation";
import { PageHead } from "@/components/ui";
import { getDb } from "@/lib/db";
import type { LineMessage, OutboxDoc } from "@/lib/line/client";
import { offline } from "@/lib/offline";
import { fmtDate } from "@/lib/time";

export const dynamic = "force-dynamic";

/** 把 LINE 訊息（文字或 Flex 卡片）攤平成幾行字，方便在網頁上看。 */
function linesOf(m: LineMessage): string[] {
  if (m.type === "text") return [String(m.text ?? "")];
  const out: string[] = [];
  const walk = (n: unknown) => {
    if (!n || typeof n !== "object") return;
    const o = n as Record<string, unknown>;
    if (o.type === "text" && typeof o.text === "string") out.push(o.text);
    if (o.type === "button" && o.action && typeof (o.action as Record<string, unknown>).label === "string") {
      const a = o.action as Record<string, string>;
      out.push(`［${a.label}］${a.uri ? ` → ${a.uri}` : ""}`);
    }
    for (const v of Object.values(o)) if (typeof v === "object") walk(v);
  };
  walk(m.contents);
  return [`（卡片）${String(m.altText ?? "")}`, ...out];
}

/** 離線模式的 LINE 寄件匣：本機測試時，本來會送到 LINE 的訊息都在這裡。正式環境不開放。 */
export default async function Outbox() {
  if (process.env.NODE_ENV === "production" && !offline()) notFound();
  const rows = await getDb().listRecent<OutboxDoc>("outbox", "at", 60);
  return (
    <>
      <PageHead title="LINE 寄件匣（本機）" sub={offline() ? "離線模式不會真的送到 LINE。這裡是本來要送出的訊息，最新的在上面。" : "沒有開離線模式，訊息會真的送到 LINE，這裡不會有新的。"} />
      {rows.length === 0 && <div className="card empty">還沒有訊息。</div>}
      <div className="list">
        {rows.map((r) => (
          <article className="card stack" key={r.id} style={{ gap: 6 }}>
            <div className="row between">
              <b className="small">{r.via === "reply" ? "回覆" : "推播"}給 {r.to.slice(0, 10)}…</b>
              <span className="tiny">{fmtDate(r.at)} {r.at.slice(11, 19)}</span>
            </div>
            {r.messages.map((m, i) => (
              <div key={i} className="small" style={{ whiteSpace: "pre-wrap", borderTop: i ? "1px dashed var(--line)" : undefined, paddingTop: i ? 6 : 0 }}>
                {linesOf(m).join("\n")}
              </div>
            ))}
          </article>
        ))}
      </div>
    </>
  );
}
