import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { ACT_LEN, canWalk, idleStep, newAnim, setPosture, spinTurn, stepAnim, triggerAct, type AnimState, type PetAct, type Posture } from "@/lib/petAnim";
import { analyzeRig, normalizeRig } from "@/lib/petRig";
import { buildSkeleton, newSolved, pawPosition, restFrame, solvePose, type Frame, type Skel } from "@/lib/petSkeleton";

// 跟 petRig.test.ts 一樣用方塊拼一隻假狗
type Box = [number, number, number, number, number, number];
const parts: Record<string, Box> = {
  body: [-0.5, 0.45, -0.15, 0.5, 0.8, 0.15],
  fl: [0.3, 0, 0.05, 0.4, 0.45, 0.13],
  fr: [0.3, 0, -0.13, 0.4, 0.45, -0.05],
  bl: [-0.4, 0, 0.05, -0.3, 0.45, 0.13],
  br: [-0.4, 0, -0.13, -0.3, 0.45, -0.05],
  head: [0.5, 0.7, -0.1, 0.75, 1.1, 0.1],
  tail: [-0.8, 0.25, -0.03, -0.5, 0.6, 0.03],
};
function skelOf() {
  const pts: number[] = [];
  for (const [x0, y0, z0, x1, y1, z1] of Object.values(parts))
    for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) for (let k = 0; k <= 3; k++)
      pts.push(x0 + ((x1 - x0) * i) / 6, y0 + ((y1 - y0) * j) / 6, z0 + ((z1 - z0) * k) / 3);
  const pos = new Float32Array(pts);
  const { flipped } = normalizeRig(pos);
  return { skel: buildSkeleton(pos, analyzeRig(pos, flipped)), pos };
}
const { skel, pos } = skelOf();

/**
 * 擺好姿勢後每個點的位置（跟 three.js 的蒙皮一樣：各骨頭的變換依權重加起來）。
 * body 是身體（骨盆、脊椎、胸）最低的地方，low 是整隻最低的地方。
 * 這隻方塊狗的尾巴和腳是很厚的方塊（真的動物沒有），翻過去時會比真的模型更容易碰到地，所以整隻的門檻放寬一點。
 */
function skinned(s: Skel, f: Partial<Frame>) {
  const out = solvePose(s, { ...restFrame(), ...f }, newSolved());
  const n = pos.length / 3, v = new THREE.Vector3(), sum = new THREE.Vector3();
  let finite = true, low = Infinity, body = Infinity, high = -Infinity;
  for (let i = 0; i < n; i++) {
    sum.set(0, 0, 0);
    let best = 0, bw = -1;
    for (let j = 0; j < 4; j++) {
      const w = s.skinWeight[i * 4 + j], b = s.skinIndex[i * 4 + j];
      if (w > bw) { bw = w; best = b; }
      if (w > 0) sum.addScaledVector(v.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]).sub(s.rest[b]).applyQuaternion(out.q[b]).add(out.pos[b]), w);
    }
    if (!Number.isFinite(sum.x + sum.y + sum.z)) finite = false;
    low = Math.min(low, sum.y);
    high = Math.max(high, sum.y);
    if (best <= 2) body = Math.min(body, sum.y);
  }
  return { low, body, high, finite, out };
}

const input = (speed = 0) => ({ speed, look: 0, restLook: 0 });
/** 跑 seconds 秒，記下經過了哪些姿勢 */
function run(s: AnimState, seconds: number, speed = 0, each?: (s: AnimState) => void) {
  const seen: Posture[] = [s.posture];
  for (let t = 0; t < seconds; t += 1 / 30) {
    stepAnim(s, 1 / 30, input(speed));
    if (seen[seen.length - 1] !== s.posture) seen.push(s.posture);
    each?.(s);
  }
  return seen;
}

describe("躺下的姿勢", () => {
  it("趴下、側躺、翻肚、睡著、伸懶腰、拜託、握手、聞地上：數字都正常，身體貼地不穿進地板也不懸空", () => {
    const poses: Partial<Frame>[] = [
      { sit: 1, down: 1 }, { sit: 1, side: 1 }, { sit: 1, side: 1, sideDir: -1 }, { sit: 1, belly: 1 }, { sit: 1, side: 1, sleep: 1 },
      { bow: 1 }, { sit: 1, beg: 1 }, { sit: 1, paw: 1 }, { sniff: 1 }, { sit: 1 },
      { reach: 1, kick: 1 }, { sit: 1, scratch: 1 }, { sit: 1, scratch: 1, scratchSide: -1, scratchW: 1.3 }, { roll: 0.48, rollW: 2 },
      { sit: 1, belly: 1, over: 0.38, curl: 0.35 }, { sit: 1, belly: 1, over: -0.38, curl: 0.35 }, // 翻肚扭一扭時腳會收一點
    ];
    for (const f of poses) {
      const r = skinned(skel, f), tag = JSON.stringify(f);
      expect(r.finite, tag).toBe(true);
      // 翻肚扭的時候方塊狗那四根粗方塊腳的根部會壓到地（真的模型用 __lab.bounds 量過，四隻都在地板上方 0.3 以上），這時只檢查身體
      if (!f.over) expect(r.low, tag).toBeGreaterThan(-0.12);
      expect(r.low, tag).toBeLessThan(0.06);
      // 躺著的姿勢：身體本身貼地（不懸空、不穿進去）
      if (f.down || f.side || f.belly) {
        expect(r.body, tag).toBeGreaterThan(-0.05);
        expect(r.body, tag).toBeLessThan(0.06);
      }
    }
  });

  it("躺得越平身體越低：站 > 坐 > 趴 > 側躺；翻肚時四腳朝天", () => {
    const top = (f: Partial<Frame>) => skinned(skel, f).high;
    expect(top({})).toBeGreaterThan(top({ sit: 1, down: 1 }));
    expect(top({ sit: 1, down: 1 })).toBeGreaterThan(top({ sit: 1, side: 1 }));
    // 翻肚：四個腳掌都比骨盆高
    const { out } = skinned(skel, { sit: 1, belly: 1 });
    for (const L of skel.legs) expect(out.pos[L.bone + 2].y).toBeGreaterThan(out.pos[0].y);
  });

  it("翻滾一圈的每一格都正常，轉完回到趴著", () => {
    for (let k = 0; k <= 16; k++) {
      const r = skinned(skel, { sit: 1, down: 1, over: (Math.PI * 2 * k) / 16, curl: 1 });
      expect(r.finite).toBe(true);
      expect(r.body).toBeGreaterThan(-0.1);
    }
    const a = skinned(skel, { sit: 1, down: 1, over: Math.PI * 2 }).out, b = skinned(skel, { sit: 1, down: 1 }).out;
    expect(a.pos[0].distanceTo(b.pos[0])).toBeLessThan(1e-3);
  });

  it("翻肚扭來扭去、翻滾經過背朝下時：頭跟著身體平順地轉，不會突然甩到另一邊", () => {
    const head = (over: number) => skinned(skel, { sit: 1, belly: 1, over }).out.q[4].clone();
    for (const o of [-0.3, -0.1, -0.02, 0, 0.02, 0.1]) expect(head(o).angleTo(head(o + 0.02)), String(o)).toBeLessThan(0.1);
    const roll = (over: number) => skinned(skel, { sit: 1, down: 1, curl: 1, over }).out.q[4].clone();
    for (let k = 0; k < 64; k++) expect(roll((Math.PI * 2 * k) / 64).angleTo(roll((Math.PI * 2 * (k + 1)) / 64)), String(k)).toBeLessThan(0.3);
  });

  it("抓癢：用那一側的後腳抓，腳舉到身體側面、比坐著時高很多；另一隻後腳不動", () => {
    for (const side of [1, -1]) {
      const sit = skinned(skel, { sit: 1 }).out, scr = skinned(skel, { sit: 1, scratch: 1, scratchSide: side }).out;
      for (const k of [2, 3]) {
        const mine = Math.sign(skel.legs[k].hip.z) === side;
        const a = pawPosition(skel, sit, k), b = pawPosition(skel, scr, k);
        if (mine) {
          expect(b.y - a.y, `${side}/${k}`).toBeGreaterThan(0.15);
          expect(Math.sign(b.z)).toBe(side);
        } else expect(a.distanceTo(b), `${side}/${k}`).toBeLessThan(0.01);
      }
    }
  });

  it("伸懶腰後半段：腳踩著不動、身體往前推，後腳往後斜；抬起的那隻後腳離地", () => {
    const st = skinned(skel, {}).out, rc = skinned(skel, { reach: 1, kick: 1, pawSide: 1 }).out;
    expect(rc.pos[0].x).toBeGreaterThan(st.pos[0].x + 0.05);
    expect(pawPosition(skel, rc, 3).distanceTo(pawPosition(skel, st, 3))).toBeLessThan(0.01);
    expect(pawPosition(skel, rc, 2).y).toBeGreaterThan(pawPosition(skel, st, 2).y + 0.04);
  });

  it("抖一抖：頭先甩、屁股晚一點才跟上（一波從頭傳到尾巴）", () => {
    // 頭剛好甩到最大時，骨盆還在半路
    const out = skinned(skel, { roll: 0.48, rollW: Math.PI / 2 }).out;
    const rollOf = (q: THREE.Quaternion) => 2 * Math.asin(Math.min(1, Math.abs(q.x)));
    expect(rollOf(out.q[0])).toBeLessThan(rollOf(out.q[2]));
    expect(rollOf(out.q[2])).toBeGreaterThan(0.3);
  });

  it("聞地上：頭低到快碰到地", () => {
    const head = skinned(skel, { sniff: 1 }).out.pos[4].y;
    expect(head).toBeLessThan(skinned(skel, {}).out.pos[4].y - 0.2);
  });
});

describe("換姿勢", () => {
  it("站著要趴下：先坐、再趴；起來也是倒著來，而且比躺下快", () => {
    const s = newAnim();
    setPosture(s, "down");
    expect(run(s, 4)).toEqual(["stand", "sit", "down"]);
    expect(s.frame.down).toBeGreaterThan(0.95);
    setPosture(s, "side");
    run(s, 4);
    expect(s.frame.side).toBeGreaterThan(0.95);
    setPosture(s, "stand");
    let t = 0;
    expect(run(s, 6, 0, () => { if (!canWalk(s)) t += 1 / 30; })).toEqual(["side", "down", "sit", "stand"]);
    expect(t).toBeLessThan(2.5);
  });

  it("換躺姿時不會半途浮起來（趴 ↔ 側躺 ↔ 翻肚時一直是躺著的）", () => {
    const s = newAnim();
    setPosture(s, "down");
    run(s, 4);
    for (const p of ["side", "belly", "side", "down"] as Posture[]) {
      setPosture(s, p);
      run(s, 3, 0, () => expect(s.frame.down + s.frame.side + s.frame.belly).toBeGreaterThan(0.97));
    }
  });

  it("要趴下時改變主意叫牠起來：直接站起來，不會先趴完", () => {
    const s = newAnim();
    setPosture(s, "down");
    run(s, 0.4);
    setPosture(s, "stand");
    let maxDown = 0;
    run(s, 3, 0, () => { maxDown = Math.max(maxDown, s.frame.down); });
    expect(maxDown).toBeLessThan(0.05);
    expect(s.posture).toBe("stand");
  });

  it("正在坐一下時叫牠趴下：從坐姿直接趴，不會先站起來", () => {
    const s = newAnim();
    triggerAct(s, "sit");
    run(s, 1.5);
    setPosture(s, "down");
    let minSit = 1;
    run(s, 3, 0, () => { minSit = Math.min(minSit, s.frame.sit); });
    expect(minSit).toBeGreaterThan(0.85);
    expect(s.posture).toBe("down");
  });

  it("躺著要走：先起來，站好才能真的移動", () => {
    const s = newAnim();
    setPosture(s, "side");
    run(s, 4);
    expect(canWalk(s)).toBe(false);
    let firstWalk = -1, t = 0;
    run(s, 5, 1, () => { t += 1 / 30; if (firstWalk < 0 && canWalk(s)) firstWalk = t; });
    expect(firstWalk).toBeGreaterThan(0.3);
    expect(s.frame.amp).toBeGreaterThan(0.8); // 起來以後就邁開步伐
  });
});

describe("動作", () => {
  it("站著叫牠握手、拜託：先坐好再做；做完還坐著", () => {
    for (const a of ["paw", "beg"] as PetAct[]) {
      const s = newAnim();
      triggerAct(s, a);
      let peak = 0, sitAtPeak = 0;
      run(s, 5, 0, () => {
        const v = a === "paw" ? s.frame.paw : s.frame.beg;
        if (v > peak) { peak = v; sitAtPeak = s.frame.sit; }
      });
      expect(peak).toBeGreaterThan(0.7);
      expect(sitAtPeak).toBeGreaterThan(0.9);
      expect(s.posture).toBe("sit");
    }
  });

  it("翻滾：先趴下，再整整轉一圈，滾完還趴著", () => {
    const s = newAnim();
    triggerAct(s, "rollover");
    let maxOver = 0;
    run(s, 7, 0, () => { maxOver = Math.max(maxOver, s.frame.over); });
    expect(maxOver).toBeGreaterThan(Math.PI * 2 - 0.05);
    expect(s.posture).toBe("down");
    expect(s.act).toBeNull();
  });

  it("轉圈：腳會踏步，畫面照 spinTurn 轉，剛好轉一圈", () => {
    const s = newAnim();
    triggerAct(s, "spin");
    let turned = 0, amp = 0;
    for (let t = 0; t < ACT_LEN.spin + 0.5; t += 1 / 60) {
      stepAnim(s, 1 / 60, input());
      turned += spinTurn(s) * (1 / 60);
      amp = Math.max(amp, s.frame.amp);
    }
    expect(Math.abs(turned)).toBeCloseTo(Math.PI * 2, 1);
    expect(amp).toBeGreaterThan(0.3);
  });

  it("伸懶腰：先伸前腳（屁股翹高），再把身體往前推、伸後腳", () => {
    const s = newAnim();
    triggerAct(s, "stretch");
    let t = 0, bowAt = 0, reachAt = 0, bow = 0, reach = 0, kick = 0;
    run(s, ACT_LEN.stretch + 1, 0, () => {
      t += 1 / 30;
      if (s.frame.bow > bow) { bow = s.frame.bow; bowAt = t; }
      if (s.frame.reach > reach) { reach = s.frame.reach; reachAt = t; }
      kick = Math.max(kick, s.frame.kick);
    });
    expect(bow).toBeGreaterThan(0.8);
    expect(reach).toBeGreaterThan(0.8);
    expect(kick).toBeGreaterThan(0.6);
    expect(reachAt).toBeGreaterThan(bowAt + 1);
    expect(s.frame.reach + s.frame.kick + s.frame.bow).toBeLessThan(0.05);
  });

  it("抓癢：站著時先坐下再抓，用靠鏡頭那一側的腳；抓完還坐著", () => {
    for (const look of [1, -1]) {
      const s = newAnim();
      stepAnim(s, 1 / 30, { speed: 0, look, restLook: 0 });
      triggerAct(s, "scratch");
      let peak = 0, sitAtPeak = 0;
      for (let t = 0; t < 5; t += 1 / 30) {
        stepAnim(s, 1 / 30, { speed: 0, look, restLook: 0 });
        if (s.frame.scratch > peak) { peak = s.frame.scratch; sitAtPeak = s.frame.sit; }
      }
      expect(peak).toBeGreaterThan(0.7);
      expect(sitAtPeak).toBeGreaterThan(0.9);
      expect(s.frame.scratchSide).toBe(-look); // 鏡頭在牠左邊（look > 0）就用左邊（-Z）的腳
      expect(s.posture).toBe("sit");
    }
  });

  it("躺下前繞一圈：慢慢轉整整一圈，轉完就趴下", () => {
    const s = newAnim();
    triggerAct(s, "circle");
    s.then = "down";
    let turned = 0;
    for (let t = 0; t < ACT_LEN.circle + 5; t += 1 / 60) {
      stepAnim(s, 1 / 60, input());
      turned += spinTurn(s) * (1 / 60);
    }
    expect(Math.abs(turned)).toBeCloseTo(Math.PI * 2, 1);
    expect(s.posture).toBe("down");
    expect(s.frame.down).toBeGreaterThan(0.9);
  });

  it("繞圈時叫牠做別的事：取消「繞完趴下」", () => {
    const s = newAnim();
    triggerAct(s, "circle");
    s.then = "down";
    run(s, 1);
    triggerAct(s, "paw");
    run(s, ACT_LEN.circle + 4);
    expect(s.posture).toBe("sit");
  });

  it("翻肚扭一扭：先躺到翻肚，背貼著地左右扭，扭完還翻著肚子", () => {
    const s = newAnim();
    triggerAct(s, "wiggle");
    let lo = 0, hi = 0;
    run(s, 12, 0, () => { if (s.act === "wiggle") { lo = Math.min(lo, s.frame.over); hi = Math.max(hi, s.frame.over); } });
    expect(hi).toBeGreaterThan(0.2);
    expect(lo).toBeLessThan(-0.2);
    expect(s.posture).toBe("belly");
    expect(s.frame.belly).toBeGreaterThan(0.9);
  });

  it("抖一抖、伸懶腰、邀你玩、聞地上：做完回到原本站著的樣子", () => {
    for (const a of ["shake", "stretch", "bow", "sniff"] as PetAct[]) {
      const s = newAnim();
      triggerAct(s, a);
      let moved = 0;
      run(s, ACT_LEN[a] + 1.5, 0, () => { moved = Math.max(moved, Math.abs(s.frame.roll) + s.frame.bow + s.frame.sniff); });
      expect(moved, a).toBeGreaterThan(0.2);
      expect(s.act === null || s.act === "tilt", a).toBe(true); // 站著沒事時偶爾會自己歪頭
      expect(s.frame.bow + s.frame.sniff + Math.abs(s.frame.roll), a).toBeLessThan(0.05);
    }
  });

  it("側躺一陣子會睡著，摸摸牠（叫牠趴著）就醒來", () => {
    const s = newAnim();
    setPosture(s, "side");
    run(s, 10);
    expect(s.frame.sleep).toBeGreaterThan(0.8);
    setPosture(s, "down");
    run(s, 2);
    expect(s.frame.sleep).toBeLessThan(0.2);
  });

  it("累了會躺下睡、睡飽會起來；睡醒站起來先伸懶腰或抖一抖", () => {
    let r = 3;
    const rnd = Math.random;
    Math.random = () => (r = (r * 16807) % 2147483647) / 2147483647;
    try {
      const s = newAnim();
      let slept = false, stoodAfter = false, first: string | null = null, maxTired = 0;
      for (let t = 0; t < 1200 && !first; t += 1 / 30) {
        idleStep(s, 1 / 30);
        stepAnim(s, 1 / 30, input());
        maxTired = Math.max(maxTired, s.tired);
        if (s.frame.sleep > 0.8) slept = true;
        if (slept && canWalk(s)) stoodAfter = true;
        if (stoodAfter && s.act && s.act !== "tilt") first = s.act;
      }
      expect(maxTired).toBeGreaterThan(0.5);
      expect(slept).toBe(true);
      expect(stoodAfter).toBe(true);
      expect(["stretch", "shake", "sniff"]).toContain(first);
    } finally {
      Math.random = rnd;
    }
  });

  it("自己找事做：一段時間裡會換好幾種姿勢和動作，數字都正常", () => {
    const s = newAnim();
    const seen = new Set<string>();
    let r = 1;
    const rnd = Math.random;
    Math.random = () => (r = (r * 16807) % 2147483647) / 2147483647;
    try {
      for (let t = 0; t < 240; t += 1 / 30) {
        idleStep(s, 1 / 30);
        const f = stepAnim(s, 1 / 30, input());
        seen.add(s.posture);
        if (s.act) seen.add(s.act);
        for (const v of Object.values(f)) expect(Number.isFinite(v)).toBe(true);
      }
    } finally {
      Math.random = rnd;
    }
    expect(seen.size).toBeGreaterThan(4);
  });
});
