// 方案與收費（規劃中，還沒開放付費）。方案頁、等候名單和營運數據都讀這裡，改價格只要改這張表。
// 原則：跟「終養不棄養」直接有關的功能永遠免費（評估、承諾書、準備清單、生活變動、提醒、小學堂），
// 收費的是會產生額外成本、或家庭多人一起用的功能。

export type PlanKey = "free" | "family" | "memorial" | "partner";

export type Plan = {
  key: PlanKey;
  name: string;
  price: string;
  priceNote?: string;
  who: string;
  features: string[];
  /** 等候名單上的興趣選項；免費方案不用排隊 */
  interest?: Interest;
};

export const INTERESTS = ["家庭方案", "3D 紀念", "合作方案"] as const;
export type Interest = (typeof INTERESTS)[number];

export const PLANS: Plan[] = [
  {
    key: "free", name: "免費", price: "0 元", who: "每一位飼主，和還在考慮要不要養的人",
    features: [
      "飼養前評估、飼養承諾書、養前準備清單",
      "生活變動檢查和分階段準備清單",
      "照顧日曆：驅蟲、疫苗、健檢到期前一天 LINE 提醒",
      "飼主小學堂：依月齡和季節推課",
      "醫療紀錄：每月 10 張單據 AI 整理，也可以自己填",
      "看診摘要：基本資料、用藥和預防保健整理成一頁給獸醫看",
      "邀請 1 位家人或緊急照顧人一起照顧",
    ],
  },
  {
    key: "family", name: "家庭方案", price: "每月 49 元", priceNote: "或每年 490 元", who: "一家人一起照顧毛孩", interest: "家庭方案",
    features: [
      "最多 5 位家人一起看紀錄、一起收到提醒",
      "醫療單據 AI 整理不限張數（合理使用）",
      "家人帶牠去看醫生時，也打得開看診摘要",
    ],
  },
  {
    key: "memorial", name: "3D 紀念", price: "每隻 490 元", priceNote: "一次付清，永久保存", who: "想留下牠樣子的人（生前或離開後）", interest: "3D 紀念",
    features: [
      "AI 依照片畫出四個角度，確認像牠才重建 3D",
      "會坐下、握手、轉圈、睡覺的 3D，點一下可以摸摸牠",
      "用手機把牠放在身邊（AR）",
      "紀念頁和分享連結，家人朋友都能看",
    ],
  },
  {
    key: "partner", name: "合作方案", price: "洽談", who: "動物醫院、寵物保險、企業福利、地方動保單位", interest: "合作方案",
    features: [
      "動物醫院：回診和疫苗提醒由 LINE 自動發，減少失約",
      "寵物保險：飼主單據已經整理好，理賠更快",
      "企業福利：員工的毛孩照顧和生活變動支持",
      "動保單位：飼主責任教育和飼養前評估的匿名統計",
    ],
  },
];

/** 免費方案每月可以 AI 整理的單據張數（之後會接到 AI 用量上限）。 */
export const FREE_RECORDS_PER_MONTH = 10;
