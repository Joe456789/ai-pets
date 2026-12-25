/**
 * 動作控制：依移動速度、姿勢和觸發的動作，算出每一格的姿勢參數（Frame）。
 * 所有數值都經過彈簧平滑，動作之間不會跳。
 * 姿勢照真的貓狗換的順序一步一步來：站 ↔ 坐 ↔ 趴 ↔ 側躺 ↔ 翻肚（站著要躺下會先坐、再趴、再側躺；起來也是倒著來）。
 */
import type { Temper } from "@/lib/personality";
import { dutyOf, restFrame, type Frame } from "@/lib/petSkeleton";

/** 會一直維持的姿勢：站、坐、趴、側躺、翻肚 */
export type Posture = "stand" | "sit" | "down" | "side" | "belly";
/**
 * 一次性的動作，做完回到原本的姿勢。
 * sit 坐一下就起來（要一直坐著用 setPosture）、hop 原地開心跳兩下、jump 往前跳一大步、wag 搖尾巴、tilt 歪頭、
 * shake 抖一抖、spin 轉一圈、paw 握手、beg 拜託、bow 邀你玩（前低後高）、stretch 伸懶腰（先伸前腳、再伸後腳）、rollover 翻滾、sniff 低頭聞聞、
 * scratch 坐著用後腳抓癢、circle 躺下前在原地慢慢繞一圈（低頭聞位置）、wiggle 翻肚扭一扭
 */
export type PetAct = "sit" | "hop" | "jump" | "wag" | "tilt" | "shake" | "spin" | "paw" | "beg" | "bow" | "stretch" | "rollover" | "sniff" | "scratch" | "circle" | "wiggle";

/** 姿勢的順序：只能跟隔壁的互換 */
export const POSTURES: Posture[] = ["stand", "sit", "down", "side", "belly"];
/** 做這個動作要先擺成的姿勢（沒列的站、坐、趴都可以做） */
const NEED: Partial<Record<PetAct, Posture>> = {
  hop: "stand", jump: "stand", shake: "stand", spin: "stand", bow: "stand", stretch: "stand", sniff: "stand", circle: "stand",
  paw: "sit", beg: "sit", scratch: "sit", rollover: "down", wiggle: "belly",
};
export const ACT_LEN: Record<PetAct, number> = {
  sit: 3.4, hop: 1.1, jump: 1.15, wag: 1.8, tilt: 1.5, shake: 1.3, spin: 2.0, paw: 2.6, beg: 2.8, bow: 2.0, stretch: 4.2, rollover: 2.4, sniff: 3.2,
  scratch: 3.2, circle: 3.0, wiggle: 2.6,
};

type Spring = { x: number; v: number };
const sp = (x = 0): Spring => ({ x, v: 0 });
const TAU = Math.PI * 2;

/** 臨界阻尼彈簧：平順地追上目標、不會晃過頭。omega 越大越快。 */
export function spring(s: Spring, target: number, omega: number, dt: number) {
  const d = s.x - target;
  const e = Math.exp(-omega * dt);
  const t = (s.v + omega * d) * dt;
  s.x = target + (d + t) * e;
  s.v = (s.v - omega * t) * e;
  return s.x;
}

export type AnimState = {
  t: number; act: PetAct | null; actT: number;
  sit: Spring; amp: Spring; trot: Spring; gallop: Spring; stride: Spring; look: Spring; tilt: Spring; nod: Spring; tailUp: Spring; wagAmp: Spring;
  /** lie：0 沒躺 ~ 1 躺著；rho：躺著時身體轉到哪（0 趴著、π/2 側躺、π 翻肚）。兩個分開平滑，換躺姿時才不會半途浮起來 */
  lie: Spring; rho: Spring;
  sleep: Spring; bow: Spring; beg: Spring; paw: Spring; sniff: Spring; bend: Spring; curl: Spring; reach: Spring; kick: Spring; scratch: Spring;
  /** 現在正在換成（或已經是）的姿勢；goal 是最後要停在的姿勢，中間會一步一步經過；prev 是從哪個姿勢換過來的 */
  posture: Posture; goal: Posture; prev: Posture;
  /** 等姿勢擺好才要做的動作（例如站著叫牠握手：先坐下再握手） */
  pending: PetAct | null;
  /** 動作做完要換成的姿勢（例如繞一圈再趴下）；有新的指令就取消 */
  then: Posture | null;
  /** 這個姿勢已經維持幾秒 */
  still: number;
  sideDir: number; pawSide: number; spinDir: number; scratchSide: number;
  /** 鏡頭在牠哪一邊：+1 左邊、-1 右邊、0 正前方或正後方。抓癢時用靠鏡頭那一側的後腳，抓的樣子才看得到 */
  toward: number;
  phase: number; freq: number; wag: number; breath: number;
  tiltDir: number; nextTilt: number; nextGlance: number; glance: number; glanceUntil: number;
  /** 自己找事做的倒數（秒） */
  brain: number;
  /** 0 ~ 1 多累：醒著時慢慢變累、累了就想躺下睡；睡著時恢復，睡飽了就起來 */
  tired: number;
  /** 剛睡醒：站起來後先伸個懶腰、抖一抖 */
  woke: boolean;
  frame: Frame;
};

export const newAnim = (): AnimState => ({
  t: 0, act: null, actT: 0,
  sit: sp(), amp: sp(), trot: sp(), gallop: sp(), stride: sp(), look: sp(), tilt: sp(), nod: sp(), tailUp: sp(), wagAmp: sp(0.15),
  lie: sp(), rho: sp(), sleep: sp(), bow: sp(), beg: sp(), paw: sp(), sniff: sp(), bend: sp(), curl: sp(), reach: sp(), kick: sp(), scratch: sp(),
  posture: "stand", goal: "stand", prev: "stand", pending: null, then: null, still: 0,
  sideDir: 1, pawSide: 1, spinDir: 1, scratchSide: 1, toward: 0,
  phase: 0, freq: 1.6, wag: 0, breath: 0,
  tiltDir: 1, nextTilt: 5, nextGlance: 3, glance: 0, glanceUntil: 0,
  brain: 5, tired: 0.15, woke: false,
  frame: restFrame(),
});

/**
 * 往前跳的時間軸（秒）：蹲低蓄力 → 後腳蹬、前半身先抬起 → 空中收腳 → 前腳先落地 → 蹲一下緩衝。
 * 回傳這一刻的身體高度、蹲低、前高後低、收腳，以及往前移動的速度（身高／秒）。
 */
export function jumpCurve(t: number) {
  const C = 0.26, P = 0.4, L = 0.86, E = 1.15; // 蹲完、離地、落地、結束
  const H = 0.34; // 最高點（身高的比例）
  let lift = 0, crouch = 0, rock = 0, tuck = 0, fwd = 0;
  if (t < C) {
    const u = t / C;
    crouch = 0.09 * Math.sin((u * Math.PI) / 2);
    rock = -0.03 * u;
  } else if (t < P) {
    const u = (t - C) / (P - C);
    crouch = 0.09 * (1 - u);
    rock = -0.03 + 0.15 * u;
    lift = 0.05 * u * u;
    fwd = 1.6 * u;
  } else if (t < L) {
    const u = (t - P) / (L - P);
    lift = 0.05 + (H - 0.05) * Math.sin(u * Math.PI) * (u < 0.5 ? 1 : 1 - 0.15 * (u - 0.5));
    rock = 0.12 - 0.26 * u;
    tuck = Math.sin(Math.min(1, u * 1.4) * Math.PI * 0.5) * (1 - Math.max(0, (u - 0.7) / 0.3));
    fwd = 1.6;
  } else if (t < E) {
    const u = (t - L) / (E - L);
    crouch = 0.07 * Math.sin(u * Math.PI);
    rock = -0.14 * (1 - u);
    fwd = 1.6 * (1 - u) * 0.4;
  }
  return { lift, crouch, rock, tuck, fwd };
}

/** 正在往前跳的話，這一刻要往前移動多快（身高／秒）；在 AR 場景裡讓牠真的跳過去。 */
export const jumpTravel = (s: AnimState) => (s.act === "jump" ? jumpCurve(s.actT).fwd : 0);

/** 正在轉圈（或躺下前繞圈）的話，這一刻每秒要轉多少（弧度，從上面看逆時針為正）；畫面要把整隻跟著轉。轉完剛好一圈。 */
export function spinTurn(s: AnimState) {
  if (s.act !== "spin" && s.act !== "circle") return 0;
  const T = ACT_LEN[s.act], u = Math.min(1, s.actT / T);
  return s.spinDir * (TAU / T) * (Math.PI / 2) * Math.sin(Math.PI * u);
}

const isLying = (p: Posture) => p === "down" || p === "side" || p === "belly";
const rhoOf = (p: Posture) => (p === "side" ? Math.PI / 2 : p === "belly" ? Math.PI : 0);
/** 這個姿勢已經擺好了嗎 */
export function reached(s: AnimState, p: Posture, tol = 0.08) {
  if (!isLying(p)) return s.lie.x < tol && Math.abs(s.sit.x - (p === "sit" ? 1 : 0)) < tol;
  return s.lie.x > 1 - tol && Math.abs(s.rho.x - rhoOf(p)) < tol * 1.6;
}
/** 可以做這個動作了嗎：姿勢已經擺好（只需要站著的動作，剛起身還沒站直也可以開始，起身和動作會接在一起） */
function ready(s: AnimState, need: Posture) {
  if (s.posture !== need || s.goal !== need) return false;
  return need === "stand" ? s.lie.x < 0.15 : reached(s, need, 0.15);
}
/** 已經站好、可以走路了嗎。畫面要等這個變成 true 才真的移動牠，躺著的時候才不會在地上滑。 */
export const canWalk = (s: AnimState) => s.posture === "stand" && s.goal === "stand" && s.lie.x < 0.2 && s.sit.x < 0.35;

/** 換成這個姿勢並一直維持。 */
export function setPosture(s: AnimState, p: Posture) {
  s.then = null;
  // 正在「坐一下」：要趴、要躺就從坐姿接下去，不用先站起來
  if (s.act === "sit") {
    s.act = null;
    if (p !== "stand") { s.posture = "sit"; s.prev = "stand"; }
  }
  s.goal = p;
  if (s.pending && NEED[s.pending] && NEED[s.pending] !== p) s.pending = null;
  if (s.act && NEED[s.act] && NEED[s.act] !== p) s.act = null;
}

function start(s: AnimState, act: PetAct) {
  s.act = act;
  s.actT = 0;
  if (act === "tilt") s.tiltDir = Math.random() < 0.5 ? -1 : 1;
  if (act === "paw") s.pawSide = -s.pawSide; // 左右腳輪流
  // 抓癢：用靠鏡頭那一側的後腳（牠的左邊是 -Z）；鏡頭在正前方就左右輪流
  if (act === "scratch") s.scratchSide = s.toward ? -s.toward : -s.scratchSide;
  if (act === "spin" || act === "circle") s.spinDir = Math.random() < 0.5 ? -1 : 1;
  if (act === "rollover") s.sideDir = Math.random() < 0.5 ? -1 : 1;
}

export function triggerAct(s: AnimState, act: PetAct) {
  s.then = null;
  // 站著時「坐下」是坐一下就起來；已經坐著、趴著時就是換成坐姿
  if (act === "sit") {
    if (s.goal === "stand" && s.posture === "stand") start(s, "sit");
    else setPosture(s, "sit");
    return;
  }
  const need = NEED[act];
  if (need && !ready(s, need)) {
    setPosture(s, need);
    s.pending = act;
    return;
  }
  if (s.act === "sit") s.act = null;
  start(s, act);
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const ease = (x: number) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

export type AnimInput = {
  /** 移動速度，單位是「身高／秒」（公尺／秒 ÷ 身高） */
  speed: number;
  /** 你（鏡頭）在牠的哪個方向：0 = 正前方，正值 = 牠的左手邊 */
  look: number;
  /** 模型的頭原本朝的方向（Skel.headYaw） */
  restLook: number;
  /** 正在原地轉身（腳要跟著踏步） */
  turning?: boolean;
  /** 多在意你：1 = 一直看著你（預設），0 = 看自己的前方。一直盯著人看會讓人不舒服，鏡頭模式會時看時不看。 */
  gaze?: number;
  /** 側躺久了會不會睡著（預設會） */
  sleepy?: boolean;
};

export function stepAnim(s: AnimState, dt: number, o: AnimInput): Frame {
  s.t += dt;
  const moving = o.speed > 0.05;
  const side = Math.abs(wrap(o.look));
  s.toward = side > 0.15 && side < 2.9 ? Math.sign(wrap(o.look)) : 0;
  // 要走路就先起來
  if (moving && s.goal !== "stand") setPosture(s, "stand");
  if (moving) s.then = null;
  if (s.act) {
    s.actT += dt;
    const need = NEED[s.act];
    if ((moving && (s.act === "sit" || (need && need !== "stand"))) || s.actT > ACT_LEN[s.act]) {
      s.act = null;
      if (s.then) { const p = s.then; setPosture(s, p); }
    }
  }
  // 姿勢一步一步換：前一步擺好了才換下一步；要往回換就直接掉頭
  if (s.posture !== s.goal) {
    const i = POSTURES.indexOf(s.posture), d = Math.sign(POSTURES.indexOf(s.goal) - i);
    if (s.prev !== s.posture && POSTURES.indexOf(s.prev) === i + d) {
      s.prev = s.posture;
      s.posture = POSTURES[i + d];
      s.still = 0;
    } else if (reached(s, s.posture, 0.1)) {
      s.prev = s.posture;
      s.posture = POSTURES[i + d];
      s.still = 0;
    }
  }
  if (s.pending && ready(s, NEED[s.pending] ?? s.posture)) {
    const a = s.pending;
    s.pending = null;
    start(s, a);
  }
  s.still += dt;
  const act = s.act;
  const u = act ? Math.min(1, s.actT / ACT_LEN[act]) : 0;
  // 動作的強度：前 a 的時間慢慢出來、b 之後慢慢收回去
  const env = (a: number, b: number) => ease(u / a) * (1 - ease((u - b) / (1 - b)));
  // 動作中間的一段：a ~ b 慢慢出來、c ~ d 慢慢收回去
  const win = (a: number, b: number, c: number, d: number) => ease((u - a) / (b - a)) * (1 - ease((u - c) / (d - c)));
  // 伸懶腰：前半段前腳往前伸、屁股翹高；後半段身體往前推、胸口抬起、後腳往後伸，其中一隻後腳往後抬
  const stretch = act === "stretch";
  const front = stretch ? win(0.02, 0.2, 0.38, 0.55) : 0;
  const back = stretch ? win(0.42, 0.58, 0.82, 0.97) : 0;
  const f = s.frame;
  const P = s.posture;

  // 姿勢：躺著時底下的姿勢維持坐姿（躺下、起來都經過坐姿）
  const sitting = act === "sit" || P !== "stand";
  const up = POSTURES.indexOf(s.goal) < POSTURES.indexOf(P) || (s.goal === "stand" && P === "stand");
  const sit = spring(s.sit, sitting ? 1 : 0, sitting ? 5.5 : 8, dt);
  const lying = clamp(spring(s.lie, isLying(P) ? 1 : 0, up ? 6.5 : 4.2, dt), 0, 1);
  const rho = clamp(spring(s.rho, isLying(P) ? rhoOf(P) : s.rho.x, up ? 5.5 : 3.6, dt), 0, Math.PI);
  // 換成 solvePose 用的三個比例（加起來＝lying，混合出來的轉角剛好是 rho）
  const h = Math.PI / 2;
  f.side = rho <= h ? lying * (rho / h) : lying * (2 - rho / h);
  f.belly = rho <= h ? 0 : lying * (rho / h - 1);
  f.down = lying - f.side - f.belly;
  // 側躺一陣子就睡著；有事就醒
  const asleep = P === "side" && s.goal === "side" && s.still > 3 && !act && o.sleepy !== false;
  f.sleep = spring(s.sleep, asleep ? 1 : 0, asleep ? 0.8 : 4, dt);
  if (f.sleep > 0.6) s.woke = true;
  f.sideDir = s.sideDir;

  // 步伐：走路四隻腳輪流，快了變成對角線小跑，再快就是奔跑；步長＝速度 × 腳踩地的時間，腳才不會滑
  const trot = spring(s.trot, o.speed > 1.5 ? 1 : 0, 6, dt);
  const gallop = spring(s.gallop, o.speed > 3.2 ? 1 : 0, 5, dt);
  const beta = dutyOf(trot, gallop);
  const spinning = act === "spin" || act === "circle";
  if (moving) {
    const walkTrot = (1.0 + 0.6 * o.speed) * (1 - trot) + (2.3 + 0.3 * o.speed) * trot;
    const maxStride = 0.42 + 0.1 * gallop;
    // 步長到上限了就踩快一點，腳才不會在地上滑
    s.freq = Math.max(Math.min(3.4, walkTrot * (1 - gallop) + 2.6 * gallop), (o.speed * beta) / maxStride);
    spring(s.stride, Math.min(maxStride, (o.speed * beta) / s.freq), 14, dt);
  } else {
    spring(s.stride, 0, 8, dt);
    if (o.turning) s.freq = 2.2;
    if (spinning) s.freq = act === "circle" ? 2.0 : 2.8;
  }
  // 躺著、坐著不踏步
  const canStep = lying < 0.3 && sit < 0.3;
  const amp = spring(s.amp, canStep ? (moving ? 1 : o.turning || spinning ? 0.5 : 0) : 0, moving ? 12 : 9, dt);
  if (amp > 0.03) s.phase += s.freq * dt;

  // 頭：偶爾自己左右張望、歪頭；睡著了就不動
  const awake = 1 - f.sleep;
  if (!moving && !act && s.t > s.nextGlance) {
    s.glance = (Math.random() - 0.5) * 0.9;
    s.glanceUntil = s.t + 1.2 + Math.random();
    s.nextGlance = s.glanceUntil + 3 + Math.random() * 4;
  }
  const glance = s.t < s.glanceUntil && !moving ? s.glance : 0;
  // 頭一直看著你（走路時也是）；你在牠正後方時轉不過去，就看前面。頭最多左右各轉約 85 度
  const toYou = Math.abs(wrap(o.look)) < 2.1 ? clamp(wrap(o.look), -1.5, 1.5) * (o.gaze ?? 1) : 0;
  const want = clamp((toYou + glance) * awake, -1.5, 1.5);
  f.look = spring(s.look, clamp(want - o.restLook * awake, -1.7, 1.7), moving ? 6 : 4.5, dt);
  if (!moving && !act && !s.pending && s.t > s.nextTilt && P !== "side" && P !== "belly") {
    triggerAct(s, "tilt");
    s.nextTilt = s.t + 6 + Math.random() * 6;
  }
  const tilting = act === "tilt" ? Math.sin(u * Math.PI) : 0;
  const shake = act === "shake" ? env(0.12, 0.78) : 0;
  const shakeW = s.actT * TAU * 4.6;
  f.tilt = spring(s.tilt, tilting * 0.42 * s.tiltDir + (act === "paw" ? 0.16 * s.pawSide * env(0.2, 0.8) : 0), 9, dt) + shake * 0.5 * Math.sin(shakeW + 0.9);
  f.roll = shake * 0.48;
  f.rollW = shakeW;
  const nodTo = sitting ? -0.12 : moving ? 0.06 : 0;
  // 伸懶腰前半段頭稍低、後半段抬頭往上看；繞圈時低頭聞地上
  const nodAct = act === "bow" ? -0.14 * env(0.2, 0.8) : stretch ? 0.16 * front - 0.25 * back : act === "circle" ? 0.22 * env(0.15, 0.8) : 0;
  f.nod = spring(s.nod, nodTo + nodAct, 5, dt) + amp * 0.03 * Math.sin(s.phase * Math.PI * 4)
    + (act === "sniff" || act === "circle" ? 0.035 * Math.sin(s.actT * TAU * 7) * env(0.15, 0.85) : 0)
    + (act === "beg" ? 0.05 * Math.sin(s.actT * TAU * 2.2) * env(0.25, 0.8) : 0);

  // 尾巴：平常慢慢搖，開心時翹起來快速搖；伸懶腰時放低，睡著了幾乎不動
  const happy = act === "wag" || act === "hop" || act === "jump" || act === "bow" || act === "spin" || act === "paw" || act === "beg" || act === "rollover" || act === "wiggle";
  const run = trot > 0.5;
  f.wagAmp = spring(s.wagAmp, f.sleep > 0.5 ? 0.02 : happy ? 0.5 : shake ? 0.35 : run ? 0.22 : 0.14, 6, dt);
  s.wag += dt * (happy || shake ? 14 : run ? 8 : f.sleep > 0.5 ? 1 : 3);
  f.tailUp = spring(s.tailUp, happy ? 0.6 : run ? 0.45 : act === "stretch" ? -0.1 : 0.05, 5, dt);
  f.wag = s.wag;

  // 其他動作
  f.bow = spring(s.bow, act === "bow" ? env(0.18, 0.75) : front, stretch ? 6 : 9, dt);
  f.reach = spring(s.reach, back, 6, dt);
  f.kick = spring(s.kick, stretch ? win(0.55, 0.66, 0.76, 0.88) : 0, 8, dt);
  f.scratch = spring(s.scratch, act === "scratch" ? env(0.15, 0.82) : 0, 9, dt);
  f.scratchW = s.actT * TAU * 5.5;
  f.scratchSide = s.scratchSide;
  f.beg = spring(s.beg, act === "beg" ? env(0.2, 0.82) : 0, 7, dt);
  f.paw = spring(s.paw, act === "paw" ? env(0.18, 0.78) : 0, 9, dt);
  f.pawSide = s.pawSide;
  f.sniff = spring(s.sniff, act === "sniff" ? env(0.15, 0.85) : 0, 5, dt);
  f.bend = spring(s.bend, spinning ? s.spinDir * (act === "circle" ? 0.45 : 0.55) * env(0.15, 0.8) : 0, 8, dt);
  // 翻肚扭一扭：背貼著地左右滾、腳稍微收起來
  const wiggle = act === "wiggle" ? env(0.12, 0.85) : 0;
  f.curl = spring(s.curl, act === "rollover" ? env(0.12, 0.85) : 0.35 * wiggle, 8, dt);
  f.over = act === "rollover" ? TAU * ease((u - 0.12) / 0.76) : 0.38 * wiggle * Math.sin(s.actT * TAU * 1.25);

  // 跳兩下：先蹲、再跳；往前跳：照 jumpCurve 的時間軸
  let lift = 0, crouch = 0, rock = 0, tuck = 0;
  if (act === "hop" && s.actT < 1.0) {
    const k = s.actT % 0.5;
    if (k < 0.12) crouch = 0.045 * Math.sin((Math.PI * k) / 0.12);
    else {
      const v = (k - 0.12) / 0.38;
      lift = 0.13 * Math.sin(Math.PI * v);
      tuck = 0.45 * Math.sin(Math.PI * v);
      rock = 0.04 * Math.sin(Math.PI * v);
    }
  } else if (act === "jump") {
    ({ lift, crouch, rock, tuck } = jumpCurve(s.actT));
  }
  crouch += shake * 0.012;
  // 奔跑時身體一伸一縮：後腳往前收時弓背、伸展時拉直，前半身跟著一上一下
  const g = gallop * amp;
  const gp = s.phase * Math.PI * 2;
  f.flex = g * 0.14 * Math.sin(gp + 0.6) - 0.08 * front - 0.1 * back;
  rock += g * 0.035 * Math.sin(gp - 0.9);
  lift += g * 0.03 * Math.max(0, Math.sin(gp * 1 + 2.2));
  f.lift = lift;
  f.crouch = crouch;
  f.rock = rock;
  f.tuck = tuck;
  f.gallop = gallop;

  s.breath += dt * (run ? 8 : moving ? 5 : f.sleep > 0.5 ? 1.3 : 2.2);
  f.breath = s.breath;
  f.sit = sit;
  f.amp = amp;
  f.trot = trot;
  f.stride = s.stride.x;
  f.phase = s.phase;
  return f;
}

/**
 * 沒人叫牠做事時自己找事做：依個性決定多常聞聞、搖尾巴、坐下、趴下、睡一下、伸懶腰、抖一抖。
 * 每一格呼叫一次；正在照指令做事、或正在移動時不要呼叫。
 */
export function idleStep(s: AnimState, dt: number, tp: Temper = { energy: 0.45, affection: 0.45, calm: 0.35, curious: 0.35 }) {
  // 累了就想躺、睡飽了就起來：醒著時慢慢變累（越有活力撐越久），睡著時恢復得快，趴著休息恢復得慢
  const lying = s.posture === "down" || s.posture === "side" || s.posture === "belly";
  const rate = s.frame.sleep > 0.5 ? -1 / 45 : lying ? -1 / 300 : 1 / (60 + 100 * tp.energy);
  s.tired = clamp(s.tired + rate * dt, 0, 1);
  s.brain -= dt;
  if (s.act || s.pending || s.posture !== s.goal || s.brain > 0) return;
  const P = s.posture;
  const act = (a: PetAct) => () => triggerAct(s, a);
  const go = (p: Posture) => () => setPosture(s, p);
  const stay = () => undefined;
  // 真的狗躺下前常會在原地繞一圈，邊走邊低頭聞
  const circleDown = () => { triggerAct(s, "circle"); s.then = "down"; };
  const pick = (opts: [number, () => void][]) => {
    let x = Math.random() * opts.reduce((a, o) => a + o[0], 0);
    for (const [w, run] of opts) if ((x -= w) <= 0) return run();
  };
  // rest：想休息的程度、up：還有精神的程度（都跟著 tired 變）
  const T = s.tired, rest = 0.25 + 2.5 * T * T, up = 1.3 - T;
  if (P === "stand" && s.woke) {
    // 剛睡醒站起來：先伸個懶腰、抖一抖
    s.woke = false;
    pick([[0.6, act("stretch")], [0.5, act("shake")], [0.15, act("sniff")]]);
  } else if (P === "stand") pick([
    [(0.8 + tp.curious * 2) * up, act("sniff")], [0.5 + tp.curious, act("tilt")], [0.5 + tp.affection * 1.5, act("wag")],
    [0.3 * up, act("shake")], [(0.2 + tp.energy * 0.5) * up, act("bow")], [0.2, act("stretch")], [(0.1 + tp.energy * 0.4) * up, act("spin")], [0.15, act("scratch")],
    [(0.3 + tp.calm) * rest, go("sit")], [(0.1 + tp.calm * 0.4) * rest, go("down")], [(0.15 + tp.calm * 0.4) * rest, circleDown],
  ]);
  else if (P === "sit") pick([
    [0.7 + tp.curious, act("tilt")], [0.5 + tp.affection, act("wag")], [0.35, act("scratch")],
    [(0.3 + tp.calm) * rest, go("down")], [(0.4 + tp.energy * 1.5) * up, go("stand")],
  ]);
  else if (P === "down") pick([
    [0.5 + tp.curious, act("tilt")], [0.4 + tp.affection, act("wag")], [(0.2 + tp.calm) * rest, go("side")],
    [(0.1 + tp.energy * 0.3) * up, act("rollover")], [(0.3 + tp.energy) * up, go("sit")], [(0.2 + tp.energy) * up, go("stand")],
  ]);
  else if (P === "side") pick([[(0.2 + tp.calm) * rest * 1.5, stay], [(0.4 + tp.energy) * up, go("down")], [(0.1 + tp.affection * 0.4) * up, go("belly")]]);
  else pick([[s.still < 4 ? 0.6 : 0.1, act("wiggle")], [0.6, go("side")], [0.5, go("down")]]);
  // 下一次：看接下來要待的姿勢。越安靜隔越久，睡覺時更久；翻肚只是撒嬌一下
  const G = s.goal;
  s.brain = G === "belly" ? 3 + Math.random() * 3 : (G === "side" ? 14 : 5) + Math.random() * 7 + tp.calm * 5;
}
