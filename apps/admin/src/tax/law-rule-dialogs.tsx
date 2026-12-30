'use client';

import {
  Banner,
  Button,
  Dialog,
  RadioGroup,
  Select,
  TextAreaField,
  TextField,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useInstant } from '../shared/panel-zone.tsx';
import { isOutdated } from './errors.ts';
import { wordsOf, inputText, kindOf, monthName, typedValue, useRuleWords } from './law-rules.ts';
import {
  LAW_RULE_CANCEL_ACTION,
  LAW_RULE_HOLD_ACTION,
  LAW_RULE_HOLDS_PATH,
  LAW_RULE_PROPOSALS_PATH,
  LAW_RULE_SCHEDULE_ACTION,
  LAW_RULE_VERSIONS_PATH,
  LAW_RULES_PREVIEW_PATH,
  type LawRule,
  type LawRulePreview,
  type LawRules,
  type LawRuleVersion,
} from './law-rules-types.ts';
import { waitsForCount } from './buying-gate-impact.tsx';
import { LawRuleReview, useDayText } from './law-rule-review.tsx';
import { firstStartDay, placeOf, reasonProblem, startInMarket } from './rates.ts';
import { REASON_MAX, REASON_MIN } from './types.ts';
import { useTaxCall } from './use-tax-call.ts';

/** Brings what just appeared into view, on a phone too. */
const scrollTo = (element: HTMLElement | null) => element?.scrollIntoView?.({ block: 'nearest' });

/** Moves to the first field at fault after each try. */
function useFirstProblem(tries: number) {
  const form = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (tries > 0) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [tries]);
  return form;
}

function ReasonField({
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

/**
 * Changes a rule in two steps: the new values and their start, then what that does, a reason and a
 * two-step code that works for exactly this change. The server works out the notice a change needs. A
 * refusal, a wrong code or the way back keeps everything typed.
 */
export function LawRuleChangeDialog({
  page,
  rule,
  csrfToken,
  onClose,
  onReload,
}: {
  readonly page: LawRules;
  readonly rule: LawRule;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onReload: () => Promise<boolean>;
}) {
  const t = useTranslations('law-rules');
  const errors = useTranslations('tax.error');
  const locale = useLocale();
  const dayText = useDayText();
  const { currency, timeZone, secondAdminRequired: propose } = page;
  const { valueText, fieldName } = useRuleWords(currency);
  const { send, pending, problem, clear } = useTaxCall(csrfToken);
  const last = page.versions.find(({ id }) => id === rule.lastId);
  const from = last === undefined ? rule.inForce.values : last.values;
  const [typed, setTyped] = useState(() =>
    rule.fields.map(({ name }) => (from === null ? '' : inputText(name, from[name]!, currency))),
  );
  const [startsNow, setStartsNow] = useState(false);
  const [day, setDay] = useState('');
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<LawRulePreview | null>(null);
  const [counted, setCounted] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [confirms, setConfirms] = useState(0);
  const form = useFirstProblem(preview === null ? tries : confirms);
  const top = useRef<HTMLDivElement>(null);
  // The second step takes the place of the first: a screen reader starts at what changes.
  useEffect(() => {
    if (preview !== null) top.current?.focus();
  }, [preview]);

  const tried = tries > 0;
  const firstDay = firstStartDay(page.now, timeZone);
  const values = typed.map((text, i) => typedValue(rule.fields[i]!, text, currency));
  const name = t(`rule.${rule.rule}.name`);
  const outdated = isOutdated(problem);
  /** One proposal of a rule at a time. */
  const waits = propose && page.proposals.some((proposal) => proposal.rule === rule.rule);

  const problemOf = (i: number): string | undefined => {
    const field = rule.fields[i]!;
    const value = values[i]!;
    if (value === null) {
      if ('options' in field) return t('option-required');
      const kind = kindOf(field.name);
      return kind === 'month' || kind === 'time'
        ? t(`${kind}-required`)
        : t('value-invalid', {
            min: valueText(field.name, field.min),
            max: valueText(field.name, field.max),
          });
    }
    // What the server refuses about a value beside the one before it.
    const before = values[i - 1];
    if (before === null || before === undefined) return undefined;
    const name = fieldName(wordsOf(rule, rule.fields[i - 1]!.name));
    if (field.name === 'buyerDetailsMinor' && value < before) return t('value-order', { name });
    if (field.name === 'minDaysAtPrice' && value > before) return t('value-above', { name });
    if (field.name === 'quietUntil' && value === before) return t('time-same', { name });
    return undefined;
  };
  const same = from !== null && rule.fields.every((field, i) => values[i] === from[field.name]);
  const dayProblem =
    startsNow || day >= firstDay ? undefined : t(day === '' ? 'day-required' : 'day-past');
  const changeFrom = (start: { readonly startsNow: boolean; readonly startsOn: string }) => ({
    rule: rule.rule,
    values: Object.fromEntries(rule.fields.map((field, i) => [field.name, values[i]])),
    followsId: rule.lastId,
    ...(start.startsNow ? { startsNow: true } : { startsNow: false, startsOn: start.startsOn }),
  });

  async function check(start = { startsNow, startsOn: day }) {
    setTries((n) => n + 1);
    if (rule.fields.some((_, i) => problemOf(i) !== undefined) || same) return;
    if (!start.startsNow && start.startsOn < firstDay) return;
    const shown = await send<LawRulePreview>('POST', LAW_RULES_PREVIEW_PATH, changeFrom(start));
    if (shown !== null) setPreview(shown);
  }

  /** The first day the change may start on, checked at once: the code is for that start. */
  function pickEarliest(earliest: string) {
    setStartsNow(false);
    setDay(earliest);
    void check({ startsNow: false, startsOn: earliest });
  }

  async function confirm(shown: LawRulePreview) {
    setConfirms((n) => n + 1);
    if (reasonProblem(reason) !== null) return;
    const change = { ...changeFrom({ startsNow, startsOn: day }), reason: reason.trim() };
    const done = propose
      ? await send('POST', LAW_RULE_PROPOSALS_PATH, { kind: 'schedule', ...change })
      : await send('POST', LAW_RULE_VERSIONS_PATH, change, {
          actionKey: LAW_RULE_SCHEDULE_ACTION,
          subject: shown.subject,
        });
    if (done === null) return;
    onClose();
    if (propose) toast.success(t('waiting.sent', { name }));
    else toast.success(t(shown.startsAt === null ? 'done-now' : 'done-scheduled', { name }));
    await onReload();
  }

  const reload = (
    <Button onClick={() => void onReload().then((read) => read && onClose())}>{t('reload')}</Button>
  );
  const refusal = problem === null ? null : <Banner tone="critical">{errors(problem)}</Banner>;
  const leave = () => {
    if (!pending) onClose();
  };

  if (preview === null) {
    return (
      <Dialog
        open
        size="form"
        title={t('change.title', { name })}
        onClose={leave}
        actions={
          <>
            <Button variant="secondary" disabled={pending} onClick={onClose}>
              {t('close')}
            </Button>
            {outdated ? (
              reload
            ) : waits ? null : (
              <Button loading={pending} onClick={() => void check()}>
                {t('change.check')}
              </Button>
            )}
          </>
        }
      >
        <div ref={form} className="flex flex-col gap-4">
          {refusal}
          {waits ? <Banner tone="attention">{t('change.waits')}</Banner> : null}
          {!waits && last?.state === 'scheduled' ? (
            <Banner tone="info">
              {t('change.follows', { at: startInMarket(last.startsAt, locale, timeZone) })}
            </Banner>
          ) : null}
          {tried && same ? (
            <div ref={scrollTo}>
              <Banner tone="attention">{t('change.same')}</Banner>
            </div>
          ) : null}
          {waits ? null : (
            <>
              {rule.fields.map((field, i) => {
                const shared = {
                  label: t(`field.${wordsOf(rule, field.name)}.label`, { currency }),
                  help: t(`field.${wordsOf(rule, field.name)}.help`, { place: placeOf(timeZone) }),
                  value: typed[i]!,
                  error: tried ? problemOf(i) : undefined,
                  onChange: (event: { readonly target: { readonly value: string } }) =>
                    setTyped((all) =>
                      all.map((text, at) => (at === i ? event.target.value : text)),
                    ),
                };
                if ('options' in field) {
                  return (
                    <RadioGroup
                      key={field.name}
                      name={field.name}
                      legend={shared.label}
                      value={shared.value}
                      error={shared.error}
                      note={shared.help}
                      options={field.options.map((option) => ({
                        value: option,
                        label: valueText(field.name, option),
                        help: t(`field.${field.name}.option-help.${option}`),
                      }))}
                      onChange={(value) => shared.onChange({ target: { value } })}
                    />
                  );
                }
                return kindOf(field.name) === 'month' ? (
                  <Select
                    key={field.name}
                    {...shared}
                    {...(from === null ? { placeholder: t('month-required') } : {})}
                    options={Array.from({ length: 12 }, (_, month) => ({
                      value: String(month + 1),
                      label: monthName(month + 1, locale),
                    }))}
                  />
                ) : (
                  <TextField
                    key={field.name}
                    {...shared}
                    {...(kindOf(field.name) === 'time'
                      ? { type: 'time' }
                      : { inputMode: kindOf(field.name) === 'amount' ? 'decimal' : 'numeric' })}
                    autoComplete="off"
                    dir="ltr"
                  />
                );
              })}
              <RadioGroup
                legend={t('change.start')}
                name="law-rule-start"
                value={startsNow ? 'now' : 'day'}
                options={[
                  { value: 'day', label: t('change.start-day') },
                  { value: 'now', label: t('change.start-now') },
                ]}
                onChange={(value) => setStartsNow(value === 'now')}
              />
              {startsNow ? null : (
                <TextField
                  type="date"
                  label={t('change.day')}
                  help={t('change.day-help', { place: placeOf(timeZone) })}
                  min={firstDay}
                  value={day}
                  error={tried ? dayProblem : undefined}
                  onChange={(event) => setDay(event.target.value)}
                />
              )}
            </>
          )}
        </div>
      </Dialog>
    );
  }

  const { startsAt, tooEarly, earliestDay } = preview;
  const back = () => {
    setPreview(null);
    setCounted(null);
    setTries(0);
    clear();
  };
  return (
    <Dialog
      open
      size="form"
      title={t('review.title', { name })}
      onClose={leave}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={back}>
            {t('review.back')}
          </Button>
          {outdated ? (
            reload
          ) : tooEarly ? (
            <Button loading={pending} onClick={() => pickEarliest(earliestDay)}>
              {t('review.use-earliest', { day: dayText(earliestDay) })}
            </Button>
          ) : (
            <Button
              loading={pending}
              disabled={waitsForCount(preview, counted)}
              onClick={() => void confirm(preview)}
            >
              {t(
                propose
                  ? 'waiting.send'
                  : startsAt === null
                    ? 'review.confirm-now'
                    : 'review.confirm',
              )}
            </Button>
          )}
        </>
      }
    >
      <div ref={form} className="flex flex-col gap-4">
        <div ref={top} tabIndex={-1} className="sr-only">
          {t('review.title', { name })}
        </div>
        {refusal}
        <LawRuleReview
          page={page}
          rule={rule}
          preview={preview}
          by={propose ? 'proposer' : 'admin'}
          onCounted={setCounted}
        />
        {tooEarly ? null : (
          <>
            <ReasonField
              value={reason}
              tried={confirms > 0}
              help={t('review.reason-help')}
              onChange={setReason}
            />
            <p className="m-0 text-sm text-fg-muted">
              {t(propose ? 'waiting.note' : 'review.code-note')}
            </p>
          </>
        )}
      </div>
    </Dialog>
  );
}

/** Cancels a change before its start, with a reason and a two-step code given for this one. */
export function LawRuleCancelDialog({
  page,
  version,
  csrfToken,
  onClose,
  onReload,
}: {
  readonly page: LawRules;
  readonly version: LawRuleVersion;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onReload: () => Promise<boolean>;
}) {
  const t = useTranslations('law-rules');
  const errors = useTranslations('tax.error');
  const locale = useLocale();
  const { lines } = useRuleWords(page.currency);
  const { send, pending, problem } = useTaxCall(csrfToken);
  const [reason, setReason] = useState('');
  const [tries, setTries] = useState(0);
  const form = useFirstProblem(tries);
  const name = t(`rule.${version.rule}.name`);
  const fields = page.rules.find(({ rule }) => rule === version.rule)?.fields ?? [];
  const propose = page.secondAdminRequired && version.cancelNeedsSecond;

  async function confirm() {
    setTries((n) => n + 1);
    if (reasonProblem(reason) !== null) return;
    const why = { reason: reason.trim() };
    const done = propose
      ? await send('POST', LAW_RULE_PROPOSALS_PATH, {
          ...{ kind: 'cancel', versionId: version.id },
          ...why,
        })
      : await send(
          'POST',
          `${LAW_RULE_VERSIONS_PATH}/${encodeURIComponent(version.id)}/cancel`,
          why,
          { actionKey: LAW_RULE_CANCEL_ACTION, subject: version.id },
        );
    if (done === null) return;
    onClose();
    toast.success(t(propose ? 'waiting.sent' : 'cancel.done', { name }));
    await onReload();
  }

  return (
    <Dialog
      open
      size="form"
      title={t('cancel.title', { name })}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t('cancel.keep')}
          </Button>
          {isOutdated(problem) ? (
            <Button onClick={() => void onReload().then((read) => read && onClose())}>
              {t('reload')}
            </Button>
          ) : (
            <Button variant="destructive-solid" loading={pending} onClick={() => void confirm()}>
              {t(propose ? 'waiting.send' : 'cancel.confirm')}
            </Button>
          )}
        </>
      }
    >
      <div ref={form} className="flex flex-col gap-4">
        {problem === null ? null : <Banner tone="critical">{errors(problem)}</Banner>}
        <div className="wrap-anywhere">
          <p className="m-0">
            {t('cancel.body', { at: startInMarket(version.startsAt, locale, page.timeZone) })}
          </p>
          <ul className="m-0 mt-2 flex list-disc flex-col gap-1 ps-5">
            {version.values === null ? (
              <li>{t('unreadable')}</li>
            ) : (
              lines(fields, version.values).map((line) => <li key={line}>{line}</li>)
            )}
          </ul>
          <p className="m-0 mt-2 text-sm text-fg-muted">{t('cancel.effect')}</p>
        </div>
        <ReasonField
          value={reason}
          tried={tries > 0}
          help={t('cancel.reason-help')}
          onChange={setReason}
        />
        <p className="m-0 text-sm text-fg-muted">
          {t(propose ? 'waiting.note' : 'review.code-note')}
        </p>
      </div>
    </Dialog>
  );
}

/**
 * Places a legal hold on the records of a rule, or decides its end, with a reason and a two-step code
 * given for exactly that. A hold stops the clean-up at once; it starts again 30 days after the end is
 * decided, unless the hold is kept before that.
 */
export function LawRuleHoldDialog({
  rule: { rule, hold },
  held,
  propose,
  csrfToken,
  onClose,
  onReload,
}: {
  readonly rule: LawRule;
  /** What is asked for: a hold, or its end. */
  readonly held: boolean;
  /** Its end waits for another admin. */
  readonly propose: boolean;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onReload: () => Promise<boolean>;
}) {
  const t = useTranslations('law-rules');
  const errors = useTranslations('tax.error');
  const { send, pending, problem } = useTaxCall(csrfToken);
  const [reason, setReason] = useState('');
  const [tries, setTries] = useState(0);
  const form = useFirstProblem(tries);
  const name = t(`rule.${rule}.records`);
  const instant = useInstant();
  const until = hold?.until ?? null;
  const way = !held ? 'end' : until === null ? 'place' : 'keep';
  const text = t(`hold.${way}-body`, { at: until === null ? '' : instant(until) });
  const seq = hold?.seq ?? 0;

  async function confirm() {
    setTries((n) => n + 1);
    if (reasonProblem(reason) !== null) return;
    const why = { reason: reason.trim() };
    const done = propose
      ? await send('POST', LAW_RULE_PROPOSALS_PATH, { kind: 'release', rule, seq, ...why })
      : await send(
          'POST',
          LAW_RULE_HOLDS_PATH,
          { rule, held, seq, ...why },
          {
            actionKey: LAW_RULE_HOLD_ACTION,
            subject: `${rule}:${seq}:${held ? 'hold' : 'release'}`,
          },
        );
    if (done === null) return;
    onClose();
    toast.success(t(propose ? 'waiting.sent' : `hold.${way}-done`, { name }));
    await onReload();
  }

  return (
    <Dialog
      open
      size="form"
      title={t(`hold.${way}-title`, { name })}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t('close')}
          </Button>
          {isOutdated(problem) ? (
            <Button onClick={() => void onReload().then((read) => read && onClose())}>
              {t('reload')}
            </Button>
          ) : (
            <Button loading={pending} onClick={() => void confirm()}>
              {t(propose ? 'waiting.send' : `hold.${way}-confirm`)}
            </Button>
          )}
        </>
      }
    >
      <div ref={form} className="flex flex-col gap-4">
        {problem === null ? null : <Banner tone="critical">{errors(problem)}</Banner>}
        {held ? <p className="m-0">{text}</p> : <Banner tone="attention">{text}</Banner>}
        <ReasonField
          value={reason}
          tried={tries > 0}
          help={t('hold.reason-help')}
          onChange={setReason}
        />
        <p className="m-0 text-sm text-fg-muted">
          {t(propose ? 'waiting.note' : 'hold.code-note')}
        </p>
      </div>
    </Dialog>
  );
}
