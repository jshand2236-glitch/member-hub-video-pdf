import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { isCheckoutTester, isFreeAccessMode } from "@/lib/access";
import { isApprovedMember } from "@/lib/member-status";
import { hasActiveSubscription } from "@/lib/subscription";
import { PLANS } from "@/lib/plans";
import { amountOf, basePlanFor, getPricing } from "@/lib/pricing";

export type JoinPlanInfo = { amount: number; planName: string; blockedMessage: string | null };

/**
 * 「承認済みだけど、まだプランに申し込んでいない」会員なら、申し込み案内に出す内容を返す。
 * 当てはまらない（未ログイン・未承認・契約中・運営・無料期間中）なら null。
 */
export async function getJoinPlanInfo(user: { id?: string | null; email?: string | null } | null | undefined): Promise<JoinPlanInfo | null> {
  if (!user?.id) return null;
  if (isFreeAccessMode() && !isCheckoutTester(user.email)) return null;
  const [approved, active] = await Promise.all([
    isApprovedMember({ id: user.id, email: user.email }),
    hasActiveSubscription(user.id), // 運営・管理者は true になる
  ]);
  if (!approved || active) return null;

  const [pricing, [row]] = await Promise.all([
    getPricing(),
    db.select({ student: users.student }).from(users).where(eq(users.id, user.id)).limit(1),
  ]);
  const student = row?.student ?? null;
  const plan = basePlanFor({ student }, pricing);
  const blockedMessage =
    plan !== "founder" && student === "requested"
      ? "学割の確認中です。運営の確認が終わると、学割価格でお申し込みいただけます。"
      : null;
  return { amount: amountOf(plan, pricing), planName: PLANS[plan].name, blockedMessage };
}

/** ナビ用：申し込みボタンを出すか（DBへの問い合わせを最小限に）。 */
export async function needsPlan(user: { id?: string | null; email?: string | null } | null | undefined): Promise<boolean> {
  if (!user?.id) return false;
  if (isFreeAccessMode() && !isCheckoutTester(user.email)) return false;
  const [approved, active] = await Promise.all([
    isApprovedMember({ id: user.id, email: user.email }),
    hasActiveSubscription(user.id),
  ]);
  return approved && !active;
}
