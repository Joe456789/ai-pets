import { exportOwner } from "@/lib/account";
import { currentUid } from "@/lib/auth";
import { taipeiDate } from "@/lib/time";

export const dynamic = "force-dynamic";

/** 下載我的資料：登入的人下載自己的全部資料（JSON）。 */
export async function GET() {
  const uid = await currentUid();
  if (!uid) return Response.json({ error: "請先登入" }, { status: 401 });
  const data = await exportOwner(uid);
  const name = encodeURIComponent(`從此有你-我的資料-${taipeiDate()}.json`);
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="my-data.json"; filename*=UTF-8''${name}`,
      "Cache-Control": "private, no-store",
    },
  });
}
