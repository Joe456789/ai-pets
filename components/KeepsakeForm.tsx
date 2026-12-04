"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { checkShapePhotoAction, createKeepsakeAction } from "@/app/actions";
import { shrinkImage } from "@/lib/clientImage";
import { KEEPSAKE_MAX } from "@/lib/constants";

/**
 * 六個角度全部必填，牠在每一張都要站著（坐著的話，從上面或下面看就像躺著，拼不起來）。
 * 第一張（左側全身）決定 3D 的身形，其他用來補臉、背和肚子的樣子。
 */
const ANGLES = [
  { name: "左側全身", tip: "站在牠的左邊，鏡頭和牠一樣高，頭、四隻腳和尾巴都要在畫面裡；3D 的身形照這張做" },
  { name: "右側全身", tip: "繞到右邊，一樣拍到整隻" },
  { name: "正面", tip: "蹲低到牠眼睛的高度，拍到臉和前腳" },
  { name: "背面", tip: "從後面拍，看得到屁股、後腳和尾巴" },
  { name: "上面", tip: "站高一點，從牠正上方往下拍，看得到整個背" },
  { name: "下面", tip: "手機貼近地面往上拍，看得到肚子和四隻腳" },
];
type Problem = { label: string; text: string };
const CANDIDATES = 12;

/** 從影片平均抓出幾張畫面（全在手機上做，影片不會上傳）。 */
async function framesFrom(file: File, count: number): Promise<File[]> {
  const url = URL.createObjectURL(file);
  const v = document.createElement("video");
  v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
  try {
    await new Promise<void>((ok, bad) => { v.onloadedmetadata = () => ok(); v.onerror = () => bad(new Error("這段影片讀不出來，換一段或改用拍照")); });
    // iPhone 要先播一下，跳到某個時間點才畫得出畫面
    await v.play().then(() => v.pause()).catch(() => undefined);
    const dur = v.duration;
    if (!isFinite(dur) || dur < 2) throw new Error("影片太短了，至少錄 5 秒");
    const k = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
    const out: File[] = [];
    for (let i = 0; i < count; i++) {
      v.currentTime = dur * (0.03 + 0.94 * i / (count - 1));
      await new Promise((ok) => { v.onseeked = ok; });
      c.getContext("2d")!.drawImage(v, 0, 0, c.width, c.height);
      const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.88));
      if (blob) out.push(new File([blob], `frame${i}.jpg`, { type: "image/jpeg" }));
    }
    return out;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function usePreviews(files: (File | null)[]) {
  const [urls, setUrls] = useState<(string | null)[]>([]);
  useEffect(() => {
    const u = files.map((f) => (f ? URL.createObjectURL(f) : null));
    setUrls(u);
    return () => u.forEach((x) => x && URL.revokeObjectURL(x));
  }, [files]);
  return urls;
}

export function KeepsakeForm({ petId, name }: { petId: string; name: string }) {
  const router = useRouter();
  const [mode, setMode] = useState<"photo" | "video">("photo");
  const [shots, setShots] = useState<(File | null)[]>(ANGLES.map(() => null));
  const [frames, setFrames] = useState<File[]>([]);
  const [picked, setPicked] = useState<number[]>([]);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const shotUrls = usePreviews(shots);
  const [inLine, setInLine] = useState(false);
  useEffect(() => setInLine(/ Line\//i.test(navigator.userAgent)), []);
  const frameUrls = usePreviews(frames);

  const setShot = (i: number, f: File | undefined) => setShots((cur) => cur.map((x, j) => (j === i ? f ?? null : x)));

  const readVideo = async (f: File | undefined) => {
    if (!f) return;
    setError(""); setReading(true); setFrames([]); setPicked([]);
    try {
      const got = await framesFrom(f, CANDIDATES);
      setFrames(got);
      // 預設：第一張（開始錄時在側面）加上平均分布的幾張
      setPicked([0, 2, 4, 6, 8, 10].filter((i) => i < got.length).slice(0, KEEPSAKE_MAX));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setReading(false);
    }
  };
  const toggle = (i: number) => setPicked((cur) => (cur.includes(i) ? cur.filter((x) => x !== i) : cur.length < KEEPSAKE_MAX ? [...cur, i] : cur));

  const [problems, setProblems] = useState<Problem[]>([]);
  // 照片模式要六個角度都拍；影片模式要挑滿六張
  const chosen = mode === "photo" ? (shots.every(Boolean) ? (shots as File[]) : []) : picked.length === KEEPSAKE_MAX ? picked.map((i) => frames[i]) : [];
  const missing = mode === "photo" ? ANGLES.filter((_, i) => !shots[i]).map((a) => a.name) : [];
  const labelOf = (i: number) => (mode === "photo" ? ANGLES[i].name : `第 ${i + 1} 張畫面`);
  useEffect(() => setProblems([]), [shots, picked, mode]);

  /** 每張都讓 AI 看：第一張要是站著的側面全身，其他要是站著。檢查本身出錯時不擋人。 */
  const checkAll = async (files: File[]) => {
    const found = await Promise.all(files.map(async (f, i) => {
      const form = new FormData();
      form.set("photo", f);
      // 左右對 3D 差不多，也不好分，兩張側面都只檢查「是側面全身」
      if (i > 0) form.set("angle", mode === "photo" ? ANGLES[i].name.replace(/^[左右]側/, "側面") : "環繞影片的畫面");
      const r = await checkShapePhotoAction(form);
      return r.ok && !r.data.ok ? { label: labelOf(i), text: r.data.problem } : null;
    }));
    return found.filter((p): p is Problem => Boolean(p));
  };

  const submit = () => start(async () => {
    setError(""); setProblems([]);
    const files = await Promise.all(chosen.map((f) => (mode === "photo" ? shrinkImage(f) : f)));
    const bad = await checkAll(files);
    if (bad.length) { setProblems(bad); return; }
    const form = new FormData();
    form.set("petId", petId);
    for (const f of files) form.append("photos", f);
    const r = await createKeepsakeAction(form);
    if (!r.ok) { setError(r.error); return; }
    router.push(`/memorial/${r.data}`);
  });

  return (
    <div className="card stack">
      <div className="row" role="tablist" style={{ gap: 6 }}>
        <button className={`btn small ${mode === "photo" ? "primary" : ""}`} onClick={() => setMode("photo")}>照著指示拍照</button>
        <button className={`btn small ${mode === "video" ? "primary" : ""}`} onClick={() => setMode("video")}>錄一段影片</button>
      </div>

      <ul className="points tiny photo-tips">
        <li><b>六個角度都要拍，而且每一張牠都要站著</b>，不能坐、趴或躺。可以請家人拿零食讓牠站好不動。</li>
        <li>六張要在同一次拍完，姿勢一樣；牠換了姿勢或坐下來，就從頭再拍。</li>
        <li>光線充足、背景單純，黑色或深色的毛更需要亮一點。</li>
      </ul>

      {mode === "photo" ? (
        <div className="stack">
          {ANGLES.map((a, i) => (
            <div className="row" key={a.name} style={{ gap: 10, alignItems: "center" }}>
              {shotUrls[i]
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={shotUrls[i]!} alt={a.name} style={{ width: 64, height: 64, objectFit: "cover", borderRadius: 10 }} />
                : <span className="tiny" style={{ width: 64, height: 64, display: "grid", placeItems: "center", border: "1px dashed var(--line)", borderRadius: 10 }}>{i + 1}</span>}
              <div className="grow">
                <b>{a.name}</b><span className="tiny">（必拍）</span>
                <div className="tiny muted">{a.tip}</div>
              </div>
              <div className="stack" style={{ gap: 4 }}>
                <label className="btn small">
                  {shots[i] ? "重拍" : "拍照"}
                  <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => { setShot(i, e.target.files?.[0]); e.target.value = ""; }} />
                </label>
                <label className="btn small">
                  相簿
                  <input type="file" accept="image/*" hidden onChange={(e) => { setShot(i, e.target.files?.[0]); e.target.value = ""; }} />
                </label>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="stack">
          <p className="small">從<b>牠的側面開始錄</b>，慢慢繞牠走一圈（大約 15～30 秒），鏡頭一直對著牠。錄完我們會在你的手機上挑出幾張畫面，<b>影片本身不會上傳</b>。</p>
          <div className="row" style={{ gap: 8 }}>
            {/* android/allowCamera：Android 14 以後只寫 video/* 不會出現錄影選項 */}
            <label className="btn">
              {frames.length ? "重新錄" : "開始錄影"}
              <input type="file" accept="video/*,android/allowCamera" capture="environment" hidden onChange={(e) => { readVideo(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
            <label className="btn">
              從相簿選影片
              <input type="file" accept="video/*" hidden onChange={(e) => { readVideo(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
          </div>
          {inLine && <p className="tiny">在 LINE 裡選不到影片的話，可以先用手機相機錄好，再<a href={`${typeof location !== "undefined" ? location.pathname : ""}?openExternalBrowser=1`}>用手機瀏覽器打開這一頁</a>（用 LINE 帳號登入）從相簿選；或改用「照著指示拍照」。</p>}
          {reading && <p className="small muted">正在從影片挑畫面…</p>}
          {frames.length > 0 && (
            <>
              <p className="tiny">點畫面可以選或取消，<b>要選滿 {KEEPSAKE_MAX} 張</b>，數字是點的順序。<b>1 號要是側面全身</b>，3D 的身形照它做；不對的話按「全部取消」，先點側面那張。每一張牠都要站著。</p>
              <button type="button" className="btn small" style={{ justifySelf: "start" }} onClick={() => setPicked([])}>全部取消</button>
              <div className="photo-grid">
                {frameUrls.map((u, i) => u && (
                  <button key={u} type="button" onClick={() => toggle(i)}
                    style={{ position: "relative", padding: 0, border: "none", background: "none", opacity: picked.includes(i) ? 1 : 0.35 }} aria-pressed={picked.includes(i)}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={u} alt={`畫面 ${i + 1}`} className={picked[0] === i ? "first" : ""} />
                    {picked.includes(i) && <span className="badge" style={{ position: "absolute", top: 4, left: 4 }}>{picked.indexOf(i) + 1}</span>}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {error && <p className="error-box">{error}</p>}
      {problems.length > 0 && (
        <div className="notice stack" style={{ gap: 6 }}>
          <b>有 {problems.length} 張要重拍</b>
          {problems.map((p) => <span className="small" key={p.label}><b>{p.label}</b>：{p.text}</span>)}
          <span className="tiny">每一張牠都要站著，3D 才拼得起來。重拍這幾張後再送出。</span>
        </div>
      )}
      <button className="btn primary" disabled={pending || chosen.length < KEEPSAKE_MAX} onClick={() => submit()}>
        {pending ? "檢查照片、上傳中…"
          : chosen.length === KEEPSAKE_MAX ? `用這 ${KEEPSAKE_MAX} 張留下${name}的 3D`
          : mode === "photo" ? `還差 ${missing.length} 張：${missing.join("、")}`
          : `還要再選 ${KEEPSAKE_MAX - picked.length} 張畫面`}
      </button>
      <p className="tiny">照片會送到我們的 3D 工作站，通常幾分鐘到幾小時內完成，做好用 LINE 通知你。照片只用來做牠的 3D，可以隨時連同毛孩資料一起刪除。重拍會取代舊的那一份。</p>
    </div>
  );
}
