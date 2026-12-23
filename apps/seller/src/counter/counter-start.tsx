'use client';

import { Button, Icon, PageHeader } from '@mondapac/ui';
import { useTranslations } from 'next-intl';

const GUIDE = ['member', 'signed-in', 'power', 'attended'] as const;

/**
 * Before the Counter screen runs: browsers play no sound until the page is touched, so the worker
 * taps Start once. Beside it, how to set up the shop's tablet.
 */
export function CounterStart({
  teamHref,
  onStart,
  onExit,
}: {
  /** The team page, for a member who may invite; null hides the link. */
  readonly teamHref: string | null;
  readonly onStart: () => void;
  readonly onExit: () => void;
}) {
  const t = useTranslations('counter');
  return (
    <main
      data-counter-screen=""
      className="mx-auto flex min-h-dvh w-full max-w-160 flex-col justify-center gap-6 p-4 md:p-6"
    >
      <div className="flex flex-col gap-2">
        <PageHeader title={t('title')} actionsSlot={false} />
        <p>{t('start.body')}</p>
      </div>
      <div className="flex flex-wrap gap-3 *:flex-1">
        <Button variant="secondary" onClick={onExit}>
          {t('exit')}
        </Button>
        <Button onClick={onStart}>
          <Icon name="bell" />
          {t('start.action')}
        </Button>
      </div>
      <section className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4">
        <h2 className="text-lg font-semibold">{t('guide.title')}</h2>
        <ul className="flex list-disc flex-col gap-2 ps-6">
          {GUIDE.map((step) => (
            <li key={step}>{t(`guide.${step}`)}</li>
          ))}
        </ul>
        {teamHref === null ? null : (
          <p>
            <a
              href={teamHref}
              className="inline-flex min-h-14 items-center font-medium text-link underline underline-offset-2"
            >
              {t('guide.team')}
            </a>
          </p>
        )}
      </section>
    </main>
  );
}
