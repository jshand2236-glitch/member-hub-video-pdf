import { and, asc, eq, isNull, notExists, notInArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { subscriptions, users } from "@/db/schema";
import { isFreeAccessMode } from "@/lib/access";
import { isAdminEmail } from "@/lib/admin";
import { isMailConfigured, sendMail } from "@/lib/mailer";
import { buildPaymentReminderEmail } from "@/lib/welcome-email";

/** 承認から何日たったら送るか */
const REMIND_AFTER_DAYS = 3;
/** 関数の制限時間に収まるように。残りは次の実行で送る */
const TIME_BUDGET_MS = 15_000;

/**
 * 承認から3日以上たっても申し込みがない会員に、支払い登録の案内を1人1回だけ送る。
 * 対象外：運営・管理者、承認済みでない人、一度でも契約した人（解約済みも含む）。
 * 承認日がない古い会員は登録日から数える。
 */
export async function sendPaymentReminders(): Promise<{ sent: number; failed: number }> {
  const result = { sent: 0, failed: 0 };
  if (isFreeAccessMode() || !isMailConfigured()) return result;

  const started = Date.now();
  const candidates = await db
    .select({ id: users.id, email: users.email, name: users.name })
    .from(users)
    .where(
      and(
        eq(users.status, "approved"),
        eq(users.staff, false),
        isNull(users.paymentReminderSentAt),
        sql`coalesce(${users.approvedAt}, ${users.createdAt}) <= now() - make_interval(days => ${REMIND_AFTER_DAYS}::int)`,
        // 決済が途中で終わった記録（incomplete）だけの人は、未払いとして扱う
        notExists(
          db
            .select({ one: sql`1` })
            .from(subscriptions)
            .where(
              and(
                eq(subscriptions.userId, users.id),
                notInArray(subscriptions.status, ["incomplete", "incomplete_expired"]),
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(users.createdAt));

  for (const user of candidates) {
    if (isAdminEmail(user.email)) continue;
    if (Date.now() - started > TIME_BUDGET_MS) break;

    // 先に「送信済み」にしてから送る（同時に実行されても二重に送らない）
    const claimed = await db
      .update(users)
      .set({ paymentReminderSentAt: new Date() })
      .where(and(eq(users.id, user.id), isNull(users.paymentReminderSentAt)))
      .returning({ id: users.id });
    if (claimed.length === 0) continue;

    try {
      await sendMail(buildPaymentReminderEmail(user));
      result.sent++;
    } catch (err) {
      result.failed++;
      console.error("[payment-reminder] failed to send for user", user.id, err);
      // 送れなかった人は次の実行でもう一度試す
      await db.update(users).set({ paymentReminderSentAt: null }).where(eq(users.id, user.id));
    }
  }
  return result;
}
