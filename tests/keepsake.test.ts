import { beforeEach, describe, expect, it } from "vitest";
import { resetFileDb } from "@/lib/db/file";
import { memorialReadyCard } from "@/lib/line/messages";
import * as repo from "@/lib/repo";

const uid = "U-keep";

describe("趁牠還在先留下 3D", () => {
  beforeEach(() => resetFileDb());

  it("找得到這隻的生前 3D，一般紀念不算", async () => {
    const pet = await repo.savePet(uid, { name: "小白", kind: "狗" });
    await repo.createMemorial({ uid, petId: pet.id, petName: "小白", kind: "狗", heightCm: 50, photos: ["/files/s/a.jpg"], memories: "" });
    expect(await repo.keepsakeOf(uid, pet.id)).toBeNull();
    const k = await repo.createMemorial({ uid, petId: pet.id, petName: "小白", kind: "狗", heightCm: 50, photos: ["/files/s/b.jpg", "/files/s/c.jpg"], memories: "", keepsake: true });
    expect((await repo.keepsakeOf(uid, pet.id))?.id).toBe(k.id);
    expect(await repo.keepsakeOf("U-other", pet.id)).toBeNull();
  });

  it("牠離開後轉成紀念：同一份模型、寫進回憶，不再算生前 3D", async () => {
    const pet = await repo.savePet(uid, { name: "小白", kind: "狗" });
    const k = await repo.createMemorial({ uid, petId: pet.id, petName: "小白", kind: "狗", heightCm: 50, photos: ["/files/s/b.jpg"], memories: "", keepsake: true });
    await repo.updateMemorial(k.id, { status: "完成", glb: "/files/s/m.glb" });
    const m = await repo.keepsakeToMemorial(uid, pet.id, "最愛在門口等我");
    expect(m?.id).toBe(k.id);
    const saved = await repo.getMemorial(k.id);
    expect(saved).toMatchObject({ keepsake: false, memories: "最愛在門口等我", status: "完成", glb: "/files/s/m.glb" });
    expect(await repo.keepsakeOf(uid, pet.id)).toBeNull();
    expect(await repo.keepsakeToMemorial(uid, pet.id, "")).toBeNull();
  });

  it("刪除毛孩時，生前 3D 的照片和模型也一起刪", async () => {
    const pet = await repo.savePet(uid, { name: "小白", kind: "狗" });
    const k = await repo.createMemorial({ uid, petId: pet.id, petName: "小白", kind: "狗", heightCm: 50, photos: ["/files/s/b.jpg"], memories: "", keepsake: true });
    await repo.updateMemorial(k.id, { glb: "/files/s/m.glb" });
    const files = await repo.deletePet(uid, pet.id);
    expect(files).toEqual(expect.arrayContaining(["/files/s/b.jpg", "/files/s/m.glb"]));
    expect(await repo.getMemorial(k.id)).toBeNull();
  });

  it("做好的通知：生前 3D 不用「紀念」這個字", () => {
    const text = JSON.stringify(memorialReadyCard("小白", "x", true));
    expect(text).not.toContain("紀念");
    expect(JSON.stringify(memorialReadyCard("小白", "x"))).toContain("紀念");
  });
});

describe("工作站要求晚點再做", () => {
  beforeEach(() => resetFileDb());
  const mk = () => repo.createMemorial({ uid, petId: "p", petName: "小白", kind: "狗", heightCm: 50, photos: ["/files/s/a.jpg"], memories: "" });

  it("放回排隊後，時間到之前不會被領走，時間到了才會", async () => {
    const m = await mk();
    expect((await repo.claimNextMemorial())?.id).toBe(m.id);
    const until = new Date(Date.now() + 60 * 60 * 1000);
    await repo.retryMemorialLater(m.id, until);
    expect(await repo.getMemorial(m.id)).toMatchObject({ status: "排隊中", retries: 1 });
    expect(await repo.claimNextMemorial()).toBeNull();
    expect((await repo.claimNextMemorial(60 * 60 * 1000, until.getTime() + 1000))?.id).toBe(m.id);
  });

  it("後面排隊的不會被前面在等的擋住", async () => {
    const a = await mk();
    const b = await mk();
    await repo.claimNextMemorial();
    await repo.retryMemorialLater(a.id, new Date(Date.now() + 60 * 60 * 1000));
    expect((await repo.claimNextMemorial())?.id).toBe(b.id);
  });

  it(`試超過 ${repo.MAX_RETRIES} 次就標成失敗，讓飼主知道`, async () => {
    const m = await mk();
    for (let i = 0; i <= repo.MAX_RETRIES; i++) {
      await repo.claimNextMemorial(60 * 60 * 1000, Date.now() + 3 * 24 * 60 * 60 * 1000);
      await repo.retryMemorialLater(m.id, new Date());
    }
    expect((await repo.getMemorial(m.id))?.status).toBe("失敗");
  });

  it("不是製作中的任務不能被放回排隊", async () => {
    const m = await mk();
    expect(await repo.retryMemorialLater(m.id, new Date())).toBeNull();
  });
});
