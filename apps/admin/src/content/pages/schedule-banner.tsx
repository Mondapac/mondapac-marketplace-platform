'use client';

import { Banner, Button, Dialog, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { instantInZone } from '../../shared/format.ts';
import { cancelSchedulePath, detailRef, type PageDetail } from './page-types.ts';
import { usePageCommand, useProblemText } from './use-page-command.ts';

/**
 * The page's schedule under the editor's header (page editor PR 4.1, design v5 section 8): when
 * the frozen draft goes live and, if set, when the version live now comes back. A draft changed
 * after scheduling is said plainly, since those changes are not part of it. An admin who may
 * publish cancels the schedule, or once it is live its automatic return, after a confirmation.
 */
export function ScheduleBanner({
  page,
  canCancel,
  csrfToken,
}: {
  readonly page: PageDetail;
  readonly canCancel: boolean;
  readonly csrfToken: string;
}) {
  const s = useTranslations('content.pages.schedule');
  const t = useTranslations('content.pages.actions');
  const locale = useLocale();
  const router = useRouter();
  const problemText = useProblemText();
  const command = usePageCommand(csrfToken);
  const [asking, setAsking] = useState(false);
  const schedule = page.schedule ?? null;
  if (schedule === null) return null;
  // With the year: a return can fall in the next year (Reza, PR 2102).
  const at = (iso: string | null) => instantInZone(iso, locale, schedule.timeZone);
  const waiting = schedule.state === 'scheduled';

  async function cancel() {
    const result = await command.run('DELETE', cancelSchedulePath(detailRef(page), schedule!.id));
    if (result === null || !result.ok) return;
    toast.success(waiting ? s('cancelled') : s('return-cancelled'));
    setAsking(false);
    router.refresh();
  }

  return (
    <>
      <Banner tone="info">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <span>
            {waiting
              ? schedule.revertAt === null
                ? s('waiting', { version: schedule.versionNo, when: at(schedule.publishAt) })
                : s('waiting-return', {
                    version: schedule.versionNo,
                    when: at(schedule.publishAt),
                    back: at(schedule.revertAt),
                  })
              : s('live', { back: at(schedule.revertAt) })}
            {waiting && schedule.draftChangedSince ? <> {s('draft-changed')}</> : null}
          </span>
          {canCancel ? (
            <Button
              variant="secondary"
              size="sm"
              className="shrink-0 self-start sm:self-auto"
              onClick={() => {
                command.reset();
                setAsking(true);
              }}
            >
              {waiting ? s('cancel') : s('cancel-return')}
            </Button>
          ) : null}
        </div>
      </Banner>
      {asking ? (
        <Dialog
          open
          title={waiting ? s('cancel-title') : s('cancel-return-title')}
          onClose={() => setAsking(false)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setAsking(false)}>
                {t('cancel')}
              </Button>
              <Button
                variant="destructive-solid"
                loading={command.pending}
                onClick={() => void cancel()}
              >
                {waiting ? s('cancel-confirm') : s('cancel-return-confirm')}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            {command.problem === null ? null : (
              <Banner tone="critical">{problemText(command.problem)}</Banner>
            )}
            <p>{waiting ? s('cancel-body') : s('cancel-return-body')}</p>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}
