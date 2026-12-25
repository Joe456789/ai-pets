/**
 * 離線模式（LL_OFFLINE=1）：完全不連外部服務，給本機展示、測試，或 API 費用要先暫停時用。
 * - 資料庫和照片：存在本機 .data（不碰 Firestore、Cloud Storage）
 * - AI（Gemini、OpenAI）：一律當作沒設定，各功能改用規則算的結果或讓飼主自己填
 * - LINE：不呼叫 LINE API，要送出的訊息寫進本機的「寄件匣」（outbox），/dev/outbox 看得到
 * - LINE 登入（LIFF）：關閉，本機用「本機測試登入」
 */
export const offline = () => Boolean(process.env.LL_OFFLINE);

/** 本機資料夾（資料庫和照片）。預設 .data；LL_DATA_DIR 可以換一個，例如離線展示用另一份資料，不會混到平常的測試資料。 */
export const dataDir = () => process.env.LL_DATA_DIR || ".data";

/** 離線模式下 LINE webhook 用的假憑證：本機測試可以用這組密鑰簽 webhook。 */
export const OFFLINE_LINE = { channelSecret: "offline-channel-secret", channelAccessToken: "offline" } as const;

/** LINE 登入（LIFF）的 ID；離線模式不用 LINE 登入。 */
export const liffIdOf = () => (offline() ? null : process.env.LIFF_ID ?? null);

/** 離線模式下訊息裡的連結指向本機。 */
export const offlineBaseUrl = () => process.env.LL_OFFLINE_URL ?? "http://localhost:3100";
