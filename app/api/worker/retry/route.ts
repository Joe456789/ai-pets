import { NextResponse } from "next/server";
import { retryMemorialLater } from "@/lib/repo";
import { denied, workerAuthorized } from "@/lib/worker";

/**
 * 工作站說「這個晚點再做」（例如 TRELLIS.2 今天的免費額度用完）：放回排隊，等到 until 之後才再領。
 * until 最多 2 天後，避免寫錯讓任務永遠卡住。
 */
export async function POST(req: Request) {
  if (!workerAuthorized(req)) return denied();
  const id = new URL(req.url).searchParams.get("id") ?? "";
  const { until } = (await req.json().catch(() => ({}))) as { until?: string };
  const t = new Date(until ?? "");
  if (isNaN(t.getTime())) return NextResponse.json({ error: "until 格式不對" }, { status: 400 });
  const max = Date.now() + 2 * 24 * 60 * 60 * 1000;
  const m = await retryMemorialLater(id, new Date(Math.min(t.getTime(), max)));
  if (!m) return NextResponse.json({ error: "任務不存在或不是製作中" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
