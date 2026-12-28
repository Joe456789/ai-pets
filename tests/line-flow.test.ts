import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";

const lineCalls = vi.hoisted(() => ({ replies: [] as { messages: Record<string, unknown>[] }[], pushes: [] as { to: string; messages: unknown[] }[] }));
const ai = vi.hoisted(() => ({ generateJson: vi.fn() }));

vi.mock("@/lib/line/client", async (orig) => {
  const actual = await orig<typeof import("@/lib/line/client")>();
  return {
    ...actual,
    lineClient: () => ({
      reply: async (_t: string, _u: string, messages: Record<string, unknown>[]) => { lineCalls.replies.push({ messages }); },
      push: async (to: string, messages: unknown[]) => { lineCalls.pushes.push({ to, messages }); },
      getContent: async () => ({ buffer: await sharp({ create: { width: 40, height: 60, channels: 3, background: "#fafafa" } }).jpeg().toBuffer(), contentType: "image/jpeg" }),
      showLoading: async () => undefined,
      getDisplayName: async () => "測試飼主",
    }),
  };
});
vi.mock("@/lib/ai/gemini", async (orig) => {
  const actual = await orig<typeof import("@/lib/ai/gemini")>();
  return { ...actual, generateJson: ai.generateJson };
});

import { getDb } from "@/lib/db";
import { resetFileDb } from "@/lib/db/file";
import { addMonths } from "@/lib/care";
import { lessonById, quizOf } from "@/lib/lessons";
import { assessReadiness } from "@/lib/readiness";
import type { AssessAnswers } from "@/lib/types";
import { acceptInvite, createInvite } from "@/lib/family";
import { handleLineEvents, sendLessons, sendReminders, type LineEvent } from "@/lib/line/handler";
import { scopeOf } from "@/lib/media";
import * as repo from "@/lib/repo";
import { taipeiDate } from "@/lib/time";
import { workerAuthorized } from "@/lib/worker";

const U = "U0123456789abcdef0123456789abcdef";
let seq = 0;
const ev = (e: Partial<LineEvent>) => handleLineEvents([{ type: "message", webhookEventId: `e${seq++}`, replyToken: `r${seq}`, source: { type: "user", userId: U }, ...e } as LineEvent]);
const say = (text: string) => ev({ message: { type: "text", id: "m", text } });
const photo = () => ev({ message: { type: "image", id: "img" } });
const press = (data: string) => ev({ type: "postback", postback: { data } });
const lastText = () => JSON.stringify(lineCalls.replies.at(-1)!.messages);
const tokenFrom = (s: string) => /t=([0-9a-f]{8})/.exec(s)?.[1] ?? "";

const future = taipeiDate(new Date(Date.now() + 10 * 864e5));
const draft = {
  isMedicalDoc: true, visitDate: "2026/11/10", clinic: "示範動物醫院", items: [{ name: "耳道檢查", note: "" }],
  meds: [{ name: "耳滴劑", usage: "一天兩次" }], followUp: future.replaceAll("-", "/"), total: 1200,
  terms: [{ term: "外耳炎", plain: "外耳道發炎的統稱" }],
};

beforeEach(async () => {
  resetFileDb();
  lineCalls.replies.length = 0;
  lineCalls.pushes.length = 0;
  ai.generateJson.mockReset();
  await repo.setLineCreds({ channelSecret: "s", channelAccessToken: "t" });
});
afterAll(() => rmSync(join(process.cwd(), ".data", "files", scopeOf(U)), { recursive: true, force: true }));

describe("LINE 飼主流程", () => {
  it("加好友會建立飼主並打招呼", async () => {
    await ev({ type: "follow" });
    expect(lastText()).toContain("從此有你");
    // 三個階段的功能都講到，下面有「使用說明」「來一課」可以直接按
    for (const w of ["飼養前評估", "飼養承諾書", "照顧日曆", "家人共同照顧", "看診摘要", "紀念與告別", "a=help", "a=lesson", "還在考慮要不要養", "已經在養了"]) expect(lastText()).toContain(w);
    expect((await repo.getOwner(U))?.displayName).toBe("測試飼主");
    // 快速回覆分兩條路：按了就送出那句話，各自帶到評估、我的毛孩
    await say("我想做飼養前評估");
    expect(lastText()).toContain("/assess");
    await say("新增毛孩");
    expect(lastText()).toContain("/pets/new");
  });

  it("還沒有毛孩時，拍醫療單據會請他先新增", async () => {
    await press("a=record");
    expect(lastText()).toContain("先新增你的毛孩");
  });

  it("拍單據 → AI 整理 → 確認存檔，有回診日就排提醒", async () => {
    const pet = await repo.savePet(U, { name: "麻糬", kind: "貓" });
    await press("a=record");
    expect(lastText()).toContain("麻糬的看診單據");
    ai.generateJson.mockResolvedValueOnce(draft);
    await photo();
    const card = lastText();
    expect(card).toContain("請確認");
    expect(card).toContain("外耳炎");
    expect(card).toContain("不是診斷");
    await press(`a=record_ok&t=${tokenFrom(card)}`);
    expect(lastText()).toContain("已存到麻糬的醫療紀錄");
    const recs = await repo.listRecords(U, pet.id);
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({ visitDate: "2026-11-10", followUp: future, total: 1200 });
    expect(recs[0].photo).toMatch(/^\/files\/o-/);
    // 同一張卡片按第二次不會重複存
    await press(`a=record_ok&t=${tokenFrom(card)}`);
    expect(lastText()).toContain("處理過");
    expect(await repo.listRecords(U, pet.id)).toHaveLength(1);
  });

  it("不是單據的照片不會存，也不會留下照片", async () => {
    await repo.savePet(U, { name: "麻糬", kind: "貓" });
    await press("a=record");
    ai.generateJson.mockResolvedValueOnce({ ...draft, isMedicalDoc: false });
    await photo();
    expect(lastText()).toContain("不是動物醫院的單據");
  });

  it("AI 暫停時傳單據：不留照片，帶到網頁自己填", async () => {
    const { AiUnavailableError } = await import("@/lib/ai/gemini");
    const { readdirSync, existsSync } = await import("node:fs");
    const pet = await repo.savePet(U, { name: "麻糬", kind: "貓" });
    await press("a=record");
    const dir = join(process.cwd(), ".data", "files", scopeOf(U));
    const jpgs = () => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".jpg")).sort() : []);
    const before = jpgs();
    ai.generateJson.mockRejectedValueOnce(new AiUnavailableError("本月 AI 使用量已達上限，請下個月再試"));
    await photo();
    const out = lastText();
    expect(out).toContain("沒辦法自動整理單據");
    expect(out).toContain("打開網頁自己填");
    expect(out).toContain(`/pets/${pet.id}/records`);
    expect((await repo.getOwner(U))?.state).toEqual({ mode: "none" });
    expect(jpgs()).toEqual(before);
  });

  it("打「承諾書」「準備清單」「方案」會給對應的頁面；說想放棄時還是先接住", async () => {
    await say("我想簽承諾書");
    expect(lastText()).toContain("/promise");
    // 簽過的話，直接打開那一份
    const signed = await repo.savePromise(U, { petId: "", petName: "未來的毛孩", signer: "我", items: [], backup: null, fallbacks: [], note: "", signedOn: "2026-12-01" });
    await say("承諾書");
    expect(lastText()).toContain(`/promise/${signed.id}`);
    await say("養狗要準備什麼");
    expect(lastText()).toContain("/prepare");
    // 存過清單的，告訴他還剩幾件
    await repo.savePrepare(U, { answers: { kind: "貓", age: "成年", home: "套房", rent: false, kids: false, otherPets: false }, done: [] });
    await say("準備清單");
    expect(lastText()).toMatch(/還有 \d+ 件沒做/);
    await say("方案");
    expect(lastText()).toContain("/plans");
    await say("我想放棄牠，不想再承諾了");
    expect(lastText()).toContain("謝謝你願意說出來");
  });

  it("打「家人」「行事曆」「評估」「紀念」「我的毛孩」會給對應的頁面；家人過敏還是先走生活變動", async () => {
    await say("想邀請我媽一起照顧");
    expect(lastText()).toContain("/family");
    await say("驅蟲提醒在哪裡設");
    expect(lastText()).toContain("/care");
    await say("我適不適合養狗");
    expect(lastText()).toContain("/assess");
    // 做過評估的：先給上次的報告，也能再做一次
    const answers: AssessAnswers = {
      kind: "狗", alone: "8～10 小時", activity: "30 分鐘～1 小時", travel: "很少", budget: "2,000～4,000 元", fund: "沒有",
      housing: "租屋，還沒問房東", space: "公寓或大樓", family: [], otherPets: "沒有", changes: [], experience: "第一次養",
      backup: "還沒想過", ownerHealth: "應該可以", reason: "想了很久",
    };
    const done = await repo.saveAssessment(U, { answers, result: assessReadiness(answers), report: null });
    await say("評估");
    expect(lastText()).toContain(`/assess/${done.id}`);
    expect(lastText()).toContain("重新評估");
    await say("牠過世了，想做紀念");
    expect(lastText()).toContain("/memorial");
    // 說毛孩離開了：先回應心情，再告訴他怎麼停掉提醒、做紀念
    await say("我家狗狗昨天走了");
    expect(lastText()).toContain("很遺憾聽到這個消息");
    expect(lastText()).toContain("/memorial");
    // 跑走了、不見了是走失，不是過世：先給找牠的方法
    await say("我家狗狗昨天跑走了");
    expect(lastText()).toContain("先別慌");
    expect(lastText()).not.toContain("很遺憾");
    await say("貓咪不見了怎麼辦");
    expect(lastText()).toContain("晶片");
    await say("我先走了，掰掰");
    expect(lastText()).not.toContain("很遺憾");
    // 說的是人離開，不是毛孩
    await say("她離開了以後我要自己照顧貓");
    expect(lastText()).not.toContain("謝謝你陪牠走完");
    // 家人過世：先關心人，再談毛孩之後誰照顧
    await say("我媽過世了，家裡的貓不知道怎麼辦");
    expect(lastText()).toContain("請先好好照顧自己");
    expect(lastText()).toContain("/change");
    expect(lastText()).not.toContain("謝謝你陪牠走完");
    await say("麻糬昨天過世了");
    expect(lastText()).toContain("謝謝你陪牠走完");
    await say("我的貓咪上週走了");
    expect(lastText()).toContain("謝謝你陪牠走完");
    // 說得出是哪一隻：附上牠的資料頁，準備好了再標成已離開
    const mochi = await repo.savePet(U, { name: "麻糬", kind: "貓" });
    await repo.savePet(U, { name: "小黑", kind: "狗" });
    await say("麻糬昨天過世了");
    expect(lastText()).toContain("謝謝你陪麻糬走完");
    expect(lastText()).toContain(`/pets/${mochi.id}`);
    // 直接說名字加「走了」也接得住
    await say("小黑昨天走了");
    expect(lastText()).toContain("謝謝你陪小黑走完");
    await say("吃了藥之後好多了");
    expect(lastText()).toContain("太好了");
    await say("狗狗昨天走了");
    expect(lastText()).not.toContain("/pets/");
    await say("我的毛孩");
    expect(lastText()).toContain("/me");
    await say("家人過敏怎麼辦");
    expect(lastText()).toContain("/change");
    // 家人反對不是「邀請家人」，是養之前要先談好的事
    await say("家人反對我養貓");
    expect(lastText()).toContain("先和一起住的人談好");
    expect(lastText()).not.toContain("/family");
    await say("房東不同意");
    expect(lastText()).toContain("/assess");
    await say("家人");
    expect(lastText()).toContain("/family");
    await say("想讓家人也看得到紀錄");
    expect(lastText()).toContain("/family");
    await say("謝謝！");
    expect(lastText()).toContain("不客氣");
    await say("你好");
    expect(lastText()).toContain("你好！");
    expect(lastText()).toContain("a=help");
  });

  it("打「看診摘要」：自己的毛孩和一起照顧的毛孩各一張卡；沒有毛孩就先請他新增", async () => {
    await say("看診摘要");
    expect(lastText()).toContain("先在「我的毛孩」新增毛孩");
    const mine = await repo.savePet(U, { name: "麻糬", kind: "狗" });
    const OTHER = "U" + "f".repeat(32);
    const theirs = await repo.savePet(OTHER, { name: "小橘", kind: "貓" });
    const inv = await createInvite(OTHER, "姊姊");
    const fam = await acceptInvite(inv.id, U, "測試飼主");
    if (!fam.ok) throw new Error(fam.error);
    await say("可以給醫生看的那個");
    const t = lastText();
    expect(t).toContain(`/pets/${mine.id}/visit`);
    expect(t).toContain(`/pets/${theirs.id}/visit?f=${fam.family.id}`);
    expect(t).toContain("小橘的看診摘要");
  });

  it("沒選毛孩直接傳照片，會提示先按拍醫療單據", async () => {
    await photo();
    expect(lastText()).toContain("拍醫療單據");
    expect(ai.generateJson).not.toHaveBeenCalled();
  });

  it("講到健康狀況請他找獸醫，不交給 AI", async () => {
    await say("牠今天一直吐");
    expect(lastText()).toContain("獸醫");
    expect(ai.generateJson).not.toHaveBeenCalled();
    await say("牠抽搐了怎麼辦");
    expect(lastText()).toContain("立刻");
  });

  it("常問的事不用 AI 也接得住：小學堂主題、回診、帳號、領養、花費；問「能不能養」不當成放棄", async () => {
    // 小學堂有教的主題，直接給那一課
    for (const [t, title] of [["晶片要去哪裡打", "寵物登記和晶片"], ["結紮", "結紮"], ["颱風要來了", "颱風來之前"], ["狗不能吃什麼", "家裡常見的危險食物"]]) {
      await say(t);
      expect(lastText()).toContain(`小學堂：${title}`);
    }
    // 回診：列出接下來的回診日
    const pet = await repo.savePet(U, { name: "小黑", kind: "狗" });
    await repo.saveRecord(U, "小黑", { petId: pet.id, visitDate: "2026-11-10", clinic: "示範動物醫院", followUp: future } as Parameters<typeof repo.saveRecord>[2]);
    await say("下次回診是什麼時候");
    expect(lastText()).toContain(`小黑 ${future.slice(5).replace("-", "/")}`);
    // 養之前的問題帶到評估；老年、行為、心情、想念都有固定回覆
    for (const [t, want] of [["我想養狗", "/assess"], ["家裡有小孩可以養狗嗎", "/assess"], ["想養兔子", "只針對貓和狗"], ["老狗要注意什麼", "小學堂：老年的健康檢查"],
      ["牠一直咬東西", "行為改變常常有原因"], ["我很難過", "1925"], ["我好想牠", "/memorial"], ["牠吃了我的藥", "立刻聯絡"], ["謝謝你們", "不客氣"], ["牠今天好乖", "很棒"], ["嗯嗯嗯", "這句話我還不太懂"]]) {
      await say(t);
      expect(lastText()).toContain(want);
    }
    await say("怎麼用");
    expect(lastText()).toContain("【飼養前評估】");
    // 使用說明下面有主要功能的快速回覆
    expect(lastText()).toContain('"label":"回診"');
    await say("我要刪除帳號");
    expect(lastText()).toContain("帳號與隱私");
    await say("我想領養");
    expect(lastText()).toContain("動物保護資訊網");
    await say("我昨天從收容所領養了一隻貓");
    expect(lastText()).toContain("謝謝你給牠一個家");
    expect(lastText()).toContain("/pets/new");
    await say("養狗要多少錢");
    expect(lastText()).toContain("一輩子大約要花多少");
    await say("這個要付費嗎");
    expect(lastText()).toContain("/plans");
    await say("可以養兔子嗎");
    expect(lastText()).toContain("只針對貓和狗");
    // 「能不能養」是在問評估；「送養」「幫牠找新主人」才是要放棄
    await say("我能不能養狗");
    expect(lastText()).toContain("/assess");
    expect(lastText()).not.toContain("謝謝你願意說出來");
    for (const t of ["我想送養", "想幫牠找新主人", "我想把狗送回收容所"]) {
      await say(t);
      expect(lastText()).toContain("謝謝你願意說出來");
    }
    // 吃了危險的東西是急事；「吃了藥」不是
    await say("狗吃了巧克力怎麼辦");
    expect(lastText()).toContain("立刻聯絡");
    expect(lastText()).toContain("不要自己催吐");
    await say("牠吃了藥之後好多了");
    expect(lastText()).not.toContain("立刻聯絡");
  });

  it("說出想放棄時先接住，給具體的下一步，也帶到生活變動檢查", async () => {
    await say("我真的養不下去了");
    expect(lastText()).toContain("新家");
    expect(lastText()).toContain("不要放養");
    expect(lastText()).toContain("生活變動檢查");
  });

  it("提到搬家、懷孕這類變動，請他做生活變動檢查；講到症狀還是先請他找獸醫", async () => {
    await say("下個月要搬家了");
    expect(lastText()).toContain("生活變動檢查");
    expect(lastText()).toContain("/change");
    await say("懷孕了牠一直吐");
    expect(lastText()).toContain("獸醫");
    expect(lastText()).not.toContain("生活變動檢查");
  });
});

describe("回診提醒", () => {
  it("明天要回診的推播一次，之後不重複", async () => {
    const tomorrow = taipeiDate(new Date(Date.now() + 864e5));
    await getDb().set("reminders/r1", { id: "r1", uid: U, petId: "p", petName: "麻糬", date: tomorrow, text: "麻糬明天要回診。", sent: false });
    await getDb().set("reminders/r2", { id: "r2", uid: repo.DEMO_UID, petId: "p", petName: "示範", date: tomorrow, text: "x", sent: false });
    expect(await sendReminders()).toBe(1);
    expect(lineCalls.pushes[0].to).toBe(U);
    expect(await sendReminders()).toBe(0);
  });

  it("生活變動的提醒帶到準備清單", async () => {
    const tomorrow = taipeiDate(new Date(Date.now() + 864e5));
    await repo.addReminder({ id: "chg-1", uid: U, petId: "p", petName: "麻糬", date: tomorrow, text: "再過一週就是麻糬的「搬家」了。", sent: false, kind: "生活變動", path: "/change/c1" });
    expect(await sendReminders()).toBe(1);
    const card = JSON.stringify(lineCalls.pushes[0].messages);
    expect(card).toContain("生活變動提醒");
    expect(card).toContain("/change/c1");
  });

  it("毛孩離開後，回診、生活變動、承諾回顧的提醒都取消，不會在牠走了以後還送", async () => {
    const tomorrow = taipeiDate(new Date(Date.now() + 864e5));
    const pet = await repo.savePet(U, { name: "麻糬", kind: "貓" });
    const other = await repo.savePet(U, { name: "小白", kind: "狗" });
    await repo.addReminder({ id: "v1", uid: U, petId: pet.id, petName: "麻糬", date: tomorrow, text: "麻糬明天要回診。", sent: false });
    await repo.addReminder({ id: "chg-x", uid: U, petId: pet.id, petName: "麻糬", date: tomorrow, text: "下週要搬家了。", sent: false, kind: "生活變動" });
    await repo.addReminder({ id: "pro-x", uid: U, petId: pet.id, petName: "麻糬", date: tomorrow, text: "滿一年了。", sent: false, kind: "承諾回顧" });
    await repo.addReminder({ id: "v2", uid: U, petId: other.id, petName: "小白", date: tomorrow, text: "小白明天要回診。", sent: false });
    await repo.savePet(U, { ...pet, status: "已離開" });
    await repo.retirePet(U, pet.id);
    expect((await repo.dueReminders()).map((r) => r.id)).toEqual(["v2"]);
    // 保險：就算提醒還在（例如舊資料），送之前也會擋下來
    await repo.addReminder({ id: "v3", uid: U, petId: pet.id, petName: "麻糬", date: tomorrow, text: "麻糬明天要回診。", sent: false });
    expect(await sendReminders()).toBe(1);
    expect(JSON.stringify(lineCalls.pushes.map((p) => p.messages))).not.toContain("麻糬");
    expect(await sendReminders()).toBe(0);
  });
});

describe("照顧日曆", () => {
  it("今天或明天到期的推播一次；按「完成了」算出下一次，重複按不會再往後推", async () => {
    const today = taipeiDate();
    const tomorrow = taipeiDate(new Date(Date.now() + 864e5));
    const lastMonth = addMonths(tomorrow, -1);
    const pet = await repo.savePet(U, { name: "麻糬", kind: "貓" });
    const c = await repo.addCare({ uid: U, petId: pet.id, petName: "麻糬", kind: "驅蟲", label: "體內外寄生蟲預防", everyMonths: 1, lastDone: lastMonth });
    expect(c.nextDue).toBe(tomorrow);
    // 不記得上次的，一加進來就到期，但不另外推播
    await repo.addCare({ uid: U, petId: pet.id, petName: "麻糬", kind: "疫苗", label: "疫苗補強", everyMonths: 12, lastDone: "" });
    await repo.addCare({ uid: repo.DEMO_UID, petId: "p", petName: "示範", kind: "驅蟲", label: "x", everyMonths: 1, lastDone: lastMonth });
    expect(await sendReminders(today)).toBe(1);
    expect(JSON.stringify(lineCalls.pushes[0].messages)).toContain(`a=care_done&c=${c.id}`);
    expect(await sendReminders(today)).toBe(0);

    await press(`a=care_done&c=${c.id}`);
    expect(lastText()).toContain("記下來了");
    const after = await repo.getCare(c.id);
    expect(after).toMatchObject({ lastDone: today, nextDue: addMonths(today, 1) });
    await press(`a=care_done&c=${c.id}`);
    expect((await repo.getCare(c.id))?.nextDue).toBe(addMonths(today, 1));
  });

  it("幾天前已經在網頁上記過了，按舊的提醒卡不會再往後推", async () => {
    const today = taipeiDate();
    const threeDaysAgo = taipeiDate(new Date(Date.now() - 3 * 864e5));
    const pet = await repo.savePet(U, { name: "麻糬", kind: "貓" });
    const c = await repo.addCare({ uid: U, petId: pet.id, petName: "麻糬", kind: "驅蟲", label: "體內外寄生蟲預防", everyMonths: 1, lastDone: threeDaysAgo });
    await press(`a=care_done&c=${c.id}`);
    expect(lastText()).toContain("已經記下完成了");
    expect((await repo.getCare(c.id))?.lastDone).toBe(threeDaysAgo);
    expect(today).not.toBe(threeDaysAgo);
  });

  it("別人的照顧項目按不了", async () => {
    const c = await repo.addCare({ uid: "Uother", petId: "p", petName: "別人", kind: "驅蟲", label: "x", everyMonths: 1, lastDone: "" });
    await press(`a=care_done&c=${c.id}`);
    expect(lastText()).toContain("找不到");
    expect((await repo.getCare(c.id))?.lastDone).toBe("");
  });
});

describe("家人共同照顧", () => {
  const MOM = "U00000000000000000000000000000002";
  const STRANGER = "U00000000000000000000000000000003";
  const asMom = (data: string) => handleLineEvents([{ type: "postback", webhookEventId: `e${seq++}`, replyToken: `r${seq}`, source: { type: "user", userId: MOM }, postback: { data } } as LineEvent]);
  const asStranger = (data: string) => handleLineEvents([{ type: "postback", webhookEventId: `e${seq++}`, replyToken: `r${seq}`, source: { type: "user", userId: STRANGER }, postback: { data } } as LineEvent]);

  it("照顧和回診提醒也傳給家人；生活變動提醒只給飼主；家人可以按完成，別人不行", async () => {
    const { acceptInvite, createInvite } = await import("@/lib/family");
    await repo.ensureOwner(U, "小明");
    await acceptInvite((await createInvite(U, "小明")).id, MOM, "媽媽");
    const pet = await repo.savePet(U, { name: "麻糬", kind: "貓" });
    const today = taipeiDate();
    const tomorrow = taipeiDate(new Date(Date.now() + 864e5));
    // 明天到期（一加進來就到期的不推播）
    const c = await repo.addCare({ uid: U, petId: pet.id, petName: "麻糬", kind: "驅蟲", label: "體內驅蟲", everyMonths: 1, lastDone: addMonths(tomorrow, -1) }, today);
    await repo.addReminder({ id: "visit", uid: U, petId: pet.id, petName: "麻糬", date: tomorrow, text: "麻糬明天要回診。", sent: false });
    await repo.addReminder({ id: "chg", uid: U, petId: pet.id, petName: "麻糬", date: tomorrow, text: "下週要搬家了。", sent: false, kind: "生活變動" });
    await sendReminders(today);
    const to = (uid: string) => lineCalls.pushes.filter((p) => p.to === uid).map((p) => JSON.stringify(p.messages));
    expect(to(U)).toHaveLength(3);
    expect(to(MOM)).toHaveLength(2);
    expect(to(MOM).join()).toContain("小明");
    expect(to(MOM).join()).toContain("體內驅蟲");
    expect(to(MOM).join()).toContain("麻糬明天要回診");
    expect(to(MOM).join()).not.toContain("搬家");
    await asStranger(`a=care_done&c=${c.id}`);
    expect(lastText()).toContain("找不到這個照顧項目");
    await asMom(`a=care_done&c=${c.id}`);
    expect(lastText()).toContain("記下來了");
    expect((await repo.getCare(c.id))?.lastDone).toBe(today);
  });

  it("家人加入時通知飼主，附上家人頁；示範帳號不通知", async () => {
    const { notifyFamilyJoined } = await import("@/lib/line/handler");
    await notifyFamilyJoined(U, "媽媽");
    expect(lineCalls.pushes).toHaveLength(1);
    expect(lineCalls.pushes[0].to).toBe(U);
    const card = JSON.stringify(lineCalls.pushes[0].messages);
    expect(card).toContain("媽媽加入了家人共同照顧");
    expect(card).toContain("/family");
    await notifyFamilyJoined(repo.DEMO_UID, "媽媽");
    expect(lineCalls.pushes).toHaveLength(1);
  });
});

describe("飼主小學堂", () => {
  it("在聊天室上課和答題，答過的會記下來，下一課換別的", async () => {
    await say("小學堂");
    const card = lastText();
    const id = /a=quiz&l=([a-z-]+)&c=0/.exec(card)?.[1] ?? "";
    expect(id).not.toBe("");
    const quiz = quizOf(lessonById(id)!);
    await press(`a=quiz&l=${id}&c=${quiz.answer}`);
    expect(lastText()).toContain("答對了");
    expect((await repo.listProgress(U))[0]).toMatchObject({ id, correct: true });
    await press("a=lesson");
    expect(lastText()).not.toContain(`l=${id}&`);
  });

  it("答完測驗，課文提到的工具會附上按鈕（例如生活變動課 → 生活變動檢查）", async () => {
    const quiz = quizOf(lessonById("life-change")!);
    await press(`a=quiz&l=life-change&c=${(quiz.answer + 1) % quiz.options.length}`);
    expect(lastText()).toContain(`答案是「${quiz.options[quiz.answer]}」`);
    expect(lastText()).toContain("做生活變動檢查");
    expect(lastText()).toContain("/change");
    expect(lastText()).toContain("a=lesson");
    // 沒有對應工具的課，照舊只有「再來一課」
    const teeth = quizOf(lessonById("adult-teeth")!);
    await press(`a=quiz&l=adult-teeth&c=${teeth.answer}`);
    expect(lastText()).toContain("答對了");
    expect(lastText()).toContain("a=lesson");
  });

  it("每月只推一次，示範和測試帳號不推", async () => {
    await repo.ensureOwner(U, "測試飼主");
    await repo.ensureOwner(repo.DEMO_UID, "示範");
    const now = new Date("2026-11-20T04:00:00Z");
    expect(await sendLessons(now)).toBe(1);
    expect(JSON.stringify(lineCalls.pushes[0].messages)).toContain("本月小學堂");
    expect(await sendLessons(now)).toBe(0);
    expect(await sendLessons(new Date("2026-12-01T04:00:00Z"))).toBe(1);
  });

  it("毛孩都離開了，按拍醫療單據不會叫他「先新增毛孩」", async () => {
    await repo.savePet(U, { name: "阿福", kind: "狗", status: "已離開" });
    await press("a=record");
    expect(lastText()).toContain("紀錄都還在");
    expect(lastText()).not.toContain("先新增你的毛孩");
  });

  it("毛孩都離開了就不主動推課；自己打「小學堂」還是有", async () => {
    await repo.ensureOwner(U, "測試飼主");
    await repo.savePet(U, { name: "阿福", kind: "狗", status: "已離開" });
    expect(await sendLessons(new Date("2026-11-20T04:00:00Z"))).toBe(0);
    await say("小學堂");
    expect(lastText()).toContain("a=quiz");
  });

  it("打「不要推小學堂」就不主動推，照顧提醒照常；「開啟小學堂」再打開", async () => {
    await repo.ensureOwner(U, "測試飼主");
    await say("不要再推小學堂了");
    expect(lastText()).toContain("不會再主動推小學堂");
    expect((await repo.getOwner(U))?.lessonOff).toBe(true);
    expect(await sendLessons(new Date("2026-11-20T04:00:00Z"))).toBe(0);
    // 自己想上課還是可以
    await say("小學堂");
    expect(lastText()).toContain("a=quiz");
    await say("開啟小學堂");
    expect(lastText()).toContain("已開啟小學堂");
    expect(await sendLessons(new Date("2026-11-20T04:00:00Z"))).toBe(1);
  });

  it("到了時機的課主動推，同一課不重推，兩次之間隔 7 天", async () => {
    await repo.ensureOwner(U, "測試飼主");
    await repo.savePet(U, { name: "小白", kind: "貓", birth: "2026-09" });
    const day = (d: number) => new Date(Date.UTC(2026, 10, d, 4));
    expect(await sendLessons(day(20))).toBe(1);
    const first = JSON.stringify(lineCalls.pushes[0].messages);
    expect(first).toContain("小學堂：疫苗和驅蟲");
    expect(first).toContain("2 個月大了，正是時候");
    expect(first).not.toContain("本月小學堂");
    // 隔天不推（主動推的也算本月一課，而且還沒滿 7 天）
    expect(await sendLessons(day(21))).toBe(0);
    // 7 天後推下一個時機剛好的課，不會再推疫苗
    expect(await sendLessons(day(27))).toBe(1);
    const second = JSON.stringify(lineCalls.pushes[1].messages);
    expect(second).not.toContain("小學堂：疫苗和驅蟲");
    expect(second).toContain("正是時候");
  });
});

describe("3D 工作站", () => {
  it("沒設定或錯誤的 token 都拒絕", () => {
    const req = (auth: string) => new Request("http://x/api/worker/next", { headers: { authorization: auth } });
    delete process.env.WORKER_TOKEN;
    expect(workerAuthorized(req("Bearer anything"))).toBe(false);
    process.env.WORKER_TOKEN = "a".repeat(32);
    expect(workerAuthorized(req("Bearer wrong"))).toBe(false);
    expect(workerAuthorized(req(`Bearer ${"a".repeat(32)}`))).toBe(true);
  });

  it("領任務照建立順序，太久沒回報的會重新排隊", async () => {
    const base = { uid: U, petId: "p", kind: "狗" as const, heightCm: 50, photos: ["/files/x/y.jpg"], memories: "" };
    const a = await repo.createMemorial({ ...base, petName: "先" });
    const b = await repo.createMemorial({ ...base, petName: "後" });
    expect((await repo.claimNextMemorial())?.id).toBe(a.id);
    expect((await repo.getMemorial(a.id))?.status).toBe("製作中");
    expect((await repo.claimNextMemorial())?.id).toBe(b.id);
    expect(await repo.claimNextMemorial()).toBeNull();
    // 0 毫秒就算太久：a 會重新被領走
    expect((await repo.claimNextMemorial(0))?.id).toBe(a.id);
  });
});
