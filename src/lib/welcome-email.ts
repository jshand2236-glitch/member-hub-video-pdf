import { after } from "next/server";
import { isMailConfigured, sendMail } from "@/lib/mailer";
import { getAppUrl } from "@/lib/url";
import { isFreeAccessMode } from "@/lib/access";
import { TRIAL_DAYS } from "@/lib/billing";
import { planGuideLabel } from "@/lib/plans";

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

type Mail = { to: string; subject: string; text: string; html: string };

/**
 * Sends mail once the response has gone out, so a slow or failing mail server
 * never delays or breaks the request. Skipped (with a log line) until SMTP is
 * configured.
 */
function queueMail(tag: string, build: () => Mail) {
  after(async () => {
    const mail = build();
    if (!isMailConfigured()) {
      console.warn(`[${tag}] SMTP not configured; skipped for`, mail.to);
      return;
    }
    try {
      await sendMail(mail);
    } catch (err) {
      console.error(`[${tag}] failed to send to`, mail.to, err);
    }
  });
}

const FOOTER_TEXT = [
  "※ このメールは送信専用です。",
  "※ お心当たりのない場合は、お手数ですがこのメールを破棄してください。",
  "",
  "FUKUOKA MEDICAL CONNECT（FMC）",
];

const FOOTER_HTML = `
  <p style="font-size:12px;color:#6b7383">
    ※ このメールは送信専用です。<br>
    ※ お心当たりのない場合は、お手数ですがこのメールを破棄してください。
  </p>
  <p>FUKUOKA MEDICAL CONNECT（FMC）</p>`;

function wrapHtml(eyebrow: string, heading: string, body: string) {
  return `
    <div style="font-family:sans-serif;line-height:1.8;color:#1c2436;max-width:560px">
      <p style="font-size:12px;letter-spacing:.2em;color:#bf9b5a;margin:0 0 4px">${eyebrow}</p>
      <p style="font-size:18px;font-weight:bold;margin:0 0 20px">${heading}</p>
      ${body}
      ${FOOTER_HTML}
    </div>`;
}

function button(href: string, label: string) {
  return `<p style="margin:28px 0">
    <a href="${href}" style="background:#bf9b5a;color:#fff;padding:12px 28px;border-radius:4px;text-decoration:none;display:inline-block">${label}</a>
  </p>`;
}

/**
 * 会員登録の完了メール。登録後はそのまま決済画面に進むので、済ませた人と途中でやめた人の両方に通じる内容にする。
 * 件名に支払いの言葉を入れると迷惑メールと判定されやすいので、本文だけで案内する。
 */
export function queueWelcomeEmail(user: { email: string; name?: string | null }) {
  queueMail("welcome-email", () => {
    const base = getAppUrl();
    const greeting = user.name ? `${user.name} 様` : "会員様";
    const paid = !isFreeAccessMode();
    const plan = planGuideLabel();
    const payUrl = `${base}/login?callbackUrl=%2Fpricing`;
    return {
      to: user.email,
      subject: "【FMC】会員登録が完了しました｜動画視聴までのご案内",
      text: [
        greeting,
        "",
        "このたびは FUKUOKA MEDICAL CONNECT（FMC）にご登録いただき、ありがとうございます。",
        "会員登録が完了しました。",
        "",
        ...(paid
          ? [
              "■ お支払いまでお済みの方",
              "すぐに動画講義と資料PDFをご覧いただけます。",
              `${base}/videos`,
              "",
              "■ お支払いがまだの方",
              `下のリンクからログインして、${plan}にお申し込みいただくと、すぐにご覧いただけます。`,
              payUrl,
            ]
          : ["ログインすると、動画講義と資料PDFをご覧いただけます。", `${base}/videos`]),
        "",
        `ご登録メールアドレス：${user.email}`,
        `パスワードをお忘れの場合：${base}/forgot-password`,
        "",
        ...FOOTER_TEXT,
      ].join("\n"),
      html: wrapHtml(
        "THANK YOU",
        "会員登録が完了しました",
        `<p>${escapeHtml(greeting)}</p>
         <p>このたびは FUKUOKA MEDICAL CONNECT（FMC）にご登録いただき、ありがとうございます。会員登録が完了しました。</p>
         ${
           paid
             ? `<p><strong>お支払いまでお済みの方</strong><br>すぐに動画講義と資料PDFをご覧いただけます。<br><a href="${base}/videos" style="color:#1c2436">動画を見る</a></p>
         <p><strong>お支払いがまだの方</strong><br>下のボタンからログインして、${escapeHtml(plan)}にお申し込みいただくと、すぐにご覧いただけます。</p>
         ${button(payUrl, "お支払いの続きに進む")}`
             : button(`${base}/videos`, "動画を見る")
         }
         <p style="font-size:12px;color:#6b7383;margin-top:24px">
           ご登録メールアドレス：${escapeHtml(user.email)}<br>
           パスワードをお忘れの場合は <a href="${base}/forgot-password" style="color:#6b7383">こちら</a> から再設定できます。
         </p>`,
      ),
    };
  });
}

/**
 * 承認完了のお知らせ。有料期間中は「無料会員登録の完了」と「お支払い方法の登録」の案内。
 * 支払い前は動画・資料を開けないので、リンクは申し込み用のボタン1つに絞る。
 */
export function queueApprovedEmail(user: { email: string; name?: string | null }) {
  queueMail("approved-email", () => {
    const base = getAppUrl();
    const greeting = user.name ? `${user.name} 様` : "会員様";

    if (isFreeAccessMode()) {
      return {
        to: user.email,
        subject: "【FMC】会員登録が承認されました",
        text: [
          greeting,
          "",
          "FUKUOKA MEDICAL CONNECT（FMC）の会員登録が承認されました。",
          "ログインすると、会員限定の動画講義と資料PDFをご覧いただけます。",
          "",
          `■ ログイン　${base}/login`,
          "",
          ...FOOTER_TEXT,
        ].join("\n"),
        html: wrapHtml(
          "WELCOME",
          "会員登録が承認されました",
          `<p>${escapeHtml(greeting)}</p>
           <p>FUKUOKA MEDICAL CONNECT（FMC）の会員登録が承認されました。<br>
           ログインすると、会員限定の動画講義と資料PDFをご覧いただけます。</p>
           ${button(`${base}/videos`, "動画を見る")}`,
        ),
      };
    }

    const plan = planGuideLabel();
    // 未ログインで /pricing を開くと会員登録へ案内されてしまうため、ログイン経由で料金ページへ送る
    const payUrl = `${base}/login?callbackUrl=%2Fpricing`;
    const trial = TRIAL_DAYS > 0 ? `はじめての方は${TRIAL_DAYS}日間無料でお試しいただけます。` : "";
    const steps = [
      "ボタンを押して、登録したメールアドレスとパスワードでログイン",
      "料金ページの申し込みボタンを押す",
      "クレジットカードを登録すると、すぐにご覧いただけます",
    ];
    return {
      to: user.email,
      // 件名に支払いの言葉を入れると迷惑メールと判定されやすいので、本文だけで案内する
      subject: "【FMC】会員登録が完了しました｜動画視聴までのご案内",
      text: [
        greeting,
        "",
        "FUKUOKA MEDICAL CONNECT（FMC）の無料会員登録が完了しました。",
        "",
        "動画講義や資料PDFをご覧いただくには、お支払い方法の登録が必要です。",
        `下のリンクからログインして、${plan}にお申し込みください。`,
        ...(trial ? [trial] : []),
        "",
        "■ お支払い方法を登録する",
        payUrl,
        "",
        ...steps.map((t, i) => `${i + 1}. ${t.replace("ボタンを押して", "リンクを開いて")}`),
        "",
        "解約はマイページからいつでもできます。",
        `パスワードをお忘れの場合：${base}/forgot-password`,
        "",
        ...FOOTER_TEXT,
      ].join("\n"),
      html: wrapHtml(
        "WELCOME",
        "無料会員登録が完了しました",
        `<p>${escapeHtml(greeting)}</p>
         <p>FUKUOKA MEDICAL CONNECT（FMC）の無料会員登録が完了しました。</p>
         <p><strong>動画講義や資料PDFをご覧いただくには、お支払い方法の登録が必要です。</strong><br>
         下のボタンからログインして、${escapeHtml(plan)}にお申し込みください。${trial ? `<br>${trial}` : ""}</p>
         ${button(payUrl, "お支払い方法を登録する")}
         <ol style="font-size:14px;padding-left:20px;margin:0 0 20px">
           ${steps.map((t) => `<li>${t}</li>`).join("")}
         </ol>
         <p style="font-size:12px;color:#6b7383">
           解約はマイページからいつでもできます。<br>
           パスワードをお忘れの場合は <a href="${base}/forgot-password" style="color:#6b7383">こちら</a> から再設定できます。
         </p>`,
      ),
    };
  });
}

/** 承認から数日たっても申し込みがない人への再案内（1人1回だけ・payment-reminder.ts から送る）。 */
export function buildPaymentReminderEmail(user: { email: string; name?: string | null }): Mail {
  const base = getAppUrl();
  const greeting = user.name ? `${user.name} 様` : "会員様";
  const payUrl = `${base}/login?callbackUrl=%2Fpricing`;
  const plan = planGuideLabel();
  const closing = [
    "解約はマイページからいつでもできます。",
    "すでにお手続きがお済みの場合や、ご入会を希望されない場合は、このメールは破棄してください。今後、このご案内をお送りすることはありません。",
  ];
  return {
    to: user.email,
    subject: "【FMC】動画の視聴まで、あと1ステップです",
    text: [
      greeting,
      "",
      "先日は FUKUOKA MEDICAL CONNECT（FMC）に無料会員登録いただき、ありがとうございます。",
      "",
      "お支払い方法の登録がまだ完了していないため、動画講義と資料PDFをご覧いただけない状態です。",
      `${plan}で、すべての動画講義・資料PDF・医療者交流会のアーカイブをご覧いただけます。`,
      "",
      "■ お支払い方法を登録する",
      payUrl,
      "",
      ...closing,
      "",
      `パスワードをお忘れの場合：${base}/forgot-password`,
      "",
      ...FOOTER_TEXT,
    ].join("\n"),
    html: wrapHtml(
      "ONE MORE STEP",
      "動画の視聴まで、あと1ステップです",
      `<p>${escapeHtml(greeting)}</p>
       <p>先日は FUKUOKA MEDICAL CONNECT（FMC）に無料会員登録いただき、ありがとうございます。</p>
       <p><strong>お支払い方法の登録がまだ完了していないため、動画講義と資料PDFをご覧いただけない状態です。</strong></p>
       <p>${escapeHtml(plan)}で、すべての動画講義・資料PDF・医療者交流会のアーカイブをご覧いただけます。</p>
       ${button(payUrl, "お支払い方法を登録する")}
       <p style="font-size:13px">${closing.join("<br>")}</p>
       <p style="font-size:12px;color:#6b7383">
         パスワードをお忘れの場合は <a href="${base}/forgot-password" style="color:#6b7383">こちら</a> から再設定できます。
       </p>`,
    ),
  };
}

/** 新規登録があったことを管理者（ADMIN_EMAILS）に知らせる。 */
export function queueAdminSignupNotice(user: { email: string; name?: string | null; occupation: string; school?: string | null }) {
  const admins = (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim())
    .filter(Boolean);
  if (admins.length === 0) return;

  queueMail("admin-signup-notice", () => {
    const base = getAppUrl();
    const who = user.name ? `${user.name}（${user.email}）` : user.email;
    return {
      to: admins.join(","),
      subject: "【FMC管理】新しい会員登録がありました",
      text: [
        "新しい会員登録がありました。承認の操作は不要です。対象外の方の場合だけ、管理画面で利用停止にしてください。",
        "",
        `登録者：${who}`,
        `職種：${user.occupation}`,
        ...(user.school ? [`学校名・学年：${user.school}`] : []),
        "",
        `管理画面：${base}/admin#members`,
      ].join("\n"),
      html: wrapHtml(
        "ADMIN",
        "新しい会員登録がありました",
        `<p>承認の操作は不要です。対象外の方の場合だけ、管理画面で利用停止にしてください。</p>
         <p>登録者：${escapeHtml(who)}</p>
         <p>職種：${escapeHtml(user.occupation)}</p>
         ${user.school ? `<p>学校名・学年：${escapeHtml(user.school)}</p>` : ""}
         ${button(`${base}/admin#members`, "管理画面で確認する")}`,
      ),
    };
  });
}

/** 登録済みの会員が、あとから学割を申請したときの運営向け通知。 */
export function queueAdminStudentRequestNotice(user: { email: string; name?: string | null; school?: string | null }) {
  const admins = (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim())
    .filter(Boolean);
  if (admins.length === 0) return;

  queueMail("admin-student-request", () => {
    const base = getAppUrl();
    const who = user.name ? `${user.name}（${user.email}）` : user.email;
    return {
      to: admins.join(","),
      subject: "【FMC管理】学割の申請がありました",
      text: [
        "会員から学割の申請がありました。学生かどうかを確認のうえ、管理画面で学割を承認してください。",
        "",
        `申請者：${who}`,
        ...(user.school ? [`学校名・学年：${user.school}`] : []),
        "",
        `管理画面：${base}/admin#members`,
      ].join("\n"),
      html: wrapHtml(
        "ADMIN",
        "学割の申請がありました",
        `<p>会員から学割の申請がありました。学生かどうかを確認のうえ、管理画面で学割を承認してください。</p>
         <p>申請者：${escapeHtml(who)}</p>
         ${user.school ? `<p>学校名・学年：${escapeHtml(user.school)}</p>` : ""}
         ${button(`${base}/admin#members`, "管理画面で確認する")}`,
      ),
    };
  });
}
