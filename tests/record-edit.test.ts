import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/lib/db";
import { resetFileDb } from "@/lib/db/file";
import { getRecord, saveRecord, updateRecord } from "@/lib/repo";
import { addMonths } from "@/lib/care";
import { taipeiDate } from "@/lib/time";
import type { RecordDraft, ReminderDoc } from "@/lib/types";

beforeEach(() => resetFileDb());

const future = (n: number) => addMonths(taipeiDate(), n);
const draft = (o: Partial<RecordDraft> = {}): RecordDraft => ({ isMedicalDoc: true, visitDate: "2026-12-01", clinic: "測試醫院", items: [{ name: "健康檢查", note: "" }], meds: [], followUp: "", total: 800, terms: [], ...o });
const reminder = (id: string) => getDb().get<ReminderDoc>(`reminders/${id}`);

describe("修改醫療紀錄", () => {
  it("內容改掉，照片、建立時間和毛孩不變", async () => {
    const rec = await saveRecord("u1", "麻糬", { ...draft(), petId: "p1", photo: "/files/x.jpg" });
    await updateRecord("u1", "麻糬", rec.id, draft({ clinic: "第二醫院", total: 1200 }));
    const after = await getRecord("u1", rec.id);
    expect(after).toMatchObject({ clinic: "第二醫院", total: 1200, photo: "/files/x.jpg", petId: "p1", createdAt: rec.createdAt });
  });
  it("補上回診日就有提醒；改日期，提醒跟著改；拿掉就沒有提醒", async () => {
    const rec = await saveRecord("u1", "麻糬", { ...draft(), petId: "p1", photo: "" });
    expect(await reminder(rec.id)).toBeNull();
    await updateRecord("u1", "麻糬", rec.id, draft({ followUp: future(1) }));
    expect((await reminder(rec.id))?.date).toBe(future(1));
    await updateRecord("u1", "麻糬", rec.id, draft({ followUp: future(2) }));
    expect((await reminder(rec.id))?.date).toBe(future(2));
    await updateRecord("u1", "麻糬", rec.id, draft({ followUp: "" }));
    expect(await reminder(rec.id)).toBeNull();
  });
  it("回診日沒變，已經送過的提醒不會重送", async () => {
    const rec = await saveRecord("u1", "麻糬", { ...draft({ followUp: future(1) }), petId: "p1", photo: "" });
    await getDb().update(`reminders/${rec.id}`, { sent: true });
    await updateRecord("u1", "麻糬", rec.id, draft({ followUp: future(1), clinic: "改名的醫院" }));
    expect((await reminder(rec.id))?.sent).toBe(true);
    expect((await reminder(rec.id))?.text).toContain("改名的醫院");
  });
  it("別人的紀錄改不到", async () => {
    const rec = await saveRecord("u1", "麻糬", { ...draft(), petId: "p1", photo: "" });
    expect(await updateRecord("u2", "麻糬", rec.id, draft({ clinic: "亂改" }))).toBeNull();
    expect((await getRecord("u1", rec.id))?.clinic).toBe("測試醫院");
  });
});
