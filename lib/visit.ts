import type { CareItem, PetDoc, RecordDoc } from "@/lib/types";
import { taipeiDate } from "@/lib/time";

/**
 * 看診摘要：換醫院、看新醫生，或家人帶牠去看診時，把飼主存的紀錄整理成一頁給醫生看。
 * 只做整理和排序（規則），不做任何判斷，也不呼叫 AI。
 */

/** 幾天內開的藥算「最近開的藥」。 */
export const MED_DAYS = 90;
/** 摘要裡列出最近幾次看診。 */
export const VISITS_SHOWN = 6;

export type VisitMed = { name: string; usage: string; date: string };
export type VisitEntry = { id: string; date: string; clinic: string; items: string[]; meds: string[]; followUp: string };
export type VisitCare = { label: string; lastDone: string; nextDue: string; late: boolean };
export type VisitSummary = {
  basics: { label: string; value: string }[];
  /** 最近 MED_DAYS 天內開過的藥，同一種藥只留最近一次 */
  meds: VisitMed[];
  /** 最近 VISITS_SHOWN 次看診，新的在前 */
  visits: VisitEntry[];
  /** 沒列出來的較早紀錄有幾筆 */
  older: number;
  /** 最早一筆紀錄的日期 */
  since: string;
  care: VisitCare[];
  /** 下次回診（今天以後最近的一個），沒有就是空字串 */
  nextVisit: string;
};

const dayOf = (r: RecordDoc) => r.visitDate || taipeiDate(r.createdAt);
const minusDays = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00+08:00`) - n * 864e5).toISOString().slice(0, 10);

/** 清單上的年紀：滿一歲寫「3 歲」，不到一歲寫「4 個月」（不要寫「0 歲」）。 */
export function ageShort(birth: string | undefined, today: string) {
  const t = ageText(birth, today).replace(/^約 /, "");
  if (!t) return "";
  const y = /^(\d+) 歲/.exec(t);
  return y ? `${y[1]} 歲` : t === "0 個月" ? "未滿 1 個月" : t;
}

/** 年紀：「約 3 歲 2 個月」。birth 是 2020-05 這種年月；不知道或比今天晚就回空字串。 */
export function ageText(birth: string | undefined, today: string) {
  const m = /^(\d{4})-(\d{1,2})/.exec(birth ?? "");
  if (!m) return "";
  const [ty, tm] = today.split("-").map(Number);
  const months = (ty - Number(m[1])) * 12 + (tm - Number(m[2]));
  if (months < 0) return "";
  const y = Math.floor(months / 12);
  const mo = months % 12;
  return `約 ${y ? `${y} 歲${mo ? ` ${mo} 個月` : ""}` : `${mo} 個月`}`;
}

export function buildVisit(pet: PetDoc, records: RecordDoc[], care: CareItem[], today: string): VisitSummary {
  const recs = records.filter((r) => r.petId === pet.id).sort((a, b) => dayOf(b).localeCompare(dayOf(a)));

  const age = ageText(pet.birth, today);
  const born = pet.birth?.replace(/^(\d{4})-0?(\d{1,2}).*$/, "$1 年 $2 月") ?? "";
  // 名字已經是摘要的大標題，這裡不重複
  const basics = [
    { label: "種類", value: [pet.kind, pet.size].filter(Boolean).join("・") },
    { label: "性別", value: pet.sex || "未填" },
    { label: "年紀", value: age || "未填" },
    { label: "出生", value: age ? born : "未填" },
    { label: "結紮", value: pet.neutered ? "已結紮" : "未記錄" },
    { label: "晶片", value: pet.chipped ? "已植入並登記" : "未記錄" },
  ];

  const from = minusDays(today, MED_DAYS);
  const seen = new Set<string>();
  const meds: VisitMed[] = [];
  for (const r of recs) {
    if (dayOf(r) < from) break; // 已經照日期新到舊排好
    for (const m of r.meds) {
      const name = m.name.trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      meds.push({ name, usage: m.usage.trim(), date: dayOf(r) });
    }
  }

  const visits = recs.slice(0, VISITS_SHOWN).map((r) => ({
    id: r.id,
    date: r.visitDate,
    clinic: r.clinic,
    items: r.items.map((i) => (i.note ? `${i.name}（${i.note}）` : i.name)).filter(Boolean),
    meds: r.meds.map((m) => (m.usage ? `${m.name}：${m.usage}` : m.name)).filter(Boolean),
    followUp: r.followUp,
  }));

  const careList = care
    .filter((c) => c.petId === pet.id)
    .sort((a, b) => (a.nextDue || "9999").localeCompare(b.nextDue || "9999"))
    .map((c) => ({ label: c.label || c.kind, lastDone: c.lastDone, nextDue: c.nextDue, late: Boolean(c.nextDue) && c.nextDue < today }));

  return {
    basics,
    meds,
    visits,
    older: Math.max(0, recs.length - VISITS_SHOWN),
    since: recs.length ? dayOf(recs[recs.length - 1]) : "",
    care: careList,
    nextVisit: recs.map((r) => r.followUp).filter((d) => d && d >= today).sort()[0] ?? "",
  };
}
