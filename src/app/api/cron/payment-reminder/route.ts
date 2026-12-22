import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { sendPaymentReminders } from "@/lib/payment-reminder";

// netlify/functions/payment-reminder.mts（毎晩20時）だけが呼ぶ。
// 合言葉は AUTH_SECRET から作るので、環境変数の追加は不要。
export async function POST(req: Request) {
  const secret = process.env.AUTH_SECRET;
  if (!secret) return NextResponse.json({ error: "Not configured" }, { status: 500 });
  const expected = createHmac("sha256", secret).update("cron:payment-reminder").digest();
  const given = Buffer.from(req.headers.get("x-cron-key") ?? "", "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await sendPaymentReminders();
  console.log("[payment-reminder]", JSON.stringify(result));
  return NextResponse.json(result);
}
