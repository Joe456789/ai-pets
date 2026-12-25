// 飼主的帳號資料：下載一份自己的全部資料、刪除帳號（全部資料和照片一起刪）。
// 個資法第 3 條：當事人可以查詢、請求製給複製本、請求刪除。
import { getDb } from "@/lib/db";
import { deleteCalTokensOf } from "@/lib/calendar";
import { deleteFamilyOf, listCaring, listFamily } from "@/lib/family";
import * as repo from "@/lib/repo";
import { monthKey, nowIso } from "@/lib/time";
import type { AssessmentDoc, CareItem, ChangeDoc, LessonProgress, MemorialDoc, RecordDoc, ReminderDoc, WaitlistDoc } from "@/lib/types";

const db = () => getDb();

/** 最近幾個月的月份（2026-12、2026-11…），AI 用量是一個月一份。 */
function recentMonths(n: number, from = new Date()) {
  const out: string[] = [];
  const d = new Date(from);
  for (let i = 0; i < n; i++) {
    out.push(monthKey(d));
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() - 1);
  }
  return out;
}

/** 下載用：這個人的全部資料。分享連結的密碼和 LINE 對話的暫存狀態不放進去。 */
export async function exportOwner(uid: string) {
  const p = `owners/${uid}`;
  const owner = await repo.getOwner(uid);
  const [family, caring] = await Promise.all([listFamily(uid), listCaring(uid)]);
  const [pets, assessments, promises, prepare, changes, records, learn, care, memorials, reminders, waitlist] = await Promise.all([
    repo.listPets(uid), db().list<AssessmentDoc>(`${p}/assessments`), repo.listPromises(uid), repo.getPrepare(uid), db().list<ChangeDoc>(`${p}/changes`),
    db().list<RecordDoc>(`${p}/records`), db().list<LessonProgress>(`${p}/learn`), repo.listCare(uid), repo.listMemorials(uid),
    db().list<ReminderDoc>("reminders", [["uid", uid]]), db().list<WaitlistDoc>("waitlist", [["uid", uid]]),
  ]);
  return {
    說明: "這是你在「從此有你」的全部資料。照片和 3D 模型是網址，登入後才打得開。",
    exportedAt: nowIso(),
    owner: owner ? { uid: owner.uid, displayName: owner.displayName, createdAt: owner.createdAt } : { uid },
    pets, assessments, promises, prepare, changes, records, care, reminders, learn, waitlist,
    family: family.map((f) => ({ name: f.memberName, joinedAt: f.at })),
    caringFor: caring.map((f) => ({ owner: f.ownerName, joinedAt: f.at })),
    memorials: memorials.map(({ shareToken, ...m }) => ({ ...m, shared: Boolean(shareToken) })),
  };
}

/** 刪除帳號：刪掉這個人的全部資料，回傳要刪除的檔案（照片、單據、3D 模型）。 */
export async function deleteOwner(uid: string): Promise<string[]> {
  const p = `owners/${uid}`;
  const files: string[] = [];
  const owner = await repo.getOwner(uid);
  if (owner?.state?.mode === "record_review") files.push(owner.state.photo);
  for (const pet of await repo.listPets(uid)) files.push(...(await repo.deletePet(uid, pet.id)));
  // 沒有綁定毛孩、或毛孩刪掉後還留著的
  for (const r of await db().list<RecordDoc>(`${p}/records`)) { if (r.photo) files.push(r.photo); await repo.deleteRecord(uid, r.id); }
  for (const c of await db().list<ChangeDoc>(`${p}/changes`)) { await db().delete(`${p}/changes/${c.id}`); await db().delete(`reminders/chg-${c.id}`); }
  for (const x of await repo.listPromises(uid)) await repo.deletePromise(uid, x.id);
  for (const a of await db().list<AssessmentDoc>(`${p}/assessments`)) await db().delete(`${p}/assessments/${a.id}`);
  for (const l of await db().list<LessonProgress>(`${p}/learn`)) await db().delete(`${p}/learn/${l.id}`);
  await db().delete(`${p}/prepare/current`);
  for (const c of await db().list<CareItem>("care", [["uid", uid]])) await db().delete(`care/${c.id}`);
  for (const r of await db().list<ReminderDoc>("reminders", [["uid", uid]])) await db().delete(`reminders/${r.id}`);
  for (const m of await db().list<MemorialDoc>("memorials", [["uid", uid]])) { files.push(...m.photos, ...(m.glb ? [m.glb] : [])); await repo.deleteMemorial(m.id); }
  for (const w of await db().list<WaitlistDoc>("waitlist", [["uid", uid]])) await db().delete(`waitlist/${w.id}`);
  for (const o of await db().list<{ id: string }>("outbox", [["to", uid]])) await db().delete(`outbox/${o.id}`);
  await deleteFamilyOf(uid);
  await deleteCalTokensOf(uid);
  for (const m of recentMonths(24)) await db().delete(`usage/${uid}__${m}`);
  await db().delete(p);
  return [...new Set(files.filter(Boolean))];
}
