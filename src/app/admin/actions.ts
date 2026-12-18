"use server";

import { stripe } from "@/lib/stripe";
import { getPricing, setStandardPrice } from "@/lib/pricing";
import { getLatestSubscription } from "@/lib/subscription";
import { parsePublishAt } from "@/lib/publish";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { isAdminEmail } from "@/lib/admin";
import { db } from "@/db";
import { videos, pdfDocuments, users, events } from "@/db/schema";
import { markAutoEventSkipped } from "@/lib/event-schedule";
import { eq } from "drizzle-orm";
import { deletePdf, storedPdfKeyFromUrl } from "@/lib/pdf-storage";
import { isBodyPartSlug } from "@/data/body-parts";
import { isMemberStatus } from "@/lib/member-status";
import { parseVideoInput } from "@/lib/video-id";
import { movePdf, moveVideo, nextPdfSortOrder, nextVideoSortOrder, type Direction } from "@/lib/ordering";
import { movePart } from "@/lib/part-order";
import { queueApprovedEmail } from "@/lib/welcome-email";

async function assertAdmin() {
  const session = await auth();
  if (!isAdminEmail(session?.user?.email)) {
    throw new Error("管理者権限がありません");
  }
}

async function eventExists(id: string) {
  const [row] = await db.select({ id: events.id }).from(events).where(eq(events.id, id)).limit(1);
  return !!row;
}

/** Reads the video form fields shared by the add and edit forms. */
function parseUnlockWeek(raw: FormDataEntryValue | null): number | null {
  const n = Number(String(raw ?? "").trim());
  return Number.isInteger(n) && n >= 2 && n <= 104 ? n : null; // 1 や空欄は「最初から」
}

function readVideoForm(formData: FormData) {
  const title = String(formData.get("title") ?? "").trim().slice(0, 200);
  const description = String(formData.get("description") ?? "").trim().slice(0, 2000);
  const instructorName = String(formData.get("instructorName") ?? "").trim().slice(0, 100);
  const bodyPartRaw = String(formData.get("bodyPart") ?? "");
  const providerRaw = String(formData.get("provider") ?? "youtube");
  const videoInput = String(formData.get("providerVideoId") ?? "");
  const embedHashRaw = String(formData.get("embedHash") ?? "").trim();
  const eventIdRaw = String(formData.get("eventId") ?? "").trim();
  // Accept a full YouTube/Vimeo URL as well as a bare video ID.
  const parsed = parseVideoInput(videoInput, providerRaw);
  if (!title || !parsed) return null;

  return {
    title,
    description: description || null,
    instructorName: instructorName || null,
    bodyPart: isBodyPartSlug(bodyPartRaw) ? bodyPartRaw : null,
    provider: parsed.provider,
    providerVideoId: parsed.id,
    embedHash: parsed.provider === "vimeo" ? embedHashRaw || parsed.hash || null : null,
    eventId: eventIdRaw || null,
    publishAt: parsePublishAt(formData.get("publishAt")),
    unlockWeek: parseUnlockWeek(formData.get("unlockWeek")),
    isFree: formData.get("isFree") === "on",
    premiumOnly: formData.get("premiumOnly") === "on",
  };
}

export async function addVideoAction(formData: FormData) {
  await assertAdmin();
  const values = readVideoForm(formData);
  if (!values) redirect("/admin?videoError=1#videos");
  if (values.eventId && !(await eventExists(values.eventId))) values.eventId = null;
  // New videos go to the end of their body-part group.
  await db.insert(videos).values({ ...values, sortOrder: await nextVideoSortOrder(values.bodyPart) });
  revalidatePath("/admin");
  revalidatePath("/videos");
  revalidatePath("/free");
  revalidatePath("/");
}

export async function updateVideoAction(formData: FormData) {
  await assertAdmin();
  const id = String(formData.get("id") ?? "");
  if (!id) return;
  const values = readVideoForm(formData);
  if (!values) redirect(`/admin/videos/${id}?error=1`);
  if (values.eventId && !(await eventExists(values.eventId))) values.eventId = null;
  const [current] = await db.select().from(videos).where(eq(videos.id, id)).limit(1);
  if (!current) return;
  // Moved to another body part: put it at the end of that group.
  const sortOrder =
    current.bodyPart === values.bodyPart ? current.sortOrder : await nextVideoSortOrder(values.bodyPart);
  await db.update(videos).set({ ...values, sortOrder }).where(eq(videos.id, id));
  revalidatePath("/admin");
  revalidatePath("/videos");
  revalidatePath("/free");
  revalidatePath("/");
  revalidatePath(`/videos/${id}`);
  redirect(`/admin/videos/${id}?saved=1`);
}

export async function deleteVideoAction(formData: FormData) {
  await assertAdmin();
  const id = String(formData.get("id") ?? "");
  if (!id) return;
  await db.delete(videos).where(eq(videos.id, id));
  revalidatePath("/admin");
  revalidatePath("/videos");
  revalidatePath("/free");
  revalidatePath("/");
}

export async function updatePdfAction(formData: FormData) {
  await assertAdmin();
  const id = String(formData.get("id") ?? "");
  const title = String(formData.get("title") ?? "").trim().slice(0, 200);
  const description = String(formData.get("description") ?? "").trim().slice(0, 2000);
  const bodyPartRaw = String(formData.get("bodyPart") ?? "");
  const disease = String(formData.get("disease") ?? "").trim().slice(0, 100);
  if (!id || !title) {
    throw new Error("タイトルは必須です");
  }
  const eventIdRaw = String(formData.get("eventId") ?? "").trim();
  const eventId = eventIdRaw && (await eventExists(eventIdRaw)) ? eventIdRaw : null;
  // セミナースライド（開催回あり）は部位・疾患を付けない
  const bodyPart = !eventId && isBodyPartSlug(bodyPartRaw) ? bodyPartRaw : null;
  const dis = eventId ? null : disease || null;
  const [current] = await db.select().from(pdfDocuments).where(eq(pdfDocuments.id, id)).limit(1);
  if (!current) return;
  // Moved to another part/condition: put it at the end of that group.
  const sameGroup = current.bodyPart === bodyPart && (current.disease ?? null) === dis;
  const sortOrder = sameGroup ? current.sortOrder : await nextPdfSortOrder(bodyPart, dis);
  await db
    .update(pdfDocuments)
    .set({
      title,
      description: description || null,
      bodyPart,
      disease: dis,
      eventId,
      sortOrder,
      publishAt: parsePublishAt(formData.get("publishAt")),
      unlockWeek: parseUnlockWeek(formData.get("unlockWeek")),
    })
    .where(eq(pdfDocuments.id, id));
  revalidatePath("/admin");
  revalidatePath("/pdfs");
  revalidatePath(`/pdfs/${id}`);
  redirect(`/admin/pdfs/${id}?saved=1`);
}

export async function deletePdfAction(formData: FormData) {
  await assertAdmin();
  const id = String(formData.get("id") ?? "");
  if (!id) return;
  const [doc] = await db.select().from(pdfDocuments).where(eq(pdfDocuments.id, id)).limit(1);
  await db.delete(pdfDocuments).where(eq(pdfDocuments.id, id));
  // Also remove the file itself if it was uploaded into our private storage.
  const key = doc ? storedPdfKeyFromUrl(doc.url) : null;
  if (key) await deletePdf(key);
  revalidatePath("/admin");
  revalidatePath("/pdfs");
}

export async function setMemberStatusAction(formData: FormData) {
  await assertAdmin();
  const id = String(formData.get("id") ?? "");
  const status = String(formData.get("status") ?? "");
  if (!id || !isMemberStatus(status)) return;

  const [member] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  if (!member || member.status === status) return;

  await db
    .update(users)
    .set({
      status,
      approvedAt: status === "approved" ? new Date() : member.approvedAt,
    })
    .where(eq(users.id, id));

  // Let the member know the first time they are approved.
  if (status === "approved" && !member.approvedAt) {
    queueApprovedEmail({ email: member.email, name: member.name });
  }
  revalidatePath("/admin");
}

function readDirection(formData: FormData): Direction | null {
  const dir = String(formData.get("dir") ?? "");
  return dir === "up" || dir === "down" ? dir : null;
}

export async function moveVideoAction(formData: FormData) {
  await assertAdmin();
  const id = String(formData.get("id") ?? "");
  const dir = readDirection(formData);
  if (!id || !dir) return;
  await moveVideo(id, dir);
  revalidatePath("/admin");
  revalidatePath("/videos");
  revalidatePath("/free");
  revalidatePath("/");
}

export async function movePdfAction(formData: FormData) {
  await assertAdmin();
  const id = String(formData.get("id") ?? "");
  const dir = readDirection(formData);
  if (!id || !dir) return;
  await movePdf(id, dir);
  revalidatePath("/admin");
  revalidatePath("/pdfs");
}

/** Reads the 医療者交流会 form shared by the add and edit forms; null if invalid. */
function readEventForm(formData: FormData) {
  const str = (k: string, max: number) => String(formData.get(k) ?? "").trim().slice(0, max);
  const title = str("title", 100) || "医療者交流会";
  const eventDate = str("eventDate", 10);
  const time = (v: string) => (/^\d{1,2}:\d{2}$/.test(v) ? v : null);
  const applyUrl = str("applyUrl", 500);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) return null;
  if (applyUrl && !/^https?:\/\//i.test(applyUrl)) return null;
  return {
    title,
    eventDate,
    startTime: time(str("startTime", 5)),
    endTime: time(str("endTime", 5)),
    venue: str("venue", 200) || null,
    description: str("description", 2000) || null,
    applyUrl: applyUrl || null,
  };
}

export async function addEventAction(formData: FormData) {
  await assertAdmin();
  const values = readEventForm(formData);
  if (!values) redirect("/admin?eventError=1#events");
  await db.insert(events).values(values);
  revalidatePath("/admin");
  revalidatePath("/dashboard");
}

export async function updateEventAction(formData: FormData) {
  await assertAdmin();
  const id = String(formData.get("id") ?? "");
  if (!id) return;
  const values = readEventForm(formData);
  if (!values) redirect(`/admin/events/${id}?error=1`);
  await db.update(events).set(values).where(eq(events.id, id));
  revalidatePath("/admin");
  revalidatePath("/dashboard");
  redirect(`/admin/events/${id}?saved=1`);
}

export async function deleteEventAction(formData: FormData) {
  await assertAdmin();
  const id = String(formData.get("id") ?? "");
  if (!id) return;
  await db.delete(events).where(eq(events.id, id));
  await markAutoEventSkipped(id); // 自動登録の回を消したら、その月は中止扱い
  revalidatePath("/admin");
  revalidatePath("/dashboard");
}

export async function movePartAction(formData: FormData) {
  await assertAdmin();
  const slug = String(formData.get("id") ?? "");
  const dir = readDirection(formData);
  if (!slug || !dir) return;
  await movePart(slug, dir);
  revalidatePath("/admin");
  revalidatePath("/videos");
  revalidatePath("/free");
  revalidatePath("/");
  revalidatePath("/pdfs");
}

/**
 * 学割の承認・解除。契約中の会員は Stripe 側の料金も切り替える
 * （日割りなし・次回の更新分から新しい料金）。
 * 学割承認 → 学割プラン ¥1,980 / 学割解除（卒業など）→ スタンダード（管理画面で選んだ通常料金）
 * 期間限定プラン（¥980）・プレミアムの人は、学割の有無で料金を変えない。
 */
export async function setStudentAction(formData: FormData) {
  await assertAdmin();
  const id = String(formData.get("id") ?? "");
  const value = String(formData.get("value") ?? "");
  const student = value === "approved" ? "approved" : null;
  if (!id) return;

  const [member] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  if (!member) return;
  await db.update(users).set({ student }).where(eq(users.id, id));

  const sub = await getLatestSubscription(id);
  if (sub && ["active", "trialing", "past_due"].includes(sub.status)) {
    const pricing = await getPricing();
    const priceId = student === "approved" ? pricing.student.priceId : pricing.standard.priceId;
    if (priceId) {
      try {
        const current = await stripe.subscriptions.retrieve(sub.stripeSubscriptionId);
        const item = current.items.data[0];
        const keep = [pricing.premium.priceId, pricing.founder.priceId].filter(Boolean);
        if (item && item.price.id !== priceId && !keep.includes(item.price.id)) {
          await stripe.subscriptions.update(sub.stripeSubscriptionId, {
            items: [{ id: item.id, price: priceId }],
            proration_behavior: "none",
            metadata: { ...current.metadata, plan: student === "approved" ? "student" : "standard" },
          });
        }
      } catch (err) {
        console.error("[admin] failed to switch subscription price", err);
        redirect("/admin?studentError=1#members");
      }
    }
  }
  revalidatePath("/admin");
}

/** 運営メンバー（有料プランなしで全部見られる）の付け外し。 */
export async function setStaffAction(formData: FormData) {
  await assertAdmin();
  const id = String(formData.get("id") ?? "");
  if (!id) return;
  await db.update(users).set({ staff: formData.get("value") === "on" }).where(eq(users.id, id));
  revalidatePath("/admin");
}

/**
 * 会員の削除。視聴記録・契約の記録も一緒に消える（元には戻せない）。
 * Stripeで契約中の人は、請求が続いてしまうので先に解約してもらう。
 */
export async function deleteMemberAction(formData: FormData) {
  await assertAdmin();
  const session = await auth();
  const id = String(formData.get("id") ?? "");
  if (!id) return;
  const [member] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  if (!member) return;
  if (member.id === session?.user?.id || isAdminEmail(member.email)) {
    redirect("/admin?deleteError=admin#members");
  }
  const sub = await getLatestSubscription(id);
  if (sub && ["active", "trialing", "past_due", "unpaid", "incomplete"].includes(sub.status)) {
    redirect("/admin?deleteError=subscribed#members");
  }
  await db.delete(users).where(eq(users.id, id));
  revalidatePath("/admin");
  redirect("/admin?deleted=1#members");
}

/** 期間限定プランの受付が終わったあとの通常料金（Stripe の Price）を選ぶ。 */
export async function setStandardPriceAction(formData: FormData) {
  await assertAdmin();
  const priceId = String(formData.get("priceId") ?? "");
  if (!priceId.startsWith("price_")) redirect("/admin?priceError=1#pricing");
  try {
    const price = await stripe.prices.retrieve(priceId);
    if (!price.active || price.currency !== "jpy" || !price.recurring || price.unit_amount == null) {
      redirect("/admin?priceError=1#pricing");
    }
    await setStandardPrice(price.id, price.unit_amount);
  } catch (err) {
    if (err && typeof err === "object" && "digest" in err) throw err; // redirect
    console.error("[admin] failed to set standard price", err);
    redirect("/admin?priceError=1#pricing");
  }
  revalidatePath("/", "layout");
  redirect("/admin?priceSaved=1#pricing");
}
