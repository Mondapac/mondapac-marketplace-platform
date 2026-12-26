'use client';

import {
  Button,
  IconButton,
  SearchSelect,
  Select,
  SwitchRow,
  TextAreaField,
  TextField,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { PickedList } from '../../shared/picker/picked-list.tsx';
import { useActivityName } from './activity-name.ts';
import {
  conditionProblems,
  fixedRows,
  newKey,
  textIn,
  type ConditionsDraft,
  type RequirementDraft,
} from './conditions.ts';
import { RequirementDialog } from './requirement-dialog.tsx';
import { SellerPreviewButton } from './seller-preview.tsx';
import type { ActivityOption, ConditionLimits, TypeContent } from './types.ts';
import { languageName, listText, partsText } from '../../shared/intl.ts';

// The conditions of a certificate type in the New type and the change form (certificate structure
// PR 1.2; design samples 2 and 3): who can apply, what the seller provides, validity, and the
// extra checks of the reviewer. All of it is the form's draft; nothing is saved here.

const CARD = 'flex flex-col gap-3 rounded-lg border border-line bg-surface p-4';
const LEGEND = 'px-1 text-base font-semibold';

/** The errors to show, by field, in the form's own words. */
export function useConditionErrors(
  draft: ConditionsDraft,
  requiresExpiry: boolean,
  limits: ConditionLimits,
): Readonly<Record<string, string>> {
  const t = useTranslations('certificates.types.conditions.problem');
  return Object.fromEntries(
    Object.entries(conditionProblems(draft, requiresExpiry, limits)).map(([field, kind]) => [
      field,
      t(
        kind as never,
        {
          months: limits.validityMonthsMax,
          days: limits.minDaysLeftMax,
          count: limits.reminderDays,
          reminderMax: limits.reminderDaysMax,
          n: draft.reviewChecks.findIndex((check) => field === `check-${check.key}`) + 1,
        } as never,
      ),
    ]),
  );
}

export function ConditionFields({
  mode,
  issuer,
  document,
  requiresExpiry,
  expiryChanged = false,
  onExpiryChange,
  value,
  onChange,
  published,
  locales,
  names,
  activities,
  kinds,
  limits,
  errors,
}: {
  /** The check method; empty until chosen on the New type page. */
  readonly mode: string;
  readonly issuer: boolean;
  readonly document: boolean;
  readonly requiresExpiry: boolean;
  readonly expiryChanged?: boolean;
  readonly onExpiryChange: (requiresExpiry: boolean) => void;
  readonly value: ConditionsDraft;
  readonly onChange: (patch: Partial<ConditionsDraft>) => void;
  /** The published content of an existing type. */
  readonly published?: TypeContent;
  /** The languages the type is written in. */
  readonly locales: readonly string[];
  /** The name of the type per language, for the preview. */
  readonly names: Readonly<Record<string, string>>;
  /** Null when the activities could not be read. */
  readonly activities: readonly ActivityOption[] | null;
  readonly kinds: readonly string[];
  readonly limits: ConditionLimits;
  /** Shown errors by field: `max-validity`, `min-days`, `reminders`, `check-<key>`. */
  readonly errors: Readonly<Record<string, string | undefined>>;
}) {
  const t = useTranslations('certificates.types.conditions');
  const td = useTranslations('certificates.types.detail');
  const pageLocale = useLocale();
  const activityName = useActivityName(activities);
  const [language, setLanguage] = useState(
    () =>
      locales.find((l) => l === pageLocale) ??
      locales.find((l) => l === pageLocale.split('-')[0]) ??
      locales[0] ??
      pageLocale,
  );
  // The key of the requirement in the dialog; '' adds one.
  const [editing, setEditing] = useState<string | null>(null);
  const requirementAdd = useRef<HTMLDivElement>(null);
  const checkAdd = useRef<HTMLDivElement>(null);
  const [newCheck, setNewCheck] = useState<string | null>(null);
  useEffect(() => {
    if (newCheck !== null)
      window.document.querySelector<HTMLElement>(`[data-field="check-${newCheck}"]`)?.focus();
  }, [newCheck]);

  const always = fixedRows({
    mode,
    issuer,
    document,
    expiry: requiresExpiry,
    maxValidity: value.maxValidity.trim() !== '',
  });
  const known = new Set(value.activityIds);
  const option = (id: string) => ({ value: id, label: activityName(id) });
  const kindName = (kind: string) =>
    t.has(`kind.${kind}` as never) ? t(`kind.${kind}` as never) : kind;
  const missingIn = (requirement: RequirementDraft) =>
    locales.filter((locale) => (requirement.locales[locale]?.title ?? '') === '');
  const requirementRow = (requirement: RequirementDraft) => {
    const text = requirement.locales[language] ?? textIn(requirement.locales, pageLocale);
    const missing = missingIn(requirement);
    return {
      value: requirement.key,
      label: text?.title ?? requirement.key,
      description: partsText(
        [kindName(requirement.kind), t(requirement.required ? 'required' : 'optional-answer')],
        pageLocale,
      ),
      ...(missing.length === 0
        ? {}
        : {
            note: t('missing-in', {
              list: listText(
                missing.map((tag) => languageName(tag, pageLocale)),
                pageLocale,
              ),
            }),
          }),
    };
  };
  const reorder = <T extends { readonly key: string }>(list: readonly T[], keys: string[]): T[] =>
    keys.flatMap((key) => list.filter((entry) => entry.key === key));
  const edited = value.requirements.find((requirement) => requirement.key === editing) ?? null;

  function saveRequirement(next: RequirementDraft) {
    onChange({
      requirements:
        edited === null
          ? [...value.requirements, next]
          : value.requirements.map((other) => (other.key === next.key ? next : other)),
    });
    setEditing(null);
  }

  return (
    <>
      <fieldset className={CARD}>
        <legend className={LEGEND}>{t('who')}</legend>
        <SearchSelect
          multiple
          label={t('activities')}
          placeholder={t('everyone')}
          help={activities === null ? t('activities-unread') : t('activities-help')}
          disabled={activities === null}
          value={value.activityIds.map(option)}
          onChange={(picked) => onChange({ activityIds: picked.map((entry) => entry.value) })}
          options={(activities ?? [])
            // A retired activity cannot be added; one the type already lists stays.
            .filter((activity) => activity.active || known.has(activity.id))
            .map((activity) => option(activity.id))}
          max={limits.eligibleActivities}
          labels={{ search: t('activities-search'), noResults: t('activities-none') }}
        />
      </fieldset>

      <fieldset className={CARD}>
        <legend className={LEGEND}>{t('provide')}</legend>
        <div className="flex flex-wrap items-end justify-between gap-3">
          {locales.length > 1 ? (
            <div className="w-full sm:w-56">
              <Select
                label={t('language')}
                value={language}
                onChange={(event) => setLanguage(event.target.value)}
                options={locales.map((locale) => ({
                  value: locale,
                  label: languageName(locale, pageLocale),
                }))}
              />
            </div>
          ) : (
            <p className="m-0 min-w-0 flex-1 text-sm text-fg-muted">{t('applies-to')}</p>
          )}
          <SellerPreviewButton
            type={{
              mode,
              issuer,
              names,
              guides: value.guides,
              always,
              requirements: value.requirements,
              activities: value.activityIds.map(activityName),
              maxValidity: requiresExpiry ? value.maxValidity.trim() : '',
              minDays: requiresExpiry ? value.minDays.trim() : '',
            }}
            locales={locales}
            language={language}
          />
        </div>
        {locales.length > 1 ? <p className="m-0 text-sm text-fg-muted">{t('applies-to')}</p> : null}
        <TextAreaField
          label={t('guide')}
          optionalLabel={t('optional')}
          rows={3}
          value={value.guides[language] ?? ''}
          onChange={(event) =>
            onChange({ guides: { ...value.guides, [language]: event.target.value } })
          }
          maxLength={limits.sellerGuideMaxLength}
          help={t('guide-help', { max: limits.sellerGuideMaxLength })}
          lang={language}
          dir="auto"
          data-field="guide"
        />
        <div className="flex flex-col gap-2">
          <h3 className="m-0 text-sm font-medium">{t('always-title')}</h3>
          {mode === '' ? (
            <p className="m-0 text-sm text-fg-muted">{t('always-choose')}</p>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {always.map((row) => (
                <li
                  key={row}
                  className="flex flex-wrap items-center justify-between gap-x-3 rounded-md border border-line bg-subtle px-3 py-2 text-sm"
                >
                  <span>{t(`always.${row}`)}</span>
                  <span className="text-fg-muted">{t('always-word')}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <h3 className="m-0 text-sm font-medium">{t('requirements')}</h3>
          <p className="m-0 text-sm text-fg-muted">{t('requirements-help')}</p>
          <PickedList
            rows={value.requirements.map(requirementRow)}
            ordered
            disabled={false}
            detailed
            compact
            confirmRemoval="save"
            emptyFocus={requirementAdd}
            onChange={(keys) => onChange({ requirements: reorder(value.requirements, keys) })}
            controls={(key) => (
              <IconButton
                icon="pencil"
                label={t('edit', {
                  name: requirementRow(value.requirements.find((entry) => entry.key === key)!)
                    .label,
                })}
                data-control="edit"
                className="max-sm:size-11"
                onClick={() => setEditing(key)}
              />
            )}
          />
          <div ref={requirementAdd} className="flex flex-wrap items-center gap-3">
            <Button
              variant="secondary"
              size="sm"
              data-empty-focus
              disabled={value.requirements.length >= limits.requirements}
              onClick={() => setEditing('')}
            >
              {t('add')}
            </Button>
            <span className="text-sm text-fg-muted">
              {t('count', { count: value.requirements.length, max: limits.requirements })}
            </span>
          </div>
        </div>
        {editing === null ? null : (
          <RequirementDialog
            requirement={edited}
            locales={locales}
            language={language}
            kinds={kinds}
            limits={limits}
            // A key of the published revision is never given to another requirement.
            takenKeys={[
              ...value.requirements.map((entry) => entry.key),
              ...(published?.requirements ?? []).map((entry) => entry.key),
            ]}
            publishedKind={
              published?.requirements?.find((entry) => entry.key === edited?.key)?.kind
            }
            onSave={saveRequirement}
            onClose={() => setEditing(null)}
          />
        )}
      </fieldset>

      <fieldset className={CARD}>
        <legend className={LEGEND}>{t('validity')}</legend>
        <SwitchRow
          label={td('needs-expiry')}
          checked={requiresExpiry}
          changed={expiryChanged}
          onCheckedChange={onExpiryChange}
        />
        {requiresExpiry ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label={t('max-validity')}
              optionalLabel={t('optional')}
              inputMode="numeric"
              autoComplete="off"
              value={value.maxValidity}
              onChange={(event) => onChange({ maxValidity: event.target.value })}
              help={t('max-validity-help')}
              error={errors['max-validity']}
              data-field="max-validity"
            />
            <TextField
              label={t('min-days')}
              optionalLabel={t('optional')}
              inputMode="numeric"
              autoComplete="off"
              value={value.minDays}
              onChange={(event) => onChange({ minDays: event.target.value })}
              help={t('min-days-help')}
              error={errors['min-days']}
              data-field="min-days"
            />
            <div className="sm:col-span-2">
              <TextField
                label={t('reminders')}
                optionalLabel={t('optional')}
                autoComplete="off"
                value={value.reminders}
                onChange={(event) => onChange({ reminders: event.target.value })}
                help={t('reminders-help', { count: limits.reminderDays })}
                error={errors.reminders}
                data-field="reminders"
              />
            </div>
          </div>
        ) : (
          <p className="m-0 text-sm text-fg-muted">{t('no-expiry')}</p>
        )}
      </fieldset>

      <fieldset className={CARD}>
        <legend className={LEGEND}>{t('checks')}</legend>
        <p className="m-0 text-sm text-fg-muted">{t('checks-help')}</p>
        <PickedList
          rows={value.reviewChecks.map((check, index) => ({
            value: check.key,
            label: t('check-n', { n: index + 1 }),
          }))}
          ordered
          disabled={false}
          compact
          confirmRemoval="save"
          emptyFocus={checkAdd}
          onChange={(keys) => onChange({ reviewChecks: reorder(value.reviewChecks, keys) })}
          body={(key) => (
            <TextField
              label={t('check-text')}
              value={value.reviewChecks.find((check) => check.key === key)?.text ?? ''}
              onChange={(event) =>
                onChange({
                  reviewChecks: value.reviewChecks.map((check) =>
                    check.key === key ? { ...check, text: event.target.value } : check,
                  ),
                })
              }
              maxLength={limits.reviewCheckMaxLength}
              error={errors[`check-${key}`]}
              autoComplete="off"
              dir="auto"
              data-field={`check-${key}`}
            />
          )}
        />
        <div ref={checkAdd} className="flex flex-wrap items-center gap-3">
          <Button
            variant="secondary"
            size="sm"
            data-empty-focus
            disabled={value.reviewChecks.length >= limits.reviewChecks}
            onClick={() => {
              const key = newKey(
                '',
                [...value.reviewChecks, ...(published?.reviewChecks ?? [])].map((c) => c.key),
                'check',
              );
              onChange({ reviewChecks: [...value.reviewChecks, { key, text: '' }] });
              setNewCheck(key);
            }}
          >
            {t('check-add')}
          </Button>
          <span className="text-sm text-fg-muted">
            {t('count', { count: value.reviewChecks.length, max: limits.reviewChecks })}
          </span>
        </div>
      </fieldset>
    </>
  );
}
