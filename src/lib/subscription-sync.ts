import type Stripe from "stripe";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { subscriptions, users } from "@/db/schema";
import { stripe } from "@/lib/stripe";

/** Stripe の契約内容を自分のDBに反映する。 */
export async function upsertSubscriptionFromStripe(sub: Stripe.Subscription) {
  const userId = (sub.metadata?.userId as string | undefined) ?? undefined;

  let resolvedUserId = userId;
  if (!resolvedUserId) {
    // Fall back to looking the user up by Stripe customer id.
    const customerId = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
    const [dbUser] = await db
      .select()
      .from(users)
      .where(eq(users.stripeCustomerId, customerId))
      .limit(1);
    resolvedUserId = dbUser?.id;
  }

  if (!resolvedUserId) {
    console.error("[stripe sync] Could not resolve userId for subscription", sub.id);
    return;
  }

  const item = sub.items.data[0];
  const currentPeriodEndUnix = item?.current_period_end;

  const values = {
    userId: resolvedUserId,
    stripeSubscriptionId: sub.id,
    stripePriceId: item?.price?.id,
    status: sub.status,
    currentPeriodEnd: currentPeriodEndUnix ? new Date(currentPeriodEndUnix * 1000) : null,
    cancelAtPeriodEnd: sub.cancel_at_period_end ?? false,
    updatedAt: new Date(),
  };

  // webhook の複数イベントと、決済直後のマイページから同時に呼ばれても二重に入らないように
  await db
    .insert(subscriptions)
    .values(values)
    .onConflictDoUpdate({ target: subscriptions.stripeSubscriptionId, set: values });
}

/**
 * 決済画面から戻った直後用。Stripe からの通知（webhook）より先にマイページが開いても、
 * 「未契約」と表示されないように、その場で契約を取り込む。
 */
export async function syncCheckoutSession(sessionId: string, userId: string): Promise<void> {
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return;
  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ["subscription"] });
    if (session.metadata?.userId !== userId || session.status !== "complete") return;
    if (session.subscription && typeof session.subscription !== "string") {
      await upsertSubscriptionFromStripe(session.subscription);
    }
  } catch (err) {
    console.error("[stripe sync] could not sync checkout session", err); // webhook が後から反映する
  }
}
