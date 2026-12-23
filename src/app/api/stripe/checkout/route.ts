import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { createCheckout } from "@/lib/checkout";
import { PREMIUM_ENABLED } from "@/lib/plans";

export async function POST(req: Request) {
  // tier: "basic"（その人の基本料金）または "premium"
  const body = (await req.json().catch(() => null)) as { tier?: string } | null;
  const premium = PREMIUM_ENABLED && body?.tier === "premium"; // プレミアム休止中は基本プランとして扱う

  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "ログインが必要です" }, { status: 401 });
  }

  const result = await createCheckout(session.user.id, { premium });
  if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ url: result.url });
}
