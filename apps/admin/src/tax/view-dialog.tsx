'use client';

import { Button, Dialog } from '@mondapac/ui';
import { isolate } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import { useInstant } from '../shared/panel-zone.tsx';
import { percentOf, rateOf, rateRows } from './rates.ts';
import type { Decision, RateTable, RateVersion, RateVersionList } from './types.ts';
import { useRateLabels } from './use-rate-labels.ts';

/** Everything a version holds, the two rates the table leaves out and the reasons included. */
export function ViewDialog({
  list,
  version,
  status,
  starts,
  onClose,
}: {
  readonly list: RateVersionList;
  /** Null: the built-in rates. */
  readonly version: RateVersion | null;
  readonly status: string;
  readonly starts: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations('tax.view');
  const tt = useTranslations('tax');
  const locale = useLocale();
  const labelOf = useRateLabels(list.categories);
  const instant = useInstant();
  const rates: RateTable | null = version === null ? list.builtIn : version.rates;
  const who = (by: string | null) => by ?? tt('unknown-admin');
  const decision = (label: string, made: Decision | null | undefined): [string, string][] =>
    made === null || made === undefined
      ? []
      : [
          [label, t('by-at', { name: who(made.by), at: instant(made.at) })],
          [t('reason'), made.reason],
        ];
  const lines: [string, string][] = [
    [tt('col.status'), status],
    [tt('col.starts'), starts],
    ...rateRows(list.categories).map((row): [string, string] => {
      const bps = rates === null ? null : rateOf(rates, row);
      return [labelOf(row), bps === null ? tt('unreadable') : percentOf(bps, locale)];
    }),
    ...(version === null
      ? []
      : ([
          [
            t('last-changed'),
            t('by-at', { name: who(version.updatedBy), at: instant(version.updatedAt) }),
          ],
        ] satisfies [string, string][])),
    ...decision(t('scheduled'), version?.scheduled),
    ...decision(t('cancelled'), version?.cancelled),
  ];
  return (
    <Dialog
      open
      size="form"
      title={version === null ? tt('built-in') : isolate(version.name, locale)}
      onClose={onClose}
      actions={
        <Button variant="secondary" onClick={onClose}>
          {t('close')}
        </Button>
      }
    >
      <dl className="m-0 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[14rem_minmax(0,1fr)] sm:gap-y-2">
        {lines.map(([label, text], i) => (
          <div key={`${String(i)}-${label}`} className="contents">
            <dt className="text-sm text-fg-muted">{label}</dt>
            <dd className="m-0 mb-2 whitespace-pre-line break-words sm:mb-0">
              <bdi>{text}</bdi>
            </dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
