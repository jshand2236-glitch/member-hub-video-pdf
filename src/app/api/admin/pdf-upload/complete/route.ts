import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { auth } from "@/auth";
import { isAdminEmail } from "@/lib/admin";
import { db } from "@/db";
import { events, pdfDocuments } from "@/db/schema";
import { eq } from "drizzle-orm";
import { finalizePdf, PDF_KEY_PATTERN, PDF_MAX_PARTS } from "@/lib/pdf-storage";
import { isBodyPartSlug } from "@/data/body-parts";
import { nextPdfSortOrder } from "@/lib/ordering";
import { parsePublishAt } from "@/lib/publish";
import { parseUnlockWeekValue } from "@/lib/drip";

const bodySchema = z.object({
  key: z.string().regex(PDF_KEY_PATTERN),
  parts: z.number().int().min(1).max(PDF_MAX_PARTS),
  size: z.number().int().positive(),
  filename: z.string().min(1).max(200),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).optional(),
  bodyPart: z.string().optional(),
  disease: z.string().trim().max(100).optional(),
  publishAt: z.string().optional(),
  unlockWeek: z.string().max(10).optional(),
  eventId: z.string().max(100).optional(),
});

// Called once every chunk has been uploaded: makes the file servable and
// adds it to the member PDF list.
export async function POST(req: NextRequest) {
  const session = await auth();
  if (!isAdminEmail(session?.user?.email)) {
    return NextResponse.json({ error: "管理者権限がありません" }, { status: 403 });
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "入力内容が正しくありません" }, { status: 400 });
  }
  const { key, parts, size, filename, title, description, bodyPart, disease, publishAt } = parsed.data;
  // セミナースライド：開催回が実在するときだけ紐づける（部位・疾患は付けない）
  const [ev] = parsed.data.eventId
    ? await db.select({ id: events.id }).from(events).where(eq(events.id, parsed.data.eventId)).limit(1)
    : [];
  const eventId = ev?.id ?? null;

  const ok = await finalizePdf(key, { parts, size, filename });
  if (!ok) {
    return NextResponse.json({ error: "アップロードが完了していません。もう一度お試しください。" }, { status: 400 });
  }

  const part = !eventId && bodyPart && isBodyPartSlug(bodyPart) ? bodyPart : null;
  const dis = eventId ? null : disease || null;
  await db.insert(pdfDocuments).values({
    title,
    description: description || null,
    url: `/api/pdfs/${key}`,
    bodyPart: part,
    disease: dis,
    eventId,
    publishAt: parsePublishAt(publishAt),
    unlockWeek: parseUnlockWeekValue(parsed.data.unlockWeek),
    // New PDFs go to the end of their part/condition group.
    sortOrder: await nextPdfSortOrder(part, dis),
  });

  revalidatePath("/admin");
  revalidatePath("/pdfs");
  revalidatePath("/videos", "layout");
  return NextResponse.json({ ok: true });
}
