'use client';

import { Badge, Button, Menu, Select, TextAreaField, TextField, useConfirm } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, type ReactNode } from 'react';
import { listText } from '../shared/intl.ts';
import { SlotText } from './slot-text.tsx';
import {
  MAX_ADDED,
  nextAddedId,
  paragraphsOf,
  slotFaults,
  slotWords,
  type AddedParagraph,
  type EditedText,
  type EmailPart,
  type EmailText,
  type TextProblem,
} from './text-types.ts';

/** The length a phone shows of a subject. */
const PHONE_SUBJECT = 60;
/** How full a part is before its length is worth a line. */
const NEAR_LIMIT = 0.8;

interface Notes {
  readonly problems: readonly TextProblem[];
  readonly warnings: readonly TextProblem[];
}

/** What the checks say, in the words of the panel. */
export function useProblemWords(): (
  problem: TextProblem,
  part?: Pick<EmailPart, 'slotsAllowed' | 'slotsRequired'>,
  text?: string,
) => string {
  const t = useTranslations('emails.editor.problem');
  const locale = useLocale();
  return ({ code }, part, text = '') => {
    if (code === 'part.slots' && part !== undefined) {
      const { missing, unknown } = slotFaults(part, text);
      const named = (slots: readonly string[]) =>
        listText(
          slots.map((slot) => `{${slot}}`),
          locale,
        );
      if (missing.length > 0) {
        return t('details-missing', { count: missing.length, details: named(missing) });
      }
      if (unknown.length > 0) {
        return t('details-unknown', { count: unknown.length, details: named(unknown) });
      }
    }
    const key = code;
    return t.has(key) ? (t as (key: string) => string)(code) : t('other');
  };
}

/** One open text: a line for a subject, a heading or a button, a box for the rest. */
function WordsField({
  part,
  label,
  value,
  limit,
  samples,
  notes,
  headAction,
  onChange,
}: {
  readonly part: Pick<EmailPart, 'id' | 'type' | 'slotsAllowed' | 'slotsRequired'>;
  readonly label: string;
  readonly value: string;
  readonly limit: number;
  readonly samples: EmailText['samples'];
  readonly notes: Notes;
  readonly headAction?: ReactNode;
  readonly onChange: (text: string) => void;
}) {
  const t = useTranslations('emails.editor');
  const wordsOf = useProblemWords();
  const box = useRef<HTMLDivElement>(null);
  const wasFocused = useRef(false);
  const { type, slotsAllowed, slotsRequired } = part;

  function insert(slot: string) {
    const field = box.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      'input, textarea',
    );
    // Before anybody was in the field its caret is nowhere: the detail goes to the end.
    const from = wasFocused.current ? (field?.selectionStart ?? value.length) : value.length;
    const to = wasFocused.current ? (field?.selectionEnd ?? from) : from;
    const before = value.slice(0, from);
    const gap = wasFocused.current || before === '' || before.endsWith(' ') ? '' : ' ';
    const start = `${before}${gap}{${slot}}`;
    onChange(`${start}${value.slice(to)}`);
    // After the menu has given its button the focus back.
    setTimeout(() => {
      field?.focus();
      field?.setSelectionRange(start.length, start.length);
    }, 0);
  }

  const own = (list: readonly TextProblem[]) => list.filter(({ part: id }) => id === part.id);
  const errors = [...new Set(own(notes.problems).map((each) => wordsOf(each, part, value)))];
  const warnings = [...new Set(own(notes.warnings).map((each) => wordsOf(each)))];
  const isSubject = type === 'subject';
  const lines = [
    isSubject
      ? t('length-subject', { count: value.length, max: limit, phone: PHONE_SUBJECT })
      : value.length >= limit * NEAR_LIMIT
        ? t('length', { count: value.length, max: limit })
        : null,
    type === 'button' ? t('button-link') : null,
    slotsRequired.length === 0
      ? null
      : t('keeps', {
          count: slotsRequired.length,
          details: slotsRequired.map((slot) => `{${slot}}`).join(', '),
        }),
  ].filter((line) => line !== null);
  const help =
    lines.length + warnings.length === 0 ? null : (
      <span className="flex flex-col gap-1">
        {lines.map((line) => (
          <span key={line}>{line}</span>
        ))}
        {warnings.map((warning) => (
          <span key={warning} className="text-attention-fg">
            {t('warning', { warning })}
          </span>
        ))}
      </span>
    );
  const shared = {
    label,
    value,
    error: errors.length === 0 ? undefined : errors.join(' '),
    onFocus: () => {
      wasFocused.current = true;
    },
    headAction: (
      <span className="flex flex-wrap items-center justify-end gap-2">
        {slotsAllowed.length === 0 ? null : (
          <Menu
            label={t('insert-into', { part: label })}
            text={t('insert')}
            width="wide"
            items={slotsAllowed.map((slot) => ({
              id: slot,
              label: slotWords(slot),
              help: t('sample', { value: samples[slot] ?? '' }),
              onSelect: () => insert(slot),
            }))}
          />
        )}
        {headAction}
      </span>
    ),
  };
  const isLine = isSubject || type === 'heading' || type === 'button';
  return (
    <div ref={box}>
      {isLine ? (
        <TextField
          {...shared}
          help={help}
          autoComplete="off"
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <TextAreaField
          {...shared}
          counter={help}
          className="field-sizing-content max-h-80 min-h-20"
          // For a browser that does not size a box by its words.
          rows={Math.min(8, Math.max(2, Math.ceil(value.length / 60)))}
          // A part is one paragraph: a line break becomes a space.
          onChange={(event) => onChange(event.target.value.replace(/\s*[\r\n]+\s*/gu, ' '))}
        />
      )}
    </div>
  );
}

/** Words nobody changes here, with the reason where the rest may be changed. */
function FixedPart({
  part: { name, type, text, lock, value },
  words,
  says,
}: {
  readonly part: EmailPart;
  readonly words: string;
  readonly says: boolean;
}) {
  const t = useTranslations('emails.editor');
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
        <bdi>{name}</bdi>
        {says && lock !== null ? <Badge tone="neutral">{t('locked')}</Badge> : null}
      </div>
      <p className="m-0 rounded-md border border-line bg-subtle px-3 py-2">
        <SlotText text={lock === null ? words : text} />
        {value === null ? null : (
          <>
            {type === 'button' ? ' ' : ': '}
            <span className="text-fg-muted">
              [{type === 'button' ? t('link') : slotWords(value)}]
            </span>
          </>
        )}
      </p>
      {says && lock !== null ? (
        <p className="m-0 text-sm text-fg-muted">{t(`lock.${lock}`)}</p>
      ) : null}
    </div>
  );
}

/**
 * Every part of the email in its order: the open ones as fields, the locked ones as words. Parts that make one
 * paragraph stand together, so that open words are read with the locked ones beside them.
 */
export function EmailFields({
  email,
  text,
  canEdit,
  notes,
  onChange,
}: {
  readonly email: EmailText;
  readonly text: EditedText;
  readonly canEdit: boolean;
  readonly notes: Notes;
  readonly onChange: (change: (text: EditedText) => EditedText) => void;
}) {
  const t = useTranslations('emails.editor');
  const wordsOf = useProblemWords();
  const { ask, dialog } = useConfirm();
  const { parts, samples, limits } = email;
  const root = useRef<HTMLDivElement>(null);
  /** The part that a step made or left behind: the focus goes there, also when it is far from the button. */
  const next = useRef<string | null>(null);
  const goTo = (id: string) => {
    next.current = id;
  };
  // Once the changed parts stand on the page, and after the menu or the dialog has given the focus back.
  useEffect(() => {
    if (next.current === null) return;
    const place = `[data-part="${next.current}"]`;
    next.current = null;
    setTimeout(() => {
      const part = root.current?.querySelector(place);
      const target =
        part?.querySelector<HTMLElement>('input, textarea') ??
        part?.querySelector<HTMLElement>('button');
      target?.focus();
      target?.scrollIntoView?.({ block: 'nearest' });
    }, 0);
  }, [text]);
  /** The words of a paragraph that was left out, for Put back. */
  const leftOut = useRef<Record<string, string>>({});
  const places = parts.filter(({ takesParagraphAfter }) => takesParagraphAfter);
  const nextId = nextAddedId(text);

  const write = (id: string, words: string) =>
    onChange((now) => ({ ...now, texts: { ...now.texts, [id]: words } }));
  const setAdded = (id: string, change: Partial<AddedParagraph> | null) =>
    onChange((now) => ({
      ...now,
      added: now.added.flatMap((paragraph) =>
        paragraph.id !== id ? [paragraph] : change === null ? [] : [{ ...paragraph, ...change }],
      ),
    }));

  function askLeaveOut({ id, name }: EmailPart) {
    ask({
      title: t('remove-title', { part: name }),
      body: t('remove-body'),
      confirmLabel: t('remove'),
      cancelLabel: t('cancel'),
      onConfirm: () => {
        onChange((now) => {
          const { [id]: words, ...texts } = now.texts;
          if (words !== undefined) leftOut.current[id] = words;
          return { ...now, texts, removed: [...now.removed, id] };
        });
        goTo(id);
      },
    });
  }
  const putBack = ({ id, text: words }: EmailPart) => {
    onChange((now) => ({
      ...now,
      texts: { ...now.texts, [id]: leftOut.current[id] ?? words },
      removed: now.removed.filter((each) => each !== id),
    }));
    goTo(id);
  };

  const added = (after: string) =>
    text.added
      .filter((paragraph) => paragraph.after === after)
      .map((paragraph) => addedField(paragraph));

  function addedField({ id, after, text: words }: AddedParagraph) {
    const label = t('added', { number: Number(id.slice(-1)) });
    if (!canEdit) {
      return (
        <div key={id} className="flex min-w-0 flex-col gap-1.5">
          <span className="text-sm font-medium">{label}</span>
          <p className="m-0 rounded-md border border-line bg-subtle px-3 py-2">
            <SlotText text={words} />
          </p>
        </div>
      );
    }
    // The place is wrong, not the words.
    const isPlace = ({ code, part }: TextProblem) => code === 'paragraph.misplaced' && part === id;
    const misplaced = notes.problems.find(isPlace);
    const options = places.map((place) => ({
      value: place.id,
      label: t('after', { part: place.name }),
    }));
    return (
      <div
        key={id}
        data-part={id}
        className="flex min-w-0 flex-col gap-3 rounded-md border border-line p-3"
      >
        <WordsField
          part={{ id, type: 'paragraph', slotsAllowed: [], slotsRequired: [] }}
          label={label}
          value={words}
          limit={limits.part}
          samples={samples}
          notes={{ ...notes, problems: notes.problems.filter((each) => !isPlace(each)) }}
          onChange={(value) => setAdded(id, { text: value })}
          headAction={
            <Button
              variant="destructive"
              size="sm"
              aria-label={t('remove-named', { part: label })}
              onClick={() =>
                ask({
                  title: t('remove-title', { part: label }),
                  body: t('remove-added-body'),
                  confirmLabel: t('remove'),
                  cancelLabel: t('cancel'),
                  onConfirm: () => {
                    setAdded(id, null);
                    goTo('add');
                  },
                })
              }
            >
              {t('remove')}
            </Button>
          }
        />
        <Select
          label={t('place')}
          value={options.some(({ value }) => value === after) ? after : ''}
          placeholder={t('place-choose')}
          error={misplaced === undefined ? undefined : wordsOf(misplaced)}
          options={options}
          onChange={(event) => setAdded(id, { after: event.target.value })}
        />
      </div>
    );
  }

  function field(part: EmailPart) {
    if (text.removed.includes(part.id)) {
      return (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed border-line px-3 py-2">
          <span className="text-sm text-fg-muted">{t('left-out', { part: part.name })}</span>
          {canEdit ? (
            <Button
              variant="secondary"
              size="sm"
              aria-label={t('put-back-named', { part: part.name })}
              onClick={() => putBack(part)}
            >
              {t('put-back')}
            </Button>
          ) : null}
        </div>
      );
    }
    const words = text.texts[part.id] ?? part.text;
    if (!canEdit || part.lock !== null) {
      return <FixedPart part={part} words={words} says={canEdit} />;
    }
    return (
      <WordsField
        part={part}
        label={part.name}
        value={words}
        limit={part.type === 'subject' ? limits.subject : limits.part}
        samples={samples}
        notes={notes}
        onChange={(value) => write(part.id, value)}
        headAction={
          part.isRemovable ? (
            <Button
              variant="destructive"
              size="sm"
              aria-label={t('remove-named', { part: part.name })}
              onClick={() => askLeaveOut(part)}
            >
              {t('remove')}
            </Button>
          ) : null
        }
      />
    );
  }

  /** Added paragraphs whose place is gone from the email. */
  const lost = text.added.filter(({ after }) => parts.every(({ id }) => id !== after));
  return (
    <div ref={root} className="flex min-w-0 flex-col gap-5">
      {paragraphsOf(parts).map((group) => (
        <div key={group[0]?.id} className="flex min-w-0 flex-col gap-5">
          {group.length === 1 ? (
            group.map((part) => (
              <div key={part.id} data-part={part.id}>
                {field(part)}
              </div>
            ))
          ) : (
            <div
              role="group"
              aria-label={t('one-paragraph')}
              className="flex min-w-0 flex-col gap-4 border-s-2 border-line ps-4"
            >
              <p className="m-0 text-sm text-fg-muted">{t('one-paragraph')}</p>
              {group.map((part) => (
                <div key={part.id} data-part={part.id}>
                  {field(part)}
                </div>
              ))}
            </div>
          )}
          {group.flatMap(({ id }) => added(id))}
        </div>
      ))}
      {lost.map((paragraph) => addedField(paragraph))}
      {!canEdit || places.length === 0 ? null : (
        <div data-part="add" className="flex flex-wrap items-center gap-3">
          {nextId === null ? null : (
            <Menu
              label={t('add')}
              text={t('add')}
              align="start"
              width="wide"
              items={places.map(({ id, name }) => ({
                id,
                label: t('after', { part: name }),
                onSelect: () => {
                  onChange((now) => ({
                    ...now,
                    added: [...now.added, { id: nextId, after: id, text: '' }],
                  }));
                  goTo(nextId);
                },
              }))}
            />
          )}
          <span className="text-sm text-fg-muted">
            {t('added-count', { count: text.added.length, max: MAX_ADDED })}
          </span>
        </div>
      )}
      {dialog}
    </div>
  );
}
