/**
 * 產生 iCalendar（.ics）文字，給手機行事曆訂閱。只用到整天的事件和提醒。
 * 規格是 RFC 5545：行尾一定是 CRLF；一行超過 75 個位元組要折行（中文一個字 3 個位元組，不能從字中間切）。
 */
export type CalEvent = {
  /** 每次更新都一樣的 ID，行事曆才會更新同一個事件，不會越加越多 */
  uid: string;
  /** 台灣日期 2027-01-05（整天的事件） */
  date: string;
  title: string;
  note?: string;
  url?: string;
  /** 提醒時間，相對當天 0 點幾小時：-15 是前一天早上 9 點，9 是當天早上 9 點 */
  alarmHours?: number;
};

const CRLF = "\r\n";
const enc = new TextEncoder();

/** 文字欄位要跳脫反斜線、分號、逗號和換行。 */
export const escapeText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** 超過 75 個位元組就折行，下一行開頭加一個空白（空白也算在那一行的 75 個裡）。 */
export function foldLine(line: string) {
  const parts: string[] = [];
  let cur = "";
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (bytes + b > limit) {
      parts.push(cur);
      cur = "";
      bytes = 0;
      limit = 74;
    }
    cur += ch;
    bytes += b;
  }
  parts.push(cur);
  return parts.join(`${CRLF} `);
}

const ymd = (date: string) => date.replaceAll("-", "");
const nextDay = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10).replaceAll("-", "");
};
const stamp = (now: Date) => now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const trigger = (h: number) => (h < 0 ? `-PT${-h}H` : `PT${h}H`);

export function icsCalendar(name: string, events: CalEvent[], now = new Date()) {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//CongCiYouNi//Care Calendar//ZH-TW",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(name)}`,
    "X-WR-TIMEZONE:Asia/Taipei",
    "X-APPLE-CALENDAR-COLOR:#2F5D50",
    "REFRESH-INTERVAL;VALUE=DURATION:PT6H",
    "X-PUBLISHED-TTL:PT6H",
  ];
  const dt = stamp(now);
  for (const e of events) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date)) continue;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${e.uid}`,
      `DTSTAMP:${dt}`,
      `DTSTART;VALUE=DATE:${ymd(e.date)}`,
      `DTEND;VALUE=DATE:${nextDay(e.date)}`,
      `SUMMARY:${escapeText(e.title)}`,
    );
    if (e.note) lines.push(`DESCRIPTION:${escapeText(e.note)}`);
    if (e.url) lines.push(`URL:${e.url}`);
    // 整天的提醒事項不要把那天標成「忙碌」
    lines.push("TRANSP:TRANSPARENT");
    if (e.alarmHours !== undefined) lines.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${escapeText(e.title)}`, `TRIGGER:${trigger(e.alarmHours)}`, "END:VALARM");
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join(CRLF) + CRLF;
}
