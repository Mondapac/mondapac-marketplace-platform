'use client';

import { Banner } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { dateFormat, numberFormat } from '../shared/intl.ts';
import { BuyingGateImpact } from './buying-gate-impact.tsx';
import { useRuleWords, wordsOf } from './law-rules.ts';
import type {
  LawRule,
  LawRuleCode,
  LawRuleField,
  LawRulePreview,
  LawRules,
} from './law-rules-types.ts';
import { startInMarket } from './rates.ts';

export const HOURS_A_DAY = 24;

/** The rules whose choice, in the field named, has words of its own for what it does. */
const CHOICE_WITH_EFFECT: Readonly<Partial<Record<LawRuleCode, string>>> = {
  'seller-terms-acceptance': 'whenNew',
  'seller-payout-account': 'whenMissing',
  'buyer-terms-notice': 'whenTermsChange',
};

/** A day of the Market in words. */
export function useDayText() {
  const locale = useLocale();
  return (iso: string) =>
    dateFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
      new Date(`${iso}T00:00:00Z`),
    );
}

/**
 * What a change does, as the server worked it out: the values, the start, and the records it deletes.
 * The admin who approves it reads the same as the one who made it.
 */
export function LawRuleReview({
  page,
  rule,
  preview,
  by,
  onCounted,
}: {
  readonly page: LawRules;
  readonly rule: LawRule;
  readonly preview: LawRulePreview;
  /** `proposer`: it starts nothing before another admin approves it. */
  readonly by: 'admin' | 'proposer' | 'approver';
  /** The change's subject, once what it does is counted ({@link BuyingGateImpact}). */
  readonly onCounted: (subject: string) => void;
}) {
  const t = useTranslations('law-rules');
  const locale = useLocale();
  const dayText = useDayText();
  const { timeZone } = page;
  const { valueText, fieldName } = useRuleWords(page.currency);
  const { before, after, startsAt, noticeHours, cancelNoticeHours, tooEarly, earliestDay } =
    preview;
  const differs = (way: 1 | -1) =>
    rule.hold !== null &&
    rule.fields.some(({ name: field }) => {
      const old = before?.[field];
      return old === undefined ? way === -1 : (Number(after[field]) - Number(old)) * way > 0;
    });
  // Records are deleted for good: said as a warning, not in passing. A mark that exists keeps its end.
  const shorter = differs(-1);
  const deletes = shorter && rule.rule !== 'email-mark';
  // Each choice of these rules does something else to sellers or buyers.
  const choiceField = CHOICE_WITH_EFFECT[rule.rule];
  const choice = choiceField === undefined ? 'effect' : `effect-${after[choiceField]}`;
  const effect = t(`rule.${rule.rule}.${shorter ? 'effect-shorter' : choice}`);
  const heldAtStart =
    rule.hold?.held === true &&
    (rule.hold.until === null || Date.parse(rule.hold.until) > Date.parse(startsAt ?? page.now));
  const deletesText = ({ count, more }: NonNullable<LawRulePreview['deletes']>) => {
    const words = heldAtStart ? 'held' : 'deletes';
    return count === null
      ? t(`review.${words}-unknown`)
      : t(more ? `review.${words}-more` : `review.${words}`, {
          count,
          number: numberFormat(locale).format(count),
        });
  };
  const reviewKey = (field: LawRuleField) =>
    before === null
      ? 'review.first'
      : 'options' in field
        ? 'review.change-option'
        : 'review.change';
  const changes = rule.fields
    .filter((field) => before?.[field.name] !== after[field.name])
    .map((field) =>
      t(reviewKey(field), {
        name: fieldName(wordsOf(rule, field.name)),
        from: before === null ? '' : valueText(field.name, before[field.name]!),
        to: valueText(field.name, after[field.name]!),
      }),
    );
  return (
    <>
      {tooEarly ? (
        <Banner tone="attention">
          {noticeHours === 0
            ? t('review.after-other', { day: dayText(earliestDay) })
            : t(`rule.${rule.rule}.too-early`, {
                days: noticeHours / HOURS_A_DAY,
                day: dayText(earliestDay),
              })}
        </Banner>
      ) : null}
      {deletes ? (
        <Banner tone="critical">
          {heldAtStart && preview.deletes !== null ? null : <p className="m-0">{effect}</p>}
          {preview.deletes === null ? null : (
            <p className="m-0 mt-1 first:mt-0">{deletesText(preview.deletes)}</p>
          )}
        </Banner>
      ) : null}
      {differs(1) ? <Banner tone="attention">{t('review.privacy-first')}</Banner> : null}
      <dl className="m-0 flex flex-col gap-3 wrap-anywhere">
        <div>
          <dt className="text-sm text-fg-muted">{t('review.changes')}</dt>
          <dd className="m-0" data-testid="law-rule-changes">
            <ul className="m-0 flex list-disc flex-col gap-1 ps-5">
              {changes.map((change) => (
                <li key={change}>{change}</li>
              ))}
            </ul>
            {deletes ? null : <p className="m-0 mt-1 text-sm text-fg-muted">{effect}</p>}
            {rule.rule === 'buying-gate' ? (
              <BuyingGateImpact preview={preview} onCounted={onCounted} />
            ) : null}
          </dd>
        </div>
        {tooEarly ? null : (
          <div>
            <dt className="text-sm text-fg-muted">{t('col.starts')}</dt>
            <dd className="m-0">
              {startsAt === null
                ? t(
                    by === 'proposer'
                      ? 'review.at-approval'
                      : by === 'approver'
                        ? 'waiting.at-once'
                        : 'review.at-once',
                  )
                : startInMarket(startsAt, locale, timeZone)}
              <p className="m-0 mt-1 text-sm text-fg-muted">
                {by === 'proposer'
                  ? t('review.from-approval')
                  : startsAt === null
                    ? t('review.final-now')
                    : cancelNoticeHours === 0
                      ? t('review.final-day')
                      : t('review.final-notice', { days: cancelNoticeHours / HOURS_A_DAY })}
              </p>
            </dd>
          </div>
        )}
      </dl>
    </>
  );
}
