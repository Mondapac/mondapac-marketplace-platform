'use client';

import { Banner, Button, SettingsDrawer, TextField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useDrawerLabels } from '../../settings/drawer-labels.ts';
import { newOffer, offersSent, type DraftForm, type OfferForm } from './draft-form.ts';
import {
  BenefitsPart,
  EntryPart,
  OfferFields,
  RemindersField,
  type PlanPartProps,
} from './plan-parts.tsx';
import { planHref, type BuilderPlan, type Library, type Program, type RefLists } from './types.ts';
import { usePieceText } from './use-piece-text.ts';
import { usePlanDraft } from './use-plan-draft.ts';

// The drawers of a program's one-page view. Each edits the same draft as the plan's own page and
// sends all of it at the version seen, so the two can never drift apart.

interface DrawerProps {
  readonly program: Program;
  readonly plan: BuilderPlan;
  readonly library: Library;
  readonly refs: RefLists;
  readonly csrfToken: string;
  readonly onSaved: (plan: BuilderPlan) => void;
  readonly onClose: () => void;
}

/** The coupons of a pass are a benefit of its plan. */
const COUPONS = 'promotions.coupon-pack';

function DraftDrawer({
  title,
  begin,
  shows,
  children,
  program,
  plan,
  library,
  refs,
  csrfToken,
  onSaved,
  onClose,
}: DrawerProps & {
  readonly title: string;
  readonly begin?: (form: DraftForm) => DraftForm;
  /** Whether the drawer has the field of an issue; any other is on the plan's page only. */
  readonly shows: (path: string, form: DraftForm) => boolean;
  readonly children: (part: PlanPartProps) => ReactNode;
}) {
  const t = useTranslations('memberships.builder');
  const te = useTranslations('memberships.error');
  const labels = useDrawerLabels(t('save'));
  const text = usePieceText(library, refs);
  const draft = usePlanDraft(plan, library, csrfToken, onSaved, begin);
  const [elsewhere, setElsewhere] = useState(false);
  const [told, setTold] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  const alert = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (told === 0) return;
    const field = body.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    (field ?? alert.current)?.focus();
  }, [told]);

  async function save() {
    setElsewhere(false);
    const outcome = await draft.save();
    if (outcome === 'saved') {
      toast.success(t('saved'));
      onClose();
      return;
    }
    if (outcome !== 'refused') {
      setElsewhere([...outcome.keys()].some((path) => !shows(path, draft.form)));
    }
    setTold((n) => n + 1);
  }

  const stale = draft.problem === 'draft-stale';
  return (
    <SettingsDrawer
      open
      title={title}
      labels={labels}
      pending={draft.pending}
      dirty={draft.dirty}
      onClose={onClose}
      onSubmit={() => void save()}
      notice={
        draft.problem === null && !elsewhere ? undefined : (
          <div ref={alert} tabIndex={-1} className="outline-none">
            <Banner tone="critical">
              <p className="m-0">
                {elsewhere ? t('error.elsewhere') : te(draft.problem as 'draft-stale')}
              </p>
              {elsewhere ? (
                <a className="text-link underline" href={planHref(program.id, plan.id)}>
                  {t('open-plan', { name: plan.name })}
                </a>
              ) : null}
              {stale ? (
                <Button
                  className="mt-2"
                  variant="secondary"
                  loading={draft.pending}
                  onClick={() => void draft.reload().then(onClose)}
                >
                  {t('load-latest')}
                </Button>
              ) : null}
            </Banner>
          </div>
        )
      }
    >
      <div ref={body} className="flex flex-col gap-6">
        {children({
          form: draft.form,
          set: draft.set,
          library,
          audience: program.audience,
          text,
          refs,
          issues: draft.issues,
          disabled: draft.pending,
        })}
      </div>
    </SettingsDrawer>
  );
}

/** A level: its name, the conditions to enter and its benefits. */
export function LevelDrawer(props: DrawerProps) {
  const t = useTranslations('memberships.builder');
  const { library, plan } = props;
  const namePath = `presentation.names.${library.defaultLocale}`;
  return (
    <DraftDrawer
      {...props}
      title={t('edit-name', { name: plan.name })}
      shows={(path) =>
        path === namePath || path.startsWith('entryConditions') || path.startsWith('benefits')
      }
    >
      {(part) => (
        <>
          <TextField
            label={t('details.name')}
            value={part.form.names[library.defaultLocale] ?? ''}
            disabled={part.disabled}
            error={
              part.issues.has(namePath)
                ? t('error.name-length', { max: library.limits.nameLength })
                : undefined
            }
            onChange={(event) =>
              part.set({
                names: { ...part.form.names, [library.defaultLocale]: event.target.value },
              })
            }
          />
          <EntryPart {...part} isDefault={plan.isDefault} />
          <BenefitsPart {...part} />
        </>
      )}
    </DraftDrawer>
  );
}

/** One price of a pass or a fee. `index` is its place in the plan's offers; null adds one. */
export function OfferDrawer({
  kind,
  index,
  ...props
}: DrawerProps & { readonly kind: string; readonly index: number | null }) {
  const t = useTranslations('memberships.builder');
  const { plan } = props;
  const offerOf = (form: DraftForm): OfferForm | undefined =>
    index === null ? form.offers.filter((offer) => offer.kind === kind).at(-1) : form.offers[index];
  const pathOf = (form: DraftForm) => {
    const offer = offerOf(form);
    return offer === undefined ? '' : `offers.${offersSent(form).indexOf(offer)}`;
  };
  const couponsPath = (form: DraftForm) =>
    `benefits.${form.benefits.findIndex((benefit) => benefit.key === COUPONS)}`;
  return (
    <DraftDrawer
      {...props}
      title={t(index === null ? 'offer.new' : 'offer.edit', {
        kind,
        plan: plan.name,
      })}
      {...(index === null
        ? {
            begin: (form: DraftForm) => ({
              ...form,
              offers: [...form.offers, newOffer(kind)],
              offersOn: [...new Set([...form.offersOn, kind])],
            }),
          }
        : {})}
      shows={(path, form) =>
        path.startsWith(pathOf(form)) ||
        path.startsWith(couponsPath(form)) ||
        path === 'lifeCycle.reminderDays'
      }
    >
      {(part) => {
        const offer = offerOf(part.form);
        if (offer === undefined) return null;
        return (
          <>
            <OfferFields
              offer={offer}
              path={pathOf(part.form)}
              text={part.text}
              issues={part.issues}
              disabled={part.disabled}
              onChange={(next) =>
                part.set({
                  offers: part.form.offers.map((each) => (each.uid === offer.uid ? next : each)),
                })
              }
            />
            <BenefitsPart {...part} only={COUPONS} />
            <RemindersField {...part} />
          </>
        );
      }}
    </DraftDrawer>
  );
}
