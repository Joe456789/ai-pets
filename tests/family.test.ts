import { beforeEach, describe, expect, it } from "vitest";
import { deleteOwner } from "@/lib/account";
import { resetFileDb } from "@/lib/db/file";
import { acceptInvite, createInvite, FAMILY_MAX, isFamily, listCaring, listFamily, removeFamily } from "@/lib/family";

beforeEach(() => resetFileDb());

describe("家人共同照顧：邀請", () => {
  it("接受邀請後，雙方都看得到；同一個人再按一次不會多一筆", async () => {
    const inv = await createInvite("owner", "小明");
    const r = await acceptInvite(inv.id, "mom", "媽媽");
    expect(r.ok && r.isNew).toBe(true);
    expect((await listFamily("owner")).map((f) => f.memberName)).toEqual(["媽媽"]);
    expect((await listCaring("mom")).map((f) => f.ownerName)).toEqual(["小明"]);
    expect(await isFamily("owner", "mom")).toBe(true);
    expect(await isFamily("owner", "stranger")).toBe(false);
    const again = await acceptInvite(inv.id, "mom", "媽媽");
    expect(again.ok && !again.isNew).toBe(true); // 重複打開不算新加入，不會再通知飼主
    expect(await listFamily("owner")).toHaveLength(1);
  });
  it("用過的連結別人不能再用；過期、自己的連結、不存在的連結都不行", async () => {
    const inv = await createInvite("owner", "小明");
    await acceptInvite(inv.id, "mom", "媽媽");
    const used = await acceptInvite(inv.id, "dad", "爸爸");
    expect(used.ok || used.error).toContain("用過");
    const old = await createInvite("owner", "小明", new Date(Date.now() - 8 * 864e5));
    const expired = await acceptInvite(old.id, "dad", "爸爸");
    expect(expired.ok || expired.error).toContain("過期");
    const mine = await createInvite("owner", "小明");
    const self = await acceptInvite(mine.id, "owner", "小明");
    expect(self.ok || self.error).toContain("自己");
    const none = await acceptInvite("no-such-token-123", "dad", "爸爸");
    expect(none.ok || none.error).toContain("不存在");
  });
  it(`最多 ${FAMILY_MAX} 位家人`, async () => {
    for (let i = 0; i < FAMILY_MAX; i++) expect((await acceptInvite((await createInvite("owner", "小明")).id, `m${i}`, `家人${i}`)).ok).toBe(true);
    const r = await acceptInvite((await createInvite("owner", "小明")).id, "late", "晚到的");
    expect(r.ok || r.error).toContain(`${FAMILY_MAX} 位`);
  });
  it("飼主可以移除、家人可以退出，別人不能動", async () => {
    await acceptInvite((await createInvite("owner", "小明")).id, "mom", "媽媽");
    const [f] = await listFamily("owner");
    expect(await removeFamily(f.id, "stranger")).toBe(false);
    expect(await removeFamily(f.id, "mom")).toBe(true);
    expect(await listFamily("owner")).toHaveLength(0);
    await acceptInvite((await createInvite("owner", "小明")).id, "dad", "爸爸");
    const [g] = await listFamily("owner");
    expect(await removeFamily(g.id, "owner")).toBe(true);
    expect(await listCaring("dad")).toHaveLength(0);
  });
  it("刪除帳號時，家人關係兩邊都刪掉", async () => {
    await acceptInvite((await createInvite("owner", "小明")).id, "mom", "媽媽");
    await acceptInvite((await createInvite("aunt", "阿姨")).id, "owner", "小明");
    await createInvite("owner", "小明");
    await deleteOwner("owner");
    expect(await listFamily("owner")).toHaveLength(0);
    expect(await listCaring("owner")).toHaveLength(0);
    expect(await listCaring("mom")).toHaveLength(0);
    expect(await listFamily("aunt")).toHaveLength(0);
  });
});
