"use client";
/**
 * 在瀏覽器裡把照片中的貓狗切出來（去背），只在使用者的手機或電腦上跑，不花 AI 額度。
 * 模型：MediaPipe DeepLab v3（約 2.8MB，Apache 2.0），認得 PASCAL VOC 的 21 類（其中有 cat、dog 等動物）。
 */
import type { ImageSegmenter } from "@mediapipe/tasks-vision";

const VERSION = "1.3.0"; // 要跟 package.json 的 @mediapipe/tasks-vision 一樣
// shortcut: WASM 和模型從 CDN 載入，正式上線前改放到自己的網站（public/）
const WASM = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}/wasm`;
const MODEL = "https://storage.googleapis.com/mediapipe-models/image_segmenter/deeplab_v3/float32/1/deeplab_v3.tflite";

let seg: Promise<{ s: ImageSegmenter; pet: Set<number> }> | null = null;
function segmenter() {
  seg ??= (async () => {
    const { FilesetResolver, ImageSegmenter } = await import("@mediapipe/tasks-vision");
    const files = await FilesetResolver.forVisionTasks(WASM);
    const s = await ImageSegmenter.createFromOptions(files, {
      baseOptions: { modelAssetPath: MODEL },
      runningMode: "IMAGE",
      outputCategoryMask: true,
      outputConfidenceMasks: false,
    });
    // 只認 cat、dog 不夠：實測德國牧羊犬會被認成 horse，所以動物類都算
    const ANIMALS = ["cat", "dog", "horse", "cow", "sheep", "bird"];
    const pet = new Set(s.getLabels().flatMap((l, i) => (ANIMALS.includes(l) ? [i] : [])));
    return { s, pet };
  })();
  seg.catch(() => { seg = null; }); // 載入失敗下次重試
  return seg;
}

/** 回傳每個像素是不是貓狗（1／0），大小跟畫布一樣；照片裡找不到貓狗回傳 null。 */
export async function segmentPet(canvas: HTMLCanvasElement): Promise<Uint8Array | null> {
  const { s, pet } = await segmenter();
  const res = s.segment(canvas);
  const cm = res.categoryMask;
  if (!cm) return null;
  const cats = cm.getAsUint8Array();
  const w = cm.width, h = cm.height;
  const out = new Uint8Array(canvas.width * canvas.height);
  let n = 0;
  // 遮罩大小可能跟畫布不同，用最近點對應
  for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
    const v = pet.has(cats[Math.floor((y * h) / canvas.height) * w + Math.floor((x * w) / canvas.width)]) ? 1 : 0;
    out[y * canvas.width + x] = v;
    n += v;
  }
  res.close();
  return n > out.length * 0.01 ? out : null;
}
