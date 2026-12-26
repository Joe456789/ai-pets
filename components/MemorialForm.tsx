"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { classifyKeepsakePhotoAction, createMemorialAction, pickSidePhotoAction } from "@/app/actions";
import { DrawnSide, withDrawn, type DrawChoice } from "@/components/DrawnSide";
import { ShapeWarning, useShapeCheck } from "@/components/ShapeWarning";
import { shrinkImage } from "@/lib/clientImage";
import { KEEPSAKE_MAX, PICK_MAX } from "@/lib/constants";
import { memorialOrder, sideCandidates, type AngleCheck, type Slot } from "@/lib/keepsakeAngles";

type Shot = { id: number; file: File; check: Slot };
let shotId = 0;

/** 照片下面的小標籤：讓飼主知道 AI 怎麼看這張。 */
function labelOf(c: Slot): string {
  if (c === undefined) return "判斷中…";
  if (c === null) return "";
  if (!c.animal) return "看不到牠，不送";
  if (!c.standing) return "沒站著";
  return c.angle === "其他" ? "" : c.angle;
}
const isSide = (c: AngleCheck | null | undefined) => Boolean(c?.animal && c.standing && c.angle === "側面");

type PetOpt = { id: string; name: string; alive?: boolean };

export function MemorialForm({ pets, initial, keeps = [] }: { pets: PetOpt[]; initial?: string; keeps?: string[] }) {
  const router = useRouter();
  const [petId, setPetId] = useState(initial ?? pets[0]?.id ?? "");
  const [shots, setShots] = useState<Shot[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);
  const [leadId, setLeadId] = useState(-1);
  const [memories, setMemories] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const [useKeep, setUseKeep] = useState(true);
  const fromKeep = useKeep && keeps.includes(petId);
  // 選到還在世的毛孩：建立紀念會把牠標成「已離開」，一定要先確認，避免按錯
  const chosen = pets.find((p) => p.id === petId);
  const [goneFor, setGoneFor] = useState("");
  const needConfirm = Boolean(chosen?.alive) && goneFor !== petId;

  const files = shots.map((x) => x.file);
  useEffect(() => {
    const urls = files.map((f) => URL.createObjectURL(f));
    setPreviews(urls);
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shots.map((x) => x.id).join(",")]);

  /** 加入照片：先縮小，再讓 AI 看每張是什麼角度、是不是站著（每張各自判斷，好了就顯示）。 */
  const add = async (list: FileList | null) => {
    // 先複製出來：清空 input 時 FileList 也會跟著變空
    const picked = Array.from(list ?? []).slice(0, PICK_MAX - shots.length);
    const added = await Promise.all(picked.map(async (f) => ({ id: ++shotId, file: await shrinkImage(f), check: undefined as Slot })));
    setShots((cur) => [...cur, ...added].slice(0, PICK_MAX));
    for (const s of added) {
      const form = new FormData();
      form.set("photo", s.file);
      const set = (check: Slot) => setShots((cur) => cur.map((x) => (x.id === s.id ? { ...x, check } : x)));
      classifyKeepsakePhotoAction(form).then((r) => set(r.ok ? r.data : null), () => set(null));
    }
  };
  const remove = (id: number) => setShots((cur) => cur.filter((x) => x.id !== id));

  // 幾張一樣完整的站著側面照，交給 AI 放在一起比，挑拍得最正的；飼主自己點過就以飼主為準
  const checks = shots.map((x) => x.check);
  const judging = checks.filter((c) => c === undefined).length;
  const candIds = judging ? [] : sideCandidates(checks).map((i) => shots[i].id);
  const candKey = candIds.join(",");
  const [aiPick, setAiPick] = useState<{ key: string; id: number } | null>(null);
  useEffect(() => {
    if (!candKey || aiPick?.key === candKey) return;
    const ids = candKey.split(",").map(Number);
    if (ids.length === 1) { setAiPick({ key: candKey, id: ids[0] }); return; }
    let live = true;
    const form = new FormData();
    for (const id of ids) form.append("photos", shots.find((x) => x.id === id)!.file);
    const done = (best: number) => live && setAiPick({ key: candKey, id: ids[best] ?? ids[0] });
    pickSidePhotoAction(form).then((r) => done(r.ok && r.data ? r.data.best : 0), () => done(0));
    return () => { live = false; };
    // shots 只用來找檔案；照片換了 candKey 就會變
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candKey]);
  const picking = Boolean(candKey) && aiPick?.key !== candKey;
  const preferId = shots.some((x) => x.id === leadId) ? leadId : aiPick?.key === candKey ? aiPick.id : -1;
  const plan = memorialOrder(checks, shots.findIndex((x) => x.id === preferId));
  const lead = plan.order[0] ?? -1;
  const busy = judging > 0 || picking;
  const noSide = !busy && shots.length > 0 && !shots.some((x) => isSide(x.check));

  // 換照片或換做 3D 的那張，AI 畫的圖就要重畫
  const sendKey = `${petId}|${plan.order.map((i) => shots[i].id).join(",")}`;
  const [draw, setDraw] = useState<{ key: string; choice: DrawChoice }>({ key: "", choice: null });
  const choice = draw.key === sendKey ? draw.choice : null;
  const sendFiles = plan.order.map((i) => shots[i].file);

  const shape = useShapeCheck();
  const { reset } = shape;
  useEffect(() => reset(), [lead, files.length, reset]);
  const submit = (force = false) => start(async () => {
    setError("");
    const form = new FormData();
    form.set("petId", petId);
    form.set("memories", memories);
    if (chosen?.alive) form.set("confirmPassed", "1");
    if (fromKeep) form.set("fromKeepsake", "1");
    else {
      const send = withDrawn(sendFiles, plan.sides, choice, KEEPSAKE_MAX);
      // AI 畫的是標準四視圖，不用再檢查拍得正不正
      if (!send.views && !(await shape.check(send.files[0], force))) return;
      for (const f of send.files) form.append("photos", f);
      form.set("sides", String(send.sides));
      if (send.views) form.set("views", String(send.views));
    }
    const r = await createMemorialAction(form);
    if (!r.ok) { setError(r.error); return; }
    router.push(`/memorial/${r.data}`);
  });

  return (
    <div className="card stack">
      <label className="field">為哪一隻建立紀念
        <select value={petId} onChange={(e) => setPetId(e.target.value)}>{pets.map((p) => <option key={p.id} value={p.id}>{p.name}{p.alive ? "（在世）" : ""}</option>)}</select>
      </label>

      {chosen?.alive && (
        <div className="notice stack" style={{ gap: 8 }}>
          <span>{chosen.name}還在身邊嗎？建立紀念會把{chosen.name}標成「已離開」，照顧日曆和還沒送出的提醒都會取消。</span>
          <span>牠還在的話，請改用「幫牠留下 3D」：一樣可以轉著看、打開鏡頭陪你，不會改動任何資料。</span>
          <div className="row" style={{ gap: 8 }}><a className="btn small primary" href={`/pets/${chosen.id}/keep`}>幫{chosen.name}留下 3D</a></div>
          <label className="check"><input type="checkbox" checked={goneFor === petId} onChange={(e) => setGoneFor(e.target.checked ? petId : "")} />{chosen.name}已經離開了，我要為牠建立紀念</label>
        </div>
      )}

      {keeps.includes(petId) && (
        <div className="field">
          <span>牠還在時留下的 3D</span>
          <label className="row" style={{ gap: 8 }}><input type="radio" checked={useKeep} onChange={() => setUseKeep(true)} />直接用那一份（不用再找照片）</label>
          <label className="row" style={{ gap: 8 }}><input type="radio" checked={!useKeep} onChange={() => setUseKeep(false)} />改用其他照片重新做</label>
        </div>
      )}

      {!fromKeep && <div className="field">
        <span>照片（最多 {PICK_MAX} 張，可以一次多選）</span>
        <p className="tiny">把手機裡牠的照片挑幾張放進來就好，<b>不用排順序</b>：AI 會看每張是什麼角度，從<b>站著、看得到全身的側面照</b>裡挑一張決定 3D 的身形（標著「★ 做 3D 用」），其他的用來補臉和毛色。最多送出 {KEEPSAKE_MAX} 張。</p>
        <ul className="points tiny photo-tips">
          <li><b>四隻腳分開、看得到腳掌</b>：腳黏在一起的照片，做出來跑跳時腳會變形。</li>
          <li>鏡頭和牠差不多高，不要從上往下拍。</li>
          <li>站著的照片，做出來才會走、會跑；坐著或趴著的，會做成牠休息的樣子。</li>
          <li>不要被人抱著，背景越單純越好。</li>
          <li>照片清楚、光線夠，毛色才會像。</li>
        </ul>
        {shots.length > 0 && (
          <div className="photo-grid three">
            {shots.map((x, i) => {
              const label = labelOf(x.check);
              const rank = plan.order.indexOf(i);
              return (
                <div key={x.id} style={{ position: "relative" }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {previews[i] && <img src={previews[i]} alt={`第 ${i + 1} 張`} className={i === lead && !busy ? "first" : ""} style={x.check?.animal === false || (!busy && rank < 0) ? { opacity: 0.45 } : undefined} />}
                  <span className={`badge ${x.check?.animal === false ? "bad" : x.check ? "good" : "muted"}`} style={{ position: "absolute", top: 4, left: 4, padding: "1px 7px" }}>{i + 1}{label ? ` ${label}` : ""}</span>
                  <button type="button" className="btn small" style={{ position: "absolute", top: 4, right: 4, padding: "0 7px" }} aria-label="移除這張" onClick={() => remove(x.id)}>×</button>
                  {i === lead && !busy && <span className="badge good lead-tag">★ 做 3D 用</span>}
                  {i !== lead && !busy && rank >= 0 && <button type="button" className="btn small lead-pick" onClick={() => setLeadId(x.id)}>改用這張</button>}
                  {!busy && rank < 0 && x.check?.animal !== false && <span className="tiny lead-tag">太多張，不送</span>}
                </div>
              );
            })}
          </div>
        )}
        {shots.length > 0 && (
          <p className="small">
            {judging ? `AI 正在看 ${judging} 張照片…`
              : picking ? "AI 正在比較側面照，挑最適合做 3D 的那張…"
              : `會送出 ${plan.order.length} 張。標著「★ 做 3D 用」的那張決定牠的身形，想換的話點其他照片下面的「改用這張」。`}
          </p>
        )}
        {noSide && <p className="notice small">這幾張裡沒有牠站著、從旁邊拍到全身的照片，做出來可能不太像，或會做成休息的樣子。手機裡有的話可以再加一張；沒有的話也可以就這樣送出。</p>}
        {shots.length < PICK_MAX && <label className="btn" style={{ justifySelf: "start" }}>
          {shots.length ? "再加照片" : "從相簿選照片（可多選）"}
          <input type="file" accept="image/*" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
        </label>}
        {shots.length > 0 && <button className="btn small" style={{ justifySelf: "start" }} onClick={() => { setShots([]); setLeadId(-1); }}>清除照片</button>}
      </div>}

      <label className="field">想留下的回憶（選填）
        <textarea value={memories} maxLength={1200} onChange={(e) => setMemories(e.target.value)} placeholder="牠最喜歡做什麼？你們之間有什麼小習慣？AI 可以依這些替牠寫一段紀念文，你確認後才會顯示。" />
      </label>

      {error && <p className="error-box" role="alert">{error}</p>}
      {!fromKeep && !busy && plan.order.length > 0 && (
        <DrawnSide key={sendKey} petId={petId} name={pets.find((p) => p.id === petId)?.name ?? "牠"} photos={sendFiles} onChoice={(c) => setDraw({ key: sendKey, choice: c })} />
      )}
      {!fromKeep && <ShapeWarning text={shape.warning} busy={pending} onAccept={() => { shape.accept(); submit(true); }} />}
      <button className="btn primary" disabled={pending || needConfirm || (!fromKeep && (!plan.order.length || busy || !choice)) || !petId} onClick={() => submit()}>{pending ? "檢查照片、上傳中…" : fromKeep ? "建立紀念" : busy ? "AI 正在看照片…" : !choice ? "先選要不要用 AI 畫的圖" : "開始製作 3D 紀念"}</button>
      {!fromKeep && <p className="tiny">照片會送到我們的 3D 工作站重建模型，通常幾分鐘到幾小時內完成，完成後用 LINE 通知你。照片只用來做這個紀念。</p>}
    </div>
  );
}
