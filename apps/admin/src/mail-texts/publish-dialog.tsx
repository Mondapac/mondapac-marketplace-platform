'use client';

import { Banner, Button, Dialog, RadioGroup, TextAreaField, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { dayAndTime } from '../shared/format.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { Comparison } from './comparison.tsx';
import {
  defaultText,
  isSameText,
  sentText,
  startingText,
  type ChangeKind,
  type EmailText,
  type PublishedAnswer,
} from './text-types.ts';
import { EMAIL_TEXTS_PUBLISH, EMAILS_PATH } from './types.ts';

const MAX_NOTE = 500;

/** Refusals that mean the page shows an email that is not like this any more. */
const OUTDATED = [
  'notifications.conflict',
  'notifications.mail-text-no-draft',
  'notifications.mail-text-unchanged',
  'notifications.mail-text-problems',
  'notifications.mail-text-default-changed',
  'notifications.mail-text-editing-off',
  'notifications.mail-text-not-editable',
  'notifications.mail-text-not-found',
];

/**
 * Puts the saved draft in force: what changes, what becomes of the translations and a note for the history.
 * The API asks for the two-step code, which is good for exactly these words; the draft stays through every
 * refusal.
 */
export function PublishDialog({
  email,
  csrfToken,
  zone,
  onClose,
  onPublished,
  onOutdated,
}: {
  /** With its draft. */
  readonly email: EmailText;
  readonly csrfToken: string;
  readonly zone: string;
  readonly onClose: () => void;
  readonly onPublished: () => Promise<void>;
  /** The email changed since it was read: the page reads it again. */
  readonly onOutdated: (code: string) => Promise<void>;
}) {
  const t = useTranslations('emails.publish');
  const locale = useLocale();
  const guarded = useGuardedCall();
  const [kind, setKind] = useState<ChangeKind>('meaning-changed');
  const [note, setNote] = useState('');
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const busy = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);
  // On a phone the form is longer than the screen.
  const refusal = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (problem !== null) refusal.current?.scrollIntoView?.({ block: 'nearest' });
  }, [problem]);
  const next = startingText(email);
  const isDefault = isSameText(next, defaultText(email.parts));
  const languages = email.translationLanguages;

  async function publish() {
    if (busy.current || email.draft === null) return;
    busy.current = true;
    setPending(true);
    setProblem(null);
    const words = note.trim();
    const result = await guarded<PublishedAnswer>(
      'POST',
      `${EMAILS_PATH}/${email.mail}/publish`,
      {
        state: email.state,
        expectedVersion: email.version,
        changeKind: kind,
        note: words === '' ? null : words,
      },
      csrfToken,
      { actionKey: EMAIL_TEXTS_PUBLISH, subject: email.draft.publishSubject },
    );
    if (result.ok) {
      const { requestNumber } = result.body;
      await onPublished();
      toast.success(
        requestNumber === null ? t('done') : t('done-review', { number: String(requestNumber) }),
      );
    } else if (!isStepUpCancelled(result)) {
      const { status, code, details } = result.failure;
      if (status === 401) return window.location.assign('/session-ended');
      if (OUTDATED.includes(code)) await onOutdated(code);
      else if (code === 'notifications.mail-text-not-a-small-fix') {
        setKind('meaning-changed');
        setProblem(t('error.not-a-small-fix'));
      } else if (code === 'notifications.mail-text-limit') {
        const at =
          details?.retryAt === undefined ? null : dayAndTime(details.retryAt, locale, zone, true);
        setProblem(at === null ? t('error.limit') : t('error.limit-until', at));
      } else if (code === 'access.denied') setProblem(t('error.denied'));
      // No answer: it may be in force all the same. Another try is refused then, and the page shows it.
      else setProblem(t(status === 0 || status >= 500 ? 'error.unknown' : 'error.failed'));
    }
    busy.current = false;
    setPending(false);
  }

  return (
    <Dialog
      open
      size="form"
      title={t(isDefault ? 'title-default' : 'title', { name: email.name })}
      initialFocus={cancel}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button ref={cancel} variant="secondary" disabled={pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button loading={pending} onClick={() => void publish()}>
            {t('confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="m-0">{t(isDefault ? 'body-default' : 'body')}</p>
        <section className="flex flex-col gap-2" aria-label={t('changes')}>
          <h3 className="m-0 text-base font-semibold">{t('changes')}</h3>
          <Comparison
            parts={email.parts}
            first={sentText(email)}
            second={next}
            titles={[t('now'), t('after')]}
          />
        </section>
        {languages === null || languages === 0 ? null : email.attention !== null ? (
          // After a change of the default every publish counts as a changed meaning: nothing to choose.
          <section className="flex flex-col gap-1">
            <h3 className="m-0 text-base font-semibold">
              {t('translations', { count: languages })}
            </h3>
            <p className="m-0">{t('meaning-help')}</p>
          </section>
        ) : (
          <RadioGroup
            legend={t('translations', { count: languages })}
            name="change-kind"
            value={kind}
            disabled={pending}
            options={[
              { value: 'meaning-changed', label: t('meaning'), help: t('meaning-help') },
              { value: 'small-fix', label: t('small-fix'), help: t('small-fix-help') },
            ]}
            onChange={(value) => setKind(value as ChangeKind)}
          />
        )}
        {languages === null ? (
          <p className="m-0 text-sm text-fg-muted">{t('translations-unknown')}</p>
        ) : null}
        <TextAreaField
          label={t('note')}
          optionalLabel={t('optional')}
          help={t('note-help')}
          rows={2}
          maxLength={MAX_NOTE}
          value={note}
          disabled={pending}
          onChange={(event) => setNote(event.target.value)}
        />
        <p className="m-0 text-sm text-fg-muted">{t('code-next')}</p>
        <div ref={refusal}>
          {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        </div>
      </div>
    </Dialog>
  );
}
