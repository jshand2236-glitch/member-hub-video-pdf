import CheckoutButton from "@/app/pricing/checkout-button";
import { yen } from "@/lib/plans";

/**
 * 承認済み・未契約の会員向けの「あと1ステップ」案内。
 * マイページの一番上と、料金ページの一番上に出す。ボタンからそのまま Stripe の決済画面へ進める。
 */
export default function JoinPlanCallout({
  amount,
  planName,
  blockedMessage,
  needMessage = false,
}: {
  amount: number;
  planName: string;
  /** 申し込めない理由（学割の確認中など）。あればボタンの代わりに表示 */
  blockedMessage?: string | null;
  /** 動画・資料を開こうとして料金ページに来たとき */
  needMessage?: boolean;
}) {
  const steps = [
    { label: "会員登録", done: true },
    { label: "運営の承認", done: true },
    { label: "プランに申し込む", done: false },
  ];
  return (
    <section className="rounded-[4px] border-2 border-accent bg-accent/5 p-5 sm:p-6" aria-label="プランへのお申し込み">
      {needMessage && (
        <p className="mb-3 text-sm font-medium text-accent">動画・資料をご覧いただくには、プランへのお申し込みが必要です。</p>
      )}
      <p className="font-serif text-lg font-semibold sm:text-xl">あと1ステップで、すべての動画・資料が見られます</p>

      <ol className="mt-4 grid grid-cols-3 gap-2 text-center text-xs">
        {steps.map((s, i) => (
          <li
            key={s.label}
            className={`rounded-[4px] border px-1 py-2 ${
              s.done ? "border-line bg-background text-muted" : "border-accent bg-accent font-semibold text-white"
            }`}
          >
            <span className="block text-[10px] opacity-80">STEP {i + 1}</span>
            {s.done ? "✓ " : ""}
            {s.label}
            {!s.done && <span className="block text-[10px] font-normal">いまここ</span>}
          </li>
        ))}
      </ol>

      <div className="mt-5 sm:flex sm:items-center sm:gap-6">
        <div className="shrink-0">
          <p className="text-xs text-muted">{planName}</p>
          <p className="font-serif text-2xl font-semibold">
            月額 {yen(amount)}
            <span className="ml-1 font-sans text-xs font-normal text-muted">（税込）</span>
          </p>
        </div>
        <div className="mt-3 flex-1 sm:mt-0">
          {blockedMessage ? (
            <p className="rounded-[4px] bg-soft p-4 text-sm text-muted">{blockedMessage}</p>
          ) : (
            <CheckoutButton isLoggedIn label={`${planName}（月額${yen(amount)}）に申し込む`} />
          )}
        </div>
      </div>
      {!blockedMessage && (
        <p className="mt-3 text-xs leading-relaxed text-muted">
          ボタンを押すとクレジットカードの決済画面（Stripe）に進みます。お支払いが終わるとすぐに見られるようになります。解約はマイページからいつでもできます。
        </p>
      )}
    </section>
  );
}
