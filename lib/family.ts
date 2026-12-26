// 家人共同照顧：飼主產生邀請連結傳給家人，家人用自己的 LINE 登入後加入，
// 就能看毛孩的照顧日曆、回診日和醫療紀錄（只能看，不能改；照顧提醒可以按「完成了」），也會一起收到 LINE 提醒。
// 承諾書上的緊急照顧人也可以邀請進來：真的要接手時，知道牠吃什麼、什麼時候該打疫苗。
import { randomBytes } from "node:crypto";
import { getDb } from "@/lib/db";
import { nowIso } from "@/lib/time";
import type { FamilyDoc, InviteDoc } from "@/lib/types";

/** 一個飼主最多幾位家人。測試期間大家都是 5 位；正式開放付費後，免費方案 1 位（緊急照顧人），家庭方案 5 位。 */
export const FAMILY_MAX = 5;
export const INVITE_DAYS = 7;
/** 示範帳號不能真的邀請家人，用這個網址預覽「家人看到的畫面」（看的是示範帳號自己的毛孩） */
export const DEMO_PREVIEW = "demo-preview";

const db = () => getDb();

export const listFamily = (ownerUid: string) => db().list<FamilyDoc>("family", [["ownerUid", ownerUid]]);
export const listCaring = (memberUid: string) => db().list<FamilyDoc>("family", [["memberUid", memberUid]]);
export const getFamily = (id: string) => (/^[\w-]{1,40}$/.test(id) ? db().get<FamilyDoc>(`family/${id}`) : Promise.resolve(null));

/** 這個人是不是這位飼主的家人。 */
export async function isFamily(ownerUid: string, memberUid: string) {
  return (await listCaring(memberUid)).some((f) => f.ownerUid === ownerUid);
}

export async function createInvite(ownerUid: string, ownerName: string, now = new Date()): Promise<InviteDoc> {
  const id = randomBytes(12).toString("base64url");
  const doc: InviteDoc = { id, ownerUid, ownerName, at: now.toISOString(), expiresAt: new Date(now.getTime() + INVITE_DAYS * 864e5).toISOString() };
  await db().set(`family-invites/${id}`, doc);
  return doc;
}

export const getInvite = (token: string) => (/^[\w-]{10,40}$/.test(token) ? db().get<InviteDoc>(`family-invites/${token}`) : Promise.resolve(null));

/** 邀請連結現在能不能用；不能用時回傳原因。 */
export function inviteProblem(inv: InviteDoc | null, memberUid: string, now = new Date()) {
  if (!inv) return "這個邀請連結不存在，請對方重新產生一個。";
  if (inv.usedBy && inv.usedBy !== memberUid) return "這個邀請連結已經有人用過了，請對方重新產生一個。";
  if (inv.expiresAt < now.toISOString()) return "這個邀請連結已經過期（7 天內有效），請對方重新產生一個。";
  if (inv.ownerUid === memberUid) return "這是你自己產生的邀請連結，請傳給家人，讓他們用自己的 LINE 打開。";
  return "";
}

/** 接受邀請：成為這位飼主的家人。同一個人重複接受不會多一筆。 */
export async function acceptInvite(token: string, memberUid: string, memberName: string, now = new Date()): Promise<{ ok: true; family: FamilyDoc; isNew: boolean } | { ok: false; error: string }> {
  const inv = await getInvite(token);
  const problem = inviteProblem(inv, memberUid, now);
  if (problem || !inv) return { ok: false, error: problem };
  const members = await listFamily(inv.ownerUid);
  const already = members.find((m) => m.memberUid === memberUid);
  if (already) return { ok: true, family: already, isNew: false };
  if (members.length >= FAMILY_MAX) return { ok: false, error: `${inv.ownerName || "對方"}已經有 ${FAMILY_MAX} 位家人一起照顧了，請對方先移除一位。` };
  const family: FamilyDoc = { id: randomBytes(9).toString("base64url"), ownerUid: inv.ownerUid, ownerName: inv.ownerName, memberUid, memberName, at: nowIso() };
  await db().set(`family/${family.id}`, family);
  await db().update(`family-invites/${token}`, { usedBy: memberUid });
  return { ok: true, family, isNew: true };
}

/** 飼主移除家人，或家人自己退出。其他人不能動。 */
export async function removeFamily(id: string, byUid: string) {
  const f = await getFamily(id);
  if (!f || (f.ownerUid !== byUid && f.memberUid !== byUid)) return false;
  await db().delete(`family/${id}`);
  return true;
}

/** 刪除帳號時：自己邀請的家人、自己去照顧別人的、還沒用的邀請連結都刪掉。 */
export async function deleteFamilyOf(uid: string) {
  for (const f of [...(await listFamily(uid)), ...(await listCaring(uid))]) await db().delete(`family/${f.id}`);
  for (const i of await db().list<InviteDoc>("family-invites", [["ownerUid", uid]])) await db().delete(`family-invites/${i.id}`);
}
