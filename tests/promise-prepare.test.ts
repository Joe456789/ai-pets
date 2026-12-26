import { beforeEach, describe, expect, it } from "vitest";
import { resetFileDb } from "@/lib/db/file";
import { buildPrepare, cleanDone, profileOf } from "@/lib/prepare";
import { cleanPromise, nextReview, promiseGaps, PROMISES, REQUIRED_KEYS, reviewDate } from "@/lib/promise";
import * as repo from "@/lib/repo";

const base = { petName: "小白", signer: "王小明", items: PROMISES.map((p) => p.key), backup: null, fallbacks: [], note: "" };

describe("飼養承諾書", () => {
  it("核心條文沒勾不能簽", () => {
    const r = cleanPromise({ ...base, items: ["vet", "company"] });
    expect(r.ok).toBe(false);
  });
  it("沒有簽名不能簽", () => {
    expect(cleanPromise({ ...base, signer: "   " }).ok).toBe(false);
  });
  it("去掉不認得的條文和備案，名字太長會截斷", () => {
    const r = cleanPromise({ ...base, items: [...REQUIRED_KEYS, "hack", "lifelong"], fallbacks: ["亂寫的", "先請家人或朋友暫時幫忙"], signer: "很長".repeat(30) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.items).toEqual(REQUIRED_KEYS);
    expect(r.value.fallbacks).toEqual(["先請家人或朋友暫時幫忙"]);
    expect(r.value.signer.length).toBe(20);
  });
  it("還沒取名就是「未來的毛孩」", () => {
    const r = cleanPromise({ ...base, petName: " " });
    expect(r.ok && r.value.petName).toBe("未來的毛孩");
  });
  it("緊急照顧人沒填名字就當作沒有；關係亂填改成其他", () => {
    const a = cleanPromise({ ...base, backup: { name: " ", relation: "家人", contact: "", agreed: true } });
    expect(a.ok && a.value.backup).toBeNull();
    const b = cleanPromise({ ...base, backup: { name: "姊姊", relation: "外星人", contact: "0912", agreed: true } });
    expect(b.ok && b.value.backup?.relation).toBe("其他");
  });
  it("提醒還缺什麼：沒有緊急照顧人、還沒問過、沒有備案", () => {
    expect(promiseGaps({ backup: null, fallbacks: [], items: REQUIRED_KEYS })).toHaveLength(3);
    const gaps = promiseGaps({ backup: { name: "姊姊", relation: "家人", contact: "", agreed: false }, fallbacks: ["x"], items: PROMISES.map((p) => p.key) });
    expect(gaps).toEqual(["還沒問過姊姊：先跟對方說好，緊急時才找得到人。"]);
  });
  it("一年後回顧，2 月 29 日簽的隔年是 2 月 28 日", () => {
    expect(reviewDate("2026-12-25")).toBe("2027-12-25");
    expect(reviewDate("2028-02-29")).toBe("2029-02-28");
  });
  it("回顧過的，下一次從回顧那天再算一年（每年都會提醒，不是只有第一年）", async () => {
    expect(nextReview({ signedOn: "2026-12-25" })).toBe("2027-12-25");
    expect(nextReview({ signedOn: "2026-12-25", reviewedOn: "2027-12-20" })).toBe("2028-12-20");
    resetFileDb();
    const p = await repo.savePromise("u1", { petId: "", petName: "小白", signer: "我", items: REQUIRED_KEYS, backup: null, fallbacks: [], note: "", signedOn: "2026-12-25" });
    await repo.reviewPromise("u1", p.id, "2027-12-20");
    expect((await repo.getPromise("u1", p.id))?.reviewedOn).toBe("2027-12-20");
  });
});

describe("承諾書跟著毛孩一起刪", () => {
  beforeEach(() => resetFileDb());
  it("刪除毛孩時，牠的承諾書和回顧提醒都刪掉", async () => {
    const pet = await repo.savePet("u1", { name: "小白", kind: "貓" });
    const p = await repo.savePromise("u1", { petId: pet.id, petName: "小白", signer: "我", items: REQUIRED_KEYS, backup: null, fallbacks: [], note: "", signedOn: "2026-12-25" });
    const other = await repo.savePromise("u1", { petId: "", petName: "未來的毛孩", signer: "我", items: REQUIRED_KEYS, backup: null, fallbacks: [], note: "", signedOn: "2026-12-25" });
    await repo.addReminder({ id: `pro-${p.id}`, uid: "u1", petId: pet.id, petName: "小白", date: "2027-12-25", text: "", sent: false, kind: "承諾回顧" });
    await repo.deletePet("u1", pet.id);
    expect((await repo.listPromises("u1")).map((x) => x.id)).toEqual([other.id]);
    expect(await repo.dueReminders("2027-12-24")).toHaveLength(0);
  });
  it("還沒養時簽的承諾書，接回家後連到牠：名字和回顧提醒都跟著牠", async () => {
    const p = await repo.savePromise("u1", { petId: "", petName: "未來的毛孩", signer: "我", items: REQUIRED_KEYS, backup: null, fallbacks: [], note: "", signedOn: "2026-12-01" });
    await repo.addReminder({ id: `pro-${p.id}`, uid: "u1", petId: "", petName: "未來的毛孩", date: reviewDate("2026-12-01"), text: "明天是你為未來的毛孩簽下…", sent: false, kind: "承諾回顧" });
    const pet = await repo.savePet("u1", { name: "小白", kind: "貓" });
    await repo.linkPromiseToPet("u1", p.id, pet);
    expect(await repo.getPromise("u1", p.id)).toMatchObject({ petId: pet.id, petName: "小白" });
    const [r] = await repo.dueReminders("2027-11-30");
    expect(r).toMatchObject({ id: `pro-${p.id}`, petId: pet.id, petName: "小白" });
    expect(r.text).toContain("為小白簽下");
    // 牠離開時，這份的回顧提醒也會跟著取消
    await repo.retirePet("u1", pet.id);
    expect(await repo.dueReminders("2027-11-30")).toHaveLength(0);
  });

  it("把養之前簽的舊承諾書連到已經有新承諾書的毛孩：回顧提醒還是留給新簽的那份", async () => {
    const pet = await repo.savePet("u1", { name: "小白", kind: "貓" });
    const add = async (petId: string, petName: string, signedOn: string) => {
      const p = await repo.savePromise("u1", { petId, petName, signer: "我", items: REQUIRED_KEYS, backup: null, fallbacks: [], note: "", signedOn });
      await repo.addReminder({ id: `pro-${p.id}`, uid: "u1", petId, petName, date: reviewDate(signedOn), text: "", sent: false, kind: "承諾回顧" });
      return p;
    };
    const before = await add("", "未來的毛孩", "2026-06-01");
    const after = await add(pet.id, "小白", "2026-12-01");
    await repo.linkPromiseToPet("u1", before.id, pet);
    expect(await repo.dueReminders("2027-05-31")).toHaveLength(0);
    expect((await repo.dueReminders("2027-11-30")).map((r) => r.id)).toEqual([`pro-${after.id}`]);
  });

  it("同一隻重新簽：舊的留著，但滿一年只提醒新的那份；行事曆也只放新的", async () => {
    const pet = await repo.savePet("u1", { name: "小白", kind: "貓" });
    const sign = async (signedOn: string) => {
      const p = await repo.savePromise("u1", { petId: pet.id, petName: "小白", signer: "我", items: REQUIRED_KEYS, backup: null, fallbacks: [], note: "", signedOn });
      await repo.addReminder({ id: `pro-${p.id}`, uid: "u1", petId: pet.id, petName: "小白", date: reviewDate(signedOn), text: "", sent: false, kind: "承諾回顧" });
      await repo.retireOlderPromiseReminders("u1", p);
      return p;
    };
    const old = await sign("2026-12-01");
    const other = await repo.savePromise("u1", { petId: "", petName: "未來的毛孩", signer: "我", items: REQUIRED_KEYS, backup: null, fallbacks: [], note: "", signedOn: "2026-12-01" });
    const fresh = await sign("2026-12-25");
    expect((await repo.listPromises("u1")).map((x) => x.id).sort()).toEqual([old.id, other.id, fresh.id].sort());
    expect(await repo.dueReminders("2027-11-30")).toHaveLength(0);
    expect((await repo.dueReminders("2027-12-24")).map((r) => r.id)).toEqual([`pro-${fresh.id}`]);
    const latest = repo.latestPromisePerPet(await repo.listPromises("u1")).map((x) => x.id).sort();
    expect(latest).toEqual([other.id, fresh.id].sort());
  });
});

describe("養前準備清單", () => {
  it("貓和狗的用品不一樣", () => {
    const cat = buildPrepare({ kind: "貓", age: "成年", home: "公寓或大樓", rent: false, kids: false, otherPets: false });
    const dog = buildPrepare({ kind: "狗", size: "中型", age: "成年", home: "公寓或大樓", rent: false, kids: false, otherPets: false });
    expect(cat.items.some((x) => x.key === "litter")).toBe(true);
    expect(cat.items.some((x) => x.key === "leash")).toBe(false);
    expect(dog.items.some((x) => x.key === "leash")).toBe(true);
  });
  it("租屋、有小孩、有其他寵物、幼年各自多出對應的項目", () => {
    const p = buildPrepare({ kind: "貓", age: "幼年", home: "套房", rent: true, kids: true, otherPets: true });
    for (const k of ["landlord", "kids", "intro", "vaccine"]) expect(p.items.some((x) => x.key === k)).toBe(true);
  });
  it("老年不排絕育，改成完整健康檢查", () => {
    const p = buildPrepare({ kind: "狗", size: "小型", age: "老年", home: "有院子", rent: false, kids: false, otherPets: false });
    expect(p.items.some((x) => x.key === "neuter")).toBe(false);
    expect(p.items.some((x) => x.key === "senior")).toBe(true);
  });
  it("大型犬的開始花費比小型犬多，每月花費是整百", () => {
    const small = buildPrepare({ kind: "狗", size: "小型", age: "成年", home: "公寓或大樓", rent: false, kids: false, otherPets: false });
    const large = buildPrepare({ kind: "狗", size: "大型", age: "成年", home: "公寓或大樓", rent: false, kids: false, otherPets: false });
    expect(large.setup[0]).toBeGreaterThan(small.setup[0]);
    expect(large.setup[1]).toBeGreaterThan(large.setup[0]);
    expect(large.monthly % 100).toBe(0);
    expect(profileOf({ kind: "狗", size: "大型" })).toBe("大型犬");
  });
  it("存起來的勾選只留現在清單裡有的", () => {
    const p = buildPrepare({ kind: "貓", age: "成年", home: "公寓或大樓", rent: false, kids: false, otherPets: false });
    expect(cleanDone(p, ["litter", "litter", "leash", "不存在"])).toEqual(["litter"]);
  });
  it("每個項目的 key 都不重複", () => {
    const p = buildPrepare({ kind: "狗", size: "大型", age: "幼年", home: "套房", rent: true, kids: true, otherPets: true });
    expect(new Set(p.items.map((x) => x.key)).size).toBe(p.items.length);
  });
});
