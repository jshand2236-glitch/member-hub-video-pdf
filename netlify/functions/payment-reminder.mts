import { createHmac } from "node:crypto";

// 承認後3日たっても未払いの会員への再案内メール。中身は src/lib/payment-reminder.ts。
export default async () => {
  const secret = process.env.AUTH_SECRET;
  const base = process.env.URL;
  if (!secret || !base) {
    console.error("[payment-reminder] AUTH_SECRET or URL is not set");
    return;
  }
  const key = createHmac("sha256", secret).update("cron:payment-reminder").digest("hex");
  const res = await fetch(`${base}/api/cron/payment-reminder`, { method: "POST", headers: { "x-cron-key": key } });
  console.log("[payment-reminder]", res.status, await res.text());
};

// 日本時間 20:00・20:10・20:20（UTC 11時台）。1回で送りきれない分と失敗分を続きで送る
export const config = { schedule: "0,10,20 11 * * *" };
