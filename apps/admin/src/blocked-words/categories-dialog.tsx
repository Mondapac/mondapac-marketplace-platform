'use client';

import { Badge, Banner, Button, Dialog, Select, TextField, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { problemOf } from './problem.ts';
import {
  BLOCKED_WORDS_CATEGORIES_PATH,
  BLOCKED_WORD_ACTIONS,
  BLOCKED_WORD_AREAS,
  categoryLabel,
  NAME_LANGUAGES,
  type BlockedWordAction,
  type BlockedWordArea,
  type BlockedWordCategory,
} from './types.ts';

const P = 'blocked-words.categories';

interface Draft {
  /** null: a new category. */
  readonly category: BlockedWordCategory | null;
  readonly names: Readonly<Record<string, string>>;
  readonly actions: Readonly<Record<BlockedWordArea, BlockedWordAction>>;
}

const NEW_ACTIONS: Readonly<Record<BlockedWordArea, BlockedWordAction>> = {
  catalogue: 'refuse',
  reviews: 'hold',
  assistant: 'refuse',
};

/**
 * The categories of the list: each one's name in English, Persian and Arabic, and what each area
 * does with a word of it (refuse it, hold it for a person, or ignore the category there). A category
 * is archived only when no live word is in it; each save asks a fresh two-step code.
 */
export function CategoriesDialog({
  categories,
  canManage,
  csrfToken,
  onClose,
  onChanged,
}: {
  readonly categories: readonly BlockedWordCategory[];
  readonly canManage: boolean;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onChanged: () => void;
}) {
  const t = useTranslations(P);
  const tp = useTranslations('blocked-words.problem');
  const locale = useLocale();
  const guarded = useGuardedCall();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [nameError, setNameError] = useState(false);
  const inFlight = useRef(false);

  const edit = (category: BlockedWordCategory | null) => {
    setProblem(null);
    setNameError(false);
    setDraft({
      category,
      names: category === null ? {} : category.names,
      actions: category === null ? NEW_ACTIONS : category.actions,
    });
  };

  async function send(archived: boolean) {
    if (inFlight.current || draft === null) return;
    const names: Record<string, string> = {};
    for (const code of NAME_LANGUAGES) {
      const value = (draft.names[code] ?? '').trim();
      if (value !== '') names[code] = value;
    }
    // Names kept for other languages stay as they were.
    for (const [code, value] of Object.entries(draft.names)) {
      if (!(NAME_LANGUAGES as readonly string[]).includes(code)) names[code] = value;
    }
    if ((names['en'] ?? '') === '') {
      setNameError(true);
      return;
    }
    setNameError(false);
    inFlight.current = true;
    setBusy(true);
    setProblem(null);
    const answer =
      draft.category === null
        ? await guarded<unknown>(
            'POST',
            BLOCKED_WORDS_CATEGORIES_PATH,
            { names, actions: draft.actions },
            csrfToken,
          )
        : await guarded<unknown>(
            'POST',
            `${BLOCKED_WORDS_CATEGORIES_PATH}/${draft.category.id}`,
            {
              names,
              actions: draft.actions,
              archived,
              expectedVersion: draft.category.version,
            },
            csrfToken,
          );
    inFlight.current = false;
    setBusy(false);
    if (answer.ok) {
      toast.success(
        t(
          draft.category === null
            ? 'made'
            : archived !== draft.category.archived
              ? archived
                ? 'archived-done'
                : 'restored'
              : 'saved',
        ),
      );
      setDraft(null);
      onChanged();
      return;
    }
    if (isStepUpCancelled(answer)) return;
    if (answer.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const key = problemOf(answer.failure);
    if (key === 'duplicate') setNameError(true);
    setProblem(key);
    if (key === 'conflict') onChanged();
  }

  if (draft !== null) {
    const current = draft.category;
    return (
      <Dialog
        open
        size="form"
        title={
          current === null
            ? t('new-title')
            : t('edit-title', { name: categoryLabel(current, locale) })
        }
        onClose={busy ? () => undefined : () => setDraft(null)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setDraft(null)} disabled={busy}>
              {t('back')}
            </Button>
            {current === null ? null : current.archived ? (
              <Button variant="secondary" onClick={() => void send(false)} disabled={busy}>
                {t('restore')}
              </Button>
            ) : (
              <Button
                variant="secondary"
                onClick={() => void send(true)}
                disabled={busy || current.words > 0}
              >
                {t('archive')}
              </Button>
            )}
            <Button onClick={() => void send(current?.archived ?? false)} disabled={busy}>
              {busy ? t('working') : t('save')}
            </Button>
          </>
        }
        actionsNote={
          current !== null && !current.archived && current.words > 0
            ? t('archive-blocked', { count: current.words })
            : undefined
        }
      >
        <div className="flex flex-col gap-4">
          {problem === null ? null : <Banner tone="critical">{tp(problem)}</Banner>}
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1 font-medium">{t('names')}</legend>
            {NAME_LANGUAGES.map((code) => (
              <TextField
                key={code}
                label={t(`name.${code}`)}
                value={draft.names[code] ?? ''}
                maxLength={60}
                dir={code === 'en' ? 'ltr' : 'rtl'}
                lang={code}
                error={code === 'en' && nameError ? t('name-error') : undefined}
                optionalLabel={code === 'en' ? undefined : t('optional')}
                onChange={(event) =>
                  setDraft({ ...draft, names: { ...draft.names, [code]: event.target.value } })
                }
              />
            ))}
          </fieldset>
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1 font-medium">{t('actions')}</legend>
            {BLOCKED_WORD_AREAS.map((area) => (
              <Select
                key={area}
                label={t(`area.${area}`)}
                help={t(`area-help.${area}`)}
                options={BLOCKED_WORD_ACTIONS.map((action) => ({
                  value: action,
                  label: t(`action.${action}`),
                }))}
                value={draft.actions[area]}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    actions: { ...draft.actions, [area]: event.target.value as BlockedWordAction },
                  })
                }
              />
            ))}
          </fieldset>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      open
      size="form"
      title={t('title')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('close')}
          </Button>
          {canManage ? <Button onClick={() => edit(null)}>{t('new')}</Button> : null}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-fg-muted">{t('body')}</p>
        <ul className="flex flex-col">
          {categories.map((category) => (
            <li
              key={category.id}
              className="flex items-start justify-between gap-3 border-b border-line py-3"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <span className="font-medium wrap-anywhere">
                  {categoryLabel(category, locale)}
                  {category.archived ? (
                    <>
                      {' '}
                      <Badge tone="neutral">{t('archived')}</Badge>
                    </>
                  ) : null}
                </span>
                <dl className="flex flex-col gap-0.5 text-sm text-fg-muted">
                  {BLOCKED_WORD_AREAS.map((area) => (
                    <div key={area} className="flex flex-wrap gap-x-1.5">
                      <dt>{t(`area.${area}`)}:</dt>
                      <dd className="text-fg">{t(`action.${category.actions[area]}`)}</dd>
                    </div>
                  ))}
                </dl>
                <span className="text-sm text-fg-muted">
                  {t('live-words', { count: category.words })}
                </span>
              </div>
              {canManage ? (
                <Button variant="secondary" onClick={() => edit(category)}>
                  {t('edit')}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  );
}
