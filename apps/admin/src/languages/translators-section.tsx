'use client';

import { Banner, Button, ConfirmAction, Menu, SettingsSection, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { languageLabel, listText } from '../shared/intl.ts';
import { languageProblemOf } from './errors.ts';
import { TranslatorScopeDialog } from './translator-scope-dialog.tsx';
import {
  TRANSLATOR_SCOPES_PATH,
  translatorScopePath,
  type MarketLanguage,
  type TranslatorPerson,
  type TranslatorScope,
  type TranslatorScopes,
} from './types.ts';

/**
 * Who may translate what (ADR-0068): the accounts limited to some languages on some surfaces, a few
 * per language. A scope gives no permission; the server asks it for every text shown or saved.
 */
export function TranslatorsSection({
  initial,
  people,
  ownAccountId,
  languages,
  csrfToken,
}: {
  /** Null when the scopes could not be read. */
  readonly initial: TranslatorScopes | null;
  /** Null when the admin accounts could not be read, or the reader may not see them. */
  readonly people: readonly TranslatorPerson[] | null;
  readonly ownAccountId: string;
  /** The languages the Market has added. */
  readonly languages: readonly MarketLanguage[];
  readonly csrfToken: string;
}) {
  const locale = useLocale();
  const t = useTranslations('languages.translators');
  const surfaceName = useTranslations('languages.surface');
  const errors = useTranslations('languages.error');
  const [scopes, setScopes] = useState(initial?.scopes ?? null);
  const [reading, setReading] = useState(false);
  const [editing, setEditing] = useState<TranslatorScope | 'new' | null>(null);
  const [removing, setRemoving] = useState<TranslatorScope | null>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const focusAdd = useRef(false);

  // The menu that opened the removal goes away with its row, so the focus moves to Add.
  useEffect(() => {
    if (!focusAdd.current || removing !== null) return;
    focusAdd.current = false;
    addButton.current?.focus();
  }, [removing]);

  const personOf = (accountId: string) => people?.find((each) => each.accountId === accountId);
  // Without the accounts a row still has to be told from the others: the end of its id.
  const nameOf = (accountId: string) =>
    personOf(accountId)?.name ?? t('unknown-person', { id: accountId.slice(-6) });
  const nameOfLanguage = (code: string) => {
    const language = languages.find((each) => each.code === code);
    return language === undefined ? code : languageLabel(language, locale);
  };
  const addable = (people ?? []).filter(
    (each) =>
      each.active &&
      each.accountId !== ownAccountId &&
      !(scopes ?? []).some((scope) => scope.accountId === each.accountId),
  );
  const cannotAdd =
    people === null ? t('people-unknown') : languages.length === 0 ? t('no-languages') : null;

  /** Answers whether the read worked, so that Try again can say when it did not. */
  async function read(): Promise<boolean> {
    const result = await callApi<TranslatorScopes>('GET', TRANSLATOR_SCOPES_PATH);
    if (result.ok) setScopes(result.body.scopes);
    else if (result.failure.status === 401) window.location.assign('/session-ended');
    return result.ok;
  }

  async function remove(scope: TranslatorScope) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    try {
      const result = await callApi<{ removed: true }>(
        'POST',
        `${translatorScopePath(scope.accountId)}/remove`,
        { expectedVersion: scope.version },
        csrfToken,
      );
      if (result.ok) {
        setScopes((now) => now?.filter((each) => each.accountId !== scope.accountId) ?? null);
        focusAdd.current = true;
        setRemoving(null);
        toast.success(t('removed'));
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
      void read();
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <SettingsSection title={t('title')}>
      <div className="flex flex-col gap-4 p-5 text-sm">
        <p className="text-fg-secondary">{t('body')}</p>
        {scopes === null ? (
          <div className="flex flex-col items-start gap-3">
            <Banner tone="attention">{t('unavailable')}</Banner>
            <Button
              variant="secondary"
              loading={reading}
              onClick={() => {
                setReading(true);
                void read()
                  .then((done) => {
                    if (!done) toast.error(errors('unavailable'));
                  })
                  .finally(() => setReading(false));
              }}
            >
              {t('retry')}
            </Button>
          </div>
        ) : (
          <>
            {scopes.length === 0 ? (
              <p className="rounded-lg border border-line p-4 text-fg-muted">{t('empty')}</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-line">
                <table className="w-full text-start max-sm:block">
                  <caption className="sr-only">{t('title')}</caption>
                  <thead className="bg-muted text-fg-muted max-sm:hidden">
                    <tr>
                      <th scope="col" className="px-3 py-3 font-medium">
                        {t('col.person')}
                      </th>
                      <th scope="col" className="px-3 py-3 font-medium">
                        {t('col.languages')}
                      </th>
                      <th scope="col" className="px-3 py-3 font-medium">
                        {t('col.places')}
                      </th>
                      <th scope="col" className="px-3 py-3 font-medium">
                        <span className="sr-only">{t('col.actions')}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line-row max-sm:block">
                    {scopes.map((scope) => {
                      const person = personOf(scope.accountId);
                      const own = scope.accountId === ownAccountId;
                      return (
                        <tr
                          key={scope.accountId}
                          className="max-sm:relative max-sm:block max-sm:space-y-1 max-sm:p-4 max-sm:pe-16"
                        >
                          <td className="px-3 py-3 align-top max-sm:block max-sm:p-0">
                            <div className="font-medium text-fg">
                              <bdi>{nameOf(scope.accountId)}</bdi>
                            </div>
                            {person === undefined ? null : (
                              <div className="break-words text-fg-muted">
                                {person.name === person.email ? null : (
                                  <>
                                    <bdi>{person.email}</bdi> ·{' '}
                                  </>
                                )}
                                {person.active ? person.role : t('disabled-person')}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3 align-top text-fg max-sm:block max-sm:p-0">
                            <span className="text-fg-muted sm:sr-only">{t('col.languages')}: </span>
                            {listText(scope.languages.map(nameOfLanguage), locale)}
                          </td>
                          <td className="px-3 py-3 align-top text-fg max-sm:block max-sm:p-0">
                            <span className="text-fg-muted sm:sr-only">{t('col.places')}: </span>
                            {listText(
                              scope.surfaces.map((surface) => surfaceName(surface)),
                              locale,
                            )}
                          </td>
                          <td className="px-3 py-3 text-end align-top max-sm:absolute max-sm:end-3 max-sm:top-3 max-sm:p-0">
                            {own ? (
                              <span className="text-fg-muted">{t('own')}</span>
                            ) : (
                              <Menu
                                label={t('actions-for', { name: nameOf(scope.accountId) })}
                                items={[
                                  {
                                    id: 'change',
                                    label: t('change'),
                                    onSelect: () => setEditing(scope),
                                  },
                                  {
                                    id: 'remove',
                                    label: t('remove'),
                                    tone: 'critical' as const,
                                    onSelect: () => {
                                      setProblem(null);
                                      setRemoving(scope);
                                    },
                                  },
                                ]}
                              />
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex flex-col items-start gap-2">
              <Button
                ref={addButton}
                variant="secondary"
                softDisabled={cannotAdd !== null}
                aria-describedby={cannotAdd === null ? undefined : 'translators-cannot-add'}
                onClick={() => {
                  if (cannotAdd === null) setEditing('new');
                }}
              >
                {t('add')}
              </Button>
              {cannotAdd === null ? null : (
                <p id="translators-cannot-add" className="text-fg-muted">
                  {cannotAdd}
                </p>
              )}
            </div>
          </>
        )}
      </div>
      {editing === null ? null : (
        <TranslatorScopeDialog
          scope={editing === 'new' ? null : editing}
          name={editing === 'new' ? '' : nameOf(editing.accountId)}
          people={addable}
          languages={languages}
          csrfToken={csrfToken}
          onClose={() => setEditing(null)}
          onSaved={(saved) =>
            setScopes((now) => {
              const rows = now ?? [];
              return rows.some((each) => each.accountId === saved.accountId)
                ? rows.map((each) => (each.accountId === saved.accountId ? saved : each))
                : [...rows, saved];
            })
          }
          onRefused={() => void read()}
        />
      )}
      <ConfirmAction
        open={removing !== null}
        level={2}
        title={t('remove-title', { name: removing === null ? '' : nameOf(removing.accountId) })}
        body={
          <>
            <span className="block">{t('remove-translator')}</span>
            <span className="mt-2 block">{t('remove-manager')}</span>
            <span className="mt-2 block">{t('remove-kept')}</span>
          </>
        }
        rowName={removing === null ? '' : nameOf(removing.accountId)}
        confirmLabel={t('remove')}
        cancelLabel={t('cancel')}
        pending={pending}
        error={problem}
        onConfirm={() => {
          if (removing !== null) void remove(removing);
        }}
        onCancel={() => setRemoving(null)}
      />
    </SettingsSection>
  );
}
