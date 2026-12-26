'use client';

import {
  ActionRow,
  Banner,
  Button,
  CheckboxRow,
  Select,
  TextAreaField,
  type SelectOption,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { CHANGE_PARTS, CHANGE_REASONS, type ChangePart } from './review-types.ts';

const NOTE_MAX = 500;

export interface ChangeToAsk {
  readonly part: ChangePart;
  readonly reason: string;
  readonly note?: string;
}

interface Answer {
  readonly reason: string;
  readonly note: string;
}

/**
 * The business number has one reason, the only one the API takes: any other would tell the seller
 * that somebody else holds the number (ADR-0071 decision 1.4).
 */
const startOf = (part: ChangePart): Answer => ({
  reason: part === 'identifier' ? 'not-confirmed' : '',
  note: '',
});

/**
 * Names what the seller has to change, with a reason and a note for each part. A wrong or missing
 * answer is shown when Send is pressed; the focus then goes to the first of them.
 */
export function AskChangesForm({
  pending,
  disabled,
  notesInvalid,
  problem,
  onSend,
  onCancel,
}: {
  readonly pending: boolean;
  readonly disabled: boolean;
  /** The places of the sent list whose note the API refused. */
  readonly notesInvalid: readonly number[];
  /** Why the last Send failed, shown beside the buttons: the form is long. */
  readonly problem: ReactNode;
  readonly onSend: (changes: readonly ChangeToAsk[]) => void;
  readonly onCancel: () => void;
}) {
  const t = useTranslations('sellers.decision');
  const [answers, setAnswers] = useState<Partial<Record<ChangePart, Answer>>>({});
  // Counts the refused presses of Send: only a press moves the focus, never an answer.
  const [refused, setRefused] = useState(0);
  /** The parts that were incomplete when Send was pressed. */
  const [incomplete, setIncomplete] = useState<ReadonlySet<ChangePart>>(new Set());
  const [none, setNone] = useState(false);
  const [sent, setSent] = useState<readonly (ChangePart | null)[]>([]);
  const form = useRef<HTMLFormElement>(null);
  const noneId = useId();

  const picked = CHANGE_PARTS.filter((part) => answers[part] !== undefined);
  const refusedNotes = new Set(notesInvalid.map((at) => sent[at]));
  const reasonError = (part: ChangePart) => incomplete.has(part) && answers[part]?.reason === '';
  const noteError = (part: ChangePart) => {
    const answer = answers[part];
    if (incomplete.has(part) && answer?.reason === 'other' && answer.note.trim() === '') {
      return t('changes.error.note');
    }
    return refusedNotes.has(part) ? t('changes.error.note-invalid', { max: NOTE_MAX }) : undefined;
  };

  useEffect(() => {
    if (refused === 0 && notesInvalid.length === 0) return;
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [refused, notesInvalid]);

  const change = (part: ChangePart, answer: Answer | undefined) => {
    setAnswers((now) => ({ ...now, [part]: answer }));
    setNone(false);
    // Another reason is a new answer: it is judged when Send is pressed again.
    if (answer?.reason !== answers[part]?.reason) {
      setIncomplete((now) => new Set([...now].filter((one) => one !== part)));
    }
    // An edited answer is no longer the one that was refused.
    setSent((now) => now.map((one) => (one === part ? null : one)));
  };

  function submit(event: FormEvent) {
    event.preventDefault();
    const left = picked.filter((part) => {
      const { reason, note } = answers[part]!;
      return reason === '' || (reason === 'other' && note.trim() === '');
    });
    setIncomplete(new Set(left));
    setNone(picked.length === 0);
    if (picked.length === 0 || left.length > 0) {
      setRefused((count) => count + 1);
      return;
    }
    setSent(picked);
    onSend(
      picked.map((part) => {
        const { reason, note } = answers[part]!;
        return { part, reason, ...(note.trim() === '' ? {} : { note: note.trim() }) };
      }),
    );
  }

  const reasons: readonly SelectOption[] = CHANGE_REASONS.map((value) => ({
    value,
    label: t(`changes.reason.${value}`),
  }));

  return (
    <form
      ref={form}
      className="flex max-w-(--mp-size-form-max) flex-col gap-3"
      onSubmit={submit}
      noValidate
    >
      <h3 className="font-medium">{t('changes.title')}</h3>
      <p className="text-sm text-fg-muted">{t('changes.help')}</p>
      <Banner tone="attention">{t('changes.warning')}</Banner>
      <fieldset className="flex flex-col lg:gap-3" disabled={pending}>
        <legend className="text-sm font-medium text-fg lg:mb-2">{t('changes.parts')}</legend>
        {none ? (
          <p id={noneId} role="alert" className="text-sm text-critical-fg">
            {t('changes.error.none')}
          </p>
        ) : null}
        {CHANGE_PARTS.map((part) => {
          const name = t(`changes.part.${part}`);
          const answer = answers[part];
          return (
            <div key={part} className="flex flex-col gap-2">
              <CheckboxRow
                touch
                label={name}
                checked={answer !== undefined}
                aria-invalid={(none && part === CHANGE_PARTS[0]) || undefined}
                {...(none ? { describedBy: noneId } : {})}
                {...(part === 'timezone' ? { help: t('changes.timezone-help') } : {})}
                onChange={(event) => change(part, event.target.checked ? startOf(part) : undefined)}
              />
              {answer === undefined ? null : (
                <div className="flex flex-col gap-3 pb-3 ps-7">
                  {part === 'identifier' ? (
                    <p className="text-sm text-fg">
                      {t('changes.identifier-line', { text: t('changes.reason-identifier') })}
                    </p>
                  ) : (
                    <Select
                      label={t('changes.reason-label', { part: name })}
                      value={answer.reason}
                      placeholder={t('choose')}
                      options={reasons}
                      error={reasonError(part) ? t('changes.error.reason') : undefined}
                      onChange={(event) => change(part, { ...answer, reason: event.target.value })}
                    />
                  )}
                  <TextAreaField
                    label={t('changes.note', { part: name })}
                    rows={2}
                    maxLength={NOTE_MAX}
                    value={answer.note}
                    counter={t('changes.count', { count: answer.note.length, max: NOTE_MAX })}
                    error={noteError(part)}
                    {...(answer.reason === 'other' ? {} : { optionalLabel: t('changes.optional') })}
                    onChange={(event) => change(part, { ...answer, note: event.target.value })}
                  />
                </div>
              )}
            </div>
          );
        })}
      </fieldset>
      {problem}
      <ActionRow>
        <Button type="submit" loading={pending} disabled={disabled}>
          {t('changes.send')}
        </Button>
        <Button variant="secondary" disabled={pending} onClick={onCancel}>
          {t('cancel')}
        </Button>
      </ActionRow>
    </form>
  );
}
