"use client";

import { useEffect, useState } from "react";

/**
 * 看診摘要裡「這次想問醫生的事」：只存在這支手機（localStorage），不會上傳到伺服器。
 * 畫面上是輸入框；列印時印成一段文字。
 */
export function VisitNote({ petId }: { petId: string }) {
  const key = `visit-note:${petId}`;
  const [text, setText] = useState("");
  useEffect(() => {
    try { setText(localStorage.getItem(key) ?? ""); } catch { /* 無痕模式等情況讀不到，就從空白開始 */ }
  }, [key]);
  const change = (v: string) => {
    setText(v);
    try { localStorage.setItem(key, v); } catch { /* 存不了也沒關係，這次的畫面還在 */ }
  };
  return (
    <div className="visit-note">
      <label className="field no-print">
        <span>這次想問醫生的事（只存在這支手機，不會上傳）</span>
        <textarea rows={3} maxLength={500} value={text} placeholder="例如：這週食慾比較差、昨晚吐了兩次、想問飼料要不要換" onChange={(e) => change(e.target.value)} />
      </label>
      {text.trim() && (
        <div className="print-only">
          <h3>這次想問醫生的事</h3>
          <p className="visit-note-text">{text}</p>
        </div>
      )}
    </div>
  );
}
