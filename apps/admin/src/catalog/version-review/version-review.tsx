'use client';

import { Badge, Banner, Card, PageHeader } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { ProductRevisions } from './product-revisions.tsx';
import { useInstant } from '../../shared/panel-zone.tsx';
import { REVISION_REASONS } from '../types.ts';
import { useTaxValueLabel } from '../../shared/tax-category-options.ts';
import { DecisionCard } from './decision.tsx';
import {
  attributeDiffs,
  attributeText,
  idDiffs,
  photoTiles,
  textDiffs,
  variantDiffs,
  type Change,
} from './diff.ts';
import { PhotoTiles } from './photos.tsx';
import type {
  ProvenanceLabel,
  RevisionContent,
  RevisionImage,
  RevisionRead,
  RevisionTax,
  RevisionVariant,
} from './types.ts';
import { partsText } from '../../shared/intl.ts';
import { localizedEntry, nameIn } from '../../shared/localized.ts';

const KNOWN_REASONS: ReadonlySet<string> = new Set(REVISION_REASONS);

/**
 * One product version against the published one (product version review design, screen 2): the
 * summary, then texts per locale, photos, categories and tax, variants and attributes in two
 * columns (stacked on phones; unchanged locales folded), and beside them the decision and the
 * history. A change is marked with a word and a sign, never by colour only. Price is not shown (D3).
 */
export function VersionReview({
  read,
  images,
  categoryNames,
  canDecide,
  canTakeDown,
  csrfToken,
  nextHref,
}: {
  readonly read: RevisionRead;
  /** The photos of the version, or null when they could not be read. */
  readonly images: readonly RevisionImage[] | null;
  /** Category id to name in the panel locale; an unknown id shows as the id. */
  readonly categoryNames: Readonly<Record<string, string>>;
  readonly canDecide: boolean;
  /** Holds catalog.product.delete: the photos offer Take down. */
  readonly canTakeDown: boolean;
  readonly csrfToken: string;
  readonly nextHref: string | null;
}) {
  const t = useTranslations('catalog.version');
  const tq = useTranslations('catalog.queue');
  const locale = useLocale();
  const instant = useInstant();
  const { revision, published } = read;
  const ownText = localizedEntry(revision.texts, locale);
  const name = ownText?.text.name ?? read.productCode;
  const texts = textDiffs(revision, published, ownText?.locale ?? locale);
  const tiles = images === null ? [] : photoTiles(images, published?.imageIds ?? null);
  // Unread photos are never shown as "no photos": a reviewer would tick the photo check unseen.
  const photosMissing = images === null && revision.imageIds.length > 0;
  const removedPhotos = idDiffs(revision.imageIds, published?.imageIds ?? null).filter(
    (row) => row.change === 'removed',
  ).length;
  const categories = idDiffs(revision.categoryIds, published?.categoryIds ?? null);
  const variants = variantDiffs(revision, published);
  const attributes = attributeDiffs(revision, published);
  const taxChanged = published !== null && published.taxCategoryCode !== revision.taxCategoryCode;
  const taxLabel = useTaxValueLabel(t('tax.seller-chooses'));
  const acceptedBecause =
    read.history.find((entry) => entry.revisionId === revision.revisionId)?.decision?.taxReason ??
    null;
  const categoryName = (id: string) => categoryNames[id] ?? id;
  const topics = idDiffs(revision.topicIds, published?.topicIds ?? null);
  const topicRefs = new Map(read.topicRefs.map((ref) => [ref.id, ref]));
  const topicName = (id: string) => {
    const ref = topicRefs.get(id);
    if (ref === undefined) return id;
    // The panel language, then English, then the Market default name the API picked, then any.
    const name = nameIn(ref.names, locale, ref.name) ?? ref.slug;
    return ref.status === 'archived' ? t('topic-archived', { name }) : name;
  };

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-3">
        <PageHeader title={<bdi>{name}</bdi>} />
        <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <Fact label={t('summary.seller')}>
            <bdi>{read.storeName ?? tq('filter.seller-unnamed')}</bdi>
          </Fact>
          <Fact label={t('summary.code')}>
            <bdi>{read.productCode}</bdi>
          </Fact>
          <Fact label={t('summary.revision')}>
            {t('summary.revision-no', { number: revision.revisionNo })}
          </Fact>
          <Fact label={t('summary.submitted')}>{instant(revision.submittedAt)}</Fact>
        </dl>
        <ul className="flex flex-wrap gap-1" aria-label={t('summary.reasons')}>
          <li>
            <Badge tone={read.firstPublication ? 'info' : 'neutral'}>
              {tq(read.firstPublication ? 'change.new' : 'change.update')}
            </Badge>
          </li>
          <li>
            <Badge tone={read.state === 'pending' ? 'attention' : 'neutral'}>
              {t(`state.${read.state}`)}
            </Badge>
          </li>
          {read.reasons.map((reason) => (
            <li key={reason}>
              <Badge tone="neutral">
                {KNOWN_REASONS.has(reason) ? tq(`reason.${reason}`) : reason}
              </Badge>
            </li>
          ))}
        </ul>
        {read.warnings.length === 0 ? null : (
          <Banner tone="attention" title={t('warning.title')}>
            <ul className="list-disc ps-5">
              {read.warnings.map((code) => (
                <li key={code}>
                  {code === 'gtin.duplicate-platform' || code === 'gtin.duplicate'
                    ? t(`warning.${code.replace('.', '-')}`)
                    : code}
                </li>
              ))}
            </ul>
          </Banner>
        )}
        {read.state === 'pending' ? null : <Banner tone="info">{t(`closed.${read.state}`)}</Banner>}
      </header>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div className="flex min-w-0 flex-col gap-6">
          <Card title={t('section.texts')}>
            {texts.map((group) => {
              const body = (
                <div className="flex flex-col gap-4">
                  {group.rows.map((row) => (
                    <DiffPair
                      key={row.field}
                      label={t(`field.${row.field}`)}
                      change={row.change}
                      before={row.before}
                      after={row.after}
                      first={published === null}
                      provenance={provenanceLabel(revision, row.field, group.locale, row.after)}
                    />
                  ))}
                </div>
              );
              return group.changed ? (
                <section key={group.locale} className="flex flex-col gap-3">
                  <h3 className="font-medium">
                    {group.locale}{' '}
                    <Badge tone="info">{t(published === null ? 'mark.new' : 'mark.changed')}</Badge>
                  </h3>
                  {body}
                </section>
              ) : (
                <details key={group.locale} className="rounded-md border border-line p-3">
                  <summary className="min-h-12 cursor-pointer content-center font-medium lg:min-h-0">
                    {t('unchanged-locale', { locale: group.locale })}
                  </summary>
                  <div className="mt-3">{body}</div>
                </details>
              );
            })}
          </Card>

          <Card title={t('section.photos')}>
            {photosMissing ? (
              <Banner tone="critical">{t('photos.load-error')}</Banner>
            ) : (
              <PhotoTiles
                productId={read.productId}
                tiles={tiles}
                removed={removedPhotos}
                canTakeDown={canTakeDown}
                canManageStudio={canDecide}
                csrfToken={csrfToken}
              />
            )}
          </Card>

          <Card title={t('section.categories')}>
            <ul className="flex flex-col gap-1">
              {categories.map((row) => (
                <li key={row.id}>
                  <Marked change={published === null ? 'same' : row.change}>
                    <bdi>{categoryName(row.id)}</bdi>
                  </Marked>
                </li>
              ))}
            </ul>
            <DiffPair
              label={t('field.tax-category')}
              change={taxChanged ? 'changed' : 'same'}
              before={published === null ? null : taxLabel(published.taxCategoryCode)}
              after={taxLabel(revision.taxCategoryCode)}
              first={published === null}
            />
            {read.tax === undefined ? null : (
              <TaxAgainstCategory tax={read.tax} acceptedBecause={acceptedBecause} />
            )}
          </Card>

          {topics.length === 0 ? null : (
            <Card title={t('section.tags')}>
              <ul className="flex flex-col gap-1">
                {topics.map((row) => (
                  <li key={row.id} className="break-words">
                    <Marked change={published === null ? 'same' : row.change}>
                      <bdi>{topicName(row.id)}</bdi>
                    </Marked>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card title={t('section.variants')}>
            {variants.length === 0 ? (
              <p className="text-fg-muted">{t('variants.none')}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {variants.map((row) => (
                  <li key={row.variantId} className="rounded-md border border-line p-3">
                    <Marked change={published === null ? 'same' : row.change}>
                      <bdi>
                        {variantLabel((row.after ?? row.before)!, locale) || t('variants.single')}
                      </bdi>
                    </Marked>
                    <VariantFacts
                      before={row.change === 'changed' ? row.before : null}
                      after={row.after ?? row.before!}
                    />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {attributes.length === 0 ? null : (
            <Card title={t(published === null ? 'section.attributes-first' : 'section.attributes')}>
              <div className="flex flex-col gap-4">
                {attributes.map((row) => (
                  <DiffPair
                    key={row.code}
                    label={row.code}
                    change={published === null ? 'added' : row.change}
                    before={row.before === null ? null : attributeText(row.before, locale)}
                    after={row.after === null ? null : attributeText(row.after, locale)}
                    first={published === null}
                  />
                ))}
              </div>
            </Card>
          )}
        </div>

        <aside className="flex flex-col gap-6" aria-label={t('side')}>
          {read.state === 'pending' ? (
            <DecisionCard
              productId={read.productId}
              revisionId={revision.revisionId}
              version={read.version}
              requiredChecks={read.requiredChecks}
              canDecide={canDecide}
              csrfToken={csrfToken}
              photosMissing={photosMissing}
              taxDiffers={read.tax?.differs === true && read.tax.accepted !== true}
              taxDefaultSeen={read.tax?.categoryDefault ?? null}
              nextHref={nextHref}
            />
          ) : null}
          <ProductRevisions
            productId={read.productId}
            thisRevisionId={revision.revisionId}
            storeName={read.storeName}
            hasPublished={read.published !== null}
          />
        </aside>
      </div>
    </div>
  );
}

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex gap-2">
      <dt className="text-fg-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** What the main category gives beside the version's tax category, and the reasons written for it. */
function TaxAgainstCategory({
  tax,
  acceptedBecause,
}: {
  readonly tax: RevisionTax;
  /** The reviewer's reason, once the version was approved with a difference. */
  readonly acceptedBecause: string | null;
}) {
  const t = useTranslations('catalog.version.tax');
  const label = useTaxValueLabel(t('seller-chooses'));
  return (
    <div className="flex flex-col gap-2">
      {tax.differs ? (
        <p>
          <Badge tone={tax.accepted ? 'neutral' : 'attention'}>
            {t(tax.accepted ? 'accepted' : 'differs')}
          </Badge>
        </p>
      ) : null}
      <dl className="flex flex-col gap-1 text-sm">
        <Fact label={t('category-now')}>{label(tax.categoryDefault)}</Fact>
        <Fact label={t('category-at-submit')}>
          {tax.atSubmit === null ? t('not-recorded') : label(tax.atSubmit.taxCategoryCode)}
        </Fact>
        {tax.differs || tax.sellerReason !== null ? (
          <Fact label={t('seller-reason')}>{tax.sellerReason ?? t('no-reason')}</Fact>
        ) : null}
        {acceptedBecause === null ? null : (
          <Fact label={t('reviewer-reason')}>{acceptedBecause}</Fact>
        )}
      </dl>
    </div>
  );
}

/** A line with its change in words and a sign: + added, − removed, ~ changed. */
function Marked({ change, children }: { readonly change: Change; readonly children: ReactNode }) {
  const t = useTranslations('catalog.version.mark');
  if (change === 'same') return <span>{children}</span>;
  const sign = change === 'added' ? '+' : change === 'removed' ? '−' : '~';
  return (
    <span className="inline-flex flex-wrap items-baseline gap-2">
      <span
        className={
          change === 'removed' ? 'line-through' : change === 'added' ? 'underline' : undefined
        }
      >
        <span aria-hidden="true">{sign} </span>
        <bdi>{children}</bdi>
      </span>
      <Badge tone={change === 'removed' ? 'critical' : 'info'}>{t(change)}</Badge>
    </span>
  );
}

const PROVENANCE_LABELS: ReadonlySet<string> = new Set(['typed', 'ai-unchanged', 'ai-edited']);

/**
 * The server's provenance of one text of this version (catalog design 13.1 R6; ux
 * `review.provenance.*`): only for a filled description whose label the server stored.
 */
function provenanceLabel(
  revision: RevisionContent,
  field: string,
  locale: string,
  after: string | null,
): { readonly label: ProvenanceLabel; readonly author: string } | null {
  if (field !== 'description' || after === null) return null;
  const label = revision.fieldProvenance?.[`description.${locale}`];
  return label !== undefined && PROVENANCE_LABELS.has(label)
    ? { label, author: revision.authorKind }
    : null;
}

/**
 * Published and This version side by side from 640 px, stacked below; an unchanged value shows
 * once. The old value is struck through with −, the new one underlined with +.
 */
function DiffPair({
  label,
  change,
  before,
  after,
  first,
  provenance = null,
}: {
  readonly label: string;
  readonly change: Change;
  readonly before: string | null;
  readonly after: string | null;
  /** A first publication: there is no published side. */
  readonly first: boolean;
  /** Where this version's text came from (13.1 R6); null shows nothing. */
  readonly provenance?: { readonly label: ProvenanceLabel; readonly author: string } | null;
}) {
  const t = useTranslations('catalog.version');
  const empty = <span className="text-fg-muted">{t('empty-value')}</span>;
  const origin =
    provenance === null ? null : (
      <Badge tone={provenance.label === 'typed' ? 'neutral' : 'attention'}>
        {t(
          `provenance.${provenance.label === 'typed' && provenance.author === 'admin' ? 'typed-admin' : provenance.label}`,
        )}
      </Badge>
    );
  if (first || change === 'same') {
    return (
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg-muted">
          {label} {origin}
        </div>
        <div className="whitespace-pre-wrap break-words">
          <bdi>{after ?? empty}</bdi>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg-muted">
        {label} <Badge tone="info">{t(`mark.${change}`)}</Badge> {origin}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-md bg-muted p-3">
          <div className="mb-1 text-xs font-medium text-fg-muted">{t('published')}</div>
          <div className="whitespace-pre-wrap break-words">
            {before === null ? (
              empty
            ) : (
              <span className="line-through">
                <span aria-hidden="true">− </span>
                <span className="sr-only">{t('removed-text')} </span>
                <bdi>{before}</bdi>
              </span>
            )}
          </div>
        </div>
        <div className="rounded-md border border-line p-3">
          <div className="mb-1 text-xs font-medium text-fg-muted">{t('this-version')}</div>
          <div className="whitespace-pre-wrap break-words">
            {after === null ? (
              empty
            ) : (
              <span className="underline">
                <span aria-hidden="true">+ </span>
                <span className="sr-only">{t('added-text')} </span>
                <bdi>{after}</bdi>
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function variantLabel(variant: RevisionVariant, locale: string): string {
  return (
    variant.labels[locale] ??
    (partsText(Object.values(variant.optionValues), locale, ' / ') ||
      localizedEntry(variant.labels, locale)?.text ||
      '')
  );
}

function VariantFacts({
  before,
  after,
}: {
  readonly before: RevisionVariant | null;
  readonly after: RevisionVariant;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('catalog.version.variants');
  const facts = (variant: RevisionVariant) =>
    [
      variant.gtin === null ? null : t('gtin', { gtin: variant.gtin }),
      variant.shippingWeightGrams === null
        ? null
        : t('weight', { grams: variant.shippingWeightGrams }),
      variant.netQuantity == null
        ? null
        : t('net-quantity', {
            amount: variant.netQuantity.amount,
            unit: variant.netQuantity.unit === 'l' ? 'L' : variant.netQuantity.unit,
          }),
      variant.imageIds.length === 0 ? null : t('photos', { count: variant.imageIds.length }),
    ].filter((fact): fact is string => fact !== null);
  const now = partsText(facts(after), pageLocale);
  const old = before === null ? null : partsText(facts(before), pageLocale);
  return (
    <div className="mt-1 text-sm text-fg-muted">
      {old === null || old === now ? (
        now
      ) : (
        <>
          <div className="line-through">
            <span aria-hidden="true">− </span>
            {old || t('nothing')}
          </div>
          <div className="underline">
            <span aria-hidden="true">+ </span>
            {now || t('nothing')}
          </div>
        </>
      )}
    </div>
  );
}
