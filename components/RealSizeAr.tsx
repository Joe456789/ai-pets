"use client";
import { useEffect, useRef, useState } from "react";
import type { Pose } from "@/lib/types";

type ModelViewerElement = HTMLElement & { canActivateAR: boolean; activateAR: () => Promise<void> };

/**
 * 「放在身邊看看」：把 3D 模型調成真實高度，交給手機內建 AR（iPhone 快速查看、Android Scene Viewer），系統會自己偵測地板。
 */
export function RealSizeAr({ modelUrl, heightCm, name, pose, externalHref }: { modelUrl: string; heightCm: number; name: string; pose?: Pose; externalHref?: string }) {
  const el = useRef<ModelViewerElement | null>(null);
  const [state, setState] = useState<"preparing" | "ready" | "unsupported" | "error">("preparing");
  // LINE 內建瀏覽器打不開手機的 AR，要換到 Safari / Chrome（externalHref 是帶短期票的「用手機瀏覽器開」連結）
  const [where, setWhere] = useState<"desktop" | "line" | "mobile">("desktop");
  useEffect(() => {
    const ua = navigator.userAgent;
    setWhere(/ Line\//i.test(ua) ? "line" : /iPhone|iPad|Android/i.test(ua) ? "mobile" : "desktop");
  }, []);

  useEffect(() => {
    let cancelled = false;
    let blobUrl = "";
    let pending: HTMLElement | null = null;
    (async () => {
      try {
        const [{ realSizeGlb }] = await Promise.all([import("@/lib/petModel"), import("@google/model-viewer")]);
        const data = await realSizeGlb(modelUrl, heightCm / 100, pose);
        if (cancelled) return;
        blobUrl = URL.createObjectURL(new Blob([data], { type: "model/gltf-binary" }));
        const mv = document.createElement("model-viewer") as ModelViewerElement;
        pending = mv;
        mv.setAttribute("src", blobUrl);
        mv.setAttribute("ar", "");
        mv.setAttribute("ar-modes", "webxr scene-viewer quick-look");
        mv.setAttribute("ar-scale", "fixed");
        mv.setAttribute("ar-placement", "floor");
        mv.setAttribute("loading", "eager");
        mv.setAttribute("alt", `${name}的真實大小 3D 模型`);
        mv.style.cssText = "position:fixed;left:-20px;top:0;width:10px;height:10px;opacity:0;pointer-events:none";
        await new Promise<void>((ok, fail) => {
          mv.addEventListener("load", () => ok(), { once: true });
          mv.addEventListener("error", () => fail(new Error("模型載入失敗")), { once: true });
          document.body.appendChild(mv);
        });
        if (cancelled) return;
        el.current = mv;
        setState(mv.canActivateAR ? "ready" : "unsupported");
      } catch {
        if (!cancelled) setState("error");
      }
    })();
    return () => {
      cancelled = true;
      // 還在載入的也要拿掉（不然會留一個看不見的 model-viewer）；
      // 網址晚一點才收回，避免它正在讀的時候被收走，出現 Failed to fetch
      pending?.remove();
      el.current?.remove();
      el.current = null;
      const url = blobUrl;
      if (url) setTimeout(() => URL.revokeObjectURL(url), 30_000);
    };
  }, [modelUrl, heightCm, name, pose]);

  if (state === "unsupported" && where === "line" && externalHref) {
    return <a className="btn" href={externalHref} target="_blank" rel="noopener">用手機瀏覽器開，放在身邊看（AR）</a>;
  }
  const unsupported = where === "desktop" ? "用手機開啟可以放在身邊看" : "用 Safari 或 Chrome 開，才能放在身邊看";
  const label = { preparing: "準備中…", ready: "放在身邊看看（AR）", unsupported, error: "AR 暫時無法使用" }[state];
  return <button className="btn" disabled={state !== "ready"} onClick={() => void el.current?.activateAR()}>{label}</button>;
}
