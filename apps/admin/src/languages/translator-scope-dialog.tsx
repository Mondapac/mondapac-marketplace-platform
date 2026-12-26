'use client';

import {
  Banner,
  Button,
  CheckboxRow,
  Dialog,
  SearchSelect,
  toast,
  type SearchSelectOption,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { languageLabel, partsText } from '../shared/intl.ts';
import { languageProblemOf } from './errors.ts';
import {
  LANGUAGE_SURFACES,
  translatorScopePath,
  type LanguageSurface,
  type MarketLanguage,
  type TranslatorPerson,
  type TranslatorScope,
} from './types.ts';

/** The languages and surfaces one account may translate: a new scope, or a change of one. */
export function TranslatorScopeDialog({
  scope,
  name,
  people,
  languages,
  csrfToken,
  onClose,
  onSaved,
  onRefused,
}: {
  /** Null for a new scope. */
  readonly scope: TranslatorScope | null;
  /** The person of `scope`. */
  readonly name: string;
  /** Who can get a new scope: active accounts without one, never the reader. */
  readonly people: readonly TranslatorPerson[];
  /** The languages the Market has added. */
  readonly languages: readonly MarketLanguage[];
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onSaved: (scope: TranslatorScope) => void;
  /** The API refused: the card reads the scopes again. */
  readonly onRefused: () => void;
}) {
  const locale = useLocale();
  const t = useTranslations('languages.translators');
  const surfaceName = useTranslations('languages.surface');
  const errors = useTranslations('languages.error');
  const [person, setPerson] = useState<SearchSelectOption | null>(null);
  const [codes, setCodes] = useState<readonly string[]>(scope?.languages ?? []);
  const [places, setPlaces] = useState<readonly LanguageSurface[]>(scope?.surfaces ?? []);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);
  const accountId = scope?.accountId ?? person?.value ?? null;
  const ready = accountId !== null && codes.length > 0 && places.length > 0;
  // A language that left the Market stays in the scope until it is unticked here.
  const offered = [
    ...languages.map((language) => ({
      code: language.code,
      label: languageLabel(language, locale),
    })),
    ...(scope?.languages ?? [])
      .filter((code) => !languages.some((language) => language.code === code))
      .map((code) => ({ code, label: t('not-in-market', { code }) })),
  ];

  async function save() {
    if (inFlight.current || !ready) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    try {
      const result = await callApi<TranslatorScope>(
        'POST',
        translatorScopePath(accountId),
        {
          languages: codes,
          surfaces: LANGUAGE_SURFACES.filter((surface) => places.includes(surface)),
          expectedVersion: scope?.version ?? 0,
        },
        csrfToken,
      );
      if (result.ok) {
        onSaved(result.body);
        onClose();
        toast.success(t('saved'));
        return;
      }
      if (result.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      setProblem(
        errors(
          result.failure.code === 'languages.conflict'
            ? 'scope-conflict'
            : languageProblemOf(result.failure),
        ),
      );
      onRefused();
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <Dialog
      open
      title={scope === null ? t('add-title') : t('change-title', { name })}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            {t('cancel')}
          </Button>
          <Button
            onClick={() => void save()}
            loading={pending}
            softDisabled={!ready}
            aria-describedby={ready ? undefined : 'translator-scope-needs'}
          >
            {t('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        <p>{t('dialog-body')}</p>
        {scope === null ? (
          <SearchSelect
            label={t('col.person')}
            alwaysSearch
            options={people.map((each) => ({
              value: each.accountId,
              label: each.name,
              description:
                each.name === each.email ? each.role : partsText([each.email, each.role], locale),
            }))}
            placeholder={t('choose-person')}
            value={person}
            onChange={setPerson}
            labels={{
              search: t('search-people'),
              noResults: t('no-people'),
              empty: t('nobody-left'),
            }}
          />
        ) : null}
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-fg">{t('col.languages')}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {offered.map(({ code, label }) => (
              <CheckboxRow
                key={code}
                label={label}
                checked={codes.includes(code)}
                onChange={(event) =>
                  setCodes((now) =>
                    event.target.checked ? [...now, code] : now.filter((each) => each !== code),
                  )
                }
              />
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-fg">{t('col.places')}</legend>
          <div className="flex flex-col gap-2">
            {LANGUAGE_SURFACES.map((surface) => (
              <CheckboxRow
                key={surface}
                label={surfaceName(surface)}
                checked={places.includes(surface)}
                onChange={(event) =>
                  setPlaces((now) =>
                    event.target.checked
                      ? [...now, surface]
                      : now.filter((each) => each !== surface),
                  )
                }
              />
            ))}
          </div>
        </fieldset>
        {ready ? null : (
          <p id="translator-scope-needs" className="text-fg-muted">
            {scope === null ? t('needs-all') : t('needs-both')}
          </p>
        )}
      </div>
    </Dialog>
  );
}
