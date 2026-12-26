'use client';

import { Banner, Button, Dialog, SearchSelect, toast, type SearchSelectOption } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { languageLabel, partsText } from '../shared/intl.ts';
import { languageProblemOf } from './errors.ts';
import {
  LANGUAGES_PATH,
  type AddableLanguage,
  type LanguageChange,
  type MarketLanguage,
} from './types.ts';

/** Adds a registry language to the Market as a Draft (POST languages/admin/languages). */
export function AddLanguageDialog({
  addable,
  csrfToken,
  onClose,
  onAdded,
  onRefused,
}: {
  readonly addable: readonly AddableLanguage[];
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onAdded: (language: MarketLanguage) => void;
  /** The API refused: the panel reads the list again. */
  readonly onRefused: () => void;
}) {
  const locale = useLocale();
  const t = useTranslations('languages.add');
  const errors = useTranslations('languages.error');
  const [picked, setPicked] = useState<SearchSelectOption | null>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);

  async function submit() {
    if (inFlight.current || picked === null) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    try {
      const result = await callApi<LanguageChange>(
        'POST',
        LANGUAGES_PATH,
        { language: picked.value },
        csrfToken,
      );
      if (result.ok) {
        if (result.body.language !== null) onAdded(result.body.language);
        onClose();
        toast.success(t('added'));
        return;
      }
      if (result.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      setProblem(errors(languageProblemOf(result.failure)));
      onRefused();
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <Dialog
      open
      title={t('title')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            {t('cancel')}
          </Button>
          <Button
            onClick={() => void submit()}
            loading={pending}
            loadingLabel={t('adding')}
            softDisabled={picked === null}
          >
            {t('confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        <p>{t('body')}</p>
        <SearchSelect
          label={t('language')}
          alwaysSearch
          options={addable.map((language) => ({
            value: language.code,
            label: languageLabel(language, locale),
            description: partsText([language.nativeName, language.direction.toUpperCase()], locale),
          }))}
          placeholder={t('choose')}
          value={picked}
          onChange={setPicked}
          labels={{ search: t('search'), noResults: t('no-results') }}
        />
      </div>
    </Dialog>
  );
}
