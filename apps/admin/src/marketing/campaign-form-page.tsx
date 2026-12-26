'use client';

import {
  BackLink,
  Banner,
  Button,
  Card,
  DataList,
  FormActionBar,
  LinkButton,
  PageHeader,
  RadioGroup,
  Select,
  SwitchRow,
  TextField,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useLayoutEffect, useRef, useState } from 'react';
import { useEditorLeave } from '../shared/form-save-bar.tsx';
import { listText } from '../shared/intl.ts';
import { ServiceAreaPickerField } from '../shared/picker/service-area-picker-field.tsx';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { MoneyField } from '../wallet/money-field.tsx';
import { exampleAmount, formatMinor } from '../wallet/money.ts';
import { campaignProblemOf, type CampaignProblem } from './campaign-commands.ts';
import {
  MAX_NAME,
  MAX_ZONES,
  asksCode,
  campaignProblems,
  campaignProblemsFromApi,
  campaignRequest,
  type CampaignField,
  type CampaignForm,
  type CampaignFormProblems,
} from './campaign-form.ts';
import {
  CALENDAR_HREF,
  OCCASIONS_HREF,
  CAMPAIGNS_HREF,
  CAMPAIGNS_WRITE_PATH,
  GOALS,
  KINDS,
  campaignHref,
  campaignPath,
  editCampaignHref,
  type Campaign,
  type CampaignDetail,
  type CampaignOptions,
} from './types.ts';

/**
 * Create, copy and edit a campaign on one page (marketing plan PR 4.1): its name and goal, who pays
 * or where it runs, the occasion it is for, its time and its total budget. A new campaign is always
 * a draft; its promotions are chosen on its page.
 */
export function CampaignFormPage({
  initial,
  saved,
  options,
  canReadZones,
  csrfToken,
}: {
  readonly initial: CampaignForm;
  /** The campaign that is edited; null for a new one (and for a copy). */
  readonly saved: CampaignDetail | null;
  readonly options: CampaignOptions;
  /** Without the key of the delivery areas the picks stay as they are. */
  readonly canReadZones: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('campaigns');
  const tf = useTranslations('campaigns.form');
  const locale = useLocale();
  const router = useRouter();
  const guarded = useGuardedCall();
  const [form, setForm] = useState(initial);
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [attempts, setAttempts] = useState(0);
  // What the API found, kept until its field is edited.
  const [refused, setRefused] = useState<CampaignFormProblems>({});
  const [problem, setProblem] = useState<CampaignProblem | 'fields' | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const inFlight = useRef(false);
  const body = useRef<HTMLDivElement>(null);

  const editing = saved !== null;
  const kindLocked = editing && saved.state !== 'DRAFT';
  const startLocked = editing && saved.state === 'RUNNING';
  const problems = campaignProblems(form, options);
  const dirty = !done && JSON.stringify(form) !== JSON.stringify(initial);
  const leave = useEditorLeave(dirty, form.name.trim() || tf('unnamed'));
  const back = editing ? campaignHref(saved.id) : CAMPAIGNS_HREF;
  const occasion = options.occasions.find(({ key }) => key === form.occasion);
  const { currency } = options;

  // After a Save that failed, the first wrong field takes the focus.
  useLayoutEffect(() => {
    if (attempts === 0) return;
    body.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [attempts]);

  function change(patch: Partial<CampaignForm>, ...fields: CampaignField[]) {
    setForm((current) => ({ ...current, ...patch }));
    setProblem((current) => (current === 'fields' ? null : current));
    setRefused((current) => {
      const rest = { ...current };
      for (const field of fields) delete rest[field];
      return rest;
    });
  }
  const errorOf = (field: CampaignField): string | undefined => {
    const found =
      refused[field] ?? (attempts > 0 || touched.has(field) ? problems[field] : undefined);
    return found === undefined
      ? undefined
      : tf(`error.${found}`, { example: exampleAmount(currency) });
  };
  /** The wiring of a text field: its value, its error, and when it may start to complain. */
  const text = (field: Exclude<CampaignField, 'zones'>) => ({
    value: form[field],
    error: errorOf(field),
    onBlur: () => setTouched((current) => new Set(current).add(field)),
    onChange: (event: { target: { value: string } }) =>
      change({ [field]: event.target.value }, field),
  });

  async function save() {
    if (inFlight.current) return;
    setProblem(null);
    if (Object.keys(problems).length > 0) {
      setProblem('fields');
      setAttempts((count) => count + 1);
      return;
    }
    inFlight.current = true;
    setSaving(true);
    const request = campaignRequest(form, options, saved);
    const result = editing
      ? await guarded<Campaign>(
          'PATCH',
          campaignPath(saved.id),
          { ...request, expectedVersion: saved.version },
          csrfToken,
        )
      : await guarded<Campaign>('POST', CAMPAIGNS_WRITE_PATH, request, csrfToken);
    inFlight.current = false;
    setSaving(false);
    if (result.ok) {
      setDone(true);
      toast.success(tf(editing ? 'saved' : 'created', { name: form.name.trim() }));
      router.push(campaignHref(result.body.id));
      return;
    }
    if (isStepUpCancelled(result)) return;
    const { failure } = result;
    if (failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    if (failure.code === 'validation.failed') {
      const { problems: found, unplaced } = campaignProblemsFromApi(failure.details?.fields ?? []);
      setProblem(unplaced || Object.keys(found).length === 0 ? 'generic' : 'fields');
      setRefused(found);
      setAttempts((count) => count + 1);
      return;
    }
    setProblem(campaignProblemOf(failure));
  }

  return (
    <div className="flex flex-col gap-4" ref={body}>
      <BackLink href={back} label={tf(editing ? 'back-one' : 'back')} />
      <PageHeader title={tf(editing ? 'title-edit' : 'title-new')} />
      <form
        id="campaign-form"
        noValidate
        className="flex min-w-0 flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Card title={tf('basics')}>
          <TextField
            label={tf('name.label')}
            help={tf('name.help')}
            maxLength={MAX_NAME}
            autoComplete="off"
            {...text('name')}
          />
          <Select
            label={t('detail.goal')}
            help={tf('goal-help')}
            value={form.goal}
            options={GOALS.map((value) => ({ value, label: t(`goal.${value}`) }))}
            onChange={(event) =>
              change({ goal: GOALS.find((goal) => goal === event.target.value) ?? form.goal })
            }
          />
          <RadioGroup
            legend={t('detail.kind')}
            name="kind"
            value={form.kind}
            disabled={kindLocked}
            note={kindLocked ? tf('kind-locked') : undefined}
            options={KINDS.map((value) => ({
              value,
              label: t(`kind.${value}`),
              // Without the key of the delivery areas nobody could choose the zones it needs.
              disabled: value === 'LOCAL' && !canReadZones && form.zones.length === 0,
              help:
                value === 'LOCAL' && !canReadZones
                  ? tf('kind-help.LOCAL-no-access')
                  : tf(`kind-help.${value}`),
            }))}
            onChange={(next) =>
              change({ kind: KINDS.find((kind) => kind === next) ?? form.kind }, 'zones')
            }
          />
          {form.kind !== 'LOCAL' ? null : canReadZones ? (
            <ServiceAreaPickerField
              label={t('detail.zones')}
              help={tf('zones-help')}
              error={errorOf('zones')}
              ids={form.zones}
              max={MAX_ZONES}
              ordered={false}
              disabled={saving}
              onChange={(zones) => change({ zones }, 'zones')}
            />
          ) : (
            <p className="text-sm text-fg-muted">
              {tf('zones-no-access', { count: form.zones.length })}
            </p>
          )}
        </Card>

        <Card title={t('detail.occasion')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              label={t('detail.occasion')}
              value={form.occasion}
              options={[
                { value: '', label: tf('no-occasion') },
                ...options.occasions.map(({ key, name }) => ({ value: key, label: name })),
                // The one it has already stays, also once it was hidden or removed.
                ...(form.occasion === '' || occasion !== undefined
                  ? []
                  : [{ value: form.occasion, label: saved?.occasionName ?? form.occasion }]),
              ]}
              onChange={(event) => change({ occasion: event.target.value }, 'year')}
            />
            {form.occasion === '' ? null : (
              <TextField
                label={tf('year')}
                inputMode="numeric"
                autoComplete="off"
                maxLength={4}
                {...text('year')}
              />
            )}
          </div>
          <a
            href={OCCASIONS_HREF}
            className="self-start text-sm text-link underline underline-offset-2"
          >
            {tf('occasions-link')}
          </a>
          {occasion === undefined ? null : (
            <>
              <DataList
                missing={tf('template.none')}
                rows={[
                  { label: tf('template.when'), value: occasion.when },
                  {
                    label: tf('template.categories'),
                    value: listText(occasion.categories, locale) || null,
                  },
                  {
                    label: tf('template.prepare'),
                    value: tf('template.weeks', { count: occasion.leadWeeks }),
                  },
                  { label: tf('template.text'), value: occasion.suggestedText || null },
                ]}
              />
              <p className="text-sm text-fg-muted">
                {tf.rich('template.dates', {
                  link: (chunks) => (
                    <a href={CALENDAR_HREF} className="text-link underline underline-offset-2">
                      {chunks}
                    </a>
                  ),
                })}
              </p>
            </>
          )}
        </Card>

        <Card title={tf('time')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              type="datetime-local"
              label={t('detail.starts')}
              help={
                startLocked
                  ? tf('start-locked')
                  : tf('zone', { zone: options.timeZone.replaceAll('_', ' ') })
              }
              disabled={startLocked}
              {...text('startsAt')}
            />
            <TextField
              type="datetime-local"
              label={t('detail.ends')}
              help={tf('ends-help')}
              {...text('endsAt')}
            />
          </div>
        </Card>

        <Card title={t('detail.budget')}>
          <SwitchRow
            label={tf('limited.label')}
            help={tf('limited.help')}
            checked={form.limited}
            onCheckedChange={(limited) => change({ limited }, 'budget')}
          />
          {form.limited ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <MoneyField
                label={tf('budget.label', { currency })}
                help={tf('budget.help')}
                {...text('budget')}
              />
            </div>
          ) : null}
          {asksCode(form, options, saved) ? (
            <Banner tone="info">{tf('code-now')}</Banner>
          ) : editing && saved.state !== 'DRAFT' ? null : (
            <p className="text-sm text-fg-muted">
              {tf('code-later', {
                amount: formatMinor(options.budgetStepUpMinor, currency, locale),
              })}
            </p>
          )}
        </Card>
      </form>

      {problem === null ? null : (
        <Banner tone="critical">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{tf(`problem.${problem}`)}</span>
            {problem === 'changed' && editing ? (
              <LinkButton variant="secondary" href={editCampaignHref(saved.id)}>
                {t('dialog.reload')}
              </LinkButton>
            ) : null}
          </div>
        </Banner>
      )}
      <FormActionBar status={editing ? null : tf('draft-note')}>
        <Button
          variant="secondary"
          type="button"
          disabled={saving}
          onClick={() => leave.confirm(() => router.push(back))}
        >
          {t('dialog.cancel')}
        </Button>
        <Button type="submit" form="campaign-form" loading={saving}>
          {tf(editing ? 'save' : 'create')}
        </Button>
      </FormActionBar>
      {leave.dialog}
    </div>
  );
}
