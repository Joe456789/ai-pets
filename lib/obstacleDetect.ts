"use client";
/**
 * 從鏡頭畫面認出家具和人，只在飼主的手機上跑，畫面不會上傳，也不花 AI 額度。
 * 模型：Google MediaPipe EfficientDet-Lite0（約 4.6MB），認得 COCO 的 80 類。
 * 認不出牆壁、階梯、矮櫃和形狀特別的家具，所以畫面上另外讓飼主自己標。
 */
import type { ObjectDetector } from "@mediapipe/tasks-vision";

const VERSION = "1.3.0"; // 要跟 package.json 的 @mediapipe/tasks-vision 一樣
// shortcut: 跟 petSegment 一樣從 CDN 載入，正式上線前改放到自己的網站（public/）
const WASM = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}/wasm`;
const MODEL = "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite";

/** 會擋路的東西。放在桌上的小東西（杯子、筆電）不算，不然牠會以為地板上有東西。 */
export const BLOCKERS: Record<string, string> = {
  chair: "椅子", couch: "沙發", bed: "床", "dining table": "桌子", "potted plant": "盆栽", bench: "長椅",
  refrigerator: "冰箱", oven: "烤箱", toilet: "馬桶", suitcase: "行李箱", bicycle: "腳踏車", person: "有人",
};

export type Seen = { label: string; score: number; box: { originX: number; originY: number; width: number; height: number } };

let det: Promise<ObjectDetector> | null = null;
export function loadDetector() {
  det ??= (async () => {
    const { FilesetResolver, ObjectDetector } = await import("@mediapipe/tasks-vision");
    return ObjectDetector.createFromOptions(await FilesetResolver.forVisionTasks(WASM), {
      baseOptions: { modelAssetPath: MODEL },
      runningMode: "IMAGE",
      scoreThreshold: 0.3,
      maxResults: 12,
      categoryAllowlist: Object.keys(BLOCKERS),
    });
  })();
  det.catch(() => { det = null; }); // 載入失敗下次重試
  return det;
}

export function detectBlockers(d: ObjectDetector, canvas: HTMLCanvasElement): Seen[] {
  return d.detect(canvas).detections.flatMap((x) => {
    const c = x.categories[0];
    return x.boundingBox && c && BLOCKERS[c.categoryName] ? [{ label: BLOCKERS[c.categoryName], score: c.score, box: x.boundingBox }] : [];
  });
}
