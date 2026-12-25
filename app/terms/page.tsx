import Link from "next/link";
import { PageHead } from "@/components/ui";
import { HEALTH_NOTICE } from "@/lib/constants";

export const metadata = { title: "使用條款｜從此有你" };

const UPDATED = "2026-12-25";

export default function TermsPage() {
  return (
    <>
      <PageHead title="使用條款" sub={`最後更新：${UPDATED}`} />
      <article className="card legal">
        <p>使用「從此有你」（網站和 LINE 官方帳號），就表示你同意下面的條款。</p>

        <h2>服務內容</h2>
        <p>飼養前評估、飼養承諾書、養前準備清單、生活變動檢查、照顧提醒、醫療紀錄整理、飼主小學堂和 3D 紀念。目的是讓毛孩被好好照顧一輩子。</p>

        <h2>不是醫療建議</h2>
        <p>{HEALTH_NOTICE}毛孩身體不舒服或有緊急狀況，請馬上帶去動物醫院。</p>

        <h2>AI 的限制</h2>
        <ul>
          <li>AI 整理的醫療單據可能看錯，存檔前請自己對照單據確認，也可以手動修改。</li>
          <li>評估分數由固定規則計算，只是幫你想清楚的參考，不代表一定能或不能養。</li>
          <li>3D 是依照片重建的樣子，盡量像牠，但不保證每個細節都一樣。</li>
        </ul>

        <h2>你的帳號和內容</h2>
        <ul>
          <li>用 LINE 登入。請保管好你的手機和 LINE 帳號。</li>
          <li>你上傳的照片和寫的文字仍然屬於你。你同意我們為了提供服務而儲存和處理它們（例如交給 AI 整理、重建 3D），細節見<Link href="/privacy">隱私權政策</Link>。</li>
          <li>請只上傳你有權使用的照片。緊急照顧人的資料，請先取得對方同意。</li>
          <li>示範帳號的資料是虛構的，只能看、不能改。</li>
        </ul>

        <h2>不可以做的事</h2>
        <ul>
          <li>上傳違法、侵害他人權益，或和毛孩照顧無關的內容。</li>
          <li>嘗試讀取別人的資料，或用程式大量存取服務。</li>
        </ul>

        <h2>費用</h2>
        <p>目前所有功能都免費。付費方案（<Link href="/plans">方案頁</Link>）開放前，會先公布價格和內容，由你自己決定要不要購買，不會自動扣款。</p>

        <h2>服務變更和停止</h2>
        <p>服務可能因為維護、AI 或雲端供應商的狀況而暫停。如果要停止服務，會至少提前 30 天在 LINE 官方帳號通知，讓你下載資料。</p>

        <h2>責任</h2>
        <p>在法律允許的範圍內，我們會盡力讓服務正確、穩定，但不保證完全沒有錯誤或中斷。照顧毛孩的決定，請以你和獸醫師的判斷為準。</p>

        <h2>其他</h2>
        <p>本條款依中華民國法律解釋。條款修改時會更新這一頁上方的日期；有問題請在 LINE 官方帳號留言。</p>
      </article>
      <p className="small" style={{ marginTop: 12 }}><Link href="/privacy">隱私權政策</Link></p>
    </>
  );
}
