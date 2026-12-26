"use server";
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { KEEPSAKE_MAX, VIEWS } from "@/lib/constants";
import { z } from "zod";
import { AiUnavailableError } from "@/lib/ai/gemini";
import { checkShapePhoto, checkStandingPhoto, classifyKeepsakePhoto, drawTurnaround, pickSidePhoto, type PhotoCheck, extractRecord, writeAssessReport, writeChangeNote, writeTribute } from "@/lib/ai/tasks";
import { currentUid, DemoReadOnly, endSession, NotSignedIn, requireWriter } from "@/lib/auth";
import { lifetimeCost, type LifetimeCost } from "@/lib/lifetimeCost";
import { deleteFileByUrl, readFileByUrl, savePhoto } from "@/lib/media";
import { addMonths, CARE_KINDS } from "@/lib/care";
import { lessonById, quizOf } from "@/lib/lessons";
import { CHANGE_KINDS, changeReminder, DETAILS, HELPERS, planChange, WHEN, WORRIES } from "@/lib/lifeChange";
import { cleanTraits } from "@/lib/personality";
import { prepareFromAssess, prepareQuery, ruleReport } from "@/lib/assessAdvice";
import { tributeTemplate } from "@/lib/tribute";
import { deleteOwner } from "@/lib/account";
import { acceptInvite, createInvite, FAMILY_MAX, isFamily, listFamily, removeFamily } from "@/lib/family";
import { calTokenFor, resetCalToken } from "@/lib/calendar";
import { notifyFamilyJoined } from "@/lib/line/handler";
import { liffUrl } from "@/lib/line/messages";
import { INTERESTS, type Interest } from "@/lib/plans";
import { buildPrepare, cleanDone } from "@/lib/prepare";
import { cleanPromise, reviewDate } from "@/lib/promise";
import { assessReadiness, compareReadiness, costProfileOf, type ReadinessChange } from "@/lib/readiness";
import { cleanDraft, fieldsToDraft, type RecordFields } from "@/lib/records";
import * as repo from "@/lib/repo";
import { nowIso, taipeiDate } from "@/lib/time";
import type { AssessAnswers, AssessReport, CareKind, ChangeKind, ChangePlan, PetDoc, PromiseDoc, ReadinessResult, RecordDraft } from "@/lib/types";

export type Result<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

function fail(e: unknown): { ok: false; error: string } {
  if (e instanceof NotSignedIn || e instanceof DemoReadOnly || e instanceof AiUnavailableError) return { ok: false, error: e.message };
  console.error("動作失敗", (e as Error).message);
  return { ok: false, error: (e as Error).message || "系統暫時出了點問題，請再試一次。" };
}

/* 飼養前評估 */
const answersSchema = z.object({
  kind: z.enum(["狗", "貓", "還沒決定"]),
  alone: z.enum(["4 小時以內", "4～8 小時", "8～10 小時", "10 小時以上"]),
  activity: z.enum(["30 分鐘以內", "30 分鐘～1 小時", "1 小時以上"]),
  travel: z.enum(["很少", "每月 1～2 次", "經常"]),
  budget: z.enum(["2,000 元以內", "2,000～4,000 元", "4,000～6,000 元", "6,000 元以上"]),
  fund: z.enum(["沒有", "1 萬元以內", "1～3 萬元", "3 萬元以上"]),
  housing: z.enum(["自有住宅", "租屋，房東同意", "租屋，還沒問房東", "租屋，房東不同意", "住家裡，家人同意", "住家裡，家人還沒同意"]),
  space: z.enum(["套房", "公寓或大樓", "有院子"]),
  family: z.array(z.enum(["6 歲以下小孩", "長輩", "懷孕或備孕", "有人過敏"])).max(4),
  otherPets: z.enum(["沒有", "有狗", "有貓", "有鳥、兔子或鼠類"]),
  changes: z.array(z.enum(["可能搬家", "出國讀書或工作", "換工作或輪班", "結婚或同居"])).max(4),
  experience: z.enum(["第一次養", "養過貓或狗", "現在就有"]),
  backup: z.enum(["家人或室友", "朋友", "寵物保姆或住宿", "還沒想過"]),
  ownerHealth: z.enum(["應該可以", "不確定", "可能會有困難"]),
  reason: z.enum(["想有個陪伴", "家裡小孩想要", "想送給別人", "看到覺得很可愛", "想了很久"]),
  why: z.string().max(300).optional(),
}) satisfies z.ZodType<AssessAnswers>;

export type AssessResponse = { result: ReadinessResult; cost: LifetimeCost; report: AssessReport | null; aiError: string; savedId: string | null; prepareQs: string; change: ReadinessChange | null };

export async function assessAction(input: AssessAnswers): Promise<Result<AssessResponse>> {
  const parsed = answersSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "請回答完所有問題" };
  const answers = parsed.data;
  const result = assessReadiness(answers);
  const cost = lifetimeCost(costProfileOf(result.fit));
  const uid = await currentUid();
  // 分數和風險一定有；AI 報告失敗時照樣顯示規則結果。
  let report: AssessReport | null = null;
  let aiError = "";
  try {
    report = { ...(await writeAssessReport(uid && !repo.isDemo(uid) ? uid : "public", { answers, result, cost })), by: "ai" };
  } catch (e) {
    aiError = e instanceof AiUnavailableError ? e.message : "AI 報告暫時無法產生。";
    report = ruleReport(answers, result, cost);
  }
  let savedId: string | null = null;
  let change: ReadinessChange | null = null;
  if (uid && !repo.isDemo(uid)) {
    // 做過的話，跟上一次比哪裡變了（存檔前先拿上一份）
    const prev = (await repo.listAssessments(uid))[0];
    if (prev) change = compareReadiness(prev, result);
    savedId = (await repo.saveAssessment(uid, { answers, result, report })).id;
  }
  return { ok: true, data: { result, cost, report, aiError, savedId, prepareQs: prepareQuery(prepareFromAssess(answers, result)), change } };
}

/* 生活變動檢查：沒登入也能做；登入（非示範）會存起來，有填日期就在前幾天用 LINE 提醒。 */
const changeSchema = z.object({
  petId: z.string().max(64).optional(),
  petKind: z.enum(["狗", "貓"]),
  change: z.enum(CHANGE_KINDS as [ChangeKind, ...ChangeKind[]]),
  when: z.enum(WHEN),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  detail: z.string().max(40),
  helper: z.enum(HELPERS),
  worry: z.enum(WORRIES),
  note: z.string().max(300).optional(),
});

export type ChangeResponse = { plan: ChangePlan; aiNote: string | null; aiError: string; savedId: string | null; remindOn: string | null; petName: string };

export async function changeAction(input: z.input<typeof changeSchema>): Promise<Result<ChangeResponse>> {
  const parsed = changeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "請回答完所有問題" };
  const { petId, ...answers } = parsed.data;
  if (!DETAILS[answers.change].options.includes(answers.detail)) return { ok: false, error: "請回答完所有問題" };
  const today = taipeiDate();
  if (answers.when === "已經發生") delete answers.date;
  if (answers.date && (answers.date < today || answers.date > addMonths(today, 24))) return { ok: false, error: "日期請填今天到兩年內" };
  if (!answers.note?.trim()) delete answers.note;

  const uid = await currentUid();
  const writer = uid && !repo.isDemo(uid) ? uid : null;
  // 示範帳號也能做（看得到麻糬的名字），只是不存檔、不排提醒。
  const pet = uid && petId ? await repo.getPet(uid, petId) : null;
  if (petId && uid && (!pet || pet.status !== "在世")) return { ok: false, error: "找不到這隻毛孩" };
  if (pet) answers.petKind = pet.kind;
  const petName = pet?.name ?? "你的毛孩";

  const plan = planChange(answers);
  let aiNote: string | null = null;
  let aiError = "";
  try {
    aiNote = await writeChangeNote(writer ?? "public", { petName, answers, plan });
  } catch (e) {
    aiError = e instanceof AiUnavailableError ? e.message : "AI 說明暫時無法產生，下面是規則整理的準備清單。";
  }
  if (!writer) return { ok: true, data: { plan, aiNote, aiError, savedId: null, remindOn: null, petName } };

  const remind = pet ? changeReminder(answers, pet.name, today) : null;
  const doc = await repo.saveChange(writer, { petId: pet?.id ?? "", petName, answers, plan, aiNote, ...(remind ? { remindOn: remind.on } : {}) });
  if (remind && pet) {
    await repo.addReminder({ id: `chg-${doc.id}`, uid: writer, petId: pet.id, petName: pet.name, date: remind.date, text: remind.text, sent: false, kind: "生活變動", path: `/change/${doc.id}` });
  }
  revalidatePath("/me");
  return { ok: true, data: { plan, aiNote, aiError, savedId: doc.id, remindOn: remind?.on ?? null, petName } };
}

/* 飼養承諾書：沒登入也能填、能列印；登入（非示範）才存檔，並在一年後提醒回來看一次。 */
const promiseSchema = z.object({
  petId: z.string().max(64).optional(),
  petName: z.string().max(40),
  signer: z.string().max(40),
  items: z.array(z.string().max(30)).max(20),
  backup: z.object({ name: z.string().max(40), relation: z.string().max(10), contact: z.string().max(60), agreed: z.boolean() }).nullable(),
  fallbacks: z.array(z.string().max(40)).max(10),
  note: z.string().max(400),
});

export type PromiseResponse = { doc: PromiseDoc; savedId: string | null };

export async function savePromiseAction(input: z.input<typeof promiseSchema>): Promise<Result<PromiseResponse>> {
  try {
    const parsed = promiseSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: "內容格式不對，請重新整理再試一次" };
    const c = cleanPromise(parsed.data);
    if (!c.ok) return { ok: false, error: c.error };
    const uid = await currentUid();
    const writer = uid && !repo.isDemo(uid) ? uid : null;
    // 選了自己的毛孩就用牠的名字；找不到（或沒登入）就當成還沒養
    const pet = uid && c.value.petId ? await repo.getPet(uid, c.value.petId) : null;
    const today = taipeiDate();
    const base: Omit<PromiseDoc, "id" | "at"> = {
      petId: pet?.id ?? "", petName: pet?.name ?? c.value.petName, signer: c.value.signer, items: c.value.items,
      backup: c.value.backup, fallbacks: c.value.fallbacks, note: c.value.note, signedOn: today,
    };
    if (!writer) return { ok: true, data: { doc: { ...base, id: "preview", at: nowIso() }, savedId: null } };
    const doc = await repo.savePromise(writer, base);
    // 滿一年的前一天推播（排程找「明天」的提醒）
    await repo.addReminder({
      id: `pro-${doc.id}`, uid: writer, petId: doc.petId, petName: doc.petName, date: reviewDate(today), sent: false, kind: "承諾回顧", path: `/promise/${doc.id}`,
      text: `明天是你為${doc.petName}簽下飼養承諾書滿一年的日子。花一分鐘回來看看：緊急照顧人和備案還適用嗎？`,
    });
    await repo.retireOlderPromiseReminders(writer, doc);
    revalidatePath("/me");
    revalidatePath("/promise");
    return { ok: true, data: { doc, savedId: doc.id } };
  } catch (e) {
    return fail(e);
  }
}

/** 每年回顧一次：看過了、內容都還適用。記下今天，明年同一天前再提醒一次（只提醒每隻毛孩最新的那份）。 */
export async function reviewPromiseAction(id: string): Promise<Result<string>> {
  try {
    const uid = await requireWriter();
    const p = await repo.getPromise(uid, id);
    if (!p) return { ok: false, error: "找不到這份承諾書" };
    if (p.petId && (await repo.getPet(uid, p.petId))?.status === "已離開") return { ok: false, error: `${p.petName}已經離開了，這份承諾不用再回顧` };
    const today = taipeiDate();
    await repo.reviewPromise(uid, id, today);
    const next = reviewDate(today);
    await repo.addReminder({
      id: `pro-${p.id}`, uid, petId: p.petId, petName: p.petName, date: next, sent: false, kind: "承諾回顧", path: `/promise/${p.id}`,
      text: `明天是你為${p.petName}回顧飼養承諾書滿一年的日子。花一分鐘回來看看：緊急照顧人和備案還適用嗎？`,
    });
    await repo.retireOlderPromiseReminders(uid, p);
    revalidatePath(`/promise/${id}`);
    revalidatePath("/me");
    return { ok: true, data: `已記下這次回顧。下次是 ${next.replaceAll("-", "/")}，前一天會用 LINE 提醒你。` };
  } catch (e) {
    return fail(e);
  }
}

export async function linkPromiseAction(id: string, petId: string): Promise<Result> {
  try {
    const uid = await requireWriter();
    const [p, pet] = await Promise.all([repo.getPromise(uid, id), repo.getPet(uid, petId)]);
    if (!p) return { ok: false, error: "找不到這份承諾書" };
    if (!pet || pet.status !== "在世") return { ok: false, error: "找不到這隻毛孩" };
    if (p.petId) return { ok: false, error: "這份承諾書已經是給別的毛孩的" };
    await repo.linkPromiseToPet(uid, id, pet);
    revalidatePath(`/promise/${id}`);
    revalidatePath("/promise");
    revalidatePath("/me");
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

/** 關掉或打開小學堂的主動推播（照顧和回診提醒不受影響）。 */
export async function setLessonOffAction(off: boolean): Promise<Result> {
  try {
    const uid = await requireWriter();
    await repo.setLessonOff(uid, off);
    revalidatePath("/me");
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteChangeAction(id: string): Promise<Result> {
  try {
    const uid = await requireWriter();
    if (!(await repo.getChange(uid, id))) return { ok: false, error: "找不到這份準備清單" };
    await repo.deleteChange(uid, id);
    revalidatePath("/me");
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteAssessmentAction(id: string): Promise<Result> {
  try {
    const uid = await requireWriter();
    if (!(await repo.getAssessment(uid, id))) return { ok: false, error: "找不到這份評估" };
    await repo.deleteAssessment(uid, id);
    revalidatePath("/me");
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

export async function deletePromiseAction(id: string): Promise<Result> {
  try {
    const uid = await requireWriter();
    if (!(await repo.getPromise(uid, id))) return { ok: false, error: "找不到這份承諾書" };
    await repo.deletePromise(uid, id);
    revalidatePath("/me");
    revalidatePath("/promise");
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

/* 養前準備清單：登入（非示範）才存；勾選會自動存起來。 */
const prepareSchema = z.object({
  kind: z.enum(["狗", "貓"]),
  size: z.enum(["小型", "中型", "大型"]).optional(),
  age: z.enum(["幼年", "成年", "老年"]),
  home: z.enum(["套房", "公寓或大樓", "有院子"]),
  rent: z.boolean(),
  kids: z.boolean(),
  otherPets: z.boolean(),
});

export async function savePrepareAction(answers: z.input<typeof prepareSchema>, done: string[]): Promise<Result> {
  try {
    const uid = await requireWriter();
    const a = prepareSchema.safeParse(answers);
    if (!a.success || !Array.isArray(done) || done.length > 100) return { ok: false, error: "內容格式不對，請重新整理再試一次" };
    const clean = { ...a.data, size: a.data.kind === "狗" ? a.data.size ?? "中型" : undefined };
    await repo.savePrepare(uid, { answers: clean, done: cleanDone(buildPrepare(clean), done.map(String)) });
    revalidatePath("/prepare");
    revalidatePath("/me");
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

/* 方案等候名單：付費方案開放時通知。登入的人不用留聯絡方式（用 LINE 通知）。 */
const waitlistSchema = z.object({
  interest: z.enum(INTERESTS as unknown as [Interest, ...Interest[]]),
  name: z.string().max(40),
  contact: z.string().max(80),
  note: z.string().max(300),
  /** 給機器人填的隱藏欄位，人看不到；有填就當作垃圾訊息 */
  website: z.string().max(200).optional(),
});

export async function joinWaitlistAction(input: z.input<typeof waitlistSchema>): Promise<Result<{ isNew: boolean }>> {
  try {
    const p = waitlistSchema.safeParse(input);
    if (!p.success) return { ok: false, error: "請選一個方案" };
    if (p.data.website) return { ok: true, data: { isNew: true } };
    const uid = await currentUid();
    const signedIn = uid && !repo.isDemo(uid) ? uid : "";
    const contact = p.data.contact.trim();
    if (!signedIn && !/^(\S+@\S+\.\S+|[0-9+\-\s]{8,20}|[A-Za-z0-9._@-]{3,30})$/.test(contact)) return { ok: false, error: "請留下 Email、電話或 LINE ID，開放時才通知得到你" };
    const r = await repo.joinWaitlist({ interest: p.data.interest, uid: signedIn, contact: signedIn ? "" : contact, name: p.data.name.trim(), note: p.data.note.trim() });
    return { ok: true, data: { isNew: r.isNew } };
  } catch (e) {
    return fail(e);
  }
}

/* 毛孩 */
const MAX_PHOTO = 12 * 1024 * 1024;

async function photoFrom(uid: string, f: FormDataEntryValue | null) {
  if (!(f instanceof File) || f.size === 0) return null;
  if (f.size > MAX_PHOTO || !f.type.startsWith("image/")) throw new Error("照片太大或格式不支援");
  return savePhoto(uid, Buffer.from(await f.arrayBuffer()));
}

/** 離開的日子：表單選的那天（台灣中午，避免時區跨日）；沒選或不合理就沿用原本的，再沒有就是現在。 */
function passedAtFrom(v: FormDataEntryValue | null, cur?: string) {
  const d = String(v ?? "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d <= taipeiDate() && d >= "1990-01-01") return new Date(`${d}T12:00:00+08:00`).toISOString();
  return cur ?? nowIso();
}

export async function savePetAction(form: FormData): Promise<Result<string>> {
  try {
    const uid = await requireWriter();
    const name = String(form.get("name") ?? "").trim().slice(0, 20);
    if (!name) return { ok: false, error: "請填名字" };
    const kind = form.get("kind") === "貓" ? "貓" : "狗";
    const size = (["小型", "中型", "大型"] as const).find((s) => s === form.get("size"));
    const sex = (["公", "母"] as const).find((s) => s === form.get("sex")) ?? "";
    const birth = /^\d{4}-\d{2}$/.test(String(form.get("birth") ?? "")) ? String(form.get("birth")) : "";
    if (birth && birth > taipeiDate().slice(0, 7)) return { ok: false, error: "出生年月不能是未來" };
    const passed = form.get("status") === "已離開";
    const id = String(form.get("id") ?? "") || undefined;
    const cur = id ? await repo.getPet(uid, id) : null;
    if (id && !cur) return { ok: false, error: "找不到這隻毛孩" };
    const photo = (await photoFrom(uid, form.get("photo"))) ?? cur?.photo;
    const traits = cleanTraits(form.getAll("traits"));
    const likes = String(form.get("likes") ?? "").trim().slice(0, 60);
    const habits = String(form.get("habits") ?? "").trim().slice(0, 80);
    const pet = await repo.savePet(uid, {
      id, name, kind, size: kind === "狗" ? size : undefined, sex, birth, photo, traits, likes, habits,
      // 已離開時表單不顯示這兩格，沿用原本的值
      neutered: passed ? cur?.neutered : form.get("neutered") === "on",
      chipped: passed ? cur?.chipped : form.get("chipped") === "on",
      status: passed ? "已離開" : "在世",
      passedAt: passed ? passedAtFrom(form.get("passedOn"), cur?.passedAt) : undefined,
    } as Omit<PetDoc, "id" | "createdAt">);
    if (passed) await repo.retirePet(uid, pet.id);
    else if (cur && cur.name !== name) for (const c of await repo.listCare(uid)) if (c.petId === pet.id) await repo.saveCareName(c.id, name);
    revalidatePath("/me");
    return { ok: true, data: pet.id };
  } catch (e) {
    return fail(e);
  }
}

/** 刪除毛孩：連同醫療紀錄、照顧提醒、生活變動清單、3D 紀念和所有照片，無法復原。 */
export async function deletePetAction(id: string): Promise<Result> {
  try {
    const uid = await requireWriter();
    if (!(await repo.getPet(uid, id))) return { ok: false, error: "找不到這隻毛孩" };
    const files = await repo.deletePet(uid, id);
    for (const f of files) await deleteFileByUrl(f).catch(() => undefined);
    revalidatePath("/me");
    revalidatePath("/memorial");
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteRecordAction(id: string): Promise<Result> {
  try {
    const uid = await requireWriter();
    const rec = await repo.getRecord(uid, id);
    if (!rec) return { ok: false, error: "找不到這筆紀錄" };
    await repo.deleteRecord(uid, id);
    await deleteFileByUrl(rec.photo).catch(() => undefined);
    revalidatePath(`/pets/${rec.petId}/records`);
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

/* 照顧日曆 */
const careSchema = z.object({
  petId: z.string().min(1).max(64),
  kind: z.enum(CARE_KINDS as [CareKind, ...CareKind[]]),
  label: z.string().trim().min(1).max(20),
  everyMonths: z.number().int().min(1).max(36),
  lastDone: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/),
});

export async function addCareAction(input: z.input<typeof careSchema>): Promise<Result> {
  try {
    const uid = await requireWriter();
    const p = careSchema.safeParse(input);
    if (!p.success) return { ok: false, error: "請填好項目名稱和間隔" };
    const pet = await repo.getPet(uid, p.data.petId);
    if (!pet || pet.status !== "在世") return { ok: false, error: "找不到這隻毛孩" };
    if (p.data.lastDone && p.data.lastDone > taipeiDate()) return { ok: false, error: "上次做的日期不能是未來" };
    await repo.addCare({ ...p.data, uid, petName: pet.name });
    revalidatePath("/care");
    revalidatePath("/me");
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

async function ownCare(id: string) {
  const uid = await requireWriter();
  const c = await repo.getCare(id);
  if (!c || c.uid !== uid) throw new Error("找不到這個項目");
  return c;
}

export async function completeCareAction(id: string, doneOn?: string): Promise<Result<string>> {
  try {
    // 一起照顧的家人也可以按「完成了」（誰做的都算）
    const uid = await requireWriter();
    const c = await repo.getCare(id);
    if (!c || (c.uid !== uid && !(await isFamily(c.uid, uid)))) throw new Error("找不到這個項目");
    // 前幾天做的、今天才記：可以選做的那天，下次從那天算（不能是未來，也不能早於上次）
    const today = taipeiDate();
    const day = doneOn ?? today;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { ok: false, error: "日期看不懂，請重新選一次" };
    if (day > today) return { ok: false, error: "完成的日期不能是未來" };
    if (c.lastDone && day < c.lastDone) return { ok: false, error: `比上次（${c.lastDone.replaceAll("-", "/")}）還早，請選上次之後的日子` };
    if (c.lastDone === day) return { ok: true, data: c.nextDue };
    const next = await repo.completeCare(id, day);
    revalidatePath("/care");
    revalidatePath("/me");
    return { ok: true, data: next?.nextDue ?? "" };
  } catch (e) {
    return fail(e);
  }
}

const careEditSchema = z.object({ label: z.string().trim().min(1).max(20), everyMonths: z.number().int().min(1).max(36) });

export async function editCareAction(id: string, input: z.input<typeof careEditSchema>): Promise<Result<string>> {
  try {
    await ownCare(id);
    const p = careEditSchema.safeParse(input);
    if (!p.success) return { ok: false, error: "請填好項目名稱，間隔是 1～36 個月" };
    const next = await repo.updateCare(id, p.data);
    revalidatePath("/care");
    revalidatePath("/me");
    return { ok: true, data: next?.nextDue ?? "" };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteCareAction(id: string): Promise<Result> {
  try {
    await ownCare(id);
    await repo.deleteCare(id);
    revalidatePath("/care");
    revalidatePath("/me");
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

/* 飼主小學堂：答題。沒登入也能答，登入（非示範）才記錄。答案在伺服器判斷。 */
export async function answerQuizAction(lessonId: string, choice: number): Promise<Result<{ correct: boolean; answer: string; why: string }>> {
  const lesson = lessonById(lessonId);
  if (!lesson) return { ok: false, error: "找不到這一課" };
  const quiz = quizOf(lesson);
  const correct = choice === quiz.answer;
  const uid = await currentUid();
  if (uid && !repo.isDemo(uid)) {
    await repo.saveProgress(uid, { id: lesson.id, correct, at: nowIso() });
    revalidatePath("/learn");
  }
  return { ok: true, data: { correct, answer: quiz.options[quiz.answer], why: quiz.why } };
}

/* 在網頁直接拍醫療單據：和 LINE 一樣，AI 整理後先給你看，確認才存。還沒確認的草稿放在伺服器，不相信瀏覽器傳回來的內容。 */
/** manual：AI 暫停或用量用完，照片先留著，請飼主自己照單據填重點。 */
export type ReceiptPreview = { token: string; photo: string; draft: RecordDraft; manual?: string };

const fieldsSchema = z.object({
  visitDate: z.string().max(20), clinic: z.string().max(60), items: z.string().max(1500),
  meds: z.string().max(1500), followUp: z.string().max(20), total: z.string().max(20),
}) satisfies z.ZodType<RecordFields>;

/** 飼主填的欄位整理成紀錄；至少要有日期或一個項目。 */
function draftOf(input: unknown, keepTerms: RecordDraft["terms"] = []): RecordDraft | string {
  const p = fieldsSchema.safeParse(input);
  if (!p.success) return "內容太長或格式不對，請檢查一下";
  const d = fieldsToDraft(p.data, keepTerms);
  if (!d.visitDate && !d.items.length && !d.meds.length) return "請至少填看診日期，或一個項目、藥品";
  if (d.visitDate && d.visitDate > taipeiDate()) return "看診日期不能是未來，請檢查一下";
  if (d.visitDate && d.followUp && d.followUp < d.visitDate) return "回診日期要在看診日期之後";
  return d;
}

export async function readReceiptAction(form: FormData): Promise<Result<ReceiptPreview>> {
  try {
    const uid = await requireWriter();
    const pet = await repo.getPet(uid, String(form.get("petId") ?? ""));
    if (!pet) return { ok: false, error: "找不到這隻毛孩" };
    const photo = await photoFrom(uid, form.get("photo"));
    if (!photo) return { ok: false, error: "請選一張單據照片" };
    let raw: RecordDraft;
    let manual = "";
    try {
      const data = await readFileByUrl(photo);
      if (!data) throw new Error("照片存檔失敗，請再試一次。");
      raw = await extractRecord(uid, { inlineData: { mimeType: "image/jpeg", data: data.toString("base64") } });
    } catch (e) {
      // AI 暫停或用量用完：照片留著，讓飼主自己填，紀錄一樣存得起來
      if (!(e instanceof AiUnavailableError)) {
        await deleteFileByUrl(photo).catch(() => undefined);
        throw e;
      }
      manual = e.message;
      raw = { isMedicalDoc: true, visitDate: "", clinic: "", items: [], meds: [], followUp: "", total: null, terms: [] };
    }
    if (!raw.isMedicalDoc) {
      await deleteFileByUrl(photo).catch(() => undefined);
      return { ok: false, error: "這張看起來不是動物醫院的單據。請再拍一次診斷證明、收據或藥袋。" };
    }
    const draft = cleanDraft(raw);
    const token = randomBytes(9).toString("base64url");
    // 一次只留一張待確認的單據；之前沒確認的照片一起刪掉。
    const prev = (await repo.getOwner(uid))?.state;
    if (prev?.mode === "record_review") await deleteFileByUrl(prev.photo).catch(() => undefined);
    await repo.setOwnerState(uid, { mode: "record_review", petId: pet.id, token, photo, draft });
    return { ok: true, data: { token, photo, draft, ...(manual ? { manual } : {}) } };
  } catch (e) {
    return fail(e);
  }
}

/** 確認單據。fields 有給的話，用飼主改過（或自己填）的內容存。 */
export async function confirmReceiptAction(token: string, keep: boolean, fields?: RecordFields): Promise<Result> {
  try {
    const uid = await requireWriter();
    const st = (await repo.getOwner(uid))?.state;
    if (st?.mode !== "record_review" || st.token !== token) return { ok: false, error: "這張單據已經處理過或過期了，請重新拍一次。" };
    let draft = st.draft;
    if (keep && fields) {
      const d = draftOf(fields, st.draft.terms);
      if (typeof d === "string") return { ok: false, error: d };
      draft = d;
    }
    const pet = await repo.getPet(uid, st.petId);
    await repo.setOwnerState(uid, { mode: "none" });
    if (!keep || !pet) {
      await deleteFileByUrl(st.photo).catch(() => undefined);
      return pet ? { ok: true, data: undefined } : { ok: false, error: "找不到這隻毛孩" };
    }
    await repo.saveRecord(uid, pet.name, { ...draft, petId: pet.id, photo: st.photo });
    revalidatePath(`/pets/${pet.id}/records`);
    revalidatePath("/me");
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

/** 沒有單據照片，自己填一筆紀錄（例如口頭說明的回診、自己買的藥）。 */
export async function addRecordAction(petId: string, fields: RecordFields): Promise<Result> {
  try {
    const uid = await requireWriter();
    const pet = await repo.getPet(uid, petId);
    if (!pet || pet.status !== "在世") return { ok: false, error: "找不到這隻毛孩" };
    const d = draftOf(fields);
    if (typeof d === "string") return { ok: false, error: d };
    await repo.saveRecord(uid, pet.name, { ...d, petId: pet.id, photo: "" });
    revalidatePath(`/pets/${pet.id}/records`);
    revalidatePath("/me");
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

/** 修改一筆紀錄（看錯、打錯字、補金額）。名詞說明保留。 */
export async function editRecordAction(id: string, fields: RecordFields): Promise<Result> {
  try {
    const uid = await requireWriter();
    const rec = await repo.getRecord(uid, id);
    if (!rec) return { ok: false, error: "找不到這筆紀錄" };
    const pet = await repo.getPet(uid, rec.petId);
    if (!pet) return { ok: false, error: "找不到這隻毛孩" };
    const d = draftOf(fields, rec.terms);
    if (typeof d === "string") return { ok: false, error: d };
    await repo.updateRecord(uid, pet.name, id, d);
    revalidatePath(`/pets/${pet.id}/records`);
    revalidatePath(`/pets/${pet.id}/visit`);
    revalidatePath("/me");
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

/* 紀念與告別 */
const HEIGHT: Record<string, number> = { 貓: 25, 小型: 30, 中型: 50, 大型: 65 };

/** 開頭有幾張是 AI 畫的四視圖（飼主選了用它才會有）。 */
function drawnViews(form: FormData) {
  return form.get("views") === String(VIEWS) ? VIEWS : 0;
}

export async function createMemorialAction(form: FormData): Promise<Result<string>> {
  try {
    const uid = await requireWriter();
    const pet = await repo.getPet(uid, String(form.get("petId") ?? ""));
    if (!pet) return { ok: false, error: "請先選擇毛孩" };
    // 還在世的毛孩：建立紀念會把牠標成已離開，要明確確認過（按錯的話照顧提醒會全部取消）
    if (pet.status === "在世" && form.get("confirmPassed") !== "1") return { ok: false, error: `${pet.name}還在世。牠還在的話，請用「幫牠留下 3D」；已經離開了，請先勾選確認。` };
    const memories = String(form.get("memories") ?? "").trim().slice(0, 1200);
    const passed = async () => {
      if (pet.status !== "已離開") await repo.savePet(uid, { ...pet, status: "已離開", passedAt: nowIso() });
      await repo.retirePet(uid, pet.id);
      revalidatePath("/memorial");
    };
    // 牠還在時已經留下 3D：直接轉成紀念，不用重新上傳照片
    if (form.get("fromKeepsake") === "1") {
      const k = await repo.keepsakeToMemorial(uid, pet.id, memories);
      if (!k) return { ok: false, error: "找不到生前留下的 3D，請改成上傳照片" };
      await passed();
      return { ok: true, data: k.id };
    }
    const views = drawnViews(form);
    const files = form.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0).slice(0, KEEPSAKE_MAX + views);
    if (!files.length) return { ok: false, error: "至少要一張照片" };
    const photos: string[] = [];
    for (const f of files) photos.push((await photoFrom(uid, f))!);
    await passed();
    const m = await repo.createMemorial({
      uid, petId: pet.id, petName: pet.name, kind: pet.kind,
      heightCm: HEIGHT[pet.kind === "貓" ? "貓" : pet.size ?? "中型"], photos, memories,
      // 側面照有幾張（表單已經把最適合的排第一）：第一張做壞時工作站會換下一張
      sides: Math.max(1, Math.min(photos.length, Number(form.get("sides")) || 1)),
      ...(views ? { drawn: true, views } : {}),
    });
    revalidatePath("/memorial");
    return { ok: true, data: m.id };
  } catch (e) {
    return fail(e);
  }
}

/** 趁牠還在，用多角度照片（或影片裡挑出的畫面）先留下 3D。重拍時取代舊的那一份。 */

export async function createKeepsakeAction(form: FormData): Promise<Result<string>> {
  try {
    const uid = await requireWriter();
    const pet = await repo.getPet(uid, String(form.get("petId") ?? ""));
    if (!pet) return { ok: false, error: "找不到這隻毛孩" };
    if (pet.status !== "在世") return { ok: false, error: "牠已經離開了，請改用「紀念與告別」" };
    const views = drawnViews(form);
    const files = form.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0).slice(0, KEEPSAKE_MAX + views);
    if (!files.length) return { ok: false, error: "至少要一張站著、拍到全身的側面照" };
    const photos: string[] = [];
    for (const f of files) photos.push((await photoFrom(uid, f))!);
    const old = await repo.keepsakeOf(uid, pet.id);
    if (old) {
      for (const f of [...old.photos, ...(old.glb ? [old.glb] : [])]) await deleteFileByUrl(f).catch(() => undefined);
      await repo.deleteMemorial(old.id);
    }
    const m = await repo.createMemorial({
      uid, petId: pet.id, petName: pet.name, kind: pet.kind, keepsake: true,
      heightCm: HEIGHT[pet.kind === "貓" ? "貓" : pet.size ?? "中型"], photos, memories: "",
      sides: Math.max(1, Math.min(photos.length, Number(form.get("sides")) || 1)),
      ...(views ? { drawn: true, views } : {}),
    });
    revalidatePath("/me");
    return { ok: true, data: m.id };
  } catch (e) {
    return fail(e);
  }
}

async function ownMemorial(id: string) {
  const uid = await requireWriter();
  const m = await repo.getMemorial(id);
  if (!m || m.uid !== uid) throw new Error("找不到這個紀念");
  return m;
}

/**
 * 送出 3D 前先看第一張照片的姿勢。照片不存檔，只送給 AI 看。
 * 檢查本身出錯時不擋人（回傳 ok）。
 */
export async function checkShapePhotoAction(form: FormData): Promise<Result<{ ok: boolean; problem: string }>> {
  try {
    const uid = await requireWriter();
    const f = form.get("photo");
    if (!(f instanceof File) || f.size === 0 || f.size > MAX_PHOTO || !f.type.startsWith("image/")) return { ok: false, error: "照片太大或格式不支援" };
    try {
      const photo = { inlineData: { mimeType: f.type, data: Buffer.from(await f.arrayBuffer()).toString("base64") } };
      // angle 沒給就是第一張（決定身形的側面全身）；其他角度只檢查是不是站著
      const angle = String(form.get("angle") ?? "").slice(0, 20);
      const r = angle ? await checkStandingPhoto(uid, photo, angle) : await checkShapePhoto(uid, photo);
      return { ok: true, data: { ok: r.ok, problem: r.ok ? "" : r.problem || "這張不太適合，請等牠站好再拍一次。" } };
    } catch (e) {
      // 檢查失敗（AI 沒設定、額度用完、連線問題）就不擋人
      console.error("3D 照片檢查失敗", (e as Error).message);
      return { ok: true, data: { ok: true, problem: "" } };
    }
  } catch (e) {
    return fail(e);
  }
}

/**
 * 「幫牠留下 3D」：飼主隨便上傳照片，AI 判斷每張是哪個角度、牠有沒有站著。照片不存檔，只送給 AI 看。
 * 檢查本身出錯時回傳 null，讓表單不要擋人。
 */
export async function classifyKeepsakePhotoAction(form: FormData): Promise<Result<PhotoCheck | null>> {
  try {
    const uid = await requireWriter();
    const f = form.get("photo");
    if (!(f instanceof File) || f.size === 0 || f.size > MAX_PHOTO || !f.type.startsWith("image/")) return { ok: false, error: "照片太大或格式不支援" };
    try {
      return { ok: true, data: await classifyKeepsakePhoto(uid, { inlineData: { mimeType: f.type, data: Buffer.from(await f.arrayBuffer()).toString("base64") } }) };
    } catch (e) {
      console.error("3D 照片角度判斷失敗", (e as Error).message);
      return { ok: true, data: null };
    }
  } catch (e) {
    return fail(e);
  }
}

/**
 * 幾張側面照放在一起，請 AI 挑最適合做 3D 身形的那張。照片不存檔，只送給 AI 看。
 * 出錯時回傳 null，表單就照原本的順序，不擋人。
 */
export async function pickSidePhotoAction(form: FormData): Promise<Result<{ best: number; low: boolean } | null>> {
  try {
    const uid = await requireWriter();
    const files = form.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0 && f.size <= MAX_PHOTO && f.type.startsWith("image/")).slice(0, KEEPSAKE_MAX);
    if (!files.length) return { ok: false, error: "沒有照片" };
    try {
      const parts = await Promise.all(files.map(async (f) => ({ inlineData: { mimeType: f.type, data: Buffer.from(await f.arrayBuffer()).toString("base64") } })));
      return { ok: true, data: await pickSidePhoto(uid, parts) };
    } catch (e) {
      console.error("挑側面照失敗", (e as Error).message);
      return { ok: true, data: null };
    }
  } catch (e) {
    return fail(e);
  }
}

/** 紀念文草稿：AI 依回憶寫；AI 暫停時改用回憶排成一段（by: "rules"）。都只是草稿，飼主確認才顯示。 */
export async function tributeDraftAction(id: string): Promise<Result<{ text: string; by: "ai" | "rules"; note: string }>> {
  try {
    const m = await ownMemorial(id);
    if (!m.memories.trim()) return { ok: false, error: "先寫幾段回憶，才能幫你寫草稿" };
    const pet = await repo.getPet(m.uid, m.petId);
    const years = pet?.birth ? `${pet.birth.slice(0, 4)}～${(pet.passedAt ?? nowIso()).slice(0, 4)}` : "";
    const input = { name: m.petName, kind: m.kind, years, memories: m.memories, traits: pet?.traits ?? [], likes: pet?.likes ?? "", habits: pet?.habits ?? "" };
    try {
      return { ok: true, data: { text: await writeTribute(m.uid, input), by: "ai", note: "" } };
    } catch (e) {
      if (!(e instanceof AiUnavailableError)) throw e;
      return { ok: true, data: { text: tributeTemplate(input), by: "rules", note: e.message } };
    }
  } catch (e) {
    return fail(e);
  }
}

export async function saveTributeAction(id: string, text: string): Promise<Result> {
  try {
    const m = await ownMemorial(id);
    await repo.updateMemorial(m.id, { tribute: text.trim().slice(0, 800), tributeOk: Boolean(text.trim()) });
    revalidatePath(`/memorial/${m.id}`);
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

export async function shareMemorialAction(id: string, on: boolean): Promise<Result<string>> {
  try {
    const m = await ownMemorial(id);
    const shareToken = on ? (m.shareToken ?? repo.newShareToken()) : "";
    await repo.updateMemorial(m.id, { shareToken });
    revalidatePath(`/memorial/${m.id}`);
    return { ok: true, data: shareToken };
  } catch (e) {
    return fail(e);
  }
}

export async function retryMemorialAction(id: string): Promise<Result> {
  try {
    const m = await ownMemorial(id);
    if (m.status !== "失敗") return { ok: false, error: "只有失敗的可以重新排隊" };
    await repo.updateMemorial(m.id, { status: "排隊中", error: "", retries: 0, retryAfter: "" });
    revalidatePath(`/memorial/${m.id}`);
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

/**
 * 取消還沒做好的 3D（排隊中、製作中、失敗）：連同上傳的照片一起刪掉。做好的不能從這裡刪。
 * 工作站如果正在做，做完回報時會找不到這筆，就直接丟掉。毛孩的資料（例如已離開的狀態）不會改回來。
 */
export async function cancelMemorialAction(id: string): Promise<Result> {
  try {
    const m = await ownMemorial(id);
    if (m.status === "完成") return { ok: false, error: "已經做好了，不能取消" };
    for (const f of [...m.photos, ...(m.glb ? [m.glb] : [])]) await deleteFileByUrl(f).catch(() => undefined);
    await repo.deleteMemorial(m.id);
    revalidatePath("/memorial");
    revalidatePath("/me");
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

/* 家人共同照顧 */
export async function createInviteAction(): Promise<Result<{ url: string; expiresAt: string }>> {
  try {
    const uid = await requireWriter();
    if ((await listFamily(uid)).length >= FAMILY_MAX) return { ok: false, error: `最多 ${FAMILY_MAX} 位家人一起照顧，請先移除一位` };
    const inv = await createInvite(uid, (await repo.getOwner(uid))?.displayName ?? "");
    return { ok: true, data: { url: liffUrl(`/join/${inv.id}`), expiresAt: inv.expiresAt } };
  } catch (e) {
    return fail(e);
  }
}

export async function acceptInviteAction(token: string): Promise<Result<string>> {
  try {
    const uid = await requireWriter();
    const me = await repo.getOwner(uid);
    const r = await acceptInvite(token, uid, me?.displayName ?? "");
    if (!r.ok) return { ok: false, error: r.error };
    // 第一次加入才通知飼主（同一個人重複打開連結不會一直通知）
    if (r.isNew) await notifyFamilyJoined(r.family.ownerUid, r.family.memberName);
    revalidatePath("/me");
    revalidatePath("/family");
    return { ok: true, data: r.family.id };
  } catch (e) {
    return fail(e);
  }
}

/** 飼主移除家人，或家人自己退出。 */
export async function removeFamilyAction(id: string): Promise<Result> {
  try {
    const uid = await requireWriter();
    if (!(await removeFamily(id, uid))) return { ok: false, error: "找不到這位家人" };
    revalidatePath("/me");
    revalidatePath("/family");
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

/* 照顧日曆加到手機行事曆：產生（或拿回）私人的訂閱網址。示範帳號也可以，訂閱到的只是示範資料。 */
export async function calendarLinkAction(): Promise<Result<string>> {
  try {
    const uid = await currentUid();
    if (!uid) throw new NotSignedIn("請先用 LINE 登入");
    return { ok: true, data: await calTokenFor(uid) };
  } catch (e) {
    return fail(e);
  }
}

/** 網址不小心傳給別人時重新產生，舊的馬上失效。 */
export async function resetCalendarLinkAction(): Promise<Result<string>> {
  try {
    const uid = await requireWriter();
    return { ok: true, data: await resetCalToken(uid) };
  } catch (e) {
    return fail(e);
  }
}

/** 刪除帳號：要打「刪除帳號」確認。全部資料、照片、單據和 3D 一起刪掉，然後登出。 */
export async function deleteAccountAction(confirmText: string): Promise<Result> {
  try {
    const uid = await requireWriter();
    if (confirmText.trim() !== "刪除帳號") return { ok: false, error: "請打「刪除帳號」四個字確認" };
    const files = await deleteOwner(uid);
    for (const f of files) await deleteFileByUrl(f).catch(() => undefined);
    await endSession();
    revalidatePath("/", "layout");
    return { ok: true, data: undefined };
  } catch (e) {
    return fail(e);
  }
}

export async function logoutAction(): Promise<Result> {
  await endSession();
  revalidatePath("/me");
  return { ok: true, data: undefined };
}

/**
 * 請 AI 參考飼主的照片，畫一張同一個站姿的四視圖給 3D 用（飼主確認像牠才會用），表單會切成四張。
 * 照片和畫出來的圖都不存檔，畫好直接回傳給表單；畫不出來回傳 null，飼主可以重畫或改用原本的照片。
 */
export async function drawTurnaroundAction(form: FormData): Promise<Result<string | null>> {
  try {
    const uid = await requireWriter();
    const pet = await repo.getPet(uid, String(form.get("petId") ?? ""));
    if (!pet) return { ok: false, error: "找不到這隻毛孩" };
    const files = form.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0 && f.size <= MAX_PHOTO && f.type.startsWith("image/")).slice(0, KEEPSAKE_MAX);
    if (!files.length) return { ok: false, error: "沒有照片" };
    try {
      const parts = await Promise.all(files.map(async (f) => ({ inlineData: { mimeType: f.type, data: Buffer.from(await f.arrayBuffer()).toString("base64") } })));
      const img = await drawTurnaround(uid, parts, pet.kind === "貓" ? "貓" : "狗");
      return { ok: true, data: `data:${img.mimeType};base64,${img.data}` };
    } catch (e) {
      if (e instanceof AiUnavailableError) throw e;
      console.error("AI 畫四視圖失敗", (e as Error).message);
      return { ok: true, data: null };
    }
  } catch (e) {
    return fail(e);
  }
}
