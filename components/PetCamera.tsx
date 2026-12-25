"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import * as THREE from "three";
import { clampDistance, deviceQuaternion, floorHit, focalPx, fovDeg, stepBall, stepToward, type Ball } from "@/lib/arMath";
import { canWalk, jumpTravel, newAnim, setPosture, spinTurn, stepAnim, triggerAct, type PetAct, type Posture } from "@/lib/petAnim";
import { blocked, boxOnStage, boxToFloor, confirmed, distToEdge, markAt, mergeObstacles, nearestFree, planPath, type Obstacle } from "@/lib/obstacles";
import { detectBlockers, loadDetector } from "@/lib/obstacleDetect";
import { loadPetModel, type PetModel } from "@/lib/petModel";
import { temperOf } from "@/lib/personality";
import type { Pose, Trait } from "@/lib/types";
import { RealSizeAr } from "@/components/RealSizeAr";

/** 牠出現前，地板要比手機低這麼多（公尺）才算地板，避免放到桌上。 */
const MIN_FLOOR_DROP = 0.45;

/** 沒有方向感測器時，鏡頭固定往下看的角度（弧度）。 */
const FIXED_PITCH = 0.32;
/** 三種速度（身高／秒）：走路、小跑、奔跑。 */
const PACE = { walk: 0.9, trot: 2.2, run: 4.6 } as const;
type Pace = keyof typeof PACE;

type Cmd = "look" | "come" | "ball" | "jump" | PetAct | Posture;
/** 「更多動作」裡的按鈕 */
const MORE: { label: string; c: Cmd }[] = [
  { label: "握手", c: "paw" }, { label: "拜託", c: "beg" }, { label: "轉圈", c: "spin" }, { label: "翻滾", c: "rollover" },
  { label: "翻肚", c: "wiggle" }, { label: "抖一抖", c: "shake" }, { label: "抓癢", c: "scratch" }, { label: "伸懶腰", c: "stretch" },
  { label: "邀你玩", c: "bow" }, { label: "睡覺", c: "side" }, { label: "起來", c: "stand" },
];
const POSTURE_CMD = new Set<Cmd>(["sit", "down", "side", "belly", "stand"]);
type Thrown = Ball & { mesh: THREE.Mesh; shadow: THREE.Mesh; t: number; rest: number; chased: boolean; held: boolean };

function blobTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, "rgba(0,0,0,0.42)");
  r.addColorStop(0.55, "rgba(0,0,0,0.2)");
  r.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

/** LINE 內建瀏覽器（iPhone、Android 都會在 UA 帶 Line/版本）。 */
const inLine = () => typeof navigator !== "undefined" && / Line\//i.test(navigator.userAgent);

/**
 * 打開鏡頭，讓 3D 的牠出現在你身邊：站在地板上、會走會跑會跳，點地板叫牠過去、丟球給牠撿。
 * 兩種模式：
 * - 「真的地板」（WebXR，Android Chrome）：手機會偵測真實地板，牠的大小和距離都是真的，你走動牠也留在原地。
 * - 「一般鏡頭」（LINE 裡、iPhone）：只讀得到手機轉動，地板位置是用手機高度推算的，會有誤差。
 * 「一般鏡頭」會在手機上認出桌椅沙發（lib/obstacleDetect），牠會繞開，也不會走到家具後面；認不出來的可以自己在地板上標。
 * 出場和眼神刻意溫和：從遠一點的地方淡入再走過來、不會一直盯著人，避免太像真的又差一點而嚇到人（恐怖谷）。
 * 照片裡坐著或趴著的毛孩（pose）不會走動：在原地休息，點別的地方會淡出再出現在那裡。
 * LINE 裡沒辦法偵測地板，所以提供「用手機瀏覽器開」；iPhone 的 Safari 沒有 WebXR，改用蘋果內建的 AR 檢視（靜態）。
 */
export function PetCamera({ url, name, heightCm, traits, pose = "站著", passed = false, backHref, externalHref }: { url: string; name: string; heightCm: number; traits: Trait[]; pose?: Pose; passed?: boolean; backHref: string; externalHref: string }) {
  const root = useRef<HTMLDivElement>(null);
  const xrSession = useRef<XRSession | null>(null);
  const [mode, setMode] = useState<"cam" | "xr">("cam");
  const [xrOk, setXrOk] = useState(false);
  const [lineApp, setLineApp] = useState(false);
  const [floorFound, setFloorFound] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const fx = useRef<HTMLDivElement>(null);
  const arrow = useRef<HTMLDivElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const cmd = useRef<(c: Cmd) => void>(() => undefined);
  const [phase, setPhase] = useState<"intro" | "starting" | "on">("intro");
  const [cameraOk, setCameraOk] = useState(true);
  const [gyro, setGyro] = useState<boolean | null>(null);
  const [sitting, setSitting] = useState(false);
  const [more, setMore] = useState(false);
  const [loaded, setLoaded] = useState<"loading" | "ready" | "error">("loading");
  /** 已經認出的家具（顯示用），以及現在是不是找不到空位 */
  const [avoiding, setAvoiding] = useState("");
  const [noRoom, setNoRoom] = useState(false);
  const [tools, setTools] = useState<"loading" | "ready" | "error">("loading");
  const [entered, setEntered] = useState(false);
  const [marking, setMarking] = useState(false);
  const markingRef = useRef(false);
  markingRef.current = marking;
  const resting = pose !== "站著";
  const phoneM = sitting ? 0.75 : 1.25;
  const phoneRef = useRef(phoneM);
  phoneRef.current = phoneM;

  useEffect(() => () => { stream.current?.getTracks().forEach((t) => t.stop()); void xrSession.current?.end().catch(() => undefined); }, []);
  useEffect(() => {
    setLineApp(inLine());
    navigator.xr?.isSessionSupported("immersive-ar").then(setXrOk).catch(() => setXrOk(false));
  }, []);

  // 認家具的工具第一次約要下載 10MB，看說明的時候就先開始
  useEffect(() => { loadDetector().catch(() => undefined); }, []);

  /** 真的地板：要在按下按鈕的當下要求 AR 工作階段。 */
  const startXr = async () => {
    setPhase("starting");
    stream.current?.getTracks().forEach((t) => t.stop());
    try {
      const s = await navigator.xr!.requestSession("immersive-ar", {
        requiredFeatures: ["hit-test"],
        optionalFeatures: ["dom-overlay"],
        domOverlay: { root: root.current! },
      });
      xrSession.current = s;
      s.addEventListener("end", () => {
        xrSession.current = null;
        setMode("cam");
        setFloorFound(false);
        setPhase("intro");
      });
      setCameraOk(true);
      setGyro(true);
      setFloorFound(false);
      setMode("xr");
      setPhase("on");
    } catch {
      setXrOk(false);
      setPhase("intro");
    }
  };

  const start = async () => {
    setPhase("starting");
    // iPhone 要在按下按鈕的當下詢問「動作與方向」權限
    const DOE = (window as unknown as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;
    const askGyro: Promise<boolean> = typeof DOE?.requestPermission === "function"
      ? DOE.requestPermission().then((r) => r === "granted").catch(() => false)
      : Promise.resolve(Boolean(DOE));
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("no camera");
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      stream.current = s;
      if (video.current) { video.current.srcObject = s; await video.current.play().catch(() => undefined); }
    } catch {
      setCameraOk(false);
    }
    setGyro(await askGyro);
    setPhase("on");
  };
  const stop = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setPhase("intro");
  };

  useEffect(() => {
    if (phase !== "on" || gyro === null) return;
    const xr = mode === "xr" ? xrSession.current : null;
    if (mode === "xr" && !xr) return;
    const el = canvas.current!;
    const box = el.parentElement!;
    const renderer = new THREE.WebGLRenderer({ canvas: el, alpha: true, antialias: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setClearColor(0x000000, 0);
    const scene = new THREE.Scene();
    const light = new THREE.HemisphereLight(0xffffff, 0x8a7a66, 2.4);
    scene.add(light);
    /** 所有邏輯都用這台鏡頭算，地板固定在 y=0；真的地板模式下，它是手機的真實位置減掉地板高度。 */
    const cam = new THREE.PerspectiveCamera(60, 1, 0.05, 50);
    /** 交給 three.js 畫面用的鏡頭（WebXR 會自己改它的位置）。 */
    const rcam = xr ? new THREE.PerspectiveCamera(60, 1, 0.05, 50) : cam;
    const blob = blobTexture();
    const temper = temperOf(traits);
    if (passed) temper.energy *= 0.6; // 回憶裡的牠安靜一點，少一些突然的暴衝
    const H = heightCm / 100;

    /** 地板以上的東西都放這裡；真的地板模式下整組往下移到偵測到的地板高度。 */
    const world = new THREE.Group();
    scene.add(world);
    const group = new THREE.Group();
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: blob, transparent: true, depthWrite: false }));
    shadow.position.y = 0.002;
    group.add(shadow);
    group.visible = false;
    world.add(group);

    // 真的地板：偵測地板用的瞄準圈
    let floorY: number | null = null;
    let hitSource: XRHitTestSource | null = null;
    const reticle = new THREE.Mesh(new THREE.RingGeometry(0.09, 0.12, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 }));
    reticle.visible = false;
    scene.add(reticle);
    if (xr) {
      renderer.xr.enabled = true;
      renderer.xr.setReferenceSpaceType("local");
      void renderer.xr.setSession(xr).then(() => xr.requestReferenceSpace("viewer"))
        .then((viewer) => xr.requestHitTestSource?.({ space: viewer }))
        .then((src) => { hitSource = src ?? null; })
        .catch(() => undefined);
    }

    let disposed = false;
    let model: PetModel | null = null;
    const anim = newAnim();
    loadPetModel(url, pose).then((m) => {
      if (disposed) return m.dispose();
      model = m;
      m.mesh.scale.setScalar(H * m.fit);
      group.add(m.mesh);
      setLoaded("ready");
    }).catch(() => { if (!disposed) setLoaded("error"); });

    // 方向感測器
    const fixed = !gyro && !xr;
    const target = new THREE.Quaternion();
    let gotOrient = fixed;
    if (fixed) target.setFromEuler(new THREE.Euler(-FIXED_PITCH, 0, 0, "YXZ"));
    const screenAngle = () => (screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 0);
    const onOrient = (e: DeviceOrientationEvent) => {
      if (e.beta === null || e.gamma === null) return;
      deviceQuaternion(e.alpha ?? 0, e.beta, e.gamma, screenAngle(), target);
      if (!gotOrient) cam.quaternion.copy(target);
      gotOrient = true;
    };
    const useOrient = !fixed && !xr;
    if (useOrient) window.addEventListener("deviceorientation", onOrient);
    cam.quaternion.copy(target);
    // 有權限但一直沒有資料（電腦、部分手機）：改成鏡頭固定
    let fixedNow = fixed;
    const noSensor = setTimeout(() => {
      if (gotOrient || xr) return;
      fixedNow = true;
      target.setFromEuler(new THREE.Euler(-FIXED_PITCH, 0, 0, "YXZ"));
      cam.quaternion.copy(target);
      gotOrient = true;
    }, 2500);

    // 狀態
    const pet = new THREE.Vector3();
    let placed = false;
    let yaw = 0, yawSet = false, turning = false;
    let walkTo: THREE.Vector3 | null = null;
    let pace: Pace = "walk";
    let onArrive: (() => void) | null = null;
    /** 繞路時，walkTo 之後還要經過的點；goal 是最後要到的地方 */
    let path: THREE.Vector3[] = [];
    let goal: THREE.Vector3 | null = null;
    let lastWalk = 0;
    const halt = () => { walkTo = null; goal = null; path = []; onArrive = null; };
    /** 記住的障礙物，以及其中已經確定、要避開的 */
    let obs: Obstacle[] = [], solid: Obstacle[] = [];
    /** 飼主說「這裡其實沒有東西」的位置 */
    const ignored: { x: number; z: number }[] = [];
    let gazeOn = true, gazeUntil = 0;
    const noticeYou = () => { gazeOn = true; gazeUntil = performance.now() + 4000; };
    let route: THREE.Vector3[] = [];
    let thrown: Thrown | null = null;
    let nextIdle = performance.now() + 6000;
    let w = 0, h = 0;

    const camFlat = () => {
      const f = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
      f.y = 0;
      if (f.lengthSq() < 1e-4) f.set(0, 0, -1);
      return f.normalize();
    };
    const camXZ = () => ({ x: cam.position.x, z: cam.position.z });
    const ray = (nx: number, ny: number) => {
      const r = new THREE.Raycaster();
      r.setFromCamera(new THREE.Vector2(nx, ny), cam);
      return r.ray;
    };
    const ndc = (cx: number, cy: number) => {
      const r = el.getBoundingClientRect();
      return { x: ((cx - r.left) / r.width) * 2 - 1, y: -((cy - r.top) / r.height) * 2 + 1 };
    };
    const bodyW = () => H * (model?.length ?? 1.2);
    /** 牠需要的空間半徑（公尺） */
    const roomR = () => Math.max(0.12, bodyW() * 0.42);
    /** 鏡頭固定時不能轉手機找牠，地板上的點一律限制在看得到的範圍內。 */
    const keepInView = (v: THREE.Vector3, body = 0) => {
      if (!fixedNow) return v;
      const ch = cam.position.y;
      const t = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
      const sin = Math.sin(FIXED_PITCH), cos = Math.cos(FIXED_PITCH);
      const near = (ch * (cos - 0.72 * t * sin)) / (sin + 0.72 * t * cos);
      const d = Math.max(near, Math.min(3.2, -v.z));
      const depth = ch * sin + d * cos;
      const maxX = Math.max(0, depth * t * cam.aspect * 0.85 - body);
      v.set(Math.max(-maxX, Math.min(maxX, v.x)), 0, -d);
      return v;
    };
    const inFront = (dist: number) => camFlat().multiplyScalar(dist).add(new THREE.Vector3(cam.position.x, 0, cam.position.z));
    /** 依距離決定走、小跑或奔跑；活潑的毛孩比較常用跑的。 */
    const paceFor = (to: THREE.Vector3): Pace => {
      const d = Math.hypot(to.x - pet.x, to.z - pet.z) / H;
      const boost = temper.energy > 0.6 ? 1.6 : temper.energy < 0.3 ? 0.7 : 1;
      if (d * boost > 7) return "run";
      if (d * boost > 3) return "trot";
      return "walk";
    };
    /** 坐著、趴著的牠不會走：淡出，換到新的位置再淡入。 */
    let fadeTimer: ReturnType<typeof setTimeout> | undefined;
    const reappear = (to: { x: number; z: number }) => {
      const spot = nearestFree(to, solid, roomR(), seenWhenFixed);
      if (!spot || Math.hypot(spot.x - pet.x, spot.z - pet.z) < 0.05) return;
      clearTimeout(fadeTimer);
      if (xr) { pet.copy(spot); yawSet = false; return; }
      el.style.transition = "opacity .6s ease-in";
      el.style.opacity = "0";
      fadeTimer = setTimeout(() => {
        pet.copy(spot);
        yawSet = false;
        el.style.transition = "opacity 1.2s ease-out";
        el.style.opacity = "1";
      }, 650);
    };
    const seenWhenFixed = (q: { x: number; z: number }) => {
      if (!fixedNow) return true;
      const k = keepInView(new THREE.Vector3(q.x, 0, q.z), bodyW() * 0.55);
      return Math.hypot(k.x - q.x, k.z - q.z) < 0.05;
    };
    /** 走過去，途中繞開家具。走不到就歪頭看你，回傳 false。 */
    const go = (to: THREE.Vector3, p: Pace | null, then: (() => void) | null = null, quiet = false) => {
      const want = keepInView(clampDistance(to.clone(), camXZ(), 0.6, 7), bodyW() * 0.55);
      const plan = planPath(pet, want, solid, roomR(), seenWhenFixed);
      if (!plan?.length) { halt(); if (!quiet) act("tilt"); return false; }
      goal = plan[plan.length - 1];
      walkTo = plan.shift()!;
      path = plan;
      pace = p ?? paceFor(goal);
      onArrive = then;
      return true;
    };
    const act = (a: PetAct) => triggerAct(anim, a);
    const heart = () => {
      if (!fx.current) return;
      const v = pet.clone().setY(H * 1.05).project(cam);
      if (v.z > 1) return;
      const s = document.createElement("span");
      s.className = "ar3d-heart";
      s.textContent = "❤";
      s.style.left = `${((v.x + 1) / 2) * w + (Math.random() - 0.5) * 40}px`;
      s.style.top = `${((1 - v.y) / 2) * h}px`;
      fx.current.appendChild(s);
      setTimeout(() => s.remove(), 1300);
    };

    const removeThrown = () => {
      if (!thrown) return;
      world.remove(thrown.mesh, thrown.shadow);
      thrown.mesh.geometry.dispose();
      thrown = null;
    };
    const throwBall = (speedH = 2.4, speedV = 2.0, side = 0) => {
      if (!placed) return;
      removeThrown();
      const r = Math.max(0.025, H * 0.07);
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), new THREE.MeshStandardMaterial({ color: 0xd4e53c, roughness: 0.65 }));
      const sh = new THREE.Mesh(new THREE.PlaneGeometry(r * 3, r * 3).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: blob, transparent: true, depthWrite: false }));
      const startP = new THREE.Vector3(0.04, -0.12, -0.25).applyQuaternion(cam.quaternion).add(cam.position);
      startP.y = Math.max(startP.y, 0.3);
      const dir = camFlat().applyAxisAngle(new THREE.Vector3(0, 1, 0), -side);
      thrown = { mesh, shadow: sh, p: startP, v: dir.multiplyScalar(speedH).setY(speedV), r, t: 0, rest: 0, chased: false, held: false };
      mesh.position.copy(startP);
      world.add(mesh, sh);
      noticeYou();
      halt();
      route = [];
    };
    const fetchBall = () => {
      if (!thrown) return;
      const it = thrown;
      it.chased = true;
      go(it.p.clone().setY(0), "run", () => {
        it.held = true;
        act("wag");
        const back = go(inFront(Math.max(1.1, H * 3)), "trot", () => {
          it.held = false;
          it.p.copy(pet).addScaledVector(camFlat(), -H * 0.3).setY(it.r);
          it.v.set(0, 0, 0);
          heart();
          setTimeout(heart, 220);
          act("wag");
          setTimeout(() => { if (thrown === it) removeThrown(); }, 2500);
        });
        if (!back) it.held = false;
      });
    };

    cmd.current = (c) => {
      if (!placed) return;
      nextIdle = performance.now() + 9000;
      route = [];
      noticeYou();
      if (c === "look") { act("tilt"); heart(); }
      else if (c === "come" && resting) { reappear(inFront(Math.max(1.0, H * 3))); return; }
      else if (c === "come") go(inFront(Math.max(1.0, H * 3)), null, () => { heart(); act(temper.affection > 0.55 ? "hop" : "wag"); });
      else if (c === "ball") throwBall();
      else if (resting) return;
      // 坐下、趴下、睡覺、翻肚、起來：換成那個姿勢並一直維持；其他是做一次的動作（需要的話會先坐好或站好）
      else if (POSTURE_CMD.has(c)) { halt(); setPosture(anim, c as Posture); }
      else { halt(); act(c as PetAct); if (c === "paw" || c === "beg") setTimeout(heart, 1200); }
    };

    /** 沒人理牠的時候，依個性自己找事做。 */
    const idle = (now: number) => {
      if (resting) { act("tilt"); nextIdle = now + 10000 + Math.random() * 8000; return; }
      const r = Math.random() * (temper.energy + temper.calm + temper.affection + 0.5);
      const side = new THREE.Vector3(-camFlat().z, 0, camFlat().x);
      if (r < temper.energy) {
        // 暴衝：繞兩三個點跑一圈再回來
        const home = pet.clone();
        const n = 2 + Math.floor(Math.random() * 2);
        route = Array.from({ length: n }, () => home.clone().addScaledVector(side, (Math.random() - 0.5) * 2.4).addScaledVector(camFlat(), (Math.random() - 0.3) * 1.6));
        route.push(home);
        if (Math.random() < temper.energy) act("jump");
      } else if (r < temper.energy + temper.calm) {
        const k = Math.random() * (1 + temper.calm + temper.curious);
        if (k < 0.35) act(Math.random() < 0.5 ? "stretch" : "shake");
        else if (k < 0.5) act("scratch");
        else if (k < 1) setPosture(anim, anim.posture === "sit" ? "down" : "sit");
        // 站著要趴下時，常會先在原地繞一圈、低頭聞一聞再趴
        else if (k < 1 + temper.calm && anim.posture === "stand" && Math.random() < 0.5) { act("circle"); anim.then = "down"; }
        else if (k < 1 + temper.calm) setPosture(anim, anim.posture === "down" ? "side" : "down");
        else act("sniff");
      } else if (r < temper.energy + temper.calm + temper.affection) {
        go(inFront(Math.max(1.0, H * 3)), null, () => act("wag"));
      } else {
        go(pet.clone().addScaledVector(side, (Math.random() < 0.5 ? -1 : 1) * (0.3 + Math.random() * 0.4)), "walk");
      }
      nextIdle = now + (12000 - 7000 * temper.energy) * (0.7 + Math.random() * 0.6);
    };

    // 認家具：把縮小的鏡頭畫面交給手機上的模型，換算到地板
    const small = document.createElement("canvas");
    const tiny = document.createElement("canvas");
    tiny.width = tiny.height = 12;
    const useVideo = !xr && Boolean(stream.current);
    let detector: Awaited<ReturnType<typeof loadDetector>> | null = null;
    let scans = useVideo ? 0 : Infinity;
    let nextScan = 0, waitFrom = 0, lastScan = 0, sameView = 0;
    const scannedAt = new THREE.Quaternion();
    if (useVideo) loadDetector().then((d) => { if (!disposed) { detector = d; setTools("ready"); } }).catch(() => { scans = Infinity; if (!disposed) setTools("error"); });
    let bright = 0.5;
    const tint = new THREE.Color(1, 1, 1), white = new THREE.Color(1, 1, 1);

    const marks = new THREE.Group();
    const strip = new THREE.PlaneGeometry(1, 0.05).rotateX(-Math.PI / 2);
    const stripMat = new THREE.MeshBasicMaterial({ color: 0xffb84d, transparent: true, opacity: 0.9, depthWrite: false });
    world.add(marks);
    const chips: HTMLSpanElement[] = [];
    const refresh = () => {
      solid = confirmed(obs);
      marks.clear();
      chips.splice(0).forEach((c) => c.remove());
      for (const o of solid) {
        const m = new THREE.Mesh(strip, stripMat);
        m.position.set((o.a.x + o.b.x) / 2, 0.004, (o.a.z + o.b.z) / 2);
        m.scale.x = Math.hypot(o.b.x - o.a.x, o.b.z - o.a.z);
        m.rotation.y = -Math.atan2(o.b.z - o.a.z, o.b.x - o.a.x);
        marks.add(m);
        const s = document.createElement("span");
        s.className = "ar3d-chip";
        s.textContent = o.label;
        fx.current?.appendChild(s);
        chips.push(s);
      }
      setAvoiding([...new Set(solid.map((o) => o.label))].join("、"));
      if (!placed) return;
      // 路上或腳下多了東西：改走別條路、或讓開
      if (resting) { if (blocked(pet, solid, roomR() * 0.8)) reappear(pet); }
      else if (walkTo && goal) go(goal, pace, onArrive);
      else if (!thrown && blocked(pet, solid, roomR() * 0.8)) go(pet, "walk", null, true);
    };
    const scan = (now: number) => {
      const v = video.current;
      if (!v?.videoWidth || now < nextScan) return;
      nextScan = now + 450;
      const k = 480 / Math.max(v.videoWidth, v.videoHeight);
      small.width = Math.round(v.videoWidth * k);
      small.height = Math.round(v.videoHeight * k);
      small.getContext("2d", { willReadFrequently: true })!.drawImage(v, 0, 0, small.width, small.height);
      // 房間多亮、光偏什麼顏色，牠身上的光就跟著調
      const tc = tiny.getContext("2d", { willReadFrequently: true })!;
      tc.drawImage(small, 0, 0, 12, 12);
      const px = tc.getImageData(0, 0, 12, 12).data;
      let r = 0, g = 0, b = 0;
      for (let i = 0; i < px.length; i += 4) { r += px[i]; g += px[i + 1]; b += px[i + 2]; }
      const top = Math.max(r, g, b, 1);
      bright = (0.3 * r + 0.59 * g + 0.11 * b) / (144 * 255);
      tint.setRGB(r / top, g / top, b / top).lerp(white, 0.6);
      // 手機正在轉的時候，畫面和方向對不起來，先不認
      if (!detector || !gotOrient || cam.quaternion.angleTo(target) > 0.05) return;
      // 認一次畫面會頓一下：牠在走路、或鏡頭沒動又已經認過幾次，就隔久一點再認
      const still = scannedAt.angleTo(cam.quaternion) < 0.12;
      if (!still) { scannedAt.copy(cam.quaternion); sameView = 0; }
      if (now - lastScan < (sameView >= 4 ? 4000 : walkTo ? 1500 : 0)) return;
      lastScan = now;
      sameView++;
      const t0 = performance.now();
      const found: Obstacle[] = [];
      try {
        for (const s of detectBlockers(detector, small)) {
          const o = boxToFloor({ ...boxOnStage(s.box, small.width, small.height, w, h), label: s.label }, (x, y) => { const q = ray(x, y); return floorHit(q.origin, q.direction); });
          if (o && !ignored.some((p) => distToEdge(p, o) < 0.4)) found.push(o);
        }
      } catch { detector = null; scans = Infinity; return; }
      // 手機比較慢就少認幾次，畫面才不會卡
      nextScan = performance.now() + Math.max(450, (performance.now() - t0) * 10);
      scans++;
      const before = confirmed(obs).length;
      obs = mergeObstacles(obs, found, (o) => {
        const p = new THREE.Vector3((o.a.x + o.b.x) / 2, 0, (o.a.z + o.b.z) / 2).project(cam);
        return p.z < 1 && Math.abs(p.x) < 0.8 && Math.abs(p.y) < 0.8;
      });
      if (before || confirmed(obs).length) refresh();
    };
    /** 飼主自己標：點空地加一個，點已經有的就拿掉。 */
    const toggleMark = (p: THREE.Vector3) => {
      const hit = solid.find((o) => distToEdge(p, o) < 0.25);
      if (hit) {
        obs = obs.filter((o) => o !== hit);
        if (!hit.manual) ignored.push({ x: (hit.a.x + hit.b.x) / 2, z: (hit.a.z + hit.b.z) / 2 });
      } else obs = [...obs, markAt(p)];
      refresh();
    };

    // 觸控：點牠＝摸摸、點地板＝叫牠過去、往上滑＝丟球
    let press: { id: number; x: number; y: number; t: number; onPet: boolean } | null = null;
    const hitPet = (cx: number, cy: number) => {
      if (!model || !group.visible) return false;
      const n = ndc(cx, cy);
      const r = new THREE.Raycaster();
      r.setFromCamera(new THREE.Vector2(n.x, n.y), cam);
      const b = new THREE.Box3().setFromObject(model.mesh).translate(new THREE.Vector3(0, -world.position.y, 0));
      return r.ray.intersectsBox(b.expandByScalar(H * 0.1));
    };
    const down = (e: PointerEvent) => { if (!press) press = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), onPet: hitPet(e.clientX, e.clientY) }; };
    const up = (e: PointerEvent) => {
      if (!press || e.pointerId !== press.id) return;
      const pr = press;
      press = null;
      const dt = performance.now() - pr.t, dy = pr.y - e.clientY, dx = e.clientX - pr.x;
      nextIdle = performance.now() + 9000;
      if (dy > 40 && dt < 800 && !markingRef.current && !resting) {
        const sp = Math.min(3, Math.max(1.2, (dy / dt) * 1.6));
        throwBall(sp, 1.2 + sp * 0.3, Math.atan2(dx, dy) * 0.6);
        return;
      }
      if (Math.hypot(dx, dy) > 12 || dt > 500) return;
      noticeYou();
      if (markingRef.current) {
        const q = ray(ndc(e.clientX, e.clientY).x, ndc(e.clientX, e.clientY).y);
        const p = floorHit(q.origin, q.direction);
        if (p) toggleMark(p);
        return;
      }
      if (pr.onPet) { heart(); if (resting) act("tilt"); else act(Math.random() < 0.5 ? "hop" : "wag"); return; }
      const n = ndc(e.clientX, e.clientY);
      const r = ray(n.x, n.y);
      const f = floorHit(r.origin, r.direction);
      if (f && resting) reappear(keepInView(clampDistance(f, camXZ(), 0.6, 7), bodyW() * 0.55));
      else if (f) { route = []; go(f, null); }
    };
    // 掛在外層：真的地板模式下畫面畫在 AR 圖層，canvas 本身不顯示
    box.addEventListener("pointerdown", down);
    box.addEventListener("pointerup", up);
    const cancel = () => { press = null; };
    box.addEventListener("pointercancel", cancel);

    const resize = () => {
      const r = box.getBoundingClientRect();
      w = r.width; h = r.height;
      if (!renderer.xr.isPresenting) renderer.setSize(w, h, false);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(box);

    let last = performance.now(), lastFov = 0;
    /** 真的地板：讀手機的真實位置和鏡頭投影，找地板。回傳 false 表示這一格還沒有資料。 */
    const xrFrame = (frame: XRFrame) => {
      const ref = renderer.xr.getReferenceSpace();
      const pose = ref && frame.getViewerPose(ref);
      if (!ref || !pose) return false;
      const { position: p, orientation: o } = pose.transform;
      if (floorY === null && hitSource) {
        const hit = frame.getHitTestResults(hitSource)[0]?.getPose(ref);
        reticle.visible = Boolean(hit);
        if (hit) {
          const hp = hit.transform.position;
          reticle.position.set(hp.x, hp.y, hp.z);
          if (p.y - hp.y > MIN_FLOOR_DROP) {
            floorY = hp.y;
            world.position.y = floorY;
            reticle.visible = false;
            gotOrient = true;
            setFloorFound(true);
          }
        }
      }
      cam.position.set(p.x, p.y - (floorY ?? p.y - 1.25), p.z);
      cam.quaternion.set(o.x, o.y, o.z, o.w);
      cam.updateMatrixWorld();
      const view = pose.views[0];
      if (view) {
        cam.projectionMatrix.fromArray(view.projectionMatrix);
        cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
      }
      return true;
    };
    const tick = (now: number, frame?: XRFrame) => {
      if (disposed) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!w || !h) return;
      if (xr) {
        if (!frame || !xrFrame(frame)) return;
      } else {
        cam.position.set(0, phoneRef.current, 0);
        cam.quaternion.slerp(target, 0.35);
        const v = video.current;
        const fov = fovDeg(h, focalPx(w, h, v?.videoWidth ?? 0, v?.videoHeight ?? 0));
        if (Math.abs(fov - lastFov) > 0.01 || cam.aspect !== w / h) { cam.fov = fov; cam.aspect = w / h; cam.updateProjectionMatrix(); lastFov = fov; }
        cam.updateMatrixWorld();
        if (useVideo) scan(now);
      }

      if (!placed && gotOrient && model) {
        const r = ray(0, -0.45);
        const f = floorHit(r.origin, r.direction);
        waitFrom ||= now;
        // 先認過家具再出場，才不會一出現就站在桌子裡；太久沒認好就先出來
        const ready = scans >= 3 || now - waitFrom > 7000;
        const want = keepInView(f ? clampDistance(f, camXZ(), 0.9, 3) : inFront(1.6), bodyW() * 0.55);
        const spot = ready ? nearestFree(want, solid, roomR(), (q) => {
          const p = new THREE.Vector3(q.x, 0, q.z).project(cam);
          // 太遠的地方可能已經是牆或櫃子（這兩種認不出來），不站
          return p.z < 1 && Math.abs(p.x) < 0.8 && Math.abs(p.y) < 0.95 && Math.hypot(q.x - cam.position.x, q.z - cam.position.z) < 3 && seenWhenFixed(q);
        }) : null;
        if (ready) setNoRoom(!spot);
        if (spot) {
          // 從遠一點的地方淡入，再慢慢走過來
          const away = new THREE.Vector3(spot.x - cam.position.x, 0, spot.z - cam.position.z).normalize();
          if (resting) pet.copy(spot);
          else pet.copy(nearestFree(keepInView(spot.clone().addScaledVector(away, Math.max(0.5, H * 1.3)), bodyW() * 0.55), solid, roomR()) ?? spot);
          if (!xr) {
            el.style.transition = "opacity 2s ease-out";
            el.style.opacity = "1";
          }
          placed = true;
          setEntered(true);
          gazeUntil = now + 5000;
          nextIdle = now + 9000;
          if (!resting) go(spot, "walk", () => act("wag"));
        }
      }
      marks.visible = markingRef.current;
      chips.forEach((c, i) => {
        const o = solid[i];
        const p = new THREE.Vector3((o.a.x + o.b.x) / 2, 0.02, (o.a.z + o.b.z) / 2).project(cam);
        c.style.display = marks.visible && p.z < 1 && Math.abs(p.x) < 1 && Math.abs(p.y) < 1 ? "" : "none";
        c.style.left = `${((p.x + 1) / 2) * w}px`;
        c.style.top = `${((1 - p.y) / 2) * h}px`;
      });

      if (!placed || !model) { renderer.render(scene, rcam); return; }
      const ease = Math.min(1, dt * 2);
      light.intensity += (2.4 * Math.min(1.15, Math.max(0.55, 0.5 + bright)) - light.intensity) * ease;
      light.color.lerp(tint, ease);

      // 球
      if (thrown && !thrown.held) {
        const px = thrown.p.x, pz = thrown.p.z;
        const stopped = stepBall(thrown, dt);
        // 球碰到家具會彈回來
        if (thrown.p.y < 0.5 && blocked(thrown.p, solid, thrown.r)) { thrown.p.x = px; thrown.p.z = pz; thrown.v.x *= -0.3; thrown.v.z *= -0.3; }
        if (Math.hypot(thrown.p.x - cam.position.x, thrown.p.z - cam.position.z) > 5) { thrown.v.x = 0; thrown.v.z = 0; }
        if (fixedNow) {
          const k = keepInView(thrown.p.clone().setY(0), 0.05);
          if (Math.abs(k.x - thrown.p.x) > 1e-3 || Math.abs(k.z - thrown.p.z) > 1e-3) { thrown.p.x = k.x; thrown.p.z = k.z; thrown.v.x = 0; thrown.v.z = 0; }
        }
        thrown.t += dt;
        thrown.rest = stopped ? thrown.rest + dt : 0;
        if (!thrown.chased && (thrown.rest > 0.25 || (thrown.t > 3 && thrown.p.y <= thrown.r + 0.01))) fetchBall();
      }

      // 跑一圈的路線
      if (!walkTo && route.length) go(route.shift()!, "run");
      // 移動
      const wantM = walkTo ? PACE[pace] * H : 0;
      const speedM = canWalk(anim) ? wantM : 0;
      if (walkTo && speedM > 0) {
        lastWalk = now;
        if (stepToward(pet, walkTo, speedM * dt)) {
          if (path.length) walkTo = path.shift()!;
          else {
            const cb = onArrive;
            halt();
            cb?.();
          }
        }
      }
      // 球滾到牠走不到的地方：過一下就收掉
      if (thrown?.chased && !walkTo && now - Math.max(lastWalk, nextIdle - 9000) > 4000) removeThrown();
      // 往前跳：沿著牠面向的方向移動
      const jv = jumpTravel(anim) * H;
      if (jv > 0) {
        const nx = pet.x + Math.cos(yaw) * jv * dt, nz = pet.z - Math.sin(yaw) * jv * dt;
        if (!blocked({ x: nx, z: nz }, solid, roomR())) { pet.x = nx; pet.z = nz; }
        keepInView(clampDistance(pet, camXZ(), 0.5, 7), bodyW() * 0.5);
      }
      if (!walkTo && !route.length && !thrown && !press && now > nextIdle) idle(now);

      if (thrown) {
        if (thrown.held) { model.mouth(thrown.p); thrown.p.y -= world.position.y; }
        thrown.mesh.position.copy(thrown.p);
        thrown.mesh.rotation.x += Math.hypot(thrown.v.x, thrown.v.z) * dt * 20;
        thrown.shadow.position.set(thrown.p.x, 0.003, thrown.p.z);
      }

      // 方向：移動時朝前進方向；停下來時用照片拍到的側面對著你
      const moving = Boolean(walkTo);
      const toCam = Math.atan2(-(cam.position.z - pet.z), cam.position.x - pet.x);
      let want = toCam + Math.PI / 2 - 0.3;
      if (walkTo) want = Math.atan2(-(walkTo.z - pet.z), walkTo.x - pet.x);
      if (!yawSet) { yaw = want; yawSet = true; }
      let d = Math.atan2(Math.sin(want - yaw), Math.cos(want - yaw));
      if (moving || jv > 0) turning = false;
      else {
        if (Math.abs(d) > 0.5) turning = true;
        if (Math.abs(d) < 0.04) turning = false;
        if (!turning) d = 0;
      }
      if (jv > 0) d = 0;
      if (resting || anim.act === "spin" || anim.act === "circle" || anim.posture !== "stand") { d = 0; turning = false; }
      yaw += spinTurn(anim) * dt;
      yaw += d * Math.min(1, dt * (moving ? (pace === "run" ? 5 : 8) : 3));
      // 看你一陣子、再看看別的地方；黏人的看你久一點
      if (now > gazeUntil) {
        gazeOn = !gazeOn;
        gazeUntil = now + (gazeOn ? 2000 + 3500 * temper.affection : 2500) + Math.random() * 2500;
      }
      const look = Math.atan2(Math.sin(toCam - yaw), Math.cos(toCam - yaw));
      model.update(stepAnim(anim, dt, { speed: wantM / H, look, restLook: model.headYaw, turning, gaze: gazeOn ? 1 : 0.15 }));
      group.visible = true;
      group.position.copy(pet);
      model.mesh.rotation.y = yaw;
      shadow.rotation.y = yaw;
      shadow.scale.set(bodyW() * 0.85, 1, H * 0.45);
      renderer.render(scene, rcam);

      // 看不到牠時，畫面邊緣出現箭頭指出牠在哪
      const center = pet.clone().setY(H / 2);
      const pc = center.clone().project(cam);
      const inView = pc.z < 1 && Math.abs(pc.x) < 1.05 && Math.abs(pc.y) < 1.1;
      if (arrow.current) {
        arrow.current.style.display = inView ? "none" : "flex";
        if (!inView) {
          const vv = center.applyMatrix4(cam.matrixWorldInverse);
          const ang = Math.atan2(-vv.y, vv.x);
          const R = Math.min(w, h) / 2 - 46;
          arrow.current.style.left = `${w / 2 + Math.cos(ang) * R}px`;
          arrow.current.style.top = `${h / 2 + Math.sin(ang) * R}px`;
          arrow.current.style.setProperty("--ang", `${ang}rad`);
        }
      }
    };
    if (!xr) { el.style.transition = "none"; el.style.opacity = "0"; }
    renderer.setAnimationLoop(tick);

    return () => {
      disposed = true;
      renderer.setAnimationLoop(null);
      clearTimeout(noSensor);
      clearTimeout(fadeTimer);
      if (useOrient) window.removeEventListener("deviceorientation", onOrient);
      box.removeEventListener("pointerdown", down);
      box.removeEventListener("pointerup", up);
      box.removeEventListener("pointercancel", cancel);
      hitSource?.cancel();
      reticle.geometry.dispose();
      strip.dispose();
      stripMat.dispose();
      chips.forEach((c) => c.remove());
      setEntered(false);
      setNoRoom(false);
      setAvoiding("");
      setMarking(false);
      ro.disconnect();
      removeThrown();
      model?.dispose();
      blob.dispose();
      renderer.dispose();
    };
  }, [phase, gyro, mode, url, heightCm, traits, passed, pose, resting]);

  const xrOn = mode === "xr" && phase === "on";
  const leave = (e: MouseEvent) => { if (xrSession.current) { e.preventDefault(); void xrSession.current.end(); } };
  const hint = loaded === "loading" ? `${name}正在過來…`
    : loaded === "error" ? "模型載入失敗，請返回再試一次"
    : xrOn ? (floorFound ? (resting ? "點牠摸摸牠・點地板換個位置" : "點地板叫牠過去・往上滑丟球") : "把手機對著地板，慢慢左右移動，找到地板後牠就會出現")
    : noRoom ? "這邊放不下，把手機慢慢轉向空一點的地板"
    : !entered ? (cameraOk ? "正在看看你家的桌椅在哪裡…" : `${name}正在過來…`)
    : marking ? "點地板標出障礙物・再點一下拿掉"
    : resting ? (gyro ? "轉動手機找牠・點牠摸摸牠・點地板換個位置" : "點牠摸摸牠・點地板換個位置")
    : !cameraOk ? "沒有取得相機權限，先在這裡陪牠玩"
    : gyro === false ? "點地板叫牠過去・往上滑丟球" : "轉動手機找牠・點地板叫牠過去・往上滑丟球";

  return (
    <div ref={root} className={`petcam ${cameraOk ? "" : "room"} ${xrOn ? "xr" : ""}`}>
      <video ref={video} className="petcam-video" playsInline muted autoPlay style={{ display: cameraOk && !xrOn ? "block" : "none" }} />
      {!cameraOk && <div className="petcam-room" />}
      {phase === "on" && (
        <div className="ar3d">
          <canvas ref={canvas} className="ar3d-canvas" aria-label={`${name}的 3D 模型。點地板叫牠過去，點牠摸摸牠，往上滑丟球`} />
          <div ref={fx} className="ar3d-fx" />
          <div ref={arrow} className="ar3d-arrow"><span className="ar3d-arrow-icon">➜</span><span>{name}在這邊</span></div>
        </div>
      )}

      <div className="petcam-top">
        {xrOn ? <button className="btn small" onClick={() => void xrSession.current?.end()}>‹ 結束</button>
          : backHref ? <Link className="btn small" href={backHref} onClick={leave}>{passed && phase === "on" ? "今天先到這裡" : "‹ 返回"}</Link>
          : phase === "on" ? <button className="btn small" onClick={stop}>{passed ? "今天先到這裡" : "‹ 結束"}</button> : <span />}
        {phase === "on" && !xrOn && <button className="btn small" onClick={() => setSitting(!sitting)}>{sitting ? "我坐著" : "我站著"}</button>}
      </div>

      {phase !== "on" ? (
        <div className="petcam-intro card stack">
          <h1 style={{ margin: 0 }}>{passed ? `準備好見${name}了嗎？` : `讓${name}來陪你`}</h1>
          {passed && <p className="small">這是用照片做成的回憶。{name}會{resting ? "慢慢出現在你身邊" : "從遠一點的地方慢慢走過來"}，想停下來時，隨時可以按左上角的「今天先到這裡」。</p>}
          {xrOk ? (
            <>
              <p className="small">手機會先找到你家的地板，{name}會用真實的大小{pose === "站著" ? "站" : pose === "坐著" ? "坐" : "趴"}在地上。你走過去、繞著牠看都可以。{resting ? "點牠摸摸牠、點地板換個位置。" : "點地板叫牠過去、點牠摸摸牠、往上滑丟球給牠撿。"}</p>
              <button className="btn primary" disabled={phase === "starting"} onClick={() => void startXr()}>{phase === "starting" ? "打開中…" : "放在真的地板上"}</button>
              <button className="btn" disabled={phase === "starting"} onClick={() => void start()}>用一般鏡頭</button>
            </>
          ) : (
            <>
              <p className="small">打開鏡頭，{name}會出現在你身邊的地板上。{resting ? `照片裡的牠是${pose}的，所以會在原地休息、呼吸、轉頭看你。點牠摸摸牠、點地板換個位置。手機會認出桌椅和沙發，避開它們。` : `點地板叫牠過去、點牠摸摸牠、往上滑丟球給牠撿。手機會認出桌椅和沙發，${name}會自己繞開。`}</p>
              <button className="btn primary" disabled={phase === "starting"} onClick={() => void start()}>{phase === "starting" ? "打開中…" : "打開鏡頭"}</button>
              {lineApp ? (
                <>
                  <a className="btn" href={externalHref} target="_blank" rel="noopener">用手機瀏覽器開，認得真的地板</a>
                  <p className="tiny">LINE 裡的鏡頭只知道手機怎麼轉，不知道地板在哪。用手機瀏覽器（Android 的 Chrome、iPhone 的 Safari）開，{name}會出現在真的地板上、大小也跟真的一樣。這個連結 2 小時內有效。</p>
                </>
              ) : (
                <>
                  <RealSizeAr modelUrl={url} heightCm={heightCm} name={name} />
                  <p className="tiny">「放在身邊看看」用手機內建的 AR 認得地板，大小跟真的一樣（這個模式不會走動）。</p>
                </>
              )}
            </>
          )}
          <p className="tiny">畫面只在你的手機上，不會錄影或上傳。{xrOk ? "" : "iPhone 會再問一次「動作與方向」，允許後轉動手機牠會留在原地。"}</p>
        </div>
      ) : (
        <>
          <p className="petcam-hint"><span>{hint}{avoiding ? <><br />會避開：{avoiding}</>
            : !xrOn && cameraOk && entered && tools !== "ready" && <><br />{tools === "loading" ? "認家具的工具還在下載，可以先自己標障礙物" : "現在認不出家具，請自己標障礙物"}</>}</span></p>
          <div className="ar3d-play">
            {/* 更多動作排在上面幾行，常用的留在最下面 */}
            {!resting && more && <>
              {MORE.map((m) => <button key={m.c} className="btn small-btn" onClick={() => cmd.current(m.c)}>{m.label}</button>)}
              <span className="ar3d-break" aria-hidden="true" />
            </>}
            {resting && <button className="btn" onClick={() => cmd.current("look")}>叫牠看你</button>}
            <button className="btn" onClick={() => cmd.current("come")}>{resting ? "換到我面前" : "叫牠過來"}</button>
            {!resting && <>
              <button className="btn" onClick={() => cmd.current("ball")}>丟球</button>
              <button className="btn" onClick={() => cmd.current("jump")}>跳一下</button>
              <button className="btn" onClick={() => cmd.current("sit")}>坐下</button>
              <button className="btn" onClick={() => cmd.current("down")}>趴下</button>
              <button className="btn" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "收起" : "更多動作"}</button>
            </>}
            {!xrOn && cameraOk && <button className="btn" aria-pressed={marking} onClick={() => setMarking(!marking)}>{marking ? "標好了" : "標障礙物"}</button>}
          </div>
        </>
      )}
    </div>
  );
}
