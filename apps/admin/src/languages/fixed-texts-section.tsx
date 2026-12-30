'use client';

import { Badge, Banner, Button, Dialog, saveFile, SettingsSection, toast } from '@mondapac/ui';
import { formatNumber } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { toXlsx } from '../assistant-insights/export-file.ts';
import { languageProblemOf } from './errors.ts';
import { fixedTextsPath, type FixedListId, type FixedTextFlags } from './types.ts';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * "Names that need human review" (ADR-0068 decision 5): per fixed list (categories, attributes, values,
 * tags, certificates) how many names in this language AI wrote and a specialist still has to read, a file
 * of them, and the two writes for a whole list. The names are changed on their own pages; a name whose
 * words change loses its flag by itself. The flag stops nothing, so this section never blocks Publish.
 */
export function FixedTextsSection({
  language,
  initial,
  csrfToken,
  canReview,
}: {
  readonly language: string;
  /** Null when it could not be read. */
  readonly initial: FixedTextFlags | null;
  readonly csrfToken: string;
  readonly canReview: boolean;
}) {
  const t = useTranslations('languages.fixed-texts');
  const errors = useTranslations('languages.error');
  const locale = useLocale();
  const [data, setData] = useState(initial);
  const [asking, setAsking] = useState<{
    readonly kind: 'flag' | 'reviewed';
    readonly list: FixedListId;
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [stale, setStale] = useState(false);
  const number = (value: number) => formatNumber(value, locale);

  // After a call the button that was used can be gone or off: the open window's first button takes the
  // focus, else the heading.
  const called = useRef(false);
  useEffect(() => {
    if (pending) called.current = true;
    if (pending || !called.current) return;
    called.current = false;
    setTimeout(() => {
      const active = document.activeElement;
      if (active === null || active === document.body || active.matches(':disabled')) {
        (cancel.current ?? heading.current)?.focus();
      }
    });
  }, [pending]);

  async function refresh() {
    const result = await callApi<FixedTextFlags>('GET', fixedTextsPath(language));
    if (result.ok) setData(result.body);
    else if (result.failure.status === 401) window.location.assign('/session-ended');
    setStale(!result.ok);
    return result.ok;
  }

  async function retry() {
    setPending(true);
    await refresh();
    setPending(false);
  }

  const asked = data?.lists.find((entry) => entry.list === asking?.list);
  const askedTexts = data?.texts.filter((text) => text.list === asking?.list) ?? [];

  const nothing = asking?.kind === 'reviewed' && askedTexts.length === 0;

  async function run() {
    if (inFlight.current || asking === null) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    try {
      const { kind, list } = asking;
      const result =
        kind === 'flag'
          ? await callApi<{ flagged: number }>(
              'POST',
              `${fixedTextsPath(language)}/flag`,
              { list },
              csrfToken,
            )
          : await callApi<{ marked: number }>(
              'POST',
              `${fixedTextsPath(language)}/human-reviewed`,
              { list, digest: asked?.digest },
              csrfToken,
            );
      if (!result.ok) {
        if (result.failure.status === 401) {
          window.location.assign('/session-ended');
          return;
        }
        setProblem(errors(languageProblemOf(result.failure)));
        // The names moved: the window shows them as they are now.
        if (result.failure.code === 'languages.fixed-texts-changed') await refresh();
        return;
      }
      const count = 'flagged' in result.body ? result.body.flagged : result.body.marked;
      toast.success(t(kind === 'flag' ? 'flagged-done' : 'reviewed-done', { count }));
      setAsking(null);
      await refresh();
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  function download() {
    if (data === null) return;
    const file = toXlsx(
      t('file-sheet'),
      [t('col.list'), t('col.entry'), t('col.english'), t('col.name'), t('needs-review')],
      data.texts.map((text) => [
        t(`list.${text.list}`),
        text.ref,
        text.original ?? '',
        text.name,
        'yes',
      ]),
    );
    saveFile(new Blob([file as BlobPart], { type: XLSX }), `names-to-review-${language}.xlsx`);
  }

  if (data === null) {
    return (
      <SettingsSection title={t('title')} headingRef={heading}>
        <div className="flex flex-col items-start gap-3 p-5">
          <Banner tone="attention">{t('unavailable')}</Banner>
          <Button variant="secondary" loading={pending} onClick={() => void retry()}>
            {t('retry')}
          </Button>
        </div>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection title={t('title')} headingRef={heading}>
      <div className="flex flex-col items-start gap-4 p-5 text-sm">
        {stale ? <Banner tone="critical">{t('stale')}</Banner> : null}
        <p className="text-fg-secondary">{t('body')}</p>
        <ul className="w-full divide-y divide-line-row rounded-lg border border-line">
          {data.lists.map(({ list, translated, flagged }) => (
            <li key={list} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-3">
              <span className="min-w-40 grow text-fg">
                {t(`list.${list}`)}
                <span className="block text-fg-muted">
                  {t('translated', { count: translated, shown: number(translated) })}
                </span>
              </span>
              <Badge tone={flagged > 0 ? 'attention' : 'neutral'}>
                {flagged > 0 ? t('flagged', { count: number(flagged) }) : t('none-flagged')}
              </Badge>
              {canReview ? (
                <span className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    disabled={translated === 0 || flagged === translated}
                    aria-label={t('flag-of', { list: t(`list.${list}`) })}
                    onClick={() => {
                      setProblem(null);
                      setAsking({ kind: 'flag', list });
                    }}
                  >
                    {t('flag')}
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={flagged === 0}
                    aria-label={t('reviewed-of', { list: t(`list.${list}`) })}
                    onClick={() => {
                      setProblem(null);
                      setAsking({ kind: 'reviewed', list });
                    }}
                  >
                    {t('reviewed')}
                  </Button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
        <Button variant="secondary" disabled={data.texts.length === 0} onClick={download}>
          {t('download')}
        </Button>
      </div>
      {asking === null ? null : (
        <Dialog
          open
          title={t(
            asking.kind === 'flag' ? 'flag-title' : nothing ? 'nothing-title' : 'reviewed-title',
            {
              list: t(`list.${asking.list}`),
              count: askedTexts.length,
            },
          )}
          onClose={pending ? () => undefined : () => setAsking(null)}
          initialFocus={cancel}
          actions={
            <>
              <Button
                ref={cancel}
                variant="secondary"
                onClick={() => setAsking(null)}
                disabled={pending}
              >
                {t(nothing ? 'close' : 'cancel')}
              </Button>
              {nothing ? null : (
                <Button onClick={() => void run()} loading={pending}>
                  {t(asking.kind)}
                </Button>
              )}
            </>
          }
        >
          {asking.kind === 'flag' ? (
            <p>{t('flag-body', { count: asked?.translated ?? 0 })}</p>
          ) : nothing ? (
            <p>{t('nothing')}</p>
          ) : (
            <>
              <p>{t('reviewed-body')}</p>
              <ul
                className="mt-3 flex max-h-64 list-disc flex-col gap-1 overflow-auto ps-5 focus-visible:-outline-offset-2!"
                tabIndex={0}
                aria-label={t('names-label')}
              >
                {askedTexts.map((text) => (
                  <li key={text.ref} className="wrap-anywhere">
                    <span dir="auto" lang="en" className="block">
                      {text.original ?? text.ref}
                    </span>
                    <span dir="auto" lang={language} className="block">
                      {text.name}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {problem === null || nothing ? null : (
            <div className="mt-3">
              <Banner tone="critical">{problem}</Banner>
            </div>
          )}
        </Dialog>
      )}
    </SettingsSection>
  );
}
