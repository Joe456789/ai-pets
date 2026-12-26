"use client";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { analyzeRig, bindPart, normalizeRig, type RigInfo } from "@/lib/petRig";
import { normalizeRest, restRig } from "@/lib/petRest";
import type { Pose } from "@/lib/types";
import { BONES, PARENT, buildSkeleton, newSolved, solvePose, type Frame, type Skel } from "@/lib/petSkeleton";

export type PetModel = {
  mesh: THREE.SkinnedMesh;
  /** 站立的骨架；坐著、趴著的模型沒有。 */
  skel: Skel | null;
  /** 頭原本朝的方向（0 = 正前方） */
  headYaw: number;
  /** 大小：mesh 要縮放成「站著時的身高 × fit」。 */
  fit: number;
  /** 身長和寬度，單位是站著時的身高 */
  length: number;
  width: number;
  /** 套用一格的姿勢 */
  update: (f: Frame) => void;
  /** 嘴巴現在在世界座標的哪裡（叼球用） */
  mouth: (out: THREE.Vector3) => THREE.Vector3;
  dispose: () => void;
};

/**
 * 每個點的 x,y,z 依序排好。不能直接拿 attribute.array：
 * 減面工具（gltf-transform）會把位置、UV 交錯存在同一塊，array 會是整包混在一起的資料。
 */
function positionsOf(geo: THREE.BufferGeometry) {
  const pos = geo.getAttribute("position");
  const arr = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) { arr[i * 3] = pos.getX(i); arr[i * 3 + 1] = pos.getY(i); arr[i * 3 + 2] = pos.getZ(i); }
  return arr;
}

type Part = { geo: THREE.BufferGeometry; arr: Float32Array; old: THREE.MeshStandardMaterial };

/** 最高點和最低點差多少 */
function heightOf(arr: Float32Array) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 1; i < arr.length; i += 3) { lo = Math.min(lo, arr[i]); hi = Math.max(hi, arr[i]); }
  return hi - lo;
}

/** 模型分成好幾塊時（身體、眼睛、鬍鬚），點最多的那塊當身體，其他是零件。都轉成世界座標。 */
function partsOf(root: THREE.Object3D): { body: Part; extras: Part[] } {
  const parts: Part[] = [];
  root.updateWorldMatrix(true, true);
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const geo = (m.geometry as THREE.BufferGeometry).clone().applyMatrix4(m.matrixWorld);
    parts.push({ geo, arr: positionsOf(geo), old: (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial });
  });
  if (!parts.length) throw new Error("模型裡沒有網格");
  parts.sort((a, b) => b.arr.length - a.arr.length);
  return { body: parts[0], extras: parts.slice(1) };
}

/** 零件照抄身體的蒙皮（見 bindPart）；沒碰到身體的那幾塊拿掉不畫。h：身體的高度。 */
function skinPart(p: Part, body: Float32Array, idx: ArrayLike<number>, w: ArrayLike<number>, h: number) {
  const sk = bindPart(body, idx, w, p.arr, p.geo.index ? (p.geo.index.array as ArrayLike<number>) : null, 0.08 * h, 0.35 * h);
  if (sk.index) p.geo.setIndex(new THREE.BufferAttribute(sk.index, 1));
  return sk;
}

/** 照片模型的貼圖本身已經有光影；不再另外打光，顏色才會跟原本一樣。透明度設定照抄（鬍鬚常是半透明貼圖）。 */
function basicMat(old: THREE.MeshStandardMaterial) {
  const mat = new THREE.MeshBasicMaterial({ map: old.map ?? null, color: old.map ? 0xffffff : old.color, transparent: old.transparent, alphaTest: old.alphaTest, side: old.side, opacity: old.opacity });
  if (mat.map) { mat.map.colorSpace = THREE.SRGBColorSpace; mat.map.anisotropy = 8; }
  return mat;
}

/** 下載 GLB。手機網路一時不穩（Failed to fetch）時，等一下再試一次，不要馬上顯示「載入失敗」。 */
async function loadGltf(url: string, tries = 2) {
  for (let i = 1; ; i++) {
    try { return await new GLTFLoader().loadAsync(url); }
    catch (e) { if (i >= tries) throw e; await new Promise((r) => setTimeout(r, 1200)); }
  }
}

/** 讀進 GLB、放正、自動建立骨架和蒙皮，回傳可以擺姿勢的模型（身高 1、頭朝 +X、腳底 y=0）。 */
export async function loadPetModel(url: string, pose: Pose = "站著"): Promise<PetModel> {
  const gltf = await loadGltf(url);
  const { body, extras } = partsOf(gltf.scene);
  const { geo, arr } = body;
  if (pose !== "站著") return restModel(body, extras, pose);
  const { flipped } = normalizeRig(arr, extras.map((p) => p.arr));
  geo.setAttribute("position", new THREE.BufferAttribute(arr, 3));
  geo.deleteAttribute("normal");
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  const rig: RigInfo = analyzeRig(arr, flipped);
  const skel = buildSkeleton(arr, rig, geo.index ? (geo.index.array as ArrayLike<number>) : null);
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(skel.skinIndex, 4));
  geo.setAttribute("skinWeight", new THREE.BufferAttribute(skel.skinWeight, 4));

  const mat = basicMat(body.old);

  // 骨頭：站姿時都不旋轉，只有位置
  const bones = BONES.map((name) => { const b = new THREE.Bone(); b.name = name; return b; });
  bones.forEach((b, i) => {
    const parent = PARENT[i];
    if (parent >= 0) { bones[parent].add(b); b.position.copy(skel.rest[i]).sub(skel.rest[parent]); } else b.position.copy(skel.rest[i]);
  });
  const mesh = new THREE.SkinnedMesh(geo, mat);
  mesh.add(bones[0]);
  bones[0].updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));
  mesh.frustumCulled = false; // 變形後的範圍跟原本不同，不要被誤判看不到

  // 眼睛、鬍鬚等零件：掛在身體底下、共用同一副骨架
  const parts = extras.map((p) => {
    p.geo.setAttribute("position", new THREE.BufferAttribute(p.arr, 3));
    p.geo.deleteAttribute("normal");
    const sk = skinPart(p, arr, skel.skinIndex, skel.skinWeight, 1);
    p.geo.setAttribute("skinIndex", new THREE.BufferAttribute(sk.skinIndex, 4));
    p.geo.setAttribute("skinWeight", new THREE.BufferAttribute(sk.skinWeight, 4));
    const pm = new THREE.SkinnedMesh(p.geo, basicMat(p.old));
    pm.bind(mesh.skeleton, mesh.bindMatrix);
    pm.frustumCulled = false;
    mesh.add(pm);
    return pm;
  });

  const solved = newSolved();
  const inv = new THREE.Quaternion();
  const head = BONES.indexOf("head");
  return {
    mesh,
    skel,
    headYaw: skel.headYaw,
    fit: 1,
    length: rig.length,
    width: rig.width,
    update: (f) => {
      solvePose(skel, f, solved);
      bones[0].position.copy(solved.pos[0]);
      bones[0].quaternion.copy(solved.q[0]);
      for (let i = 1; i < bones.length; i++) bones[i].quaternion.copy(inv.copy(solved.q[PARENT[i]]).invert()).multiply(solved.q[i]);
    },
    mouth: (out) => out.copy(skel.mouth).sub(skel.rest[head]).applyMatrix4(bones[head].matrixWorld),
    dispose: () => {
      mesh.skeleton.dispose();
      for (const m of [mesh, ...parts]) { m.geometry.dispose(); const pm = m.material as THREE.MeshBasicMaterial; pm.map?.dispose(); pm.dispose(); }
    },
  };
}

/** 坐著、趴著的模型：只有兩根骨頭（身體呼吸、頭輕輕轉），不會走動。 */
function restModel(body: Part, extras: Part[], pose: Pose): PetModel {
  normalizeRest(body.arr, extras.map((p) => p.arr));
  const r = restRig(body.arr, pose);
  const n = body.arr.length / 3;
  const idx = new Uint16Array(n * 4), w = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { idx[i * 4 + 1] = 1; w[i * 4] = 1 - r.head[i]; w[i * 4 + 1] = r.head[i]; }
  const trunk = new THREE.Bone(), head = new THREE.Bone();
  head.position.set(...r.neck);
  trunk.add(head);
  trunk.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton([trunk, head]);
  const make = ({ geo, arr, old }: Part, si: Uint16Array, sw: Float32Array) => {
    geo.setAttribute("position", new THREE.BufferAttribute(arr, 3));
    geo.deleteAttribute("normal");
    geo.computeBoundingBox();
    geo.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4));
    geo.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
    const m = new THREE.SkinnedMesh(geo, basicMat(old));
    m.frustumCulled = false;
    return m;
  };
  const mesh = make(body, idx, w);
  mesh.add(trunk);
  mesh.bind(skeleton);
  const parts = extras.map((p) => {
    const sk = skinPart(p, body.arr, idx, w, heightOf(body.arr));
    const m = make(p, sk.skinIndex, sk.skinWeight);
    m.bind(skeleton, mesh.bindMatrix);
    mesh.add(m);
    return m;
  });
  const e = new THREE.Euler(0, 0, 0, "YXZ");
  return {
    mesh, skel: null, headYaw: 0, fit: r.fit, length: r.length * r.fit, width: r.width * r.fit,
    update: (f) => {
      const b = Math.sin(f.breath);
      trunk.scale.set(1, 1 + 0.01 * b, 1 + 0.008 * b);
      // 轉多了會扯到脖子，只轉一點點
      head.quaternion.setFromEuler(e.set(f.tilt * 0.3, Math.max(-0.28, Math.min(0.28, f.look * 0.3)), -f.nod * 0.3));
    },
    mouth: (out) => head.getWorldPosition(out),
    dispose: () => {
      skeleton.dispose();
      for (const m of [mesh, ...parts]) { m.geometry.dispose(); const pm = m.material as THREE.MeshBasicMaterial; pm.map?.dispose(); pm.dispose(); }
    },
  };
}

/**
 * 給手機內建 AR（iPhone 快速查看、Android Scene Viewer）用的真實大小模型：
 * 腳底在地板、大小照站著時的身高 standM 公尺換算（趴著的會矮一些）、側面朝向使用者（頭朝右）。回傳 GLB 檔內容。
 * iPhone 需要的 USDZ 由 model-viewer 從這個 GLB 自動轉出。
 */
export async function realSizeGlb(url: string, standM: number, pose: Pose = "站著"): Promise<ArrayBuffer> {
  const [{ GLTFExporter }, gltf] = await Promise.all([
    import("three/addons/exporters/GLTFExporter.js"),
    loadGltf(url),
  ]);
  const { body, extras } = partsOf(gltf.scene);
  (pose === "站著" ? normalizeRig : normalizeRest)(body.arr, extras.map((p) => p.arr));
  const heightM = standM * (pose === "站著" ? 1 : restRig(body.arr, pose).fit);
  const scene = new THREE.Scene();
  for (const { geo, arr, old } of [body, ...extras]) {
    for (let i = 0; i < arr.length; i++) arr[i] *= heightM;
    geo.setAttribute("position", new THREE.BufferAttribute(arr, 3));
    geo.deleteAttribute("normal");
    geo.computeVertexNormals();
    scene.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: old.map ?? null, roughness: 0.9, metalness: 0, transparent: old.transparent, alphaTest: old.alphaTest, side: old.side })));
  }
  const out = await new GLTFExporter().parseAsync(scene, { binary: true });
  return out as ArrayBuffer;
}
