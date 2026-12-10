/**
 * 換毛色：從主人拍的照片抓出毛色，套到品種模型的貼圖上。
 * 只換顏色、保留原本貼圖的明暗和毛流；鼻子、眼睛、舌頭這些不是毛的地方不動。
 * 部位花色（白胸口、白襪子）用骨架的蒙皮判斷位置，在 shader 裡疊上去，切換不用重算貼圖。
 */
import * as THREE from "three";
import { REGIONS, type Region, type RGB } from "@/lib/furRegions";
import { BONES, type Skel } from "@/lib/petSkeleton";

export type { RGB };

const lum = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** k-means 分群。起始中心依亮度平均分位取，結果每次都一樣。 */
function kmeans(pts: RGB[], K: number) {
  const sorted = [...pts].sort((a, b) => lum(...a) - lum(...b));
  K = Math.min(K, pts.length);
  const cs: RGB[] = Array.from({ length: K }, (_, k) => [...sorted[Math.floor(((k + 0.5) / K) * sorted.length)]] as RGB);
  const owner = new Uint8Array(pts.length);
  for (let it = 0; it < 10; it++) {
    const sum = cs.map(() => [0, 0, 0, 0]);
    pts.forEach((p, i) => {
      const k = nearest(cs, p).k;
      owner[i] = k;
      const s = sum[k]; s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++;
    });
    sum.forEach((s, k) => { if (s[3]) cs[k] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]; });
  }
  const count = cs.map(() => 0);
  owner.forEach((k) => count[k]++);
  return { cs, owner, count };
}
function nearest(cs: RGB[], p: ArrayLike<number>) {
  let k = 0, d = Infinity;
  cs.forEach((c, j) => { const e = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2; if (e < d) { d = e; k = j; } });
  return { k, d: Math.sqrt(d) };
}
/** 框（[ymin, xmin, ymax, xmax]，0～1000）換成像素範圍 */
const toPx = (box: number[], w: number, h: number) => box.map((v, i) => Math.round((Math.min(1000, Math.max(0, v)) / 1000) * (i % 2 ? w : h)));

/** 框往外放寬 m（0～1000 的單位） */
export const grow = (box: number[], m: number) => [box[0] - m, box[1] - m, box[2] + m, box[3] + m];

/** 圖片（RGBA）裡面積最大的顏色。center < 1 時只看中間那一塊。沒有 AI 時的退路。 */
export function dominantColor(data: ArrayLike<number>, width: number, height: number, center = 1): RGB {
  // 沒有去背景，所以取面積最大的那群顏色，背景比較不會混進來
  const m = (1 - center) * 500;
  const [y0, x0, y1, x1] = toPx([m, m, 1000 - m, 1000 - m], width, height);
  const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 20000)));
  const px: RGB[] = [];
  for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) {
    const i = (y * width + x) * 4;
    if (data[i + 3] >= 128) px.push([data[i], data[i + 1], data[i + 2]]);
  }
  if (!px.length) return [128, 128, 128];
  const { cs, count } = kmeans(px, 4);
  return cs[count.indexOf(Math.max(...count))].map(Math.round) as RGB;
}

/** 主毛色＋白毛。白毛沒有（或太少）時是 null。 */
export type Palette = { main: RGB; white: RGB | null; whiteShare: number };

const isWhite = (c: RGB) => lum(...c) > 160 && Math.max(...c) - Math.min(...c) < 45;
/** 照亮度排序，去掉最暗和最亮各 20%，其餘平均 */
function trimmedMean(px: RGB[]): RGB {
  const s = [...px].sort((a, b) => lum(...a) - lum(...b));
  const mid = s.slice(Math.floor(s.length * 0.2), Math.ceil(s.length * 0.8));
  return [0, 1, 2].map((k) => Math.round(mid.reduce((t, p) => t + p[k], 0) / mid.length)) as RGB;
}

/**
 * 把毛分成「白毛」和「其他（主毛色）」兩組各算一個顏色。橘白貓、黑白貓、有白胸口的狗，
 * 如果全部平均會變成灰灰淡淡的顏色；分開算，主色才會是牠真正的橘或黑。
 * 主毛色用白毛以外「全部」的點平均（虎斑的深條紋和底毛一起算）。照片（有 mask）和模板貼圖都用這個。
 */
export function palette(data: ArrayLike<number>, width: number, height: number, mask?: Uint8Array): Palette {
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 30000)));
  const px: RGB[] = [];
  for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) {
    const i = (y * width + x) * 4;
    if (data[i + 3] >= 128 && (!mask || mask[y * width + x])) px.push([data[i], data[i + 1], data[i + 2]]);
  }
  return px.length < 16 ? { main: [128, 128, 128], white: null, whiteShare: 0 } : splitWhite(px);
}

function splitWhite(px: RGB[]): Palette {
  const { cs, owner } = kmeans(px, 4);
  const whites = px.filter((_, i) => isWhite(cs[owner[i]]));
  const rest = px.filter((_, i) => !isWhite(cs[owner[i]]));
  const whiteShare = whites.length / px.length;
  // 白毛少於 8% 當作沒有（眼白、反光）；幾乎全白的就是白貓白狗，主色就是白
  const white = whiteShare >= 0.08 ? trimmedMean(whites) : null;
  const main = rest.length >= px.length * 0.1 ? trimmedMean(rest) : trimmedMean(whites);
  return { main, white, whiteShare };
}

/**
 * 去背景：框外面（照片四周）的顏色就是背景。把背景分 6 群，框裡跟任何一群都很像的點丟掉，剩下的就是狗。
 * 回傳每個像素是不是狗（1／0）。跟背景顏色很接近的毛（例如枯草地上的黃狗）也會被丟掉，但剩下的通常還夠算顏色。
 */
export function dogMask(data: ArrayLike<number>, width: number, height: number, dogBox: number[], near = 40): Uint8Array {
  // AI 的框常常沒框滿（只框到半隻），四邊各放寬 8%；多框到的背景會被下面去掉
  const [y0, x0, y1, x1] = toPx(grow(dogBox, 80), width, height);
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 20000)));
  const bg: RGB[] = [];
  for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) {
    if (x >= x0 && x < x1 && y >= y0 && y < y1) continue;
    const i = (y * width + x) * 4;
    bg.push([data[i], data[i + 1], data[i + 2]]);
  }
  const mask = new Uint8Array(width * height);
  const { cs } = bg.length >= 50 ? kmeans(bg, 6) : { cs: [] as RGB[] };
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = (y * width + x) * 4;
    if (data[i + 3] >= 128 && (!cs.length || nearest(cs, [data[i], data[i + 1], data[i + 2]]).d > near)) mask[y * width + x] = 1;
  }
  return mask;
}

/**
 * 框裡（有 mask 的話只算 mask 標成狗的點）的毛色：照亮度排序，去掉最暗和最亮各 20%（陰影、反光），其餘平均。
 * 不用「面積最大的顏色」：虎斑貓的深色條紋常常是最大的一群，會算得太暗；條紋和底毛混在一起的平均才是整體看起來的毛色。點太少回傳 null。
 */
export function boxColor(data: ArrayLike<number>, width: number, height: number, box: number[], mask?: Uint8Array): RGB | null {
  return boxSample(data, width, height, box, mask)?.color ?? null;
}

/**
 * 依部位上色用：框裡的「花色」（白毛以外）和用了幾個點。白底花貓的一隻腳常常一半白一半虎斑，
 * 全部平均會變灰；白毛交給模板自己的白（shader 不動白毛），這裡只算花色。整塊幾乎全白就回傳白。
 */
export function boxFur(data: ArrayLike<number>, width: number, height: number, box: number[], mask?: Uint8Array): { color: RGB; n: number } | null {
  const [y0, x0, y1, x1] = toPx(box, width, height);
  const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 20000)));
  const px: RGB[] = [];
  for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) {
    const i = (y * width + x) * 4;
    if (data[i + 3] >= 128 && (!mask || mask[y * width + x])) px.push([data[i], data[i + 1], data[i + 2]]);
  }
  // 貓狗沒有綠色的毛：去背邊緣混進來的草地丟掉
  const fur = px.filter(([r, g, b]) => !(g > r + 8 && g > b + 8));
  if (fur.length < 16) return null;
  const p = splitWhite(fur);
  return { color: p.main, n: fur.length * step * step };
}

/** 同 boxColor，另外回傳用了幾個點（多張照片合併時當權重） */
export function boxSample(data: ArrayLike<number>, width: number, height: number, box: number[], mask?: Uint8Array): { color: RGB; n: number } | null {
  const [y0, x0, y1, x1] = toPx(box, width, height);
  const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 20000)));
  const px: RGB[] = [];
  for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) {
    const i = (y * width + x) * 4;
    if (data[i + 3] >= 128 && (!mask || mask[y * width + x])) px.push([data[i], data[i + 1], data[i + 2]]);
  }
  if (px.length < 16) return null;
  px.sort((a, b) => lum(...a) - lum(...b));
  const mid = px.slice(Math.floor(px.length * 0.2), Math.ceil(px.length * 0.8));
  return { color: [0, 1, 2].map((k) => Math.round(mid.reduce((s, p) => s + p[k], 0) / mid.length)) as RGB, n: px.length * step * step };
}

/**
 * 把貼圖裡「跟某個原本顏色同一個色系」的像素，依比例換成對應的新顏色（每個顏色通道乘上 新/舊）。
 * pairs 是 [原本的顏色, 新顏色] 的清單，例如 [[模板的橘, 照片的主色], [模板的白, 照片的白]]。
 * 亮暗的比例不變，所以毛流、陰影都留著；色系差很多的（粉紅舌頭、黑鼻子、眼睛）不動。
 */
export function recolorPixels(src: ArrayLike<number>, dst: Uint8ClampedArray, pairs: [RGB, RGB][]) {
  const P = pairs.map(([base, target]) => {
    const bl = Math.max(1, lum(...base));
    return { bn: base.map((v) => v / bl), k: target.map((v, i) => v / Math.max(1, base[i])) };
  });
  for (let i = 0; i < dst.length; i += 4) {
    const r = src[i], g = src[i + 1], b = src[i + 2];
    const l = Math.max(1, lum(r, g, b));
    let nr = r, ng = g, nb = b, tw = 0;
    const ws = P.map(({ bn }) => {
      // 色系：亮度拿掉之後跟原本顏色差多少；很暗的像素看不出色系，不動
      const d = Math.hypot(r / l - bn[0], g / l - bn[1], b / l - bn[2]);
      return (1 - smooth(0.12, 0.3, d)) * smooth(8, 30, l);
    });
    for (const w of ws) tw += w;
    const norm = tw > 1 ? 1 / tw : 1;
    P.forEach(({ k }, j) => {
      const w = ws[j] * norm;
      nr += (Math.min(255, r * k[0]) - r) * w;
      ng += (Math.min(255, g * k[1]) - g) * w;
      nb += (Math.min(255, b * k[2]) - b) * w;
    });
    dst[i] = nr; dst[i + 1] = ng; dst[i + 2] = nb; dst[i + 3] = src[i + 3];
  }
}

const FEET = ["flFoot", "frFoot", "blFoot", "brFoot"].map((n) => BONES.indexOf(n as (typeof BONES)[number]));
const LEGS = BONES.flatMap((n, i) => (/^(fl|fr|bl|br)/.test(n) ? [i] : []));
const HEAD = BONES.indexOf("head");
const CHEST = BONES.indexOf("chest");
const NECK = BONES.indexOf("neck");

/** 每個點屬於「白襪子」和「白胸口」的程度（0～1）。pos 是模型座標（頭朝 +X、腳底 y=0）。 */
export function patchMasks(pos: ArrayLike<number>, skinIndex: ArrayLike<number>, skinWeight: ArrayLike<number>, skel: Skel) {
  const n = pos.length / 3;
  const sock = new Float32Array(n), chest = new Float32Array(n);
  const C = skel.rest[CHEST], N = skel.rest[NECK];
  const elbowY = (skel.legs[0].knee.y + skel.legs[1].knee.y) / 2;
  for (let i = 0; i < n; i++) {
    let foot = 0, leg = 0, head = 0;
    for (let j = 0; j < 4; j++) {
      const b = skinIndex[i * 4 + j], w = skinWeight[i * 4 + j];
      if (FEET.includes(b)) foot += w;
      if (LEGS.includes(b)) leg += w;
      if (b === HEAD) head += w;
    }
    sock[i] = smooth(0.3, 0.7, foot);
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    // 胸口：胸骨前面、兩隻前腳中間、手肘到脖子之間的一條
    chest[i] = smooth(C.x, C.x + 0.06, x) * (1 - smooth(0.03, 0.07, Math.abs(z))) * smooth(elbowY - 0.02, elbowY + 0.04, y)
      * (1 - smooth(N.y - 0.12, N.y - 0.04, y)) * (1 - smooth(0.2, 0.5, leg)) * (1 - smooth(0.2, 0.5, head));
  }
  return { sock, chest };
}

export type PatchUniforms = { patchColor: { value: THREE.Color }; sockOn: { value: number }; chestOn: { value: number }; furLum: { value: number } };

/**
 * 讓材質支援部位花色：把 mask 存成頂點屬性，在 shader 裡依貼圖亮度把那塊換成 patchColor。
 * furLum 是目前毛色的亮度（線性），用來保留原本的明暗。
 */
export function addPatches(geo: THREE.BufferGeometry, mat: THREE.Material, masks: { sock: Float32Array; chest: Float32Array }, u: PatchUniforms) {
  geo.setAttribute("patchSock", new THREE.BufferAttribute(masks.sock, 1));
  geo.setAttribute("patchChest", new THREE.BufferAttribute(masks.chest, 1));
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace("void main() {", "attribute float patchSock;\nattribute float patchChest;\nvarying float vSock;\nvarying float vChest;\nvoid main() {\nvSock = patchSock; vChest = patchChest;");
    sh.fragmentShader = sh.fragmentShader
      .replace("void main() {", "uniform vec3 patchColor;\nuniform float sockOn;\nuniform float chestOn;\nuniform float furLum;\nvarying float vSock;\nvarying float vChest;\nvoid main() {")
      .replace("#include <map_fragment>", `#include <map_fragment>
      float pm = max(vSock * sockOn, vChest * chestOn);
      float pl = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
      diffuseColor.rgb = mix(diffuseColor.rgb, patchColor * clamp(pl / max(furLum, 0.02), 0.0, 1.3), pm);`)
      // 依部位上色的頂點色只乘在花色上，白毛（亮、幾乎沒有彩度）保持原本的白
      .replace("#include <color_fragment>", `#ifdef USE_COLOR
      float wl = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
      float wc = (max(max(diffuseColor.r, diffuseColor.g), diffuseColor.b) - min(min(diffuseColor.r, diffuseColor.g), diffuseColor.b)) / max(wl, 0.001);
      diffuseColor.rgb *= mix(vColor.rgb, vec3(1.0), smoothstep(0.3, 0.45, wl) * (1.0 - smoothstep(0.2, 0.4, wc)));
      #endif`);
  };
  mat.needsUpdate = true;
}

/* ── 依部位上色：AI 框出的每個部位一個顏色，塗到模型同一個部位 ── */

const B = (n: string) => BONES.indexOf(n as (typeof BONES)[number]);
const TORSO = [B("pelvis"), B("spine"), B("chest")];
const TAILS = [B("tail1"), B("tail2"), B("tail3")];
const FRONT_LEG = [B("flUpper"), B("flLower"), B("frUpper"), B("frLower")];
const HIND_LEG = [B("blUpper"), B("blLower"), B("brUpper"), B("brLower")];
const FRONT_PAW = [B("flFoot"), B("frFoot")];
const HIND_PAW = [B("blFoot"), B("brFoot")];

/**
 * 模型每個點屬於各部位的比例（REGIONS 的順序，每點加起來是 1）。
 * 大部分直接看蒙皮跟著哪根骨頭；同一根骨頭再用位置細分：頭分頭頂和口鼻、身體分背和肚子、胸口另外切一塊。
 */
export function regionWeights(pos: ArrayLike<number>, skinIndex: ArrayLike<number>, skinWeight: ArrayLike<number>, skel: Skel): Float32Array {
  const R = REGIONS.length, n = pos.length / 3;
  const out = new Float32Array(n * R);
  const at = (r: Region) => REGIONS.indexOf(r);
  const H = skel.rest[HEAD], M = skel.mouth, P = skel.rest[B("pelvis")], C = skel.rest[CHEST], N = skel.rest[NECK];
  const hm = Math.max(0.03, H.distanceTo(M));
  const elbowY = (skel.legs[0].knee.y + skel.legs[1].knee.y) / 2;
  for (let i = 0; i < n; i++) {
    const w = new Float32Array(BONES.length);
    for (let j = 0; j < 4; j++) w[skinIndex[i * 4 + j]] += skinWeight[i * 4 + j];
    const sum = (bs: number[]) => bs.reduce((a, b) => a + w[b], 0);
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    const o = i * R;
    // 頭：離嘴巴近的是口鼻
    const muzzle = 1 - smooth(0.5, 0.95, Math.hypot(x - M.x, y - M.y, z - M.z) / hm);
    out[o + at("muzzle")] = w[HEAD] * muzzle;
    out[o + at("head")] = w[HEAD] * (1 - muzzle);
    // 身體：比脊椎線低一截的是肚子
    const t = Math.min(1, Math.max(0, (x - P.x) / Math.max(0.05, C.x - P.x)));
    const spineY = P.y + (C.y - P.y) * t;
    const back = smooth(spineY - 0.16, spineY - 0.06, y);
    // 胸口：胸骨前面、手肘到脖子之間
    const chest = smooth(C.x - 0.02, C.x + 0.05, x) * smooth(elbowY - 0.03, elbowY + 0.03, y) * (1 - smooth(N.y - 0.06, N.y + 0.02, y)) * (1 - smooth(0.08, 0.14, Math.abs(z)));
    const torso = sum(TORSO), neck = w[NECK];
    out[o + at("chest")] = (torso + neck) * chest;
    out[o + at("neck")] = neck * (1 - chest);
    out[o + at("back")] = torso * (1 - chest) * back;
    out[o + at("belly")] = torso * (1 - chest) * (1 - back);
    out[o + at("tail")] = sum(TAILS);
    out[o + at("frontLeg")] = sum(FRONT_LEG);
    out[o + at("frontPaw")] = sum(FRONT_PAW);
    out[o + at("hindLeg")] = sum(HIND_LEG);
    out[o + at("hindPaw")] = sum(HIND_PAW);
    let s = 0;
    for (let r = 0; r < R; r++) s += out[o + r];
    if (s > 0) for (let r = 0; r < R; r++) out[o + r] /= s;
  }
  return out;
}

const toLinear = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };

/** 模板貼圖上每個部位原本的平均顏色（線性），用每個點的 UV 去貼圖上取色。 */
export function templateRegionColors(uv: ArrayLike<number>, weights: Float32Array, tex: ArrayLike<number>, tw: number, th: number): RGB[] {
  const R = REGIONS.length, n = uv.length / 2;
  const acc = REGIONS.map(() => [0, 0, 0, 0]);
  for (let i = 0; i < n; i++) {
    // glTF 的 UV 原點在左上，v 往下
    const px = Math.min(tw - 1, Math.max(0, Math.floor((uv[i * 2] - Math.floor(uv[i * 2])) * tw)));
    const py = Math.min(th - 1, Math.max(0, Math.floor((uv[i * 2 + 1] - Math.floor(uv[i * 2 + 1])) * th)));
    const k = (py * tw + px) * 4;
    if (isWhite([tex[k], tex[k + 1], tex[k + 2]])) continue; // 白毛不換色，不算進模板的花色
    const c = [toLinear(tex[k]), toLinear(tex[k + 1]), toLinear(tex[k + 2])];
    for (let r = 0; r < R; r++) {
      const w = weights[i * R + r];
      if (!w) continue;
      acc[r][0] += c[0] * w; acc[r][1] += c[1] * w; acc[r][2] += c[2] * w; acc[r][3] += w;
    }
  }
  return acc.map((a) => (a[3] ? [a[0] / a[3], a[1] / a[3], a[2] / a[3]] : [0.5, 0.5, 0.5]) as RGB);
}

/**
 * 每個點要乘上的顏色（頂點色）：各部位「照片顏色 ÷ 模板原本顏色」依比例混合。
 * 貼圖本來的明暗、毛流、條紋都還在，只是整個部位的色調換成照片的；部位交界依蒙皮自然漸層。
 */
export function regionMultipliers(weights: Float32Array, tpl: RGB[], target: Record<Region, RGB>): Float32Array {
  const R = REGIONS.length, n = weights.length / R;
  const ratio = REGIONS.map((r, k) => target[r].map((v, c) => Math.min(6, toLinear(v) / Math.max(0.004, tpl[k][c]))));
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) for (let r = 0; r < R; r++) {
    const w = weights[i * R + r];
    if (!w) continue;
    out[i * 3] += ratio[r][0] * w; out[i * 3 + 1] += ratio[r][1] * w; out[i * 3 + 2] += ratio[r][2] * w;
  }
  return out;
}

/** 把 mask 往內縮 r 個像素（去背的邊緣常常混到背景） */
export function erode(mask: Uint8Array, w: number, h: number, r = 2): Uint8Array {
  const a = new Uint8Array(mask.length), out = new Uint8Array(mask.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let ok = 1;
    for (let k = -r; k <= r && ok; k++) { const xx = x + k; ok = xx >= 0 && xx < w ? mask[y * w + xx] : 0; }
    a[y * w + x] = ok;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let ok = 1;
    for (let k = -r; k <= r && ok; k++) { const yy = y + k; ok = yy >= 0 && yy < h ? a[yy * w + x] : 0; }
    out[y * w + x] = ok;
  }
  return out;
}

/**
 * 用毛孩自己的白毛當白色基準：照片偏暗、偏綠時，白毛量起來會是灰灰綠綠的，
 * 每個通道乘上「235 ÷ 白毛」就把亮度和偏色一起拉回來。白毛太少（< 8%）就不調。
 */
export function whiteGain(white: RGB | null): RGB {
  if (!white) return [1, 1, 1];
  return white.map((v) => Math.min(1.8, Math.max(0.8, 235 / Math.max(1, v)))) as RGB;
}
