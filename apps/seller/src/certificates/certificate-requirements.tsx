'use client';

import {
  Badge,
  Banner,
  Button,
  FormActionBar,
  LinkButton,
  SettingsPage,
  SettingsSection,
  SettingsViewOnlyBanner,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { REQUEST_CHANGE_HREF } from '../store-profile/business-activities.ts';
import { certificateProblemOf } from './errors.ts';
import { activityNamesOf, fixedRowsOf, isClosedToSeller, isLimited } from './type-conditions.ts';
import {
  CERTIFICATES_PATH,
  certificatePath,
  certificateSuggestIssuerPath,
  lacksIssuer,
  marketText,
  typeName,
  type CertificateActivities,
  type CertificateRequirement,
  type CertificateSummary,
  type CertificateTypeOption,
} from './types.ts';
import { usePanelFormat } from '../shared/use-panel-format.ts';

/**
 * What one type asks for, before anything is started (certificate structure design, sample 6 and
 * the states of sample 9). It reads like the admin's "Preview as seller": guide, who can apply,
 * what you need, accepted issuers. "Start application" creates the draft and opens its form.
 *
 * Start is not offered when it could not lead anywhere: the type has an open certificate (the page
 * links to it), is for other business activities, or has no approved issuer ("Suggest an issuer"
 * then creates the draft and opens its issuer request: a request belongs to a draft).
 */
export function CertificateRequirements({
  type,
  existing,
  activities,
  canManage,
  csrfToken,
}: {
  readonly type: CertificateTypeOption;
  /** The seller's open certificate of this type; null when there is none. */
  readonly existing: CertificateSummary | null;
  readonly activities: CertificateActivities;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const format = usePanelFormat();
  const router = useRouter();
  const viewOnlyId = useId();
  /** What is being created: the draft, or the draft with its issuer request; null when idle. */
  const [starting, setStarting] = useState<'draft' | 'suggest' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const busy = useRef(false);
  const notices = useRef<HTMLDivElement>(null);

  // Start is at the end of a long page and its refusal is at the top: the focus goes there, which
  // also scrolls to it. A layout effect moves it in the commit that adds the message.
  useLayoutEffect(() => {
    if (problem !== null) notices.current?.focus();
  }, [problem]);

  const name = typeName(type.names, type.code, locale);
  const self = type.verificationMode === 'SELF_DECLARATION';
  const closed = existing === null && isClosedToSeller(type);
  const waiting = existing === null && !closed && lacksIssuer(type);
  const startable = existing === null && !closed && !waiting;
  const guide = marketText(type.guides, locale);
  const canApply = activityNamesOf(type, activities);
  const anyOf = (names: readonly string[]) => format.list(names, { type: 'disjunction' });
  const allOf = (names: readonly string[]) => format.list(names, { type: 'conjunction' });
  const reason = canManage ? undefined : viewOnlyId;

  async function start(kind: 'draft' | 'suggest') {
    if (busy.current || !canManage) return;
    busy.current = true;
    setStarting(kind);
    setProblem(null);
    const result = await callApi<CertificateSummary>(
      'POST',
      'certification/seller/certificates',
      { typeCode: type.code },
      csrfToken,
    );
    if (result.ok) {
      const { certificateId } = result.body;
      router.push(
        kind === 'suggest'
          ? certificateSuggestIssuerPath(certificateId)
          : certificatePath(certificateId),
      );
      return;
    }
    busy.current = false;
    setStarting(null);
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const found = certificateProblemOf(result.failure);
    setProblem(t(found.key, { ...found.values, type: name }));
    // Another tab started one, or the type changed: the page reads the latest state.
    if (found.then !== undefined || result.failure.code === 'certificate.exists') router.refresh();
  }

  const banners = [
    canManage ? null : (
      <div key="view-only" id={viewOnlyId}>
        <SettingsViewOnlyBanner title={t('settings.view-only.title')}>
          {t('certification.view-only.ask-owner')}
        </SettingsViewOnlyBanner>
      </div>
    ),
    // Once the page knows of the open certificate, its own message with the link says it.
    problem === null || existing !== null ? null : (
      <Banner key="problem" tone="critical">
        {problem}
      </Banner>
    ),
    existing === null ? null : (
      <Banner
        key="exists"
        tone="info"
        title={t('certification.requirements.exists.title', { type: name })}
      >
        <Link
          href={certificatePath(existing.certificateId)}
          className="font-medium text-link underline"
        >
          {t('certification.add.open-it')}
        </Link>
      </Banner>
    ),
    closed ? (
      <Banner
        key="not-eligible"
        tone="attention"
        title={t('certification.requirements.not-eligible.title')}
      >
        <p>
          {canApply.length === 0
            ? t('certification.requirements.not-eligible.some')
            : t('certification.requirements.not-eligible.listed', { activities: anyOf(canApply) })}
          {activities.held.length === 0 ? null : (
            <>
              {' '}
              {t('certification.requirements.not-eligible.yours', {
                activities: allOf(activities.held),
              })}
            </>
          )}
        </p>
        {activities.canAskForChange ? (
          <p className="mt-2">
            <Link href={REQUEST_CHANGE_HREF} className="font-medium text-link underline">
              {t('certification.requirements.not-eligible.ask')}
            </Link>
          </p>
        ) : null}
      </Banner>
    ) : null,
    waiting ? (
      <Banner key="no-issuer" tone="info" title={t('certification.requirements.no-issuer.title')}>
        <p>{t('certification.requirements.no-issuer.body')}</p>
      </Banner>
    ) : null,
    startable && type.eligibility === 'unknown' ? (
      <Banner key="unknown" tone="info">
        {t('certification.requirements.unknown')}
      </Banner>
    ) : null,
  ].filter((node) => node !== null);

  const helpOf = (row: ReturnType<typeof fixedRowsOf>[number]): readonly string[] => {
    if (row === 'issuer') {
      return type.issuers.length === 0 ? [] : [t('certification.requirements.help.issuer')];
    }
    if (row === 'document') return [t('certification.requirements.help.document')];
    if (row !== 'expiry') return [];
    const lines: string[] = [];
    if (typeof type.minDaysLeft === 'number') {
      lines.push(t('certification.requirements.help.min-days', { days: type.minDaysLeft }));
    }
    if (typeof type.maxValidityMonths === 'number') {
      lines.push(
        t('certification.requirements.help.max-validity', { months: type.maxValidityMonths }),
      );
    }
    return lines;
  };

  return (
    <SettingsPage
      title={t('certification.form.page-title', { type: name })}
      banner={
        banners.length === 0 ? undefined : (
          <div
            ref={notices}
            tabIndex={-1}
            className="flex scroll-mt-24 flex-col gap-3 outline-none"
          >
            {banners}
          </div>
        )
      }
      saveBar={
        startable || waiting ? (
          <div className="max-md:sticky max-md:bottom-[calc(var(--mp-size-bottom-bar)+env(safe-area-inset-bottom))] max-md:z-10 max-md:-mx-4 max-md:bg-surface max-md:px-4 max-md:pb-3">
            <FormActionBar>
              <LinkButton variant="secondary" href={CERTIFICATES_PATH}>
                {t('certification.requirements.back')}
              </LinkButton>
              {startable ? (
                <Button
                  onClick={() => void start('draft')}
                  loading={starting === 'draft'}
                  disabled={starting === 'suggest'}
                  softDisabled={!canManage}
                  aria-describedby={reason}
                >
                  {t('certification.requirements.start')}
                </Button>
              ) : (
                <Button
                  onClick={() => void start('suggest')}
                  loading={starting === 'suggest'}
                  softDisabled={!canManage}
                  aria-describedby={reason}
                >
                  {t('certification.requirements.no-issuer.suggest')}
                </Button>
              )}
            </FormActionBar>
          </div>
        ) : undefined
      }
    >
      {guide === null || guide.text.trim() === '' ? null : (
        <SettingsSection title={t('certification.requirements.guide')}>
          <p
            lang={guide.locale}
            dir="auto"
            className="px-5 py-4 text-sm whitespace-pre-line text-fg wrap-anywhere"
          >
            {guide.text}
          </p>
        </SettingsSection>
      )}
      {isLimited(type) && !closed ? (
        <SettingsSection title={t('certification.requirements.who')}>
          <p className="px-5 py-4 text-sm text-fg wrap-anywhere">
            {canApply.length === 0
              ? t('certification.requirements.who-some')
              : t('certification.requirements.who-listed', { activities: anyOf(canApply) })}
          </p>
        </SettingsSection>
      ) : null}
      <SettingsSection title={t('certification.requirements.need')}>
        <ul className="flex flex-col divide-y divide-line-row">
          {fixedRowsOf(type).map((row) => (
            <NeedRow
              key={row}
              title={t(`certification.requirements.always.${row}`)}
              help={helpOf(row)}
              required
            />
          ))}
          {(type.requirements ?? []).map((requirement) => (
            <RequirementRow key={requirement.key} requirement={requirement} />
          ))}
        </ul>
      </SettingsSection>
      {!self && type.requiresIssuerRegistry && type.issuers.length > 0 ? (
        <SettingsSection title={t('certification.requirements.issuers')}>
          <div className="flex flex-col items-start gap-3 px-5 py-4 text-sm">
            <ul className="grid w-full gap-x-6 gap-y-2 sm:grid-cols-2">
              {type.issuers.map((issuer) => (
                <li key={issuer.issuerId} dir="auto" className="min-w-0 text-fg wrap-anywhere">
                  <bdi>{issuer.displayName}</bdi>
                </li>
              ))}
            </ul>
            {startable && canManage ? (
              <Button
                variant="link"
                onClick={() => void start('suggest')}
                loading={starting === 'suggest'}
                disabled={starting === 'draft'}
              >
                {t('certification.requirements.not-listed')}
              </Button>
            ) : null}
          </div>
        </SettingsSection>
      ) : null}
      <SettingsSection title={t('certification.requirements.after')}>
        <p className="px-5 py-4 text-sm text-fg">
          {t(
            self
              ? 'certification.requirements.after-self'
              : 'certification.requirements.after-body',
          )}
        </p>
      </SettingsSection>
    </SettingsPage>
  );
}

function NeedRow({
  title,
  help,
  required,
  lang,
}: {
  readonly title: ReactNode;
  readonly help: readonly string[];
  readonly required: boolean;
  /** The language of a text the Market wrote; the panel's own words leave it out. */
  readonly lang?: string;
}) {
  const t = useTranslations();
  return (
    <li className="flex items-start justify-between gap-4 px-5 py-3 text-sm">
      <div lang={lang} dir={lang === undefined ? undefined : 'auto'} className="min-w-0 flex-1">
        <p className="font-medium text-fg wrap-anywhere">{title}</p>
        {help.map((line) => (
          <p key={line} className="mt-0.5 whitespace-pre-line text-fg-muted wrap-anywhere">
            {line}
          </p>
        ))}
      </div>
      <Badge tone={required ? 'info' : 'neutral'}>
        {t(
          required ? 'certification.requirements.required' : 'certification.requirements.optional',
        )}
      </Badge>
    </li>
  );
}

/** One requirement of the type, in the Market's words: its title, its help and its choices. */
function RequirementRow({ requirement }: { readonly requirement: CertificateRequirement }) {
  const locale = useLocale();
  const found = marketText(requirement.locales, locale);
  const choices = requirement.choices.map(
    (choice) => marketText(choice.labels, locale)?.text ?? choice.key,
  );
  const help = found?.text.help ?? '';
  return (
    <NeedRow
      lang={found?.locale}
      title={found?.text.title ?? requirement.key}
      help={[
        ...(help.trim() === '' ? [] : [help]),
        ...(choices.length === 0 ? [] : [choices.join(' / ')]),
      ]}
      required={requirement.required}
    />
  );
}
