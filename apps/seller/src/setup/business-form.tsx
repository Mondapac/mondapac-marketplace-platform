'use client';

import { Card, FieldStatus, RadioGroup, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent } from 'react';
import { useFocusFirstInvalid } from '../auth/use-focus-first-invalid.ts';
import {
  InviteCodeCard,
  useInviteCode,
  type InviteProgram,
} from '../referrals/invite-code-card.tsx';
import type { FormDescriptors, IdentifierSaved, MyFile, RegisterResult } from './types.ts';
import { sameNumber, samePhone, sameText } from './kept.ts';
import { askedOf, type AskedPart } from './asked-changes.ts';
import { AskedField, useFocusAsked } from './asked-field.tsx';
import { ProblemBanner } from './problem-banner.tsx';
import { StepActions } from './step-actions.tsx';
import { Pair, STEP_FORM, StepBody } from './step-layout.tsx';
import { SETUP_ROOT } from './steps.ts';
import { useStepSave } from './use-step-save.ts';
import { useWithdrawGuard } from './use-withdraw-guard.tsx';

/** What the tax question holds: the chosen option ('' for none) and the typed date. */
interface TaxValues {
  readonly answer: '' | 'yes' | 'no';
  readonly effectiveFrom: string;
}

const taxValuesOf = (saved: MyFile['taxRegistration']): TaxValues => ({
  answer: saved === null ? '' : saved.registered ? 'yes' : 'no',
  effectiveFrom: saved?.effectiveFrom ?? '',
});

const RESULT: Record<RegisterResult, { tone: 'success' | 'critical' | 'info'; key: string }> = {
  matched: { tone: 'success', key: 'sellers.number.status.matched' },
  'not-matched': { tone: 'critical', key: 'sellers.number.status.not-matched' },
  'could-not-be-checked': { tone: 'info', key: 'sellers.number.status.unavailable' },
};

const INPUTS = [
  'identifier',
  'registered',
  'effectiveFrom',
  'businessName',
  'phone',
  'contactEmail',
];
const isInput = (path: string) => INPUTS.includes(path);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Step 1: the business number, the GST question, the business name and the phone. The number is
 * sent last, because any other save after it makes the register's answer out of date. The register's
 * "no" keeps the seller here to read it; the next press goes on. While shops can invite shops, a
 * card asks for the code of the one that did; it is no part of the application, and is sent once the
 * details are saved.
 */
export function BusinessForm({
  file,
  descriptors,
  csrfToken,
  signInEmail,
  fix = null,
  invite: program = null,
}: {
  readonly file: MyFile;
  readonly descriptors: Pick<FormDescriptors, 'identifier' | 'phone'>;
  readonly csrfToken: string;
  readonly signInEmail: string;
  /** The part the seller opened from the list of what to change; it takes the focus. */
  readonly fix?: AskedPart | null;
  /** Null hides the card about the shop that told the seller about us. */
  readonly invite?: InviteProgram | null;
}) {
  const t = useTranslations();
  const formRef = useRef<HTMLFormElement>(null);
  const taxNoteId = useId();
  const { labelKey, required, maxLength, scheme } = descriptors.identifier;
  // The Market configuration names the text.
  // messages: sellers.business-identifier
  const identifierLabel = t.has(labelKey) ? t(labelKey) : t('sellers.number.title');
  const helpKey = `sellers.number.help.${scheme}`;

  const [identifier, setIdentifier] = useState(file.identifier?.display ?? '');
  const [savedIdentifier, setSavedIdentifier] = useState(identifier);
  const [registerResult, setRegisterResult] = useState<RegisterResult | null>(file.registerResult);
  // A panel newer than its API reads a file without the answer.
  const [tax, setTax] = useState(() => taxValuesOf(file.taxRegistration ?? null));
  const [savedTax, setSavedTax] = useState(tax);
  const [values, setValues] = useState({
    businessName: file.general.businessName ?? '',
    phone: file.general.phone ?? '',
    contactEmail: file.general.contactEmail ?? '',
  });
  const [savedValues, setSavedValues] = useState(values);

  const invite = useInviteCode(program, csrfToken, signInEmail);
  const asked = askedOf(file);
  const fixing = fix !== null;
  const step = useStepSave({
    step: 'business',
    version: file.version,
    csrfToken,
    inputs: isInput,
    unsaved: [
      !same(tax, savedTax),
      !same(values, savedValues),
      identifier !== savedIdentifier,
      invite.unsaved,
    ].filter(Boolean).length,
    ...(fixing ? { next: SETUP_ROOT } : {}),
  });
  const { problem, save, clear, goOn, leaveDialog } = step;
  const pending = step.pending || invite.joining;
  const guard = useWithdrawGuard(file.status === 'awaiting-review');
  useFocusFirstInvalid(formRef, step.focusKeys);
  useFocusFirstInvalid(formRef, invite.focusKeys);
  useFocusAsked(formRef, fix);
  const fieldError = (name: string) => {
    const key = problem?.fields[name];
    return key === undefined ? undefined : t(key, { identifierLabel });
  };

  function set(name: keyof typeof values) {
    return (event: { target: { value: string } }) => {
      setValues((current) => ({ ...current, [name]: event.target.value }));
      clear(name);
    };
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    void guard.run(
      !same([identifier, tax, values], [savedIdentifier, savedTax, savedValues]),
      persist,
    );
  }

  async function persist() {
    const phoneGiven = values.phone.trim() !== '';
    let answer: RegisterResult | null = null;
    const saved = await save(
      [
        {
          path: 'sellers/my-file/tax-registration',
          when: () => tax.answer !== '' && !same(tax, savedTax),
          body: {
            registered: tax.answer === 'yes',
            effectiveFrom:
              tax.answer === 'yes' && tax.effectiveFrom !== '' ? tax.effectiveFrom : null,
          },
          onSaved: () => setSavedTax(tax),
          holds: ({ taxRegistration: kept }) =>
            kept != null &&
            kept.registered === (tax.answer === 'yes') &&
            (kept.effectiveFrom ?? '') === (tax.answer === 'yes' ? tax.effectiveFrom : ''),
        },
        {
          path: 'sellers/my-file/general',
          // The API saves no details without a phone number.
          when: () => phoneGiven && !same(values, savedValues),
          // The whole group is replaced: the store name of the next step goes back as it is.
          body: { ...values, storeName: file.general.storeName },
          onSaved: () => setSavedValues(values),
          holds: ({ general }) =>
            sameText(values.businessName, general.businessName) &&
            sameText(values.contactEmail, general.contactEmail) &&
            samePhone(values.phone, general.phone),
        },
        {
          path: 'sellers/my-file/identifier',
          // A save that leaves the number alone asks the register nothing (ADR-0071 decision 3.5).
          when: () => identifier !== savedIdentifier,
          holds: (kept) => sameNumber(identifier, kept.identifier?.value ?? null),
          body: { identifier: identifier.trim() === '' ? null : identifier },
          onSaved: (body: IdentifierSaved) => {
            setSavedIdentifier(identifier);
            // An API of the release before this one answers without a register result.
            answer = body.registerResult ?? null;
            setRegisterResult(answer);
          },
        },
      ],
      {
        ...(required && identifier.trim() === ''
          ? { identifier: 'sellers.validation.required' }
          : {}),
        ...(tax.answer === '' ? { registered: 'sellers.business.tax.required' } : {}),
        ...(values.businessName.trim() === ''
          ? { businessName: 'sellers.validation.required' }
          : {}),
        ...(phoneGiven ? {} : { phone: 'sellers.error.phone.required' }),
      },
    );
    if (saved && (await invite.join()) && answer !== 'not-matched') goOn();
  }

  const identifierError = fieldError('identifier');
  const result = identifier === savedIdentifier ? registerResult : null;
  const status =
    pending && identifier !== savedIdentifier ? (
      <FieldStatus tone="checking">{t('sellers.number.status.checking')}</FieldStatus>
    ) : identifierError === undefined && result !== null ? (
      <FieldStatus tone={RESULT[result].tone}>
        {t(RESULT[result].key)}
        {result === 'not-matched' ? ` ${t('sellers.number.status.not-matched-next')}` : null}
      </FieldStatus>
    ) : undefined;

  const contactShown =
    file.general.contactEmail !== null || asked.some(({ part }) => part === 'contact-email');
  const phoneField = (
    <AskedField part="phone" asked={asked}>
      <TextField
        name="phone"
        type="tel"
        label={t('sellers.business.label.phone')}
        help={t('sellers.business.help.phone')}
        error={fieldError('phone')}
        value={values.phone}
        onChange={set('phone')}
        maxLength={descriptors.phone.maxLength}
        autoComplete="tel"
        dir="ltr"
      />
    </AskedField>
  );
  const contact = (
    <Card title={t('sellers.business.cards.contact')}>
      {/* Half a card is wide enough for a number; beside the invite card the card itself is. */}
      {invite.shown && !contactShown ? (
        phoneField
      ) : (
        <Pair>
          {phoneField}
          {/* The sign-in address is the contact address. Only a seller who saved another
              one, or was asked for one, sees it. */}
          {contactShown ? (
            <AskedField part="contact-email" asked={asked}>
              <TextField
                name="contactEmail"
                type="email"
                label={t('sellers.business.label.contact-email')}
                optionalLabel={t('sellers.optional')}
                help={t('sellers.business.help.contact-email', { signInEmail })}
                error={fieldError('contactEmail')}
                value={values.contactEmail}
                onChange={set('contactEmail')}
                autoComplete="email"
                dir="ltr"
              />
            </AskedField>
          ) : null}
        </Pair>
      )}
    </Card>
  );

  return (
    <form method="post" ref={formRef} onSubmit={submit} noValidate className={STEP_FORM}>
      {guard.dialog}
      {leaveDialog}
      <StepBody
        top={
          <>
            {guard.banner}
            {problem?.form ? <ProblemBanner message={t(problem.form.key)} /> : null}
          </>
        }
        foldedAs={t('sellers.business.ready.folded')}
        aside={
          <>
            <Card title={t('sellers.business.ready.title')}>
              <ul className="flex list-disc flex-col gap-2 ps-5 text-sm text-fg">
                <li>{t('sellers.business.ready.number', { identifierLabel })}</li>
                <li>{t('sellers.business.ready.tax')}</li>
                <li>{t('sellers.business.ready.phone')}</li>
              </ul>
            </Card>
            <Card title={t('sellers.business.next.title')}>
              <p className="text-sm text-fg-muted">{t('sellers.business.next.body')}</p>
            </Card>
          </>
        }
      >
        <Card title={t('sellers.business.cards.details')}>
          <Pair>
            <AskedField part="identifier" asked={asked} name={identifierLabel}>
              <TextField
                name="identifier"
                label={identifierLabel}
                optionalLabel={required ? undefined : t('sellers.optional')}
                help={t.has(helpKey) ? t(helpKey) : undefined}
                error={identifierError}
                status={status}
                value={identifier}
                onChange={(event) => {
                  setIdentifier(event.target.value);
                  clear('identifier');
                }}
                maxLength={maxLength}
                inputMode={scheme === 'abn' ? 'numeric' : 'text'}
                autoComplete="off"
                dir="ltr"
              />
            </AskedField>
            <AskedField part="business-name" asked={asked}>
              <TextField
                name="businessName"
                label={t('sellers.business.label.business-name')}
                help={t('sellers.business.help.business-name')}
                error={fieldError('businessName')}
                value={values.businessName}
                onChange={set('businessName')}
                autoComplete="organization"
              />
            </AskedField>
          </Pair>
        </Card>
        <Card title={t('sellers.submit.label.tax')}>
          <AskedField part="tax-registration" asked={asked}>
            <Pair>
              <RadioGroup
                name="taxRegistered"
                legend={t('sellers.business.tax.question')}
                value={tax.answer}
                options={[
                  { value: 'yes', label: t('sellers.business.tax.yes') },
                  { value: 'no', label: t('sellers.business.tax.no') },
                ]}
                onChange={(answer) => {
                  setTax((current) => ({ ...current, answer: answer === 'yes' ? 'yes' : 'no' }));
                  clear('registered', 'effectiveFrom');
                }}
                boxed
                describedBy={taxNoteId}
                error={fieldError('registered')}
              />
              {tax.answer === 'yes' ? (
                <TextField
                  name="effectiveFrom"
                  type="date"
                  label={t('sellers.business.tax.effective-from')}
                  help={t('sellers.business.tax.effective-from-help')}
                  error={fieldError('effectiveFrom')}
                  value={tax.effectiveFrom}
                  onChange={(event) => {
                    const effectiveFrom = event.target.value;
                    setTax((current) => ({ ...current, effectiveFrom }));
                    clear('effectiveFrom');
                  }}
                />
              ) : null}
            </Pair>
            <p id={taxNoteId} className="text-sm text-fg-muted">
              {t('sellers.business.tax.note')}
            </p>
          </AskedField>
        </Card>
        {invite.shown ? (
          // Beside each other; on a very wide screen each takes its own place in the grid.
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-5 min-[125rem]:contents">
            {contact}
            <InviteCodeCard invite={invite} pending={pending} />
          </div>
        ) : (
          contact
        )}
      </StepBody>
      <StepActions step="business" pending={pending} fixing={fixing} />
    </form>
  );
}
