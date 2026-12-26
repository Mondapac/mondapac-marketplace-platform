'use client';

import {
  Badge,
  Banner,
  Button,
  DataList,
  IconButton,
  Select,
  SwitchRow,
  TextAreaField,
  TextField,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useId, type ReactNode } from 'react';
import { useConfirmRemove } from '../../shared/confirm-remove.tsx';
import { listText, numberFormat, partsText } from '../../shared/intl.ts';
import { ConditionTreeEditor } from './condition-tree.tsx';
import {
  isSold,
  newOffer,
  newPiece,
  offersSent,
  OFFER_BOUNDS,
  piecesFor,
  type DraftForm,
  type OfferForm,
  type PlanTab,
} from './draft-form.ts';
import { AddPieceMenu, PieceCard } from './piece-card.tsx';
import type { PartProps } from './piece-fields.tsx';
import type { Audience, BuilderPlan, LanguageOption, Library, PlanContent } from './types.ts';

// The parts of a plan's draft, one per tab of the plan page. The drawers of the program page draw
// the same parts over the same draft.

export interface PlanPartProps extends PartProps {
  readonly form: DraftForm;
  readonly set: (patch: Partial<DraftForm>) => void;
  readonly library: Library;
  readonly audience: Audience;
}

/** A titled block of a tab, with an optional switch at the end of its title row. */
function Block({
  title,
  action,
  children,
}: {
  readonly title: string;
  readonly action?: ReactNode;
  readonly children?: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3">
      <div className="flex min-h-8 items-center justify-between gap-3">
        <h2 id={id} className="m-0 text-base font-semibold text-fg">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function DetailsPart({
  form,
  set,
  library,
  languages,
  issues,
  text,
  disabled,
  plan,
}: PlanPartProps & {
  readonly plan: BuilderPlan;
  readonly languages: readonly LanguageOption[];
}) {
  const t = useTranslations('memberships.builder');
  const removal = useConfirmRemove();
  const { limits, defaultLocale } = library;
  const languageOf = (code: string): LanguageOption =>
    languages.find((each) => each.code === code) ?? { code, name: code, direction: 'ltr' };
  const addable = languages.filter((each) => !form.languages.includes(each.code));
  const issue = (path: string, max: number) => {
    const code = issues.get(path);
    if (code === undefined) return undefined;
    return code === 'required' ? t('error.name') : t('error.text', { max });
  };
  return (
    <div className="flex flex-col gap-6">
      {removal.dialog}
      {form.languages.map((code) => {
        const language = languageOf(code);
        return (
          <Block
            key={code}
            title={language.name}
            {...(disabled || code === defaultLocale
              ? {}
              : {
                  action: (
                    <IconButton
                      icon="trash"
                      label={t('remove', { name: language.name })}
                      onClick={() =>
                        removal.ask({
                          what: { name: language.name },
                          effect: 'publish',
                          onConfirm: () =>
                            set({
                              languages: form.languages.filter((each) => each !== code),
                              names: { ...form.names, [code]: '' },
                              descriptions: { ...form.descriptions, [code]: '' },
                            }),
                        })
                      }
                    />
                  ),
                })}
          >
            <TextField
              label={t('details.name')}
              dir={language.direction}
              lang={code}
              value={form.names[code] ?? ''}
              disabled={disabled}
              error={issue(`presentation.names.${code}`, limits.nameLength)}
              onChange={(event) => set({ names: { ...form.names, [code]: event.target.value } })}
            />
            <TextAreaField
              label={t('details.description')}
              dir={language.direction}
              lang={code}
              rows={2}
              value={form.descriptions[code] ?? ''}
              disabled={disabled}
              error={issue(`presentation.descriptions.${code}`, limits.descriptionLength)}
              onChange={(event) =>
                set({ descriptions: { ...form.descriptions, [code]: event.target.value } })
              }
            />
          </Block>
        );
      })}
      {disabled || addable.length === 0 || form.languages.length >= limits.languages ? null : (
        <div className="max-w-xs">
          <Select
            label={t('details.add-language')}
            value=""
            placeholder={t('choose')}
            options={addable.map((each) => ({ value: each.code, label: each.name }))}
            onChange={(event) => {
              if (event.target.value !== '') {
                set({ languages: [...form.languages, event.target.value] });
              }
            }}
          />
        </div>
      )}
      <Block title={t('details.look')}>
        <div className="max-w-xs">
          <Select
            label={t('details.tone')}
            value={form.tone}
            disabled={disabled}
            options={library.tones.map((value) => ({ value, label: text.option(value) }))}
            onChange={(event) => set({ tone: event.target.value })}
          />
        </div>
        <SwitchRow
          label={t('details.visible')}
          help={t('details.visible-help')}
          checked={form.visibility === 'public'}
          disabled={disabled}
          onCheckedChange={(on) => set({ visibility: on ? 'public' : 'invite' })}
        />
      </Block>
      <DataList
        missing="-"
        rows={[
          { label: t('col.rank'), value: String(plan.rank) },
          { label: t('new.key'), value: <span dir="ltr">{plan.key}</span> },
        ]}
      />
    </div>
  );
}

export function AudiencePart({ form, set, library, audience, ...part }: PlanPartProps) {
  const t = useTranslations('memberships.builder');
  return (
    <Block title={t('audience.title')}>
      {form.audience.items.length === 0 ? (
        <p className="m-0 text-fg">{t('audience.everyone', { audience })}</p>
      ) : null}
      <ConditionTreeEditor
        {...part}
        label={t('audience.title')}
        tree={form.audience}
        path="audience"
        pieces={piecesFor(library.conditions, audience)}
        max={library.limits.conditions}
        onChange={(next) => set({ audience: next })}
      />
    </Block>
  );
}

export function EntryPart({
  form,
  set,
  library,
  audience,
  isDefault,
  ...part
}: PlanPartProps & { readonly isDefault: boolean }) {
  const t = useTranslations('memberships.builder');
  const title = t('ways.by-conditions', { audience });
  return (
    <>
      {isDefault ? <Banner tone="info">{t('ways.default')}</Banner> : null}
      <WayBlock
        title={title}
        on={form.entryOn}
        disabled={part.disabled}
        onSwitch={(entryOn) => set({ entryOn })}
      >
        <ConditionTreeEditor
          {...part}
          label={title}
          tree={form.entry}
          path="entryConditions"
          pieces={piecesFor(library.conditions, audience)}
          max={library.limits.conditions}
          onChange={(entry) => set({ entry })}
        />
      </WayBlock>
    </>
  );
}

/** One way in: its switch, and its settings while it is on. */
function WayBlock({
  title,
  on,
  disabled,
  onSwitch,
  children,
}: {
  readonly title: string;
  readonly on: boolean;
  readonly disabled: boolean;
  readonly onSwitch: (on: boolean) => void;
  readonly children: ReactNode;
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-3 rounded-lg border border-line p-4">
      <SwitchRow label={title} checked={on} disabled={disabled} onCheckedChange={onSwitch} />
      {on ? children : null}
    </section>
  );
}

/** The kinds of offer this audience is given: buyers buy a pass, sellers pay a fee. */
const offerKindsOf = (library: Library, audience: Audience, form: DraftForm) =>
  library.offerKinds.filter(
    (kind) =>
      form.offersOn.includes(kind) ||
      form.offers.some((offer) => offer.kind === kind) ||
      (kind !== 'pass' && kind !== 'fee') ||
      kind === (audience === 'buyer' ? 'pass' : 'fee'),
  );

export function WaysInPart(props: PlanPartProps & { readonly isDefault: boolean }) {
  const { form, set, library, audience, text, issues, disabled } = props;
  const t = useTranslations('memberships.builder');
  const removal = useConfirmRemove();
  const sent = offersSent(form);
  const full = sent.length >= library.limits.offers;
  return (
    <div className="flex flex-col gap-4">
      {removal.dialog}
      <EntryPart {...props} />
      {offerKindsOf(library, audience, form).map((kind) => {
        const mine = form.offers.filter((offer) => offer.kind === kind);
        return (
          <WayBlock
            key={kind}
            title={text.offerKind(kind)}
            on={form.offersOn.includes(kind)}
            disabled={disabled}
            onSwitch={(on) =>
              set({
                offersOn: on
                  ? [...form.offersOn, kind]
                  : form.offersOn.filter((each) => each !== kind),
                // The first price is there to fill in at once.
                ...(on && mine.length === 0 ? { offers: [...form.offers, newOffer(kind)] } : {}),
              })
            }
          >
            {mine.map((offer, index) => {
              const name = t(isSold(kind) ? 'offer.price-number' : 'offer.invite-number', {
                number: index + 1,
              });
              return (
                <div
                  key={offer.uid}
                  role="group"
                  aria-label={name}
                  className="flex min-w-0 flex-col gap-3 rounded-md border border-line p-4"
                >
                  <div className="flex min-h-(--mp-size-control-sm) items-center justify-between gap-2">
                    <span className="font-medium text-fg">{name}</span>
                    {disabled ? null : (
                      <IconButton
                        icon="trash"
                        label={t('remove', { name })}
                        onClick={() =>
                          removal.ask({
                            what: { name },
                            effect: 'publish',
                            onConfirm: () =>
                              set({ offers: form.offers.filter((each) => each.uid !== offer.uid) }),
                          })
                        }
                      />
                    )}
                  </div>
                  <OfferFields
                    offer={offer}
                    path={`offers.${sent.indexOf(offer)}`}
                    text={text}
                    issues={issues}
                    disabled={disabled}
                    onChange={(next) =>
                      set({
                        offers: form.offers.map((each) => (each.uid === offer.uid ? next : each)),
                      })
                    }
                  />
                </div>
              );
            })}
            {issues.has(`offers.${kind}`) ? (
              <p className="m-0 text-sm text-critical-fg">{t('error.no-offer')}</p>
            ) : null}
            {disabled ? null : (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  disabled={full}
                  onClick={() => set({ offers: [...form.offers, newOffer(kind)] })}
                >
                  {t(isSold(kind) ? 'offer.add-price' : 'offer.add-invite')}
                </Button>
                {full ? (
                  <span className="text-sm text-fg-muted">
                    {t('full-offers', { max: library.limits.offers })}
                  </span>
                ) : null}
              </div>
            )}
          </WayBlock>
        );
      })}
    </div>
  );
}

export function OfferFields({
  offer,
  path,
  onChange,
  text,
  issues,
  disabled,
}: Omit<PartProps, 'refs'> & {
  readonly offer: OfferForm;
  readonly path: string;
  readonly onChange: (offer: OfferForm) => void;
}) {
  const t = useTranslations('memberships.builder');
  const locale = useLocale();
  const boundsOf = (name: keyof typeof OFFER_BOUNDS) =>
    t('range', {
      min: numberFormat(locale).format(OFFER_BOUNDS[name].min),
      max: numberFormat(locale).format(OFFER_BOUNDS[name].max),
    });
  const number = (name: keyof typeof OFFER_BOUNDS, help = boundsOf(name)) => (
    <TextField
      label={t(`offer.${name}`)}
      inputMode="numeric"
      autoComplete="off"
      value={offer[name]}
      disabled={disabled}
      {...(issues.has(`${path}.${name}`)
        ? { error: t('error.number', { bounds: help }) }
        : { help })}
      onChange={(event) => onChange({ ...offer, [name]: event.target.value })}
    />
  );
  return (
    <div className="@container">
      <div className="grid gap-4 @[28rem]:grid-cols-2 @[46rem]:grid-cols-4">
        {isSold(offer.kind) ? (
          <TextField
            label={t('offer.price')}
            inputMode="decimal"
            autoComplete="off"
            prefix={text.symbol}
            value={offer.price}
            disabled={disabled}
            {...(issues.has(`${path}.price`)
              ? { error: t('error.price') }
              : { help: t('offer.price-help') })}
            onChange={(event) => onChange({ ...offer, price: event.target.value })}
          />
        ) : null}
        {number('months')}
        {/* A trial is free time before a fee; a pass is paid once, at the start. */}
        {offer.kind === 'pass' && offer.trialDays === '0' ? null : number('trialDays')}
        {number('capacity', `${boundsOf('capacity')}. ${t('empty-no-limit')}`)}
      </div>
    </div>
  );
}

export function BenefitsPart({
  form,
  set,
  library,
  audience,
  only,
  ...part
}: PlanPartProps & {
  /** Shows only this benefit, without Add and Remove (the pass drawer's coupons). */
  readonly only?: string;
}) {
  const t = useTranslations('memberships.builder');
  const pieces = piecesFor(library.benefits, audience);
  const cards = form.benefits.map((benefit, index) =>
    only !== undefined && benefit.key !== only ? null : (
      <PieceCard
        key={benefit.uid}
        {...part}
        piece={pieces.find((piece) => piece.key === benefit.key)}
        form={benefit}
        path={`benefits.${index}`}
        onChange={(next) =>
          set({ benefits: form.benefits.map((each, at) => (at === index ? next : each)) })
        }
        {...(only === undefined
          ? {
              onRemove: () => set({ benefits: form.benefits.filter((_, at) => at !== index) }),
            }
          : {})}
      />
    ),
  );
  if (only !== undefined) return <>{cards}</>;
  return (
    <Block title={t('tab.benefits')}>
      {form.benefits.length === 0 ? (
        <p className="m-0 text-fg-muted">{t('benefits.empty')}</p>
      ) : null}
      {cards}
      {part.disabled ? null : (
        <div>
          <AddPieceMenu
            label={t('benefits.add')}
            pieces={pieces}
            taken={form.benefits.map((benefit) => benefit.key)}
            disabled={form.benefits.length >= library.limits.benefits}
            onAdd={(piece) => set({ benefits: [...form.benefits, newPiece(piece)] })}
          />
        </div>
      )}
    </Block>
  );
}

export function RemindersField({
  form,
  set,
  issues,
  disabled,
}: Pick<PlanPartProps, 'form' | 'set' | 'issues' | 'disabled'>) {
  const t = useTranslations('memberships.builder');
  return (
    <TextField
      label={t('life.reminders')}
      autoComplete="off"
      value={form.reminderDays}
      disabled={disabled}
      {...(issues.has('lifeCycle.reminderDays')
        ? { error: t('error.reminders') }
        : { help: t('life.reminders-help') })}
      onChange={(event) => set({ reminderDays: event.target.value })}
    />
  );
}

export function LifeCyclePart({ form, set, library, audience, ...part }: PlanPartProps) {
  const t = useTranslations('memberships.builder');
  const { issues, disabled } = part;
  return (
    <div className="flex flex-col gap-6">
      <Block title={t('life.title')}>
        <div className="@container">
          <div className="grid gap-4 @[28rem]:grid-cols-2 @[46rem]:grid-cols-3">
            {(['lengthDays', 'graceDays'] as const).map((name) => (
              <TextField
                key={name}
                label={t(`life.${name}`)}
                inputMode="numeric"
                autoComplete="off"
                value={form[name]}
                disabled={disabled}
                {...(issues.has(`lifeCycle.${name}`)
                  ? { error: t(`error.${name}`) }
                  : { help: t(`life.${name}-help`) })}
                onChange={(event) => set({ [name]: event.target.value })}
              />
            ))}
            <RemindersField form={form} set={set} issues={issues} disabled={disabled} />
          </div>
        </div>
      </Block>
      <Block title={t('life.stay')}>
        {form.stay.items.length === 0 ? (
          <p className="m-0 text-fg-muted">{t('life.stay-empty')}</p>
        ) : null}
        <ConditionTreeEditor
          {...part}
          label={t('life.stay')}
          tree={form.stay}
          path="stayConditions"
          pieces={piecesFor(library.conditions, audience)}
          max={library.limits.conditions}
          onChange={(stay) => set({ stay })}
        />
      </Block>
    </div>
  );
}

/** Every piece the draft uses that is not in the library or does not work yet. */
export function waitingPieces(content: PlanContent, library: Library): readonly string[] {
  const names = new Set<string>();
  const look = (key: string, side: 'conditions' | 'benefits') => {
    const piece = library[side].find((each) => each.key === key);
    if (piece?.state !== 'available') names.add(piece?.label ?? key);
  };
  for (const tree of [content.audience, content.entryConditions, content.stayConditions]) {
    for (const item of tree.items) {
      for (const use of 'items' in item ? item.items : [item]) look(use.key, 'conditions');
    }
  }
  for (const use of content.benefits) look(use.key, 'benefits');
  return [...names];
}

/** The whole draft on one page, as it would be saved, with a way to each part. */
export function ReviewPart({
  content,
  library,
  audience,
  text,
  isDefault,
  languages,
  disabled,
  onOpen,
}: {
  readonly content: PlanContent;
  readonly library: Library;
  readonly audience: Audience;
  readonly text: PlanPartProps['text'];
  readonly isDefault: boolean;
  readonly languages: readonly LanguageOption[];
  /** Nothing can be changed: each part can only be looked at. */
  readonly disabled: boolean;
  readonly onOpen: (tab: PlanTab) => void;
}) {
  const locale = useLocale();
  const t = useTranslations('memberships.builder');
  const waiting = waitingPieces(content, library);
  const { names, visibility, tone } = content.presentation;
  const untranslated = languages.filter((each) => (names[each.code] ?? '') === '');
  const life = content.lifeCycle;
  const parts: readonly {
    readonly tab: PlanTab;
    readonly rows: readonly { readonly label: string; readonly value: ReactNode }[];
  }[] = [
    {
      tab: 'details',
      rows: [
        ...Object.entries(names).map(([code, name]) => ({
          label: t('review.name', {
            language: languages.find((each) => each.code === code)?.name ?? code,
          }),
          value: <bdi>{name}</bdi>,
        })),
        { label: t('details.tone'), value: text.option(tone) },
        {
          label: t('details.visible'),
          value: visibility === 'public' ? t('on') : t('off'),
        },
      ],
    },
    {
      tab: 'audience',
      rows: [
        {
          label: t('audience.title'),
          value: text.treeText(content.audience) ?? t('audience.everyone', { audience }),
        },
      ],
    },
    {
      tab: 'ways-in',
      rows: [
        ...(isDefault ? [{ label: t('col.default'), value: t('ways.default') }] : []),
        {
          label: t('ways.by-conditions', { audience }),
          value: text.treeText(content.entryConditions) ?? t('off'),
        },
        ...[...new Set(content.offers.map((offer) => offer.kind))].map((kind) => ({
          label: text.offerKind(kind),
          value: partsText(
            content.offers.filter((offer) => offer.kind === kind).map(text.offerText),
            locale,
            '; ',
          ),
        })),
      ],
    },
    {
      tab: 'benefits',
      rows:
        content.benefits.length === 0
          ? [{ label: t('tab.benefits'), value: t('none') }]
          : content.benefits.map((use) => ({
              label: library.benefits.find((piece) => piece.key === use.key)?.label ?? use.key,
              value: text.benefitText(use),
            })),
    },
    {
      tab: 'life-cycle',
      rows: [
        {
          label: t('life.lengthDays'),
          value:
            life.lengthDays === null
              ? t('life.no-end')
              : t('unit.days', { count: life.lengthDays }),
        },
        { label: t('life.graceDays'), value: t('unit.days', { count: life.graceDays }) },
        {
          label: t('life.reminders'),
          value: listText(life.reminderDays.map(String), locale) || t('none'),
        },
        {
          label: t('life.stay'),
          value: text.treeText(content.stayConditions) ?? t('life.stay-empty'),
        },
      ],
    },
  ];
  return (
    <div className="flex flex-col gap-6">
      {waiting.length > 0 || untranslated.length > 0 ? (
        <Banner tone="attention">
          <p className="m-0 font-medium">{t('review.before-live')}</p>
          <ul className="mt-1 mb-0 list-disc ps-5">
            {waiting.length > 0 ? (
              <li>{t('review.waiting', { pieces: listText(waiting, locale) })}</li>
            ) : null}
            {untranslated.length > 0 ? (
              <li>
                {t('review.untranslated', {
                  languages: listText(
                    untranslated.map((each) => each.name),
                    locale,
                  ),
                })}
              </li>
            ) : null}
          </ul>
        </Banner>
      ) : null}
      {parts.map(({ tab, rows }) => (
        <Block
          key={tab}
          title={t(`tab.${tab}`)}
          action={
            <Button
              variant="link"
              aria-label={t(disabled ? 'review.view-part' : 'review.open', {
                part: t(`tab.${tab}`),
              })}
              onClick={() => onOpen(tab)}
            >
              {t(disabled ? 'review.view' : 'edit')}
            </Button>
          }
        >
          <DataList missing="-" rows={rows} />
        </Block>
      ))}
    </div>
  );
}

/** Draft, live and default state of a plan, beside its name. */
export function PlanBadges({
  plan,
}: {
  readonly plan: {
    readonly isDefault: boolean;
    readonly retiredAt: string | null;
    readonly hasDraft: boolean;
  };
}) {
  const t = useTranslations('memberships.builder');
  return (
    <>
      {plan.isDefault ? <Badge tone="info">{t('col.default')}</Badge> : null}
      {plan.hasDraft ? <Badge tone="attention">{t('draft')}</Badge> : null}
      {plan.retiredAt === null ? null : <Badge tone="neutral">{t('status.retired')}</Badge>}
    </>
  );
}
