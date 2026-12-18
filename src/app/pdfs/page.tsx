import { getViewedIds } from "@/lib/views";
import { isPublishedSql } from "@/lib/publish";
import Link from "next/link";
import { asc, desc } from "drizzle-orm";
import { requireActiveSubscriber } from "@/lib/require-subscriber";
import { db } from "@/db";
import { events, pdfDocuments } from "@/db/schema";
import { formatEventDate } from "@/lib/events";
import { UNCATEGORIZED, findBodyPart } from "@/data/body-parts";
import { SEMINAR_SLUG, SEMINAR_LABEL, getPartOrder, orderedBodyParts } from "@/lib/part-order";
import FilterChip from "@/components/filter-chip";
import { isAdminEmail } from "@/lib/admin";
import { formatUnlockDate, getMemberStart, lockState, type Lock } from "@/lib/drip";

export const metadata = {
  title: "会員限定資料PDF | FMC",
};

type Doc = typeof pdfDocuments.$inferSelect;
const NO_DISEASE = "その他の資料";

function groupByDisease(docs: Doc[]) {
  const map = new Map<string, Doc[]>();
  for (const d of docs) {
    const key = d.disease?.trim() || NO_DISEASE;
    map.set(key, [...(map.get(key) ?? []), d]);
  }
  // Named conditions alphabetically (Japanese collation), catch-all last.
  return [...map.entries()].sort(([a], [b]) =>
    a === NO_DISEASE ? 1 : b === NO_DISEASE ? -1 : a.localeCompare(b, "ja"),
  );
}

function listHref(part?: string, disease?: string) {
  const q = new URLSearchParams();
  if (part) q.set("part", part);
  if (disease) q.set("disease", disease);
  const s = q.toString();
  return s ? `/pdfs?${s}` : "/pdfs";
}

function DocRow({ doc, viewed = false, lock = { locked: false } }: { doc: Doc; viewed?: boolean; lock?: Lock }) {
  if (lock.locked) {
    return (
      <li className="flex items-start gap-4 border border-line bg-soft p-4">
        <span
          aria-hidden="true"
          className="flex h-14 w-11 shrink-0 items-center justify-center rounded-[3px] bg-navy/60 text-accent-light"
        >
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8">
            <rect x="5" y="11" width="14" height="9" rx="1.5" />
            <path d="M8 11V8a4 4 0 0 1 8 0v3" />
          </svg>
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-medium leading-snug text-muted">{doc.title}</p>
          <p className="mt-1 text-xs text-accent">
            あと{lock.daysLeft}日で公開（{formatUnlockDate(lock.unlocksAt)}）
          </p>
        </div>
      </li>
    );
  }
  return (
    <li className="flex items-start gap-4 border border-line bg-background p-4 transition hover:border-accent">
      <span
        aria-hidden="true"
        className="flex h-14 w-11 shrink-0 items-end justify-center rounded-[3px] bg-navy pb-1.5 font-sans text-[10px] font-semibold tracking-wider text-accent-light"
      >
        PDF
      </span>
      <div className="min-w-0 flex-1">
        <Link href={`/pdfs/${doc.id}`} className="font-medium leading-snug hover:text-accent">
          {doc.title}
        </Link>
        {viewed && (
          <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-soft px-2 py-0.5 align-middle font-sans text-[11px] text-muted">
            <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true">
              <path d="M5 12l5 5L20 7" />
            </svg>
            閲覧済み
          </span>
        )}
        {doc.description && (
          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted">{doc.description}</p>
        )}
        <div className="mt-3 flex flex-wrap gap-4 font-sans text-xs tracking-wider">
          <Link href={`/pdfs/${doc.id}`} className="text-accent hover:underline">
            開いて読む →
          </Link>
          <a href={doc.url} target="_blank" rel="noopener noreferrer" className="text-muted hover:underline">
            新しいタブ / ダウンロード
          </a>
        </div>
      </div>
    </li>
  );
}

export default async function PdfsPage(props: PageProps<"/pdfs">) {
  // Access check and data load run in parallel to save a database round trip.
  const [session, allDocs, partOrder, sp, allEvents] = await Promise.all([
    requireActiveSubscriber("/pdfs"),
    db.select().from(pdfDocuments).where(isPublishedSql(pdfDocuments.publishAt)).orderBy(asc(pdfDocuments.sortOrder), asc(pdfDocuments.createdAt)),
    getPartOrder(),
    props.searchParams,
    db.select().from(events).orderBy(desc(events.eventDate)),
  ]);
  const viewedIds = await getViewedIds(session.user!.id!, "pdf");
  // ステップ配信：入会日から数えて解放前の資料は鍵つきで表示（管理者は常に見られる）
  const isAdmin = isAdminEmail(session.user?.email);
  const memberStart =
    !isAdmin && allDocs.some((d) => d.unlockWeek && d.unlockWeek > 1) ? await getMemberStart(session.user!.id!) : null;
  const lockOf = (d: Doc) => lockState(d.unlockWeek, memberStart, { isAdmin });
  const pick = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const partParam = pick(sp?.part);
  const diseaseParam = pick(sp?.disease);


  // セミナースライド（開催回つき）は「オフラインセミナー」にまとめ、部位・疾患の分類からは外す
  const seminarDocs = allDocs.filter((d) => d.eventId);
  const normalDocs = allDocs.filter((d) => !d.eventId);
  // 開催回ごと（新しい回が先）
  const seminarGroups: [string, Doc[]][] = allEvents
    .map((e) => [`${formatEventDate(e.eventDate)} ${e.title}`, seminarDocs.filter((d) => d.eventId === e.id)] as [string, Doc[]])
    .filter(([, docs]) => docs.length > 0);

  const bodyParts = orderedBodyParts(partOrder).map((p) => ({ ...p, docs: normalDocs.filter((d) => d.bodyPart === p.slug) }));
  const seminarPart = { slug: SEMINAR_SLUG, label: SEMINAR_LABEL, en: "Offline seminar", docs: seminarDocs };
  const parts = [
    ...[...bodyParts, seminarPart].sort((a, b) => partOrder.indexOf(a.slug) - partOrder.indexOf(b.slug)),
    { ...UNCATEGORIZED, docs: normalDocs.filter((d) => !findBodyPart(d.bodyPart)) },
  ].filter((p) => p.docs.length > 0);

  const selectedPart = parts.find((p) => p.slug === partParam);
  const seminarSelected = selectedPart?.slug === SEMINAR_SLUG;
  const inScope = selectedPart ? (seminarSelected ? [] : selectedPart.docs) : normalDocs;
  const diseases = groupByDisease(inScope);
  const selectedDisease = diseases.find(([name]) => name === diseaseParam)?.[0];

  const visibleParts = (selectedPart ? [selectedPart] : parts)
    .map((p) => ({
      ...p,
      docs: selectedDisease ? p.docs.filter((d) => (d.disease?.trim() || NO_DISEASE) === selectedDisease) : p.docs,
    }))
    .filter((p) => p.docs.length > 0);

  return (
    <div className="mx-auto max-w-5xl px-4 py-16 sm:px-6">
      <span className="eyebrow">Document</span>
      <h1 className="mt-2 font-serif text-2xl font-semibold sm:text-3xl">会員限定資料PDF</h1>
      <p className="mt-3 text-sm text-muted">部位と疾患から、読みたい資料を探せます。</p>

      {allDocs.length === 0 ? (
        <p className="mt-10 text-sm text-muted">まだ資料が登録されていません。</p>
      ) : (
        <>
          <div className="mt-8 space-y-4">
            <div>
              <p className="mb-2 font-sans text-[11px] tracking-[0.2em] text-muted">部位</p>
              <nav aria-label="部位で絞り込み" className="flex flex-wrap gap-2">
                <FilterChip href="/pdfs" active={!selectedPart} label="すべて" count={allDocs.length} />
                {parts.map((p) => (
                  <FilterChip
                    key={p.slug}
                    href={listHref(p.slug)}
                    active={selectedPart?.slug === p.slug}
                    label={p.label}
                    count={p.docs.length}
                  />
                ))}
              </nav>
            </div>
            <div className={seminarSelected || diseases.length === 0 ? "hidden" : ""}>
              <p className="mb-2 font-sans text-[11px] tracking-[0.2em] text-muted">
                疾患{selectedPart ? `（${selectedPart.label}）` : ""}
              </p>
              <nav aria-label="疾患で絞り込み" className="flex flex-wrap gap-2">
                <FilterChip
                  href={listHref(selectedPart?.slug)}
                  active={!selectedDisease}
                  label="すべて"
                  count={inScope.length}
                />
                {diseases.map(([name, docs]) => (
                  <FilterChip
                    key={name}
                    href={listHref(selectedPart?.slug, name)}
                    active={selectedDisease === name}
                    label={name}
                    count={docs.length}
                  />
                ))}
              </nav>
            </div>
          </div>

          <div className="mt-12 space-y-14">
            {visibleParts.map((p) => (
              <section key={p.slug} aria-labelledby={`h-${p.slug}`}>
                <div className="flex items-end justify-between gap-4 border-b border-line pb-3">
                  <div>
                    <span className="eyebrow">{p.en}</span>
                    <h2 id={`h-${p.slug}`} className="mt-1 font-serif text-xl font-semibold">
                      {p.label}
                      <span className="ml-2 font-sans text-sm font-normal text-muted">{p.docs.length}件</span>
                    </h2>
                  </div>
                  {!selectedPart && parts.length > 1 && (
                    <Link
                      href={listHref(p.slug)}
                      className="shrink-0 font-sans text-xs tracking-[0.12em] text-accent hover:underline"
                    >
                      この部位だけ見る →
                    </Link>
                  )}
                </div>

                <div className="mt-6 space-y-8">
                  {(p.slug === SEMINAR_SLUG ? seminarGroups : groupByDisease(p.docs)).map(([name, docs]) => (
                    <div key={name}>
                      <h3 className="flex items-center gap-2 text-sm font-semibold">
                        <span className="h-3.5 w-[3px] bg-accent" aria-hidden="true" />
                        {name}
                        <span className="font-sans text-xs font-normal text-muted">{docs.length}件</span>
                      </h3>
                      <ul className="mt-3 grid gap-3 md:grid-cols-2">
                        {docs.map((d) => (
                          <DocRow key={d.id} doc={d} viewed={viewedIds.has(d.id)} lock={lockOf(d)} />
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
