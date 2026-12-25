"use client";

/** 列印這一頁（承諾書、準備清單）。列印時頁首、按鈕這些都不會印出來。 */
export function PrintButton({ label = "列印或存成 PDF" }: { label?: string }) {
  return <button className="btn small no-print" onClick={() => window.print()}>{label}</button>;
}
