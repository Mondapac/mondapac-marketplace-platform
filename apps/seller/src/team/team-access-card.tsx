'use client';

import { Banner, Button, Dialog, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { roleLabel } from './role-label.ts';
import { TEAM_ACCESS_PATH, type PendingTeamAccess } from './team-access-types.ts';
import { useFailureMessage, useSingleFlight } from './use-team.ts';

/** Abilities by area, and in each area what a member can see before what they can change. */
function inReadingOrder(keys: readonly string[]): readonly string[] {
  const rank = (key: string) => key.replace(/\.view$/, '.');
  return [...keys].sort((a, b) => (rank(a) < rank(b) ? -1 : 1));
}

/** The list is longer than the screen and its buttons stay in view: show the failure at once. */
function bringIntoView(node: HTMLElement | null) {
  node?.scrollIntoView({ block: 'center' });
}

/**
 * The store owner reads every ability the ready-made roles would gain and confirms once. An ability
 * this panel has no words for (a newer API) hides the card: nobody confirms what they can't read.
 */
export function TeamAccessCard({
  pending,
  csrfToken,
}: {
  readonly pending: PendingTeamAccess;
  readonly csrfToken: string;
}) {
  const t = useTranslations('identity.team.access-update');
  const root = useTranslations();
  const router = useRouter();
  const messageFor = useFailureMessage();
  const flight = useSingleFlight();
  const callGuarded = useGuardedCall();
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  if (pending.roles.some((role) => role.addedKeys.some((key) => !t.has(`ability.${key}`)))) {
    return null;
  }
  // The roles somebody holds come first: those are the people this changes today.
  const roles = [...pending.roles].sort((a, b) => Number(b.members > 0) - Number(a.members > 0));

  function close() {
    if (flight.pending) return;
    setOpen(false);
    setProblem(null);
  }

  async function confirm() {
    await flight.run(async () => {
      setProblem(null);
      const result = await callGuarded(
        'POST',
        TEAM_ACCESS_PATH,
        { revision: pending.revision },
        csrfToken,
      );
      if (isStepUpCancelled(result)) return;
      if (result.ok) {
        setOpen(false);
        toast.success(t('toast'));
        router.refresh();
        return;
      }
      const { failure } = result;
      if (failure.status === 401) {
        router.replace('/session-ended');
        return;
      }
      if (failure.code === 'team-access.changed') {
        setOpen(false);
        toast.error(messageFor(failure));
        router.refresh();
        return;
      }
      setProblem(messageFor(failure));
    });
  }

  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-3 rounded-lg border border-info-border bg-info-banner p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6"
    >
      <div className="min-w-0">
        <h2 id={titleId} className="font-semibold text-fg">
          {t('card.title')}
        </h2>
        <p className="mt-1 text-sm text-fg-secondary">{t('card.body')}</p>
      </div>
      <Button className="w-full shrink-0 sm:w-auto" onClick={() => setOpen(true)}>
        {t('card.action')}
      </Button>
      <Dialog
        open={open}
        size="form"
        title={t('card.title')}
        onClose={close}
        actions={
          <>
            <Button variant="secondary" onClick={close} disabled={flight.pending}>
              {t('dialog.cancel')}
            </Button>
            <Button loading={flight.pending} onClick={() => void confirm()}>
              {t('dialog.confirm')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {problem === null ? null : (
            <div ref={bringIntoView}>
              <Banner tone="critical">{problem}</Banner>
            </div>
          )}
          <p>{t('dialog.intro')}</p>
          {roles.map((role) => (
            <section key={role.roleId} aria-labelledby={`${titleId}-${role.roleId}`}>
              <div className="flex items-baseline justify-between gap-4">
                <h3 id={`${titleId}-${role.roleId}`} className="font-semibold text-fg">
                  {roleLabel(root, { ...role, kind: 'default' })}
                </h3>
                <span className="shrink-0 text-sm text-fg-muted">
                  {t('dialog.members', { count: role.members })}
                </span>
              </div>
              <ul className="mt-1 list-disc ps-5 text-sm">
                {inReadingOrder(role.addedKeys).map((key) => (
                  <li key={key}>{t(`ability.${key}`)}</li>
                ))}
              </ul>
            </section>
          ))}
          <section aria-labelledby={`${titleId}-same`} className="border-t border-line pt-4">
            <h3 id={`${titleId}-same`} className="font-semibold text-fg">
              {t('dialog.unchanged')}
            </h3>
            <ul className="mt-1 list-disc ps-5 text-sm">
              <li>{t('dialog.custom')}</li>
              <li>{t('dialog.owner')}</li>
              <li>{t('dialog.excluded')}</li>
            </ul>
          </section>
          <p className="text-sm">{t('dialog.undo')}</p>
        </div>
      </Dialog>
    </section>
  );
}
