'use client';

import { Card, FieldStatus, RadioGroup, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useFocusFirstInvalid } from '../auth/use-focus-first-invalid.ts';
import {
  InviteCodeCard,
  useInviteCode,
  type InviteProgram,
} from '../referrals/invite-code-card.tsx';
import { RegisterNameBox } from './register-name-box.tsx';
import type {
  FormDescriptors,
  IdentifierSaved,
  MyFile,
  RegisterName,
  RegisterNameConfirmed,
  RegisterResult,
} from './types.ts';
import { sameNumber, samePhone, sameText } from './kept.ts';
import { askedOf, type AskedPart } from './asked-changes.ts';
import { AskedField, useFocusAsked } from './asked-field.tsx';
import { ProblemBanner } from './problem-banner.tsx';
import { StepActions } from './step-actions.tsx';
import { Pair, STEP_FORM, StepBody } from './step-layout.tsx';
import { SETUP_ROOT } from './steps.ts';
import { useStepSave, type StepPart } from './use-step-save.ts';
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

/** What is said under the business name about the register's name; null: the field's own help. */
type NameNote = 'type-differs' | 'type-it' | 'removed' | null;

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
 *
 * Where the Market shows the registered name (ADR-0071 decision 3), the number is saved as soon as the
 * seller leaves its field, and "Is this your business?" stands under it. Yes fills the name in, on the
 * server. Everybody may type the name instead: the question never keeps a seller from going on.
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

  const showsName = descriptors.identifier.showsRegisteredName === true;
  /** The name the register filled in, while the file still has it. */
  const [registered, setRegistered] = useState(
    file.general.businessNameFromRegister === true ? file.general.businessName : null,
  );
  /** The registered name that waits for the seller's yes or no. */
  const [offer, setOffer] = useState<{ shown: RegisterName; changed: boolean } | null>(null);
  const [note, setNote] = useState<NameNote>(null);
  const [confirming, setConfirming] = useState(false);
  /** Yes was the last answer: a line in place of the question says what it did. */
  const [justFilled, setJustFilled] = useState(false);
  const questionRef = useRef<HTMLDivElement>(null);
  const filledRef = useRef<HTMLParagraphElement>(null);
  /**
   * What the seller has to read next takes the focus, in the same step that puts it on the page: the
   * button they pressed goes away with it, and a later effect would leave them without focus till then.
   */
  const [attend, setAttend] = useState<{
    to: 'question' | 'question-or-name' | 'filled' | 'problem';
  } | null>(null);
  useLayoutEffect(() => {
    if (attend === null) return;
    const find = (selector: string) => formRef.current?.querySelector<HTMLElement>(selector);
    const target = {
      // Without a question the page stays for "We couldn't match this number", which the number's field says.
      question: () => questionRef.current ?? find('input[name="identifier"]'),
      'question-or-name': () => questionRef.current ?? find('input[name="businessName"]'),
      filled: () => filledRef.current,
      // A refusal of values has no message at the top: the first field it stands on, as after a save.
      problem: () => find('[data-form-problem]') ?? find('[aria-invalid="true"]'),
    }[attend.to]();
    target?.focus();
  }, [attend]);
  /** Save was pressed while the number was on its way: it goes on once the answer is here. */
  const [queued, setQueued] = useState(false);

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
  const { problem, save, saveAlone, sendingAlone, clear, goOn, leaveDialog } = step;
  const pending = step.pending || invite.joining || queued;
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
      if (name === 'businessName') setNote(null);
      clear(name);
    };
  }

  const focusOn = (name: string) =>
    formRef.current?.querySelector<HTMLInputElement>(`input[name="${name}"]`)?.focus();

  /** The number; `answered` gets what the register said of it. */
  const numberPart = (
    answered?: (result: RegisterResult | null, name: RegisterName | null) => void,
  ): StepPart => ({
    path: 'sellers/my-file/identifier',
    // A save that leaves the number alone asks the register nothing (ADR-0071 decision 3.5).
    when: () => identifier !== savedIdentifier,
    holds: (kept) => sameNumber(identifier, kept.identifier?.value ?? null),
    body: { identifier: identifier.trim() === '' ? null : identifier },
    onSaved: (body: IdentifierSaved) => {
      setSavedIdentifier(identifier);
      // An API of the release before this one answers without a register result, or without a name.
      const result = body.registerResult ?? null;
      const name = body.registerName ?? null;
      setRegisterResult(result);
      setOffer(name === null ? null : { shown: name, changed: false });
      setJustFilled(false);
      if (registered !== null) {
        // The register's name went with its number, on the server too. A typed one stays.
        const without = (now: typeof values) =>
          now.businessName === registered ? { ...now, businessName: '' } : now;
        setValues(without);
        setSavedValues(without);
        setRegistered(null);
        if (values.businessName === registered) setNote('removed');
      }
      answered?.(result, name);
    },
  });

  /** Leaving the number's field; not while a submission waits, because that save withdraws it. */
  function leaveNumber() {
    if (!showsName || pending || sendingAlone || file.status === 'awaiting-review') return;
    if (identifier === savedIdentifier || identifier.trim() === '') return;
    void saveAlone(numberPart(), 'identifier');
  }

  async function confirmName(shown: RegisterName, again = false): Promise<void> {
    if (pending || (sendingAlone && !again)) return;
    setConfirming(true);
    let answer: RegisterNameConfirmed | null = null;
    let refused = false;
    await saveAlone(
      {
        method: 'POST',
        path: 'sellers/my-file/register-name/confirm',
        body: {},
        holds: ({ general }) => general.businessNameFromRegister === true,
        onSaved: (body: RegisterNameConfirmed) => {
          answer = body;
        },
        onRefused: (code) => {
          // The Market stopped showing names, or the file has no number any more.
          refused = code === 'register-name.not-shown' || code === 'file.incomplete';
          return refused;
        },
      },
      'businessName',
    );
    // The page was saved in between and the server asks once more: the seller's yes was to this name.
    const asked = answer as RegisterNameConfirmed | null;
    if (!again && asked?.result === 'shown' && asked.registerName?.name === shown.name) {
      return confirmName(shown, true);
    }
    setConfirming(false);
    if (asked === null && !refused) {
      // The reason is at the top of the page, out of sight on a phone.
      setAttend({ to: 'problem' });
      return;
    }
    if (asked?.result === 'shown' && asked.registerName !== null) {
      setOffer({ shown: asked.registerName, changed: asked.registerName.name !== shown.name });
      setAttend({ to: 'question' });
      return;
    }
    setOffer(null);
    if (asked?.result === 'confirmed' && asked.registerName !== null) {
      const { name } = asked.registerName;
      setValues((now) => ({ ...now, businessName: name }));
      setSavedValues((now) => ({ ...now, businessName: name }));
      setRegistered(name);
      setNote(null);
      clear('businessName');
      // Not the field: there is nothing to type, and a phone would open its keyboard.
      setJustFilled(true);
      setAttend({ to: 'filled' });
      return;
    }
    if (asked?.result === 'not-matched') setRegisterResult('not-matched');
    setNote('type-it');
    // The question went away with the button that has the focus.
    focusOn('businessName');
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    if (sendingAlone) {
      setQueued(true);
      return;
    }
    send(false);
  }

  /** `unread`: the register answered while the button was pressed, so nobody has read it yet. */
  function send(unread: boolean) {
    void guard.run(!same([identifier, tax, values], [savedIdentifier, savedTax, savedValues]), () =>
      persist(unread),
    );
  }
  useEffect(() => {
    if (!queued || sendingAlone) return;
    setQueued(false);
    send(true);
    // `send` reads the values of this render, which has the answer.
  }, [queued, sendingAlone]);

  /** The register's answer is something to read before the next page opens. */
  const toRead = (result: RegisterResult | null, name: RegisterName | null) =>
    result === 'not-matched' || (name !== null && !sameText(values.businessName, name.name));

  async function persist(unread: boolean) {
    const phoneGiven = values.phone.trim() !== '';
    let stay = unread && toRead(registerResult, offer?.shown ?? null);
    const removed = registered !== null && values.businessName === registered;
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
        numberPart((result, name) => {
          stay = toRead(result, name) || removed;
        }),
      ],
      {
        ...(required && identifier.trim() === ''
          ? { identifier: 'sellers.validation.required' }
          : {}),
        ...(tax.answer === '' ? { registered: 'sellers.business.tax.required' } : {}),
        ...(values.businessName.trim() === ''
          ? {
              businessName:
                offer === null ? 'sellers.validation.required' : 'sellers.register-name.unanswered',
            }
          : {}),
        ...(phoneGiven ? {} : { phone: 'sellers.error.phone.required' }),
      },
    );
    if (!saved || !(await invite.join())) return;
    if (!stay) goOn();
    // Why the page stays: the question that nobody read yet, or the name that went with its number.
    else setAttend({ to: removed ? 'question-or-name' : 'question' });
  }

  const identifierError = fieldError('identifier');
  const result = identifier === savedIdentifier ? registerResult : null;
  const status =
    (pending || sendingAlone) && identifier !== savedIdentifier ? (
      <FieldStatus tone="checking">{t('sellers.number.status.checking')}</FieldStatus>
    ) : identifierError === undefined && result !== null ? (
      <FieldStatus tone={RESULT[result].tone}>
        {t(showsName && result === 'matched' ? 'sellers.register-name.found' : RESULT[result].key)}
        {result === 'not-matched' ? ` ${t('sellers.number.status.not-matched-next')}` : null}
      </FieldStatus>
    ) : undefined;

  const nameStatus =
    fieldError('businessName') !== undefined ? undefined : note !== null ? (
      <FieldStatus tone="info">{t(`sellers.register-name.${note}`)}</FieldStatus>
    ) : registered !== null && values.businessName === registered ? (
      <FieldStatus tone="success">{t('sellers.register-name.filled')}</FieldStatus>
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
              <div>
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
                  onBlur={leaveNumber}
                  maxLength={maxLength}
                  inputMode={scheme === 'abn' ? 'numeric' : 'text'}
                  autoComplete="off"
                  dir="ltr"
                />
                {/* Always there, so that a screen reader says the question when it comes. */}
                <div aria-live="polite">
                  {offer !== null && identifier === savedIdentifier ? (
                    <RegisterNameBox
                      ref={questionRef}
                      key={offer.shown.name}
                      shown={offer.shown}
                      changed={offer.changed}
                      identifierLabel={identifierLabel}
                      disabled={pending || sendingAlone}
                      confirming={confirming}
                      onYes={() => void confirmName(offer.shown)}
                      onChangeNumber={() => focusOn('identifier')}
                      onNameDiffers={() => {
                        setOffer(null);
                        setNote('type-differs');
                        focusOn('businessName');
                      }}
                    />
                  ) : justFilled && registered !== null && values.businessName === registered ? (
                    <p ref={filledRef} tabIndex={-1} className="mt-3 text-sm break-words text-fg">
                      {t.rich('sellers.register-name.filled-in', {
                        name: registered,
                        b: (chunks) => <bdi className="font-semibold">{chunks}</bdi>,
                      })}
                    </p>
                  ) : null}
                </div>
              </div>
            </AskedField>
            <AskedField part="business-name" asked={asked}>
              <TextField
                name="businessName"
                label={t('sellers.business.label.business-name')}
                help={t('sellers.business.help.business-name')}
                error={fieldError('businessName')}
                status={nameStatus}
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
