import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { isCheckoutTester, isFreeAccessMode } from "@/lib/access";
import { isTrialEligible, TRIAL_DAYS } from "@/lib/billing";
import { isApprovedMember } from "@/lib/member-status";
import type { PlanKey } from "@/lib/plans";
import { basePlanFor, getPricing, priceIdOf } from "@/lib/pricing";
import { stripe } from "@/lib/stripe";
import { hasActiveSubscription } from "@/lib/subscription";
import { getAppUrl } from "@/lib/url";

export type CheckoutResult = { url: string } | { error: string; status: number };

/** その会員用の Stripe 決済画面を作る（料金ページのボタンと、会員登録の直後から使う）。 */
export async function createCheckout(userId: string, { premium = false } = {}): Promise<CheckoutResult> {
  const [dbUser] = await db
    .select()
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!dbUser) {
    return { error: "ユーザーが見つかりません", status: 404 };
  }

  // 無料期間中は申し込み不要（テスト決済用の会員だけは申し込める）
  if (isFreeAccessMode() && !isCheckoutTester(dbUser.email)) {
    return { error: "現在は無料公開中のため、お申し込みは不要です", status: 400 };
  }

  if (!(await isApprovedMember({ id: dbUser.id, email: dbUser.email }))) {
    return { error: "運営による会員登録の承認後にお申し込みいただけます", status: 403 };
  }

  // 二重契約を防ぐ
  if (await hasActiveSubscription(dbUser.id)) {
    return { url: `${getAppUrl()}/dashboard` };
  }

  // 料金はサーバー側で決める：期間限定プランの受付中なら ¥980、終わったら 学割 → 通常
  const pricing = await getPricing();
  if (!premium && !pricing.founder.open && dbUser.student === "requested") {
    return { error: "学割の確認中です。運営の確認後にお申し込みいただけます", status: 403 };
  }
  const plan: PlanKey = premium ? "premium" : basePlanFor(dbUser, pricing);
  const priceId = priceIdOf(plan, pricing);
  if (!priceId) {
    return { error: "料金プランの設定が完了していません。運営にお問い合わせください", status: 500 };
  }

  const appUrl = getAppUrl();
  const trial = await isTrialEligible(dbUser.id);

  let customerId = dbUser.stripeCustomerId ?? undefined;
  if (!customerId) {
    const customer = await stripe.customers.create({
      email: dbUser.email,
      name: dbUser.name ?? undefined,
      metadata: { userId: dbUser.id },
    });
    customerId = customer.id;
    await db.update(users).set({ stripeCustomerId: customerId }).where(eq(users.id, dbUser.id));
  }

  const checkoutSession = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer: customerId,
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: `${appUrl}/api/stripe/return?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${appUrl}/pricing?checkout=cancelled`,
    metadata: { userId: dbUser.id, plan },
    locale: "ja",
    subscription_data: {
      metadata: { userId: dbUser.id, plan },
      ...(trial
        ? {
            trial_period_days: TRIAL_DAYS,
            // カードが登録されていなければ、お試し終了時に自動で解約
            trial_settings: { end_behavior: { missing_payment_method: "cancel" as const } },
          }
        : {}),
    },
  });

  if (!checkoutSession.url) return { error: "決済画面を開けませんでした", status: 500 };
  return { url: checkoutSession.url };
}
