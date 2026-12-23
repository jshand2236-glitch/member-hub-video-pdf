import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/auth";
import { syncCheckoutSession } from "@/lib/subscription-sync";
import { getAppUrl } from "@/lib/url";

// 決済画面から戻る先。契約を取り込んでからマイページへ送る
// （webhook より先に戻ってきても、メニューや案内が「未契約」のままにならない）。
export async function GET(req: NextRequest) {
  const session = await auth();
  const sessionId = req.nextUrl.searchParams.get("session_id");
  if (session?.user?.id && sessionId) await syncCheckoutSession(sessionId, session.user.id);
  return NextResponse.redirect(`${getAppUrl()}/dashboard?checkout=success`);
}
