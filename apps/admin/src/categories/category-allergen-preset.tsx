'use client';

import { Banner, Button, CheckboxRow, Dialog, LoadError, SearchField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { FormSaveBar } from '../shared/form-save-bar.tsx';
import {
  EMPTY,
  addTo,
  chipsOf,
  cut,
  draftOf,
  groupState,
  isEmpty,
  listOf,
  movesOf,
  removeFrom,
  sameDraft,
  type AllergenRow,
  type Chip,
  type Draft,
} from './allergen-form-model.ts';
import { CategoryProblemBanner } from './category-problem.tsx';
import { useCategoryCall } from './use-category-call.ts';
import { API_CATEGORIES, type AllergenPresetBody, type DetailBody } from './types.ts';
import { listText } from '../shared/intl.ts';

type Load = 'loading' | 'ready' | 'failed';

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

/** The allergen codes are Market data; the page shows them as words (`pine-nut` as `Pine nut`). */
const wordsOf = (code: string) => {
  const text = code.replace(/-/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** What the form shows for the groups: only members the Market offers; none for an older API. */
const groupsOf = (view: AllergenPresetBody): Readonly<Record<string, readonly string[]>> =>
  view.groups ?? {};

type Mode = 'parent' | 'own';

/**
 * The allergens a food category starts its products from (diet and allergen plan, DA3 part 5b),
 * as two rows of chips, Contains and May contain, instead of one select per allergen. Only what
 * is marked is shown; a searchable list adds more (Tree nuts is a shortcut for every nut, each nut
 * is stored by its own code). An allergen sits in one row only; moving one from Contains to May
 * contain says "Weaker warning". A category with no preset of its own follows its parent's, shown
 * with the parent's name; "Use own for this category" starts from a copy, and emptying the rows makes
 * it follow the parent again. Unmarked means "not recorded", never "None". One Save bar saves it.
 */
export function CategoryAllergenPresetSection({
  category,
  canEdit,
  csrfToken,
  onDirty,
  categoryName,
}: {
  readonly category: DetailBody['category'];
  readonly canEdit: boolean;
  readonly csrfToken: string;
  /** The page asks before unsaved rows are left (the category's own page). */
  readonly onDirty?: (dirty: boolean) => void;
  /** The name of a category by id, to say whose preset a category follows. */
  readonly categoryName?: (id: string) => string | undefined;
}) {
  const t = useTranslations('categories.allergen-preset');
  const call = useCategoryCall(csrfToken);
  const [load, setLoad] = useState<Load>('loading');
  const [view, setView] = useState<AllergenPresetBody | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [mode, setMode] = useState<Mode>('parent');
  const [picker, setPicker] = useState<AllergenRow | null>(null);
  const path = `${API_CATEGORIES}/${category.id}/allergen-preset`;
  const editable = canEdit && (category.status === 'active' || category.status === 'hidden');

  const start = useCallback((body: AllergenPresetBody) => {
    const own = cut(draftOf(body.own), body.offered);
    setView(body);
    setDraft(own);
    setMode(isEmpty(own) ? 'parent' : 'own');
  }, []);

  const read = useCallback(async () => {
    setLoad('loading');
    const answer = await callApi<AllergenPresetBody>('GET', path);
    if (answer.ok && isPreset(answer.body)) {
      start(answer.body);
      setLoad('ready');
    } else {
      setLoad('failed');
    }
  }, [path, start]);

  useEffect(() => {
    void read();
  }, [read]);

  const saved = useMemo(
    () => (view === null ? EMPTY : cut(draftOf(view.own), view.offered)),
    [view],
  );
  // "Use the parent's" saves empty rows: the category then holds no preset of its own.
  const sent = mode === 'parent' ? EMPTY : draft;
  const dirty = view !== null && !sameDraft(sent, saved);
  useEffect(() => {
    onDirty?.(dirty);
  }, [dirty, onDirty]);
  useEffect(() => () => onDirty?.(false), [onDirty]);

  const parent = view?.effective?.inherited === true ? view.effective : null;
  const parentName =
    parent === null ? undefined : (categoryName?.(parent.categoryId) ?? t('parent-fallback'));
  const groups = view === null ? {} : groupsOf(view);

  async function save() {
    if (view === null || !dirty) return;
    const answer = await call.run<AllergenPresetBody>('PUT', path, {
      contains: sent.contains,
      mayContain: sent.mayContain,
    });
    if (answer.ok && isPreset(answer.body)) start(answer.body);
  }

  function discard() {
    call.clear();
    if (view !== null) start(view);
  }

  const label = (chip: Chip) =>
    chip.kind === 'group'
      ? t('group-all', { group: wordsOf(chip.group), count: chip.codes.length })
      : wordsOf(chip.code);

  const rowView = (row: AllergenRow, list: readonly string[], removable: boolean) => {
    const rowName = t(row === 'contains' ? 'row-contains' : 'row-may-contain');
    const chips = chipsOf(list, groups);
    return (
      <div key={row} className="flex flex-col gap-2">
        <h4 className="m-0 text-sm font-semibold">
          <bdi>{rowName}</bdi>
        </h4>
        <ul aria-label={rowName} className="m-0 flex list-none flex-wrap items-center gap-2 p-0">
          {chips.length === 0 ? <li className="text-sm text-fg-muted">{t('row-empty')}</li> : null}
          {chips.map((chip) => (
            <li
              key={chip.kind === 'group' ? `g-${chip.group}` : chip.code}
              className="inline-flex items-center gap-1 rounded-full border border-line bg-surface ps-3 text-sm"
            >
              <span>{label(chip)}</span>
              {removable && editable ? (
                <button
                  type="button"
                  disabled={call.pending}
                  aria-label={t('remove', { name: label(chip), row: rowName })}
                  className="inline-flex size-6 items-center justify-center rounded-full text-fg-muted hover:bg-muted hover:text-fg max-lg:size-11"
                  onClick={() =>
                    setDraft((was) =>
                      removeFrom(was, row, chip.kind === 'group' ? chip.codes : [chip.code]),
                    )
                  }
                >
                  <span aria-hidden="true">×</span>
                </button>
              ) : (
                <span className="pe-3" />
              )}
            </li>
          ))}
          {removable && editable ? (
            <li>
              <Button variant="secondary" disabled={call.pending} onClick={() => setPicker(row)}>
                {t('add-to', { row: rowName })}
              </Button>
            </li>
          ) : null}
        </ul>
      </div>
    );
  };

  const parentLists =
    parent === null ? null : { contains: parent.contains, mayContain: parent.mayContain };
  return (
    <section aria-labelledby="category-allergen-preset-title" className="flex flex-col gap-3">
      <form
        className="flex flex-col gap-3"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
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
        {view === null ? null : mode === 'parent' ? (
          parentLists === null ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="m-0 text-sm text-fg-muted">{t('none-here')}</p>
              {editable ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setDraft(EMPTY);
                    setMode('own');
                  }}
                >
                  {t('add-allergens')}
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="flex flex-col gap-3 rounded-md border border-line p-4">
              <p className="m-0 text-sm font-medium">{t('follows', { name: parentName ?? '' })}</p>
              {rowView('contains', parentLists.contains, false)}
              {rowView('may-contain', parentLists.mayContain, false)}
              {editable ? (
                <div className="flex flex-col items-start gap-1">
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setDraft(cut(draftOf(parentLists), view.offered));
                      setMode('own');
                    }}
                  >
                    {t('set-own')}
                  </Button>
                  <span className="text-sm text-fg-muted">{t('set-own-note')}</span>
                </div>
              ) : null}
            </div>
          )
        ) : (
          <div className="flex flex-col gap-3 rounded-md border border-line p-4">
            {rowView('contains', draft.contains, true)}
            {rowView('may-contain', draft.mayContain, true)}
            <p className="m-0 text-sm text-fg-muted">{t('unmarked')}</p>
            {isEmpty(draft) ? (
              <Banner tone="info">
                {parentName === undefined
                  ? t('empty-follows-none')
                  : t('empty-follows', { name: parentName })}
              </Banner>
            ) : null}
            {editable && parent !== null ? (
              <div className="flex flex-col items-start gap-1">
                <Button
                  variant="secondary"
                  disabled={call.pending}
                  onClick={() => {
                    setDraft(EMPTY);
                    setMode('parent');
                  }}
                >
                  {t('use-parent')}
                </Button>
                <span className="text-sm text-fg-muted">{t('use-parent-note')}</span>
              </div>
            ) : null}
          </div>
        )}
        {!canEdit && view !== null ? (
          <p className="m-0 text-sm text-fg-muted">{t('read-only')}</p>
        ) : null}
        <CategoryProblemBanner problem={call.problem} />
        {call.problem?.reload === true ? (
          <div>
            <Button variant="secondary" onClick={() => void read()}>
              {t('reload')}
            </Button>
          </div>
        ) : null}
        {editable ? <FormSaveBar dirty={dirty} saving={call.pending} onDiscard={discard} /> : null}
      </form>
      {picker !== null && view !== null ? (
        <AllergenPicker
          row={picker}
          offered={view.offered}
          groups={groups}
          draft={draft}
          onClose={() => setPicker(null)}
          onDone={(codes) => {
            setDraft((was) => addTo(was, picker, codes, view.offered));
            setPicker(null);
          }}
        />
      ) : null}
    </section>
  );
}

/** The searchable multi-pick that adds allergens to one row (a group ticks all its members). */
function AllergenPicker({
  row,
  offered,
  groups,
  draft,
  onClose,
  onDone,
}: {
  readonly row: AllergenRow;
  readonly offered: readonly string[];
  readonly groups: Readonly<Record<string, readonly string[]>>;
  readonly draft: Draft;
  readonly onClose: () => void;
  readonly onDone: (codes: readonly string[]) => void;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('categories.allergen-preset');
  const rowName = t(row === 'contains' ? 'row-contains' : 'row-may-contain');
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const here = listOf(draft, row);
  const free = offered.filter((code) => !here.includes(code));
  const needle = query.trim().toLowerCase();
  const matches = (code: string) => wordsOf(code).toLowerCase().includes(needle);
  const grouped = new Set(Object.values(groups).flat());
  const toggle = (codes: readonly string[], on: boolean) =>
    setChosen((was) => {
      const next = new Set(was);
      for (const code of codes) {
        if (on) next.add(code);
        else next.delete(code);
      }
      return next;
    });
  const picked = [...chosen];
  const moves = movesOf(draft, row, picked).filter((move) => move.from !== null);
  const weaker = row === 'may-contain' ? moves.filter((move) => move.from === 'contains') : [];
  const stronger = row === 'contains' ? moves.filter((move) => move.from === 'may-contain') : [];
  const list = (items: readonly { readonly code: string }[]) =>
    listText(
      items.map((item) => wordsOf(item.code)),
      pageLocale,
    );
  return (
    <Dialog
      open
      title={t('picker-title', { row: rowName })}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button disabled={picked.length === 0} onClick={() => onDone(picked)}>
            {t('done')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <SearchField
          label={t('find')}
          placeholder={t('find')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <ul className="m-0 flex max-h-72 list-none flex-col overflow-y-auto p-0">
          {Object.entries(groups).map(([group, members]) => {
            const free2 = members.filter((code) => free.includes(code));
            if (free2.length === 0) return null;
            if (
              needle !== '' &&
              !wordsOf(group).toLowerCase().includes(needle) &&
              !free2.some(matches)
            )
              return null;
            const state = groupState(free2, chosen);
            return (
              <li key={group}>
                <GroupBox
                  label={t('group-all', { group: wordsOf(group), count: free2.length })}
                  state={state}
                  onChange={(on) => toggle(free2, on)}
                />
              </li>
            );
          })}
          {free
            .filter((code) => (needle === '' ? true : matches(code)))
            .map((code) => (
              <li key={code} className={grouped.has(code) ? 'ps-6' : ''}>
                <CheckboxRow
                  touch
                  label={wordsOf(code)}
                  checked={chosen.has(code)}
                  onChange={(event) => toggle([code], event.target.checked)}
                />
              </li>
            ))}
        </ul>
        {weaker.length > 0 ? (
          <Banner tone="attention">
            <strong>{t('weaker', { list: list(weaker) })}</strong>
          </Banner>
        ) : null}
        {stronger.length > 0 ? (
          <Banner tone="info">{t('stronger', { list: list(stronger) })}</Banner>
        ) : null}
      </div>
    </Dialog>
  );
}

/** A group's checkbox: checked when every member is chosen, half when some are. */
function GroupBox({
  label,
  state,
  onChange,
}: {
  readonly label: string;
  readonly state: 'all' | 'some' | 'none';
  readonly onChange: (on: boolean) => void;
}) {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (box.current !== null) box.current.indeterminate = state === 'some';
  }, [state]);
  return (
    <label className="flex min-h-12 items-center gap-3 text-sm font-medium max-lg:py-3.5">
      <input
        ref={box}
        type="checkbox"
        className="size-4 shrink-0 accent-accent"
        checked={state === 'all'}
        onChange={(event) => onChange(event.target.checked)}
      />
      {label}
    </label>
  );
}
