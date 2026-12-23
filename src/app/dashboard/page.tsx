import { isPublishedSql } from "@/lib/publish";
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { getLatestSubscription, hasActiveSubscription, isStaffOrAdmin } from "@/lib/subscription";
import { isCheckoutTester, isFreeAccessMode, paidStartLabel } from "@/lib/access";
import ManageBillingButton from "./manage-billing-button";
import { getMemberStatus, isApprovedMember } from "@/lib/member-status";
import MemberStatusNotice from "@/components/member-status-notice";
import UpcomingEvents from "@/components/upcoming-events";
import { getUpcomingEvents } from "@/lib/events";
import { db } from "@/db";
import { videos } from "@/db/schema";
import { and, asc, eq, gt, isNotNull, isNull, or } from "drizzle-orm";
import { formatUnlockDate, getMemberStart, lockState, memberProgress } from "@/lib/drip";
import { isAdminEmail } from "@/lib/admin";
import JoinPlanCallout from "@/components/join-plan-callout";
import { getJoinPlanInfo } from "@/lib/join-plan";

export const metadata = {
  title: "マイページ | FMC",
};

const STATUS_LABEL_JA: Record<string, string> = {
  active: "有効",
  trialing: "無料トライアル中",
  past_due: "支払い遅延",
  canceled: "解約済み",
  unpaid: "未払い",
  incomplete: "手続き未完了",
  incomplete_expired: "手続き期限切れ",
  paused: "一時停止中",
};

export default async function DashboardPage(props: PageProps<"/dashboard">) {
  const sp = await props.searchParams;
  const session = await auth();
  if (!session?.user?.id) {
    redirect("/login?callbackUrl=/dashboard");
  }

  // 決済画面から戻ってきたとき
  const justPaid = sp?.checkout === "success";

  const freeAccess = isFreeAccessMode();
  const tester = isCheckoutTester(session.user.email); // テスト決済用の会員は無料期間中も契約状況を出す

  const [join, staff, active, subscription, approved, memberStatus, upcomingEvents, seminarVideos, stepVideos] = await Promise.all([
    getJoinPlanInfo(session.user),
    isStaffOrAdmin(session.user.id),
    hasActiveSubscription(session.user.id),
    getLatestSubscription(session.user.id),
    isApprovedMember(session.user),
    getMemberStatus(session.user.id),
    getUpcomingEvents(1), // 会員には次の1回だけ見せる
    db.select({ id: videos.id }).from(videos).where(and(or(isNotNull(videos.eventId), isNull(videos.bodyPart)), isPublishedSql(videos.publishAt))),
    db
      .select({ id: videos.id, title: videos.title, unlockWeek: videos.unlockWeek })
      .from(videos)
      .where(and(gt(videos.unlockWeek, 1), eq(videos.isFree, false), isPublishedSql(videos.publishAt)))
      .orderBy(asc(videos.unlockWeek)),
  ]);

  // In free access mode, any logged-in member can view videos/PDFs -
  // subscription status is informational only (or not shown at all yet,
  // since there's nothing to subscribe to).
  const canViewContent = approved && (freeAccess || active);
  // 運営メンバー（Stripeの契約なし）は、申し込みボタン類を出さない
  const staffOnly = staff && !(subscription && ["active", "trialing", "past_due"].includes(subscription.status));

  // ステップ配信：次に解放される動画
  const memberStart = approved ? await getMemberStart(session.user.id) : null;
  const progress = memberStart ? memberProgress(memberStart) : null;
  const nextUnlock = memberStart && canViewContent && stepVideos.length > 0 && !isAdminEmail(session.user.email)
    ? stepVideos
        .map((v) => ({ v, lock: lockState(v.unlockWeek, memberStart) }))
        .find((x) => x.lock.locked)
    : undefined;

  return (
    <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6">
      <span className="eyebrow">My page</span>
      <h1 className="mt-2 font-serif text-2xl font-semibold sm:text-3xl">マイページ</h1>
      <p className="mt-1 text-sm text-muted">
        {session.user.email}
      </p>

      {justPaid && active && (
        <div role="status" className="mt-8 rounded-[4px] border-2 border-accent bg-accent/5 p-5 sm:p-6">
          <p className="font-serif text-lg font-semibold sm:text-xl">お申し込みありがとうございます</p>
          <p className="mt-1 text-sm text-muted">会員限定の動画と資料PDFを、いますぐご覧いただけます。</p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link href="/videos" className="rounded-[4px] bg-accent px-5 py-2.5 text-sm font-medium text-white hover:bg-accent-hover">
              動画を見る
            </Link>
            <Link href="/pdfs" className="rounded-[4px] border border-accent px-5 py-2.5 text-sm font-medium text-accent hover:bg-accent hover:text-white">
              資料PDFを見る
            </Link>
          </div>
        </div>
      )}

      {justPaid && !active && (
        <p role="status" className="mt-8 rounded-[4px] border border-accent bg-accent/5 px-5 py-4 text-sm">
          お支払いを確認しています。1分ほどしてから、このページを開き直してください。
        </p>
      )}

      {join && !justPaid && (
        <div className="mt-8">
          <JoinPlanCallout {...join} />
        </div>
      )}

      {progress && (
        <div className="mt-8 grid grid-cols-2 overflow-hidden rounded-[4px] border border-line text-center">
          <div className="border-r border-line px-4 py-5">
            <p className="text-xs text-muted">入会して</p>
            <p className="mt-1 font-serif text-3xl font-semibold">
              {progress.day}
              <span className="ml-1 font-sans text-sm font-normal text-muted">日目</span>
            </p>
          </div>
          <div className="px-4 py-5">
            <p className="text-xs text-muted">いま</p>
            <p className="mt-1 font-serif text-3xl font-semibold text-accent">
              <span className="mr-1 font-sans text-sm font-normal text-muted">第</span>
              {progress.week}
              <span className="ml-1 font-sans text-sm font-normal text-muted">週</span>
            </p>
          </div>
          <p className="col-span-2 border-t border-line bg-soft px-4 py-2 text-xs text-muted">入会日 {progress.since}</p>
        </div>
      )}

      {!approved && (
        <div className="mt-8">
          <MemberStatusNotice status={memberStatus} />
        </div>
      )}

      {approved && freeAccess && !staff && (
        <div className="mt-8 rounded-[4px] border border-accent/50 bg-accent/5 p-5 text-sm">
          <p className="font-semibold">{`${paidStartLabel()}から有料プランが始まります`}</p>
          <p className="mt-1 leading-relaxed text-muted">
            それまでは無料でご利用いただけます。開始日以降も動画・資料をご覧いただくには、料金プランへのお申し込みが必要です。
          </p>
          <Link href="/pricing" className="mt-2 inline-block text-accent hover:underline">
            料金プランを見る →
          </Link>
        </div>
      )}

      <UpcomingEvents events={upcomingEvents} />

      {nextUnlock && nextUnlock.lock.locked && (
        <div className="mt-8 flex items-center gap-4 rounded-[4px] border border-accent/40 bg-accent/5 p-5">
          <span className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-full bg-accent text-white">
            <span className="font-sans text-base font-bold leading-none">{nextUnlock.lock.daysLeft}</span>
            <span className="text-[9px] leading-none">日後</span>
          </span>
          <div className="min-w-0">
            <p className="text-xs text-muted">次に見られるようになる動画（{formatUnlockDate(nextUnlock.lock.unlocksAt)}）</p>
            <p className="mt-0.5 font-medium leading-snug">{nextUnlock.v.title}</p>
          </div>
        </div>
      )}

      {approved && (!freeAccess || tester) && (
        <div className="mt-8 rounded-[4px] border border-line p-6">
          <h2 className="text-lg font-semibold">会員ステータス</h2>
          {staffOnly ? (
            <p className="mt-3 text-sm">
              <span className="font-medium">運営メンバー</span>
              <span className="text-muted">（有料プランへのお申し込みは不要です）</span>
            </p>
          ) : subscription ? (
            <div className="mt-3 space-y-1 text-sm">
              <p>
                状態:{" "}
                <span className="font-medium">
                  {STATUS_LABEL_JA[subscription.status] ?? subscription.status}
                </span>
              </p>
              {subscription.currentPeriodEnd && (
                <p className="text-muted">
                  {subscription.status === "trialing" ? "無料期間の終了日（初回のお支払い日）" : "次回更新日"}:{" "}
                  {subscription.currentPeriodEnd.toLocaleDateString("ja-JP", { timeZone: "Asia/Tokyo" })}
                  {subscription.cancelAtPeriodEnd && "（この期間で解約予定）"}
                </p>
              )}
            </div>
          ) : (
            <p className="mt-3 text-sm text-muted">
              まだ有料プランに登録されていません。
            </p>
          )}

          <div className={`mt-5 flex flex-wrap gap-3 ${staffOnly ? "hidden" : ""}`}>
            {active ? (
              <ManageBillingButton />
            ) : (
              <Link
                href="/pricing"
                className="rounded-[4px] bg-accent px-5 py-2.5 text-sm font-medium text-white hover:bg-accent-hover"
              >
                プランに登録する
              </Link>
            )}
          </div>
        </div>
      )}

      {canViewContent && (
        <div className="mt-8 grid gap-6 sm:grid-cols-2">
          <Link
            href="/videos"
            className="rounded-[4px] border border-line p-6 hover:bg-soft"
          >
            <span className="eyebrow">VIDEO</span>
            <h3 className="mt-1 font-semibold">会員限定動画を見る</h3>
          </Link>
          <Link
            href="/pdfs"
            className="rounded-[4px] border border-line p-6 hover:bg-soft"
          >
            <span className="eyebrow">DOCUMENT</span>
            <h3 className="mt-1 font-semibold">資料PDFを見る</h3>
          </Link>
          {seminarVideos.length > 0 && (
            <Link
              href="/videos?part=seminar"
              className="rounded-[4px] border border-accent/40 bg-soft p-6 hover:border-accent sm:col-span-2"
            >
              <span className="eyebrow">OFFLINE SEMINAR</span>
              <h3 className="mt-1 font-semibold">オフラインセミナーの動画を見る</h3>
              <p className="mt-1 text-xs text-muted">参加できなかった回のセミナーも、講師ごとに視聴できます（{seminarVideos.length}本）。</p>
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
