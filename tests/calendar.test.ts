import { beforeEach, describe, expect, it } from "vitest";
import { deleteOwner } from "@/lib/account";
import { calendarEvents, calendarFor, calTokenFor, getCalToken, resetCalToken, type CalInput } from "@/lib/calendar";
import { resetFileDb } from "@/lib/db/file";
import { acceptInvite, createInvite } from "@/lib/family";
import { escapeText, foldLine, icsCalendar } from "@/lib/ics";
import * as repo from "@/lib/repo";
import type { CareItem, ChangeDoc, PromiseDoc, RecordDoc } from "@/lib/types";

const TODAY = "2026-12-25";
const link = (p: string) => `https://example.test${p}`;
const care = (id: string, nextDue: string, extra: Partial<CareItem> = {}): CareItem => ({
  id, uid: "u", petId: "p1", petName: "麻糬", kind: "驅蟲", label: "心絲蟲預防", everyMonths: 1, lastDone: "", nextDue, remindedFor: "", createdAt: "", ...extra,
});
const rec = (id: string, followUp: string, clinic = ""): RecordDoc => ({
  id, petId: "p1", photo: "", createdAt: "", isMedicalDoc: true, visitDate: "2026-12-01", clinic, items: [], meds: [], followUp, total: null, terms: [],
});
const empty = (): CalInput => ({ care: [], visits: [], changes: [], promises: [] });

describe("行事曆檔案（.ics）", () => {
  it("每一行都用 CRLF 結尾，頭尾是 VCALENDAR", () => {
    const ics = icsCalendar("測試", [{ uid: "a@x", date: "2027-01-05", title: "麻糬：驅蟲" }], new Date("2026-12-25T01:02:03Z"));
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    expect(ics).toContain("DTSTAMP:20261225T010203Z");
    expect(ics).toContain("DTSTART;VALUE=DATE:20270105\r\nDTEND;VALUE=DATE:20270106");
  });

  it("整天的事件結束在隔天，跨月、跨年都對", () => {
    expect(icsCalendar("x", [{ uid: "a", date: "2026-12-31", title: "t" }])).toContain("DTEND;VALUE=DATE:20270101");
    expect(icsCalendar("x", [{ uid: "a", date: "2028-02-28", title: "t" }])).toContain("DTEND;VALUE=DATE:20280229");
  });

  it("逗號、分號、反斜線、換行要跳脫", () => {
    expect(escapeText("a,b;c\\d\ne")).toBe("a\\,b\\;c\\\\d\\ne");
  });

  it("中文的長行折成每行最多 75 個位元組，不會切壞字，接回去和原本一樣", () => {
    const line = `SUMMARY:${"麻糬的心絲蟲預防和體內外寄生蟲預防，".repeat(6)}`;
    const folded = foldLine(line);
    const parts = folded.split("\r\n");
    expect(parts.length).toBeGreaterThan(1);
    const enc = new TextEncoder();
    for (const p of parts) expect(enc.encode(p).length).toBeLessThanOrEqual(75);
    for (const p of parts.slice(1)) expect(p.startsWith(" ")).toBe(true);
    expect(folded.replace(/\r\n /g, "")).toBe(line);
  });

  it("有設提醒就有 VALARM：前一天早上 9 點是 -15 小時", () => {
    const ics = icsCalendar("x", [{ uid: "a", date: "2027-01-05", title: "t", alarmHours: -15 }, { uid: "b", date: "2027-01-06", title: "u", alarmHours: 9 }]);
    expect(ics).toContain("TRIGGER:-PT15H");
    expect(ics).toContain("TRIGGER:PT9H");
    expect(ics.match(/BEGIN:VALARM/g)).toHaveLength(2);
  });

  it("日期格式不對的事件不放", () => {
    expect(icsCalendar("x", [{ uid: "a", date: "", title: "t" }, { uid: "b", date: "2027/01/05", title: "t" }])).not.toContain("BEGIN:VEVENT");
  });
});

describe("行事曆的內容", () => {
  it("照顧項目放下一次的日期；沒有日期的不放", () => {
    const ev = calendarEvents({ ...empty(), care: [{ item: care("c1", "2027-01-05"), path: "/care" }, { item: care("c2", ""), path: "/care" }] }, TODAY, link);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ uid: "care-c1@congciyouni", date: "2027-01-05", title: "麻糬：心絲蟲預防", url: "https://example.test/care", alarmHours: -15 });
  });

  it("回診放回診日，帶醫院名字；一個月前的不放", () => {
    const visits = [
      { rec: rec("r1", "2027-01-08", "安心動物醫院"), petName: "麻糬", path: "/pets/p1/visit" },
      { rec: rec("r2", "2026-11-01"), petName: "麻糬", path: "/pets/p1/visit" },
      { rec: rec("r3", ""), petName: "麻糬", path: "/pets/p1/visit" },
    ];
    const ev = calendarEvents({ ...empty(), visits }, TODAY, link);
    expect(ev.map((e) => e.title)).toEqual(["麻糬回診：安心動物醫院"]);
    expect(ev[0].url).toBe("https://example.test/pets/p1/visit");
  });

  it("生活變動放那一天（已經發生的不放）；承諾書放滿一年的那天，當天早上提醒", () => {
    const change = (id: string, date: string, when: ChangeDoc["answers"]["when"]) =>
      ({ id, petName: "麻糬", answers: { change: "搬家", when, date } }) as unknown as ChangeDoc;
    const promise = { id: "pr1", petName: "麻糬", signedOn: "2026-03-10" } as PromiseDoc;
    const ev = calendarEvents({ ...empty(), changes: [change("ch1", "2027-02-01", "一到三個月"), change("ch2", "2026-12-01", "已經發生")], promises: [promise] }, TODAY, link);
    expect(ev.map((e) => [e.date, e.title])).toEqual([["2027-02-01", "麻糬：搬家"], ["2027-03-10", "回顧為麻糬簽的飼養承諾書"]]);
    expect(ev[1].alarmHours).toBe(9);
    // 回顧過了：行事曆換成明年的回顧日
    const reviewed = { ...promise, signedOn: "2025-03-10", reviewedOn: "2026-03-05" } as PromiseDoc;
    expect(calendarEvents({ ...empty(), promises: [reviewed] }, TODAY, link).map((e) => e.date)).toEqual(["2027-03-05"]);
  });

  it("全部照日期排好", () => {
    const ev = calendarEvents({ ...empty(), care: [{ item: care("c1", "2027-03-01"), path: "/care" }, { item: care("c2", "2027-01-01"), path: "/care" }] }, TODAY, link);
    expect(ev.map((e) => e.date)).toEqual(["2027-01-01", "2027-03-01"]);
  });
});

describe("行事曆的私人網址", () => {
  beforeEach(() => resetFileDb());

  it("同一個人拿到的都是同一條；重新產生後舊的馬上失效", async () => {
    await repo.ensureOwner("owner", "小明");
    const a = await calTokenFor("owner");
    expect(a).toMatch(/^[\w-]{22}$/);
    expect(await calTokenFor("owner")).toBe(a);
    expect((await getCalToken(a))?.uid).toBe("owner");
    const b = await resetCalToken("owner");
    expect(b).not.toBe(a);
    expect(await getCalToken(a)).toBeNull();
    expect((await getCalToken(b))?.uid).toBe("owner");
  });

  it("格式不對或不存在的網址拿不到東西", async () => {
    expect(await getCalToken("../owners/x")).toBeNull();
    expect(await getCalToken("short")).toBeNull();
    expect(await getCalToken("a".repeat(22))).toBeNull();
  });

  it("刪除帳號後，訂閱網址也失效", async () => {
    await repo.ensureOwner("owner", "小明");
    const t = await calTokenFor("owner");
    await deleteOwner("owner");
    expect(await getCalToken(t)).toBeNull();
  });

  it("自己的毛孩加上一起照顧的毛孩；家人點開的是家人頁和家人版的看診摘要；離開的毛孩不放", async () => {
    await repo.ensureOwner("owner", "小明");
    await repo.ensureOwner("mom", "媽媽");
    const pet = await repo.savePet("owner", { name: "麻糬", kind: "狗" });
    const gone = await repo.savePet("owner", { name: "阿福", kind: "狗", status: "已離開" });
    await repo.addCare({ ...care("c1", "2027-01-05"), uid: "owner", petId: pet.id });
    await repo.addCare({ ...care("c2", "2027-01-06"), uid: "owner", petId: gone.id, petName: "阿福" });
    await repo.saveRecord("owner", "麻糬", { ...rec("x", "2027-01-08", "安心動物醫院"), petId: pet.id });
    // 離開的毛孩的承諾回顧也不放（不然一年後會出現「回顧為阿福簽的飼養承諾書」）
    await repo.savePromise("owner", { petId: gone.id, petName: "阿福", signer: "小明", items: [], backup: null, fallbacks: [], note: "", signedOn: TODAY });
    const inv = await createInvite("owner", "小明");
    const fam = await acceptInvite(inv.id, "mom", "媽媽");
    if (!fam.ok) throw new Error(fam.error);

    const mine = await calendarFor("owner", TODAY);
    expect(mine.map((e) => e.title)).toEqual(["麻糬：心絲蟲預防", "麻糬回診：安心動物醫院"]);
    expect(mine[0].url).toContain("/care");

    const moms = await calendarFor("mom", TODAY);
    expect(moms.map((e) => e.title)).toEqual(["麻糬：心絲蟲預防", "麻糬回診：安心動物醫院"]);
    expect(moms[0].url).toContain(`/family/${fam.family.id}`);
    expect(moms[1].url).toContain(`/pets/${pet.id}/visit?f=${fam.family.id}`);
  });
});
