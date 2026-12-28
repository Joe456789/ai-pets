import { describe, it, vi } from "vitest";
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

// LINE 對話紀錄：用真正的 LINE 處理程式跑一遍常見的話，把每一句回覆寫成一份文件給人看。
// 不呼叫 AI、不真的送到 LINE。平常跑測試時跳過，要產生紀錄時：
//   LL_TRANSCRIPT=1 npx vitest run tests/line-transcript.test.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { resetFileDb } from "@/lib/db/file";
import { assessReadiness } from "@/lib/readiness";
import type { AssessAnswers } from "@/lib/types";
import { handleLineEvents, type LineEvent } from "@/lib/line/handler";
import * as repo from "@/lib/repo";
import { taipeiDate } from "@/lib/time";

const U = "Utranscript000000000000000000000";
let seq = 0;
const ev = (e: Partial<LineEvent>) => handleLineEvents([{ type: "message", webhookEventId: `t${seq++}`, replyToken: `r${seq}`, source: { type: "user", userId: U }, ...e } as LineEvent]);

/** 把一則 LINE 訊息轉成人看得懂的文字：內容、按鈕、快速回覆 */
function render(m: Record<string, unknown>): string {
  const out: string[] = [];
  const buttons: string[] = [];
  const walk = (o: unknown) => {
    if (!o || typeof o !== "object") return;
    if (Array.isArray(o)) { o.forEach(walk); return; }
    const x = o as Record<string, unknown>;
    if (x.type === "button" && x.action) {
      const a = x.action as Record<string, string>;
      buttons.push(`［${a.label}］${a.uri ? "→ " + a.uri.replace(/^https?:\/\/[^/]+/, "").replace(/^\/liff\/[^/]*/, "") : ""}`);
      return;
    }
    if (x.type === "text" && typeof x.text === "string" && x.text.trim()) out.push(x.text);
    for (const [k, v] of Object.entries(x)) if (k !== "quickReply" && k !== "action") walk(v);
  };
  if (m.type === "text") out.push(String(m.text)); else walk(m.contents);
  let s = out.join("\n");
  if (buttons.length) s += "\n" + buttons.join("　");
  const q = (m.quickReply as { items?: { action: { label: string } }[] } | undefined)?.items;
  if (q?.length) s += "\n快速回覆：" + q.map((i) => `〔${i.action.label}〕`).join(" ");
  return s;
}

const lines: string[] = [];
async function say(text: string) {
  const before = lineCalls.replies.length;
  await ev({ message: { type: "text", id: "m", text } });
  lines.push(`**你：** ${text}`, "");
  const got = lineCalls.replies.slice(before).flatMap((r) => r.messages);
  if (!got.length) lines.push("> （沒有回覆）", "");
  for (const m of got) lines.push(...render(m).split("\n").map((l) => `> ${l}`), "");
}
const section = (t: string) => lines.push(`## ${t}`, "");

describe.skipIf(!process.env.LL_TRANSCRIPT)("LINE 對話紀錄", () => {
  it("產生紀錄", async () => {
    resetFileDb();
    await repo.setLineCreds({ channelSecret: "s", channelAccessToken: "t" });
    lines.push("# LINE 對話紀錄", "", `用正式的 LINE 處理程式跑出來的回覆（${taipeiDate()} 產生，不經過 AI）。「→ /路徑」是按了會打開的頁面。`, "");

    section("剛加好友、還沒養");
    await ev({ type: "follow" });
    lines.push("**（加好友）**", "", ...render(lineCalls.replies.at(-1)!.messages[0]).split("\n").map((l) => `> ${l}`), "");
    for (const t of ["說明", "我想養狗", "家裡有小孩可以養狗嗎", "我能不能養貓", "養狗要多少錢", "想養兔子", "要付費嗎", "領養", "準備清單", "承諾書"]) await say(t);

    section("已經在養");
    const pet = await repo.savePet(U, { name: "麻糬", kind: "貓" });
    const future = taipeiDate(new Date(Date.now() + 10 * 864e5));
    await repo.saveRecord(U, "麻糬", { petId: pet.id, visitDate: "2026-11-10", clinic: "示範動物醫院", followUp: future } as Parameters<typeof repo.saveRecord>[2]);
    const answers: AssessAnswers = {
      kind: "貓", alone: "8～10 小時", activity: "30 分鐘～1 小時", travel: "很少", budget: "2,000～4,000 元", fund: "沒有",
      housing: "租屋，還沒問房東", space: "公寓或大樓", family: [], otherPets: "沒有", changes: [], experience: "第一次養",
      backup: "還沒想過", ownerHealth: "應該可以", reason: "想了很久",
    };
    await repo.saveAssessment(U, { answers, result: assessReadiness(answers), report: null });
    await repo.savePromise(U, { petId: pet.id, petName: "麻糬", signer: "我", items: [], backup: null, fallbacks: [], note: "", signedOn: "2026-12-01" });
    await repo.savePrepare(U, { answers: { kind: "貓", age: "成年", home: "套房", rent: false, kids: false, otherPets: false }, done: [] });
    for (const t of ["評估", "承諾書", "準備清單", "我的毛孩", "回診", "看診摘要", "照顧日曆", "家人", "來一課", "結紮", "颱風", "老貓要注意什麼", "牠今天好乖"]) await say(t);

    section("健康與急事");
    for (const t of ["牠一直吐", "牠一直抓癢", "牠吃了巧克力", "牠吃了我的藥", "牠抽搐了", "吃了藥之後好多了"]) await say(t);

    section("生活變動與想放棄");
    for (const t of ["我要搬家", "我懷孕了", "家人反對我養", "我養不下去了", "想幫牠找新主人", "牠一直咬東西"]) await say(t);

    section("走失與離開");
    for (const t of ["狗狗跑走了", "麻糬昨天走了", "我好想牠", "我媽媽過世了", "我很難過"]) await say(t);

    section("其他");
    for (const t of ["刪除帳號", "關掉小學堂", "謝謝你們", "你好", "嗯嗯嗯"]) await say(t);

    const file = process.env.LL_TRANSCRIPT_OUT ?? "../8小時衝刺/LINE對話紀錄.md";
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, lines.join("\n"), "utf-8");
  }, 60000);
});
