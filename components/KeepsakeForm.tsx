"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { checkShapePhotoAction, classifyKeepsakePhotoAction, createKeepsakeAction, pickSidePhotoAction } from "@/app/actions";
import { shrinkImage } from "@/lib/clientImage";
import { KEEPSAKE_MAX, PICK_MAX } from "@/lib/constants";
import { DrawnSide, withDrawn, type DrawChoice } from "@/components/DrawnSide";
import { VIEWS, reviewAngles, sideCandidates, viewOf, withView, type Slot, type View } from "@/lib/keepsakeAngles";

/**
 * 3D 的身形照一張「站著的側面全身照」做，這張是唯一必要的；其他角度可以補，不拍也能送出。
 * 飼主不用照順序拍：隨便上傳，AI 判斷每張是哪個角度，挑最正、最完整的側面排第一張，飼主也可以自己換。
 */
const HOW = [
  { name: "側面（必要）", tip: "蹲低到和牠一樣高，從正旁邊拍，頭、四隻腳和尾巴都要在畫面裡。3D 的身形照這張做，最重要" },
  { name: "另一邊的側面", tip: "走到牠的另一邊，用一樣的方式再拍一張" },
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
    const picked = Array.from(list ?? []).slice(0, PICK_MAX - shots.length);
    const added = await Promise.all(picked.map(async (f) => ({ id: ++shotId, file: await shrinkImage(f), check: undefined as Slot })));
    setShots((cur) => [...cur, ...added].slice(0, PICK_MAX));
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
  /** AI 認錯角度時，飼主自己改。 */
  const setView = (id: number, v: View) => setShots((cur) => cur.map((x) => (x.id === id && x.check ? { ...x, check: withView(x.check, v) } : x)));
  const [leadId, setLeadId] = useState(-1);
  // 幾張一樣完整的側面照，交給 AI 放在一起比，挑拍得最正的；飼主自己點過就以飼主為準
  const checks = shots.map((x) => x.check);
  const judging = checks.some((c) => c === undefined);
  const candIds = judging ? [] : sideCandidates(checks).map((i) => shots[i].id);
  const candKey = candIds.join(",");
  const [aiPick, setAiPick] = useState<{ key: string; id: number; low: boolean | null } | null>(null);
  useEffect(() => {
    if (!candKey || aiPick?.key === candKey) return;
    const ids = candKey.split(",").map(Number);
    let live = true;
    const form = new FormData();
    for (const id of ids) form.append("photos", shots.find((x) => x.id === id)!.file);
    const done = (best: number, low: boolean | null) => live && setAiPick({ key: candKey, id: ids[best] ?? ids[0], low });
    pickSidePhotoAction(form).then((r) => (r.ok && r.data ? done(r.data.best, r.data.low) : done(0, null)), () => done(0, null));
    return () => { live = false; };
    // shots 只用來找檔案；照片換了 candKey 就會變
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candKey]);
  const picking = Boolean(candKey) && aiPick?.key !== candKey;
  const preferId = shots.some((x) => x.id === leadId) ? leadId : aiPick?.key === candKey ? aiPick.id : -1;
  const review = reviewAngles(checks, shots.findIndex((x) => x.id === preferId));
  const lowWarn = review.hasSide && !shots.some((x) => x.id === leadId) && aiPick?.key === candKey && aiPick.low === false;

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
  // 照片模式：有一張可以用的側面照就能送；影片模式：要挑滿六張，送出前再檢查
  const videoChosen = picked.length === KEEPSAKE_MAX ? picked.map((i) => frames[i]) : [];
  // 換照片或換做 3D 的那張，AI 畫的圖就要重畫
  const sendKey = review.order.map((i) => shots[i].id).join(",");
  const sendFiles = review.order.map((i) => shots[i].file);
  const [draw, setDraw] = useState<{ key: string; choice: DrawChoice }>({ key: "", choice: null });
  const choice = draw.key === sendKey ? draw.choice : null;
  const canSubmit = mode === "photo" ? review.ready && !picking && Boolean(choice) : videoChosen.length === KEEPSAKE_MAX;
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
    let sides = 1;
    let views = 0;
    if (mode === "photo") ({ files, sides, views } = withDrawn(sendFiles, review.sides, choice, KEEPSAKE_MAX));
    else {
      files = videoChosen;
      const bad = await checkFrames(files);
      if (bad.length) { setProblems(bad); return; }
    }
    const form = new FormData();
    form.set("petId", petId);
    for (const f of files) form.append("photos", f);
    form.set("sides", String(sides));
    if (views) form.set("views", String(views));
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
        <li><b>最重要的是一張側面全身照</b>：蹲低到和牠一樣高、從正旁邊拍，牠要站著。3D 的身形照這張做。</li>
        <li>有空的話再補其他角度，每張牠都要站著。可以一次選很多張（最多 {PICK_MAX} 張），不用照順序：AI 會自己分辨角度，挑最好的 {KEEPSAKE_MAX} 張送出。</li>
        <li><b>站在平坦的地板上拍</b>，腳掌要看得到。草地或地毯會把腳蓋住，做出來的腳就會缺一塊。</li>
        <li>光線充足、背景單純，黑色或深色的毛更需要亮一點。</li>
      </ul>

      {mode === "photo" ? (
        <div className="stack">
          <details className="small">
            <summary>可以拍哪些角度？</summary>
            <ul className="points tiny" style={{ marginTop: 6 }}>
              {HOW.map((h) => <li key={h.name}><b>{h.name}</b>：{h.tip}</li>)}
            </ul>
          </details>
          {shots.length > 0 && (
            <div className="photo-grid three">
              {shots.map((x, i) => {
                const extra = review.ready && !review.problems[i] && x.check !== undefined && !review.order.includes(i);
                const label = x.check === undefined ? "判斷中…" : x.check === null ? "無法判斷" : review.problems[i] ? "不送出" : viewOf(x.check);
                const view = x.check ? viewOf(x.check) : null;
                return (
                  <div key={x.id} style={{ position: "relative" }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {shotUrls[i] && <img src={shotUrls[i]!} alt={label} className={review.order[0] === i && review.hasSide ? "first" : ""} />}
                    <span className={`badge ${review.problems[i] ? "bad" : x.check ? "good" : "muted"}`} style={{ position: "absolute", top: 4, left: 4, padding: "1px 7px" }}>{i + 1}{review.problems[i] || !x.check ? ` ${label}` : ""}</span>
                    <button type="button" className="btn small" style={{ position: "absolute", top: 4, right: 4, padding: "0 7px" }} aria-label="移除這張" onClick={() => removeShot(x.id)}>×</button>
                    {x.check?.animal && x.check.standing && view && (
                      <select className="angle-pick" aria-label={`第 ${i + 1} 張是哪個角度`} value={(VIEWS as readonly string[]).includes(view) ? view : ""} onChange={(e) => setView(x.id, e.target.value as View)}>
                        {!(VIEWS as readonly string[]).includes(view) && <option value="" disabled>{view === "側面" ? "側面（選左右）" : "選角度"}</option>}
                        {VIEWS.map((v) => <option key={v} value={v}>{v}</option>)}
                      </select>
                    )}
                    {review.order[0] === i && review.hasSide && <span className="badge good lead-tag">★ 做 3D 用</span>}
                    {extra && <span className="tiny lead-tag">太多張，不送</span>}
                    {x.check?.angle === "側面" && !review.problems[i] && review.order[0] !== i && (
                      <button type="button" className="btn small lead-pick" onClick={() => setLeadId(x.id)}>改用這張</button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {shots.some((x) => x.check?.animal && x.check.standing) && <p className="tiny">AI 認錯角度的話，直接在照片下面改就好。</p>}
          {shots.some((_, i) => review.problems[i]) && (
            <div className="notice stack" style={{ gap: 6 }}>
              <b>有 {review.problems.filter(Boolean).length} 張不會送出</b>
              {shots.map((x, i) => review.problems[i] && <span className="small" key={x.id}>第 {i + 1} 張：{review.problems[i]}</span>)}
              <span className="tiny">不影響其他照片，可以按 × 移除。</span>
            </div>
          )}
          <p className="small">
            {shots.length === 0 ? "還沒有照片。先拍一張站著的側面全身照。"
              : review.pending ? `AI 正在判斷 ${review.pending} 張照片的角度…`
              : picking ? "AI 正在比較側面照，挑最適合做 3D 的那張…"
              : !review.hasSide ? "還沒有可以用的側面照：請拍一張牠站著、從旁邊拍到全身的照片。"
              : `可以送出了。標著「★ 做 3D 用」的照片決定牠的身形，想換的話點其他側面照下面的「改用這張」。${review.missing.length ? `想更完整可以再補：${review.missing.join("、")}（不補也可以）。` : ""}`}
          </p>
          {review.ready && !picking && (review.tip || lowWarn) && <p className="notice small">{review.tip || "這幾張側面照都是從高處往下拍的，做出來的身形可能會變短、變胖。蹲低到和牠一樣高、從正旁邊再拍一張會更像牠。"}也可以就這樣送出。</p>}
          {shots.length < PICK_MAX && (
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
          {review.ready && !picking && <DrawnSide key={sendKey} petId={petId} name={name} photos={sendFiles} onChoice={(c) => setDraw({ key: sendKey, choice: c })} />}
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

      {error && <p className="error-box" role="alert">{error}</p>}
      {problems.length > 0 && (
        <div className="notice stack" style={{ gap: 6 }}>
          <b>有 {problems.length} 張要重拍</b>
          {problems.map((p) => <span className="small" key={p.label}><b>{p.label}</b>：{p.text}</span>)}
          <span className="tiny">每一張牠都要站著，3D 才拼得起來。重拍這幾張後再送出。</span>
        </div>
      )}
      <button className="btn primary" disabled={pending || !canSubmit} onClick={() => submit()}>
        {pending ? "上傳中…"
          : canSubmit ? (mode === "photo" && choice?.use === "drawn" ? `用 AI 畫的四個角度留下${name}的 3D` : `用這 ${mode === "photo" ? review.order.length : KEEPSAKE_MAX} 張留下${name}的 3D`)
          : mode === "photo" ? (review.pending || picking ? "AI 判斷中…" : review.ready ? "先選要不要用 AI 畫的圖" : "還要一張站著的側面全身照")
          : `還要再選 ${KEEPSAKE_MAX - picked.length} 張畫面`}
      </button>
      <p className="tiny">照片會送到我們的 3D 工作站，通常幾分鐘到幾小時內完成，做好用 LINE 通知你。照片只用來做牠的 3D，可以隨時連同毛孩資料一起刪除。重拍會取代舊的那一份。</p>
    </div>
  );
}
