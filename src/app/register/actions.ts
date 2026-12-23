"use server";

import { redirect } from "next/navigation";
import bcrypt from "bcryptjs";
import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { signIn } from "@/auth";
import { AuthError } from "next-auth";
import { queueAdminSignupNotice, queueWelcomeEmail } from "@/lib/welcome-email";
import { headers } from "next/headers";
import { LIMITS, clientIp, consume } from "@/lib/rate-limit";
import { isAdminEmail } from "@/lib/admin";
import { isFreeAccessMode } from "@/lib/access";
import { createCheckout } from "@/lib/checkout";
import { STUDENT_OCCUPATION, isOccupation } from "@/data/occupations";

export type RegisterState = {
  error?: string;
  // エラー時に入力内容を戻すため（パスワードは戻さない）
  values?: { name: string; email: string; occupation: string; school: string };
};

export async function registerAction(
  _prevState: RegisterState,
  formData: FormData,
): Promise<RegisterState> {
  const name = String(formData.get("name") ?? "").trim();
  const email = String(formData.get("email") ?? "")
    .trim()
    .toLowerCase();
  const password = String(formData.get("password") ?? "");
  const occupation = String(formData.get("occupation") ?? "");
  const student = occupation === STUDENT_OCCUPATION ? "requested" : null;
  const school = student ? String(formData.get("school") ?? "").trim().slice(0, 100) : "";

  const values = { name, email, occupation, school };
  const fail = (error: string): RegisterState => ({ error, values });

  if (!name) {
    return fail("お名前を入力してください");
  }
  if (name.length > 100) {
    return fail("お名前は100文字以内で入力してください");
  }
  if (!email || !email.includes("@")) {
    return fail("有効なメールアドレスを入力してください");
  }
  if (!isOccupation(occupation)) {
    return fail("職種を選んでください");
  }
  if (formData.get("eligible") !== "on") {
    return fail("医療従事者または医療系の学生であることをご確認のうえ、チェックを入れてください");
  }
  if (student && !school) {
    return fail("学校名・学年を入力してください");
  }
  if (password.length < 8) {
    return fail("パスワードは8文字以上にしてください");
  }

  const ip = clientIp(await headers());
  if (!(await consume(`register:ip:${ip}`, LIMITS.registerPerIp))) {
    return fail("短時間に多くの登録が行われました。しばらく時間をおいてからお試しください。");
  }

  // 管理者のメールアドレスは、本人確認なしに登録されると管理画面を乗っ取られるため受け付けない。
  // 管理者を増やすときは、先に会員登録してから ADMIN_EMAILS に追加する。
  if (isAdminEmail(email)) {
    return fail("このメールアドレスでは登録できません。運営にお問い合わせください。");
  }

  const existing = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (existing.length > 0) {
    return fail("このメールアドレスは既に登録されています。ログインするか、パスワードを再設定してください。");
  }

  const passwordHash = await bcrypt.hash(password, 12);
  // 承認待ちはなし：登録したらすぐに申し込める（対象外の人は運営があとから利用停止にする）
  const [user] = await db
    .insert(users)
    .values({
      name,
      email,
      passwordHash,
      status: "approved",
      approvedAt: new Date(),
      student,
      occupation,
    })
    .returning({ id: users.id });
  queueAdminSignupNotice({ email, name, occupation, school: school || null });
  queueWelcomeEmail({ email, name });

  try {
    await signIn("credentials", { email, password, redirect: false });
  } catch (error) {
    if (error instanceof AuthError) {
      return fail("登録には成功しましたが、自動ログインに失敗しました。ログインし直してください。");
    }
    throw error;
  }

  // そのまま Stripe の決済画面へ。開けなかったときは料金ページから申し込んでもらう
  let next = "/dashboard";
  if (!isFreeAccessMode()) {
    next = "/pricing";
    try {
      const checkout = await createCheckout(user.id);
      if ("url" in checkout) next = checkout.url;
      else console.error("[register] checkout not available:", checkout.error);
    } catch (err) {
      console.error("[register] could not create checkout", err);
    }
  }
  redirect(next);
}
