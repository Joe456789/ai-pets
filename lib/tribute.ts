// 不用 AI 的紀念文草稿：AI 暫停時，把飼主自己寫的回憶、個性和喜歡的事排成一段，飼主再自己改。
// 只用飼主寫的內容，不加宗教或「去了哪裡」的說法，也不提死因。

export type TributeInput = { name: string; kind: string; years: string; memories: string; traits?: string[]; likes?: string; habits?: string };

/** 回憶裡前面幾句（大約 160 字以內，句子不切半）。 */
function firstSentences(text: string, max = 160) {
  const parts = text.replace(/\r/g, "").split(/(?<=[。！？!?])|\n+/).map((s) => s.trim()).filter(Boolean);
  let out = "";
  for (const p of parts) {
    const s = /[。！？!?]$/.test(p) ? p : `${p}。`;
    if (out && (out + s).length > max) break;
    out += s;
  }
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
}

export function tributeTemplate(x: TributeInput) {
  const name = x.name.trim() || "牠";
  const who = x.traits?.length ? `${name}是一隻${x.traits.join("、")}的${x.kind}` : `${name}是我們家的${x.kind}`;
  const since = x.years ? `，${x.years} 一直陪在我們身邊` : "";
  const likes = x.likes?.trim() ? `牠最喜歡${x.likes.trim().replace(/[。.]$/, "")}。` : "";
  const habits = x.habits?.trim() ? `我們會一直記得牠${x.habits.trim().replace(/[。.]$/, "")}的樣子。` : "";
  const memories = firstSentences(x.memories);
  return [`${who}${since}。`, likes + habits, memories, `謝謝${name}給我們的每一天。我們陪牠走完了一生，這些日子會一直留在心裡。`]
    .filter(Boolean).join("\n\n");
}
