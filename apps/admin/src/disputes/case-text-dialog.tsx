'use client';

import { Button, Dialog, TextAreaField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ApiResult } from '../api/client.ts';
import { numberFormat } from '../shared/intl.ts';
import { TEXT_MAX } from './case-types.ts';

/**
 * The dialog that writes a text on a dispute case: an internal note, or what a seller answered. The
 * text cannot be changed or removed later, so the field says so, and a failed save keeps it.
 */
export function CaseTextDialog({
  open,
  title,
  intro,
  label,
  help,
  saveLabel,
  save,
  onClose,
  onSaved,
}: {
  readonly open: boolean;
  readonly title: string;
  /** What the text is about (the store and its order). */
  readonly intro?: ReactNode;
  readonly label: string;
  readonly help: string;
  readonly saveLabel: string;
  readonly save: (body: string) => Promise<ApiResult<unknown>>;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}) {
  const t = useTranslations('disputes.text');
  const locale = useLocale();
  const [body, setBody] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  useEffect(() => {
    if (open) {
      setBody('');
      setFieldError(null);
      setError(null);
    }
  }, [open]);

  async function submit() {
    if (busy.current) return;
    const text = body.trim();
    if (text === '') {
      setFieldError(t('error.required'));
      return;
    }
    busy.current = true;
    setPending(true);
    setFieldError(null);
    setError(null);
    const result = await save(text);
    busy.current = false;
    setPending(false);
    if (result.ok) {
      onSaved();
      return;
    }
    const { status, code } = result.failure;
    if (status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    if (code === 'validation.failed') setFieldError(t('error.invalid'));
    else if (code === 'commission-payouts.customer-erased') setError(t('error.erased'));
    else if (code === 'commission-payouts.dispute.closed') setError(t('error.closed'));
    else setError(t(status === 403 ? 'error.denied' : 'error.unavailable'));
  }

  const close = () => {
    if (!pending) onClose();
  };
  const count = (value: number) => numberFormat(locale, {}).format(value);
  return (
    <Dialog
      open={open}
      title={title}
      onClose={close}
      size="form"
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={close}>
            {t('cancel')}
          </Button>
          <Button loading={pending} onClick={() => void submit()}>
            {saveLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {intro === undefined ? null : <p className="wrap-anywhere">{intro}</p>}
        <TextAreaField
          label={label}
          help={help}
          value={body}
          maxLength={TEXT_MAX}
          rows={6}
          counter={t('counter', { used: count(body.length), max: count(TEXT_MAX) })}
          error={fieldError ?? undefined}
          onChange={(event) => setBody(event.target.value)}
        />
        {error === null ? null : (
          <p role="alert" className="text-sm text-critical-fg">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
