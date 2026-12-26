// 營運數據：把所有飼主的資料彙整成幾個數字，給營運和合作洽談用。只出現統計，不出現任何人的內容。
// 不含示範帳號。資料量還小，直接逐一讀；飼主變多後要改成 Firestore 的 collection group 查詢或每天預先算好。
import { estimateCostTwd, getUsage } from "@/lib/ai/gemini";
import { getDb } from "@/lib/db";
import { INTERESTS, type Interest } from "@/lib/plans";
import { DEMO_UID } from "@/lib/repo";
import { taipeiDate } from "@/lib/time";
import type {
  AssessmentDoc, CareItem, ChangeDoc, LessonProgress, MemorialDoc, MemorialStatus, OwnerDoc, PetDoc, PrepareDoc, PromiseDoc, Readiness, RecordDoc, ReminderDoc, WaitlistDoc,
} from "@/lib/types";

export type OwnerBundle = {
  owner: OwnerDoc;
  pets: PetDoc[];
  assessments: AssessmentDoc[];
  promises: PromiseDoc[];
  prepare: PrepareDoc | null;
  changes: ChangeDoc[];
  records: RecordDoc[];
  learn: LessonProgress[];
};

export type Snapshot = {
  owners: OwnerBundle[];
  care: CareItem[];
  memorials: MemorialDoc[];
  reminders: ReminderDoc[];
  waitlist: WaitlistDoc[];
  ai: { calls: number; costTwd: number };
};

export type Count = { label: string; n: number };

export type Metrics = {
  owners: number;
  newOwners30d: number;
  weekly: Count[];
  pets: { alive: number; passed: number };
  assessments: { total: number; verdicts: Count[]; topRisks: Count[] };
  promises: { total: number; withBackup: number; agreed: number; reviewed: number };
  prepares: number;
  changes: { total: number; levels: Count[]; kinds: Count[]; worried: number };
  care: { items: number; overdue: number };
  records: { total: number; spend: number };
  learn: { answers: number; correctRate: number | null };
  memorials: { status: Count[]; keepsakes: number };
  reminders: { pending: number; sent: number };
  ai: { calls: number; costTwd: number };
  waitlist: Count[];
  funnel: Count[];
};

const top = (m: Map<string, number>, n: number): Count[] =>
  [...m].map(([label, c]) => ({ label, n: c })).sort((a, b) => b.n - a.n || a.label.localeCompare(b.label)).slice(0, n);
const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);

/** 週一開始的那一週（台灣日期）。 */
function weekStart(day: string) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** 純計算：給定所有資料，算出營運數字。today 是台灣日期（測試可以固定）。 */
export function summarize(s: Snapshot, today = taipeiDate()): Metrics {
  const owners = s.owners.filter((o) => o.owner.uid !== DEMO_UID);
  const uids = new Set(owners.map((o) => o.owner.uid));
  const since30 = new Date(Date.parse(`${today}T00:00:00+08:00`) - 30 * 864e5).toISOString();

  // 最近 8 週每週新加入的飼主（含沒有人加入的週）
  const thisWeek = weekStart(today);
  const weeks: string[] = [];
  for (let i = 7; i >= 0; i--) weeks.push(new Date(Date.parse(`${thisWeek}T00:00:00Z`) - i * 7 * 864e5).toISOString().slice(0, 10));
  const perWeek = new Map(weeks.map((w) => [w, 0]));
  for (const o of owners) {
    const w = weekStart(taipeiDate(o.owner.createdAt));
    if (perWeek.has(w)) perWeek.set(w, (perWeek.get(w) ?? 0) + 1);
  }

  const pets = owners.flatMap((o) => o.pets);
  const assessments = owners.flatMap((o) => o.assessments);
  const verdicts = new Map<string, number>((["準備好了", "再準備一下", "先等等"] as Readiness[]).map((v) => [v, 0]));
  const risks = new Map<string, number>();
  for (const a of assessments) {
    bump(verdicts, a.result.verdict);
    for (const r of a.result.risks) if (r.level === "高") bump(risks, r.text.split("：")[0].split("，")[0]);
  }
  const promises = owners.flatMap((o) => o.promises);
  const changes = owners.flatMap((o) => o.changes);
  const levels = new Map<string, number>(["高", "中", "低"].map((v) => [v, 0]));
  const kinds = new Map<string, number>();
  for (const c of changes) { bump(levels, c.plan.level); bump(kinds, c.answers.change); }
  const care = s.care.filter((c) => uids.has(c.uid));
  const records = owners.flatMap((o) => o.records);
  const learn = owners.flatMap((o) => o.learn);
  const memorials = s.memorials.filter((m) => uids.has(m.uid));
  const status = new Map<string, number>((["排隊中", "製作中", "完成", "失敗"] as MemorialStatus[]).map((v) => [v, 0]));
  for (const m of memorials) bump(status, m.status);
  const reminders = s.reminders.filter((r) => uids.has(r.uid));
  const wait = new Map<string, number>(INTERESTS.map((i) => [i, 0]));
  for (const w of s.waitlist) bump(wait, w.interest);

  // 責任飼養的漏斗：加入 → 有毛孩 → 設了照顧提醒 → 簽了承諾書 → 承諾書裡有說好的緊急照顧人
  const careUids = new Set(care.map((c) => c.uid));
  const withPet = owners.filter((o) => o.pets.length > 0);
  const withCare = withPet.filter((o) => careUids.has(o.owner.uid));
  const withPromise = owners.filter((o) => o.promises.length > 0);
  const withBackup = owners.filter((o) => o.promises.some((p) => p.backup?.agreed));

  return {
    owners: owners.length,
    newOwners30d: owners.filter((o) => o.owner.createdAt >= since30).length,
    weekly: weeks.map((w) => ({ label: w.slice(5).replace("-", "/"), n: perWeek.get(w) ?? 0 })),
    pets: { alive: pets.filter((p) => p.status === "在世").length, passed: pets.filter((p) => p.status === "已離開").length },
    assessments: { total: assessments.length, verdicts: [...verdicts].map(([label, n]) => ({ label, n })), topRisks: top(risks, 5) },
    promises: { total: promises.length, withBackup: promises.filter((p) => p.backup).length, agreed: promises.filter((p) => p.backup?.agreed).length, reviewed: promises.filter((p) => p.reviewedOn).length },
    prepares: owners.filter((o) => o.prepare).length,
    changes: { total: changes.length, levels: [...levels].map(([label, n]) => ({ label, n })), kinds: top(kinds, 5), worried: changes.filter((c) => c.answers.worry === "很擔心").length },
    care: { items: care.length, overdue: care.filter((c) => c.nextDue < today).length },
    records: { total: records.length, spend: records.reduce((sum, r) => sum + (r.total ?? 0), 0) },
    learn: { answers: learn.length, correctRate: learn.length ? Math.round((learn.filter((l) => l.correct).length / learn.length) * 100) : null },
    memorials: { status: [...status].map(([label, n]) => ({ label, n })), keepsakes: memorials.filter((m) => m.keepsake).length },
    reminders: { pending: reminders.filter((r) => !r.sent && r.date >= today).length, sent: reminders.filter((r) => r.sent).length },
    ai: s.ai,
    waitlist: [...wait].map(([label, n]) => ({ label: label as Interest, n })),
    funnel: [
      { label: "加入的飼主", n: owners.length },
      { label: "新增了毛孩", n: withPet.length },
      { label: "設了照顧提醒", n: withCare.length },
      { label: "簽了承諾書", n: withPromise.length },
      { label: "有說好的緊急照顧人", n: withBackup.length },
    ],
  };
}

/** 從資料庫讀出全部資料。 */
export async function snapshot(): Promise<Snapshot> {
  const db = getDb();
  const owners = await db.list<OwnerDoc>("owners");
  const bundles = await Promise.all(owners.map(async (owner): Promise<OwnerBundle> => {
    const p = `owners/${owner.uid}`;
    const [pets, assessments, promises, prepare, changes, records, learn] = await Promise.all([
      db.list<PetDoc>(`${p}/pets`), db.list<AssessmentDoc>(`${p}/assessments`), db.list<PromiseDoc>(`${p}/promises`),
      db.get<PrepareDoc>(`${p}/prepare/current`), db.list<ChangeDoc>(`${p}/changes`), db.list<RecordDoc>(`${p}/records`), db.list<LessonProgress>(`${p}/learn`),
    ]);
    return { owner, pets, assessments, promises, prepare, changes, records, learn };
  }));
  const [care, memorials, reminders, waitlist, usage] = await Promise.all([
    db.list<CareItem>("care"), db.list<MemorialDoc>("memorials"), db.list<ReminderDoc>("reminders"), db.list<WaitlistDoc>("waitlist"), getUsage("all"),
  ]);
  return { owners: bundles, care, memorials, reminders, waitlist, ai: { calls: usage.calls ?? 0, costTwd: Math.round(estimateCostTwd(usage.inputTokens, usage.outputTokens, usage.videoTokens) * 10) / 10 } };
}

/** 誰可以看營運數據：正式環境只有 OPS_UIDS 列出的 LINE 使用者；本機開發和離線模式，登入的人都可以看。 */
export function canSeeOps(uid: string | null, env: { NODE_ENV?: string; OPS_UIDS?: string; LL_OFFLINE?: string } = process.env) {
  if (!uid) return false;
  if (env.NODE_ENV !== "production" || env.LL_OFFLINE) return true;
  return (env.OPS_UIDS ?? "").split(",").map((s) => s.trim()).filter(Boolean).includes(uid);
}
