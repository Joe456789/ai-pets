"use client";
import { useEffect, useState } from "react";
import { drawTurnaroundAction } from "@/app/actions";
import { shrinkImage } from "@/lib/clientImage";
import { VIEWS } from "@/lib/constants";
import { splitSheet } from "@/lib/sheetSplit";

/** 飼主選的：用 AI 畫的四視圖（已切成四張：左側、正面、右側、背面），或直接用自己的照片。null 是還沒選。 */
export type DrawChoice = { use: "drawn"; files: File[] } | { use: "photos" } | null;

/** 把 2x2 四視圖切成四張（左上、右上、左下、右下）。四格不一定一樣大，先縮小找出白色空隙再切（見 lib/sheetSplit.ts）。 */
async function cutSheet(sheet: Blob): Promise<File[]> {
  const bmp = await createImageBitmap(sheet);
  const k = Math.min(1, 400 / Math.max(bmp.width, bmp.height));
  const sw = Math.round(bmp.width * k), sh = Math.round(bmp.height * k);
  const small = document.createElement("canvas");
  small.width = sw;
  small.height = sh;
  const sc = small.getContext("2d", { willReadFrequently: true })!;
  sc.drawImage(bmp, 0, 0, sw, sh);
  const px = sc.getImageData(0, 0, sw, sh).data;
  const ink = (x: number, y: number) => { const i = (y * sw + x) * 4; return Math.min(px[i], px[i + 1], px[i + 2]) < 235; };
  const out: File[] = [];
  for (const r of splitSheet(ink, sw, sh)) {
    const x = Math.floor(r.x / k), y = Math.floor(r.y / k);
    const c = document.createElement("canvas");
    c.width = Math.min(bmp.width - x, Math.ceil(r.w / k));
    c.height = Math.min(bmp.height - y, Math.ceil(r.h / k));
    c.getContext("2d")!.drawImage(bmp, x, y, c.width, c.height, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.92));
    if (!blob) throw new Error("切圖失敗");
    out.push(new File([blob], `ai-view-${out.length}.jpg`, { type: "image/jpeg" }));
  }
  bmp.close();
  return out;
}

/**
 * 一般人很難蹲低、從正旁邊拍，每張姿勢也不一樣，照這種照片做出來常是扁的或糊成一團。
 * 這裡請 AI 參考飼主的照片，畫牠「同一個站姿、四個角度」的四視圖，飼主看過、覺得像牠才拿去做 3D；不像可以重畫，或直接用自己的照片。
 * photos 換了（加減照片）父層要換 key，讓這裡重新開始。
 */
export function DrawnSide({ petId, name, photos, onChoice }: { petId: string; name: string; photos: File[]; onChoice: (c: DrawChoice) => void }) {
  const [drawn, setDrawn] = useState<{ url: string; files: File[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [choice, setChoice] = useState<"drawn" | "photos" | null>(null);
  useEffect(() => () => { if (drawn) URL.revokeObjectURL(drawn.url); }, [drawn]);

  const pick = (c: DrawChoice) => { setChoice(c?.use ?? null); onChoice(c); };
  const draw = async () => {
    setBusy(true); setError(""); pick(null);
    try {
      const form = new FormData();
      form.set("petId", petId);
      for (const f of photos) form.append("photos", f);
      const r = await drawTurnaroundAction(form);
      if (!r.ok) { setError(r.error); return; }
      if (!r.data) { setError("這次沒有畫成功，可以再試一次，或直接用你的照片。"); return; }
      const sheet = await (await fetch(r.data)).blob();
      const files = await Promise.all((await cutSheet(sheet)).map((f) => shrinkImage(f, 1024)));
      const preview = await shrinkImage(new File([sheet], "ai-views.jpg", { type: sheet.type }), 1200);
      setDrawn({ url: URL.createObjectURL(preview), files });
    } catch {
      setError("這次沒有畫成功，可以再試一次，或直接用你的照片。");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="notice stack drawn-side" style={{ gap: 8 }}>
      <b>讓 AI 幫{name}畫四個角度（建議）</b>
      <span className="small">照片多半是從上往下或斜斜拍的，每張姿勢也不一樣，3D 容易做成扁的。AI 可以參考你的照片，畫{name}同一個站姿的左邊、正面、右邊和背面，用它做 3D 會完整很多。蝴蝶結、項圈、衣服這類飾品做成 3D 容易糊掉，所以 AI 不會畫。你看過、覺得像{name}才會用。</span>
      {drawn && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={drawn.url} alt={`AI 依照片畫的${name}，四個角度`} className={choice === "drawn" ? "first" : ""} />
      )}
      {drawn && <span className="tiny">這是 AI 依你的照片畫的，不是真的照片。毛色、花紋或臉不像的話，可以重畫或用你的照片。</span>}
      {busy && <span className="small">AI 正在畫，大約 30 秒…</span>}
      {error && <p className="error-box" role="alert">{error}</p>}
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        {!drawn ? (
          <button type="button" className="btn" disabled={busy} onClick={draw}>{busy ? "畫畫中…" : "請 AI 畫畫看"}</button>
        ) : (
          <>
            <button type="button" className={`btn ${choice === "drawn" ? "primary" : ""}`} disabled={busy} onClick={() => pick({ use: "drawn", files: drawn.files })}>{choice === "drawn" ? "✓ 用這組做 3D" : `像${name}，用這組`}</button>
            <button type="button" className="btn" disabled={busy} onClick={draw}>{busy ? "畫畫中…" : "重畫一次"}</button>
          </>
        )}
        <button type="button" className={`btn ${choice === "photos" ? "primary" : ""}`} disabled={busy} onClick={() => pick({ use: "photos" })}>{choice === "photos" ? "✓ 用我的照片" : drawn ? "不像，用我的照片" : "不用，直接用我的照片"}</button>
      </div>
    </div>
  );
}

/**
 * 送出的照片：選了 AI 畫的，四視圖放最前面（工作站會一起拿來做 3D），飼主的照片接在後面，最多 max 張。
 * sides 是可以單張做 3D 的側面照數：四視圖做不好時，工作站先用 AI 畫的左側，再用飼主的側面照。
 */
export function withDrawn(files: File[], sides: number, choice: DrawChoice, max: number) {
  if (choice?.use !== "drawn") return { files, sides, views: 0 };
  const rest = files.slice(0, max);
  return { files: [...choice.files.slice(0, VIEWS), ...rest], sides: 1 + Math.min(sides, rest.length), views: VIEWS };
}
