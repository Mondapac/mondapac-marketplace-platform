'use client';

import {
  Banner,
  Button,
  SaveBar,
  SearchSelect,
  SettingsPage,
  SettingsSection,
  TextField,
  absoluteTime,
  toast,
  useSettingsForm,
  type SaveResult,
  type SearchSelectOption,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { useSelectLabels } from '../attributes/select-labels.ts';
import { BlockedWordsWarning } from '../content/blocked-words-warning.tsx';
import { SettingsConflictView } from '../settings/conflict-view.tsx';
import { useSettingsChrome } from '../settings/settings-chrome.ts';
import { listText, partsText } from '../shared/intl.ts';
import { PickedList } from '../shared/picker/picked-list.tsx';
import { shortId } from '../shared/short-id.ts';
import { searchSettingsProblemOf } from './errors.ts';
import {
  MAX_POPULAR,
  SEARCH_SETTINGS_PATH,
  WORD_MAX,
  WORD_MIN,
  categoryPaths,
  keyOf,
  sameList,
  searchSettingsAnswerOf,
  wordOf,
  type PopularEntry,
  type SearchSettingsAnswer,
} from './types.ts';

const P = 'site-search-settings';
type Draft = readonly PopularEntry[];

async function reload(): Promise<SearchSettingsAnswer | null> {
  const fresh = await callApi<unknown>('GET', SEARCH_SETTINGS_PATH);
  return fresh.ok ? searchSettingsAnswerOf(fresh.body) : null;
}

/**
 * Settings › Storefront › Site search (Menus upgrade design, section 8): one card per search
 * setting. Today the popular searches: words and categories in one order, offered in the search
 * panel, on the search page and when nothing is found. There is no draft: a save is what buyers
 * see. A stale version keeps the admin's list and compares it with what is saved now.
 */
export function SiteSearchPanel({
  initial,
  canManage,
  csrfToken,
}: {
  readonly initial: SearchSettingsAnswer;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const chrome = useSettingsChrome();
  const selectLabels = useSelectLabels();
  const adders = useRef<HTMLDivElement>(null);
  const [typed, setTyped] = useState('');
  const [wordError, setWordError] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);

  // The names come with every answer; the newest one that has them is used.
  const [categories, setCategories] = useState(initial.categories);
  const paths = useMemo(() => categoryPaths(categories ?? []), [categories]);
  const live = useMemo(
    () => new Set((categories ?? []).filter((row) => row.inMenu).map((row) => row.id)),
    [categories],
  );
  const pathText = (id: string): string | undefined => {
    const path = paths.get(id);
    return path === undefined ? undefined : partsText(path, locale, ' › ');
  };
  const nameOf = (entry: PopularEntry): string =>
    entry.kind === 'word'
      ? entry.text
      : t(`${P}.popular.category`, {
          name: pathText(entry.id) ?? t(`${P}.popular.unknown-category`, { id: shortId(entry.id) }),
        });

  const form = useSettingsForm<SearchSettingsAnswer, Draft>({
    initial,
    toDraft: (answer) => answer.popular,
    versionOf: (answer) => answer.version,
    reload: async () => {
      const fresh = await reload();
      if (fresh !== null && fresh.categories !== null) setCategories(fresh.categories);
      return fresh;
    },
    changes: (saved, draft) =>
      sameList(saved.popular, draft)
        ? []
        : [
            {
              key: 'popular',
              label: t(`${P}.popular.title`),
              saved: listText(saved.popular.map(nameOf), locale) || t(`${P}.popular.none`),
              yours: listText(draft.map(nameOf), locale) || t(`${P}.popular.none`),
            },
          ],
  });
  const list = form.draft;
  const full = list.length >= MAX_POPULAR;

  /** The list with the typed word at its end, or null after saying what is wrong with it. */
  function withTyped(): Draft | null {
    const checked = wordOf(typed, list);
    if ('problem' in checked) {
      setWordError(
        t(`${P}.popular.word-error.${checked.problem}`, {
          word: checked.word,
          min: WORD_MIN,
          max: checked.problem === 'full' ? MAX_POPULAR : WORD_MAX,
        }),
      );
      adders.current?.querySelector('input')?.focus();
      return null;
    }
    const next: Draft = [...list, { kind: 'word', text: checked.word }];
    form.setDraft(next);
    setTyped('');
    setWordError(undefined);
    return next;
  }

  const optionOf = (id: string): SearchSelectOption => {
    const path = paths.get(id) ?? [];
    return {
      value: id,
      label: path.at(-1) ?? t(`${P}.popular.unknown-category`, { id: shortId(id) }),
      ...(path.length > 1 ? { description: partsText(path.slice(0, -1), locale, ' › ') } : {}),
      ...(categories !== null && !live.has(id) ? { note: t(`${P}.popular.hidden`) } : {}),
    };
  };
  const chosen = list.flatMap((entry) => (entry.kind === 'category' ? [entry.id] : []));
  const setChosen = (ids: readonly string[]) => {
    const kept = list.filter((entry) => entry.kind === 'word' || ids.includes(entry.id));
    const added = ids.filter((id) => !chosen.includes(id));
    form.setDraft([...kept, ...added.map((id) => ({ kind: 'category', id }) as const)]);
  };

  const rows = list.map((entry): SearchSelectOption => {
    const hidden = entry.kind === 'category' && categories !== null && !live.has(entry.id);
    return {
      value: keyOf(entry),
      label: nameOf(entry),
      ...(hidden ? { note: t(`${P}.popular.hidden`) } : {}),
    };
  });
  const byKey = new Map(list.map((entry) => [keyOf(entry), entry]));

  function discard() {
    form.discard();
    setTyped('');
    setWordError(undefined);
    setProblem(null);
  }

  async function save() {
    setProblem(null);
    // A word still in the box is meant too: it is added first, or its problem is said.
    const popular = typed.trim() === '' ? list : withTyped();
    if (popular === null) return;
    const result = await form.run(async (): Promise<SaveResult<SearchSettingsAnswer>> => {
      const { version } = form.theirs ?? form.saved;
      const answer = await callApi<unknown>(
        'PUT',
        SEARCH_SETTINGS_PATH,
        { expectedVersion: version, document: { popular } },
        csrfToken,
      );
      if (answer.ok) {
        const saved = searchSettingsAnswerOf(answer.body) ?? (await reload());
        if (saved !== null) {
          if (saved.categories !== null) setCategories(saved.categories);
          return { status: 'saved', saved };
        }
        setProblem('unknown');
        return { status: 'failed' };
      }
      if (answer.failure.status === 401) {
        window.location.assign('/session-ended');
        return { status: 'failed' };
      }
      const failed = searchSettingsProblemOf(answer.failure);
      if (failed === 'conflict') return { status: 'conflict' };
      setProblem(failed);
      return { status: 'failed' };
    });
    if (result.status === 'saved') toast.success(t(`${P}.saved`));
    else if (result.status === 'conflict' && result.reloaded === false) setProblem('conflict');
  }

  const { changedAt, blockedPlaces } = form.saved;
  const banners = [
    canManage ? null : (
      <Banner key="read-only" tone="info">
        {t(`${P}.read-only`)}
      </Banner>
    ),
    form.theirs === null ? null : (
      <SettingsConflictView key="conflict" conflictId={form.conflictId} changes={form.changes} />
    ),
    problem === null ? null : (
      <Banner key="problem" tone="critical">
        {t(`${P}.error.${problem}`)}
      </Banner>
    ),
    blockedPlaces.length === 0 ? null : (
      <BlockedWordsWarning
        key="blocked"
        places={blockedPlaces.map((place) => t(`${P}.popular.place`, { place }))}
      />
    ),
  ].filter((node) => node !== null);
  const count = canManage ? form.count : 0;

  return (
    <SettingsPage
      title={t(`${P}.title`)}
      lastChanged={
        changedAt === null
          ? { text: t(`${P}.never-changed`) }
          : {
              text: t(`${P}.last-changed`, { when: absoluteTime(changedAt, locale) }),
              dateTime: changedAt,
            }
      }
      banner={
        banners.length === 0 ? undefined : <div className="flex flex-col gap-3">{banners}</div>
      }
      onSubmit={canManage ? () => void save() : undefined}
      dirty={canManage && form.dirty}
      dirtyCount={count}
      leave={chrome.leave}
      saveBar={
        canManage ? (
          <SaveBar {...chrome.saveBar({ count, saving: form.saving, onDiscard: discard })} />
        ) : null
      }
    >
      <SettingsSection title={t(`${P}.popular.title`)} description={t(`${P}.popular.description`)}>
        <div className="flex flex-col gap-4 px-5 py-4">
          <p className="m-0 text-sm text-fg-muted">
            {t(canManage && list.length > 1 ? `${P}.popular.count-drag` : `${P}.popular.count`, {
              count: list.length,
              max: MAX_POPULAR,
            })}
          </p>
          <PickedList
            rows={rows}
            ordered={canManage}
            disabled={!canManage || form.saving}
            emptyFocus={adders}
            confirmRemoval="save"
            onChange={(keys) => form.setDraft(keys.flatMap((key) => byKey.get(key) ?? []))}
          />
          {canManage ? (
            <div ref={adders} className="grid gap-4 md:grid-cols-2">
              <div className="flex items-start gap-2">
                <TextField
                  className="min-w-0 flex-1"
                  label={t(`${P}.popular.add-word`)}
                  help={full ? t(`${P}.popular.full`, { max: MAX_POPULAR }) : undefined}
                  error={wordError}
                  announceError
                  value={typed}
                  dir="auto"
                  autoComplete="off"
                  disabled={full || form.saving}
                  onChange={(event) => {
                    setTyped(event.target.value);
                    setWordError(undefined);
                  }}
                  onKeyDown={(event) => {
                    // Enter adds the word; it does not save the page.
                    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    withTyped();
                  }}
                />
                <Button
                  type="button"
                  variant="secondary"
                  className="mt-6.5 shrink-0"
                  disabled={full || form.saving}
                  onClick={() => withTyped()}
                >
                  {t(`${P}.popular.add`)}
                </Button>
              </div>
              <SearchSelect
                multiple
                chips={false}
                keepOrder
                alwaysSearch
                label={t(`${P}.popular.add-categories`)}
                placeholder={t(`${P}.popular.choose-categories`)}
                options={(categories ?? []).map((row) => optionOf(row.id))}
                value={chosen.map(optionOf)}
                max={MAX_POPULAR - (list.length - chosen.length)}
                doneLabel={t(`${P}.popular.done`)}
                footer={t(`${P}.popular.count`, { count: list.length, max: MAX_POPULAR })}
                labels={{
                  ...selectLabels,
                  search: t(`${P}.popular.search-categories`),
                  noResults: t(`${P}.popular.no-categories`),
                }}
                disabled={form.saving || (full && chosen.length === 0)}
                {...(categories === null
                  ? {
                      loadError: t(`${P}.popular.categories-failed`),
                      onRetry: () =>
                        void reload().then((fresh) => {
                          if (fresh !== null) setCategories(fresh.categories);
                        }),
                    }
                  : {})}
                onChange={(options) => setChosen(options.map((option) => option.value))}
              />
            </div>
          ) : null}
        </div>
      </SettingsSection>
    </SettingsPage>
  );
}
