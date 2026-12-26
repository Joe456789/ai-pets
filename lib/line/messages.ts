import { HEALTH_NOTICE } from "@/lib/constants";
import type { LineMessage } from "@/lib/line/client";
import { quizOf, type Lesson } from "@/lib/lessons";
import { offline, offlineBaseUrl } from "@/lib/offline";
import type { CareItem, FamilyDoc, PetDoc, RecordDraft, ReminderDoc } from "@/lib/types";

const ROSE = "#B5523B";
const MOSS = "#2F5D50";
const INK = "#26302B";
const MUTED = "#6B736D";

/** LINE 裡打開網頁用 LIFF 網址，這樣網頁會自動知道是哪位飼主。沒有設定 LIFF 時退回一般網址。 */
export function liffUrl(path: string) {
  if (offline()) return `${offlineBaseUrl()}${path}`;
  const id = process.env.LIFF_ID;
  if (id) return `https://liff.line.me/${id}${path}`;
  return `${(process.env.APP_URL ?? "").replace(/\/$/, "")}${path}`;
}

type Button = { label: string; data?: string; uri?: string; primary?: boolean };

export function text(body: string, quick?: { label: string; data?: string; text?: string }[]): LineMessage {
  const msg: LineMessage = { type: "text", text: body.slice(0, 4900) };
  if (quick?.length) {
    msg.quickReply = {
      items: quick.slice(0, 13).map((q) => ({
        type: "action",
        action: q.data
          ? { type: "postback", label: q.label.slice(0, 20), data: q.data, displayText: q.label }
          : { type: "message", label: q.label.slice(0, 20), text: q.text ?? q.label },
      })),
    };
  }
  return msg;
}

function row(key: string, value: string) {
  return {
    type: "box", layout: "baseline", spacing: "md",
    contents: [
      { type: "text", text: key, size: "sm", color: MUTED, flex: 3, wrap: true },
      { type: "text", text: value || "—", size: "sm", color: value ? INK : MUTED, flex: 6, wrap: true, align: "end" },
    ],
  };
}

export function card(opts: { alt: string; head: string; tone?: "rose" | "moss"; rows?: [string, string][]; note?: string; notice?: boolean; buttons?: Button[] }): LineMessage {
  const body: unknown[] = (opts.rows ?? []).map(([k, v]) => row(k, v));
  if (opts.note) body.push({ type: "text", text: opts.note, size: "sm", color: INK, wrap: true, margin: body.length ? "md" : undefined });
  if (opts.notice) body.push({ type: "text", text: HEALTH_NOTICE, size: "xxs", color: MUTED, wrap: true, margin: "md" });
  const bubble: Record<string, unknown> = {
    type: "bubble",
    header: {
      type: "box", layout: "vertical", backgroundColor: opts.tone === "moss" ? MOSS : ROSE, paddingAll: "12px",
      contents: [{ type: "text", text: opts.head, color: "#FFFFFF", weight: "bold", size: "md", wrap: true }],
    },
    body: { type: "box", layout: "vertical", spacing: "sm", paddingAll: "14px", contents: body.length ? body : [{ type: "text", text: " " }] },
  };
  if (opts.buttons?.length) {
    bubble.footer = {
      type: "box", layout: "vertical", spacing: "sm",
      contents: opts.buttons.map((b) => ({
        type: "button", style: b.primary ? "primary" : "secondary", color: b.primary ? ROSE : undefined, height: "sm",
        action: b.uri ? { type: "uri", label: b.label, uri: b.uri } : { type: "postback", label: b.label, data: b.data, displayText: b.label },
      })),
    };
  }
  return { type: "flex", altText: opts.alt.slice(0, 390), contents: bubble };
}

export const WELCOME =
  "歡迎來到「從此有你」。\n\n從決定要不要養、照顧牠一輩子，到最後好好說再見，我們都陪著你。\n\n【相遇之前】\n・飼養前評估：先想清楚時間、經濟、住處和家人\n・養前準備清單、飼養承諾書：決定要養，就好好準備，也先說好臨時不能照顧時誰接手\n\n【相守的日子】\n・照顧日曆：驅蟲、疫苗、健檢，前一天用 LINE 提醒\n・醫療單據：拍下看診單據，AI 照原文整理成紀錄；換醫院時打開看診摘要\n・家人共同照顧：邀請家人一起看紀錄、一起收到提醒\n・生活變動檢查：搬家、懷孕、出國時，幫你一步步準備\n・飼主小學堂：依毛孩的月齡和季節，在對的時候上對的課\n\n【好好說再見】\n・紀念與告別：用照片為牠做一個 3D 紀念\n\n從下方選單開始：還在考慮要不要養，先做飼養前評估；已經在養了，先新增你的毛孩。隨時打「說明」可以看使用說明。";

export const HELP =
  "使用說明\n\n【飼養前評估】回答 15 個問題，得到準備度報告和一輩子花費的粗估；可以用 LINE 傳給一起住的人討論。\n【養前準備清單】決定要養了，接回家前、第一週、第一個月要做的事和花費，也能傳給家人分工。打「準備清單」。\n【飼養承諾書】寫下照顧一輩子的承諾，先說好緊急時誰能接手，每年提醒你回顧。打「承諾書」。\n【生活變動檢查】已經在養的人，遇到搬家、懷孕、出國、工作變忙時做，拿到分階段的準備清單；填了日期會在前一週提醒你。也可以直接在聊天室打「我要搬家」。\n【我的毛孩】新增或編輯毛孩，每隻都有醫療紀錄，存了也可以修改。\n【拍醫療單據】選毛孩後傳單據照片，AI 照原文整理，確認後才存檔；有回診日會在前一天提醒你。\n【看診摘要】換醫院、看新醫生，或家人帶牠去看診時，把基本資料、最近看診、用藥和預防保健整理成一頁給醫生看。打「看診摘要」；打「回診」看接下來的回診日。\n【照顧日曆】加入驅蟲、疫苗、健康檢查，到期前一天提醒，按「完成了」就幫你算下一次（前幾天做的可以按「改日期」）；回診日也會列在這裡，也可以加到手機行事曆。\n【家人共同照顧】邀請家人或緊急照顧人一起看照顧日曆和紀錄，提醒也會傳給他們；有人加入時會通知你。\n【飼主小學堂】依毛孩的月齡排課：疫苗、結紮、老年健檢這類有時機的課，時間到了就推給你；平常每月一課，換季時有季節課。附小測驗，打「小學堂」隨時再來一課，也可以直接打主題（例如「結紮」「颱風」）；不想收到主動推的課，打「不要推小學堂」（照顧提醒照常）。\n【紀念與告別】上傳照片，為離開的毛孩做 3D 紀念；還沒有紀念的話，可以先看示範的阿福。牠還在身邊時，也可以在「我的毛孩」幫牠留下 3D。\n\n" + HEALTH_NOTICE;

export function linkCard(head: string, note: string, label: string, path: string): LineMessage {
  return card({ alt: head, head, note, buttons: [{ label, uri: liffUrl(path), primary: true }] });
}

export function pickPet(pets: PetDoc[], action: string, prompt: string): LineMessage {
  return text(prompt, pets.slice(0, 12).map((p) => ({ label: p.name, data: `a=${action}&p=${p.id}` })));
}

export function recordDraftCard(d: RecordDraft, petName: string, token: string): LineMessage {
  const rows: [string, string][] = [
    ["毛孩", petName],
    ["看診日期", d.visitDate],
    ["醫院", d.clinic],
    ["項目", d.items.map((i) => (i.note ? `${i.name}（${i.note}）` : i.name)).join("\n")],
    ["藥品", d.meds.map((m) => (m.usage ? `${m.name}：${m.usage}` : m.name)).join("\n")],
    ["回診日", d.followUp],
    ["金額", d.total ? `${d.total.toLocaleString()} 元` : ""],
  ];
  const terms = d.terms.map((t) => `・${t.term}：${t.plain}`).join("\n");
  return card({
    alt: `${petName}的醫療單據整理`, head: "AI 整理好了，請確認", tone: "moss", rows,
    note: `${terms ? `名詞白話說明（一般意思，詳情請問你的獸醫）\n${terms}\n\n` : ""}內容照單據原文整理，不是診斷。有錯的話按「重拍」。`,
    notice: true,
    buttons: [{ label: "確認存檔", data: `a=record_ok&t=${token}`, primary: true }, { label: "重拍", data: `a=record_retry&t=${token}` }],
  });
}

export function savedRecordCard(petName: string, petId: string, followUp: string): LineMessage {
  return card({
    alt: "已存檔", head: `已存到${petName}的醫療紀錄`, tone: "moss",
    note: followUp ? `回診日 ${followUp.replaceAll("-", "/")}，前一天會提醒你。` : "之後可以在「醫療紀錄」看所有看診和花費。",
    buttons: [{ label: "看醫療紀錄", uri: liffUrl(`/pets/${petId}/records`) }],
  });
}

export function reminderCard(r: Pick<ReminderDoc, "text" | "petId" | "kind" | "path">): LineMessage {
  if (r.kind === "承諾回顧") {
    return card({ alt: r.text, head: "承諾週年", tone: "moss", note: r.text, buttons: [{ label: "打開承諾書", uri: liffUrl(r.path ?? "/promise"), primary: true }] });
  }
  if (r.kind === "生活變動") {
    return card({ alt: r.text, head: "生活變動提醒", tone: "moss", note: r.text, buttons: [{ label: "打開準備清單", uri: liffUrl(r.path ?? "/me"), primary: true }] });
  }
  return card({ alt: r.text, head: "回診提醒", note: r.text, notice: true, buttons: [{ label: "看醫療紀錄", uri: liffUrl(`/pets/${r.petId}/records`) }] });
}

/** 文字裡提到生活變動時，請他做生活變動檢查。 */
export const changeCard = () => linkCard(
  "生活要有變動了嗎？",
  "搬家、懷孕、出國、工作變忙、經濟變緊時，做一次「生活變動檢查」，三分鐘拿到分階段的準備清單，讓牠可以繼續留在你身邊。",
  "開始檢查", "/change",
);

const slash = (d: string) => d.slice(5).replace("-", "/");

/** 照顧提醒。family 有給時是傳給一起照顧的家人：多一列飼主，按鈕改成看家人的毛孩。 */
export function careReminderCard(c: CareItem, today: string, family?: Pick<FamilyDoc, "id" | "ownerName">): LineMessage {
  const when = c.nextDue === today ? "今天" : `明天（${slash(c.nextDue)}）`;
  const owner = family ? family.ownerName || "家人" : "";
  return card({
    alt: `${owner ? `${owner}的` : ""}${c.petName}${when}該做${c.label}`, head: "照顧提醒", tone: "moss",
    rows: [["毛孩", c.petName], ...(family ? [["飼主", owner] as [string, string]] : []), ["項目", c.label], ["日期", when]],
    note: family ? "誰做都可以，做完按「完成了」，大家就知道已經做好了。" : "做完按「完成了」，我會幫你算下一次。間隔請照獸醫的建議。",
    buttons: [
      { label: "完成了", data: `a=care_done&c=${c.id}`, primary: true },
      family ? { label: "看照顧資料", uri: liffUrl(`/family/${family.id}`) } : { label: "打開照顧日曆", uri: liffUrl("/care") },
    ],
  });
}

/** 回診提醒傳給一起照顧的家人。 */
export function familyVisitCard(r: Pick<ReminderDoc, "text">, f: Pick<FamilyDoc, "id" | "ownerName">): LineMessage {
  const owner = f.ownerName || "家人";
  return card({ alt: `${owner}的毛孩：${r.text}`, head: "回診提醒", note: `（${owner}的毛孩）${r.text}`, notice: true, buttons: [{ label: "看照顧資料", uri: liffUrl(`/family/${f.id}`) }] });
}

export function careDoneText(c: CareItem, alreadyOn?: string) {
  const next = `下一次是 ${c.nextDue.replaceAll("-", "/")}，前一天會提醒你。`;
  if (alreadyOn) return text(`${alreadyOn.replaceAll("-", "/")} 已經記下完成了：${c.petName}的${c.label}。\n${next}\n\n如果是又做了一次，可以在照顧日曆按「改日期」。`);
  return text(`記下來了：${c.petName}的${c.label}。\n${next}`);
}

/** 小學堂卡片：重點加一題測驗，答案直接在聊天室按。 */
export function lessonCard(l: Lesson, why: string, monthly = false): LineMessage {
  const quiz = quizOf(l);
  return card({
    alt: `${monthly ? "本月小學堂" : "小學堂"}：${l.title}`, head: `${monthly ? "本月小學堂" : "小學堂"}：${l.title}`, tone: "moss",
    note: `${why ? `（${why}）\n\n` : ""}${l.points.map((p) => `・${p}`).join("\n")}\n\n小測驗：${quiz.q}`,
    buttons: [
      ...quiz.options.map((o, i) => ({ label: o.slice(0, 20), data: `a=quiz&l=${l.id}&c=${i}` })),
      { label: "看完整內容", uri: liffUrl(`/learn/${l.id}`) },
    ],
  });
}

/** 答完小測驗：說明答案；這課有可以馬上去做的事（評估、照顧日曆、承諾書……）就附上按鈕。 */
export function quizAnswer(l: Lesson, correct: boolean): LineMessage {
  const quiz = quizOf(l);
  const body = `${correct ? "答對了！" : `差一點，答案是「${quiz.options[quiz.answer]}」。`}\n${quiz.why}`;
  if (!l.action) return text(body, [{ label: "再來一課", data: "a=lesson" }]);
  return card({
    alt: body, head: correct ? "答對了！" : "差一點", tone: "moss",
    note: correct ? quiz.why : body.replace(/^差一點，/, ""),
    buttons: [{ label: l.action.label, uri: liffUrl(l.action.href), primary: true }, { label: "再來一課", data: "a=lesson" }],
  });
}

export function memorialReadyCard(petName: string, memorialId: string, keepsake = false): LineMessage {
  const head = keepsake ? `${petName}的 3D 做好了` : `${petName}的 3D 紀念完成了`;
  return card({
    alt: head, head,
    note: keepsake ? "用你拍的各個角度做的，可以轉動看看，也可以打開鏡頭讓牠出現在身邊。" : "用你的照片重建的樣子，可以轉動看看，也可以用手機放在身邊。",
    buttons: [{ label: "去看看牠", uri: liffUrl(`/memorial/${memorialId}`), primary: true }],
  });
}
