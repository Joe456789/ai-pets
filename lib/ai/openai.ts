import { z } from "zod";
import { AiUnavailableError, assertQuota, recordUsage, type AiPart } from "@/lib/ai/gemini";
import { offline } from "@/lib/offline";

/** 目前只有換毛色的照片分析會用到；跟 Gemini 共用每月次數上限和用量紀錄。 */
export const openaiConfigured = () => Boolean(process.env.OPENAI_API_KEY) && !offline();
const MODEL = () => process.env.OPENAI_MODEL ?? "gpt-4.1-mini";

export async function generateJsonOpenAI<T>(opts: { scope: string; system: string; parts: AiPart[]; schema: z.ZodType<T>; temperature?: number }): Promise<T> {
  if (offline()) throw new AiUnavailableError("AI 目前暫停使用（離線模式）");
  if (!process.env.OPENAI_API_KEY) throw new AiUnavailableError("尚未設定 OPENAI_API_KEY");
  await assertQuota(opts.scope);
  const content = opts.parts.map((p) => ("text" in p ? { type: "text", text: p.text } : { type: "image_url", image_url: { url: `data:${p.inlineData.mimeType};base64,${p.inlineData.data}` } }));
  const model = MODEL();
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      messages: [{ role: "system", content: opts.system }, { role: "user", content }],
      response_format: { type: "json_schema", json_schema: { name: "result", schema: z.toJSONSchema(opts.schema) } },
      // 推理型模型（gpt-5、o 系列）只接受預設的 temperature
      ...(/^(gpt-5|o\d)/.test(model) ? {} : { temperature: opts.temperature ?? 0.2 }),
    }),
    signal: AbortSignal.timeout(45_000),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`OpenAI ${res.status}：${data?.error?.message ?? "未知錯誤"}`);
  await recordUsage(opts.scope, { calls: 1, inputTokens: data.usage?.prompt_tokens ?? 0, outputTokens: data.usage?.completion_tokens ?? 0 });
  return opts.schema.parse(JSON.parse(data.choices?.[0]?.message?.content ?? ""));
}
