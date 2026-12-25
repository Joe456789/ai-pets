"use client";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { idleStep, jumpCurve, newAnim, setPosture, spinTurn, stepAnim, triggerAct, type PetAct, type Posture } from "@/lib/petAnim";
import { loadPetModel } from "@/lib/petModel";
import { silhouetteParts, type View } from "@/lib/silhouetteParts";
import { mergeSamples, REGION_ZH, REGIONS, type Region, type Sample } from "@/lib/furRegions";
import { addPatches, boxFur, dogMask, erode, whiteGain, palette, patchMasks, recolorPixels, regionMultipliers, regionWeights, templateRegionColors, type Palette, type PatchUniforms, type RGB } from "@/lib/petRecolor";
import { segmentPet } from "@/lib/petSegment";
import { BONES, restFrame, type Frame } from "@/lib/petSkeleton";

const hex = (c: RGB) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
const rgb = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
/** 換毛色的控制：載入模型後才有 */
/** tpl：模板貼圖自己的主色和白毛；set 把它們換成新的主色、白毛（模板沒有白毛時 white 用不到） */
/** regions：依部位上色（null 是關掉，回到整隻同一組顏色） */
type Fur = { tpl: Palette; set: (main: RGB, white: RGB) => void; patch: (sock: boolean, chest: boolean, color?: RGB) => void; regions: (c: Record<Region, RGB> | null) => void };
type FurParts = { pet: boolean; view: string; parts: { part: Region; box: number[] }[] };
const VIEW_ZH: Record<string, string> = { left: "左側", right: "右側", front: "正面", back: "背面", other: "其他角度" };
// 每個部位一個框的顏色
const REGION_COLOR = Object.fromEntries(REGIONS.map((r, i) => [r, `hsl(${(i * 360) / REGIONS.length} 85% 55%)`])) as Record<Region, string>;

// 每根骨頭一個顏色（除錯用，看蒙皮分得對不對）
const BONE_COLORS = BONES.map((_, i) => new THREE.Color().setHSL((i * 0.29) % 1, 0.75, i % 2 ? 0.45 : 0.6));

export function Pet3dLab() {
  const host = useRef<HTMLCanvasElement>(null);
  const ctl = useRef({ speed: 0, yaw: 0, look: null as number | null, act: null as PetAct | null });
  const [info, setInfo] = useState("載入中…");
  const fur = useRef<Fur | null>(null);
  const [color, setColor] = useState<string | null>(null);
  const [white, setWhite] = useState<string | null>(null);
  const [shots, setShots] = useState<{ thumb: string; note: string }[]>([]);
  const [regionHex, setRegionHex] = useState<{ r: Region; hex: string; found: boolean }[]>([]);
  const [sock, setSock] = useState(false);
  const [chest, setChest] = useState(false);
  const [furMsg, setFurMsg] = useState("");
  const [useSeg, setUseSeg] = useState(true);

  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ canvas: el, antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(720, 480, false);
    renderer.setClearColor(0xe8e2d4);
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(35, 720 / 480, 0.05, 50);
    cam.position.set(0, 0.7, 2.6);
    cam.lookAt(0, 0.45, 0);
    scene.add(new THREE.Mesh(new THREE.CircleGeometry(2, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xd8cfbd })));
    const group = new THREE.Group();
    scene.add(group);
    const anim = newAnim();
    let raf = 0;
    let disposed = false;
    let dispose = () => undefined as void;
    // 跟正式紀念頁一樣：左右拖曳轉動（放手會慢慢停）、點一下摸摸牠
    let yawVel = 0, dragging = false, lastX = 0, moved = 0, tapIdx = 0;
    const down = (e: PointerEvent) => { dragging = true; lastX = e.clientX; moved = 0; el.setPointerCapture(e.pointerId); (window as unknown as { __lab?: { play: () => void } }).__lab?.play(); };
    const move = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      lastX = e.clientX;
      moved += Math.abs(dx);
      yawVel = dx * 0.01;
      ctl.current.yaw += yawVel;
    };
    const up = () => {
      if (dragging && moved < 6) ctl.current.act = tapIdx++ % 2 ? "tilt" : "wag";
      dragging = false;
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    loadPetModel(`/models/${new URLSearchParams(location.search).get("f") ?? "afu-v3"}.glb`).then((m) => {
      if (disposed) return m.dispose();
      dispose = m.dispose;
      // 模型原點不一定在身體中間，先把身體中心移到原點，轉動才不會繞著旁邊轉
      const bb = m.mesh.geometry.boundingBox;
      if (bb) m.mesh.position.set(-(bb.min.x + bb.max.x) / 2, 0, -(bb.min.z + bb.max.z) / 2);
      group.add(m.mesh);
      const helper = new THREE.SkeletonHelper(m.mesh);
      helper.visible = false;
      scene.add(helper);
      const s = m.skel!;
      // 換毛色：把貼圖畫到畫布上，原本的像素留一份，每次都從原本的換，顏色才不會越換越偏
      const mat = m.mesh.material as THREE.MeshBasicMaterial;
      const map = mat.map;
      const im = map?.image as (CanvasImageSource & { width: number; height: number }) | undefined;
      if (map && im) {
        const cv = document.createElement("canvas");
        cv.width = im.width; cv.height = im.height;
        const g = cv.getContext("2d", { willReadFrequently: true })!;
        g.drawImage(im, 0, 0);
        const orig = g.getImageData(0, 0, cv.width, cv.height);
        const out = g.createImageData(cv.width, cv.height);
        const tpl = palette(orig.data, cv.width, cv.height);
        const u: PatchUniforms = { patchColor: { value: new THREE.Color("#f3eee4") }, sockOn: { value: 0 }, chestOn: { value: 0 }, furLum: { value: 0.5 } };
        const geo = m.mesh.geometry;
        addPatches(geo, mat, patchMasks(geo.getAttribute("position").array, geo.getAttribute("skinIndex").array, geo.getAttribute("skinWeight").array, s), u);
        // 每個點屬於哪些部位，以及模板貼圖上每個部位原本的顏色
        const uvA = geo.getAttribute("uv");
        const uvs = new Float32Array(uvA.count * 2);
        for (let i = 0; i < uvA.count; i++) { uvs[i * 2] = uvA.getX(i); uvs[i * 2 + 1] = uvA.getY(i); }
        const rw = regionWeights(geo.getAttribute("position").array, geo.getAttribute("skinIndex").array, geo.getAttribute("skinWeight").array, s);
        const tplR = templateRegionColors(uvs, rw, orig.data, cv.width, cv.height);
        const furLum = (c: RGB) => { const l = new THREE.Color(hex(c)); return 0.2126 * l.r + 0.7152 * l.g + 0.0722 * l.b; };
        u.furLum.value = furLum(tpl.main);
        fur.current = {
          tpl,
          set: (c, w) => {
            recolorPixels(orig.data, out.data, tpl.white ? [[tpl.main, c], [tpl.white, w]] : [[tpl.main, c]]);
            g.putImageData(out, 0, 0);
            map.image = cv;
            map.needsUpdate = true;
            u.furLum.value = furLum(c);
          },
          patch: (so, ch, c) => { u.sockOn.value = so ? 1 : 0; u.chestOn.value = ch ? 1 : 0; if (c) u.patchColor.value.set(hex(c)); },
          regions: (c) => {
            if (!c) { if (mat.vertexColors) { mat.vertexColors = false; mat.needsUpdate = true; } return; }
            // 貼圖回到原本的，再用頂點色把每個部位乘上「照片顏色 ÷ 模板顏色」
            g.putImageData(orig, 0, 0);
            map.image = cv;
            map.needsUpdate = true;
            u.sockOn.value = 0; u.chestOn.value = 0;
            geo.setAttribute("color", new THREE.BufferAttribute(regionMultipliers(rw, tplR, c), 3));
            mat.vertexColors = true;
            mat.needsUpdate = true;
          },
        };
        setColor(hex(tpl.main));
        setWhite(hex(tpl.white ?? [243, 238, 228]));
      }
      const v = (p: THREE.Vector3) => `(${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)})`;
      setInfo(`骨盆 ${v(s.rest[0])}・胸 ${v(s.rest[2])}・脖子 ${v(s.rest[3])}・頭 ${v(s.rest[4])}・頭原本朝 ${s.headYaw.toFixed(2)}・坐下骨盆高 ${s.sitY.toFixed(2)}・尾巴下垂 ${s.tailDroop.toFixed(2)}・`
        + s.legs.map((L, k) => `腿${k} 髖${v(L.hip)} 膝${v(L.knee)} 踝${v(L.ankle)} 掌${v(L.paw)}`).join("・"));
      let last = performance.now();
      let frozen = false;
      const draw = (yaw: number) => { group.rotation.y = yaw; renderer.render(scene, cam); };
      // 除錯：直接指定姿勢並畫一張，例如 __lab.pose({ sit: 1 }, 0)
      (window as unknown as { __lab: unknown }).__lab = {
        pose: (over: Partial<Frame>, yaw = 0) => { frozen = true; m.update({ ...restFrame(), ...over }); draw(yaw); },
        play: () => { frozen = false; last = performance.now(); },
        // 擺一個姿勢，量整隻最低點、最高點（身高為 1；最低點應該剛好在地板 0 附近，負的就是穿進地板）
        bounds: (over: Partial<Frame>) => {
          m.update({ ...restFrame(), ...over });
          scene.updateMatrixWorld(true);
          const mesh = m.mesh as THREE.SkinnedMesh, g = mesh.geometry, pos = g.getAttribute("position"), si = g.getAttribute("skinIndex"), sw = g.getAttribute("skinWeight"), v = new THREE.Vector3();
          // 每個點歸到權重最大的骨頭那一區：身體、頭頸、尾巴、前腳、後腳
          const part = (b: number) => (b <= 2 ? "body" : b <= 4 ? "head" : b <= 7 ? "tail" : b <= 13 ? "front" : "hind");
          const lo: Record<string, number> = {}, ys: Record<string, number[]> = {};
          let top = -Infinity;
          for (let i = 0; i < pos.count; i += 2) {
            v.fromBufferAttribute(pos, i); mesh.applyBoneTransform(i, v);
            let best = 0, bw = -1;
            for (let j = 0; j < 4; j++) { const w = sw.getComponent(i, j); if (w > bw) { bw = w; best = si.getComponent(i, j); } }
            (ys[part(best)] ??= []).push(v.y);
            top = Math.max(top, v.y);
          }
          // 每一區取第 1 低的百分位（毛的尖端不算）
          for (const k in ys) { const a = ys[k].sort((x, y) => x - y); lo[k] = +a[Math.floor(a.length * 0.01)].toFixed(3); }
          return { ...lo, top: +top.toFixed(2) };
        },
        // 擺一個姿勢、從某個角度截一張（e2e/pose_grid.py 用）
        snap: (over: Partial<Frame>, yaw = 0) => { frozen = true; m.update({ ...restFrame(), ...over }); draw(yaw); return el.toDataURL("image/jpeg", 0.85); },
        jumpAt: (t: number, yaw = 0) => { frozen = true; const j = jumpCurve(t); m.update({ ...restFrame(), lift: j.lift, crouch: j.crouch, rock: j.rock, tuck: j.tuck }); draw(yaw); },
        view: (z: number, y: number, lookY: number) => { cam.position.set(0, y, z); cam.lookAt(0, lookY, 0); },
        // 任意位置看任意一點，例如近看臉：__lab.look([0.9, 0.85, 0.9], [0.5, 0.75, 0], 20)
        look: (from: number[], at: number[], fov = 35) => { cam.position.fromArray(from); cam.lookAt(new THREE.Vector3().fromArray(at)); cam.fov = fov; cam.updateProjectionMatrix(); },
        bones: (on: boolean) => { helper.visible = on; },
        model: m,
        // 用固定的時間步長跑一段動作，每隔 every 秒截一張圖（看動作順不順、腳有沒有滑）。
        // script：在第幾秒改速度或觸發動作，例如 [{ t: 0, speed: 0.75 }, { t: 2, act: "sit" }]
        sim: (o: { script: { t: number; act?: PetAct; speed?: number; posture?: Posture; then?: Posture }[]; seconds: number; every?: number; yaw?: number; look?: number | null; seed?: number; idle?: boolean }) => {
          frozen = true;
          const rnd = Math.random;
          let seed = o.seed ?? 7;
          Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
          const a = newAnim();
          const shots: string[] = [];
          const dt = 1 / 60, every = Math.max(1, Math.round((o.every ?? 0.25) / dt));
          const script = [...o.script].sort((x, y) => x.t - y.t);
          const yaw = o.yaw ?? 0;
          let speed = 0, k = 0, turn = 0; // turn：轉圈時整隻轉了多少
          const lookAt = () => o.look ?? Math.atan2(Math.sin(-Math.PI / 2 - yaw - turn), Math.cos(-Math.PI / 2 - yaw - turn));
          try {
            for (let i = 0; i <= Math.round(o.seconds / dt); i++) {
              while (k < script.length && script[k].t <= i * dt + 1e-9) {
                const ev = script[k++];
                if (ev.speed !== undefined) speed = ev.speed;
                if (ev.posture) setPosture(a, ev.posture); if (ev.act) triggerAct(a, ev.act); if (ev.then) a.then = ev.then;
              }
              if (o.idle && !speed) idleStep(a, dt);
              const f = stepAnim(a, dt, { speed, look: lookAt(), restLook: s.headYaw });
              turn += spinTurn(a) * dt;
              if (i % every === 0) { m.update(f); draw(yaw + turn); shots.push(el.toDataURL("image/jpeg", 0.82)); }
            }
          } finally {
            Math.random = rnd;
          }
          return shots;
        },
        // 用顏色顯示每個點主要跟著哪根骨頭
        colors: (on: boolean, yaw = 0) => {
          const g = m.mesh.geometry;
          const idx = g.getAttribute("skinIndex"), w = g.getAttribute("skinWeight");
          const col = new Float32Array(idx.count * 3);
          for (let i = 0; i < idx.count; i++) {
            let r = 0, gg = 0, b = 0;
            for (let j = 0; j < 4; j++) {
              const c = BONE_COLORS[idx.getComponent(i, j)], k = w.getComponent(i, j);
              r += c.r * k; gg += c.g * k; b += c.b * k;
            }
            col.set([r, gg, b], i * 3);
          }
          g.setAttribute("color", new THREE.BufferAttribute(col, 3));
          const mat = m.mesh.material as THREE.MeshBasicMaterial;
          if (!("map" in mat.userData)) mat.userData.map = mat.map;
          mat.vertexColors = on;
          mat.map = on ? null : mat.userData.map;
          mat.needsUpdate = true;
          frozen = true;
          m.update(restFrame());
          draw(yaw);
        },
      };
      const tick = (now: number) => {
        if (disposed) return;
        raf = requestAnimationFrame(tick);
        if (frozen) return;
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        const c = ctl.current;
        if (!dragging) { yawVel *= Math.pow(0.04, dt); c.yaw += yawVel; }
        if (c.act) { triggerAct(anim, c.act); c.act = null; }
        m.update(stepAnim(anim, dt, { speed: c.speed, look: c.look ?? Math.atan2(Math.sin(-Math.PI / 2 - c.yaw), Math.cos(-Math.PI / 2 - c.yaw)), restLook: s.headYaw }));
        draw(c.yaw);
      };
      raf = requestAnimationFrame(tick);
    }).catch((e) => setInfo(`載入失敗：${e}`));
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      dispose();
      renderer.dispose();
    };
  }, []);

  const applyColors = (main: string, w = white!) => { setColor(main); setWhite(w); fur.current?.regions(null); setRegionHex([]); fur.current?.set(rgb(main), rgb(w)); };
  const applyColor = (h: string) => applyColors(h);
  const setPatches = (so: boolean, ch: boolean, c?: RGB) => { setSock(so); setChest(ch); fur.current?.patch(so, ch, c); };

  /** 一張照片：去背 → AI 框出看得到的部位 → 每個框只用動物的像素算顏色 */
  const analyze = async (file: File): Promise<{ thumb: string; note: string; samples: Sample[] }> => {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 768 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const g = c.getContext("2d")!;
    g.drawImage(bmp, 0, 0, c.width, c.height);
    const px = g.getImageData(0, 0, c.width, c.height).data;
    const raw = c.toDataURL("image/jpeg", 0.85);
    let seg: Uint8Array | null = null, how = "顏色去背";
    if (useSeg) {
      try { seg = await segmentPet(c); how = seg ? "MediaPipe 去背" : "MediaPipe 找不到貓狗，改用顏色去背"; } catch (e) { how = `MediaPipe 載入失敗（${e}）`; }
    }
    // 去背成功就把背景塗成灰色再送給 AI，AI 只看得到動物
    const send = document.createElement("canvas");
    send.width = c.width; send.height = c.height;
    const sd = new ImageData(new Uint8ClampedArray(px), c.width, c.height);
    if (seg) for (let i = 0; i < seg.length; i++) if (!seg[i]) sd.data.set([128, 128, 128], i * 4);
    send.getContext("2d")!.putImageData(sd, 0, 0);
    const blob = await new Promise<Blob>((r) => send.toBlob((b) => r(b!), "image/jpeg", 0.9));
    const fd = new FormData();
    fd.append("photo", blob, "pet.jpg");
    const res = await fetch("/api/dev/fur", { method: "POST", body: fd }).catch(() => null);
    const data = (await res?.json().catch(() => null)) as (FurParts & { error?: string }) | null;
    if (!res?.ok || !data || data.error) return { thumb: raw, note: `${how}・${data?.error ?? "連不到伺服器"}`, samples: [] };
    if (!data.pet || !data.parts.length) return { thumb: raw, note: `${how}・AI 認為照片裡沒有貓狗`, samples: [] };
    // 沒有 MediaPipe 的結果時：所有部位框起來的範圍當作整隻，裡面的背景依照片四周的顏色去掉
    const all = data.parts.reduce((u, p) => [Math.min(u[0], p.box[0]), Math.min(u[1], p.box[1]), Math.max(u[2], p.box[2]), Math.max(u[3], p.box[3])], [1000, 1000, 0, 0]);
    const mask = erode(seg ?? dogMask(px, c.width, c.height, all), c.width, c.height);
    // 白毛當白色基準，修正照片的亮度和偏色
    const gain = whiteGain(palette(px, c.width, c.height, mask).white);
    // 有去背剪影時，部位的框用剪影切（AI 只提供朝向和頭的框）；切不了才用 AI 自己畫的框
    const cut = seg ? silhouetteParts(seg, c.width, c.height, data.view as View, data.parts.find((p) => p.part === "head")?.box) : null;
    const parts = cut ?? data.parts;
    const samples: Sample[] = [];
    for (const p of parts) {
      const sm = boxFur(px, c.width, c.height, p.box, mask);
      if (sm) samples.push({ region: p.part, n: sm.n, color: sm.color.map((v, k) => Math.min(255, Math.round(v * gain[k]))) as RGB });
    }
    // 縮圖：背景調暗，畫出每個部位的框和名稱
    const shown = g.getImageData(0, 0, c.width, c.height);
    for (let i = 0; i < mask.length; i++) if (!mask[i]) for (let j = 0; j < 3; j++) shown.data[i * 4 + j] = shown.data[i * 4 + j] * 0.25 + 40;
    g.putImageData(shown, 0, 0);
    g.lineWidth = Math.max(2, c.width / 250);
    g.font = `${Math.max(12, c.width / 40)}px sans-serif`;
    for (const p of parts) {
      const [y0, x0, y1, x1] = p.box.map((v, i) => (v / 1000) * (i % 2 ? c.width : c.height));
      g.strokeStyle = g.fillStyle = REGION_COLOR[p.part];
      g.strokeRect(x0, y0, x1 - x0, y1 - y0);
      g.fillText(REGION_ZH[p.part], x0 + 3, y0 + Math.max(12, c.width / 40));
    }
    return { thumb: c.toDataURL("image/jpeg", 0.8), note: `${how}・${VIEW_ZH[data.view] ?? data.view}・${cut ? "剪影切框" : "AI 畫框"} ${parts.length} 個部位`, samples };
  };

  // 多張照片一起分析（最多 6 張），同一個部位在幾張照片裡都有，就依點數平均
  const onPhotos = async (list: FileList | null) => {
    const files = [...(list ?? [])].slice(0, 6);
    if (!files.length) return;
    setFurMsg(`分析 ${files.length} 張照片中…`);
    setShots([]);
    const results = await Promise.all(files.map((f) => analyze(f).catch((e) => ({ thumb: "", note: `失敗：${e}`, samples: [] as Sample[] }))));
    setShots(results.map(({ thumb, note }) => ({ thumb, note })));
    const merged = mergeSamples(results.flatMap((r) => r.samples));
    if (!merged) return setFurMsg("沒有任何部位算得出顏色，請換照片再試");
    fur.current?.regions(merged.colors);
    setRegionHex(REGIONS.map((r) => ({ r, hex: hex(merged.colors[r]), found: merged.found.has(r) })));
    setFurMsg(`依部位上色：${merged.found.size} 個部位有拍到，其他 ${REGIONS.length - merged.found.size} 個借隔壁部位的顏色`);
  };

  // 按任何按鈕都解除 __lab.pose 的凍結，畫面才會動
  const b = (label: string, f: () => void) => (
    <button className="btn small" onClick={() => { f(); (window as unknown as { __lab?: { play: () => void } }).__lab?.play(); }}>{label}</button>
  );
  return (
    <div style={{ padding: 16 }}>
      <canvas ref={host} style={{ width: "100%", maxWidth: 720, aspectRatio: "3 / 2", borderRadius: 10, touchAction: "pan-y", cursor: "grab" }} />
      <p className="muted small">左右拖曳轉動・點一下摸摸牠</p>
      {color && (
        <div className="row" style={{ gap: 10, flexWrap: "wrap", alignItems: "center", margin: "8px 0" }}>
          <label className="btn small" style={{ cursor: "pointer" }}>
            上傳毛孩照片（可選多張）
            <input type="file" accept="image/*" multiple hidden onChange={(e) => { onPhotos(e.target.files); e.target.value = ""; }} />
          </label>
          <label className="small">主色 <input type="color" value={color} onChange={(e) => applyColor(e.target.value)} /></label>
          {fur.current?.tpl.white && <label className="small">白毛 <input type="color" value={white ?? "#f3eee4"} onChange={(e) => applyColors(color, e.target.value)} /></label>}
          {b("原本", () => applyColors(hex(fur.current!.tpl.main), hex(fur.current!.tpl.white ?? [243, 238, 228])))}
          {b("黃", () => applyColor("#d9b47a"))}
          {b("黑", () => applyColor("#2a2522"))}
          {b("巧克力", () => applyColor("#5e3b26"))}
          <label className="small"><input type="checkbox" checked={useSeg} onChange={(e) => setUseSeg(e.target.checked)} /> 先用 MediaPipe 去背</label>
          <label className="small"><input type="checkbox" checked={sock} onChange={(e) => setPatches(e.target.checked, chest)} /> 白襪子</label>
          <label className="small"><input type="checkbox" checked={chest} onChange={(e) => setPatches(sock, e.target.checked)} /> 白胸口</label>
        </div>
      )}
      {furMsg && <p className="small">{furMsg}</p>}
      {shots.length > 0 && (
        <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-start" }}>
          {shots.map((sh, i) => (
            <figure key={i} style={{ margin: 0, width: 200 }}>
              {sh.thumb && <img src={sh.thumb} alt={`第 ${i + 1} 張：暗掉的是背景，框是 AI 標的部位`} style={{ width: "100%", borderRadius: 6 }} />}
              <figcaption className="muted small">{sh.note}</figcaption>
            </figure>
          ))}
        </div>
      )}
      {regionHex.length > 0 && (
        <div className="row" style={{ gap: 6, flexWrap: "wrap", margin: "6px 0" }}>
          {regionHex.map(({ r, hex: h, found }) => (
            <span key={r} className="small" style={{ display: "inline-flex", alignItems: "center", gap: 4, opacity: found ? 1 : 0.6 }}>
              <span style={{ width: 16, height: 16, borderRadius: 4, background: h, border: `2px solid ${REGION_COLOR[r]}` }} />
              {REGION_ZH[r]} {h}{found ? "" : "（借用）"}
            </span>
          ))}
        </div>
      )}
      <p className="muted small" id="rig-info">{info}</p>
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        {b("站著", () => { ctl.current.speed = 0; })}
        {b("走路", () => { ctl.current.speed = 0.75; })}
        {b("小跑", () => { ctl.current.speed = 2.2; })}
        {b("奔跑", () => { ctl.current.speed = 4.5; })}
        {b("往前跳", () => { ctl.current.act = "jump"; })}
        {b("坐下", () => { ctl.current.speed = 0; ctl.current.act = "sit"; })}
        {b("跳兩下", () => { ctl.current.act = "hop"; })}
        {b("開心搖尾", () => { ctl.current.act = "wag"; })}
        {b("歪頭", () => { ctl.current.act = "tilt"; })}
        {b("看前面", () => { ctl.current.look = 0; })}
        {b("看鏡頭", () => { ctl.current.look = null; })}
        {b("側面", () => { ctl.current.yaw = 0; })}
        {b("斜前", () => { ctl.current.yaw = -0.6; })}
        {b("正面", () => { ctl.current.yaw = -Math.PI / 2; })}
        {b("背面", () => { ctl.current.yaw = Math.PI; })}
      </div>
    </div>
  );
}
