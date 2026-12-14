"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { checkShapePhotoAction, classifyKeepsakePhotoAction, createKeepsakeAction } from "@/app/actions";
import { shrinkImage } from "@/lib/clientImage";
import { KEEPSAKE_MAX } from "@/lib/constants";
import { NEEDED, reviewAngles, type Slot } from "@/lib/keepsakeAngles";

/**
 * 六個角度全部要有，牠在每一張都要站著（坐著的話，從上面或下面看就像躺著，拼不起來）。
 * 飼主不用照順序拍：隨便上傳，AI 判斷每張是哪個角度，拍到全身的側面會自動排第一張（3D 的身形照它做）。
 */
const HOW = [
  { name: "側面（兩張）", tip: "左邊、右邊各一張，鏡頭和牠一樣高，頭、四隻腳和尾巴都要在畫面裡" },
  { name: "正面", tip: "蹲低到牠眼睛的高度，拍到臉和前腳" },
  { name: "背面", tip: "從後面拍，看得到屁股、後腳和尾巴" },
  { name: "上面", tip: "站高一點，從正上方往下拍到整個背" },
  { name: "下面", tip: "手機貼近地面往上拍，看得到肚子和四隻腳" },
];
type Problem = { label: string; text: string };
type Shot = { id: number; file: File; check: Slot };
let shotId = 0;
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
  const [shots, setShots] = useState<Shot[]>([]);
  const [frames, setFrames] = useState<File[]>([]);
  const [picked, setPicked] = useState<number[]>([]);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  // 只有照片換了才重算，否則每次畫面更新都是新陣列，預覽會一直重建（曾造成 Maximum update depth exceeded）
  const shotFiles = useMemo(() => shots.map((x) => x.file), [shots]);
  const shotUrls = usePreviews(shotFiles);
  const [inLine, setInLine] = useState(false);
  useEffect(() => setInLine(/ Line\//i.test(navigator.userAgent)), []);
  const frameUrls = usePreviews(frames);

  /** 加入照片：先縮小，再讓 AI 判斷角度和姿勢（每張各自判斷，好了就顯示）。 */
  const addShots = async (list: FileList | null) => {
    const picked = Array.from(list ?? []).slice(0, KEEPSAKE_MAX - shots.length);
    const added = await Promise.all(picked.map(async (f) => ({ id: ++shotId, file: await shrinkImage(f), check: undefined as Slot })));
    setShots((cur) => [...cur, ...added].slice(0, KEEPSAKE_MAX));
    for (const s of added) {
      const form = new FormData();
      form.set("photo", s.file);
      classifyKeepsakePhotoAction(form).then(
        (r) => setShots((cur) => cur.map((x) => (x.id === s.id ? { ...x, check: r.ok ? r.data : null } : x))),
        () => setShots((cur) => cur.map((x) => (x.id === s.id ? { ...x, check: null } : x))),
      );
    }
  };
  const removeShot = (id: number) => setShots((cur) => cur.filter((x) => x.id !== id));
  const review = reviewAngles(shots.map((x) => x.check));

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
  // 照片模式：六張都判斷好、角度齊全才能送；影片模式：要挑滿六張，送出前再檢查
  const videoChosen = picked.length === KEEPSAKE_MAX ? picked.map((i) => frames[i]) : [];
  const canSubmit = mode === "photo" ? review.ready : videoChosen.length === KEEPSAKE_MAX;
  useEffect(() => setProblems([]), [picked, mode]);

  /** 影片畫面：每張都讓 AI 看，第一張要是站著的側面全身，其他要是站著。檢查本身出錯時不擋人。 */
  const checkFrames = async (files: File[]) => {
    const found = await Promise.all(files.map(async (f, i) => {
      const form = new FormData();
      form.set("photo", f);
      if (i > 0) form.set("angle", "環繞影片的畫面");
      const r = await checkShapePhotoAction(form);
      return r.ok && !r.data.ok ? { label: `第 ${i + 1} 張畫面`, text: r.data.problem } : null;
    }));
    return found.filter((p): p is Problem => Boolean(p));
  };

  const submit = () => start(async () => {
    setError(""); setProblems([]);
    let files: File[];
    if (mode === "photo") files = review.order.map((i) => shots[i].file);
    else {
      files = videoChosen;
      const bad = await checkFrames(files);
      if (bad.length) { setProblems(bad); return; }
    }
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
        <button className={`btn small ${mode === "photo" ? "primary" : ""}`} onClick={() => setMode("photo")}>拍照片</button>
        <button className={`btn small ${mode === "video" ? "primary" : ""}`} onClick={() => setMode("video")}>錄一段影片</button>
      </div>

      <ul className="points tiny photo-tips">
        <li><b>要有六個角度，而且每一張牠都要站著</b>，不能坐、趴或躺。可以請家人拿零食讓牠站好不動。不用照順序，拍好一起選就可以，AI 會自己分辨角度。</li>
        <li>六張要在同一次拍完，姿勢一樣；牠換了姿勢或坐下來，就從頭再拍。</li>
        <li><b>站在平坦的地板上拍</b>，腳掌要看得到。草地或地毯會把腳蓋住，做出來的腳就會缺一塊。</li>
        <li>光線充足、背景單純，黑色或深色的毛更需要亮一點。</li>
      </ul>

      {mode === "photo" ? (
        <div className="stack">
          <details className="small">
            <summary>要拍哪六個角度？</summary>
            <ul className="points tiny" style={{ marginTop: 6 }}>
              {HOW.map((h) => <li key={h.name}><b>{h.name}</b>：{h.tip}</li>)}
            </ul>
          </details>
          {shots.length > 0 && (
            <div className="photo-grid">
              {shots.map((x, i) => {
                const label = x.check === undefined ? "判斷中…" : x.check === null ? "無法判斷" : review.problems[i] ? "要重拍" : x.check.angle;
                return (
                  <div key={x.id} style={{ position: "relative" }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {shotUrls[i] && <img src={shotUrls[i]!} alt={label} className={review.order[0] === i && review.ready ? "first" : ""} />}
                    <span className={`badge ${review.problems[i] ? "bad" : x.check ? "good" : "muted"}`} style={{ position: "absolute", top: 4, left: 4 }}>{label}</span>
                    <button type="button" className="btn small" style={{ position: "absolute", top: 4, right: 4, padding: "0 8px" }} aria-label="移除這張" onClick={() => removeShot(x.id)}>×</button>
                  </div>
                );
              })}
            </div>
          )}
          {shots.some((_, i) => review.problems[i]) && (
            <div className="notice stack" style={{ gap: 6 }}>
              <b>有 {review.problems.filter(Boolean).length} 張要重拍</b>
              {shots.map((x, i) => review.problems[i] && <span className="small" key={x.id}>第 {i + 1} 張：{review.problems[i]}</span>)}
              <span className="tiny">按照片右上角的 × 移除，再補拍一張。</span>
            </div>
          )}
          <p className="small">
            {shots.length === 0 ? `還沒有照片，需要：${NEEDED.map((n) => (n.count > 1 ? `${n.angle} ×${n.count}` : n.angle)).join("、")}`
              : review.pending ? `AI 正在判斷 ${review.pending} 張照片的角度…`
              : review.missing.length ? `還缺：${review.missing.join("、")}${shots.length >= KEEPSAKE_MAX ? "。先按 × 移除多出來的同角度照片，再補拍缺的角度。" : ""}`
              : review.ready ? "六個角度都有了，可以送出。" : `已選 ${shots.length} / ${KEEPSAKE_MAX} 張`}
          </p>
          {review.ready && review.tip && <p className="notice small">{review.tip}也可以就這樣送出。</p>}
          {shots.length < KEEPSAKE_MAX && (
            <div className="row" style={{ gap: 8 }}>
              <label className="btn">
                拍照
                <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => { addShots(e.target.files); e.target.value = ""; }} />
              </label>
              <label className="btn">
                從相簿選（可多選）
                <input type="file" accept="image/*" multiple hidden onChange={(e) => { addShots(e.target.files); e.target.value = ""; }} />
              </label>
            </div>
          )}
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
      <button className="btn primary" disabled={pending || !canSubmit} onClick={() => submit()}>
        {pending ? "上傳中…"
          : canSubmit ? `用這 ${KEEPSAKE_MAX} 張留下${name}的 3D`
          : mode === "photo" ? (shots.length < KEEPSAKE_MAX ? `還要 ${KEEPSAKE_MAX - shots.length} 張照片` : "先處理上面的照片")
          : `還要再選 ${KEEPSAKE_MAX - picked.length} 張畫面`}
      </button>
      <p className="tiny">照片會送到我們的 3D 工作站，通常幾分鐘到幾小時內完成，做好用 LINE 通知你。照片只用來做牠的 3D，可以隨時連同毛孩資料一起刪除。重拍會取代舊的那一份。</p>
    </div>
  );
}
