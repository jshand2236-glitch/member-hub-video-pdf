import Image from "next/image";
import Link from "next/link";
import { auth, signOut } from "@/auth";
import { isAdminEmail } from "@/lib/admin";
import { needsPlan } from "@/lib/join-plan";
import SubmitButton from "@/components/submit-button";

export default async function Nav() {
  const session = await auth();
  const isAdmin = isAdminEmail(session?.user?.email);
  const showJoin = await needsPlan(session?.user);

  return (
    <header className="sticky top-0 z-50 border-b border-line bg-background/95 backdrop-blur">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-y-3 px-4 py-4 sm:flex-nowrap sm:px-6">
        <Link href="/" className="flex items-center gap-3 leading-tight" aria-label="FUKUOKA MEDICAL CONNECT トップへ">
          <Image
            src="/fmc-mark.png"
            alt=""
            width={1155}
            height={406}
            priority
            className="h-8 w-auto sm:h-9"
          />
          <span className="border-l border-line pl-3">
            <span className="block font-serif text-[13px] font-semibold tracking-[0.1em] sm:text-sm sm:tracking-[0.12em]">
              FUKUOKA MEDICAL CONNECT
            </span>
            <span className="block font-sans text-[10px] tracking-[0.28em] text-muted">
              MEMBERS
            </span>
          </span>
        </Link>
        <nav className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 text-sm whitespace-nowrap sm:w-auto sm:flex-nowrap sm:gap-5">
          <Link href="/instructors" className="hover:text-accent">
            講師紹介
          </Link>
          {session?.user ? (
            <>
              <Link href="/dashboard" className="hover:text-accent">
                マイページ
              </Link>
              <Link href="/videos" className="hover:text-accent">
                動画
              </Link>
              <Link href="/pdfs" className="hover:text-accent">
                資料PDF
              </Link>
              {showJoin && (
                <Link
                  href="/pricing"
                  className="rounded-[4px] bg-accent px-4 py-2 text-xs tracking-wider text-white hover:bg-accent-hover"
                >
                  プランに申し込む
                </Link>
              )}
              {isAdmin && (
                <Link
                  href="/admin"
                  className="rounded-[4px] border border-accent px-3 py-1.5 text-xs tracking-wider text-accent hover:bg-accent hover:text-white"
                >
                  管理画面
                </Link>
              )}
              <form
                action={async () => {
                  "use server";
                  await signOut({ redirectTo: "/" });
                }}
              >
                <SubmitButton
                  pendingLabel="ログアウト中…"
                  className="rounded-[4px] border border-line px-3 py-1.5 text-xs tracking-wider hover:border-accent hover:text-accent"
                >
                  ログアウト
                </SubmitButton>
              </form>
            </>
          ) : (
            <>
              <Link href="/free" className="hover:text-accent">
                無料動画
              </Link>
              <Link href="/login" className="hover:text-accent">
                ログイン
              </Link>
              <Link
                href="/register"
                className="rounded-[4px] bg-accent px-4 py-2 text-xs tracking-wider text-white hover:bg-accent-hover"
              >
                会員登録
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
