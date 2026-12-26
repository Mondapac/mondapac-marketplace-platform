'use client';

import { Button, Card, FormActionBar, RadioGroup, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { useFocusFirstInvalid } from '../auth/use-focus-first-invalid.ts';
import { nextHref, SETUP_ROOT } from './steps.ts';
import type { DraftSaved, MyFile } from './types.ts';
import { ButtonLink } from './button-link.tsx';
import { ProblemBanner } from './problem-banner.tsx';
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

/**
 * S2: the shop's details and the GST question. One Save sends the answer when it changed, over the
 * version the page shows (another one is refused: the file changed elsewhere), and then the details.
 * Without an answer the checklist and the review page say that it is missing.
 */
export function BusinessForm({
  file,
  csrfToken,
  signInEmail,
  phoneMaxLength,
}: {
  readonly file: MyFile;
  readonly csrfToken: string;
  readonly signInEmail: string;
  readonly phoneMaxLength: number;
}) {
  const t = useTranslations();
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [values, setValues] = useState({
    storeName: file.general.storeName ?? '',
    businessName: file.general.businessName ?? '',
    phone: file.general.phone ?? '',
    contactEmail: file.general.contactEmail ?? '',
  });
  const [initial] = useState(values);
  // A panel newer than its API reads a file without the answer.
  const [tax, setTax] = useState(() => taxValuesOf(file.taxRegistration ?? null));
  const [savedTax, setSavedTax] = useState(tax);
  const [version, setVersion] = useState(file.version);
  const { pending, problem, save, focusKeys } = useStepSave(csrfToken);
  const guard = useWithdrawGuard(file.status === 'awaiting-review');
  const fieldError = (name: keyof typeof values | 'effectiveFrom') => {
    const key = problem?.fields[name];
    return key === undefined ? undefined : t(key);
  };
  useFocusFirstInvalid(formRef, focusKeys);

  function set(name: keyof typeof values) {
    return (event: { target: { value: string } }) =>
      setValues((current) => ({ ...current, [name]: event.target.value }));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    const changed = JSON.stringify([values, tax]) !== JSON.stringify([initial, savedTax]);
    void guard.run(changed, persist);
  }

  async function persist() {
    if (JSON.stringify(tax) !== JSON.stringify(savedTax)) {
      const answer = await save<DraftSaved>('sellers/my-file/tax-registration', {
        registered: tax.answer === 'yes',
        effectiveFrom: tax.answer === 'yes' && tax.effectiveFrom !== '' ? tax.effectiveFrom : null,
        expectedVersion: version,
      });
      if (!answer?.ok) return;
      // Kept for another try after a refusal of the details.
      setVersion(answer.body.version);
      setSavedTax(tax);
    }
    if ((await save<DraftSaved>('sellers/my-file/general', values))?.ok) {
      router.push(nextHref('business'));
      router.refresh();
    }
  }

  return (
    <form
      method="post"
      ref={formRef}
      onSubmit={(event) => void submit(event)}
      noValidate
      className="flex flex-col gap-5"
    >
      {guard.banner}
      {guard.dialog}
      {problem?.form ? <ProblemBanner message={t(problem.form.key)} /> : null}
      <Card title={t('sellers.business.title')}>
        <TextField
          name="storeName"
          label={t('sellers.business.label.store-name')}
          help={t('sellers.business.help.store-name')}
          error={fieldError('storeName')}
          value={values.storeName}
          onChange={set('storeName')}
          maxLength={100}
          autoComplete="organization"
        />
        <TextField
          name="businessName"
          label={t('sellers.business.label.business-name')}
          help={t('sellers.business.help.business-name')}
          error={fieldError('businessName')}
          value={values.businessName}
          onChange={set('businessName')}
        />
        <TextField
          name="phone"
          type="tel"
          label={t('sellers.business.label.phone')}
          error={fieldError('phone')}
          value={values.phone}
          onChange={set('phone')}
          maxLength={phoneMaxLength}
          autoComplete="tel"
          dir="ltr"
        />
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
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium text-fg">
            {t('sellers.business.label.sign-in-email')}
          </span>
          <span className="text-fg">
            <bdi>{signInEmail}</bdi>
          </span>
        </div>
      </Card>
      <Card title={t('sellers.business.tax.title')}>
        <RadioGroup
          name="taxRegistered"
          legend={t('sellers.business.tax.question')}
          value={tax.answer}
          options={[
            { value: 'yes', label: t('sellers.business.tax.yes') },
            { value: 'no', label: t('sellers.business.tax.no') },
          ]}
          onChange={(answer) =>
            setTax((current) => ({ ...current, answer: answer === 'yes' ? 'yes' : 'no' }))
          }
          note={t('sellers.business.tax.note')}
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
            }}
          />
        ) : null}
      </Card>
      <FormActionBar>
        <ButtonLink href={SETUP_ROOT} variant="secondary">
          {t('sellers.action.back-to-checklist')}
        </ButtonLink>
        <Button type="submit" loading={pending}>
          {t(pending ? 'sellers.action.saving' : 'sellers.action.save-continue')}
        </Button>
      </FormActionBar>
    </form>
  );
}
