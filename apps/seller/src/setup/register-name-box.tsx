'use client';

import { Button } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type Ref } from 'react';
import type { RegisterName } from './types.ts';

/**
 * "Is this your business?" (ADR-0071 decision 3; seller sign-up 2.2): what the official register holds
 * under the number that was just saved. Yes fills the name in; no asks what is different, the number
 * or the name. Nothing is preselected, and the seller can always type the name instead.
 */
export function RegisterNameBox({
  ref,
  shown,
  changed,
  identifierLabel,
  disabled,
  confirming,
  onYes,
  onChangeNumber,
  onNameDiffers,
}: {
  /** The question itself, which takes the focus when the seller has to read it. */
  readonly ref: Ref<HTMLDivElement>;
  readonly shown: RegisterName;
  /** The register answered another name than the one the seller said yes to. */
  readonly changed: boolean;
  readonly identifierLabel: string;
  readonly disabled: boolean;
  readonly confirming: boolean;
  readonly onYes: () => void;
  readonly onChangeNumber: () => void;
  readonly onNameDiffers: () => void;
}) {
  const t = useTranslations('sellers.register-name');
  const labelId = useId();
  const [saidNo, setSaidNo] = useState(false);
  const choices = useRef<HTMLDivElement>(null);
  // The pressed button goes away with the press: the first of the new choices takes the focus.
  const answered = useRef(false);
  useEffect(() => {
    if (answered.current) choices.current?.querySelector('button')?.focus();
  }, [saidNo]);
  const answer = (no: boolean) => {
    answered.current = true;
    setSaidNo(no);
  };
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="group"
      aria-labelledby={labelId}
      className="mt-3 flex flex-col gap-3 rounded-md border border-line bg-subtle p-4"
    >
      <div id={labelId} className="flex flex-col gap-0.5">
        <span className="text-sm text-fg-muted">{t('title')}</span>
        <span className="font-semibold break-words text-fg">
          <bdi>{shown.name}</bdi>
        </span>
        {shown.entityKind === 'individual' ? (
          <span className="text-sm text-fg-muted">{t('individual')}</span>
        ) : null}
        {changed ? <span className="text-sm text-fg">{t('changed')}</span> : null}
        <span className="mt-1 text-fg">{t(saidNo ? 'what-differs' : 'question')}</span>
      </div>
      <div ref={choices} className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {saidNo ? (
          <>
            <Button
              variant="secondary"
              softDisabled={disabled}
              onClick={() => {
                setSaidNo(false);
                answered.current = false;
                onChangeNumber();
              }}
            >
              {t('change-number', { identifierLabel })}
            </Button>
            <Button
              variant="secondary"
              // Its label takes two lines in a narrow column.
              className="h-auto! min-h-(--mp-size-control) py-1.5"
              softDisabled={disabled}
              onClick={onNameDiffers}
            >
              {t('name-differs', { identifierLabel })}
            </Button>
            <Button variant="quiet" softDisabled={disabled} onClick={() => answer(false)}>
              {t('back')}
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="secondary"
              softDisabled={disabled && !confirming}
              loading={confirming}
              onClick={onYes}
            >
              {t('yes')}
            </Button>
            <Button variant="secondary" softDisabled={disabled} onClick={() => answer(true)}>
              {t('no')}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
