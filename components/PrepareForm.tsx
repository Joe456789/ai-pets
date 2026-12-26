"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { savePrepareAction } from "@/app/actions";
import { callAction } from "@/lib/callAction";
import { PrintButton } from "@/components/PrintButton";
import { buildPrepare, PHASES, type PrepareAnswers, type PreparePlan } from "@/lib/prepare";

const money = ([lo, hi]: [number, number]) => (lo === hi ? `${lo.toLocaleString()} 元` : `${lo.toLocaleString()}～${hi.toLocaleString()} 元`);
/** 傳給一起住的人：還沒做的事（照階段排，最多 6 件）和要準備的錢，大家一起分工。 */
export function prepShareText(a: PrepareAnswers, plan: PreparePlan, done: string[]) {
  const left = plan.items.filter((x) => !done.includes(x.key));
  const who = a.kind === "狗" ? "狗狗" : "貓咪";
  const head = left.length ? `接${who}回家前，我們還有 ${left.length} 件事要準備：` : `接${who}回家的準備都做完了！`;
  const list = left.slice(0, 6).map((x) => `・${x.text}`).join("\n") + (left.length > 6 ? `\n…還有 ${left.length - 6} 件` : "");
  return [head + (list ? `\n${list}` : ""), `開始養大約要 ${money(plan.setup)}，之後每月約 ${plan.monthly.toLocaleString()} 元。誰可以幫忙哪一件？`].join("\n\n");
}

const DEFAULT: PrepareAnswers = { kind: "貓", age: "成年", home: "公寓或大樓", rent: false, kids: false, otherPets: false };

/** 養前準備清單：上面選條件，下面馬上出清單；登入的人勾選會自動存起來。 */
export function PrepareForm({ initial, initialDone, canSave }: { initial?: PrepareAnswers; initialDone?: string[]; canSave: boolean }) {
  const [a, setA] = useState<PrepareAnswers>(initial ?? DEFAULT);
  const [done, setDone] = useState<string[]>(initialDone ?? []);
  const [saved, setSaved] = useState<"" | "saving" | "saved" | string>("");
  const [, start] = useTransition();
  const plan = useMemo(() => buildPrepare(a), [a]);
  // 跟上次存的一樣就不用再存（剛打開頁面、開發模式重跑 effect 時）
  const last = useRef(JSON.stringify([initial ?? DEFAULT, initialDone ?? []]));

  // 改了條件或勾選，停一下再存（登入的人才存）
  useEffect(() => {
    const now = JSON.stringify([a, done]);
    if (!canSave || now === last.current) return;
    setSaved("saving");
    const t = setTimeout(() => start(async () => {
      const r = await callAction(() => savePrepareAction(a, done));
      if (r.ok) last.current = now;
      setSaved(r.ok ? "saved" : r.error);
    }), 600);
    return () => clearTimeout(t);
  }, [a, done, canSave]);

  const pick = <K extends keyof PrepareAnswers>(k: K, v: PrepareAnswers[K]) => setA({ ...a, [k]: v, ...(k === "kind" && v === "狗" && !a.size ? { size: "中型" } : {}) });
  const chips = <K extends keyof PrepareAnswers>(k: K, options: readonly PrepareAnswers[K][], labels?: string[]) => (
    <div className="chips">
      {options.map((o, i) => (
        <button key={String(o)} type="button" className={`chip ${a[k] === o ? "on" : ""}`} aria-pressed={a[k] === o} onClick={() => pick(k, o)}>{labels?.[i] ?? String(o)}</button>
      ))}
    </div>
  );
  const doneCount = plan.items.filter((x) => done.includes(x.key)).length;

  return (
    <div className="stack">
      <section className="card stack no-print">
        <h2 style={{ margin: 0 }}>你準備接誰回家？</h2>
        <div className="field">種類{chips("kind", ["貓", "狗"] as const)}</div>
        {a.kind === "狗" && <div className="field">體型{chips("size", ["小型", "中型", "大型"] as const)}</div>}
        <div className="field">年紀{chips("age", ["幼年", "成年", "老年"] as const, ["幼年（1 歲以下）", "成年", "老年"])}</div>
        <div className="field">住處{chips("home", ["套房", "公寓或大樓", "有院子"] as const)}</div>
        <div className="field">其他
          <div className="chips">
            {([["rent", "租屋"], ["kids", "有 6 歲以下小孩"], ["otherPets", "已經有其他寵物"]] as const).map(([k, label]) => (
              <button key={k} type="button" className={`chip ${a[k] ? "on" : ""}`} aria-pressed={a[k]} onClick={() => pick(k, !a[k])}>{label}</button>
            ))}
          </div>
        </div>
      </section>

      <section className="card">
        <h2>先準備多少錢</h2>
        <div className="prep-money">
          <div><span className="tiny">開始養（用品＋第一次看醫生）</span><b>{money(plan.setup)}</b></div>
          <div><span className="tiny">之後每個月</span><b>約 {plan.monthly.toLocaleString()} 元</b></div>
          <div><span className="tiny">緊急醫療預備金</span><b>{plan.emergency.toLocaleString()} 元</b></div>
        </div>
        <p className="tiny" style={{ marginTop: 8 }}>依台灣常見市價粗估，實際依地區、品種和個體狀況不同。想看一輩子的花費，可以做<Link href="/assess">飼養前評估</Link>。</p>
      </section>

      <section className="card stack prep-card">
        <div className="row between">
          <h2 style={{ margin: 0 }}>準備清單</h2>
          <span className="small muted">完成 {doneCount}／{plan.items.length}</span>
        </div>
        <div className="quiz-progress" aria-hidden><span style={{ width: `${(doneCount / plan.items.length) * 100}%` }} /></div>
        {/* 全部勾完：下一步是接牠回家、新增到「我的毛孩」 */}
        {doneCount === plan.items.length && (
          <p className="ok-box small" style={{ margin: 0 }}>準備都做完了！接牠回家以後，記得在「我的毛孩」<Link href="/pets/new">新增牠</Link>，設好驅蟲、疫苗提醒；也可以簽一份<Link href="/promise">飼養承諾書</Link>。</p>
        )}
        {PHASES.map((ph) => {
          const list = plan.items.filter((x) => x.phase === ph);
          if (!list.length) return null;
          return (
            <div key={ph} className="stack" style={{ gap: 8 }}>
              <h3 className="prep-phase">{ph}</h3>
              {list.map((x) => (
                <label key={x.key} className={`check-row prep-item ${done.includes(x.key) ? "done" : ""}`}>
                  <input type="checkbox" checked={done.includes(x.key)} onChange={() => setDone(done.includes(x.key) ? done.filter((k) => k !== x.key) : [...done, x.key])} />
                  <span className="grow">
                    {x.text}
                    {x.cost && <span className="tiny">　約 {money(x.cost)}</span>}
                    {x.why && <><br /><span className="tiny">{x.why}</span></>}
                    {x.link && <><br /><Link className="small no-print prep-link" href={x.link.href}>{x.link.label} →</Link></>}
                  </span>
                </label>
              ))}
            </div>
          );
        })}
      </section>

      <div className="row no-print">
        <PrintButton />
        <a className="btn small" target="_blank" rel="noreferrer" href={`https://line.me/R/share?text=${encodeURIComponent(prepShareText(a, plan, done))}`}>用 LINE 和家人分工</a>
        <span className="small muted" role="status">
          {canSave ? (saved === "saving" ? "儲存中…" : saved === "saved" ? "已存到你的帳號" : saved ? saved : "勾選會自動存到你的帳號") : "登入後勾選會自動存起來；現在也可以先列印。"}
        </span>
      </div>
    </div>
  );
}
