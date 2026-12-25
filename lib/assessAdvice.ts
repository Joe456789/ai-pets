// 不用 AI 的評估說明：AI 暫停（離線模式、沒有金鑰、用量到上限）時，依答案和規則結果直接整理成建議。
// 句子都是固定的，只會根據答案挑選，不會出現答案以外的判斷。也給評估結果頁「下一步」用。
import type { LifetimeCost } from "@/lib/lifetimeCost";
import type { PrepareAnswers } from "@/lib/prepare";
import { monthlyNeed } from "@/lib/readiness";
import type { AssessAnswers, AssessReport, Dimension, ReadinessResult } from "@/lib/types";

const STRENGTH: Record<Dimension["key"], string> = {
  time: "在家陪伴的時間足夠，牠不會常常孤單。",
  money: "每月預算和預備金都夠，生病時比較不用慌。",
  home: "住處可以養，不用擔心之後被迫搬走或送走。",
  family: "一起住的家人都適合和毛孩一起生活。",
  future: "近幾年生活比較穩定，想養的理由也想清楚了。",
  support: "臨時不在家時，有人可以幫忙照顧。",
};

/** 風險句子冒號前面的標題，例如「房東不同意養」。 */
const titleOf = (text: string) => text.split("：")[0].split("，")[0];

export function ruleReport(x: AssessAnswers, r: ReadinessResult, cost: LifetimeCost): AssessReport {
  const kind = r.fit.kind === "貓" ? "貓" : x.kind === "還沒決定" ? "毛孩" : x.kind;
  const high = r.risks.filter((k) => k.level === "高");
  const key = (high[0] ?? r.risks[0])?.text;

  const summary = {
    準備好了: `你的生活條件已經準備好迎接${kind}了（${r.total} 分）。${r.risks.length ? `只剩「${titleOf(r.risks[0].text)}」先安排好，就很完整。` : "時間、經濟、住處和支援都很穩定。"}`,
    再準備一下: `你已經有不錯的基礎（${r.total} 分），還有幾件事先處理好會更穩。${key ? `最該先處理的是「${titleOf(key)}」。` : ""}`,
    先等等: `現在先等等比較好（${r.total} 分）。${key ? `主要是「${titleOf(key)}」。` : ""}這不是不能養，是先把條件準備好，牠來了才不會被迫離開。`,
  }[r.verdict];

  const strengths = [...r.dims].filter((d) => d.score >= 85).sort((a, b) => b.score - a.score).map((d) => STRENGTH[d.key]);
  if (x.experience !== "第一次養") strengths.push("你有照顧貓狗的經驗，知道日常要花多少心力。");
  if (x.reason === "想了很久") strengths.push("想了很久才決定，這是最好的開始。");

  const prepare: string[] = [];
  const dog = kind === "狗";
  if (x.housing === "租屋，還沒問房東") prepare.push(`先請房東在租約或書面上寫明可以養${kind}，再開始找毛孩。`);
  if (x.housing === "租屋，房東不同意") prepare.push("找可以養寵物的住處，或等房東書面同意之後再養。");
  if (x.housing === "住家裡，家人還沒同意") prepare.push("先和一起住的家人談好，每個人都同意了再開始找。");
  if (x.family.includes("有人過敏")) prepare.push("讓過敏的家人先和貓狗實際相處幾次（例如去朋友家或中途之家），確定可以一起生活。");
  if (x.changes.includes("出國讀書或工作")) prepare.push("先說好出國期間誰長期照顧，寫進飼養承諾書。");
  const need = monthlyNeed(x.kind);
  if (r.risks.some((k) => k.text.startsWith("每月預算可能不夠"))) prepare.push(`先試算三個月的開銷：平均每月大約 ${need.toLocaleString()} 元，不夠的話考慮花費比較低的類型。`);
  if (x.fund === "沒有" || x.fund === "1 萬元以內") prepare.push(`先存一筆緊急醫療預備金，目標 ${cost.emergency.toLocaleString()} 元。`);
  if (x.backup === "還沒想過") prepare.push("找一位臨時可以幫忙照顧的人，先問過對方，再寫進飼養承諾書。");
  if (x.alone === "10 小時以上" || (dog && x.alone === "8～10 小時")) prepare.push(dog ? "安排中午有人遛狗或陪伴，或考慮比較能獨處的成犬。" : "準備玩具、貓跳台和窗邊的位置，讓牠獨處時不無聊。");
  if (x.otherPets !== "沒有") prepare.push("準備一個可以分開的房間，讓新成員和原本的毛孩慢慢認識。");
  if (x.changes.includes("可能搬家")) prepare.push("之後找房子時，把「可以養寵物」列為必要條件。");
  prepare.push("照著養前準備清單備好用品，也先找好住家附近的動物醫院。");
  prepare.push("接回家後第一個月安排一次健康檢查，順便問疫苗和驅蟲的時間。");

  const ifNotReady: string[] = [];
  if (r.verdict !== "準備好了") {
    for (const k of r.risks) {
      const t = k.text;
      const line =
        t.startsWith("房東不同意") ? "住處可以養（換到可以養的地方，或房東書面同意）。" :
        t.startsWith("還沒確認房東") ? "拿到房東的書面同意。" :
        t.startsWith("家人還沒同意") ? "一起住的家人都同意。" :
        t.startsWith("家裡有人過敏") ? "確認過敏的家人可以和貓狗一起生活。" :
        t.startsWith("可能出國") ? "出國計畫確定，或已經找好長期照顧的人。" :
        t.startsWith("每月預算可能不夠") ? `每月能準備 ${need.toLocaleString()} 元以上，另外存好預備金。` :
        t.startsWith("每天獨處超過 10 小時") ? "每天獨處的時間縮短，或中午有人可以陪伴。" :
        t.startsWith("還沒有備援的人") ? "找到臨時可以幫忙照顧的人。" :
        t.startsWith("先想好如果之後自己照顧不了") ? "說好之後誰能接手，或改領養成年、老年的毛孩。" :
        "";
      if (line && !ifNotReady.includes(line)) ifNotReady.push(line);
    }
    if (!ifNotReady.length) ifNotReady.push("把「要先想清楚的地方」一項一項處理好，再做一次評估。");
  }

  return { summary, strengths: strengths.slice(0, 3), prepare: prepare.slice(0, 5), ifNotReady: ifNotReady.slice(0, 3), by: "rules" };
}

/** 從評估答案帶到養前準備清單：種類、體型、年紀、住處、租屋、小孩、其他寵物。 */
export function prepareFromAssess(x: AssessAnswers, r: ReadinessResult): PrepareAnswers {
  // 「貓或小型犬」先用貓；體型拿不準時用中型（花費估得保守一點）；年紀一律先用成年（領養最常見）。
  const kind = r.fit.kind.startsWith("貓") ? "貓" : "狗";
  return {
    kind,
    ...(kind === "狗" ? { size: r.fit.size === "小型" ? "小型" as const : "中型" as const } : {}),
    age: "成年",
    home: x.space,
    rent: x.housing.startsWith("租屋"),
    kids: x.family.includes("6 歲以下小孩"),
    otherPets: x.otherPets !== "沒有",
  };
}

/** 養前準備清單的網址參數，讓清單一打開就是評估時的條件。 */
export function prepareQuery(a: PrepareAnswers) {
  const q = new URLSearchParams({ kind: a.kind, age: a.age, home: a.home, rent: a.rent ? "1" : "0", kids: a.kids ? "1" : "0", other: a.otherPets ? "1" : "0" });
  if (a.size) q.set("size", a.size);
  return q.toString();
}

/** 讀網址參數；不合法的就當作沒有。 */
export function parsePrepareQuery(q: Record<string, string | string[] | undefined>): PrepareAnswers | null {
  const one = (k: string) => (typeof q[k] === "string" ? (q[k] as string) : "");
  const kind = one("kind");
  if (kind !== "狗" && kind !== "貓") return null;
  const age = (["幼年", "成年", "老年"] as const).find((v) => v === one("age")) ?? "成年";
  const home = (["套房", "公寓或大樓", "有院子"] as const).find((v) => v === one("home")) ?? "公寓或大樓";
  const size = (["小型", "中型", "大型"] as const).find((v) => v === one("size"));
  return { kind, ...(kind === "狗" ? { size: size ?? "中型" } : {}), age, home, rent: one("rent") === "1", kids: one("kids") === "1", otherPets: one("other") === "1" };
}
