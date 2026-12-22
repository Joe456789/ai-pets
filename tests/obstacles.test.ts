import { PerspectiveCamera, Raycaster, Vector2, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { floorHit } from "@/lib/arMath";
import { blocked, boxOnStage, boxToFloor, confirmed, markAt, mergeObstacles, nearestFree, planPath, type Obstacle } from "@/lib/obstacles";

const table: Obstacle = { a: { x: -0.5, z: -2 }, b: { x: 0.5, z: -2 }, far: Infinity, label: "桌子", hits: 3, misses: 0 };
const C = 0.25;

/** 沿路線每 2 公分檢查一次 */
function walk(from: { x: number; z: number }, path: Vector3[], obs: Obstacle[]) {
  let p = from, bad = 0;
  for (const q of path) {
    const n = Math.ceil(Math.hypot(q.x - p.x, q.z - p.z) / 0.02);
    for (let i = 1; i <= n; i++) if (blocked({ x: p.x + ((q.x - p.x) * i) / n, z: p.z + ((q.z - p.z) * i) / n }, obs, C * 0.9)) bad++;
    p = q;
  }
  return bad;
}

describe("障礙物換算到地板", () => {
  const cam = new PerspectiveCamera(60, 390 / 844, 0.05, 50);
  cam.position.set(0, 1.25, 0);
  cam.rotation.x = -0.5;
  cam.updateMatrixWorld();
  const cast = (x: number, y: number) => {
    const r = new Raycaster();
    r.setFromCamera(new Vector2(x, y), cam);
    return floorHit(r.ray.origin, r.ray.direction);
  };
  it("畫面上的方框底邊，會回到地板上原本的位置", () => {
    const a = new Vector3(-0.3, 0, -2).project(cam), b = new Vector3(0.3, 0, -2).project(cam);
    const o = boxToFloor({ l: a.x, r: b.x, b: a.y, t: 0.4, label: "椅子" }, cast)!;
    expect(o.a.x).toBeCloseTo(-0.3, 3);
    expect(o.b.x).toBeCloseTo(0.3, 3);
    expect(o.a.z).toBeCloseTo(-2, 3);
  });
  it("矮茶几後面可以站，餐桌和椅子後面不行", () => {
    const box = (front: number, back: number, height: number) => {
      const a = new Vector3(-0.4, 0, -front).project(cam), b = new Vector3(0.4, 0, -front).project(cam);
      return boxToFloor({ l: a.x, r: b.x, b: a.y, t: new Vector3(0, height, -back).project(cam).y, label: "桌子" }, cast)!;
    };
    expect(box(1.2, 1.8, 0.4).far).toBeCloseTo((1.8 * 1.25) / 0.85, 1);
    expect(box(1.5, 2.4, 0.75).far).toBe(Infinity);
    expect(box(1.5, 2, 0.9).far).toBe(Infinity);
  });
  it("底邊在地平線以上（掛在牆上、太遠）就不採用", () => {
    expect(boxToFloor({ l: -0.2, r: 0.2, b: 0.95, t: 1, label: "椅子" }, cast)).toBeNull();
  });
  it("影片被裁切時，方框位置會跟著換算", () => {
    // 640×480 的橫向影片放進 400×800 的直式畫面：放大 1.667 倍，只看得到中間
    const b = boxOnStage({ originX: 200, originY: 240, width: 240, height: 240 }, 640, 480, 400, 800);
    expect(b.l).toBeCloseTo(-1, 2);
    expect(b.r).toBeCloseTo(1, 2);
    expect(b.b).toBeCloseTo(-1, 2);
    expect(b.t).toBeCloseTo(0, 2);
  });
});

describe("記住障礙物", () => {
  const seen = { ...table, hits: 1 };
  it("認到兩次才算數，轉開手機後還記得", () => {
    let l = mergeObstacles([], [seen], () => true);
    expect(confirmed(l)).toHaveLength(0);
    l = mergeObstacles(l, [{ ...seen, a: { x: -0.45, z: -2.1 } }], () => true);
    expect(l).toHaveLength(1);
    expect(confirmed(l)).toHaveLength(1);
    for (let i = 0; i < 20; i++) l = mergeObstacles(l, [], () => false);
    expect(confirmed(l)).toHaveLength(1);
  });
  it("應該看得到卻一直認不到，就當作移走了；自己標的不會消失", () => {
    let l = [table, markAt({ x: 1.5, z: -2 })];
    for (let i = 0; i < 6; i++) l = mergeObstacles(l, [], () => true);
    expect(l).toHaveLength(1);
    expect(l[0].manual).toBe(true);
  });
});

describe("繞開障礙物", () => {
  it("踩進桌子、躲在桌子後面都不行，前面和旁邊可以", () => {
    expect(blocked({ x: 0, z: -2 }, [table], C)).toBe(true);
    expect(blocked({ x: 0, z: -3 }, [table], C)).toBe(true);
    expect(blocked({ x: 0, z: -1.5 }, [table], C)).toBe(false);
    expect(blocked({ x: 1.4, z: -2.2 }, [table], C)).toBe(false);
    expect(blocked({ x: 0, z: 2 }, [table], C)).toBe(false); // 你的背後
  });
  it("矮茶几後面看得到的地板可以站，也能從後面繞到前面", () => {
    const low = { ...table, far: 2.8 };
    expect(blocked({ x: 0, z: -2.5 }, [low], C)).toBe(true);
    expect(blocked({ x: 0, z: -3.3 }, [low], C)).toBe(false);
    const from = { x: 0, z: -3.3 };
    const path = planPath(from, { x: 0, z: -1.2 }, [low], C)!;
    expect(path.at(-1)!.z).toBeCloseTo(-1.2);
    expect(walk(from, path, [low])).toBe(0);
  });
  it("桌子的底邊方向相反時結果一樣", () => {
    const flip = { ...table, a: table.b, b: table.a };
    for (const p of [{ x: 0, z: -3 }, { x: 0, z: -1.5 }, { x: 1.4, z: -2.2 }]) expect(blocked(p, [flip], C)).toBe(blocked(p, [table], C));
  });
  it("從桌子左後方走到右後方，會從桌子前面繞過去", () => {
    const from = { x: -1.5, z: -2.6 }, to = { x: 1.5, z: -2.6 };
    const path = planPath(from, to, [table], C)!;
    expect(path.length).toBeGreaterThan(1);
    expect(path.at(-1)!.x).toBeCloseTo(1.5);
    expect(walk(from, path, [table])).toBe(0);
  });
  it("叫牠去桌子上，牠會停在旁邊", () => {
    const path = planPath({ x: 0, z: -1.2 }, { x: 0, z: -2.1 }, [table], C)!;
    const end = path.at(-1)!;
    expect(blocked(end, [table], C)).toBe(false);
    expect(Math.hypot(end.x, end.z + 2.1)).toBeLessThan(0.6);
  });
  it("站的地方後來認出家具，牠會先走出來", () => {
    const path = planPath({ x: 0, z: -2.1 }, { x: 0, z: -1.2 }, [table], C)!;
    expect(blocked(path[0], [table], C)).toBe(false);
  });
  it("被家具整圈圍住就回傳 null，不會硬闖", () => {
    const ring = Array.from({ length: 12 }, (_, i) => {
      const t = (i / 12) * Math.PI * 2;
      return markAt({ x: Math.sin(t) * 0.75, z: -Math.cos(t) * 0.75 }, 0.6);
    });
    expect(nearestFree({ x: 0, z: -1.5 }, ring, C)).toBeNull();
    expect(planPath({ x: 0, z: -1.5 }, { x: 1, z: -1.5 }, ring, C)).toBeNull();
  });
  it("隨機房間：只要有回傳路線，整條都不會碰到家具", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let planned = 0;
    for (let k = 0; k < 150; k++) {
      const obs = Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => markAt({ x: (rnd() - 0.5) * 5, z: -1 - rnd() * 3 }, 0.3 + rnd()));
      const from = nearestFree({ x: (rnd() - 0.5) * 3, z: -1 - rnd() * 2 }, obs, C);
      if (!from) continue;
      const path = planPath(from, { x: (rnd() - 0.5) * 4, z: -1 - rnd() * 2 }, obs, C);
      if (!path) continue;
      planned++;
      expect(walk(from, path, obs)).toBe(0);
    }
    expect(planned).toBeGreaterThan(80);
  });
});
