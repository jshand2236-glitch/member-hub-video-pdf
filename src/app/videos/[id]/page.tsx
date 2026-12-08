import Link from "next/link";
import { notFound } from "next/navigation";
import { requireActiveSubscriber } from "@/lib/require-subscriber";
import { db } from "@/db";
import { events, pdfDocuments, videos } from "@/db/schema";
import { formatEventDate } from "@/lib/events";
import { and, asc, eq } from "drizzle-orm";
import { findBodyPart } from "@/data/body-parts";
import { isAdminEmail } from "@/lib/admin";
import { formatUnlockDate, getMemberStart, lockState } from "@/lib/drip";
import { formatPublishAt, isPublished, isPublishedSql } from "@/lib/publish";
import { hasPremiumAccess, isPremiumLocked } from "@/lib/premium";
import { recordView } from "@/lib/views";
import { after } from "next/server";

function buildEmbedUrl(video: typeof videos.$inferSelect): string {
  if (video.provider === "youtube") {
    return `https://www.youtube.com/embed/${video.providerVideoId}`;
  }
  // vimeo - unlisted videos require the "h" hash parameter
  const hashParam = video.embedHash ? `?h=${video.embedHash}` : "";
  return `https://player.vimeo.com/video/${video.providerVideoId}${hashParam}`;
}

export default async function VideoDetailPage(props: PageProps<"/videos/[id]">) {
  const { id } = await props.params;
  // Access check and data load run in parallel to save a database round trip.
  const [session, [video]] = await Promise.all([
    requireActiveSubscriber("/videos"),
    db.select().from(videos).where(eq(videos.id, id)).limit(1),
  ]);
  const isAdmin = isAdminEmail(session.user?.email);
  // 予約配信中の動画は公開日時まで会員には見せない（管理者は確認用に見られる）
  if (!video || (!isPublished(video.publishAt) && !isAdmin)) {
    notFound();
  }
  const scheduled = !isPublished(video.publishAt);
  // ステップ配信：入会日から数えた解放日まではプレーヤーを出さない
  const unlockWeek = video.isFree ? null : video.unlockWeek; // 無料公開の動画はステップ配信しない
  const lock = lockState(
    unlockWeek,
    !isAdmin && unlockWeek && unlockWeek > 1 ? await getMemberStart(session.user!.id!) : null,
    { isAdmin },
  );

  const premiumLocked = video.premiumOnly
    ? isPremiumLocked(video, await hasPremiumAccess(session.user as { id: string; email?: string | null }))
    : false;
  const embedUrl = buildEmbedUrl(video);
  // プレーヤーを出したときだけ「視聴済み」にする（鍵がかかっているときは記録しない）
  if (!premiumLocked && !lock.locked) {
    const uid = session.user!.id!;
    after(() => recordView(uid, "video", video.id));
  }
  const part = findBodyPart(video.bodyPart);
  const [[event], slides] = video.eventId
    ? await Promise.all([
        db.select().from(events).where(eq(events.id, video.eventId)).limit(1),
        // 同じ開催回のセミナースライド（資料PDF）
        db
          .select({ id: pdfDocuments.id, title: pdfDocuments.title, url: pdfDocuments.url })
          .from(pdfDocuments)
          .where(and(eq(pdfDocuments.eventId, video.eventId), isPublishedSql(pdfDocuments.publishAt)))
          .orderBy(asc(pdfDocuments.sortOrder), asc(pdfDocuments.createdAt)),
      ])
    : [[], []];

  return (
    <div className="mx-auto max-w-4xl px-4 py-16 sm:px-6">
      {scheduled && video.publishAt && (
        <p className="mb-6 rounded-[4px] border border-accent/40 bg-accent/10 px-4 py-3 text-sm">
          予約配信：{formatPublishAt(video.publishAt)} に公開されます。まだ会員には表示されていません（管理者のみ確認できます）。
        </p>
      )}
      <nav aria-label="パンくず" className="text-sm text-muted">
        <Link href="/videos" className="hover:underline">
          動画一覧
        </Link>
        {event || !part ? (
          <>
            <span className="mx-2">/</span>
            <Link href="/videos?part=seminar" className="hover:underline">
              オフラインセミナー
            </Link>
          </>
        ) : (
          part && (
            <>
              <span className="mx-2">/</span>
              <Link href={`/videos?part=${part.slug}`} className="hover:underline">
                {part.label}
              </Link>
            </>
          )
        )}
      </nav>

      <p className="mt-4 text-sm font-medium text-accent">
        {[event ? `${formatEventDate(event.eventDate)} ${event.title}` : (part?.label ?? "オフラインセミナー"), video.instructorName]
          .filter(Boolean)
          .join(" ・ ")}
      </p>
      <h1 className="mt-1 font-serif text-2xl font-semibold">{video.title}</h1>
      {video.description && (
        <p className="mt-2 text-sm text-muted">{video.description}</p>
      )}

      {premiumLocked ? (
        <div className="mt-6 flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-[4px] bg-navy-deep px-6 text-center text-white">
          <span className="rounded-full border border-accent px-3 py-0.5 font-sans text-xs tracking-wider text-accent">PREMIUM</span>
          <p className="font-sans text-lg font-semibold">プレミアムプラン限定の動画です</p>
          <p className="text-sm text-white/75">プレミアムプランにお申し込みいただくと、ご覧いただけます。</p>
          <Link href="/pricing" className="mt-2 rounded-[4px] bg-accent px-5 py-2 text-sm text-white hover:bg-accent-hover">
            プランを見る
          </Link>
        </div>
      ) : lock.locked ? (
        <div className="mt-6 flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-[4px] bg-navy-deep px-6 text-center text-white">
          <svg viewBox="0 0 24 24" className="h-9 w-9" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <rect x="5" y="11" width="14" height="9" rx="1.5" />
            <path d="M8 11V8a4 4 0 0 1 8 0v3" />
          </svg>
          <p className="font-sans text-lg font-semibold">あと{lock.daysLeft}日で公開</p>
          <p className="text-sm text-white/75">
            この動画は入会から{video.unlockWeek}週目（{formatUnlockDate(lock.unlocksAt)}）に見られるようになります。
          </p>
        </div>
      ) : (
        <div className="mt-6 aspect-video w-full overflow-hidden rounded-[4px] bg-black">
          <iframe
            src={embedUrl}
            title={video.title}
            className="h-full w-full"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
          />
        </div>
      )}
      {slides.length > 0 && (
        <section className="mt-8 rounded-[4px] border border-line p-5" aria-labelledby="slides-heading">
          <h2 id="slides-heading" className="flex items-center gap-2 text-sm font-semibold">
            <span className="h-3.5 w-[3px] bg-accent" aria-hidden="true" />
            この回のスライド
          </h2>
          <ul className="mt-3 space-y-2">
            {slides.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                <Link href={`/pdfs/${s.id}`} className="font-medium hover:text-accent">
                  <span className="mr-2 rounded-[3px] bg-navy px-1.5 py-0.5 font-sans text-[10px] font-semibold tracking-wider text-accent-light">PDF</span>
                  {s.title}
                </Link>
                <a href={s.url} target="_blank" rel="noopener noreferrer" className="font-sans text-xs text-muted hover:underline">
                  新しいタブ / ダウンロード
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {isAdmin && video.unlockWeek && video.unlockWeek > 1 && (
        <p className="mt-3 text-xs text-muted">ステップ配信：会員には入会{video.unlockWeek}週目に解放されます（管理者は常に視聴できます）。</p>
      )}
    </div>
  );
}
