import { unstable_rethrow } from "next/navigation";

export const NET_ERROR = "連線不穩，沒有送出。請確認網路後再按一次。";

/**
 * 在瀏覽器呼叫伺服器動作：手機網路斷掉、伺服器沒回應時，回一個看得懂的錯誤，
 * 不要整頁變成錯誤畫面、把剛填的東西弄丟。Next 自己的跳轉（redirect / notFound）照常丟出去。
 */
export async function callAction<R extends { ok: boolean }>(fn: () => Promise<R>): Promise<R | { ok: false; error: string }> {
  try {
    return await fn();
  } catch (e) {
    unstable_rethrow(e);
    return { ok: false, error: NET_ERROR };
  }
}
