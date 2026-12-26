'use client';

import {
  Banner,
  Button,
  Dialog,
  IconButton,
  Select,
  SwitchRow,
  TextAreaField,
  TextField,
  useConfirm,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { useConfirmRemove } from '../../shared/confirm-remove.tsx';
import { newKey, type RequirementDraft } from './conditions.ts';
import { REQUIREMENT_KINDS, type ConditionLimits } from './types.ts';
import { languageName, listText } from '../../shared/intl.ts';

interface ChoiceDraft {
  /** The key of a saved choice; null until the requirement is saved. */
  readonly key: string | null;
  /** Tells the rows apart while they have no key. */
  readonly row: number;
  readonly labels: Readonly<Record<string, string>>;
}

const blank = (text: string | undefined): boolean => (text ?? '').trim() === '';
const same = (label: string) => label.trim().normalize('NFKC').toLowerCase();

/**
 * Adds or changes one requirement of a certificate type (design, sample 3): its title and help per
 * language, the kind of answer, the choices of a choice, and whether it is required. It changes the
 * draft of the page only; the key stays the same whatever the title becomes.
 */
export function RequirementDialog({
  requirement,
  locales,
  language: firstLanguage,
  kinds,
  limits,
  takenKeys,
  publishedKind,
  onSave,
  onClose,
}: {
  /** Null adds a new one. */
  readonly requirement: RequirementDraft | null;
  readonly locales: readonly string[];
  readonly language: string;
  readonly kinds: readonly string[];
  readonly limits: ConditionLimits;
  readonly takenKeys: readonly string[];
  /** The kind in the published revision: another one needs a second admin. */
  readonly publishedKind?: string | undefined;
  readonly onSave: (requirement: RequirementDraft) => void;
  readonly onClose: () => void;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('certificates.types.conditions');
  const removal = useConfirmRemove();
  const leaving = useConfirm();
  const body = useRef<HTMLDivElement>(null);
  const rows = useRef(requirement?.choices.length ?? 0);
  const emptyChoice = (): ChoiceDraft => ({ key: null, row: (rows.current += 1), labels: {} });
  const [language, setLanguage] = useState(firstLanguage);
  const [kind, setKind] = useState(requirement?.kind ?? '');
  const [required, setRequired] = useState(requirement?.required ?? true);
  const [texts, setTexts] = useState(requirement?.locales ?? {});
  const [choices, setChoices] = useState<readonly ChoiceDraft[]>(() =>
    (requirement?.choices ?? []).map((choice, row) => ({ ...choice, row })),
  );
  const [shown, setShown] = useState(false);
  const isChoice = kind === 'choice';

  // A language this requirement was saved without (a draft one) may stay empty.
  const written = locales.filter((locale) => {
    const text = texts[locale];
    const empty =
      blank(text?.title) &&
      blank(text?.help) &&
      (!isChoice || choices.every((choice) => blank(choice.labels[locale])));
    const savedWithout =
      requirement !== null && !Object.hasOwn(requirement.locales, locale) && locales.length > 1;
    return !(empty && savedWithout);
  });
  const choiceProblem = (choice: ChoiceDraft, locale: string): string | null => {
    const label = choice.labels[locale] ?? '';
    if (blank(label)) return 'choice';
    return choices.some(
      (other) => other.row !== choice.row && same(other.labels[locale] ?? '') === same(label),
    )
      ? 'choice-same'
      : null;
  };
  const languageOk = (locale: string) =>
    !blank(texts[locale]?.title) &&
    (!isChoice || choices.every((choice) => choiceProblem(choice, locale) === null));
  const badLanguages = written.length === 0 ? [language] : written.filter((l) => !languageOk(l));
  const tooFew = isChoice && choices.length < limits.requirementChoicesMin;

  function save() {
    setShown(true);
    if (kind === '' || tooFew || badLanguages.length > 0) {
      const next = badLanguages[0];
      if (next !== undefined && !badLanguages.includes(language)) setLanguage(next);
      setTimeout(
        () => body.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
        0,
      );
      return;
    }
    const title = texts[written[0]!]!.title;
    const keys = choices.flatMap((choice) => (choice.key === null ? [] : [choice.key]));
    onSave({
      key: requirement?.key ?? newKey(title, takenKeys, 'requirement'),
      kind,
      required,
      locales: Object.fromEntries(
        written.map((locale) => [
          locale,
          { title: texts[locale]!.title.trim(), help: (texts[locale]!.help ?? '').trim() },
        ]),
      ),
      choices: isChoice
        ? choices.map((choice) => {
            const labels = Object.fromEntries(
              written.map((locale) => [locale, choice.labels[locale]!.trim()]),
            );
            const key = choice.key ?? newKey(labels[written[0]!]!, keys, 'choice');
            if (choice.key === null) keys.push(key);
            return { key, labels };
          })
        : [],
    });
  }

  const now = JSON.stringify({ kind, required, texts, choices });
  const [opened] = useState(now);
  function leave() {
    if (now === opened) {
      onClose();
      return;
    }
    leaving.ask({
      title: t('dialog.leave.title'),
      body: <p className="m-0">{t('dialog.leave.body')}</p>,
      confirmLabel: t('dialog.leave.confirm'),
      cancelLabel: t('dialog.leave.stay'),
      onConfirm: onClose,
    });
  }

  const text = texts[language] ?? { title: '', help: '' };
  const setText = (patch: Partial<typeof text>) =>
    setTexts((current) => ({
      ...current,
      [language]: { ...(current[language] ?? { title: '', help: '' }), ...patch },
    }));
  const moveChoice = (index: number, by: -1 | 1) =>
    setChoices((current) => {
      const next = [...current];
      const [choice] = next.splice(index, 1);
      next.splice(index + by, 0, choice!);
      return next;
    });
  const showsLanguage = written.includes(language) || written.length === 0;
  return (
    <Dialog
      open
      size="form"
      title={t(requirement === null ? 'dialog.add-title' : 'dialog.edit-title')}
      // Escape and a click outside are easy to do by accident; Cancel is not.
      onClose={leave}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('dialog.cancel')}
          </Button>
          <Button onClick={save}>{t(requirement === null ? 'dialog.add' : 'dialog.done')}</Button>
        </>
      }
    >
      <div
        ref={body}
        className="flex flex-col gap-4"
        // The dialog sits inside the page's form: Enter in a field here must not send that form.
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return;
          event.preventDefault();
          if (!event.nativeEvent.isComposing) save();
        }}
      >
        {removal.dialog}
        {leaving.dialog}
        <Banner tone="info">{t('dialog.privacy')}</Banner>
        {locales.length > 1 ? (
          <Select
            label={t('language')}
            value={language}
            onChange={(event) => setLanguage(event.target.value)}
            options={locales.map((locale) => ({
              value: locale,
              label: languageName(locale, pageLocale),
            }))}
            help={
              badLanguages.length === 0
                ? t('dialog.languages-done')
                : t('dialog.languages-missing', {
                    list: listText(
                      badLanguages.map((tag) => languageName(tag, pageLocale)),
                      pageLocale,
                    ),
                  })
            }
          />
        ) : null}
        <TextField
          label={t('dialog.title')}
          value={text.title}
          onChange={(event) => setText({ title: event.target.value })}
          maxLength={limits.requirementTitleMaxLength}
          error={
            shown && showsLanguage && blank(text.title) ? t('dialog.problem.title') : undefined
          }
          lang={language}
          dir="auto"
          autoComplete="off"
        />
        <TextAreaField
          label={t('dialog.help')}
          optionalLabel={t('optional')}
          rows={2}
          value={text.help}
          onChange={(event) => setText({ help: event.target.value })}
          maxLength={limits.requirementHelpMaxLength}
          help={t('dialog.help-help')}
          lang={language}
          dir="auto"
        />
        <Select
          label={t('dialog.kind')}
          value={kind}
          placeholder={t('dialog.kind-choose')}
          onChange={(event) => {
            const next = event.target.value;
            setKind(next);
            if (next === 'choice' && choices.length === 0)
              setChoices(Array.from({ length: limits.requirementChoicesMin }, emptyChoice));
          }}
          options={(kinds.length === 0 ? REQUIREMENT_KINDS : kinds).map((value) => ({
            value,
            label: t.has(`kind.${value}` as never) ? t(`kind.${value}` as never) : value,
          }))}
          error={shown && kind === '' ? t('dialog.problem.kind') : undefined}
          {...(publishedKind !== undefined && kind !== publishedKind
            ? { help: t('dialog.kind-waits') }
            : {})}
        />
        {isChoice ? (
          <fieldset className="flex flex-col gap-3 rounded-md border border-line p-3">
            <legend className="px-1 text-sm font-medium">{t('dialog.choices')}</legend>
            {shown && tooFew ? (
              <p role="alert" className="text-sm text-critical-fg">
                {t('dialog.problem.choices', { min: limits.requirementChoicesMin })}
              </p>
            ) : null}
            <ol className="m-0 flex list-none flex-col gap-3 p-0">
              {choices.map((choice, index) => {
                const problem = shown && showsLanguage ? choiceProblem(choice, language) : null;
                const n = index + 1;
                return (
                  <li key={choice.row} className="flex items-start gap-1">
                    <div className="min-w-0 flex-1">
                      <TextField
                        label={t('dialog.choice', { n })}
                        value={choice.labels[language] ?? ''}
                        onChange={(event) =>
                          setChoices((current) =>
                            current.map((other) =>
                              other.row === choice.row
                                ? {
                                    ...other,
                                    labels: { ...other.labels, [language]: event.target.value },
                                  }
                                : other,
                            ),
                          )
                        }
                        maxLength={limits.requirementChoiceLabelMaxLength}
                        error={problem === null ? undefined : t(`dialog.problem.${problem}`)}
                        lang={language}
                        dir="auto"
                        autoComplete="off"
                      />
                    </div>
                    <div className="flex shrink-0 items-center pt-7">
                      <IconButton
                        icon="chevron-up"
                        label={t('dialog.choice-up', { n })}
                        disabled={index === 0}
                        className="max-sm:size-11"
                        onClick={() => moveChoice(index, -1)}
                      />
                      <IconButton
                        icon="chevron-down"
                        label={t('dialog.choice-down', { n })}
                        disabled={index === choices.length - 1}
                        className="max-sm:size-11"
                        onClick={() => moveChoice(index, 1)}
                      />
                      <IconButton
                        icon="x"
                        label={t('dialog.choice-remove', { n })}
                        className="max-sm:size-11"
                        onClick={() =>
                          removal.ask({
                            what: {
                              name: blank(choice.labels[language])
                                ? t('dialog.choice', { n })
                                : choice.labels[language]!.trim(),
                            },
                            effect: 'save',
                            onConfirm: () =>
                              setChoices((current) =>
                                current.filter((other) => other.row !== choice.row),
                              ),
                          })
                        }
                      />
                    </div>
                  </li>
                );
              })}
            </ol>
            <div>
              <Button
                variant="secondary"
                size="sm"
                disabled={choices.length >= limits.requirementChoicesMax}
                onClick={() => setChoices((current) => [...current, emptyChoice()])}
              >
                {t('dialog.choice-add')}
              </Button>
            </div>
          </fieldset>
        ) : null}
        <SwitchRow
          label={t('dialog.required')}
          help={t('dialog.required-help')}
          checked={required}
          onCheckedChange={setRequired}
        />
      </div>
    </Dialog>
  );
}
