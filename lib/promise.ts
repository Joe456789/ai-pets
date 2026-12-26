// 飼養承諾書：把「終養不棄養」寫下來、簽名，並先想好「我臨時不能照顧時誰接手」。
// 內容全部是固定條文和選項，不用 AI；每年承諾日的前一天用 LINE 提醒回來看一次。
import { addMonths } from "@/lib/care";
import type { PromiseDoc } from "@/lib/types";

export type PromiseItem = { key: string; title: string; text: string; required: boolean };

/** 承諾條文。前兩條是核心，一定要勾才能簽。 */
export const PROMISES: PromiseItem[] = [
  { key: "lifelong", title: "照顧一輩子", text: "不論牠生病、變老、行為出問題，我都會照顧牠到最後。", required: true },
  { key: "never-abandon", title: "絕不棄養", text: "真的沒辦法繼續養時，我會親自替牠找一個能照顧一輩子的新家並完成交接，絕不放養或丟棄。", required: true },
  { key: "vet", title: "生病就看獸醫", text: "牠不舒服時帶牠看獸醫，並每個月存一筆醫療預備金。", required: false },
  { key: "register", title: "晶片與登記", text: "植入晶片、完成寵物登記，搬家或換電話時記得更新資料。", required: false },
  { key: "neuter", title: "依建議絕育", text: "依獸醫建議安排絕育，不讓牠意外懷孕。", required: false },
  { key: "company", title: "每天陪伴", text: "每天陪牠玩、散步，不讓牠長時間孤單。", required: false },
  { key: "safety", title: "安全出門", text: "不讓牠獨自在外遊蕩；出門用牽繩或外出籠。", required: false },
  { key: "change", title: "生活變動先安排牠", text: "搬家、懷孕、出國、工作變忙時，先替牠安排好，牠不是第一個被放棄的。", required: false },
  { key: "goodbye", title: "陪牠走到最後", text: "牠老了、病了，我會陪在身邊，好好說再見。", required: false },
];

export const REQUIRED_KEYS = PROMISES.filter((p) => p.required).map((p) => p.key);

/** 如果真的照顧不了，我會先做的事（可多選）。 */
export const FALLBACKS = [
  "先請家人或朋友暫時幫忙",
  "做一次「生活變動檢查」找方法",
  "聯絡原本的送養單位或收容所詢問協助",
  "親自替牠找新家，交接後持續關心",
] as const;

export const RELATIONS = ["家人", "朋友", "室友", "鄰居", "寵物保姆", "其他"] as const;

export type PromiseInput = {
  petId?: string;
  petName: string;
  signer: string;
  items: string[];
  backup: { name: string; relation: string; contact: string; agreed: boolean } | null;
  fallbacks: string[];
  note: string;
};

/** 整理飼主填的內容：去掉不認得的選項、截斷太長的字。核心條文沒勾、沒簽名就回傳錯誤訊息。 */
export function cleanPromise(x: PromiseInput): { ok: true; value: PromiseInput } | { ok: false; error: string } {
  const signer = x.signer.trim().slice(0, 20);
  const petName = (x.petName.trim() || "未來的毛孩").slice(0, 20);
  const known = new Set(PROMISES.map((p) => p.key));
  const items = [...new Set(x.items.filter((k) => known.has(k)))];
  if (!REQUIRED_KEYS.every((k) => items.includes(k))) return { ok: false, error: "「照顧一輩子」和「絕不棄養」是這份承諾的核心，要勾選才能簽。" };
  if (!signer) return { ok: false, error: "請在最後簽上你的名字。" };
  const fallbacks = [...new Set(x.fallbacks.filter((f) => (FALLBACKS as readonly string[]).includes(f)))];
  let backup: PromiseInput["backup"] = null;
  if (x.backup && x.backup.name.trim()) {
    const relation = (RELATIONS as readonly string[]).includes(x.backup.relation) ? x.backup.relation : "其他";
    backup = { name: x.backup.name.trim().slice(0, 20), relation, contact: x.backup.contact.trim().slice(0, 40), agreed: Boolean(x.backup.agreed) };
  }
  return { ok: true, value: { petId: x.petId, petName, signer, items, backup, fallbacks, note: x.note.trim().slice(0, 200) } };
}

/** 承諾書的完整度：核心條文以外，緊急照顧人和備案是最常被忽略、也最能防止棄養的。 */
export function promiseGaps(p: Pick<PromiseDoc, "backup" | "fallbacks" | "items">) {
  const gaps: string[] = [];
  if (!p.backup) gaps.push("還沒有緊急照顧人：生病、住院或出國時，誰能馬上接手？");
  else if (!p.backup.agreed) gaps.push(`還沒問過${p.backup.name}：先跟對方說好，緊急時才找得到人。`);
  if (!p.fallbacks.length) gaps.push("還沒想好備案：真的照顧不了時，先做什麼？");
  if (!p.items.includes("vet")) gaps.push("每月存一點醫療預備金，可以避免一次大筆醫療費讓人想放棄。");
  return gaps;
}

/** 下一次回顧日（一年後）。提醒在前一天推。 */
export const reviewDate = (signedOn: string) => addMonths(signedOn, 12);
/** 這份承諾書的下一次回顧：回顧過的從回顧那天算，沒有的從簽署日算。 */
export const nextReview = (p: Pick<PromiseDoc, "signedOn" | "reviewedOn">) => reviewDate(p.reviewedOn ?? p.signedOn);
