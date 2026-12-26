import { Badge, Card } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { allChanged, fixHref, isAskedPart } from './asked-changes.ts';
import { AskedReason } from './asked-reason.tsx';
import { ButtonLink } from './button-link.tsx';
import { REVIEW_HREF } from './steps.ts';
import type { RequestedChange } from './types.ts';

/** The name of an asked part; the Market names its business number. */
export function useAskedLabel(identifierLabelKey: string | undefined) {
  const t = useTranslations();
  return (part: string): string => {
    if (part === 'identifier' && identifierLabelKey !== undefined && t.has(identifierLabelKey)) {
      return t(identifierLabelKey);
    }
    return isAskedPart(part) ? t(`sellers.asked.part.${part}`) : t('sellers.asked.part-unknown');
  };
}

/**
 * What the reviewer asked to change, each with its reason and a link to its field, and the way to
 * send the application again. Sending never waits for a change: a detail may be right as it is.
 */
export function AskedList({
  asked,
  identifierLabelKey,
  canSubmit,
}: {
  readonly asked: readonly RequestedChange[];
  readonly identifierLabelKey?: string | undefined;
  readonly canSubmit: boolean;
}) {
  const t = useTranslations('sellers.asked');
  const labelOf = useAskedLabel(identifierLabelKey);
  const changed = asked.filter((change) => change.changed === true).length;
  // An API of the release before this panel does not say what changed.
  const counted = asked.every((change) => change.changed !== undefined);
  return (
    <Card title={allChanged(asked) ? t('title-done') : t('title', { count: asked.length })}>
      <ul className="flex flex-col divide-y divide-line">
        {asked.map((change) => (
          <li
            key={change.part}
            className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0"
          >
            <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm text-fg-muted">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-medium text-fg">{labelOf(change.part)}</h3>
                {change.changed === true ? <Badge tone="success">{t('changed')}</Badge> : null}
              </div>
              <AskedReason change={change} />
              {isAskedPart(change.part) ? null : <p>{t('part-unknown-help')}</p>}
            </div>
            {isAskedPart(change.part) ? (
              <Link
                href={fixHref(change.part)}
                aria-label={t(change.changed === true ? 'edit-label' : 'fix-label', {
                  name: labelOf(change.part),
                })}
                className="-my-2 inline-flex min-h-11 min-w-11 items-center justify-end font-medium text-link hover:underline"
              >
                {t(change.changed === true ? 'edit' : 'fix')}
              </Link>
            ) : null}
          </li>
        ))}
      </ul>
      {counted ? (
        <p className="text-sm text-fg-muted">
          {t('progress', { changed, total: asked.length })}
          {canSubmit && changed < asked.length ? ` ${t('progress-help')}` : null}
        </p>
      ) : null}
      {canSubmit ? (
        <div>
          <ButtonLink
            href={REVIEW_HREF}
            variant={!counted || allChanged(asked) ? 'primary' : 'secondary'}
          >
            {t('send')}
          </ButtonLink>
        </div>
      ) : null}
    </Card>
  );
}
