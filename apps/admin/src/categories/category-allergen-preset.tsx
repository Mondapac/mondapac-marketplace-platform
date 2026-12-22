'use client';

import { Banner, Button, LoadError, Select } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import { CategoryProblemBanner } from './category-problem.tsx';
import { useCategoryCall } from './use-category-call.ts';
import {
  API_CATEGORIES,
  type AllergenPresetBody,
  type AllergenPresetLists,
  type DetailBody,
} from './types.ts';

type Load = 'loading' | 'ready' | 'failed';
type Mark = '' | 'contains' | 'may-contain';

/** An answer that is not the shape of the API's is treated as a failed read, never rendered. */
const isPreset = (body: unknown): body is AllergenPresetBody => {
  const view = body as AllergenPresetBody;
  return (
    typeof body === 'object' &&
    body !== null &&
    Array.isArray(view.offered) &&
    typeof view.own === 'object' &&
    view.own !== null &&
    Array.isArray(view.own.contains) &&
    Array.isArray(view.own.mayContain)
  );
};

/** The allergen codes are Market data; the page shows them as words (`tree-nuts` as `Tree nuts`). */
const wordsOf = (code: string) => {
  const text = code.replace(/-/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

const marksOf = (view: AllergenPresetBody): Record<string, Mark> => {
  const marks: Record<string, Mark> = {};
  for (const code of view.own.contains) marks[code] = 'contains';
  for (const code of view.own.mayContain) marks[code] = 'may-contain';
  return marks;
};

/**
 * The allergens a food category starts its products from (diet and allergen plan, DA3 part 5b).
 * A seller may apply it to a product as a starting point; it is never saved on a product by
 * itself, and an allergen left out is "not recorded", never "None". A category without a preset
 * uses its nearest parent's, shown here. An editor marks each allergen Contains, May contain or
 * leaves it out; clearing removes every mark. The preset does not change the category version.
 */
export function CategoryAllergenPresetSection({
  category,
  canEdit,
  csrfToken,
}: {
  readonly category: DetailBody['category'];
  readonly canEdit: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('categories.allergen-preset');
  const call = useCategoryCall(csrfToken);
  const [load, setLoad] = useState<Load>('loading');
  const [view, setView] = useState<AllergenPresetBody | null>(null);
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [note, setNote] = useState<string | null>(null);
  const path = `${API_CATEGORIES}/${category.id}/allergen-preset`;
  const editable = canEdit && (category.status === 'active' || category.status === 'hidden');

  const read = useCallback(async () => {
    setLoad('loading');
    const answer = await callApi<AllergenPresetBody>('GET', path);
    if (answer.ok && isPreset(answer.body)) {
      setView(answer.body);
      setMarks(marksOf(answer.body));
      setLoad('ready');
    } else {
      setLoad('failed');
    }
  }, [path]);

  useEffect(() => {
    void read();
  }, [read]);

  const lists = (from: Record<string, Mark>, offered: readonly string[]) => ({
    contains: offered.filter((code) => from[code] === 'contains'),
    mayContain: offered.filter((code) => from[code] === 'may-contain'),
  });

  async function write(next: Record<string, Mark>, done: string) {
    if (view === null) return;
    setNote(null);
    const answer = await call.run<AllergenPresetBody>('PUT', path, lists(next, view.offered));
    if (answer.ok && isPreset(answer.body)) {
      setView(answer.body);
      setMarks(marksOf(answer.body));
      setNote(done);
    }
  }

  const changed =
    view !== null &&
    JSON.stringify(lists(marks, view.offered)) !==
      JSON.stringify({ contains: view.own.contains, mayContain: view.own.mayContain });
  const hasOwn = view !== null && (view.own.contains.length > 0 || view.own.mayContain.length > 0);
  const inherited = view?.effective?.inherited === true ? view.effective : null;
  // An empty list is left out, never written as "none".
  const summaryOf = (from: AllergenPresetLists) =>
    [
      from.contains.length === 0
        ? null
        : t('inherited-contains', { list: from.contains.map(wordsOf).join(', ') }),
      from.mayContain.length === 0
        ? null
        : t('inherited-may-contain', { list: from.mayContain.map(wordsOf).join(', ') }),
    ]
      .filter((part) => part !== null)
      .join(' ');

  return (
    <section aria-labelledby="category-allergen-preset-title" className="flex flex-col gap-2">
      <h3 id="category-allergen-preset-title" className="m-0 text-base font-semibold">
        {t('title')}
      </h3>
      <p className="m-0 text-sm text-fg-muted">{t('help')}</p>
      {load === 'loading' ? <p className="m-0 text-sm text-fg-muted">{t('loading')}</p> : null}
      {load === 'failed' ? (
        <LoadError
          message={t('load-error')}
          retryLabel={t('retry')}
          onRetry={() => void read()}
          className="p-0"
        />
      ) : null}
      {view === null ? null : (
        <>
          {inherited !== null && !hasOwn ? (
            <p className="m-0 text-sm text-fg-muted">
              {t('inherited', { summary: summaryOf(inherited) })}
            </p>
          ) : null}
          {view.effective === null && !hasOwn && !editable ? (
            <p className="m-0 text-sm text-fg-muted">{t('no-preset')}</p>
          ) : null}
          {editable || hasOwn ? (
            <ul
              aria-label={t('label')}
              className="m-0 grid list-none grid-cols-1 gap-x-4 gap-y-2 p-0 sm:grid-cols-2 lg:grid-cols-3"
            >
              {view.offered.map((code) => (
                <li key={code} className="text-sm">
                  <Select
                    label={t('allergen-label', { allergen: wordsOf(code) })}
                    value={marks[code] ?? ''}
                    disabled={!editable || call.pending}
                    onChange={(event) =>
                      setMarks((current) => ({ ...current, [code]: event.target.value as Mark }))
                    }
                    options={[
                      { value: '', label: t('mark-none') },
                      { value: 'contains', label: t('mark-contains') },
                      { value: 'may-contain', label: t('mark-may-contain') },
                    ]}
                  />
                </li>
              ))}
            </ul>
          ) : null}
          {editable ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                loading={call.pending}
                disabled={call.pending || !changed}
                onClick={() => void write(marks, t('note-saved'))}
              >
                {t('save')}
              </Button>
              {hasOwn ? (
                <Button
                  variant="secondary"
                  disabled={call.pending || changed}
                  onClick={() => void write({}, t('note-cleared'))}
                >
                  {t('clear')}
                </Button>
              ) : null}
              {changed ? null : <span className="text-sm text-fg-muted">{t('unchanged')}</span>}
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
    </section>
  );
}
