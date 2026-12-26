/** 瀏覽器端的「今天」（台北時間，2026-12-26），給日期欄位的 min / max 用；伺服器端一樣會再檢查。 */
export const taipeiToday = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" });
