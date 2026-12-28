import { randomBytes } from "node:crypto";
import { AiUnavailableError } from "@/lib/ai/gemini";
import { extractRecord } from "@/lib/ai/tasks";
import { isFamily, listCaring, listFamily } from "@/lib/family";
import { HEALTH_NOTICE } from "@/lib/constants";
import { daysBetween } from "@/lib/care";
import { lessonById, nextLesson, quizOf, timelyLesson } from "@/lib/lessons";
import { lineClient, type LineClient, type LineMessage } from "@/lib/line/client";
import * as msg from "@/lib/line/messages";
import { deleteFileByUrl, readFileByUrl, savePhoto } from "@/lib/media";
import { buildPrepare, cleanDone } from "@/lib/prepare";
import { cleanDraft } from "@/lib/records";
import * as repo from "@/lib/repo";
import { monthKey, taipeiDate } from "@/lib/time";
import type { FamilyDoc, LineCreds, OwnerDoc, OwnerState } from "@/lib/types";

export type LineEvent = {
  type: string;
  webhookEventId?: string;
  replyToken?: string;
  source?: { type: string; userId?: string };
  message?: { type: string; id: string; text?: string };
  postback?: { data: string };
};

type Ctx = {
  line: LineClient;
  uid: string;
  owner: OwnerDoc;
  reply: (...messages: LineMessage[]) => Promise<void>;
  setState: (state: OwnerState) => Promise<void>;
};

const newToken = () => randomBytes(4).toString("hex");

/** 使用說明下面的快速回覆：按了就送出那句話，各自帶到對應的頁面。 */
const HELP_QUICK = [
  { label: "飼養前評估", text: "評估" }, { label: "準備清單", text: "準備清單" }, { label: "承諾書", text: "承諾書" },
  { label: "看診摘要", text: "看診摘要" }, { label: "回診", text: "回診" }, { label: "我要搬家", text: "我要搬家" },
  { label: "家人共同照顧", text: "家人" }, { label: "來一課", data: "a=lesson" },
];

// 健康狀況一律請對方找獸醫，不交給 AI 回答。寧可多提醒，不要漏接。
const HEALTH_RE = /吐|嘔|拉肚子|腹瀉|(?<!混)血|抽搐|癲癇|昏|呼吸|喘|不吃|沒吃|沒精神|發燒|受傷|骨折|腫|中毒|誤食|生病|餵藥|用藥|吃藥|抓癢|皮膚|掉毛|咳嗽|打噴嚏|頻尿|尿不出來|跛腳|(吃了|吃到|偷吃|咬了).{0,6}(巧克力|葡萄|洋蔥|大蒜|木糖醇|骨頭|電線|老鼠藥)/;
const URGENT_RE = /抽搐|癲癇|昏倒|昏迷|呼吸困難|大量出血|中毒|車禍|快死|沒呼吸|(吃了|吃到|偷吃|咬了|誤食).{0,6}(巧克力|葡萄|洋蔥|大蒜|木糖醇|電線|老鼠藥|殺蟲劑|止痛藥|安眠藥|普拿疼)|(吃了|吃到|偷吃|誤食)(我|人|媽媽|爸爸|家人|阿嬤|阿公)的藥/;
// 走失（「跑走了」「不見了」）不是過世：先給找牠的方法
const LOST_RE = /走丟|走失|跑走了|跑掉了|跑出去.{0,4}(沒回來|找不到)|(牠|狗狗?|貓咪?|毛孩).{0,4}不見了|找不到(我的|家裡的)?(狗狗?|貓咪?)/;
// 離開了：說的是家人（「我媽過世了」）還是毛孩？家人的話先關心他，再談毛孩以後誰照顧
const GONE = "(過世|往生|離世|走了|離開了|死了|不在了)";
const PERSON_LOSS_RE = new RegExp(`(爸|媽|阿公|阿嬤|爺爺|奶奶|外公|外婆|家人|親人|朋友|老公|老婆|先生|太太|男友|女友|他|她)[^牠狗貓]{0,3}${GONE}`);
const LOSS_RE = new RegExp(`彩虹橋|當(小)?天使|(牠|狗狗?|貓咪?|毛孩|寶貝)[^，。,]{0,6}${GONE}|^[^他她]{0,8}(過世|往生|離世)`);
// 聽到想放棄時，先接住，給具體的下一步，不責備。
// 「能不能養」是在問評估，不是要放棄；「送養」「送回收容所」「幫牠找新主人」是要放棄
const GIVE_UP_RE = /棄養|養不下去|不想養|(?<!能)不能養|沒辦法.{0,4}養|無法.{0,4}養|送走|送人|送養|丟掉|退養|想放棄|要放棄|放棄(牠|他|她|飼養)|送(去|到|回)收容所|退回收容所|(幫|替)(牠|他|她|狗狗?|貓咪?).{0,4}找.{0,3}(新家|新主人|認養|領養)|找人(認養|領養|接手)/;
// 健康字眼（HEALTH_RE）優先處理，所以這裡的「生病」「住院」只會在沒有其他症狀描述時接到。
const CHANGE_RE = /搬家|懷孕|生小孩|生寶寶|新生兒|出國|留學|外派|換工作|輪班|加班|結婚|同居|過敏|住院|失業|沒錢|經濟|生活變動/;

// 同一位使用者的訊息要依序處理，連續傳照片時才不會互相蓋掉對話狀態。
const queues = new Map<string, Promise<unknown>>();
function enqueue(key: string, job: () => Promise<void>) {
  const next = (queues.get(key) ?? Promise.resolve()).then(job, job);
  queues.set(key, next);
  void next.finally(() => { if (queues.get(key) === next) queues.delete(key); });
  return next;
}

export async function handleLineEvents(events: LineEvent[]) {
  const creds = await repo.getLineCreds();
  if (!creds) throw new Error("尚未設定 LINE 官方帳號");
  const line = lineClient(creds);
  await Promise.all(events.map((event) => {
    const uid = event.source?.userId;
    if (!uid || event.source?.type !== "user") return undefined;
    return enqueue(uid, () => processEvent(creds, line, uid, event));
  }));
}

async function processEvent(_creds: LineCreds, line: LineClient, uid: string, event: LineEvent) {
  if (event.webhookEventId && !(await repo.markEventOnce(event.webhookEventId))) return;
  const replyToken = event.replyToken ?? "";
  const owner = (await repo.getOwner(uid)) ?? (await repo.ensureOwner(uid, (await line.getDisplayName(uid)) ?? ""));
  const ctx: Ctx = {
    line, uid, owner,
    reply: (...messages) => (replyToken ? line.reply(replyToken, uid, messages) : line.push(uid, messages)),
    setState: async (state) => { owner.state = state; await repo.setOwnerState(uid, state); },
  };
  try {
    await handleEvent(ctx, event);
  } catch (e) {
    console.error("LINE 事件處理失敗", { type: event.type, error: (e as Error).message });
    const friendly = e instanceof AiUnavailableError ? `AI 目前無法使用：${(e as Error).message}` : "系統暫時出了點問題，請再傳一次。";
    await ctx.reply(msg.text(friendly)).catch(() => undefined);
  }
}

async function handleEvent(ctx: Ctx, event: LineEvent) {
  if (event.type === "follow") {
    await ctx.setState({ mode: "none" });
    // 第一步分兩條路：還在考慮的先評估，已經在養的先新增毛孩
    await ctx.reply(msg.text(msg.WELCOME, [
      { label: "還在考慮要不要養", text: "我想做飼養前評估" }, { label: "已經在養了", text: "新增毛孩" },
      { label: "使用說明", data: "a=help" }, { label: "來一課", data: "a=lesson" },
    ]));
    return;
  }
  if (event.type === "postback") {
    const p = new URLSearchParams(event.postback?.data ?? "");
    await postback(ctx, p.get("a") ?? "", p);
    return;
  }
  if (event.type !== "message" || !event.message) return;
  const m = event.message;
  if (m.type === "image") { await onImage(ctx, m.id); return; }
  if (m.type === "text") { await onText(ctx, (m.text ?? "").trim()); return; }
  if (m.type === "sticker") { await ctx.reply(msg.text("收到貼圖了！想做什麼可以從下方選單開始，或直接打字問我。")); return; }
  await ctx.reply(msg.text("目前可以傳文字或照片給我。"));
}

async function postback(ctx: Ctx, action: string, p: URLSearchParams) {
  const state = ctx.owner.state ?? { mode: "none" };
  switch (action) {
    case "cancel":
      await ctx.setState({ mode: "none" });
      await ctx.reply(msg.text("已取消。"));
      return;
    case "help":
      await ctx.reply(msg.text(msg.HELP, HELP_QUICK));
      return;
    case "record":
    case "records": {
      const all = await repo.listPets(ctx.uid);
      const pets = all.filter((x) => x.status === "在世" || action === "records");
      if (!pets.length) {
        // 毛孩都離開了：不要叫他「先新增毛孩」，紀錄還留在牠的頁面
        if (all.length) { await ctx.reply(msg.linkCard("牠們的紀錄都還在", "離開的毛孩不用再存單據了，以前的醫療紀錄都留在「我的毛孩」。有新的毛孩時，再從這裡新增。", "打開我的毛孩", "/me")); return; }
        await ctx.reply(msg.linkCard("先新增你的毛孩", "新增毛孩之後，就可以把看診單據存在牠的紀錄裡。", "新增毛孩", "/pets/new"));
        return;
      }
      if (action === "records") {
        if (pets.length === 1) { await ctx.reply(msg.linkCard(`${pets[0].name}的醫療紀錄`, "每次看診、用藥和每年花費都在這裡。", "打開紀錄", `/pets/${pets[0].id}/records`)); return; }
        await ctx.reply(msg.pickPet(pets, "records_pet", "要看哪一隻的紀錄？"));
        return;
      }
      if (pets.length === 1) { await askPhoto(ctx, pets[0].id, pets[0].name); return; }
      await ctx.reply(msg.pickPet(pets, "record_pet", "這張單據是哪一隻的？"));
      return;
    }
    case "records_pet": {
      const pet = await repo.getPet(ctx.uid, p.get("p") ?? "");
      if (!pet) { await ctx.reply(msg.text("找不到這隻毛孩。")); return; }
      await ctx.reply(msg.linkCard(`${pet.name}的醫療紀錄`, "每次看診、用藥和每年花費都在這裡。", "打開紀錄", `/pets/${pet.id}/records`));
      return;
    }
    case "record_pet": {
      const pet = await repo.getPet(ctx.uid, p.get("p") ?? "");
      if (!pet) { await ctx.reply(msg.text("找不到這隻毛孩。")); return; }
      await askPhoto(ctx, pet.id, pet.name);
      return;
    }
    case "record_ok":
    case "record_retry": {
      if (state.mode !== "record_review" || state.token !== p.get("t")) { await ctx.reply(msg.text("這張卡片已經處理過或過期了。")); return; }
      const pet = await repo.getPet(ctx.uid, state.petId);
      if (action === "record_retry" || !pet) {
        await deleteFileByUrl(state.photo).catch(() => undefined);
        if (!pet) { await ctx.setState({ mode: "none" }); await ctx.reply(msg.text("找不到這隻毛孩。")); return; }
        await askPhoto(ctx, pet.id, pet.name, "好，請再拍一次，盡量拍正、拍清楚整張單據。");
        return;
      }
      await repo.saveRecord(ctx.uid, pet.name, { ...state.draft, petId: pet.id, photo: state.photo });
      await ctx.setState({ mode: "none" });
      await ctx.reply(msg.savedRecordCard(pet.name, pet.id, state.draft.followUp));
      return;
    }
    case "care_done": {
      const c = await repo.getCare(p.get("c") ?? "");
      // 飼主本人或一起照顧的家人都可以按
      if (!c || (c.uid !== ctx.uid && !(await isFamily(c.uid, ctx.uid)))) { await ctx.reply(msg.text("找不到這個照顧項目，可能已經刪掉了。")); return; }
      // 同一張提醒卡按第二次，或這幾天已經在網頁上記過了，不要再往後推一次。
      const today = taipeiDate();
      if (c.lastDone && daysBetween(c.lastDone, today) < 7) { await ctx.reply(msg.careDoneText(c, c.lastDone === today ? undefined : c.lastDone)); return; }
      const next = await repo.completeCare(c.id);
      await ctx.reply(msg.careDoneText(next ?? c));
      return;
    }
    case "lesson":
      await sendNextLesson(ctx);
      return;
    case "quiz": {
      const lesson = lessonById(p.get("l") ?? "");
      if (!lesson) { await ctx.reply(msg.text("找不到這一課。")); return; }
      const quiz = quizOf(lesson);
      const correct = Number(p.get("c")) === quiz.answer;
      await repo.saveProgress(ctx.uid, { id: lesson.id, correct, at: new Date().toISOString() });
      await ctx.reply(msg.quizAnswer(lesson, correct));
      return;
    }
    default:
      await ctx.reply(msg.text("這個功能目前無法使用。"));
  }
}

/** 打到小學堂有教的主題，直接給那一課（看完整內容、小測驗都在卡片上）。 */
const TOPICS: [RegExp, string][] = [
  [/晶片|寵物登記/, "young-register"], [/結紮|絕育/, "young-neuter"], [/社會化/, "young-social"], [/貓砂/, "young-cat-home"],
  [/體重|太胖|過胖|減肥/, "adult-weight"], [/刷牙|牙齒|牙結石/, "adult-teeth"], [/危險食物|不能吃|巧克力|葡萄|洋蔥/, "adult-danger-food"],
  [/老狗|老貓|老年|年紀大|高齡/, "senior-check"], [/颱風/, "season-typhoon"], [/鞭炮|煙火/, "season-fireworks"], [/寒流|太冷|保暖/, "season-cold"], [/中暑|太熱|怕熱/, "season-heat"],
];

/** 打「回診」：列出接下來的回診日（從醫療紀錄來），前一天會提醒。 */
async function replyFollowUps(ctx: Ctx) {
  const today = taipeiDate();
  // 自己的毛孩，加上一起照顧的家人的毛孩（跟回診提醒一樣也會傳給家人）
  const owners = [{ uid: ctx.uid, tag: "" }, ...(await listCaring(ctx.uid)).map((f) => ({ uid: f.ownerUid, tag: `（${f.ownerName || "家人"}的）` }))];
  const alive = (await Promise.all(owners.map(async (o) => (await repo.listPets(o.uid)).filter((p) => p.status === "在世").map((p) => ({ ...o, p }))))).flat();
  const rows = (await Promise.all(alive.map(async ({ uid, tag, p }) => (await repo.listRecords(uid, p.id))
    .filter((r) => r.followUp && r.followUp >= today).map((r) => ({ name: `${p.name}${tag}`, date: r.followUp, clinic: r.clinic })))))
    .flat().sort((a, b) => a.date.localeCompare(b.date));
  await ctx.reply(msg.text(rows.length
    ? `接下來的回診：\n${rows.slice(0, 5).map((r) => `・${r.name} ${r.date.slice(5).replace("-", "/")}${r.clinic ? `（${r.clinic}）` : ""}`).join("\n")}\n前一天會用 LINE 提醒你。`
    : alive.length ? "還沒有回診日。看完診按「拍醫療單據」，單據上寫的回診日會記下來，前一天提醒你。" : "先在「我的毛孩」新增毛孩。看完診拍下單據，回診日會記下來，前一天提醒你。",
  [{ label: "拍醫療單據", data: "a=record" }]));
}

async function sendNextLesson(ctx: Ctx) {
  const next = nextLesson(await repo.listPets(ctx.uid), await repo.listProgress(ctx.uid));
  if (!next) { await ctx.reply(msg.linkCard("現在適合你的課都上完了", "很棒！毛孩長大、換季時會有新的課，到時候會通知你。也可以回去複習。", "打開小學堂", "/learn")); return; }
  await ctx.reply(msg.lessonCard(next.lesson, next.why));
}

async function askPhoto(ctx: Ctx, petId: string, petName: string, lead?: string) {
  await ctx.setState({ mode: "record_photo", petId });
  await ctx.reply(msg.text(`${lead ?? `請傳${petName}的看診單據照片。`}\n診斷證明、收據、明細或藥袋都可以，一次一張。`, [{ label: "取消", data: "a=cancel" }]));
}

async function onImage(ctx: Ctx, messageId: string) {
  const state = ctx.owner.state ?? { mode: "none" };
  if (state.mode !== "record_photo") {
    await ctx.reply(msg.text("收到照片了。如果是看診單據，請先從選單按「拍醫療單據」選毛孩，再傳一次。", [{ label: "拍醫療單據", data: "a=record" }]));
    return;
  }
  const pet = await repo.getPet(ctx.uid, state.petId);
  if (!pet) { await ctx.setState({ mode: "none" }); await ctx.reply(msg.text("找不到這隻毛孩。")); return; }
  await ctx.line.showLoading(ctx.uid);
  const { buffer } = await ctx.line.getContent(messageId);
  const photo = await savePhoto(ctx.uid, buffer);
  const data = await readFileByUrl(photo);
  let raw: Awaited<ReturnType<typeof extractRecord>>;
  try {
    raw = await extractRecord(ctx.uid, { inlineData: { mimeType: "image/jpeg", data: (data ?? buffer).toString("base64") } });
  } catch (e) {
    await deleteFileByUrl(photo).catch(() => undefined);
    if (!(e instanceof AiUnavailableError)) throw e;
    // AI 暫停或用量用完：不留照片，請他到網頁自己填（網頁也可以上傳照片）
    await ctx.setState({ mode: "none" });
    await ctx.reply(
      msg.text(`${e.message}，沒辦法自動整理單據。`),
      msg.linkCard("自己填一筆紀錄", `到網頁照著單據填日期、項目和金額，一樣會存進${pet.name}的醫療紀錄。`, "打開網頁自己填", `/pets/${pet.id}/records`),
    );
    return;
  }
  if (!raw.isMedicalDoc) {
    await deleteFileByUrl(photo).catch(() => undefined);
    await ctx.reply(msg.text("這張看起來不是動物醫院的單據。請再拍一次診斷證明、收據或藥袋。", [{ label: "取消", data: "a=cancel" }]));
    return;
  }
  const draft = cleanDraft(raw);
  const token = newToken();
  await ctx.setState({ mode: "record_review", petId: pet.id, token, photo, draft });
  await ctx.reply(msg.recordDraftCard(draft, pet.name, token));
}

async function onText(ctx: Ctx, t: string) {
  if (t === "取消") { await ctx.setState({ mode: "none" }); await ctx.reply(msg.text("已取消。")); return; }
  if (/^(使用)?說明$|^help$|^(要)?怎麼用|^(有)?(什麼|哪些)功能|^功能$|^教學$/i.test(t)) { await ctx.reply(msg.text(msg.HELP, HELP_QUICK)); return; }
  // 小學堂的主動推播可以關掉（照顧和回診提醒照常）
  if (/(不要|別|停止|關掉|關閉|取消).{0,4}小學堂|小學堂.{0,4}(不要|別|停止|關掉|關閉|取消)/.test(t)) {
    await repo.setLessonOff(ctx.uid, true);
    await ctx.reply(msg.text("好的，之後不會再主動推小學堂的課。驅蟲、疫苗和回診的提醒照常會傳。\n\n想上課時可以隨時打「小學堂」；想恢復每月一課，打「開啟小學堂」。"));
    return;
  }
  if (/(開啟|打開|恢復|重新開始).{0,4}小學堂/.test(t)) {
    await repo.setLessonOff(ctx.uid, false);
    await ctx.reply(msg.text("已開啟小學堂：每月一課，毛孩到了重要的月齡（疫苗、結紮、老年健檢）也會推相關的課。", [{ label: "現在來一課", text: "小學堂" }]));
    return;
  }
  // 「上課」只認單獨打的（「我明天要上課，誰照顧狗」不是要上小學堂）
  if (/小學堂|來一課|再一課|^上課$/.test(t)) { await sendNextLesson(ctx); return; }
  if (URGENT_RE.test(t)) {
    const ate = /吃了|吃到|偷吃|咬了|誤食|中毒/.test(t);
    await ctx.reply(msg.text(`聽起來情況比較緊急，請立刻聯絡或前往最近的動物醫院（夜間可以找 24 小時急診）。${ate ? "\n\n打電話時說清楚吃了什麼、大概多少、多久以前；有包裝就帶著。不要自己催吐或餵藥。" : ""}\n\n${HEALTH_NOTICE}`));
    return;
  }
  if (GIVE_UP_RE.test(t)) {
    await ctx.reply(
      msg.text("謝謝你願意說出來，會走到這一步，通常是遇到了很實際的困難。\n\n可以先想想是哪一種：\n・住處不能養：先和房東談，或找可養寵物的租屋\n・時間或身體負擔：請家人朋友分擔，或找寵物保姆\n・費用：把醫療單據存進紀錄，算算每月需要多少，再找低價診所或分期\n・行為問題：找合格的訓練師或行為獸醫\n\n真的沒辦法繼續養時，請替牠找一個能照顧一輩子的新家，親自交接，千萬不要放養或丟棄。"),
      msg.changeCard(),
    );
    return;
  }
  // 走失了（「跑走了」不是過世）：先給馬上能做的事
  if (LOST_RE.test(t)) {
    await ctx.reply(msg.text("先別慌，越早找越容易找到：\n・在走失的地方附近叫牠的名字，帶著牠熟悉的零食或玩具；貓通常躲在很近的地方\n・打給附近的動物醫院和各縣市動物保護處／收容所，說明特徵和走失地點\n・有植入晶片的話，確認晶片登記的電話是現在用的，被送到醫院或收容所時才找得到你\n・在社區群組和走失協尋社團貼照片、特徵和聯絡方式\n\n找到以後，記得在「我的毛孩」確認晶片和照片都是最新的。"));
    return;
  }
  if (PERSON_LOSS_RE.test(t)) {
    await ctx.reply(
      msg.text("很遺憾聽到這個消息，請先好好照顧自己。\n\n之後如果毛孩的照顧需要重新安排，例如誰來餵、要不要搬家，可以做一次「生活變動檢查」，或邀請家人一起照顧，我們一步步來。"),
      msg.changeCard(),
    );
    return;
  }
  // 毛孩離開了：先好好回應，不急著推功能。直接說名字的（「麻糬昨天走了」）也算
  const gonePets = new RegExp(GONE).test(t) ? (await repo.listPets(ctx.uid)).filter((p) => p.status === "在世") : [];
  const namedGone = gonePets.some((p) => p.name && new RegExp(`${p.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^，。,]{0,6}${GONE}`).test(t));
  if (LOSS_RE.test(t) || namedGone) {
    // 說得出是哪一隻（名字有出現，或只養一隻）：直接給牠的頁面，準備好了再標成已離開
    const alive = (await repo.listPets(ctx.uid)).filter((p) => p.status === "在世");
    const named = alive.filter((p) => p.name && t.includes(p.name));
    const pet = named.length === 1 ? named[0] : alive.length === 1 && !named.length ? alive[0] : undefined;
    await ctx.reply(
      msg.text(`很遺憾聽到這個消息，謝謝你陪${pet ? pet.name : "牠"}走完這一段路。\n\n難過的時候不用急著做什麼。等你準備好了，可以在「我的毛孩」把${pet ? pet.name : "牠"}標成「已離開」，照顧提醒就會停下來；也可以用手機裡的照片為牠做一個 3D 紀念，寫下想對牠說的話。`),
      ...(pet ? [msg.linkCard(`${pet.name}的資料`, `準備好了，把狀態改成「已離開」，照顧日曆和還沒送出的提醒都會取消。不急，什麼時候都可以。`, "打開牠的資料", `/pets/${pet.id}`)] : []),
      msg.linkCard("紀念與告別", "用照片重建牠的樣子，想念的時候可以轉著看、打開鏡頭陪你。", "打開紀念", "/memorial"),
    );
    return;
  }
  if (HEALTH_RE.test(t)) {
    await ctx.reply(msg.text(`健康狀況我沒辦法判斷，也不建議自行用藥。如果情況持續或變嚴重，請盡快帶牠看獸醫。\n\n看完診可以按「拍醫療單據」，把單據存起來，下次回診就有完整紀錄。\n\n${HEALTH_NOTICE}`,
      [{ label: "拍醫療單據", data: "a=record" }, { label: "看診摘要", text: "看診摘要" }]));
    return;
  }
  // 看完醫生好多了：替他高興，提醒把藥吃完、按時回診
  if (/好多了|好轉|康復|恢復了|沒事了|痊癒/.test(t)) {
    await ctx.reply(msg.text("太好了！還是要照醫生說的把藥吃完，有回診日記得帶牠回去；看診單據可以拍下來存在牠的紀錄裡。", [{ label: "拍醫療單據", data: "a=record" }, { label: "回診", text: "回診" }]));
    return;
  }
  // 新功能的關鍵字放在緊急、想放棄、健康之後：那些回應比較重要
  if (/承諾/.test(t)) {
    // 簽過的：直接打開最新那份，看看緊急照顧人和備案還適用嗎
    const [latest] = repo.latestPromisePerPet(await repo.listPromises(ctx.uid));
    await ctx.reply(latest
      ? msg.linkCard("你的飼養承諾書", `打開給${latest.petName}的承諾書，看看緊急照顧人和備案還適用嗎？要重新簽也從這裡。`, "打開承諾書", `/promise/${latest.id}`)
      : msg.linkCard("飼養承諾書", "寫下照顧一輩子的承諾，也先說好你臨時不能照顧時，誰能接手。", "打開承諾書", "/promise"));
    return;
  }
  if (/準備清單|要準備什麼|養前準備/.test(t)) {
    // 存過清單的：告訴他還剩幾件，打開就接著做
    const saved = await repo.getPrepare(ctx.uid);
    const plan = saved && buildPrepare(saved.answers);
    const left = plan ? plan.items.length - cleanDone(plan, saved.done).length : 0;
    await ctx.reply(msg.linkCard("養前準備清單",
      !plan ? "接回家前、第一週、第一個月要做的事，和大概要準備多少錢。"
        : left ? `你的清單還有 ${left} 件沒做（共 ${plan.items.length} 件）。打開接著做，也能用 LINE 傳給家人分工。` : "你的清單都做完了。接回家以後，記得在「我的毛孩」新增牠、設照顧提醒。",
      "打開準備清單", "/prepare"));
    return;
  }
  if (/養.{0,6}(多少錢|花多少|花費|費用|開銷)/.test(t)) {
    await ctx.reply(msg.linkCard("一輩子大約要花多少", "飼養前評估最後會依你的條件，估算一輩子和每個月大約要花多少；養前準備清單也列了接回家前要準備的錢。", "開始評估", "/assess"));
    return;
  }
  if (/^(方案|收費|付費方案)$|多少錢|收費|要付費|免費嗎|要錢嗎/.test(t)) { await ctx.reply(msg.linkCard("方案", "照顧毛孩一輩子的功能永遠免費；家庭方案和 3D 紀念開放時會通知你。", "看方案", "/plans")); return; }
  if (/看診摘要|給醫生看|看診紀錄|看醫生/.test(t)) { await replyVisit(ctx); return; }
  if (CHANGE_RE.test(t)) { await ctx.reply(msg.changeCard()); return; }
  // 常打的字直接給對應的頁面（放在生活變動之後：「家人過敏」要先走生活變動）
  // 家人或房東還沒同意：這是養之前要先談好的事，不是「邀請家人」
  if (/(家人|爸媽|爸爸|媽媽|室友|房東|另一半)(都)?(反對|不同意|不讓|不准|不肯|還沒同意)/.test(t)) {
    await ctx.reply(msg.linkCard("先和一起住的人談好", "一起住的人都同意，牠才能安心住一輩子。飼養前評估會幫你看看還缺什麼；已經在養的話，可以做生活變動檢查。", "開始評估", "/assess"));
    return;
  }
  if (/一起照顧|共同照顧|邀請|緊急照顧人|家人.{0,6}(看|幫忙|照顧|提醒|紀錄)|^家人$/.test(t)) { await ctx.reply(msg.linkCard("家人共同照顧", "邀請家人或緊急照顧人一起看照顧日曆、回診日和醫療紀錄，提醒也會傳給他們。", "邀請家人", "/family")); return; }
  if (/行事曆|日曆|提醒|驅蟲|疫苗|健檢|健康檢查/.test(t)) { await ctx.reply(msg.linkCard("照顧日曆", "驅蟲、疫苗、健康檢查到期前一天用 LINE 提醒你，按「完成了」自動算下一次；也可以加到手機行事曆。", "打開照顧日曆", "/care")); return; }
  if (/兔|倉鼠|天竺鼠|鸚鵡|烏龜|蜥蜴|刺蝟|雪貂|守宮|蛇/.test(t) && !/狗|貓/.test(t)) {
    await ctx.reply(msg.text("「從此有你」目前的評估、照顧日曆和小學堂只針對貓和狗。其他動物需要的照顧差很多，建議先請教熟悉這種動物的獸醫或專門的救援團體。"));
    return;
  }
  // 「我想養狗」「家裡有小孩可以養狗嗎」：都是養之前的問題，先做評估
  if (/評估|適不適合養|能不能養|該不該養|想養|可以養(狗|貓)|養(狗|貓).{0,2}(嗎|好嗎)/.test(t)) {
    // 做過的：先給上次的報告，看看準備好了沒，再決定要不要重做
    const [last] = await repo.listAssessments(ctx.uid);
    await ctx.reply(...(last
      ? [msg.linkCard("你上次的評估", `${taipeiDate(last.at).replaceAll("-", "/")}：${last.result.total} 分，「${last.result.verdict}」。打開報告看看還缺哪些；準備了一陣子，可以再做一次比比看。`, "看上次的報告", `/assess/${last.id}`),
        msg.linkCard("再做一次評估", "回答 15 個問題，看看這段時間的準備有沒有進步。", "重新評估", "/assess")]
      : [msg.linkCard("飼養前評估", "回答 15 個問題，看看時間、經濟、住處和家人哪裡還要準備，也估算一輩子的花費。", "開始評估", "/assess")]));
    return;
  }
  if (/紀念|告別|3D|過世/i.test(t)) { await ctx.reply(msg.linkCard("紀念與告別", "用你手機裡的照片重建牠的 3D 樣子，寫下想對牠說的話。", "打開紀念", "/memorial")); return; }
  if (/新增毛孩|已經在養/.test(t)) { await ctx.reply(msg.linkCard("新增你的毛孩", "填名字、種類和大概的生日，照顧提醒和小學堂會照牠的年齡安排；之後拍下醫療單據，就存在牠底下。", "新增毛孩", "/pets/new")); return; }
  if (/^(我的)?毛孩$/.test(t)) { await ctx.reply(msg.linkCard("我的毛孩", "新增或編輯毛孩，每隻都有醫療紀錄、照顧提醒和看診摘要。", "打開我的毛孩", "/me")); return; }
  if (/回診/.test(t)) { await replyFollowUps(ctx); return; }
  if (/(刪除|刪掉|註銷).{0,3}(帳號|資料)|下載.{0,3}資料|個資|^(我的)?帳號$/.test(t)) {
    await ctx.reply(msg.linkCard("帳號與隱私", "到「我的毛孩」最下面的「帳號與隱私」：可以下載你的全部資料，也可以刪除帳號（毛孩、紀錄和照片會一起刪掉，不能復原）。", "打開我的毛孩", "/me"));
    return;
  }
  // 已經領養回家了：謝謝他，帶他新增毛孩
  if (/(領養|認養|帶回|接回)(了|的|來的|回來|回家)|剛(領養|認養|接回)/.test(t) && !/想|要不要|可以|怎麼|哪裡|嗎/.test(t)) {
    await ctx.reply(msg.text("謝謝你給牠一個家！剛接回家的第一週，讓牠在安靜的地方慢慢熟悉，先不要急著帶出門或見很多人。"),
      msg.linkCard("新增你的毛孩", "填名字、種類和大概的生日，照顧提醒和小學堂會照牠的年齡安排；之後拍下醫療單據，就存在牠底下。", "新增毛孩", "/pets/new"));
    return;
  }
  if (/領養|認養|收容所|中途/.test(t)) {
    await ctx.reply(msg.text("謝謝你考慮領養！各縣市的公立收容所和認養活動，可以在農業部的「動物保護資訊網」查到。去之前，先做一次飼養前評估，看看時間、經濟、住處和家人都準備好了沒。"),
      msg.linkCard("領養之前", "回答 15 個問題，看看哪裡還要準備，也估算一輩子的花費。", "開始評估", "/assess"));
    return;
  }
  if (/亂咬|咬東西|咬家具|一直叫|亂叫|一直吠|亂尿|亂大便|亂便便|抓沙發|拆家|分離焦慮/.test(t)) {
    await ctx.reply(msg.text("行為改變常常有原因：無聊、焦慮、環境或作息變了，或是身體不舒服。突然出現的（像亂尿尿）先帶去看獸醫，排除身體的問題；之後可以請教獸醫或合格的行為訓練師，用正向的方式慢慢調整，不要打罵。\n\n最近家裡有變動（搬家、新成員、工作變忙）的話，可以做一次生活變動檢查。", [{ label: "生活變動檢查", text: "生活變動" }]));
    return;
  }
  if (/好想牠|很想牠|想念牠|好想念|很想念/.test(t)) {
    await ctx.reply(msg.text("想念，是因為你們一起好好走過。想牠的時候，可以打開牠的 3D 紀念轉著看，或寫下想對牠說的話。"),
      msg.linkCard("紀念與告別", "用照片重建牠的樣子，想念的時候可以轉著看、打開鏡頭陪你。", "打開紀念", "/memorial"));
    return;
  }
  if (/難過|傷心|心情不好|好累|撐不下去/.test(t)) {
    await ctx.reply(msg.text("聽起來你現在不太好受，先照顧好自己。\n\n如果是毛孩生病或離開了，不用急著做什麼；如果是生活上的困難讓你擔心照顧不了牠，可以做生活變動檢查，一步步想辦法。需要的話，也可以找信任的人聊聊，或打 1925 安心專線（24 小時）。", [{ label: "生活變動檢查", text: "生活變動" }]));
    return;
  }
  // 分享開心的事：簡短回應就好
  if (/好可愛|很可愛|好乖|很乖|好棒|生日快樂|好開心|很開心/.test(t)) {
    await ctx.reply(msg.text("聽起來牠今天很棒！記得多拍幾張照片存起來，這些日常以後都是很珍貴的回憶。"));
    return;
  }
  const topic = TOPICS.find(([re]) => re.test(t));
  if (topic) {
    const lesson = lessonById(topic[1]);
    if (lesson) { await ctx.reply(msg.lessonCard(lesson, "")); return; }
  }
  // 打招呼、道謝：簡短回應，不要每次都丟一樣的選單說明
  if (/^(謝謝|感謝|多謝|謝啦|thanks?|thank you|3q)(你|你們|妳|您)?[!！。～~\s]*$/i.test(t)) { await ctx.reply(msg.text("不客氣！有需要隨時找我。")); return; }
  if (/^(你好|妳好|您好|哈囉|嗨|hi|hello|hey|早安|午安|晚安)[!！。～~\s]*$/i.test(t)) {
    await ctx.reply(msg.text(`${ctx.owner.displayName ? `${ctx.owner.displayName}，` : ""}你好！想做什麼都可以從下方選單開始，也可以直接打「看診摘要」「我要搬家」「承諾書」這些字。`, [{ label: "使用說明", data: "a=help" }, { label: "來一課", data: "a=lesson" }]));
    return;
  }
  // 認不得的話：老實說，再給常用的入口（不交給 AI 亂猜）
  await ctx.reply(msg.text("這句話我還不太懂。可以從下方選單開始，或按下面的按鈕；打「說明」可以看能直接打哪些字。", [{ label: "使用說明", data: "a=help" }, ...HELP_QUICK]));
}

/** 看診摘要：自己的毛孩和一起照顧的毛孩，每隻一張卡（最多 5 張，LINE 一次最多回 5 則）。 */
async function replyVisit(ctx: Ctx) {
  const alive = async (uid: string) => (await repo.listPets(uid)).filter((p) => p.status === "在世");
  const all = (await alive(ctx.uid)).map((p) => ({ name: p.name, path: `/pets/${p.id}/visit` }));
  for (const f of await listCaring(ctx.uid)) {
    for (const p of await alive(f.ownerUid)) all.push({ name: p.name, path: `/pets/${p.id}/visit?f=${f.id}` });
  }
  if (!all.length) { await ctx.reply(msg.text("先在「我的毛孩」新增毛孩。看完診拍下單據，就能把紀錄整理成一頁給醫生看。")); return; }
  await ctx.reply(...all.slice(0, 5).map((p) => msg.linkCard(`${p.name}的看診摘要`, "基本資料、最近看診、最近開的藥和預防保健整理成一頁。換醫院、看新醫生，或家人帶牠去看診時給醫生看。", "打開看診摘要", p.path)));
}

// 只推給真的 LINE 使用者（ID 是 U 開頭），示範和本機測試帳號不推。
const pushable = (uid: string) => /^U[0-9a-f]{32}$/.test(uid);

/** 每天由排程呼叫：明天要回診的、今天或明天到期的照顧項目，推播提醒。回傳送出的數量。 */
export async function sendReminders(today = taipeiDate()) {
  const creds = await repo.getLineCreds();
  if (!creds) return 0;
  const line = lineClient(creds);
  let n = 0;
  for (const r of await repo.dueReminders(today)) {
    if (!pushable(r.uid)) continue;
    // 保險：毛孩已經離開的提醒不送（正常情況改成「已離開」時就取消了）
    if (r.petId && (await repo.getPet(r.uid, r.petId))?.status === "已離開") { await repo.markReminderSent(r.id); continue; }
    try {
      await line.push(r.uid, [msg.reminderCard(r)]);
      await repo.markReminderSent(r.id);
      n++;
    } catch (e) {
      console.error("提醒推播失敗", (e as Error).message);
      continue;
    }
    // 回診提醒也傳給一起照顧的家人（生活變動、承諾回顧是飼主自己的事，不傳）
    if (!r.kind) n += await pushFamily(line, r.uid, (f) => msg.familyVisitCard(r, f));
  }
  for (const c of await repo.dueCare(today)) {
    if (!pushable(c.uid)) continue;
    try {
      await line.push(c.uid, [msg.careReminderCard(c, today)]);
      await repo.markCareReminded(c.id, c.nextDue);
      n++;
    } catch (e) {
      console.error("照顧提醒推播失敗", (e as Error).message);
      continue;
    }
    n += await pushFamily(line, c.uid, (f) => msg.careReminderCard(c, today, f));
  }
  return n;
}

/** 推給這位飼主的家人（家庭共同照顧），回傳送出的數量。一個人失敗不影響其他人。 */
async function pushFamily(line: LineClient, ownerUid: string, make: (f: FamilyDoc) => LineMessage) {
  let n = 0;
  for (const f of await listFamily(ownerUid)) {
    if (!pushable(f.memberUid)) continue;
    try {
      await line.push(f.memberUid, [make(f)]);
      n++;
    } catch (e) {
      console.error("家人提醒推播失敗", (e as Error).message);
    }
  }
  return n;
}

/**
 * 每天由排程呼叫，每人最多推一課：
 * 1. 毛孩剛好到了某課的最佳月齡（例如幼貓的疫苗、5 個月大的結紮、剛進入老年的健檢），就推那一課，同一課只推一次。
 * 2. 否則，這個月還沒收到小學堂的，推下一課（每月一次；當季的課會排在前面）。
 */
export async function sendLessons(now = new Date()) {
  const creds = await repo.getLineCreds();
  if (!creds) return 0;
  const line = lineClient(creds);
  const month = monthKey(now);
  const today = taipeiDate(now);
  let n = 0;
  for (const o of await repo.listOwners()) {
    if (!pushable(o.uid) || o.lessonOff) continue;
    try {
      const [pets, progress] = await Promise.all([repo.listPets(o.uid), repo.listProgress(o.uid)]);
      // 毛孩都離開了：不主動推課（不然會推「養之前」的課給剛失去毛孩的人）。自己打「小學堂」還是有。
      if (pets.length && pets.every((p) => p.status === "已離開")) continue;
      // 主動推的課之間至少隔 7 天，剛接回家的幼貓幼犬才不會連續幾天都收到。
      const rested = !o.lessonPushedAt || daysBetween(o.lessonPushedAt, today) >= 7;
      const timely = rested ? timelyLesson(pets, progress, o.lessonPushed ?? [], now) : null;
      const pick = timely ?? (o.lessonMonth === month ? null : nextLesson(pets, progress, now));
      // 先記下來再推：推播失敗（例如對方封鎖）也不會每天重試。主動推的那課也算這個月的一課。
      if (timely) await repo.setLessonPushed(o.uid, [...(o.lessonPushed ?? []), timely.lesson.id], today);
      if (timely || o.lessonMonth !== month) await repo.setLessonMonth(o.uid, month);
      if (!pick) continue;
      await line.push(o.uid, [msg.lessonCard(pick.lesson, pick.why, !timely)]);
      n++;
    } catch (e) {
      console.error("小學堂推播失敗", (e as Error).message);
    }
  }
  return n;
}

/** 家人用邀請連結加入時，通知飼主（他才知道連結被誰用了，也知道之後提醒會一起傳給對方）。 */
export async function notifyFamilyJoined(ownerUid: string, memberName: string) {
  const creds = await repo.getLineCreds();
  if (!creds || repo.isDemo(ownerUid)) return;
  const who = memberName || "你邀請的家人";
  await lineClient(creds).push(ownerUid, [msg.linkCard(
    `${who}加入了家人共同照顧`,
    `之後驅蟲、疫苗和回診的提醒也會傳給${who}，對方可以幫你按「完成了」。不是你邀請的人的話，可以在這裡移除。`,
    "看看家人", "/family",
  )]).catch((e) => console.error("家人加入推播失敗", (e as Error).message));
}

/** 3D 紀念做好時通知本人。 */
export async function notifyMemorialReady(uid: string, petName: string, memorialId: string, keepsake = false) {
  const creds = await repo.getLineCreds();
  if (!creds || repo.isDemo(uid)) return;
  await lineClient(creds).push(uid, [msg.memorialReadyCard(petName, memorialId, keepsake)]).catch((e) => console.error("紀念完成推播失敗", (e as Error).message));
}
