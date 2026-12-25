import { aiConfigured } from "@/lib/ai/gemini";
import { classifyPose } from "@/lib/ai/tasks";
import { parseFileUrl, readFile } from "@/lib/media";
import { updateMemorial } from "@/lib/repo";
import type { MemorialDoc, Pose } from "@/lib/types";

/**
 * 3D 是照第一張照片做的，牠在照片裡坐著或趴著，模型就是那個姿勢。
 * 請 AI 看一次那張照片，把姿勢記下來；看不了（沒有照片、AI 額度用完）就先當作站著，下次打開再試。
 */
export async function poseOf(m: MemorialDoc): Promise<Pose> {
  if (m.pose) return m.pose;
  const at = parseFileUrl(m.photos[0] ?? "");
  if (!at) return "站著";
  // 沒有 AI（沒設定或離線模式）就先當作站著，不要每次打開都去試、在記錄裡留一堆錯誤
  if (!aiConfigured()) return "站著";
  const look = async (): Promise<Pose> => {
    const img = await readFile(at.scope, at.file);
    if (!img) return "站著";
    const pose = await classifyPose(m.uid, { inlineData: { mimeType: "image/jpeg", data: img.toString("base64") } });
    await updateMemorial(m.id, { pose });
    return pose;
  };
  // 頁面不要為了這個等太久；逾時的話 AI 的結果還是會存起來，下次打開就有
  const late = new Promise<Pose>((ok) => setTimeout(() => ok("站著"), 8000));
  return Promise.race([look().catch((e) => { console.error("3D 姿勢判斷失敗", (e as Error).message); return "站著" as Pose; }), late]);
}
