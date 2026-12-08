import { and, eq, gte, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { events, siteSettings } from "@/db/schema";

/**
 * 医療者交流会の定期開催：偶数月（2・4・6・8・10・12月）の第2日曜日。
 * 2027年2月（2/14）から。開催日が近づくと、管理画面の「医療者交流会の開催日」に
 * 自動で登録される（その月にすでに登録があれば何もしない）。
 * 自動で入った回は、ふつうの回と同じように管理画面で編集・削除できる。
 * 削除した月は「中止」とみなし、もう自動では入れない。
 */
const FIRST_MONTH = "2027-02"; // ここより前の月は自動で作らない
const MONTHS = [2, 4, 6, 8, 10, 12];
const AHEAD = 1; // 次の1回だけ登録する（終わったらその次が入る）
const SKIP_KEY = "autoEventsSkipped"; // 削除（中止）した自動登録の月 ["2027-04", ...]

export const AUTO_EVENT_PREFIX = "auto-";

/** その月の第2日曜日 "YYYY-MM-DD" */
export function secondSunday(year: number, month: number): string {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(); // 0=日
  const day = 1 + ((7 - firstDow) % 7) + 7;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** today（"YYYY-MM-DD"・日本時間）以降の開催日を、近い順に count 件 */
export function nextScheduledDates(today: string, count: number): string[] {
  const out: string[] = [];
  let year = Number(today.slice(0, 4));
  while (out.length < count) {
    for (const m of MONTHS) {
      const d = secondSunday(year, m);
      if (d >= today && d.slice(0, 7) >= FIRST_MONTH) out.push(d);
      if (out.length >= count) break;
    }
    year++;
  }
  return out;
}

/** 1→一, 4→四, 12→十二, 25→二十五 */
export function kanjiNumber(n: number): string {
  const digits = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
  if (n <= 0 || n >= 100) return String(n);
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  return `${tens === 0 ? "" : tens === 1 ? "十" : `${digits[tens]}十`}${digits[ones]}`;
}

async function skippedMonths(): Promise<string[]> {
  const [row] = await db.select().from(siteSettings).where(eq(siteSettings.key, SKIP_KEY)).limit(1);
  try {
    const v = row ? JSON.parse(row.value) : [];
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** 自動登録の回を削除したとき：その月はもう自動で入れない */
export async function markAutoEventSkipped(eventId: string) {
  if (!eventId.startsWith(AUTO_EVENT_PREFIX)) return;
  const month = eventId.slice(AUTO_EVENT_PREFIX.length);
  const list = await skippedMonths();
  if (list.includes(month)) return;
  const value = JSON.stringify([...list, month]);
  await db
    .insert(siteSettings)
    .values({ key: SKIP_KEY, value })
    .onConflictDoUpdate({ target: siteSettings.key, set: { value, updatedAt: new Date() } });
}

let lastRun = 0;

/**
 * 次の開催日（AHEAD 回分）がまだ登録されていなければ登録する。
 * 開催日の一覧を読むところで呼ぶ。失敗しても一覧の表示は止めない。
 */
export async function ensureScheduledEvents(today: string): Promise<void> {
  // 同じサーバーで何度も問い合わせないよう、10分に1回だけ
  if (Date.now() - lastRun < 10 * 60 * 1000) return;
  lastRun = Date.now();
  try {
    const dates = nextScheduledDates(today, AHEAD);
    const skipped = await skippedMonths();
    for (const date of dates) {
      const month = date.slice(0, 7);
      if (skipped.includes(month)) continue;
      const [y, m] = month.split("-").map(Number);
      const monthStart = `${month}-01`;
      const nextMonthStart = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
      // その月に（手で登録した回も含めて）すでに開催日があれば何もしない
      const [exists] = await db
        .select({ id: events.id })
        .from(events)
        .where(and(gte(events.eventDate, monthStart), lt(events.eventDate, nextMonthStart)))
        .limit(1);
      if (exists) continue;

      // 回数：この日より前の開催の数 + 1。時間と会場は直近の回を引き継ぐ
      const [{ n }] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(events)
        .where(lt(events.eventDate, date));
      const [prev] = await db
        .select()
        .from(events)
        .where(lt(events.eventDate, date))
        .orderBy(sql`${events.eventDate} desc`)
        .limit(1);
      await db
        .insert(events)
        .values({
          id: `${AUTO_EVENT_PREFIX}${month}`,
          title: `第${kanjiNumber(n + 1)}回福岡医療者交流会`,
          eventDate: date,
          startTime: prev?.startTime ?? null,
          endTime: prev?.endTime ?? null,
          venue: prev?.venue ?? null,
        })
        .onConflictDoNothing();
    }
  } catch (err) {
    lastRun = 0;
    console.error("[event-schedule] 自動登録に失敗しました", err);
  }
}

