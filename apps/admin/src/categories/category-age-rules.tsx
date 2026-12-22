'use client';

import { Banner, Button, Dialog, LoadError, Select } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import { CategoryProblemBanner } from './category-problem.tsx';
import { useCategoryCall } from './use-category-call.ts';
import { AGE_MINIMUMS, API_CATEGORIES, type AgeRulesBody, type DetailBody } from './types.ts';

type Load = 'loading' | 'ready' | 'failed';

/** An answer that is not the shape of the API's is treated as a failed read, never rendered. */
const isRules = (body: unknown): body is AgeRulesBody =>
  typeof body === 'object' &&
  body !== null &&
  Array.isArray((body as AgeRulesBody).regions) &&
  Array.isArray((body as AgeRulesBody).effective);

/**
 * The age restriction of a category (core group phase 4): the minimum buyer age the law of a place
 * sets for the goods, for the whole Market or one region (state). Products in the category and its
 * subcategories follow it; the highest age per place wins, so a rule inherited from a parent shows
 * beside the category's own. An editor sets a rule (the same place again replaces the age) and
 * removes the rules the category itself carries; a reader sees the buttons off. The rule does not
 * change the category version, so nothing here makes the rest of the page stale. What buyers see
 * and what checkout does with it is a separate design.
 */
export function CategoryAgeRulesSection({
  category,
  canEdit,
  csrfToken,
}: {
  readonly category: DetailBody['category'];
  readonly canEdit: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('categories.age');
  const call = useCategoryCall(csrfToken);
  const [load, setLoad] = useState<Load>('loading');
  const [rules, setRules] = useState<AgeRulesBody | null>(null);
  const [region, setRegion] = useState('');
  const [age, setAge] = useState(String(AGE_MINIMUMS[1]));
  const [note, setNote] = useState<string | null>(null);
  // The place whose rule an admin is about to remove (null is the whole Market); undefined: none.
  const [removing, setRemoving] = useState<string | null | undefined>(undefined);
  const path = `${API_CATEGORIES}/${category.id}/age-rules`;
  const editable = canEdit && (category.status === 'active' || category.status === 'hidden');

  const read = useCallback(async () => {
    setLoad('loading');
    const answer = await callApi<AgeRulesBody>('GET', path);
    if (answer.ok && isRules(answer.body)) {
      setRules(answer.body);
      setLoad('ready');
    } else {
      setLoad('failed');
    }
  }, [path]);

  useEffect(() => {
    void read();
  }, [read]);

  const where = (regionCode: string | null) =>
    regionCode === null ? t('whole-market') : regionCode;

  async function set() {
    setNote(null);
    const answer = await call.run<AgeRulesBody>('PUT', path, {
      regionCode: region === '' ? null : region,
      minimumAge: Number(age),
    });
    if (answer.ok && isRules(answer.body)) {
      setRules(answer.body);
      setNote(t('note-set'));
    }
  }

  async function remove(regionCode: string | null) {
    setNote(null);
    const answer = await call.run<AgeRulesBody>('POST', `${path}/remove`, { regionCode });
    setRemoving(undefined);
    if (answer.ok && isRules(answer.body)) {
      setRules(answer.body);
      setNote(t('note-removed'));
    }
  }

  return (
    <section aria-labelledby="category-age-title" className="flex flex-col gap-2">
      <h3 id="category-age-title" className="m-0 text-base font-semibold">
        {t('title')}
      </h3>
      <p className="m-0 text-sm text-fg-muted">
        {t('help')} {t('saves-at-once')}
      </p>
      {load === 'loading' ? <p className="m-0 text-sm text-fg-muted">{t('loading')}</p> : null}
      {load === 'failed' ? (
        <LoadError
          message={t('load-error')}
          retryLabel={t('retry')}
          onRetry={() => void read()}
          className="p-0"
        />
      ) : null}
      {rules === null ? null : (
        <>
          {rules.effective.length === 0 ? (
            <p className="m-0 text-sm text-fg-muted">{t('none')}</p>
          ) : (
            <ul aria-label={t('label')} className="m-0 flex list-none flex-col gap-1 p-0">
              {rules.effective.map((rule) => (
                <li
                  key={rule.regionCode ?? ''}
                  className="flex flex-wrap items-center gap-2 text-sm"
                >
                  <span>{t('rule', { where: where(rule.regionCode), age: rule.minimumAge })}</span>
                  <span className="text-fg-muted">
                    {rule.inherited ? t('inherited') : t('own')}
                  </span>
                  {rule.inherited ? null : (
                    <Button
                      variant="secondary"
                      disabled={!editable || call.pending}
                      aria-label={t('remove-label', { where: where(rule.regionCode) })}
                      onClick={() => setRemoving(rule.regionCode)}
                    >
                      {t('remove')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {editable ? (
            <div className="flex flex-wrap items-end gap-2">
              <Select
                label={t('region-label')}
                value={region}
                onChange={(event) => setRegion(event.target.value)}
                options={[
                  { value: '', label: t('whole-market') },
                  ...rules.regions.map((code) => ({ value: code, label: code })),
                ]}
              />
              <Select
                label={t('age-label')}
                value={age}
                onChange={(event) => setAge(event.target.value)}
                options={AGE_MINIMUMS.map((value) => ({
                  value: String(value),
                  label: t('age-option', { age: value }),
                }))}
              />
              <Button loading={call.pending} disabled={call.pending} onClick={() => void set()}>
                {t('set')}
              </Button>
            </div>
          ) : canEdit ? null : (
            <p className="m-0 text-sm text-fg-muted">{t('read-only')}</p>
          )}
        </>
      )}
      <CategoryProblemBanner problem={call.problem} />
      {call.problem?.reload === true ? (
        <div>
          <Button variant="secondary" onClick={() => void read()}>
            {t('reload')}
          </Button>
        </div>
      ) : null}
      {note === null ? null : <Banner tone="success">{note}</Banner>}
      {removing === undefined ? null : (
        <Dialog
          open
          title={t('remove-title', { where: where(removing) })}
          onClose={() => setRemoving(undefined)}
          actions={
            <>
              <Button
                variant="secondary"
                disabled={call.pending}
                onClick={() => setRemoving(undefined)}
              >
                {t('remove-cancel')}
              </Button>
              <Button
                variant="destructive-solid"
                loading={call.pending}
                disabled={call.pending}
                onClick={() => void remove(removing)}
              >
                {t('remove-confirm')}
              </Button>
            </>
          }
        >
          {t('remove-body')}
        </Dialog>
      )}
    </section>
  );
}
