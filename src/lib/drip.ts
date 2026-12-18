import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { subscriptions, users } from "@/db/schema";

/**
 * 入会日を基準に、動画を週ごとに解放する（ステップ配信）。
 *
 * - 入会日 = 会員承認日と、最初に有料プランを申し込んだ日の早い方。
 *   どちらもなければ登録日。
 * - unlockWeek = 1 は入会日から。2 は入会から7日以上たった最初の金曜20時、3 はその翌週の金曜20時…（日本時間）。
 * - unlockWeek が空の動画は最初から見られる。管理者は常にすべて見られる。
 */
const DAY = 24 * 3600 * 1000;
const JST = 9 * 3600 * 1000;

export async function getMemberStart(userId: string): Promise<Date | null> {
  const [[firstSub], [user]] = await Promise.all([
    db
      .select({ createdAt: subscriptions.createdAt })
      .from(subscriptions)
      .where(eq(subscriptions.userId, userId))
      .orderBy(asc(subscriptions.createdAt))
      .limit(1),
    db
      .select({ approvedAt: users.approvedAt, createdAt: users.createdAt })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1),
  ]);
  // 承認日と最初の申し込み日の早い方（無料公開中から使っていた会員は、課金開始後も続きから）
  const candidates = [firstSub?.createdAt, user?.approvedAt].filter((d): d is Date => !!d);
  if (candidates.length === 0) return user?.createdAt ?? null;
  return new Date(Math.min(...candidates.map((d) => d.getTime())));
}

/** 解放する曜日と時刻（日本時間）。金曜日の20時。 */
const UNLOCK_WEEKDAY = 5; // 0=日 … 5=金
const UNLOCK_HOUR = 20;

/**
 * 第 week 週の動画が解放される日時。
 * 第2週は「入会から7日以上たった最初の金曜20時」、以降は1週間ごとの金曜20時。
 */
export function unlockDate(start: Date, week: number): Date {
  if (week <= 1) return start;
  const earliest = start.getTime() + 7 * DAY;
  // earliest 以降で最初の「金曜20時（日本時間）」を探す
  const j = new Date(earliest + JST); // 日本時間の暦として読む
  const dayStartJst = Date.UTC(j.getUTCFullYear(), j.getUTCMonth(), j.getUTCDate()) - JST;
  let t = dayStartJst + ((UNLOCK_WEEKDAY - j.getUTCDay() + 7) % 7) * DAY + UNLOCK_HOUR * 3600 * 1000;
  if (t < earliest) t += 7 * DAY;
  return new Date(t + (week - 2) * 7 * DAY);
}

export type Lock = { locked: false } | { locked: true; unlocksAt: Date; daysLeft: number };

export function lockState(
  unlockWeek: number | null | undefined,
  start: Date | null,
  opts: { isAdmin?: boolean; now?: Date } = {},
): Lock {
  if (opts.isAdmin || !unlockWeek || unlockWeek <= 1 || !start) return { locked: false };
  const now = opts.now ?? new Date();
  const at = unlockDate(start, unlockWeek);
  if (at.getTime() <= now.getTime()) return { locked: false };
  return { locked: true, unlocksAt: at, daysLeft: Math.ceil((at.getTime() - now.getTime()) / DAY) };
}

const WD = ["日", "月", "火", "水", "木", "金", "土"];
/** "11/14(金) 20:00" */
export function formatUnlockDate(d: Date): string {
  const j = new Date(d.getTime() + JST);
  const hm = `${j.getUTCHours()}:${String(j.getUTCMinutes()).padStart(2, "0")}`;
  return `${j.getUTCMonth() + 1}/${j.getUTCDate()}(${WD[j.getUTCDay()]}) ${hm}`;
}

/** 入会何日目・何週目か（入会日＝1日目・第1週。日本時間の日付で数える）。 */
export function memberProgress(start: Date, now = new Date()): { day: number; week: number; since: string } {
  const startDay = Math.floor((start.getTime() + JST) / DAY);
  const today = Math.floor((now.getTime() + JST) / DAY);
  const day = Math.max(1, today - startDay + 1);
  const s = new Date(startDay * DAY);
  return {
    day,
    week: Math.floor((day - 1) / 7) + 1,
    since: `${s.getUTCFullYear()}年${s.getUTCMonth() + 1}月${s.getUTCDate()}日`,
  };
}

/** フォームの「第◯週」を保存用の値に（2〜104 以外は null＝最初から）。 */
export function parseUnlockWeekValue(raw: unknown): number | null {
  const n = Number(String(raw ?? "").trim());
  return Number.isInteger(n) && n >= 2 && n <= 104 ? n : null;
}
