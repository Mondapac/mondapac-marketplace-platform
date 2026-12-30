'use client';

import { Badge, Button, Card, CheckboxRow, LinkButton } from '@mondapac/ui';
import { useId } from 'react';
import { useTranslations } from 'next-intl';
import { typeName } from './code-names.ts';

export type Blocker =
  'title' | 'type' | 'sku' | 'category' | 'tax' | 'tax-reason' | 'temperature' | 'details' | 'save';

const TONE = { draft: 'neutral', published: 'success' } as const;

/** The status badge of a product, as the page title and the Status card show it. */
export function StatusBadge({ status }: { readonly status: string }) {
  const t = useTranslations('catalog.products.status');
  const known = ['draft', 'unpublished', 'published', 'matched', 'retired'].includes(status);
  return (
    <Badge tone={status === 'published' || status === 'draft' ? TONE[status] : 'neutral'}>
      {t(known ? (status as 'draft') : 'unknown')}
    </Badge>
  );
}

/**
 * The Status card: the state, what Submit for review does, the button with what it still lacks,
 * and the option to replace a revision that is already waiting.
 */
export function StatusCard({
  status,
  waiting,
  published,
  blockers,
  canSubmit,
  pending,
  onSubmit,
  replacePending,
  beforeApproval = false,
  priceHref = null,
}: {
  readonly status: string;
  /** A revision is waiting for review. */
  readonly waiting: boolean;
  readonly published: boolean;
  /** The "To submit: …" line, or null when nothing is missing. */
  readonly blockers: string | null;
  readonly canSubmit: boolean;
  readonly pending: boolean;
  readonly onSubmit: () => void;
  /** Present when a revision is waiting: ticking it replaces that revision. */
  readonly replacePending: {
    readonly checked: boolean;
    readonly onChange: (on: boolean) => void;
  } | null;
  /** The seller waits for its approval: a product is prepared now and sent for review after it. */
  readonly beforeApproval?: boolean;
  /** Before approval: the page of the product's price; null when it cannot be opened. */
  readonly priceHref?: string | null;
}) {
  const t = useTranslations('catalog.edit');
  const blockersId = useId();
  if (beforeApproval) {
    return (
      <Card title={t('status.title')}>
        <div>
          <StatusBadge status={status} />
        </div>
        <p className="text-sm text-fg-muted">{t('status.before-approval-help')}</p>
        {priceHref === null ? null : (
          <LinkButton variant="secondary" href={priceHref} className="max-sm:w-full">
            {t('status.price')}
          </LinkButton>
        )}
      </Card>
    );
  }
  return (
    <Card title={t('status.title')}>
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={status} />
        {waiting ? <Badge tone="attention">{t('status.waiting')}</Badge> : null}
      </div>
      <p className="text-sm text-fg-muted">
        {waiting
          ? t('status.pending-help')
          : published
            ? t('status.published-help')
            : t('status.draft-help')}
      </p>
      {replacePending === null ? null : (
        <CheckboxRow
          name="replacePending"
          label={t('replace-pending')}
          checked={replacePending.checked}
          onChange={(event) => replacePending.onChange(event.target.checked)}
        />
      )}
      <Button
        disabled={pending}
        softDisabled={!canSubmit}
        aria-describedby={blockers === null ? undefined : blockersId}
        onClick={onSubmit}
      >
        {t('submit')}
      </Button>
      <div aria-live="polite">
        {blockers === null ? null : (
          <p id={blockersId} className="text-sm text-fg-muted">
            {blockers}
          </p>
        )}
      </div>
    </Card>
  );
}

/** Market, scope and type; read only. */
export function OrganisationCard({
  marketName,
  typeCode,
}: {
  readonly marketName: string;
  readonly typeCode: string;
}) {
  const t = useTranslations('catalog.edit.organisation');
  const names = useTranslations();
  return (
    <Card title={t('title')}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-fg-muted">{t('market')}</dt>
        <dd>{marketName}</dd>
        <dt className="text-fg-muted">{t('scope')}</dt>
        <dd>{t('scope-own')}</dd>
        <dt className="text-fg-muted">{t('type')}</dt>
        <dd>{typeCode === '' ? t('type-unset') : typeName(names, typeCode)}</dd>
      </dl>
    </Card>
  );
}
