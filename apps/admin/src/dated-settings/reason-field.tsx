import { TextAreaField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { reasonProblem } from '../tax/rates.ts';
import { REASON_MAX, REASON_MIN } from '../tax/types.ts';

/** Moves to the first field at fault after each try. */
export function useFirstProblem(tries: number) {
  const form = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (tries > 0) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [tries]);
  return form;
}

/** The reason of a dated change: too short is said after a try, too long at once. */
export function ReasonField({
  value,
  tried,
  help,
  onChange,
}: {
  readonly value: string;
  readonly tried: boolean;
  readonly help: string;
  readonly onChange: (value: string) => void;
}) {
  const t = useTranslations('tax.decision');
  const wrong = reasonProblem(value);
  return (
    <TextAreaField
      label={t('reason')}
      help={help}
      rows={3}
      value={value}
      required
      autoComplete="off"
      error={
        wrong === 'long' || (tried && wrong !== null)
          ? t(`reason-${wrong}`, { min: REASON_MIN, max: REASON_MAX })
          : undefined
      }
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
