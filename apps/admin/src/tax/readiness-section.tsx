'use client';

import { Badge, Button, LinkButton, SettingsSection } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { numberFormat } from '../shared/intl.ts';
import {
  isDone,
  READINESS_CHECKS,
  type Counted,
  type Readiness,
  type ReadinessCheck,
} from './settings-types.ts';

/** How many checks are open, and whether one of them is not known. */
export function readinessOf(readiness: Readiness): {
  readonly open: number;
  readonly unknown: boolean;
} {
  const counts = READINESS_CHECKS.map(({ id }) => readiness[id]);
  return {
    open: counts.filter((count) => count !== null && count !== 'no-access' && !isDone(count))
      .length,
    unknown: counts.some((count) => count === null || count === 'no-access'),
  };
}

/**
 * What is still open before real sales, one row for each check that is built. A count that cannot be
 * read, or that the admin may not see, is never shown as done.
 */
export function ReadinessSection({
  readiness,
  onRead,
}: {
  readonly readiness: Readiness;
  readonly onRead: (id: ReadinessCheck['id'], count: Counted) => void;
}) {
  const t = useTranslations('tax-settings.readiness');
  const locale = useLocale();
  const [reading, setReading] = useState<string | null>(null);
  const figure = (value: number) => numberFormat(locale).format(value);

  async function readAgain(check: ReadinessCheck) {
    setReading(check.id);
    const answer = await callApi<unknown>('GET', check.path);
    setReading(null);
    if (answer.ok) {
      onRead(check.id, check.countOf(answer.body));
      // The button makes room for the link, which takes its focus.
      setTimeout(() => document.getElementById(`tax-check-link-${check.id}`)?.focus());
    } else if (answer.failure.status === 401) window.location.assign('/session-ended');
    else onRead(check.id, answer.failure.status === 403 ? 'no-access' : null);
  }

  return (
    <SettingsSection title={t('title')} description={t('about')}>
      <ul className="m-0 list-none p-0">
        {READINESS_CHECKS.map((check) => {
          const count = readiness[check.id];
          const known = count !== null && count !== 'no-access';
          const done = isDone(count);
          const name = t(`${check.id}.name`);
          return (
            <li
              key={check.id}
              data-testid={`tax-check-${check.id}`}
              className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line-row px-5 py-4 last:border-b-0"
            >
              <div className="min-w-0 flex-1 basis-60">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="m-0 text-sm font-medium text-fg">{name}</h3>
                  <Badge tone={known ? (done ? 'success' : 'attention') : 'neutral'}>
                    {t(known ? (done ? 'state-done' : 'state-open') : 'state-unknown')}
                  </Badge>
                </div>
                <p className="m-0 text-sm text-fg-muted">
                  {known
                    ? t(`${check.id}.${done ? 'done' : count.off === true ? 'off' : 'open'}`, {
                        open: figure(count.open),
                        total: figure(count.total),
                        count: count.total,
                      })
                    : count === 'no-access'
                      ? t('no-access', { permission: t(`${check.id}.permission`) })
                      : t('unread')}
                </p>
              </div>
              {known ? (
                <LinkButton id={`tax-check-link-${check.id}`} variant="secondary" href={check.href}>
                  {t(`${check.id}.link`)}
                </LinkButton>
              ) : count === null ? (
                <Button
                  variant="secondary"
                  loading={reading === check.id}
                  aria-label={t('read-again-for', { name })}
                  onClick={() => void readAgain(check)}
                >
                  {t('read-again')}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </SettingsSection>
  );
}
