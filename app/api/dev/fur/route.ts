import { AiUnavailableError, aiConfigured } from "@/lib/ai/gemini";
import { openaiConfigured } from "@/lib/ai/openai";
import { locateFur } from "@/lib/ai/tasks";

/** 開發用：測試頁上傳照片，請 AI（OpenAI 或 Gemini）標出毛的位置。正式環境不開放。 */
export async function POST(req: Request) {
  if (process.env.NODE_ENV === "production") return new Response("Not found", { status: 404 });
  if (!aiConfigured() && !openaiConfigured()) return Response.json({ error: "還沒設定 OPENAI_API_KEY 或 GEMINI_API_KEY（放在 .env.local）" }, { status: 503 });
  const f = (await req.formData()).get("photo");
  if (!(f instanceof File) || !f.type.startsWith("image/") || f.size > 8_000_000) return Response.json({ error: "請上傳 8MB 以內的圖片" }, { status: 400 });
  try {
    const spots = await locateFur("dev-lab", { inlineData: { mimeType: f.type, data: Buffer.from(await f.arrayBuffer()).toString("base64") } });
    return Response.json(spots);
  } catch (e) {
    return Response.json({ error: e instanceof AiUnavailableError ? e.message : `AI 分析失敗：${e}` }, { status: 502 });
  }
}
