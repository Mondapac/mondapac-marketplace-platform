'use client';

import { Banner, Button, Dialog, RadioGroup } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { certificateProblemOf } from './errors.ts';
import {
  certificatePath,
  certificateSuggestIssuerPath,
  lacksIssuer,
  typeName,
  type CertificateSummary,
  type CertificateTypeOption,
} from './types.ts';

/**
 * "Add a certificate" (design section 6, CS2): one choice and Start, which creates the draft on
 * the server and opens its form. A type that already has an open certificate cannot be chosen;
 * the dialog links to that certificate instead. A type that needs an issuer and has none is not a
 * choice either: the dialog says so before anything is filled in, and "Suggest an issuer" starts
 * the draft and opens its issuer request (the request shows on that draft).
 */
export function StartCertificateDialog({
  open,
  types,
  blocking,
  csrfToken,
  onClose,
}: {
  readonly open: boolean;
  readonly types: readonly CertificateTypeOption[];
  /** The open certificate of each type that has one (type code to the certificate). */
  readonly blocking: ReadonlyMap<string, CertificateSummary>;
  readonly csrfToken: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const addable = types.filter((type) => !blocking.has(type.code));
  const free = addable.filter((type) => !lacksIssuer(type));
  const waiting = addable.filter(lacksIssuer);
  const [picked, setChoice] = useState<string>(free[0]?.code ?? '');
  // A refresh behind the dialog can take the picked type away (its last issuer was closed).
  const choice = free.some((type) => type.code === picked) ? picked : (free[0]?.code ?? '');
  /** The type whose draft is being created; null when idle. */
  const [starting, setStarting] = useState<string | null>(null);
  const pending = starting !== null;
  const [problem, setProblem] = useState<string | null>(null);
  const busy = useRef(false);
  const nameOf = (type: CertificateTypeOption) => typeName(type.names, type.code, locale);

  async function start(code: string, suggestIssuer = false) {
    if (busy.current || code === '') return;
    busy.current = true;
    setStarting(code);
    setProblem(null);
    const result = await callApi<CertificateSummary>(
      'POST',
      'certification/seller/certificates',
      { typeCode: code },
      csrfToken,
    );
    if (result.ok) {
      const { certificateId } = result.body;
      router.push(
        suggestIssuer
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
    const chosen = types.find((type) => type.code === code);
    const found = certificateProblemOf(result.failure);
    setProblem(t(found.key, { type: chosen === undefined ? code : nameOf(chosen) }));
    // Another tab started one, or the type was closed: the list behind shows the latest state.
    if (found.then !== undefined || result.failure.code === 'certificate.exists') router.refresh();
  }

  return (
    <Dialog
      open={open}
      title={t('certification.add.title')}
      onClose={pending ? () => undefined : onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            {t('certification.action.cancel')}
          </Button>
          {free.length === 0 ? null : (
            <Button
              onClick={() => void start(choice)}
              loading={starting === choice}
              disabled={pending}
            >
              {t('certification.add.start')}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {problem === null ? null : (
          <div aria-live="polite">
            <Banner tone="critical">{problem}</Banner>
          </div>
        )}
        {addable.length === 0 ? (
          <p className="text-sm text-fg-muted">{t('certification.add.all-open')}</p>
        ) : free.length === 0 ? null : (
          <RadioGroup
            legend={t('certification.add.choose.help')}
            name="certificate-type"
            value={choice}
            onChange={setChoice}
            disabled={pending}
            options={free.map((type) => ({
              value: type.code,
              label: nameOf(type),
              help: needsLine(t, type),
            }))}
          />
        )}
        {waiting.length === 0 ? null : (
          <Banner tone="info" title={t('certification.add.no-issuer.title')}>
            <p>{t('certification.add.no-issuer.body', { count: waiting.length })}</p>
            <ul className="mt-2 flex flex-col gap-2">
              {waiting.map((type) => (
                <li
                  key={type.code}
                  className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2"
                >
                  <span className="min-w-0 font-medium wrap-anywhere">{nameOf(type)}</span>
                  <Button
                    variant="secondary"
                    aria-label={t('certification.add.no-issuer.suggest-for', {
                      type: nameOf(type),
                    })}
                    onClick={() => void start(type.code, true)}
                    loading={starting === type.code}
                    disabled={pending}
                  >
                    {t('certification.add.no-issuer.suggest')}
                  </Button>
                </li>
              ))}
            </ul>
          </Banner>
        )}
        {[...blocking.entries()].map(([code, certificate]) => {
          const type = types.find((item) => item.code === code);
          if (type === undefined) return null;
          return (
            <p key={code} className="text-sm text-fg-muted">
              <span className="font-medium text-fg">{nameOf(type)}</span>
              {' · '}
              {t('certification.add.exists', { type: nameOf(type) })}{' '}
              <Link
                href={certificatePath(certificate.certificateId)}
                className="font-medium text-link underline"
              >
                {t('certification.add.open-it')}
              </Link>
            </p>
          );
        })}
      </div>
    </Dialog>
  );
}

/** What the type asks for, from its form settings (design section 6, sample 3). */
export function needsLine(
  t: (key: string, values?: Record<string, string>) => string,
  type: CertificateTypeOption,
): string {
  if (type.verificationMode === 'SELF_DECLARATION') return t('certification.add.needs-self');
  return t('certification.add.needs', {
    issuer: type.requiresIssuerRegistry ? 'yes' : 'no',
    expiry: type.requiresExpiry ? 'yes' : 'no',
    document: type.requiresDocument ? 'yes' : 'no',
  });
}
