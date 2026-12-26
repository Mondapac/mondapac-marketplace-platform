'use client';

import { ActionMenu, Banner, LinkButton } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import {
  AUTOMATIC_EMAILS_HREF,
  AUTOMATIC_EMAILS_VIEW,
} from '../marketing/automatic-emails-types.ts';
import type { ListPagingMode } from '../shared/paged-list/types.ts';
import { ResetEmailsDialog, TestEmailsDialog } from './email-dialogs.tsx';
import { EmailsList, type EmailTask } from './emails-list.tsx';
import { ReturnAllDialog } from './return-all-dialog.tsx';
import { EMAIL_TEXTS_EDIT, EMAIL_TEXTS_PUBLISH, type EmailsAnswer } from './types.ts';

/** Settings › Messages › Emails: the list with its dialogs, and whether edited texts can be published. */
export function EmailsView({
  permissionKeys,
  csrfToken,
  address,
  paging,
  accountId,
  marketId,
  zone,
}: {
  readonly permissionKeys: readonly string[];
  readonly csrfToken: string;
  /** The signed-in admin's own address: where the tests go. */
  readonly address: string;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly zone: string;
}) {
  const t = useTranslations('emails');
  const canEdit = permissionKeys.includes(EMAIL_TEXTS_EDIT);
  const [task, setTask] = useState<EmailTask | null>(null);
  const [isEditingOn, setEditingOn] = useState(true);
  const [isStateKnown, setStateKnown] = useState(true);
  const [isReturning, setReturning] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const onAnswer = useCallback((answer: EmailsAnswer) => {
    setEditingOn(answer.isEditingOn);
    setStateKnown(answer.isTranslationStateKnown);
  }, []);
  const readAgain = () => setRefresh((value) => value + 1);
  const shared = task === null ? null : { task, csrfToken, onClose: () => setTask(null) };

  return (
    <div className="flex flex-col gap-4">
      {isEditingOn ? null : <Banner tone="info">{t('editing-off')}</Banner>}
      {isStateKnown ? null : <Banner tone="attention">{t('translations-unknown')}</Banner>}
      <EmailsList
        paging={paging}
        accountId={accountId}
        marketId={marketId}
        zone={zone}
        csrfToken={csrfToken}
        canEdit={canEdit}
        onTask={setTask}
        onAnswer={onAnswer}
        refreshKey={refresh}
        heading={
          <>
            {permissionKeys.includes(AUTOMATIC_EMAILS_VIEW) ? (
              <LinkButton variant="secondary" href={AUTOMATIC_EMAILS_HREF}>
                {t('automatic')}
              </LinkButton>
            ) : null}
            {/* It works while editing is switched off too: edited texts may still be in force. */}
            {permissionKeys.includes(EMAIL_TEXTS_PUBLISH) ? (
              <ActionMenu
                label={t('more')}
                items={[
                  {
                    id: 'return-all',
                    label: t('return-all.action'),
                    tone: 'critical',
                    onSelect: () => setReturning(true),
                  },
                ]}
              />
            ) : null}
          </>
        }
        dialogs={
          shared === null ? null : shared.task.kind === 'test' ? (
            <TestEmailsDialog {...shared} address={address} zone={zone} />
          ) : (
            <ResetEmailsDialog {...shared} isEditingOn={isEditingOn} onChanged={readAgain} />
          )
        }
      />
      {isReturning ? (
        <ReturnAllDialog
          csrfToken={csrfToken}
          onClose={() => setReturning(false)}
          onReturned={readAgain}
        />
      ) : null}
    </div>
  );
}
