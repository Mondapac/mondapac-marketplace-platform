import { Badge, Banner, Card, formatCount, Icon } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { CERTIFICATES_PATH } from '../certificates/types.ts';
import { allChanged, askedOf } from './asked-changes.ts';
import { AskedList } from './asked-list.tsx';
import { ButtonLink } from './button-link.tsx';
import { SetupHeading } from './heading-focus.tsx';
import { StepMark } from './step-mark.tsx';
import { stepViews, type StepState, type StepView } from './step-states.ts';
import { currentStep, SETUP_STEPS, stepHref, stepNumber } from './steps.ts';
import { placeOfZone } from './store-time.ts';
import { RefreshOnFocus } from './refresh-on-focus.tsx';
import type { PrepareStep } from './prepare-steps.ts';
import { PrepareCard, SentCard } from './waiting-cards.tsx';
import type { MyFile } from './types.ts';
import { usePanelFormat } from '../shared/use-panel-format.ts';

type HubState =
  | 'details-incomplete'
  | 'ready'
  | 'outside-area'
  | 'awaiting-review'
  | 'changes-needed'
  | 'apply-again'
  | 'not-approved';

const STATE_TEXT: Record<StepState, string> = {
  done: 'account.step-done',
  todo: 'account.step-todo',
  needs: 'account.step-needs',
  waiting: 'account.status-waiting',
};
const STATE_TONE: Record<StepState, string> = {
  done: 'text-success-fg',
  todo: 'text-fg-muted',
  needs: 'text-attention-fg',
  waiting: 'text-fg-muted',
};
const BADGE_TONE = {
  'details-incomplete': 'neutral',
  ready: 'info',
  'outside-area': 'attention',
  'awaiting-review': 'info',
  'changes-needed': 'attention',
  'apply-again': 'critical',
  'not-approved': 'critical',
} as const;
const BANNER_TONE = {
  'details-incomplete': 'info',
  ready: 'info',
  'outside-area': 'attention',
  'awaiting-review': 'info',
  'changes-needed': 'attention',
  'apply-again': 'attention',
  'not-approved': 'attention',
} as const;

function withdrawnKey(withdrawal: NonNullable<MyFile['latestWithdrawal']>): string {
  if (withdrawal.cause === 'reapply-refused') return 'account.withdrawn-refused';
  return withdrawal.byKind === 'seller' || withdrawal.cause === 'cancelled'
    ? 'account.withdrawn-self'
    : 'account.withdrawn';
}

/** The state the hub shows for the API's one status; anything else reads as details still needed. */
function hubStateOf(file: MyFile, derived: HubState): HubState {
  // A rejected seller who may apply again, whichever of the two statuses the API gives it.
  if (
    file.mayApplyAgain === true &&
    (file.status === 'not-approved' || file.status === 'changes-needed')
  ) {
    return 'apply-again';
  }
  switch (file.status) {
    case 'awaiting-review':
      return 'awaiting-review';
    case 'changes-needed':
      return 'changes-needed';
    case 'not-approved':
      return 'not-approved';
    case 'outside-service-area':
      return 'outside-area';
    case 'ready-to-submit':
      // Not while the register does not know the number: it cannot be sent then.
      return file.registerResult === 'not-matched' ? derived : 'ready';
    case 'details-incomplete':
      return derived;
    default:
      // A status this panel has no words for yet (file check): never "ready".
      return 'details-incomplete';
  }
}

function Row({
  mark = '',
  title,
  state,
  detail,
  href,
}: {
  /** The step's number; nothing for what is not a step. */
  readonly mark?: string;
  readonly title: string;
  readonly state: StepState;
  readonly detail?: string | undefined;
  readonly href?: string | undefined;
}) {
  const t = useTranslations('sellers');
  const body = (
    <>
      <StepMark label={mark} done={state === 'done'} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium text-fg">{title}</span>
        {/* What is left says more than "To do"; only what needs attention has both lines. */}
        {detail === undefined || state === 'needs' ? (
          <span className={`text-sm ${STATE_TONE[state]}`}>{t(STATE_TEXT[state])}</span>
        ) : null}
        {detail === undefined ? null : <span className="text-sm text-fg-muted">{detail}</span>}
      </span>
      {href ? <Icon name="chevron-right" className="text-icon-muted" /> : null}
    </>
  );
  const row = 'flex items-center gap-3 py-3';
  return (
    <li>
      {href ? (
        <Link href={href} className={`${row} hover:underline`}>
          {body}
        </Link>
      ) : (
        <div className={row}>{body}</div>
      )}
    </li>
  );
}

/** S1: where the seller stands and the checklist of what to do next (sellers ux 3.1 S1, 3.3). */
export function SetupHub({
  file,
  csrfToken,
  certificates = false,
  rejectionReason = null,
  identifierLabelKey,
  prepare = [],
  supportEmail = '',
}: {
  readonly file: MyFile;
  readonly csrfToken: string;
  /**
   * The member may see certificates: the hub shows their way in (ux.md 1.4 item 1). A seller may
   * send a certificate with the application, but needs none to submit it.
   */
  readonly certificates?: boolean;
  /**
   * Why the application was rejected, exactly as the reviewer wrote it. The API sends it to the
   * Seller Owner only; null for anyone else, and when there is nothing to show.
   */
  readonly rejectionReason?: string | null;
  /** The Market's own name for the business number. */
  readonly identifierLabelKey?: string;
  /** What the seller may prepare while its application waits. */
  readonly prepare?: readonly PrepareStep[];
  /** Empty: no way to write to us is shown. */
  readonly supportEmail?: string;
}) {
  const t = useTranslations('sellers');
  const tc = useTranslations('certification');
  const locale = useLocale();
  const format = usePanelFormat();
  const zone = file.timezone?.operatingTimezone;
  const outside = file.outsideServiceArea === true;
  // While an application waits nothing is asked of the seller: it was sent under the rules of its
  // day. The steps give way to what can be prepared and to what we have (sign-up PR 3.2).
  const waiting = file.status === 'awaiting-review';
  const missing = waiting ? [] : file.missing;
  // A number the register does not know holds the application back like a missing detail.
  const allDone = missing.length === 0 && (waiting || file.registerResult !== 'not-matched');
  const derived: HubState = outside ? 'outside-area' : allDone ? 'ready' : 'details-incomplete';
  const state = hubStateOf(file, derived);
  const canSubmit =
    state === 'ready' ||
    ((state === 'changes-needed' || state === 'apply-again') && allDone && !outside);
  // The one thing to do next: the first unfinished step, or sending once every detail is there.
  const current = currentStep(missing, waiting ? null : file.registerResult);
  const asked = askedOf(file);
  // The list of what to change has its own button to send.
  const goOn =
    !(asked.length > 0 && canSubmit) &&
    !waiting &&
    state !== 'not-approved' &&
    (canSubmit || !allDone);
  const progress = { current: stepNumber(current), total: SETUP_STEPS.length };
  const when = (iso: string, style: 'date' | 'dateTime') =>
    format.dateTime(new Date(iso), {
      dateStyle: 'medium',
      ...(style === 'dateTime' ? { timeStyle: 'short' as const } : {}),
      ...(zone === undefined ? {} : { timeZone: zone }),
    });
  // The day in the seller's own zone, which is named (ADR-0071 decision 5.2).
  const dueAt = file.submission?.reviewDueAt ?? null;
  const answer =
    dueAt === null || zone === undefined
      ? null
      : file.submission?.reviewLate === true
        ? t('account.answer-late')
        : t('account.answer-by', {
            day: format.dateTime(new Date(dueAt), {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
              timeZone: zone,
            }),
            place: placeOfZone(zone),
          });
  const withdrawal = file.latestWithdrawal;
  const readyAgain = state === 'changes-needed' && canSubmit && allChanged(asked);
  const detailOf = (step: StepView): string | undefined => {
    if (step.key === 'review') return canSubmit ? undefined : t('account.submit-later');
    const left = step.left === 0 ? null : t('account.detail-fields-left', { count: step.left });
    switch (step.reason) {
      case 'not-in-area':
        return t('account.detail-not-in-area');
      case 'number':
        return t('account.detail-number');
      case 'asked':
        return [t('asked.step', { count: step.asked }), ...(left === null ? [] : [left])].join(
          ' · ',
        );
      default:
        return left ?? undefined;
    }
  };
  const continueRow = (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <ButtonLink href={stepHref(current)} variant="primary">
        {t('account.continue', progress)}
      </ButtonLink>
      <p className="text-sm text-fg-muted">{t(`steps.${current}`)}</p>
    </div>
  );
  const steps = (
    <Card title={t('account.steps')}>
      <ol className="-my-3 flex flex-col divide-y divide-line">
        <Row title={t('account.account-created')} state="done" />
        <Row title={t('account.email-confirmed')} state="done" />
        {stepViews(file, canSubmit).map((step) => (
          <Row
            key={step.key}
            mark={formatCount(stepNumber(step.key), false, locale)}
            title={t(`steps.${step.key}`)}
            state={step.state}
            detail={detailOf(step)}
            // Every step but the last one opens, whatever is saved.
            href={step.key === 'review' && !canSubmit ? undefined : stepHref(step.key)}
          />
        ))}
        <Row title={t('account.review')} state="todo" />
      </ol>
    </Card>
  );
  return (
    <div className="flex flex-col gap-5">
      <RefreshOnFocus />
      <div className="flex flex-wrap items-center gap-3">
        <SetupHeading title={t('account.title')} />
        <Badge tone={BADGE_TONE[state]}>{t(`account.badge.${state}`)}</Badge>
      </div>
      {/* What to do now comes first to read; from 1200 px it stands at the side of the steps. */}
      <div className="grid grid-cols-1 items-start gap-5 min-[75rem]:grid-cols-[minmax(0,1fr)_20rem] min-[75rem]:grid-rows-[auto_1fr] min-[75rem]:gap-x-6 min-[106.25rem]:grid-cols-[minmax(0,1fr)_22.5rem]">
        <div className="flex min-w-0 flex-col gap-5 min-[75rem]:col-start-2">
          <Banner
            tone={BANNER_TONE[state]}
            title={t(readyAgain ? 'asked.banner-done-title' : `account.banner.${state}.title`)}
          >
            {t(
              state === 'changes-needed' && asked.length > 0
                ? readyAgain
                  ? 'asked.banner-done'
                  : 'asked.banner'
                : `account.banner.${state}.body`,
            )}
          </Banner>
          {goOn && asked.length === 0 ? continueRow : null}
          {waiting && file.submission !== null ? (
            <div className="flex flex-col gap-1">
              {answer === null ? null : <p className="font-medium text-fg">{answer}</p>}
              <p className="text-sm text-fg-muted">
                {t('account.submitted-on', {
                  dateTime: when(file.submission.submittedAt, 'dateTime'),
                })}
              </p>
            </div>
          ) : null}
          {!waiting && withdrawal !== null ? (
            <Banner tone="info">
              {t(withdrawnKey(withdrawal), { date: when(withdrawal.at, 'date') })}
            </Banner>
          ) : null}
        </div>
        <div className="flex min-w-0 flex-col gap-5 min-[75rem]:col-start-1 min-[75rem]:row-span-2 min-[75rem]:row-start-1">
          {asked.length > 0 ? (
            <AskedList
              asked={asked}
              identifierLabelKey={identifierLabelKey}
              canSubmit={canSubmit}
            />
          ) : null}
          {goOn && asked.length > 0 ? (
            <Card title={t('asked.missing-title')}>
              <p className="text-sm text-fg-muted">{t('asked.missing-body')}</p>
              {continueRow}
            </Card>
          ) : null}
          {!waiting && rejectionReason !== null ? (
            <Card title={t('account.rejection.title')}>
              <p className="break-words whitespace-pre-wrap text-fg">
                <bdi>{rejectionReason}</bdi>
              </p>
              <p className="text-sm text-fg-muted">{t('account.rejection.note')}</p>
            </Card>
          ) : null}
          {waiting ? (
            <>
              {prepare.length === 0 ? null : <PrepareCard steps={prepare} />}
              <SentCard
                file={file}
                csrfToken={csrfToken}
                identifierLabelKey={identifierLabelKey}
                supportEmail={supportEmail}
              />
            </>
          ) : (
            steps
          )}
        </div>
        {certificates ? (
          <div className="min-w-0 min-[75rem]:col-start-2">
            <Card title={tc('seller.title')}>
              <p className="text-sm text-fg-muted">
                {tc(waiting ? 'setup.waiting' : 'setup.line')}
              </p>
              <Link
                href={CERTIFICATES_PATH}
                className="inline-flex min-h-11 items-center self-start font-medium text-link underline-offset-2 hover:underline lg:min-h-0"
              >
                {tc('action.add')}
              </Link>
            </Card>
          </div>
        ) : null}
      </div>
    </div>
  );
}
