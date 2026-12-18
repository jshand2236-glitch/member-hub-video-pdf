import { NextResponse, after, type NextRequest } from "next/server";
import { recordView } from "@/lib/views";
import { auth } from "@/auth";
import { isFreeAccessMode } from "@/lib/access";
import { hasActiveSubscription } from "@/lib/subscription";
import { isApprovedMember } from "@/lib/member-status";
import { getPdfManifest, PDF_KEY_PATTERN, streamPdf } from "@/lib/pdf-storage";
import { db } from "@/db";
import { pdfDocuments } from "@/db/schema";
import { eq } from "drizzle-orm";
import { isAdminEmail } from "@/lib/admin";
import { isPublished } from "@/lib/publish";
import { getMemberStart, lockState } from "@/lib/drip";

// Member-only PDF download/viewer endpoint. Same access rule as /pdfs.
export async function GET(req: NextRequest, ctx: RouteContext<"/api/pdfs/[key]">) {
  const { key } = await ctx.params;

  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.redirect(new URL("/login?callbackUrl=/pdfs", req.nextUrl.origin));
  }
  if (!(await isApprovedMember(session.user))) {
    return new NextResponse("運営による会員承認が必要です", { status: 403 });
  }
  if (!isFreeAccessMode() && !(await hasActiveSubscription(session.user.id))) {
    return new NextResponse("会員登録（有料プラン）が必要です", { status: 403 });
  }

  if (!PDF_KEY_PATTERN.test(key)) {
    return new NextResponse("Not found", { status: 404 });
  }
  // 予約配信中の資料は公開日時まで管理者以外には返さない
  const [doc] = await db
    .select({ id: pdfDocuments.id, publishAt: pdfDocuments.publishAt, unlockWeek: pdfDocuments.unlockWeek })
    .from(pdfDocuments)
    .where(eq(pdfDocuments.url, `/api/pdfs/${key}`))
    .limit(1);
  if (doc && !isPublished(doc.publishAt) && !isAdminEmail(session.user.email)) {
    return new NextResponse("Not found", { status: 404 });
  }
  // ステップ配信：解放日より前はファイルも返さない
  if (doc?.unlockWeek && doc.unlockWeek > 1 && !isAdminEmail(session.user.email)) {
    const lock = lockState(doc.unlockWeek, await getMemberStart(session.user.id));
    if (lock.locked) return new NextResponse("この資料はまだ公開前です", { status: 403 });
  }

  // 「新しいタブ / ダウンロード」から直接開いた場合も閲覧済みにする
  if (doc) {
    const uid = session.user.id;
    after(() => recordView(uid, "pdf", doc.id));
  }

  const manifest = await getPdfManifest(key);
  if (!manifest) {
    return new NextResponse("Not found", { status: 404 });
  }

  return new NextResponse(streamPdf(key, manifest), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(manifest.size),
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(manifest.filename)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
