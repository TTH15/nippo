import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/server/db/client";
import { INSPECTION_BUCKET } from "@/server/vehicleQr/inspectionStorage";

export const dynamic = "force-dynamic";

// GET: 保存だけされて受渡しに使われなかった車体写真を片付ける
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET が未設定です" }, { status: 503 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { data, error } = await supabase.rpc("unused_handoff_photos", { p_limit: 500 });
  // DB更新より先に Web を公開した間は、片付ける写真もまだない
  if (error?.code === "PGRST202") return NextResponse.json({ removed: 0 });
  if (error) return NextResponse.json({ error: "未使用の写真を確認できませんでした" }, { status: 500 });
  // 稼働の点検写真と取り違えないよう、消す直前にも受渡し用の名前だけに絞る
  const paths = ((data ?? []) as string[]).filter(path => /^[^/]+\/[^/]+\/handoff-[^/]+$/.test(path));
  if (paths.length) {
    const { error: removeError } = await supabase.storage.from(INSPECTION_BUCKET).remove(paths);
    if (removeError) return NextResponse.json({ error: "未使用の写真を片付けられませんでした" }, { status: 500 });
  }
  return NextResponse.json({ removed: paths.length });
}
