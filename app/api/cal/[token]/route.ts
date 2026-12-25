import { CAL_NAME, calendarFor, getCalToken } from "@/lib/calendar";
import { icsCalendar } from "@/lib/ics";

export const dynamic = "force-dynamic";

/**
 * 手機行事曆訂閱的內容（.ics）。網址裡的 token 就是鑰匙，不需要登入（行事曆 App 沒辦法登入）。
 * 網址結尾可以有 .ics；?download=1 改成下載檔案（只匯入一次的人用）。
 */
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const token = (await params).token.replace(/\.ics$/i, "");
  const t = await getCalToken(token);
  if (!t) return new Response("Not found", { status: 404 });
  const body = icsCalendar(CAL_NAME, await calendarFor(t.uid));
  const download = new URL(req.url).searchParams.has("download");
  return new Response(body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="congciyouni-care.ics"`,
      "Cache-Control": "private, max-age=900",
      "X-Robots-Tag": "noindex",
    },
  });
}
