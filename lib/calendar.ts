import { randomBytes } from "node:crypto";
import { getDb } from "@/lib/db";
import { listCaring } from "@/lib/family";
import type { CalEvent } from "@/lib/ics";
import { liffUrl } from "@/lib/line/messages";
import { nextReview } from "@/lib/promise";
import * as repo from "@/lib/repo";
import { nowIso, taipeiDate } from "@/lib/time";
import type { CareItem, ChangeDoc, PromiseDoc, RecordDoc } from "@/lib/types";

/**
 * 照顧日曆加到手機行事曆：每位飼主一條私人的訂閱網址（/api/cal/<token>.ics）。
 * 拿到網址的人就看得到照顧日曆，所以 token 是 128 位元的亂數；飼主可以重新產生，舊的馬上失效。
 * 內容：照顧項目的下一次、回診日、生活變動的日子、承諾書滿一年的回顧。
 * 一起照顧的家人也會有那幾隻毛孩的照顧項目和回診（生活變動、承諾回顧是飼主自己的事，不放；和 LINE 推播一樣）。
 */

export type CalTokenDoc = { token: string; uid: string; at: string };
export const CAL_NAME = "從此有你・照顧提醒";

const db = () => getDb();
const TOKEN_RE = /^[\w-]{20,40}$/;

export const getCalToken = (token: string) => (TOKEN_RE.test(token) ? db().get<CalTokenDoc>(`cal-tokens/${token}`) : Promise.resolve(null));

/** 這位飼主的訂閱 token；還沒有（或已經失效）就產生一個。 */
export async function calTokenFor(uid: string) {
  const cur = (await repo.getOwner(uid))?.calToken;
  if (cur && (await getCalToken(cur))?.uid === uid) return cur;
  return newCalToken(uid, cur);
}

/** 重新產生：舊的網址馬上失效，已經訂閱的行事曆要重新訂閱。 */
export async function resetCalToken(uid: string) {
  return newCalToken(uid, (await repo.getOwner(uid))?.calToken);
}

async function newCalToken(uid: string, old?: string) {
  if (old) await db().delete(`cal-tokens/${old}`);
  const token = randomBytes(16).toString("base64url");
  await db().set(`cal-tokens/${token}`, { token, uid, at: nowIso() } satisfies CalTokenDoc);
  await db().update(`owners/${uid}`, { calToken: token });
  return token;
}

/** 刪除帳號時：這個人所有的訂閱網址都失效。 */
export async function deleteCalTokensOf(uid: string) {
  for (const t of await db().list<CalTokenDoc>("cal-tokens", [["uid", uid]])) await db().delete(`cal-tokens/${t.token}`);
}

export type CalInput = {
  /** path：在行事曆裡點連結要打開的頁面（家人的是家人頁） */
  care: { item: CareItem; path: string }[];
  visits: { rec: RecordDoc; petName: string; path: string }[];
  changes: ChangeDoc[];
  promises: PromiseDoc[];
};

/** 前一天早上 9 點提醒 */
const DAY_BEFORE_9AM = -15;
const minusDays = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00+08:00`) - n * 864e5).toISOString().slice(0, 10);

/** 把資料排成行事曆事件（照日期排）。link 把頁面路徑變成點得開的網址（LINE 裡用 LIFF 網址，會自動登入）。 */
export function calendarEvents(input: CalInput, today: string, link: (path: string) => string): CalEvent[] {
  const out: CalEvent[] = [];
  for (const { item: c, path } of input.care) {
    if (!c.nextDue) continue;
    out.push({
      uid: `care-${c.id}@congciyouni`, date: c.nextDue, title: `${c.petName}：${c.label || c.kind}`,
      note: `每 ${c.everyMonths} 個月一次。做完了到「照顧日曆」按「完成了」，下一次的日期會自動更新。`,
      url: link(path), alarmHours: DAY_BEFORE_9AM,
    });
  }
  // 已經過了一個月的回診就不放了
  const recent = minusDays(today, 30);
  for (const { rec, petName, path } of input.visits) {
    if (!rec.followUp || rec.followUp < recent) continue;
    out.push({
      uid: `visit-${rec.id}@congciyouni`, date: rec.followUp, title: `${petName}回診${rec.clinic ? `：${rec.clinic}` : ""}`,
      note: "看診摘要可以直接給醫生看：基本資料、最近看診、用藥和預防保健。", url: link(path), alarmHours: DAY_BEFORE_9AM,
    });
  }
  const week = minusDays(today, 7);
  for (const ch of input.changes) {
    const d = ch.answers.date;
    if (!d || ch.answers.when === "已經發生" || d < week) continue;
    out.push({
      uid: `change-${ch.id}@congciyouni`, date: d, title: `${ch.petName || "毛孩"}：${ch.answers.change}`,
      note: "打開準備清單，看看還有哪些還沒做。", url: link(`/change/${ch.id}`), alarmHours: DAY_BEFORE_9AM,
    });
  }
  for (const p of repo.latestPromisePerPet(input.promises)) {
    const d = nextReview(p);
    if (d < week) continue;
    out.push({
      uid: `promise-${p.id}@congciyouni`, date: d, title: `回顧為${p.petName}簽的飼養承諾書`,
      note: "簽下滿一年了。緊急照顧人和備案還適用嗎？", url: link(`/promise/${p.id}`), alarmHours: 9,
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** 這個人的行事曆：自己的全部，加上一起照顧的毛孩的照顧項目和回診。離開的毛孩不放。 */
export async function calendarFor(uid: string, today = taipeiDate()) {
  const owners = [{ owner: uid, family: "" }, ...(await listCaring(uid)).map((f) => ({ owner: f.ownerUid, family: f.id }))];
  const input: CalInput = { care: [], visits: [], changes: [], promises: [] };
  for (const { owner, family } of owners) {
    const pets = (await repo.listPets(owner)).filter((p) => p.status === "在世");
    const alive = new Set(pets.map((p) => p.id));
    const carePath = family ? `/family/${family}` : "/care";
    for (const item of await repo.listCare(owner)) if (alive.has(item.petId)) input.care.push({ item, path: carePath });
    for (const p of pets) {
      for (const rec of await repo.listRecords(owner, p.id)) input.visits.push({ rec, petName: p.name, path: `/pets/${p.id}/visit${family ? `?f=${family}` : ""}` });
    }
  }
  // 生活變動和承諾回顧：離開的毛孩不放（還沒養、沒選毛孩的照放）
  const gone = new Set((await repo.listPets(uid)).filter((p) => p.status === "已離開").map((p) => p.id));
  const [changes, promises] = await Promise.all([repo.listChanges(uid), repo.listPromises(uid)]);
  input.changes = changes.filter((c) => !gone.has(c.petId));
  input.promises = promises.filter((p) => !gone.has(p.petId));
  return calendarEvents(input, today, liffUrl);
}
