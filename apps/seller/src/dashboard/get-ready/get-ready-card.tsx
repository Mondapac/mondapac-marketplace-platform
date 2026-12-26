'use client';

import { Button, formatCount, LinkButton } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { StepItem } from '../../shared/step-item.tsx';
import {
  choiceText,
  GET_READY_COOKIE,
  type GetReady,
  type GetReadyChoice,
  type GetReadyStep,
} from './types.ts';

const TITLE_ID = 'dash-get-ready';

function save(sellerId: string, choice: GetReadyChoice) {
  const secure = window.location.protocol === 'https:' ? '; secure' : '';
  document.cookie = `${GET_READY_COOKIE}=${choiceText(sellerId, choice)}; path=/; max-age=31536000; samesite=lax${secure}`;
}

/** The pickup step is done by the owner's own word; every other step by what its read says. */
const withChoice = (step: GetReadyStep, choice: GetReadyChoice): GetReadyStep =>
  step.id === 'pickup' && step.state === 'todo' && choice.addressChecked
    ? { id: 'pickup', state: 'done', text: 'done' }
    : step;

function StepRow({
  step,
  index,
  next,
  address,
  supportEmail,
  onAddressChecked,
}: {
  readonly step: GetReadyStep;
  readonly index: number;
  /** The first thing to do: the card's one main button. */
  readonly next: boolean;
  readonly address: string | null;
  readonly supportEmail: string;
  readonly onAddressChecked: () => void;
}) {
  const t = useTranslations('dashboard.get-ready');
  const locale = useLocale();
  const title = useRef<HTMLHeadingElement>(null);
  const variant = next ? 'primary' : 'secondary';
  const pickup = step.id === 'pickup';
  const titleId = `${TITLE_ID}-${step.id}`;
  return (
    <StepItem
      id={step.id}
      titleId={titleId}
      titleRef={title}
      state={step.state}
      stateLabel={t(`state.${step.state}`)}
      index={index}
      locale={locale}
      title={t(`${step.id}.title`)}
      text={
        step.state === 'unknown'
          ? t('unknown')
          : t(`${step.id}.${step.text}`, { count: step.count ?? 0 })
      }
      details={
        <>
          {pickup && address !== null ? (
            <address className="whitespace-pre-line break-words text-sm not-italic text-fg">
              <bdi>{address}</bdi>
            </address>
          ) : null}
          {pickup && step.state === 'todo' && supportEmail !== '' ? (
            <p className="text-sm text-fg-muted">
              {t.rich('pickup.wrong', {
                link: (chunks) => (
                  <a
                    className="inline-flex min-h-11 items-center font-medium text-link underline lg:min-h-0"
                    href={`mailto:${supportEmail}?subject=${encodeURIComponent(t('pickup.subject'))}`}
                  >
                    {chunks}
                  </a>
                ),
              })}
            </p>
          ) : null}
        </>
      }
    >
      {step.action === undefined ? null : (
        <LinkButton
          variant={variant}
          aria-describedby={titleId}
          href={step.action.href}
          className="w-full shrink-0 sm:w-auto"
        >
          {t(`action.${step.action.label}`)}
        </LinkButton>
      )}
      {pickup && step.state === 'todo' ? (
        <Button
          variant={variant}
          aria-describedby={titleId}
          className="w-full shrink-0 sm:w-auto"
          onClick={() => {
            onAddressChecked();
            // The button goes away with the answer: keep the keyboard on its step.
            title.current?.focus();
          }}
        >
          {t('pickup.confirm')}
        </Button>
      ) : null}
    </StepItem>
  );
}

/**
 * "Get ready to sell" (seller sign-up PR 3.3): the Seller Owner's steps until the first product is
 * live. It says what the payout and stock notices would, so those (`children`) show only while it is
 * hidden. Hidden, it stays as one line with its progress and Show, so hiding can always be undone.
 */
export function GetReadyCard({
  ready,
  initial,
  children,
}: {
  readonly ready: GetReady;
  readonly initial: GetReadyChoice;
  readonly children?: ReactNode;
}) {
  const t = useTranslations('dashboard.get-ready');
  const locale = useLocale();
  const [choice, setChoice] = useState(initial);
  const toggle = useRef<HTMLButtonElement>(null);
  const toggled = useRef(false);

  function choose(next: GetReadyChoice) {
    setChoice(next);
    save(ready.sellerId, next);
  }
  // Hide and Show are two buttons in two layouts: the focus follows from one to the other.
  useEffect(() => {
    if (toggled.current) toggle.current?.focus();
    toggled.current = false;
  }, [choice.hidden]);
  function setHidden(hidden: boolean) {
    toggled.current = true;
    choose({ ...choice, hidden });
  }

  const steps = ready.steps.map((step) => withChoice(step, choice));
  const done = steps.filter((step) => step.state === 'done').length;
  const progress = t('progress', {
    done: formatCount(done, false, locale),
    total: formatCount(steps.length, false, locale),
  });
  const next = steps.findIndex((step) => step.state === 'todo');
  const heading = (
    <div className="min-w-0">
      <h2 id={TITLE_ID} className="break-words text-lg font-semibold text-fg">
        {t('title')}
      </h2>
      <p role="status" className="text-sm text-fg-muted">
        {progress}
      </p>
    </div>
  );

  if (choice.hidden) {
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <section
          aria-labelledby={TITLE_ID}
          className="flex items-center justify-between gap-4 rounded-lg border border-line bg-surface px-4 py-3"
        >
          {heading}
          <Button
            ref={toggle}
            variant="secondary"
            aria-describedby={TITLE_ID}
            onClick={() => setHidden(false)}
          >
            {t('show')}
          </Button>
        </section>
        {children}
      </div>
    );
  }
  return (
    <section
      aria-labelledby={TITLE_ID}
      className="flex min-w-0 flex-col gap-4 rounded-lg border border-line bg-surface p-4"
    >
      <div className="flex items-start justify-between gap-4">
        {heading}
        <Button
          ref={toggle}
          variant="secondary"
          aria-describedby={TITLE_ID}
          onClick={() => setHidden(true)}
        >
          {t('hide')}
        </Button>
      </div>
      <div aria-hidden="true" className="flex gap-1">
        {steps.map((step) => (
          <span
            key={step.id}
            className={`h-1.5 flex-1 rounded-full ${step.state === 'done' ? 'bg-success-fg' : 'bg-line-control'}`}
          />
        ))}
      </div>
      <p className="text-sm text-fg-secondary">{t(done === steps.length ? 'all-done' : 'intro')}</p>
      <ol className="flex flex-col divide-y divide-line-row">
        {steps.map((step, index) => (
          <StepRow
            key={step.id}
            step={step}
            index={index}
            next={index === next}
            address={ready.address}
            supportEmail={ready.supportEmail}
            onAddressChecked={() => choose({ ...choice, addressChecked: true })}
          />
        ))}
      </ol>
    </section>
  );
}
