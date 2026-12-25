import { beforeEach, describe, expect, it } from "vitest";
import { deleteOwner, exportOwner } from "@/lib/account";
import { getDb } from "@/lib/db";
import { resetFileDb } from "@/lib/db/file";
import { REQUIRED_KEYS } from "@/lib/promise";
import * as repo from "@/lib/repo";

/** 建一個什麼都有的飼主：毛孩、單據、提醒、評估、承諾書、準備清單、紀念、等候名單。 */
async function fullOwner(uid: string) {
  await repo.ensureOwner(uid, uid);
  const pet = await repo.savePet(uid, { name: `${uid}的貓`, kind: "貓" });
  await repo.saveRecord(uid, pet.name, { petId: pet.id, photo: `/files/x/${uid}-rec.jpg`, isMedicalDoc: true, visitDate: "2026-12-01", clinic: "", items: [{ name: "疫苗", note: "" }], meds: [], followUp: "2099-01-01", total: 900, terms: [] });
  await repo.addCare({ uid, petId: pet.id, petName: pet.name, kind: "驅蟲", label: "驅蟲", everyMonths: 1, lastDone: "2026-12-01" });
  await repo.saveAssessment(uid, { answers: {} as never, result: { total: 80, verdict: "準備好了", dims: [], risks: [], fit: { kind: "貓", size: "", age: "", energy: "", why: [] } }, report: null });
  await repo.savePromise(uid, { petId: "", petName: "未來的毛孩", signer: uid, items: REQUIRED_KEYS, backup: { name: "姊姊", relation: "家人", contact: "0912", agreed: true }, fallbacks: [], note: "", signedOn: "2026-12-25" });
  await repo.savePrepare(uid, { answers: { kind: "貓", age: "成年", home: "套房", rent: false, kids: false, otherPets: false }, done: ["litter"] });
  await repo.saveProgress(uid, { id: "lesson-1", correct: true, at: "2026-12-01" });
  const m = await repo.createMemorial({ uid, petId: pet.id, petName: pet.name, kind: "貓", heightCm: 25, photos: [`/files/x/${uid}-m.jpg`], memories: "" });
  await repo.updateMemorial(m.id, { shareToken: "secret-token", glb: `/files/x/${uid}.glb` });
  await repo.joinWaitlist({ interest: "家庭方案", uid, contact: "", name: "", note: "" });
  await getDb().increment(`usage/${uid}__2026-12`, { calls: 3 });
  return pet;
}

describe("下載我的資料", () => {
  beforeEach(() => resetFileDb());
  it("包含全部資料，但不包含分享連結的密碼", async () => {
    await fullOwner("Ua");
    const d = await exportOwner("Ua");
    expect(d.pets).toHaveLength(1);
    expect(d.records).toHaveLength(1);
    expect(d.assessments).toHaveLength(1);
    expect(d.promises[0].backup?.name).toBe("姊姊");
    expect(d.prepare?.done).toEqual(["litter"]);
    expect(d.care).toHaveLength(1);
    expect(d.learn).toHaveLength(1);
    expect(d.waitlist).toHaveLength(1);
    expect(d.memorials[0]).toMatchObject({ shared: true });
    expect(JSON.stringify(d)).not.toContain("secret-token");
  });
});

describe("刪除帳號", () => {
  beforeEach(() => resetFileDb());
  it("刪掉這個人的全部資料和檔案，別人的資料不動", async () => {
    await fullOwner("Ua");
    await fullOwner("Ub");
    const files = await deleteOwner("Ua");
    expect(files.sort()).toEqual(["/files/x/Ua-m.jpg", "/files/x/Ua-rec.jpg", "/files/x/Ua.glb"]);
    const left = await exportOwner("Ua");
    for (const k of ["pets", "records", "assessments", "promises", "care", "reminders", "learn", "waitlist", "memorials"] as const) expect(left[k], k).toHaveLength(0);
    expect(left.prepare).toBeNull();
    expect(await repo.getOwner("Ua")).toBeNull();
    expect(await getDb().get("usage/Ua__2026-12")).toBeNull();
    // 別人的還在
    const other = await exportOwner("Ub");
    expect(other.pets).toHaveLength(1);
    expect(other.records).toHaveLength(1);
    expect(other.memorials).toHaveLength(1);
    expect(await getDb().get("usage/Ub__2026-12")).not.toBeNull();
  });
});
