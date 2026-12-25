import { NextResponse } from "next/server";
import { startSession } from "@/lib/auth";
import { ensureOwner } from "@/lib/repo";

/** 本機開發專用的假登入，正式環境一律 404。?as=family 是第二個測試帳號（測家人共同照顧用）。 */
export async function POST(req: Request) {
  if (process.env.NODE_ENV === "production") return new NextResponse("Not found", { status: 404 });
  const family = new URL(req.url).searchParams.get("as") === "family";
  const [uid, name] = family ? ["dev-family", "本機測試家人"] : ["dev-owner", "本機測試飼主"];
  await ensureOwner(uid, name);
  await startSession(uid);
  return NextResponse.json({ ok: true });
}
